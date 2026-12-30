import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Teslemetry } from "../src/Teslemetry.js";
import type { Logger } from "../src/logger.js";
import type { SseSiteInfo } from "../src/const.js";

const silentLogger: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

function makeTeslemetry(
  fetchImpl: (request: Request) => Promise<Response>,
): Teslemetry {
  const teslemetry = new Teslemetry(async () => "token", {
    region: "na",
    logger: silentLogger,
  });
  teslemetry.client.setConfig({ fetch: fetchImpl as typeof fetch });
  return teslemetry;
}

test("setTimeOfUseSettings posts the tou_settings body to the site's time_of_use_settings endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;
  let receivedBody: unknown;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    receivedBody = JSON.parse(await request.text());
    return new Response(
      JSON.stringify({ response: { code: 200, message: "Updated" } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });

  const touSettings = {
    tariff_content_v2: {
      code: "PGE-EV2-A",
      utility: "PG&E",
      currency: "USD",
    },
  };

  const result = await teslemetry
    .energySite(siteId)
    .setTimeOfUseSettings({ tou_settings: touSettings });

  assert.equal(receivedMethod, "POST");
  assert.match(
    receivedUrl ?? "",
    new RegExp(`/api/1/energy_sites/${siteId}/time_of_use_settings(?:[?].*)?$`),
  );
  assert.deepEqual(receivedBody, { tou_settings: touSettings });
  assert.deepEqual(result, { response: { code: 200, message: "Updated" } });
});

test("getPrograms fetches the site's programs endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    return new Response(JSON.stringify({ response: { programs: [] } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const result = await teslemetry.energySite(siteId).getPrograms();

  assert.equal(receivedMethod, "GET");
  assert.match(
    receivedUrl ?? "",
    new RegExp(`/api/1/energy_sites/${siteId}/programs(?:[?].*)?$`),
  );
  assert.deepEqual(result, { response: { programs: [] } });
});

test("getTariff extracts tariff fields from the site's site_info endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    return new Response(
      JSON.stringify({
        response: {
          id: "STE12345",
          site_name: "Home",
          tariff_id: "PGE-EV2-A",
          tariff_content: { code: "PGE-EV2-A" },
          tariff_content_v2: {
            code: "PGE-EV2-A",
            utility: "PG&E",
            currency: "USD",
          },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });

  const result = await teslemetry.energySite(siteId).getTariff();

  assert.equal(receivedMethod, "GET");
  assert.match(
    receivedUrl ?? "",
    new RegExp(`/api/1/energy_sites/${siteId}/site_info(?:[?].*)?$`),
  );
  assert.deepEqual(result, {
    tariff_id: "PGE-EV2-A",
    tariff_content: { code: "PGE-EV2-A" },
    tariff_content_v2: { code: "PGE-EV2-A", utility: "PG&E", currency: "USD" },
  });
});

