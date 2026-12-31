import * as THREE from 'three';
import { COLS, ROWS } from '../../../shared/src/game/constants';
import type { BoardState } from '../../src/game/main';
import { SHAPE_NAMES, type ShapeName } from '../../../shared/src/game/shapes';
import type { BoardAnimation } from '../../src/render/animation';
import { BoardView } from '../../src/render/boardView';
import { PIECE_COLORS } from '../../src/render/style';

export interface MountedBoard {
  element: HTMLElement;
  view: BoardView;
  /** Draws the board and reads the picture back as text, one string per row. */
  draw(state: BoardState, animation?: BoardAnimation): string[];
  unmount(): void;
}

/** Puts a board on the page. The default size makes each square about 30 pixels. */
export function mountBoard(width = 340, height = 640): MountedBoard {
  const element = document.createElement('div');
  element.style.cssText = `width: ${width}px; height: ${height}px; background: #120828`;
  document.body.append(element);
  const view = new BoardView(element);
  return {
    element,
    view,
    draw(state, animation) {
      view.render(state, animation);
      return readPicture(view, element.querySelector('canvas')!);
    },
    unmount() {
      view.dispose();
      element.remove();
    },
  };
}

/** A full 20-row picture from its bottom rows, for comparing with `draw`. */
export function picture(...bottomRows: string[]): string[] {
  return [...Array<string>(ROWS - bottomRows.length).fill('.'.repeat(COLS)), ...bottomRows];
}

/**
 * Reads what is really on the canvas:
 * a capital letter is a block, a small letter is the landing shadow, "#" is a
 * block flashing white and "." is an empty square.
 */
function readPicture(view: BoardView, canvas: HTMLCanvasElement): string[] {
  const { width, height } = canvas;
  const copy = document.createElement('canvas');
  copy.width = width;
  copy.height = height;
  const context = copy.getContext('2d')!;
  // Has to happen right after drawing, before the browser clears the canvas.
  context.drawImage(canvas, 0, 0);
  const { data } = context.getImageData(0, 0, width, height);

  const camera = view['camera'];
  const board = view['meshes'].group;
  board.updateWorldMatrix(true, false);
  camera.updateMatrixWorld();

  /** Average colour of a 3x3 pixel patch at a point on the board. */
  const sample = (x: number, y: number): THREE.Color => {
    const point = new THREE.Vector3(x - (COLS - 1) / 2, (ROWS - 1) / 2 - y, 0);
    board.localToWorld(point).project(camera);
    const left = Math.round(((point.x + 1) / 2) * width) - 1;
    const top = Math.round(((1 - point.y) / 2) * height) - 1;
    const sum = [0, 0, 0];
    for (let row = top; row < top + 3; row++) {
      for (let column = left; column < left + 3; column++) {
        for (let c = 0; c < 3; c++) sum[c] += data[(row * width + column) * 4 + c];
      }
    }
    return new THREE.Color(...sum.map((total) => total / 9 / 255));
  };

  return Array.from({ length: ROWS }, (_, y) =>
    Array.from({ length: COLS }, (_, x) => {
      const edges = [[-0.41, 0], [0.41, 0], [0, -0.41], [0, 0.41]] as const;
      const edge = new THREE.Color(0, 0, 0);
      for (const [dx, dy] of edges) edge.add(sample(x + dx, y + dy));
      return readSquare(sample(x, y), edge.multiplyScalar(1 / edges.length));
    }).join(''),
  );
}

// Lightness from 0 to 1. Measured: an empty square's edge is about 0.13 and a
// block's or shadow's is 0.44 or more; a shadow's centre is at most 0.22 and a
// block's is at least 0.42.
const EMPTY_EDGE = 0.32;
const SHADOW_CENTRE = 0.32;
const FLASH_CENTRE = 0.7;

function readSquare(centre: THREE.Color, edge: THREE.Color): string {
  const { h: hue, l: edgeLightness } = hsl(edge);
  const { l: centreLightness } = hsl(centre);
  if (centreLightness > FLASH_CENTRE) return '#';
  if (edgeLightness < EMPTY_EDGE) return '.';
  const shape = closestShape(hue);
  return centreLightness < SHADOW_CENTRE ? shape.toLowerCase() : shape;
}

function closestShape(hue: number): ShapeName {
  const distance = (shape: ShapeName) => {
    const color = new THREE.Color().setStyle(PIECE_COLORS[shape], THREE.LinearSRGBColorSpace);
    const difference = Math.abs(hsl(color).h - hue);
    return Math.min(difference, 1 - difference);
  };
  return [...SHAPE_NAMES].sort((a, b) => distance(a) - distance(b))[0];
}

const hsl = (color: THREE.Color): THREE.HSL =>
  color.getHSL({ h: 0, s: 0, l: 0 }, THREE.LinearSRGBColorSpace);
