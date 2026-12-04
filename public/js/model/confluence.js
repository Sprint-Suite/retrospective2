// Renders an export (the `json` export model) for pasting into Confluence: rich HTML for
// the clipboard's text/html flavour and readable text for text/plain. DOM-free.
// Every user value reaches the HTML through escapeHtml; nothing else is interpolated.
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const COLUMNS = ['Keep Doing', 'Stop Doing', 'Start Doing'];
const ACTIONS_COLUMN = 'Actions';
const QUOTE_CHARS = 40;

export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

const heading = (exp) => `${exp.board.name} – ${exp.board.exportedAt.slice(0, 10)}`;
const attendee = (p) => (p.facilitator ? `${p.name} (facilitator)` : p.name);

// Code points, so an emoji is never cut in half.
function quote(text) {
  const chars = Array.from(text);
  const cut = chars.length > QUOTE_CHARS ? `${chars.slice(0, QUOTE_CHARS).join('')}…` : text;
  return `"${cut}"`;
}

function linkLabel(link, notes) {
  const note = link.deleted ? undefined : notes.get(link.ref);
  return note === undefined ? `${link.ref} (deleted)` : `${link.ref} ${quote(note.text)}`;
}

const sourceNotes = (action, notes) => action.links.map((l) => linkLabel(l, notes)).join('; ');

function sections(exp) {
  const notes = new Map(exp.items.filter((i) => i.kind === 'note').map((i) => [i.ref, i]));
  const notesIn = (column) => exp.items.filter((i) => i.kind === 'note' && i.column === column);
  const columns = COLUMNS.map((column) => ({ column, rows: notesIn(column) }));
  const parked = notesIn(ACTIONS_COLUMN);
  if (parked.length) columns.push({ column: 'Notes in Actions', rows: parked });
  const actions = exp.items.filter((i) => i.kind === 'action');
  return { notes, columns, actions };
}

const row = (tag, values) =>
  `<tr>${values.map((v) => `<${tag}>${escapeHtml(v)}</${tag}>`).join('')}</tr>`;

const table = (head, rows) =>
  `<table><thead>${row('th', head)}</thead><tbody>${rows.map((r) => row('td', r)).join('')}</tbody></table>`;

export function confluenceHtml(exp) {
  const { notes, columns, actions } = sections(exp);
  const team = exp.team.map((p) => `<li>${escapeHtml(attendee(p))}</li>`).join('');
  const noteTables = columns.map(
    ({ column, rows }) =>
      `<h2>${escapeHtml(column)}</h2>` +
      table(
        ['#', 'Text', 'Author'],
        rows.map((n) => [n.ref, n.text, n.author]),
      ),
  );
  const actionRows = actions.map((a) => [a.ref, a.text, a.owner, sourceNotes(a, notes)]);
  return [
    `<h1>${escapeHtml(heading(exp))}</h1>`,
    `<h2>Attendees</h2><ul>${team}</ul>`,
    ...noteTables,
    '<h2>Actions</h2>',
    table(['A#', 'Text', 'Owner', 'Source notes'], actionRows),
  ].join('');
}

function actionLine(action, notes) {
  const owner = action.owner ? ` (owner: ${action.owner})` : '';
  const links = action.links.length ? ` [${sourceNotes(action, notes)}]` : '';
  return `${action.ref} ${action.text}${owner}${links}`;
}

export function confluenceText(exp) {
  const { notes, columns, actions } = sections(exp);
  const blocks = [
    `${heading(exp)}\nAttendees: ${exp.team.map(attendee).join(', ')}`,
    ...columns.map(({ column, rows }) =>
      [column, ...rows.map((n) => `${n.ref} ${n.text} (${n.author})`)].join('\n'),
    ),
    ['Actions', ...actions.map((a) => actionLine(a, notes))].join('\n'),
  ];
  return `${blocks.join('\n\n')}\n`;
}
