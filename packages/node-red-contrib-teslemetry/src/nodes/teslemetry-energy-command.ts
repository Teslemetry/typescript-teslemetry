import { Node, NodeAPI, NodeDef } from "node-red";
import { ENERGY_COMMANDS, Teslemetry } from "@teslemetry/api";
import { failInput, getInstance } from "../shared";
import { catalogBody, CommandArg, CommandSecrets, resolveArgs, SECRET_CREDENTIALS, sendCatalogCommand } from "../catalog";
import { validateParameters, ValidationRules } from "../validation";
import { Msg } from "../types";
import type { SiteCommands } from "../localPowerwall";
import { localCommand } from "../localCommands";
import type { TeslemetryLocalPowerwallNode } from "./teslemetry-local-powerwall";

/**
 * Required top-level shape of `tesla-fleet-api`'s `TariffContentV2` type
 * (packages/api/src/tariff.ts) - the SDK's typed structure for a TOU tariff
 * document, e.g. https://digitalassets-energy.tesla.com/raw/upload/app/fleet-api/example-tariff/PGE-EV2-A.json
 */
const TARIFF_CONTENT_V2_RULES: ValidationRules = {
  version: { required: true, type: "number" },
  utility: { required: true, type: "string" },
  code: { required: true, type: "string" },
  name: { required: true, type: "string" },
  currency: { required: true, type: "string" },
  daily_charges: { required: true, type: "object", isArray: true },
  demand_charges: { required: true, type: "object" },
  energy_charges: { required: true, type: "object" },
  seasons: { required: true, type: "object" },
  monthly_minimum_bill: { type: "number" },
  min_applicable_demand: { type: "number" },
  max_applicable_demand: { type: "number" },
  monthly_charges: { type: "number" },
  daily_demand_charges: { type: "object" },
  sell_tariff: { type: "object" },
};

const TARIFF_CONTENT_V2_NUMERIC_FIELDS = [
  "version",
  "monthly_minimum_bill",
  "min_applicable_demand",
  "max_applicable_demand",
  "monthly_charges",
] as const;

/** Coerces the numeric-string values a Change/Function node may produce into real numbers before the SDK call. */
function normalizeTariffContentV2(tariff: Record<string, any>) {
  const normalized = { ...tariff };
  for (const field of TARIFF_CONTENT_V2_NUMERIC_FIELDS) {
    if (normalized[field] !== undefined) {
      normalized[field] = Number(normalized[field]);
    }
  }
  return normalized;
}

/** These commands must be signed. The cloud signs them with Teslemetry's
 *  key, so it refuses them until that key is verified on the gateway (metadata
 *  `paired`); a local gateway signs them with Node-RED's own key. */
const PAIRED_COMMANDS = new Set([
  "dispatchBatteryPower",
  "resumeBatteryOperation",
  "goOffGrid",
  "reconnectGrid",
]);

/** The commands that open or close the grid contactor. */
const ISLAND_COMMANDS = new Set(["goOffGrid", "reconnectGrid", "set_island_mode"]);

/** Tesla's `TEGSetIslandModeResult` values that mean the gateway refused. Kept
 *  here because importing `tesla-fleet-api` would load it for cloud-only flows. */
const ISLAND_REFUSALS = [
  { code: 2, name: "REJECTED_NOT_READY_FOR_ISLANDING", reason: "not ready" },
  { code: 3, name: "REJECTED_LOAD_DROP_EXPECTED", reason: "load drop expected" },
  { code: 4, name: "REJECTED_LOW_ENERGY", reason: "low energy" },
  { code: 5, name: "REJECTED_EXCESSIVE_SOLAR", reason: "excessive solar" },
];

/** Throws when the cloud answered an island command with a refusal, which it
 *  sends as HTTP 200. The result may be the enum's number, its full name or
 *  its name without the enum's prefix. */
function checkIslandResult(response: unknown): void {
  const result = (response as { result?: unknown } | null | undefined)?.result;
  const name =
    typeof result === "string" ? result.replace(/^TEG_SET_ISLAND_MODE_RESULT_/, "") : undefined;
  const refusal = ISLAND_REFUSALS.find((r) => r.code === result || r.name === name);
  if (refusal) throw new Error(`Command refused: ${refusal.reason} (${refusal.name})`);
}

/** Throws when the gateway did not store every setting `config_json` asked for,
 *  which the API sends as HTTP 200 with the values the gateway holds. */
function checkConfigApplied(response: unknown): void {
  if ((response as { applied?: unknown } | null | undefined)?.applied !== false) return;
  throw new Error(
    `The gateway did not apply every setting. Run get_config_json before trying again. The gateway answered: ${JSON.stringify(response)}`,
  );
}

export type Route = "auto" | "local" | "cloud";

export const NO_GATEWAY_MESSAGE =
  "Route is Local only, but this node has no Local gateway for this energy site";
