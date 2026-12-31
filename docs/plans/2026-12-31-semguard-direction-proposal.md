# Next steps in the Semguard direction - Proposal

Status: proposed on 2026-12-31, and revised after two rounds of review by Fable
and codex astra. This document changes no code and authorizes no code edit.

## Result

Semguard is right about one thing: some rules must see the whole program. A Deno
lint rule sees one file, so this plugin cannot hold such a rule. I propose to
take that idea and not the engine.

Three steps, in this order:

1. **F1 (project facts), build now in `tools/`.** One function returns the
   resolved imports of a Deno project and the layer of each file. A project
   writes its rules as plain TypeScript functions over these facts. Publish it
   after a trial migration of one project passes.
2. **E1 (effect reach), trial only.** Find a strict function that refers to a
   host effect through imported functions. A strict file is a domain or prelude
   file. Keep it in `tools/` until a second project proves its value.
3. **Deferred:** a table of rule kinds, and better messages in the agent hook.

I do not propose Datalog, a daemon, more languages, or a copy of the rule packs.

## What Semguard is

Semguard is a Rust command-line tool by one author. Its repository dates from
2026-11-24. I read version 0.11 at commit `3477711`. It parses each file,
resolves references into one graph, and stores the result as facts. A rule is a
short Datalog query, and each answer is a violation:

```prolog
ref(From, "std::env::var", _, File, Line), !within(From, "shop::config")
```

Its main design rule is "facts, not verdicts": the extraction records what the
code is, and only a rule judges it. It ships 1,421 rules in 54 packs for 50
languages. Its agent plugins compare the findings at the start and at the end of
a turn, and request at most one correction for each prompt.

## Is the claim true

The site says that Semguard "complements your linters". The stronger claim is
true for scope and false for depth.

| Question                               | Semguard                       | Typical linter defaults |
| -------------------------------------- | ------------------------------ | ----------------------- |
| Does a rule see the whole program      | yes                            | no, or imports only     |
| Can a project add such a rule in lines | yes                            | no                      |
| Does it follow references transitively | yes                            | no                      |
| Does it know inferred types            | no, except some method targets | some do                 |
| Does it know control flow              | no                             | some do                 |
| Does it fix the code                   | no                             | yes                     |

The paper reports 54 of 54 planted defects found, against 25 for the best linter
on each project. The author chose the defects, and half are of kinds that
Semguard was built for. The paper marks its timings as not final. I found no
measurement of how often an agent repairs a finding.

## Why not adopt Semguard here

I ran a control project in the browser build. I did not install the command-line
tool, so these results cover only the browser build.

1. **It does not read `deno.json`.** An import through a `deno.json` alias joins
   nothing, and `ts:unresolved` does not report it. The planted defect gave no
   finding. The same alias in `tsconfig.json` worked. `SOPHAL` has 730 aliased
   imports, and `metadoor` has 639.
2. **It can pass without a check.** With a project rule, a `deno.json`, and no
   language pack, it read zero facts and reported a pass.
3. **A plain reach rule stops at `export *`.** The rule author must add that
   step.
4. **Its project graph stores `Date`, not `Date.now`.** A pure `new Date(ms)`
   then looks like a clock read.

Look again if Semguard adds support for `deno.json`.

## F1. Project facts

### Evidence

Five of 13 repositories already have a hand-written checker for whole-program
rules. They read imports in five different ways.

| Project        | Files                                                                           | Lines | Import reader           |
| -------------- | ------------------------------------------------------------------------------- | ----: | ----------------------- |
| `metadoor`     | `scripts/check_independence.ts`, `scripts/architecture_registry.ts`             | 1,547 | text scan               |
| `siluet`       | `packages/boundary-lint` without tests, `tools/lint/architecture_boundaries.ts` |   886 | Deno lint plugin        |
| `nextreg-demo` | `scripts/check-layers.ts`                                                       |   589 | regular expression      |
| `preferans`    | `tools/check_import_boundaries.ts`                                              |   424 | TypeScript compiler API |
| `accord`       | `tests/architecture.test.ts`                                                    |   124 | `deno info`             |

I ran the 19 import rules of `preferans` over edges from `deno info`, in a
scratch copy. The fact reader is 22 lines of code.

| Case                              | Its own checker | Facts    |
| --------------------------------- | --------------- | -------- |
| Current tree, 186 files           | 0 violations    | 0        |
| One planted import per rule       | 19 of 19        | 19 of 19 |
| The same imports through an alias | 9 of 19         | 19 of 19 |

`preferans` has no such alias today, so the 10 misses are a latent hole and not
a live defect. The trial compares verdicts. It rewrote the matching functions
and kept the rule table.

### Shape

```ts
Deno.test("the engine imports only the engine", async () => {
  const project = await readProject({
    root: new URL("../", import.meta.url),
    sources: ["src/"],
  });
  if (project._tag === "Err") throw new Error(project.error);
  const broken = project.value.edges.filter((edge) =>
    edge.from.startsWith("src/engine/") &&
    !(edge.to._tag === "File" && edge.to.path.startsWith("src/engine/"))
  );
  assertEquals(broken, []);
});
```

An edge has `from`, `specifier`, `kind`, `dynamic`, and `to`. The syntax tree
gives each import and its kind. `deno info` gives only the resolved target. The
reviews showed why both sources are necessary:

- **`kind` is `value`, `type`, or `inline-type`.** `import { type X }`
  disappears by default. With `verbatimModuleSyntax`, which the README
  recommends, it loads the module. I ran both cases.
