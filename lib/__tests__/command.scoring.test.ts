import { describe, expect, it } from "vitest";
import { fuzzyScore, rankCommands, type CommandItem } from "@/lib/command";

// Exact scores, so a change to the weighting is a deliberate, visible decision.

describe("fuzzyScore", () => {
  it("scores an empty or blank query as a neutral match", () => {
    expect(fuzzyScore("", "Bern")).toBe(0);
    expect(fuzzyScore("   ", "Bern")).toBe(0);
  });

  it("rewards substrings at the start or on a word boundary", () => {
    expect(fuzzyScore("ber", "Bern")).toBe(1100);
    expect(fuzzyScore(" ber ", "Bern")).toBe(1100);
    expect(fuzzyScore("hof", "Sonnen hof")).toBe(1093);
    expect(fuzzyScore("hof", "Sonnen\thof")).toBe(1093);
    expect(fuzzyScore("zurich", "Zürich")).toBe(1100);
  });

  it("scores a mid-word substring lower, and later hits lower still", () => {
    expect(fuzzyScore("ern", "Bern")).toBe(1039);
    expect(fuzzyScore("hof", "Sonnenhof")).toBe(1034);
  });

  it("scores an in-order subsequence by its consecutive runs", () => {
    expect(fuzzyScore("bn", "Bern")).toBe(3);
    expect(fuzzyScore("brn", "Bern")).toBe(5);
    expect(fuzzyScore("bern", "b-e-r-n")).toBe(5);
  });

  it("returns null when the characters are missing or out of order", () => {
    expect(fuzzyScore("bx", "Bern")).toBeNull();
    expect(fuzzyScore("nb", "Bern")).toBeNull();
  });
});

describe("rankCommands", () => {
  const item = (id: string, extra: Partial<CommandItem> = {}): CommandItem => ({
    id,
    kind: "farm",
    label: id,
    ...extra,
  });

  it("keeps the input order, capped, for an empty query", () => {
    const items = [item("a"), item("b"), item("c")];
    expect(rankCommands("  ", items, 2).map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("weights label hits double and adds hint/keyword hits on top", () => {
    const items = [
      item("meta-only", { label: "Xyz", keywords: "Bern" }),
      item("label-only", { label: "Bern" }),
      item("label-and-hint", { label: "Bern", hint: "Bern" }),
      item("no-match", { label: "Zug" }),
    ];
    expect(rankCommands("bern", items).map((i) => i.id)).toEqual([
      "label-and-hint",
      "label-only",
      "meta-only",
    ]);
  });

  it("never matches on hint or keyword text an item does not have", () => {
    expect(rankCommands("was here", [item("Zug")])).toEqual([]);
    expect(rankCommands("was here", [item("Zug", { hint: "ZG" })])).toEqual([]);
  });

  it("breaks score ties by input order and honours the limit", () => {
    const items = [item("Bern 1"), item("Bern 2"), item("Bern 3")];
    expect(rankCommands("bern", items).map((i) => i.id)).toEqual([
      "Bern 1",
      "Bern 2",
      "Bern 3",
    ]);
    expect(rankCommands("bern", items, 1).map((i) => i.id)).toEqual(["Bern 1"]);
  });
});
