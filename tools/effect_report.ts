// @light-fp adapter
// A test file because Deno.lint.runPlugin works only inside `deno test`.
import { effectReach } from "./effect_reach.ts";
import { readProject } from "./project_facts.ts";

Deno.test("report:effects", async () => {
  const [root, ...sources] = Deno.args;
  if (root === undefined) {
    throw new Error("Usage: deno task report:effects <project> <source>...");
  }
  const project = await readProject({ root, sources });
  if (project._tag === "Err") throw new Error(project.error);
  const report = await effectReach(project.value);
  if (report._tag === "Err") throw new Error(report.error);

  const { files } = project.value;
  const { crossings, loads, direct, outside, untraced } = report.value;
  const lists = {
    crossings: crossings.map((it) =>
      `${it.file}:${it.line} ${it.declaration} -> ${
        it.path.join(" -> ")
      } (${it.effect})`
    ),
    loads: loads.map((it) => `${it.file} loads ${it.module} (${it.effect})`),
    direct: direct.map((it) =>
      `${it.declaration} (${it.effect}) reached by ${it.reach}`
    ),
    outside,
    untraced,
  };
  const strict = files.filter((it) => it.layer !== "adapter");
  console.log([
    `files ${files.length}, strict ${strict.length}, ${
      Object.entries(lists).map(([name, items]) => `${name} ${items.length}`)
        .join(", ")
    }`,
    ...Object.entries(lists).flatMap((
      [name, items],
    ) => ["", name, ...items.map((item) => `  ${item}`)]),
  ].join("\n"));
});
