import { EventEmitter } from "events";
import { TeslemetryVehicleStream } from "./TeslemetryVehicleStream.js";
import { TeslemetryEnergySiteStream } from "./TeslemetryEnergySiteStream.js";
import {
  SseCredits,
  SseEvent,
  SseState,
  SseData,
  SseErrors,
  SseAlerts,
  SseConnectivity,
  SseVehicleData,
  SseConfig,
  SseProduct,
  SseLiveStatus,
  SseSiteInfo,
  SseEnergyTotals,
  SseWallConnectorTotals,
  isWallConnectorTotals,
  SseTariffContentV2,
  SseRegion,
  SseVehicleMetadata,
  Signals,
} from "./const.js";
import { expandSseTopics, SseTopic, SseTopicPreset } from "./sseTopics.js";
import { Teslemetry } from "./Teslemetry.js";
import { Logger } from "./logger.js";
import { getSseById_ } from "./client/sdk.gen.js";
import type { GetSseById_Data } from "./client/types.gen.js";
import { TeslemetryStreamAuthError } from "./exceptions.js";

export interface TeslemetryStreamOptions {
  vin?: string;
  cache?:
    | boolean
    | {
        cloud: boolean;
        local: boolean;
      };
  /** Exact topic names and/or presets (see sseTopics.ts) selecting which SSE
   *  events to receive. Omitted: legacy-all mode, unchanged forever. */
  topics?: readonly (SseTopic | SseTopicPreset)[];
  /** A `cursor` stored from an earlier run (see `TeslemetryStream.cursor`),
   *  sent on the first connect so the snapshot holds only the changes since.
   *  Use it only with the same vin and topics as that run. */
  cursor?: TeslemetryStreamCursor;
}

/**
 * Where a stream stopped, to store and pass back as the `cursor` option.
 *
 * One position per region (`{ na: 1520, eu: 87 }`), each sent back as
 * `<region>_cursor`, so the products of both regions resume. A plain number is
 * one stored by an earlier version of this library; it is sent back as
 * `cursor` and resumes only the serving region's products.
 */
export type TeslemetryStreamCursor =
  | number
  | { [region in SseRegion]?: number };

export interface TeslemetryStreamErrorEvent {
  error: unknown;
  /** HTTP status of the failed connection attempt, when one was received */
  status?: number;
  /** Consecutive failed connection attempts since the last received event */
  retries: number;
}

// Interface for event type safety
type TeslemetryStreamEventMap = {
  all: SseEvent;
  state: SseState;
  data: SseData;
  errors: SseErrors;
  alerts: SseAlerts;
  connectivity: SseConnectivity;
  credits: SseCredits;
  vehicle_data: SseVehicleData;
  config: SseConfig;
  product: SseProduct;
  live_status: SseLiveStatus;
  site_info: SseSiteInfo;
  tariff_content_v2: SseTariffContentV2;
  energy_totals: SseEnergyTotals;
  wall_connector_totals: SseWallConnectorTotals;
  vehicle_metadata: SseVehicleMetadata;
  connect: void;
  disconnect: void;
  stream_error: TeslemetryStreamErrorEvent;
  auth_failure: TeslemetryStreamAuthError;
};

export declare interface TeslemetryStream {
  on<K extends keyof TeslemetryStreamEventMap>(
    event: K,
    listener: (data: TeslemetryStreamEventMap[K]) => void,
  ): this;

  once<K extends keyof TeslemetryStreamEventMap>(
    event: K,
    listener: (data: TeslemetryStreamEventMap[K]) => void,
  ): this;

  off<K extends keyof TeslemetryStreamEventMap>(
    event: K,
    listener: (data: TeslemetryStreamEventMap[K]) => void,
  ): this;

  emit<K extends keyof TeslemetryStreamEventMap>(
    event: K,
    ...args: TeslemetryStreamEventMap[K] extends void
      ? []
      : [TeslemetryStreamEventMap[K]]
  ): boolean;
}

export interface VehicleCache {
  state?: SseState["state"];
  data?: SseData["data"];
  alerts?: SseAlerts["alerts"];
  errors?: SseErrors["errors"];
  connectivity?: Partial<
    Record<SseConnectivity["networkInterface"], SseConnectivity["status"]>
  >;
}

