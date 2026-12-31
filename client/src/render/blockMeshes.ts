import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { COLS, ROWS } from '../../../shared/src/game/constants';
import { GARBAGE, type BlockName } from '../../../shared/src/game/grid';
import type { BoardState } from '../game/main';
import { pieceCells, SHAPE_NAMES } from '../../../shared/src/game/shapes';
import type { BoardAnimation } from './animation';
import { BLOCK_BRIGHTNESS, BOARD, GARBAGE_COLOR, GLOW_OPACITY, PIECE_COLORS, SHADOW } from './style';

/** A full grid, a piece above it, and cleared blocks still fading out. */
const MAX_BLOCKS = COLS * ROWS * 2 + 4;
const WHITE = new THREE.Color('#ffffff');

/** Centre of a grid square, with the board centred on the origin. */
const toWorldX = (x: number) => x - (COLS - 1) / 2;
const toWorldY = (y: number) => (ROWS - 1) / 2 - y;

/** Draws many copies of one mesh, each with its own position, size and colour. */
class Copies {
  readonly mesh: THREE.InstancedMesh;
  private readonly matrix = new THREE.Matrix4();

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number, private readonly z: number) {
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.frustumCulled = false;
    this.mesh.setColorAt(0, new THREE.Color());
    this.mesh.count = 0;
  }

  clear(): void {
    this.mesh.count = 0;
  }

  add(x: number, y: number, color: THREE.Color, scale = 1): void {
    const index = this.mesh.count++;
    this.matrix.makeScale(scale, scale, scale).setPosition(toWorldX(x), toWorldY(y), this.z);
    this.mesh.setMatrixAt(index, this.matrix);
    this.mesh.setColorAt(index, color);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    const material = this.mesh.material as THREE.MeshBasicMaterial;
    material.map?.dispose();
    material.dispose();
    this.mesh.dispose();
  }
}

function roundedRect(width: number, height: number, radius: number): THREE.Shape {
  const x = width / 2;
  const y = height / 2;
  return new THREE.Shape()
    .moveTo(-x + radius, -y)
    .lineTo(x - radius, -y)
    .absarc(x - radius, -y + radius, radius, -Math.PI / 2, 0, false)
    .absarc(x - radius, y - radius, radius, 0, Math.PI / 2, false)
    .absarc(-x + radius, y - radius, radius, Math.PI / 2, Math.PI, false)
    .absarc(-x + radius, -y + radius, radius, Math.PI, Math.PI * 1.5, false) as THREE.Shape;
}

const squareGeometry = () => new THREE.ShapeGeometry(roundedRect(0.92, 0.92, 0.2), 6);

function outlineGeometry(): THREE.BufferGeometry {
  const outline = roundedRect(0.92, 0.92, 0.2);
  outline.holes.push(roundedRect(0.76, 0.76, 0.13));
  return new THREE.ShapeGeometry(outline, 6);
}

/** A bright rounded outline that fades outwards. */
function glowTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  context.strokeStyle = '#fff';
  context.shadowColor = '#fff';
  for (const [blur, width] of [[22, 3], [10, 4], [0, 5]]) {
    context.shadowBlur = blur;
    context.lineWidth = width;
    context.beginPath();
    context.roundRect(35, 35, 58, 58, 9);
    context.stroke();
  }
  return new THREE.CanvasTexture(canvas);
}

/** The board backing, blocks and landing shadow. */
export class BlockMeshes {
  readonly group = new THREE.Group();

  private readonly panel = new THREE.Mesh(
    new THREE.ShapeGeometry(roundedRect(COLS + 0.6, ROWS + 0.6, 0.55), 10),
    new THREE.MeshBasicMaterial({ color: BOARD.panel }),
  );
  private readonly squares = new Copies(squareGeometry(), new THREE.MeshBasicMaterial(), COLS * ROWS, -0.45);
  private readonly shadowFill = new Copies(
    squareGeometry(),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: SHADOW.fill, depthWrite: false }),
    4,
    -0.4,
  );
  private readonly shadowOutline = new Copies(
    outlineGeometry(),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: SHADOW.outline, depthWrite: false }),
    4,
    -0.35,
  );
  private readonly blocks = new Copies(
    new RoundedBoxGeometry(0.88, 0.88, 0.5, 3, 0.12),
    new THREE.MeshStandardMaterial({ roughness: 0.5 }),
    MAX_BLOCKS,
    0,
  );
  private readonly glow = new Copies(
    new THREE.PlaneGeometry(2, 2),
    new THREE.MeshBasicMaterial({
      map: glowTexture(),
      transparent: true,
      opacity: GLOW_OPACITY,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
    MAX_BLOCKS,
    0.27,
  );
  private readonly colors = Object.fromEntries([
    ...SHAPE_NAMES.map((name) => [name, new THREE.Color(PIECE_COLORS[name])]),
    [GARBAGE, new THREE.Color(GARBAGE_COLOR)],
  ]) as Record<BlockName, THREE.Color>;

  constructor() {
    this.panel.position.z = -0.5;
    const squareColor = new THREE.Color(BOARD.square);
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) this.squares.add(x, y, squareColor);
    }
    this.group.add(this.panel);
    for (const copies of [this.squares, this.shadowFill, this.shadowOutline, this.blocks, this.glow]) {
      this.group.add(copies.mesh);
    }
  }

  update({ grid, piece, shadow }: BoardState, animation?: BoardAnimation): void {
    for (const copies of [this.blocks, this.glow, this.shadowFill, this.shadowOutline]) copies.clear();

    this.group.position.y = -(animation?.bounce ?? 0);

    grid.forEach((row, y) => {
      row.forEach((shape, x) => {
        if (shape) this.addBlock(x, y - (animation?.lift(x, y) ?? 0), shape, animation?.popStrength(x, y));
      });
    });

    if (animation?.clearing) {
      const { cells, strength } = animation.clearing;
      for (const { x, y, shape } of cells) this.addBlock(x, y, shape, 1, strength);
    }

    if (piece) {
      const { x: dx, y: dy } = animation?.pieceOffset ?? { x: 0, y: 0 };
      for (const [x, y] of pieceCells(piece)) {
        if (y >= 0) this.addBlock(x + dx, Math.max(0, y + dy), piece.shape);
      }
    }

    if (shadow) {
      for (const [x, y] of pieceCells(shadow)) {
        if (y < 0) continue;
        this.shadowFill.add(x, y, this.colors[shadow.shape]);
        this.shadowOutline.add(x, y, this.colors[shadow.shape]);
      }
    }
  }

  /** `flash` whitens the block, from 0 to 1. */
  private addBlock(x: number, y: number, shape: BlockName, flash = 0, scale = 1): void {
    const color = this.colors[shape].clone().lerp(WHITE, flash * 0.8);
    this.glow.add(x, y, color, scale);
    const brightness = BLOCK_BRIGHTNESS + (1 - BLOCK_BRIGHTNESS) * flash;
    this.blocks.add(x, y, color.clone().multiplyScalar(brightness), scale);
  }

  dispose(): void {
    this.panel.geometry.dispose();
    this.panel.material.dispose();
    for (const copies of [this.squares, this.shadowFill, this.shadowOutline, this.blocks, this.glow]) {
      copies.dispose();
    }
  }
}
