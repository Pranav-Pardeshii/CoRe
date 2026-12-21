import { useQueries } from "@tanstack/react-query";
import { Bookmark, BookmarkCheck, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { fetchTrends } from "../api/client";
import type { EligibleCollege, SavedListItem } from "../api/types";
import {
  decodeCategory,
  decodeSeatLevel,
  resolveEffectiveCategories,
} from "../lib/categoryLabels";
import {
  assessCutoffMargin,
  formatInstituteStatus,
  formatPercentile,
  type MarginStatus,
} from "../lib/formatters";
import { CutoffLineChart, type CutoffSeries, type SeriesMarker } from "./CutoffLineChart";

interface CompareDrawerProps {
  open: boolean;
  colleges: readonly EligibleCollege[];
  submittedCategory: string;
  submittedCategories?: readonly string[];
  submittedLevel?: string;
  submittedPercentile: number;
  onClose: () => void;
  onRemoveCollege: (branchCode: string) => void;
  onToggleSave: (college: EligibleCollege) => void;
  getSavedMatch: (
    branchCode: string,
    collegeName: string,
    branchName: string,
  ) => { item: SavedListItem; rank: number } | null;
  savingBranchCode: string | null;
}

const COMPARE_COLORS = [
  "oklch(0.390 0.115 262)", // Deep Gazette Indigo
  "oklch(0.520 0.110 42)", // Burnt Sienna
  "oklch(0.410 0.095 178)", // Spruce Teal
];

const COMPARE_MARKERS: SeriesMarker[] = ["circle", "square", "diamond"];
const COMPARE_DASHES: Array<string | undefined> = [undefined, "5 4", "2 3"];

const MARGIN_STYLES: Record<MarginStatus, string> = {
  safe: "border-safe/30 bg-safe-tint text-safe",
  competitive: "border-competitive/30 bg-competitive-tint text-competitive",
  borderline: "border-borderline/30 bg-borderline-tint text-borderline",
};

function shortenCollegeTitle(collegeName: string): string {
  const commaIdx = collegeName.indexOf(",");
  const base = commaIdx > 12 ? collegeName.slice(0, commaIdx).trim() : collegeName.trim();
  return base.length > 36 ? `${base.slice(0, 35)}…` : base;
}

function formatRankSummary(
  bestRank: number | null | undefined,
  closingRank: number | null | undefined,
): string {
  if (bestRank === null || bestRank === undefined) {
    return "—";
  }
  if (closingRank === null || closingRank === undefined || bestRank === closingRank) {
    return `#${bestRank.toLocaleString("en-IN")}`;
  }
  return `#${bestRank.toLocaleString("en-IN")} – #${closingRank.toLocaleString("en-IN")}`;
}

export function CompareDrawer({
  open,
  colleges,
  submittedCategory,
  submittedCategories = [],
  submittedLevel = "All",
  submittedPercentile,
  onClose,
  onRemoveCollege,
  onToggleSave,
  getSavedMatch,
  savingBranchCode,
}: CompareDrawerProps) {
  const { effectiveCategories, usedDefaultFallback } = useMemo(
    () => resolveEffectiveCategories(submittedCategories, submittedCategory),
    [submittedCategories, submittedCategory],
  );
  const categoriesKey = effectiveCategories.join("|");
  const [categorySelection, setCategorySelection] = useState<{ key: string; category: string }>({
    key: categoriesKey,
    category: effectiveCategories[0] ?? "GOPENS",
  });
  const queryCategory =
    categorySelection.key === categoriesKey &&
    effectiveCategories.includes(categorySelection.category)
      ? categorySelection.category
      : (effectiveCategories[0] ?? "GOPENS");

  const preferredLevel = submittedLevel !== "All" ? submittedLevel : "";
  const categoryInfo = decodeCategory(queryCategory);

  const trendQueries = useQueries({
    queries: colleges.map((college) => ({
      queryKey: ["trends", college.branch_code, queryCategory],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchTrends(college.branch_code, queryCategory, undefined, signal),
      enabled: open && colleges.length > 0,
      staleTime: 10 * 60 * 1000,
    })),
  });

  const yearSet = new Set<number>();
  const levelSet = new Set<string>();
  for (const q of trendQueries) {
    for (const pt of q.data?.trends ?? []) {
      yearSet.add(pt.year);
      levelSet.add(pt.level);
    }
  }
  const availableYears = Array.from(yearSet).sort((a, b) => b - a);
  const availableLevels = Array.from(levelSet).sort((a, b) => {
    if (a === "SL") return -1;
    if (b === "SL") return 1;
    return a.localeCompare(b);
  });

  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [levelSelection, setLevelSelection] = useState<{ preferred: string; level: string }>({
    preferred: preferredLevel,
    level: preferredLevel,
  });
  const selectedLevel =
    levelSelection.preferred === preferredLevel ? levelSelection.level : preferredLevel;

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || colleges.length === 0) {
    return null;
  }

  const activeYear =
    selectedYear !== null && availableYears.includes(selectedYear)
      ? selectedYear
      : (availableYears[0] ?? null);
  const activeLevel = availableLevels.includes(selectedLevel)
    ? selectedLevel
    : (availableLevels[0] ?? "");

  const isLoadingAny = trendQueries.some((q) => q.isLoading);
  const failedColleges = colleges.filter((_, idx) => trendQueries[idx]?.isError);
  const allFailed = colleges.length > 0 && failedColleges.length === colleges.length;

  const roundsSet = new Set<number>();
  let minVal = Infinity;
  let maxVal = -Infinity;

  const series: CutoffSeries[] = colleges
    .map((college, idx) => {
      const query = trendQueries[idx];
      const rawPoints = query?.isError ? [] : (query?.data?.trends ?? []);
      const pointsByRound: Record<number, number> = {};
      for (const pt of rawPoints) {
        if (
          (activeYear === null || pt.year === activeYear) &&
          (!activeLevel || pt.level === activeLevel)
        ) {
          pointsByRound[pt.round] = pt.percentile;
          roundsSet.add(pt.round);
          if (pt.percentile < minVal) minVal = pt.percentile;
          if (pt.percentile > maxVal) maxVal = pt.percentile;
        }
      }
      return {
        id: college.branch_code,
        label: `${shortenCollegeTitle(college.college)} (${college.branch_code})`,
        color: COMPARE_COLORS[idx % COMPARE_COLORS.length] ?? "oklch(0.390 0.115 262)",
        dashArray: COMPARE_DASHES[idx % COMPARE_DASHES.length],
        marker: COMPARE_MARKERS[idx % COMPARE_MARKERS.length] ?? "circle",
        points: pointsByRound,
      };
    })
    .filter((_, idx) => !trendQueries[idx]?.isError);

  const rounds = Array.from(roundsSet).sort((a, b) => a - b);
  const yDomain: [number, number] =
    minVal <= maxVal
      ? [
          Math.max(0, Number((minVal - 1).toFixed(4))),
          Math.min(100, Number((maxVal + 1).toFixed(4))),
        ]
      : [0, 100];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Side-by-side college comparison"
      className="no-print fixed inset-0 z-50 flex justify-end bg-ink/40"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full flex-col overflow-y-auto bg-surface md:max-w-[780px] md:border-l md:border-rule-strong">
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-rule bg-surface px-4 py-4 sm:px-6">
          <div>
            <p className="text-[11.5px] font-semibold tracking-[0.05em] text-accent uppercase">
              Side-by-Side Comparison
            </p>
            <h2 className="mt-0.5 font-display text-[21px] font-semibold text-ink">
              Compare {colleges.length} Selected Choices
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close comparison"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[4px] border border-rule-strong bg-surface text-ink-secondary hover:bg-hover hover:text-ink"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-5 px-4 py-5 sm:px-6">
          <div className="space-y-1 border-l-2 border-accent bg-recessed/70 px-3.5 py-2.5 text-[13px] text-ink-secondary">
            <p>
              Comparing closing cutoffs for{" "}
              <span className="font-semibold text-ink">{categoryInfo.displayText}</span>
              {usedDefaultFallback && (
                <span> (showing General Open State Level when &ldquo;All&rdquo; is selected)</span>
              )}
              .
            </p>
            <p className="text-[12px] text-ink-muted">
              Explorer shows latest 2 years · Chart shows all available years for the selected seat
              level &amp; category.
            </p>
          </div>

          {/* Category, Year and Seat Level controls */}
          {(effectiveCategories.length > 1 ||
            availableYears.length > 0 ||
            availableLevels.length > 0) && (
            <div className="flex flex-wrap items-center gap-4">
              {effectiveCategories.length > 1 && (
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="compare-category-select"
                    className="text-[12px] font-semibold tracking-[0.04em] text-ink-muted uppercase"
                  >
                    Category
                  </label>
                  <select
                    id="compare-category-select"
                    value={queryCategory}
                    onChange={(e) =>
                      setCategorySelection({ key: categoriesKey, category: e.target.value })
                    }
                    className="min-h-[38px] rounded-[4px] border border-rule-strong bg-surface px-2.5 py-1 text-[13px] font-medium text-ink"
                  >
                    {effectiveCategories.map((code) => {
                      const info = decodeCategory(code);
                      return (
                        <option key={code} value={code}>
                          {info.shortLabel && info.shortLabel !== info.code
                            ? `${info.code} · ${info.shortLabel}`
                            : info.code}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              {availableYears.length > 0 && (
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="compare-year-select"
                    className="text-[12px] font-semibold tracking-[0.04em] text-ink-muted uppercase"
                  >
                    Admission Year
                  </label>
                  <select
                    id="compare-year-select"
                    value={activeYear ?? ""}
                    onChange={(e) => setSelectedYear(Number(e.target.value))}
                    className="tabular-nums min-h-[38px] rounded-[4px] border border-rule-strong bg-surface px-2.5 py-1 font-mono text-[13px] font-semibold text-ink"
                  >
                    {availableYears.map((yr) => (
                      <option key={yr} value={yr}>
                        {yr}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {availableLevels.length > 0 && (
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="compare-level-select"
                    className="text-[12px] font-semibold tracking-[0.04em] text-ink-muted uppercase"
                  >
                    Seat Level
                  </label>
                  <select
                    id="compare-level-select"
                    value={activeLevel}
                    onChange={(e) =>
                      setLevelSelection({ preferred: preferredLevel, level: e.target.value })
                    }
                    className="min-h-[38px] rounded-[4px] border border-rule-strong bg-surface px-2.5 py-1 text-[13px] font-medium text-ink"
                  >
                    {availableLevels.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl} · {decodeSeatLevel(lvl)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {/* Shared overlaid SVG chart */}
          <div className="border-y border-rule bg-canvas px-2 py-3 sm:px-3">
            <div className="mb-2 flex items-center justify-between text-[12px] text-ink-secondary">
              <span>
                {activeYear ? `Admission ${activeYear}` : "CAP Round Cutoffs"}
                {activeLevel ? ` · ${decodeSeatLevel(activeLevel)}` : ""}
              </span>
              <span className="tabular-nums font-mono">
                Your score: {formatPercentile(submittedPercentile)}
              </span>
            </div>

            {isLoadingAny ? (
              <div className="h-[240px] w-full animate-pulse rounded-[6px] bg-recessed" aria-busy="true" />
            ) : allFailed ? (
              <p role="alert" className="py-8 text-center text-[13.5px] text-danger">
                Couldn&apos;t load cutoff history for the selected colleges right now.
              </p>
            ) : rounds.length === 0 ? (
              <div className="space-y-2 py-8 text-center">
                <p className="text-[13.5px] text-ink-secondary">
                  No overlapping CAP round records found for this year and seat level. Try switching
                  Admission Year or Seat Level above.
                </p>
                {failedColleges.length > 0 && (
                  <p role="alert" className="text-[12.5px] text-danger">
                    Couldn&apos;t load cutoff history for{" "}
                    <span className="font-semibold">
                      {failedColleges.map((c) => shortenCollegeTitle(c.college)).join(", ")}
                    </span>{" "}
                    right now.
                  </p>
                )}
              </div>
            ) : (
              <>
                <CutoffLineChart
                  rounds={rounds}
                  series={series}
                  yDomain={yDomain}
                  referenceValue={submittedPercentile}
                  referenceLabel="Your %ile"
                  ariaLabel="Side-by-side CAP round cutoff comparison chart"
                />
                {failedColleges.length > 0 && (
                  <p role="alert" className="mt-2 text-[12.5px] text-danger">
                    Couldn&apos;t load cutoff history for{" "}
                    <span className="font-semibold">
                      {failedColleges.map((c) => shortenCollegeTitle(c.college)).join(", ")}
                    </span>{" "}
                    right now.
                  </p>
                )}
                {(() => {
                  const noDataColleges = colleges.filter((_, idx) => {
                    if (trendQueries[idx]?.isError) return false;
                    const rawPoints = trendQueries[idx]?.data?.trends ?? [];
                    return !rawPoints.some(
                      (pt) =>
                        (activeYear === null || pt.year === activeYear) &&
                        (!activeLevel || pt.level === activeLevel),
                    );
                  });
                  if (noDataColleges.length === 0) return null;
                  return (
                    <p className="mt-2 text-[12px] text-ink-secondary">
                      No past round records for{" "}
                      <span className="font-semibold text-ink">
                        {noDataColleges.map((c) => shortenCollegeTitle(c.college)).join(", ")}
                      </span>{" "}
                      under <span className="font-medium text-ink">{activeLevel || "this level"}</span> in{" "}
                      <span className="font-medium text-ink">{activeYear ?? "this year"}</span> — try
                      switching Seat Level or Admission Year.
                    </p>
                  );
                })()}
              </>
            )}
          </div>

          {/* Side-by-side comparison matrix */}
          <div className="overflow-x-auto rounded-[6px] border border-rule">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-rule bg-recessed">
                  <th className="w-36 px-3 py-2.5 text-[11.5px] font-semibold tracking-[0.04em] text-ink-muted uppercase">
                    Attribute
                  </th>
                  {colleges.map((c, idx) => (
                    <th key={c.branch_code} className="min-w-[170px] px-3 py-2.5 align-top">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span
                            className="inline-block h-2 w-2 rounded-full mr-1.5"
                            style={{
                              backgroundColor:
                                COMPARE_COLORS[idx % COMPARE_COLORS.length] ?? "#1d4ed8",
                            }}
                          />
                          <span className="font-semibold text-ink">{c.college}</span>
                        </div>
                        {colleges.length > 2 && (
                          <button
                            type="button"
                            aria-label={`Remove ${c.college} from comparison`}
                            onClick={() => onRemoveCollege(c.branch_code)}
                            className="rounded p-0.5 text-ink-muted hover:bg-hover hover:text-ink"
                          >
                            <X size={14} />
                          </button>
                        )}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-rule bg-surface">
                <tr>
                  <th className="bg-canvas px-3 py-2.5 font-medium text-ink-secondary">Branch</th>
                  {colleges.map((c) => (
                    <td key={c.branch_code} className="px-3 py-2.5 text-ink">
                      {c.branch}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th className="bg-canvas px-3 py-2.5 font-medium text-ink-secondary">
                    Choice Code
                  </th>
                  {colleges.map((c) => (
                    <td
                      key={c.branch_code}
                      className="tabular-nums px-3 py-2.5 font-mono text-ink-secondary"
                    >
                      {c.branch_code}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th className="bg-canvas px-3 py-2.5 font-medium text-ink-secondary">
                    Institute Status
                  </th>
                  {colleges.map((c) => (
                    <td key={c.branch_code} className="px-3 py-2.5 text-ink-secondary">
                      {formatInstituteStatus(c.status) ?? "—"}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th className="bg-canvas px-3 py-2.5 font-medium text-ink-secondary">Division</th>
                  {colleges.map((c) => (
                    <td key={c.branch_code} className="px-3 py-2.5 text-ink-secondary">
                      {c.division ?? "—"}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th className="bg-canvas px-3 py-2.5 font-medium text-ink-secondary">
                    Cutoff Range
                  </th>
                  {colleges.map((c) => (
                    <td key={c.branch_code} className="tabular-nums px-3 py-2.5 font-mono text-ink">
                      <div>{formatPercentile(c.min_cutoff)}</div>
                      <div className="font-semibold">to {formatPercentile(c.max_cutoff)}</div>
                    </td>
                  ))}
                </tr>
                <tr>
                  <th className="bg-canvas px-3 py-2.5 font-medium text-ink-secondary">
                    Merit Rank Range
                  </th>
                  {colleges.map((c) => (
                    <td
                      key={c.branch_code}
                      className="tabular-nums px-3 py-2.5 font-mono text-ink-secondary"
                    >
                      {formatRankSummary(c.best_merit_rank, c.closing_merit_rank)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th className="bg-canvas px-3 py-2.5 font-medium text-ink-secondary">
                    Your Margin
                  </th>
                  {colleges.map((c) => {
                    const margin = assessCutoffMargin(
                      submittedPercentile,
                      c.min_cutoff,
                      c.max_cutoff,
                    );
                    return (
                      <td key={c.branch_code} className="px-3 py-2.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-0.5 text-[12px] font-medium whitespace-nowrap ${MARGIN_STYLES[margin.status]}`}
                        >
                          <span aria-hidden="true">{margin.symbol}</span>
                          <span>{margin.label}</span>
                        </span>
                      </td>
                    );
                  })}
                </tr>
                <tr>
                  <th className="bg-canvas px-3 py-2.5 font-medium text-ink-secondary">
                    Option Form
                  </th>
                  {colleges.map((c) => {
                    const savedMatch = getSavedMatch(c.branch_code, c.college, c.branch);
                    const isBusy = savingBranchCode === c.branch_code;
                    return (
                      <td key={c.branch_code} className="px-3 py-2.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onToggleSave(c)}
                          className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-[4px] border px-2.5 py-1 text-[12.5px] font-medium transition-colors disabled:opacity-60 ${
                            savedMatch
                              ? "border-accent/40 bg-accent-tint text-accent hover:bg-hover"
                              : "border-rule-strong bg-surface text-ink hover:bg-recessed"
                          }`}
                        >
                          {savedMatch ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
                          <span>
                            {isBusy ? "Saving…" : savedMatch ? `Saved #${savedMatch.rank}` : "Save"}
                          </span>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
