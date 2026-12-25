import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { Teslemetry } from "../src/Teslemetry.js";
import { TeslemetryStreamAuthError } from "../src/exceptions.js";
import { TeslemetryStream } from "../src/TeslemetryStream.js";
import type {
  TeslemetryStreamErrorEvent,
  TeslemetryStreamOptions,
} from "../src/TeslemetryStream.js";
import type { Logger } from "../src/logger.js";

const silentLogger: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

function makeTeslemetry(
  fetchImpl: (request: Request) => Promise<Response>,
  token: () => Promise<string> = async () => "token",
): Teslemetry {
  const teslemetry = new Teslemetry(token, {
    region: "na",
    logger: silentLogger,
  });
  teslemetry.client.setConfig({ fetch: fetchImpl as typeof fetch });
  return teslemetry;
}

function sseResponse(events: object[]): Response {
  const body = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

/** The silence timeout: three of the server's 10 second keep-alives. */
const SILENCE_MS = 30_000;

async function waitFor(
  condition: () => boolean,
  timeoutMs = 2000,
): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("Timed out waiting for condition");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("stops after a second consecutive 401 and emits auth_failure", async () => {
  let fetches = 0;
  const teslemetry = makeTeslemetry(async () => {
    fetches++;
    return new Response(null, { status: 401, statusText: "Unauthorized" });
  });

  const streamErrors: TeslemetryStreamErrorEvent[] = [];
  teslemetry.sse.on("stream_error", (event) => streamErrors.push(event));
  const authFailure = once(teslemetry.sse, "auth_failure");

  await teslemetry.sse.connect();
  const [error] = await authFailure;

  assert.ok(error instanceof TeslemetryStreamAuthError);
  assert.equal(error.status, 401);
  assert.equal(teslemetry.sse.active, false);
  assert.equal(teslemetry.sse.connected, false);
  assert.equal(fetches, 2);
  assert.equal(streamErrors.length, 2);
  assert.equal(streamErrors[0].status, 401);
  assert.ok(streamErrors[0].error instanceof TeslemetryStreamAuthError);

  // No further reconnect attempts once stopped
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(fetches, 2);
});

test("re-resolves the auth callback on every reconnect attempt", async () => {
  let currentToken = "stale";
  const authHeaders: (string | null)[] = [];
  const teslemetry = makeTeslemetry(
    async (request) => {
      authHeaders.push(request.headers.get("Authorization"));
      // Simulate the consumer refreshing its token after the first 401
      currentToken = "fresh";
      return new Response(null, { status: 401, statusText: "Unauthorized" });
    },
    async () => currentToken,
  );

  const authFailure = once(teslemetry.sse, "auth_failure");
  await teslemetry.sse.connect();
  await authFailure;

  // The retry must pick up the refreshed token, not reuse the first one
  assert.deepEqual(authHeaders, ["Bearer stale", "Bearer fresh"]);
});

test("non-auth failures keep retrying with backoff and never emit auth_failure", async () => {
  let fetches = 0;
  const teslemetry = makeTeslemetry(async () => {
    fetches++;
    if (fetches === 1) throw new TypeError("network down");
    return new Response(null, {
      status: 500,
      statusText: "Internal Server Error",
    });
  });

  const streamErrors: TeslemetryStreamErrorEvent[] = [];
  teslemetry.sse.on("stream_error", (event) => streamErrors.push(event));
  let authFailures = 0;
  teslemetry.sse.on("auth_failure", () => authFailures++);

  await teslemetry.sse.connect();

  // First failure is a thrown network error: no HTTP status
  await waitFor(() => streamErrors.length >= 1);
  assert.equal(streamErrors[0].status, undefined);
  assert.ok(streamErrors[0].error instanceof TypeError);
  assert.equal(streamErrors[0].retries, 1);

  // Second failure is a 500: status is parsed but it is not an auth failure,
  // so the stream stays active and keeps backing off
  await waitFor(() => streamErrors.length >= 2, 5000);
  assert.equal(streamErrors[1].status, 500);
  assert.equal(streamErrors[1].retries, 2);
  assert.equal(authFailures, 0);
  assert.equal(teslemetry.sse.active, true);

  teslemetry.sse.disconnect();
});

test("the 401 streak resets when genuine events arrive, not on connect", async () => {
  let fetches = 0;
  const teslemetry = makeTeslemetry(async () => {
    fetches++;
    if (fetches === 2) {
      return sseResponse([
        {
          createdAt: "2026-01-01T00:00:00.000Z",
          vin: "TESTVIN0000000000",
          state: "online",
        },
      ]);
    }
    return new Response(null, { status: 401, statusText: "Unauthorized" });
  });

  const states: string[] = [];
  teslemetry.sse.on("state", (event) => states.push(event.state));
  const authFailure = once(teslemetry.sse, "auth_failure");

  await teslemetry.sse.connect();
  await authFailure;

  // 401 (streak 1) -> data event (streak reset) -> 401 (streak 1) -> 401 (stop)
  assert.deepEqual(states, ["online"]);
  assert.equal(fetches, 4);
});

test("does not crash when nobody subscribes to error events", async () => {
  let fetches = 0;
  const teslemetry = makeTeslemetry(async () => {
    fetches++;
    return new Response(null, { status: 401, statusText: "Unauthorized" });
  });

  // No listeners at all: emitting a hypothetical "error" event would throw
  // ERR_UNHANDLED_ERROR and crash the process
  await teslemetry.sse.connect();
  await waitFor(() => teslemetry.sse.active === false);
  assert.equal(fetches, 2);
});

/** A never-closing SSE response, so the reader stays parked in `reader.read()`
 *  until something aborts it - lets tests observe close() cancelling a
 *  genuinely in-flight fetch/reader rather than one that already finished. */
function openSseResponse(
  event: object,
  onCancel?: () => void,
): Response {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`),
      );
    },
    cancel() {
      onCancel?.();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

test("close() aborts an in-flight fetch/reader", async () => {
  let capturedSignal: AbortSignal | undefined;
  let readerCancelled = false;
  const teslemetry = makeTeslemetry(async (request) => {
    capturedSignal = request.signal;
    return openSseResponse(
      {
        createdAt: "2026-01-01T00:00:00.000Z",
        vin: "TESTVIN0000000000",
        state: "online",
      },
      () => {
        readerCancelled = true;
      },
    );
  });

  const states: string[] = [];
  teslemetry.sse.on("state", (event) => states.push(event.state));

  await teslemetry.sse.connect();
  await waitFor(() => states.length >= 1);
  assert.equal(teslemetry.sse.connected, true);

  await teslemetry.sse.close();

  assert.equal(capturedSignal?.aborted, true);
  assert.equal(readerCancelled, true);
  assert.equal(teslemetry.sse.active, false);
  assert.equal(teslemetry.sse.connected, false);
});

test("close() during backoff cancels the pending reconnect timer immediately", async () => {
  let fetches = 0;
  const teslemetry = makeTeslemetry(async () => {
    fetches++;
    return new Response(null, {
      status: 500,
      statusText: "Internal Server Error",
    });
  });

  const streamErrors: TeslemetryStreamErrorEvent[] = [];
  teslemetry.sse.on("stream_error", (event) => streamErrors.push(event));

  await teslemetry.sse.connect();
  // First failure schedules a 2s backoff (2^1 seconds) before retrying
  await waitFor(() => streamErrors.length >= 1);
  const fetchesAtClose = fetches;

  const start = Date.now();
  await teslemetry.sse.close();
  const elapsed = Date.now() - start;

  // close() must not sit through the pending backoff wait
  assert.ok(elapsed < 500, `close() took ${elapsed}ms, expected < 500ms`);
  assert.equal(teslemetry.sse.active, false);

  // Give the (now-cancelled) 2s timer a chance to have fired if it wasn't
  // actually cancelled
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(fetches, fetchesAtClose);
});

test("connect() after close() reinitializes the stream", async () => {
  let fetches = 0;
  const cancels: boolean[] = [];
  const teslemetry = makeTeslemetry(async () => {
    fetches++;
    const vin = "TESTVIN0000000000";
    return openSseResponse(
      {
        createdAt: "2026-01-01T00:00:00.000Z",
        vin,
        state: fetches === 1 ? "online" : "asleep",
      },
      () => cancels.push(true),
    );
  });

  const states: string[] = [];
  teslemetry.sse.on("state", (event) => states.push(event.state));

  await teslemetry.sse.connect();
  await waitFor(() => states.length >= 1);
  await teslemetry.sse.close();
  assert.equal(teslemetry.sse.active, false);
  assert.equal(fetches, 1);

  await teslemetry.sse.connect();
  await waitFor(() => states.length >= 2);
  assert.equal(teslemetry.sse.active, true);
  assert.deepEqual(states, ["online", "asleep"]);
  assert.equal(fetches, 2);

  await teslemetry.sse.close();
});

test("any SSE traffic, even a keep-alive, resets the backoff before a later reset", async () => {
  let fetches = 0;
  const teslemetry = makeTeslemetry(async () => {
    fetches++;
    if (fetches <= 2) throw new TypeError("network down");
    if (fetches === 3) {
      // Connects, receives only a blank keep-alive, then the socket is reset
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(":\n\n"));
        },
        async pull(controller) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          controller.error(new TypeError("ECONNRESET"));
        },
      });
      return new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    }
    return new Response(null, { status: 500 });
  });

  const streamErrors: TeslemetryStreamErrorEvent[] = [];
  teslemetry.sse.on("stream_error", (event) => streamErrors.push(event));

  await teslemetry.sse.connect();
  await waitFor(() => streamErrors.length >= 3, 10000);

  assert.equal(streamErrors[1].retries, 2);
  // Without the reset this would be 3 (an 8 second wait)
  assert.equal(streamErrors[2].retries, 1);

  await teslemetry.sse.disconnect();
});

test("a clean end of the stream is a disconnect that backs off before reconnecting", async () => {
  let fetches = 0;
  // What the server does while shutting down: 200, the opening `retry:`
  // chunk, then a clean end of the response
  const teslemetry = makeTeslemetry(async () => {
    fetches++;
    return new Response("retry: 1000\n\n", {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });
  });

  const events: string[] = [];
  const streamErrors: TeslemetryStreamErrorEvent[] = [];
  teslemetry.sse.on("connect", () => events.push("connect"));
  teslemetry.sse.on("disconnect", () => events.push("disconnect"));
  teslemetry.sse.on("stream_error", (event) => {
    events.push("stream_error");
    streamErrors.push(event);
  });

  await teslemetry.sse.connect();
  await waitFor(() => streamErrors.length >= 1);

  assert.deepEqual(events, ["connect", "disconnect", "stream_error"]);
  assert.equal(streamErrors[0].retries, 1);
  assert.equal(streamErrors[0].status, undefined);
  assert.equal(teslemetry.sse.connected, false);
  assert.equal(teslemetry.sse.active, true);

  // The base backoff is 2s: no tight reconnect loop in the meantime
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(fetches, 1);

  await teslemetry.sse.close();
});

test("connect is emitted on the first chunk, not before the server answers", async () => {
  let fetches = 0;
  let answer: (response: Response) => void = () => {};
  const teslemetry = makeTeslemetry(async () => {
    fetches++;
    if (fetches === 1) {
      return new Response(null, { status: 500 });
    }
    return new Promise<Response>((resolve) => {
      answer = resolve;
    });
  });

  let connects = 0;
  teslemetry.sse.on("connect", () => connects++);
  const streamErrors: TeslemetryStreamErrorEvent[] = [];
  teslemetry.sse.on("stream_error", (event) => streamErrors.push(event));

  await teslemetry.sse.connect();

  // A rejected attempt never announces a connection
  await waitFor(() => streamErrors.length >= 1);
  assert.equal(connects, 0);
  assert.equal(teslemetry.sse.connected, false);

  // Nor does a request that is still waiting for its response
  await waitFor(() => fetches >= 2, 5000);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(connects, 0);
  assert.equal(teslemetry.sse.connected, false);

  answer(
    openSseResponse({
      createdAt: "2026-01-01T00:00:00.000Z",
      vin: "TESTVIN0000000000",
      state: "online",
    }),
  );
  await waitFor(() => connects >= 1);
  assert.equal(connects, 1);
  assert.equal(teslemetry.sse.connected, true);

  await teslemetry.sse.close();
});

test("the reconnect backoff is capped at 60 seconds", async () => {
  const teslemetry = makeTeslemetry(
    async () => new Response(null, { status: 500 }),
  );
  const streamErrors: TeslemetryStreamErrorEvent[] = [];
  teslemetry.sse.on("stream_error", (event) => streamErrors.push(event));

  // Record each backoff wait and let it elapse at once, so the whole ramp
  // runs in milliseconds; shorter timers (this file's own polling) and the
  // silence timeout pass through untouched.
  const realSetTimeout = globalThis.setTimeout;
  const waits: number[] = [];
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    if (ms !== undefined && ms >= 1000 && ms !== SILENCE_MS) {
      waits.push(ms);
      return realSetTimeout(fn, 0);
    }
    return realSetTimeout(fn, ms);
  }) as typeof setTimeout;

  try {
    await teslemetry.sse.connect();
    await waitFor(() => streamErrors.length >= 8);
    await teslemetry.sse.close();
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }

  assert.deepEqual(
    waits.slice(0, 7),
    [2000, 4000, 8000, 16000, 32000, 60000, 60000],
  );
});

/** Opens a stream with the given options and returns the first request URL. */
async function streamRequestUrl(
  stream?: TeslemetryStreamOptions,
): Promise<URL> {
  let url: URL | undefined;
  const teslemetry = makeTeslemetry(async (request) => {
    url ??= new URL(request.url);
    // Held open until disconnect() aborts it, so the loop never reconnects
    return openSseResponse({
      createdAt: "2026-01-01T00:00:00.000Z",
      vin: "TESTVIN0000000000",
      state: "online",
    });
  });
  const sse = new TeslemetryStream(teslemetry, stream);

  await sse.connect();
  await waitFor(() => url !== undefined);
  await sse.disconnect();
  return url!;
}

test("the stream URL carries a well-formed cache query: true when unset", async () => {
  const url = await streamRequestUrl();

  assert.equal(url.pathname, "/sse/");
  assert.ok(!url.search.startsWith("??"), url.search);
  assert.equal(url.searchParams.get("cache"), "true");
  assert.equal(url.searchParams.has("?cache"), false);
});

test("the stream URL carries cache=true when cache is true", async () => {
  const url = await streamRequestUrl({ cache: true });

  assert.equal(url.searchParams.get("cache"), "true");
  assert.equal(url.searchParams.has("?cache"), false);
});

test("the stream URL carries cache=false when cache is false", async () => {
  const url = await streamRequestUrl({ cache: false });

  assert.equal(url.searchParams.get("cache"), "false");
  assert.equal(url.searchParams.has("?cache"), false);
});

test("cache.cloud alone decides the cache query, and a vin goes in the path", async () => {
  const url = await streamRequestUrl({
    vin: "5YJ3E1EA0KF000000",
    cache: { cloud: false, local: true },
    topics: ["state"],
  });

  assert.equal(url.pathname, "/sse/5YJ3E1EA0KF000000");
  assert.equal(url.searchParams.get("cache"), "false");
  assert.equal(url.searchParams.get("topics"), "state");
});

/** Runs `body` with every backoff wait (>= 1s) elapsing at once; the silence
 *  timeout keeps its real length. */
async function withInstantBackoff(body: () => Promise<void>): Promise<void> {
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((fn: () => void, ms?: number) =>
    realSetTimeout(
      fn,
      ms !== undefined && ms >= 1000 && ms !== SILENCE_MS ? 0 : ms,
    )) as typeof setTimeout;
  try {
    await body();
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
}

const VIN = "TESTVIN0000000000";
const EU_VIN = "TESTVIN0000000001";
const createdAt = "2026-01-01T00:00:00.000Z";

/** Streams each list of events on its own connection, each ending cleanly so
 *  the loop reconnects, then holds one more connection open; returns every
 *  request URL. */
async function connectionUrls(connections: object[][]): Promise<URL[]> {
  const urls: URL[] = [];
  const teslemetry = makeTeslemetry(async (request) => {
    urls.push(new URL(request.url));
    const events = connections[urls.length - 1];
    if (events) return sseResponse(events);
    return openSseResponse({ createdAt, vin: VIN, state: "online" });
  });

  await withInstantBackoff(async () => {
    await teslemetry.sse.connect();
    await waitFor(() => urls.length > connections.length);
    await teslemetry.sse.close();
  });
  return urls;
}

/** Streams `first` on the first connection and, once it ends, holds a second
 *  connection open; returns both request URLs. */
async function reconnectUrls(first: object[]): Promise<URL[]> {
  return connectionUrls([first]);
}

/** The `vehicle_metadata` event naming a vehicle's region (PLAT-172 design). */
function metadata(vin: string, region: string): object {
  return { vehicle_metadata: { region }, vin, createdAt };
}

/** The cursor parameters of a request, by name. */
function cursorParams(url: URL): Record<string, string> {
  return Object.fromEntries(
    [...url.searchParams].filter(([key]) => key === "cursor" || key.endsWith("_cursor")),
  );
}

// Every connect sets cache and local explicitly, and a first connect opts in
// to regional cursors with no position for either region.
test("a first connect sends cache, local=false and a zero cursor for each region", async () => {
  const url = await streamRequestUrl();

  assert.equal(url.searchParams.get("cache"), "true");
  assert.equal(url.searchParams.get("local"), "false");
  assert.deepEqual(cursorParams(url), { na_cursor: "0", eu_cursor: "0" });
});

// Each event's cursor is a position in its own region's cache, so a
// reconnect sends the last one of each region back as <region>_cursor.
test("a reconnect sends the last cursor of each region as its regional cursor", async () => {
  const urls = await reconnectUrls([
    { createdAt, vin: VIN, data: { Soc: 81 }, cursor: 120, region: "na" },
    { createdAt, vin: EU_VIN, data: { Soc: 42 }, cursor: 9001, region: "eu" },
    { createdAt, vin: VIN, alerts: [], cursor: 125, region: "na" },
    // Events without a cursor leave both positions alone.
    { createdAt, vin: EU_VIN, state: "online", region: "eu" },
    { createdAt, vin: VIN, config: { fields: {} }, region: "na" },
    { createdAt, credits: 100, region: "na" },
    { createdAt, vin: EU_VIN, networkInterface: "wifi", status: "connected", region: "eu" },
  ]);

  assert.deepEqual(cursorParams(urls[1]), { na_cursor: "125", eu_cursor: "9001" });
  assert.equal(urls[1].searchParams.get("local"), "false");
});

test("a reconnect sends a zero cursor for a region that gave no position", async () => {
  const urls = await reconnectUrls([
    { createdAt, vin: VIN, data: { Soc: 81 }, cursor: 120, region: "na" },
    { createdAt, vin: EU_VIN, state: "online", region: "eu" },
  ]);

  assert.deepEqual(cursorParams(urls[1]), { na_cursor: "120", eu_cursor: "0" });
});

// The server's schema says to accept region values beyond na and eu.
test("a region other than na and eu is sent back as its own regional cursor", async () => {
  const urls = await reconnectUrls([
    { createdAt, vin: VIN, data: { Soc: 81 }, cursor: 120, region: "na" },
    { createdAt, vin: VIN, data: { Soc: 80 }, cursor: 77, region: "ap" },
    // Not a lower-case name, so it cannot become a query key.
    { createdAt, vin: VIN, data: { Soc: 79 }, cursor: 5, region: "AP-1" },
  ]);

  assert.deepEqual(cursorParams(urls[1]), {
    na_cursor: "120",
    eu_cursor: "0",
    ap_cursor: "77",
  });
});

// PLAT-172 design: a vehicle's cursors count in the region its
// vehicle_metadata names, and events carry no region of their own.
test("a cursor is filed under the region its vehicle's metadata names", async () => {
  const urls = await reconnectUrls([
    metadata(VIN, "na"),
    metadata(EU_VIN, "eu"),
    { createdAt, vin: VIN, data: { Soc: 81 }, cursor: 120 },
    { createdAt, vin: EU_VIN, data: { Soc: 42 }, cursor: 9001 },
    { createdAt, vin: VIN, alerts: [], cursor: 125 },
    { createdAt, vin: EU_VIN, errors: [], cursor: 9002 },
  ]);

  assert.deepEqual(cursorParams(urls[1]), { na_cursor: "125", eu_cursor: "9002" });
});

// PLAT-172 design: metadata outranks the event's own region, which is read
// only while no metadata has come for the vehicle (today's server).
test("metadata outranks an event's region, which applies only to a vehicle without metadata", async () => {
  const urls = await reconnectUrls([
    metadata(VIN, "eu"),
    { createdAt, vin: VIN, data: { Soc: 81 }, cursor: 300, region: "na" },
    { createdAt, vin: EU_VIN, data: { Soc: 42 }, cursor: 40, region: "na" },
  ]);

  assert.deepEqual(cursorParams(urls[1]), { na_cursor: "40", eu_cursor: "300" });
});

// Captain's pick on PLAT-172: the server sends the metadata again when a
// vehicle's cursor region changes mid-stream, and the later one replaces it.
test("a later metadata for a vehicle replaces the earlier one", async () => {
  const urls = await reconnectUrls([
    metadata(VIN, "na"),
    { createdAt, vin: VIN, data: { Soc: 81 }, cursor: 120 },
    metadata(VIN, "eu"),
    { createdAt, vin: VIN, data: { Soc: 80 }, cursor: 15 },
  ]);

  assert.deepEqual(cursorParams(urls[1]), { na_cursor: "120", eu_cursor: "15" });
});

// PLAT-172 design: the vin-to-region map is per connection, and a cursor with
// neither metadata nor a region is ignored.
test("metadata lasts one connection, and a cursor with no region is ignored", async () => {
  const urls = await connectionUrls([
    [metadata(VIN, "eu"), { createdAt, vin: VIN, data: { Soc: 81 }, cursor: 300 }],
    // No metadata on this connection: the first one's no longer applies.
    [{ createdAt, vin: VIN, data: { Soc: 80 }, cursor: 999 }],
  ]);

  assert.deepEqual(cursorParams(urls[1]), { na_cursor: "0", eu_cursor: "300" });
  assert.deepEqual(cursorParams(urls[2]), { na_cursor: "0", eu_cursor: "300" });
});

test("a cursor from a server that names no region is ignored", async () => {
  const urls = await reconnectUrls([
    { createdAt, vin: VIN, data: { BatteryLevel: 80 }, cursor: 4 },
    { createdAt, vin: VIN, alerts: [], cursor: 7 },
  ]);

  assert.deepEqual(cursorParams(urls[1]), { na_cursor: "0", eu_cursor: "0" });
});

// Brief for PLAT-172's TypeScript part: emit vehicle_metadata as its own event.
test("vehicle_metadata reaches its own listeners on the stream and the vehicle", async () => {
  const teslemetry = makeTeslemetry(async () => openSseResponse(metadata(VIN, "eu")));
  const onStream: unknown[] = [];
  const onAll: unknown[] = [];
  const onVehicle: unknown[] = [];
  const onData: unknown[] = [];
  teslemetry.sse.on("vehicle_metadata", (event) => onStream.push(event));
  teslemetry.sse.on("all", (event) => onAll.push(event));
  teslemetry.sse.on("data", (event) => onData.push(event));
  teslemetry.sse.getVehicle(VIN).on("vehicle_metadata", (event) => onVehicle.push(event));

  await teslemetry.sse.connect();
  await waitFor(() => onAll.length >= 1);
  await teslemetry.sse.close();

  const expected = { vehicle_metadata: { region: "eu" }, vin: VIN, createdAt };
  assert.deepEqual(onStream, [expected]);
  assert.deepEqual(onVehicle, [expected]);
  assert.deepEqual(onAll, [expected]);
  assert.deepEqual(onData, []);
});

test("connect() after close() starts again with no position", async () => {
  const urls: URL[] = [];
  const teslemetry = makeTeslemetry(async (request) => {
    urls.push(new URL(request.url));
    return openSseResponse({
      createdAt,
      vin: VIN,
      data: { Soc: 81 },
      cursor: 3,
      region: "na",
    });
  });

  const data: number[] = [];
  teslemetry.sse.on("data", (event) => data.push(event.cursor!));

  await teslemetry.sse.connect();
  await waitFor(() => data.length >= 1);
  await teslemetry.sse.close();
  await teslemetry.sse.connect();
  await waitFor(() => urls.length >= 2);
  await teslemetry.sse.close();

  assert.deepEqual(cursorParams(urls[1]), { na_cursor: "0", eu_cursor: "0" });
});

// A business stores `sse.cursor` and passes it back as the `cursor` option, so
// the per-region positions must round-trip through both.
test("a stored per-region cursor resumes the first connect only, and sse.cursor gives each region's position", async () => {
  const urls: URL[] = [];
  const teslemetry = makeTeslemetry(async (request) => {
    urls.push(new URL(request.url));
    return openSseResponse({
      createdAt,
      vin: VIN,
      data: { Soc: 81 },
      cursor: 50,
      region: "na",
    });
  });
  const sse = new TeslemetryStream(teslemetry, {
    vin: VIN,
    cursor: { na: 42, eu: 7 },
  });

  await sse.connect();
  await waitFor(() => (sse.cursor as { na?: number } | undefined)?.na === 50);
  await sse.close();
  // Read after close, as a business storing it at shutdown would.
  const stored = sse.cursor;
  await sse.connect();
  await waitFor(() => urls.length >= 2);
  await sse.close();

  assert.equal(urls[0].pathname, `/sse/${VIN}`);
  assert.deepEqual(cursorParams(urls[0]), { na_cursor: "42", eu_cursor: "7" });
  assert.deepEqual(stored, { na: 50, eu: 7 });
  assert.deepEqual(cursorParams(urls[1]), { na_cursor: "0", eu_cursor: "0" });
});

// A cursor stored by an earlier version of this library is a single number.
// PLAT-172 design: a cursor with no region (no metadata, no event region) is
// ignored, so it never replaces the stored number.
test("a stored number is sent as cursor, and a cursor with no region leaves it", async () => {
  const urls: URL[] = [];
  const teslemetry = makeTeslemetry(async (request) => {
    urls.push(new URL(request.url));
    if (urls.length === 1) {
      return sseResponse([{ createdAt, vin: VIN, data: { Soc: 81 }, cursor: 50 }]);
    }
    return openSseResponse({ createdAt, vin: VIN, state: "online" });
  });
  const sse = new TeslemetryStream(teslemetry, { vin: VIN, cursor: 42 });

  await withInstantBackoff(async () => {
    await sse.connect();
    await waitFor(() => urls.length >= 2);
    await sse.close();
  });

  assert.deepEqual(cursorParams(urls[0]), { cursor: "42" });
  assert.deepEqual(cursorParams(urls[1]), { cursor: "42" });
  assert.equal(sse.cursor, 42);
});

test("a regional position replaces a stored number", async () => {
  const urls: URL[] = [];
  const teslemetry = makeTeslemetry(async (request) => {
    urls.push(new URL(request.url));
    if (urls.length === 1) {
      return sseResponse([
        metadata(VIN, "eu"),
        { createdAt, vin: VIN, data: { Soc: 81 }, cursor: 60 },
      ]);
    }
    return openSseResponse({ createdAt, vin: VIN, state: "online" });
  });
  const sse = new TeslemetryStream(teslemetry, { vin: VIN, cursor: 42 });

  await withInstantBackoff(async () => {
    await sse.connect();
    await waitFor(() => urls.length >= 2);
    await sse.close();
  });

  assert.deepEqual(cursorParams(urls[1]), { na_cursor: "0", eu_cursor: "60" });
  assert.deepEqual(sse.cursor, { eu: 60 });
});

/** Lets every pending promise and stream callback run while timers are mocked. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
}

// With no bytes for 30 seconds, keep-alives included, the stream reconnects
// through the normal backoff and keeps its cursors. The server opens with
// `retry: 1000` and writes a blank line every 10 seconds.
test("a connection silent for 30 seconds reconnects from its last cursor; keep-alives hold it", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const urls: URL[] = [];
    let server!: ReadableStreamDefaultController<Uint8Array>;
    const send = (text: string) => server.enqueue(new TextEncoder().encode(text));
    const teslemetry = makeTeslemetry(async (request) => {
      urls.push(new URL(request.url));
      return new Response(
        new ReadableStream<Uint8Array>({ start: (controller) => void (server = controller) }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    });
    const events: string[] = [];
    teslemetry.sse.on("connect", () => events.push("connect"));
    teslemetry.sse.on("disconnect", () => events.push("disconnect"));
    teslemetry.sse.on("stream_error", ({ retries }) => events.push(`stream_error ${retries}`));

    await teslemetry.sse.connect();
    await settle();
    send("retry: 1000\n\n");
    const event = { createdAt, vin: VIN, data: { Soc: 81 }, cursor: 120, region: "na" };
    send(`data: ${JSON.stringify(event)}\n\n`);
    await settle();
    for (let keepAlive = 0; keepAlive < 6; keepAlive++) {
      mock.timers.tick(10_000);
      send("\n\n");
      await settle();
    }
    mock.timers.tick(SILENCE_MS - 1);
    await settle();
    assert.deepEqual(events, ["connect"]);

    mock.timers.tick(1);
    await settle();
    assert.deepEqual(events, ["connect", "disconnect", "stream_error 1"]);
    assert.equal(teslemetry.sse.connected, false);

    mock.timers.tick(1999);
    await settle();
    assert.equal(urls.length, 1);
    mock.timers.tick(1);
    await settle();
    assert.equal(urls.length, 2);
    assert.deepEqual(cursorParams(urls[1]), { na_cursor: "120", eu_cursor: "0" });

    await teslemetry.sse.close();
  } finally {
    mock.timers.reset();
  }
});

// The network can also drop between the request and its answer.
test("a request the server never answers is abandoned after 30 seconds", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let fetches = 0;
    const teslemetry = makeTeslemetry((request) => {
      fetches++;
      return new Promise((_, reject) => {
        request.signal.addEventListener("abort", () => reject(request.signal.reason));
      });
    });
    let streamErrors = 0;
    teslemetry.sse.on("stream_error", () => streamErrors++);

    await teslemetry.sse.connect();
    await settle();
    mock.timers.tick(SILENCE_MS);
    await settle();
    assert.equal(streamErrors, 1);
    mock.timers.tick(2000);
    await settle();
    assert.equal(fetches, 2);

    await teslemetry.sse.close();
  } finally {
    mock.timers.reset();
  }
});

// disconnect() without await then connect() neither spins nor touches the newer
// loop. A spinning loop never yields, so it would hang the run; the listener
// throws to end it as a failure instead.
test("connect() right after an unawaited disconnect() replaces the old connection", async () => {
  let fetches = 0;
  const teslemetry = makeTeslemetry(async () => {
    fetches++;
    return openSseResponse({ createdAt, vin: VIN, state: "online" });
  });
  const events: string[] = [];
  teslemetry.sse.on("connect", () => events.push("connect"));
  teslemetry.sse.on("disconnect", () => {
    events.push("disconnect");
    if (events.length > 100) throw new Error("the old connect loop is spinning");
  });

  await teslemetry.sse.connect();
  await waitFor(() => events.length >= 1);
  void teslemetry.sse.disconnect();
  await teslemetry.sse.connect();
  await waitFor(() => fetches >= 2);
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.equal(fetches, 2);
  assert.equal(teslemetry.sse.active, true);
  assert.equal(teslemetry.sse.connected, true);
  assert.deepEqual(events, ["connect", "disconnect", "connect"]);

  await teslemetry.sse.disconnect();
  assert.equal(teslemetry.sse.connected, false);
});
