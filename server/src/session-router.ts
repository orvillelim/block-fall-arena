/** Plays each player's pieces on the server's own boards, and turns them into news for the other player. */
import * as limits from './limits';
import { illegalLanding, type IllegalLanding } from './replay';
import type { PrivateMatch } from './room-store';
import { randomBelow } from './shape-queue';
import { COLS } from '../../shared/src/game/constants';
import { boardFromText, boardToText, fits, settlePiece } from '../../shared/src/game/grid';
import { garbageForLines, pointsForLines } from '../../shared/src/game/scoring';
import { spawnPiece, type Piece } from '../../shared/src/game/shapes';
import type { PieceLocked, SessionPayload } from '../../shared/src/protocol';
import { otherPlayer, type PlayerId, type Shape } from '../../shared/src/room-state';

export type IllegalMove = IllegalLanding | 'too_fast' | 'garbage_ignored';

export type Played =
  | { result: 'repeat' | 'missing_pieces' }
  | { result: 'illegal'; check: IllegalMove }
  /** `lost` means that the player's blocks reached the top. */
  | { result: 'accepted'; payload: SessionPayload; lost: boolean };

/** Changes the match only if the piece is accepted. `playedMs` is the time in play since the match started. */
export function playPiece(
  match: PrivateMatch,
  sender: PlayerId,
  { matchId, seq, ackSeq, rotation, x, y }: PieceLocked,
  { score, shapeAt }: { score: number; shapeAt: (index: number) => Shape },
  playedMs: number,
): Played {
  const latest = match.latest[sender];
  if (seq <= latest.seq) return { result: 'repeat' };
  if (seq > latest.seq + 1) return { result: 'missing_pieces' };

  if (seq > limits.PIECE_BURST + (playedMs / 1000) * limits.PIECES_PER_SECOND) {
    return { result: 'illegal', check: 'too_fast' };
  }
  const before = boardFromText(latest.board);
  const piece: Piece = { shape: shapeAt(seq - 1), rotation, x, y };
  const wrong = illegalLanding(before, piece);
  if (wrong) return { result: 'illegal', check: wrong };
  const later = match.undelivered[sender].filter(({ payload }) => payload.seq > ackSeq);
  if (later.some(({ sentAt, payload }) => payload.garbage.length > 0 && playedMs >= sentAt + limits.GARBAGE_GRACE_MS)) {
    return { result: 'illegal', check: 'garbage_ignored' };
  }

  const { grid, clear, lost } = settlePiece(before, piece, waitingGarbage(match, sender, ackSeq));
  const lines = clear?.clearedRows.length ?? 0;
  const board = boardToText(grid);
  const payload: SessionPayload = {
    type: 'session_payload',
    matchId,
    seq,
    enemyScore: score + pointsForLines(lines),
    enemyBoard: board,
    garbage: Array.from({ length: garbageForLines(lines) }, () => randomBelow(COLS)),
  };
  match.latest[sender] = { seq, ackSeq: Math.max(ackSeq, latest.ackSeq), board, lockedAt: playedMs };
  match.undelivered[sender] = later;
  match.undelivered[otherPlayer(sender)].push({ sentAt: playedMs, payload });
  return { result: 'accepted', payload, lost: lost || !fits(grid, spawnPiece(shapeAt(seq))) };
}

/** The gaps of the garbage rows that land with a player's next piece, if they have received everything up to `ackSeq`. */
export function waitingGarbage(match: PrivateMatch, playerId: PlayerId, ackSeq: number): number[] {
  return match.undelivered[playerId].flatMap(({ payload }) => (payload.seq <= ackSeq ? payload.garbage : []));
}

/** Payloads a returning player hasn't received. */
export function missedPayloads(match: PrivateMatch, receiver: PlayerId, ackSeq: number): SessionPayload[] {
  return match.undelivered[receiver].flatMap(({ payload }) => (payload.seq > ackSeq ? [payload] : []));
}
