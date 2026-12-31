import { SHAPES_AHEAD } from './limits';
import { ShapeSchema, type GameRoomState, type Shape } from '../../shared/src/room-state';

/**
 * Makes sure there are enough shapes past the leading player. Shapes both players
 * have used are dropped at the same time. Returns true if the queue changed.
 */
export function topUpShapes(
  shapes: GameRoomState['nextShapes'],
  random: { state: number },
  { leading, trailing }: { leading: number; trailing: number },
): boolean {
  const needed = leading + SHAPES_AHEAD + 1;
  if (shapes.startIndex + shapes.queue.length >= needed) return false;
  while (shapes.startIndex + shapes.queue.length < needed) shapes.queue.push(...shuffledSet(random));
  shapes.queue.splice(0, trailing - shapes.startIndex);
  shapes.startIndex = trailing;
  return true;
}

/** All seven shapes in random order. */
function shuffledSet(random: { state: number }): Shape[] {
  const set = [...ShapeSchema.options];
  for (let i = set.length - 1; i > 0; i--) {
    const j = nextRandom(random, i + 1);
    [set[i], set[j]] = [set[j], set[i]];
  }
  return set;
}

/** A whole number from 0 up to `limit` (not included), which nobody can predict. */
export function randomBelow(limit: number): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] % limit;
}

/**
 * A whole number from 0 up to `limit` (not included), using the mulberry32
 * generator. Unlike Math.random, its position can be saved with the room.
 */
function nextRandom(random: { state: number }, limit: number): number {
  random.state = (random.state + 0x6d2b79f5) | 0;
  let t = random.state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * limit);
}
