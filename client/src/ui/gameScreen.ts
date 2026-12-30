import { boardFromText } from '../game/grid';
import { listenToKeyboard } from '../input/keyboard';
import { animationMs, BoardAnimation, prefersReducedMotion } from '../render/animation';
import { BoardView } from '../render/boardView';
import { matchResult, pauseText, rematchText, type MatchView } from './matchText';
import { showResult, type ResultOverlay } from './resultOverlay';
import type { Screen } from './screen';

/** Longest step the game takes at once, for example after switching tabs. */
const MAX_FRAME_MS = 100;

export interface GameScreenOptions {
  session: MatchView & { ready(): void };
  onLeave(): void;
}

const formatScore = (score: number) => score.toLocaleString('en');

/** Shows one match, from its countdown to its result. */
export function showGame(root: HTMLElement, { session, onLeave }: GameScreenOptions): Screen {
  const match = session.match!;
  const { game } = match;
  const screen = document.createElement('main');
  screen.className = 'game';
  screen.innerHTML = `
    <section class="player you">
      <h2 class="player-name"></h2>
      <p class="score"></p>
      <div class="board">
        <p class="countdown" role="status"></p>
        <div class="pause" hidden><p role="status"></p></div>
        <div class="garbage-bar" role="img" hidden></div>
      </div>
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
  const pause = find('.pause');
  const garbageBar = find('.garbage-bar');
  find('.you .player-name').textContent = session.me?.name ?? '';
  find('.opponent .player-name').textContent = session.enemy?.name ?? '';
  scoreText.textContent = formatScore(game.score);
  find('.quit').addEventListener('click', onLeave);

  const reducedMotion = prefersReducedMotion();
  const animation = reducedMotion ? undefined : new BoardAnimation(game);
  const view = new BoardView(find('.you .board'));
  const enemyView = new BoardView(find('.opponent .board'));

  const stopKeyboard = listenToKeyboard((action) => {
    // Letting go of a key always counts, or a piece could keep falling fast after a pause.
    if (session.isPlaying || action === 'softDropStop') game.dispatch(action);
  });

  const showGarbage = (rows: number) => {
    garbageBar.hidden = rows === 0;
    garbageBar.style.setProperty('--rows', String(rows));
    garbageBar.setAttribute('aria-label', `Garbage rows coming: ${rows}`);
  };
  showGarbage(game.waitingGarbage);

  const stopListening = [
    game.on('garbageChanged', ({ waiting }) => showGarbage(waiting)),
    game.on('scoreChanged', ({ score }) => {
      scoreText.textContent = formatScore(score);
      if (!reducedMotion) {
        scoreText.animate([{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], {
          duration: animationMs(260),
          easing: 'ease-out',
        });
      }
    }),
  ];

  /** The parts that change with time, not only with news from the server. */
  const showWaiting = () => {
    const text = pauseText(session, performance.now());
    pause.hidden = text === null;
    setText(pause.querySelector('p')!, text ?? '');

    const isCounting = text === null && session.state?.status === 'playing';
    const seconds = isCounting ? Math.max(0, Math.ceil((session.startsAt - performance.now()) / 1000)) : 0;
    if (setText(countdown, seconds === 0 ? '' : String(seconds)) && seconds > 0 && !reducedMotion) {
      countdown.animate([{ transform: 'scale(1.5)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], {
        duration: animationMs(220),
        easing: 'ease-out',
      });
    }
  };

  let enemyBoard = '';
  let result: ResultOverlay | undefined;
  const update = () => {
    const { enemy } = match;
    setText(find('.opponent .score'), formatScore(enemy.score));
    if (enemy.board !== enemyBoard) {
      enemyBoard = enemy.board;
      enemyView.render({ grid: boardFromText(enemyBoard), piece: null, shadow: null });
    }
    showWaiting();

    const status = session.state?.status;
    if (status !== 'finished' && status !== 'failed') return;
    if (!result) {
      stopKeyboard();
      result = showResult(screen, {
        ...matchResult(session),
        score: game.score,
        onPlayAgain: () => session.ready(),
        onMenu: onLeave,
      });
    }
    result.update({
      canPlayAgain: session.online && session.me?.ready === false,
      status: rematchText(session),
    });
  };
  update();

  let last = performance.now();
  let frameRequest = 0;
  const frame = (now: number) => {
    const elapsed = Math.min(Math.max(now - last, 0), MAX_FRAME_MS);
    last = now;
    showWaiting();
    if (session.isPlaying) {
      game.start();
      game.update(elapsed);
    }
    animation?.advance(elapsed);
    view.render(game.board, animation);
    frameRequest = requestAnimationFrame(frame);
  };
  frameRequest = requestAnimationFrame(frame);

  return {
    update,
    close() {
      cancelAnimationFrame(frameRequest);
      stopKeyboard();
      stopListening.forEach((stop) => stop());
      animation?.dispose();
      view.dispose();
      enemyView.dispose();
    },
  };
}

/** Returns true if the text changed. Screen readers would repeat text that is only set again. */
function setText(element: Element, text: string): boolean {
  if (element.textContent === text) return false;
  element.textContent = text;
  return true;
}
