import { Check, Search, Share2, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { CatalogFiltersResponse, SortByOption } from "../api/types";
import { decodeCategory, decodeSeatLevel } from "../lib/categoryLabels";
import { parsePercentileInput, sanitizePercentileInput } from "../lib/formatters";
import type { ExplorerFilters } from "../lib/urlFilters";
import { SearchableSelect, type SelectOption } from "./SearchableSelect";

interface FilterBarProps {
  catalog: CatalogFiltersResponse | undefined;
  catalogLoading: boolean;
  catalogError: string | null;
  onRetryCatalog: () => void;
  activeFilters: ExplorerFilters;
  onApplyFilters: (next: ExplorerFilters) => void;
  embedded?: boolean;
}

const PRIORITY_CATEGORIES = ["GOPENS", "GOPENH", "GOBCS", "GOBCH", "LOPENS", "LOPENH", "TFWS", "EWS"];

const SORT_LABELS: Record<SortByOption, string> = {
  max_cutoff_desc: "Highest Max Cutoff",
  min_cutoff_desc: "Highest Min Cutoff",
  closest_match: "Closest to My Score",
};

export function FilterBar({
  catalog,
  catalogLoading,
  catalogError,
  onRetryCatalog,
  activeFilters,
  onApplyFilters,
  embedded = false,
}: FilterBarProps) {
  const [draftPercentile, setDraftPercentile] = useState(activeFilters.percentileText);
  const [draftCategory, setDraftCategory] = useState(activeFilters.category);
  const [draftCategories, setDraftCategories] = useState<string[]>(activeFilters.categories);
  const [draftBranch, setDraftBranch] = useState(activeFilters.branch);
  const [draftBranches, setDraftBranches] = useState<string[]>(activeFilters.branches);
  const [draftDivision, setDraftDivision] = useState(activeFilters.division);
  const [draftLevel, setDraftLevel] = useState(activeFilters.level);
  const [draftSearch, setDraftSearch] = useState(activeFilters.search);
  const [draftInstituteType, setDraftInstituteType] = useState(activeFilters.instituteType);
  const [draftSortBy, setDraftSortBy] = useState<SortByOption>(activeFilters.sortBy);
  const [percentileError, setPercentileError] = useState<string | null>(null);
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const activeCategoriesKey = JSON.stringify(activeFilters.categories);
  const activeBranchesKey = JSON.stringify(activeFilters.branches);

  useEffect(() => {
    setDraftPercentile(activeFilters.percentileText);
    setDraftCategory(activeFilters.category);
    setDraftCategories(JSON.parse(activeCategoriesKey) as string[]);
    setDraftBranch(activeFilters.branch);
    setDraftBranches(JSON.parse(activeBranchesKey) as string[]);
    setDraftDivision(activeFilters.division);
    setDraftLevel(activeFilters.level);
    setDraftSearch(activeFilters.search);
    setDraftInstituteType(activeFilters.instituteType);
    setDraftSortBy(activeFilters.sortBy);
    setPercentileError(null);
  }, [
    activeFilters.percentileText,
    activeFilters.category,
    activeCategoriesKey,
    activeFilters.branch,
    activeBranchesKey,
    activeFilters.division,
    activeFilters.level,
    activeFilters.search,
    activeFilters.instituteType,
    activeFilters.sortBy,
  ]);

  const categoryOptions: SelectOption[] = useMemo(() => {
    const rawCats = catalog?.categories ?? ["GOPENS", "GOBCS", "TFWS", "EWS"];
    const unique = Array.from(new Set(rawCats.filter((c) => c !== "All")));
    unique.sort((a, b) => {
      const idxA = PRIORITY_CATEGORIES.indexOf(a);
      const idxB = PRIORITY_CATEGORIES.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.localeCompare(b);
    });

    const decoded = unique.map((code) => {
      const info = decodeCategory(code);
      return {
        value: code,
        code: info.code,
        label: info.label,
        keywords: `${info.code} ${info.label}`,
      };
    });

    return [
      {
        value: "All",
        code: "All",
        label: "All Categories",
        keywords: "all general reserved",
      },
      ...decoded,
    ];
  }, [catalog?.categories]);

  const branchOptions: SelectOption[] = useMemo(() => {
    const raw = catalog?.branches ?? [];
    return [
      { value: "All", label: "All Branches" },
      ...raw.filter((b) => b !== "All").map((b) => ({ value: b, label: b })),
    ];
  }, [catalog?.branches]);

  const levelOptions = useMemo(() => {
    const levels = catalog?.levels ?? [];
    return ["All", ...levels.filter((lvl) => lvl !== "All")];
  }, [catalog?.levels]);

  const divisionOptions: SelectOption[] = useMemo(() => {
    const raw = catalog?.divisions ?? [];
    return [
      { value: "All", label: "All Divisions" },
      ...raw.filter((d) => d !== "All").map((d) => ({ value: d, label: d })),
    ];
  }, [catalog?.divisions]);

  const instituteTypeOptions = useMemo(() => {
    const types = catalog?.institute_types ?? [];
    return ["All", ...types.filter((t) => t !== "All")];
  }, [catalog?.institute_types]);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const numeric = parsePercentileInput(draftPercentile);
    if (numeric === null) {
      setPercentileError("Enter a percentile between 0 and 100 (up to 7 decimal places).");
      return;
    }
    setPercentileError(null);
    const nextCategory =
      draftCategories.length === 1 ? draftCategories[0]! : draftCategory;
    const nextCategories = draftCategories.length > 1 ? draftCategories : [];
    const nextBranch = draftBranches.length === 1 ? draftBranches[0]! : draftBranch;
    const nextBranches = draftBranches.length > 1 ? draftBranches : [];
    onApplyFilters({
      percentileText: draftPercentile.trim(),
      percentile: numeric,
      category: nextCategory,
      categories: nextCategories,
      branch: nextBranch,
      branches: nextBranches,
      division: draftDivision,
      level: draftLevel,
      search: draftSearch.trim(),
      instituteType: draftInstituteType,
      sortBy: draftSortBy,
      page: 1,
      pageSize: activeFilters.pageSize,
    });
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setMobileExpanded(false);
    }
  }

  async function handleShareSearch() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(false);
    }
  }

  const activeFilterCount =
    (activeFilters.branch !== "All" || activeFilters.branches.length > 0 ? 1 : 0) +
    (activeFilters.division !== "All" ? 1 : 0) +
    (activeFilters.level !== "All" ? 1 : 0) +
    (activeFilters.instituteType !== "All" ? 1 : 0) +
    (activeFilters.search.trim() ? 1 : 0) +
    (activeFilters.sortBy !== "max_cutoff_desc" ? 1 : 0);

  const displayedCategoryValue =
    draftCategories.length === 1 ? draftCategories[0]! : draftCategory;
  const categoryOverrideLabel =
    draftCategories.length > 1 ? `${draftCategories.length} selected` : undefined;

  const displayedBranchValue = draftBranches.length === 1 ? draftBranches[0]! : draftBranch;
  const branchOverrideLabel =
    draftBranches.length > 1 ? `${draftBranches.length} selected` : undefined;

  const showAllCategoryWarning = draftCategory === "All" && draftCategories.length === 0;

  const content = (
    <>
      {catalogError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-rule bg-danger-tint px-4 py-2.5 text-[13px] text-danger"
        >
          <span>{catalogError}</span>
          <button
            type="button"
            onClick={onRetryCatalog}
            className="min-h-[34px] rounded-[4px] border border-danger/40 bg-surface px-3 py-1 text-[12.5px] font-medium text-danger hover:bg-hover"
          >
            Retry
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className={embedded ? "px-4 py-3.5 sm:px-5 sm:py-4" : "p-4 sm:p-5"} noValidate>
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-12 md:items-end">
          <div className="md:col-span-3">
            <label
              htmlFor="percentile-input"
              className="mb-1.5 block text-[11.5px] font-semibold tracking-[0.04em] text-ink-muted uppercase"
            >
              MHT-CET Percentile
            </label>
            <input
              id="percentile-input"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={draftPercentile}
              onChange={(e) => {
                setDraftPercentile(sanitizePercentileInput(e.target.value));
                if (percentileError) setPercentileError(null);
              }}
              placeholder="e.g. 99.4821500"
              aria-invalid={Boolean(percentileError)}
              className="tabular-nums min-h-[44px] w-full rounded-[6px] border border-rule-strong bg-surface px-3 py-2 font-mono text-[16px] font-semibold text-ink placeholder:font-normal placeholder:text-ink-muted"
            />
          </div>

          <div className="md:col-span-4">
            <SearchableSelect
              label="Seat Category"
              value={displayedCategoryValue}
              overrideLabel={categoryOverrideLabel}
              options={categoryOptions}
              onChange={(val) => {
                setDraftCategory(val);
                setDraftCategories([]);
              }}
              searchPlaceholder="Search code (GOPENS, LOBCH) or name…"
              disabled={catalogLoading && !catalog}
            />
          </div>

          {/* Collapsible toggle for secondary filters on mobile when standalone */}
          {!embedded && (
            <div className="md:hidden">
              <button
                type="button"
                onClick={() => setMobileExpanded((prev) => !prev)}
                aria-expanded={mobileExpanded}
                className="flex min-h-[40px] items-center gap-1.5 rounded-[4px] border border-rule-strong bg-recessed px-3 py-1.5 text-[12.5px] font-medium text-ink hover:bg-hover"
              >
                <SlidersHorizontal size={14} />
                <span>{mobileExpanded ? "Fewer filters" : "More filters"}</span>
                {activeFilterCount > 0 && !mobileExpanded && (
                  <span className="ml-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-accent px-1 font-mono text-[10px] font-bold text-accent-ink">
                    {activeFilterCount}
                  </span>
                )}
              </button>
            </div>
          )}

          {/* 5 secondary filters */}
          <div className={`${embedded || mobileExpanded ? "contents" : "hidden"} md:contents`}>
            <div className="md:col-span-3">
              <SearchableSelect
                label="Engineering Branch"
                value={displayedBranchValue}
                overrideLabel={branchOverrideLabel}
                options={branchOptions}
                onChange={(val) => {
                  setDraftBranch(val);
                  setDraftBranches([]);
                }}
                searchPlaceholder="Filter branches…"
                disabled={catalogLoading && !catalog}
              />
            </div>

            <div className="md:col-span-2">
              <SearchableSelect
                label="Division"
                value={draftDivision}
                options={divisionOptions}
                onChange={setDraftDivision}
                searchPlaceholder="Filter division…"
                disabled={catalogLoading && !catalog}
              />
            </div>

            {/* Second filter row: College/Code Search, Institute Type, Seat Level, Sort Order */}
            <div className="md:col-span-4">
              <label
                htmlFor="college-search-input"
                className="mb-1.5 block text-[11.5px] font-semibold tracking-[0.04em] text-ink-muted uppercase"
              >
                College or Choice Code
              </label>
              <div className="relative flex items-center">
                <Search size={15} className="pointer-events-none absolute left-3 text-ink-muted" />
                <input
                  id="college-search-input"
                  type="text"
                  maxLength={100}
                  value={draftSearch}
                  onChange={(e) => setDraftSearch(e.target.value)}
                  placeholder="Search COEP, VJTI, PICT, or DTE code…"
                  className="min-h-[44px] w-full rounded-[6px] border border-rule-strong bg-surface py-2 pr-9 pl-9 text-[14px] text-ink placeholder:text-ink-muted"
                />
                {draftSearch && (
                  <button
                    type="button"
                    aria-label="Clear college search"
                    onClick={() => setDraftSearch("")}
                    className="absolute right-2 rounded p-1 text-ink-muted hover:text-ink"
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="institute-type-select"
                className="mb-1.5 block text-[11.5px] font-semibold tracking-[0.04em] text-ink-muted uppercase"
              >
                Institute Type
              </label>
              <select
                id="institute-type-select"
                value={draftInstituteType}
                onChange={(e) => setDraftInstituteType(e.target.value)}
                disabled={catalogLoading && !catalog}
                className="min-h-[44px] w-full rounded-[6px] border border-rule-strong bg-surface px-3 py-2 text-[14px] font-medium text-ink disabled:opacity-60"
              >
                {instituteTypeOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt === "All" ? "All Institutes" : opt}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="seat-level-select"
                className="mb-1.5 block text-[11.5px] font-semibold tracking-[0.04em] text-ink-muted uppercase"
              >
                Seat Level
              </label>
              <select
                id="seat-level-select"
                value={draftLevel}
                onChange={(e) => setDraftLevel(e.target.value)}
                disabled={catalogLoading && !catalog}
                className="min-h-[44px] w-full rounded-[6px] border border-rule-strong bg-surface px-3 py-2 text-[14px] font-medium text-ink disabled:opacity-60"
              >
                {levelOptions.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl === "All" ? "All Seat Levels" : `${lvl} · ${decodeSeatLevel(lvl)}`}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="sort-by-select"
                className="mb-1.5 block text-[11.5px] font-semibold tracking-[0.04em] text-ink-muted uppercase"
              >
                Sort Results
              </label>
              <select
                id="sort-by-select"
                value={draftSortBy}
                onChange={(e) => setDraftSortBy(e.target.value as SortByOption)}
                className="min-h-[44px] w-full rounded-[6px] border border-rule-strong bg-surface px-3 py-2 text-[14px] font-medium text-ink"
              >
                {(Object.entries(SORT_LABELS) as Array<[SortByOption, string]>).map(
                  ([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ),
                )}
              </select>
            </div>
          </div>
        </div>

        {percentileError && (
          <p role="alert" className="mt-2 text-[13px] font-medium text-danger">
            {percentileError}
          </p>
        )}

        {showAllCategoryWarning && (
          <p className="mt-3 rounded-[4px] border border-competitive/30 bg-competitive-tint px-3 py-2 text-[12.5px] text-competitive">
            <strong>Note:</strong> Selecting &ldquo;All&rdquo; mixes General, Reserved, Defence,
            PWD, and Orphan cutoffs together. Pick your exact CET seat code for accurate
            eligibility.
          </p>
        )}

        <div className="mt-4 flex flex-col gap-2.5 border-t border-rule pt-3.5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[12.5px] text-ink-muted">
            Enter up to 7 decimal places · {SORT_LABELS[draftSortBy]}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleShareSearch}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[4px] border border-rule-strong bg-surface px-3.5 py-2 text-[13.5px] font-medium text-ink transition-colors hover:bg-hover sm:flex-none"
            >
              {copiedLink ? <Check size={15} className="text-safe" /> : <Share2 size={15} />}
              <span>{copiedLink ? "Link copied" : "Share Search"}</span>
            </button>

            <button
              type="submit"
              className="min-h-[44px] flex-1 rounded-[4px] bg-accent px-5 py-2 text-[14px] font-semibold text-accent-ink transition-colors hover:bg-accent-hover sm:flex-none"
            >
              Find Colleges
            </button>
          </div>
        </div>
      </form>
    </>
  );

  if (embedded) {
    return <div aria-label="Eligibility filters">{content}</div>;
  }

  return (
    <section
      aria-label="Eligibility filters"
      className="no-print rounded-[6px] border border-rule-strong bg-surface"
    >
      {content}
    </section>
  );
}
