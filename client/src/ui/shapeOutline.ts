import { shapeCells, type ShapeName } from '../../../shared/src/game/shapes';
import { PIECE_COLORS } from '../render/style';

/** The outline of a shape, one `em` per square. It takes up no space of its own. */
export function shapeOutline(shape: ShapeName): HTMLElement {
  const outline = document.createElement('div');
  outline.className = 'shape-outline';
  outline.style.setProperty('--piece-color', PIECE_COLORS[shape]);
  for (const [x, y] of shapeCells(shape, 0)) {
    const cell = document.createElement('i');
    cell.style.left = `${x}em`;
    cell.style.top = `${y}em`;
    outline.append(cell);
  }
  return outline;
}
