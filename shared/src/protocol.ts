/** Messages between the client and the Worker, sent as JSON text. See docs/session-protocol.md. */
import { z } from 'zod';
import { ConnectionSchema, GameRoomStateSchema, PlayerIdSchema } from './room-state';

/** Sent as plain text. The server answers PONG without waking the room. */
export const PING = 'ping';
export const PONG = 'pong';
export const PING_INTERVAL_MS = 2000;

/** Payloads a client keeps, so it can send them again. */
export const PAYLOADS_KEPT = 50;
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
const clearedLines = z.number().int().min(0).max(4);

/**
 * A board as text: 20 rows of 10 squares, from the top. A letter is a block of
 * that shape, X is garbage and "." is empty. The falling piece isn't included.
 */
const board = z.string().regex(/^[.IOTSZJLX]{200}$/);

/** What a client sends each time one of its pieces locks. */
export const OutgoingPayloadSchema = z.strictObject({
  type: z.literal('session_payload'),
  matchId,
  seq,
  /** `seq` of the newest payload received from the enemy, or 0. */
  ackSeq: count,
  myScore: count,
  currentClearedLines: clearedLines,
  myBoard: board,
});
export type OutgoingPayload = z.infer<typeof OutgoingPayloadSchema>;

/** The same payload, as the other player receives it. */
export const IncomingPayloadSchema = z.strictObject({
  type: z.literal('session_payload'),
  matchId,
  seq,
  enemyScore: count,
  enemyClearedLines: clearedLines,
  enemyBoard: board,
});
export type IncomingPayload = z.infer<typeof IncomingPayloadSchema>;

export const JoinSchema = z.strictObject({
  type: z.literal('join'),
  version: count,
  name: z
    .string()
    .transform((name) => name.trim().replace(/\s+/g, ' '))
    .pipe(z.string().min(1).max(MAX_NAME_LENGTH)),
  /** From an earlier `joined`, to take the same seat back. */
  token: z.string().max(128).optional(),
  ackSeq: count.optional(),
});
export type Join = z.infer<typeof JoinSchema>;

export const ClientMessageSchema = z.discriminatedUnion('type', [
  JoinSchema,
  z.strictObject({ type: z.literal('ready') }),
  z.strictObject({ type: z.literal('connection'), status: ConnectionSchema }),
  OutgoingPayloadSchema,
  /** `seq` is the last piece locked, or 0. */
  z.strictObject({ type: z.literal('topped_out'), matchId, seq: count }),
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
  IncomingPayloadSchema,
  z.strictObject({
    type: z.literal('joined'),
    playerId: PlayerIdSchema,
    token: z.string(),
    /** Your last payload the server has. Send any later ones again. */
    lastSeq: count,
  }),
  z.strictObject({ type: z.literal('resend'), afterSeq: count }),
  z.strictObject({ type: z.literal('error'), code: ErrorCodeSchema }),
]);
export type ServerMessage = z.infer<typeof ServerMessageSchema>;
