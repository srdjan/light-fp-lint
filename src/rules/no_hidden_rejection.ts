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

/** Strips transparent optional-chain and TypeScript wrapper nodes. */
const unwrap = (node: Deno.lint.Node): Deno.lint.Node => {
  let current = node;
  while (true) {
    switch (current.type) {
      case "ChainExpression":
      case "TSAsExpression":
      case "TSSatisfiesExpression":
      case "TSTypeAssertion":
      case "TSNonNullExpression":
        current = current.expression;
        break;
      default:
        return current;
    }
  }
};

const handlesRejection = (call: Deno.lint.CallExpression): boolean => {
  const callee = unwrap(call.callee);
  if (callee.type !== "MemberExpression") return false;
  const member = memberName(callee);
  return member === "catch" || (member === "then" && call.arguments.length > 1);
};

/** The identifier a call chain starts from, unwrapping transparent wrappers. */
const hostRoot = (
  node: Deno.lint.Node,
): Deno.lint.Identifier | undefined => {
  const inner = unwrap(node);
  switch (inner.type) {
    case "Identifier":
      return inner;
    case "MemberExpression":
      return hostRoot(inner.object);
    case "NewExpression":
      return hostRoot(inner.callee);
    case "CallExpression":
      return hostRoot(inner.callee);
    default:
      return undefined;
  }
};

/** The host identifier at the root of `awaited`, unless the outermost call handles rejection. */
const unhandledHostRoot = (
  awaited: Deno.lint.Node,
): Deno.lint.Identifier | undefined => {
  const outer = unwrap(awaited);
  if (outer.type === "CallExpression" && handlesRejection(outer)) {
    return undefined;
  }
  return hostRoot(outer);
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
      const root = unhandledHostRoot(awaited);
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
