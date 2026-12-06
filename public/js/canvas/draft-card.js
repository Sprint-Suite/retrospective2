// A draft note on the canvas: a plain card in the author's colour under the editor overlay,
// shown only while the editor holds a draft.
import { Konva } from './konva.js';
import { isDraft } from '../model/editor.js';

const CARD = { name: 'draft', cornerRadius: 4, listening: false, shadowBlur: 6 };
const SHADOW = { shadowOpacity: 0.2, shadowOffsetY: 3 };

// Returns sync(editor), to run after every editor change; colour() is the author's colour.
export function createDraftCard(layer, colour) {
  let card = null;
  return function sync(editor) {
    if (!isDraft(editor)) {
      card?.destroy();
      card = null;
      layer.batchDraw();
      return;
    }
    const { x, y, w, h } = editor.create.geometry;
    card ??= new Konva.Rect({ ...CARD, ...SHADOW });
    if (!card.getLayer()) layer.add(card);
    card.setAttrs({ x, y, width: w, height: h, fill: colour() });
    layer.batchDraw();
  };
}