type Cache = Record<string, VehicleCache>;

export interface EnergySiteCache {
  live_status?: SseLiveStatus["live_status"];
  site_info?: SseSiteInfo["site_info"];
  /** `undefined`: never received. `null`: explicitly removed by the server. */
  tariff_content_v2?: SseTariffContentV2["tariff_content_v2"];
  energy_totals?: {
    totals: SseEnergyTotals["totals"];
    date: SseEnergyTotals["date"];
  };
  wall_connector_totals?: {
    totals: SseWallConnectorTotals["totals"];
    date: SseWallConnectorTotals["date"];
    /** The source event's `createdAt`, replayed as-is so consumers can reject
     *  an older replay by comparing it with a live event. */
    createdAt: SseWallConnectorTotals["createdAt"];
  };
}

/** Merges the cached slim `site_info` document with the last received
 *  `tariff_content_v2` piece into a whole-document view resembling the full
 *  REST `site_info` response. Returns `undefined` until a `site_info` event
 *  has been cached; omits `tariff_content_v2` until a tariff event (present
 *  or explicit-removal) has been cached, rather than guessing at absence. */
export function composeEnergySiteInfo(
  cache: EnergySiteCache,
): (Record<string, unknown> & { tariff_content_v2?: Record<string, unknown> | null }) | undefined {
  if (!cache.site_info) return undefined;
  if (cache.tariff_content_v2 === undefined) return { ...cache.site_info };
  return { ...cache.site_info, tariff_content_v2: cache.tariff_content_v2 };
}

type EnergyCache = Record<string, EnergySiteCache>;

/** Ceiling for the exponential reconnect backoff: long enough to spread a
 *  fleet's reconnects after an outage, short enough that recovery does not
 *  trail the server coming back by more than a minute. */
const MAX_BACKOFF_SECONDS = 60;

/** How long a connection may deliver no bytes before it is taken for dead.
 *  The server writes a keep-alive every 10 seconds, so this is three missed
 *  in a row. A path that drops without closing the socket (a router restart,
 *  a lost Wi-Fi link) is not reported by the network itself. */
const SILENCE_TIMEOUT_SECONDS = 30;

/** The stream's query. `local`, `na_cursor`, `eu_cursor` and any other
 *  `<region>_cursor` are declared here until the public spec, and so the
 *  generated query type, carries them. */
type SseQuery = NonNullable<GetSseById_Data["query"]> & {
  local?: boolean;
} & { [regionCursor: `${string}_cursor`]: string };

/** The regions a first connection names with no position yet. Sending any
 *  `<region>_cursor` is what makes the server stamp every event's cursor with
 *  its own region's position, so a first connect sends `0` for each. */
const REGIONS = ["na", "eu"] as const;

/** A region becomes the query key `<region>_cursor`, so only lower-case
 *  letters are accepted, as the server sends them. */
const REGION_PATTERN = /^[a-z]+$/;

/**
 * The resume positions of one connect loop.
 *
 * Every data, alerts, errors and connectivity event's cursor is a position in
 * one region's cache, so one position is kept per region and each is sent
 * back as `<region>_cursor`. The region of a vehicle's cursors is the one its
 * latest `vehicle_metadata` on this connection names; a server that predates
 * that event instead names the `region` on each event, which is used until
 * metadata for the vehicle arrives. A cursor with neither is left out, as
 * there is no region to resume it in: that region's products are sent whole.
 *
 * A number stored by an earlier version of this library is sent back as
 * `cursor` until the first regional position replaces it: the server reads
 * `cursor` as its own region's, so the two kinds are never sent together.
 */
class StreamPositions {
  private regional = new Map<string, number>();
  private legacy: number | undefined;
  /** Metadata holds for one connection: a new connection sends it again, and
   *  may serve a vehicle from another region. */
  private regionByVin = new Map<string, string>();

