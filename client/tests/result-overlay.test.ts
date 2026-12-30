// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { showResult } from '../src/ui/resultOverlay';

it.each([
  ['won', 'You won'],
  ['lost', 'You lost'],
] as const)('shows the %s screen with the score and both choices', (result, title) => {
  document.body.replaceChildren();
  const onPlayAgain = vi.fn();
  const onMenu = vi.fn();
  showResult(document.body, { result, score: 12300, onPlayAgain, onMenu });

  expect(document.querySelector('h2')!.textContent).toBe(title);
  expect(document.querySelector('.result-score')!.textContent).toContain('12,300');
  document.querySelector<HTMLButtonElement>('.play-again')!.click();
  expect(onPlayAgain).toHaveBeenCalledOnce();
  document.querySelector<HTMLButtonElement>('.to-menu')!.click();
  expect(onMenu).toHaveBeenCalledOnce();
});
