import type { EligibleCollege } from "../api/types";

export const LOCAL_SHORTLIST_STORAGE_KEY = "core_local_shortlist_v1";
export const MAX_LOCAL_SHORTLIST_ITEMS = 100;

export interface LocalShortlistItem {
  id: number;
  college_code: string;
  branch_code: string;
  college_name: string;
  branch_name: string;
}

const listeners = new Set<() => void>();
let storageListenerAttached = false;

let cachedRaw: string | null | undefined;
let cachedSnapshot: LocalShortlistItem[] = [];
let usingMemoryFallback = false;
let memorySnapshot: LocalShortlistItem[] = [];

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function attachWindowStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") {
    return;
  }
  storageListenerAttached = true;
  window.addEventListener("storage", (event: StorageEvent) => {
    if (event.key === null || event.key === LOCAL_SHORTLIST_STORAGE_KEY) {
      cachedRaw = undefined;
      usingMemoryFallback = false;
      notifyListeners();
    }
  });
}

function sanitizeParsedItems(raw: string | null): LocalShortlistItem[] {
  if (!raw) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }

  const sanitized: LocalShortlistItem[] = [];
  const seenBranchCodes = new Set<string>();
  const seenIds = new Set<number>();

  for (const entry of parsed) {
    if (sanitized.length >= MAX_LOCAL_SHORTLIST_ITEMS) {
      break;
    }
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const candidate = entry as Record<string, unknown>;
    const id = candidate.id;
    const branchCode = typeof candidate.branch_code === "string" ? candidate.branch_code.trim() : "";
    const collegeName =
      typeof candidate.college_name === "string" ? candidate.college_name.trim() : "";
    const branchName = typeof candidate.branch_name === "string" ? candidate.branch_name.trim() : "";

    if (
      typeof id !== "number" ||
      !Number.isInteger(id) ||
      id >= 0 ||
      seenIds.has(id) ||
      !branchCode ||
      !collegeName ||
      !branchName ||
      seenBranchCodes.has(branchCode)
    ) {
      continue;
    }

    const rawCollegeCode =
      typeof candidate.college_code === "string" ? candidate.college_code.trim() : "";
    const collegeCode = rawCollegeCode || branchCode.slice(0, 5);

    seenIds.add(id);
    seenBranchCodes.add(branchCode);
    sanitized.push({
      id,
      college_code: collegeCode,
      branch_code: branchCode,
      college_name: collegeName,
      branch_name: branchName,
    });
  }

  return sanitized;
}

function writeStore(items: LocalShortlistItem[]): LocalShortlistItem[] {
  const next = items.slice(0, MAX_LOCAL_SHORTLIST_ITEMS);
  memorySnapshot = next;

  try {
    const storage = typeof window !== "undefined" ? window.localStorage : undefined;
    if (!storage) {
      usingMemoryFallback = true;
      cachedSnapshot = next;
      notifyListeners();
      return next;
    }
    const serialized = JSON.stringify(next);
    storage.setItem(LOCAL_SHORTLIST_STORAGE_KEY, serialized);
    cachedRaw = serialized;
    cachedSnapshot = next;
    usingMemoryFallback = false;
  } catch {
    usingMemoryFallback = true;
    cachedSnapshot = next;
  }

  notifyListeners();
  return next;
}

export function getLocalShortlist(): LocalShortlistItem[] {
  if (usingMemoryFallback) {
    return memorySnapshot;
  }

  try {
    const storage = typeof window !== "undefined" ? window.localStorage : undefined;
    if (!storage) {
      return memorySnapshot;
    }
    const raw = storage.getItem(LOCAL_SHORTLIST_STORAGE_KEY);
    if (raw === cachedRaw && cachedRaw !== undefined) {
      return cachedSnapshot;
    }
    const sanitized = sanitizeParsedItems(raw);
    cachedRaw = raw;
    cachedSnapshot = sanitized;
    memorySnapshot = sanitized;
    return cachedSnapshot;
  } catch {
    usingMemoryFallback = true;
    return memorySnapshot;
  }
}

export function addLocalShortlistItem(college: EligibleCollege): LocalShortlistItem {
  const branchCode = college.branch_code.trim();
  const collegeName = college.college.trim();
  const branchName = college.branch.trim();
  if (!branchCode || !collegeName || !branchName) {
    throw new Error("Could not save this choice because its details are incomplete.");
  }

  const current = getLocalShortlist();
  if (current.some((item) => item.branch_code === branchCode)) {
    throw new Error("This college and branch is already in your Option Form.");
  }
  if (current.length >= MAX_LOCAL_SHORTLIST_ITEMS) {
    throw new Error(
      `You can save up to ${MAX_LOCAL_SHORTLIST_ITEMS} choices in your Option Form.`,
    );
  }

  const minId = current.reduce((lowest, item) => Math.min(lowest, item.id), 0);
  const collegeCode = college.college_code?.trim() || branchCode.slice(0, 5);
  const nextItem: LocalShortlistItem = {
    id: minId < 0 ? minId - 1 : -1,
    college_code: collegeCode,
    branch_code: branchCode,
    college_name: collegeName,
    branch_name: branchName,
  };

  writeStore([...current, nextItem]);
  return nextItem;
}

export function removeLocalShortlistItem(itemId: number): void {
  const current = getLocalShortlist();
  const next = current.filter((item) => item.id !== itemId);
  if (next.length === current.length) {
    return;
  }
  writeStore(next);
}

export function removeLocalShortlistByBranchCodes(branchCodes: Iterable<string>): void {
  const toRemove = new Set(Array.from(branchCodes, (code) => code.trim()).filter(Boolean));
  if (toRemove.size === 0) {
    return;
  }
  const current = getLocalShortlist();
  const next = current.filter((item) => !toRemove.has(item.branch_code));
  if (next.length === current.length) {
    return;
  }
  writeStore(next);
}

export function reorderLocalShortlist(orderedIds: number[]): LocalShortlistItem[] {
  const current = getLocalShortlist();
  if (orderedIds.length !== current.length || new Set(orderedIds).size !== current.length) {
    throw new Error("Could not update preference order. Please try again.");
  }
  const byId = new Map(current.map((item) => [item.id, item]));
  const next: LocalShortlistItem[] = [];
  for (const id of orderedIds) {
    const found = byId.get(id);
    if (!found) {
      throw new Error("Could not update preference order. Please try again.");
    }
    next.push(found);
  }
  return writeStore(next);
}

export function clearLocalShortlist(): void {
  memorySnapshot = [];
  cachedSnapshot = [];
  usingMemoryFallback = false;

  try {
    const storage = typeof window !== "undefined" ? window.localStorage : undefined;
    if (storage) {
      storage.removeItem(LOCAL_SHORTLIST_STORAGE_KEY);
    }
    cachedRaw = null;
  } catch {
    cachedRaw = undefined;
  }

  notifyListeners();
}

export function subscribeLocalShortlist(listener: () => void): () => void {
  attachWindowStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
