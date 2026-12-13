import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import { UiLang } from '../types/listening';
import { formatDuration } from '../utils/audioStorage';

interface WaveformPlayerProps {
  audioUrl: string;
  title: string;
  metaLine: string;
  peaks: number[];
  initialDuration: number;
  blindMode: boolean;
  onToggleBlindMode: () => void;
  lang: UiLang;
}

const SPEED_OPTIONS = [0.75, 0.9, 1.0, 1.15] as const;

export const WaveformPlayer: React.FC<WaveformPlayerProps> = ({
  audioUrl,
  title,
  metaLine,
  peaks,
  initialDuration,
  blindMode,
  onToggleBlindMode,
  lang,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(initialDuration);
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);
  const [isLooping, setIsLooping] = useState(false);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(initialDuration);
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.load();
      audio.currentTime = 0;
      audio.playbackRate = playbackRate;
    }
  }, [audioUrl, initialDuration]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.loop = isLooping;
    }
  }, [isLooping]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      try {
        await audio.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    }
  };

  const seekBy = (deltaSec: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const target = Math.max(0, Math.min(duration || audio.duration || 0, audio.currentTime + deltaSec));
    audio.currentTime = target;
    setCurrentTime(target);
  };

  const handleWaveformClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const audio = audioRef.current;
    const total = duration || audio?.duration || 0;
    if (!audio || !total) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const target = ratio * total;
    audio.currentTime = target;
    setCurrentTime(target);
  };

  const progressRatio = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  const handleDownload = () => {
    const a = document.createElement('a');
    a.href = audioUrl;
    const safeName = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    a.download = `${safeName || 'english-listening'}.wav`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <section
      aria-label={lang === 'es' ? 'Reproductor de listening' : 'Listening audio player'}
      className="bg-white border border-slate-200 rounded-xl p-6"
    >
      <audio
        ref={audioRef}
        src={audioUrl}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime);
        }}
        onEnded={() => {
          if (!isLooping) setIsPlaying(false);
        }}
      />

      <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-100">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-slate-900 truncate">{title}</h3>
          <p className="mt-1 text-xs text-slate-500">{metaLine}</p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleBlindMode}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
              blindMode
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {blindMode ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>
              {blindMode
                ? lang === 'es'
                  ? 'Mostrar texto'
                  : 'Show script'
                : lang === 'es'
                ? 'Ocultar texto'
                : 'Hide script'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{lang === 'es' ? 'Descargar WAV' : 'Download WAV'}</span>
          </button>
        </div>
      </div>

      {/* Interactive Waveform Bar */}
      <div className="py-5">
        <div
          role="slider"
          tabIndex={0}
          aria-label={lang === 'es' ? 'Progreso del audio' : 'Audio seek'}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(currentTime)}
          onClick={handleWaveformClick}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') seekBy(5);
            if (e.key === 'ArrowLeft') seekBy(-5);
          }}
          className="relative h-20 flex items-center gap-[3px] cursor-pointer select-none px-1 rounded-lg bg-slate-50 border border-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          {peaks.map((peak, index) => {
            const barRatio = (index + 0.5) / peaks.length;
            const isPlayed = barRatio <= progressRatio;
            const heightPct = Math.round(peak * 78);
            return (
              <div
                key={index}
                className="flex-1 flex items-center justify-center h-full"
              >
                <div
                  style={{ height: `${heightPct}%` }}
                  className={`w-full rounded-xs transition-colors duration-100 ${
                    isPlayed ? 'bg-blue-600' : 'bg-slate-300'
                  }`}
                />
              </div>
            );
          })}
        </div>

        <div className="mt-2 flex items-center justify-between text-xs font-mono tabular-nums text-slate-500">
          <span>{formatDuration(currentTime)}</span>
          <span>{formatDuration(duration)}</span>
        </div>
      </div>

      {/* Transport & Speed Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => seekBy(-5)}
            aria-label={lang === 'es' ? 'Retroceder 5 segundos' : 'Rewind 5 seconds'}
            className="inline-flex items-center justify-center gap-1 h-10 px-3 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="font-mono tabular-nums">-5s</span>
          </button>

          <button
            type="button"
            onClick={togglePlay}
            aria-label={
              isPlaying
                ? lang === 'es'
                  ? 'Pausar audio'
                  : 'Pause audio'
                : lang === 'es'
                ? 'Reproducir audio'
                : 'Play audio'
            }
            className="inline-flex items-center justify-center gap-2 h-11 px-5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            <span>
              {isPlaying
                ? lang === 'es'
                  ? 'Pausar'
                  : 'Pause'
                : lang === 'es'
                ? 'Escuchar'
                : 'Listen'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => seekBy(5)}
            aria-label={lang === 'es' ? 'Adelantar 5 segundos' : 'Forward 5 seconds'}
            className="inline-flex items-center justify-center gap-1 h-10 px-3 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <span className="font-mono tabular-nums">+5s</span>
            <RotateCw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setIsLooping((prev) => !prev)}
            aria-pressed={isLooping}
            title={lang === 'es' ? 'Repetir en bucle' : 'Loop audio'}
            className={`inline-flex items-center justify-center h-10 w-10 rounded-lg border transition-colors shrink-0 ${
              isLooping
                ? 'bg-blue-50 text-blue-700 border-blue-200'
                : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            <Repeat className="w-4 h-4" />
          </button>
        </div>

        {/* Speed Selector */}
        <div
          role="group"
          aria-label={lang === 'es' ? 'Velocidad de reproducción' : 'Playback speed'}
          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
        >
          {SPEED_OPTIONS.map((rate) => {
            const active = playbackRate === rate;
            return (
              <button
                key={rate}
                type="button"
                onClick={() => setPlaybackRate(rate)}
                className={`px-2.5 py-1.5 text-xs font-mono tabular-nums font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {rate === 1 ? '1.0x' : `${rate}x`}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
};
