// @light-fp adapter -- a lint rule adapts Deno's visitor API: it reports through a
// void callback and is driven by mutation it does not own.
import {
  bindingOf,
  childValuesOf,
  isNode,
  memberName,
  rootOf,
  type SyntaxNode,
} from "../ast.ts";
import { isDomain } from "../layer.ts";

const MUTATING_METHODS: readonly string[] = [
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "sort",
  "reverse",
  "fill",
  "copyWithin",
  "set",
  "add",
  "delete",
  "clear",
];

const LIVE_MESSAGE =
  "A loop body changes the collection that the loop iterates.";
const LIVE_HINT = "Read one collection and build the changed one separately.";

/**
 * A read chain after `const` aliases are followed: the scope that declares
 * its root, undefined for a free name, and the chain text from that root.
 */
type Place = { readonly scope: SyntaxNode | undefined; readonly text: string };

const samePlace = (a: Place | undefined, b: Place): boolean =>
  a !== undefined && a.scope === b.scope && a.text === b.text;

/** Alias hops followed before the rule stops, so a cycle of names ends. */
const MAX_ALIAS_HOPS = 8;

const JUMP_BOUNDARIES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "StaticBlock",
]);

const LOOP_STATEMENTS = new Set([
  "ForOfStatement",
  "ForStatement",
  "ForInStatement",
  "WhileStatement",
  "DoWhileStatement",
]);

const containsEscapingJump = (
  value: unknown,
  inNestedLoop: boolean,
  inNestedSwitch: boolean,
): boolean => {
  if (Array.isArray(value)) {
    return value.some((item) =>
      containsEscapingJump(item, inNestedLoop, inNestedSwitch)
    );
  }
  if (!isNode(value) || JUMP_BOUNDARIES.has(value.type)) return false;
  if (value.type === "BreakStatement") {
    return value.label !== null || (!inNestedLoop && !inNestedSwitch);
  }
  if (value.type === "ContinueStatement") {
    return value.label !== null || !inNestedLoop;
  }
  const nextLoop = inNestedLoop || LOOP_STATEMENTS.has(value.type);
  const nextSwitch = inNestedSwitch || value.type === "SwitchStatement";
  return childValuesOf(value).some((child) =>
    containsEscapingJump(child, nextLoop, nextSwitch)
  );
};

const readChainText = (node: Deno.lint.Node): string | undefined => {
  if (node.type === "Identifier") return node.name;
  if (
    node.type === "MemberExpression" && !node.computed &&
    node.property.type === "Identifier"
  ) {
    const object = readChainText(node.object);
    return object === undefined ? undefined : `${object}.${node.property.name}`;
  }
  return undefined;
};

const alwaysReturns = (node: Deno.lint.Node): boolean => {
  if (node.type === "ReturnStatement") return true;
  if (node.type === "BlockStatement") {
    const last = node.body.at(-1);
    return last !== undefined && alwaysReturns(last);
  }
  if (node.type === "IfStatement") {
    return node.alternate !== null && alwaysReturns(node.consequent) &&
      alwaysReturns(node.alternate);
  }
  return false;
};

const isReturnTerminating = (node: Deno.lint.SwitchStatement): boolean => {
  const finalCase = node.cases.at(-1);
  if (finalCase === undefined || finalCase.consequent.length === 0) {
    return false;
  }
  if (containsEscapingJump(node.cases, false, false)) return false;
  return node.cases.every((switchCase) => {
    const finalStatement = switchCase.consequent.at(-1);
    return finalStatement === undefined || alwaysReturns(finalStatement);
  });
};

/**
 * `light-fp/statement-forms`: domain code branches with `if`, a lookup, or a
 * return-terminating `switch`, and iterates a finite collection with `for...of`.
 * Fallthrough switches, unbounded loops, labels, and loops that change their
 * own collection hide the control flow from the reader.
 */
