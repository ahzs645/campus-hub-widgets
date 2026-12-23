'use client';
import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { WidgetComponentProps, DarkContainer } from '@firstform/campus-hub-widget-sdk';
import { useAdaptiveFitScale } from '@firstform/campus-hub-widget-sdk';
import { layerOn, tintOn } from '@firstform/campus-hub-widgets-shared';

interface KaomojiConfig {
  cycleInterval?: number;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

const KAOMOJI = [
  { face: '(◕‿◕)', mood: 'Happy' },
  { face: '(ﾉ◕ヮ◕)ﾉ*:・ﾟ✧', mood: 'Excited' },
  { face: '(♥ω♥*)', mood: 'Love' },
  { face: '(・_・)', mood: 'Neutral' },
  { face: '(¬‿¬)', mood: 'Thinking' },
  { face: '(╥_╥)', mood: 'Sad' },
  { face: '(⊙_⊙)', mood: 'Surprised' },
  { face: '(⁄ ⁄>⁄ ▽ ⁄<⁄ ⁄)', mood: 'Shy' },
  { face: '(づ｡◕‿‿◕｡)づ', mood: 'Hug' },
  { face: '(ノಠ益ಠ)ノ彡┻━┻', mood: 'Angry' },
  { face: '(￣ω￣)', mood: 'Content' },
  { face: '(⌐■_■)', mood: 'Cool' },
];

export default function Kaomoji({ config: rawConfig, theme }: WidgetComponentProps) {
  const accent = tintOn(layerOn(theme, theme.primary, '18'), theme.accent);
  const config = (rawConfig ?? {}) as KaomojiConfig;
  const cycleInterval = (config.cycleInterval ?? 5) * 1000;

  const [index, setIndex] = useState(0);
  const [visible, setVisible] = useState(true);

  const {
    containerRef,
    containerWidth, containerHeight,
  } = useAdaptiveFitScale({
    landscape: { w: 320, h: 140 },
    portrait: { w: 200, h: 200 },
  });

  const resolvedWidth = containerWidth || 200;
  const resolvedHeight = containerHeight || 200;
  const padX = clamp(resolvedWidth * 0.08, 10, 22);
  const padY = clamp(resolvedHeight * 0.08, 10, 22);
  const innerWidth = Math.max(resolvedWidth - padX * 2, 80);
  const innerHeight = Math.max(resolvedHeight - padY * 2, 80);
  const current = KAOMOJI[index];
  const faceLength = Math.max(Array.from(current.face.replace(/\s+/g, '')).length, 4);
  // The faces mix half- and full-width glyphs from fallback fonts, so their width
  // has to be measured. The estimate only stands in until there is a layout.
  const faceRef = useRef<HTMLSpanElement>(null);
  const [measured, setMeasured] = useState<{ face: string; widthPerPx: number } | null>(null);
  const widthPerPx = measured?.face === current.face ? measured.widthPerPx : faceLength * 0.48;
  const faceFontSize = clamp(
    Math.min(innerWidth / Math.max(widthPerPx, 2.5), innerHeight * 0.46),
    12,
    220,
  );
  const moodFontSize = clamp(Math.min(faceFontSize * 0.24, innerHeight * 0.1), 9, 48);
  const gap = clamp(resolvedHeight * 0.04, 6, 12);

  useLayoutEffect(() => {
    let cancelled = false;
    const measure = () => {
      const el = faceRef.current;
      if (cancelled || !el) return;
      const size = el.style.fontSize;
      el.style.fontSize = '100px';
      const width = el.offsetWidth;
      el.style.fontSize = size;
      if (width > 0) setMeasured({ face: current.face, widthPerPx: width / 100 });
    };
    measure();
    void document.fonts?.ready.then(measure);
    return () => {
      cancelled = true;
    };
  }, [current.face]);

  useEffect(() => {
    const timer = setInterval(() => {
      setVisible(false);
      setTimeout(() => {
        setIndex((prev) => (prev + 1) % KAOMOJI.length);
        setVisible(true);
      }, 500);
    }, cycleInterval);

    return () => clearInterval(timer);
  }, [cycleInterval]);

  return (
    <DarkContainer ref={containerRef} bg={theme.background}>
      <div
        style={{
          width: resolvedWidth,
          height: resolvedHeight,
          padding: `${padY}px ${padX}px`,
          boxSizing: 'border-box',
        }}
        className="flex flex-col items-center justify-center"
      >
        <div
          className="font-medium whitespace-nowrap transition-opacity duration-500 text-center"
          style={{
            opacity: visible ? 1 : 0,
            color: accent,
            fontSize: faceFontSize,
            lineHeight: 1.05,
            maxWidth: innerWidth,
          }}
        >
          <span ref={faceRef}>{current.face}</span>
        </div>
        <div
          className="transition-opacity duration-500"
          style={{
            opacity: visible ? 1 : 0,
            color: accent,
            fontFamily: 'var(--font-ndot, monospace)',
            fontSize: moodFontSize,
            letterSpacing: '0.15em',
            textTransform: 'uppercase',
            marginTop: gap,
          }}
        >
          {current.mood}
        </div>
      </div>
    </DarkContainer>
  );
}
