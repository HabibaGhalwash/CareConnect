'use strict';
// Local migration adapter: maintains the callback contract of mysql for the
// existing CareConnect services while executing parameterized PostgreSQL SQL.
const pool = require('./postgres');
const schema = require('./schema-map.json');

const columnMap = new Map(
  Object.values(schema).flatMap(t => t.columns).map(c => [c.toLowerCase(), c])
);
const quote = s => '"' + s.replace(/"/g, '""') + '"';

function translate(source, values = []) {
  let count = 0, alias = false;
  const sql = source.trim().replace(/;$/, '');
  // SQL literals are matched first so '?' and identifier names inside them
  // are left untouched.
  const statement = sql.replace(/'(?:''|[^'])*'|`[^`]+`|"(?:[^"]|"")*"|\?|[A-Za-z_][A-Za-z0-9_]*|--|\/\*|;/g, token => {
    if (['--', '/*', ';'].includes(token)) throw new Error('Unsupported SQL syntax');
    if (token[0] === "'" || token[0] === '"') return token;
    if (token === '?') return '$' + (++count);
    if (token[0] === '`') {
      const c = token.slice(1, -1);
      return quote(columnMap.get(c.toLowerCase()) || c);
    }
    if (alias) { alias = false; return quote(token); }
    if (token.toUpperCase() === 'AS') { alias = true; return token; }
    if (token.toUpperCase() === 'LIKE') return 'ILIKE';
    return columnMap.has(token.toLowerCase()) ? quote(columnMap.get(token.toLowerCase())) : token;
  });
  if (count !== values.length) throw new Error('SQL parameter count mismatch');
  const insert = /^INSERT\s+INTO\s+([A-Za-z_][A-Za-z0-9_]*)\b/i.exec(statement);
  if (insert) {
    const table = schema[insert[1].toLowerCase()];
    if (!table) throw new Error('Unknown target table');
    return { sql: statement + ' RETURNING ' + quote(table.pk), pk: table.pk };
  }
  return { sql: statement };
}
function query(source, values, callback) {
  if (typeof values === 'function') { callback = values; values = []; }
  values = values || [];
  if (typeof callback !== 'function') throw new Error('CareConnect query requires callback');
  let translated;
  try {
    translated = translate(source, values);
  } catch (err) {
    return queueMicrotask(() => callback(err));
  }
  pool.query(translated.sql, values, (err, result) => {
    if (err) return callback(new Error('Database operation failed'));
    if (result.command === 'SELECT') return callback(null, result.rows, result.fields);
    return callback(null, {
      affectedRows: result.rowCount,
      changedRows: result.rowCount,
      insertId: translated.pk ? result.rows[0]?.[translated.pk] : undefined
    }, result.fields);
  });
}
module.exports = { query, translate };
