'use strict';

const BOM = '\uFEFF';
const TRIGGERS = '=+-@\t\r';
const isSkippable = (ch) => ch <= ' ' || /\s/.test(ch);
const NEEDS_QUOTES = /["\r\n,]/;
const SUFFIX = { csv: '.csv', activity_csv: '-activity.csv', json: '.json' };

function startsLikeFormula(value) {
  if (value !== '' && '\t\r'.includes(value[0])) return true;
  const first = [...value].find((ch) => !isSkippable(ch));
  return first !== undefined && TRIGGERS.includes(first);
}

const neutralise = (value) => (startsLikeFormula(value) ? `'${value}` : value);

const cell = (value) => (NEEDS_QUOTES.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

function toCsv(rows) {
  return BOM + rows.map((row) => `${row.map(cell).join(',')}\r\n`).join('');
}

const iso = (ms) => new Date(ms).toISOString();

const COLUMN_LABEL = {
  keep: 'Keep Doing',
  stop: 'Stop Doing',
  start: 'Start Doing',
  actions: 'Actions',
};

function itemsCsv(exp) {
  const rows = exp.items.map((item) => [
    item.kind === 'action' ? 'Action' : 'Note',
    item.ref,
    COLUMN_LABEL[item.column],
    neutralise(item.text),
    neutralise(item.author),
    neutralise(item.owner),
    item.links.map((l) => (l.deleted ? `${l.ref} (deleted)` : l.ref)).join('; '),
    item.createdAt,
  ]);
  return toCsv([
    ['Type', '#', 'Column', 'Text', 'Author', 'Owner', 'Linked notes', 'Created'],
    ...rows,
  ]);
}

function detailText(detail) {
  if (detail === null) return '';
  return Object.entries(detail)
    .map(([key, value]) => {
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      return `${key}: ${neutralise(text)}`;
    })
    .join('; ');
}

function activityCsv(exp) {
  const rows = exp.activity.map((a) => [
    a.at,
    neutralise(a.person),
    a.event,
    a.item ?? '',
    detailText(a.detail),
  ]);
  return toCsv([['Time', 'Person', 'Event', 'Item', 'Detail'], ...rows]);
}

function exportFilename(boardName, now, format) {
  const slug =
    boardName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/, '') || 'retro';
  return `${slug}-${iso(now).slice(0, 10)}${SUFFIX[format]}`;
}

module.exports = { neutralise, toCsv, itemsCsv, activityCsv, exportFilename };
