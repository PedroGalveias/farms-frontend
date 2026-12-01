import { describe, expect, it } from "vitest";
import { foldText } from "@/lib/text-fold";

describe("foldText", () => {
  it("lower-cases and strips diacritics", () => {
    expect(foldText("Zürich")).toBe("zurich");
    expect(foldText("Genève")).toBe("geneve");
    expect(foldText("GRAUBÜNDEN")).toBe("graubunden");
    expect(foldText("Käse & Œufs")).toBe("kase & œufs");
  });

  it("leaves plain ASCII alone apart from case", () => {
    expect(foldText("Berghof 3000")).toBe("berghof 3000");
  });
});
