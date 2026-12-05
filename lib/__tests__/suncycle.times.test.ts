import { describe, expect, it } from "vitest";
import {
  DEFAULT_COORDS,
  isDaylight,
  nextSunFlip,
  sunTimes,
} from "@/lib/suncycle";

const { latitude, longitude } = DEFAULT_COORDS;
const MINUTE = 60_000;

/** Within `minutes` of an ISO instant. */
function near(actual: Date, iso: string, minutes: number) {
  expect(Math.abs(actual.getTime() - Date.parse(iso))).toBeLessThanOrEqual(
    minutes * MINUTE,
  );
}

describe("sunTimes — Bern", () => {
  // Approximate published times for Bern, in UTC. The sunrise equation
  // is good to a few minutes; these pin it to that accuracy, and the exact
  // values below pin the implementation so a refactor cannot drift.
  it.each([
    ["2026-06-21", "2026-06-21T03:33:00Z", "2026-06-21T19:29:00Z"],
    ["2026-12-21", "2026-12-21T07:13:00Z", "2026-12-21T15:42:00Z"],
    ["2026-03-20", "2026-03-20T05:34:00Z", "2026-03-20T17:43:00Z"],
  ])("%s is within four minutes of the published times", (day, rise, set) => {
    const times = sunTimes(new Date(`${day}T12:00:00Z`), latitude, longitude)!;
    near(times.sunrise, rise, 4);
    near(times.sunset, set, 4);
  });

  it.each([
    ["2026-06-21", "2026-06-21T03:36:34.322Z", "2026-06-21T19:29:50.124Z"],
    ["2026-12-21", "2026-12-21T07:14:05.873Z", "2026-12-21T15:44:48.127Z"],
    ["2026-03-20", "2026-03-20T05:35:10.847Z", "2026-03-20T17:42:57.101Z"],
  ])("%s gives exactly the same instants as before", (day, rise, set) => {
    const times = sunTimes(new Date(`${day}T12:00:00Z`), latitude, longitude)!;
    near(times.sunrise, rise, 0.01);
    near(times.sunset, set, 0.01);
  });

  it("answers for the civil day, whatever the hour asked", () => {
    const morning = sunTimes(
      new Date("2026-06-21T00:30:00Z"),
      latitude,
      longitude,
    )!;
    const evening = sunTimes(
      new Date("2026-06-21T23:30:00Z"),
      latitude,
      longitude,
    )!;
    expect(evening.sunrise.getTime()).toBe(morning.sunrise.getTime());
  });

  it("moves with longitude: further east rises earlier", () => {
    const day = new Date("2026-06-21T12:00:00Z");
    const west = sunTimes(day, latitude, 6)!;
    const east = sunTimes(day, latitude, 10)!;
    // 4° of longitude is 16 minutes of solar time.
    near(
      east.sunrise,
      new Date(west.sunrise.getTime() - 16 * MINUTE).toISOString(),
      1,
    );
  });

  it("returns null in polar day and polar night", () => {
    expect(sunTimes(new Date("2026-06-21T12:00:00Z"), 80, 0)).toBeNull();
    expect(sunTimes(new Date("2026-12-21T12:00:00Z"), 80, 0)).toBeNull();
  });
});

describe("isDaylight", () => {
  const times = sunTimes(
    new Date("2026-06-21T12:00:00Z"),
    latitude,
    longitude,
  )!;

  it("is light from sunrise inclusive to sunset exclusive", () => {
    const at = (offset: number, edge: Date) =>
      isDaylight(new Date(edge.getTime() + offset), latitude, longitude);
    expect(at(-1, times.sunrise)).toBe(false);
    expect(at(0, times.sunrise)).toBe(true);
    expect(at(-1, times.sunset)).toBe(true);
    expect(at(0, times.sunset)).toBe(false);
  });

  it("falls back to 07:00–19:00 local in polar conditions", () => {
    const local = (hour: number) => {
      const date = new Date("2026-06-21T00:00:00");
      date.setHours(hour);
      return isDaylight(date, 80, 0);
    };
    expect(local(6)).toBe(false);
    expect(local(7)).toBe(true);
    expect(local(18)).toBe(true);
    expect(local(19)).toBe(false);
  });
});

describe("nextSunFlip", () => {
  const today = sunTimes(
    new Date("2026-06-21T12:00:00Z"),
    latitude,
    longitude,
  )!;
  const tomorrow = sunTimes(
    new Date("2026-06-22T12:00:00Z"),
    latitude,
    longitude,
  )!;
  const flip = (date: Date) => nextSunFlip(date, latitude, longitude).getTime();

  it("is today's sunrise before dawn", () => {
    expect(flip(new Date(today.sunrise.getTime() - 1))).toBe(
      today.sunrise.getTime(),
    );
  });

  it("is today's sunset from sunrise on", () => {
    expect(flip(today.sunrise)).toBe(today.sunset.getTime());
  });

  it("is tomorrow's sunrise from sunset on", () => {
    expect(flip(today.sunset)).toBe(tomorrow.sunrise.getTime());
  });

  it("re-checks in six hours in polar conditions", () => {
    const now = new Date("2026-06-21T12:00:00Z");
    expect(nextSunFlip(now, 80, 0).getTime()).toBe(
      now.getTime() + 6 * 3_600_000,
    );
  });
});
