import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// speechMetadata and speechConfig require v1beta (SDK >= 3.0.0 defaults to v1).
const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const VALID_VOICES = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'] as const;
type VoiceName = (typeof VALID_VOICES)[number];

type AudioLanguage = 'en' | 'es';
type AccentOption =
  | 'american'
  | 'british'
  | 'australian'
  | 'international'
  | 'latino'
  | 'mexico'
  | 'spain'
  | 'argentina';
type StylePreset =
  | 'conversational'
  | 'podcast'
  | 'exam'
  | 'news'
  | 'tiktok'
  | 'storytelling'
  | 'custom';

function isValidVoice(value: unknown): value is VoiceName {
  return typeof value === 'string' && (VALID_VOICES as readonly string[]).includes(value);
}

function buildStyleDescription(
  audioLanguage: AudioLanguage,
  accent: AccentOption,
  stylePreset: StylePreset,
  customStyle?: string
): string {
  const accentMap: Record<AccentOption, string> = {
    american: 'Natural General American English accent',
    british: 'Natural modern British RP English accent',
    australian: 'Natural Australian English accent',
    international: 'Clear, neutral international English accent',
    latino: 'Natural neutral Latin American Spanish accent (spoken in Spanish)',
    mexico: 'Natural Mexican Spanish accent (spoken in Spanish)',
    spain: 'Natural Castilian Spanish from Spain accent (spoken in Spanish)',
    argentina: 'Natural Rioplatense Argentine Spanish accent (spoken in Spanish)',
  };

  const styleMap: Record<Exclude<StylePreset, 'custom'>, string> = {
    conversational:
      'Warm, relaxed, everyday conversational delivery with natural rhythm, smooth phrasing, and authentic breathing pauses.',
    podcast:
      'Engaging, natural podcast host delivery with expressive intonation, warmth, and clear storytelling pace.',
    exam:
      'Clear, balanced, well-articulated listening comprehension delivery—natural human cadence without sounding robotic.',
    news:
      'Crisp, poised broadcast radio delivery with steady pacing and clear sentence transitions.',
    tiktok:
      'Captivating viral TikTok and short-form video storyteller voice. Punchy opening hook, dynamic energetic cadence, vivid emotional emphasis, brief dramatic pauses before key reveals, and crisp articulation that hooks listeners immediately.',
    storytelling:
      'Immersive, atmospheric audiobook and mystery narrator delivery with rich vocal depth, measured tension, and expressive phrasing.',
  };

  const defaultAccent = audioLanguage === 'es' ? accentMap.latino : accentMap.american;
  const accentPrefix = accentMap[accent] ?? defaultAccent;
  if (stylePreset === 'custom' && customStyle && customStyle.trim().length > 0) {
    return `${accentPrefix}. ${customStyle.trim()}`;
  }

  const styleDesc =
    stylePreset !== 'custom' ? styleMap[stylePreset] : styleMap.conversational;
  return `${accentPrefix}. ${styleDesc}`;
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const status =
        typeof err === 'object' && err !== null && 'status' in err
          ? Number((err as { status?: unknown }).status)
          : 0;
      const retryable = status === 429 || status >= 500 || status === 0;
      if (!retryable || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

function formatApiError(err: unknown): { status: number; message: string } {
  if (typeof err === 'object' && err !== null) {
    const anyErr = err as { status?: number; message?: string };
    const status = typeof anyErr.status === 'number' ? anyErr.status : 500;
    const rawMsg = anyErr.message || 'Unexpected error calling Gemini API';

    if (status === 403 || rawMsg.includes('PERMISSION_DENIED') || rawMsg.includes('API_KEY_INVALID')) {
      return {
        status: 403,
        message: 'API key inválida o sin permisos. Verifica GEMINI_API_KEY en Settings > Secrets.',
      };
    }
    if (status === 429 || rawMsg.includes('RESOURCE_EXHAUSTED')) {
      return {
        status: 429,
        message: 'Límite de cuota temporal alcanzado. Intenta de nuevo en unos segundos.',
      };
    }
    return { status: status >= 400 && status < 600 ? status : 500, message: rawMsg };
  }
  return { status: 500, message: 'Unexpected server error' };
}

interface DialogueTurnInput {
  speaker: 'A' | 'B';
  text: string;
}

interface TtsRequestBody {
  mode?: 'single' | 'dialogue';
  audioLanguage?: AudioLanguage;
  text?: string;
  voice?: string;
  accent?: AccentOption;
  stylePreset?: StylePreset;
  customStyle?: string;
  dialogue?: {
    speakerAName?: string;
    speakerBName?: string;
    voiceA?: string;
    voiceB?: string;
    styleA?: string;
    styleB?: string;
    turns?: DialogueTurnInput[];
  };
}

const MAX_TTS_CHARS = 30000;
const CHUNK_TARGET_CHARS = 3200;

function splitLongParagraph(paragraph: string, maxChars: number): string[] {
  if (paragraph.length <= maxChars) return [paragraph];
  const sentences = paragraph.split(/(?<=[.!?])\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      const words = sentence.split(/\s+/);
      let wordChunk = '';
      for (const word of words) {
        if (wordChunk.length + word.length + 1 > maxChars && wordChunk) {
          chunks.push(wordChunk.trim());
          wordChunk = word;
        } else {
          wordChunk = wordChunk ? `${wordChunk} ${word}` : word;
        }
      }
      if (wordChunk) chunks.push(wordChunk.trim());
      continue;
    }

    if (current.length + sentence.length + 1 > maxChars && current) {
      chunks.push(current.trim());
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }

  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

function splitTextIntoChunks(text: string, maxChars = CHUNK_TARGET_CHARS): string[] {
  const normalized = text.trim();
  if (normalized.length <= maxChars) return [normalized];

  const paragraphs = normalized.split(/\n{2,}/);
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
      chunks.push(...splitLongParagraph(para, maxChars));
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

function splitDialogueTurns(
  turns: DialogueTurnInput[],
  maxChars = CHUNK_TARGET_CHARS
): DialogueTurnInput[][] {
  const batches: DialogueTurnInput[][] = [];
  let currentBatch: DialogueTurnInput[] = [];
  let currentChars = 0;

  for (const turn of turns) {
    const turnLen = turn.text.length;
    if (currentBatch.length > 0 && currentChars + turnLen > maxChars) {
      batches.push(currentBatch);
      currentBatch = [turn];
      currentChars = turnLen;
    } else {
      currentBatch.push(turn);
      currentChars += turnLen;
    }
  }

  if (currentBatch.length > 0) batches.push(currentBatch);
  return batches;
}

function extractWavChunks(wavBuffer: Buffer): {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  pcmData: Buffer;
} {
  let sampleRate = 24000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let pcmData = wavBuffer.subarray(44);

  if (
    wavBuffer.length >= 44 &&
    wavBuffer.toString('ascii', 0, 4) === 'RIFF' &&
    wavBuffer.toString('ascii', 8, 12) === 'WAVE'
  ) {
    let offset = 12;
    while (offset + 8 <= wavBuffer.length) {
      const chunkId = wavBuffer.toString('ascii', offset, offset + 4);
      const chunkSize = wavBuffer.readUInt32LE(offset + 4);
      const dataStart = offset + 8;
      const dataEnd = Math.min(wavBuffer.length, dataStart + chunkSize);

      if (chunkId === 'fmt ' && chunkSize >= 16 && dataEnd - dataStart >= 16) {
        numChannels = wavBuffer.readUInt16LE(dataStart + 2);
        sampleRate = wavBuffer.readUInt32LE(dataStart + 4);
        bitsPerSample = wavBuffer.readUInt16LE(dataStart + 14);
      } else if (chunkId === 'data') {
        pcmData = wavBuffer.subarray(dataStart, dataEnd);
        break;
      }

      offset = dataStart + chunkSize + (chunkSize % 2);
    }
  }

  return { sampleRate, numChannels, bitsPerSample, pcmData };
}

function concatenateWavBuffers(buffers: Buffer[]): Buffer {
  if (buffers.length === 1) return buffers[0];

  const first = extractWavChunks(buffers[0]);
  const bytesPerSample = Math.max(1, Math.floor(first.bitsPerSample / 8));
  const pauseSamples = Math.floor(first.sampleRate * 0.22);
  const pauseGap = Buffer.alloc(pauseSamples * first.numChannels * bytesPerSample);

  const pcmParts: Buffer[] = [first.pcmData];
  for (let i = 1; i < buffers.length; i++) {
    pcmParts.push(pauseGap);
    pcmParts.push(extractWavChunks(buffers[i]).pcmData);
  }

  const totalPcmBytes = pcmParts.reduce((sum, part) => sum + part.length, 0);
  const header = Buffer.alloc(44);
  const byteRate = first.sampleRate * first.numChannels * bytesPerSample;
  const blockAlign = first.numChannels * bytesPerSample;

  header.write('RIFF', 0, 4, 'ascii');
  header.writeUInt32LE(36 + totalPcmBytes, 4);
  header.write('WAVE', 8, 4, 'ascii');
  header.write('fmt ', 12, 4, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(first.numChannels, 22);
  header.writeUInt32LE(first.sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(first.bitsPerSample, 34);
  header.write('data', 36, 4, 'ascii');
  header.writeUInt32LE(totalPcmBytes, 40);

  return Buffer.concat([header, ...pcmParts]);
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function runner() {
    while (nextIdx < items.length) {
      const current = nextIdx++;
      results[current] = await worker(items[current], current);
    }
  }

  const pool = Array.from({ length: Math.min(concurrency, items.length) }, () => runner());
  await Promise.all(pool);
  return results;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post('/api/tts', async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY no está configurada en el servidor.',
      });
      return;
    }

    const body = (req.body || {}) as TtsRequestBody;
    const mode = body.mode === 'dialogue' ? 'dialogue' : 'single';
    const audioLanguage: AudioLanguage = body.audioLanguage === 'es' ? 'es' : 'en';
    const accent: AccentOption =
      body.accent ?? (audioLanguage === 'es' ? 'latino' : 'american');
    const stylePreset: StylePreset = body.stylePreset ?? 'conversational';

    try {
      if (mode === 'dialogue') {
        const dlg = body.dialogue;
        const speakerAName = (dlg?.speakerAName || 'Emma').trim() || 'Emma';
        let speakerBName = (dlg?.speakerBName || 'Liam').trim() || 'Liam';
        if (speakerBName.toLowerCase() === speakerAName.toLowerCase()) {
          speakerBName = `${speakerBName} 2`;
        }
        const voiceA: VoiceName = isValidVoice(dlg?.voiceA) ? dlg!.voiceA : 'Kore';
        const voiceB: VoiceName = isValidVoice(dlg?.voiceB) ? dlg!.voiceB : 'Puck';
        const turns = Array.isArray(dlg?.turns)
          ? dlg!.turns.filter((t) => t && typeof t.text === 'string' && t.text.trim().length > 0)
          : [];

        if (turns.length === 0) {
          res.status(400).json({ error: 'Agrega al menos una línea de diálogo.' });
          return;
        }

        const totalChars = turns.reduce((sum, t) => sum + t.text.length, 0);
        if (totalChars > MAX_TTS_CHARS) {
          res.status(400).json({
            error: `El diálogo supera el máximo de ${MAX_TTS_CHARS.toLocaleString()} caracteres.`,
          });
          return;
        }

        const baseStyleA = buildStyleDescription(audioLanguage, accent, stylePreset, dlg?.styleA);
        const baseStyleB = buildStyleDescription(audioLanguage, accent, stylePreset, dlg?.styleB);
        const model = 'gemini-3.8-flash-tts';
        const turnBatches = splitDialogueTurns(turns, CHUNK_TARGET_CHARS);

        const wavBuffers = await runWithConcurrency(turnBatches, 2, async (batch) => {
          const parts = batch.map((turn) => {
            const isA = turn.speaker === 'A';
            const speakerLabel = isA ? speakerAName : speakerBName;
            const cleanLine = turn.text.trim();
            const lineWithSpeaker = cleanLine.startsWith(`${speakerLabel}:`)
              ? cleanLine
              : `${speakerLabel}: ${cleanLine}`;

            return {
              text: lineWithSpeaker,
              speechMetadata: {
                speaker: speakerLabel,
                style: isA ? baseStyleA : baseStyleB,
              },
            };
          });

          const response = await withRetry(() =>
            ttsAi.models.generateContent({
              model,
              contents: [
                {
                  role: 'user',
                  parts,
                },
              ],
              config: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  multiSpeakerVoiceConfig: {
                    speakerVoiceConfigs: [
                      {
                        speaker: speakerAName,
                        voiceConfig: {
                          prebuiltVoiceConfig: { voiceName: voiceA },
                        },
                      },
                      {
                        speaker: speakerBName,
                        voiceConfig: {
                          prebuiltVoiceConfig: { voiceName: voiceB },
                        },
                      },
                    ],
                  },
                },
              },
            })
          );

          const base64Audio =
            response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
          if (!base64Audio) {
            throw new Error('El modelo no devolvió datos de audio en uno de los segmentos.');
          }
          return Buffer.from(base64Audio, 'base64');
        });

        const finalWav = concatenateWavBuffers(wavBuffers);
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('X-Model-Used', model);
        res.setHeader('X-Chunk-Count', String(turnBatches.length));
        res.send(finalWav);
        return;
      }

      // Single-speaker mode
      const rawText = typeof body.text === 'string' ? body.text.trim() : '';
      if (!rawText) {
        res.status(400).json({ error: 'Escribe o pega el texto para convertir a audio.' });
        return;
      }
      if (rawText.length > MAX_TTS_CHARS) {
        res.status(400).json({
          error: `El texto supera el máximo de ${MAX_TTS_CHARS.toLocaleString()} caracteres.`,
        });
        return;
      }

      const voice: VoiceName = isValidVoice(body.voice) ? body.voice : 'Kore';
      const styleDescription = buildStyleDescription(
        audioLanguage,
        accent,
        stylePreset,
        body.customStyle
      );
      const hasExpressiveTags = /<(breath|laugh|gasp)>|\|[^|]+\|/.test(rawText);
      const needsFlagshipExpressive =
        stylePreset === 'custom' ||
        stylePreset === 'tiktok' ||
        stylePreset === 'storytelling' ||
        hasExpressiveTags;
      const model = needsFlagshipExpressive
        ? 'gemini-3.8-flash-tts'
        : 'gemini-3.8-flash-lite-tts';

      const textChunks = splitTextIntoChunks(rawText, CHUNK_TARGET_CHARS);

      const wavBuffers = await runWithConcurrency(textChunks, 2, async (chunkText) => {
        const response = await withRetry(() =>
          ttsAi.models.generateContent({
            model,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: chunkText,
                    speechMetadata: {
                      style: styleDescription,
                    },
                  },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: voice },
                },
              },
            },
          })
        );

        const base64Audio =
          response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (!base64Audio) {
          throw new Error('El modelo no devolvió audio para uno de los fragmentos del texto.');
        }
        return Buffer.from(base64Audio, 'base64');
      });

      const finalWav = concatenateWavBuffers(wavBuffers);
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('X-Model-Used', model);
      res.setHeader('X-Chunk-Count', String(textChunks.length));
      res.send(finalWav);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/prepare-script', async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY no está configurada en el servidor.',
      });
      return;
    }

    const {
      text,
      action,
      audioLanguage = 'en',
      targetLevel = 'B2',
      speakerA = 'Emma',
      speakerB = 'Liam',
    } = (req.body || {}) as {
      text?: string;
      action?: 'naturalize' | 'to_dialogue' | 'comprehension';
      audioLanguage?: AudioLanguage;
      targetLevel?: 'A2' | 'B1' | 'B2' | 'C1';
      speakerA?: string;
      speakerB?: string;
    };

    const cleanText = typeof text === 'string' ? text.trim() : '';
    if (!cleanText) {
      res.status(400).json({ error: 'Agrega un texto o tema primero.' });
      return;
    }

    try {
      if (action === 'comprehension') {
        const compPrompt =
          audioLanguage === 'es'
            ? `Crea una breve comprobación de comprensión sobre este guion en español. Proporciona 3 preguntas de opción múltiple en español (cada una con 3 opciones y el índice correcto 0-2) y 4 expresiones clave con su explicación breve en español.\n\nGuion:\n${cleanText}`
            : `Create a short listening comprehension check based on this English script. Provide 3 multiple-choice questions in English (each with 3 options and the correct index 0-2) and 4 key vocabulary expressions with concise Spanish meanings.\n\nScript:\n${cleanText}`;

        const response = await withRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: compPrompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  questions: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        question: { type: Type.STRING },
                        options: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        correctIndex: { type: Type.INTEGER },
                      },
                      required: ['question', 'options', 'correctIndex'],
                    },
                  },
                  vocabulary: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        term: { type: Type.STRING },
                        meaningEs: { type: Type.STRING },
                      },
                      required: ['term', 'meaningEs'],
                    },
                  },
                },
                required: ['questions', 'vocabulary'],
              },
            },
          })
        );

        const parsed = JSON.parse((response.text ?? '{}').trim());
        res.json(parsed);
        return;
      }

      if (action === 'to_dialogue') {
        const dialoguePrompt =
          audioLanguage === 'es'
            ? `Convierte o expande el siguiente texto o tema en un diálogo natural en español hablado entre "${speakerA}" y "${speakerB}" para narración o audio entretenido. Usa frases ágiles, naturales y expresivas. Devuelve entre 6 y 10 intervenciones breves.`
            : `Convert or expand the following text/topic into a natural, authentic spoken English dialogue between "${speakerA}" and "${speakerB}" at CEFR level ${targetLevel} for a listening practice exercise. If the input is in Spanish or another language, translate and adapt it naturally into English. Use natural spoken phrasing, contractions, and occasional realistic discourse markers (like "you know", "actually", "oh really?"). Return 6 to 10 concise turns.`;

        const response = await withRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: dialoguePrompt,
            config: {
              systemInstruction: `Source input:\n${cleanText}`,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  turns: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        speaker: { type: Type.STRING, description: 'Either "A" or "B"' },
                        text: { type: Type.STRING },
                      },
                      required: ['speaker', 'text'],
                    },
                  },
                },
                required: ['title', 'turns'],
              },
            },
          })
        );

        const parsed = JSON.parse((response.text ?? '{}').trim());
        res.json(parsed);
        return;
      }

      const naturalizePrompt =
        audioLanguage === 'es'
          ? `Adapta el siguiente texto o idea en un guion natural en español ideal para un narrador de historias estilo TikTok o Reels. Empieza con un gancho inicial atrapante en la primera frase, usa oraciones breves y rítmicas, puntuación clara para pausas dramáticas naturales y un lenguaje cercano y envolvente (sin emojis ni hashtags). Devuelve ÚNICAMENTE el texto del guion listo para narrar.`
          : `Adapt the following input into natural, idiomatic spoken English suitable for an English listening exercise at CEFR level ${targetLevel}. If the input is in Spanish or another language, translate it into natural spoken English. If it is already in English, polish stiff academic phrasing into smooth spoken cadence with natural contractions and clear punctuation for pacing. Output ONLY the final English script text, nothing else.`;

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: naturalizePrompt,
          config: {
            systemInstruction: `Input text:\n${cleanText}`,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        })
      );

      res.json({ script: (response.text ?? '').trim() });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
