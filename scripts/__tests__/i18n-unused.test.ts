import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { messageKeys, references, unusedKeys } from "../i18n-unused.mjs";

describe("i18n-unused", () => {
  it("reads the top-level keys of a message table", () => {
    const source = `export const en: Dict = {
  a_key: "A",
  long_key:
    "wrapped value with nested: colon",
  // a_comment: "not a key",
};`;
    expect(messageKeys(source)).toEqual(["a_key", "long_key"]);
  });

  it("counts string literals and property accesses as uses", () => {
    expect(
      unusedKeys(
        ["used_literal", "used_property", "dead_key"],
        [`t("used_literal"); MESSAGES[locale].used_property;`],
      ),
    ).toEqual(["dead_key"]);
  });

  it("treats each ${…} in a template literal as a wildcard", () => {
    const source = "t(`status_${state}`); t(`${kind}_label`);";
    expect(
      unusedKeys(
        ["status_online", "farm_label", "status", "other_key"],
        [source],
      ),
    ).toEqual(["status", "other_key"]);
  });

  it("ignores templates too generic to name a key", () => {
    expect(references("t(`${key}`); t(`a${b}`);").patterns).toEqual([]);
  });

  it("finds no unused message keys in the app", () => {
    const root = join(__dirname, "..", "..");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (/\/(messages|node_modules)(\/|$)/.test(path)) continue;
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx|mjs)$/.test(entry)) files.push(path);
      }
    };
    for (const dir of ["app", "components", "lib"]) walk(join(root, dir));
    const keys = messageKeys(
      readFileSync(join(root, "lib/messages/en.ts"), "utf8"),
    );
    expect(
      unusedKeys(
        keys,
        files.map((file) => readFileSync(file, "utf8")),
      ),
    ).toEqual([]);
  });
});
