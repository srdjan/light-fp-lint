// @light-fp adapter -- a lint rule adapts Deno's visitor API: it reports through a
// void callback and is driven by mutation it does not own.
import { memberName, type SyntaxNode } from "../ast.ts";
import { isDomain } from "../layer.ts";

type ParameterOwner =
  | Deno.lint.FunctionDeclaration
  | Deno.lint.FunctionExpression
  | Deno.lint.ArrowFunctionExpression
  | Deno.lint.TSDeclareFunction
  | Deno.lint.TSFunctionType
  | Deno.lint.TSMethodSignature
  | Deno.lint.TSCallSignatureDeclaration
  | Deno.lint.TSConstructSignatureDeclaration;

type TypeMember =
  | Deno.lint.TSTypeLiteral["members"][number]
  | Deno.lint.TSInterfaceBody["body"][number];

const callHelpers: ReadonlySet<string> = new Set(["call", "apply", "bind"]);

// The `?` of an optional member, after any whitespace and comments.
const optionalMarker = /^((?:\s|\/\*[\s\S]*?\*\/|\/\/[^\r\n\u2028\u2029]*)*)\?/;

function isAmbient(
  node: Deno.lint.TSDeclareFunction | Deno.lint.TSMethodSignature,
): boolean {
  let ancestor: SyntaxNode = node.parent;
  while (
    ancestor.type !== "Program" && ancestor.type !== "Line" &&
    ancestor.type !== "Block"
  ) {
    if (
      (ancestor.type === "TSModuleDeclaration" ||
        ancestor.type === "TSInterfaceDeclaration") && ancestor.declare
    ) {
      return true;
    }
    ancestor = ancestor.parent;
  }
  return false;
}

function methodKey(node: Deno.lint.TSMethodSignature): string | undefined {
  if (node.computed || node.kind !== "method") return undefined;
  if (node.key.type === "Identifier") return node.key.name;
  if (node.key.type === "Literal" && typeof node.key.value === "string") {
    return node.key.value;
  }
  return undefined;
}

/** The readonly function property that states what a method signature states. */
function functionProperty(
  member: Deno.lint.TSMethodSignature,
  returnType: Deno.lint.TSTypeAnnotation,
  text: string,
): string {
  const key = text.slice(...member.key.range);
  const head = text.slice(member.key.range[1], returnType.range[0]);
  const signature = member.optional ? head.replace(optionalMarker, "$1") : head;
  // A line comment before the `:` needs the line break that follows it.
  const gap = signature.trimEnd() === signature ? " " : "";
  const result = text.slice(returnType.range[0] + 1, returnType.range[1]);
  return `readonly ${key}${
    member.optional ? "?" : ""
  }: ${signature.trimStart()}${gap}=> ${result.trimStart()}`;
}

function isAnnotated(param: Deno.lint.Parameter): boolean {
  switch (param.type) {
    case "AssignmentPattern":
      return param.left.typeAnnotation !== undefined;
    case "TSParameterProperty":
      return true;
    default:
      return param.typeAnnotation !== undefined;
  }
}

/**
 * `light-fp/function-forms`: domain code declares each function with a name and
 * a full signature. Each call states its arguments one by one. A function
 * expression, a generator, a default, optional, or rest parameter, and a
 * call-site spread each hide part of a function's contract from its reader. A
 * method signature turns off the strict check of its parameters.
 */
