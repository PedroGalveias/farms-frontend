import { describe, expect, it } from "vitest";
import { authUserBody, normalizeSetCookie, relayJson } from "@/lib/bff";

const PROD = new URL("https://farms.example/api/auth/login");
const LOCAL = new URL("http://localhost:3000/api/auth/login");

describe("normalizeSetCookie", () => {
  it("owns Path, HttpOnly, SameSite and Secure; drops Domain", () => {
    expect(
      normalizeSetCookie(
        "s=v; Domain=.x.com; Path=/a; secure; SameSite=None; Partitioned; Expires=Wed, 01 Jan 2031 00:00:00 GMT",
        PROD,
      ),
    ).toBe(
      "s=v; Expires=Wed, 01 Jan 2031 00:00:00 GMT; Path=/; HttpOnly; SameSite=Lax; Secure",
    );
  });

  it("leaves Secure off for plain-HTTP localhost only", () => {
    expect(normalizeSetCookie("s=v", LOCAL)).toBe(
      "s=v; Path=/; HttpOnly; SameSite=Lax",
    );
    expect(
      normalizeSetCookie("s=v", new URL("http://127.0.0.1:3000/")),
    ).not.toContain("Secure");
    expect(
      normalizeSetCookie("s=v", new URL("http://farms.example/")),
    ).toContain("Secure");
  });

  it("keeps a purge (Max-Age=0)", () => {
    expect(normalizeSetCookie("s=; Max-Age=0", PROD)).toContain("Max-Age=0");
  });

  it("rejects a header without a name=value pair", () => {
    expect(normalizeSetCookie("; HttpOnly", PROD)).toBeNull();
    expect(normalizeSetCookie("", PROD)).toBeNull();
  });
});

describe("relayJson", () => {
  it("answers a null-body status without a body", async () => {
    const res = await relayJson(new Response(null, { status: 204 }));
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
  });

  it("turns an unpicked success into {}", async () => {
    const res = await relayJson(
      new Response(JSON.stringify({ secret: 1 }), { status: 202 }),
    );
    expect(res.status).toBe(202);
    await expect(res.json()).resolves.toEqual({});
  });

  it("caps a long backend error", async () => {
    const res = await relayJson(
      new Response(JSON.stringify({ error: "x".repeat(1000) }), {
        status: 400,
      }),
    );
    const body = (await res.json()) as { error: string };
    expect(body.error).toHaveLength(300);
  });
});

describe("authUserBody", () => {
  it("keeps only user_id, role and username", () => {
    expect(authUserBody({ user_id: "u", role: "user", extra: 1 })).toEqual({
      user_id: "u",
      role: "user",
    });
    expect(authUserBody({ role: "user" })).toBeNull();
  });
});