export const NO_LOCAL_FORM_MESSAGE =
  "Route is Local only, and the gateway does not take this command";

/** Stands in for the cloud on a Local only node, so a command with no local form fails instead of reaching the cloud. */
const NO_CLOUD = new Proxy({} as CloudSite, {
  get: () => () => Promise.reject(new Error(NO_LOCAL_FORM_MESSAGE)),
});

export const NOT_PAIRED_MESSAGE =
  "This energy site is not paired: set a Local gateway for it on this node, or verify Teslemetry's key on the gateway from the Teslemetry console";

type CloudSite = ReturnType<Teslemetry["api"]["getEnergySite"]>;

/** The cloud's form of the commands a local gateway also takes. */
function cloudCommands(site: CloudSite): SiteCommands {
  return {
    backup: (percent) => site.setBackupReserve(percent),
    operation: (mode) => site.setOperationMode(mode),
    grid_import_export: (disallowGridCharging, exportRule) =>
      site.gridImportExport(exportRule, disallowGridCharging ?? undefined),
    dispatch_battery_power: (powerWatts, durationSeconds) =>
      site.dispatchBatteryPower(powerWatts, durationSeconds),
    resume_battery_operation: () => site.resumeBatteryOperation(),
    set_island_mode: (mode, force) =>
      site.setIslandMode(mode, force ?? undefined),
  };
}

export interface TeslemetryEnergyCommandNodeDef extends NodeDef {
  teslemetryConfig: string;
  siteId: string;
  command: string;
  /** A Teslemetry Local Powerwall config node. Absent on nodes saved before the field existed. */
  localGateway?: string;
  /** Absent on nodes saved before the field existed, which behave as "auto". */
  route?: Route;
  args?: Record<string, CommandArg>;
}

export interface TeslemetryEnergyCommandNode extends Node<CommandSecrets> {
  teslemetry?: Teslemetry;
  siteId: string;
  command: string;
  args?: Record<string, CommandArg>;
}

