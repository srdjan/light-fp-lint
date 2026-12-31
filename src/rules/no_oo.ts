// @light-fp adapter -- a lint rule adapts Deno's visitor API: it reports through a
// void callback and is driven by mutation it does not own.
import { layerOf } from "../layer.ts";

const HOOK_KEYS: ReadonlySet<string> = new Set([
  "valueOf",
  "toString",
  "toJSON",
  "then",
]);

const PLAIN_RECORD_HINT =
  "Build a plain record with explicit fields, and expose behavior as functions.";

/** The name of an identifier key or a static/computed string-literal key. */
const staticKeyName = (
  node:
    | Deno.lint.Property
    | Deno.lint.TSPropertySignature
    | Deno.lint.TSMethodSignature,
): string | undefined => {
  if (!node.computed && node.key.type === "Identifier") return node.key.name;
  return node.key.type === "Literal" && typeof node.key.value === "string"
    ? node.key.value
    : undefined;
};

const MODEL_HINT =
  "Model data as a `type`, behavior as functions, and variants as a tagged union.";

/**
 * `light-fp/no-oo`: the domain keeps data and behavior apart. Reports
 * non-ambient class declarations and class expressions, `this` expressions,
 * `this` parameters, and `this` types, `enum`,
 * non-ambient `namespace`, decorators, parameter properties, and object-literal
 * `get` and `set` accessors, the keys `valueOf`, `toString`, `toJSON`, and
 * `then` in records and types, accessor signatures in types, and `__proto__`
 * keys. The three `this` checks also run in adapter files.
 */
export const noOo: Deno.lint.Rule = {
  create(context) {
    const adapter = layerOf(context.filename, context.sourceCode) === "adapter";

    const report = (node: Deno.lint.Node, message: string, hint = MODEL_HINT) =>
      context.report({ node, message, hint });

    const isAmbientDeclaration = (node: Deno.lint.Node): boolean =>
      ((node.type === "TSModuleDeclaration" ||
        node.type === "TSInterfaceDeclaration" ||
        node.type === "TSDeclareFunction" ||
        node.type === "TSEnumDeclaration" ||
        node.type === "VariableDeclaration" ||
        node.type === "TSTypeAliasDeclaration") &&
        node.declare === true) ||
      (node.type === "ClassDeclaration" &&
        (node.declare === true ||
          /^declare\b/.test(context.sourceCode.getText(node))));

    const inAmbientDeclaration = (node: Deno.lint.Node): boolean =>
      context.sourceCode.getAncestors(node).some(isAmbientDeclaration);

    const reportClass = (node: Deno.lint.Node) => {
      if (isAmbientDeclaration(node) || inAmbientDeclaration(node)) return;
      report(
        node,
        "Classes bundle data with behavior, which the domain keeps apart.",
      );
    };

    const reportHook = (
      node:
        | Deno.lint.Property
        | Deno.lint.TSPropertySignature
        | Deno.lint.TSMethodSignature,
    ) => {
      const name = staticKeyName(node);
      if (name === undefined || !HOOK_KEYS.has(name)) return;
      report(
        node,
        `A \`${name}\` field makes an operator call a hidden function.`,
        "Give the conversion its own function name, and call it where the value is converted.",
      );
    };

    const reportSignature = (
      node: Deno.lint.TSPropertySignature | Deno.lint.TSMethodSignature,
    ) => {
      if (!inAmbientDeclaration(node)) reportHook(node);
    };

    // `this` is dynamic binding in every layer, so adapters get these too.
    const thisVisitors: Deno.lint.LintVisitor = {
      ThisExpression(node) {
        report(
          node,
          "`this` depends on how a function is called.",
          "Pass what the function needs as a parameter.",
        );
      },

      // A `this` parameter is an Identifier named `this` in the first
      // parameter position; a field or member named `this` is not.
      Identifier(node) {
        if (node.name !== "this") return;
        const owner = node.parent;
        const params: unknown = "params" in owner ? owner.params : undefined;
        if (
          !Array.isArray(params) || params[0] !== node ||
          inAmbientDeclaration(node)
        ) return;
        report(
          node,
          "A `this` parameter makes the function depend on how it is called.",
          "Pass what the function needs as a parameter.",
        );
      },

      TSThisType(node) {
        if (inAmbientDeclaration(node)) return;
        report(
          node,
          "A `this` type depends on the receiver of each call.",
          "Write the type that the member uses.",
        );
      },
    };
    if (adapter) return thisVisitors;

    return {
      ...thisVisitors,
      ClassDeclaration: reportClass,
      ClassExpression: reportClass,

      TSEnumDeclaration(node) {
        if (node.declare || inAmbientDeclaration(node)) return;
        report(
          node,
          "`enum` creates a runtime value and a type that disagree.",
          'Use a union of string literals: `type Status = "open" | "closed"`.',
        );
      },

      TSModuleDeclaration(node) {
        // `declare global` and other ambient declarations stay legal.
        if (node.declare) return;
        report(
          node,
          "`namespace` is a second module system.",
          "Use a module: one file, named exports.",
        );
      },

      Decorator(node) {
        report(
          node,
          "Decorators apply behavior implicitly.",
          "Call the wrapping function where the value is built, so the wiring is visible.",
        );
      },

      TSParameterProperty(node) {
        report(
          node,
          "A parameter property declares hidden state on a class.",
          MODEL_HINT,
        );
      },

      Property(node) {
        if (node.kind === "get" || node.kind === "set") {
          report(
            node,
            "An accessor hides computation behind what looks like a field.",
            "Expose a plain function so the cost of the call is visible at the call site.",
          );
          return;
        }
        if (node.parent.type !== "ObjectExpression") return;
        if (staticKeyName(node) === "__proto__") {
          report(
            node,
            "A `__proto__` field gives the record a hidden parent.",
            PLAIN_RECORD_HINT,
          );
          return;
        }
        reportHook(node);
      },

      TSPropertySignature: reportSignature,

      TSMethodSignature(node) {
        if (node.kind === "get" || node.kind === "set") {
          if (inAmbientDeclaration(node)) return;
          report(
            node,
            "An accessor signature hides computation behind what looks like a field.",
            PLAIN_RECORD_HINT,
          );
          return;
        }
        reportSignature(node);
      },
    };
  },
};
