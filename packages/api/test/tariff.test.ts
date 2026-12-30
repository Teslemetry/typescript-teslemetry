import { test } from "node:test";
import assert from "node:assert/strict";
import { getTariffPeriods, type TariffContentV2 } from "../src/index.js";

// Intent: prices ahead are never an hour out while the clocks repeat an hour at
// the end of daylight saving.

function tariff(
  windows: Record<string, [from: string, to: string][]>,
  rates: Record<string, number>,
): TariffContentV2 {
  const period = ([from, to]: [string, string]) => {
    const [fromHour, fromMinute] = from.split(":").map(Number);
    const [toHour, toMinute] = to.split(":").map(Number);
    return { toDayOfWeek: 6, fromHour, fromMinute, toHour, toMinute };
  };
  return {
    seasons: {
      AllYear: {
        fromMonth: 1,
        fromDay: 1,
        toMonth: 12,
        toDay: 31,
        tou_periods: Object.fromEntries(
          Object.entries(windows).map(([name, list]) => [
            name,
            { periods: list.map(period) },
          ]),
        ),
      },
    },
    energy_charges: { AllYear: { rates } },
  } as unknown as TariffContentV2;
}

function upcoming(content: TariffContentV2, now: string, timeZone: string) {
  const resolution = getTariffPeriods(content, new Date(now), {
    timeZone,
    horizonHours: 4,
  });
  return {
    nextChange: resolution?.nextChange.toISOString(),
    periods: resolution?.upcoming?.map(({ start, end, buy }) => [
      start.toISOString(),
      end.toISOString(),
      buy.price,
    ]),
  };
}

test("getTariffPeriods starts upcoming prices now, not an hour ago, in the second pass of a repeated hour", () => {
  // The windows of a Californian electric vehicle plan.
  const evPlan = tariff(
    {
      OFF_PEAK: [["0:00", "15:00"]],
      PARTIAL_PEAK: [["15:00", "16:00"], ["21:00", "0:00"]],
      ON_PEAK: [["16:00", "21:00"]],
    },
    { OFF_PEAK: 0.31, PARTIAL_PEAK: 0.51, ON_PEAK: 0.62 },
  );

  // Los Angeles goes back at 09:00 UTC, so this is the second 01:15.
  assert.deepEqual(
    upcoming(evPlan, "2026-11-01T09:15:00Z", "America/Los_Angeles").periods,
    [["2026-11-01T09:15:00.000Z", "2026-11-01T13:15:00.000Z", 0.31]],
  );
});

test("getTariffPeriods gives a next change inside the first pass of a repeated hour, not an hour late", () => {
  // The windows of the UK's Economy 7, whose night rate can start at 01:30.
  const economy7 = tariff(
    { ON_PEAK: [["8:30", "1:30"]], OFF_PEAK: [["1:30", "8:30"]] },
    { ON_PEAK: 0.29, OFF_PEAK: 0.14 },
  );

  // London goes back at 01:00 UTC, so this is the first 01:15.
  assert.deepEqual(
    upcoming(economy7, "2026-10-25T00:15:00Z", "Europe/London"),
    {
      nextChange: "2026-10-25T00:30:00.000Z",
      periods: [
        ["2026-10-25T00:15:00.000Z", "2026-10-25T00:30:00.000Z", 0.29],
        ["2026-10-25T00:30:00.000Z", "2026-10-25T05:15:00.000Z", 0.14],
      ],
    },
  );
});
