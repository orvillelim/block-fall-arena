import { SHAPE_NAMES } from '../../../shared/src/game/shapes';
import { PIECE_COLORS } from '../render/style';

const COLORS = SHAPE_NAMES.map((name) => PIECE_COLORS[name]);

/** Fills an element with text, each letter in the next piece colour. */
export function setColorLetters(element: HTMLElement, text: string): void {
  // Screen readers get the whole text instead of separate letters.
  const spoken = document.createElement('span');
  spoken.className = 'visually-hidden';
  spoken.textContent = text;

  const visible = document.createElement('span');
  visible.setAttribute('aria-hidden', 'true');
  let index = 0;
  for (const word of text.split(' ')) {
    if (visible.childNodes.length > 0) visible.append(' ');
    const group = document.createElement('span');
    group.className = 'color-word';
    for (const character of word) {
      const letter = document.createElement('span');
      letter.className = 'color-letter';
      letter.textContent = character;
      letter.style.setProperty('--piece-color', COLORS[index++ % COLORS.length]);
      group.append(letter);
    }
    visible.append(group);
  }
  element.replaceChildren(spoken, visible);
}
