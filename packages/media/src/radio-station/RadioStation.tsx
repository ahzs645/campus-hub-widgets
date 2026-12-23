'use client';
import { createDemoImage, DemoBadge, tintOn } from '@firstform/campus-hub-widgets-shared';
import { useWidgetPreview } from '@firstform/campus-hub-widget-sdk';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppIcon, WidgetComponentProps, mixColors, themeTone, buildProxyUrl, normalizeSourcePayload, resolveSourceAdapter, type RadioNowPlaying } from '@firstform/campus-hub-widget-sdk';
import { clampPollInterval } from './meta';

export type RadioPlayerMode = 'none' | 'audio' | 'embed';
type MetadataState = 'idle' | 'loading' | 'live' | 'stale' | 'error';

interface RadioStationConfig {
  stationName?: string;
  stationTagline?: string;
  provider?: string;
  metadataUrl?: string;
  sourceAdapter?: string;
  audioUrl?: string;
  embedUrl?: string;
  websiteUrl?: string;
  artworkUrl?: string;
  playerMode?: RadioPlayerMode;
  pollIntervalSeconds?: number;
  autoplay?: boolean;
  showArtwork?: boolean;
  showTimestamp?: boolean;
  useCorsProxy?: boolean;
}
const DEMO_ROTATION_MS = 9_000;

const DEMO_TRACKS: RadioNowPlaying[] = [
  {
    title: 'Morning Tide',
    artist: 'The Northern Lights',
    album: 'Community Airwaves',
    showName: 'Campus Morning Magazine',
    description: 'Demo metadata preview for the radio widget.',
    artworkUrl: createDemoImage('Community airwaves', 1),
    timestamp: 'Sample data',
    raw: null,
  },
  {
    title: 'Campus After Dark',
    artist: 'DJ Pinecone',
    album: 'Late Night Broadcast',
    showName: 'Night Shift',
    description: 'Shows how artist, title, and album stack inside the widget.',
    artworkUrl: createDemoImage('Community airwaves', 1),
    timestamp: 'Sample data',
    raw: null,
  },
  {
    title: 'Northbound',
    artist: 'Aurora Avenue',
    album: 'Studio Session',
    showName: 'Independent Spotlight',
    description: 'Reactive sample data rotates automatically until you link a live source.',
    artworkUrl: createDemoImage('Community airwaves', 1),
    timestamp: 'Sample data',
    raw: null,
  },
];

const MINT = '#d0fae5';
const ROSE = '#ffccd3';

function StatusChip({
  state,
  hasTrack,
  surface,
}: {
  state: MetadataState;
  hasTrack: boolean;
  surface: string;
}) {
  const styles = {
    idle: 'bg-white/10 text-white/70',
    loading: 'bg-white/10 text-white/85',
    live: 'bg-emerald-400/15',
    stale: 'bg-amber-400/15',
    error: 'bg-rose-400/15',
  }[state];
  const tint = { idle: '', loading: '', live: MINT, stale: '#fef3c6', error: '#ffe4e6' }[state];

  const label = {
    idle: hasTrack ? 'Ready' : 'Waiting',
    loading: 'Checking',
    live: 'On Air',
    stale: hasTrack ? 'Last Known' : 'No Update',
    error: hasTrack ? 'Signal Lost' : 'Offline',
  }[state];

  return (
    <span className={`rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] ${styles}`} style={tint ? { color: tintOn(surface, tint) } : undefined}>
      {label}
    </span>
  );
}

