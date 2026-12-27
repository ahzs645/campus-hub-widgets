import { describe, expect, it } from 'vitest';
import { DIGIT, fitUnits } from './fit';

const shapes = [
  [2, 2, 2, 2],
  [2, 3, 2, 2, 2],
  [2, 3, 2, 2, 2, 3],
  [5, 2, 2, 2],
  [4, 3, 2],
  [3],
];

describe('the boxes of a countdown', () => {
  it('hold every digit, in a row that fits', () => {
    for (const lengths of shapes)
      for (const room of [160, 280, 480, 1400])
        for (const tallest of [20, 56, 90]) {
          const { widths, fontSize, paddingX } = fitUnits({ lengths, room, gap: 12, widest: 120, tallest });
          widths.forEach((width, i) =>
            expect(width + 0.01).toBeGreaterThanOrEqual(lengths[i] * fontSize * DIGIT + 2 * paddingX),
          );
          const row = widths.reduce((sum, width) => sum + width, 12 * (lengths.length - 1));
          expect(row).toBeLessThanOrEqual(room + 0.01);
          expect(fontSize).toBeLessThanOrEqual(tallest);
        }
  });
  it('are wider for a longer number, in the same size', () => {
    const { widths } = fitUnits({ lengths: [2, 3, 2], room: 400, gap: 10, widest: 120, tallest: 60 });
    expect(widths[1]).toBeGreaterThan(widths[0]);
    expect(widths[2]).toBe(widths[0]);
  });
  it('get larger when they go on several rows', () => {
    const one = fitUnits({ lengths: [2, 3, 2, 2, 2], room: 250, gap: 10, widest: 108, tallest: 56 });
    const two = fitUnits({ lengths: [2, 3, 2, 2, 2], room: 250, gap: 10, widest: 108, tallest: 56, perRow: 3 });
    expect(two.fontSize).toBeGreaterThan(one.fontSize);
  });
});
