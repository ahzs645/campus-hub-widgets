function luminance(color: string): number | null {
  let hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return null;
  if (hex.length === 3) hex = hex.replace(/./g, '$&$&');
  const [r, g, b] = [0, 2, 4].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two hex colours, or null when either is not one. */
export function contrastRatio(a: string, b: string): number | null {
  const first = luminance(a);
  const second = luminance(b);
  if (first === null || second === null) return null;
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/**
 * The text colour to use on `surface`: `preferred` while it reaches `minimum`
 * (3:1, the limit for large text), otherwise near-black or white, whichever is
 * clearer. Colours that cannot be measured are left as they are.
 */
export function readableText(surface: string, preferred?: string, minimum = 3): string {
  if (preferred) {
    const ratio = contrastRatio(surface, preferred);
    if (ratio === null || ratio >= minimum) return preferred;
  }
  return (contrastRatio(surface, '#ffffff') ?? 21) >= (contrastRatio(surface, '#111111') ?? 0) ? '#ffffff' : '#111111';
}
