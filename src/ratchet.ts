// Adoption support: freeze today's violations, forbid new ones.
//
// A lint rule cannot hold state between files, let alone between runs, and
// reading a baseline from inside a plugin would make the same file lint
// differently in the editor and in CI. `Deno.lint.runPlugin` works inside
// `deno test`, where file access is ordinary, so the ratchet lives there.
//
// This module is domain code and passes the gate with no exemption. Counting
// diagnostics means calling `Deno.lint.runPlugin`, which is an ambient effect,
// so it arrives as a capability instead: the caller supplies the counter, and
// this module stays a pure function from measurements to a verdict.

/** Violations per file, keyed by a repository-relative path. */
export type Baseline = Readonly<Record<string, number>>;

/** Counts the diagnostics one file produces. Supplied by the caller. */
export type CountDiagnostics = (path: string, source: string) => number;

/** The text that tells a person why a verdict failed. Empty when it passed. */
export type Explanation = string;

/** One file whose violation count moved between two measurements. */
export type FileDelta = {
  readonly file: string;
  readonly was: number;
  readonly now: number;
};

/**
 * The result of comparing a measurement against a baseline. `Improved` is a
 * failure too, because a baseline that is not tightened lets the ground that
 * was won be lost again silently.
 */
export type Verdict =
  | { readonly _tag: "Unchanged" }
  | { readonly _tag: "NothingMeasured" }
  | { readonly _tag: "Regressed"; readonly files: readonly FileDelta[] }
  | { readonly _tag: "Improved"; readonly files: readonly FileDelta[] };

/**
 * Count the violations in each file and return the result as a baseline.
 *
 * ```ts
 * import { measure } from "@srdjan/light-fp-lint";
 *
 * const baseline = measure(() => 0, [["src/cart.ts", "export const a = 1;"]]);
 * ```
 */
export function measure(
  count: CountDiagnostics,
  files: readonly (readonly [path: string, source: string])[],
): Baseline {
  return Object.fromEntries(
    files.map((entry) => [entry[0], count(entry[0], entry[1])]),
  );
}

function countOf(counts: Baseline, file: string): number {
  return Object.hasOwn(counts, file) ? (counts[file] ?? 0) : 0;
}

function deltas(baseline: Baseline, current: Baseline): readonly FileDelta[] {
  return [...Object.keys(baseline), ...Object.keys(current)]
    .toSorted()
    .filter((file, index, all) => index === 0 || all[index - 1] !== file)
    .map((file) => ({
      file: file,
      was: countOf(baseline, file),
      now: countOf(current, file),
    }))
    .filter((d) => d.was !== d.now);
}

/**
 * Compare a measurement against the committed baseline.
 *
 * A rise is a regression. A fall is also a failure, reported as `Improved`, so
 * the baseline gets tightened and the ground that was won cannot be lost again
 * without anyone noticing.
 */
export function compare(baseline: Baseline, current: Baseline): Verdict {
  if (Object.keys(current).length === 0) return { _tag: "NothingMeasured" };
  const changed = deltas(baseline, current);
  if (changed.length === 0) return { _tag: "Unchanged" };
  const worse = changed.filter((d) => d.now > d.was);
  return worse.length > 0
    ? { _tag: "Regressed", files: worse }
    : { _tag: "Improved", files: changed };
}

function listing(files: readonly FileDelta[]): string {
  return files.map((d) => `  ${d.file}: ${d.was} -> ${d.now}`).join("\n");
}

/** A message suitable for a failing test. */
export function explain(verdict: Verdict): Explanation {
  if (verdict._tag === "Unchanged") return "";
  if (verdict._tag === "NothingMeasured") {
    return "no files were measured; the ratchet proved nothing";
  }
  if (verdict._tag === "Regressed") {
    return `new violations:\n${listing(verdict.files)}`;
  }
  return `violations went down; tighten the baseline:\n${
    listing(verdict.files)
  }`;
}
