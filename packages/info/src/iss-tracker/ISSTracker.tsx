'use client';
import { useState, useEffect, useCallback, useId } from 'react';
import { WidgetComponentProps, DarkContainer, useWidgetPreview } from '@firstform/campus-hub-widget-sdk';
import { useAdaptiveFitScale } from '@firstform/campus-hub-widget-sdk';
import { DemoBadge, layerOn, readableText, tintOn } from '@firstform/campus-hub-widgets-shared';

const FETCH_TIMEOUT_MS = 15_000;

function timeoutSignal(ms: number): AbortSignal | undefined {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(ms)
    : undefined;
}

interface ISSTrackerConfig {
  apiUrl?: string;
  refreshInterval?: number;
  showMap?: boolean;
}

interface ISSPosition {
  latitude: number;
  longitude: number;
  velocity: number;
  timestamp: number;
}

// Compute the sun longitude offset based on UTC hour for day/night overlay
function getSunLongitude(): number {
  const now = new Date();
  const hours = now.getUTCHours() + now.getUTCMinutes() / 60;
  return -(hours - 12) * 15;
}

export default function ISSTracker({ config, theme }: WidgetComponentProps) {
  const cfg = config as ISSTrackerConfig | undefined;
  const preview = useWidgetPreview();
  const apiUrl = cfg?.apiUrl?.trim() || '';
  const isDemo = preview || !apiUrl;
  const refreshInterval = cfg?.refreshInterval ?? 1;
  const showMap = cfg?.showMap ?? true;
  const dayNightGradientId = useId().replace(/:/g, '');

  const [live, setLive] = useState<{ key: string; position: ISSPosition } | null>(null);
  const position = isDemo ? { latitude: 42.4, longitude: -73.8, velocity: 27600, timestamp: 0 } : live?.key === apiUrl ? live.position : null;
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchPosition = useCallback(async () => {
    if (isDemo) return;
    try {
      setError(null);
      setLoading(true);
      const res = await fetch(apiUrl, {
        signal: timeoutSignal(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (![data.latitude, data.longitude, data.velocity].every((value) => typeof value === 'number' && Number.isFinite(value))) throw new Error('Invalid ISS position response');
      setLive({ key: apiUrl, position: {
        latitude: data.latitude,
        longitude: data.longitude,
        velocity: data.velocity,
        timestamp: data.timestamp,
      } });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [apiUrl, isDemo]);

  useEffect(() => {
    fetchPosition();
    const ms = refreshInterval * 60 * 1000;
    const interval = setInterval(fetchPosition, ms);
    return () => clearInterval(interval);
  }, [fetchPosition, refreshInterval]);

  const {
    containerRef, scale, designWidth: BASE_W, designHeight: DESIGN_H,
    isLandscape, containerWidth, containerHeight,
  } = useAdaptiveFitScale({
    landscape: { w: 420, h: 180 },
    portrait: { w: 220, h: 280 },
  });

  const DESIGN_W = containerWidth > 0 ? Math.max(BASE_W, containerWidth / scale) : BASE_W;
  const ACTUAL_H = containerHeight > 0 ? Math.max(DESIGN_H, containerHeight / scale) : DESIGN_H;

  // Globe size adapts to available space
  const earthSize = isLandscape
    ? Math.min(ACTUAL_H * 0.75, DESIGN_W * 0.35, 160)
    : Math.min(ACTUAL_H * 0.5, DESIGN_W * 0.7, 180);

  const projectX = (lon: number) => ((lon + 180) / 360) * earthSize;
  const projectY = (lat: number) => ((90 - lat) / 180) * earthSize;

  const formatCoord = (lat: number, lon: number) => {
    const latDir = lat >= 0 ? 'N' : 'S';
    const lonDir = lon >= 0 ? 'E' : 'W';
    return `${Math.abs(lat).toFixed(1)}° ${latDir}, ${Math.abs(lon).toFixed(1)}° ${lonDir}`;
  };

  const sunLon = getSunLongitude();
  const sunCx = ((sunLon + 180) / 360) * 100;
  const sunCy = 50;

  const coordFontSize = Math.max(11, earthSize * 0.14);
  const speedFontSize = Math.max(10, earthSize * 0.11);
  const globeBorderColor = `${theme.primary}80`;
  const globeGlowColor = `${theme.accent}44`;
  // What DarkContainer paints: the background under the frame's tint.
  const surface = layerOn(theme, theme.primary, '18');
  const coordinateColor = tintOn(surface, theme.accent);
  const speedColor = `${readableText(surface, '#ffffff')}bf`;
  const statusColor = coordinateColor;
  const markerColor = theme.accent;
  const markerBorderColor = theme.background;

  const renderGlobe = () => (
    <div
      style={{
        width: earthSize,
        height: earthSize,
        borderRadius: earthSize / 2,
        border: `2px solid ${globeBorderColor}`,
        overflow: 'hidden',
        position: 'relative',
        boxShadow: `0 0 20px ${globeGlowColor}`,
        flexShrink: 0,
      }}
    >
      <svg viewBox="0 0 200 200" width={earthSize} height={earthSize} role="img" aria-label="Illustrated Earth">
        <rect width="200" height="200" fill="#153859" />
        <path d="M12 40 35 22 72 28 86 53 65 72 54 101 35 88 29 61ZM55 104 81 102 96 125 85 158 67 182 62 143ZM109 36 132 23 170 27 197 50 176 68 155 66 145 85 127 69 111 72ZM112 82 143 86 151 115 130 146 114 120ZM159 140 187 132 199 153 181 170 158 164Z" fill="#508e78" />
        <path d="M0 185Q100 160 200 185V200H0Z" fill="#c7e2e8" />
      </svg>
      <svg
        width={earthSize}
        height={earthSize}
        viewBox={`0 0 ${earthSize} ${earthSize}`}
        style={{ position: 'absolute', top: 0, left: 0 }}
      >
        <defs>
          <radialGradient id={dayNightGradientId} cx={`${sunCx}%`} cy={`${sunCy}%`} r="50%">
            <stop offset="0%" stopColor="transparent" />
            <stop offset="50%" stopColor="transparent" />
            <stop offset="100%" stopColor="rgba(0,0,0,0.65)" />
          </radialGradient>
        </defs>
        <rect width={earthSize} height={earthSize} fill={`url(#${dayNightGradientId})`} />
      </svg>
      {position && (
        <>
          <div
            style={{
              position: 'absolute',
              left: projectX(position.longitude),
              top: projectY(position.latitude),
              width: 8, height: 8, borderRadius: 4,
              backgroundColor: markerColor,
              border: `1px solid ${markerBorderColor}`,
              transform: 'translate(-50%, -50%)', zIndex: 2,
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: projectX(position.longitude),
              top: projectY(position.latitude),
              width: 8, height: 8, borderRadius: 4,
              backgroundColor: markerColor, opacity: 0.6, zIndex: 1,
              animation: 'iss-pulse 2s ease-out infinite',
            }}
          />
        </>
      )}
    </div>
  );

  const renderInfo = () => (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
      <span style={{ fontFamily: 'Inter, sans-serif', fontSize: coordFontSize, color: coordinateColor, letterSpacing: 0.2 }}>
        {position ? formatCoord(position.latitude, position.longitude) : '...'}
      </span>
      <span style={{ fontFamily: 'Inter, sans-serif', fontSize: speedFontSize, color: speedColor }}>
        {position ? `${Math.round(position.velocity).toLocaleString()} km/h` : '...'}
      </span>
    </div>
  );

  return (
    <DarkContainer ref={containerRef} bg={theme.background} className="relative">
      {isDemo && <DemoBadge />}
      <style>{`
        @keyframes iss-pulse {
          0%, 100% { transform: translate(-50%, -50%) scale(1); opacity: 1; }
          50% { transform: translate(-50%, -50%) scale(2.2); opacity: 0; }
        }
      `}</style>
      <div
        style={{
          width: DESIGN_W,
          height: ACTUAL_H,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
        className={
          isLandscape
            ? 'flex items-center justify-center gap-6 px-5'
            : 'flex flex-col items-center justify-center gap-3 py-4'
        }
      >
        {loading && !position && (
          <div className="flex items-center justify-center">
            <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 11, color: statusColor }}>
              Loading ISS position...
            </span>
          </div>
        )}

        {error && !position && (
          <div className="flex items-center justify-center">
            <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 11, color: statusColor }}>
              {error}
            </span>
          </div>
        )}

        {position && (
          isLandscape ? (
            /* Landscape: globe left, info right */
            <>
              {showMap && renderGlobe()}
              <div className="flex flex-col items-center justify-center gap-1">
                {renderInfo()}
              </div>
            </>
          ) : (
            /* Portrait: globe top, info bottom */
            <>
              {showMap && renderGlobe()}
              {renderInfo()}
            </>
          )
        )}
      </div>
    </DarkContainer>
  );
}

