import { contrastRatio, mixColors, readableText, type WidgetTheme } from '@firstform/campus-hub-widget-sdk';

/** The solid colour of white or near-black text at `strength` (0–1) on `surface`. Same choice as `--widget-ink`. */
export function inkOn(surface: string, strength = 1): string {
  return mixColors(readableText(surface, '#ffffff'), surface, strength);
}

/**
 * `color` as text on `surface`: unchanged while it reaches `minimum`, otherwise
 * moved towards near-black or white until it does, so an accent keeps its hue.
 * Use 3 for text that is always 24 px or larger. Colours that cannot be measured are left as they are.
 */
export function tintOn(surface: string, color: string, minimum = 4.5): string {
  const end = readableText(surface);
  for (let amount = 0; amount < 1; amount += 0.05) {
    const next = amount === 0 ? color : mixColors(end, color, amount);
    if ((contrastRatio(surface, next) ?? minimum) >= minimum) return next;
  }
  return end;
}

/** The surrounding ink at `percent`, for inline styles of marks and fills. Follows whatever surface it is inside. */
export function fadedInk(percent: number): string {
  return `color-mix(in srgb, var(--widget-ink, #ffffff) ${percent}%, transparent)`;
}

/** The solid colour of a theme colour laid over the widget's background with a hex alpha pair, as in `${theme.primary}20`. */
export function layerOn(theme: WidgetTheme, color: string, alpha: string): string {
  return mixColors(color, theme.background, parseInt(alpha, 16) / 255);
}
