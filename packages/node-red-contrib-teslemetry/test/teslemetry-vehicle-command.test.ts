import { test } from "node:test";
import assert from "node:assert/strict";
import type { NodeAPI } from "node-red";
import commandNodeModule from "../src/nodes/teslemetry-vehicle-command.js";
import { instances } from "../src/shared.js";
import type { Instance } from "../src/shared.js";
import type { Msg } from "../src/types.js";
import { Teslemetry } from "@teslemetry/api";
import { createRequire } from "node:module";

// Node-RED's own property evaluator, reached through the node-red package.
const nodeRedRequire = createRequire(createRequire(import.meta.url).resolve("node-red/package.json"));
const { util: nodeRedUtil } = nodeRedRequire("@node-red/util");

interface FakeNode {
  handlers: Record<string, (...args: any[]) => any>;
  on(event: string, cb: (...args: any[]) => any): void;
  status(): void;
  error(msg?: string): void;
  [key: string]: any;
}

function createFakeNode(): FakeNode {
  return {
    handlers: {},
    on(event, cb) {
      this.handlers[event] = cb;
    },
    status() {},
    error() {},
  };
}

/** Node-RED's `done(err)` raises `err` through `node.error(err, msg)`. */
function failTo(node: FakeNode) {
  return (err?: unknown) => {
    if (err !== undefined) node.error(err as string);
  };
}

function createFakeRED(): { RED: NodeAPI; registered: Record<string, Function> } {
  const registered: Record<string, Function> = {};
  const RED = {
    nodes: {
      createNode() {},
      registerType(type: string, ctor: Function) {
        registered[type] = ctor;
      },
    },
  } as unknown as NodeAPI;
  return { RED, registered };
}

async function runCommand(
  vehicle: Record<string, (...args: any[]) => Promise<{ response: unknown }>>,
  msg: Partial<Msg>,
) {
  const { RED, registered } = createFakeRED();
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];

  const configId = "cfg-test";
  instances.set(configId, {
    teslemetry: { api: { getVehicle: () => vehicle } } as any,
    products: Promise.resolve({} as any),
  });

  const node = createFakeNode();
  ctor.call(node, { teslemetryConfig: configId, vin: "TEST_VIN", command: "" });

  const send = () => {};
  await node.handlers.input(msg as Msg, send, failTo(node));
}

async function runCommandExpectError(
  vehicle: Record<string, (...args: any[]) => Promise<{ response: unknown }>>,
  msg: Partial<Msg>,
): Promise<string[]> {
  const { RED, registered } = createFakeRED();
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];

  const configId = `cfg-test-${Math.random()}`;
  instances.set(configId, {
    teslemetry: { api: { getVehicle: () => vehicle } } as any,
    products: Promise.resolve({} as any),
  });

  const node = createFakeNode();
  const errors: string[] = [];
  node.error = (msg?: string) => {
    errors.push(msg || "");
  };
  ctor.call(node, { teslemetryConfig: configId, vin: "TEST_VIN", command: "" });

  await node.handlers.input(msg as Msg, () => {}, failTo(node));
  return errors;
}

test("a node constructed while the products fetch is failing still sends the message to the API", async () => {
  const { RED, registered } = createFakeRED();
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];

  let receivedVin: unknown;
  const vehicle = {
    wakeUp: async () => {
      receivedVin = "called";
      return { response: {} };
    },
  };

  const configId = "cfg-recovery-test";
  const instance: Instance = {
    teslemetry: { api: { getVehicle: () => vehicle } } as any,
    products: Promise.resolve({} as any),
    error: "invalid token",
  };
  instances.set(configId, instance);

  const errors: string[] = [];
  const node = createFakeNode();
  node.error = (msg?: string) => {
    if (msg !== undefined) errors.push(msg);
  };
  ctor.call(node, {
    teslemetryConfig: configId,
    vin: "TEST_VIN",
    command: "wakeUp",
  });

  // The failed account check must not swallow the command: the API gives
  // its own answer.
  let sent = false;
  await node.handlers.input(
    {} as Msg,
    () => {
      sent = true;
    },
    failTo(node),
  );
  assert.equal(receivedVin, "called");
  assert.equal(sent, true);
  // Only the construction-time report of the failed check, no input error.
  assert.deepEqual(errors, ["Teslemetry error: invalid token"]);
});

test("setSeatCooler coerces a numeric-string msg.level to a number before calling the SDK", async () => {
  let receivedLevel: unknown;
  const vehicle = {
    setSeatCooler: async (_seat: string, level: number) => {
      receivedLevel = level;
      return { response: {} };
    },
  };

  await runCommand(vehicle, {
    command: "setSeatCooler",
    seat: "front_left",
    level: "2" as any,
  });

  assert.strictEqual(receivedLevel, 2);
  assert.strictEqual(typeof receivedLevel, "number");
});

test("setClimateKeeperMode coerces a numeric-string msg.mode to a number before calling the SDK", async () => {
  let receivedMode: unknown;
  const vehicle = {
    setClimateKeeperMode: async (mode: number) => {
      receivedMode = mode;
      return { response: {} };
    },
  };

  await runCommand(vehicle, {
    command: "setClimateKeeperMode",
    mode: "3" as any,
  });

  assert.strictEqual(receivedMode, 3);
  assert.strictEqual(typeof receivedMode, "number");
});