export const functionForms: Deno.lint.Rule = {
  create(context) {
    if (!isDomain(context.filename, context.sourceCode)) return {};

    const reportParams = (node: ParameterOwner): void => {
      for (const param of node.params) {
        if (param.type === "AssignmentPattern") {
          context.report({
            node: param,
            message: "A default parameter hides a branch in the signature.",
            hint:
              "Accept `name: T | undefined` and resolve it in the body, for example `const resolved = name ?? fallback;`.",
          });
        } else if (
          (param.type === "Identifier" || param.type === "ArrayPattern" ||
            param.type === "ObjectPattern") && param.optional
        ) {
          context.report({
            node: param,
            message: "An optional parameter lets a caller omit an argument.",
            hint: "Write `name: T | undefined`.",
          });
        } else if (param.type === "RestElement") {
          context.report({
            node: param,
            message:
              "A rest parameter collects an unknown number of arguments.",
            hint: "Accept an explicit array parameter.",
          });
        }
      }
    };

    const reportGenerator = (
      node: Deno.lint.FunctionDeclaration | Deno.lint.FunctionExpression,
    ): void => {
      context.report({
        node,
        message: "A generator keeps state between calls.",
        hint: "Return an array.",
      });
    };

    const reportMethod = (member: Deno.lint.TSMethodSignature): void => {
      const returnType = member.returnType;
      context.report({
        node: member,
        message:
          "A method signature turns off the strict check of its parameters.",
        hint:
          "Write a property that holds a function, such as `readonly run: (x: T) => R`.",
        ...(member.computed || returnType === undefined ? {} : {
          fix: (fixer: Deno.lint.Fixer) =>
            fixer.replaceTextRange(
              [member.range[0], returnType.range[1]],
              functionProperty(member, returnType, context.sourceCode.text),
            ),
        }),
      });
    };

    // A repeated name is an overload, so it gets the overload report only.
    const reportMembers = (members: readonly TypeMember[]): void => {
      const seen = new Set<string>();
      const repeated = new Set<string>();
      let hasCallSignature = false;
      for (const member of members) {
        if (member.type === "TSCallSignatureDeclaration") {
          if (hasCallSignature) reportOverload(member);
          hasCallSignature = true;
        } else if (member.type === "TSMethodSignature") {
          const key = methodKey(member);
          if (key === undefined) continue;
          if (seen.has(key)) {
            reportOverload(member);
            repeated.add(key);
          }
          seen.add(key);
        }
      }
      for (const member of members) {
        if (member.type !== "TSMethodSignature" || member.kind !== "method") {
          continue;
        }
        const key = methodKey(member);
        if (key !== undefined && repeated.has(key)) continue;
        if (!isAmbient(member)) reportMethod(member);
      }
    };

    const reportOverload = (node: Deno.lint.Node): void => {
      context.report({
        node,
        message: "An overload gives one function name several signatures.",
        hint:
          "Give each signature its own function name, or accept one union parameter.",
      });
    };

    return {
      FunctionDeclaration(node) {
        reportParams(node);
        if (node.generator) reportGenerator(node);
        if (node.returnType === undefined || !node.params.every(isAnnotated)) {
          context.report({
            node,
            message:
              "A function declaration lacks a type on a parameter or on its return value.",
            hint: "Annotate each parameter and the return type.",
          });
        }
      },

      FunctionExpression(node) {
        reportParams(node);
        if (node.generator) {
          reportGenerator(node);
          return;
        }
        const parent = node.parent;
        if (parent.type === "VariableDeclarator") return;
        if (parent.type === "MethodDefinition") return;
        if (
          parent.type === "Property" &&
          (parent.method || parent.kind !== "init")
        ) {
          return;
        }
        context.report({
          node,
          message:
            "A function expression hides the function from a reader who scans for declarations.",
          hint:
            "Write a function declaration, or pass an arrow directly as a callback argument.",
        });
      },

      ArrowFunctionExpression: reportParams,
      TSDeclareFunction(node) {
        reportParams(node);
        if (!node.declare && !isAmbient(node)) reportOverload(node);
      },
      TSTypeLiteral: (node) => reportMembers(node.members),
      TSInterfaceBody: (node) => reportMembers(node.body),
      TSFunctionType: reportParams,
      TSMethodSignature: reportParams,
      TSCallSignatureDeclaration: reportParams,
      TSConstructSignatureDeclaration: reportParams,

      CallExpression(node) {
        if (node.callee.type !== "MemberExpression") return;
        const name = memberName(node.callee);
        if (name === undefined || !callHelpers.has(name)) return;
        context.report({
          node,
          message: `\`.${name}\` is a second spelling of a direct call.`,
          hint:
            "Call the function directly, use an arrow for partial application, or use `Object.hasOwn`.",
        });
      },

      SpreadElement(node) {
        if (
          node.parent.type !== "CallExpression" &&
          node.parent.type !== "NewExpression"
        ) {
          return;
        }
        context.report({
          node,
          message: "A call-site spread passes an unknown number of arguments.",
          hint: "Pass positional arguments.",
        });
      },
    };
  },
};
