// Test-only stand-in for @teslemetry/api's EnergyDetails. Implements only the
// subset of TeslemetryEnergyApi surface that the homebridge services actually
// call, so tests never touch real network I/O.
import { EventEmitter } from "node:events";
import type { EnergyDetails } from "@teslemetry/api";

const NOOP_COMMANDS = [
	"setBackupReserve",
	"setOperationMode",
	"setStormMode",
	"gridImportExport",
] as const;

export interface FakeEnergyApiCall {
	method: string;
	args: unknown[];
}

export interface FakeEnergyApi extends EventEmitter {
	getSiteInfo(): Promise<unknown>;
	getLiveStatus(): Promise<unknown>;
	requestPolling(endpoint: "siteInfo" | "liveStatus"): () => void;
	/** Every REST read and poll asked for, in order. */
	reads: string[];
	cache: { siteInfo: unknown; liveStatus: unknown };
	calls: FakeEnergyApiCall[];
}

export interface FakeEnergySite {
	site: EnergyDetails;
	api: FakeEnergyApi;
	sse: EventEmitter;
}

export function createFakeEnergySite(overrides: Partial<EnergyDetails> = {}): FakeEnergySite {
	const emitter = new EventEmitter();
	const sse = new EventEmitter();
	const reads: string[] = [];
	const calls: FakeEnergyApiCall[] = [];

	const api = Object.assign(emitter, {
		reads,
		calls,
		cache: { siteInfo: null, liveStatus: null },
		requestPolling(endpoint: "siteInfo" | "liveStatus") {
			reads.push(`poll ${endpoint}`);
			return () => {};
		},
		getSiteInfo() {
			reads.push("siteInfo");
			return Promise.resolve(null);
		},
		getLiveStatus() {
			reads.push("liveStatus");
			return Promise.resolve(null);
		},
	}) as FakeEnergyApi;

	for (const method of NOOP_COMMANDS) {
		(api as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>)[method] = (
			...args: unknown[]
		) => {
			calls.push({ method, args });
			return Promise.resolve({});
		};
	}

	const site = {
		id: 12345,
		name: "Test Site",
		api,
		sse,
		metadata: {},
		...overrides,
	} as unknown as EnergyDetails;

	return { site, api, sse };
}