// Source: the owner's request that a number given as text is sent as a number in
// every command that checks it as one, and that charging amps have no 5 to 48 limit.
const LOCATION = { lat: "-27.47", lon: "153.02" };
const SCHEDULE = { id: "7", daysOfWeek: "All", enabled: true, ...LOCATION };
const TEXT_NUMBERS: [msg: Record<string, unknown>, sent: unknown[]][] = [
  [{ command: "setCopTemp", level: "2" }, [2]],
  [{ command: "setTemps", driver_temp: "21.5", passenger_temp: "20" }, [21.5, 20]],
  [{ command: "setSeatHeater", seat: "front_left", level: "3" }, ["front_left", 3]],
  [{ command: "setChargeLimit", percent: "80" }, [80]],
  [{ command: "setChargingAmps", amps: "16" }, [16]],
  [{ command: "removeChargeSchedule", id: "7" }, [7]],
  [{ command: "removePreconditionSchedule", id: "7" }, [7]],
  [{ command: "triggerHomelink", ...LOCATION }, [-27.47, 153.02]],
  [{ command: "scheduleSoftwareUpdate", offsetSec: "60" }, [60]],
  [{ command: "adjustVolume", volume: "2.5" }, [2.5]],
  [{ command: "speedLimitSetLimit", limitMph: "65" }, [65]],
  [
    { command: "addChargeSchedule", ...SCHEDULE, startEnabled: false, endEnabled: false },
    [
      {
        id: 7,
        name: undefined,
        days_of_week: "All",
        enabled: true,
        start_enabled: false,
        end_enabled: false,
        start_time: undefined,
        end_time: undefined,
        lat: -27.47,
        lon: 153.02,
        one_time: undefined,
      },
    ],
  ],
  [
    { command: "addPreconditionSchedule", ...SCHEDULE, preconditionTime: "07:30" },
    [
      {
        id: 7,
        name: undefined,
        days_of_week: "All",
        enabled: true,
        lat: -27.47,
        lon: 153.02,
        precondition_time: 450,
        one_time: undefined,
      },
    ],
  ],
];

for (const [msg, expected] of TEXT_NUMBERS) {
  test(`${msg.command} sends a number given as text as a number`, async () => {
    const calls: unknown[][] = [];
    const errors = await runCommandExpectError(
      {
        [msg.command as string]: async (...args) => {
          calls.push(args);
          return { response: { result: true } };
        },
      },
      msg as Partial<Msg>,
    );
    assert.deepEqual(errors, []);
    assert.deepStrictEqual(calls, [expected]);
  });
}

test("setChargingAmps sends amps below 5 and above 48", async () => {
  const amps: unknown[] = [];
  const vehicle = {
    setChargingAmps: async (value: unknown) => {
      amps.push(value);
      return { response: { result: true } };
    },
  };
  const errors = [
    ...(await runCommandExpectError(vehicle, { command: "setChargingAmps", amps: 3 })),
    ...(await runCommandExpectError(vehicle, { command: "setChargingAmps", amps: 56 })),
  ];
  assert.deepEqual(errors, []);
  assert.deepEqual(amps, [3, 56]);
});

test("setSeatCooler rejects an out-of-range level", async () => {
  const vehicle = {
    setSeatCooler: async () => {
      throw new Error("should not be called");
    },
  };

  const errors = await runCommandExpectError(vehicle, {
    command: "setSeatCooler",
    seat: "front_left",
    level: 4,
  });

  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /level/i);
});

test("setSeatCooler rejects a seat position with no cooling hardware", async () => {
  const vehicle = {
    setSeatCooler: async () => {
      throw new Error("should not be called");
    },
  };

  const errors = await runCommandExpectError(vehicle, {
    command: "setSeatCooler",
    seat: "rear_left",
    level: 1,
  });

  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /seat/i);
});

test("setPreconditioningMaxOn passes msg.manualOverride through to the SDK", async () => {
  let received: unknown;
  const vehicle = {
    setPreconditioningMax: async (on: boolean, manualOverride: boolean) => {
      received = { on, manualOverride };
      return { response: {} };
    },
  };

  await runCommand(vehicle, {
    command: "setPreconditioningMaxOn",
    manualOverride: true,
  });

  assert.deepStrictEqual(received, { on: true, manualOverride: true });
});

test("setPreconditioningMaxOff defaults msg.manualOverride to false when omitted", async () => {
  let received: unknown;
  const vehicle = {
    setPreconditioningMax: async (on: boolean, manualOverride: boolean) => {
      received = { on, manualOverride };
      return { response: {} };
    },
  };

  await runCommand(vehicle, { command: "setPreconditioningMaxOff" });

  assert.deepStrictEqual(received, { on: false, manualOverride: false });
});

test("setClimateKeeperMode rejects an out-of-range mode", async () => {
  const vehicle = {
    setClimateKeeperMode: async () => {
      throw new Error("should not be called");
    },
  };

  const errors = await runCommandExpectError(vehicle, {
    command: "setClimateKeeperMode",
    mode: 4,
  });

  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /mode/i);
});

