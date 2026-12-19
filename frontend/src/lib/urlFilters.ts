import type { SortByOption } from "../api/types";
import { parsePercentileInput } from "./formatters";

export type AppView = "explorer" | "shortlist";

export interface ExplorerFilters {
  percentileText: string;
  percentile: number;
  category: string;
  categories: string[];
  branch: string;
  branches: string[];
  division: string;
  level: string;
  search: string;
  instituteType: string;
  sortBy: SortByOption;
  page: number;
  pageSize: number;
}

export const DEFAULT_PAGE_SIZE = 10;
export const ALLOWED_PAGE_SIZES = [10, 20, 30] as const;
const MAX_MULTI_VALUES = 10;

const ALLOWED_SORT_BY: readonly SortByOption[] = [
  "max_cutoff_desc",
  "min_cutoff_desc",
  "closest_match",
];

function normalizeMultiParam(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const cleaned = raw.trim();
    if (!cleaned || cleaned === "All" || seen.has(cleaned)) {
      continue;
    }
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= MAX_MULTI_VALUES) {
      break;
    }
  }
  return out;
}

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
    categories: [],
    branch: "All",
    branches: [],
    division: "All",
    level: "All",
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

  const multiCategories = normalizeMultiParam(params.getAll("categories"));
  const rawCategory = params.get("category");
  const category =
    multiCategories.length > 1
      ? "All"
      : multiCategories.length === 1
        ? multiCategories[0]!
        : rawCategory && rawCategory.trim()
          ? rawCategory.trim()
          : defaults.category;
  const categories = multiCategories.length > 1 ? multiCategories : [];

  const multiBranches = normalizeMultiParam(params.getAll("branches"));
  const rawBranch = params.get("branch");
  const branch =
    multiBranches.length > 1
      ? "All"
      : multiBranches.length === 1
        ? multiBranches[0]!
        : rawBranch && rawBranch.trim()
          ? rawBranch.trim()
          : "All";
  const branches = multiBranches.length > 1 ? multiBranches : [];

  const rawDivision = params.get("division");
  const division = rawDivision && rawDivision.trim() ? rawDivision.trim() : "All";

  const rawLevel = params.get("level");
  const level = rawLevel && rawLevel.trim() ? rawLevel.trim() : "All";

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
    params.has("categories") ||
    params.has("branch") ||
    params.has("branches") ||
    params.has("division") ||
    params.has("level") ||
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
      categories,
      branch,
      branches,
      division,
      level,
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
  if (filters.categories.length > 1) {
    params.set("category", "All");
    for (const code of filters.categories) {
      params.append("categories", code);
    }
  } else {
    params.set("category", filters.categories[0] ?? filters.category);
  }
  if (filters.branches.length > 1) {
    for (const name of filters.branches) {
      params.append("branches", name);
    }
  } else {
    const singleBranch = filters.branches[0] ?? filters.branch;
    if (singleBranch !== "All") {
      params.set("branch", singleBranch);
    }
  }
  if (filters.division !== "All") {
    params.set("division", filters.division);
  }
  if (filters.level !== "All") {
    params.set("level", filters.level);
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