/** Serves site_info and telemetry_history, recording what was asked. */
function makeHistorySite(siteInfo: Record<string, unknown>) {
  const paths: string[] = [];
  const queries: Record<string, string>[] = [];
  const teslemetry = makeTeslemetry(async (request) => {
    const url = new URL(request.url);
    const path = url.pathname.split("/").pop()!;
    paths.push(path);
    if (path === "telemetry_history") {
      queries.push(Object.fromEntries(url.searchParams));
    }
    const response = path === "site_info" ? siteInfo : { charge_history: [] };
    return new Response(JSON.stringify({ response }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  return { teslemetry, site: teslemetry.energySite(12345), paths, queries };
}

/** Runs the rest of the test on a host in UTC at a fixed time. */
function useUtcHost(t: TestContext, now: string) {
  const hostZone = process.env.TZ;
  process.env.TZ = "UTC";
  t.after(() => {
    if (hostZone === undefined) delete process.env.TZ;
    else process.env.TZ = hostZone;
  });
  t.mock.timers.enable({ apis: ["Date"], now: new Date(now) });
}

// The getTelemetryHistory tests hold the approved plan to use cached energy
// values: the server's cache answers only the site's own current day and zone.
test("getTelemetryHistory on a UTC host asks for the site's own day and zone, reading site_info once", async (t) => {
  // 20:00 on 1 July in Los Angeles, already 2 July in UTC.
  useUtcHost(t, "2026-07-02T03:00:00Z");
  const { site, paths, queries } = makeHistorySite({
    site_name: "Home",
    installation_time_zone: "America/Los_Angeles",
  });

  await site.getTelemetryHistory();
  await site.getTelemetryHistory();

  const siteDay = {
    kind: "charge",
    start_date: "2026-07-01T00:00:00-07:00",
    end_date: "2026-07-02T00:00:00-07:00",
    time_zone: "America/Los_Angeles",
  };
  assert.deepEqual(queries, [siteDay, siteDay]);
  assert.deepEqual(paths, [
    "site_info",
    "telemetry_history",
    "telemetry_history",
  ]);
});

test("getTelemetryHistory takes the zone from streamed site_info without a request", async (t) => {
  // 07:30 on 26 December in Brisbane, still 25 December in UTC.
  useUtcHost(t, "2026-12-25T21:30:00Z");
  const { teslemetry, site, paths, queries } = makeHistorySite({});
  teslemetry.sse.emit("site_info", {
    createdAt: "2026-12-25T21:00:00.000Z",
    site_id: "12345",
    site_info: { installation_time_zone: "Australia/Brisbane" },
  } as SseSiteInfo);

  await site.getTelemetryHistory();

  assert.deepEqual(paths, ["telemetry_history"]);
  assert.equal(queries[0].start_date, "2026-12-26T00:00:00+10:00");
  assert.equal(queries[0].end_date, "2026-12-27T00:00:00+10:00");
  assert.equal(queries[0].time_zone, "Australia/Brisbane");
});

test("getTelemetryHistory gives each end of a clock-change day its own offset", async (t) => {
  useUtcHost(t, "2026-11-01T20:00:00Z");
  const { site, queries } = makeHistorySite({
    installation_time_zone: "America/Los_Angeles",
  });

  await site.getTelemetryHistory();

  assert.equal(queries[0].start_date, "2026-11-01T00:00:00-07:00");
  assert.equal(queries[0].end_date, "2026-11-02T00:00:00-08:00");
});

test("getTelemetryHistory sends explicit dates and zones unchanged", async (t) => {
  useUtcHost(t, "2026-07-02T03:00:00Z");
  const { site, paths, queries } = makeHistorySite({
    installation_time_zone: "America/Los_Angeles",
  });
  const start = "2026-06-01T00:00:00+02:00";
  const end = "2026-06-08T00:00:00+02:00";

  await site.getTelemetryHistory(start, end, "Europe/Berlin");
  assert.deepEqual(paths, ["telemetry_history"]);
  await site.getTelemetryHistory(undefined, undefined, "Europe/Berlin");
  await site.getTelemetryHistory(start, end);

  assert.deepEqual(queries, [
    { kind: "charge", start_date: start, end_date: end, time_zone: "Europe/Berlin" },
    {
      kind: "charge",
      start_date: "2026-07-02T00:00:00+00:00",
      end_date: "2026-07-03T00:00:00+00:00",
      time_zone: "Europe/Berlin",
    },
    {
      kind: "charge",
      start_date: start,
      end_date: end,
      time_zone: "America/Los_Angeles",
    },
  ]);
});

test("getTelemetryHistory uses the host's day and zone when the site's zone is not known", async (t) => {
  useUtcHost(t, "2026-07-02T03:00:00Z");
  const hostDay = {
    kind: "charge",
    start_date: "2026-07-02T00:00:00+00:00",
    end_date: "2026-07-03T00:00:00+00:00",
    time_zone: "UTC",
  };

  const noZone = makeHistorySite({ site_name: "Home" });
  await noZone.site.getTelemetryHistory();
  assert.deepEqual(noZone.queries, [hostDay]);

  const failing = makeHistorySite({});
  failing.site.getSiteInfo = () => Promise.reject(new Error("HTTP 429"));
  await failing.site.getTelemetryHistory();
  assert.deepEqual(failing.queries, [hostDay]);
});

/** Answers calendar_history with `body`, recording the kinds asked for. */
function makeCalendarSite(body: unknown) {
  const kinds: (string | null)[] = [];
  const teslemetry = makeTeslemetry(async (request) => {
    const url = new URL(request.url);
    assert.equal(url.pathname, "/api/1/energy_sites/12345/calendar_history");
    kinds.push(url.searchParams.get("kind"));
    return Response.json(body);
  });
  return { site: teslemetry.energySite(12345), kinds };
}

// The getCalendarHistory tests hold the approved design for four more history
// kinds: each has its own response type, and the energy type stays as it was.
// Reading a kind's own fields without a cast makes `tsc` fail if its type widens.
test("getCalendarHistory keeps the energy shape for energy", async () => {
  const { site, kinds } = makeCalendarSite({
    response: {
      serial_number: "SN",
      period: "day",
      time_series: [
        { timestamp: "2026-12-29T00:00:00+10:00", solar_energy_exported: 5120.5 },
      ],
    },
  });
  const history = await site.getCalendarHistory("energy", "day");
  assert.deepEqual(kinds, ["energy"]);
  assert.equal(history?.response.serial_number, "SN");
  assert.equal(history?.response.time_series?.[0].solar_energy_exported, 5120.5);
});

test("getCalendarHistory returns the self_consumption shares", async () => {
  const { site, kinds } = makeCalendarSite({
    response: {
      period: "day",
      timezone: "Australia/Brisbane",
      time_series: [
        { timestamp: "2026-12-29T00:00:00+10:00", solar: 55, battery: 21 },
      ],
    },
  });
  const history = await site.getCalendarHistory("self_consumption", "day");
  const entry = history?.response.time_series[0];
  assert.deepEqual(kinds, ["self_consumption"]);
  assert.equal(history?.response.timezone, "Australia/Brisbane");
  assert.equal(entry?.solar, 55);
  assert.equal(entry?.battery, 21);
});

test("getCalendarHistory returns the power readings", async () => {
  const { site, kinds } = makeCalendarSite({
    response: {
      serial_number: "SN",
      installation_time_zone: "Australia/Brisbane",
      time_series: [
        {
          timestamp: "2026-12-29T00:00:00+10:00",
          solar_power: 1200,
          battery_power: -700,
          grid_power: 512.25,
          grid_services_power: 0,
          generator_power: 0,
        },
      ],
    },
  });
  const history = await site.getCalendarHistory("power", "day");
  const entry = history?.response.time_series[0];
  assert.deepEqual(kinds, ["power"]);
  assert.equal(entry?.solar_power, 1200);
  assert.equal(entry?.battery_power, -700);
  assert.equal(entry?.grid_power, 512.25);
});

test("getCalendarHistory returns the soe readings", async () => {
  const { site, kinds } = makeCalendarSite({
    response: {
      serial_number: "SN",
      installation_time_zone: "Australia/Brisbane",
      time_series: [{ timestamp: "2026-12-29T00:00:00+10:00", soe: 48.5 }],
    },
  });
  const history = await site.getCalendarHistory("soe", "day");
  assert.deepEqual(kinds, ["soe"]);
  assert.equal(history?.response.time_series[0].soe, 48.5);
});

test("getCalendarHistory returns the savings list and its count", async () => {
  const { site, kinds } = makeCalendarSite({
    response: [
      { timestamp: "2026-12-29T00:00:00+10:00", value: 12.19, cost: 0 },
    ],
    count: 1,
  });
  const history = await site.getCalendarHistory("savings", "day");
  assert.deepEqual(kinds, ["savings"]);
  assert.equal(history?.response[0].value, 12.19);
  assert.equal(history?.count, 1);
});

test("sendCommand posts the category/command_name/params body to the site's command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;
  let receivedBody: unknown;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    receivedBody = JSON.parse(await request.text());
    return new Response(JSON.stringify({ response: { ok: true } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const body = {
    category: "teg" as const,
    command_name: "get_system_info_request",
    params: {},
  };

  const result = await teslemetry.energySite(siteId).sendCommand(body);

  assert.equal(receivedMethod, "POST");
  assert.match(
    receivedUrl ?? "",
    new RegExp(`/api/1/energy_sites/${siteId}/command(?:/)?(?:[?].*)?$`),
  );
  assert.deepEqual(receivedBody, body);
  assert.deepEqual(result, { response: { ok: true } });
});

test("getCommandSystemInfo fetches the gateway's system_info command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    return new Response(
      JSON.stringify({ response: { din: "abc-123" } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });

  const result = await teslemetry.energySite(siteId).getCommandSystemInfo();

  assert.equal(receivedMethod, "GET");
  assert.match(
    receivedUrl ?? "",
    new RegExp(`/api/1/energy_sites/${siteId}/command/system_info(?:[?].*)?$`),
  );
  assert.deepEqual(result, { response: { din: "abc-123" } });
});

test("getCommandNetworkingStatus fetches the gateway's networking_status command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    return new Response(JSON.stringify({ response: {} }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const result = await teslemetry
    .energySite(siteId)
    .getCommandNetworkingStatus();

  assert.equal(receivedMethod, "GET");
  assert.match(
    receivedUrl ?? "",
    new RegExp(`/api/1/energy_sites/${siteId}/command/networking_status(?:[?].*)?$`),
  );
  assert.deepEqual(result, { response: {} });
});

test("getCommandAuthorizedClients fetches the gateway's authorized_clients command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    return new Response(JSON.stringify({ response: { clients: [] } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const result = await teslemetry
    .energySite(siteId)
    .getCommandAuthorizedClients();

  assert.equal(receivedMethod, "GET");
  assert.match(
    receivedUrl ?? "",
    new RegExp(`/api/1/energy_sites/${siteId}/command/authorized_clients(?:[?].*)?$`),
  );
  assert.deepEqual(result, { response: { clients: [] } });
});

test("getCommandSignedCommandsPublicKey fetches the gateway's signed_commands_public_key command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    return new Response(JSON.stringify({ response: { public_key: "key" } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const result = await teslemetry
    .energySite(siteId)
    .getCommandSignedCommandsPublicKey();

  assert.equal(receivedMethod, "GET");
  assert.match(
    receivedUrl ?? "",
    new RegExp(
      `/api/1/energy_sites/${siteId}/command/signed_commands_public_key(?:[?].*)?$`,
    ),
  );
  assert.deepEqual(result, { response: { public_key: "key" } });
});

test("getCommandWifiScan fetches the gateway's wifi_scan command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    return new Response(JSON.stringify({ response: { networks: [] } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const result = await teslemetry.energySite(siteId).getCommandWifiScan();

  assert.equal(receivedMethod, "GET");
  assert.match(
    receivedUrl ?? "",
    new RegExp(`/api/1/energy_sites/${siteId}/command/wifi_scan(?:[?].*)?$`),
  );
  assert.deepEqual(result, { response: { networks: [] } });
});

test("getCommandDeviceCert fetches the gateway's device_cert command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    return new Response(JSON.stringify({ response: { cert: "cert" } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const result = await teslemetry.energySite(siteId).getCommandDeviceCert();

  assert.equal(receivedMethod, "GET");
  assert.match(
    receivedUrl ?? "",
    new RegExp(`/api/1/energy_sites/${siteId}/command/device_cert(?:[?].*)?$`),
  );
  assert.deepEqual(result, { response: { cert: "cert" } });
});

