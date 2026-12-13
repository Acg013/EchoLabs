import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Check,
  Headphones,
  Loader2,
  MessageSquare,
  Mic,
  Plus,
  RefreshCw,
  Trash2,
  Volume2,
} from 'lucide-react';
import { WaveformPlayer } from './components/WaveformPlayer';
import { LISTENING_PRESETS, VOICE_PROFILES } from './data/presets';
import {
  AccentOption,
  AudioLanguage,
  CefrLevel,
  ComprehensionQuiz,
  DialogueTurn,
  ListeningPreset,
  SavedClipMeta,
  ScriptMode,
  StylePreset,
  UiLang,
  VoiceName,
} from './types/listening';
import {
  base64ToWavBlob,
  concatenateWavBlobs,
  deleteSavedClip,
  extractWaveformPeaks,
  formatDuration,
  loadClipAudioBlob,
  loadSavedClipsMeta,
  saveClipWithAudio,
} from './utils/audioStorage';

const DEFAULT_SINGLE_TEXT = `Last Tuesday, I decided to take a different route to the office just to clear my head. Along the river path, a small street market had popped up with fresh coffee, warm pastries, and local musicians playing acoustic guitar. Funny enough, arriving ten minutes later actually made me feel twice as focused for the rest of the morning.`;

const DEFAULT_SPANISH_TIKTOK_TEXT = `¿Sabías que tu cerebro toma la mayoría de decisiones antes de que siquiera seas consciente de ellas? Hace unos años, un experimento demostró algo increíble: en apenas unos segundos, nuestra mente evalúa el entorno y decide si una historia merece nuestra atención o si seguimos deslizando. Por eso, las mejores historias no empiezan explicando el final... empiezan con una pregunta que no puedes ignorar.`;

const DEFAULT_DIALOGUE_TURNS: DialogueTurn[] = [
  {
    id: 't1',
    speaker: 'A',
    text: "Hey Liam! I didn't expect to run into you here before nine. Are you grabbing a coffee before work?",
  },
  {
    id: 't2',
    speaker: 'B',
    text: '|Yeah|, I actually moved my morning commute earlier this week. Trying to beat the downtown traffic, you know?',
  },
  {
    id: 't3',
    speaker: 'A',
    text: 'Oh, smart move. Has it made much of a difference so far?',
  },
  {
    id: 't4',
    speaker: 'B',
    text: 'Honestly, it saves me almost twenty minutes each way. Plus, this place makes the best oat latte on the block.',
  },
];

const EN_ACCENT_OPTIONS: Array<{ id: AccentOption; label: string; region: string }> = [
  { id: 'american', label: 'American', region: 'US General' },
  { id: 'british', label: 'British', region: 'UK Modern RP' },
  { id: 'australian', label: 'Australian', region: 'AU Natural' },
  { id: 'international', label: 'International', region: 'Clear Neutral' },
];

const ES_ACCENT_OPTIONS: Array<{ id: AccentOption; label: string; region: string }> = [
  { id: 'latino', label: 'Latino neutro', region: 'LATAM estándar' },
  { id: 'mexico', label: 'México', region: 'Natural MX' },
  { id: 'spain', label: 'España', region: 'Castellano ES' },
  { id: 'argentina', label: 'Argentina', region: 'Rioplatense AR' },
];

const ALL_ACCENT_OPTIONS = [...EN_ACCENT_OPTIONS, ...ES_ACCENT_OPTIONS];

const STYLE_OPTIONS: Array<{
  id: StylePreset;
  labelEs: string;
  labelEn: string;
  hintEs: string;
  hintEn: string;
}> = [
  {
    id: 'tiktok',
    labelEs: 'Narrador TikTok / Reels',
    labelEn: 'TikTok Storyteller',
    hintEs: 'Gancho ágil, suspenso y ritmo viral',
    hintEn: 'Punchy hook & high-retention pacing',
  },
  {
    id: 'storytelling',
    labelEs: 'Narrador de historias',
    labelEn: 'Storytelling',
    hintEs: 'Tono inmersivo, pausas dramáticas',
    hintEn: 'Atmospheric & expressive narration',
  },
  {
    id: 'conversational',
    labelEs: 'Conversacional',
    labelEn: 'Conversational',
    hintEs: 'Ritmo cotidiano y natural',
    hintEn: 'Relaxed everyday cadence',
  },
  {
    id: 'exam',
    labelEs: 'Examen Listening',
    labelEn: 'Exam Listening',
    hintEs: 'Vocalización clara y equilibrada',
    hintEn: 'Clear, balanced comprehension pace',
  },
  {
    id: 'podcast',
    labelEs: 'Podcast',
    labelEn: 'Podcast',
    hintEs: 'Expresivo y cercano',
    hintEn: 'Warm, engaging host',
  },
  {
    id: 'news',
    labelEs: 'Noticias / Reportaje',
    labelEn: 'Broadcast',
    hintEs: 'Firme y periodístico',
    hintEn: 'Crisp documentary delivery',
  },
  {
    id: 'custom',
    labelEs: 'Personalizado',
    labelEn: 'Custom',
    hintEs: 'Define el tono exacto',
    hintEn: 'Describe custom voice direction',
  },
];

const CEFR_LEVELS: CefrLevel[] = ['A2', 'B1', 'B2', 'C1'];

function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).length;
}

function estimateDurationSec(words: number): number {
  if (words === 0) return 0;
  return Math.max(2, Math.round((words / 145) * 60));
}

const CLIENT_CHUNK_CHARS = 2800;

