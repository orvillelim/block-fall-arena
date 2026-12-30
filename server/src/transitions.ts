import type { Status } from '../../shared/src/room-state';

/** Every status change the room may make. Anything else is a bug. */
export const TRANSITIONS: Record<Status, readonly Status[]> = {
  waiting: ['ready', 'failed', 'closed'],
  ready: ['playing', 'waiting', 'failed', 'closed'],
  playing: ['connection_error', 'finished', 'failed'],
  connection_error: ['playing', 'finished', 'failed'],
  finished: ['ready', 'waiting', 'closed'],
  failed: ['ready', 'waiting', 'closed'],
  closed: [],
};

export function assertTransition(from: Status, to: Status): void {
  if (!TRANSITIONS[from].includes(to)) throw new Error(`Room can't go from ${from} to ${to}`);
}
