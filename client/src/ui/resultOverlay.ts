import type { Result } from '../game/main';

export interface ResultOptions {
  result: Result;
  score: number;
  onPlayAgain(): void;
  onMenu(): void;
}

export function showResult(parent: HTMLElement, { result, score, onPlayAgain, onMenu }: ResultOptions): void {
  const dialog = document.createElement('dialog');
  dialog.className = `result ${result}`;
  dialog.setAttribute('aria-labelledby', 'result-title');
  // The heading takes focus, so a Space press meant for the game can't press a button.
  dialog.innerHTML = `
    <h2 id="result-title" tabindex="-1" autofocus>${result === 'won' ? 'You won' : 'You lost'}</h2>
    <p class="result-score"><span>Final score</span> <strong>${score.toLocaleString('en')}</strong></p>
    <div class="result-actions">
      <button type="button" class="button quiet to-menu">Main menu</button>
      <button type="button" class="button primary play-again">Play again</button>
    </div>`;
  dialog.querySelector('.play-again')!.addEventListener('click', onPlayAgain);
  dialog.querySelector('.to-menu')!.addEventListener('click', onMenu);
  // Closing with Escape would leave a finished game with nothing to do.
  dialog.addEventListener('cancel', (event) => event.preventDefault());
  parent.append(dialog);
  dialog.showModal();
}
