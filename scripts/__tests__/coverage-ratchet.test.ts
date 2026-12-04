import { describe, expect, it } from "vitest";
import { findDrops, ratchet } from "../coverage-ratchet.mjs";

const floors = { statements: 69, branches: 64, functions: 68, lines: 69 };

describe("ratchet", () => {
  it("raises floors to the measured percentage, rounded down", () => {
    expect(
      ratchet(floors, {
        statements: { pct: 72.9 },
        branches: { pct: 64.99 },
        functions: { pct: 70 },
        lines: { pct: 73.01 },
      }),
    ).toEqual({ statements: 72, branches: 64, functions: 70, lines: 73 });
  });

  it("never lowers a floor when coverage falls", () => {
    expect(
      ratchet(floors, {
        statements: { pct: 50 },
        branches: { pct: 40 },
        functions: { pct: 30 },
        lines: { pct: 20 },
      }),
    ).toEqual(floors);
  });
});

describe("findDrops", () => {
  it("reports each metric whose floor went down", () => {
    expect(findDrops(floors, { ...floors, branches: 60, lines: 70 })).toEqual([
      "branches: 64 -> 60",
    ]);
  });

  it("accepts equal or higher floors", () => {
    expect(findDrops(floors, { ...floors, statements: 80 })).toEqual([]);
  });
});
