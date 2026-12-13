import { SavedClipMeta } from '../types/listening';

const DB_NAME = 'echolab_listening_db';
const STORE_NAME = 'clips';
const META_STORAGE_KEY = 'echolab_saved_clips_v1';
const MAX_SAVED_CLIPS = 12;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function loadSavedClipsMeta(): SavedClipMeta[] {
  try {
    const raw = localStorage.getItem(META_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveClipWithAudio(
  meta: SavedClipMeta,
  audioBlob: Blob
): Promise<SavedClipMeta[]> {
  const existing = loadSavedClipsMeta().filter((item) => item.id !== meta.id);
  const updated = [meta, ...existing].slice(0, MAX_SAVED_CLIPS);
  const removed = [meta, ...existing].slice(MAX_SAVED_CLIPS);

  try {
    localStorage.setItem(META_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota issues for metadata
  }

  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(audioBlob, meta.id);
      for (const old of removed) {
        store.delete(old.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Fallback gracefully if IndexedDB is blocked
  }

  return updated;
}

export async function loadClipAudioBlob(id: string): Promise<Blob | null> {
  try {
    const db = await openDb();
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => resolve((req.result as Blob) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return blob;
  } catch {
    return null;
  }
}

export async function deleteSavedClip(id: string): Promise<SavedClipMeta[]> {
  const updated = loadSavedClipsMeta().filter((item) => item.id !== id);
  try {
    localStorage.setItem(META_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore
  }

  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }

  return updated;
}

export function base64ToWavBlob(base64: string, mimeType = 'audio/wav'): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function parseWavBuffer(buffer: ArrayBuffer): {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  dataOffset: number;
  dataLength: number;
} | null {
  if (buffer.byteLength < 44) return null;
  const view = new DataView(buffer);
  if (readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'WAVE') {
    return null;
  }

  let sampleRate = 24000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let dataOffset = 44;
  let dataLength = buffer.byteLength - 44;

  let offset = 12;
  while (offset + 8 <= buffer.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = Math.min(buffer.byteLength, start + chunkSize);

    if (chunkId === 'fmt ' && chunkSize >= 16 && end - start >= 16) {
      numChannels = view.getUint16(start + 2, true);
      sampleRate = view.getUint32(start + 4, true);
      bitsPerSample = view.getUint16(start + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = start;
      dataLength = end - start;
      break;
    }

    offset = start + chunkSize + (chunkSize % 2);
  }

  return { sampleRate, numChannels, bitsPerSample, dataOffset, dataLength };
}

export async function concatenateWavBlobs(blobs: Blob[]): Promise<Blob> {
  if (blobs.length === 1) return blobs[0];
  const buffers = await Promise.all(blobs.map((b) => b.arrayBuffer()));
  const parsed = buffers.map((buf) => ({ buf, info: parseWavBuffer(buf) }));

  const firstInfo = parsed[0].info ?? {
    sampleRate: 24000,
    numChannels: 1,
    bitsPerSample: 16,
    dataOffset: 44,
    dataLength: buffers[0].byteLength - 44,
  };

  const bytesPerSample = Math.max(1, Math.floor(firstInfo.bitsPerSample / 8));
  const pauseSamples = Math.floor(firstInfo.sampleRate * 0.2);
  const pauseByteLen = pauseSamples * firstInfo.numChannels * bytesPerSample;

  let totalPcmBytes = 0;
  const segments: Uint8Array[] = [];

  parsed.forEach(({ buf, info }, idx) => {
    if (idx > 0) {
      segments.push(new Uint8Array(pauseByteLen));
      totalPcmBytes += pauseByteLen;
    }
    const offset = info ? info.dataOffset : 44;
    const length = info ? info.dataLength : Math.max(0, buf.byteLength - 44);
    const slice = new Uint8Array(buf, offset, length);
    segments.push(slice);
    totalPcmBytes += slice.byteLength;
  });

  const outBuffer = new ArrayBuffer(44 + totalPcmBytes);
  const headerView = new DataView(outBuffer, 0, 44);
  const byteRate = firstInfo.sampleRate * firstInfo.numChannels * bytesPerSample;
  const blockAlign = firstInfo.numChannels * bytesPerSample;

  writeAscii(headerView, 0, 'RIFF');
  headerView.setUint32(4, 36 + totalPcmBytes, true);
  writeAscii(headerView, 8, 'WAVE');
  writeAscii(headerView, 12, 'fmt ');
  headerView.setUint32(16, 16, true);
  headerView.setUint16(20, 1, true);
  headerView.setUint16(22, firstInfo.numChannels, true);
  headerView.setUint32(24, firstInfo.sampleRate, true);
  headerView.setUint32(28, byteRate, true);
  headerView.setUint16(32, blockAlign, true);
  headerView.setUint16(34, firstInfo.bitsPerSample, true);
  writeAscii(headerView, 36, 'data');
  headerView.setUint32(40, totalPcmBytes, true);

  const outBytes = new Uint8Array(outBuffer);
  let cursor = 44;
  for (const seg of segments) {
    outBytes.set(seg, cursor);
    cursor += seg.byteLength;
  }

  return new Blob([outBuffer], { type: 'audio/wav' });
}

export async function extractWaveformPeaks(
  blob: Blob,
  barCount = 64
): Promise<{ peaks: number[]; durationSec: number }> {
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const wavInfo = parseWavBuffer(arrayBuffer);

    if (wavInfo && wavInfo.bitsPerSample === 16 && wavInfo.dataLength > 0) {
      const view = new DataView(arrayBuffer, wavInfo.dataOffset, wavInfo.dataLength);
      const totalSamples = Math.floor(wavInfo.dataLength / 2);
      const samplesPerBar = Math.max(1, Math.floor(totalSamples / barCount));
      const sampleStep = Math.max(1, Math.floor(samplesPerBar / 64));
      const peaks: number[] = [];

      for (let i = 0; i < barCount; i++) {
        const startSample = i * samplesPerBar;
        const endSample = Math.min(totalSamples, startSample + samplesPerBar);
        let maxAmp = 0;
        for (let s = startSample; s < endSample; s += sampleStep) {
          const amp = Math.abs(view.getInt16(s * 2, true)) / 32768;
          if (amp > maxAmp) maxAmp = amp;
        }
        peaks.push(maxAmp);
      }

      const globalMax = Math.max(...peaks, 0.01);
      const normalized = peaks.map((p) => Math.max(0.12, p / globalMax));
      const byteRate =
        wavInfo.sampleRate * wavInfo.numChannels * (wavInfo.bitsPerSample / 8);
      const durationSec = byteRate > 0 ? wavInfo.dataLength / byteRate : 0;
      return { peaks: normalized, durationSec };
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    const channelData = decoded.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channelData.length / barCount));
    const peaks: number[] = [];

    for (let i = 0; i < barCount; i++) {
      const start = i * blockSize;
      const end = Math.min(channelData.length, start + blockSize);
      let maxAmp = 0;
      for (let j = start; j < end; j++) {
        const val = Math.abs(channelData[j]);
        if (val > maxAmp) maxAmp = val;
      }
      peaks.push(maxAmp);
    }

    const globalMax = Math.max(...peaks, 0.01);
    const normalized = peaks.map((p) => Math.max(0.12, p / globalMax));
    const durationSec = decoded.duration;
    await ctx.close();
    return { peaks: normalized, durationSec };
  } catch {
    const fallback = Array.from({ length: barCount }, (_, i) =>
      0.28 + Math.abs(Math.sin(i * 0.45)) * 0.6
    );
    return { peaks: fallback, durationSec: 0 };
  }
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
