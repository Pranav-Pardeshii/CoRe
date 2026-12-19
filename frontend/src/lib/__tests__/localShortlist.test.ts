import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EligibleCollege } from "../../api/types";
import {
  addLocalShortlistItem,
  clearLocalShortlist,
  getLocalShortlist,
  LOCAL_SHORTLIST_STORAGE_KEY,
  MAX_LOCAL_SHORTLIST_ITEMS,
  removeLocalShortlistByBranchCodes,
  removeLocalShortlistItem,
  reorderLocalShortlist,
} from "../localShortlist";

function makeCollege(index: number): EligibleCollege {
  const padded = String(index).padStart(4, "0");
  return {
    college: `College ${padded}`,
    branch: `Branch ${padded}`,
    branch_code: `06${padded}245`,
    min_cutoff: 90.0,
    max_cutoff: 95.0,
  };
}

describe("localShortlist storage engine", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearLocalShortlist();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearLocalShortlist();
  });

  it("adds items with negative monotonic IDs and derived 5-digit college_code", () => {
    const first = addLocalShortlistItem(makeCollege(1));
    const second = addLocalShortlistItem(makeCollege(2));

    expect(first).toEqual({
      id: -1,
      college_code: "06000",
      branch_code: "060001245",
      college_name: "College 0001",
      branch_name: "Branch 0001",
    });
    expect(second.id).toBe(-2);
    expect(getLocalShortlist()).toHaveLength(2);
  });

  it("rejects duplicate branch_code entries with a plain-English error", () => {
    const college = makeCollege(10);
    addLocalShortlistItem(college);

    expect(() => addLocalShortlistItem(college)).toThrow(/already in your Option Form/i);
    expect(getLocalShortlist()).toHaveLength(1);
  });

  it("enforces the 100-item maximum limit", () => {
    for (let i = 1; i <= MAX_LOCAL_SHORTLIST_ITEMS; i += 1) {
      addLocalShortlistItem(makeCollege(i));
    }
    expect(getLocalShortlist()).toHaveLength(MAX_LOCAL_SHORTLIST_ITEMS);

    expect(() => addLocalShortlistItem(makeCollege(101))).toThrow(/up to 100 choices/i);
  });

  it("reorders and removes items cleanly while keeping negative monotonic IDs unique", () => {
    const first = addLocalShortlistItem(makeCollege(1));
    const second = addLocalShortlistItem(makeCollege(2));
    const third = addLocalShortlistItem(makeCollege(3));

    const reordered = reorderLocalShortlist([third.id, first.id, second.id]);
    expect(reordered.map((item) => item.id)).toEqual([third.id, first.id, second.id]);

    removeLocalShortlistItem(first.id);
    expect(getLocalShortlist().map((item) => item.id)).toEqual([third.id, second.id]);

    const fourth = addLocalShortlistItem(makeCollege(4));
    expect(fourth.id).toBe(-4);

    removeLocalShortlistByBranchCodes([third.branch_code]);
    expect(getLocalShortlist().map((item) => item.id)).toEqual([second.id, fourth.id]);
  });

  it("recovers gracefully from corrupted JSON, malformed items, duplicates, and oversized arrays", () => {
    window.localStorage.setItem(LOCAL_SHORTLIST_STORAGE_KEY, "{not-valid-json");
    expect(getLocalShortlist()).toEqual([]);

    const mixedPayload = [
      "bad-entry",
      { id: 5, branch_code: "060001", college_name: "Positive ID", branch_name: "CS" },
      { id: -1, branch_code: "060001245", college_name: "Valid A", branch_name: "CS" },
      { id: -2, branch_code: "060001245", college_name: "Duplicate Code", branch_name: "CS" },
      { id: -3, branch_code: "", college_name: "Missing Code", branch_name: "CS" },
      { id: -4, branch_code: "060002245", college_name: "Valid B", branch_name: "IT" },
    ];
    window.localStorage.setItem(LOCAL_SHORTLIST_STORAGE_KEY, JSON.stringify(mixedPayload));

    const recovered = getLocalShortlist();
    expect(recovered).toEqual([
      {
        id: -1,
        college_code: "06000",
        branch_code: "060001245",
        college_name: "Valid A",
        branch_name: "CS",
      },
      {
        id: -4,
        college_code: "06000",
        branch_code: "060002245",
        college_name: "Valid B",
        branch_name: "IT",
      },
    ]);
  });

  it("falls back to in-memory storage when localStorage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("Blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Blocked");
    });

    const added = addLocalShortlistItem(makeCollege(7));
    expect(added.id).toBe(-1);
    expect(getLocalShortlist()).toHaveLength(1);
  });

  it("prefers college.college_code over slicing branch_code", () => {
    const added = addLocalShortlistItem({
      college: "COEP Technological University",
      college_code: "16006",
      branch: "Computer Engineering",
      branch_code: "0600624510",
      min_cutoff: 99.5,
      max_cutoff: 99.8,
    });
    expect(added.college_code).toBe("16006");
  });
});
