import { shapeCells, SHAPE_NAMES } from '../game/shapes';
import { animationMs } from '../render/animation';
import { PIECE_COLORS } from '../render/style';

/** Outlined pieces drifting down behind the menu and lobby. */
export function createBackdrop(): HTMLElement {
  const backdrop = document.createElement('div');
  backdrop.className = 'backdrop';
  backdrop.setAttribute('aria-hidden', 'true');

  const count = SHAPE_NAMES.length * 2;
  for (let i = 0; i < count; i++) {
    const shape = SHAPE_NAMES[i % SHAPE_NAMES.length];
    const duration = animationMs(18 + ((i * 7) % 13));
    const piece = document.createElement('div');
    piece.className = 'backdrop-piece';
    piece.style.setProperty('--piece-color', PIECE_COLORS[shape]);
    // Steps of 5 spread the pieces out without neighbours falling in order.
    piece.style.left = `${(((i * 5) % count) / count) * 100}%`;
    piece.style.fontSize = `${22 + ((i * 11) % 18)}px`;
    piece.style.animationDuration = `${duration}s`;
    // Negative delays start each piece part of the way down.
    piece.style.animationDelay = `${-((i * 0.47) % 1) * duration}s`;
    for (const [x, y] of shapeCells(shape, 0)) {
      const cell = document.createElement('i');
      cell.style.left = `${x}em`;
      cell.style.top = `${y}em`;
      piece.append(cell);
    }
    backdrop.append(piece);
  }
  return backdrop;
}
