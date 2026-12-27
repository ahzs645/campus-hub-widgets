/** How wide a digit of a monospace font is, as a share of its size. A little more than most, to be safe. */
export const DIGIT = 0.62;
/** The space on both sides of a number together, in digits. */
const PADDING = 0.75;

export interface UnitFit {
  /** The width of each number's box. */
  widths: number[];
  fontSize: number;
  paddingX: number;
}

/**
 * Shares a row among numbers of different lengths. Each gets a box for its own digits, all in one
 * size, so that 152 days are as large as the hours beside them and stay inside their box.
 */
export function fitUnits({
  lengths,
  room,
  gap,
  widest,
  tallest,
  perRow = lengths.length,
}: {
  /** How many digits each number has. */
  lengths: readonly number[];
  /** The width of the row. */
  room: number;
  /** What is lost between two boxes. */
  gap: number;
  /** The widest that a box of two digits gets. */
  widest: number;
  /** The largest font that the height allows. */
  tallest: number;
  /** How many boxes one row must take. The widest ones are assumed to meet in one row. */
  perRow?: number;
}): UnitFit {
  const shares = lengths.map((length) => Math.max(2, length) + PADDING);
  const row = [...shares].sort((a, b) => b - a).slice(0, perRow);
  const total = row.reduce((sum, share) => sum + share, 0) || 1;
  // The width of one digit, unless the height holds the font back. The boxes stay wide then.
  const digit = Math.max(0, Math.min((room - gap * Math.max(row.length - 1, 0)) / total, widest / (2 + PADDING)));
  const fontSize = Math.min(digit / DIGIT, tallest);
  return {
    widths: shares.map((share) => share * digit),
    fontSize,
    paddingX: (fontSize * DIGIT * PADDING) / 2,
  };
}