  /** Starts from a stored cursor; entries that could not have come from
   *  `cursor()` (a region the query key cannot carry, a non-number) are left
   *  out, so that region's products are sent whole. */
  constructor(stored?: TeslemetryStreamCursor) {
    if (typeof stored === "number") {
      this.legacy = stored;
    } else if (stored) {
      for (const [region, cursor] of Object.entries(stored)) {
        if (REGION_PATTERN.test(region) && typeof cursor === "number") {
          this.regional.set(region, cursor);
        }
      }
    }
  }

  /** Forgets what the previous connection said about each vehicle. */
  newConnection(): void {
    this.regionByVin.clear();
  }

  /** Keeps a vehicle's region and the position an event carries. An event
   *  without a cursor (some omit it, and state, config, credits and energy
   *  events never have one) leaves every held position as it is. */
  record(event: SseEvent): void {
    if ("vehicle_metadata" in event && typeof event.vin === "string") {
      const region = event.vehicle_metadata?.region;
      if (typeof region === "string" && REGION_PATTERN.test(region)) {
        this.regionByVin.set(event.vin, region);
      } else {
        this.regionByVin.delete(event.vin);
      }
      return;
    }
    if (!("cursor" in event) || typeof event.cursor !== "number") return;
    const region =
      ("vin" in event && typeof event.vin === "string"
        ? this.regionByVin.get(event.vin)
        : undefined) ?? event.region;
    if (typeof region === "string" && REGION_PATTERN.test(region)) {
      this.regional.set(region, event.cursor);
      this.legacy = undefined;
    }
  }

  /** The cursor parameters for the next connection. */
  query(): Record<`${string}_cursor`, string> | { cursor: string } {
    if (this.legacy !== undefined) return { cursor: String(this.legacy) };
    const query: Record<`${string}_cursor`, string> = {};
    for (const region of REGIONS) query[`${region}_cursor`] = "0";
    for (const [region, cursor] of this.regional) {
      query[`${region}_cursor`] = String(cursor);
    }
    return query;
  }

  /** The held positions in the `cursor` option's shape, or `undefined` when
   *  none is held. A new object each call, so a stored copy never changes. */
  cursor(): TeslemetryStreamCursor | undefined {
    if (this.legacy !== undefined) return this.legacy;
    if (this.regional.size === 0) return undefined;
    return Object.fromEntries(this.regional);
  }
}

/**
 * Aborts one connection attempt once no bytes arrive for
 * SILENCE_TIMEOUT_SECONDS, counted from the request.
 *
 * It counts bytes on the response body rather than parsed SSE chunks, so a
 * large event that is still arriving over a slow link is not taken for silence.
 */
class SilenceWatchdog {
  private controller = new AbortController();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Set once silence has ended the attempt. Aborting makes the SSE client
   *  finish as if the server had closed the stream, so this is the only
   *  trace of the real reason. */
  public error: Error | undefined;

  /** @param parent The connect loop's signal, which also ends the attempt.
   *  Forwarded by hand because AbortSignal.any arrived in Node 18.17, and
   *  this package declares no minimum Node version. */
  constructor(private parent: AbortSignal) {
    if (parent.aborted) this.controller.abort();
    else parent.addEventListener("abort", this.onParentAbort, { once: true });
  }

  public get signal(): AbortSignal {
    return this.controller.signal;
  }

  /** Watches the request made through `fetchImpl` and its response body. */
  public wrap(fetchImpl: typeof fetch): typeof fetch {
    return async (...args: Parameters<typeof fetch>) => {
      this.restart();
      const response = await fetchImpl(...args);
      // The SSE client reads only the status of a failed response.
      if (!response.ok || !response.body) return response;
      this.restart();
      const reader = response.body.getReader();
      // Not a TransformStream: its cancel reaches the response some steps
      // later, after close() has already resolved.
      const body = new ReadableStream<Uint8Array>({
        pull: async (controller) => {
          const { done, value } = await reader.read();
          if (done) return controller.close();
          this.restart();
          controller.enqueue(value);
        },
        cancel: (reason) => reader.cancel(reason),
      });
      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    };
  }

  /** Ends the attempt for good. Aborting also releases a response nobody will
   *  read further, whose late bytes would otherwise start the timer again. */
  public stop(): void {
    clearTimeout(this.timer);
    this.parent.removeEventListener("abort", this.onParentAbort);
    this.controller.abort();
  }

