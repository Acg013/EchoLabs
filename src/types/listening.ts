export type VoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export type AudioLanguage = 'en' | 'es';

export type AccentOption =
  | 'american'
  | 'british'
  | 'australian'
  | 'international'
  | 'latino'
  | 'mexico'
  | 'spain'
  | 'argentina';

export type StylePreset =
  | 'conversational'
  | 'podcast'
  | 'exam'
  | 'news'
  | 'tiktok'
  | 'storytelling'
  | 'custom';

export type ScriptMode = 'single' | 'dialogue';

export type CefrLevel = 'A2' | 'B1' | 'B2' | 'C1';

export type UiLang = 'es' | 'en';

export interface DialogueTurn {
  id: string;
  speaker: 'A' | 'B';
  text: string;
}

export interface VoiceProfile {
  id: VoiceName;
  label: string;
  toneEs: string;
  toneEn: string;
}

export interface ComprehensionQuestion {
  question: string;
  options: string[];
  correctIndex: number;
}

export interface VocabularyItem {
  term: string;
  meaningEs: string;
}

export interface ComprehensionQuiz {
  questions: ComprehensionQuestion[];
  vocabulary: VocabularyItem[];
}

export interface ListeningPreset {
  id: string;
  title: string;
  categoryEs: string;
  categoryEn: string;
  audioLanguage: AudioLanguage;
  level: CefrLevel;
  mode: ScriptMode;
  accent: AccentOption;
  stylePreset: StylePreset;
  voice: VoiceName;
  text?: string;
  dialogue?: {
    speakerAName: string;
    speakerBName: string;
    voiceA: VoiceName;
    voiceB: VoiceName;
    turns: Array<{ speaker: 'A' | 'B'; text: string }>;
  };
}

export interface SavedClipMeta {
  id: string;
  title: string;
  createdAt: number;
  audioLanguage?: AudioLanguage;
  mode: ScriptMode;
  accent: AccentOption;
  stylePreset: StylePreset;
  voiceLabel: string;
  durationSec: number;
  scriptPreview: string;
  fullText: string;
  modelUsed: string;
}
