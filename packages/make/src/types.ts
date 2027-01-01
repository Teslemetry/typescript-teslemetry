/** A section of a component, in Make's JSON. Text between {{ and }} is Make's expression language, IML. */
export type Section = object;

export type Field = {
  name?: string;
  type: string;
  label?: string;
  help?: string;
  required?: boolean;
  [key: string]: unknown;
};

export type Connection = { label: string; api: Section; parameters: Field[] };

export type Rpc = { label: string; api: Section; parameters: Field[] };

/** A dedicated webhook that Make registers and removes by itself. */
export type Webhook = { label: string; api: Section; parameters: Field[]; attach: Section; detach: Section };

export type Module = {
  type: "action" | "instant_trigger" | "universal";
  label: string;
  description: string;
  /** What an action does to data, which Make shows to its AI agents. */
  crud?: "create" | "read" | "update" | "delete";
  /** Key of the webhook that starts an instant trigger. */
  webhook?: string;
  api: Section;
  /** Fields set while the scenario is built. */
  parameters: Field[];
  /** Fields that can also take a value from an earlier module. */
  expect: Field[];
  interface: Field[];
  samples: Section;
};