  private onParentAbort = (): void => {
    clearTimeout(this.timer);
    this.controller.abort();
  };

  private restart(): void {
    clearTimeout(this.timer);
    if (this.controller.signal.aborted) return;
    this.timer = setTimeout(() => {
      this.error = new Error(
        `No data from the stream for ${SILENCE_TIMEOUT_SECONDS} seconds`,
      );
      this.controller.abort(this.error);
    }, SILENCE_TIMEOUT_SECONDS * 1000);
  }
}

export class TeslemetryStream extends EventEmitter {
  private root: Teslemetry;
  public active: boolean = false;
  public connected: boolean = false;
  private vin: string | undefined;
  public cache: Cache = {};
  public energyCache: EnergyCache = {};
  private cloudCache: boolean | undefined;
  private localCache: boolean | undefined;
  /** Comma-separated exact wire topic names, already expanded from any
   *  presets; `undefined` means legacy-all mode (the `topics` param is
   *  omitted entirely, never sent as an empty value). */
  private topicsParam: string | undefined;
  private resumeCursor: TeslemetryStreamCursor | undefined;
  /** The latest connect loop's positions, kept after it ends so `cursor`
   *  can still be read and stored once the stream is closed. */
  private positions: StreamPositions | undefined;
  public logger: Logger;
  public vehicles: Map<string, TeslemetryVehicleStream> = new Map();
  public energySites: Map<string, TeslemetryEnergySiteStream> = new Map();
  /** Ends the current connect loop: its in-flight SSE fetch and its reconnect
   *  backoff wait. Created fresh per connect(), so it also tells a loop that
   *  is still unwinding from the newer one. */
  private abortController: AbortController | undefined;
  private loopPromise: Promise<void> | undefined;

  // Constructor and basic setup
  constructor(root: Teslemetry, options?: TeslemetryStreamOptions) {
    super();
    this.root = root;
    this.vin = options?.vin;
    this.resumeCursor = options?.cursor;
    if (typeof options?.cache === "boolean") {
      this.cloudCache = options.cache;
      this.localCache = options.cache;
    } else {
      this.cloudCache = options?.cache?.cloud ?? true;
      this.localCache = options?.cache?.local ?? true;
    }
    this.logger = root.logger;
    if (options?.topics?.length) {
      this.topicsParam = expandSseTopics(options.topics).join(",");
    }
    if (this.localCache) {
      this.startLocalCache();
    }
  }

  public sendVehicleCache<K extends keyof TeslemetryStreamEventMap>(
    vin: string,
    event: K,
    listener: (data: any) => void,
  ) {
    if (this.cache) {
      const vehicleCache = this.cache[vin];
      if (!vehicleCache) return;
      if (event === "connectivity" && vehicleCache.connectivity) {
        for (const networkInterface in vehicleCache.connectivity) {
          const typedNetworkInterface =
            networkInterface as SseConnectivity["networkInterface"];
          const status = vehicleCache.connectivity[typedNetworkInterface];
          if (status !== undefined) {
            listener({
              createdAt: new Date().toISOString(),
              vin,
              networkInterface: typedNetworkInterface,
              status,
              isCache: true,
            } as any);
          }
        }
      } else if (event === "state" && vehicleCache.state) {
        listener({
          createdAt: new Date().toISOString(),
          vin,
          state: vehicleCache.state,
          isCache: true,
        } satisfies SseState);
      } else if (event === "data" && vehicleCache.data) {
        listener({
          createdAt: new Date().toISOString(),
          vin,
          data: vehicleCache.data,
          isCache: true,
        } satisfies SseData);
      } else if (event === "errors" && vehicleCache.errors) {
        listener({
          createdAt: new Date().toISOString(),
          vin,
          errors: vehicleCache.errors,
          isCache: true,
        } satisfies SseErrors);
      } else if (event === "alerts" && vehicleCache.alerts) {
        listener({
          createdAt: new Date().toISOString(),
          vin,
          alerts: vehicleCache.alerts,
          isCache: true,
        } satisfies SseAlerts);
      }
    }
  }

