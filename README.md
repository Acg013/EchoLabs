# EchoLab Studio

Text-to-Speech studio powered by Gemini 3.8 TTS (`gemini-3.8-flash-lite-tts` & `gemini-3.8-flash-tts`) and `gemini-4-hydrogen`.

Supports:
- **English Listening Practice** (Single speaker & 2-speaker dialogues, American / British / Australian / International accents, CEFR adaptation, comprehension quiz)
- **Spanish Narration / TikTok Storyteller** (Latino neutro, México, España, Argentina; viral hook & storytelling styles)
- **Long Scripts (up to 30,000 characters)** via chunked generation and seamless 24 kHz WAV concatenation

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Set environment variable in `.env`:
   ```env
   GEMINI_API_KEY="your_gemini_api_key"
   ```

3. Start development server (Express + Vite on port 3000):
   ```bash
   npm run dev
   ```

## API Endpoints

### `POST /api/tts`
Generates 24 kHz mono 16-bit WAV audio (`audio/wav`).

Example (Spanish TikTok narrator):
```bash
curl -X POST http://localhost:3000/api/tts \
  -H "Content-Type: application/json" \
  -d '{
    "mode": "single",
    "audioLanguage": "es",
    "text": "En diciembre de 1900, un barco descubrió algo inexplicable.",
    "voice": "Fenrir",
    "accent": "latino",
    "stylePreset": "tiktok"
  }' \
  --output story.wav
```

### `POST /api/prepare-script`
Adapts scripts (`action: "naturalize"` | `"to_dialogue"` | `"comprehension"`).