test("setBioweaponDefenseModeOn passes msg.manualOverride through to the SDK", async () => {
  let received: unknown;
  const vehicle = {
    setBioweaponDefenseMode: async (on: boolean, manualOverride: boolean) => {
      received = { on, manualOverride };
      return { response: {} };
    },
  };

  await runCommand(vehicle, {
    command: "setBioweaponDefenseModeOn",
    manualOverride: true,
  });

  assert.deepStrictEqual(received, { on: true, manualOverride: true });
});

test("setBioweaponDefenseModeOff defaults msg.manualOverride to false when omitted", async () => {
  let received: unknown;
  const vehicle = {
    setBioweaponDefenseMode: async (on: boolean, manualOverride: boolean) => {
      received = { on, manualOverride };
      return { response: {} };
    },
  };

  await runCommand(vehicle, { command: "setBioweaponDefenseModeOff" });

  assert.deepStrictEqual(received, { on: false, manualOverride: false });
});

test("navigationGpsRequest coerces numeric-string msg.lat/lon/order to numbers before calling the SDK", async () => {
  let received: unknown;
  const vehicle = {
    navigationGpsRequest: async (body: unknown) => {
      received = body;
      return { response: {} };
    },
  };

  await runCommand(vehicle, {
    command: "navigationGpsRequest",
    lat: "37.7749" as any,
    lon: "-122.4194" as any,
    order: "1" as any,
  });

  assert.deepStrictEqual(received, { lat: 37.7749, lon: -122.4194, order: 1 });
});

test("navigationSuperchargerRequest coerces numeric-string msg.id/order to numbers before calling the SDK", async () => {
  let received: unknown;
  const vehicle = {
    navigationSuperchargerRequest: async (body: unknown) => {
      received = body;
      return { response: {} };
    },
  };

  await runCommand(vehicle, {
    command: "navigationSuperchargerRequest",
    id: "123" as any,
    order: "1" as any,
  });

  assert.deepStrictEqual(received, { id: 123, order: 1 });
});

test("navigationWaypointsRequest passes msg.waypoints through to the SDK", async () => {
  let received: unknown;
  const vehicle = {
    navigationWaypointsRequest: async (body: unknown) => {
      received = body;
      return { response: {} };
    },
  };

  await runCommand(vehicle, {
    command: "navigationWaypointsRequest",
    waypoints: "37.7749,-122.4194;37.3382,-121.8863",
  });

  assert.deepStrictEqual(received, {
    waypoints: "37.7749,-122.4194;37.3382,-121.8863",
  });
});

test("setValetModeOn passes msg.password through to the SDK", async () => {
  let received: unknown;
  const vehicle = {
    setValetMode: async (on: boolean, password: string) => {
      received = { on, password };
      return { response: {} };
    },
  };

  await runCommand(vehicle, { command: "setValetModeOn", password: "hunter2" });

  assert.deepStrictEqual(received, { on: true, password: "hunter2" });
});

test("setValetModeOn rejects a missing msg.password without echoing it, and never surfaces it in node status", async () => {
  const vehicle = {
    setValetMode: async () => {
      throw new Error("should not be called");
    },
  };

  const { RED, registered } = createFakeRED();
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];

  const configId = "cfg-valet-missing-password";
  instances.set(configId, {
    teslemetry: { api: { getVehicle: () => vehicle } } as any,
    products: Promise.resolve({} as any),
  });

  const node = createFakeNode();
  const errors: string[] = [];
  const statuses: any[] = [];
  node.error = (msg?: string) => {
    errors.push(msg || "");
  };
  node.status = (...args: unknown[]) => {
    statuses.push(args[0]);
  };
  ctor.call(node, { teslemetryConfig: configId, vin: "TEST_VIN", command: "" });

  const msg: Partial<Msg> = { command: "setValetModeOn" };
  await node.handlers.input(msg as Msg, () => {}, failTo(node));

  assert.strictEqual(errors.length, 1);
  assert.doesNotMatch(errors[0], /hunter2/);
  assert.match(errors[0], /password/i);
  for (const s of statuses) {
    assert.doesNotMatch(JSON.stringify(s), /hunter2/);
  }
});

test("speedLimitActivate/Deactivate/ClearPin pass msg.pin through to the SDK", async () => {
  const calls: Record<string, unknown> = {};
  const vehicle = {
    speedLimitActivate: async (pin: string) => {
      calls.activate = pin;
      return { response: {} };
    },
    speedLimitDeactivate: async (pin: string) => {
      calls.deactivate = pin;
      return { response: {} };
    },
    speedLimitClearPin: async (pin: string) => {
      calls.clearPin = pin;
      return { response: {} };
    },
  };

  await runCommand(vehicle, { command: "speedLimitActivate", pin: "1234" });
  await runCommand(vehicle, { command: "speedLimitDeactivate", pin: "1234" });
  await runCommand(vehicle, { command: "speedLimitClearPin", pin: "1234" });

  assert.deepStrictEqual(calls, {
    activate: "1234",
    deactivate: "1234",
    clearPin: "1234",
  });
});

