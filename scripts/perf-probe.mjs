#!/usr/bin/env node
/**
 * perf-probe — a repeatable, scriptable look at how the app *feels*.
 *
 *   node scripts/perf-probe.mjs [baseUrl] [--cpu=4] [--webgl] [--json]
 *
 * baseUrl defaults to http://127.0.0.1:3000 (a `next start` build; dev mode
 * numbers are meaningless). --cpu applies CDP CPU throttling (4 ≈ mid-range
 * phone). PERF_CHROMIUM=/path/to/chrome runs a specific Chromium binary,
 * e.g. when the bundled Playwright browser is not installed.
 *
 * What it measures, and the regression each number guards:
 *
 * - load:       TTFB, FCP, LCP (+ the LCP element) on `/`. LCP was hidden
 *               behind <Reveal> until hydration plus a 0.9 s fade (A3).
 * - typing:     Event Timing durations for keystrokes in the directory search,
 *               main-thread and script time over the whole typing run (the
 *               deferred filter render is in no key event), and how many
 *               history writes (= Next router updates) it caused (A4).
 * - nav:        click → URL change → pointer-up event duration, per side-rail
 *               hop, plus any View Transition freeze (A1; should be none).
 * - sameHop:    `/?canton=BE` → logo click → `/` (S3: was a 1.2 s freeze).
 * - scroll:     rAF frame intervals while scrolling 6000 px, and how many
 *               times `<html style>` was written (A7: must be 0).
 * - ambient:    the WebGL backdrop's state after idling on `/` and `/saved`
 *               (A7: "paused", with no frames drawn while idle).
 * - reveal:     whether a filter change re-arms card entrances (A3: 0).
 */
import { chromium } from "@playwright/test";

const args = process.argv.slice(2);
const BASE = (
  args.find((a) => !a.startsWith("--")) ?? "http://127.0.0.1:3000"
).replace(/\/$/, "");
const CPU = Number(args.find((a) => a.startsWith("--cpu="))?.slice(6) ?? 1);
const AS_JSON = args.includes("--json");
// Software WebGL (SwiftShader) makes the ambient backdrop measurable headless,
// but it burns CPU and inflates every other number — so it is opt-in.
const WEBGL = args.includes("--webgl");

const browser = await chromium.launch({
  args: WEBGL ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [],
  ...(process.env.PERF_CHROMIUM
    ? { executablePath: process.env.PERF_CHROMIUM }
    : {}),
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
});
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });

await page.addInitScript(() => {
  const w = window;
  w.__probe = {
    events: [],
    longTasks: [],
    lcp: [],
    vt: [],
    htmlStyleWrites: 0,
    historyWrites: 0,
  };
  const P = w.__probe;
  // Every replaceState is a router-state update in Next (A4b counts them).
  const replace = history.replaceState.bind(history);
  history.replaceState = (...args) => {
    P.historyWrites++;
    return replace(...args);
  };
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      P.events.push({ name: e.name, duration: Math.round(e.duration) });
    }
  }).observe({ type: "event", durationThreshold: 16, buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) P.longTasks.push(Math.round(e.duration));
  }).observe({ type: "longtask", buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      P.lcp.push({
        t: Math.round(e.startTime),
        el: `${e.element?.tagName ?? "?"}.${String(e.element?.className ?? "").slice(0, 40)}`,
      });
    }
  }).observe({ type: "largest-contentful-paint", buffered: true });
  const start = Document.prototype.startViewTransition;
  if (start) {
    Document.prototype.startViewTransition = function (cb) {
      const t0 = performance.now();
      const vt = start.call(this, cb);
      vt.updateCallbackDone.then(() =>
        P.vt.push(Math.round(performance.now() - t0)),
      );
      return vt;
    };
  }
  // documentElement does not exist yet when an init script runs, so watch
  // the document and keep only <html>'s own style writes.
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.target === document.documentElement) P.htmlStyleWrites++;
    }
  }).observe(document, {
    attributes: true,
    attributeFilter: ["style"],
    subtree: true,
  });
});

const probe = () => page.evaluate(() => window.__probe);
const reset = (keys) =>
  page.evaluate((keys) => {
    for (const k of keys) {
      window.__probe[k] = k === "htmlStyleWrites" ? 0 : [];
    }
  }, keys);
const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length
    ? {
        n: s.length,
        p50: s[s.length >> 1],
        p90: s[Math.floor(s.length * 0.9)],
        max: s.at(-1),
      }
    : { n: 0 };
};
const hydrated = () =>
  page.waitForSelector('html[data-theme-hydrated="true"]', {
    state: "attached",
    timeout: 20_000,
  });

const out = { base: BASE, cpu: CPU, webgl: WEBGL };

// ── load ────────────────────────────────────────────────────────────────────
await page.goto(`${BASE}/`, { waitUntil: "load" });
await hydrated();
await page.waitForTimeout(2500);
out.load = await page.evaluate(() => {
  const nav = performance.getEntriesByType("navigation")[0];
  const fcp = performance.getEntriesByName("first-contentful-paint")[0];
  const P = window.__probe;
  return {
    ttfb: Math.round(nav.responseStart),
    fcp: fcp ? Math.round(fcp.startTime) : null,
    lcp: P.lcp.at(-1) ?? null,
    htmlKB: Math.round(nav.decodedBodySize / 1024),
    longTasks: P.longTasks.length,
  };
});

// ── typing ──────────────────────────────────────────────────────────────────
const search = page
  .getByPlaceholder("Search by name, address, or produce")
  .first();
