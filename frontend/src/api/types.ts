export interface CatalogFiltersResponse {
  categories: string[];
  branches: string[];
  divisions: string[];
  years: number[];
  levels: string[];
  institute_types?: string[];
}

export interface EligibleCollege {
  college: string;
  college_code?: string;
  branch: string;
  branch_code: string;
  division?: string | null;
  status?: string | null;
  min_cutoff: number;
  max_cutoff: number;
  best_merit_rank?: number | null;
  closing_merit_rank?: number | null;
  levels?: string[];
}

export interface RecommenderResponse {
  eligible_colleges: EligibleCollege[];
  count: number;
}

export type SortByOption = "max_cutoff_desc" | "min_cutoff_desc" | "closest_match";

export interface RecommenderParams {
  percentile: number;
  category: string;
  categories?: string[];
  branch: string;
  branches?: string[];
  division: string;
  level?: string;
  search?: string;
  institute_type?: string;
  sort_by?: SortByOption;
  page: number;
  page_size: number;
}

export type AiParseSource = "ai" | "cache" | "basic";

export interface ParsedSearchFilters {
  percentile: number | null;
  categories: string[];
  branches: string[];
  division: string | null;
  level: string | null;
  institute_type: string | null;
  search: string | null;
  sort_by: SortByOption;
}

export interface AiParseQueryResponse {
  parsed: ParsedSearchFilters;
  clarifications: string[];
  source: AiParseSource;
  raw_matched_fields: string[];
}

export interface TrendPoint {
  year: number;
  round: number;
  level: string;
  percentile: number;
}

export interface TrendsResponse {
  branch_code: string;
  count: number;
  trends: TrendPoint[];
}

export interface RegisterResponse {
  message: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
}

export interface SavedListItem {
  id: number;
  college_code?: string;
  branch_code?: string;
  college_name: string;
  branch_name: string;
}

export interface SavedListResponse {
  saved_list: SavedListItem[];
}

export interface SavedListMessageResponse {
  message: string;
}

export interface SavedListBulkCreateResponse {
  imported: number;
  skipped_duplicates: number;
  skipped_limit: number;
  invalid_codes: number;
  invalid_branch_codes?: string[];
  skipped_limit_branch_codes?: string[];
}