test("speedLimitActivate rejects a missing msg.pin without echoing it", async () => {
  const vehicle = {
    speedLimitActivate: async () => {
      throw new Error("should not be called");
    },
  };

  const errors: string[] = [];
  const { RED, registered } = createFakeRED();
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];

  const configId = "cfg-speedlimit-missing-pin";
  instances.set(configId, {
    teslemetry: { api: { getVehicle: () => vehicle } } as any,
    products: Promise.resolve({} as any),
  });

  const node = createFakeNode();
  node.error = (msg?: string) => {
    errors.push(msg || "");
  };
  ctor.call(node, { teslemetryConfig: configId, vin: "TEST_VIN", command: "" });

  const msg: Partial<Msg> = { command: "speedLimitActivate" };
  await node.handlers.input(msg as Msg, () => {}, failTo(node));

  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /pin/i);
});

test("speedLimitSetLimit rejects an out-of-range msg.limitMph", async () => {
  const vehicle = {
    speedLimitSetLimit: async () => {
      throw new Error("should not be called");
    },
  };

  const errors: string[] = [];
  const { RED, registered } = createFakeRED();
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];

  const configId = "cfg-speedlimit-range";
  instances.set(configId, {
    teslemetry: { api: { getVehicle: () => vehicle } } as any,
    products: Promise.resolve({} as any),
  });

  const node = createFakeNode();
  node.error = (msg?: string) => {
    errors.push(msg || "");
  };
  ctor.call(node, { teslemetryConfig: configId, vin: "TEST_VIN", command: "" });

  const msg: Partial<Msg> = { command: "speedLimitSetLimit", limitMph: 10 };
  await node.handlers.input(msg as Msg, () => {}, failTo(node));

  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /limitMph/);
});

test("setGuestModeOn/Off call the SDK with the right boolean", async () => {
  const calls: boolean[] = [];
  const vehicle = {
    setGuestMode: async (on: boolean) => {
      calls.push(on);
      return { response: {} };
    },
  };

  await runCommand(vehicle, { command: "setGuestModeOn" });
  await runCommand(vehicle, { command: "setGuestModeOff" });

  assert.deepStrictEqual(calls, [true, false]);
});

test("addChargeSchedule converts HH:mm times and passes days_of_week/enabled flags through to the SDK", async () => {
  let received: unknown;
  const vehicle = {
    addChargeSchedule: async (body: unknown) => {
      received = body;
      return { response: {} };
    },
  };

  await runCommand(vehicle, {
    command: "addChargeSchedule",
    id: 5,
    name: "Weeknights",
    daysOfWeek: "Weekdays",
    enabled: true,
    startEnabled: true,
    endEnabled: true,
    startTime: "23:00",
    endTime: "06:00",
    lat: 37.7749,
    lon: -122.4194,
  } as any);

  assert.deepStrictEqual(received, {
    id: 5,
    name: "Weeknights",
    days_of_week: "Weekdays",
    enabled: true,
    start_enabled: true,
    end_enabled: true,
    start_time: 1380,
    end_time: 360,
    lat: 37.7749,
    lon: -122.4194,
    one_time: undefined,
  });
});

test("addChargeSchedule rejects a missing msg.lat", async () => {
  const vehicle = {
    addChargeSchedule: async () => {
      throw new Error("should not be called");
    },
  };

  const errors: string[] = [];
  const { RED, registered } = createFakeRED();
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];

  const configId = "cfg-add-charge-schedule";
  instances.set(configId, {
    teslemetry: { api: { getVehicle: () => vehicle } } as any,
    products: Promise.resolve({} as any),
  });

  const node = createFakeNode();
  node.error = (msg?: string) => {
    errors.push(msg || "");
  };
  ctor.call(node, { teslemetryConfig: configId, vin: "TEST_VIN", command: "" });

  await node.handlers.input(
    {
      command: "addChargeSchedule",
      daysOfWeek: "Weekdays",
      enabled: true,
      startEnabled: true,
      endEnabled: true,
      lon: -122.4194,
    } as any,
    () => {},
    failTo(node),
  );

  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /lat/i);
});

test("addChargeSchedule rejects an out-of-range msg.startTime", async () => {
  const vehicle = {
    addChargeSchedule: async () => {
      throw new Error("should not be called");
    },
  };

  const errors: string[] = [];
  const { RED, registered } = createFakeRED();
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];

  const configId = "cfg-add-charge-schedule-bad-time";
  instances.set(configId, {
    teslemetry: { api: { getVehicle: () => vehicle } } as any,
    products: Promise.resolve({} as any),
  });

  const node = createFakeNode();
  node.error = (msg?: string) => {
    errors.push(msg || "");
  };
  ctor.call(node, { teslemetryConfig: configId, vin: "TEST_VIN", command: "" });

  await node.handlers.input(
    {
      command: "addChargeSchedule",
      daysOfWeek: "Weekdays",
      enabled: true,
      startEnabled: true,
      endEnabled: true,
      startTime: "25:99",
      lat: 37.7749,
      lon: -122.4194,
    } as any,
    () => {},
    failTo(node),
  );

  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /HH:mm/i);
});

