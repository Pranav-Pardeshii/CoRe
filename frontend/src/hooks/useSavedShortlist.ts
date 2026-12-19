import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import {
  addSavedListItem,
  bulkAddSavedListItems,
  deleteSavedListItem,
  fetchSavedList,
  reorderSavedList,
} from "../api/client";
import { ApiClientError } from "../api/errors";
import type { EligibleCollege, SavedListItem, SavedListResponse } from "../api/types";
import { useAuth } from "../context/AuthContext";
import {
  addLocalShortlistItem,
  clearLocalShortlist,
  getLocalShortlist,
  MAX_LOCAL_SHORTLIST_ITEMS,
  removeLocalShortlistByBranchCodes,
  removeLocalShortlistItem,
  reorderLocalShortlist,
  subscribeLocalShortlist,
} from "../lib/localShortlist";

export const MAX_SHORTLIST_ITEMS = MAX_LOCAL_SHORTLIST_ITEMS;

export interface ImportLocalDraftResult {
  imported: number;
  skippedDuplicates: number;
  skippedLimit: number;
  failed: number;
}

const EMPTY_LOCAL_SNAPSHOT: SavedListItem[] = [];

function getEmptyLocalSnapshot(): SavedListItem[] {
  return EMPTY_LOCAL_SNAPSHOT;
}

function makePairKey(collegeName: string, branchName: string): string {
  return `${collegeName.trim().toLowerCase()}::${branchName.trim().toLowerCase()}`;
}