  public sendEnergyCache<K extends keyof TeslemetryStreamEventMap>(
    siteId: string,
    event: K,
    listener: (data: any) => void,
  ) {
    const siteCache = this.energyCache[siteId];
    if (!siteCache) return;
    if (event === "live_status" && siteCache.live_status) {
      listener({
        createdAt: new Date().toISOString(),
        site_id: siteId,
        live_status: siteCache.live_status,
        isCache: true,
      } satisfies SseLiveStatus);
    } else if (event === "site_info" && siteCache.site_info) {
      listener({
        createdAt: new Date().toISOString(),
        site_id: siteId,
        site_info: siteCache.site_info,
        isCache: true,
      } satisfies SseSiteInfo);
    } else if (
      event === "tariff_content_v2" &&
      siteCache.tariff_content_v2 !== undefined
    ) {
      listener({
        createdAt: new Date().toISOString(),
        site_id: siteId,
        tariff_content_v2: siteCache.tariff_content_v2,
        isCache: true,
      } satisfies SseTariffContentV2);
    } else if (event === "energy_totals" && siteCache.energy_totals) {
      listener({
        createdAt: new Date().toISOString(),
        id: siteId,
        date: siteCache.energy_totals.date,
        totals: siteCache.energy_totals.totals,
        isCache: true,
      } satisfies SseEnergyTotals);
    } else if (
      event === "wall_connector_totals" &&
      siteCache.wall_connector_totals
    ) {
      listener({
        createdAt: siteCache.wall_connector_totals.createdAt,
        id: siteId,
        date: siteCache.wall_connector_totals.date,
        totals: siteCache.wall_connector_totals.totals,
        isCache: true,
      } satisfies SseWallConnectorTotals);
    }
  }

  public on<K extends keyof TeslemetryStreamEventMap>(
    event: K,
    listener: (data: TeslemetryStreamEventMap[K]) => void,
  ): this {
    // Register before replaying cached events: EventEmitter's once()
    // implements itself via on(), wrapping the caller's listener in a
    // self-removing shim. Replaying into that shim before it is registered
    // makes its self-removal a no-op (nothing to remove yet), so it marks
    // itself fired but is then added anyway - a dead listener that never
    // fires again and never goes away. Registering first lets the shim
    // remove itself correctly when the replay invokes it.
    super.on(event, listener);
    for (const vin in this.cache) {
      this.sendVehicleCache(vin, event, listener);
    }
    for (const siteId in this.energyCache) {
      this.sendEnergyCache(siteId, event, listener);
    }
    return this;
  }

  /** Where the latest `connect()` has reached: the last `cursor` received for
   *  each event `region`, or a single number from a server that names no
   *  region. Store it to resume a later run with the `cursor` option instead
   *  of receiving the full snapshot again. `undefined` until a position is
   *  received or a stored one is given. */
  public get cursor(): TeslemetryStreamCursor | undefined {
    return this.positions?.cursor();
  }

  public getVehicle(vin: string): TeslemetryVehicleStream {
    if (!this.vehicles.has(vin)) {
      new TeslemetryVehicleStream(this.root, vin);
    }
    return this.vehicles.get(vin)!;
  }

  public getEnergySite(id: string): TeslemetryEnergySiteStream {
    if (!this.energySites.has(id)) {
      new TeslemetryEnergySiteStream(this.root, id);
    }
    return this.energySites.get(id)!;
  }

  public async connect(): Promise<void> {
    if (this.active) {
      return; // Already connected
    }

    this.active = true;
    this.abortController = new AbortController();
    this.loopPromise = this._connectLoop(this.abortController.signal);
  }

