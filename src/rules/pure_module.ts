// @light-fp adapter -- a lint rule adapts Deno's visitor API: it reports through a
// void callback and is driven by mutation it does not own.
import { bindingOf, patternNames, rootOf, type SyntaxNode } from "../ast.ts";
import { layerOf } from "../layer.ts";

const FUNCTION_SCOPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "MethodDefinition",
  "StaticBlock",
]);

const IMPORT_EXECUTIONS = new Set([
  "CallExpression",
  "NewExpression",
  "TaggedTemplateExpression",
]);

const CONTROL_FLOW: Readonly<Record<string, string>> = {
  IfStatement: "a branch",
  ForStatement: "a loop",
  ForOfStatement: "a loop",
  ForInStatement: "a loop",
  WhileStatement: "a loop",
  DoWhileStatement: "a loop",
  SwitchStatement: "a switch",
  TryStatement: "a try block",
  LabeledStatement: "a labeled statement",
  BlockStatement: "a bare block",
};

/** The synchronous functions that a module-level statement declares by name. */
const builderNames = (
  statement: Deno.lint.Node | null,
): readonly string[] => {
  if (statement?.type === "FunctionDeclaration") {
    return statement.id && !statement.async ? [statement.id.name] : [];
  }
  if (statement?.type !== "VariableDeclaration" || statement.kind !== "const") {
    return [];
  }
  return statement.declarations.flatMap(({ id, init }) =>
    id.type === "Identifier" &&
      (init?.type === "ArrowFunctionExpression" ||
        init?.type === "FunctionExpression") &&
      !init.async
      ? [id.name]
      : []
  );
};

/**
 * True when the module declares or imports the binding of `name` at `node`.
 * `bindingOf` finds the name of a function declaration in the function itself,
 * but the enclosing scope declares that name.
 */
const isModuleBinding = (node: SyntaxNode, name: string): boolean => {
  const scope = bindingOf(node, name)?.scope;
  if (scope?.type !== "FunctionDeclaration") return scope?.type === "Program";
  return !scope.params.some((param) => patternNames(param).includes(name)) &&
    isModuleBinding(scope, name);
};

/**
 * `light-fp/pure-module`: importing a domain module runs nothing. Reports
 * module-level `let` and `var`, top-level `await` and control flow, and calls,
 * construction, or tagged templates that execute at module scope, including
 * inside exported initializers. Anything inside a function body is fine.
 *
 * One call is allowed: an initializer can call a synchronous function that the
 * same file declares. The other rules check the body of that function here, so
 * the call computes a constant, such as a lookup table.
 *
 * A function keeps no state in the module. The rule reports an assignment, an
 * update, or a `delete` in a function on a member of a module declaration or of
 * an import. It does not follow an alias. It does not see a mutating method
 * call, or a member in a destructuring pattern or a loop head.
 */
