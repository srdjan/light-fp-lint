// @light-fp adapter -- a lint rule adapts Deno's visitor API: it reports through a
// void callback and is driven by mutation it does not own.
import { memberName, type SyntaxNode, valueBindingQuery } from "../ast.ts";

/** Host objects whose promises reject when the outside world fails. */
const HOST_APIS = new Set(["Deno", "fetch", "crypto"]);

const FUNCTIONS = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);

const typeArgument = (
  node: Deno.lint.Node | undefined,
  name: string,
): Deno.lint.Node | undefined =>
  node?.type === "TSTypeReference" && node.typeName.type === "Identifier" &&
    node.typeName.name === name
    ? node.typeArguments?.params[0]
    : undefined;

const promisesResult = (fn: SyntaxNode): boolean =>
  "returnType" in fn &&
  typeArgument(
      typeArgument(fn.returnType?.typeAnnotation, "Promise"),
      "Result",
    ) !== undefined;

const handlesRejection = (call: Deno.lint.CallExpression): boolean => {
  if (call.callee.type !== "MemberExpression") return false;
  const member = memberName(call.callee);
  return member === "catch" || (member === "then" && call.arguments.length > 1);
};

/** The name a call chain starts from, unless a link handles the rejection. */
const chainRoot = (
  node: Deno.lint.Node,
): Deno.lint.Identifier | undefined => {
  switch (node.type) {
    case "Identifier":
      return node;
    case "MemberExpression":
      return chainRoot(node.object);
    case "NewExpression":
      return chainRoot(node.callee);
    case "CallExpression":
      return handlesRejection(node) ? undefined : chainRoot(node.callee);
    default:
      return undefined;
  }
};

/**
 * `light-fp/no-hidden-rejection`: a function that declares
 * `Promise<Result<...>>` promises its caller a value for each failure. An
 * `await` of a host API outside a `try` breaks that promise: the call rejects,
 * and the caller that matches on the Result never sees the failure. Only host
 * APIs count, because the syntax of any other call does not show whether it
 * already returns a Result. The rule runs in every layer, and adapters need it
 * most, because no other rule limits their effects.
 */
export const noHiddenRejection: Deno.lint.Rule = {
  create(context) {
    let isBound: ((node: Deno.lint.Identifier) => boolean) | undefined;

    const leavesResultFunction = (node: Deno.lint.Node): boolean => {
      const ancestors = context.sourceCode.getAncestors(node);
      for (const [index, ancestor] of [...ancestors.entries()].reverse()) {
        if (FUNCTIONS.has(ancestor.type)) return promisesResult(ancestor);
        if (
          ancestor.type === "TryStatement" && ancestor.handler &&
          ancestor.block === (ancestors[index + 1] ?? node)
        ) return false;
      }
      return false;
    };

    const check = (node: Deno.lint.Node, awaited: Deno.lint.Node) => {
      const root = chainRoot(awaited);
      if (
        !root || !HOST_APIS.has(root.name) ||
        (isBound ??= valueBindingQuery(context.sourceCode))(root)
      ) return;
      if (!leavesResultFunction(node)) return;
      context.report({
        node: awaited,
        message:
          "This await can reject, but the function promises a Result for each failure.",
        hint:
          "Await it in a `try` and return the failure from `catch`, or pass it to the prelude's handleThrow.",
      });
    };

    return {
      AwaitExpression(node) {
        check(node, node.argument);
      },
      ForOfStatement(node) {
        if (node.await) check(node, node.right);
      },
    };
  },
};
