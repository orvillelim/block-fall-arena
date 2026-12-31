/** The room both players share. The Worker sends the same copy to each of them. */
import { z } from 'zod';

/** Zod is only installed in this folder, so anyone who needs it gets the same copy. */
export { z };

// Zod can build faster code as it runs, but the page's security policy forbids that.
// Has to come before the first schema.
z.config({ jitless: true });

/** Raised when a change would break older clients. */
export const PROTOCOL_VERSION = 2;

export const PlayerIdSchema = z.enum(['player1', 'player2']);
export type PlayerId = z.infer<typeof PlayerIdSchema>;
export type PerPlayer<T> = Record<PlayerId, T>;
export const PLAYER_IDS = PlayerIdSchema.options;
export const otherPlayer = (id: PlayerId): PlayerId => (id === 'player1' ? 'player2' : 'player1');

export const ShapeSchema = z.enum(['I', 'O', 'T', 'S', 'Z', 'J', 'L']);
export type Shape = z.infer<typeof ShapeSchema>;

export const ConnectionSchema = z.enum(['connected', 'disconnected']);

export const PlayerSchema = z.strictObject({
  name: z.string(),
  score: z.number().int().nonnegative(),
  /** Ready to start, or to play again. */
  ready: z.boolean(),
  connection: ConnectionSchema,
});
export type Player = z.infer<typeof PlayerSchema>;

export const StatusSchema = z.enum([
  'waiting',
  'ready',
  'playing',
  'connection_error',
  'finished',
  'failed',
  'closed',
]);
export type Status = z.infer<typeof StatusSchema>;

export const ReasonSchema = z.enum([
  // finished
  'topped_out',
  'left',
  'disconnected',
  'too_slow',
  // failed
  'internal_error',
  'restore_failed',
  'both_disconnected',
  'illegal_move',
  // closed
  'expired',
  'abandoned',
]);
export type Reason = z.infer<typeof ReasonSchema>;

export const GameRoomStateSchema = z.strictObject({
  type: z.literal('game_room_state'),
  version: z.literal(PROTOCOL_VERSION),
  /** Goes up with every change. Ignore a state older than the one you have. */
  revision: z.number().int().nonnegative(),
  roomId: z.string(),
  /** Set once, when a match starts. */
  matchId: z.string().nullable(),
  status: StatusSchema,
  /** Null is an empty seat. */
  players: z.strictObject({ player1: PlayerSchema.nullable(), player2: PlayerSchema.nullable() }),
  /** The same sequence for both players. `queue[0]` is at position `startIndex`. */
  nextShapes: z.strictObject({
    startIndex: z.number().int().nonnegative(),
    queue: z.array(ShapeSchema),
  }),
  /** Only when finished. */
  winner: PlayerIdSchema.nullable(),
  /** Only when finished, failed or closed. */
  reason: ReasonSchema.nullable(),
  /** Countdown left before play starts or resumes. Only when playing. */
  startsInMs: z.number().nonnegative().nullable(),
  /** Time left before the match ends without the missing player. Only in connection_error. */
  reconnectWithinMs: z.number().nonnegative().nullable(),
});
export type GameRoomState = z.infer<typeof GameRoomStateSchema>;
