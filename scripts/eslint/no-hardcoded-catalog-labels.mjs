function normalizeLabel(text) {
  return text.trim().replace(/\s+/g, " ");
}

export function noHardcodedCatalogLabels(catalogs) {
  const keysByLabel = new Map();
  for (const catalog of catalogs) {
    for (const [key, value] of Object.entries(catalog)) {
      const label = normalizeLabel(value);
      if (!/\p{L}/u.test(label)) continue;
      const keys = keysByLabel.get(label) ?? new Set();
      keys.add(key);
      keysByLabel.set(label, keys);
    }
  }

  return {
    meta: {
      type: "problem",
      messages: {
        catalogLabel: "Use a translation key for {{label}}: {{keys}}.",
      },
    },
    create(context) {
      function check(node, text) {
        const parent = node.parent;
        if (parent.type !== "JSXElement" && parent.type !== "JSXFragment") return;
        if (["script", "style", "template"].includes(parent.openingElement?.name.name)) return;

        const label = normalizeLabel(text);
        const keys = keysByLabel.get(label);
        if (keys) {
          context.report({
            node,
            messageId: "catalogLabel",
            data: { label: JSON.stringify(label), keys: [...keys].sort().join(", ") },
          });
        }
      }

      return {
        JSXText(node) {
          check(node, node.value);
        },
        JSXExpressionContainer(node) {
          const expression = node.expression;
          if (expression.type === "Literal" && typeof expression.value === "string") {
            check(node, expression.value);
          } else if (expression.type === "TemplateLiteral" && expression.expressions.length === 0) {
            check(node, expression.quasis[0].value.cooked);
          }
        },
      };
    },
  };
}
