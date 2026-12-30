import { LINE_GARBAGE, LINE_POINTS } from './constants';

export function pointsForLines(count: number): number {
  return LINE_POINTS[count] ?? 0;
}

export function garbageForLines(count: number): number {
  return LINE_GARBAGE[count] ?? 0;
}
