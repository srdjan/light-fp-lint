// @light-fp adapter -- a lint rule adapts Deno's visitor API: it reports through a
// void callback and is driven by mutation it does not own.
import { localValueExport, ownEntry } from "../ast.ts";
import { layerOf } from "../layer.ts";

const CALLABLE_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "MethodDefinition",
  "TSFunctionType",
  "TSMethodSignature",
  "TSCallSignatureDeclaration",
  "TSConstructSignatureDeclaration",
  "TSConstructorType",
]);

type PropertyLike = Deno.lint.TSPropertySignature | Deno.lint.TSIndexSignature;

const MUTABLE_COLLECTIONS: Readonly<Record<string, string>> = {
  Array: "readonly T[]",
  Map: "ReadonlyMap",
  Record: "Readonly<Record<K, V>>",
  Set: "ReadonlySet",
};

// An array element type that binds looser than `[]` needs parentheses.
const LOOSE_TYPES = new Set([
  "TSUnionType",
  "TSIntersectionType",
  "TSFunctionType",
  "TSConstructorType",
  "TSConditionalType",
  "TSTypeOperator",
  "TSInferType",
]);

type Frame = Readonly<{
  readonly inData: boolean | undefined;
  readonly inAmbient: boolean;
}>;

type Signature =
  | Deno.lint.FunctionDeclaration
  | Deno.lint.FunctionExpression
  | Deno.lint.ArrowFunctionExpression
  | Deno.lint.TSDeclareFunction
  | Deno.lint.TSFunctionType;

/**
 * Visiting the member nodes directly, rather than walking down from a type alias,
 * is what makes nesting free: a property inside a union member, inside a nested
 * object, or inside a generic argument is the same node type at any depth. The
 * old shape missed every discriminated union member, which is the central data
 * shape of this style.
 *
 * A node's policy is decided by its enclosing declarations: the nearest
 * data or callable declaration above it decides whether it is data. In domain
 * files, explicit annotations of exported signatures and of module constants
 * also open a data frame. Any enclosing ambient declaration (module or
 * `declare` interface) exempts it.
 *
 * A property that holds a function is data, so it needs `readonly`. The function
 * type is a callable position, so its parameters and result are not data.
 */
