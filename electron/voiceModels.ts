// electron/voiceModels.ts — downloading/managing the real Vosk model used
// for Voice Commands. Only the Small model: it's plenty for a short
// list of phrases, and bigger ones cost much more memory.
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import yauzl from 'yauzl';
import { downloadFile } from './download';

const MODEL_URL = 'https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip';
const MODEL_DIR_NAME = 'vosk-model-small-en-us-0.15';

function modelsRoot(): string {
  return path.join(app.getPath('userData'), 'voice-models');
}

export function modelDir(): string {
  return path.join(modelsRoot(), MODEL_DIR_NAME);
}

// A Vosk model directory always contains a real "conf" subfolder with its
// pipeline config — checking for that (not just "the folder exists") avoids
// a half-extracted/interrupted download being mistaken for a ready model.
export function isModelReady(): boolean {
  return fs.existsSync(path.join(modelDir(), 'conf'));
}

// Extracts a downloaded model zip into destRoot — Vosk's own
// zip already contains one top-level folder matching MODEL_DIR_NAME,
// confirmed directly against a real downloaded file before this was
// written, so no renaming/restructuring is needed, just a plain extract.
function extractZip(zipPath: string, destRoot: string): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) return reject(err || new Error('Failed to open model archive'));
      zipfile.readEntry();
      zipfile.on('entry', (entry) => {
        const outPath = path.join(destRoot, entry.fileName);
        if (/\/$/.test(entry.fileName)) {
          fs.mkdirSync(outPath, { recursive: true });
          zipfile.readEntry();
          return;
        }
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        zipfile.openReadStream(entry, (err2, readStream) => {
          if (err2 || !readStream) return reject(err2 || new Error('Failed to read archive entry'));
          const out = fs.createWriteStream(outPath);
          readStream.on('error', reject);
          readStream.pipe(out);
          out.on('finish', () => zipfile.readEntry());
          out.on('error', reject);
        });
      });
      zipfile.on('end', () => resolve());
      zipfile.on('error', reject);
    });
  });
}

/** Live Captions was removed; take back the space its models used (up to 520 MB). */
export function removeOldCaptionModels(): void {
  const dir = path.join(app.getPath('userData'), 'whisper-models');
  try {
    for (const f of ['ggml-base.en-q5_1.bin', 'ggml-small.en.bin']) fs.rmSync(path.join(dir, f), { force: true });
    fs.rmdirSync(dir);
  } catch { /* already gone, or something else is in there */ }
}

let running: Promise<void> | null = null;

export function downloadModel(onProgress: (pct: number) => void): Promise<void> {
  running ??= install(onProgress).finally(() => { running = null; });
  return running;
}

async function install(onProgress: (pct: number) => void): Promise<void> {
  fs.mkdirSync(modelsRoot(), { recursive: true });
  const zipPath = path.join(modelsRoot(), `${MODEL_DIR_NAME}.zip`);
  const unpackDir = path.join(modelsRoot(), `${MODEL_DIR_NAME}.unpacking`);
  try {
    // Download is 0-90% of the reported progress, extraction the last 10% —
    // extraction has no good native progress signal, this just avoids the
    // progress bar looking stuck at 100% during extraction.
    await downloadFile(MODEL_URL, zipPath, (pct) => onProgress(Math.round(pct * 0.9)));
    onProgress(92);
    // Unpacked to one side and moved into place when complete, so quitting
    // part-way can't leave half a model that looks ready.
    fs.rmSync(unpackDir, { recursive: true, force: true });
    await extractZip(zipPath, unpackDir);
    fs.rmSync(modelDir(), { recursive: true, force: true });
    fs.renameSync(path.join(unpackDir, MODEL_DIR_NAME), modelDir());
    onProgress(100);
  } finally {
    fs.rm(zipPath, { force: true }, () => {});
    fs.rm(unpackDir, { recursive: true, force: true }, () => {});
  }
}
