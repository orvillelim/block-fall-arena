/** The neon look: piece colours, board colours and lighting. */
import * as THREE from 'three';
import type { ShapeName } from '../../../shared/src/game/shapes';

export const PIECE_COLORS: Record<ShapeName, string> = {
  I: '#22e9ff',
  O: '#ffe43b',
  T: '#c061ff',
  S: '#45ff7d',
  Z: '#ff3d6b',
  J: '#4d7dff',
  L: '#ff9a2e',
};

export const GARBAGE_COLOR = '#9a94ad';

export const BOARD = {
  panel: '#0b0820',
  square: '#17112f',
  /** How far the board leans back, in radians. */
  tilt: 0.1,
};

/** Strength of the landing shadow, 0 to 1. */
export const SHADOW = { fill: 0.16, outline: 0.95 };

export const GLOW_OPACITY = 0.75;
/** Blocks are dimmed so that their glowing outline stands out. */
export const BLOCK_BRIGHTNESS = 0.3;

export function addLights(scene: THREE.Scene): void {
  scene.add(new THREE.AmbientLight('#ffffff', 1.5));
  const front = new THREE.DirectionalLight('#ffffff', 1.4);
  front.position.set(0, 10, 20);
  scene.add(front);
}
