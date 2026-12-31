/**
 * The resolved import facts of a Deno project, for rules about more than one
 * file. {@linkcode readProject} returns the layer of each source file and the
 * resolved target of each import. A rule is a plain function over these facts.
 *
 * Call it from a test, because Deno gives `Deno.lint.runPlugin` only to
 * `deno test`:
 *
 * ```ts
 * import { readProject } from "@srdjan/light-fp-lint/project";
 *
 * Deno.test("the engine imports only the engine", async () => {
 *   const project = await readProject({
 *     root: new URL("../", import.meta.url),
 *     sources: ["src/"],
 *   });
 *   if (project._tag === "Err") throw new Error(project.error);
 *   const broken = project.value.edges.filter(({ from, to }) =>
 *     from.startsWith("src/engine/") &&
 *     !(to._tag === "File" && to.path.startsWith("src/engine/"))
 *   );
 *   if (broken.length > 0) throw new Error(JSON.stringify(broken, null, 2));
 * });
 * ```
 *
 * @module
 */
// @light-fp adapter -- the public entry of the project reader.
export { readProject } from "./project_facts.ts";
export type {
  ImportEdge,
  ImportTarget,
  Project,
  ProjectFile,
  Result,
} from "./project_facts.ts";
export type { Layer } from "./layer.ts";
