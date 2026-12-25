/** What the page says is on screen. */
export interface LiveState {
  /** The cells with the values they were moved to, and the view as it is now. */
  definition: Record<string, unknown>;
  /** The selected drawing: its cell's place among all cells, and where it was clicked. */
  selected: { index: number; member: number; point?: unknown; value?: unknown } | null;
  width: number;
  height: number;
  colorScheme: 'light' | 'dark';
  time: number;
  /** Edits that are not in the file: it changed too, and the person has not chosen. */
  conflict: boolean;
}