export default function (RED: NodeAPI) {
  function TeslemetryEnergyCommandNode(
    this: TeslemetryEnergyCommandNode,
    config: TeslemetryEnergyCommandNodeDef,
  ) {
    RED.nodes.createNode(this, config);
    const node = this;

    const instance = getInstance(config.teslemetryConfig, node);
    if (!instance) return;

    node.teslemetry = instance.teslemetry;
    node.siteId = config.siteId;
    node.command = config.command;
    node.args = config.args;
    node.status({});

    const gateway = config.localGateway
      ? (RED.nodes.getNode(config.localGateway) as
          | TeslemetryLocalPowerwallNode
          | undefined)
      : undefined;

    node.on("input", async function (msg: Msg, send, done) {
      const siteId: string = node.siteId || (msg.siteId as string) || "";
      const command: string = node.command || (msg.command as string) || "";
      const route: Route = config.route || "auto";
      const site =
        route === "local" ? NO_CLOUD : node.teslemetry!.api.getEnergySite(Number(siteId));

      try {
        if (!siteId) {
          throw new Error("No Energy Site ID provided");
        }
        if (!command) {
          throw new Error("No Energy Command provided");
        }

        // A gateway only takes commands for its own site.
        const local =
          route !== "cloud" && gateway?.siteId === String(siteId)
            ? gateway.local
            : undefined;
        if (route === "local" && !local) throw new Error(NO_GATEWAY_MESSAGE);
        let cloudCanRun = route !== "local";
        if (PAIRED_COMMANDS.has(command)) {
          // Read at message time: a products retry replaces the promise.
          const { energySites } = await instance.products;
          cloudCanRun &&= energySites[siteId]?.metadata.paired === true;
          if (!cloudCanRun && !local) {
            throw new Error(NOT_PAIRED_MESSAGE);
          }
        }

        node.status({ fill: "blue", shape: "dot", text: "running command" });

        const cloud = cloudCommands(site);
        let path: "local" | "cloud" = "cloud";
        /** Through the gateway, and through `fallback` only when the gateway gives no answer. */
        const sendLocal = async (
          gateway: NonNullable<typeof local>,
          method: keyof SiteCommands,
          args: unknown[],
          fallback: SiteCommands | null,
        ): Promise<{ response?: any }> => {
          const { sendLocalFirst } = await import("../localPowerwall");
          const sent = await sendLocalFirst(
            await gateway(),
            fallback,
            method,
            args as Parameters<SiteCommands[typeof method]>,
          );
          path = sent.path;
          if (sent.failover) {
            node.warn(
              `The local gateway did not answer (${sent.failover}); the command was sent through the cloud`,
            );
          }
          return sent.result;
        };
        /** Local first when this node has a gateway for the site, else the cloud. */
        const run = async <M extends keyof SiteCommands>(
          method: M,
          ...args: Parameters<SiteCommands[M]>
        ): Promise<{ response?: any }> => {
          if (!local) {
            return (cloud[method] as (...a: unknown[]) => Promise<any>)(...args);
          }
          return sendLocal(local, method, args, cloudCanRun ? cloud : null);
        };

        let result: { response?: any };
        let valid: Record<string, any>;

        switch (command) {
          case "getLiveStatus":
            result = await site.getLiveStatus();
            break;
          case "getSiteInfo":
            result = await site.getSiteInfo();
            break;
          case "getTariff":
            result = { response: await site.getTariff() };
            break;
          case "setBackupReserve":
            valid = validateParameters(msg, {
              percentage: {
                required: true,
                type: "number",
                min: 0,
                max: 100,
              },
            });
            result = await run("backup", valid.percentage);
            break;
          case "setOperationModeSelfConsumption":
            result = await run("operation", "self_consumption");
            break;
          case "setOperationModeBackup":
            result = await run("operation", "backup");
            break;
          case "setOperationModeAutonomous":
            result = await run("operation", "autonomous");
            break;
          case "setStormModeOn":
            result = await site.setStormMode(true);
            break;
          case "setStormModeOff":
            result = await site.setStormMode(false);
            break;
          case "gridExportEverything":
            result = await run("grid_import_export", null, "battery_ok");
            break;
          case "gridExportSolar":
            result = await run("grid_import_export", null, "pv_only");
            break;
          case "gridExportNothing":
            result = await run("grid_import_export", null, "never");
            break;
          case "setOffGridVehicleChargingReserve":
            valid = validateParameters(msg, {
              percent: { required: true, type: "number", min: 0, max: 100 },
            });
            result = await site.setOffGridVehicleChargingReserve(valid.percent);
            break;
          case "setTimeOfUseSettings":
            validateParameters(msg, {
              tariffContentV2: { required: true, type: "object" },
            });
            validateParameters(msg.tariffContentV2, TARIFF_CONTENT_V2_RULES);
            result = await site.setTimeOfUseSettings({
              tou_settings: {
                tariff_content_v2: normalizeTariffContentV2(
                  msg.tariffContentV2,
                ),
              },
            });
            break;
          case "dispatchBatteryPower":
            valid = validateParameters(msg, {
              powerWatts: {
                required: true,
                type: "number",
                min: -100000,
                max: 100000,
              },
              durationSeconds: {
                required: true,
                type: "number",
                integer: true,
                min: 1,
                max: 86400,
              },
            });
            result = await run(
              "dispatch_battery_power",
              valid.powerWatts,
              valid.durationSeconds,
            );
            break;
          case "resumeBatteryOperation":
            result = await run("resume_battery_operation");
            break;
          case "goOffGrid":
            // Some gateways only open the grid contactor when forced.
            result = await run("set_island_mode", 6, true);
            break;
          case "reconnectGrid":
            result = await run("set_island_mode", 1, null);
            break;
          default: {
            // Catalog commands take their arguments from msg.payload and the node's fields.
            const spec = Object.prototype.hasOwnProperty.call(ENERGY_COMMANDS, command)
              ? ENERGY_COMMANDS[command]
              : undefined;
            if (!spec) throw new Error(`Unknown command: ${command}`);
            const body = catalogBody(
              spec,
              await resolveArgs(RED, node, msg, node.command ? node.args : undefined),
            );
            const toLocal = local ? localCommand(spec.name, body) : undefined;
            if (route === "local" && !toLocal) throw new Error(NO_LOCAL_FORM_MESSAGE);
            if (spec.paired) {
              const { energySites } = await instance.products;
              cloudCanRun &&= energySites[siteId]?.metadata.paired === true;
              if (!cloudCanRun && !toLocal) throw new Error(NOT_PAIRED_MESSAGE);
            }
            const sendCloud = () =>
              sendCatalogCommand(node.teslemetry!, spec, { id: Number(siteId) }, body);
            result = toLocal
              ? await sendLocal(
                  local!,
                  toLocal.method,
                  toLocal.args,
                  // The router calls the fallback by the gateway's method name.
                  cloudCanRun ? ({ [toLocal.method]: sendCloud } as unknown as SiteCommands) : null,
                )
              : await sendCloud();
          }
        }

        if (path === "cloud" && ISLAND_COMMANDS.has(command)) {
          checkIslandResult(result.response);
        }
        if (command === "config_json") checkConfigApplied(result.response);

        msg.payload = result.response;
        // With a gateway on this node, say which path ran the command.
        node.status(local ? { fill: "green", shape: "dot", text: path } : {});
        send(msg);
        done();
      } catch (err: unknown) {
        failInput(node, done, err);
      }
    });
  }
  RED.nodes.registerType("teslemetry-energy-command", TeslemetryEnergyCommandNode, {
    credentials: SECRET_CREDENTIALS,
  });
}
