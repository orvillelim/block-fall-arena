/** Puts payloads in order and turns one player's results into the other player's news. */
import type { PrivateMatch } from './room-store';
import type { IncomingPayload, OutgoingPayload } from '../../shared/src/protocol';
import { otherPlayer, type PlayerId } from '../../shared/src/room-state';

export type Routed = { result: 'accepted'; payload: IncomingPayload } | { result: 'repeat' | 'gap' };

export function routePayload(match: PrivateMatch, sender: PlayerId, message: OutgoingPayload): Routed {
  const lastSeq = match.latest[sender].seq;
  if (message.seq <= lastSeq) return { result: 'repeat' };
  if (message.seq > lastSeq + 1) return { result: 'gap' };

  const payload: IncomingPayload = {
    type: 'session_payload',
    matchId: message.matchId,
    seq: message.seq,
    enemyScore: message.myScore,
    enemyClearedLines: message.currentClearedLines,
    enemyBoard: message.myBoard,
  };
  match.latest[sender] = { seq: message.seq, ackSeq: message.ackSeq, board: message.myBoard };
  // This board includes the garbage from everything confirmed. The rest is needed to restore the game.
  match.undelivered[sender] = after(match.undelivered[sender], message.ackSeq);
  match.undelivered[otherPlayer(sender)].push(payload);
  return { result: 'accepted', payload };
}

/** Payloads a returning player hasn't received. */
export function missedPayloads(match: PrivateMatch, receiver: PlayerId, ackSeq: number): IncomingPayload[] {
  return after(match.undelivered[receiver], ackSeq);
}

const after = (payloads: IncomingPayload[], seq: number) => payloads.filter((payload) => payload.seq > seq);
