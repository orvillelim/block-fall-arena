/** A screen that is open. */
export interface Screen {
  /** Shows the latest state of the room. */
  update?(): void;
  /** Stops it and frees its resources. */
  close?(): void;
}