- **`to` is `File`, `Package`, `Unresolved`, or `Computed`.** A `File` holds the
  real path, because macOS accepts `../HTTP/x.ts` and a path rule then misses
  it. A `Package` holds the resolved name, because an alias can hide a local
  file behind a package name.
- **A missing file is `Unresolved`.** `deno info` returns its path as if it
  exists. A computed import is absent from `deno info`.
- **The result is `Err`** when an entry of `sources` matches no file, or when a
  selected file does not parse. `deno info` returns exit code 0 for a file that
  does not parse.

F1 runs only inside `deno test`, because Deno gives `Deno.lint.runPlugin` to no
other command. It does not see `new Worker(new URL(...))` or
`import.meta.resolve(...)`.

F1 replaces the import reader of a project and not its rules. Package
registries, literal ownership, and compiler profiles stay where they are. That
is why I do not propose a fixed table of rule kinds.

## E1. Effect reach

### Evidence

I wrote a read-only probe and ran it on 15 project roots. No project file
changed.

| Measure                                                | Result                                              |
| ------------------------------------------------------ | --------------------------------------------------- |
| Adapter imports in strict files that lint is silent on | 201, in 8 repositories                              |
| Of those, imports that reach a host effect             | 35 (17%), 34 in `metadoor`                          |
| References that reach a host effect                    | 63: `metadoor` 50, `nextreg-demo` 11, `preferans` 2 |
| Modules in `metadoor` that run an effect on import     | 3, imported by 5 strict files                       |
| Time on `metadoor`, five runs                          | 4.0 s to 4.6 s                                      |

E1 is a filter with an explanation, not a new detector. Astra ran the existing
import check of `tools/project_graph_test.ts` against the 52 references that an
earlier probe found. That check reported the target of all 52, in a longer list.

`deno lint` reports nothing in `metadoor` today. The 50 references are in 21
files without a layer header, and 45 are in asynchronous functions that run I/O
workflows. I read the other five:

- `answerStudioQuestion` creates a random ID. This is a clear domain defect.
- Two functions build a file or clock capability.
- One demo reads the clock through a test helper.
- One is a false report, because it reads only `import.meta`.

In `nextreg-demo`, 9 of the 11 are test helpers, and 2 are infrastructure files
that use timers. An adapter header on the 21 `metadoor` files leaves one
reference. The header also turns off most rules for those files, so it is not a
free repair.

### Meaning and limits

E1 reports a reference to an effect and not proof that the effect runs. In this
style that is still a finding, because a capability must arrive as a parameter.

The control project has the cases from both reviews. E1 finds effects through
aliases, barrels, namespaces, recursion, shadowed names, and modules that run
code on import. It has these known errors:

- **Missed:** a function that returns `fetch`, a write into a shared table, and
  an external package. The report must list the packages.
- **False reports:** a pure member of an object that also holds an effect, a
  callback that never runs, and a default parameter that the caller replaces.

A suppressed effect in a strict file does not spread. In `metadoor`, 131
declarations reach one suppressed clock helper. The report lists each such
helper with its count, so the cost of a suppression is visible.

## Units

| Unit | Content                                          | Accepted when                                                                                                                                                                                 |
| ---- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U1   | F1 in `tools/`, with one fixture project         | The fixture asserts the exact edges for each case in "Shape", an alias, a repeated import, a `.tsx` file, and a workspace member. The repository check uses F1, and its own resolver is gone. |
| U2   | A trial migration in a copy of `preferans`       | Each of the 19 import rules reports one forbidden import by path and by alias, and accepts one permitted import. The tests of `preferans` pass.                                               |
| U3   | F1 as the export `@srdjan/light-fp-lint/project` | U2 passed, and the user approved the release. Adoption in a project needs its own approval.                                                                                                   |
| U4   | E1 as a tracked script in `tools/`               | The control project gives the exact expected verdict for each case and fails when it lists no file. The user has classified the `metadoor` findings.                                          |

U1 builds on commit `1390f85`, which repaired the graph check. Plan 007 in
`advisor-plans/` caches the scope analysis. It can make E1 faster, because the
ambient rule takes most of the time. That needs to be measured.

Publish E1 only after a second project has a finding that leads to a code
change.

## What the reviews changed

The first draft put effect reach first and proposed a table of four rule kinds.
Fable said "ship with changes", and astra said "rethink". In the second round,
both supported F1 as the first step.

- **Accepted from both:** no public effect check yet, no promise to delete
  project checkers, and the edge cases of F1.
- **Accepted from astra:** publish F1 only after a trial migration. It also
  found a probe fault that had hidden 11 references.
- **Not accepted from astra:** an extra project exception that a suppressed
  effect needs before it stops. A listed count is enough for a trial.
- **Not accepted from Fable:** `line` on each edge. No existing checker needs
  it.

## Evidence files

The probes and raw results are in `demos/semguard-direction/`, which Git
ignores. `evidence.txt` holds each E1 number, and `evidence.py` derives it from
the saved results. `reach_test.ts` is the first probe, with known faults, and
`reach2_test.ts` is the corrected one.

## Decisions

1. **F1 (project facts).** Options: A, build U1 and run the trial U2, and then
   ask again before the release. B, do not build it. Recommended: A.
2. **E1 (effect reach).** Options: A, build the trial U4 after U2. B, drop it
   and repair only `answerStudioQuestion` in `metadoor`. Recommended: A.

## Correction on 2026-12-31

The row "Modules in `metadoor` that run an effect on import: 3" is wrong. The
probe followed imports with `with { type: "text" }`, which load a file as text
and do not run it. The build of E1 found no true case in `metadoor`. The other
rows do not depend on this fault. See the results in
`2026-12-31-project-facts-and-effect-reach-plan.md`.