function splitTextForClient(text: string, maxChars = CLIENT_CHUNK_CHARS): string[] {
  const clean = text.trim();
  if (clean.length <= maxChars) return [clean];
  const paragraphs = clean.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = '';

  for (const rawPara of paragraphs) {
    const para = rawPara.trim();
    if (!para) continue;

    if (para.length > maxChars) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      const sentences = para.split(/(?<=[.!?])\s+/);
      let sChunk = '';
      for (const s of sentences) {
        if (s.length > maxChars) {
          if (sChunk) {
            chunks.push(sChunk.trim());
            sChunk = '';
          }
          const words = s.split(/\s+/);
          let wChunk = '';
          for (const w of words) {
            if (wChunk.length + w.length + 1 > maxChars && wChunk) {
              chunks.push(wChunk.trim());
              wChunk = w;
            } else {
              wChunk = wChunk ? `${wChunk} ${w}` : w;
            }
          }
          if (wChunk) chunks.push(wChunk.trim());
          continue;
        }
        if (sChunk.length + s.length + 1 > maxChars && sChunk) {
          chunks.push(sChunk.trim());
          sChunk = s;
        } else {
          sChunk = sChunk ? `${sChunk} ${s}` : s;
        }
      }
      if (sChunk) chunks.push(sChunk.trim());
      continue;
    }

    if (current.length + para.length + 2 > maxChars && current) {
      chunks.push(current.trim());
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }

  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

function splitDialogueForClient(
  turns: Array<{ speaker: 'A' | 'B'; text: string }>,
  maxChars = CLIENT_CHUNK_CHARS
): Array<Array<{ speaker: 'A' | 'B'; text: string }>> {
  const batches: Array<Array<{ speaker: 'A' | 'B'; text: string }>> = [];
  let current: Array<{ speaker: 'A' | 'B'; text: string }> = [];
  let chars = 0;

  for (const turn of turns) {
    if (current.length > 0 && chars + turn.text.length > maxChars) {
      batches.push(current);
      current = [turn];
      chars = turn.text.length;
    } else {
      current.push(turn);
      chars += turn.text.length;
    }
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

const CLIENT_CHUNK_CHARS = 2800;

function splitTextForClient(text: string, maxChars = CLIENT_CHUNK_CHARS): string[] {
  const clean = text.trim();
  if (clean.length <= maxChars) return [clean];
  const paragraphs = clean.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = '';

  for (const rawPara of paragraphs) {
    const para = rawPara.trim();
    if (!para) continue;

    if (para.length > maxChars) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      const sentences = para.split(/(?<=[.!?])\s+/);
      let sChunk = '';
      for (const s of sentences) {
        if (s.length > maxChars) {
          if (sChunk) {
            chunks.push(sChunk.trim());
            sChunk = '';
          }
          const words = s.split(/\s+/);
          let wChunk = '';
          for (const w of words) {
            if (wChunk.length + w.length + 1 > maxChars && wChunk) {
              chunks.push(wChunk.trim());
              wChunk = w;
            } else {
              wChunk = wChunk ? `${wChunk} ${w}` : w;
            }
          }
          if (wChunk) chunks.push(wChunk.trim());
          continue;
        }
        if (sChunk.length + s.length + 1 > maxChars && sChunk) {
          chunks.push(sChunk.trim());
          sChunk = s;
        } else {
          sChunk = sChunk ? `${sChunk} ${s}` : s;
        }
      }
      if (sChunk) chunks.push(sChunk.trim());
      continue;
    }

    if (current.length + para.length + 2 > maxChars && current) {
      chunks.push(current.trim());
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }

  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

function splitDialogueForClient(
  turns: Array<{ speaker: 'A' | 'B'; text: string }>,
  maxChars = CLIENT_CHUNK_CHARS
): Array<Array<{ speaker: 'A' | 'B'; text: string }>> {
  const batches: Array<Array<{ speaker: 'A' | 'B'; text: string }>> = [];
  let current: Array<{ speaker: 'A' | 'B'; text: string }> = [];
  let chars = 0;

  for (const turn of turns) {
    if (current.length > 0 && chars + turn.text.length > maxChars) {
      batches.push(current);
      current = [turn];
      chars = turn.text.length;
    } else {
      current.push(turn);
      chars += turn.text.length;
    }
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export default function App() {
  const [lang, setLang] = useState<UiLang>('es');
  const [audioLanguage, setAudioLanguage] = useState<AudioLanguage>('en');
  const [mode, setMode] = useState<ScriptMode>('single');

  // Single speaker state
  const [singleText, setSingleText] = useState<string>(DEFAULT_SINGLE_TEXT);
  const [singleTitle, setSingleTitle] = useState<string>('Morning Walk by the River');
  const [voice, setVoice] = useState<VoiceName>('Kore');

  // Dialogue state
  const [speakerAName, setSpeakerAName] = useState<string>('Emma');
  const [speakerBName, setSpeakerBName] = useState<string>('Liam');
  const [voiceA, setVoiceA] = useState<VoiceName>('Kore');
  const [voiceB, setVoiceB] = useState<VoiceName>('Puck');
  const [turns, setTurns] = useState<DialogueTurn[]>(DEFAULT_DIALOGUE_TURNS);

  // Delivery config
  const [accent, setAccent] = useState<AccentOption>('american');
  const [stylePreset, setStylePreset] = useState<StylePreset>('conversational');
  const [customStyle, setCustomStyle] = useState<string>('');
  const [cefrLevel, setCefrLevel] = useState<CefrLevel>('B2');

  // Player & generation state
  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false);
  const [generationProgress, setGenerationProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [isPreparingScript, setIsPreparingScript] = useState<
    'naturalize' | 'to_dialogue' | 'comprehension' | null
  >(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [blindMode, setBlindMode] = useState(false);

  const [activeAudioUrl, setActiveAudioUrl] = useState<string | null>(null);
  const [activeTitle, setActiveTitle] = useState<string>('');
  const [activeMetaLine, setActiveMetaLine] = useState<string>('');
  const [activePeaks, setActivePeaks] = useState<number[]>([]);
  const [activeDuration, setActiveDuration] = useState<number>(0);

  // Comprehension quiz state
  const [quiz, setQuiz] = useState<ComprehensionQuiz | null>(null);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, number>>({});
  const [showQuizResults, setShowQuizResults] = useState(false);

  // Saved history
  const [savedClips, setSavedClips] = useState<SavedClipMeta[]>(() =>
    loadSavedClipsMeta()
  );

  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const currentUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (currentUrlRef.current) {
        URL.revokeObjectURL(currentUrlRef.current);
      }
    };
  }, []);

  const currentScriptText = useMemo(() => {
    if (mode === 'single') return singleText;
    return turns
      .filter((t) => t.text.trim().length > 0)
      .map((t) => `${t.speaker === 'A' ? speakerAName : speakerBName}: ${t.text.trim()}`)
      .join('\n');
  }, [mode, singleText, turns, speakerAName, speakerBName]);

  const wordCount = useMemo(() => countWords(currentScriptText), [currentScriptText]);
  const estimatedSec = useMemo(() => estimateDurationSec(wordCount), [wordCount]);

  const setNewAudioBlob = async (
    blob: Blob,
    title: string,
    metaLine: string,
    shouldSave: boolean,
    savePayload?: Omit<SavedClipMeta, 'durationSec'>
  ) => {
    if (currentUrlRef.current) {
      URL.revokeObjectURL(currentUrlRef.current);
    }
    const url = URL.createObjectURL(blob);
    currentUrlRef.current = url;

    const { peaks, durationSec } = await extractWaveformPeaks(blob, 64);
    setActiveAudioUrl(url);
    setActiveTitle(title);
    setActiveMetaLine(metaLine);
    setActivePeaks(peaks);
    setActiveDuration(durationSec);

    if (shouldSave && savePayload) {
      const updated = await saveClipWithAudio(
        { ...savePayload, durationSec },
        blob
      );
      setSavedClips(updated);
    }
  };

  const switchAudioLanguage = (nextLang: AudioLanguage) => {
    if (nextLang === audioLanguage) return;
    setAudioLanguage(nextLang);
    setQuiz(null);
    if (nextLang === 'es') {
      setAccent('latino');
      if (stylePreset === 'exam' || stylePreset === 'conversational') {
        setStylePreset('tiktok');
      }
      if (voice === 'Kore') setVoice('Fenrir');
      if (singleText.trim() === DEFAULT_SINGLE_TEXT.trim()) {
        setSingleText(DEFAULT_SPANISH_TIKTOK_TEXT);
        setSingleTitle('El truco de la atención en 5 segundos');
      }
    } else {
      setAccent('american');
      if (stylePreset === 'tiktok' || stylePreset === 'storytelling') {
        setStylePreset('conversational');
      }
      if (singleText.trim() === DEFAULT_SPANISH_TIKTOK_TEXT.trim()) {
        setSingleText(DEFAULT_SINGLE_TEXT);
        setSingleTitle('Morning Walk by the River');
      }
    }
  };

  const handleGenerateAudio = async () => {
    setErrorMsg(null);
    if (mode === 'single' && !singleText.trim()) {
      setErrorMsg(
        lang === 'es'
          ? 'Escribe o pega un texto antes de generar el audio.'
          : 'Write or paste text before generating audio.'
      );
      return;
    }
    if (mode === 'dialogue' && turns.every((t) => !t.text.trim())) {
      setErrorMsg(
        lang === 'es'
          ? 'Agrega al menos una línea de diálogo para generar el audio.'
          : 'Add at least one dialogue line to generate audio.'
      );
      return;
    }

    setIsGeneratingAudio(true);
    setGenerationProgress(null);
    try {
      const fetchSingleTtsBlob = async (
        payload: Record<string, unknown>
      ): Promise<{ blob: Blob; modelUsed: string }> => {
        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        if (!res.ok) {
          const contentType = res.headers.get('content-type') || '';
          if (contentType.includes('application/json')) {
            const errData = await res.json();
            throw new Error(errData.error || 'No se pudo generar el audio.');
          }
          throw new Error(`Error del servidor (${res.status}) al generar el audio.`);
        }

        const contentType = res.headers.get('content-type') || '';
        let chunkBlob: Blob;
        let modelUsed = res.headers.get('X-Model-Used') || 'gemini-3.8-flash-lite-tts';

        if (contentType.includes('application/json')) {
          const data = await res.json();
          chunkBlob = base64ToWavBlob(data.audioBase64, data.mimeType || 'audio/wav');
          modelUsed = data.modelUsed || modelUsed;
        } else {
          chunkBlob = await res.blob();
        }
        return { blob: chunkBlob, modelUsed };
      };

      let finalBlob: Blob;
      let modelUsed = 'gemini-3.8-flash-lite-tts';

      if (mode === 'single') {
        const chunks = splitTextForClient(singleText.trim());
        if (chunks.length > 1) {
          setGenerationProgress({ done: 0, total: chunks.length });
        }
        const chunkBlobs: Blob[] = [];
        for (let i = 0; i < chunks.length; i++) {
          const result = await fetchSingleTtsBlob({
            mode: 'single',
            audioLanguage,
            text: chunks[i],
            voice,
            accent,
            stylePreset,
            customStyle,
          });
          chunkBlobs.push(result.blob);
          modelUsed = result.modelUsed;
          if (chunks.length > 1) {
            setGenerationProgress({ done: i + 1, total: chunks.length });
          }
        }
        finalBlob = await concatenateWavBlobs(chunkBlobs);
      } else {
        const cleanTurns = turns
          .filter((t) => t.text.trim().length > 0)
          .map((t) => ({ speaker: t.speaker, text: t.text.trim() }));
        const batches = splitDialogueForClient(cleanTurns);
        if (batches.length > 1) {
          setGenerationProgress({ done: 0, total: batches.length });
        }
        const chunkBlobs: Blob[] = [];
        for (let i = 0; i < batches.length; i++) {
          const result = await fetchSingleTtsBlob({
            mode: 'dialogue',
            audioLanguage,
            accent,
            stylePreset,
            dialogue: {
              speakerAName: speakerAName.trim() || 'Emma',
              speakerBName: speakerBName.trim() || 'Liam',
              voiceA,
              voiceB,
              turns: batches[i],
            },
          });
          chunkBlobs.push(result.blob);
          modelUsed = result.modelUsed;
          if (batches.length > 1) {
            setGenerationProgress({ done: i + 1, total: batches.length });
          }
        }
        finalBlob = await concatenateWavBlobs(chunkBlobs);
      }

      const title =
        singleTitle.trim() ||
        (mode === 'dialogue'
          ? `${speakerAName} & ${speakerBName}`
          : audioLanguage === 'es'
          ? 'Narración en español'
          : 'English Listening Practice');

      const accentLabel = ALL_ACCENT_OPTIONS.find((a) => a.id === accent)?.label || accent;
      const styleObj = STYLE_OPTIONS.find((s) => s.id === stylePreset);
      const styleLabel = lang === 'es' ? styleObj?.labelEs : styleObj?.labelEn;
      const voiceSummary = mode === 'single' ? voice : `${voiceA} & ${voiceB}`;
      const langTag = audioLanguage === 'es' ? 'ES' : 'EN';
      const metaLine = `${langTag} · ${voiceSummary} · ${accentLabel} · ${styleLabel} · 24 kHz WAV`;

      const clipId = `clip-${Date.now()}`;
      await setNewAudioBlob(finalBlob, title, metaLine, true, {
        id: clipId,
        title,
        createdAt: Date.now(),
        audioLanguage,
        mode,
        accent,
        stylePreset,
        voiceLabel: voiceSummary,
        scriptPreview: currentScriptText.slice(0, 120),
        fullText: currentScriptText,
        modelUsed,
      });
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Ocurrió un error al generar el audio.'
      );
    } finally {
      setIsGeneratingAudio(false);
      setGenerationProgress(null);
    }
  };

  const handlePrepareScript = async (
    action: 'naturalize' | 'to_dialogue' | 'comprehension'
  ) => {
    setErrorMsg(null);
    const input = currentScriptText.trim();
    if (!input) {
      setErrorMsg(
        lang === 'es'
          ? 'Escribe un texto, borrador o tema primero.'
          : 'Write some text or a topic first.'
      );
      return;
    }

    setIsPreparingScript(action);
    try {
      const res = await fetch('/api/prepare-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: input,
          action,
          audioLanguage,
          targetLevel: cefrLevel,
          speakerA: speakerAName.trim() || 'Emma',
          speakerB: speakerBName.trim() || 'Liam',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Error procesando el guion.');
      }

      if (action === 'naturalize' && typeof data.script === 'string') {
        setMode('single');
        setSingleText(data.script);
        setQuiz(null);
      } else if (action === 'to_dialogue' && Array.isArray(data.turns)) {
        setMode('dialogue');
        if (data.title) setSingleTitle(data.title);
        setTurns(
          data.turns.map(
            (t: { speaker?: string; text?: string }, idx: number) => ({
              id: `gen-${Date.now()}-${idx}`,
              speaker: t.speaker === 'B' ? 'B' : 'A',
              text: t.text || '',
            })
          )
        );
        setQuiz(null);
      } else if (action === 'comprehension' && Array.isArray(data.questions)) {
        setQuiz(data as ComprehensionQuiz);
        setSelectedAnswers({});
        setShowQuizResults(false);
        document.getElementById('comprension')?.scrollIntoView({ behavior: 'smooth' });
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo procesar el guion.');
    } finally {
      setIsPreparingScript(null);
    }
  };

  const applyPreset = (preset: ListeningPreset) => {
    setErrorMsg(null);
    setQuiz(null);
    setSelectedAnswers({});
    setShowQuizResults(false);
    setAudioLanguage(preset.audioLanguage);
    setMode(preset.mode);
    setAccent(preset.accent);
    setStylePreset(preset.stylePreset);
    setCefrLevel(preset.level);
    setSingleTitle(preset.title);

    if (preset.mode === 'single' && preset.text) {
      setSingleText(preset.text);
      setVoice(preset.voice);
    } else if (preset.mode === 'dialogue' && preset.dialogue) {
      setSpeakerAName(preset.dialogue.speakerAName);
      setSpeakerBName(preset.dialogue.speakerBName);
      setVoiceA(preset.dialogue.voiceA);
      setVoiceB(preset.dialogue.voiceB);
      setTurns(
        preset.dialogue.turns.map((t, i) => ({
          id: `preset-${preset.id}-${i}`,
          speaker: t.speaker,
          text: t.text,
        }))
      );
    }

    document.getElementById('estudio')?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleLoadSavedClip = async (clip: SavedClipMeta) => {
    setErrorMsg(null);
    const blob = await loadClipAudioBlob(clip.id);
    if (!blob) {
      setErrorMsg(
        lang === 'es'
          ? 'El archivo de audio ya no está disponible en caché local; puedes regenerarlo desde el texto.'
          : 'Audio file is no longer in local cache; you can regenerate it from the text.'
      );
      if (clip.mode === 'single') {
        setMode('single');
        setSingleText(clip.fullText);
      }
      return;
    }

    const accentLabel = ALL_ACCENT_OPTIONS.find((a) => a.id === clip.accent)?.label || clip.accent;
    const styleObj = STYLE_OPTIONS.find((s) => s.id === clip.stylePreset);
    const styleLabel = lang === 'es' ? styleObj?.labelEs : styleObj?.labelEn;
    await setNewAudioBlob(
      blob,
      clip.title,
      `${clip.voiceLabel} · ${accentLabel} · ${styleLabel} · 24 kHz WAV`,
      false
    );
    document.getElementById('estudio')?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleDeleteSavedClip = async (id: string) => {
    const updated = await deleteSavedClip(id);
    setSavedClips(updated);
  };

  const handleResetEditor = () => {
    setErrorMsg(null);
    setQuiz(null);
    setBlindMode(false);
    if (mode === 'single') {
      setSingleText('');
      setSingleTitle('');
      setTimeout(() => editorRef.current?.focus(), 50);
    } else {
      setSingleTitle('');
      setTurns([
        { id: `t-${Date.now()}-1`, speaker: 'A', text: '' },
        { id: `t-${Date.now()}-2`, speaker: 'B', text: '' },
      ]);
    }
  };

  const addDialogueTurn = () => {
    const last = turns[turns.length - 1];
    const nextSpeaker: 'A' | 'B' = last?.speaker === 'A' ? 'B' : 'A';
    setTurns((prev) => [
      ...prev,
      { id: `turn-${Date.now()}`, speaker: nextSpeaker, text: '' },
    ]);
  };

  const updateDialogueTurn = (id: string, patch: Partial<DialogueTurn>) => {
    setTurns((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  };

  const removeDialogueTurn = (id: string) => {
    if (turns.length <= 1) return;
    setTurns((prev) => prev.filter((t) => t.id !== id));
  };

  const appendExpressiveCue = (cue: string) => {
    if (mode === 'single') {
      setSingleText((prev) => `${prev.trimEnd()} ${cue} `);
    } else if (turns.length > 0) {
      const last = turns[turns.length - 1];
      updateDialogueTurn(last.id, { text: `${last.text.trimEnd()} ${cue} ` });
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200">
        <div className="max-w-[1240px] mx-auto px-6 py-3.5 flex items-center justify-between gap-8">
          <a
            href="#estudio"
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            EchoLab
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a
              href="#estudio"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              {lang === 'es' ? 'Estudio' : 'Studio'}
            </a>
            <a
              href="#ejemplos"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              {lang === 'es' ? 'Ejemplos' : 'Examples'}
            </a>
            <a
              href="#comprension"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              {lang === 'es' ? 'Comprensión' : 'Practice'}
            </a>
            <a
              href="#historial"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              {lang === 'es' ? 'Historial' : 'History'}
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleResetEditor}
              className="px-4 py-2 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {lang === 'es' ? 'Nuevo guion' : 'New script'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1240px] w-full mx-auto px-6 py-8 md:py-10 space-y-12">
        {/* Studio Hero & Workspace Toolbar */}
        <section id="estudio" className="space-y-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="max-w-2xl space-y-2">
              <p className="text-xs font-medium text-slate-500">
                {lang === 'es'
                  ? 'Estudio de voz · Listening en inglés y narración de historias en español'
                  : 'Voice studio · English listening and Spanish storytelling'}
              </p>
              <h1
                style={{ textWrap: 'balance' }}
                className="font-display text-3xl md:text-4xl font-bold tracking-tight text-slate-900"
              >
                {audioLanguage === 'es'
                  ? lang === 'es'
                    ? 'Convierte tu historia en una voz envolvente para TikTok'
                    : 'Turn your Spanish story into a captivating TikTok voiceover'
                  : lang === 'es'
                  ? 'Convierte cualquier texto en un listening natural en inglés'
                  : 'Turn any text into natural English listening audio'}
              </h1>
            </div>

            {/* Workspace Toolbar: Audio Language + Mode Switch + UI Lang */}
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <div
                role="group"
                aria-label={lang === 'es' ? 'Idioma del audio' : 'Audio language'}
                className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg"
              >
                <button
                  type="button"
                  onClick={() => switchAudioLanguage('en')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    audioLanguage === 'en'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lang === 'es' ? 'Inglés (Listening)' : 'English'}
                </button>
                <button
                  type="button"
                  onClick={() => switchAudioLanguage('es')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    audioLanguage === 'es'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lang === 'es' ? 'Español (TikTok)' : 'Spanish (TikTok)'}
                </button>
              </div>

              <div
                role="group"
                aria-label={lang === 'es' ? 'Modo de guion' : 'Script mode'}
                className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg"
              >
                <button
                  type="button"
                  onClick={() => setMode('single')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    mode === 'single'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Mic className="w-3.5 h-3.5" />
                  <span>{lang === 'es' ? 'Narración' : 'Single voice'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMode('dialogue')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    mode === 'dialogue'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>{lang === 'es' ? 'Diálogo (2 voces)' : 'Dialogue (2 voices)'}</span>
                </button>
              </div>

              <div
                role="group"
                aria-label="Interface language"
                className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg"
              >
                <button
                  type="button"
                  onClick={() => setLang('es')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    lang === 'es'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ES
                </button>
                <button
                  type="button"
                  onClick={() => setLang('en')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    lang === 'en'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  EN
                </button>
              </div>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-3 p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-900"
            >
              <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
              <div className="flex-1">{errorMsg}</div>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-xs font-medium text-red-700 hover:underline whitespace-nowrap shrink-0"
              >
                {lang === 'es' ? 'Cerrar' : 'Dismiss'}
              </button>
            </div>
          )}

          {/* Two-Zone Studio Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Stage: Script Editor + Audio Player */}
            <div className="lg:col-span-7 space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <input
                    type="text"
                    value={singleTitle}
                    onChange={(e) => setSingleTitle(e.target.value)}
                    placeholder={
                      lang === 'es'
                        ? 'Título del listening (opcional)'
                        : 'Listening title (optional)'
                    }
                    className="flex-1 min-w-[200px] text-sm font-semibold text-slate-900 placeholder:text-slate-400 bg-transparent border-b border-transparent focus:border-slate-300 focus:outline-none py-1"
                  />

                  <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-500">
                    <span>
                      {currentScriptText.length.toLocaleString()} {lang === 'es' ? 'car.' : 'chars'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {wordCount.toLocaleString()} {lang === 'es' ? 'palabras' : 'words'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>~{formatDuration(estimatedSec)}</span>
                  </div>
                </div>

                {/* Script Input Area (with optional Blind Listening blur) */}
                <div className="relative">
                  {mode === 'single' ? (
                    <textarea
                      ref={editorRef}
                      rows={9}
                      value={singleText}
                      onChange={(e) => setSingleText(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                          e.preventDefault();
                          handleGenerateAudio();
                        }
                      }}
                      placeholder={
                        audioLanguage === 'es'
                          ? lang === 'es'
                            ? 'Pega aquí tu historia o guion en español para narrarlo estilo TikTok (o escribe una idea y pulsa "Adaptar para TikTok")...'
                            : 'Paste your Spanish story or script here for TikTok narration...'
                          : lang === 'es'
                          ? 'Pega aquí tu texto en inglés (o escribe una idea / texto en español y pulsa "Naturalizar a inglés")...'
                          : 'Paste your English text here, or write a rough draft and click "Naturalize"...'
                      }
                      className={`w-full resize-y rounded-lg border border-slate-200 bg-slate-50/60 p-4 text-[15px] leading-relaxed text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-500 focus:outline-none transition-all ${
                        blindMode ? 'blur-md select-none pointer-events-none' : ''
                      }`}
                    />
                  ) : (
                    <div
                      className={`space-y-3 ${
                        blindMode ? 'blur-md select-none pointer-events-none' : ''
                      }`}
                    >
                      <div className="grid grid-cols-2 gap-3 pb-2 border-b border-slate-100">
                        <label className="block">
                          <span className="block text-xs text-slate-500 mb-1">
                            {lang === 'es' ? 'Voz A (Nombre)' : 'Speaker A'}
                          </span>
                          <input
                            type="text"
                            value={speakerAName}
                            onChange={(e) => setSpeakerAName(e.target.value)}
                            className="w-full px-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-500 focus:outline-none"
                          />
                        </label>
                        <label className="block">
                          <span className="block text-xs text-slate-500 mb-1">
                            {lang === 'es' ? 'Voz B (Nombre)' : 'Speaker B'}
                          </span>
                          <input
                            type="text"
                            value={speakerBName}
                            onChange={(e) => setSpeakerBName(e.target.value)}
                            className="w-full px-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-500 focus:outline-none"
                          />
                        </label>
                      </div>

                      <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                        {turns.map((turn) => (
                          <div key={turn.id} className="flex items-start gap-2.5">
                            <button
                              type="button"
                              onClick={() =>
                                updateDialogueTurn(turn.id, {
                                  speaker: turn.speaker === 'A' ? 'B' : 'A',
                                })
                              }
                              title={
                                lang === 'es'
                                  ? 'Cambiar hablante'
                                  : 'Switch speaker'
                              }
                              className={`mt-1 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                                turn.speaker === 'A'
                                  ? 'bg-blue-50 text-blue-800 border-blue-200'
                                  : 'bg-slate-100 text-slate-800 border-slate-200'
                              }`}
                            >
                              {turn.speaker === 'A'
                                ? speakerAName || 'A'
                                : speakerBName || 'B'}
                            </button>

                            <textarea
                              rows={2}
                              value={turn.text}
                              onChange={(e) =>
                                updateDialogueTurn(turn.id, { text: e.target.value })
                              }
                              placeholder={
                                lang === 'es'
                                  ? 'Escribe la línea en inglés...'
                                  : 'Type English line...'
                              }
                              className="flex-1 resize-none rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-500 focus:outline-none"
                            />

                            <button
                              type="button"
                              onClick={() => removeDialogueTurn(turn.id)}
                              disabled={turns.length <= 1}
                              aria-label={lang === 'es' ? 'Eliminar línea' : 'Delete line'}
                              className="mt-1.5 p-2 text-slate-400 hover:text-red-600 disabled:opacity-30 transition-colors shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={addDialogueTurn}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>
                          {lang === 'es' ? 'Añadir intervención' : 'Add turn'}
                        </span>
                      </button>
                    </div>
                  )}

                  {blindMode && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900/5 rounded-lg p-6 text-center">
                      <p className="text-sm font-semibold text-slate-900">
                        {lang === 'es'
                          ? 'Modo Listening activo: guion oculto'
                          : 'Listening Mode active: script hidden'}
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        {lang === 'es'
                          ? 'Escucha el audio primero y revela el texto cuando quieras comprobar palabras.'
                          : 'Listen first, then reveal the transcript to verify words.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => setBlindMode(false)}
                        className="mt-3 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        {lang === 'es' ? 'Mostrar guion' : 'Reveal script'}
                      </button>
                    </div>
                  )}
                </div>

                {/* Natural Script Preparation Tools */}
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isPreparingScript !== null}
                      onClick={() => handlePrepareScript('naturalize')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                    >
                      {isPreparingScript === 'naturalize' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {audioLanguage === 'es'
                          ? lang === 'es'
                            ? 'Adaptar para TikTok / Historia'
                            : 'Adapt for TikTok story'
                          : lang === 'es'
                          ? `Naturalizar a inglés (${cefrLevel})`
                          : `Naturalize (${cefrLevel})`}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isPreparingScript !== null}
                      onClick={() => handlePrepareScript('to_dialogue')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                    >
                      {isPreparingScript === 'to_dialogue' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <MessageSquare className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {lang === 'es'
                          ? 'Convertir a diálogo'
                          : 'Turn into dialogue'}
                      </span>
                    </button>
                  </div>

                  {/* Subtle spoken cues helper */}
                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    <span className="hidden sm:inline">
                      {lang === 'es' ? 'Matices:' : 'Cues:'}
                    </span>
                    <button
                      type="button"
                      onClick={() => appendExpressiveCue('<breath>')}
                      className="px-2 py-1 font-mono text-[11px] bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded text-slate-600 whitespace-nowrap"
                    >
                      &lt;breath&gt;
                    </button>
                    <button
                      type="button"
                      onClick={() => appendExpressiveCue('|yeah|')}
                      className="px-2 py-1 font-mono text-[11px] bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded text-slate-600 whitespace-nowrap"
                    >
                      |yeah|
                    </button>
                  </div>
                </div>
              </div>

              {/* Player Area */}
              {activeAudioUrl ? (
                <WaveformPlayer
                  audioUrl={activeAudioUrl}
                  title={activeTitle}
                  metaLine={activeMetaLine}
                  peaks={activePeaks}
                  initialDuration={activeDuration}
                  blindMode={blindMode}
                  onToggleBlindMode={() => setBlindMode((prev) => !prev)}
                  lang={lang}
                />
              ) : (
                <div className="bg-white border border-dashed border-slate-300 rounded-xl p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="w-11 h-11 rounded-lg bg-slate-100 flex items-center justify-center text-slate-600 shrink-0">
                      <Headphones className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {lang === 'es'
                          ? 'Listo para generar tu audio de listening'
                          : 'Ready to generate your listening audio'}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {lang === 'es'
                          ? 'Incluye control de velocidad (0.75x–1.15x), salto de 5 segundos, modo ciego y descarga WAV.'
                          : 'Includes speed control (0.75x–1.15x), 5s jump, blind script mode, and WAV download.'}
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Right Control Deck (5 cols) */}
            <aside className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              {/* Voice Picker */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">
                    {mode === 'single'
                      ? lang === 'es'
                        ? 'Voz del locutor'
                        : 'Speaker voice'
                      : lang === 'es'
                      ? 'Voces del diálogo'
                      : 'Dialogue voices'}
                  </h2>
                  <span className="text-xs text-slate-500">
                    {mode === 'single' ? voice : `${voiceA} · ${voiceB}`}
                  </span>
                </div>

                {mode === 'single' ? (
                  <div className="grid grid-cols-1 gap-2">
                    {VOICE_PROFILES.map((v) => {
                      const selected = voice === v.id;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => setVoice(v.id)}
                          className={`flex items-center justify-between px-3.5 py-2.5 rounded-lg border text-left transition-colors ${
                            selected
                              ? 'bg-blue-50/70 border-blue-600 text-slate-900'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Volume2
                              className={`w-4 h-4 shrink-0 ${
                                selected ? 'text-blue-600' : 'text-slate-400'
                              }`}
                            />
                            <span className="text-sm font-semibold">{v.label}</span>
                            <span className="text-xs text-slate-500 truncate">
                              {lang === 'es' ? v.toneEs : v.toneEn}
                            </span>
                          </div>
                          {selected && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="block text-xs font-medium text-slate-600 mb-1.5">
                        {speakerAName || 'Speaker A'}
                      </span>
                      <select
                        value={voiceA}
                        onChange={(e) => setVoiceA(e.target.value as VoiceName)}
                        className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-500 focus:outline-none"
                      >
                        {VOICE_PROFILES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label} ({lang === 'es' ? v.toneEs.split(',')[0] : v.toneEn.split(',')[0]})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="block text-xs font-medium text-slate-600 mb-1.5">
                        {speakerBName || 'Speaker B'}
                      </span>
                      <select
                        value={voiceB}
                        onChange={(e) => setVoiceB(e.target.value as VoiceName)}
                        className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-500 focus:outline-none"
                      >
                        {VOICE_PROFILES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label} ({lang === 'es' ? v.toneEs.split(',')[0] : v.toneEn.split(',')[0]})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
              </div>

              {/* Accent / Dialect */}
              <div className="space-y-2.5 pt-4 border-t border-slate-100">
                <h2 className="text-sm font-semibold text-slate-900">
                  {audioLanguage === 'es'
                    ? lang === 'es'
                      ? 'Acento en español'
                      : 'Spanish accent'
                    : lang === 'es'
                    ? 'Acento en inglés'
                    : 'English accent'}
                </h2>
                <div className="grid grid-cols-2 gap-2">
                  {(audioLanguage === 'es' ? ES_ACCENT_OPTIONS : EN_ACCENT_OPTIONS).map((opt) => {
                    const active = accent === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setAccent(opt.id)}
                        className={`px-3 py-2 rounded-lg border text-left transition-colors ${
                          active
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-xs font-semibold whitespace-nowrap">
                          {opt.label}
                        </div>
                        <div
                          className={`text-[11px] ${
                            active ? 'text-slate-300' : 'text-slate-500'
                          }`}
                        >
                          {opt.region}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Delivery Style */}
              <div className="space-y-2.5 pt-4 border-t border-slate-100">
                <h2 className="text-sm font-semibold text-slate-900">
                  {lang === 'es' ? 'Estilo de locución' : 'Delivery style'}
                </h2>
                <div className="grid grid-cols-2 gap-2">
                  {STYLE_OPTIONS.map((st) => {
                    const active = stylePreset === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setStylePreset(st.id)}
                        className={`px-3 py-2 rounded-lg border text-left transition-colors ${
                          st.id === 'custom' ? 'col-span-2' : ''
                        } ${
                          active
                            ? 'bg-blue-50/70 border-blue-600 text-slate-900'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-xs font-semibold whitespace-nowrap">
                          {lang === 'es' ? st.labelEs : st.labelEn}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {lang === 'es' ? st.hintEs : st.hintEn}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {stylePreset === 'custom' && (
                  <input
                    type="text"
                    value={customStyle}
                    onChange={(e) => setCustomStyle(e.target.value)}
                    placeholder={
                      lang === 'es'
                        ? 'Ej: Narrador de misterio con voz grave y suspenso'
                        : 'e.g. Warm, unhurried storytelling pace'
                    }
                    className="w-full mt-2 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-500 focus:outline-none"
                  />
                )}
              </div>

              {/* CEFR Level (English only) */}
              {audioLanguage === 'en' && (
                <div className="space-y-2 pt-4 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-600">
                      {lang === 'es'
                        ? 'Nivel CEFR (al naturalizar o crear preguntas)'
                        : 'CEFR level (for adaptation & quiz)'}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg">
                    {CEFR_LEVELS.map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setCefrLevel(lvl)}
                        className={`py-1.5 text-xs font-mono font-medium rounded-md transition-colors ${
                          cefrLevel === lvl
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Focal CTA */}
              <div className="pt-2">
                <button
                  type="button"
                  disabled={isGeneratingAudio}
                  onClick={handleGenerateAudio}
                  className="w-full h-12 px-5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  {isGeneratingAudio ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        {generationProgress
                          ? lang === 'es'
                            ? `Generando parte ${Math.min(generationProgress.done + 1, generationProgress.total)} de ${generationProgress.total}...`
                            : `Generating part ${Math.min(generationProgress.done + 1, generationProgress.total)} of ${generationProgress.total}...`
                          : lang === 'es'
                          ? 'Generando audio...'
                          : 'Generating audio...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-4 h-4" />
                      <span>
                        {audioLanguage === 'es'
                          ? lang === 'es'
                            ? 'Generar narración en español'
                            : 'Generate Spanish voiceover'
                          : lang === 'es'
                          ? 'Generar audio en inglés'
                          : 'Generate English audio'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </aside>
          </div>
        </section>

        {/* Listening Comprehension Practice */}
        <section
          id="comprension"
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-semibold text-slate-900">
                {lang === 'es'
                  ? 'Práctica de comprensión auditiva'
                  : 'Listening comprehension check'}
              </h2>
              <p className="text-sm text-slate-500 mt-0.5">
                {lang === 'es'
                  ? 'Pon a prueba tu oído con 3 preguntas y vocabulario clave del guion actual.'
                  : 'Test your understanding with 3 questions and key vocabulary from the current script.'}
              </p>
            </div>

            <button
              type="button"
              disabled={isPreparingScript !== null}
              onClick={() => handlePrepareScript('comprehension')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {isPreparingScript === 'comprehension' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <BookOpen className="w-3.5 h-3.5" />
              )}
              <span>
                {lang === 'es'
                  ? 'Generar test del guion'
                  : 'Generate quiz from script'}
              </span>
            </button>
          </div>

          {quiz && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-4 border-t border-slate-100">
              <div className="lg:col-span-8 space-y-5">
                {quiz.questions.map((q, qIdx) => {
                  const chosen = selectedAnswers[qIdx];
                  return (
                    <div key={qIdx} className="space-y-2.5">
                      <p className="text-sm font-semibold text-slate-900">
                        {qIdx + 1}. {q.question}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {q.options.map((opt, oIdx) => {
                          const isChosen = chosen === oIdx;
                          const isCorrect = q.correctIndex === oIdx;
                          let styleCls =
                            'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100';
                          if (showQuizResults) {
                            if (isCorrect) {
                              styleCls =
                                'bg-emerald-50 border-emerald-500 text-emerald-900 font-medium';
                            } else if (isChosen && !isCorrect) {
                              styleCls =
                                'bg-red-50 border-red-400 text-red-900';
                            }
                          } else if (isChosen) {
                            styleCls =
                              'bg-blue-50 border-blue-600 text-blue-900 font-medium';
                          }

                          return (
                            <button
                              key={oIdx}
                              type="button"
                              onClick={() =>
                                setSelectedAnswers((prev) => ({
                                  ...prev,
                                  [qIdx]: oIdx,
                                }))
                              }
                              className={`px-3 py-2.5 text-xs text-left rounded-lg border transition-colors ${styleCls}`}
                            >
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                <div className="pt-2 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowQuizResults(true)}
                    className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    {lang === 'es' ? 'Comprobar respuestas' : 'Check answers'}
                  </button>
                  {showQuizResults && (
                    <span className="text-xs font-mono tabular-nums text-slate-600">
                      {
                        quiz.questions.filter(
                          (q, i) => selectedAnswers[i] === q.correctIndex
                        ).length
                      }{' '}
                      / {quiz.questions.length}{' '}
                      {lang === 'es' ? 'correctas' : 'correct'}
                    </span>
                  )}
                </div>
              </div>

              <div className="lg:col-span-4 space-y-3 pt-4 lg:pt-0 lg:pl-6 lg:border-l lg:border-slate-100">
                <h3 className="text-xs font-semibold text-slate-500">
                  {lang === 'es' ? 'Vocabulario clave' : 'Key expressions'}
                </h3>
                <ul className="divide-y divide-slate-100">
                  {quiz.vocabulary.map((item, idx) => (
                    <li key={idx} className="py-2.5">
                      <p className="text-sm font-semibold text-slate-900">{item.term}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{item.meaningEs}</p>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </section>

        {/* Curated Listening Examples */}
        <section id="ejemplos" className="space-y-4">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="font-display text-xl font-semibold text-slate-900">
              {lang === 'es'
                ? 'Ejemplos listos para practicar'
                : 'Ready-to-practice listening scripts'}
            </h2>
            <p className="text-xs text-slate-500">
              {lang === 'es'
                ? 'Carga un guion con un clic y genera su audio'
                : 'Load any script with one click'}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {LISTENING_PRESETS.map((preset) => {
              const previewText =
                preset.mode === 'single'
                  ? preset.text
                  : preset.dialogue?.turns.map((t) => t.text).join(' ');
              return (
                <article
                  key={preset.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <p className="text-xs text-slate-500">
                      <span className="font-mono font-medium text-slate-700">
                        {preset.audioLanguage === 'es' ? 'ES' : 'EN'}
                      </span>
                      <span aria-hidden="true"> · </span>
                      {lang === 'es' ? preset.categoryEs : preset.categoryEn}
                      <span aria-hidden="true"> · </span>
                      {preset.mode === 'dialogue'
                        ? lang === 'es'
                          ? 'Diálogo'
                          : 'Dialogue'
                        : lang === 'es'
                        ? 'Narración'
                        : 'Monologue'}
                    </p>
                    <h3 className="text-sm font-semibold text-slate-900 leading-snug">
                      {preset.title}
                    </h3>
                    <p className="text-xs text-slate-600 line-clamp-3 leading-relaxed">
                      {previewText}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700 transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>
                      {lang === 'es' ? 'Cargar en el estudio' : 'Load into studio'}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </article>
              );
            })}
          </div>
        </section>

        {/* Saved Audio History */}
        <section id="historial" className="space-y-4">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="font-display text-xl font-semibold text-slate-900">
              {lang === 'es' ? 'Audios recientes' : 'Recent listening clips'}
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {savedClips.length} {lang === 'es' ? 'guardados' : 'saved'}
            </span>
          </div>

          {savedClips.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-500">
              {lang === 'es'
                ? 'Tus audios generados se guardarán aquí en este navegador para repetirlos cuando quieras.'
                : 'Your generated clips will appear here in local storage for quick replay.'}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
              {savedClips.map((clip) => (
                <div
                  key={clip.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-sm font-semibold text-slate-900 truncate">
                      {clip.title}
                    </h3>
                    <p className="text-xs text-slate-500">
                      <span className="font-mono font-medium text-slate-700">
                        {clip.audioLanguage === 'es' ? 'ES' : 'EN'}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono tabular-nums">
                        {formatDuration(clip.durationSec)}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span>{clip.voiceLabel}</span>
                      <span aria-hidden="true"> · </span>
                      <span>
                        {ALL_ACCENT_OPTIONS.find((a) => a.id === clip.accent)?.label ||
                          clip.accent}
                      </span>
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleLoadSavedClip(clip)}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      {lang === 'es' ? 'Cargar audio' : 'Load audio'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSavedClip(clip.id)}
                      aria-label={lang === 'es' ? 'Eliminar audio' : 'Delete clip'}
                      className="p-2 text-slate-400 hover:text-red-600 transition-colors shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-[1240px] mx-auto px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>EchoLab Studio</span>
          <span>
            {lang === 'es'
              ? 'Audio WAV 24 kHz generado bajo demanda para listening e historias'
              : 'On-demand 24 kHz WAV audio for listening practice and storytelling'}
          </span>
        </div>
      </footer>
    </div>
  );
}
