import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { NodeAPI } from "node-red";
import { TEGSetIslandModeResult } from "@teslemetry/tesla-protocol/energy_device/teg_api";
import commandNodeModule from "../src/nodes/teslemetry-energy-command.js";
import { createLocalSite, type LocalSite } from "../src/localPowerwall.js";
import { instances } from "../src/shared.js";
import type { Msg } from "../src/types.js";
import {
  createTestKey,
  DEAD_HOST,
  FakeGateway,
  GATEWAY_PASSWORD,
} from "./helpers/fakeGateway.js";

const key = createTestKey();
const gateways: FakeGateway[] = [];
const sites: LocalSite[] = [];

after(async () => {
  sites.forEach((site) => site.powerwall.close());
  await Promise.all(gateways.map((gateway) => gateway.stop()));
});

async function startGateway(): Promise<FakeGateway> {
  const gateway = await FakeGateway.start(key.publicKeyDer);
  gateways.push(gateway);
  return gateway;
}

let nextConfigId = 0;

/** Run one command on a node whose Local gateway is `host`, for site 12345. */
async function runCommand(
  msg: Partial<Msg>,
  options: {
    host?: string;
    paired?: boolean;
    gatewaySiteId?: string;
    route?: string;
    /** What the cloud answers, inside `response`. */
    cloudResponse?: object;
  },
) {
  const cloudAnswer = { response: options.cloudResponse ?? { via: "cloud" } };
  const cloudCalls: unknown[][] = [];
  const cloud = new Proxy(
    {},
    {
      get:
        (_target, method) =>
        async (...args: unknown[]) => {
          cloudCalls.push([method, ...args]);
          return cloudAnswer;
        },
    },
  );
  const configId = `cfg-local-command-${nextConfigId++}`;
  instances.set(configId, {
    teslemetry: {
      api: { getEnergySite: () => cloud },
      // Catalog commands go through the SDK's HTTP client.
      client: {
        request: async (options: { url: string; path: unknown; body?: unknown }) => {
          cloudCalls.push([options.url, options.path, options.body]);
          return { data: cloudAnswer };
        },
      },
    } as any,
    products: Promise.resolve({
      vehicles: {},
      energySites: { "12345": { metadata: { paired: options.paired ?? true } } },
    } as any),
  });

  let gatewayNode: object | undefined;
  if (options.host) {
    const site = createLocalSite({
      host: options.host,
      password: GATEWAY_PASSWORD,
      privateKey: key.privateKey,
    });
    sites.push(site);
    gatewayNode = {
      siteId: options.gatewaySiteId ?? "12345",
      local: async () => site,
    };
  }

  const registered: Record<string, Function> = {};
  commandNodeModule({
    nodes: {
      createNode() {},
      getNode: () => gatewayNode,
      registerType: (type: string, ctor: Function) => {
        registered[type] = ctor;
      },
    },
  } as unknown as NodeAPI);

  const run = {
    cloudCalls,
    errors: [] as string[],
    warnings: [] as string[],
    statuses: [] as { text?: string }[],
    /** The status left under the node. */
    get status() {
      return this.statuses[this.statuses.length - 1];
    },
    payload: undefined as unknown,
  };
  const node = {
    handlers: {} as Record<string, (...args: any[]) => any>,
    on(event: string, cb: (...args: any[]) => any) {
      this.handlers[event] = cb;
    },
    status: (status: { text?: string }) => run.statuses.push(status),
    warn: (message: string) => run.warnings.push(message),
    error: (message: string) => run.errors.push(message),
  };
  registered["teslemetry-energy-command"].call(node, {
    teslemetryConfig: configId,
    siteId: "12345",
    command: "",
    localGateway: options.host ? "gateway-1" : undefined,
    route: options.route,
  });
  await node.handlers.input(
    msg as Msg,
    (sent: Msg) => {
      run.payload = sent.payload;
    },
    (err?: unknown) => {
      if (err !== undefined) run.errors.push(err as string);
    },
  );
  return run;
}