  private async _connectLoop(signal: AbortSignal) {
    let retries = 0;
    let authFailures = 0;
    // Scoped to this loop: a fresh connect() gets a full snapshot unless a
    // stored cursor was given, which is used once, and the vin and topics
    // never change within one.
    const positions = new StreamPositions(this.resumeCursor);
    this.positions = positions;
    this.resumeCursor = undefined;
    // Ends on this loop's own signal, never on `active`: after disconnect()
    // then connect() without awaiting, `active` belongs to the newer loop.
    while (!signal.aborted) {
      positions.newConnection();
      // The generated SSE client retries internally and never rethrows, so
      // limit it to a single attempt and capture its failure: every retry
      // then flows through this loop, which re-resolves auth (a refreshed
      // token is picked up on reconnect) and applies the policy below.
      let streamError: unknown;
      const watchdog = new SilenceWatchdog(signal);
      const query: SseQuery = {
        cache: this.cloudCache,
        // Always sent: our clients set API options explicitly, and this
        // stream carries every region's products on one connection.
        local: false,
        ...(this.topicsParam ? { topics: this.topicsParam } : {}),
        ...positions.query(),
      };
      try {
        const sse = await getSseById_({
          client: this.root.client,
          path: { id: this.vin || "" },
          query,
          // The public spec publishes this route as the literal path
          // `/sse/{id}?`, so the generated `url` ends in a `?` and the query
          // was sent as `/sse/??cache=...`: the server parsed the first key
          // as `?cache` and never saw `cache`. Options spread after the
          // generated `url`, which is not part of their type.
          ...({ url: "/sse/{id}" } as object),
          sseMaxRetryAttempts: 1,
          signal: watchdog.signal,
          fetch: watchdog.wrap(
            this.root.client.getConfig().fetch ?? globalThis.fetch,
          ),
          // Fires for every SSE chunk, including blank keep-alives that
          // never reach the iterator below: any traffic proves the connection
          // is up, so a later drop restarts the backoff from scratch. It is
          // also the first proof the server answered at all - getSseById_
          // only builds a lazy generator, the request is not sent until the
          // loop below starts reading - so "connect" is announced here (the
          // server opens every stream with a `retry:` chunk).
          onSseEvent: () => {
            retries = 0;
            if (this.connected || signal.aborted) return;
            this.logger.info(`Connected to stream`);
            this.connected = true;
            this.emit("connect");
          },
          onSseError: (error) => {
            streamError = error;
          },
        });

        if (sse.stream) {
          for await (const event of sse.stream) {
            if (signal.aborted) break;
            retries = 0;
            authFailures = 0;
            positions.record(event);
            this._dispatch(event);
          }
        }

        // The server ending the response without an error (it does so for
        // every open stream when it shuts down for a deploy) is a lost
        // connection like any other: report it and back off before retrying
        // rather than reconnecting in a tight loop.
        throw (
          watchdog.error ??
          streamError ??
          new Error("SSE stream ended by the server")
        );
      } catch (error) {
        watchdog.stop();
        if (signal.aborted) break;

        this.connected = false;
        this.emit("disconnect");

        retries++;
        const status = parseSseStatus(error);
        const isAuthError = status === 401 || status === 403;
        const finalError = isAuthError
          ? new TeslemetryStreamAuthError(
              error instanceof Error ? error.message : String(error),
              status,
            )
          : error;

        this.logger.error("SSE error:", finalError);
        this.emit("stream_error", { error: finalError, status, retries });
        // A listener may have closed this stream, and even connected again.
        if (signal.aborted) break;

        if (isAuthError) {
          authFailures++;
          if (authFailures >= 2) {
            this.logger.error(
              "Stream authentication failed twice in a row; stopping. Call connect() with valid credentials to resume.",
            );
            this.active = false;
            this.emit("auth_failure", finalError as TeslemetryStreamAuthError);
            break;
          }
          // Reconnect immediately: the next attempt re-resolves the auth
          // callback, giving a refreshed token exactly one retry before the
          // stream stops.
          continue;
        }

        const delay = Math.min(2 ** retries, MAX_BACKOFF_SECONDS) * 1000;
        this.logger.info(`Reconnecting in ${delay / 1000} seconds...`);

        await sleep(delay, signal);
      }
    }
    // A newer loop that is already connected owns `connected`, and announcing
    // this one's end after its "connect" would read as the newer one dropping.
    if (this.connected && this.abortController?.signal !== signal) return;
    this.connected = false;
    this.emit("disconnect");
  }

