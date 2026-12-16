// Status events at the same instant must order by the shared lifecycle rank before id (saved, filled,
// applied, interviewing, offer, rejected = withdrawn), never by at and id alone. The rank lives in
// src/lib/types.ts; server SQL builds its CASE expression from it in web/lib/status-event-order.ts.
// Cover a deliberate exception with:
//   // eslint-disable-next-line jobfill/status-event-order -- <why id-only order is intended>
import { keyName, memberName, unwrap, variableOf } from './util.mjs';

const SCHEMA_SOURCE = /(^|\/)schema(\.[cm]?[jt]s)?$/;
const TIE_BREAK = new Set(['statusEventRank', 'statusEventOrder']);
const SQL_TIE_BREAK = /\b(?:statusEventRank|statusEventOrder|status_rank)\b/i;

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      order: 'Order status events by instant, shared lifecycle rank, then id: use statusEventOrder() or statusEventRank(), never at and id alone.',
    },
  },
  create(context) {
    const { sourceCode } = context;

    const importOf = (def) => (def.type === 'ImportBinding' && SCHEMA_SOURCE.test(def.parent.source.value) ? def.node : undefined);

    function isSchemaNamespace(node, depth = 0) {
      const value = unwrap(node);
      if (value?.type !== 'Identifier' || depth > 4) return false;
      return (variableOf(sourceCode, value)?.defs ?? []).some((def) => {
        if (importOf(def)?.type === 'ImportNamespaceSpecifier') return true;
        return def.type === 'Variable' && def.node.id.type === 'Identifier' && !!def.node.init && isSchemaNamespace(def.node.init, depth + 1);
      });
    }

    function isStatusEventsTable(node, depth = 0) {
      const value = unwrap(node);
      if (!value || depth > 4) return false;
      if (value.type === 'MemberExpression') return memberName(value) === 'statusEvents' && isSchemaNamespace(value.object);
      if (value.type !== 'Identifier') return false;
      return (variableOf(sourceCode, value)?.defs ?? []).some((def) => {
        const specifier = importOf(def);
        if (specifier) return specifier.type === 'ImportSpecifier' && specifier.imported.name === 'statusEvents';
        if (def.type !== 'Variable' || !def.node.init) return false;
        if (def.node.id.type === 'Identifier') return isStatusEventsTable(def.node.init, depth + 1);
        if (def.node.id.type !== 'ObjectPattern' || !isSchemaNamespace(def.node.init)) return false;
        return def.node.id.properties.some((property) => {
          const target = property.type === 'Property' && property.value.type === 'AssignmentPattern' ? property.value.left : property.value;
          return keyName(property) === 'statusEvents' && target?.type === 'Identifier' && target.name === value.name;
        });
      });
    }

    function walk(node, visit) {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item, visit);
        return;
      }
      if (typeof node.type === 'string') visit(node);
      for (const [key, value] of Object.entries(node)) {
        if (key === 'parent' || key === 'loc' || key === 'range') continue;
        if (value && typeof value === 'object') walk(value, visit);
      }
    }

    function hasStatusEventAt(node) {
      let found = false;
      walk(node, (item) => {
        if (!found && item.type === 'MemberExpression' && memberName(item) === 'at' && isStatusEventsTable(item.object)) found = true;
      });
      return found;
    }

    function hasTieBreak(node) {
      let found = false;
      walk(node, (item) => {
        if (!found && item.type === 'Identifier' && TIE_BREAK.has(item.name)) found = true;
      });
      return found;
    }

    function templateText(node) {
      return node.quasi.quasis.map((quasi, index) => {
        const expression = node.quasi.expressions[index];
        return (quasi.value.cooked ?? '') + (expression ? ` ${sourceCode.getText(expression)} ` : '');
      }).join('');
    }

    function checkSql(text, node) {
      if (!/\bstatus_?events\b/i.test(text)) return;
      const orderBy = /\border\s+by\b/gi;
      let match;
      while ((match = orderBy.exec(text))) {
        const rest = text.slice(match.index + match[0].length);
        const clause = rest.split(')')[0] ?? rest;
        if (/\bat\b/i.test(clause) && !SQL_TIE_BREAK.test(clause)) {
          context.report({ node, messageId: 'order' });
          return;
        }
      }
    }

    return {
      CallExpression(node) {
        const callee = unwrap(node.callee);
        if (callee?.type === 'MemberExpression' && memberName(callee) === 'orderBy'
          && hasStatusEventAt(node.arguments) && !hasTieBreak(node.arguments)) {
          context.report({ node, messageId: 'order' });
        }
      },
      TaggedTemplateExpression(node) {
        const tag = unwrap(node.tag);
        const name = tag?.type === 'Identifier' ? tag.name : tag ? memberName(tag) : undefined;
        if (name !== 'sql') return;
        checkSql(templateText(node), node);
      },
    };
  },
};