test("a command with a local form goes to a healthy gateway and not to the cloud", async () => {
  const gateway = await startGateway();

  const run = await runCommand(
    { command: "setBackupReserve", percentage: 40 },
    { host: gateway.host },
  );

  assert.deepEqual(run.errors, []);
  assert.deepEqual(run.cloudCalls, []);
  assert.notEqual(gateway.configJson.site_info.backup_reserve_percent, 24);
  assert.deepEqual(run.payload, { code: 201, message: "", result: true });
  assert.equal(run.status.text, "local");
});

test("operation mode and the export rule are written to the gateway", async () => {
  const gateway = await startGateway();

  await runCommand({ command: "setOperationModeAutonomous" }, { host: gateway.host });
  await runCommand({ command: "gridExportSolar" }, { host: gateway.host });

  assert.equal(gateway.configJson.default_real_mode, "autonomous");
  assert.equal(
    gateway.configJson.site_info.customer_preferred_export_rule,
    "pv_only",
  );
});

test("a gateway that does not answer sends the command to the cloud", async () => {
  const run = await runCommand(
    { command: "setBackupReserve", percentage: 40 },
    { host: DEAD_HOST },
  );

  assert.deepEqual(run.errors, []);
  assert.deepEqual(run.cloudCalls, [["setBackupReserve", 40]]);
  assert.deepEqual(run.payload, { via: "cloud" });
  assert.equal(run.status.text, "cloud");
  assert.match(run.warnings[0], /local gateway did not answer/);
});

test("a gateway that answers and refuses is final: the cloud is not tried", async () => {
  const gateway = await startGateway();
  gateway.respond = (envelope) =>
    envelope.teg
      ? { common: { errorResponse: { status: { code: 7, message: "refused" } } } }
      : undefined;

  const run = await runCommand(
    { command: "dispatchBatteryPower", powerWatts: 1000, durationSeconds: 60 },
    { host: gateway.host },
  );

  assert.equal(run.errors.length, 1);
  assert.match(run.errors[0], /refused/);
  assert.deepEqual(run.cloudCalls, []);
});

test("a command with no local form goes to the cloud and skips the gateway", async () => {
  const gateway = await startGateway();

  const run = await runCommand({ command: "setStormModeOn" }, { host: gateway.host });

  assert.deepEqual(run.cloudCalls, [["setStormMode", true]]);
  assert.equal(gateway.logins.length, 0);
  assert.equal(run.status.text, "cloud");
});

test("dispatch and resume are signed locally for a site the cloud cannot dispatch", async () => {
  const gateway = await startGateway();

  const dispatch = await runCommand(
    { command: "dispatchBatteryPower", powerWatts: -5000, durationSeconds: 60 },
    { host: gateway.host, paired: false },
  );
  const resume = await runCommand(
    { command: "resumeBatteryOperation" },
    { host: gateway.host, paired: false },
  );

  assert.deepEqual([...dispatch.errors, ...resume.errors], []);
  assert.deepEqual([...dispatch.cloudCalls, ...resume.cloudCalls], []);
  assert.equal(dispatch.status.text, "local");
  const requests = gateway.requests.map((envelope) =>
    Object.entries(envelope.teg ?? {})
      .filter(([, value]) => value !== undefined)
      .map(([name]) => name),
  );
  assert.equal(requests.flat().length, 2);
});

test("dispatch is never sent to the cloud for a site that is not paired with it", async () => {
  const run = await runCommand(
    { command: "dispatchBatteryPower", powerWatts: 1000, durationSeconds: 60 },
    { host: DEAD_HOST, paired: false },
  );

  assert.equal(run.errors.length, 1);
  assert.deepEqual(run.cloudCalls, []);
});

test("dispatch falls back to the cloud for a paired site when the gateway does not answer", async () => {
  const run = await runCommand(
    { command: "dispatchBatteryPower", powerWatts: 1000, durationSeconds: 60 },
    { host: DEAD_HOST, paired: true },
  );

  assert.deepEqual(run.errors, []);
  assert.deepEqual(run.cloudCalls, [["dispatchBatteryPower", 1000, 60]]);
});

