export type Result = 'won' | 'lost' | 'stopped';

const TITLES: Record<Result, string> = {
  won: 'You won',
  lost: 'You lost',
  stopped: 'Match stopped',
};

export interface ResultOptions {
  result: Result;
  reason: string;
  score: number;
  onPlayAgain(): void;
  onMenu(): void;
}

export interface ResultOverlay {
  /** `canPlayAgain` turns the button on or off, and `status` says what the other player is doing. */
  update(view: { canPlayAgain: boolean; status: string }): void;
}

export function showResult(
  parent: HTMLElement,
  { result, reason, score, onPlayAgain, onMenu }: ResultOptions,
): ResultOverlay {
  const dialog = document.createElement('dialog');
  dialog.className = `result ${result}`;
  dialog.setAttribute('aria-labelledby', 'result-title');
  // The heading takes focus, so a Space press meant for the game can't press a button.
  dialog.innerHTML = `
    <h2 id="result-title" tabindex="-1" autofocus>${TITLES[result]}</h2>
    <p class="result-reason"></p>
    <p class="result-score"><span>Final score</span> <strong>${score.toLocaleString('en')}</strong></p>
    <p class="result-status" role="status"></p>
    <div class="result-actions">
      <button type="button" class="button quiet to-menu">Main menu</button>
      <button type="button" class="button primary play-again">Play again</button>
    </div>`;
  dialog.querySelector('.result-reason')!.textContent = reason;
  const playAgain = dialog.querySelector<HTMLButtonElement>('.play-again')!;
  playAgain.addEventListener('click', onPlayAgain);
  dialog.querySelector('.to-menu')!.addEventListener('click', onMenu);
  // Closing with Escape would leave a finished game with nothing to do.
  dialog.addEventListener('cancel', (event) => event.preventDefault());
  parent.append(dialog);
  dialog.showModal();

  return {
    update({ canPlayAgain, status }) {
      playAgain.disabled = !canPlayAgain;
      dialog.querySelector('.result-status')!.textContent = status;
    },
  };
}
