import { describe, expect, it } from 'vitest';
import { contrastRatio } from '@firstform/campus-hub-widget-sdk';
import { inkOn, layerOn, tintOn } from './tone';

describe('widget text colours', () => {
  it('uses white on dark and near-black on light', () => {
    expect(inkOn('#022b21')).toBe('#ffffff');
    expect(inkOn('#ebf0ef')).toBe('#111111');
    expect(contrastRatio('#ebf0ef', inkOn('#ebf0ef', 0.64))).toBeGreaterThan(4.5);
    expect(contrastRatio('#022b21', inkOn('#022b21', 0.64))).toBeGreaterThan(4.5);
  });
  it('keeps a readable accent and shifts one that is not', () => {
    expect(tintOn('#022b21', '#B79527')).toBe('#B79527');
    for (const surface of ['#ebf0ef', '#035642', '#808080']) {
      expect(contrastRatio(surface, tintOn(surface, '#B79527'))).toBeGreaterThanOrEqual(4.5);
    }
    expect(tintOn('#ffffff', 'var(--accent)')).toBe('var(--accent)');
  });
  it('flattens a translucent theme colour', () => {
    expect(layerOn({ primary: '#000000', accent: '#ff0000', background: '#ffffff' }, '#000000', '80')).toBe('#7f7f7f');
  });
});