test("off-grid and reconnect are signed locally with the island mode and force", async () => {
  const gateway = await startGateway();

  const offGrid = await runCommand(
    { command: "goOffGrid" },
    { host: gateway.host, paired: false },
  );
  const reconnect = await runCommand(
    { command: "reconnectGrid" },
    { host: gateway.host, paired: false },
  );

  assert.deepEqual([...offGrid.errors, ...reconnect.errors], []);
  assert.deepEqual([...offGrid.cloudCalls, ...reconnect.cloudCalls], []);
  assert.equal(offGrid.status.text, "local");
  assert.deepEqual(
    gateway.requests.map(({ teg }) => {
      const request = teg?.setIslandModeRequest;
      return [request?.mode, request?.force];
    }),
    [
      [6, true],
      [1, false],
    ],
  );
});

test("a gateway that refuses to go off-grid is final: the cloud is not tried", async () => {
  const gateway = await startGateway();
  gateway.respond = (envelope) =>
    envelope.teg
      ? {
          teg: {
            setIslandModeResponse: {
              result:
                TEGSetIslandModeResult.TEG_SET_ISLAND_MODE_RESULT_REJECTED_LOW_ENERGY,
            },
          },
        }
      : undefined;

  const run = await runCommand({ command: "goOffGrid" }, { host: gateway.host });

  assert.equal(run.errors.length, 1);
  assert.match(run.errors[0], /REJECTED_LOW_ENERGY/);
  assert.deepEqual(run.cloudCalls, []);
});

test("off-grid falls back to the cloud for a paired site when the gateway does not answer", async () => {
  const run = await runCommand({ command: "goOffGrid" }, { host: DEAD_HOST });

  assert.deepEqual(run.errors, []);
  assert.deepEqual(run.cloudCalls, [["setIslandMode", 6, true]]);
  assert.equal(run.status.text, "cloud");
});

// Source: the owner's decision that a flow must be able to catch a refusal.
for (const command of ["goOffGrid", "set_island_mode"]) {
  test(`${command} raises the refusal the cloud answers after the gateway did not`, async () => {
    const run = await runCommand(
      { command, payload: { mode: 6 } },
      { host: DEAD_HOST, cloudResponse: { result: 4 } },
    );

    assert.equal(run.cloudCalls.length, 1);
    assert.deepEqual(run.errors, ["Command refused: low energy (REJECTED_LOW_ENERGY)"]);
    assert.equal(run.payload, undefined);
  });
}

test("off-grid is never sent to the cloud for a site that is not paired with it", async () => {
  const run = await runCommand(
    { command: "goOffGrid" },
    { host: DEAD_HOST, paired: false },
  );

  assert.equal(run.errors.length, 1);
  assert.deepEqual(run.cloudCalls, []);
});

test("a gateway paired for another site is not sent this site's commands", async () => {
  const gateway = await startGateway();

  const run = await runCommand(
    { command: "setBackupReserve", percentage: 40 },
    { host: gateway.host, gatewaySiteId: "99999" },
  );

  assert.deepEqual(run.cloudCalls, [["setBackupReserve", 40]]);
  assert.equal(gateway.logins.length, 0);
  assert.deepEqual(run.status, {});
});

const BACKUP = "/api/1/energy_sites/{id}/backup";

test("a catalog command with a local form goes to a healthy gateway and not to the cloud", async () => {
  const gateway = await startGateway();

  const run = await runCommand(
    { command: "backup", payload: { backup_reserve_percent: 40 } },
    { host: gateway.host },
  );

  assert.deepEqual(run.errors, []);
  assert.deepEqual(run.cloudCalls, []);
  assert.equal(run.status.text, "local");
});

test("a catalog command goes to the cloud when the gateway does not answer", async () => {
  const run = await runCommand(
    { command: "backup", payload: { backup_reserve_percent: "40" } },
    { host: DEAD_HOST },
  );

  assert.deepEqual(run.errors, []);
  assert.deepEqual(run.cloudCalls, [[BACKUP, { id: 12345 }, { backup_reserve_percent: 40 }]]);
  assert.equal(run.status.text, "cloud");
});

