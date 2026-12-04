import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * Coverage ratchet for the whole-app Vitest gate.
 *
 * The floors live in coverage-thresholds.json (read by vitest.config.mts) so
 * this script can update and compare them without rewriting TypeScript.
 *
 *   node scripts/coverage-ratchet.mjs update
 *     Raise each floor to the measured coverage (rounded down) from
 *     coverage/coverage-summary.json. Never lowers a floor.
 *
 *   node scripts/coverage-ratchet.mjs check <git-ref>
 *     Fail if any floor is lower than the one committed on <git-ref>
 *     (CI passes the PR's base branch). A ref without the file passes.
 */

export const METRICS = ["statements", "branches", "functions", "lines"];
export const THRESHOLDS_FILE = "coverage-thresholds.json";
export const SUMMARY_FILE = "coverage/coverage-summary.json";

/** Return the floors raised to the measured totals, never lowered. */
export function ratchet(current, summaryTotal) {
  const next = { ...current };
  for (const metric of METRICS) {
    const measured = Math.floor(summaryTotal[metric].pct);
    if (measured > next[metric]) next[metric] = measured;
  }
  return next;
}

/** List the metrics whose floor is lower than the base floor. */
export function findDrops(base, head) {
  return METRICS.filter((metric) => head[metric] < base[metric]).map(
    (metric) => `${metric}: ${base[metric]} -> ${head[metric]}`,
  );
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function readBaseThresholds(ref) {
  try {
    return JSON.parse(
      execFileSync("git", ["show", `${ref}:${THRESHOLDS_FILE}`], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }),
    );
  } catch {
    return null;
  }
}

function main([command, ref]) {
  const head = readJson(THRESHOLDS_FILE);

  if (command === "update") {
    const next = ratchet(head, readJson(SUMMARY_FILE).total);
    writeFileSync(THRESHOLDS_FILE, `${JSON.stringify(next, null, 2)}\n`);
    for (const metric of METRICS) {
      const note = next[metric] > head[metric] ? ` (was ${head[metric]})` : "";
      console.log(`${metric}: ${next[metric]}${note}`);
    }
    return 0;
  }

  if (command === "check" && ref) {
    const base = readBaseThresholds(ref);
    if (!base) {
      console.log(`No ${THRESHOLDS_FILE} on ${ref}; nothing to compare.`);
      return 0;
    }
    const drops = findDrops(base, head);
    if (drops.length > 0) {
      console.error(
        `Coverage floors dropped below ${ref}:\n  ${drops.join("\n  ")}\n` +
          "Add tests instead of lowering the floors in " +
          `${THRESHOLDS_FILE}.`,
      );
      return 1;
    }
    console.log(`Coverage floors are at or above ${ref}.`);
    return 0;
  }

  console.error("Usage: coverage-ratchet.mjs update | check <git-ref>");
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = main(process.argv.slice(2));
}
