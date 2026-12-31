# Plan 006: Close flat destructuring bypasses for `JSON.parse`, `Promise.reject`, and `Object.*`

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff --stat 9b23aab -- src/rules/ambient_names.ts src/rules/no_throw.ts src/rules/record_forms.ts`
> If any in-scope file changed since this plan was written, compare the Current
> state excerpts against the live code. If they mismatch, stop and report.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**:
  `advisor-plans/003-exclude-ambient-declare-from-scope-bindings.md`
- **Category**: security
- **Planned at**: commit `9b23aab` and `2026-12-31`

## Why this matters

`declaration-forms` explicitly allows flat shorthand object destructuring
(`const { a } = obj`) inside domain function bodies, and `ambient-names`
allowlists the globals `JSON`, `Promise`, and `Object`. Because `ambient-names`,
`no-throw`, and `record-forms` only check `MemberExpression` (`JSON.parse`,
`Promise.reject`, `Object.assign`), writing `const { parse } = JSON;`,
`const { reject } = Promise;`, or `const { assign, setPrototypeOf } = Object;`
inside any domain function currently passes all 21 rules with zero diagnostics.
In addition, `record-forms` still uses scope-less `localBindings()` instead of
`valueBindingQuery()` (`SEC-06`), so switching it to `valueBindingQuery()` at
the same time ensures both `MemberExpression` and destructuring checks respect
lexical value shadowing cleanly.

## Current state

- `src/rules/ambient_names.ts:127-137`:

  ```ts
  MemberExpression(node) {
    if (node.object.type !== "Identifier") return;
    if (node.object.name !== "JSON" || isBound(node.object)) return;
    if (memberName(node) !== "parse") return;
    context.report({
      node,
      message:
        "`JSON.parse` returns `any`, which erases the type of the parsed value.",
      hint:
        "Parse JSON in an adapter, and pass a validated value to the domain.",
    });
  },
  ```

- `src/rules/no_throw.ts:20-28`:

  ```ts
  MemberExpression(node) {
    if (node.object.type !== "Identifier") return;
    if (node.object.name !== "Promise" || isBound(node.object)) return;
    if (memberName(node) !== "reject") return;
    context.report({
      node,
      message: "`Promise.reject` is a throw that the next await raises.",
      hint:
        "Resolve with an err value, and put the failure in the return type.",
    });
  },
  ```

- `src/rules/record_forms.ts:28` and `src/rules/record_forms.ts:85-107`:

  ```ts
  const local = localBindings(context.sourceCode);
  ...
    MemberExpression(node) {
      if (node.object.type !== "Identifier") return;
      if (node.object.name !== "Object" || local.has("Object")) return;
      const member = memberName(node);
      ...
  ```

- Notice `src/rules/record_forms.ts` is the **only** caller of `localBindings`
  in the entire repository (`rg -n localBindings src`).
- Governance constraint (`AGENTS.md`): this changes lint rule behavior and
  requires explicit user approval before execution.

## Commands you will need

| Purpose        | Command                                                                                                        | Expected on success     |
| -------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Targeted tests | `deno test -A tests/ambient_names_test.ts tests/rules_test.ts tests/record_forms_test.ts`                      | All tests pass          |
| Typecheck      | `deno check src tests tools`                                                                                   | Exits 0                 |
| Format & lint  | `deno fmt --check && deno lint`                                                                                | Exits 0                 |
| Full suite     | `deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests` | All checks & tests pass |

## Scope

**In scope, the only files/directories to modify:**

- `src/ast.ts` - export a small shared helper `destructuredPropertyKey` (or
  `objectPatternKeyName`) to extract static property names (identifier or string
  literal, computed or non-computed) from an `ObjectPattern` `Property`
- `src/rules/ambient_names.ts` - report `ObjectPattern` destructuring of `parse`
  from unshadowed `JSON`
- `src/rules/no_throw.ts` - report `ObjectPattern` destructuring of `reject`
  from unshadowed `Promise`
- `src/rules/record_forms.ts` - switch `localBindings` to `valueBindingQuery`
  and report `ObjectPattern` destructuring of `OBJECT_MEMBERS` /
  `PROTOTYPE_MEMBERS` from unshadowed `Object`
- `tests/ambient_names_test.ts` - add regression tests for
  `const { parse } =
  JSON` (and shadowed `JSON` exemption)
- `tests/rules_test.ts` - add regression tests for `const { reject } = Promise`
  (and shadowed `Promise` exemption)
- `tests/record_forms_test.ts` - add regression tests for
  `const { assign } =
  Object`, `const { create } = Object`, shadowed `Object`
  exemption, and lexical-scope tests (`import type { Object }` and sibling
  parameter `Object` no longer hide global `Object.assign`)
- `advisor-plans/README.md` - update Plan 006 status row when complete

**Out of scope, do not touch even if related:**

- `src/rules/declaration_forms.ts` - flat shorthand destructuring remains
  allowed in general
- Removing `localBindings` export from `src/ast.ts` - defer removal if anything
  else might import it, or remove only if unused across `src/` and `tests/`
  (verified: unused in `tests/`, only `record_forms.ts` imports it; keeping or
  removing cleanly in `src/ast.ts` is fine because `src/ast.ts` is not a package
  export in `deno.json`)

## Git/workflow guidance

- Branch name: work directly on local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `fix(rules): report destructured reads of banned global members`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Add static pattern-key helper in `src/ast.ts`

In `src/ast.ts`, next to `memberName`, add a small helper:

```ts
/** Static property name read by an object-pattern property (`{ a }`, `{ "a": b }`, `{ ["a"]: b }`). */
export const patternPropertyName = (
  property: Deno.lint.ObjectPattern["properties"][number],
): string | undefined => {
  if (property.type !== "Property") return undefined;
  if (!property.computed && property.key.type === "Identifier") {
    return property.key.name;
  }
  return property.key.type === "Literal" &&
      typeof property.key.value === "string"
    ? property.key.value
    : undefined;
};
```

Also add a small helper to yield matching properties for a given target global:

```ts
export const destructuredMembersOf = (
  pattern: Deno.lint.Node,
  source: Deno.lint.Node | null | undefined,
  globalName: string,
  isBound: (node: Deno.lint.Identifier) => boolean,
): readonly { readonly node: Deno.lint.Property; readonly name: string }[] => {
  if (
    pattern.type !== "ObjectPattern" ||
    source?.type !== "Identifier" ||
    source.name !== globalName ||
    isBound(source)
  ) return [];
  const matches: {
    readonly node: Deno.lint.Property;
    readonly name: string;
  }[] = [];
  for (const property of pattern.properties) {
    if (property.type !== "Property") continue;
    const name = patternPropertyName(property);
    if (name !== undefined) matches.push({ node: property, name });
  }
  return matches;
};
```

### Step 2: Check `VariableDeclarator` and `AssignmentExpression` in the three rules

1. In `src/rules/ambient_names.ts`:
   - Extract `reportJsonParse(node: Deno.lint.Node)` with the existing message
     and hint.
   - Visit `VariableDeclarator(node)` and `AssignmentExpression(node)`: for each
     `{ node: prop, name }` from
     `destructuredMembersOf(target, source, "JSON", isBound)`, if
     `name === "parse"`, call `reportJsonParse(prop)`.
2. In `src/rules/no_throw.ts`:
   - Extract `reportPromiseReject(node: Deno.lint.Node)` with the existing
     message and hint.
   - Visit `VariableDeclarator(node)` and `AssignmentExpression(node)`: for each
     `{ node: prop, name }` from
     `destructuredMembersOf(target, source, "Promise", isBound)`, if
     `name === "reject"`, call `reportPromiseReject(prop)`.
3. In `src/rules/record_forms.ts`:
   - Replace `localBindings(context.sourceCode)` with
     `const isBound = valueBindingQuery(context.sourceCode);`.
   - In `MemberExpression(node)`, replace `local.has("Object")` with
     `isBound(node.object)`.
   - Extract `reportObjectMember(node: Deno.lint.Node, member: string)` with the
     existing messages and hints for `OBJECT_MEMBERS` and `PROTOTYPE_MEMBERS`.
   - Visit `VariableDeclarator(node)` and `AssignmentExpression(node)`: for each
     `{ node: prop, name }` from
     `destructuredMembersOf(target, source, "Object", isBound)`, call
     `reportObjectMember(prop, name)`.

**Verify**:
`deno check src tests tools && deno test -A tests/ambient_names_test.ts tests/rules_test.ts tests/record_forms_test.ts`
-> exits 0.

### Step 3: Add regression tests

1. `tests/ambient_names_test.ts`:
   - `export function f(s: string): unknown { const { parse } = JSON; return parse(s); }`
     -> reports `ambient-names` with the `JSON.parse` message.
   - `export function f(s: string): string { const { stringify } = JSON; return stringify(s); }`
     -> 0 diagnostics (allowed member).
   - `export function f(JSON: { parse: (s: string) => number }, s: string): number { const { parse } = JSON; return parse(s); }`
     -> 0 diagnostics (shadowed).
2. `tests/rules_test.ts` (`no-throw` group):
   - `export function f(): Promise<never> { const { reject } = Promise; return reject("x"); }`
     -> `fires("no-throw")`.
   - `export function f(): Promise<number> { const { resolve } = Promise; return resolve(1); }`
     -> silent.
   - `export function f(Promise: { reject: (x: string) => number }): number { const { reject } = Promise; return reject("x"); }`
     -> silent.
3. `tests/record_forms_test.ts`:
   - `export function f(a: object, b: object): object { const { assign } = Object; return assign(a, b); }`
     -> reports `record-forms`.
   - `export function f(a: object): object { const { create } = Object; return create(a); }`
     -> reports `record-forms`.
   - `export function f(a: object): readonly string[] { const { keys } = Object; return keys(a); }`
     -> 0 diagnostics.
   - `import type { Object } from "./t.ts"; export const f = (a: object, b: object): object => Object.assign(a, b);`
     -> reports `record-forms` (closes `SEC-06`).
   - `function other(Object: number): number { return Object; } export const f = (a: object, b: object): object => Object.assign(a, b);`
     -> reports `record-forms` (closes `SEC-06`).

**Verify**:
`deno fmt --check && deno check src tests tools && deno lint && deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`
-> exits 0.

## Test plan

- Regression tests in `tests/ambient_names_test.ts`, `tests/rules_test.ts`, and
  `tests/record_forms_test.ts` covering banned destructured members, allowed
  destructured members (`stringify`, `resolve`, `keys`), shadowed locals, and
  lexical-scope precision for `Object`.
- Verification command: `LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`

## Done criteria

All must hold:

- [ ] Explicit user approval recorded for this rule change (per `AGENTS.md`)
- [ ] `const { parse } = JSON`, `const { reject } = Promise`, and
      `const { assign } = Object` are reported by their respective rules
- [ ] `record-forms` uses `valueBindingQuery` instead of scope-less
      `localBindings`
- [ ] `deno fmt --check && deno check src tests tools && deno lint` exits 0
- [ ] `deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`
      exits 0
- [ ] No files outside the in-scope list are modified
- [ ] `advisor-plans/README.md` status row for Plan 006 updated to `DONE`

## STOP conditions

Stop and report back if:

- The user has not explicitly approved executing this rule change (per
  `AGENTS.md`).
- Plan 003 has not been executed first (verify `src/ast.ts` drift before
  editing).
- Any existing test in `tests/record_forms_test.ts` expects
  `import type {
  Object }` or a sibling scope binding to suppress
  `Object.assign`.
- A step's verification fails twice after reasonable local correction.

## Maintenance notes

- Note that `const obj = Object; const { assign } = obj;` (two-step aliasing of
  `JSON`/`Promise`/`Object`) remains a known syntactic limit unless alias
  tracking is added; document if encountered in real usage.
- Plan 007 builds on `src/ast.ts` and benefits directly from `record_forms.ts`
  sharing `valueBindingQuery`.
