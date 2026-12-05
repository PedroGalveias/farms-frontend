import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import { useFarmDirectory } from "@/components/home/useFarmDirectory";
import { facetsFromFarms } from "@/lib/directory-facets";
import { DEFAULT_DIRECTORY_PARAMS } from "@/lib/directory-params";
import { directorySeed } from "@/lib/directory-view";
import type { Farm } from "@/types/farm";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(""),
}));

function farm(index: number): Farm {
  return {
    id: `f${index}`,
    name: index % 10 === 0 ? `Berghof ${index}` : `Hof ${index}`,
    address: "Dorfstrasse 1",
    canton: "BE",
    coordinates: "46.95,7.45",
    categories: ["Gemüse"],
    created_at: new Date(Date.UTC(2026, 0, 1 + index)).toISOString(),
    updated_at: null,
  };
}

const ALL = Array.from({ length: 40 }, (_, index) => farm(index));
const facets = facetsFromFarms(ALL);
const { farms: SENT, seed } = directorySeed({
  farms: ALL,
  params: DEFAULT_DIRECTORY_PARAMS,
  facets,
  isNarrowed: false,
});

function wrapper({ children }: { children: ReactNode }) {
  return <LanguageProvider>{children}</LanguageProvider>;
}

function deferredFetch() {
  let resolve!: (response: Response) => void;
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = String(input);
    if (url.startsWith("/api/farms/refresh")) {
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return new Promise<Response>((next) => {
      resolve = next;
    });
  });
  return { spy, respond: (response: Response) => resolve(response) };
}

async function setup() {
  const view = renderHook(
    () => useFarmDirectory(SENT, DEFAULT_DIRECTORY_PARAMS, facets, false, seed),
    { wrapper },
  );
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("useFarmDirectory with a server seed", () => {
  it("shows the first page and the exact total until the full list lands", async () => {
    const pending = deferredFetch();
    const { result } = await setup();

    expect(pending.spy).toHaveBeenCalledWith(
      "/api/farms",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(result.current.visibleFarms.map((entry) => entry.id)).toEqual(
      seed.resultIds,
    );
    expect(result.current.resultCount).toBe(40);
    expect(result.current.isLoadingAll).toBe(true);
    expect(result.current.isUpdating).toBe(false);

    await act(async () => {
      pending.respond(Response.json({ farms: ALL, complete: true }));
    });
    await waitFor(() => expect(result.current.isLoadingAll).toBe(false));
    expect(result.current.visibleFarms).toHaveLength(40);
    expect(result.current.farms).toBe(result.current.farms);
    expect(result.current.fullListComplete).toBe(true);
  });

  it("holds a change the first page cannot answer, then applies it", async () => {
    const pending = deferredFetch();
    const { result } = await setup();

    act(() => result.current.setSearchTerm("Berghof"));
    expect(result.current.isUpdating).toBe(true);
    expect(result.current.visibleFarms).toEqual([]);

    await act(async () => {
      pending.respond(Response.json({ farms: ALL, complete: true }));
    });
    await waitFor(() => expect(result.current.isUpdating).toBe(false));
    expect(result.current.visibleFarms.map((entry) => entry.name)).toEqual([
      "Berghof 30",
      "Berghof 20",
      "Berghof 10",
      "Berghof 0",
    ]);
  });

  it("accepts the older bare-array body and reports a partial list", async () => {
    const pending = deferredFetch();
    const { result } = await setup();
    await act(async () => {
      pending.respond(Response.json(ALL));
    });
    await waitFor(() => expect(result.current.isLoadingAll).toBe(false));
    expect(result.current.fullListComplete).toBe(true);

    const second = deferredFetch();
    act(() => result.current.refreshDirectory());
    await waitFor(() =>
      expect(second.spy).toHaveBeenCalledWith(
        expect.stringMatching(/^\/api\/farms\?fresh=\d+$/),
        expect.anything(),
      ),
    );
    await act(async () => {
      second.respond(Response.json({ farms: ALL, complete: false }));
    });
    await waitFor(() => expect(result.current.fullListComplete).toBe(false));
  });

  it("offers a retry when the full list fails, keeping the first page", async () => {
    const pending = deferredFetch();
    const { result } = await setup();
    await act(async () => {
      pending.respond(new Response("down", { status: 503 }));
    });
    await waitFor(() => expect(result.current.fullListFailed).toBe(true));
    expect(result.current.isLoadingAll).toBe(false);
    expect(result.current.visibleFarms).toHaveLength(seed.resultIds.length);

    act(() => result.current.setSearchTerm("Berghof"));
    expect(result.current.isUpdating).toBe(false);
    expect(result.current.visibleFarms).toEqual([]);

    const retry = deferredFetch();
    act(() => result.current.refreshDirectory());
    expect(result.current.isLoadingAll).toBe(true);
    await act(async () => {
      retry.respond(Response.json({ farms: ALL, complete: true }));
    });
    await waitFor(() => expect(result.current.fullListFailed).toBe(false));
    expect(result.current.visibleFarms).toHaveLength(4);
  });

  it("waits for the full list before showing the map", async () => {
    deferredFetch();
    const { result } = await setup();
    act(() => result.current.setViewMode("map"));
    expect(result.current.isUpdating).toBe(true);
  });
});
