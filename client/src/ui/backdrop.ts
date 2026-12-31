import { SHAPE_NAMES } from '../../../shared/src/game/shapes';
import { animationMs } from '../render/animation';
import { shapeOutline } from './shapeOutline';

/** Outlined pieces drifting down behind the menu and lobby. */
export function createBackdrop(): HTMLElement {
  const backdrop = document.createElement('div');
  backdrop.className = 'backdrop';
  backdrop.setAttribute('aria-hidden', 'true');

  const count = SHAPE_NAMES.length * 2;
  for (let i = 0; i < count; i++) {
    const shape = SHAPE_NAMES[i % SHAPE_NAMES.length];
    const duration = animationMs(18 + ((i * 7) % 13));
    const piece = shapeOutline(shape);
    piece.classList.add('backdrop-piece');
    // Steps of 5 spread the pieces out without neighbours falling in order.
    piece.style.left = `${(((i * 5) % count) / count) * 100}%`;
    piece.style.fontSize = `${22 + ((i * 11) % 18)}px`;
    piece.style.animationDuration = `${duration}s`;
    // Negative delays start each piece part of the way down.
    piece.style.animationDelay = `${-((i * 0.47) % 1) * duration}s`;
    backdrop.append(piece);
  }
  return backdrop;
}