  public async disconnect(): Promise<void> {
    await this.close();
  }

  /** Aborts the in-flight fetch/reader and cancels any pending reconnect
   *  backoff wait immediately, then resolves once `_connectLoop` has fully
   *  exited - safe to await before reconnecting. */
  public async close(): Promise<void> {
    this.active = false;
    // Cleared here, not when the loop exits: a connect() made without awaiting
    // this call would otherwise take the old connection for its own.
    this.connected = false;
    this.logger.info(`Disconnecting from stream`);
    this.abortController?.abort();
    await this.loopPromise;
  }

  public parseCreatedAt(event: Exclude<SseEvent, SseProduct>): Date {
    const [main, ns] = event.createdAt.split(".");
    const date = new Date(main + "Z");
    return new Date(date.getTime() + parseInt((ns || "000").substring(0, 3)));
  }

  private _dispatch(event: SseEvent) {
    if ("state" in event) {
      this.emit("state", event);
    } else if ("data" in event) {
      this.emit("data", event);
    } else if ("errors" in event) {
      this.emit("errors", event);
    } else if ("alerts" in event) {
      this.emit("alerts", event);
    } else if ("networkInterface" in event) {
      this.emit("connectivity", event);
    } else if ("credits" in event) {
      this.emit("credits", event);
    } else if ("vehicle_data" in event) {
      this.emit("vehicle_data", event);
    } else if ("config" in event) {
      this.emit("config", event);
    } else if ("event" in event) {
      this.emit("product", event);
    } else if ("live_status" in event) {
      this.emit("live_status", event);
    } else if ("site_info" in event) {
      this.emit("site_info", event);
    } else if ("tariff_content_v2" in event) {
      this.emit("tariff_content_v2", event);
    } else if ("totals" in event) {
      if (isWallConnectorTotals(event.totals)) {
        this.emit("wall_connector_totals", event as SseWallConnectorTotals);
      } else {
        this.emit("energy_totals", event as SseEnergyTotals);
      }
    } else if ("vehicle_metadata" in event) {
      this.emit("vehicle_metadata", event);
    }
    this.emit("all", event);

    if ("site_id" in event) {
      const site = this.energySites.get(String(event.site_id));
      if (site) {
        if ("live_status" in event) {
          site.emit("live_status", event);
        } else if ("site_info" in event) {
          site.emit("site_info", event);
        } else if ("tariff_content_v2" in event) {
          site.emit("tariff_content_v2", event);
        }
      }
      return;
    }

    if ("totals" in event) {
      const site = this.energySites.get(String(event.id));
      if (site) {
        if (isWallConnectorTotals(event.totals)) {
          site.emit("wall_connector_totals", event as SseWallConnectorTotals);
        } else {
          site.emit("energy_totals", event as SseEnergyTotals);
        }
      }
      return;
    }

    // "credits" events are account-wide and carry no vin, so they never route to a vehicle.
    if (!("vin" in event) || !event.vin) return;

    const vehicle = this.vehicles.get(event.vin);
    if (vehicle) {
      if ("state" in event) {
        vehicle.emit("state", event);
      } else if ("data" in event) {
        vehicle.emit("data", event);
        // Emit each signal individually
        (Object.keys(event.data) as Signals[]).forEach((key) => {
          if (event.data[key] !== undefined)
            vehicle.data.emit(key, event.data[key]);
        });
      } else if ("errors" in event) {
        vehicle.emit("errors", event);
      } else if ("alerts" in event) {
        vehicle.emit("alerts", event);
      } else if ("networkInterface" in event) {
        vehicle.emit("connectivity", event);
      } else if ("vehicle_data" in event) {
        vehicle.emit("vehicle_data", event);
      } else if ("config" in event) {
        vehicle.emit("config", event);
      } else if ("vehicle_metadata" in event) {
        vehicle.emit("vehicle_metadata", event);
      }
    }
  }

  // Arrow-function fields, not methods: sendVehicleCache/sendEnergyCache
  // replay cached events by calling the listener as a bare function (not
  // through emit(), which binds `this` to the emitter itself), so an
  // unbound method reference would see `this` as undefined mid-replay.
  private cacheState = (event: SseState): void => {
    this.cache[event.vin] ??= {};
    this.cache[event.vin].state = event.state;
  };