test("addChargeSchedule rejects an invalid msg.daysOfWeek", async () => {
  const vehicle = {
    addChargeSchedule: async () => {
      throw new Error("should not be called");
    },
  };

  const errors = await runCommandExpectError(vehicle, {
    command: "addChargeSchedule",
    daysOfWeek: "Someday",
    enabled: true,
    startEnabled: true,
    endEnabled: true,
    lat: 37.7749,
    lon: -122.4194,
  } as any);

  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /daysOfWeek/i);
});

test("addChargeSchedule accepts a comma separated list of day names", async () => {
  let received: unknown;
  const vehicle = {
    addChargeSchedule: async (body: unknown) => {
      received = body;
      return { response: {} };
    },
  };

  await runCommand(vehicle, {
    command: "addChargeSchedule",
    daysOfWeek: "Monday,Wednesday",
    enabled: true,
    startEnabled: true,
    endEnabled: true,
    lat: 37.7749,
    lon: -122.4194,
  } as any);

  assert.strictEqual((received as any).days_of_week, "Monday,Wednesday");
});

test("removeChargeSchedule passes msg.id through to the SDK", async () => {
  let received: unknown;
  const vehicle = {
    removeChargeSchedule: async (id: number) => {
      received = id;
      return { response: {} };
    },
  };

  await runCommand(vehicle, { command: "removeChargeSchedule", id: 5 } as any);

  assert.strictEqual(received, 5);
});

test("removeChargeSchedule rejects a missing msg.id", async () => {
  const vehicle = {
    removeChargeSchedule: async () => {
      throw new Error("should not be called");
    },
  };

  const errors: string[] = [];
  const { RED, registered } = createFakeRED();
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];

  const configId = "cfg-remove-charge-schedule";
  instances.set(configId, {
    teslemetry: { api: { getVehicle: () => vehicle } } as any,
    products: Promise.resolve({} as any),
  });

  const node = createFakeNode();
  node.error = (msg?: string) => {
    errors.push(msg || "");
  };
  ctor.call(node, { teslemetryConfig: configId, vin: "TEST_VIN", command: "" });

  await node.handlers.input(
    { command: "removeChargeSchedule" } as any,
    () => {},
    failTo(node),
  );

  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /id/i);
});

test("addPreconditionSchedule converts msg.preconditionTime and passes fields through to the SDK", async () => {
  let received: unknown;
  const vehicle = {
    addPreconditionSchedule: async (body: unknown) => {
      received = body;
      return { response: {} };
    },
  };

  await runCommand(vehicle, {
    command: "addPreconditionSchedule",
    id: 2,
    name: "Ready by 7am",
    daysOfWeek: "Weekdays",
    enabled: true,
    lat: 37.7749,
    lon: -122.4194,
    preconditionTime: "07:00",
  } as any);

  assert.deepStrictEqual(received, {
    id: 2,
    name: "Ready by 7am",
    days_of_week: "Weekdays",
    enabled: true,
    lat: 37.7749,
    lon: -122.4194,
    precondition_time: 420,
    one_time: undefined,
  });
});

test("addPreconditionSchedule rejects a missing msg.preconditionTime", async () => {
  const vehicle = {
    addPreconditionSchedule: async () => {
      throw new Error("should not be called");
    },
  };

  const errors: string[] = [];
  const { RED, registered } = createFakeRED();
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];

  const configId = "cfg-add-precondition-schedule";
  instances.set(configId, {
    teslemetry: { api: { getVehicle: () => vehicle } } as any,
    products: Promise.resolve({} as any),
  });

  const node = createFakeNode();
  node.error = (msg?: string) => {
    errors.push(msg || "");
  };
  ctor.call(node, { teslemetryConfig: configId, vin: "TEST_VIN", command: "" });

  await node.handlers.input(
    {
      command: "addPreconditionSchedule",
      daysOfWeek: "Weekdays",
      enabled: true,
      lat: 37.7749,
      lon: -122.4194,
    } as any,
    () => {},
    failTo(node),
  );

  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /preconditionTime/i);
});

test("addPreconditionSchedule rejects an invalid msg.daysOfWeek", async () => {
  const vehicle = {
    addPreconditionSchedule: async () => {
      throw new Error("should not be called");
    },
  };

  const errors = await runCommandExpectError(vehicle, {
    command: "addPreconditionSchedule",
    daysOfWeek: "monday",
    enabled: true,
    lat: 37.7749,
    lon: -122.4194,
    preconditionTime: "07:00",
  } as any);

  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /daysOfWeek/i);
});

test("addPreconditionSchedule accepts \"All\"", async () => {
  let received: unknown;
  const vehicle = {
    addPreconditionSchedule: async (body: unknown) => {
      received = body;
      return { response: {} };
    },
  };

  await runCommand(vehicle, {
    command: "addPreconditionSchedule",
    daysOfWeek: "All",
    enabled: true,
    lat: 37.7749,
    lon: -122.4194,
    preconditionTime: "07:00",
  } as any);

  assert.strictEqual((received as any).days_of_week, "All");
});

