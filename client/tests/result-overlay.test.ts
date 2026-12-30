// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { showResult } from '../src/ui/resultOverlay';

it.each([
  ['won', 'You won'],
  ['lost', 'You lost'],
  ['stopped', 'Match stopped'],
] as const)('shows the %s screen with the reason, the score and both choices', (result, title) => {
  document.body.replaceChildren();
  const onPlayAgain = vi.fn();
  const onMenu = vi.fn();
  const overlay = showResult(document.body, { result, reason: '<b>Ben</b> left.', score: 12300, onPlayAgain, onMenu });
  expect(document.querySelector('h2')!.textContent).toBe(title);
  // Names come from other players, so they must never become markup.
  expect(document.querySelector('.result-reason')!.textContent).toBe('<b>Ben</b> left.');
  expect(document.querySelector('.result-score')!.textContent).toContain('12,300');
  const playAgain = document.querySelector<HTMLButtonElement>('.play-again')!;
  playAgain.click();
  expect(onPlayAgain).toHaveBeenCalledOnce();
  overlay.update({ canPlayAgain: false, status: 'Waiting for Ben…' });
  expect(playAgain.disabled).toBe(true);
  expect(document.querySelector('.result-status')!.textContent).toBe('Waiting for Ben…');
  document.querySelector<HTMLButtonElement>('.to-menu')!.click();
  expect(onMenu).toHaveBeenCalledOnce();
});
