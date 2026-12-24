import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

// Runs a node's editor file on Node-RED's own editor scripts, so
// jQuery and typedInput are the real ones. jsdom has no type declarations.
const load = createRequire(import.meta.url);
const { JSDOM } = load("jsdom");
const fromNodeRed = createRequire(load.resolve("node-red/package.json"));
const fromEditorApi = createRequire(fromNodeRed.resolve("@node-red/editor-api"));
const editorClient = dirname(fromEditorApi.resolve("@node-red/editor-client/package.json"));
const editorScripts = ["vendor/vendor.js", "red/red.js"].map((file) =>
  readFileSync(resolve(editorClient, "public", file), "utf8"),
);
const root = resolve(__dirname, "../..");
const commandEditor = readFileSync(resolve(root, "resources/command-editor.js"), "utf8");

/** Loads a node type's editor file and puts its edit dialog on the page. */
export function loadDefinition(type: string) {
  const { window } = new JSDOM("<body></body>", {
    runScripts: "outside-only",
    url: "http://localhost/",
  });
  for (const script of [...editorScripts, commandEditor]) window.eval(script);
  const { $, RED } = window;
  RED.nodes.registerType = (_type: string, def: unknown) => {
    window.definition = def;
  };
  const file = new window.DOMParser().parseFromString(
    readFileSync(resolve(root, `src/nodes/${type}.html`), "utf8"),
    "text/html",
  );
  window.eval(file.querySelector("script[type='text/javascript']:not([src])").textContent);
  $("body").append(file.querySelector("script[data-template-name]").textContent);
  return { $, window, definition: window.definition };
}
