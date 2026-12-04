// Pure note-editor logic: what opening and saving do to the draft.
export const STALE_MESSAGE = 'This note changed; copy your text';
export const BUSY_MESSAGE = 'Save or cancel your current note first';

// opened is the text the editor started from; a textarea that differs is a dirty draft.
export function openEditor(item, ref) {
  const { id, version, text } = item;
  return { itemId: id, ref, version, draft: text, opened: text, notice: null };
}

// What opening `item` does, given the current editor and its textarea text. A dirty
// draft is never replaced: the same note keeps its original version, so a save over
// someone else's change is refused stale; another note is refused.
export function editorOpening(editor, text, item, ref) {
  if (editor === null || text === editor.opened) {
    return { action: 'open', editor: openEditor(item, ref) };
  }
  if (editor.itemId === item.id) return { action: 'keep', editor: { ...editor, ref } };
  return { action: 'refuse', editor: { ...editor, notice: BUSY_MESSAGE } };
}

// Our own save closes the editor; any refusal keeps the draft so nothing typed is lost.
export function editorEvent(editor, msg) {
  if (!editor || msg.ref !== editor.ref) return editor;
  if (msg.type === 'item_edited') return null;
  if (msg.type !== 'refused') return editor;
  const notice = msg.code === 'stale' ? STALE_MESSAGE : `Refused: ${msg.code}`;
  return { ...editor, notice };
}