export const pureModule: Deno.lint.Rule = {
  create(context) {
    if (layerOf(context.filename, context.sourceCode) === "adapter") return {};

    // Module scope means no enclosing function. Testing the direct parent for
    // `Program` never works for an expression: a top-level `await` sits inside a
    // declarator, several nodes down from Program.
    const atModuleScope = (ancestors: readonly Deno.lint.Node[]) =>
      !ancestors.some((ancestor) => FUNCTION_SCOPES.has(ancestor.type));

    // Statements need one condition more. Only the outermost offending statement
    // is worth reporting: a bare call inside a top-level `if` is one problem, the
    // `if`, not two. So the statement must also sit directly in the module body,
    // looking through the export wrapper.
    const isModuleStatement = (node: Deno.lint.Node) => {
      const ancestors = context.sourceCode.getAncestors(node);
      if (!atModuleScope(ancestors)) return false;
      const parent = ancestors.at(-1);
      if (!parent) return false;
      return parent.type === "Program" ||
        parent.type === "ExportNamedDeclaration" ||
        parent.type === "ExportDefaultDeclaration";
    };

    const report = (node: Deno.lint.Node, message: string, hint: string) => {
      if (!isModuleStatement(node)) return;
      context.report({ node, message, hint });
    };

    const controlFlow = (node: Deno.lint.Node) => {
      const what = CONTROL_FLOW[node.type];
      if (!what) return;
      report(
        node,
        `A domain module must not run ${what} at load time.`,
        "A domain module declares; main.ts runs. Move this into a function.",
      );
    };

    const localBuilders = new Set(
      context.sourceCode.ast.body.flatMap((statement) =>
        builderNames(
          statement.type === "ExportNamedDeclaration"
            ? statement.declaration
            : statement,
        )
      ),
    );

    const callsLocalBuilder = (node: Deno.lint.Node): boolean =>
      node.type === "CallExpression" && node.callee.type === "Identifier" &&
      localBuilders.has(node.callee.name);

    // One initializer is one problem, so a call in an argument reports the
    // outermost call, where one suppression covers it.
    const reported = new Set<Deno.lint.Node>();

    const runsOnImport = (node: Deno.lint.Node) => {
      const ancestors = context.sourceCode.getAncestors(node);
      if (!atModuleScope(ancestors) || callsLocalBuilder(node)) return;
      const coveredByAncestor = ancestors.some((ancestor) =>
        ancestor.type === "ExpressionStatement" ||
        ancestor.type === "AwaitExpression" ||
        CONTROL_FLOW[ancestor.type] !== undefined
      );
      const outermost =
        ancestors.find((ancestor) => IMPORT_EXECUTIONS.has(ancestor.type)) ??
          node;
      if (coveredByAncestor || reported.has(outermost)) return;
      reported.add(outermost);
      context.report({
        node: outermost,
        message: "A module-level expression runs when the module is imported.",
        hint:
          "Build a constant with a function that this file declares, or return the value from a function and call that function from main.ts.",
      });
    };

    const reportStateWrite = (
      node: Deno.lint.Node,
      target: Deno.lint.Node,
    ) => {
      if (target.type !== "MemberExpression") return;
      const root = rootOf(target);
      if (
        root.type !== "Identifier" ||
        atModuleScope(context.sourceCode.getAncestors(node)) ||
        !isModuleBinding(root, root.name)
      ) return;
      context.report({
        node,
        message: "A write to a module binding keeps state between calls.",
        hint: "Return the new value, or take the state as a parameter.",
      });
    };

    return {
      AssignmentExpression(node) {
        reportStateWrite(node, node.left);
      },

      UpdateExpression(node) {
        reportStateWrite(node, node.argument);
      },

      UnaryExpression(node) {
        if (node.operator === "delete") reportStateWrite(node, node.argument);
      },

      VariableDeclaration(node) {
        if (node.kind === "const") return;
        report(
          node,
          `Module-level \`${node.kind}\` is shared mutable state.`,
          "Return the value from a function so each caller gets its own.",
        );
      },

      ExpressionStatement(node) {
        report(
          node,
          "A bare statement at module scope runs on import.",
          "A domain module declares; main.ts runs.",
        );
      },

      AwaitExpression(node) {
        // An expression, not a statement, so it uses the looser predicate.
        if (!atModuleScope(context.sourceCode.getAncestors(node))) return;
        context.report({
          node,
          message: "Top-level await runs work when the module is imported.",
          hint:
            "Return the promise from a function, or await it in an adapter.",
        });
      },

      CallExpression: runsOnImport,
      NewExpression: runsOnImport,
      TaggedTemplateExpression: runsOnImport,

      IfStatement: controlFlow,
      ForStatement: controlFlow,
      ForOfStatement: controlFlow,
      ForInStatement: controlFlow,
      WhileStatement: controlFlow,
      DoWhileStatement: controlFlow,
      SwitchStatement: controlFlow,
      TryStatement: controlFlow,
      LabeledStatement: controlFlow,
      BlockStatement: controlFlow,
    };
  },
};
