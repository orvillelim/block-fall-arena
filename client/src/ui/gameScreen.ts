import { Game } from '../game/main';
import { listenToKeyboard } from '../input/keyboard';
import { animationMs, BoardAnimation, prefersReducedMotion } from '../render/animation';
import { BoardView } from '../render/boardView';
import type { Opponent } from '../services/opponent';
import { showResult } from './resultOverlay';

const COUNTDOWN_FROM = 3;
const COUNTDOWN_STEP_MS = 800;
/** Longest step the game takes at once, for example after switching tabs. */
const MAX_FRAME_MS = 100;

export interface GameScreenOptions {
  username: string;
  opponent: Opponent;
  onPlayAgain(): void;
  onMenu(): void;
}

const formatScore = (score: number) => score.toLocaleString('en');

/** Runs one match. Returns a function that stops it and frees its resources. */
export function showGame(root: HTMLElement, options: GameScreenOptions): () => void {
  const { username, opponent, onPlayAgain, onMenu } = options;
  const screen = document.createElement('main');
  screen.className = 'game';
  screen.innerHTML = `
    <section class="player you">
      <h2 class="player-name"></h2>
      <p class="score">0</p>
      <div class="board"><p class="countdown" role="status"></p></div>
    </section>
    <span class="versus" aria-hidden="true">VS</span>
    <section class="player opponent">
      <h2 class="player-name"></h2>
      <p class="score"></p>
      <div class="board"></div>
    </section>
    <footer class="game-footer">
      <ul class="keys">
        <li><kbd>←</kbd><kbd>→</kbd> Move</li>
        <li><kbd>↑</kbd> Rotate</li>
        <li><kbd>↓</kbd> Faster</li>
        <li><kbd>Space</kbd> Drop</li>
      </ul>
      <button type="button" class="button quiet quit">Leave game</button>
    </footer>`;
  root.append(screen);

  const find = <T extends HTMLElement>(selector: string) => screen.querySelector<T>(selector)!;
  const scoreText = find('.you .score');
  const countdown = find('.countdown');
  find('.you .player-name').textContent = username;
  find('.opponent .player-name').textContent = opponent.name;
  find('.opponent .score').textContent = formatScore(opponent.score);
  find('.quit').addEventListener('click', onMenu);

  const game = new Game();
  const reducedMotion = prefersReducedMotion();
  const animation = reducedMotion ? undefined : new BoardAnimation(game);
  const view = new BoardView(find('.you .board'));
  const opponentView = new BoardView(find('.opponent .board'));
  opponentView.render(opponent.board);

  const stopKeyboard = listenToKeyboard((action) => game.dispatch(action));

  game.on('scoreChanged', ({ score }) => {
    scoreText.textContent = formatScore(score);
    if (!reducedMotion) {
      scoreText.animate([{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], {
        duration: animationMs(260),
        easing: 'ease-out',
      });
    }
  });
  game.on('ended', ({ result, score }) => {
    stopKeyboard();
    showResult(screen, { result, score, onPlayAgain, onMenu });
  });

  let countdownTimer = 0;
  const countDown = (value: number) => {
    if (value === 0) {
      countdown.remove();
      game.start();
      return;
    }
    countdown.textContent = String(value);
    if (!reducedMotion) {
      countdown.animate([{ transform: 'scale(1.5)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], {
        duration: animationMs(220),
        easing: 'ease-out',
      });
    }
    countdownTimer = window.setTimeout(() => countDown(value - 1), COUNTDOWN_STEP_MS);
  };
  countDown(COUNTDOWN_FROM);

  let last = performance.now();
  let frameRequest = 0;
  const frame = (now: number) => {
    const elapsed = Math.min(Math.max(now - last, 0), MAX_FRAME_MS);
    last = now;
    game.update(elapsed);
    animation?.advance(elapsed);
    view.render(game.board, animation);
    frameRequest = requestAnimationFrame(frame);
  };
  frameRequest = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(frameRequest);
    clearTimeout(countdownTimer);
    stopKeyboard();
    animation?.dispose();
    view.dispose();
    opponentView.dispose();
  };
}
