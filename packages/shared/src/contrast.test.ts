import { describe, expect, it } from 'vitest';
import { contrastRatio, readableText } from './contrast';

describe('readableText', () => {
  it('measures WCAG contrast', () => {
    expect(contrastRatio('#fff', '#000000')).toBeCloseTo(21);
    expect(contrastRatio('#065d67', '#006e61')).toBeLessThan(1.3);
    expect(contrastRatio('teal', '#000')).toBeNull();
  });
  it('keeps a theme colour that can be read', () => {
    expect(readableText('#B79527', '#035642')).toBe('#035642');
  });
  it('replaces one that cannot, by the clearer of dark and light', () => {
    expect(readableText('#006e61', '#065d67')).toBe('#ffffff');
    expect(readableText('#FFC627', '#ffe08a')).toBe('#111111');
    expect(readableText('#022b21')).toBe('#ffffff');
    expect(readableText('#e1eaf2')).toBe('#111111');
  });
  it('leaves colours it cannot measure alone', () => {
    expect(readableText('var(--x)', 'teal')).toBe('teal');
  });
});