test("scheduleBackupEvent posts the scheduling_info body to the site's schedule_backup_event command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;
  let receivedBody: unknown;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    receivedBody = JSON.parse(await request.text());
    return new Response(
      JSON.stringify({ response: { request_id: "req-1" } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });

  const scheduling_info = { start_time: "2026-07-21T00:00:00Z", duration_seconds: 3600 };

  const result = await teslemetry
    .energySite(siteId)
    .scheduleBackupEvent(scheduling_info);

  assert.equal(receivedMethod, "POST");
  assert.match(
    receivedUrl ?? "",
    new RegExp(
      `/api/1/energy_sites/${siteId}/command/schedule_backup_event(?:[?].*)?$`,
    ),
  );
  assert.deepEqual(receivedBody, { scheduling_info });
  assert.deepEqual(result, { response: { request_id: "req-1" } });
});

test("cancelBackupEvent posts to the site's cancel_backup_event command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    return new Response(
      JSON.stringify({ response: { request_id: "req-2" } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });

  const result = await teslemetry.energySite(siteId).cancelBackupEvent();

  assert.equal(receivedMethod, "POST");
  assert.match(
    receivedUrl ?? "",
    new RegExp(`/api/1/energy_sites/${siteId}/command/cancel_backup_event(?:[?].*)?$`),
  );
  assert.deepEqual(result, { response: { request_id: "req-2" } });
});

