import { Search, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { parseSmartSearchQuery } from "../api/client";
import { ApiClientError } from "../api/errors";
import type { AiParseQueryResponse, AiParseSource, SortByOption } from "../api/types";
import { decodeCategory, decodeSeatLevel } from "../lib/categoryLabels";
import type { ExplorerFilters } from "../lib/urlFilters";

export interface AppliedSmartFields {
  percentile: boolean;
  categories: boolean;
  branches: boolean;
  division: boolean;
  level: boolean;
  instituteType: boolean;
  search: boolean;
  sortBy: boolean;
}

export interface SmartSearchMeta {
  source: AiParseSource;
  clarifications: string[];
  appliedFields: AppliedSmartFields;
}

interface FilterChip {
  key: string;
  label: string;
  code?: string;
  shortLabel?: string;
  mono?: boolean;
  isBranch?: boolean;
  onRemove?: () => void;
}

interface SmartSearchBarProps {
  filters: ExplorerFilters;
  meta: SmartSearchMeta | null;
  onParsedResult: (result: AiParseQueryResponse) => void;
  onRemoveChip: (
    kind:
      | "percentile"
      | "category"
      | "branch"
      | "division"
      | "level"
      | "instituteType"
      | "search"
      | "sortBy",
    value?: string,
  ) => void;
  onDismissNotice: () => void;
  embedded?: boolean;
  defaultCategory?: string;
  filtersExpanded?: boolean;
  activeFilterCount?: number;
  onToggleFilters?: () => void;
}

const MAX_VISIBLE_BRANCH_CHIPS = 3;

const SORT_CHIP_LABELS: Record<SortByOption, string> = {
  max_cutoff_desc: "Highest Max Cutoff",
  min_cutoff_desc: "Highest Min Cutoff",
  closest_match: "Closest to My Score",
};

function formatCompactPercentile(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "95";
  if (trimmed.includes(".")) {
    const stripped = trimmed.replace(/\.?0+$/, "");
    return stripped || "0";
  }
  return trimmed;
}

export function SmartSearchBar({
  filters,
  meta,
  onParsedResult,
  onRemoveChip,
  onDismissNotice,
  embedded = false,
  defaultCategory = "GOPENS",
  filtersExpanded = false,
  activeFilterCount = 0,
  onToggleFilters,
}: SmartSearchBarProps) {
  const [queryText, setQueryText] = useState("");
  const [isParsing, setIsParsing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showAllBranches, setShowAllBranches] = useState(false);
  const activeAbortRef = useRef<AbortController | null>(null);

  const branchesKey = filters.branches.join("|");
  useEffect(() => {
    setShowAllBranches(false);
  }, [branchesKey]);

  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
    };
  }, []);

  const { chips, branchChips, hiddenBranchCount } = useMemo(() => {
    const list: FilterChip[] = [];
    const branches: FilterChip[] = [];
    const pctText = `${formatCompactPercentile(filters.percentileText)}%ile`;
    const isCustomPercentile = filters.percentile !== 95;

    list.push({
      key: "percentile",
      label: pctText,
      mono: true,
      onRemove:
        isCustomPercentile || meta?.appliedFields.percentile
          ? () => onRemoveChip("percentile")
          : undefined,
    });

    if (filters.categories.length > 0) {
      for (const code of filters.categories) {
        const info = decodeCategory(code);
        list.push({
          key: `cat:${code}`,
          label: code,
          code: info.code,
          shortLabel:
            info.shortLabel && info.shortLabel !== info.code ? info.shortLabel : undefined,
          mono: true,
          onRemove: () => onRemoveChip("category", code),
        });
      }
    } else if (filters.category !== "All") {
      const info = decodeCategory(filters.category);
      const isRemovable =
        filters.category !== defaultCategory || Boolean(meta?.appliedFields.categories);
      list.push({
        key: `cat:${filters.category}`,
        label: filters.category,
        code: info.code,
        shortLabel: info.shortLabel && info.shortLabel !== info.code ? info.shortLabel : undefined,
        mono: true,
        onRemove: isRemovable ? () => onRemoveChip("category", filters.category) : undefined,
      });
    } else {
      list.push({
        key: "cat:All",
        label: "All Categories",
      });
    }

    if (filters.branches.length > 0) {
      for (const branchName of filters.branches) {
        branches.push({
          key: `br:${branchName}`,
          label: branchName,
          isBranch: true,
          onRemove: () => onRemoveChip("branch", branchName),
        });
      }
    } else if (filters.branch !== "All") {
      branches.push({
        key: `br:${filters.branch}`,
        label: filters.branch,
        isBranch: true,
        onRemove: () => onRemoveChip("branch", filters.branch),
      });
    }

    if (filters.division !== "All") {
      list.push({
        key: "division",
        label: filters.division,
        onRemove: () => onRemoveChip("division"),
      });
    } else {
      list.push({
        key: "division:All",
        label: "All Divisions",
      });
    }

    if (filters.level !== "All") {
      list.push({
        key: "level",
        label: `${filters.level} · ${decodeSeatLevel(filters.level)}`,
        code: filters.level,
        shortLabel: decodeSeatLevel(filters.level),
        mono: true,
        onRemove: () => onRemoveChip("level"),
      });
    }

    if (filters.instituteType !== "All") {
      list.push({
        key: "instituteType",
        label: filters.instituteType,
        onRemove: () => onRemoveChip("instituteType"),
      });
    }

    if (filters.search.trim()) {
      list.push({
        key: "search",
        label: `"${filters.search.trim()}"`,
        onRemove: () => onRemoveChip("search"),
      });
    }

    if (filters.sortBy !== "max_cutoff_desc") {
      list.push({
        key: "sortBy",
        label: SORT_CHIP_LABELS[filters.sortBy],
        onRemove: () => onRemoveChip("sortBy"),
      });
    }

    const hidden =
      !showAllBranches && branches.length > MAX_VISIBLE_BRANCH_CHIPS
        ? branches.length - MAX_VISIBLE_BRANCH_CHIPS
        : 0;
    const visibleBranches = hidden > 0 ? branches.slice(0, MAX_VISIBLE_BRANCH_CHIPS) : branches;

    return { chips: list, branchChips: visibleBranches, hiddenBranchCount: hidden };
  }, [filters, meta, defaultCategory, onRemoveChip, showAllBranches]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const cleaned = queryText.trim();
    if (cleaned.length < 2) {
      setErrorMessage("Enter a short search phrase (at least 2 characters).");
      return;
    }

    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;

    setErrorMessage(null);
    setIsParsing(true);
    try {
      const result = await parseSmartSearchQuery(cleaned, controller.signal);
      if (activeAbortRef.current === controller) {
        onParsedResult(result);
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (err instanceof ApiClientError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage("Smart search couldn't read that search right now. Try Edit filters.");
      }
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
        setIsParsing(false);
      }
    }
  }

  function renderChip(chip: FilterChip) {
    const isReadOnly = !chip.onRemove;
    return (
      <span
        key={chip.key}
        className={`inline-flex max-w-full items-center gap-1 rounded-[4px] border px-2 py-0.5 text-[12px] font-medium ${
          isReadOnly
            ? "border-rule bg-canvas text-ink-secondary"
            : "border-rule-strong bg-recessed text-ink"
        }`}
      >
        {chip.code ? (
          <span className="truncate">
            <span className="tabular-nums font-mono">{chip.code}</span>
            {chip.shortLabel && (
              <span className={isReadOnly ? "text-ink-muted" : "text-ink-secondary"}>
                {" "}
                · {chip.shortLabel}
              </span>
            )}
          </span>
        ) : (
          <span className={chip.mono ? "tabular-nums font-mono" : "truncate"}>{chip.label}</span>
        )}
        {chip.onRemove && (
          <button
            type="button"
            aria-label={`Remove ${chip.label} filter`}
            onClick={chip.onRemove}
            className="rounded p-0.5 text-ink-muted hover:bg-hover hover:text-ink"
          >
            <X size={12} />
          </button>
        )}
      </span>
    );
  }

  const allChips = [...chips, ...branchChips];

  const innerContent = (
    <>
      {/* Row 1: Smart Search input + Search + Edit filters */}
      <div className="px-4 py-3 sm:px-5">
        <form onSubmit={(e) => void handleSubmit(e)} noValidate>
          <label htmlFor="smart-search-input" className="sr-only">
            Smart Search
          </label>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex flex-1 items-center">
              <Search size={15} className="pointer-events-none absolute left-3 text-ink-muted" />
              <input
                id="smart-search-input"
                type="text"
                maxLength={300}
                value={queryText}
                onChange={(e) => {
                  setQueryText(e.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder='Try: "96.4%ile, OBC male Pune, CS or IT autonomous"'
                className="min-h-[44px] w-full rounded-[6px] border border-rule-strong bg-surface py-2 pr-9 pl-9 text-[14px] text-ink placeholder:text-ink-muted"
              />
              {queryText && (
                <button
                  type="button"
                  aria-label="Clear smart search text"
                  onClick={() => {
                    setQueryText("");
                    setErrorMessage(null);
                  }}
                  className="absolute right-2 rounded p-1 text-ink-muted hover:text-ink"
                >
                  <X size={15} />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={isParsing}
                className="min-h-[44px] flex-1 shrink-0 rounded-[4px] bg-accent px-4 py-2 text-[14px] font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-60 sm:flex-none"
              >
                {isParsing ? "Searching…" : "Search"}
              </button>

              {onToggleFilters && (
                <button
                  type="button"
                  aria-expanded={filtersExpanded}
                  onClick={onToggleFilters}
                  className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[4px] border px-3 py-2 text-[13px] font-medium transition-colors ${
                    filtersExpanded
                      ? "border-accent bg-accent-tint text-accent"
                      : "border-rule-strong bg-surface text-ink hover:bg-hover"
                  }`}
                >
                  <SlidersHorizontal size={14} />
                  <span>Edit filters</span>
                  {activeFilterCount > 0 && (
                    <span className="tabular-nums inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 font-mono text-[10.5px] font-bold text-accent-ink">
                      {activeFilterCount}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>
        </form>

        {errorMessage && (
          <p role="alert" className="mt-2 text-[13px] font-medium text-danger">
            {errorMessage}
          </p>
        )}
      </div>

      {/* Row 2: Active filter chips + calm notes (hairline divider inside same card) */}
      <div className="space-y-2 border-t border-rule px-4 py-2.5 sm:px-5">
        <div aria-label="Active filters" className="flex flex-wrap items-center gap-1.5">
          {allChips.map(renderChip)}
          {hiddenBranchCount > 0 && (
            <button
              type="button"
              onClick={() => setShowAllBranches(true)}
              className="inline-flex items-center rounded-[4px] border border-rule-strong bg-surface px-2 py-0.5 text-[12px] font-medium text-accent hover:bg-accent-tint"
            >
              +{hiddenBranchCount} more
            </button>
          )}
          {showAllBranches && filters.branches.length > MAX_VISIBLE_BRANCH_CHIPS && (
            <button
              type="button"
              onClick={() => setShowAllBranches(false)}
              className="inline-flex items-center rounded-[4px] border border-rule-strong bg-surface px-2 py-0.5 text-[12px] font-medium text-ink-secondary hover:bg-hover"
            >
              Show fewer
            </button>
          )}
        </div>

        {meta?.source === "basic" && (
          <p
            role="status"
            aria-live="polite"
            className="rounded-[4px] border border-rule border-l-2 border-l-ink-muted bg-recessed px-3 py-1.5 text-[12.5px] text-ink-secondary"
          >
            Smart search is busy right now, so we matched the clear details from your text.
          </p>
        )}

        {meta && meta.clarifications.length > 0 && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-start justify-between gap-2 rounded-[4px] border border-rule border-l-2 border-l-ink bg-recessed px-3 py-1.5 text-[12.5px] text-ink-secondary"
          >
            <ul className="space-y-0.5">
              {meta.clarifications.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
            <button
              type="button"
              aria-label="Dismiss notes"
              onClick={onDismissNotice}
              className="shrink-0 rounded p-0.5 text-ink-muted hover:bg-hover hover:text-ink"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>
    </>
  );

  if (embedded) {
    return innerContent;
  }

  return (
    <section
      aria-label="Smart search"
      className="no-print mb-3 rounded-[6px] border border-rule-strong bg-surface"
    >
      {innerContent}
    </section>
  );
}
