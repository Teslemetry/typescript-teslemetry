// src/index.ts

export { Teslemetry, useTeslaModel } from "./Teslemetry.js";
export type { DateInput } from "./dateHelper.js";
export { TeslemetryStream } from "./TeslemetryStream.js";
export type {
  TeslemetryStreamErrorEvent,
  TeslemetryStreamOptions,
} from "./TeslemetryStream.js";
export { TeslemetryVehicleStream } from "./TeslemetryVehicleStream.js";
export { TeslemetryEnergySiteStream } from "./TeslemetryEnergySiteStream.js";
export { TeslemetryApi } from "./TeslemetryApi.js";
export { TeslemetryVehicleApi } from "./TeslemetryVehicleApi.js";
export { TeslemetryEnergyApi } from "./TeslemetryEnergyApi.js";
export type {
  BackupHistoryResponse,
  EnergyHistoryResponse,
  SelfConsumptionHistoryResponse,
  PowerHistoryResponse,
  SoeHistoryResponse,
  SavingsHistoryResponse,
} from "./TeslemetryEnergyApi.js";
export * from "./const.js";
export * from "./sseTopics.js";
export { VEHICLE_COMMANDS, ENERGY_COMMANDS } from "./commands.js";
export type { CommandField, CommandFieldOption, CommandSpec } from "./commands.js";
export * from "./exceptions.js";
export type { EnergyDetails, VehicleDetails, Products } from "./const.js";
export { getTariffPeriods } from "./tariff.js";
export type {
  TariffContentV2,
  TariffRate,
  TariffPeriod,
  TariffResolution,
} from "./tariff.js";
