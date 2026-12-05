import { describe, expect, it } from "vitest";
import { summarize, toMarkdown } from "../mutation-summary.mjs";

const mutants = (statuses: string[]) =>
  statuses.map((status, index) => ({ id: String(index), status }));

const report = {
  thresholds: { high: 95, low: 90 },
  files: {
    "lib/a.ts": {
      mutants: mutants(["Killed", "Killed", "Survived", "Ignored"]),
    },
    "lib/b.ts": {
      mutants: mutants(["Killed", "Timeout", "NoCoverage", "Survived"]),
    },
    "lib/c.ts": { mutants: mutants(["Killed", "CompileError"]) },
    "lib/d.ts": { mutants: mutants(["Ignored"]) },
  },
};

describe("summarize", () => {
  it("scores detected over detected plus undetected", () => {
    const summary = summarize(report);
    expect(summary.detected).toBe(5);
    expect(summary.undetected).toBe(3);
    expect(summary.score).toBeCloseTo(62.5);
    const byPath = Object.fromEntries(
      summary.files.map((file) => [file.path, file]),
    );
    expect(byPath["lib/a.ts"]).toMatchObject({ ignored: 1, undetected: 1 });
    expect(byPath["lib/b.ts"]?.score).toBe(50);
    expect(byPath["lib/c.ts"]?.score).toBe(100);
    expect(byPath["lib/d.ts"]?.score).toBeNull();
  });
});

describe("toMarkdown", () => {
  it("leads with the score against the floor and lists weak files, lowest first", () => {
    const markdown = toMarkdown(summarize(report), { commit: "abc1234" });
    expect(markdown).toContain("@ `abc1234`");
    expect(markdown).toContain("**Score: 62.50%** ❌");
    expect(markdown).toContain("floor 90%");
    const rows = markdown.split("\n").filter((line) => line.startsWith("| `"));
    expect(rows).toEqual([
      "| `lib/b.ts` | 50.00% | 2 |",
      "| `lib/a.ts` | 66.67% | 1 |",
    ]);
  });

  it("passes above the floor and caps the table", () => {
    const passing = {
      thresholds: { high: 100, low: 50 },
      files: Object.fromEntries(
        Array.from({ length: 4 }, (_, index) => [
          `lib/f${index}.ts`,
          { mutants: mutants(["Killed", "Killed", "Survived"]) },
        ]),
      ),
    };
    const markdown = toMarkdown(summarize(passing), { limit: 2 });
    expect(markdown).toContain("✅");
    expect(markdown).toContain("(lowest 2 of 4)");
    expect(
      markdown.split("\n").filter((line) => line.startsWith("| `")),
    ).toHaveLength(2);
  });
});
