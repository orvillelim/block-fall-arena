/** Every time limit and size cap used only by the server. */
const SECOND = 1000;
const MINUTE = 60 * SECOND;

// --- Room lifetime ---
/** A room still waiting for a second player closes after this. */
export const WAITING_EXPIRES_MS = 10 * MINUTE;
/** A room that is ready, finished or failed closes after this. */
export const IDLE_EXPIRES_MS = 10 * MINUTE;
/** Outside a match, how long a disconnected player keeps their seat. */
export const SEAT_HELD_MS = 30 * SECOND;

// --- Match timing ---
/** Countdown before play starts, and before it resumes after a pause. */
export const COUNTDOWN_MS = 3 * SECOND;
/** No ping for this long means the player is disconnected. */
export const PING_TIMEOUT_MS = 5 * SECOND;
/** Total time each player may be disconnected in one match. */
export const PAUSE_ALLOWANCE_MS = 60 * SECOND;
/** Longest a player may take over one piece. Only counts time in play. */
export const PIECE_LIMIT_MS = 60 * SECOND;

// --- Illegal moves ---
/**
 * Time in play until garbage has to land. Pieces that were already on their way don't have it
 * yet, and it can take PING_TIMEOUT_MS to notice that a player isn't receiving anything.
 */
export const GARBAGE_GRACE_MS = 10 * SECOND;
/** More than anyone can place, on average over the match. */
export const PIECES_PER_SECOND = 10;
/** Pieces that don't count for that yet, for a fast start. */
export const PIECE_BURST = 30;

// --- Game data ---
/** Shapes always available past the leading player. */
export const SHAPES_AHEAD = 14;
/** Longest gap between saves during play. */
export const SAVE_EVERY_MS = 5 * SECOND;

// --- Connection protection ---
/** Open sockets per room. Past this, the oldest ones that never joined are closed. */
export const MAX_CONNECTIONS = 10;
/** Steady message rate per connection. */
export const MESSAGES_PER_SECOND = 30;
/** Extra messages allowed at once, for resending after a reconnect. */
export const MESSAGE_BURST = 150;
/** Wait before asking again for the same missing pieces. */
export const RESEND_RETRY_MS = 2 * SECOND;
/** Unreadable messages allowed before the connection is closed. */
export const MAX_BAD_MESSAGES = 10;