  private cacheData = (event: SseData): void => {
    this.cache[event.vin] ??= { data: {} };
    this.cache[event.vin].data = {
      ...this.cache[event.vin].data,
      ...event.data,
    };
  };

  private cacheErrors = (event: SseErrors): void => {
    this.cache[event.vin] ??= {};
    this.cache[event.vin].errors = event.errors;
  };

  private cacheAlerts = (event: SseAlerts): void => {
    this.cache[event.vin] ??= {};
    this.cache[event.vin].alerts = event.alerts;
  };

  private cacheConnectivity = (event: SseConnectivity): void => {
    this.cache[event.vin] ??= {};
    this.cache[event.vin].connectivity ??= {};
    this.cache[event.vin].connectivity![event.networkInterface] = event.status;
  };

  private cacheLiveStatus = (event: SseLiveStatus): void => {
    const siteId = String(event.site_id);
    this.energyCache[siteId] ??= {};
    this.energyCache[siteId].live_status = event.live_status;
  };

  private cacheSiteInfo = (event: SseSiteInfo): void => {
    const siteId = String(event.site_id);
    this.energyCache[siteId] ??= {};
    this.energyCache[siteId].site_info = event.site_info;
  };

  private cacheTariffContentV2 = (event: SseTariffContentV2): void => {
    const siteId = String(event.site_id);
    this.energyCache[siteId] ??= {};
    this.energyCache[siteId].tariff_content_v2 = event.tariff_content_v2;
  };

  private cacheEnergyTotals = (event: SseEnergyTotals): void => {
    const siteId = String(event.id);
    this.energyCache[siteId] ??= {};
    this.energyCache[siteId].energy_totals = {
      totals: event.totals,
      date: event.date,
    };
  };

  private cacheWallConnectorTotals = (event: SseWallConnectorTotals): void => {
    const siteId = String(event.id);
    this.energyCache[siteId] ??= {};
    this.energyCache[siteId].wall_connector_totals = {
      totals: event.totals,
      date: event.date,
      createdAt: event.createdAt,
    };
  };

  public startLocalCache(): void {
    this.localCache = true;
    this.on("state", this.cacheState);
    this.on("data", this.cacheData);
    this.on("errors", this.cacheErrors);
    this.on("alerts", this.cacheAlerts);
    this.on("connectivity", this.cacheConnectivity);
    this.on("live_status", this.cacheLiveStatus);
    this.on("site_info", this.cacheSiteInfo);
    this.on("tariff_content_v2", this.cacheTariffContentV2);
    this.on("energy_totals", this.cacheEnergyTotals);
    this.on("wall_connector_totals", this.cacheWallConnectorTotals);
    this.logger.info(`Started local cache`);
  }

  public stopLocalCache(): void {
    this.localCache = false;
    this.off("state", this.cacheState);
    this.off("data", this.cacheData);
    this.off("errors", this.cacheErrors);
    this.off("alerts", this.cacheAlerts);
    this.off("connectivity", this.cacheConnectivity);
    this.off("live_status", this.cacheLiveStatus);
    this.off("site_info", this.cacheSiteInfo);
    this.off("tariff_content_v2", this.cacheTariffContentV2);
    this.off("energy_totals", this.cacheEnergyTotals);
    this.off("wall_connector_totals", this.cacheWallConnectorTotals);
    this.logger.info(`Stopped local cache`);
  }
}

/**
 * Extract the HTTP status from a failed SSE connection attempt. The generated
 * client throws a plain Error with the message "SSE failed: <status>
 * <statusText>" and generated code must not be hand-edited, so the status is
 * recovered from the message.
 */
function parseSseStatus(error: unknown): number | undefined {
  if (error instanceof Error) {
    const match = /^SSE failed: (\d{3})\b/.exec(error.message);
    if (match) return Number(match[1]);
  }
  return undefined;
}

/** Resolves after `ms`, or immediately if `signal` aborts first - the
 *  abort path also clears the pending timer so it never fires. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
