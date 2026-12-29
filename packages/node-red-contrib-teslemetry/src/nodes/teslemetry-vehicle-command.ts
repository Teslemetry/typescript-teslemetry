import { Node, NodeAPI, NodeDef } from "node-red";
import { failInput, getInstance } from "../shared";
import { validateParameters } from "../validation";
import { Teslemetry, VEHICLE_COMMANDS } from "@teslemetry/api";
import { CommandArg, CommandSecrets, resolveArgs, SECRET_CREDENTIALS, sendCatalogCommand } from "../catalog";
import { Msg } from "../types";

export interface TeslemetryVehicleCommandNodeDef extends NodeDef {
  teslemetryConfig: string;
  vin: string;
  command: string;
  args?: Record<string, CommandArg>;
}

export interface TeslemetryVehicleCommandNode extends Node<CommandSecrets> {
  teslemetry?: Teslemetry;
  vin: string;
  command: string;
  args?: Record<string, CommandArg>;
}

const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Converts a 24-hour "HH:mm" Flow-friendly time into Tesla's minutes-since-local-midnight encoding. */
function timeToMinutesOfDay(time: string): number {
  const match = TIME_OF_DAY_PATTERN.exec(time);
  if (!match) {
    throw new Error(`Time must be in HH:mm format (24-hour), got '${time}'`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

const DAYS_OF_WEEK = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const DAYS_OF_WEEK_KEYWORDS = new Set(["All", "Weekdays"]);

/** Rejects anything but "All", "Weekdays", or a comma separated list of day names before it reaches the API. */
function validateDaysOfWeek(daysOfWeek: string): void {
  if (DAYS_OF_WEEK_KEYWORDS.has(daysOfWeek)) return;

  const days = daysOfWeek.split(",");
  const invalid = days.filter((day) => !DAYS_OF_WEEK.includes(day));
  if (invalid.length > 0) {
    throw new Error(
      `Parameter 'daysOfWeek' must be "All", "Weekdays", or a comma separated list of ${DAYS_OF_WEEK.join(", ")}, got '${daysOfWeek}'`,
    );
  }
}

/** Refusal reasons that mean the vehicle is already in the requested state
 *  (the same list Home Assistant's Teslemetry integration accepts). */
const BENIGN_REFUSAL_REASONS = new Set(["already_set", "not_charging", "requested"]);

/** Throws when the API answered a command with `result: false` for a reason
 *  other than a benign one, so the flow does not carry on as if it worked. */
function checkCommandResult(response: unknown): void {
  if (!response || typeof response !== "object") return;
  const { result, reason } = response as { result?: unknown; reason?: unknown };
  if (result !== false) return;
  if (typeof reason === "string" && reason) {
    if (BENIGN_REFUSAL_REASONS.has(reason)) return;
    throw new Error(`Command refused: ${reason}`);
  }
  throw new Error("Command refused without a reason");
}

export default function (RED: NodeAPI) {
  function CommandNode(
    this: TeslemetryVehicleCommandNode,
    config: TeslemetryVehicleCommandNodeDef,
  ) {
    RED.nodes.createNode(this, config);
    const node = this;

    const instance = getInstance(config.teslemetryConfig, node);
    if (!instance) return;

    node.teslemetry = instance.teslemetry;
    node.vin = config.vin;
    node.command = config.command;
    node.args = config.args;
    node.status({});

    node.on("input", async function (msg: Msg, send, done) {
      const vin: string = node.vin || msg.vin || "";
      const command: string = node.command || msg.command || "";
      const vehicle = node.teslemetry!.api.getVehicle(vin);

      try {
        if (!vin) {
          throw new Error("No VIN provided");
        }
        if (!command) {
          throw new Error("No Command provided");
        }

        node.status({ fill: "blue", shape: "dot", text: "running command" });

        let result: { response?: any };
        let valid: Record<string, any>;

        switch (command) {
          case "vehicleData":
            result = await vehicle.vehicleData();
            break;
          case "wakeUp":
            result = await vehicle.wakeUp();
            break;
          case "flashLights":
            result = await vehicle.flashLights();
            break;
          case "honkHorn":
            result = await vehicle.honkHorn();
            break;
          case "lockDoors":
            result = await vehicle.lockDoors();
            break;
          case "unlockDoors":
            result = await vehicle.unlockDoors();
            break;
          case "actuateTrunkRear":
            result = await vehicle.actuateTrunk("rear");
            break;
          case "actuateTrunkFront":
            result = await vehicle.actuateTrunk("front");
            break;
          case "tonneauOpen":
            result = await vehicle.closure({ tonneau: "open" });
            break;
          case "tonneauClose":
            result = await vehicle.closure({ tonneau: "close" });
            break;
          case "sunRoofVent":
            result = await vehicle.sunRoofControl("vent");
            break;
          case "sunRoofClose":
            result = await vehicle.sunRoofControl("close");
            break;
          case "sunRoofStop":
            result = await vehicle.sunRoofControl("stop");
            break;
          case "startAutoConditioning":
            result = await vehicle.startAutoConditioning();
            break;
          case "stopAutoConditioning":
            result = await vehicle.stopAutoConditioning();
            break;
          case "setCabinOverheatProtectionOff":
            result = await vehicle.setCabinOverheatProtection({
              on: false,
              fan_only: false,
            });
            break;
          case "setCabinOverheatProtectionOn":
            result = await vehicle.setCabinOverheatProtection({
              on: true,
              fan_only: false,
            });
            break;
          case "setCabinOverheatProtectionFanOnly":
            result = await vehicle.setCabinOverheatProtection({
              on: true,
              fan_only: true,
            });
            break;
          case "setCopTemp":
            valid = validateParameters(msg, {
              level: {
                required: true,
                type: "number",
                min: 0,
                max: 2,
                integer: true,
              },
            });
            result = await vehicle.setCopTemp(valid.level as 0 | 1 | 2);
            break;
          case "setTemps":
            valid = validateParameters(msg, {
              driver_temp: {
                required: true,
                type: "number",
                min: -40,
                max: 70,
              },
              passenger_temp: {
                required: true,
                type: "number",
                min: -40,
                max: 70,
              },
            });
            result = await vehicle.setTemps(
              valid.driver_temp,
              valid.passenger_temp,
            );
            break;
          case "setSeatHeater":
            valid = validateParameters(msg, {
              seat: {
                required: true,
                type: "string",
                allowedValues: [
                  "front_left",
                  "front_right",
                  "rear_left",
                  "rear_center",
                  "rear_right",
                  "third_row_left",
                  "third_row_right",
                ],
              },
              level: {
                required: true,
                type: "number",
                min: 0,
                max: 3,
                integer: true,
              },
            });
            result = await vehicle.setSeatHeater(valid.seat, valid.level);
            break;
          case "setSteeringWheelHeaterOn":
            result = await vehicle.setSteeringWheelHeater(true);
            break;
          case "setSteeringWheelHeaterOff":
            result = await vehicle.setSteeringWheelHeater(false);
            break;
          case "setAutoSteeringWheelHeatOn":
            result = await vehicle.setAutoSteeringWheelHeat(true);
            break;
          case "setAutoSteeringWheelHeatOff":
            result = await vehicle.setAutoSteeringWheelHeat(false);
            break;
          case "setAutoSeatClimate":
            validateParameters(msg, {
              seat: {
                required: true,
                type: "string",
                allowedValues: ["front_left", "front_right"],
              },
              on: { required: true, type: "boolean" },
            });
            result = await vehicle.setAutoSeatClimate(msg.seat, msg.on);
            break;
          case "setSeatCooler":
            valid = validateParameters(msg, {
              seat: {
                required: true,
                type: "string",
                allowedValues: ["front_left", "front_right"],
              },
              level: {
                required: true,
                type: "number",
                min: 0,
                max: 3,
                integer: true,
              },
            });
            result = await vehicle.setSeatCooler(valid.seat, valid.level);
            break;
          case "setPreconditioningMaxOn":
            validateParameters(msg, {
              manualOverride: { type: "boolean" },
            });
            result = await vehicle.setPreconditioningMax(
              true,
              msg.manualOverride ?? false,
            );
            break;
          case "setPreconditioningMaxOff":
            validateParameters(msg, {
              manualOverride: { type: "boolean" },
            });
            result = await vehicle.setPreconditioningMax(
              false,
              msg.manualOverride ?? false,
            );
            break;
          case "setClimateKeeperMode":
            valid = validateParameters(msg, {
              mode: {
                required: true,
                type: "number",
                min: 0,
                max: 3,
                integer: true,
              },
            });
            result = await vehicle.setClimateKeeperMode(
              valid.mode as 0 | 1 | 2 | 3,
            );
            break;
          case "setBioweaponDefenseModeOn":
            validateParameters(msg, {
              manualOverride: { type: "boolean" },
            });
            result = await vehicle.setBioweaponDefenseMode(
              true,
              msg.manualOverride ?? false,
            );
            break;
          case "setBioweaponDefenseModeOff":
            validateParameters(msg, {
              manualOverride: { type: "boolean" },
            });
            result = await vehicle.setBioweaponDefenseMode(
              false,
              msg.manualOverride ?? false,
            );
            break;
          case "startCharging":
            result = await vehicle.startCharging();
            break;
          case "stopCharging":
            result = await vehicle.stopCharging();
            break;
          case "openChargePort":
            result = await vehicle.openChargePort();
            break;
          case "closeChargePort":
            result = await vehicle.closeChargePort();
            break;
          case "setChargeLimit":
            valid = validateParameters(msg, {
              percent: { required: true, type: "number", min: 0, max: 100 },
            });
            result = await vehicle.setChargeLimit(valid.percent);
            break;
          case "setChargingAmps":
            valid = validateParameters(msg, {
              amps: {
                required: true,
                type: "number",
                integer: true,
              },
            });
            result = await vehicle.setChargingAmps(valid.amps);
            break;
          case "setScheduledCharging":
            validateParameters(msg, {
              enable: { required: true, type: "boolean" },
              time: { required: true, type: "string" },
            });
            result = await vehicle.setScheduledCharging(
              msg.enable,
              timeToMinutesOfDay(msg.time),
            );
            break;
          case "setScheduledDeparture":
            validateParameters(msg, {
              enable: { required: true, type: "boolean" },
              departureTime: { required: true, type: "string" },
              preconditioningEnabled: { type: "boolean" },
              preconditioningWeekdaysOnly: { type: "boolean" },
              offPeakChargingEnabled: { type: "boolean" },
              offPeakChargingWeekdaysOnly: { type: "boolean" },
              endOffPeakTime: { type: "string" },
            });
            result = await vehicle.setScheduledDeparture({
              enable: msg.enable,
              departure_time: timeToMinutesOfDay(msg.departureTime),
              preconditioning_enabled: msg.preconditioningEnabled,
              preconditioning_weekdays_only: msg.preconditioningWeekdaysOnly,
              off_peak_charging_enabled: msg.offPeakChargingEnabled,
              off_peak_charging_weekdays_only:
                msg.offPeakChargingWeekdaysOnly,
              end_off_peak_time:
                msg.endOffPeakTime !== undefined
                  ? timeToMinutesOfDay(msg.endOffPeakTime)
                  : undefined,
            });
            break;
          case "addChargeSchedule":
            valid = validateParameters(msg, {
              id: { type: "number" },
              name: { type: "string" },
              daysOfWeek: { required: true, type: "string" },
              enabled: { required: true, type: "boolean" },
              startEnabled: { required: true, type: "boolean" },
              endEnabled: { required: true, type: "boolean" },
              startTime: { type: "string" },
              endTime: { type: "string" },
              lat: { required: true, type: "number", min: -90, max: 90 },
              lon: { required: true, type: "number", min: -180, max: 180 },
              oneTime: { type: "boolean" },
            });
            validateDaysOfWeek(valid.daysOfWeek);
            result = await vehicle.addChargeSchedule({
              id: valid.id,
              name: valid.name,
              days_of_week: valid.daysOfWeek,
              enabled: valid.enabled,
              start_enabled: valid.startEnabled,
              end_enabled: valid.endEnabled,
              start_time:
                valid.startTime !== undefined
                  ? timeToMinutesOfDay(valid.startTime)
                  : undefined,
              end_time:
                valid.endTime !== undefined
                  ? timeToMinutesOfDay(valid.endTime)
                  : undefined,
              lat: valid.lat,
              lon: valid.lon,
              one_time: valid.oneTime,
            });
            break;
          case "removeChargeSchedule":
            valid = validateParameters(msg, {
              id: { required: true, type: "number", integer: true },
            });
            result = await vehicle.removeChargeSchedule(valid.id);
            break;
          case "addPreconditionSchedule":
            valid = validateParameters(msg, {
              id: { type: "number" },
              name: { type: "string" },
              daysOfWeek: { required: true, type: "string" },
              enabled: { required: true, type: "boolean" },
              lat: { required: true, type: "number", min: -90, max: 90 },
              lon: { required: true, type: "number", min: -180, max: 180 },
              preconditionTime: { required: true, type: "string" },
              oneTime: { type: "boolean" },
            });
            validateDaysOfWeek(valid.daysOfWeek);
            result = await vehicle.addPreconditionSchedule({
              id: valid.id,
              name: valid.name,
              days_of_week: valid.daysOfWeek,
              enabled: valid.enabled,
              lat: valid.lat,
              lon: valid.lon,
              precondition_time: timeToMinutesOfDay(valid.preconditionTime),
              one_time: valid.oneTime,
            });
            break;
          case "removePreconditionSchedule":
            valid = validateParameters(msg, {
              id: { required: true, type: "number", integer: true },
            });
            result = await vehicle.removePreconditionSchedule(valid.id);
            break;
          case "setSentryModeOn":
            result = await vehicle.setSentryMode(true);
            break;
          case "setSentryModeOff":
            result = await vehicle.setSentryMode(false);
            break;
          case "remoteStart":
            result = await vehicle.remoteStart();
            break;
          case "triggerHomelink":
            valid = validateParameters(msg, {
              lat: { required: true, type: "number", min: -90, max: 90 },
              lon: { required: true, type: "number", min: -180, max: 180 },
            });
            result = await vehicle.triggerHomelink(valid.lat, valid.lon);
            break;
          case "scheduleSoftwareUpdate":
            valid = validateParameters(msg, {
              offsetSec: { required: true, type: "number", min: 0 },
            });
            result = await vehicle.scheduleSoftwareUpdate(valid.offsetSec);
            break;
          case "cancelSoftwareUpdate":
            result = await vehicle.cancelSoftwareUpdate();
            break;
          case "navigationRequest":
            validateParameters(msg, {
              value: { required: true, type: "string" },
            });
            result = await vehicle.navigationRequest({
              locale: msg?.locale,
              value: msg?.value,
            });
            break;
          case "navigationGpsRequest":
            valid = validateParameters(msg, {
              lat: { required: true, type: "number", min: -90, max: 90 },
              lon: { required: true, type: "number", min: -180, max: 180 },
              order: { required: true, type: "number", integer: true, min: 1 },
            });
            result = await vehicle.navigationGpsRequest({
              lat: valid.lat,
              lon: valid.lon,
              // The regenerated spec narrows `order` to 0-3; the server still
              // validates the value, so the node's own range check stays as is.
              order: valid.order as 0 | 1 | 2 | 3,
            });
            break;
          case "navigationSuperchargerRequest":
            valid = validateParameters(msg, {
              id: { required: true, type: "number", integer: true, min: 1 },
              order: {
                required: true,
                type: "number",
                integer: true,
                min: 0,
                max: 3,
              },
            });
            result = await vehicle.navigationSuperchargerRequest({
              id: valid.id,
              order: valid.order as 0 | 1 | 2 | 3,
            });
            break;
          case "navigationWaypointsRequest":
            validateParameters(msg, {
              waypoints: { required: true, type: "string" },
            });
            result = await vehicle.navigationWaypointsRequest({
              waypoints: msg.waypoints,
            });
            break;
          case "adjustVolume":
            valid = validateParameters(msg, {
              volume: { required: true, type: "number", min: 0 },
            });
            result = await vehicle.adjustVolume(valid.volume);
            break;
          case "setGuestModeOn":
            result = await vehicle.setGuestMode(true);
            break;
          case "setGuestModeOff":
            result = await vehicle.setGuestMode(false);
            break;
          case "setValetModeOn":
            validateParameters(msg, {
              password: { required: true, type: "string", sensitive: true },
            });
            result = await vehicle.setValetMode(true, msg.password);
            break;
          case "setValetModeOff":
            validateParameters(msg, {
              password: { required: true, type: "string", sensitive: true },
            });
            result = await vehicle.setValetMode(false, msg.password);
            break;
          case "resetValetPin":
            result = await vehicle.resetValetPin();
            break;
          case "setPinToDriveOn":
            validateParameters(msg, {
              password: { required: true, type: "string", sensitive: true },
            });
            result = await vehicle.setPinToDrive(true, msg.password);
            break;
          case "setPinToDriveOff":
            validateParameters(msg, {
              password: { required: true, type: "string", sensitive: true },
            });
            result = await vehicle.setPinToDrive(false, msg.password);
            break;
          case "clearPinToDriveAdmin":
            result = await vehicle.clearPinToDriveAdmin();
            break;
          case "resetPinToDrive":
            result = await vehicle.resetPinToDrive();
            break;
          case "clearPinToDrive":
            validateParameters(msg, {
              pin: { required: true, type: "string", sensitive: true },
            });
            result = await vehicle.clearPinToDrive(msg.pin);
            break;
          case "speedLimitActivate":
            validateParameters(msg, {
              pin: { required: true, type: "string", sensitive: true },
            });
            result = await vehicle.speedLimitActivate(msg.pin);
            break;
          case "speedLimitDeactivate":
            validateParameters(msg, {
              pin: { required: true, type: "string", sensitive: true },
            });
            result = await vehicle.speedLimitDeactivate(msg.pin);
            break;
          case "speedLimitClearPin":
            validateParameters(msg, {
              pin: { required: true, type: "string", sensitive: true },
            });
            result = await vehicle.speedLimitClearPin(msg.pin);
            break;
          case "speedLimitClearPinAdmin":
            result = await vehicle.speedLimitClearPinAdmin();
            break;
          case "speedLimitSetLimit":
            valid = validateParameters(msg, {
              limitMph: { required: true, type: "number", min: 50, max: 90 },
            });
            result = await vehicle.speedLimitSetLimit(valid.limitMph);
            break;
          case "mediaTogglePlayback":
            result = await vehicle.mediaTogglePlayback();
            break;
          case "mediaNextTrack":
            result = await vehicle.mediaNextTrack();
            break;
          case "mediaPreviousTrack":
            result = await vehicle.mediaPreviousTrack();
            break;
          default: {
            // Catalog commands take their arguments from msg.payload and the node's fields.
            const spec = Object.prototype.hasOwnProperty.call(VEHICLE_COMMANDS, command)
              ? VEHICLE_COMMANDS[command]
              : undefined;
            if (!spec) throw new Error(`Unknown command: ${command}`);
            const args = await resolveArgs(
              RED,
              node,
              msg,
              node.command ? node.args : undefined,
            );
            result = await sendCatalogCommand(node.teslemetry!, spec, { vin }, args);
          }
        }

        checkCommandResult(result.response);
        msg.payload = result.response;
        node.status({});
        send(msg);
        done();
      } catch (err: unknown) {
        failInput(node, done, err);
      }
    });
  }
  RED.nodes.registerType("teslemetry-vehicle-command", CommandNode, {
    credentials: SECRET_CREDENTIALS,
  });
}