test("removePreconditionSchedule passes msg.id through to the SDK", async () => {
  let received: unknown;
  const vehicle = {
    removePreconditionSchedule: async (id: number) => {
      received = id;
      return { response: {} };
    },
  };

  await runCommand(vehicle, {
    command: "removePreconditionSchedule",
    id: 2,
  } as any);

  assert.strictEqual(received, 2);
});

test("removePreconditionSchedule rejects a non-integer msg.id", async () => {
  const vehicle = {
    removePreconditionSchedule: async () => {
      throw new Error("should not be called");
    },
  };

  const errors: string[] = [];
  const { RED, registered } = createFakeRED();
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];

  const configId = "cfg-remove-precondition-schedule";
  instances.set(configId, {
    teslemetry: { api: { getVehicle: () => vehicle } } as any,
    products: Promise.resolve({} as any),
  });

  const node = createFakeNode();
  node.error = (msg?: string) => {
    errors.push(msg || "");
  };
  ctor.call(node, { teslemetryConfig: configId, vin: "TEST_VIN", command: "" });

  await node.handlers.input(
    { command: "removePreconditionSchedule", id: 2.5 } as any,
    () => {},
    failTo(node),
  );

  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /integer/i);
});

test("navigationGpsRequest rejects a missing msg.order", async () => {
  const vehicle = {
    navigationGpsRequest: async () => {
      throw new Error("should not be called");
    },
  };

  const errors: string[] = [];
  const { RED, registered } = createFakeRED();
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];

  const configId = "cfg-test-2";
  instances.set(configId, {
    teslemetry: { api: { getVehicle: () => vehicle } } as any,
    products: Promise.resolve({} as any),
  });

  const node = createFakeNode();
  node.error = (msg?: string) => {
    errors.push(msg || "");
  };
  ctor.call(node, { teslemetryConfig: configId, vin: "TEST_VIN", command: "" });

  const msg: Partial<Msg> = {
    command: "navigationGpsRequest",
    lat: 37.7749,
    lon: -122.4194,
  };
  await node.handlers.input(msg as Msg, () => {}, failTo(node));

  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /order/i);
});

test("mediaTogglePlayback dispatches to the SDK with no arguments", async () => {
  let called = false;
  const vehicle = {
    mediaTogglePlayback: async () => {
      called = true;
      return { response: {} };
    },
  };

  await runCommand(vehicle, { command: "mediaTogglePlayback" });

  assert.strictEqual(called, true);
});

test("mediaNextTrack dispatches to the SDK with no arguments", async () => {
  let called = false;
  const vehicle = {
    mediaNextTrack: async () => {
      called = true;
      return { response: {} };
    },
  };

  await runCommand(vehicle, { command: "mediaNextTrack" });

  assert.strictEqual(called, true);
});

test("mediaPreviousTrack dispatches to the SDK with no arguments", async () => {
  let called = false;
  const vehicle = {
    mediaPreviousTrack: async () => {
      called = true;
      return { response: {} };
    },
  };

  await runCommand(vehicle, { command: "mediaPreviousTrack" });

  assert.strictEqual(called, true);
});

test("msg.command is used when the node's Command is 'From msg.command' (empty)", async () => {
  let locked = false;
  const vehicle = {
    lockDoors: async () => {
      locked = true;
      return { response: { result: true } };
    },
    vehicleData: async () => {
      throw new Error("vehicleData must not run");
    },
  };

  await runCommand(vehicle, { command: "lockDoors" });
  assert.equal(locked, true);
});

test("a command selected in the node takes precedence over msg.command", async () => {
  const { RED, registered } = createFakeRED();
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];

  const calls: string[] = [];
  const vehicle = {
    lockDoors: async () => {
      calls.push("lockDoors");
      return { response: {} };
    },
    vehicleData: async () => {
      calls.push("vehicleData");
      return { response: {} };
    },
  };

  const configId = "cfg-precedence-test";
  instances.set(configId, {
    teslemetry: { api: { getVehicle: () => vehicle } } as any,
    products: Promise.resolve({} as any),
  });

  const node = createFakeNode();
  ctor.call(node, {
    teslemetryConfig: configId,
    vin: "TEST_VIN",
    command: "vehicleData",
  });

  await node.handlers.input({ command: "lockDoors" } as Partial<Msg> as Msg, () => {}, () => {});
  assert.deepEqual(calls, ["vehicleData"]);
});

async function runRefusal(response: unknown) {
  const { RED, registered } = createFakeRED();
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];
  const configId = `cfg-refusal-${Math.random()}`;
  instances.set(configId, {
    teslemetry: { api: { getVehicle: () => ({ lockDoors: async () => ({ response }) }) } } as any,
    products: Promise.resolve({} as any),
  });
  const node = createFakeNode();
  const statuses: any[] = [];
  node.status = (s?: unknown) => {
    statuses.push(s);
  };
  ctor.call(node, { teslemetryConfig: configId, vin: "TEST_VIN", command: "lockDoors" });
  const sent: Msg[] = [];
  const doneArgs: unknown[] = [];
  await node.handlers.input({} as Msg, (m: Msg) => sent.push(m), (err?: unknown) => doneArgs.push(err));
  return { sent, doneArgs, status: statuses[statuses.length - 1] };
}

