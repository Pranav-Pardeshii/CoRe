import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { GitCompareArrows, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchRecommendations } from "./api/client";
import { ApiClientError } from "./api/errors";
import type { AiParseQueryResponse, EligibleCollege } from "./api/types";
import { AuthModal } from "./components/AuthModal";
import { CollegeResults, MAX_COMPARE_COLLEGES } from "./components/CollegeResults";
import { CompareDrawer } from "./components/CompareDrawer";
import { FilterBar } from "./components/FilterBar";
import { Header } from "./components/Header";
import { ShortlistView } from "./components/ShortlistView";
import { SmartSearchBar, type SmartSearchMeta } from "./components/SmartSearchBar";
import { TrendsSheet } from "./components/TrendsSheet";
import { useAuth } from "./context/AuthContext";
import { useCatalogFilters } from "./hooks/useCatalogFilters";
import { useSavedShortlist } from "./hooks/useSavedShortlist";
import {
  type AppView,
  type ExplorerFilters,
  parseFiltersFromSearch,
  serializeFiltersToSearch,
} from "./lib/urlFilters";

export function App() {
  const { isAuthenticated, sessionBanner, dismissBanner } = useAuth();
  const catalogQuery = useCatalogFilters();

  const [activeView, setActiveView] = useState<AppView>(
    () => parseFiltersFromSearch(typeof window !== "undefined" ? window.location.search : "").view,
  );
  const [filters, setFilters] = useState<ExplorerFilters>(
    () => parseFiltersFromSearch(typeof window !== "undefined" ? window.location.search : "").filters,
  );
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [trendsCollege, setTrendsCollege] = useState<EligibleCollege | null>(null);
  const [comparedColleges, setComparedColleges] = useState<EligibleCollege[]>([]);
  const [compareDrawerOpen, setCompareDrawerOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<{ text: string; tone: "ok" | "error" } | null>(
    null,
  );
  const [savingBranchCode, setSavingBranchCode] = useState<string | null>(null);
  const [smartSearchMeta, setSmartSearchMeta] = useState<SmartSearchMeta | null>(null);
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const hasSyncedCatalogDefault = useRef(false);
  const prevCategoryKeyRef = useRef(
    `${filters.category}|${filters.categories.join(",")}`,
  );
  const prevViewRef = useRef(activeView);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clear compared colleges and close compare drawer whenever active category selection changes
  useEffect(() => {
    const nextKey = `${filters.category}|${filters.categories.join(",")}`;
    if (prevCategoryKeyRef.current !== nextKey) {
      prevCategoryKeyRef.current = nextKey;
      setComparedColleges([]);
      setCompareDrawerOpen(false);
    }
  }, [filters.category, filters.categories]);

  // Clean up toast timer on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Sync default category to GOPENS (if available) when no category was explicitly in URL.
  useEffect(() => {
    if (hasSyncedCatalogDefault.current || !catalogQuery.data) {
      return;
    }
    hasSyncedCatalogDefault.current = true;
    const params = new URLSearchParams(window.location.search);
    if (!params.has("category") && !params.has("categories")) {
      const preferred = catalogQuery.data.categories.includes("GOPENS") ? "GOPENS" : "All";
      setFilters((prev) =>
        prev.category === preferred && prev.categories.length === 0
          ? prev
          : { ...prev, category: preferred, categories: [], page: 1 },
      );
    }
  }, [catalogQuery.data]);

  // Keep URL query parameters synchronized with active filters & view.
  // Use pushState when switching activeView and replaceState for in-view filter changes.
  useEffect(() => {
    const nextSearch = serializeFiltersToSearch(filters, activeView);
    if (window.location.search !== nextSearch) {
      if (prevViewRef.current !== activeView) {
        prevViewRef.current = activeView;
        window.history.pushState(null, "", `${window.location.pathname}${nextSearch}`);
      } else {
        window.history.replaceState(null, "", `${window.location.pathname}${nextSearch}`);
      }
    }
  }, [filters, activeView]);

  // Handle browser back/forward navigation.
  useEffect(() => {
    function handlePopState() {
      const parsed = parseFiltersFromSearch(
        window.location.search,
        catalogQuery.data?.categories,
      );
      prevViewRef.current = parsed.view;
      setActiveView(parsed.view);
      setFilters(parsed.filters);
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [catalogQuery.data?.categories]);

  const recommenderQuery = useQuery({
    queryKey: [
      "recommender",
      filters.percentile,
      filters.category,
      filters.categories,
      filters.branch,
      filters.branches,
      filters.division,
      filters.level,
      filters.search,
      filters.instituteType,
      filters.sortBy,
      filters.page,
      filters.pageSize,
    ],
    queryFn: ({ signal }) =>
      fetchRecommendations(
        {
          percentile: filters.percentile,
          category: filters.category,
          categories: filters.categories,
          branch: filters.branch,
          branches: filters.branches,
          division: filters.division,
          level: filters.level,
          search: filters.search,
          institute_type: filters.instituteType,
          sort_by: filters.sortBy,
          page: filters.page,
          page_size: filters.pageSize,
        },
        signal,
      ),
    placeholderData: keepPreviousData,
    staleTime: 5 * 60 * 1000,
  });

  const shortlist = useSavedShortlist();

  const comparedBranchCodes = useMemo(
    () => new Set(comparedColleges.map((c) => c.branch_code)),
    [comparedColleges],
  );

  function showToast(text: string, tone: "ok" | "error") {
    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
    }
    setToastMessage({ text, tone });
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setToastMessage(null);
    }, 3500);
  }

  async function handleToggleSave(college: EligibleCollege) {
    const existing = shortlist.getSavedMatch(
      college.branch_code,
      college.college,
      college.branch,
    );
    setSavingBranchCode(college.branch_code);
    try {
      if (existing) {
        await shortlist.removeItem(existing.item.id);
        showToast("Removed from your Option Form.", "ok");
      } else {
        await shortlist.addItem(college);
        showToast(
          isAuthenticated
            ? "Saved to your Option Form."
            : "Saved to your Option Form on this device.",
          "ok",
        );
      }
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        if (!err.isUnauthorized) {
          showToast(err.message, "error");
        }
      } else if (err instanceof Error && err.message) {
        showToast(err.message, "error");
      } else {
        showToast("Couldn't update your shortlist right now.", "error");
      }
    } finally {
      setSavingBranchCode(null);
    }
  }

  function handleToggleCompare(college: EligibleCollege) {
    setComparedColleges((prev) => {
      const exists = prev.some((c) => c.branch_code === college.branch_code);
      if (exists) {
        const next = prev.filter((c) => c.branch_code !== college.branch_code);
        if (next.length < 2) {
          setCompareDrawerOpen(false);
        }
        return next;
      }
      if (prev.length >= MAX_COMPARE_COLLEGES) {
        return prev;
      }
      return [...prev, college];
    });
  }

  function handleRemoveCompared(branchCode: string) {
    setComparedColleges((prev) => {
      const next = prev.filter((c) => c.branch_code !== branchCode);
      if (next.length < 2) {
        setCompareDrawerOpen(false);
      }
      return next;
    });
  }

  function handleSmartParsedResult(result: AiParseQueryResponse) {
    const { parsed } = result;
    const hasCategories = parsed.categories.length > 0;
    const hasBranches = parsed.branches.length > 0;

    setFilters((prev) => ({
      percentile: parsed.percentile ?? prev.percentile,
      percentileText: parsed.percentile !== null ? String(parsed.percentile) : prev.percentileText,
      category:
        parsed.categories.length > 1
          ? "All"
          : parsed.categories.length === 1
            ? parsed.categories[0]!
            : prev.category,
      categories: parsed.categories.length > 1 ? parsed.categories : hasCategories ? [] : prev.categories,
      branch:
        parsed.branches.length > 1
          ? "All"
          : parsed.branches.length === 1
            ? parsed.branches[0]!
            : "All",
      branches: parsed.branches.length > 1 ? parsed.branches : [],
      division: parsed.division ?? "All",
      level: parsed.level ?? "All",
      search: parsed.search ?? "",
      instituteType: parsed.institute_type ?? "All",
      sortBy: parsed.sort_by,
      page: 1,
      pageSize: prev.pageSize,
    }));

    setSmartSearchMeta({
      source: result.source,
      clarifications: result.clarifications,
      appliedFields: {
        percentile: parsed.percentile !== null,
        categories: hasCategories,
        branches: hasBranches,
        division: parsed.division !== null,
        level: parsed.level !== null,
        instituteType: parsed.institute_type !== null,
        search: parsed.search !== null,
        sortBy: parsed.sort_by !== "max_cutoff_desc",
      },
    });
    setFiltersExpanded(false);
  }

  function handleRemoveSmartChip(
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
  ) {
    const fallbackCategory = catalogQuery.data?.categories.includes("GOPENS") ? "GOPENS" : "All";
    setFilters((prev) => {
      if (kind === "percentile") {
        return { ...prev, percentile: 95, percentileText: "95.0000000", page: 1 };
      }
      if (kind === "category") {
        if (prev.categories.length > 1 && value) {
          const remaining = prev.categories.filter((c) => c !== value);
          return remaining.length === 1
            ? { ...prev, category: remaining[0]!, categories: [], page: 1 }
            : { ...prev, category: "All", categories: remaining, page: 1 };
        }
        return { ...prev, category: fallbackCategory, categories: [], page: 1 };
      }
      if (kind === "branch") {
        if (prev.branches.length > 1 && value) {
          const remaining = prev.branches.filter((b) => b !== value);
          return remaining.length === 1
            ? { ...prev, branch: remaining[0]!, branches: [], page: 1 }
            : { ...prev, branch: "All", branches: remaining, page: 1 };
        }
        return { ...prev, branch: "All", branches: [], page: 1 };
      }
      if (kind === "division") {
        return { ...prev, division: "All", page: 1 };
      }
      if (kind === "level") {
        return { ...prev, level: "All", page: 1 };
      }
      if (kind === "instituteType") {
        return { ...prev, instituteType: "All", page: 1 };
      }
      if (kind === "search") {
        return { ...prev, search: "", page: 1 };
      }
      return { ...prev, sortBy: "max_cutoff_desc", page: 1 };
    });

    if (kind === "percentile") {
      setSmartSearchMeta((prev) =>
        prev
          ? { ...prev, appliedFields: { ...prev.appliedFields, percentile: false } }
          : null,
      );
    }
  }

  function handleApplyManualFilters(next: ExplorerFilters) {
    setFilters(next);
    setSmartSearchMeta((prev) =>
      prev
        ? {
            ...prev,
            appliedFields: {
              percentile:
                prev.appliedFields.percentile && next.percentileText === filters.percentileText,
              categories:
                prev.appliedFields.categories &&
                next.category === filters.category &&
                next.categories.join("|") === filters.categories.join("|"),
              branches:
                prev.appliedFields.branches &&
                next.branch === filters.branch &&
                next.branches.join("|") === filters.branches.join("|"),
              division: prev.appliedFields.division && next.division === filters.division,
              level: prev.appliedFields.level && next.level === filters.level,
              instituteType:
                prev.appliedFields.instituteType && next.instituteType === filters.instituteType,
              search: prev.appliedFields.search && next.search === filters.search,
              sortBy: prev.appliedFields.sortBy && next.sortBy === filters.sortBy,
            },
          }
        : null,
    );
  }

  const defaultCategory = catalogQuery.data
    ? catalogQuery.data.categories.includes("GOPENS")
      ? "GOPENS"
      : "All"
    : "GOPENS";

  const activeFilterCount =
    (filters.percentile !== 95 ? 1 : 0) +
    (filters.categories.length > 0 || filters.category !== defaultCategory ? 1 : 0) +
    (filters.branches.length > 0 || filters.branch !== "All" ? 1 : 0) +
    (filters.division !== "All" ? 1 : 0) +
    (filters.level !== "All" ? 1 : 0) +
    (filters.instituteType !== "All" ? 1 : 0) +
    (filters.search.trim() ? 1 : 0) +
    (filters.sortBy !== "max_cutoff_desc" ? 1 : 0);

  const catalogErrorMessage =
    catalogQuery.error instanceof Error ? catalogQuery.error.message : null;
  const recommenderErrorMessage =
    recommenderQuery.error instanceof Error ? recommenderQuery.error.message : null;
  const shortlistErrorMessage =
    shortlist.error instanceof Error ? shortlist.error.message : null;

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <Header
        activeView={activeView}
        onChangeView={setActiveView}
        savedCount={shortlist.items.length}
        onOpenAuthModal={() => setAuthModalOpen(true)}
      />

      <main
        className={`mx-auto max-w-[1320px] px-4 py-4 sm:px-6 sm:py-5 ${
          activeView === "explorer" && comparedColleges.length > 0 ? "pb-24" : ""
        }`}
      >
        {sessionBanner && (
          <div
            role="alert"
            className="no-print mb-4 flex items-center justify-between gap-3 rounded-[6px] border border-competitive/40 bg-competitive-tint px-4 py-2.5 text-[13.5px] font-medium text-competitive"
          >
            <span>{sessionBanner}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  dismissBanner();
                  setAuthModalOpen(true);
                }}
                className="min-h-[34px] rounded-[4px] border border-competitive/40 bg-surface px-2.5 py-1 text-[12.5px] font-semibold text-ink hover:bg-hover"
              >
                Sign in
              </button>
              <button
                type="button"
                aria-label="Dismiss notice"
                onClick={dismissBanner}
                className="rounded p-1 text-competitive hover:bg-hover"
              >
                <X size={15} />
              </button>
            </div>
          </div>
        )}

        {toastMessage && (
          <div
            role="status"
            aria-live="polite"
            className={`no-print mb-4 rounded-[6px] border px-4 py-2.5 text-[13.5px] font-medium ${
              toastMessage.tone === "error"
                ? "border-danger/30 bg-danger-tint text-danger"
                : "border-safe/30 bg-safe-tint text-safe"
            }`}
          >
            {toastMessage.text}
          </div>
        )}

        {activeView === "explorer" ? (
          <>
            <section
              aria-label="Smart search"
              className="no-print rounded-[6px] border border-rule-strong bg-surface"
            >
              <SmartSearchBar
                embedded
                filters={filters}
                meta={smartSearchMeta}
                defaultCategory={defaultCategory}
                filtersExpanded={filtersExpanded}
                activeFilterCount={activeFilterCount}
                onToggleFilters={() => setFiltersExpanded((prev) => !prev)}
                onParsedResult={handleSmartParsedResult}
                onRemoveChip={handleRemoveSmartChip}
                onDismissNotice={() =>
                  setSmartSearchMeta((prev) => (prev ? { ...prev, clarifications: [] } : null))
                }
              />

              {filtersExpanded && (
                <div className="border-t border-rule">
                  <FilterBar
                    embedded
                    catalog={catalogQuery.data}
                    catalogLoading={catalogQuery.isLoading}
                    catalogError={catalogErrorMessage}
                    onRetryCatalog={() => void catalogQuery.refetch()}
                    activeFilters={filters}
                    onApplyFilters={handleApplyManualFilters}
                  />
                </div>
              )}
            </section>

            <CollegeResults
              filters={filters}
              colleges={recommenderQuery.data?.eligible_colleges ?? []}
              totalCount={recommenderQuery.data?.count ?? 0}
              isLoading={recommenderQuery.isLoading}
              isFetching={recommenderQuery.isFetching}
              errorMessage={recommenderErrorMessage}
              onRetry={() => void recommenderQuery.refetch()}
              onResetFilters={() => {
                setSmartSearchMeta(null);
                setFilters((prev) => ({
                  ...prev,
                  category:
                    prev.categories.length > 0
                      ? catalogQuery.data?.categories.includes("GOPENS")
                        ? "GOPENS"
                        : "All"
                      : prev.category,
                  categories: [],
                  branch: "All",
                  branches: [],
                  division: "All",
                  level: "All",
                  instituteType: "All",
                  search: "",
                  sortBy: "max_cutoff_desc",
                  page: 1,
                }));
              }}
              onPageChange={(page) => setFilters((prev) => ({ ...prev, page }))}
              onPageSizeChange={(pageSize) =>
                setFilters((prev) => ({ ...prev, pageSize, page: 1 }))
              }
              onOpenTrends={(college) => setTrendsCollege(college)}
              onToggleSave={(college) => void handleToggleSave(college)}
              getSavedMatch={shortlist.getSavedMatch}
              savingBranchCode={savingBranchCode}
              comparedBranchCodes={comparedBranchCodes}
              onToggleCompare={handleToggleCompare}
            />
          </>
        ) : (
          <ShortlistView
            items={shortlist.items}
            isLoading={shortlist.isLoading}
            isReordering={shortlist.isReordering}
            errorMessage={shortlistErrorMessage}
            onRetry={() => void shortlist.refetch()}
            onReorder={shortlist.reorderItems}
            onRemove={shortlist.removeItem}
            onBrowseExplorer={() => setActiveView("explorer")}
            onOpenAuthModal={() => setAuthModalOpen(true)}
            localDraftCount={shortlist.localDraftCount}
            isImportingDraft={shortlist.isImportingDraft}
            onImportLocalDraft={shortlist.importLocalDraft}
            onDiscardLocalDraft={shortlist.discardLocalDraft}
          />
        )}
      </main>

      {/* Sticky Bottom Comparison Tray */}
      {activeView === "explorer" && comparedColleges.length > 0 && (
        <div
          role="region"
          aria-label="Comparison tray"
          className="no-print fixed right-0 bottom-0 left-0 z-30 border-t border-rule-strong bg-surface shadow-[0_-4px_16px_oklch(0.2_0.02_260/0.08)]"
        >
          <div className="mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="tabular-nums font-mono text-[12px] font-semibold text-ink-secondary">
                Compare ({comparedColleges.length}/{MAX_COMPARE_COLLEGES}):
              </span>
              {comparedColleges.map((c) => (
                <span
                  key={c.branch_code}
                  className="inline-flex max-w-[230px] items-center gap-1.5 rounded-[4px] border border-rule-strong bg-recessed px-2 py-1 text-[12px] font-medium text-ink"
                >
                  <span className="tabular-nums font-mono text-ink-secondary">{c.branch_code}</span>
                  <span className="truncate">{c.college}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${c.college} from comparison tray`}
                    onClick={() => handleRemoveCompared(c.branch_code)}
                    className="rounded p-0.5 text-ink-muted hover:text-ink"
                  >
                    <X size={13} />
                  </button>
                </span>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setComparedColleges([]);
                  setCompareDrawerOpen(false);
                }}
                className="min-h-[38px] rounded-[4px] border border-rule-strong bg-surface px-3 py-1 text-[12.5px] font-medium text-ink-secondary hover:bg-hover hover:text-ink"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={comparedColleges.length < 2}
                onClick={() => setCompareDrawerOpen(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[4px] bg-accent px-3.5 py-1 text-[13px] font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45"
              >
                <GitCompareArrows size={15} />
                <span>Compare Side-by-Side</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <TrendsSheet
        college={trendsCollege}
        submittedCategory={filters.category}
        submittedCategories={filters.categories}
        submittedLevel={filters.level}
        submittedPercentile={filters.percentile}
        onClose={() => setTrendsCollege(null)}
      />

      <CompareDrawer
        open={compareDrawerOpen}
        colleges={comparedColleges}
        submittedCategory={filters.category}
        submittedCategories={filters.categories}
        submittedLevel={filters.level}
        submittedPercentile={filters.percentile}
        onClose={() => setCompareDrawerOpen(false)}
        onRemoveCollege={handleRemoveCompared}
        onToggleSave={(college) => void handleToggleSave(college)}
        getSavedMatch={shortlist.getSavedMatch}
        savingBranchCode={savingBranchCode}
      />

      <AuthModal open={authModalOpen} onClose={() => setAuthModalOpen(false)} />
    </div>
  );
}

export default App;
