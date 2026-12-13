---
title: Light FP guarantees - Plan
type: feat
date: 2026-12-13
product_contract_source: ce-plan-bootstrap
---

# Light FP guarantees - Plan

## Goal Capsule

Make the Light FP gate catch the gaps confirmed in the _Proofs for Free_ review.
Use lint for syntax, `deno check` for type obligations, and a separate project
check for file coverage and resolved imports. Show how to apply all five ideas
in an existing Deno workflow.

This file is the implementation authority. The full study and review notes are
supporting evidence. The Light FP maintainer owns delivery. Each code unit ends
with its acceptance checks and one local commit on `main`.

## Product Contract

### Summary

The gate will reject more unchecked code and state which guarantees each check
establishes. The default plugin stays a Deno lint plugin. Adopters can add the
compiler profile and project checks to their own CI.

### Problem Frame

The review ran 38 fixtures on Deno 2.9.9. Bare `Date()`, a shadowed ambient read
in a sibling function, a mutable tuple, a cast to an ordinary local alias, and a
renamed adapter import passed lint. The checker accepted a writable alias of a
readonly record. It also accepted imported `any` inferred from JSON parsing. An
explicit `unknown` return and a `never` witness each exposed the corresponding
invalid use. The three stricter compiler options found three more errors with
the original fixtures. These results support specific checks on TypeScript code,
with separate limits for host calls and dependencies.
[Proofs for Free](https://elm-lang.org/news/proofs-for-free) ·
[TypeScript type compatibility](https://www.typescriptlang.org/docs/handbook/type-compatibility)

### Requirements

**Lint and type checks**

- R1. Report the confirmed clock, lexical binding, array-pattern recovery, and
  mutable tuple gaps under the existing lint rule IDs.
- R2. Restrict domain assertions to `as const` and the documented local brand
  exception. Report ordinary same-file assertions under
  `light-fp/no-unsafe-cast`.
- R3. Check readonly data syntax in exported domain parameter and return
  annotations. Keep local accumulation available. Describe readonly aliases as
  views.
- R4. Provide a compiler task that uses `strict`, `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, and `noImplicitReturns`. Provide a
  compiler-checked exhaustiveness pattern for closed unions.

**Project coverage**

- R5. Check the intended files, active layer classifications, and suppression
  policy before accepting the repo gate. Refuse missing inputs and blanket file
  ignores. Preserve named foreign-rule ignores and the existing ratchet
  comparison API.
- R6. Offer an opt-in check over the resolved runtime import graph. Detect local
  adapter edges and unapproved external runtime dependencies from governed code.
  Produce an error when resolution or coverage fails within the chosen scope.

**Examples and evidence**

- R7. Show one boundary that accepts `unknown`, validates and copies data as
  needed, represents valid states as variants, and returns `Maybe` or `Result`
  according to the domain contract. Convert known host failures to `Result` in
  the adapter.
- R8. Show one pure transition that returns an effect description and an adapter
  that executes it. Preserve the existing callable-capability examples.
- R9. Verify each guarantee through public diagnostics or behavior. Record
  evidence limits and measure the cost of each candidate default before
  adoption.

### Scope Boundaries

Treat branch exhaustiveness as a type obligation for selected closed unions.
Allow intentional fallback branches and keep raw `null` available at wire
boundaries. The graph check governs declared runtime imports. The existing lint
policy continues to govern the spelling of type imports.

The project check covers dependency policy and gate activation. Callback purity,
global alias analysis, runtime immutability, formal verification of TypeScript,
and a general effect runtime are outside this plan. A checked brand is an
audited exception. A predicate annotation alone supplies no evidence of
validation.

## Planning Contract

### Key Technical Decisions

- KTD1. Preserve the plugin registry and current layer precedence. Extend the
  relevant rules in place. Use the existing domain, prelude, and adapter
  contracts to set enforcement scope. Covers R1 through R3.
- KTD2. Use one lexical value-binding query in both ambient visitors. Reuse
  `patternNames` and inspect the scope walk in `statement_forms.ts`. Extract
  compatible logic only after characterization tests establish its behavior.
  Declaration positions and type-only imports have separate handling. Covers R1.
- KTD3. Permit the documented same-file brand form
  `T & { readonly _brand: unique symbol }`. Require a top-level alias to include
  a readonly unique-symbol marker in a literal intersection member. Accept other
  marker forms only when the adoption census identifies a real constructor with
  a positive test. Keep this check syntactic. Covers R2.
- KTD4. Apply the readonly rule to explicit data annotations on exported domain
  functions and function-valued exports. Use the existing array, tuple,
  property, and collection checks. Exclude callable signatures nested inside a
  data type under the current exception. Migrate valid API surfaces identified
  in the census before activating the default. Covers R3.
- KTD5. Use the actual Deno config for the checker and a `never` assignment as
  the witness. Pilot the flags in `examples/deno.json`. Check the same positive
  roots in lint and type checking, with negative examples tracked explicitly.
  Covers R4.
- KTD6. Build a filesystem inventory independently of lint output and Git
  metadata. Reuse existing directory scopes and the example expectations.
  Reconcile the declared selection, effective layers, and exact exclusions with
  the input list for each tool. Run a targeted `Deno.lint.runPlugin` preflight
  from `deno test` to read comment tokens before CLI lint can suppress the file.
  Keep the adoption ratchet's existing comparison semantics. Covers R5.
  [Deno lint plugin testing](https://docs.deno.com/runtime/reference/lint_plugins/#testing-plugins)
- KTD7. Start the graph check in a separate Deno test task. Use one
  `deno info --json` call per positive root in the small pilot, with the
  explicit config and its lockfile policy. Validate the JSON fields read by the
  task on Deno 2.9.9. Classify local targets with the same layer policy as the
  plugin. Default to a closed list of exact approved external runtime
  identities. Keep the project's graph task opt-in while collecting cost and
  coverage evidence. Covers R6.
  [Deno dependency inspection](https://docs.deno.com/runtime/reference/cli/info/#json-output)
- KTD8. Add the new example beside the persistence examples. The effect
  description is readonly data. The interpreter owns the capability, the host
  call, and failure translation. Reuse the existing `Result` helpers. Covers R7
  and R8.

### High-Level Technical Design

```mermaid
flowchart TD
    A[Explicit roots and Deno config] --> B[Filesystem inventory and layer preflight]
    B --> C[Deno lint and compiler check]
    B --> D[Opt-in resolved import check]
    E[Incoming unknown data] --> F[Validate and construct a domain variant]
    F --> G[Pure transition returns Result and command data]
    G --> H[Adapter interprets the command]
```

### Assumptions

The first graph pilot covers the example leaf project. Its policy lists positive
roots and exact fixture exclusions with reasons. If another config or module
format cannot be classified, the task must name the unsupported input and fail.
Wider workspace support follows measured demand from the pilot.

The census determines how many existing callers need changes. It also determines
cold and warm gate cost. Record measurements before making a stricter check part
of the default workflow. The user asked for an implementation plan. This plan
does not authorize a release.

## Implementation Units

The main agent owns integration and verification. Use Sol at high effort for
large delegated units, with one unit per worker and a first handback within 90
seconds. If a worker reaches that time box, collect the changed files, checks,
and open items. Work on shared files in order. U1 and U2 can proceed
independently after U0 if they use separate test files. U3 follows U1. The U4
fixtures can proceed alongside U3. U5 and U6 follow U0 and land before the final
compatibility check. U7 follows U4 and precedes U8 and U9. U10 closes all units.

### U0. Freeze the baseline and inventory

**Owner and files.** Main agent. Read `deno.json`, `examples/deno.json`,
`tests/example_expectations.ts`, `tests/gate_integrity_test.ts`, and
`.githooks/pre-commit`. Record the receipt under ignored
`demos/proofs-for-free/`.

**Check.** Run the existing CI and a sub-minute public CLI smoke on the staged
baseline. Record the tool version, input paths, expected diagnostics,
classifications, and timings. Keep the existing tests in place. Use the current
repo and the positive examples as the initial census. Compare candidate
diagnostics against that baseline. Keep only measured changes and named
limitations in the receipt.

### U1. Report bare clock calls

**Owner and files.** Lint maintainer. `src/rules/ambient_effects.ts` and
`tests/effects_purity_test.ts`. Covers the clock part of R1.

**Check.** First reproduce a clean exit for bare global `Date()`. Then require
`light-fp/no-ambient-effects` and exit 1. A genuinely scoped callable `Date`
exits 0. Preserve the behavior of `Date.now()`, `new Date()`, `new Date(ms)`,
and adapter files under their applicable rules.

### U2. Require readonly tuples

**Owner and files.** Lint maintainer. `src/rules/readonly_data.ts` and
`tests/data_rules_test.ts`. Covers the tuple part of R1.

**Check.** Report mutable tuple aliases and nested mutable tuples with
`light-fp/readonly-data`. Accept readonly, labeled, and rest tuples where
permitted. Preserve ambient and callable exemptions. If the rule supplies a fix,
apply it through `deno lint --fix` and rerun lint plus `deno check` on the
result.

### U3. Resolve ambient values in lexical scope

**Owner and files.** Lint maintainer. `src/ast.ts`,
`src/rules/ambient_names.ts`, `src/rules/ambient_effects.ts`,
`tests/ambient_names_test.ts`, and `tests/effects_purity_test.ts`. Touch
`src/rules/statement_forms.ts` only if extracting shared logic preserves its
diagnostics. Covers the scope part of R1 through KTD2.

**Check.** A sibling `Date` parameter and a type-only `Date` import cannot hide
global `Date.now()`. A true parameter, block binding, value import, or local
`JSON` keeps its existing result. Cover default parameter scope, nested
functions, annotated destructuring, and type-only individual import specifiers.
Test a commented binding after an array hole and ensure a quoted name cannot
create a binding. The existing hole restriction still reports. Compare the
corpus with the baseline and a literal diagnostic oracle. Add an independently
expected case for each changed behavior.

### U4. Pilot the compiler profile

**Owner and files.** Project maintainer. `examples/deno.json`, root `deno.json`,
and a new `tests/strict_profile_test.ts`. Use `README.md` for the consumer
recipe in U10. Covers R4 and measures R9.

**Check.** Establish the profile on the positive examples identified in U0. Run
real `deno check` subprocesses with explicit config. Require TS2322 for an
unchecked array read and a newly unhandled union variant with a `never` witness.
Require TS2375 for explicit `undefined` on an optional property that excludes
it. Require TS7030 for an omitted return. Accept a fixed tuple index, explicitly
allowed `undefined`, and exhaustive dispatch. Exercise the witness with `strict`
alone. U7 binds the task to the shared roots. If the root config pilot reports
unrelated diagnostics, record them by file and keep the tested profile in the
example leaf until those migrations are scoped.

### U5. Narrow the cast exception

**Owner and files.** Lint maintainer. `src/rules/no_unsafe_cast.ts` and
`tests/rules_test.ts`. Covers R2 through KTD3.

**Check.** Report an ordinary local alias, interface, and non-brand intersection
with `light-fp/no-unsafe-cast`. Accept `as const`, the existing brand
constructor form, and the prelude escape hatch. Check a shadowed type name and a
generic use site. Record candidate impact on consumers before activating the
narrower exception. Pin three boundary controls. Inferred `any` from a JSON
helper exits 0 in the checker. Assigning that helper's explicit `unknown` result
to `string` produces TS2322. A dishonest predicate that claims a number is a
string still exits 0 in the checker and returns `true` when called with `42`.
Document the limits these controls establish.

### U6. Extend readonly checking to exported data signatures

**Owner and files.** Lint maintainer. `src/rules/readonly_data.ts`,
`tests/data_rules_test.ts`, `tests/example_expectations.ts`, and
`tests/readonly_rederive_test.ts` if its scope oracle needs new explicit cases.
Covers R3 through KTD4.

**Check.** Report an exported parameter with `number[]`, a mutable tuple return,
and an inline writable data record. Accept readonly signatures, a private
mutable accumulator, and exempt callable positions. Cover named function
exports, function-valued bindings, and local export lists. Cover the public
alias counterexample separately. Update the expected diagnostics for the mutable
result in `examples/src/domain/persistence.bad.ts`. Migrate any newly reported
positive examples in this unit. Record the measured migration set before
activating the default.

### U7. Check inventory and whole-file suppressions

**Owner and files.** Project maintainer. `src/layer.ts` if its classifier needs
a private source-context split, `src/rules/require_ignore_reason.ts` if it needs
a shared selector, root `deno.json`, and new `tools/project_coverage_test.ts`.
Reuse `tests/gate_integrity_test.ts` for regressions. Covers R5.

**Check.** Add `deno task check:coverage`. Cover `src/` and the positive
examples in their respective configs. Give `deno task check:strict` and the
positive example lint run the same file list and explicit `examples/deno.json`
config. Keep intentional negative examples in the lint expectation inventory.
Confirm scope in a directory copied from the Git index without `.git`. A missing
or newly unclassified root fails with its path. A bare whole-file ignore and a
Light FP whole-file ignore fail before CLI lint. A valid named foreign ignore
and a string that contains the marker pass the preflight. Preserve layer
precedence, fail on an invalid pragma, and make classified exceptions visible.
Verify plugin activation with a known violation and verify the explicit
invocation's file count with the actual CLI. The published `./hook` and Codex
Stop hook retain their lint-only contracts. The checkout `.githooks/pre-commit`
continues to run full staged CI.

### U8. Add the opt-in resolved import check

**Owner and files.** Project maintainer. Root `deno.json` and new
`tools/project_graph_test.ts`. Keep the runner outside the recursive
`deno test -A tests` task. Extract a pure graph helper under `src/` only if the
test task and consumer recipe both need it. Covers R6 through KTD7.

**Check.** Add `deno task check:project-graph` for the positive example-leaf
subset of U7 with `examples/deno.json`. Consume the active Deno resolver output
and its runtime/type distinction. Visit reachable local domain and prelude
runtime edges, including wrappers and re-exports. Refuse a runtime edge to an
adapter, an external identity outside the allowlist, and missing or unsupported
graph data. Report both files and the original specifier. Test import maps,
header-marked targets, named adapters, local path aliases, re-exports, mixed
type/runtime imports, a cycle, an unresolved import, and a computed import under
the active lint policy. Accept a trusted pure runtime import and a type-only
edge under the graph policy. Preserve the existing lint diagnostic where its
separate type-import restriction applies. Test a report from a pinned Deno
version and reject a malformed one. Measure cold and warm subprocess cost on the
full pilot inventory. Use a checked-in recipe for adopters once the pilot
passes.

### U9. Add the valid-state and managed-effect example

**Owner and files.** Example maintainer. New
`examples/src/domain/managed_effect.good.ts`, new
`examples/src/adapters/managed_effect.ts`, `tests/example_expectations.ts`, and
`tests/example_behavior_test.ts`. Reuse
`examples/src/domain/shared/primitives.ts`. Covers R7 and R8.

**Check.** In a signup persistence scenario, parse `unknown` into a signup ready
to store. Assert `InvalidInput` for the wrong input shape and `InvalidEmail` for
a bad email. Assert `None` for an omitted display name and `Some` with the exact
supplied value for a valid name. Copy caller-owned mutable fields and verify the
copy survives a later caller write. Run the ready state without an adapter. It
returns the exact insert command on repeated evaluation. A stored state with its
required ID yields no further command. Verify the adapter's exact inserted ID
and tagged driver failure. Use the existing in-memory boundary pattern or a real
local component. Add a command variant to the checker fixture and require the
interpreter's `never` witness to fail. The U7 inventory includes both new files
in the positive lint and compiler runs.

### U10. Integrate the checks and document the guarantees

**Owner and files.** Main agent. `README.md`, `deno.json`,
`tests/plugin_test.ts`, and any existing hook tests needed to verify the
preserved contract. Covers R9 and closes R1 through R8.

**Check.** Wire `check:coverage` before CLI lint in local CI. Run real CLI lint
and `check:strict` over the shared positive examples with `examples/deno.json`.
Prove a skipped root and a positive example violation each fail the intended CI
step. Run the graph task explicitly. Document the guarantees under lint,
compiler, project check, and runtime tests. Explain the optional graph scope,
hook coverage, migration census, and trusted boundaries. Correct the alias and
exception claims using the observed controls. Keep the README rule headings
aligned with the registry. Run the full checks below against the integrated
staged tree.

## Verification Contract

| Check                           | Pass condition                                                                                                                                                             |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Targeted public CLI fixture     | The pre-fix case demonstrates the gap. The post-fix case returns the exact rule ID, path, and exit status. Each valid control passes.                                      |
| `deno task check:coverage`      | The declared file sets agree with the inventory. A prohibited file suppression or skipped input fails before CLI lint.                                                     |
| `deno task check:strict`        | All positive example roots pass. Each compiler-negative control fails with its expected diagnostic.                                                                        |
| `deno task check:project-graph` | All declared pilot roots resolve. The approved fixture passes. Policy and coverage failures identify the exact root or edge.                                               |
| `deno task examples:lint`       | The intentionally bad examples still yield their declared diagnostics. The new positive files are clean. Use the existing fixture expectations to verify the exact result. |
| `deno task ci`                  | Format, check, lint, publish dry run, and all tests pass against the staged snapshot. Review any expected example output changes explicitly.                               |
| `deno task verify:plugin`       | The installed Stop hook accepts clean input and reports a known violation.                                                                                                 |

For resolver changes, also compare exact diagnostics against a small reference
or a table of literal expectations. For each major check, disable one obligation
in a throwaway copy and verify that its regression fails. Keep the pre-fix and
post-fix output, exact commands, coverage list, and measured timings with the
implementation receipt. Run a sub-minute end-to-end trial before scaling. Change
only inventory size for the scale measurement.

## Definition of Done

Every requirement has a passing public acceptance check. Each confirmed gap has
a failing counterexample and a valid control. The compiler profile and the
opt-in graph check each have a usable command and an explicit scope. The example
runs from boundary validation through adapter execution. Final CI and
installed-plugin checks pass locally. Record any unsupported graph case and each
deferred default migration with measured evidence and its owner. Keep each
completed unit in its own local commit.
