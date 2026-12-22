import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import { clearAuthSession, setAuthSession } from "../../api/authSession";
import { AuthProvider } from "../../context/AuthContext";
import { buildShortlistCsv, buildShortlistPlainText } from "../../lib/formatters";
import { addLocalShortlistItem, clearLocalShortlist, getLocalShortlist } from "../../lib/localShortlist";
import { parseFiltersFromSearch, serializeFiltersToSearch } from "../../lib/urlFilters";
import { CollegeResults } from "../CollegeResults";
import { CompareDrawer } from "../CompareDrawer";
import { CutoffLineChart } from "../CutoffLineChart";
import { FilterBar } from "../FilterBar";
import { SearchableSelect } from "../SearchableSelect";
import { ShortlistView } from "../ShortlistView";
import {
  buildRoundSeriesForLevel,
  groupTrendsByLevel,
  TrendsSheet,
} from "../TrendsSheet";

describe("URL filter synchronization", () => {
  it("parses and serializes 7-decimal percentile, search, institute_type, and sort_by cleanly", () => {
    const parsed = parseFiltersFromSearch(
      "?percentile=99.4821500&category=LOBCH&branch=Computer%20Engineering&division=Pune%20Division&level=HU_HU&search=COEP&institute_type=Autonomous&sort_by=closest_match&page=2&page_size=20",
    );
    expect(parsed.filters).toEqual({
      percentileText: "99.4821500",
      percentile: 99.48215,
      category: "LOBCH",
      categories: [],
      branch: "Computer Engineering",
      branches: [],
      division: "Pune Division",
      level: "HU_HU",
      search: "COEP",
      instituteType: "Autonomous",
      sortBy: "closest_match",
      page: 2,
      pageSize: 20,
    });

    const serialized = serializeFiltersToSearch(parsed.filters, "explorer");
    expect(serialized).toContain("percentile=99.4821500");
    expect(serialized).toContain("category=LOBCH");
    expect(serialized).toContain("level=HU_HU");
    expect(serialized).toContain("search=COEP");
    expect(serialized).toContain("institute_type=Autonomous");
    expect(serialized).toContain("sort_by=closest_match");
    expect(serialized).toContain("page=2");
    expect(serialized).toContain("page_size=20");

    const defaultSerialized = serializeFiltersToSearch(
      { ...parsed.filters, level: "All" },
      "explorer",
    );
    expect(defaultSerialized).not.toContain("level=");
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
          institute_types: ["Government", "Autonomous"],
        }}
        catalogLoading={false}
        catalogError={null}
        onRetryCatalog={vi.fn()}
        activeFilters={{
          percentileText: "98.7654321",
          percentile: 98.7654321,
          category: "All",
          categories: [],
          branch: "All",
          branches: [],
          division: "All",
          level: "All",
          search: "",
          instituteType: "All",
          sortBy: "max_cutoff_desc",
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

  it("applies safe alignment classes for Round 1 (left-edge) and high-Y tooltips in CutoffLineChart", () => {
    render(
      <CutoffLineChart
        rounds={[1, 2, 3]}
        series={[
          {
            id: "0600624510",
            label: "COEP Technological University",
            color: "oklch(0.390 0.115 262)",
            marker: "circle",
            points: { 1: 99.8, 2: 99.0, 3: 98.5 },
          },
        ]}
        yDomain={[95, 100]}
        ariaLabel="Cutoff test chart"
      />,
    );

    const r1Button = screen.getByRole("button", { name: /Round 1/i });
    fireEvent.mouseEnter(r1Button);

    const tooltip = screen.getByRole("status");
    expect(tooltip).toBeInTheDocument();
    // Round 1 is left-edge (x < 35% VIEW_WIDTH) -> translate-x-0
    expect(tooltip.className).toContain("translate-x-0");
    // 99.8 is near top (y < 35% VIEW_HEIGHT) -> translate-y-2
    expect(tooltip.className).toContain("translate-y-2");
    expect(tooltip.className).toContain("max-w-[260px]");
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

    const tabCsv = buildShortlistCsv([
      {
        id: 201,
        branch_code: "0600624510",
        college_name: "\t=CMD|' /C calc'!A0",
        branch_name: "\rCOEP Branch",
      },
    ]);
    expect(tabCsv).toContain(`1,"0600624510","'\t=CMD|' /C calc'!A0","'\rCOEP Branch"`);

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
    const bulkRequests: Array<{ branch_codes: string[] }> = [];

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
      if (url.includes("/saved-lists/bulk") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { branch_codes: string[] };
        bulkRequests.push(body);
        savedList = [
          ...savedList,
          {
            id: 2,
            college_code: "03012",
            branch_code: "0301224610",
            college_name: "VJTI Mumbai",
            branch_name: "Information Technology",
          },
        ];
        return Promise.resolve(
          new Response(
            JSON.stringify({
              imported: 1,
              skipped_duplicates: 1,
              skipped_limit: 0,
              invalid_codes: 0,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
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
    expect(bulkRequests).toHaveLength(1);
    expect(bulkRequests[0]?.branch_codes).toEqual(["0600624510", "0301224610"]);
    expect(getLocalShortlist()).toEqual([]);
  });

  it("supports Move to Position #N quick jump on ShortlistView", async () => {
    const onReorder = vi.fn().mockResolvedValue({ message: "ok" });
    const items = [
      { id: 1, branch_code: "0600624510", college_name: "COEP", branch_name: "CS" },
      { id: 2, branch_code: "0301224510", college_name: "VJTI", branch_name: "CS" },
      { id: 3, branch_code: "0627124510", college_name: "PICT", branch_name: "CS" },
    ];

    render(
      <AuthProvider>
        <ShortlistView
          items={items}
          isLoading={false}
          errorMessage={null}
          onRetry={vi.fn()}
          onReorder={onReorder}
          onRemove={vi.fn().mockResolvedValue({ message: "ok" })}
          onBrowseExplorer={vi.fn()}
        />
      </AuthProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Preference #3/i }));
    const posInput = screen.getByLabelText(/Move preference to position/i);
    fireEvent.change(posInput, { target: { value: "1" } });
    fireEvent.submit(posInput.closest("form")!);

    await waitFor(() => {
      expect(onReorder).toHaveBeenCalledWith([3, 1, 2]);
    });
  });
});

describe("Custom SVG CutoffLineChart, CompareDrawer & SearchableSelect keyboard UX", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders SVG series, reference line, and 7-decimal tooltip on hover/click", () => {
    render(
      <CutoffLineChart
        rounds={[1, 2, 3]}
        series={[
          {
            id: "2025",
            label: "Admission 2025",
            color: "#1d4ed8",
            marker: "circle",
            points: { 1: 99.1234567, 2: 98.5, 3: 98.1 },
          },
          {
            id: "2024",
            label: "Admission 2024",
            color: "#b45309",
            dashArray: "5 4",
            marker: "square",
            points: { 1: 98.9 },
          },
        ]}
        yDomain={[97, 100]}
        referenceValue={98.75}
        referenceLabel="Your %ile"
        ariaLabel="Test cutoff chart"
      />,
    );

    expect(screen.getByRole("img", { name: /Test cutoff chart/i })).toBeInTheDocument();
    expect(screen.getByText("Your %ile")).toBeInTheDocument();

    const pointBtn = screen.getByRole("button", {
      name: /Admission 2025, Round 1: 99\.1234567/i,
    });
    fireEvent.click(pointBtn);

    const tooltip = screen.getByRole("status");
    expect(tooltip).toHaveTextContent("Admission 2025 · R1");
    expect(tooltip).toHaveTextContent("99.1234567");
  });

  it("loads parallel trends in CompareDrawer and renders side-by-side matrix without technical jargon", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("branch_code=1600624510")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              branch_code: "1600624510",
              count: 2,
              trends: [
                { year: 2025, round: 1, level: "SL", percentile: 99.85 },
                { year: 2025, round: 2, level: "SL", percentile: 99.78 },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            branch_code: "0301224510",
            count: 2,
            trends: [
              { year: 2025, round: 1, level: "SL", percentile: 99.72 },
              { year: 2025, round: 2, level: "SL", percentile: 99.64 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <CompareDrawer
          open
          colleges={[
            {
              college: "COEP Technological University",
              college_code: "16006",
              branch: "Computer Engineering",
              branch_code: "1600624510",
              division: "Pune Division",
              status: "Government Autonomous",
              min_cutoff: 99.78,
              max_cutoff: 99.85,
              best_merit_rank: 45,
              closing_merit_rank: 89,
            },
            {
              college: "VJTI Mumbai",
              college_code: "03012",
              branch: "Computer Engineering",
              branch_code: "0301224510",
              division: "Mumbai Division",
              status: "Government-Aided Autonomous",
              min_cutoff: 99.64,
              max_cutoff: 99.72,
              best_merit_rank: 95,
              closing_merit_rank: 140,
            },
          ]}
          submittedCategory="GOPENS"
          submittedPercentile={99.8}
          onClose={vi.fn()}
          onRemoveCollege={vi.fn()}
          onToggleSave={vi.fn()}
          getSavedMatch={() => null}
          savingBranchCode={null}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText(/Compare 2 Selected Choices/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.getByRole("img", { name: /Side-by-side CAP round cutoff comparison chart/i }),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("Government Autonomous")).toBeInTheDocument();
    expect(screen.getByText("#45 – #89")).toBeInTheDocument();

    const text = container.textContent ?? "";
    expect(text).not.toMatch(/\b(FastAPI|MySQL|JWT|ECS|401|409|500)\b/);
  });

  it("navigates SearchableSelect options using ArrowDown and Enter keys", () => {
    const onChange = vi.fn();
    render(
      <SearchableSelect
        label="Seat Category"
        value="GOPENS"
        options={[
          { value: "All", label: "All Categories" },
          { value: "GOPENS", label: "General Open" },
          { value: "TFWS", label: "Tuition Fee Waiver" },
        ]}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Seat Category/i }));
    const searchInput = screen.getByLabelText(/Search Seat Category/i);
    fireEvent.keyDown(searchInput, { key: "ArrowDown" });
    fireEvent.keyDown(searchInput, { key: "Enter" });

    expect(onChange).toHaveBeenCalledWith("TFWS");
  });

  it("preserves 5G as a legitimate MHT-CET branch and submits Seat Level filter", () => {
    const parsed = parseFiltersFromSearch("?percentile=95.0000000&category=GOPENS&branch=5G");
    expect(parsed.filters.branch).toBe("5G");
    const onApply = vi.fn();

    render(
      <FilterBar
        catalog={{
          categories: ["GOPENS"],
          branches: ["5G", "Aeronautical Engineering", "Computer Engineering"],
          divisions: ["Pune Division"],
          years: [2024, 2025],
          levels: ["SL", "HU_HU"],
          institute_types: ["Government"],
        }}
        catalogLoading={false}
        catalogError={null}
        onRetryCatalog={vi.fn()}
        activeFilters={parsed.filters}
        onApplyFilters={onApply}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Engineering Branch/i }));
    expect(screen.getByRole("option", { name: "5G" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Aeronautical Engineering" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Computer Engineering" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Clear$/i })).toBeInTheDocument();

    expect(screen.getByRole("option", { name: "Highest Max Cutoff" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Highest Min Cutoff" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Closest to My Score" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Seat Level/i), { target: { value: "HU_HU" } });
    fireEvent.click(screen.getByRole("button", { name: /Find Colleges/i }));
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ level: "HU_HU" }));
  });

  it("shows a Mixed levels badge only when multiple seat levels are combined under level=All", () => {
    const baseFilters = parseFiltersFromSearch("?percentile=95.0&category=GOPENS").filters;
    const mixedColleges = [
      {
        college: "PICT Pune",
        college_code: "06271",
        branch: "Computer Engineering",
        branch_code: "0627124510",
        min_cutoff: 98.5,
        max_cutoff: 99.5,
        levels: ["HU_HU", "HU_OHU"],
      },
    ];

    const { rerender } = render(
      <CollegeResults
        filters={baseFilters}
        colleges={mixedColleges}
        totalCount={1}
        isLoading={false}
        isFetching={false}
        errorMessage={null}
        onRetry={vi.fn()}
        onResetFilters={vi.fn()}
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
        onOpenTrends={vi.fn()}
        onToggleSave={vi.fn()}
        getSavedMatch={() => null}
        savingBranchCode={null}
        comparedBranchCodes={new Set()}
        onToggleCompare={vi.fn()}
      />,
    );

    expect(screen.getAllByText("Mixed levels: HU_HU, HU_OHU").length).toBeGreaterThan(0);

    rerender(
      <CollegeResults
        filters={{ ...baseFilters, level: "HU_HU" }}
        colleges={[{ ...mixedColleges[0]!, levels: ["HU_HU"] }]}
        totalCount={1}
        isLoading={false}
        isFetching={false}
        errorMessage={null}
        onRetry={vi.fn()}
        onResetFilters={vi.fn()}
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
        onOpenTrends={vi.fn()}
        onToggleSave={vi.fn()}
        getSavedMatch={() => null}
        savingBranchCode={null}
        comparedBranchCodes={new Set()}
        onToggleCompare={vi.fn()}
      />,
    );

    expect(screen.queryByText(/Mixed levels:/i)).not.toBeInTheDocument();
  });

  it("honors submittedLevel in TrendsSheet when selecting initial tab", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            branch_code: "0600624510",
            count: 2,
            trends: [
              { year: 2025, round: 1, level: "SL", percentile: 99.81 },
              { year: 2025, round: 1, level: "HU_HU", percentile: 99.11 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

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
          submittedCategory="GOPENS"
          submittedLevel="HU_HU"
          submittedPercentile={99.5}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /HU_HU/i })).toHaveAttribute("aria-selected", "true");
    });
  });

  it("removes INVALID999 and retains VALID_AT_CAP in localStorage during bulk import", async () => {
    window.localStorage.clear();
    clearLocalShortlist();
    addLocalShortlistItem({
      college: "Invalid College",
      branch: "Unknown Branch",
      branch_code: "INVALID999",
      min_cutoff: 50,
      max_cutoff: 60,
    });
    addLocalShortlistItem({
      college: "Valid At Cap College",
      branch: "Computer Engineering",
      branch_code: "VALID_AT_CAP",
      min_cutoff: 90,
      max_cutoff: 95,
    });
    setAuthSession({ token: "jwt-user", username: "aarav" });
    window.history.replaceState(null, "", "/?view=shortlist");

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
      if (url.includes("/saved-lists/bulk") && method === "POST") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              imported: 0,
              skipped_duplicates: 0,
              skipped_limit: 1,
              invalid_codes: 1,
              invalid_branch_codes: ["INVALID999"],
              skipped_limit_branch_codes: ["VALID_AT_CAP"],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.includes("/saved-lists/") && method === "GET") {
        return Promise.resolve(
          new Response(JSON.stringify({ saved_list: [] }), {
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
      expect(getLocalShortlist().map((item) => item.branch_code)).toEqual(["VALID_AT_CAP"]);
    });

    act(() => {
      clearAuthSession();
    });
    clearLocalShortlist();
  });

  it("resets selectedLevel when switching TrendsSheet to another branchCode", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("branch_code=0600624510")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              branch_code: "0600624510",
              count: 2,
              trends: [
                { year: 2025, round: 1, level: "SL", percentile: 99.81 },
                { year: 2025, round: 1, level: "HU_HU", percentile: 99.11 },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            branch_code: "0301224510",
            count: 2,
            trends: [
              { year: 2025, round: 1, level: "SL", percentile: 99.72 },
              { year: 2025, round: 1, level: "HU_HU", percentile: 99.02 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <TrendsSheet
          college={{
            college: "COEP Technological University",
            branch: "Computer Engineering",
            branch_code: "0600624510",
            min_cutoff: 99.1,
            max_cutoff: 99.8,
          }}
          submittedCategory="GOPENS"
          submittedPercentile={99.5}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /HU_HU/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("tab", { name: /HU_HU/i }));
    expect(screen.getByRole("tab", { name: /HU_HU/i })).toHaveAttribute("aria-selected", "true");

    rerender(
      <QueryClientProvider client={qc}>
        <TrendsSheet
          college={{
            college: "VJTI Mumbai",
            branch: "Computer Engineering",
            branch_code: "0301224510",
            min_cutoff: 99.0,
            max_cutoff: 99.7,
          }}
          submittedCategory="GOPENS"
          submittedPercentile={99.5}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /SL/i })).toHaveAttribute("aria-selected", "true");
    });
    expect(screen.getByRole("tab", { name: /HU_HU/i })).toHaveAttribute("aria-selected", "false");
  });

  it("renders chart for successful colleges alongside an inline error notice on partial failure in CompareDrawer", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("branch_code=1600624510")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              branch_code: "1600624510",
              count: 2,
              trends: [
                { year: 2025, round: 1, level: "SL", percentile: 99.85 },
                { year: 2025, round: 2, level: "SL", percentile: 99.78 },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ detail: "Temporary error" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <CompareDrawer
          open
          colleges={[
            {
              college: "COEP Technological University",
              college_code: "16006",
              branch: "Computer Engineering",
              branch_code: "1600624510",
              min_cutoff: 99.78,
              max_cutoff: 99.85,
            },
            {
              college: "VJTI Mumbai",
              college_code: "03012",
              branch: "Computer Engineering",
              branch_code: "0301224510",
              min_cutoff: 99.64,
              max_cutoff: 99.72,
            },
          ]}
          submittedCategory="GOPENS"
          submittedPercentile={99.8}
          onClose={vi.fn()}
          onRemoveCollege={vi.fn()}
          onToggleSave={vi.fn()}
          getSavedMatch={() => null}
          savingBranchCode={null}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("img", { name: /Side-by-side CAP round cutoff comparison chart/i }),
      ).toBeInTheDocument();
    });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/VJTI Mumbai/i);
  });

  it("applies smart search multi-value filters, renders removable chips and basic notice without jargon, and clears on reset", async () => {
    window.history.replaceState(null, "", "/?percentile=95.0000000&category=GOPENS");

    const parsedRoundTrip = parseFiltersFromSearch(
      "?percentile=96.4&category=All&categories=GOBCH&categories=GOBCS&branches=Computer+Engineering&branches=Information+Technology&division=Pune+Division",
    );
    expect(parsedRoundTrip.filters.categories).toEqual(["GOBCH", "GOBCS"]);
    expect(parsedRoundTrip.filters.branches).toEqual([
      "Computer Engineering",
      "Information Technology",
    ]);

    const recommenderUrls: string[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/catalog/filters")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              categories: ["GOPENS", "GOBCH", "GOBCS"],
              branches: ["Computer Engineering", "Information Technology"],
              divisions: ["Pune Division"],
              years: [2026, 2025],
              levels: ["SL", "HU_HU"],
              institute_types: ["Government", "Autonomous", "Un-Aided"],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.includes("/ai/parse-query") && method === "POST") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              parsed: {
                percentile: 96.4,
                categories: ["GOBCH", "GOBCS"],
                branches: ["Computer Engineering", "Information Technology"],
                division: "Pune Division",
                level: null,
                institute_type: "Autonomous",
                search: null,
                sort_by: "max_cutoff_desc",
              },
              clarifications: [
                "Showing both Home University (GOBCH) and State Level (GOBCS) OBC seats.",
              ],
              source: "basic",
              raw_matched_fields: [
                "percentile",
                "categories",
                "branches",
                "division",
                "institute_type",
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.includes("/recommender/")) {
        recommenderUrls.push(url);
        return Promise.resolve(
          new Response(JSON.stringify({ count: 0, eligible_colleges: [] }), {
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

    const input = await screen.findByRole("textbox", { name: /Smart Search/i });
    fireEvent.change(input, {
      target: { value: "96.4 percentile, OBC male from Pune, CS or IT autonomous" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Search$/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Smart search is busy right now, so we matched the clear details/i),
      ).toBeInTheDocument();
    });

    // Verify removable chips & clarification notice inside the Smart Search section
    const smartSection = screen.getByRole("region", { name: /Smart search/i });
    expect(within(smartSection).getByText("96.4%ile")).toBeInTheDocument();
    expect(within(smartSection).getByText("GOBCH")).toBeInTheDocument();
    expect(within(smartSection).getByText(/OBC Home Univ\./i)).toBeInTheDocument();
    expect(within(smartSection).getByText("GOBCS")).toBeInTheDocument();
    expect(within(smartSection).getByText(/OBC State/i)).toBeInTheDocument();
    expect(within(smartSection).getByText("Computer Engineering")).toBeInTheDocument();
    expect(within(smartSection).getByText("Information Technology")).toBeInTheDocument();
    expect(within(smartSection).getByText("Autonomous")).toBeInTheDocument();
    expect(
      within(smartSection).getByText(
        /Showing both Home University \(GOBCH\) and State Level \(GOBCS\) OBC seats\./i,
      ),
    ).toBeInTheDocument();

    // Verify banned jargon is absent from the smart search section
    const smartSectionText = smartSection.textContent ?? "";
    for (const banned of [
      /\bFastAPI\b/i,
      /\bAPI\b/i,
      /\bbackend\b/i,
      /\bserver\b/i,
      /\bMySQL\b/i,
      /\bdatabase\b/i,
      /\bSQL\b/i,
      /\bJSON\b/i,
      /\bJWT\b/i,
      /\btoken\b/i,
      /\bendpoint\b/i,
      /\bECS\b/i,
      /\bAWS\b/i,
      /\bLLM\b/i,
      /\bGroq\b/i,
      /\b(401|404|429|500|502|503)\b/,
    ]) {
      expect(smartSectionText).not.toMatch(banned);
    }

    // Verify recommender received repeated multi-value query params
    await waitFor(() => {
      expect(
        recommenderUrls.some(
          (u) =>
            u.includes("categories=GOBCH") &&
            u.includes("categories=GOBCS") &&
            u.includes("branches=Computer+Engineering") &&
            u.includes("branches=Information+Technology"),
        ),
      ).toBe(true);
    });

    // Removing GOBCH leaves GOBCS active as a single category
    fireEvent.click(screen.getByRole("button", { name: /Remove GOBCH filter/i }));
    await waitFor(() => {
      expect(window.location.search).toContain("category=GOBCS");
      expect(window.location.search).not.toContain("categories=GOBCH");
    });

    // Reset filters clears multi-value branches too
    fireEvent.click(
      screen.getByRole("button", { name: /Reset branch, division & search filters/i }),
    );
    await waitFor(() => {
      expect(window.location.search).not.toContain("branches=");
      expect(window.location.search).not.toContain("categories=");
    });
  });

  it("uses submittedCategories (never GOPENS) and switches categories in TrendsSheet and CompareDrawer", async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      const isGvjs = url.includes("category=GVJS");
      const percentile = isGvjs ? 98.4123456 : 97.654321;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            branch_code: url.includes("0301224510") ? "0301224510" : "0600624510",
            count: 1,
            trends: [{ year: 2025, round: 1, level: "SL", percentile }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container: trendsContainer, unmount: unmountTrends } = render(
      <QueryClientProvider client={qc}>
        <TrendsSheet
          college={{
            college: "COEP Technological University",
            branch: "Mechanical Engineering",
            branch_code: "0600624510",
            min_cutoff: 97.5,
            max_cutoff: 98.5,
          }}
          submittedCategory="All"
          submittedCategories={["GVJH", "GVJS"]}
          submittedPercentile={99.0}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("97.6543210")).toBeInTheDocument();
    });
    expect(requestedUrls[0]).toContain("category=GVJH");
    expect(requestedUrls.some((u) => u.includes("category=GOPENS"))).toBe(false);
    expect(
      screen.getByText(/Explorer shows latest 2 years · Chart shows all available years/i),
    ).toBeInTheDocument();

    // Switch to GVJS tab
    fireEvent.click(screen.getByRole("tab", { name: /GVJS · VJ State/i }));
    await waitFor(() => {
      expect(screen.getByText("98.4123456")).toBeInTheDocument();
    });
    expect(requestedUrls.some((u) => u.includes("category=GVJS"))).toBe(true);
    expect(trendsContainer.textContent ?? "").not.toMatch(
      /\b(FastAPI|API|backend|server|MySQL|database|SQL|JSON|JWT|token|endpoint|ECS|AWS|401|404|500|502|503)\b/i,
    );
    unmountTrends();

    // CompareDrawer check
    requestedUrls.length = 0;
    const compareQc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container: compareContainer } = render(
      <QueryClientProvider client={compareQc}>
        <CompareDrawer
          open
          colleges={[
            {
              college: "COEP Technological University",
              college_code: "06006",
              branch: "Mechanical Engineering",
              branch_code: "0600624510",
              min_cutoff: 97.5,
              max_cutoff: 98.5,
            },
            {
              college: "VJTI Mumbai",
              college_code: "03012",
              branch: "Mechanical Engineering",
              branch_code: "0301224510",
              min_cutoff: 97.1,
              max_cutoff: 98.2,
            },
          ]}
          submittedCategory="All"
          submittedCategories={["GVJH", "GVJS"]}
          submittedPercentile={99.0}
          onClose={vi.fn()}
          onRemoveCollege={vi.fn()}
          onToggleSave={vi.fn()}
          getSavedMatch={() => null}
          savingBranchCode={null}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(requestedUrls.filter((u) => u.includes("category=GVJH")).length).toBe(2);
    });
    expect(requestedUrls.some((u) => u.includes("category=GOPENS"))).toBe(false);
    expect(
      screen.getByText(/Explorer shows latest 2 years · Chart shows all available years/i),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^Category$/i), { target: { value: "GVJS" } });
    await waitFor(() => {
      expect(requestedUrls.filter((u) => u.includes("category=GVJS")).length).toBe(2);
    });
    expect(compareContainer.textContent ?? "").not.toMatch(
      /\b(FastAPI|API|backend|server|MySQL|database|SQL|JSON|JWT|token|endpoint|ECS|AWS|401|404|500|502|503)\b/i,
    );
  });

  it("shows '{N} selected' and suppresses 'All' warning in FilterBar when multi-value categories/branches are active", () => {
    render(
      <FilterBar
        catalog={{
          categories: ["GOPENS", "GVJH", "GVJS"],
          branches: ["Mechanical Engineering", "Civil Engineering", "Electrical Engineering"],
          divisions: ["Pune Division"],
          years: [2025, 2026],
          levels: ["SL"],
          institute_types: ["Autonomous"],
        }}
        catalogLoading={false}
        catalogError={null}
        onRetryCatalog={vi.fn()}
        activeFilters={{
          percentileText: "99",
          percentile: 99,
          category: "All",
          categories: ["GVJH", "GVJS"],
          branch: "All",
          branches: ["Mechanical Engineering", "Civil Engineering", "Electrical Engineering"],
          division: "All",
          level: "All",
          search: "",
          instituteType: "All",
          sortBy: "max_cutoff_desc",
          page: 1,
          pageSize: 10,
        }}
        onApplyFilters={vi.fn()}
      />,
    );

    expect(screen.queryByText(/mixes General, Reserved/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Seat Category/i })).toHaveTextContent("2 selected");
    expect(screen.getByRole("button", { name: /Engineering Branch/i })).toHaveTextContent(
      "3 selected",
    );
  });

  it("collapses manual controls behind Edit filters in the unified card, expands cleanly, and truncates long branch lists", async () => {
    window.history.replaceState(
      null,
      "",
      "?percentile=99&category=All&categories=GVJH&categories=GVJS&branches=Branch+1&branches=Branch+2&branches=Branch+3&branches=Branch+4",
    );

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/catalog/filters")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              categories: ["GOPENS", "GVJH", "GVJS"],
              branches: ["Branch 1", "Branch 2", "Branch 3", "Branch 4"],
              divisions: ["Pune Division"],
              years: [2026, 2025],
              levels: ["SL"],
              institute_types: ["Autonomous"],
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
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </QueryClientProvider>,
    );

    // Manual dropdowns start collapsed behind Edit filters
    const editBtn = await screen.findByRole("button", { name: /Edit filters/i });
    expect(editBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /Find Colleges/i })).not.toBeInTheDocument();

    // Branch chips cap at 3 + "+1 more" toggle; CollegeResults subtitle caps at 2 + "+2 more"
    const smartSection = screen.getByRole("region", { name: /Smart search/i });
    expect(within(smartSection).getByText(/VJ Home Univ\./i)).toBeInTheDocument();
    expect(within(smartSection).getByText(/VJ State/i)).toBeInTheDocument();
    expect(within(smartSection).getByRole("button", { name: /\+1 more/i })).toBeInTheDocument();
    expect(screen.getByText(/Branch 1, Branch 2 \+2 more/i)).toBeInTheDocument();

    // Expanding Edit filters shows manual dropdowns with honest "2 selected" and "4 selected"
    fireEvent.click(editBtn);
    expect(editBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /Find Colleges/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Seat Category/i })).toHaveTextContent("2 selected");
    expect(screen.getByRole("button", { name: /Engineering Branch/i })).toHaveTextContent(
      "4 selected",
    );
    expect(screen.queryByText(/mixes General, Reserved/i)).not.toBeInTheDocument();

    // Expand "+1 more" branch chip
    fireEvent.click(within(smartSection).getByRole("button", { name: /\+1 more/i }));
    expect(within(smartSection).getByText("Branch 4")).toBeInTheDocument();

    // Zero banned jargon anywhere in rendered output
    expect(container.textContent ?? "").not.toMatch(
      /\b(FastAPI|API|backend|server|MySQL|database|SQL|JSON|JWT|token|endpoint|ECS|AWS|401|404|500|502|503)\b/i,
    );
  });

  it("supports real multi-select for Seat Category & Engineering Branch, canonical submission, and suppresses 'All' warning", () => {
    const onApply = vi.fn();
    render(
      <FilterBar
        catalog={{
          categories: ["GOPENS", "GVJH", "GVJS", "LOBCH"],
          branches: ["Mechanical Engineering", "Civil Engineering", "Computer Engineering"],
          divisions: ["Pune Division"],
          years: [2026, 2025],
          levels: ["SL"],
          institute_types: ["Autonomous"],
        }}
        catalogLoading={false}
        catalogError={null}
        onRetryCatalog={vi.fn()}
        activeFilters={{
          percentileText: "99",
          percentile: 99,
          category: "All",
          categories: [],
          branch: "All",
          branches: [],
          division: "All",
          level: "All",
          search: "",
          instituteType: "All",
          sortBy: "max_cutoff_desc",
          page: 1,
          pageSize: 10,
        }}
        onApplyFilters={onApply}
      />,
    );

    // 0 selected initially shows advisory note and "All Categories" / "All Branches"
    expect(screen.getByText(/mixes General, Reserved/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Seat Category/i })).toHaveTextContent(
      "All Categories",
    );
    expect(screen.getByRole("button", { name: /Engineering Branch/i })).toHaveTextContent(
      "All Branches",
    );

    // Select 2 categories while keeping dropdown open
    fireEvent.click(screen.getByRole("button", { name: /Seat Category/i }));
    const catList = screen.getByRole("listbox", { name: /Seat Category/i });
    fireEvent.click(within(catList).getByRole("button", { name: /GVJH/i }));
    expect(screen.getByRole("listbox", { name: /Seat Category/i })).toBeInTheDocument();
    fireEvent.click(within(catList).getByRole("button", { name: /GVJS/i }));
    expect(within(catList.parentElement!).getByText("2 / 10 selected")).toBeInTheDocument();
    expect(screen.queryByText(/mixes General, Reserved/i)).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByLabelText(/Search Seat Category/i), { key: "Escape" });

    // Select 2 branches via click and Space key
    fireEvent.click(screen.getByRole("button", { name: /Engineering Branch/i }));
    const brList = screen.getByRole("listbox", { name: /Engineering Branch/i });
    fireEvent.click(within(brList).getByRole("button", { name: /Mechanical Engineering/i }));
    const civilBtn = within(brList).getByRole("button", { name: /Civil Engineering/i });
    fireEvent.keyDown(civilBtn, { key: " " });
    expect(screen.getByRole("button", { name: /Seat Category/i })).toHaveTextContent("2 selected");
    expect(screen.getByRole("button", { name: /Engineering Branch/i })).toHaveTextContent(
      "2 selected",
    );
    fireEvent.keyDown(civilBtn, { key: "Escape" });

    fireEvent.click(screen.getByRole("button", { name: /Find Colleges/i }));
    expect(onApply).toHaveBeenLastCalledWith(
      expect.objectContaining({
        category: "All",
        categories: ["GVJH", "GVJS"],
        branch: "All",
        branches: ["Mechanical Engineering", "Civil Engineering"],
      }),
    );

    // Unchecking down to 1 submits singular category/branch with empty multi arrays
    fireEvent.click(screen.getByRole("button", { name: /Seat Category/i }));
    fireEvent.click(
      within(screen.getByRole("listbox", { name: /Seat Category/i })).getByRole("button", {
        name: /GVJS/i,
      }),
    );
    fireEvent.keyDown(screen.getByLabelText(/Search Seat Category/i), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: /Engineering Branch/i }));
    fireEvent.click(
      within(screen.getByRole("listbox", { name: /Engineering Branch/i })).getByRole("button", {
        name: /Civil Engineering/i,
      }),
    );
    fireEvent.keyDown(screen.getByLabelText(/Search Engineering Branch/i), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: /Find Colleges/i }));
    expect(onApply).toHaveBeenLastCalledWith(
      expect.objectContaining({
        category: "GVJH",
        categories: [],
        branch: "Mechanical Engineering",
        branches: [],
      }),
    );
  });

  it("enforces max 10 selected cap and resets to All on Clear", () => {
    const twelveBranches = Array.from({ length: 12 }, (_, idx) => `Branch ${idx + 1}`);
    const onApply = vi.fn();

    render(
      <FilterBar
        catalog={{
          categories: ["GOPENS"],
          branches: twelveBranches,
          divisions: ["Pune Division"],
          years: [2026],
          levels: ["SL"],
          institute_types: ["Autonomous"],
        }}
        catalogLoading={false}
        catalogError={null}
        onRetryCatalog={vi.fn()}
        activeFilters={{
          percentileText: "95",
          percentile: 95,
          category: "GOPENS",
          categories: [],
          branch: "All",
          branches: [],
          division: "All",
          level: "All",
          search: "",
          instituteType: "All",
          sortBy: "max_cutoff_desc",
          page: 1,
          pageSize: 10,
        }}
        onApplyFilters={onApply}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Engineering Branch/i }));
    const list = screen.getByRole("listbox", { name: /Engineering Branch/i });
    for (let i = 1; i <= 10; i++) {
      fireEvent.click(within(list).getByRole("button", { name: `Branch ${i}` }));
    }

    expect(screen.getByText("10 / 10 selected")).toBeInTheDocument();
    expect(screen.getByText("Max 10 selected")).toBeInTheDocument();
    const eleventh = within(list).getByRole("button", { name: "Branch 11" });
    expect(eleventh).toBeDisabled();
    fireEvent.click(eleventh);
    expect(screen.getByText("10 / 10 selected")).toBeInTheDocument();

    // Clear resets to All
    fireEvent.click(screen.getByRole("button", { name: /^Clear$/i }));
    expect(screen.getByText("0 / 10 selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Engineering Branch/i })).toHaveTextContent(
      "All Branches",
    );
    expect(within(list).getByRole("button", { name: "Branch 11" })).not.toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /Find Colleges/i }));
    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({
        branch: "All",
        branches: [],
      }),
    );
  });

  it("syncs multi-branch chip removal with FilterBar checkboxes and renders monochrome clarification strip & nowrap action buttons", async () => {
    window.history.replaceState(
      null,
      "",
      "?percentile=99&category=All&categories=GVJH&categories=GVJS&branches=Mechanical+Engineering&branches=Civil+Engineering",
    );

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/catalog/filters")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              categories: ["GOPENS", "GVJH", "GVJS"],
              branches: ["Mechanical Engineering", "Civil Engineering", "Electrical Engineering"],
              divisions: ["Pune Division"],
              years: [2026, 2025],
              levels: ["SL"],
              institute_types: ["Autonomous"],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.includes("/ai/parse-query") && method === "POST") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              parsed: {
                percentile: 99,
                categories: ["GVJH", "GVJS"],
                branches: ["Mechanical Engineering", "Civil Engineering"],
                division: null,
                level: null,
                institute_type: "Autonomous",
                search: null,
                sort_by: "max_cutoff_desc",
              },
              clarifications: ["Included VJ seats; if you also want NT1/NT2/NT3, adjust filters."],
              source: "ai",
              raw_matched_fields: ["percentile", "categories", "branches", "institute_type"],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.includes("/recommender/")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              count: 1,
              eligible_colleges: [
                {
                  college: "COEP Technological University",
                  college_code: "16006",
                  branch: "Mechanical Engineering",
                  branch_code: "1600661210",
                  division: "Pune Division",
                  status: "University Autonomous",
                  min_cutoff: 97.2,
                  max_cutoff: 98.5,
                  levels: ["SL"],
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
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

    // Wait for row and assert desktop table action buttons never wrap
    await waitFor(() => {
      expect(screen.getAllByText("COEP Technological University").length).toBeGreaterThan(0);
    });
    const desktopTable = screen.getByRole("table");
    for (const label of [/^Compare$/i, /^Cutoff History$/i, /^Save$/i]) {
      const btn = within(desktopTable).getByRole("button", { name: label });
      expect(btn.className).toContain("whitespace-nowrap");
      expect(btn.className).toContain("shrink-0");
    }

    // Trigger Smart Search to display clarification banner and assert monochrome styling
    fireEvent.change(screen.getByRole("textbox", { name: /Smart Search/i }), {
      target: { value: "99 percentile vjnt mechanical or civil autonomous" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Search$/i }));

    const noteEl = await screen.findByText(/Included VJ seats/i);
    const banner = noteEl.closest('[role="status"]')!;
    expect(banner.className).toContain("bg-recessed");
    expect(banner.className).toContain("border-l-ink");
    expect(banner.className).toContain("text-ink-secondary");
    expect(banner.className).not.toContain("bg-competitive-tint");
    expect(banner.className).not.toContain("text-competitive");

    // Expand Edit filters, verify Civil is checked, then remove Civil chip and verify unchecked
    fireEvent.click(screen.getByRole("button", { name: /Edit filters/i }));
    fireEvent.click(screen.getByRole("button", { name: /Engineering Branch/i }));
    const civilOpt = within(
      screen.getByRole("listbox", { name: /Engineering Branch/i }),
    ).getByRole("option", { name: /Civil Engineering/i });
    expect(civilOpt).toHaveAttribute("aria-selected", "true");

    fireEvent.click(screen.getByRole("button", { name: /Remove Civil Engineering filter/i }));
    await waitFor(() => {
      expect(
        within(screen.getByRole("listbox", { name: /Engineering Branch/i })).getByRole("option", {
          name: /Civil Engineering/i,
        }),
      ).toHaveAttribute("aria-selected", "false");
    });
    expect(
      within(screen.getByRole("listbox", { name: /Engineering Branch/i })).getByRole("option", {
        name: /Mechanical Engineering/i,
      }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: /Engineering Branch/i })).toHaveTextContent(
      "Mechanical Engineering",
    );
  });
});
