/** Messages between the client and the Worker, sent as JSON text. See docs/session-protocol.md. */
import { z } from 'zod';
import { COLS } from './game/constants';
import { ConnectionSchema, GameRoomStateSchema, PlayerIdSchema } from './room-state';

/** Sent as plain text. The server answers PONG without waking the room. */
export const PING = 'ping';
export const PONG = 'pong';
export const PING_INTERVAL_MS = 2000;

/** Locked pieces a client keeps, so it can send them again. */
export const PIECES_KEPT = 50;
export const MAX_MESSAGE_LENGTH = 4096;
export const MAX_NAME_LENGTH = 16;

/** Codes used when the server closes a connection. */
export const CLOSE = {
  normal: 1000,
  policy: 1008,
  serverError: 1011,
  /** Another connection took this seat. Don't reconnect. */
  replaced: 4001,
  roomFull: 4003,
  roomNotFound: 4004,
  /** No pings arrived, or the connection never joined. Reconnect. */
  silent: 4008,
} as const;

const count = z.number().int().nonnegative();
/** Pieces a player has locked in this match: 1, 2, 3 and so on. */
const seq = z.number().int().positive();
const matchId = z.string().max(64);
/** Where a piece is. `x` and `y` are the top left of the shape's box, which can be partly outside the board. */
const position = {
  rotation: z.literal([0, 1, 2, 3]),
  x: z.number().int().min(-2).max(9),
  y: z.number().int().min(-4).max(19),
};

/**
 * A board as text: 20 rows of 10 squares, from the top. A letter is a block of
 * that shape, X is garbage and "." is empty. The falling piece isn't included.
 */
export const BoardSchema = z.string().regex(/^[.IOTSZJLX]{200}$/);

/** What a client sends each time one of its pieces locks. The server works out everything that follows from it. */
export const PieceLockedSchema = z.strictObject({
  type: z.literal('piece_locked'),
  matchId,
  seq,
  /** `seq` of the newest payload received from the enemy, or 0. Its garbage has landed with this piece. */
  ackSeq: count,
  ...position,
});
export type PieceLocked = z.infer<typeof PieceLockedSchema>;

/** What a locked piece led to, for the other player. */
export const SessionPayloadSchema = z.strictObject({
  type: z.literal('session_payload'),
  matchId,
  seq,
  enemyScore: count,
  enemyBoard: BoardSchema,
  /** Garbage rows for the player who receives this: the column of the gap in each. */
  garbage: z.array(z.number().int().min(0).max(COLS - 1)).max(4),
});
export type SessionPayload = z.infer<typeof SessionPayloadSchema>;

/**
 * Where a player's falling piece is now. Passed on unchanged, only so the other player
 * can watch it: it is never saved or sent again. The shape is the one at position `seq`.
 */
export const FallingPieceSchema = z.strictObject({
  type: z.literal('falling_piece'),
  matchId,
  /** Pieces the player has locked so far. */
  seq: count,
  ...position,
});
export type FallingPiece = z.infer<typeof FallingPieceSchema>;

export const JoinSchema = z.strictObject({
  type: z.literal('join'),
  version: count,
  name: z
    .string()
    .transform((name) => name.trim().replace(/\s+/g, ' '))
    .pipe(z.string().min(1).max(MAX_NAME_LENGTH)),
  /** From an earlier `joined`, to take the same seat back. */
  token: z.string().max(128).optional(),
  /** Leave this out after a reload or in a new tab, and the server sends the game back. */
  ackSeq: count.optional(),
});
export type Join = z.infer<typeof JoinSchema>;

export const ClientMessageSchema = z.discriminatedUnion('type', [
  JoinSchema,
  z.strictObject({ type: z.literal('ready') }),
  z.strictObject({ type: z.literal('connection'), status: ConnectionSchema }),
  PieceLockedSchema,
  FallingPieceSchema,
  z.strictObject({ type: z.literal('leave') }),
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

export const ErrorCodeSchema = z.enum([
  'bad_message',
  'version_unsupported',
  'not_joined',
  'room_not_found',
  'room_full',
  'room_unavailable',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ServerMessageSchema = z.discriminatedUnion('type', [
  GameRoomStateSchema,
  SessionPayloadSchema,
  FallingPieceSchema,
  z.strictObject({
    type: z.literal('joined'),
    playerId: PlayerIdSchema,
    token: z.string(),
    /** Your last piece the server has. Send any later ones again. */
    lastSeq: count,
    /** The match as the server knows it, for a client that has lost its game. The scores are in the room's state. */
    resume: z.strictObject({ myBoard: BoardSchema, enemyBoard: BoardSchema, enemySeq: count }).optional(),
  }),
  z.strictObject({ type: z.literal('resend'), afterSeq: count }),
  z.strictObject({ type: z.literal('error'), code: ErrorCodeSchema }),
]);
export type Resume = NonNullable<Extract<ServerMessage, { type: 'joined' }>['resume']>;
export type ServerMessage = z.infer<typeof ServerMessageSchema>;