if (await search.count()) {
  await search.click();
  await reset(["events", "longTasks"]);
  await page.evaluate(() => {
    window.__probe.historyWrites = 0;
  });
  // Main-thread time spent while typing — the deferred filter render is not
  // part of any key event, so Event Timing alone cannot see it.
  await cdp.send("Performance.enable");
  const metric = async (name) =>
    (await cdp.send("Performance.getMetrics")).metrics.find(
      (m) => m.name === name,
    )?.value ?? 0;
  const taskBefore = await metric("TaskDuration");
  const scriptBefore = await metric("ScriptDuration");
  await search.pressSequentially("apfel bern", { delay: 120 });
  for (let i = 0; i < 10; i++)
    await page.keyboard.press("Backspace", { delay: 120 });
  await page.waitForTimeout(1200);
  const taskMs = Math.round(
    ((await metric("TaskDuration")) - taskBefore) * 1000,
  );
  const scriptMs = Math.round(
    ((await metric("ScriptDuration")) - scriptBefore) * 1000,
  );
  const p = await probe();
  out.typing = {
    ...stats(
      p.events
        .filter((e) =>
          ["keydown", "keyup", "keypress", "input"].includes(e.name),
        )
        .map((e) => e.duration),
    ),
    longTasks: p.longTasks.length,
    mainThreadMs: taskMs,
    scriptMs,
    historyWrites: p.historyWrites,
  };
}

// ── ambient backdrop, idle on / ─────────────────────────────────────────────
const ambientState = () =>
  page.evaluate(() => {
    const c = document.querySelector("canvas.ambient-backdrop");
    return c
      ? { state: c.dataset.state, frames: Number(c.dataset.frames) }
      : null;
  });
await page.mouse.move(640, 300);
await page.waitForTimeout(5500);
const idle1 = await ambientState();
await page.waitForTimeout(3000);
const idle2 = await ambientState();
out.ambient = {
  home: idle1 && {
    state: idle2.state,
    framesWhileIdle: idle2.frames - idle1.frames,
  },
};

// ── scroll ──────────────────────────────────────────────────────────────────
await reset(["longTasks", "htmlStyleWrites"]);
const frames = await page.evaluate(async () => {
  const ts = [];
  let run = true;
  const tick = (t) => {
    ts.push(t);
    if (run) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  for (let y = 0; y <= 6000; y += 120) {
    window.scrollTo(0, y);
    await new Promise((r) => setTimeout(r, 16));
  }
  run = false;
  return ts.slice(1).map((t, i) => Math.round(t - ts[i]));
});
{
  const p = await probe();
  out.scroll = {
    frameMs: stats(frames),
    over50ms: frames.filter((d) => d > 50).length,
    htmlStyleWrites: p.htmlStyleWrites,
    longTasks: p.longTasks.length,
  };
}
await page.evaluate(() => window.scrollTo(0, 0));

// ── navigation ──────────────────────────────────────────────────────────────
async function hop(selector, path) {
  await reset(["events", "vt"]);
  const t0 = Date.now();
  await page.locator(selector).first().click();
  await page.waitForURL((u) => new URL(u).pathname === path, {
    timeout: 20_000,
  });
  const toUrl = Date.now() - t0;
  await page.waitForTimeout(800);
  const p = await probe();
  const click = p.events.filter((e) => ["pointerup", "click"].includes(e.name));
  return {
    toUrl,
    clickEventMax: Math.max(0, ...click.map((e) => e.duration)),
    vtFreeze: p.vt,
  };
}
out.nav = {
  quickSearch: await hop('aside a[href$="/quick-search"]', "/quick-search"),
  saved: await hop('aside a[href$="/saved"]', "/saved"),
};

// ── ambient on a route without a hero ───────────────────────────────────────
await page.mouse.move(600, 400);
const s1 = await ambientState();
await page.waitForTimeout(1500);
const s2 = await ambientState();
out.ambient.saved = s1 && {
  state: s2.state,
  framesOverIdle: s2.frames - s1.frames,
};

// ── same-path hop (S3) ──────────────────────────────────────────────────────
await page.goto(`${BASE}/?canton=BE`, { waitUntil: "load" });
await hydrated();
await reset(["events", "vt"]);
{
  const t0 = Date.now();
  await page
    .locator('aside a[aria-label][href="/"], aside a[href="/"]')
    .first()
    .click();
  await page.waitForURL((u) => new URL(u).search === "", { timeout: 20_000 });
  const p = await probe();
  out.sameHop = { toUrl: Date.now() - t0, vtFreeze: p.vt };
}

// ── reveal re-arming (A3) ───────────────────────────────────────────────────
await page.waitForTimeout(800);
{
  const armedBefore = await page.locator(".reveal").count();
  const box = page
    .getByPlaceholder("Search by name, address, or produce")
    .first();
  if (await box.count()) {
    await box.fill("hof");
    await page.waitForTimeout(1200);
    await box.fill("");
    await page.waitForTimeout(1200);
  }
  const armedAfter = await page.locator(".reveal:not(.is-visible)").count();
  out.reveal = { armedOnLoad: armedBefore, hiddenAfterFilter: armedAfter };
}

await browser.close();

if (AS_JSON) {
  console.log(JSON.stringify(out, null, 2));
} else {
  const line = (k, v) => console.log(`${k.padEnd(14)} ${JSON.stringify(v)}`);
  console.log(`perf-probe ${BASE} (cpu ×${CPU}${WEBGL ? ", webgl" : ""})`);
  for (const [k, v] of Object.entries(out))
    if (!["base", "cpu", "webgl"].includes(k)) line(k, v);
}
