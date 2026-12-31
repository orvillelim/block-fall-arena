import * as THREE from 'three';
import { COLS, ROWS } from '../../../shared/src/game/constants';
import type { BoardState } from '../game/main';
import type { BoardAnimation } from './animation';
import { BlockMeshes } from './blockMeshes';
import { addLights, BOARD } from './style';

const FIELD_OF_VIEW = 20;
/** Board size plus room for its rounded frame. */
const VIEW_WIDTH = COLS + 1.2;
const VIEW_HEIGHT = ROWS + 1.2;

/** Draws one board into its own canvas, sized to fill `parent`. */
export class BoardView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 1, 200);
  private readonly meshes = new BlockMeshes();
  private readonly resizeObserver: ResizeObserver;

  constructor(private readonly parent: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    parent.append(this.renderer.domElement);

    addLights(this.scene);
    this.meshes.group.rotation.x = -BOARD.tilt;
    this.scene.add(this.meshes.group);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(parent);
    this.resize();
  }

  render(state: BoardState, animation?: BoardAnimation): void {
    this.meshes.update(state, animation);
    this.draw();
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    this.meshes.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.parent;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    const visibleHeight = Math.max(VIEW_HEIGHT, VIEW_WIDTH / this.camera.aspect);
    this.camera.position.z = visibleHeight / 2 / Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2));
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  private draw(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
