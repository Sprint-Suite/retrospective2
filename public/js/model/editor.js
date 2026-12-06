// Pure note-editor state. An editor is { itemId, version, opened, draft, phase, leaseRef,
// pending, notice, savingSince, gone }: phase is 'open', 'saving' or 'offline'; leaseRef is
// the ref of the latest edit_start; pending is { ref, draft } for the one unanswered save.
// No function here ever discards the draft except a deliberate close or discard.
// A new note starts as a local draft: itemId null, create { kind, geometry }, never any lease
// message; it reaches the server only as one `create` carrying its text.
export const STALE_MESSAGE = 'This note changed; copy your text';
export const HELD_MESSAGE = 'Someone else is editing this note; copy your text';
export const DELETED_MESSAGE = 'This note was deleted; copy your text';
export const OFFLINE_MESSAGE = 'Reconnecting… your text is kept.';
export const BUSY_MESSAGE = 'Save or cancel your current note first';
export const FORBIDDEN_MESSAGE = 'You can no longer edit this note; copy your text';
export const FULL_MESSAGE = 'This board is full (300 notes)';
export const AMBIGUOUS_MESSAGE =
  'You were disconnected while adding this. Check the board before saving again.';
export const CREATE_FAILED_MESSAGE = 'The note could not be added; copy your text';

// A save with no reply this long means the link is broken.
const SAVE_TIMEOUT_MS = 10000;
const REFUSAL_MESSAGES = {
  stale: STALE_MESSAGE,
  being_edited: HELD_MESSAGE,
  gone: DELETED_MESSAGE,
  forbidden: FORBIDDEN_MESSAGE,
};
// Refusals after which the server holds no lease and will take no save: the draft is
// kept to copy, and Save is off.
const FINAL_REFUSALS = new Set(['gone', 'forbidden']);
const unchanged = (editor) => ({ editor, send: [] });
const editStart = (itemId, ref) => ({ type: 'edit_start', itemId, ref });

export function openEditor(item, ref) {
  const { id, version, text } = item;
  return {
    itemId: id,
    version,
    opened: text,
    draft: text,
    phase: 'open',
    leaseRef: ref,
    pending: null,
    notice: null,
    savingSince: null,
    gone: false,
  };
}

export function openDraft({ kind, geometry }) {
  return {
    itemId: null,
    draft: '',
    opened: '',
    phase: 'open',
    create: { kind, geometry },
    ambiguous: false,
    pending: null,
    notice: null,
    savingSince: null,
    gone: false,
  };
}

export const isDraft = (editor) => editor !== null && editor.create !== undefined;

export const isDirty = (editor) => editor.draft !== editor.opened;

// Text not yet known to be saved: a dirty draft, or a save with no reply even if the
// draft has since been typed back to the opened text. Such an editor is never replaced.
export const unsaved = (editor) => editor !== null && (isDirty(editor) || editor.pending !== null);

// Back to editable with a notice; the draft is kept and any save is forgotten.
const reopened = (editor, notice, gone = editor.gone) => ({
  ...editor,
  phase: 'open',
  pending: null,
  savingSince: null,
  notice,
  gone,
});

// Whether the server may still hold this editor's lease.
const mayHoldLease = (editor) => !isDraft(editor) && editor.phase !== 'offline' && !editor.gone;

// What opening `item` does. An unsaved editor is never replaced: the same note is kept as
// it is, another note is refused. A clean one is swapped for the item at its latest version.
export function editorOpening(editor, item, ref) {
  if (!unsaved(editor)) {
    const release = editor && editor.itemId !== item.id && mayHoldLease(editor);
    const send = release ? [{ type: 'edit_end', itemId: editor.itemId }] : [];
    return {
      action: 'open',
      editor: openEditor(item, ref),
      send: [...send, editStart(item.id, ref)],
    };
  }
  if (editor.itemId === item.id) return { action: 'keep', editor, send: [] };
  return { action: 'refuse', editor: { ...editor, notice: BUSY_MESSAGE }, send: [] };
}

// The textarea is read-only while saving, so typing then changes nothing.
export const typed = (editor, text) =>
  editor.phase === 'saving' ? editor : { ...editor, draft: text };

// Sends the draft as one create. Blank text just closes it.
function sendDraft(editor, ref, now) {
  const { kind, geometry } = editor.create;
  if (editor.draft.trim() === '') return { editor: null, send: [] };
  return {
    editor: {
      ...editor,
      phase: 'saving',
      pending: { ref, draft: editor.draft },
      savingSince: now,
      notice: null,
      ambiguous: false,
    },
    send: [{ type: 'create', kind, ...geometry, text: editor.draft, ref }],
  };
}

// Blur or Esc on a draft. Only Save or Ctrl+Enter resolves an ambiguous one.
const finishDraft = (editor, ref, now) =>
  editor.phase !== 'open' || editor.ambiguous ? unchanged(editor) : sendDraft(editor, ref, now);

// The explicit Save button and Ctrl+Enter: the user has seen the warning, if any.
export function saveDraft(editor, ref, now) {
  return editor.phase === 'open' ? sendDraft(editor, ref, now) : unchanged(editor);
}

export const cancelDraft = () => ({ editor: null, send: [] });

// Blur, Ctrl+Enter or Esc. Offline, gone or already saving: nothing is sent.
export function finish(editor, ref, now) {
  if (editor === null) return unchanged(null);
  if (isDraft(editor)) return finishDraft(editor, ref, now);
  if (editor.phase !== 'open' || editor.gone) return unchanged(editor);
  if (!isDirty(editor))
    return { editor: null, send: [{ type: 'edit_end', itemId: editor.itemId, ref }] };
  const { itemId, version, draft } = editor;
  return {
    editor: { ...editor, phase: 'saving', pending: { ref, draft }, savingSince: now, notice: null },
    send: [{ type: 'edit_save', itemId, version, text: draft, ref }],
  };
}

