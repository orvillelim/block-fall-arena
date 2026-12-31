import { SHAPES_AHEAD } from './limits';
import { ShapeSchema, type GameRoomState, type Shape } from '../../shared/src/room-state';

/**
 * Makes sure there are enough shapes past the leading player. Shapes both players
 * have used are dropped at the same time. Returns true if the queue changed, and then
 * has to be saved before anyone sees it: nothing else can bring the same shapes back.
 */
export function topUpShapes(
  shapes: GameRoomState['nextShapes'],
  { leading, trailing }: { leading: number; trailing: number },
): boolean {
  const needed = leading + SHAPES_AHEAD + 1;
  if (shapes.startIndex + shapes.queue.length >= needed) return false;
  while (shapes.startIndex + shapes.queue.length < needed) shapes.queue.push(...shuffledSet());
  shapes.queue.splice(0, trailing - shapes.startIndex);
  shapes.startIndex = trailing;
  return true;
}

/** All seven shapes in random order. */
function shuffledSet(): Shape[] {
  const set = [...ShapeSchema.options];
  for (let i = set.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1);
    [set[i], set[j]] = [set[j], set[i]];
  }
  return set;
}

/**
 * A whole number from 0 up to `limit` (not included). Unlike numbers that all come from
 * one seed, nobody can work out the next one from those before it.
 */
export function randomBelow(limit: number): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] % limit;
}
