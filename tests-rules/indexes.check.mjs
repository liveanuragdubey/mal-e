// Plain node: node tests-rules/indexes.check.mjs
// Reads tests-rules/QUERIES.md and firestore.indexes.json and fails (exit 1) when a query that needs a
// composite index has none, when a row names an index the file does not declare, or when the collection-group
// field overrides for likes.by and comments.by are missing. The emulator runs any query without an index, so
// this is the only check that catches a missing one before the live project does.
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const table = readFileSync(new URL('tests-rules/QUERIES.md', root), 'utf8');
const file = JSON.parse(readFileSync(new URL('firestore.indexes.json', root), 'utf8'));

const EQUALITY = new Set(['==', 'in', 'array-contains', 'array-contains-any']);
const RANGE = new Set(['<', '<=', '>', '>=', '!=', 'not-in']);
const problems = [];

/** Rows of the one table: every line that starts with `|`, minus the header and the rule line. */
function rows(md) {
  const lines = md.split('\n').filter((l) => l.trim().startsWith('|'));
  const out = [];
  for (const line of lines.slice(2)) {
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (cells.length !== 7) {
      problems.push(`QUERIES.md: a row without 7 cells: ${line}`);
      continue;
    }
    const [slice, scope, collection, filters, order, limit, index] = cells;
    out.push({ slice, scope, collection, filters, order, limit, index, line: line.trim() });
  }
  return out;
}

function parseFilters(cell) {
  if (cell === '-' || cell === '') return [];
  return cell.split(';').map((f) => {
    const m = f.trim().match(/^(\S+)\s+(\S+)$/);
    if (!m) throw new Error(`cannot read the filter "${f.trim()}"`);
    const [, field, op] = m;
    if (!EQUALITY.has(op) && !RANGE.has(op)) throw new Error(`unknown operator "${op}"`);
    return { field, op };
  });
}

function parseOrder(cell) {
  if (cell === '-' || cell === '') return null;
  const m = cell.match(/^(\S+)\s+(asc|desc)$/);
  if (!m) throw new Error(`cannot read the order "${cell}"`);
  return { field: m[1], dir: m[2] === 'asc' ? 'ASCENDING' : 'DESCENDING' };
}

function parseIndex(cell) {
  if (cell === '-' || cell === '') return null;
  return cell.split(',').map((part) => {
    const m = part.trim().match(/^(\S+)\s+(ASC|DESC)$/);
    if (!m) throw new Error(`cannot read the index field "${part.trim()}"`);
    return { fieldPath: m[1], order: m[2] === 'ASC' ? 'ASCENDING' : 'DESCENDING' };
  });
}

/** A composite is needed when an order or range field sits next to any other field. */
function needsComposite(filters, order) {
  const fields = new Set(filters.map((f) => f.field));
  if (order) fields.add(order.field);
  const hasOrderOrRange = Boolean(order) || filters.some((f) => RANGE.has(f.op));
  return hasOrderOrRange && fields.size >= 2;
}

function sameFields(a, b) {
  return a.length === b.length && a.every((f, i) => f.fieldPath === b[i].fieldPath && f.order === b[i].order);
}

function hasComposite(collection, scope, fields) {
  return (file.indexes ?? []).some(
    (ix) => ix.collectionGroup === collection && ix.queryScope === scope && sameFields(ix.fields ?? [], fields),
  );
}

function hasGroupOverride(collection, field) {
  return (file.fieldOverrides ?? []).some(
    (o) =>
      o.collectionGroup === collection &&
      o.fieldPath === field &&
      (o.indexes ?? []).some((i) => i.queryScope === 'COLLECTION_GROUP' && i.order),
  );
}

const all = rows(table);
if (all.length === 0) problems.push('QUERIES.md: no query rows found');

for (const r of all) {
  try {
    if (r.scope !== 'collection' && r.scope !== 'group') throw new Error(`scope must be collection or group, not "${r.scope}"`);
    const filters = parseFilters(r.filters);
    const order = parseOrder(r.order);
    const index = parseIndex(r.index);
    const scope = r.scope === 'group' ? 'COLLECTION_GROUP' : 'COLLECTION';
    const need = needsComposite(filters, order);

    if (need && !index) throw new Error('needs a composite index and the index cell says "-"');
    if (index) {
      // The named index must cover the query: every query field once, the order field last in its direction.
      const queryFields = new Set(filters.map((f) => f.field));
      if (order) queryFields.add(order.field);
      const named = new Set(index.map((f) => f.fieldPath));
      if (named.size !== index.length || [...queryFields].some((f) => !named.has(f)) || named.size !== queryFields.size) {
        throw new Error('the index cell does not list exactly the query fields');
      }
      if (order) {
        const last = index[index.length - 1];
        if (last.fieldPath !== order.field || last.order !== order.dir) throw new Error('the index must end with the order field in its direction');
      }
      if (!hasComposite(r.collection, scope, index)) throw new Error('firestore.indexes.json has no such composite index');
    }
    if (r.scope === 'group' && !need) {
      const fields = new Set(filters.map((f) => f.field));
      if (order) fields.add(order.field);
      for (const f of fields) {
        if (!hasGroupOverride(r.collection, f)) throw new Error(`needs a COLLECTION_GROUP field override for ${r.collection}.${f}`);
      }
    }
  } catch (e) {
    problems.push(`${r.line}\n    ${e.message}`);
  }
}

// Named in the brief: Delete my account depends on these two.
for (const [c, f] of [['likes', 'by'], ['comments', 'by']]) {
  if (!hasGroupOverride(c, f)) problems.push(`fieldOverrides: ${c}.${f} has no COLLECTION_GROUP index`);
}

if (problems.length) {
  console.error(`indexes check: ${problems.length} problem(s)`);
  for (const p of problems) console.error(`- ${p}`);
  process.exit(1);
}
console.log(`indexes check: ${all.length} queries, ${(file.indexes ?? []).length} composite indexes, likes.by and comments.by collection-group overrides: ok`);
