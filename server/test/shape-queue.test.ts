import { expect, it } from 'vitest';
import { topUpShapes } from '../src/shape-queue';
import type { Shape } from '../../shared/src/room-state';

it('deals sets of seven, keeps 14 ahead, and never changes a shape already dealt', () => {
  const shapes = { startIndex: 0, queue: [] as Shape[] };
  const random = { state: 42 };
  const seen = new Map<number, Shape>();
  for (let leading = 0; leading < 100; leading++) {
    const trailing = Math.max(0, leading - 5);
    topUpShapes(shapes, random, { leading, trailing });
    expect(shapes.startIndex).toBeLessThanOrEqual(trailing);
    expect(shapes.startIndex + shapes.queue.length).toBeGreaterThan(leading + 14);
    shapes.queue.forEach((shape, i) => {
      const position = shapes.startIndex + i;
      expect(seen.get(position) ?? shape).toBe(shape);
      seen.set(position, shape);
    });
  }
  for (let set = 0; set < 14; set++) {
    expect(new Set(Array.from({ length: 7 }, (_, i) => seen.get(set * 7 + i))).size).toBe(7);
  }
  expect(shapes.queue.length).toBeLessThan(35);
});