test("an unpaired catalog dispatch is signed by a matching gateway", async () => {
  const gateway = await startGateway();

  const run = await runCommand(
    { command: "dispatch_battery_power", payload: { power_watts: 1000, duration_seconds: 60 } },
    { host: gateway.host, paired: false },
  );

  assert.deepEqual(run.errors, []);
  assert.deepEqual(run.cloudCalls, []);
  assert.equal(run.status.text, "local");
  assert.ok(gateway.requests.length > 0);
});

test("a paired catalog command is never sent to the cloud for a site that is not paired", async () => {
  const viaGateway = await runCommand(
    { command: "dispatch_battery_power", payload: { power_watts: 1000, duration_seconds: 60 } },
    { host: DEAD_HOST, paired: false },
  );
  const noGateway = await runCommand(
    { command: "dispatch_battery_power", payload: { power_watts: 1000, duration_seconds: 60 } },
    { paired: false },
  );

  assert.equal(viaGateway.errors.length, 1);
  assert.deepEqual(viaGateway.cloudCalls, []);
  assert.match(noGateway.errors[0], /not paired/);
  assert.deepEqual(noGateway.cloudCalls, []);
});

test("a catalog command the gateway does not take skips it", async () => {
  const gateway = await startGateway();

  const run = await runCommand(
    { command: "storm_mode", payload: { enabled: true } },
    { host: gateway.host },
  );

  assert.deepEqual(run.cloudCalls, [["/api/1/energy_sites/{id}/storm_mode", { id: 12345 }, { enabled: true }]]);
  assert.equal(gateway.logins.length, 0);
  assert.equal(run.status.text, "cloud");
});

test("Local only never reaches the cloud, even when the gateway does not answer", async () => {
  const legacy = await runCommand(
    { command: "setBackupReserve", percentage: 40 },
    { host: DEAD_HOST, route: "local" },
  );
  const catalog = await runCommand(
    { command: "backup", payload: { backup_reserve_percent: 40 } },
    { host: DEAD_HOST, route: "local" },
  );

  assert.equal(legacy.errors.length, 1);
  assert.equal(catalog.errors.length, 1);
  assert.deepEqual([...legacy.cloudCalls, ...catalog.cloudCalls], []);
});

test("Local only refuses a command the gateway does not take", async () => {
  const gateway = await startGateway();

  const legacy = await runCommand({ command: "setStormModeOn" }, { host: gateway.host, route: "local" });
  const catalog = await runCommand(
    { command: "storm_mode", payload: { enabled: true } },
    { host: gateway.host, route: "local" },
  );

  assert.match(legacy.errors[0], /does not take this command/);
  assert.match(catalog.errors[0], /does not take this command/);
  assert.deepEqual([...legacy.cloudCalls, ...catalog.cloudCalls], []);
});

test("Local only without a gateway for the site fails", async () => {
  const run = await runCommand({ command: "setBackupReserve", percentage: 40 }, { route: "local" });

  assert.match(run.errors[0], /no Local gateway/);
  assert.deepEqual(run.cloudCalls, []);
});

test("Local only sends a command with a local form to the gateway", async () => {
  const gateway = await startGateway();

  const run = await runCommand(
    { command: "backup", payload: { backup_reserve_percent: 40 } },
    { host: gateway.host, route: "local", paired: false },
  );

  assert.deepEqual(run.errors, []);
  assert.deepEqual(run.cloudCalls, []);
  assert.equal(run.status.text, "local");
});

test("Cloud only skips a healthy gateway and still needs the site paired", async () => {
  const gateway = await startGateway();

  const backup = await runCommand(
    { command: "setBackupReserve", percentage: 40 },
    { host: gateway.host, route: "cloud" },
  );
  const dispatch = await runCommand(
    { command: "dispatch_battery_power", payload: { power_watts: 1000, duration_seconds: 60 } },
    { host: gateway.host, route: "cloud", paired: false },
  );

  assert.deepEqual(backup.cloudCalls, [["setBackupReserve", 40]]);
  assert.equal(gateway.logins.length, 0);
  assert.match(dispatch.errors[0], /not paired/);
  assert.deepEqual(dispatch.cloudCalls, []);
});