test("a refused command raises a catchable error naming the reason and sends nothing", async () => {
  const { sent, doneArgs, status } = await runRefusal({ result: false, reason: "could_not_wake_buses" });
  assert.equal(sent.length, 0);
  assert.deepEqual(doneArgs, ["Command refused: could_not_wake_buses"]);
  assert.equal(status.fill, "red");
  assert.match(status.text, /could_not_wake_buses/);
});

test("a refusal without a reason raises an error", async () => {
  const { sent, doneArgs } = await runRefusal({ result: false });
  assert.equal(sent.length, 0);
  assert.deepEqual(doneArgs, ["Command refused without a reason"]);
});

for (const reason of ["already_set", "not_charging", "requested"]) {
  test(`a '${reason}' refusal passes through with a cleared status`, async () => {
    const { sent, doneArgs, status } = await runRefusal({ result: false, reason });
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].payload, { result: false, reason });
    assert.deepEqual(doneArgs, [undefined]);
    assert.deepEqual(status, {});
  });
}

test("a successful command is sent on unchanged", async () => {
  const { sent, doneArgs, status } = await runRefusal({ result: true, reason: "" });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].payload, { result: true, reason: "" });
  assert.deepEqual(doneArgs, [undefined]);
  assert.deepEqual(status, {});
});