test("setLocalSiteConfig posts the body to the site's set_local_site_config command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;
  let receivedBody: unknown;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    receivedBody = JSON.parse(await request.text());
    return new Response(
      JSON.stringify({ response: { request_id: "req-3" } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });

  const body = { some_field: "value" };

  const result = await teslemetry
    .energySite(siteId)
    .setLocalSiteConfig(body);

  assert.equal(receivedMethod, "POST");
  assert.match(
    receivedUrl ?? "",
    new RegExp(
      `/api/1/energy_sites/${siteId}/command/set_local_site_config(?:[?].*)?$`,
    ),
  );
  assert.deepEqual(receivedBody, body);
  assert.deepEqual(result, { response: { request_id: "req-3" } });
});

test("setIslandMode posts the mode/force body to the site's set_island_mode command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;
  let receivedBody: unknown;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    receivedBody = JSON.parse(await request.text());
    return new Response(
      JSON.stringify({ response: { request_id: "req-4" } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });

  const result = await teslemetry
    .energySite(siteId)
    .setIslandMode(1, true);

  assert.equal(receivedMethod, "POST");
  assert.match(
    receivedUrl ?? "",
    new RegExp(`/api/1/energy_sites/${siteId}/command/set_island_mode(?:[?].*)?$`),
  );
  assert.deepEqual(receivedBody, { mode: 1, force: true });
  assert.deepEqual(result, { response: { request_id: "req-4" } });
});