function formatTime(timestamp: number | undefined) {
  if (!timestamp) return null;
  return new Date(timestamp).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default function RadioStation({ config, theme }: WidgetComponentProps) {
  const preview = useWidgetPreview();
  const radioConfig = (preview ? {} : config) as RadioStationConfig | undefined;
  const stationName = radioConfig?.stationName?.trim() ?? '';
  const stationTagline = radioConfig?.stationTagline?.trim() ?? '';
  const provider = radioConfig?.provider?.trim() ?? '';
  const metadataUrl = radioConfig?.metadataUrl?.trim() ?? '';
  const sourceAdapterId = radioConfig?.sourceAdapter ?? 'radio-now-playing';
  const audioUrl = radioConfig?.audioUrl?.trim() ?? '';
  const embedUrl = radioConfig?.embedUrl?.trim() ?? '';
  const websiteUrl = radioConfig?.websiteUrl?.trim() ?? '';
  const artworkUrl = radioConfig?.artworkUrl?.trim() ?? '';
  const playerMode = (radioConfig?.playerMode ?? 'audio') as RadioPlayerMode;
  const pollIntervalSeconds = clampPollInterval(radioConfig?.pollIntervalSeconds);
  const autoplay = radioConfig?.autoplay ?? false;
  const showArtwork = radioConfig?.showArtwork ?? true;
  const showTimestamp = radioConfig?.showTimestamp ?? true;
  const useCorsProxy = radioConfig?.useCorsProxy ?? false;
  const demoMode = !metadataUrl && !audioUrl && !embedUrl;

  const [metadataState, setMetadataState] = useState<MetadataState>('idle');
  const [liveTrack, setNowPlaying] = useState<RadioNowPlaying | null>(null);
  const [trackSource, setTrackSource] = useState('');
  const [demoIndex, setDemoIndex] = useState(0);
  const nowPlaying = demoMode ? DEMO_TRACKS[demoIndex] : trackSource === metadataUrl ? liveTrack : null;
  const [lastCheckedAt, setLastCheckedAt] = useState<number | undefined>(undefined);
  const [lastSuccessAt, setLastSuccessAt] = useState<number | undefined>(undefined);
  const [metadataError, setMetadataError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const lastTrackRef = useRef<RadioNowPlaying | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    lastTrackRef.current = nowPlaying;
  }, [nowPlaying]);

  useEffect(() => {
    if (!demoMode) return undefined;

    const timer = window.setInterval(() => setDemoIndex((index) => (index + 1) % DEMO_TRACKS.length), DEMO_ROTATION_MS);
    return () => window.clearInterval(timer);
  }, [demoMode]);

  useEffect(() => {
    if (demoMode) {
      return undefined;
    }

    if (!metadataUrl) {
      setMetadataState('idle');
      setNowPlaying(null);
      setMetadataError(null);
      setLastCheckedAt(undefined);
      setLastSuccessAt(undefined);
      return;
    }

    lastTrackRef.current = null;
    setTrackSource('');
    setNowPlaying(null);
    setMetadataState('loading');
    let cancelled = false;
    let timer: number | undefined;

    const pollMetadata = async () => {
      setMetadataState((current) => (current === 'idle' ? 'loading' : current));

      try {
        const response = await fetch(
          useCorsProxy ? buildProxyUrl(metadataUrl) : metadataUrl,
          { cache: 'no-store', signal: AbortSignal.timeout(15_000) }
        );

        const checkedAt = Date.now();
        if (cancelled) return;

        setLastCheckedAt(checkedAt);

        if (response.status === 204) {
          setMetadataError(null);
          setMetadataState(lastTrackRef.current ? 'stale' : 'idle');
          return;
        }

        if (!response.ok) {
          throw new Error(`Metadata request failed (${response.status})`);
        }

        const payload = await response.json();
        if (cancelled) return;

        const normalized = normalizeSourcePayload({
          adapterId: sourceAdapterId,
          url: metadataUrl,
          payload,
        });
        const nextTrack = normalized?.data as RadioNowPlaying | null | undefined;
        if (nextTrack) {
          lastTrackRef.current = nextTrack;
          setNowPlaying(nextTrack);
          setTrackSource(metadataUrl);
        }

        setMetadataError(null);
        setLastSuccessAt(checkedAt);
        setMetadataState(nextTrack ? 'live' : 'stale');
      } catch (error) {
        if (cancelled) return;
        setMetadataError(
          error instanceof Error ? error.message : 'Unable to refresh station metadata.'
        );
        setMetadataState(lastTrackRef.current ? 'stale' : 'error');
      }
    };

    void pollMetadata();
    timer = window.setInterval(() => {
      void pollMetadata();
    }, pollIntervalSeconds * 1000);

    return () => {
      cancelled = true;
      if (timer) {
        window.clearInterval(timer);
      }
    };
  }, [demoMode, metadataUrl, pollIntervalSeconds, sourceAdapterId, useCorsProxy]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || playerMode !== 'audio' || !audioUrl) {
      setIsPlaying(false);
      setAudioError(null);
      return;
    }

    const handlePlay = () => {
      setIsPlaying(true);
      setAudioError(null);
    };
    const handlePause = () => setIsPlaying(false);
    const handleError = () => {
      setAudioError('Audio stream could not be started.');
      setIsPlaying(false);
    };

    audio.addEventListener('play', handlePlay);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('error', handleError);

    audio.load();
    setAudioError(null);

    if (autoplay) {
      void audio.play().catch(() => {
        setAudioError('Autoplay was blocked by the browser.');
        setIsPlaying(false);
      });
    }

    return () => {
      audio.pause();
      audio.removeEventListener('play', handlePlay);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('error', handleError);
    };
  }, [audioUrl, autoplay, playerMode]);

  // The gradient's strongest tint of the display's background; coloured text is chosen against it.
  const surface = mixColors(theme.accent, theme.background, 0.33);
  const scrim = themeTone(theme) === 'dark' ? '4,8,14' : '255,255,255';
  const trackArtwork = nowPlaying?.artworkUrl || artworkUrl;
  const effectiveStationName = stationName || (demoMode ? 'Campus Radio' : 'Radio Station');
  const effectiveProvider = provider || stationTagline || 'Radio Station';
  const topLine =
    nowPlaying?.showName ||
    stationTagline ||
    (demoMode ? 'Sample station' : effectiveProvider);
  const secondaryLine =
    nowPlaying?.artist ||
    nowPlaying?.album ||
    nowPlaying?.description ||
    (metadataUrl ? 'Polling station metadata' : 'Link a source or enter a metadata URL.');

  const statusDetail = useMemo(() => {
    if (demoMode) {
      return null;
    }
    if (metadataState === 'live' && lastSuccessAt) {
      return `Updated ${formatTime(lastSuccessAt)}`;
    }
    if (metadataState === 'stale' && lastSuccessAt) {
      return `Last update ${formatTime(lastSuccessAt)}`;
    }
    if (metadataState === 'loading') {
      return 'Checking for current track information';
    }
    if (metadataError) {
      return metadataError;
    }
    if (metadataUrl) {
      return 'Waiting for the station to publish track metadata';
    }
    return 'No metadata source linked yet';
  }, [demoMode, lastSuccessAt, metadataError, metadataState, metadataUrl]);

  const togglePlayback = async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (audio.paused) {
      try {
        await audio.play();
      } catch {
        setAudioError('Playback was blocked by the browser.');
      }
      return;
    }

    audio.pause();
  };

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden rounded-2xl border border-white/10 text-white"
      style={{
        background: `linear-gradient(160deg, ${theme.background} 0%, ${theme.primary}44 48%, ${theme.accent}55 100%)`,
        containerType: 'size',
      }}
    >
      <div
        className="absolute inset-0"
        style={{ background: `radial-gradient(circle at top left, rgba(255,255,255,0.08), transparent 28%), linear-gradient(180deg, rgba(${scrim},0.08), rgba(${scrim},0.32))` }}
      />

      <div className="relative z-10 flex h-full flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="break-words text-[clamp(1rem,3.1cqi,2rem)] font-semibold leading-tight">
              {effectiveStationName}
            </div>
            <div className="mt-1 break-words text-[clamp(0.8rem,1.45cqi,1.15rem)] text-white/70">
              {topLine || effectiveProvider}
            </div>
          </div>
          <div className="flex flex-col items-end gap-2">
            {demoMode ? <span className="rounded-full bg-white/15 px-3 py-1 text-xs">Demo</span> : <StatusChip state={metadataState} hasTrack={Boolean(nowPlaying)} surface={surface} />}
          </div>
        </div>

        <div className="mt-4 flex min-h-0 flex-1 items-end gap-4">
          {showArtwork ? (
            <div className="hidden h-20 shrink-0 self-end sm:block">
              {trackArtwork ? (
                <img
                  src={trackArtwork}
                  alt=""
                  className="block h-full w-auto max-w-[7rem] object-contain object-left-bottom"
                />
              ) : (
                <div className="flex h-full w-20 items-center justify-center">
                  <AppIcon name="music" className="h-8 w-8 text-white/70" />
                </div>
              )}
            </div>
          ) : null}

          <div className="min-w-0 flex-1">
            <div className="text-[clamp(0.66rem,1.05cqi,0.9rem)] font-semibold uppercase tracking-[0.18em]" style={{ color: tintOn(surface, MINT) }}>
              {demoMode ? 'Sample track' : nowPlaying?.showName ? 'On Air' : 'Now Playing'}
            </div>
            <div className="mt-2 break-words text-[clamp(1.1rem,4.8cqi,3rem)] font-semibold leading-tight">
              {nowPlaying?.title || 'No current track title'}
            </div>
            <div className="mt-2 break-words text-[clamp(0.92rem,1.8cqi,1.4rem)] text-white/72">
              {secondaryLine}
            </div>

            {nowPlaying?.album ? (
              <div className="mt-2 break-words text-[clamp(0.76rem,1.45cqi,1.1rem)] text-white/70">
                Album: {nowPlaying.album}
              </div>
            ) : null}

            {statusDetail ? (
              <div className="mt-4 rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-white/80">
                {statusDetail}
              </div>
            ) : null}

            {(showTimestamp && !demoMode && (lastCheckedAt || nowPlaying?.timestamp)) ? (
              <div className="mt-3 text-xs text-white/70">
                {nowPlaying?.timestamp
                  ? `Station timestamp: ${nowPlaying.timestamp}`
                  : lastCheckedAt
                    ? `Last checked ${formatTime(lastCheckedAt)}`
                    : null}
              </div>
            ) : null}

            {metadataError && metadataState === 'error' ? (
              <div className="mt-3 text-sm" style={{ color: tintOn(surface, ROSE) }}>{metadataError}</div>
            ) : null}
          </div>
        </div>

        {playerMode === 'audio' && audioUrl && !demoMode ? (
          <div className="relative z-10 mt-4 flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/25 px-4 py-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold uppercase tracking-[0.18em] text-white/70">
                Live Stream
              </div>
              <div className="flex items-center gap-2 pt-1 text-sm text-white/75">
                <span className={`inline-flex gap-1 ${isPlaying ? '' : 'text-white/70'}`} style={isPlaying ? { color: tintOn(surface, '#a4f4cf') } : undefined}>
                  <span className={`h-3 w-1 rounded-full bg-current ${isPlaying ? 'animate-pulse' : ''}`} />
                  <span className={`mt-0.5 h-2.5 w-1 rounded-full bg-current ${isPlaying ? 'animate-pulse [animation-delay:120ms]' : ''}`} />
                  <span className={`mt-1 h-2 w-1 rounded-full bg-current ${isPlaying ? 'animate-pulse [animation-delay:240ms]' : ''}`} />
                </span>
                <span>{isPlaying ? 'Playing live' : 'Ready to play'}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={togglePlayback}
              className="inline-flex shrink-0 items-center gap-2 rounded-full bg-white/12 px-4 py-2 text-sm font-medium text-white transition hover:bg-white/20"
            >
              <AppIcon name="music" className="h-4 w-4" />
              {isPlaying ? 'Pause' : 'Play'}
            </button>

            <audio
              ref={audioRef}
              src={audioUrl}
              preload="none"
              autoPlay={autoplay}
            />
          </div>
        ) : null}

        {audioError ? (
          <div className="relative z-10 mt-2 text-sm" style={{ color: tintOn(surface, ROSE) }}>
            {audioError}
          </div>
        ) : null}

        {playerMode === 'embed' && embedUrl && !demoMode ? (
          <div className="relative z-10 mt-4 h-[108px] overflow-hidden rounded-2xl border border-white/10 bg-black/20">
            <iframe
              src={embedUrl}
              className="h-full w-full border-0"
              allow="autoplay; encrypted-media; picture-in-picture"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-presentation"
              title={`${effectiveStationName} embed`}
            />
          </div>
        ) : null}

        {websiteUrl && !demoMode ? (
          <div className="relative z-10 mt-4 flex items-center justify-between text-sm text-white/70">
            <span>
              {metadataUrl ? `Polling every ${pollIntervalSeconds}s` : 'Station link configured'}
            </span>
            <a
              href={websiteUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="rounded-full border border-white/10 bg-white/10 px-3 py-1.5 text-white/80 transition hover:bg-white/20"
            >
              Open station
            </a>
          </div>
        ) : null}
      </div>
    </div>
  );
}

