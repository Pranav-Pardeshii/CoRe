import { describe, expect, it } from "vitest";
import {
  decodeCategory,
  decodeSeatLevel,
  resolveEffectiveCategories,
} from "../categoryLabels";

describe("decodeCategory", () => {
  it("decodes All and ALL consistently", () => {
    expect(decodeCategory("All").displayText).toBe("All Categories (All)");
    expect(decodeCategory("ALL").displayText).toBe("All Categories (All)");
  });

  it("decodes standard structured CET codes", () => {
    expect(decodeCategory("GOPENS").displayText).toBe("General Open — State Level (GOPENS)");
    expect(decodeCategory("LOBCH").displayText).toBe("Ladies-only OBC — Home University (LOBCH)");
    expect(decodeCategory("GNT1O").displayText).toBe(
      "General NT1 — Other than Home University (GNT1O)",
    );
    expect(decodeCategory("DEFOPENS").displayText).toBe("Defence Open — State Level (DEFOPENS)");
    expect(decodeCategory("PWDROBCS").displayText).toBe(
      "PWD (Common Reserved) OBC — State Level (PWDROBCS)",
    );
  });

  it("decodes standalone quotas", () => {
    expect(decodeCategory("TFWS").displayText).toBe("Tuition Fee Waiver Scheme (TFWS)");
    expect(decodeCategory("EWS").displayText).toBe("Economically Weaker Section (EWS)");
    expect(decodeCategory("ORPHAN").displayText).toBe("Orphan Quota (ORPHAN)");
    expect(decodeCategory("ORPHANI").displayText).toBe(
      "Orphan Quota (Institutional) (ORPHANI)",
    );
    expect(decodeCategory("ORPHANN").displayText).toBe(
      "Orphan Quota (Non-Institutional) (ORPHANN)",
    );
    expect(decodeCategory("MI").displayText).toBe("Minority Quota (MI)");
    expect(decodeCategory("AI").displayText).toBe("All India Quota (AI)");
  });

  it("handles dataset edge variants and falls back gracefully on unknown codes", () => {
    expect(decodeCategory("DEFRSEBC").displayText).toBe("Defence (Common Reserved) SEBC (DEFRSEBC)");
    expect(decodeCategory("DEFRNT1SS").displayText).toBe(
      "Defence (Common Reserved) NT1 — State Level (DEFRNT1SS)",
    );
    expect(decodeCategory("CUSTOM99").displayText).toBe("CUSTOM99");
  });

  it("decodes short readable category labels and resolves effective categories accurately", () => {
    expect(decodeCategory("GVJS").shortLabel).toBe("VJ State");
    expect(decodeCategory("GVJH").shortLabel).toBe("VJ Home Univ.");
    expect(decodeCategory("GOPENS").shortLabel).toBe("Open State");
    expect(decodeCategory("LOBCH").shortLabel).toBe("Ladies OBC Home Univ.");
    expect(decodeCategory("TFWS").shortLabel).toBe("Fee Waiver");
    expect(decodeCategory("CUSTOM99").shortLabel).toBe("CUSTOM99");

    expect(resolveEffectiveCategories(["GVJH", "GVJS"], "All")).toEqual({
      effectiveCategories: ["GVJH", "GVJS"],
      usedDefaultFallback: false,
    });
    expect(resolveEffectiveCategories([], "LOBCH")).toEqual({
      effectiveCategories: ["LOBCH"],
      usedDefaultFallback: false,
    });
    expect(resolveEffectiveCategories([], "All")).toEqual({
      effectiveCategories: ["GOPENS"],
      usedDefaultFallback: true,
    });
  });

  it("decodes seat allocation levels", () => {
    expect(decodeSeatLevel("SL")).toBe("State Level");
    expect(decodeSeatLevel("HU_HU")).toBe("Home University (Home Seat)");
    expect(decodeSeatLevel("UNKNOWN")).toBe("UNKNOWN");
  });
});
