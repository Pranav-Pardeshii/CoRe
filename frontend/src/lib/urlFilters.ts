import type { SortByOption } from "../api/types";
import { parsePercentileInput } from "./formatters";

export type AppView = "explorer" | "shortlist";

export interface ExplorerFilters {
  percentileText: string;
  percentile: number;
  category: string;
  branch: string;
  division: string;
  search: string;
  instituteType: string;
  sortBy: SortByOption;
  page: number;
  pageSize: number;
}

export const DEFAULT_PAGE_SIZE = 10;
export const ALLOWED_PAGE_SIZES = [10, 20, 30] as const;

const HIDDEN_BRANCHES = new Set(["5G"]);

/** Returns true for non-branch catalog entries that should be omitted from the UI. */
export function isHiddenBranch(branch: string): boolean {
  return HIDDEN_BRANCHES.has(branch.trim().toUpperCase());
}

const ALLOWED_SORT_BY: readonly SortByOption[] = [
  "max_cutoff_desc",
  "min_cutoff_desc",
  "closest_match",
];

function parseSortBy(raw: string | null): SortByOption {
  if (raw && (ALLOWED_SORT_BY as readonly string[]).includes(raw)) {
    return raw as SortByOption;
  }
  return "max_cutoff_desc";
}

export function getDefaultFilters(availableCategories?: readonly string[]): ExplorerFilters {
  const defaultCategory =
    availableCategories && availableCategories.length > 0
      ? availableCategories.includes("GOPENS")
        ? "GOPENS"
        : "All"
      : "GOPENS";

  return {
    percentileText: "95.0000000",
    percentile: 95,
    category: defaultCategory,
    branch: "All",
    division: "All",
    search: "",
    instituteType: "All",
    sortBy: "max_cutoff_desc",
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
  };
}

export function parseFiltersFromSearch(
  searchQuery: string,
  availableCategories?: readonly string[],
): { view: AppView; filters: ExplorerFilters; hasExplicitQuery: boolean } {
  const params = new URLSearchParams(searchQuery);
  const defaults = getDefaultFilters(availableCategories);

  const rawView = params.get("view");
  const view: AppView = rawView === "shortlist" ? "shortlist" : "explorer";

  const rawPercentile = params.get("percentile");
  const parsedPercentile = rawPercentile !== null ? parsePercentileInput(rawPercentile) : null;

  const rawCategory = params.get("category");
  const category = rawCategory && rawCategory.trim() ? rawCategory.trim() : defaults.category;

  const rawBranch = params.get("branch");
  const trimmedBranch = rawBranch?.trim() ?? "";
  const branch = trimmedBranch && !isHiddenBranch(trimmedBranch) ? trimmedBranch : "All";

  const rawDivision = params.get("division");
  const division = rawDivision && rawDivision.trim() ? rawDivision.trim() : "All";

  const rawSearch = params.get("search");
  const search = rawSearch ? rawSearch.trim() : "";

  const rawInstituteType = params.get("institute_type");
  const instituteType =
    rawInstituteType && rawInstituteType.trim() ? rawInstituteType.trim() : "All";

  const sortBy = parseSortBy(params.get("sort_by"));

  const rawPage = Number(params.get("page"));
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;

  const rawPageSize = Number(params.get("page_size"));
  const pageSize =
    Number.isInteger(rawPageSize) && rawPageSize >= 5 && rawPageSize <= 30
      ? rawPageSize
      : DEFAULT_PAGE_SIZE;

  const hasExplicitQuery =
    params.has("percentile") ||
    params.has("category") ||
    params.has("branch") ||
    params.has("division") ||
    params.has("search") ||
    params.has("institute_type") ||
    params.has("sort_by");

  return {
    view,
    hasExplicitQuery,
    filters: {
      percentileText:
        parsedPercentile !== null && rawPercentile !== null
          ? rawPercentile.trim()
          : defaults.percentileText,
      percentile: parsedPercentile ?? defaults.percentile,
      category,
      branch,
      division,
      search,
      instituteType,
      sortBy,
      page,
      pageSize,
    },
  };
}

export function serializeFiltersToSearch(
  filters: ExplorerFilters,
  view: AppView = "explorer",
): string {
  const params = new URLSearchParams();
  if (view === "shortlist") {
    params.set("view", "shortlist");
  }
  params.set("percentile", filters.percentileText.trim() || String(filters.percentile));
  params.set("category", filters.category);
  if (filters.branch !== "All") {
    params.set("branch", filters.branch);
  }
  if (filters.division !== "All") {
    params.set("division", filters.division);
  }
  const trimmedSearch = filters.search.trim();
  if (trimmedSearch) {
    params.set("search", trimmedSearch);
  }
  if (filters.instituteType !== "All") {
    params.set("institute_type", filters.instituteType);
  }
  if (filters.sortBy !== "max_cutoff_desc") {
    params.set("sort_by", filters.sortBy);
  }
  if (filters.page > 1) {
    params.set("page", String(filters.page));
  }
  if (filters.pageSize !== DEFAULT_PAGE_SIZE) {
    params.set("page_size", String(filters.pageSize));
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}