export const statementForms: Deno.lint.Rule = {
  create(context) {
    if (!isDomain(context.filename, context.sourceCode)) return {};

    /** The place that a read chain names. The result is undefined for any other expression and past the hop limit. */
    const placeOf = (
      node: Deno.lint.Node,
      hops: number,
    ): Place | undefined => {
      const root = rootOf(node);
      const text = readChainText(node);
      if (hops === 0 || text === undefined || root.type !== "Identifier") {
        return undefined;
      }
      const binding = bindingOf(root, root.name);
      if (binding?.alias === undefined) return { scope: binding?.scope, text };
      const aliased = placeOf(binding.alias, hops - 1);
      const member = binding.member === undefined ? "" : `.${binding.member}`;
      return aliased === undefined ? undefined : {
        scope: aliased.scope,
        text: aliased.text + member + text.slice(root.name.length),
      };
    };

    /** True when `node` sits in the body of a `for...of` over `place`. */
    const isInLoopOver = (
      node: Deno.lint.Node | Deno.lint.TSParameterProperty,
      place: Place,
    ): boolean => {
      if (
        node.type === "Program" || node.type === "Line" ||
        node.type === "Block"
      ) {
        return false;
      }
      const parent = node.parent;
      if (
        parent.type === "ForOfStatement" && parent.body === node &&
        samePlace(placeOf(parent.right, MAX_ALIAS_HOPS), place)
      ) {
        return true;
      }
      return isInLoopOver(parent, place);
    };

    const reportLive = (
      node: Deno.lint.Node,
      target: Deno.lint.Node,
    ): void => {
      const place = placeOf(target, MAX_ALIAS_HOPS);
      if (place === undefined || !isInLoopOver(node, place)) return;
      context.report({ node, message: LIVE_MESSAGE, hint: LIVE_HINT });
    };

    const reportMemberWrite = (
      node: Deno.lint.Node,
      target: Deno.lint.Node,
    ): void => {
      if (target.type === "MemberExpression") reportLive(node, target.object);
    };

    return {
      LabeledStatement(node) {
        context.report({
          node,
          message: "A label makes `break` and `continue` jump across loops.",
          hint:
            "Use a conditional, or move the loop into a function and return.",
        });
      },

      SwitchStatement(node) {
        if (isReturnTerminating(node)) return;
        context.report({
          node,
          message: "A `switch` has fallthrough or a non-returning case.",
          hint:
            "End every case group with an unconditional return, or use `if`/`else`.",
        });
      },

      WhileStatement(node) {
        context.report({
          node,
          message: "A `while` loop has no bound on its iterations.",
          hint: "Iterate a finite collection with `for...of`.",
        });
      },

      DoWhileStatement(node) {
        context.report({
          node,
          message: "A `do...while` loop has no bound on its iterations.",
          hint: "Iterate a finite collection with `for...of`.",
        });
      },

      ForStatement(node) {
        context.report({
          node,
          message: "A C-style `for` loop manages its own counter.",
          hint:
            "Iterate the collection with `for...of`, or the indices with `for (const i of xs.keys())`.",
        });
      },

      ForInStatement(node) {
        context.report({
          node,
          message:
            "A `for...in` loop walks inherited keys in an unspecified order.",
          hint: "Write `for (const key of Object.keys(record))`.",
        });
      },

      WithStatement(node) {
        context.report({
          node,
          message:
            "A `with` block resolves names through an object at run time, not through the lexical scope.",
          hint: "Read each field by name, such as `record.field`.",
        });
      },

      ForOfStatement(node) {
        if (!node.await) return;
        context.report({
          node,
          message: "`for await` awaits a hidden iterator call on every pass.",
          hint:
            "Collect the items in an adapter, or pass each item to a pure step function.",
        });
      },

      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression") return;
        const name = memberName(callee);
        if (name === undefined || !MUTATING_METHODS.includes(name)) return;
        reportLive(node, callee.object);
      },

      AssignmentExpression(node) {
        reportMemberWrite(node, node.left);
      },

      UpdateExpression(node) {
        reportMemberWrite(node, node.argument);
      },

      UnaryExpression(node) {
        if (node.operator === "delete") reportMemberWrite(node, node.argument);
      },
    };
  },
};
