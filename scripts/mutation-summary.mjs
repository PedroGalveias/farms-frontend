#!/usr/bin/env node
// Turns a local Stryker run (reports/mutation/mutation.json) into a Markdown
// summary to paste into, or post on, a pull request. Mutation testing runs
// locally, not in CI (see .github/workflows/mutation.yml).
//
//   npm run test:mutation && npm run mutation:summary
//   npm run mutation:summary -- --post 123    post it as a PR comment (gh)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const DETECTED = new Set(["Killed", "Timeout"]);
const UNDETECTED = new Set(["Survived", "NoCoverage"]);

/** Detected / (detected + undetected), in percent; null with no valid mutants. */
function score(detected, undetected) {
  const valid = detected + undetected;
  return valid === 0 ? null : (100 * detected) / valid;
}

/** Per-file and overall counts from a mutation-testing-report-schema report. */
export function summarize(report) {
  const files = Object.entries(report.files ?? {}).map(([path, file]) => {
    const counts = { detected: 0, undetected: 0, ignored: 0 };
    for (const mutant of file.mutants ?? []) {
      if (DETECTED.has(mutant.status)) counts.detected += 1;
      else if (UNDETECTED.has(mutant.status)) counts.undetected += 1;
      else if (mutant.status === "Ignored") counts.ignored += 1;
    }
    return {
      path,
      ...counts,
      score: score(counts.detected, counts.undetected),
    };
  });
  const detected = files.reduce((sum, file) => sum + file.detected, 0);
  const undetected = files.reduce((sum, file) => sum + file.undetected, 0);
  return {
    files,
    detected,
    undetected,
    score: score(detected, undetected),
    thresholds: report.thresholds ?? {},
  };
}

const percent = (value) => (value === null ? "n/a" : `${value.toFixed(2)}%`);

/**
 * The Markdown comment: overall score, then the files below `high`.
 * @param {ReturnType<typeof summarize>} summary
 * @param {{ commit?: string, limit?: number }} [options]
 */
export function toMarkdown(summary, { commit, limit = 15 } = {}) {
  const { high, low } = summary.thresholds;
  const verdict =
    summary.score === null || low === undefined
      ? ""
      : summary.score >= low
        ? " ✅"
        : " ❌";
  const lines = [
    `### Mutation testing (Stryker, \`lib/\`)${commit ? ` @ \`${commit}\`` : ""}`,
    "",
    `**Score: ${percent(summary.score)}**${verdict} (${summary.detected} detected, ${summary.undetected} undetected${
      low === undefined ? "" : `; floor ${low}%`
    })`,
  ];
  const weak = summary.files
    .filter(
      (file) =>
        file.score !== null && (high === undefined || file.score < high),
    )
    .sort(
      (left, right) =>
        left.score - right.score || left.path.localeCompare(right.path),
    );
  if (weak.length > 0) {
    lines.push(
      "",
      `Files below ${high === undefined ? "100" : high}%${weak.length > limit ? ` (lowest ${limit} of ${weak.length})` : ""}:`,
      "",
      "| File | Score | Undetected |",
      "|---|---:|---:|",
      ...weak
        .slice(0, limit)
        .map(
          (file) =>
            `| \`${file.path}\` | ${percent(file.score)} | ${file.undetected} |`,
        ),
    );
  }
  lines.push(
    "",
    "_Run locally: `npm run test:mutation`; full report in `reports/mutation/index.html`._",
  );
  return lines.join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const report = JSON.parse(
    readFileSync("reports/mutation/mutation.json", "utf8"),
  );
  let commit;
  try {
    commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      encoding: "utf8",
    }).trim();
  } catch {
    commit = undefined;
  }
  const markdown = toMarkdown(summarize(report), { commit });
  const postIndex = process.argv.indexOf("--post");
  if (postIndex >= 0) {
    const pr = process.argv[postIndex + 1];
    if (!pr) throw new Error("--post needs a pull request number");
    execFileSync("gh", ["pr", "comment", pr, "--body-file", "-"], {
      input: markdown,
      stdio: ["pipe", "inherit", "inherit"],
    });
  } else {
    console.log(markdown);
  }
}
