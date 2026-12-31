// @light-fp adapter -- a lint rule adapts Deno's visitor API: it reports through a
// void callback and is driven by mutation it does not own.
import {
  destructuredMembersOf,
  localValueExport,
  memberName,
  type SyntaxNode,
  valueBindingQuery,
} from "../ast.ts";
import { isDomain } from "../layer.ts";

/** The only global names that domain code may read without a binding. */
const ALLOWED_NAMES: readonly string[] = [
  "Array",
  "Boolean",
  "Date",
  "JSON",
  "Math",
  "Number",
  "Object",
  "String",
  "parseFloat",
  "parseInt",
  "undefined",
  "NaN",
  "Infinity",
  "Promise",
];

const isBindingPosition = (node: SyntaxNode): boolean => {
  if (
    node.type === "Program" || node.type === "Line" || node.type === "Block"
  ) {
    return false;
  }
  const parent = node.parent;
  switch (parent.type) {
    case "VariableDeclarator":
    case "ClassDeclaration":
    case "ClassExpression":
      return parent.id === node;
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
      return (parent.type !== "ArrowFunctionExpression" &&
        parent.id === node) ||
        parent.params.some((parameter) => parameter === node);
    case "CatchClause":
      return parent.param === node;
    case "AssignmentPattern":
      return parent.left === node && isBindingPosition(parent);
    case "Property":
      return parent.value === node && isBindingPosition(parent);
    case "ArrayPattern":
    case "ObjectPattern":
    case "RestElement":
    case "TSParameterProperty":
      return isBindingPosition(parent);
    default:
      return false;
  }
};

const isValueReference = (node: Deno.lint.Identifier): boolean => {
  const parent = node.parent;
  switch (parent.type) {
    case "MemberExpression":
      return parent.object === node || parent.computed;
    case "Property":
    case "PropertyDefinition":
    case "MethodDefinition":
      return parent.key !== node || parent.computed;
    case "ImportSpecifier":
    case "ImportDefaultSpecifier":
    case "ImportNamespaceSpecifier":
    case "ImportAttribute":
      return false;
    case "RestElement":
      return !parent.parent.type.startsWith("TS");
    case "ExportSpecifier":
      return localValueExport(parent) === node;
    case "LabeledStatement":
    case "BreakStatement":
    case "ContinueStatement":
    case "MetaProperty":
      return false;
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
    case "TSTypeAssertion":
    case "TSInstantiationExpression":
    case "TSExportAssignment":
      return parent.expression === node;
    case "TSEnumMember":
      return parent.initializer === node;
    default:
      return !parent.type.startsWith("TS");
  }
};

/**
 * `light-fp/ambient-names`: a domain file reads only a closed set of global
 * names, and reads `JSON.parse` through no global at all. Every other unbound
 * name is a capability that the file must import or receive as a parameter.
 * `JSON.parse` returns `any`, which erases the type of the parsed value.
 */
export const ambientNames: Deno.lint.Rule = {
  create(context) {
    if (!isDomain(context.filename, context.sourceCode)) return {};

    const isBound = valueBindingQuery(context.sourceCode);
    const reportJsonParse = (node: Deno.lint.Node): void => {
      context.report({
        node,
        message:
          "`JSON.parse` returns `any`, which erases the type of the parsed value.",
        hint:
          "Parse JSON in an adapter, and pass a validated value to the domain.",
      });
    };

    return {
      Identifier(node) {
        if (ALLOWED_NAMES.includes(node.name) || !isValueReference(node)) {
          return;
        }
        if (isBindingPosition(node) || isBound(node)) return;
        context.report({
          node,
          message:
            `\`${node.name}\` is outside the closed set of global names that domain code may read.`,
          hint: "Import it, or receive it as a parameter from a port.",
        });
      },

      MemberExpression(node) {
        if (node.object.type !== "Identifier") return;
        if (node.object.name !== "JSON" || isBound(node.object)) return;
        if (memberName(node) !== "parse") return;
        reportJsonParse(node);
      },

      VariableDeclarator(node) {
        for (
          const { node: property, name } of destructuredMembersOf(
            node.id,
            node.init,
            "JSON",
            isBound,
          )
        ) {
          if (name === "parse") reportJsonParse(property);
        }
      },

      AssignmentExpression(node) {
        for (
          const { node: property, name } of destructuredMembersOf(
            node.left,
            node.right,
            "JSON",
            isBound,
          )
        ) {
          if (name === "parse") reportJsonParse(property);
        }
      },
    };
  },
};
