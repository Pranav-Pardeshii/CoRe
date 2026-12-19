import { Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { parseSmartSearchQuery } from "../api/client";
import { ApiClientError } from "../api/errors";
import type { AiParseQueryResponse, AiParseSource, SortByOption } from "../api/types";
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

interface SmartFilterChip {
  key: string;
  label: string;
  mono?: boolean;
  onRemove: () => void;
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
}

const SORT_CHIP_LABELS: Record<SortByOption, string> = {
  max_cutoff_desc: "Highest Max Cutoff",
  min_cutoff_desc: "Highest Min Cutoff",
  closest_match: "Closest to My Score",
};

export function SmartSearchBar({
  filters,
  meta,
  onParsedResult,
  onRemoveChip,
  onDismissNotice,
}: SmartSearchBarProps) {
  const [queryText, setQueryText] = useState("");
  const [isParsing, setIsParsing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
    };
  }, []);

  const chips: SmartFilterChip[] = useMemo(() => {
    const list: SmartFilterChip[] = [];
    const fields = meta?.appliedFields;

    if (fields?.percentile) {
      list.push({
        key: "percentile",
        label: `${filters.percentileText}%ile`,
        mono: true,
        onRemove: () => onRemoveChip("percentile"),
      });
    }

    if (filters.categories.length > 1) {
      for (const code of filters.categories) {
        list.push({
          key: `cat:${code}`,
          label: code,
          mono: true,
          onRemove: () => onRemoveChip("category", code),
        });
      }
    } else if (fields?.categories && filters.category !== "All") {
      list.push({
        key: `cat:${filters.category}`,
        label: filters.category,
        mono: true,
        onRemove: () => onRemoveChip("category", filters.category),
      });
    }

    if (filters.branches.length > 1) {
      for (const branchName of filters.branches) {
        list.push({
          key: `br:${branchName}`,
          label: branchName,
          onRemove: () => onRemoveChip("branch", branchName),
        });
      }
    } else if (fields?.branches && filters.branch !== "All") {
      list.push({
        key: `br:${filters.branch}`,
        label: filters.branch,
        onRemove: () => onRemoveChip("branch", filters.branch),
      });
    }

    if (fields?.division && filters.division !== "All") {
      list.push({
        key: "division",
        label: filters.division,
        onRemove: () => onRemoveChip("division"),
      });
    }

    if (fields?.level && filters.level !== "All") {
      list.push({
        key: "level",
        label: filters.level,
        mono: true,
        onRemove: () => onRemoveChip("level"),
      });
    }

    if (fields?.instituteType && filters.instituteType !== "All") {
      list.push({
        key: "instituteType",
        label: filters.instituteType,
        onRemove: () => onRemoveChip("instituteType"),
      });
    }

    if (fields?.search && filters.search.trim()) {
      list.push({
        key: "search",
        label: `"${filters.search.trim()}"`,
        onRemove: () => onRemoveChip("search"),
      });
    }

    if (fields?.sortBy && filters.sortBy !== "max_cutoff_desc") {
      list.push({
        key: "sortBy",
        label: SORT_CHIP_LABELS[filters.sortBy],
        onRemove: () => onRemoveChip("sortBy"),
      });
    }

    return list;
  }, [filters, meta, onRemoveChip]);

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
        setErrorMessage("Smart search couldn't read that search right now. Try the filters below.");
      }
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
        setIsParsing(false);
      }
    }
  }

  return (
    <section
      aria-label="Smart search"
      className="no-print mb-3 rounded-[6px] border border-rule-strong bg-surface p-4 sm:px-5 sm:py-3.5"
    >
      <form onSubmit={(e) => void handleSubmit(e)} noValidate>
        <label
          htmlFor="smart-search-input"
          className="mb-1.5 block text-[11.5px] font-semibold tracking-[0.04em] text-ink-muted uppercase"
        >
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
              placeholder='Try: "96.4 percentile, OBC male from Pune, CS or IT autonomous"'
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

          <button
            type="submit"
            disabled={isParsing}
            className="min-h-[44px] shrink-0 rounded-[4px] bg-accent px-4 py-2 text-[14px] font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            {isParsing ? "Searching…" : "Parse & Search"}
          </button>
        </div>
      </form>

      {errorMessage && (
        <p role="alert" className="mt-2.5 text-[13px] font-medium text-danger">
          {errorMessage}
        </p>
      )}

      {meta?.source === "basic" && (
        <p
          role="status"
          aria-live="polite"
          className="mt-2.5 rounded-[4px] border border-rule-strong bg-recessed px-3 py-2 text-[12.5px] text-ink-secondary"
        >
          Smart search is busy right now, so we matched the clear details from your text.
        </p>
      )}

      {chips.length > 0 && (
        <div
          aria-label="Applied smart search filters"
          className="mt-2.5 flex flex-wrap items-center gap-1.5"
        >
          {chips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex max-w-full items-center gap-1 rounded-[4px] border border-rule-strong bg-recessed px-2 py-1 text-[12px] font-medium text-ink"
            >
              <span className={chip.mono ? "tabular-nums font-mono" : "truncate"}>
                {chip.label}
              </span>
              <button
                type="button"
                aria-label={`Remove ${chip.label} filter`}
                onClick={chip.onRemove}
                className="rounded p-0.5 text-ink-muted hover:bg-hover hover:text-ink"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}

      {meta && meta.clarifications.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          className="mt-2.5 flex items-start justify-between gap-2 rounded-[4px] border border-competitive/30 bg-competitive-tint px-3 py-2 text-[12.5px] text-competitive"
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
            className="shrink-0 rounded p-0.5 text-competitive hover:bg-hover"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </section>
  );
}
