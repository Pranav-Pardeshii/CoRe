import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import { clearAuthSession, setAuthSession } from "../../api/authSession";
import { AuthProvider } from "../../context/AuthContext";
import { buildShortlistCsv, buildShortlistPlainText } from "../../lib/formatters";
import { addLocalShortlistItem, clearLocalShortlist, getLocalShortlist } from "../../lib/localShortlist";
import { parseFiltersFromSearch, serializeFiltersToSearch } from "../../lib/urlFilters";
import { FilterBar } from "../FilterBar";
import { ShortlistView } from "../ShortlistView";
import {
  buildRoundSeriesForLevel,
  groupTrendsByLevel,
  TrendsSheet,
} from "../TrendsSheet";

describe("URL filter synchronization", () => {
  it("parses and serializes 7-decimal percentile and filters cleanly", () => {
    const parsed = parseFiltersFromSearch(
      "?percentile=99.4821500&category=LOBCH&branch=Computer%20Engineering&division=Pune%20Division&page=2&page_size=20",
    );
    expect(parsed.filters).toEqual({
      percentileText: "99.4821500",
      percentile: 99.48215,
      category: "LOBCH",
      branch: "Computer Engineering",
      division: "Pune Division",
      page: 2,
      pageSize: 20,
    });

    const serialized = serializeFiltersToSearch(parsed.filters, "explorer");
    expect(serialized).toContain("percentile=99.4821500");
    expect(serialized).toContain("category=LOBCH");
    expect(serialized).toContain("page=2");
    expect(serialized).toContain("page_size=20");
  });

  it("shows advisory note when All category is chosen and submits 7-decimal percentile", () => {
    const onApply = vi.fn();
    render(
      <FilterBar
        catalog={{
          categories: ["GOPENS", "LOBCH"],
          branches: ["Computer Engineering"],
          divisions: ["Pune Division"],
          years: [2024, 2025],
          levels: ["SL"],
        }}
        catalogLoading={false}
        catalogError={null}
        onRetryCatalog={vi.fn()}
        activeFilters={{
          percentileText: "98.7654321",
          percentile: 98.7654321,
          category: "All",
          branch: "All",
          division: "All",
          page: 1,
          pageSize: 10,
        }}
        onApplyFilters={onApply}
      />,
    );

    expect(screen.getByText(/mixes General, Reserved, Defence/i)).toBeInTheDocument();
    const input = screen.getByLabelText(/MHT-CET Percentile/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "99.1234567" } });
    fireEvent.click(screen.getByRole("button", { name: /Find Colleges/i }));

    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({
        percentileText: "99.1234567",
        percentile: 99.1234567,
      }),
    );
  });
});

describe("Trends level grouping & Y-axis clamping", () => {
  it("separates multiple seat levels cleanly and clamps Y-axis to [max(0, min-1), min(100, max+1)]", () => {
    const points = [
      { year: 2024, round: 1, level: "SL", percentile: 99.5 },
      { year: 2024, round: 2, level: "SL", percentile: 99.2 },
      { year: 2025, round: 1, level: "SL", percentile: 99.6 },
      { year: 2024, round: 1, level: "HU_HU", percentile: 98.1 },
      { year: 2025, round: 1, level: "HU_HU", percentile: 98.4 },
    ];

    const { levels, byLevel } = groupTrendsByLevel(points);
    expect(levels).toEqual(["SL", "HU_HU"]);

    const slSeries = buildRoundSeriesForLevel(byLevel.SL ?? []);
    expect(slSeries.years).toEqual([2025, 2024]);
    expect(slSeries.chartData).toHaveLength(2);
    expect(slSeries.yDomain).toEqual([98.2, 100]);

    const lowSeries = buildRoundSeriesForLevel([
      { year: 2025, round: 1, level: "SL", percentile: 0.4 },
    ]);
    expect(lowSeries.yDomain).toEqual([0, 1.4]);
  });

  it("queries trends with the submitted category and switches seat levels cleanly", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          branch_code: "0600624510",
          count: 3,
          trends: [
            { year: 2025, round: 1, level: "SL", percentile: 99.8123456 },
            { year: 2025, round: 1, level: "HU_HU", percentile: 99.1234567 },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <TrendsSheet
          college={{
            college: "COEP Technological University",
            branch: "Computer Engineering",
            branch_code: "0600624510",
            min_cutoff: 99.1,
            max_cutoff: 99.8,
          }}
          submittedCategory="LOBCH"
          submittedPercentile={99.5}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("99.8123456")).toBeInTheDocument();
    });

    const [calledUrl] = fetchMock.mock.calls[0] as [string];
    expect(calledUrl).toContain("branch_code=0600624510");
    expect(calledUrl).toContain("category=LOBCH");

    fireEvent.click(screen.getByRole("tab", { name: /HU_HU/i }));
    expect(screen.getByText("99.1234567")).toBeInTheDocument();
  });
});