export function useSavedShortlist() {
  const { isAuthenticated, username } = useAuth();
  const qc = useQueryClient();
  const queryKey = useMemo(() => ["saved-list", username] as const, [username]);
  const [isImportingDraft, setIsImportingDraft] = useState(false);

  const localDraftItems = useSyncExternalStore(
    subscribeLocalShortlist,
    getLocalShortlist,
    getEmptyLocalSnapshot,
  );

  const listQuery = useQuery({
    queryKey,
    queryFn: () => fetchSavedList(),
    enabled: isAuthenticated && Boolean(username),
    staleTime: 60_000,
    retry: (failureCount, error) => {
      if (error instanceof ApiClientError && error.isUnauthorized) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const addMutation = useMutation({
    mutationFn: (branchCode: string) => addSavedListItem(branchCode),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (itemId: number) => deleteSavedListItem(itemId),
    onMutate: async (itemId: number) => {
      await qc.cancelQueries({ queryKey });
      const previous = qc.getQueryData<SavedListResponse>(queryKey);
      if (previous) {
        qc.setQueryData<SavedListResponse>(queryKey, {
          saved_list: previous.saved_list.filter((item) => item.id !== itemId),
        });
      }
      return { previous };
    },
    onError: (_err, _itemId, context) => {
      if (context?.previous) {
        qc.setQueryData(queryKey, context.previous);
      }
      void qc.invalidateQueries({ queryKey });
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey });
    },
  });

  const reorderMutation = useMutation({
    mutationFn: (orderedIds: number[]) => reorderSavedList(orderedIds),
    onMutate: async (orderedIds: number[]) => {
      await qc.cancelQueries({ queryKey });
      const previous = qc.getQueryData<SavedListResponse>(queryKey);
      if (previous) {
        const byId = new Map(previous.saved_list.map((item) => [item.id, item]));
        const nextList: SavedListItem[] = [];
        for (const id of orderedIds) {
          const found = byId.get(id);
          if (found) {
            nextList.push(found);
          }
        }
        if (nextList.length === previous.saved_list.length) {
          qc.setQueryData<SavedListResponse>(queryKey, { saved_list: nextList });
        }
      }
      return { previous };
    },
    onError: (_err, _orderedIds, context) => {
      if (context?.previous) {
        qc.setQueryData(queryKey, context.previous);
      }
      void qc.invalidateQueries({ queryKey });
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey });
    },
  });

  const mode = isAuthenticated ? ("account" as const) : ("local" as const);
  const items: SavedListItem[] = useMemo(
    () => (isAuthenticated ? (listQuery.data?.saved_list ?? []) : localDraftItems),
    [isAuthenticated, listQuery.data?.saved_list, localDraftItems],
  );

  const { byBranchCode, byLegacyPair } = useMemo(() => {
    const codeMap = new Map<string, { item: SavedListItem; rank: number }>();
    const pairMap = new Map<string, { item: SavedListItem; rank: number }>();
    items.forEach((item, index) => {
      const entry = { item, rank: index + 1 };
      const code = item.branch_code?.trim();
      if (code) {
        codeMap.set(code, entry);
      } else {
        pairMap.set(makePairKey(item.college_name, item.branch_name), entry);
      }
    });
    return { byBranchCode: codeMap, byLegacyPair: pairMap };
  }, [items]);

  const getSavedMatch = useCallback(
    (branchCode: string, collegeName: string, branchName: string) => {
      const normalizedCode = branchCode.trim();
      if (normalizedCode) {
        const byCode = byBranchCode.get(normalizedCode);
        if (byCode) {
          return byCode;
        }
      }
      return byLegacyPair.get(makePairKey(collegeName, branchName)) ?? null;
    },
    [byBranchCode, byLegacyPair],
  );

  const addItem = useCallback(
    async (college: EligibleCollege) => {
      if (!isAuthenticated) {
        addLocalShortlistItem(college);
        return;
      }
      await addMutation.mutateAsync(college.branch_code);
    },
    [isAuthenticated, addMutation],
  );

  const removeItem = useCallback(
    async (itemId: number) => {
      if (!isAuthenticated) {
        removeLocalShortlistItem(itemId);
        return;
      }
      await deleteMutation.mutateAsync(itemId);
    },
    [isAuthenticated, deleteMutation],
  );

  const reorderItems = useCallback(
    async (orderedIds: number[]) => {
      if (!isAuthenticated) {
        reorderLocalShortlist(orderedIds);
        return;
      }
      await reorderMutation.mutateAsync(orderedIds);
    },
    [isAuthenticated, reorderMutation],
  );

  const importLocalDraft = useCallback(async (): Promise<ImportLocalDraftResult> => {
    const draftSnapshot = getLocalShortlist();
    if (!isAuthenticated || draftSnapshot.length === 0) {
      return { imported: 0, skippedDuplicates: 0, skippedLimit: 0, failed: 0 };
    }

    setIsImportingDraft(true);
    try {
      const branchCodes = draftSnapshot
        .map((d) => d.branch_code?.trim())
        .filter((c): c is string => Boolean(c));

      if (branchCodes.length === 0) {
        return { imported: 0, skippedDuplicates: 0, skippedLimit: 0, failed: 0 };
      }

      const result = await bulkAddSavedListItems(branchCodes);
      const imported = result.imported;
      const skippedDuplicates = result.skipped_duplicates;
      const skippedLimit = result.skipped_limit;
      // invalid_codes are treated as failed from the frontend perspective
      const failed = result.invalid_codes;

      // Refetch to get the current server state
      const freshData = await qc.fetchQuery<SavedListResponse>({
        queryKey,
        queryFn: () => fetchSavedList(),
      });
      const serverCodes = new Set(
        (freshData?.saved_list ?? [])
          .map((item) => item.branch_code?.trim().toUpperCase())
          .filter((c): c is string => Boolean(c)),
      );

      const hasInvalidList = Array.isArray(result.invalid_branch_codes);
      const hasSkippedLimitList = Array.isArray(result.skipped_limit_branch_codes);
      const invalidCodeSet = new Set(
        (result.invalid_branch_codes ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean),
      );
      const skippedLimitCodeSet = new Set(
        (result.skipped_limit_branch_codes ?? [])
          .map((c) => c.trim().toUpperCase())
          .filter(Boolean),
      );

      // Remove from localStorage: items now on server OR explicitly flagged invalid.
      // Keep items skipped due to cap (and fall back safely if an older server omits list fields).
      const codesToRemove: string[] = [];
      for (const code of branchCodes) {
        const normalized = code.toUpperCase();
        if (hasSkippedLimitList && skippedLimitCodeSet.has(normalized)) {
          continue;
        }
        if (serverCodes.has(normalized)) {
          codesToRemove.push(code);
        } else if (hasInvalidList && invalidCodeSet.has(normalized)) {
          codesToRemove.push(code);
        }
      }

      if (codesToRemove.length > 0) {
        removeLocalShortlistByBranchCodes(codesToRemove);
      }
      await qc.invalidateQueries({ queryKey });

      return { imported, skippedDuplicates, skippedLimit, failed };
    } finally {
      setIsImportingDraft(false);
    }
  }, [isAuthenticated, qc, queryKey]);

  const discardLocalDraft = useCallback(() => {
    clearLocalShortlist();
  }, []);

  return {
    mode,
    items,
    isLoading: isAuthenticated ? listQuery.isLoading : false,
    isFetching: isAuthenticated ? listQuery.isFetching : false,
    error: isAuthenticated ? listQuery.error : null,
    refetch: listQuery.refetch,
    addItem,
    isAdding: isAuthenticated ? addMutation.isPending : false,
    removeItem,
    isRemoving: isAuthenticated ? deleteMutation.isPending : false,
    reorderItems,
    isReordering: isAuthenticated ? reorderMutation.isPending : false,
    getSavedMatch,
    localDraftItems,
    localDraftCount: localDraftItems.length,
    importLocalDraft,
    isImportingDraft,
    discardLocalDraft,
  };
}
