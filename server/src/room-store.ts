import { BoardSchema, SessionPayloadSchema } from '../../shared/src/protocol';
import { GameRoomStateSchema, z } from '../../shared/src/room-state';

const perPlayer = <T extends z.ZodType>(schema: T) => z.strictObject({ player1: schema, player2: schema });
const time = z.number();

const PrivateMatchSchema = z.strictObject({
  startsAt: time,
  /** Time in play before that, without pauses and countdowns. */
  playedMs: z.number(),
  /** Whoever knows this can work out every future shape. */
  shapeRandom: z.strictObject({ state: z.number().int() }),
  /** Each player's game after their last piece. Enough to check the next one, and to give them their game back. */
  latest: perPlayer(
    z.strictObject({
      seq: z.number().int(),
      ackSeq: z.number().int(),
      board: BoardSchema,
      /** When that piece locked, in time played. */
      lockedAt: z.number(),
    }),
  ),
  /** Payloads for each player that they haven't confirmed yet. Their garbage isn't on `latest.board`. `sentAt` is in time played. */
  undelivered: perPlayer(z.array(z.strictObject({ sentAt: z.number(), payload: SessionPayloadSchema }))),
  pauseUsedMs: perPlayer(z.number()),
});
export type PrivateMatch = z.infer<typeof PrivateMatchSchema>;

/** Everything saved for a room: the shared state, plus data that is never sent. */
const RoomRecordSchema = z.strictObject({
  /** The two countdowns are worked out each time the state is sent. */
  state: GameRoomStateSchema.omit({ startsInMs: true, reconnectWithinMs: true }),
  statusSince: time,
  /** Only a hash, so the saved data can't be used to take a seat. Null once a player has left. */
  tokenHashes: perPlayer(z.string().nullable()),
  /** In a match, when a player disconnected. Outside one, when they lost their connection. */
  missingSince: perPlayer(time.nullable()),
  match: PrivateMatchSchema.nullable(),
});
export type RoomRecord = z.infer<typeof RoomRecordSchema>;

/** Keeps the whole room in one row, so a save is a single write and can't be half done. */
export class RoomStore {
  constructor(private readonly sql: SqlStorage) {}

  /** Null if there is no room. Throws if the saved room can't be used. */
  load(): RoomRecord | null {
    // Asking about a room that was never created must not write anything.
    const tables = this.sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'room'").toArray();
    if (tables.length === 0) return null;
    const [row] = this.sql.exec<{ data: string }>('SELECT data FROM room WHERE id = 1').toArray();
    return row ? RoomRecordSchema.parse(JSON.parse(row.data)) : null;
  }

  save(record: RoomRecord): void {
    this.sql.exec('CREATE TABLE IF NOT EXISTS room (id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    this.sql.exec('INSERT OR REPLACE INTO room (id, data) VALUES (1, ?)', JSON.stringify(record));
  }

  clear(): void {
    this.sql.exec('DROP TABLE IF EXISTS room');
  }
}