test("dispatchBatteryPower posts the power_watts/duration_seconds body to the site's dispatch_battery_power command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;
  let receivedBody: unknown;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    receivedBody = JSON.parse(await request.text());
    return new Response(
      JSON.stringify({ response: { request_id: "req-dispatch" } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });

  const result = await teslemetry
    .energySite(siteId)
    .dispatchBatteryPower(-5000, 900);

  assert.equal(receivedMethod, "POST");
  assert.match(
    receivedUrl ?? "",
    new RegExp(
      `/api/1/energy_sites/${siteId}/command/dispatch_battery_power(?:[?].*)?$`,
    ),
  );
  assert.deepEqual(receivedBody, { power_watts: -5000, duration_seconds: 900 });
  assert.deepEqual(result, { response: { request_id: "req-dispatch" } });
});

test("resumeBatteryOperation posts to the site's resume_battery_operation command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    return new Response(
      JSON.stringify({ response: { request_id: "req-resume" } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });

  const result = await teslemetry.energySite(siteId).resumeBatteryOperation();

  assert.equal(receivedMethod, "POST");
  assert.match(
    receivedUrl ?? "",
    new RegExp(
      `/api/1/energy_sites/${siteId}/command/resume_battery_operation(?:[?].*)?$`,
    ),
  );
  assert.deepEqual(result, { response: { request_id: "req-resume" } });
});

test("addAuthorizedClient posts the body to the site's add_authorized_client command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;
  let receivedBody: unknown;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    receivedBody = JSON.parse(await request.text());
    return new Response(
      JSON.stringify({ response: { request_id: "req-5" } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });

  const body = {
    key_type: 1 as const,
    public_key: "base64key",
    authorized_client_type: 2 as const,
    description: "installer laptop",
  };

  const result = await teslemetry
    .energySite(siteId)
    .addAuthorizedClient(body);

  assert.equal(receivedMethod, "POST");
  assert.match(
    receivedUrl ?? "",
    new RegExp(
      `/api/1/energy_sites/${siteId}/command/add_authorized_client(?:[?].*)?$`,
    ),
  );
  assert.deepEqual(receivedBody, body);
  assert.deepEqual(result, { response: { request_id: "req-5" } });
});

test("removeAuthorizedClient posts the body to the site's remove_authorized_client command endpoint", async () => {
  const siteId = 12345;
  let receivedUrl: string | undefined;
  let receivedMethod: string | undefined;
  let receivedBody: unknown;

  const teslemetry = makeTeslemetry(async (request) => {
    receivedUrl = request.url;
    receivedMethod = request.method;
    receivedBody = JSON.parse(await request.text());
    return new Response(
      JSON.stringify({ response: { request_id: "req-6" } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  });

  const body = { identifier: "installer-key-1" };

  const result = await teslemetry
    .energySite(siteId)
    .removeAuthorizedClient(body);

  assert.equal(receivedMethod, "POST");
  assert.match(
    receivedUrl ?? "",
    new RegExp(
      `/api/1/energy_sites/${siteId}/command/remove_authorized_client(?:[?].*)?$`,
    ),
  );
  assert.deepEqual(receivedBody, body);
  assert.deepEqual(result, { response: { request_id: "req-6" } });
});
