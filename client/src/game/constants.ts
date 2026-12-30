export const COLS = 10;
export const ROWS = 20;

/** Time for a piece to fall one row. */
export const FALL_MS = 800;
/** Time to fall one row while the player holds "fall faster". */
export const SOFT_FALL_MS = 50;
/** Time a landed piece can still be moved before it locks. */
export const LOCK_DELAY_MS = 500;
/** Moves that restart the lock delay, so a piece can't be kept alive forever. */
export const MAX_LOCK_RESETS = 15;

/** Points for clearing 0, 1, 2, 3 or 4 rows with one piece. */
export const LINE_POINTS = [0, 100, 300, 500, 800] as const;

/** Garbage rows the other player gets for clearing 0, 1, 2, 3 or 4 rows with one piece. */
export const LINE_GARBAGE = [0, 0, 1, 2, 4] as const;
