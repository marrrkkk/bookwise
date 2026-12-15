// Bookwise custom rules (10-frontend-architecture §4.3). Keep minimal.
function attrName(attribute) {
  return attribute.type === 'JSXAttribute' ? attribute.name.name : null;
}

function stringAttr(node, name) {
  const attribute = node.attributes.find((a) => attrName(a) === name);
  if (!attribute || !attribute.value) return null;
  return attribute.value.type === 'Literal' ? attribute.value.value : null;
}

function memberName(node) {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression' && node.property.type === 'Identifier') {
    return node.property.name;
  }
  return '';
}

const iconOnlyButton = {
  meta: {
    type: 'problem',
    schema: [],
    docs: {
      description: 'Icon-only buttons need an accessible name (found-10).',
    },
    messages: {
      missing:
        'Icon-only <button> needs aria-label or aria-labelledby (found-10).',
    },
  },
  create(context) {
    return {
      JSXElement(node) {
        if (node.openingElement.name.name !== 'button') return;
        const labelled = node.openingElement.attributes.some((a) => {
          const name = attrName(a);
          return name === 'aria-label' || name === 'aria-labelledby';
        });
        if (labelled) return;
        // Accessible name from content counts at any depth (e.g. text
        // inside nested spans). Expression containers count as text —
        // shortcut: `{icon}`-only buttons pass; upgrade if abused.
        const subtreeHasText = (n) => {
          if (n.type === 'JSXText') return n.value.trim() !== '';
          if (n.type === 'JSXExpressionContainer')
            return n.expression.type !== 'JSXEmptyExpression';
          if (Array.isArray(n.children))
            return n.children.some(subtreeHasText);
          return false;
        };
        const hasText = node.children.some(subtreeHasText);
        if (!hasText)
          context.report({ node: node.openingElement, messageId: 'missing' });
      },
    };
  },
};

const requireAutocomplete = {
  meta: {
    type: 'problem',
    schema: [],
    docs: {
      description:
        'Email/tel/password inputs need autocomplete (found-11, WCAG 1.3.5).',
    },
    messages: {
      missing: 'This input needs autoComplete (found-11).',
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.name !== 'input') return;
        const type = stringAttr(node, 'type');
        if (!['email', 'tel', 'password'].includes(type)) return;
        const hasAutocomplete = node.attributes.some((a) => {
          const name = attrName(a);
          return name === 'autoComplete' || name === 'autocomplete';
        });
        if (!hasAutocomplete) context.report({ node, messageId: 'missing' });
      },
    };
  },
};

const moneyName =
  /(_minor$|^(amount|price|total|cost)(_minor)?$|^minor_(amount|price|total|cost)$)/;

const noMoneyMath = {
  meta: {
    type: 'problem',
    schema: [],
    docs: {
      description:
        'Arithmetic on money values lives only in lib/domain/money (T6).',
    },
    messages: {
      moneyMath: 'Money maths belongs in lib/domain/money, not here.',
    },
  },
  create(context) {
    return {
      BinaryExpression(node) {
        if (!['/', '*', '%'].includes(node.operator)) return;
        if (
          moneyName.test(memberName(node.left)) ||
          moneyName.test(memberName(node.right))
        ) {
          context.report({ node, messageId: 'moneyMath' });
        }
      },
    };
  },
};

const noLiteralTemplateClass = {
  meta: {
    type: 'problem',
    schema: [],
    docs: {
      description:
        'Literal colours/arbitrary values in template classNames (found-08, found-09).',
    },
    messages: {
      arbitrary:
        'Arbitrary Tailwind values in a template className escape the token scale (found-08).',
      hex: 'Literal hex colours in a template className escape the tokens (found-09).',
      palette:
        'Palette colours in a template className escape the semantic tokens (found-09).',
    },
  },
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name.name !== 'className') return;
        const value = node.value;
        if (!value || value.type !== 'TemplateLiteral') return;
        const raw = value.quasis.map((q) => q.value.raw).join('');
        if (/-\[/.test(raw)) {
          context.report({ node, messageId: 'arbitrary' });
        } else if (/#[0-9a-fA-F]{3,8}/.test(raw)) {
          context.report({ node, messageId: 'hex' });
        } else if (
          /(bg|text|border|ring|fill|stroke|from|to|via|outline|decoration|accent|divide|placeholder|caret)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|brand)-\d{1,3}/.test(
            raw,
          )
        ) {
          context.report({ node, messageId: 'palette' });
        }
      },
    };
  },
};

export default {
  rules: {
    'icon-only-button-aria-label': iconOnlyButton,
    'no-literal-template-class': noLiteralTemplateClass,
    'no-money-math-outside-domain': noMoneyMath,
    'require-autocomplete': requireAutocomplete,
  },
};
