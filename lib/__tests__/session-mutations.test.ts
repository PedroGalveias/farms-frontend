import { describe, expect, it } from "vitest";
import { runSessionMutation } from "@/lib/session-mutations";

describe("runSessionMutation", () => {
  it("does not let a rejecting operation block the next one", async () => {
    const order: string[] = [];
    let rejectFirst!: (error: Error) => void;
    const first = runSessionMutation(
      () =>
        new Promise<string>((_, reject) => {
          order.push("first:start");
          rejectFirst = reject;
        }),
    );
    const second = runSessionMutation(async () => {
      order.push("second:start");
      return "second";
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(["first:start"]);

    rejectFirst(new Error("boom"));
    await expect(first).rejects.toThrow("boom");
    await expect(second).resolves.toBe("second");
    expect(order).toEqual(["first:start", "second:start"]);
  });

  it("does not let a synchronous throw block the next one", async () => {
    const first = runSessionMutation<string>(() => {
      throw new Error("sync");
    });
    const second = runSessionMutation(async () => "after");

    await expect(first).rejects.toThrow("sync");
    await expect(second).resolves.toBe("after");
  });
});
