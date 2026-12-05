#!/usr/bin/env node
// Lists message keys (lib/messages/en.ts) that no source file references.
//
//   node scripts/i18n-unused.mjs          print the unused keys
//   node scripts/i18n-unused.mjs --check  ...and exit 1 if there are any
//
// A key counts as used when it appears as a string literal or a property
// access (`MESSAGES[locale].not_found_body`) anywhere in app/, components/ or
// lib/ (outside lib/messages), or when it matches a template
// literal there: each `${…}` is a wildcard, so `status_${state}` keeps every
// `status_*` key. A template must carry at least three static characters
// including an underscore to count, so a bare `${key}` does not keep
// everything alive.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SOURCE_DIRS = ["app", "components", "lib"];
const SKIP = [/\/messages\//, /\/node_modules\//];

/** Top-level keys of a message table, in file order. */
export function messageKeys(source) {
  return [...source.matchAll(/^ {2}([A-Za-z0-9_]+):/gm)].map(
    (match) => match[1],
  );
}

function* sourceFiles(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (SKIP.some((pattern) => pattern.test(path))) continue;
    if (statSync(path).isDirectory()) {
      yield* sourceFiles(path);
    } else if (/\.(ts|tsx|mjs)$/.test(entry)) {
      yield path;
    }
  }
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * What one source file references: exact string literals and property
 * accesses, and template literals turned into anchored patterns.
 */
export function references(source) {
  const literals = new Set();
  for (const match of source.matchAll(/["'`]([A-Za-z0-9_]+)["'`]/g)) {
    literals.add(match[1]);
  }
  for (const match of source.matchAll(/\.([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
    literals.add(match[1]);
  }
  const patterns = [];
  for (const match of source.matchAll(/`([^`]*\$\{[^`]*)`/g)) {
    const parts = match[1].split(/\$\{[^}]*\}/);
    const fixed = parts.join("");
    if (fixed.length < 3 || !fixed.includes("_")) continue;
    if (!/^[A-Za-z0-9_]*$/.test(fixed)) continue;
    patterns.push(new RegExp(`^${parts.map(escapeRegExp).join(".+")}$`));
  }
  return { literals, patterns };
}

export function unusedKeys(keys, sources) {
  const literals = new Set();
  const patterns = [];
  for (const source of sources) {
    const found = references(source);
    for (const literal of found.literals) literals.add(literal);
    patterns.push(...found.patterns);
  }
  return keys.filter(
    (key) =>
      !literals.has(key) && !patterns.some((pattern) => pattern.test(key)),
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const ROOT = fileURLToPath(new URL("..", import.meta.url));
  const keys = messageKeys(
    readFileSync(join(ROOT, "lib/messages/en.ts"), "utf8"),
  );
  const files = SOURCE_DIRS.flatMap((dir) => [...sourceFiles(join(ROOT, dir))]);
  const unused = unusedKeys(
    keys,
    files.map((file) => readFileSync(file, "utf8")),
  );
  for (const key of unused) console.log(key);
  console.error(
    `${unused.length} of ${keys.length} keys unused across ${files.length} files (${SOURCE_DIRS.join(", ")}; ${relative(ROOT, join(ROOT, "lib/messages"))} excluded)`,
  );
  if (process.argv.includes("--check") && unused.length > 0) {
    process.exitCode = 1;
  }
}