export const readonlyData: Deno.lint.Rule = {
  create(context) {
    const layer = layerOf(context.filename, context.sourceCode);
    if (layer === "adapter") return {};

    const frames: Frame[] = [];

    // A reference to `Map` (or `Array`/`Set`) inside a data type normally
    // names the global mutable collection. When the file instead declares its
    // own module-scope `type Map = { ... }` object alias, a bare reference to
    // that name is the alias, not the built-in. This is provable only for a
    // direct union member of a top-level non-generic alias, in an external
    // module; every other context keeps the name report.
    const hasTypeParams = (alias: Deno.lint.TSTypeAliasDeclaration): boolean =>
      alias.typeParameters != null;

    const body = context.sourceCode.ast.body;
    const exportedNames = new Set<string>();
    const dataAnnotations = new Set<Deno.lint.TSTypeAnnotation>();

    if (layer === "domain") {
      for (const statement of body) {
        if (
          statement.type === "ExportDefaultDeclaration" &&
          statement.declaration.type === "Identifier"
        ) exportedNames.add(statement.declaration.name);
        if (statement.type !== "ExportNamedDeclaration") continue;
        for (const specifier of statement.specifiers) {
          const local = localValueExport(specifier);
          if (local) exportedNames.add(local.name);
        }
      }
    }

    const rememberSignature = (signature: Signature) => {
      if (signature.returnType) dataAnnotations.add(signature.returnType);
      for (const parameter of signature.params) {
        const binding = parameter.type === "AssignmentPattern"
          ? parameter.left
          : parameter;
        if (binding.type !== "TSParameterProperty" && binding.typeAnnotation) {
          dataAnnotations.add(binding.typeAnnotation);
        }
      }
      if (
        signature.type === "ArrowFunctionExpression" &&
        signature.returnType === undefined &&
        signature.body.type === "ArrowFunctionExpression"
      ) {
        rememberSignature(signature.body);
      }
    };

    // An external module is required: without a top-level import or export, a
    // bare declaration participates in the global scope and the module-local
    // binding proof does not hold.
    const moduleBoundary = body.some((statement) =>
      statement.type === "ImportDeclaration" ||
      statement.type === "ExportNamedDeclaration" ||
      statement.type === "ExportDefaultDeclaration" ||
      statement.type === "ExportAllDeclaration"
    );

    type BindingCounts = {
      typeAlias: number;
      interface: number;
      class: number;
      enum: number;
      namespace: number;
      imports: number;
    };

    const countsBy = new Map<string, BindingCounts>();
    const aliasBy = new Map<string, Deno.lint.TSTypeAliasDeclaration>();
    // An ES import binds the name in every meaning, so the module cannot
    // reach the built-in of that name. `import X = A.B` can name the built-in.
    const importedNames = new Set<string>();

    const countsFor = (name: string): BindingCounts => {
      const existing = countsBy.get(name);
      if (existing) return existing;
      const fresh = {
        typeAlias: 0,
        interface: 0,
        class: 0,
        enum: 0,
        namespace: 0,
        imports: 0,
      };
      countsBy.set(name, fresh);
      return fresh;
    };

    for (const statement of body) {
      if (statement.type === "ImportDeclaration") {
        for (const specifier of statement.specifiers) {
          countsFor(specifier.local.name).imports += 1;
          importedNames.add(specifier.local.name);
        }
        continue;
      }
      if (statement.type === "TSImportEqualsDeclaration") {
        countsFor(statement.id.name).imports += 1;
        continue;
      }
      const directExport = statement.type === "ExportNamedDeclaration" ||
        statement.type === "ExportDefaultDeclaration";
      const declaration = directExport ? statement.declaration : statement;
      if (declaration === null || declaration === undefined) continue;
      if (layer === "domain") {
        if (
          (declaration.type === "FunctionDeclaration" ||
            declaration.type === "TSDeclareFunction") &&
          (directExport ||
            declaration.id && exportedNames.has(declaration.id.name))
        ) rememberSignature(declaration);
        if (
          statement.type === "ExportDefaultDeclaration" &&
          (declaration.type === "ArrowFunctionExpression" ||
            declaration.type === "FunctionExpression")
        ) rememberSignature(declaration);

        if (declaration.type === "VariableDeclaration") {
          for (const binding of declaration.declarations) {
            if (binding.id.type !== "Identifier") continue;
            const annotation = binding.id.typeAnnotation;
            // Every function of the module shares a module constant, so its
            // annotation is data. A function type inside it is a callable
            // position, so it stays outside the policy.
            if (
              annotation && declaration.kind === "const" && !declaration.declare
            ) dataAnnotations.add(annotation);
            if (!directExport && !exportedNames.has(binding.id.name)) continue;
            if (annotation?.typeAnnotation.type === "TSFunctionType") {
              rememberSignature(annotation.typeAnnotation);
            }
            const init = binding.init;
            if (
              init?.type === "ArrowFunctionExpression" ||
              init?.type === "FunctionExpression"
            ) rememberSignature(init);
          }
        }
      }
      switch (declaration.type) {
        case "TSTypeAliasDeclaration":
          countsFor(declaration.id.name).typeAlias += 1;
          aliasBy.set(declaration.id.name, declaration);
          break;
        case "TSInterfaceDeclaration":
          countsFor(declaration.id.name).interface += 1;
          break;
        case "ClassDeclaration":
          if (declaration.id) countsFor(declaration.id.name).class += 1;
          break;
        case "TSEnumDeclaration":
          if (declaration.id) countsFor(declaration.id.name).enum += 1;
          break;
        case "TSModuleDeclaration":
          if (declaration.id.type === "Identifier") {
            countsFor(declaration.id.name).namespace += 1;
          }
          break;
      }
    }

    const inAmbient = (): boolean => frames.some((frame) => frame.inAmbient);

    const inData = (): boolean =>
      frames.filter((frame) => frame.inData !== undefined).at(-1)?.inData ??
        false;

    // `[T] extends [never]` compares types. A tuple at any depth of either side
    // holds no data. A `Record` holds no data only when it is a whole side.
    const inTypeTest = (
      node: Deno.lint.TSTupleType | Deno.lint.TSTypeReference,
    ): boolean => {
      const path = [...context.sourceCode.getAncestors(node), node];
      return path.some((ancestor, index) => {
        const side = path[index + 1];
        return ancestor.type === "TSConditionalType" &&
          (ancestor.checkType === side || ancestor.extendsType === side) &&
          (node.type === "TSTupleType" || side === node);
      });
    };

    // The only type argument of a reference to `name`, such as `Readonly<...>`.
    const onlyArgumentOf = (node: Deno.lint.Node | undefined, name: string) => {
      const [only, ...rest] = node?.type === "TSTypeReference" &&
          node.typeName.type === "Identifier" &&
          node.typeName.name === name
        ? node.typeArguments?.params ?? []
        : [];
      return rest.length === 0 ? only : undefined;
    };

    // The literal inside `Readonly<{ ... }>`, when that is the only argument.
    const readonlyLiteralOf = (
      node: Deno.lint.Node | undefined,
    ): Deno.lint.TSTypeLiteral | undefined => {
      const argument = onlyArgumentOf(node, "Readonly");
      return argument?.type === "TSTypeLiteral" ? argument : undefined;
    };

    // `Readonly<{ ... }>` makes every member of its literal readonly, so those
    // members need no marker of their own. The ancestors of a member are its
    // literal, the type-argument list, and then the `Readonly` reference.
    const isReadonlyWrapped = (node: PropertyLike): boolean => {
      const ancestors = context.sourceCode.getAncestors(node);
      return readonlyLiteralOf(ancestors.at(-3)) === ancestors.at(-1);
    };

    // The wrapper is redundant only when dropping it is type-identical: every
    // member is a property or index signature. A method, call, construct, or
    // accessor member is not made readonly by `readonly`.
    const wrappedDataLiteral = (
      node: Deno.lint.TSTypeReference,
    ): Deno.lint.TSTypeLiteral | undefined => {
      const literal = readonlyLiteralOf(node);
      return literal?.members.every(isPropertyLike) ? literal : undefined;
    };

    const isPropertyLike = (
      member: Deno.lint.TSTypeLiteral["members"][number],
    ): member is PropertyLike =>
      member.type === "TSPropertySignature" ||
      member.type === "TSIndexSignature";

    const unwrapEdits = (
      node: Deno.lint.TSTypeReference,
      literal: Deno.lint.TSTypeLiteral,
      fixer: Deno.lint.Fixer,
    ) => [
      fixer.removeRange([node.range[0], literal.range[0]]),
      ...literal.members.filter(isPropertyLike)
        .filter((member) => !member.readonly)
        .map((member) => fixer.insertTextBefore(member, "readonly ")),
      fixer.removeRange([literal.range[1], node.range[1]]),
    ];

    const readonlyArrayText = (node: Deno.lint.Node): string =>
      node.type === "TSArrayType"
        ? `readonly ${elementText(node.elementType)}[]`
        : context.sourceCode.getText(node);

    // The operator `readonly` binds looser than a postfix `[]`, `["key"]`, or `?`,
    // so a readonly type before one of them needs parentheses.
    const isPostfixOperand = (
      node:
        | Deno.lint.TSArrayType
        | Deno.lint.TSTupleType
        | Deno.lint.TSTypeReference,
    ): boolean =>
      node.parent.type === "TSArrayType" ||
      node.parent.type === "TSOptionalType" ||
      node.parent.type === "TSIndexedAccessType" &&
        node.parent.objectType === node;

    const elementText = (element: Deno.lint.Node): string =>
      element.type === "TSArrayType" || LOOSE_TYPES.has(element.type)
        ? `(${readonlyArrayText(element)})`
        : context.sourceCode.getText(element);

    // A mutable-collection name that is instead the file's own object alias:
    // unique module-scope `type X = { ... }`, non-generic, zero type arguments,
    // and the reference is a direct union member of another top-level
    // non-generic alias. Only then does the name refer to the alias, not the
    // built-in; everything else keeps the report.
    const isLocalObjectAlias = (
      name: string,
      node: Deno.lint.TSTypeReference,
    ): boolean => {
      if (!moduleBoundary) return false;
      const counts = countsBy.get(name);
      if (!counts || counts.typeAlias !== 1) return false;
      if (
        counts.interface !== 0 || counts.class !== 0 || counts.enum !== 0 ||
        counts.namespace !== 0 || counts.imports !== 0
      ) return false;
      const alias = aliasBy.get(name);
      if (!alias || alias.typeAnnotation.type !== "TSTypeLiteral") return false;
      if (hasTypeParams(alias)) return false;
      if (
        node.typeArguments !== undefined && node.typeArguments.params.length > 0
      ) {
        return false;
      }
      const ancestors = context.sourceCode.getAncestors(node);
      const shape = ancestors.map((ancestor) => ancestor.type);
      const exactShape = shape.length === 3
        ? shape[0] === "Program" &&
          shape[1] === "TSTypeAliasDeclaration" &&
          shape[2] === "TSUnionType"
        : shape.length === 4
        ? shape[0] === "Program" &&
          shape[1] === "ExportNamedDeclaration" &&
          shape[2] === "TSTypeAliasDeclaration" &&
          shape[3] === "TSUnionType"
        : false;
      if (!exactShape) return false;
      const owner = ancestors.at(-2);
      if (owner === undefined || owner.type !== "TSTypeAliasDeclaration") {
        return false;
      }
      if (owner.typeAnnotation !== ancestors.at(-1)) return false;
      if (hasTypeParams(owner)) return false;
      return true;
    };

    // A type that the file declares under a built-in name replaces the built-in.
    const declaresType = (name: string): boolean => {
      const counts = countsBy.get(name);
      return counts !== undefined &&
        counts.typeAlias + counts.interface + counts.class + counts.enum > 0;
    };

    // `Partial` and `Required` keep the members readonly, so a `Readonly` around
    // them also covers the record.
    const isCoveredByReadonly = (node: Deno.lint.Node): boolean => {
      const owner = context.sourceCode.getAncestors(node).at(-2);
      if (!owner) return false;
      return onlyArgumentOf(owner, "Readonly") === node ||
        (onlyArgumentOf(owner, "Partial") === node ||
            onlyArgumentOf(owner, "Required") === node) &&
          isCoveredByReadonly(owner);
    };

    const isExemptRecord = (node: Deno.lint.TSTypeReference): boolean =>
      declaresType("Record") || inTypeTest(node) || isCoveredByReadonly(node);

    // In a data position, this reference gets the `Readonly<...>` fix.
    const isWrappableRecord = (node: Deno.lint.Node): boolean =>
      node.type === "TSTypeReference" && node.typeName.type === "Identifier" &&
      node.typeName.name === "Record" && !importedNames.has("Record") &&
      !isExemptRecord(node);

    const visitors: Deno.lint.LintVisitor = {
      TSTypeAliasDeclaration() {
        frames.push({ inData: true, inAmbient: false });
      },
      "TSTypeAliasDeclaration:exit"() {
        frames.pop();
      },
      TSInterfaceDeclaration(node) {
        frames.push({ inData: true, inAmbient: node.declare });
      },
      "TSInterfaceDeclaration:exit"() {
        frames.pop();
      },
      TSModuleDeclaration() {
        frames.push({ inData: undefined, inAmbient: true });
      },
      "TSModuleDeclaration:exit"() {
        frames.pop();
      },
      TSTypeAnnotation(node) {
        if (dataAnnotations.has(node)) {
          frames.push({ inData: true, inAmbient: false });
        }
      },
      "TSTypeAnnotation:exit"(node) {
        if (dataAnnotations.has(node)) frames.pop();
      },

      TSPropertySignature(node) {
        if (inAmbient() || !inData()) return;
        if (node.readonly || isReadonlyWrapped(node)) return;
        context.report({
          node: node.key,
          message: "Data properties are readonly.",
          hint: "Rebuild the value with a spread instead of assigning to it.",
          fix: (fixer) => fixer.insertTextBefore(node, "readonly "),
        });
      },

      TSIndexSignature(node) {
        if (inAmbient() || !inData() || node.readonly) return;
        if (isReadonlyWrapped(node)) return;
        context.report({
          node,
          message: "Index signatures in data types are readonly.",
          hint: "Rebuild the value with a spread instead of assigning to it.",
          fix: (fixer) => fixer.insertTextBefore(node, "readonly "),
        });
      },

      TSArrayType(node) {
        if (inAmbient() || !inData()) return;
        // `readonly T[]` parses as a readonly type operator wrapping the array.
        const isReadonlyWrappedArray = (
          array: Deno.lint.TSArrayType,
        ): boolean =>
          array.parent.type === "TSTypeOperator" &&
          array.parent.operator === "readonly";
        if (isReadonlyWrappedArray(node)) {
          return;
        }
        const parent = node.parent;
        const parentOwnsFix = parent.type === "TSArrayType" &&
          !isReadonlyWrappedArray(parent);
        context.report({
          node,
          message: "Arrays in data types are readonly.",
          hint: "Write `readonly T[]`, and build new arrays with a spread.",
          // A `Record` element has its own insertion at the start of the array, so
          // the array fix waits for the next pass.
          ...(!parentOwnsFix &&
            !isWrappableRecord(node.elementType) && {
            fix: (fixer) =>
              isPostfixOperand(node)
                ? fixer.replaceText(node, `(${readonlyArrayText(node)})`)
                : node.elementType.type === "TSArrayType"
                ? fixer.replaceText(node, readonlyArrayText(node))
                : fixer.insertTextBefore(node, "readonly "),
          }),
        });
      },

      TSTupleType(node) {
        if (inAmbient() || !inData() || inTypeTest(node)) return;
        const parent = node.parent;
        if (
          parent.type === "TSTypeOperator" && parent.operator === "readonly"
        ) {
          return;
        }
        context.report({
          node,
          message: "Tuples in data types are readonly.",
          hint: "Write `readonly [T, U]`.",
          fix: (fixer) =>
            isPostfixOperand(node)
              ? fixer.replaceText(
                node,
                `(readonly ${context.sourceCode.getText(node)})`,
              )
              : fixer.insertTextBefore(node, "readonly "),
        });
      },

      TSTypeReference(node) {
        const literal = wrappedDataLiteral(node);
        if (literal && !inAmbient() && inData()) {
          context.report({
            node: node.typeName,
            message: "Readonly<{ ... }> around a type literal is redundant.",
            hint:
              "Mark each member `readonly` and drop the Readonly<> wrapper.",
            fix: (fixer) => unwrapEdits(node, literal, fixer),
          });
        }
        if (node.typeName.type !== "Identifier") return;
        const name = node.typeName.name;
        const replacement = ownEntry(MUTABLE_COLLECTIONS, name);
        if (!replacement || importedNames.has(name)) return;
        if (inAmbient() || !inData()) return;
        const message = `${name} is mutable; data types use ${replacement}.`;
        if (name === "Record") {
          if (isExemptRecord(node)) return;
          context.report({
            node: node.typeName,
            message,
            hint:
              "Rebuild the record with a spread instead of assigning to it.",
            // Two insertions leave the arguments free for their own fixes.
            fix: (fixer) => [
              fixer.insertTextBefore(node, "Readonly<"),
              fixer.insertTextAfter(node, ">"),
            ],
          });
          return;
        }
        if (isLocalObjectAlias(name, node)) return;
        const element = node.typeArguments?.params[0];
        const arrayText = element && `readonly ${elementText(element)}[]`;
        const fixed = name !== "Array"
          ? { target: node.typeName, text: replacement }
          : arrayText && {
            target: node,
            text: isPostfixOperand(node) ? `(${arrayText})` : arrayText,
          };
        context.report({
          node: node.typeName,
          message,
          hint: `Build a new ${replacement} instead of mutating one in place.`,
          ...(fixed && {
            fix: (fixer) => fixer.replaceText(fixed.target, fixed.text),
          }),
        });
      },
    };

    // A callable type position demotes its contents out of the data policy.
    for (const type of CALLABLE_TYPES) {
      Object.assign(visitors, {
        [type]() {
          frames.push({ inData: false, inAmbient: false });
        },
        [`${type}:exit`]() {
          frames.pop();
        },
      });
    }
    return visitors;
  },
};
