// Uploads the app in src/ to Make through Make's own API, writing only what
// differs. It never deletes anything: Make does not allow that once the app is
// public. Needs MAKE_API_KEY and MAKE_ZONE.

import { readFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { app } from "../src/app.js";
import type { Module } from "../src/types.js";

const { MAKE_API_KEY: key, MAKE_ZONE: zone } = process.env;
if (!key || !zone || !/^[a-z0-9]+\.make\.com$/.test(zone)) {
  throw new Error("Set MAKE_API_KEY, and MAKE_ZONE to the account's Make host, such as eu1.make.com");
}

const SDK = `https://${zone}/api/v2/sdk/apps`;
const APP = `${SDK}/${app.name}/${app.version}`;
const TYPE_ID = { action: 4, instant_trigger: 10, universal: 12 } satisfies Record<Module["type"], number>;

let writes = 0;

type Body = string | Uint8Array<ArrayBuffer>;

async function send(method: string, url: string, body?: Body, type = "application/json", tries = 0): Promise<Response> {
  const response = await fetch(url, {
    method,
    body,
    headers: { Authorization: `Token ${key}`, ...(body === undefined ? {} : { "Content-Type": type }) },
  });
  // The whole app takes more calls than Make allows in a minute.
  if (response.status === 429 && tries < 5) {
    console.log("Waiting a minute for Make's rate limit");
    await setTimeout(60_000);
    return send(method, url, body, type, tries + 1);
  }
  return response;
}

async function call(method: string, url: string, body?: Body, type?: string): Promise<string> {
  const response = await send(method, url, body, type);
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${url} answered ${response.status}: ${text}`);
  return text;
}

async function write(method: string, url: string, body: Body, type?: string) {
  const answer = await call(method, url, body, type);
  writes += 1;
  console.log(`${method} ${url.slice(SDK.length)}`);
  return answer;
}

const read = async (url: string) => JSON.parse(await call("GET", url));

const parse = (text: string) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** Writes each section of a component that Make holds in another version. */
async function sections(url: string, wanted: Record<string, object>) {
  for (const [name, section] of Object.entries(wanted)) {
    const held = parse(await call("GET", `${url}/${name}`));
    // Through JSON, so a property that is undefined here equals one Make does not hold.
    if (isDeepStrictEqual(held, JSON.parse(JSON.stringify(section)))) continue;
    await write("PUT", `${url}/${name}`, JSON.stringify(section, null, 2), "application/jsonc");
  }
}

type Component = { name: string; label: string; [property: string]: unknown };

/** Creates a component or corrects its properties. `fixed` are the ones Make takes only at creation. */
async function component(
  list: string,
  url: (name: string) => string,
  held: Component | undefined,
  wanted: Record<string, unknown>,
  fixed: Record<string, unknown>,
): Promise<Component | undefined> {
  if (!held) return Object.values(parse(await write("POST", list, JSON.stringify({ ...wanted, ...fixed }))) ?? {})[0] as Component;
  // Make's lists leave out some properties, such as the connection of an RPC.
  const whole = Object.keys(wanted).every((property) => property in held)
    ? held
    : (Object.values(await read(url(held.name)))[0] as Component);
  if (Object.entries(wanted).some(([property, value]) => whole[property] !== value)) {
    await write("PATCH", url(held.name), JSON.stringify(wanted));
  }
  return held;
}

/** Make names a connection or webhook itself, so those are found by their label. */
async function labelled(kind: "connection" | "webhook", label: string, type: string): Promise<string> {
  const list = `${SDK}/${app.name}/${kind}s`;
  const all: Component[] = Object.values(await read(list))[0] as Component[];
  const held = all.find((one) => one.label === label);
  const made = await component(list, (name) => `${SDK}/${kind}s/${name}`, held, { label }, { type });
  if (!made?.name) throw new Error(`Make did not name the new ${kind} ${label}`);
  return made.name;
}

const { name } = app;
const { apps } = (await read(SDK)) as { apps: Component[] };
if (!apps.some((one) => one.name === name && one.version === app.version)) throw new Error(`The account has no app ${name}`);

await sections(APP, { base: app.base });

const connection = await labelled("connection", app.connection.label, "oauth");
await sections(`${SDK}/connections/${connection}`, {
  api: app.connection.api,
  parameters: app.connection.parameters,
});

const heldRpcs: Component[] = (await read(`${APP}/rpcs`)).appRpcs ?? [];
for (const [rpcName, rpc] of Object.entries(app.rpcs)) {
  const url = `${APP}/rpcs/${rpcName}`;
  const held = heldRpcs.find((one) => one.name === rpcName);
  await component(`${APP}/rpcs`, () => url, held, { label: rpc.label, connection }, { name: rpcName });
  await sections(url, { api: rpc.api, parameters: rpc.parameters });
}

const webhookNames: Record<string, string> = {};
for (const [webhookKey, webhook] of Object.entries(app.webhooks)) {
  const webhookName = await labelled("webhook", webhook.label, "web");
  webhookNames[webhookKey] = webhookName;
  const url = `${SDK}/webhooks/${webhookName}`;
  const { appWebhook } = (await read(url)) as { appWebhook: Component };
  if (appWebhook.connection !== connection) await write("PATCH", url, JSON.stringify({ label: webhook.label, connection }));
  await sections(url, {
    api: webhook.api,
    parameters: webhook.parameters,
    attach: webhook.attach,
    detach: webhook.detach,
  });
}

const heldModules: Component[] = (await read(`${APP}/modules`)).appModules ?? [];
for (const [moduleName, module] of Object.entries(app.modules)) {
  const url = `${APP}/modules/${moduleName}`;
  const held = heldModules.find((one) => one.name === moduleName);
  await component(
    `${APP}/modules`,
    () => url,
    held,
    {
      label: module.label,
      description: module.description,
      typeId: TYPE_ID[module.type],
      connection,
      ...(module.webhook ? { webhook: webhookNames[module.webhook] } : {}),
      ...(module.crud ? { crud: module.crud } : {}),
    },
    { name: moduleName, moduleInitMode: "blank", ...(module.type === "universal" ? { subtype: "Universal" } : {}) },
  );
  await sections(url, {
    api: module.api,
    parameters: module.parameters,
    expect: module.expect,
    interface: module.interface,
    samples: module.samples,
  });
}

await sections(APP, { groups: app.groups });

const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
if ((await call("GET", `${APP}/readme`)) !== readme) await write("PUT", `${APP}/readme`, readme, "text/markdown");

// Make redraws the logo, so what it holds never equals the file: send it only when there is none.
const icon = await send("GET", `${APP}/icon/512`);
if (icon.status === 404) {
  const logo = await readFile(new URL("../logo.png", import.meta.url));
  await write("PUT", `${APP}/icon`, new Uint8Array(logo), "image/png");
} else if (!icon.ok) {
  throw new Error(`GET ${icon.url} answered ${icon.status}: ${await icon.text()}`);
}

const extra = heldModules.filter((one) => !(one.name in app.modules)).map((one) => one.name);
if (extra.length) console.log(`Left alone on Make, not in src/: ${extra.join(", ")}`);
console.log(writes ? `Made ${writes} changes on Make` : "Make already holds this version");
