// @light-fp adapter
import { assertEquals } from "@std/assert";
import { dirname, join } from "node:path";
import { effectReach, type EffectReport } from "./effect_reach.ts";
import { type Project, readProject } from "./project_facts.ts";

async function withProject(
  files: Readonly<Record<string, string>>,
  sources: readonly string[],
  run: (project: Project) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "light-fp-reach-test-" });
  try {
    for (const [name, text] of Object.entries(files)) {
      const path = join(root, name);
      await Deno.mkdir(dirname(path), { recursive: true });
      await Deno.writeTextFile(path, text);
    }
    const project = await readProject({ root, sources });
    if (project._tag === "Err") throw new Error(project.error);
    await run(project.value);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

const lines = (...text: readonly string[]): string => `${text.join("\n")}\n`;
const adapter = (...text: readonly string[]): string =>
  lines("// @light-fp adapter", ...text);
const suppression =
  "// deno-lint-ignore light-fp/no-ambient-effects -- seeded once";

// Each file below `app/` is strict. Its directory says what the report owes it.
const found = {
  "app/found/adapter_namespace.ts": lines(
    'import { viaNamespace } from "../../lib/namespace_user.ts";',
    "export const read = (): number => viaNamespace();",
  ),
  "app/found/alias_import.ts": lines(
    'import { stamp } from "@lib/clock.ts";',
    "export const at = (): number => stamp();",
  ),
  "app/found/class_behind_factory.ts": lines(
    'import { open } from "../../lib/store.ts";',
    "export const read = (): string => open().read();",
  ),
  "app/found/default_parameter_of_strict.ts": lines(
    'import { stamp } from "../../lib/clock.ts";',
    "export const read = (now: () => number = stamp): number => now();",
  ),
  "app/found/dynamic_import_in_adapter.ts": lines(
    'import { later } from "../../lib/dynamic.ts";',
    "export const read = (): Promise<number> => later();",
  ),
  "app/found/export_star.ts": lines(
    'import { load } from "@lib/barrel.ts";',
    'export const config = (): string => load("a");',
  ),
  "app/found/export_star_as.ts": lines(
    'import { clock } from "../../lib/namespace_barrel.ts";',
    "export const read = (): number => clock.stamp();",
  ),
  "app/found/function_as_value.ts": lines(
    'import { stamp } from "../../lib/clock.ts";',
    "export const ports = (): { readonly now: () => number } => ({ now: stamp });",
  ),
  "app/found/host_reexport.ts": lines(
    'import { read } from "../../lib/host_reexport.ts";',
    'export const text = (): string => read("x", "utf8");',
  ),
  "app/found/jsx_component.tsx": lines(
    'import { Clock } from "../../lib/view.tsx";',
    "export const page = () => <Clock />;",
  ),
  "app/found/load_chain.ts": lines(
    'import { one } from "../../lib/over_boot.ts";',
    "export const two = (): number => one + one;",
  ),
  "app/found/load_named_import.ts": lines(
    'import { LIMIT } from "../../lib/boot.ts";',
    "export const limit = (): number => LIMIT;",
  ),
  "app/found/load_side_effect_import.ts": lines(
    'import "../../lib/boot.ts";',
    "export const one = 1;",
  ),
  "app/found/missing_export.ts": lines(
    'import { absent } from "../../lib/clock.ts";',
    "export const read = (): number => absent();",
  ),
  "app/found/named_default_function.ts": lines(
    'import now, { later } from "../../lib/default_clock.ts";',
    "export const read = (): number => now() + later();",
  ),
  "app/found/namespace_as_value.ts": lines(
    'import * as clock from "../../lib/clock.ts";',
    "const keep = (value: unknown): unknown => value;",
    "export const all = (): unknown => keep(clock);",
  ),
  "app/found/namespace_member.ts": lines(
    'import * as clock from "../../lib/clock.ts";',
    "export const read = (): number => clock.stamp();",
  ),
  "app/found/outer_use_beside_inner_shadow.ts": lines(
    'import { stamp } from "../../lib/clock.ts";',
    "export const count = (xs: readonly number[]): number => xs.map((stamp) => stamp + 1).length + stamp();",
  ),
  "app/found/recursion_entered_at_ping.ts": lines(
    'import { ping } from "../../lib/recursion.ts";',
    "export const read = (): number => ping(2);",
  ),
  "app/found/recursion_entered_at_pong.ts": lines(
    'import { pong } from "../../lib/recursion.ts";',
    "export const read = (): number => pong(3);",
  ),
  "app/found/renamed_reexport.ts": lines(
    'import { now } from "@lib/barrel.ts";',
    "export const label = (s: string): string => `${s}-${now()}`;",
  ),
  "app/found/suppressed_in_adapter.ts": lines(
    'import { seed } from "../../lib/seed.ts";',
    "export const read = (): number => seed();",
  ),
  "app/found/suppressed_in_strict.ts": lines(
    suppression,
    "export const roll = (): number => Math.random();",
  ),
  "app/found/suppressed_strict_that_also_crosses.ts": lines(
    'import { stamp } from "../../lib/clock.ts";',
    suppression,
    "export const roll = (): number => Math.random() + stamp();",
  ),
};

const silent = {
  "app/silent/import_as_text.ts": lines(
    'import source from "../../lib/boot.ts" with { type: "text" };',
    "export const size = (): number => source.length;",
  ),
  "app/silent/import_of_a_main_module.ts": lines(
    'import { usage } from "../../lib/command.ts";',
    "export const help = (): string => usage;",
  ),
  "app/silent/import_meta_constant.ts": lines(
    'import { here } from "../../lib/here.ts";',
    "export const home = (): string => here;",
  ),
  "app/silent/callback_to_pure_adapter.ts": lines(
    'import { run } from "../../lib/table.ts";',
    "export const next = (n: number): number => run(() => n + 1);",
  ),
  "app/silent/caller_of_strict_crossing.ts": lines(
    'import { label } from "../found/renamed_reexport.ts";',
    "export const title = (s: string): string => label(s);",
  ),
  "app/silent/caller_of_suppressed_strict.ts": lines(
    'import { roll } from "../found/suppressed_in_strict.ts";',
    "export const read = (): number => roll();",
  ),
  "app/silent/error_class.ts": lines(
    'import { isMissing } from "../../lib/errors.ts";',
    "export const missing = (e: unknown): boolean => isMissing(e);",
  ),
  "app/silent/host_star_beside_project_star.ts": lines(
    'import { pad } from "../../lib/mixed_barrel.ts";',
    "export const two = (n: number): string => pad(n);",
  ),
  "app/silent/json_import.ts": lines(
    'import data from "../../lib/data.json" with { type: "json" };',
    "export const size = (): number => data.size;",
  ),
  "app/silent/port.ts": lines(
    "export type Ports = { readonly now: () => number };",
    "export const at = (ports: Ports): number => ports.now();",
  ),
  "app/silent/pure_function_of_adapter.ts": lines(
    'import { pad } from "../../lib/clock.ts";',
    "export const two = (n: number): string => pad(n);",
  ),
  "app/silent/shadowed_name.ts": lines(
    'import { stamp } from "../../lib/clock.ts";',
    "export const at = (stamp: () => number): number => stamp();",
    "export type S = typeof stamp;",
  ),
  "app/silent/type_import.ts": lines(
    'import type { stamp } from "../../lib/clock.ts";',
    "export type Clock = typeof stamp;",
  ),
};

const knownMisses = {
  "app/miss/crypto_direct.ts": lines(
    'import { randomUUID } from "node:crypto";',
    "export const id = (): string => randomUUID();",
  ),
  "app/miss/crypto_in_adapter.ts": lines(
    'import { id } from "../../lib/ids.ts";',
    "export const next = (): string => id();",
  ),
  "app/miss/file_outside_sources.ts": lines(
    'import { vendorStamp } from "../../lib/uses_vendor.ts";',
    "export const read = (): number => vendorStamp();",
  ),
  "app/miss/returned_fetch.ts": lines(
    'import { make } from "../../lib/returns_fetch.ts";',
    "export const get = (url: string) => make()(url);",
  ),
  "app/miss/write_into_shared_table.ts": lines(
    'import "../../lib/fills_table.ts";',
    'import { fire } from "../../lib/table.ts";',
    'export const read = (): number => fire("clock");',
  ),
};

const knownFalseReports = {
  "app/false_report/callback_that_never_runs.ts": lines(
    'import { stamp } from "../../lib/clock.ts";',
    'import { ignore } from "../../lib/ignore.ts";',
    "export const read = (): number => ignore(stamp);",
  ),
  "app/false_report/pure_member_of_effect_object.ts": lines(
    'import { api } from "../../lib/api.ts";',
    "export const next = (n: number): number => api.pure(n);",
  ),
  "app/false_report/replaced_default_parameter.ts": lines(
    'import { stampWith } from "../../lib/default_parameter.ts";',
    "export const read = (now: () => number): number => stampWith(now);",
  ),
};

const library = {
  "deno.json": JSON.stringify({ imports: { "@lib/": "./lib/" } }),
  "lib/api.ts": adapter(
    "export const api = { pure: (n: number): number => n + 1, impure: (): number => Date.now() };",
  ),
  "lib/barrel.ts": lines(
    'export { stamp as now } from "./clock.ts";',
    'export * from "./files.ts";',
  ),
  "lib/boot.ts": adapter(
    'Deno.mkdirSync("/tmp/x-boot", { recursive: true });',
    "export const LIMIT = 3;",
  ),
  "lib/clock.ts": adapter(
    "export const stamp = (): number => Date.now();",
    'export const pad = (n: number): string => String(n).padStart(2, "0");',
  ),
  "lib/command.ts": adapter(
    'export const usage = "command <name>";',
    "if (import.meta.main) console.log(Deno.args);",
  ),
  "lib/data.json": '{ "size": 1 }\n',
  "lib/default_clock.ts": adapter(
    "export default function now(): number {",
    "  return Date.now();",
    "}",
    "export const later = (): number => now();",
  ),
  "lib/default_parameter.ts": adapter(
    "export const stampWith = (now: () => number = Date.now): number => now();",
  ),
  "lib/dynamic.ts": adapter(
    'export const later = async (): Promise<number> => (await import("./clock.ts")).stamp();',
  ),
  "lib/errors.ts": adapter(
    "export const isMissing = (e: unknown): boolean => e instanceof Deno.errors.NotFound;",
  ),
  "lib/files.ts": adapter(
    'import { readFileSync } from "node:fs";',
    'export const load = (p: string): string => readFileSync(p, "utf8");',
  ),
  "lib/fills_table.ts": adapter(
    'import { table } from "./table.ts";',
    'table["clock"] = () => Date.now();',
  ),
  "lib/here.ts": adapter("export const here = import.meta.url;"),
  "lib/host_reexport.ts": adapter(
    'export { readFileSync as read } from "node:fs";',
  ),
  "lib/ids.ts": adapter(
    'import { randomUUID } from "node:crypto";',
    "export const id = (): string => randomUUID();",
  ),
  "lib/ignore.ts": adapter(
    "export const ignore = (_f: () => number): number => 0;",
  ),
  "lib/mixed_barrel.ts": adapter(
    'export * from "node:fs";',
    'export * from "./clock.ts";',
  ),
  "lib/namespace_barrel.ts": adapter('export * as clock from "./clock.ts";'),
  "lib/namespace_user.ts": adapter(
    'import * as io from "./clock.ts";',
    "export const viaNamespace = (): number => io.stamp();",
  ),
  "lib/listener.ts": adapter('addEventListener("unload", () => {});'),
  "lib/over_boot.ts": adapter(
    'import "./boot.ts";',
    'import "./listener.ts";',
    "export const one = 1;",
  ),
  "lib/recursion.ts": adapter(
    'import { stamp } from "./clock.ts";',
    "export const ping = (n: number): number => {",
    "  const r = n > 0 ? pong(n - 1) : 0;",
    "  return r + stamp();",
    "};",
    "export const pong = (n: number): number => n > 0 ? ping(n - 1) : 0;",
  ),
  "lib/returns_fetch.ts": adapter("export const make = () => fetch;"),
  "lib/seed.ts": adapter(
    suppression,
    "export const seed = (): number => Math.random();",
  ),
  "lib/store.ts": adapter(
    'export class Store { read(): string { return Deno.readTextFileSync("x"); } }',
    "export const open = (): Store => new Store();",
  ),
  "lib/table.ts": adapter(
    "export const run = <T>(f: () => T): T => f();",
    "export const table: Record<string, () => number> = {};",
    'export const register = (): void => { table["now"] = () => 1; };',
    "export const fire = (k: string): number => table[k]!();",
  ),
  "lib/uses_vendor.ts": adapter(
    'import { now } from "../vendor/tool.ts";',
    "export const vendorStamp = (): number => now();",
  ),
  "lib/view.tsx": adapter(
    "export const Clock = () => <time>{Date.now()}</time>;",
  ),
  // Not a source of the project.
  "vendor/tool.ts": lines("export const now = (): number => Date.now();"),
};

const crossing = (
  file: string,
  line: number,
  name: string,
  path: readonly string[],
  effect: string,
): EffectReport["crossings"][number] => ({
  file,
  line,
  declaration: `${file}#${name}`,
  path,
  effect,
});

const stamp = ["lib/clock.ts#stamp"];

const expected: EffectReport = {
  crossings: [
    // Known false reports.
    crossing(
      "app/false_report/callback_that_never_runs.ts",
      3,
      "read",
      stamp,
      "Date.now",
    ),
    crossing(
      "app/false_report/pure_member_of_effect_object.ts",
      2,
      "next",
      ["lib/api.ts#api"],
      "Date.now",
    ),
    crossing(
      "app/false_report/replaced_default_parameter.ts",
      2,
      "read",
      ["lib/default_parameter.ts#stampWith"],
      "Date.now",
    ),
    // Found.
    crossing(
      "app/found/adapter_namespace.ts",
      2,
      "read",
      ["lib/namespace_user.ts#viaNamespace", ...stamp],
      "Date.now",
    ),
    crossing("app/found/alias_import.ts", 2, "at", stamp, "Date.now"),
    crossing(
      "app/found/class_behind_factory.ts",
      2,
      "read",
      ["lib/store.ts#open", "lib/store.ts#Store"],
      "Deno.readTextFileSync",
    ),
    crossing(
      "app/found/default_parameter_of_strict.ts",
      2,
      "read",
      stamp,
      "Date.now",
    ),
    crossing(
      "app/found/dynamic_import_in_adapter.ts",
      2,
      "read",
      ["lib/dynamic.ts#later"],
      "import()",
    ),
    crossing(
      "app/found/export_star.ts",
      2,
      "config",
      ["lib/files.ts#load"],
      "node:fs",
    ),
    crossing("app/found/export_star_as.ts", 2, "read", stamp, "Date.now"),
    crossing("app/found/function_as_value.ts", 2, "ports", stamp, "Date.now"),
    crossing(
      "app/found/host_reexport.ts",
      2,
      "text",
      ["node:fs"],
      "node:fs",
    ),
    crossing(
      "app/found/jsx_component.tsx",
      2,
      "page",
      ["lib/view.tsx#Clock"],
      "Date.now",
    ),
    crossing(
      "app/found/named_default_function.ts",
      2,
      "read",
      ["lib/default_clock.ts#later", "lib/default_clock.ts#now"],
      "Date.now",
    ),
    crossing(
      "app/found/named_default_function.ts",
      2,
      "read",
      ["lib/default_clock.ts#now"],
      "Date.now",
    ),
    crossing("app/found/namespace_as_value.ts", 3, "all", stamp, "Date.now"),
    crossing("app/found/namespace_member.ts", 2, "read", stamp, "Date.now"),
    crossing(
      "app/found/outer_use_beside_inner_shadow.ts",
      2,
      "count",
      stamp,
      "Date.now",
    ),
    crossing(
      "app/found/recursion_entered_at_ping.ts",
      2,
      "read",
      ["lib/recursion.ts#ping", ...stamp],
      "Date.now",
    ),
    crossing(
      "app/found/recursion_entered_at_pong.ts",
      2,
      "read",
      ["lib/recursion.ts#pong", "lib/recursion.ts#ping", ...stamp],
      "Date.now",
    ),
    crossing("app/found/renamed_reexport.ts", 2, "label", stamp, "Date.now"),
    crossing(
      "app/found/suppressed_in_adapter.ts",
      2,
      "read",
      ["lib/seed.ts#seed"],
      "Math.random",
    ),
    crossing(
      "app/found/suppressed_strict_that_also_crosses.ts",
      3,
      "roll",
      stamp,
      "Date.now",
    ),
  ],
  loads: [
    {
      file: "app/found/load_chain.ts",
      module: "lib/boot.ts",
      effect: "Deno.mkdirSync",
    },
    {
      file: "app/found/load_chain.ts",
      module: "lib/listener.ts",
      effect: 'addEventListener("unload", () => {})',
    },
    {
      file: "app/found/load_named_import.ts",
      module: "lib/boot.ts",
      effect: "Deno.mkdirSync",
    },
    {
      file: "app/found/load_side_effect_import.ts",
      module: "lib/boot.ts",
      effect: "Deno.mkdirSync",
    },
  ],
  direct: [
    {
      declaration: "app/found/suppressed_in_strict.ts#roll",
      effect: "Math.random",
      reach: 1,
    },
    {
      declaration: "app/found/suppressed_strict_that_also_crosses.ts#roll",
      effect: "Math.random",
      reach: 0,
    },
  ],
  // Known misses: E1 does not look inside these.
  outside: ["node:crypto", "vendor/tool.ts"],
  untraced: ["app/found/missing_export.ts:2 absent"],
};

Deno.test("effectReach reports where a strict file reaches an effect", async () => {
  await withProject(
    { ...found, ...silent, ...knownMisses, ...knownFalseReports, ...library },
    ["app", "lib"],
    async (project) => {
      assertEquals(await effectReach(project), {
        _tag: "Ok",
        value: expected,
      });
    },
  );
});

Deno.test("effectReach refuses a project without a strict file", async () => {
  await withProject(
    { "deno.json": "{}", "main.ts": "export const one = 1;\n" },
    ["main.ts"],
    async (project) => {
      assertEquals((await effectReach(project))._tag, "Err");
    },
  );
});