describe("Shortlist guest mode, authenticated draft import & CSV export", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearLocalShortlist();
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    act(() => {
      clearAuthSession();
    });
    clearLocalShortlist();
  });

  it("supports Move Up / Move Down reordering, DTE choice codes, and formats CSV export cleanly", async () => {
    setAuthSession({ token: "jwt-abc", username: "meera" });
    const onReorder = vi.fn().mockResolvedValue({ message: "ok" });
    const onRemove = vi.fn().mockResolvedValue({ message: "ok" });

    const items = [
      {
        id: 101,
        college_code: "03012",
        branch_code: "0301224510",
        college_name: "VJTI Mumbai",
        branch_name: "Computer Engineering",
      },
      {
        id: 102,
        college_code: "06006",
        branch_code: "0600624610",
        college_name: "=COEP Pune",
        branch_name: "Information Technology",
      },
    ];

    render(
      <AuthProvider>
        <ShortlistView
          items={items}
          isLoading={false}
          errorMessage={null}
          onRetry={vi.fn()}
          onReorder={onReorder}
          onRemove={onRemove}
          onBrowseExplorer={vi.fn()}
        />
      </AuthProvider>,
    );

    expect(screen.getByText("Choice Code: 0301224510")).toBeInTheDocument();
    expect(screen.getByText("Choice Code: 0600624610")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Move =COEP Pune up/i }));
    await waitFor(() => {
      expect(onReorder).toHaveBeenCalledWith([102, 101]);
    });

    const csv = buildShortlistCsv(items);
    expect(csv).toContain("Preference Order,Choice Code,College Name,Branch Name");
    expect(csv).toContain('1,"0301224510","VJTI Mumbai","Computer Engineering"');
    expect(csv).toContain('2,"0600624610","\'=COEP Pune","Information Technology"');

    const text = buildShortlistPlainText(items);
    expect(text).toContain("1. [0301224510] VJTI Mumbai — Computer Engineering");
  });

  it("allows guest visitors to save and reorder colleges locally without signing in", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/catalog/filters")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              categories: ["GOPENS"],
              branches: ["Computer Engineering", "Information Technology"],
              divisions: ["Pune Division"],
              years: [2024, 2025],
              levels: ["SL"],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.includes("/recommender/")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              count: 2,
              eligible_colleges: [
                {
                  college: "COEP Technological University",
                  branch: "Computer Engineering",
                  branch_code: "0600624510",
                  min_cutoff: 99.5,
                  max_cutoff: 99.8,
                },
                {
                  college: "PICT Pune",
                  branch: "Information Technology",
                  branch_code: "0627124610",
                  min_cutoff: 98.9,
                  max_cutoff: 99.3,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText("COEP Technological University").length).toBeGreaterThan(0);
    });

    const saveButtons = screen.getAllByRole("button", { name: /^Save$/i });
    const firstSave = saveButtons[0];
    const secondSave = saveButtons[1];
    expect(firstSave).toBeDefined();
    expect(secondSave).toBeDefined();
    if (firstSave && secondSave) {
      fireEvent.click(firstSave);
      fireEvent.click(secondSave);
    }

    await waitFor(() => {
      expect(getLocalShortlist()).toHaveLength(2);
    });

    // Open My Shortlist directly as a guest — no login wall
    fireEvent.click(screen.getByRole("button", { name: /Shortlist/i }));

    expect(
      screen.getByText(/Saved on this device only\. Sign in to sync your Option Form across devices\./i),
    ).toBeInTheDocument();
    expect(screen.getByText("Choice Code: 0600624510")).toBeInTheDocument();
    expect(screen.getByText("Choice Code: 0627124610")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Move PICT Pune up/i }));

    await waitFor(() => {
      expect(getLocalShortlist().map((item) => item.branch_code)).toEqual([
        "0627124610",
        "0600624510",
      ]);
    });
  });

  it("imports guest local draft into authenticated account and skips duplicates cleanly", async () => {
    addLocalShortlistItem({
      college: "COEP Technological University",
      branch: "Computer Engineering",
      branch_code: "0600624510",
      min_cutoff: 99.5,
      max_cutoff: 99.8,
    });
    addLocalShortlistItem({
      college: "VJTI Mumbai",
      branch: "Information Technology",
      branch_code: "0301224610",
      min_cutoff: 99.1,
      max_cutoff: 99.4,
    });
    setAuthSession({ token: "jwt-user", username: "aarav" });
    window.history.replaceState(null, "", "/?view=shortlist");

    let savedList = [
      {
        id: 1,
        college_code: "06006",
        branch_code: "0600624510",
        college_name: "COEP Technological University",
        branch_name: "Computer Engineering",
      },
    ];
    const postedBranchCodes: string[] = [];

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();

      if (url.includes("/catalog/filters")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              categories: ["GOPENS"],
              branches: ["Computer Engineering"],
              divisions: ["Pune Division"],
              years: [2025],
              levels: ["SL"],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.includes("/recommender/")) {
        return Promise.resolve(
          new Response(JSON.stringify({ count: 0, eligible_colleges: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url.includes("/saved-lists/") && method === "GET") {
        return Promise.resolve(
          new Response(JSON.stringify({ saved_list: savedList }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url.includes("/saved-lists/") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { branch_code: string };
        postedBranchCodes.push(body.branch_code);
        savedList = [
          ...savedList,
          {
            id: 2,
            college_code: body.branch_code.slice(0, 5),
            branch_code: body.branch_code,
            college_name: "VJTI Mumbai",
            branch_name: "Information Technology",
          },
        ];
        return Promise.resolve(
          new Response(JSON.stringify({ message: "Item saved successfully." }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected request: ${method} ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/choices saved locally on this device/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Import into account/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Added 1 choice to your account · 1 already saved\./i),
      ).toBeInTheDocument();
    });
    expect(postedBranchCodes).toEqual(["0301224610"]);
    expect(getLocalShortlist()).toEqual([]);
  });
});