async function runCatalogCommand(
  command: string,
  payload: unknown,
  nodeConfig: Record<string, unknown> = {},
  { credentials, response = { result: true } }: {
    credentials?: Record<string, string>;
    response?: unknown;
  } = {},
) {
  const { RED, registered } = createFakeRED();
  (RED as any).util = nodeRedUtil;
  commandNodeModule(RED);
  const ctor = registered["teslemetry-vehicle-command"];

  const requests: { method: string; url: string; body: unknown; auth: string | null }[] = [];
  const teslemetry = new Teslemetry(async () => "token", {
    region: "na",
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  });
  teslemetry.client.setConfig({
    fetch: (async (request: Request) => {
      const text = await request.text();
      requests.push({
        method: request.method,
        url: request.url,
        body: text ? JSON.parse(text) : undefined,
        auth: request.headers.get("authorization"),
      });
      return new Response(JSON.stringify({ response }), {
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch,
  });

  const configId = `cfg-catalog-${Math.random()}`;
  instances.set(configId, { teslemetry, products: Promise.resolve({} as any) });
  const node = createFakeNode();
  const errors: string[] = [];
  node.error = (msg?: string) => {
    errors.push(msg || "");
  };
  node.credentials = credentials;
  ctor.call(node, { teslemetryConfig: configId, vin: "TEST_VIN", command: "", ...nodeConfig });
  const sent: Msg[] = [];
  await node.handlers.input({ command, payload } as Partial<Msg> as Msg, (m: Msg) => sent.push(m), failTo(node));
  return { requests, errors, sent };
}

test("a catalog command sends its fields from msg.payload and drops unknown keys", async () => {
  const { requests, errors, sent } = await runCatalogCommand("charge_on_solar", {
    enabled: true,
    lowerChargeLimit: "20",
    upperChargeLimit: 80,
    topic: "ignored",
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, [
    {
      method: "POST",
      url: "https://na.teslemetry.com/api/1/vehicles/TEST_VIN/custom_command/charge_on_solar",
      body: { enabled: true, lowerChargeLimit: 20, upperChargeLimit: 80 },
      auth: "Bearer token",
    },
  ]);
  assert.deepEqual(sent[0].payload, { result: true });
});

test("manual preconditioning commands post with no body and surface a refusal reason", async () => {
  for (const command of ["start_manual_preconditioning", "stop_manual_preconditioning"]) {
    const { requests, errors, sent } = await runCatalogCommand(command, { ignored: true });
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, [
      {
        method: "POST",
        url: `https://na.teslemetry.com/api/1/vehicles/TEST_VIN/custom_command/${command}`,
        body: undefined,
        auth: "Bearer token",
      },
    ]);
    assert.deepEqual(sent[0].payload, { result: true });
  }

  const { errors, sent } = await runCatalogCommand(
    "start_manual_preconditioning",
    undefined,
    {},
    { response: { result: false, reason: "START_MANUAL_PRECON_low_battery" } },
  );
  assert.deepEqual(errors, ["Command refused: START_MANUAL_PRECON_low_battery"]);
  assert.equal(sent.length, 0);
});

// Intent: the API takes a navigation order as a number or a name, and refuses
// the text "1", so a 1 typed into the node or a message must go out as a number.
test("a navigation order goes out as a number when it is one and as a name otherwise", async () => {
  const typed = [
    { type: "num", value: "1", sent: 1 },
    { type: "str", value: "1", sent: 1 },
    { type: "enum", value: "0", sent: 0 },
    { type: "enum", value: "append", sent: "append" },
  ];
  for (const { type, value, sent } of typed) {
    const { requests, errors } = await runCatalogCommand(
      "navigation_gps_request",
      { lat: -27.47, lon: 153.02 },
      { command: "navigation_gps_request", args: { order: { type, value } } },
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(requests[0].body, { lat: -27.47, lon: 153.02, order: sent });
  }
  for (const [order, sent] of [["2", 2], [3, 3], ["prepend", "prepend"]]) {
    const { requests, errors } = await runCatalogCommand("navigation_gps_request", {
      lat: -27.47,
      lon: 153.02,
      order,
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(requests[0].body, { lat: -27.47, lon: 153.02, order: sent });
  }
});

test("a navigation order outside the listed numbers and names is refused without sending", async () => {
  for (const order of [4, "4", 1.5, "Replace", " ", true]) {
    const { requests, errors } = await runCatalogCommand("navigation_gps_request", {
      lat: -27.47,
      lon: 153.02,
      order,
    });
    assert.equal(requests.length, 0, `sent ${JSON.stringify(order)}`);
    assert.match(errors[0], /'order' must be/);
  }
});

test("a catalog GET command sends no body", async () => {
  const { requests, errors } = await runCatalogCommand("managed_charging_sites", { enabled: true });
  assert.deepEqual(errors, []);
  assert.equal(requests[0].method, "GET");
  assert.equal(requests[0].body, undefined);
});

test("a catalog command rejects an out-of-range field without sending", async () => {
  const { requests, errors } = await runCatalogCommand("set_charge_limit", { percent: 20 });
  assert.equal(requests.length, 0);
  assert.match(errors[0], /'percent' must be at least 50/);
});

// Number() reads blank text as 0, which would stop charging.
test("a catalog command refuses blank text where it needs a number", async () => {
  const { requests, errors } = await runCatalogCommand("set_charging_amps", { charging_amps: " " });
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, ["Parameter 'charging_amps' must be a valid number, got ' '"]);
});

test("a catalog command never echoes a PIN in its error", async () => {
  const { requests, errors } = await runCatalogCommand("speed_limit_activate", { pin: { code: 4321 } });
  assert.equal(requests.length, 0);
  assert.match(errors[0], /pin/);
  assert.doesNotMatch(errors[0], /4321/);
});

test("a deny-listed or unknown command is still refused", async () => {
  for (const command of ["erase_user_data", "notACommand", "__proto__"]) {
    const { requests, errors } = await runCatalogCommand(command, {});
    assert.equal(requests.length, 0);
    assert.deepEqual(errors, [`Unknown command: ${command}`]);
  }
});

test("a catalog command coerces a numeric PIN to the string the API expects", async () => {
  const { requests, errors } = await runCatalogCommand("speed_limit_deactivate", { pin: 1234 });
  assert.deepEqual(errors, []);
  assert.deepEqual(requests[0].body, { pin: "1234" });
});

test("a field set in the node wins over msg.payload and an empty field is left to msg.payload", async () => {
  const { requests, errors } = await runCatalogCommand(
    "",
    { enabled: false, lowerChargeLimit: 30, upperChargeLimit: 70, limit: 85 },
    {
      command: "charge_on_solar",
      args: {
        enabled: { type: "bool", value: "true" },
        lowerChargeLimit: { type: "num", value: "" },
        upperChargeLimit: { type: "msg", value: "payload.limit" },
      },
    },
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(requests[0].body, { enabled: true, lowerChargeLimit: 30, upperChargeLimit: 85 });
});

test("the node's fields are ignored when the command comes from msg.command", async () => {
  const { requests, errors } = await runCatalogCommand(
    "set_charge_limit",
    { percent: 60 },
    { args: { percent: { type: "num", value: "90" } } },
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(requests[0].body, { percent: 60 });
});

// Intent of the tests below: a PIN typed into the node is a Node-RED
// credential, and nodes saved with it in the flow, or taking it from a
// message, run as they did.
test("a PIN stored as a credential is sent with the command", async () => {
  const { requests, errors } = await runCatalogCommand(
    "",
    {},
    { command: "speed_limit_activate", args: { pin: { type: "cred", value: "" } } },
    { credentials: { pin: "4321" } },
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(requests[0].body, { pin: "4321" });
});

test("a node saved with its PIN in the flow still sends it", async () => {
  const { requests, errors } = await runCatalogCommand(
    "",
    {},
    { command: "speed_limit_activate", args: { pin: { type: "str", value: "4321" } } },
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(requests[0].body, { pin: "4321" });
});

test("a PIN taken from a message is sent with the command", async () => {
  const { requests, errors } = await runCatalogCommand(
    "",
    { code: "4321" },
    { command: "speed_limit_activate", args: { pin: { type: "msg", value: "payload.code" } } },
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(requests[0].body, { pin: "4321" });
});

// An imported flow has no credentials. set_valet_mode's password is optional,
// so without this check valet mode would turn on with no PIN.
test("a node whose stored password is missing fails instead of sending without it", async () => {
  const { requests, errors } = await runCatalogCommand(
    "",
    { on: true },
    { command: "set_valet_mode", args: { password: { type: "cred", value: "" } } },
  );
  assert.equal(requests.length, 0);
  assert.deepEqual(errors, [
    "The password saved in this node is missing; open the node and type it again",
  ]);
});