// Discarding during a save could lose the draft if the save is then refused.
export const canDiscard = (editor) => editor.phase !== 'saving';

// Closes without saving: for a draft the user has copied after a conflict.
export function discard(editor) {
  const send = mayHoldLease(editor) ? [{ type: 'edit_end', itemId: editor.itemId }] : [];
  return { editor: null, send };
}

// A `forbidden` sent when the role was lost carries no ref, only the item.
function ours(editor, msg) {
  if (msg.type === 'item_deleted') return msg.itemId === editor.itemId;
  if (msg.type === 'refused' && msg.code === 'forbidden' && msg.ref === undefined) {
    return msg.itemId === editor.itemId;
  }
  return msg.ref !== undefined && (msg.ref === editor.pending?.ref || msg.ref === editor.leaseRef);
}

// A lease refusal during a save only informs: the save's own reply decides.
function refused(editor, msg) {
  const notice = REFUSAL_MESSAGES[msg.code] ?? `Refused: ${msg.code}`;
  if (editor.phase === 'saving' && msg.ref !== editor.pending.ref) return { ...editor, notice };
  return reopened(editor, notice, editor.gone || FINAL_REFUSALS.has(msg.code));
}

// After a team update: an editor on a note this person may no longer change ends as if
// refused `forbidden`.
export function editorRoleChanged(editor, allowed) {
  if (editor === null || allowed || editor.gone || isDraft(editor)) return unchanged(editor);
  return unchanged(reopened(editor, FORBIDDEN_MESSAGE, true));
}

// The reply to a draft's create: the note arriving ends the draft; a refusal reopens it.
function draftEvent(editor, msg) {
  if (msg.ref === undefined || msg.ref !== editor.pending?.ref) return unchanged(editor);
  if (msg.type === 'item_created') return unchanged(null);
  if (msg.type !== 'refused') return unchanged(editor);
  const notice = msg.code === 'board_full' ? FULL_MESSAGE : CREATE_FAILED_MESSAGE;
  return unchanged(reopened(editor, notice));
}

export function editorEvent(editor, msg) {
  if (isDraft(editor)) return draftEvent(editor, msg);
  if (editor === null || !ours(editor, msg)) return unchanged(editor);
  if (msg.type === 'item_deleted') return unchanged(reopened(editor, DELETED_MESSAGE, true));
  if (msg.type === 'item_edited' && msg.ref === editor.pending?.ref) return unchanged(null);
  if (msg.type !== 'refused') return unchanged(editor);
  return unchanged(refused(editor, msg));
}

export function editorTick(editor, now) {
  const late = editor?.phase === 'saving' && now - editor.savingSince >= SAVE_TIMEOUT_MS;
  if (!late) return { editor, dropSocket: false };
  return { editor: editorDisconnected(editor), dropSocket: true };
}

// The draft and any pending save are kept for editorWelcomed to reconcile. A draft's
// pending create has an unknown outcome, which is remembered as ambiguous.
export function editorDisconnected(editor) {
  if (editor === null || editor.gone) return editor;
  const offline = { ...editor, phase: 'offline', savingSince: null, notice: OFFLINE_MESSAGE };
  if (!isDraft(editor)) return offline;
  return { ...offline, ambiguous: editor.ambiguous || editor.pending !== null };
}

// A save that landed shows as the item holding exactly the pending draft.
function adoptLanded(editor, item) {
  if (editor.pending?.draft !== item.text) return editor;
  return { ...editor, version: item.version, opened: item.text };
}

// A draft holds no lease and has no item to reconcile with.
const welcomedDraft = (editor) => ({
  ...editor,
  phase: 'open',
  pending: null,
  savingSince: null,
  notice: editor.ambiguous ? AMBIGUOUS_MESSAGE : null,
});

// Reconciles with the item in a new welcome. A new socket holds no lease, so an editor
// that stays open asks for one again.
export function editorWelcomed(editor, item, ref) {
  if (editor === null) return unchanged(null);
  if (isDraft(editor)) return unchanged(welcomedDraft(editor));
  if (!item) return unchanged(reopened(editor, DELETED_MESSAGE, true));
  const adopted = adoptLanded(editor, item);
  if (adopted.draft === item.text) return unchanged(null);
  if (!unsaved(editor)) return { editor: openEditor(item, ref), send: [editStart(item.id, ref)] };
  const notice = item.version === adopted.version ? null : STALE_MESSAGE;
  const next = { ...reopened(adopted, notice, false), leaseRef: ref };
  return { editor: next, send: [editStart(item.id, ref)] };
}

// Keys inside the textarea. Mid-composition keys belong to the IME.
export function editorKey(event) {
  if (event.isComposing || event.keyCode === 229) return null;
  if (event.key === 'Escape') return 'finish';
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) return 'finish';
  return null;
}

export const canCreate = (editor) => !unsaved(editor);

export const createMessage = (geometry, ref, kind = 'note') => ({
  type: 'create',
  kind,
  ref,
  ...geometry,
});

// Our own create came back. The server gave this socket the new note's lease; an unsaved
// editor is not replaced, so that lease goes back and the draft's is asked for again.
export function afterOwnCreate(editor, item, ref) {
  if (canCreate(editor)) return { editor, send: [], openNew: true };
  const send = [{ type: 'edit_end', itemId: item.id }];
  if (mayHoldLease(editor)) send.push(editStart(editor.itemId, ref));
  return { editor: { ...editor, leaseRef: ref }, send, openNew: false };
}
