import { LINE_POINTS } from './constants';

export function pointsForLines(count: number): number {
  return LINE_POINTS[count] ?? 0;
}
