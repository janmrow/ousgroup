// AAC-LC 256 kb/s encoding and bounded album-wide gain correction. FFmpeg is
// required only for album preparation; the importer and this CLI use the same
// policy and checks as tools/verify-audio.mjs.
import { existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  AUDIO_SPEC,
  encodingArgs,
  formatGainDb,
  formatTruePeakDb,
  isTruePeakMeasurement,
  pad2,
  sourceSummary,
  validateLosslessSource,
} from './audio-policy.mjs';
import { loadSourceAlbum } from './catalog.mjs';
import {
  audioToolVersions,
  inspectEncodedAudio,
  measureDecodedTruePeak,
  probeAudio,
  runAudioTool,
} from './verify-audio.mjs';

export function gainSearchPlan(maxSourceTruePeakDb) {
  if (
    maxSourceTruePeakDb !== null &&
    (typeof maxSourceTruePeakDb !== 'number' || !Number.isFinite(maxSourceTruePeakDb))
  ) {
    throw new Error(`Invalid source true-peak measurement: ${String(maxSourceTruePeakDb)}`);
  }
  const peakDb = maxSourceTruePeakDb === null ? -Infinity : maxSourceTruePeakDb;
  const step = AUDIO_SPEC.gainStepDb;
  const maxSteps = Math.round(AUDIO_SPEC.maxGainReductionDb / step);
  const needed = Math.max(0, peakDb - AUDIO_SPEC.maxTruePeakDb);
  const startSteps = needed <= 0 ? 0 : Math.ceil(needed / step - 1e-9);
  if (startSteps > maxSteps) {
    return {
      error:
        `source peaks require at least ${(startSteps * step).toFixed(1)} dB reduction, ` +
        `exceeding the bounded ${AUDIO_SPEC.maxGainReductionDb} dB limit`,
      startSteps,
      maxSteps,
      candidates: [],
    };
  }
  const candidates = [];
  for (let steps = startSteps; steps <= maxSteps; steps += 1) {
    candidates.push(steps === 0 ? 0 : -steps / 10);
  }
  return { startSteps, maxSteps, candidates };
}

export function analyzeAlbumSources(album, tracks) {
  const analyzed = [];
  for (const track of tracks) {
    const label = `track ${track.number} source (${track.source})`;
    const info = probeAudio(track.sourcePath);
    const errors = validateLosslessSource(info, track.source);
    if (errors.length > 0) {
      throw new Error(`Unsupported or invalid source for ${label}: ${errors.join('; ')}`);
    }
    const truePeakDb = measureDecodedTruePeak(track.sourcePath);
    if (!isTruePeakMeasurement(truePeakDb)) {
      throw new Error(`Invalid True Peak measurement for ${label}: ${String(truePeakDb)}`);
    }
    analyzed.push({
      number: track.number,
      source: track.source,
      path: track.sourcePath,
      bytes: statSync(track.sourcePath).size,
      ...sourceSummary(info),
      truePeakDb,
    });
  }
  if (analyzed.length !== album.tracks.length) {
    throw new Error(`Expected ${album.tracks.length} source tracks, analyzed ${analyzed.length}`);
  }
  return analyzed;
}

function removeOutputs(files) {
  for (const file of files) {
    if (existsSync(file)) unlinkSync(file);
  }
}

export function encodeAlbumAudio({ album, analyzedSources, audioDir }) {
  if (analyzedSources.length !== album.tracks.length) {
    throw new Error(`Expected ${album.tracks.length} analyzed sources, got ${analyzedSources.length}`);
  }
  const sourceByNumber = new Map(analyzedSources.map((source) => [source.number, source]));
  const tracksByNumber = new Map(album.tracks.map((track) => [track.number, track]));
  for (const track of album.tracks) {
    if (!sourceByNumber.has(track.number)) {
      throw new Error(`Missing analyzed source for track ${track.number}`);
    }
  }

  const outputPaths = album.tracks.map((track) => join(audioDir, `${pad2(track.number)}.m4a`));
  for (const file of outputPaths) {
    if (existsSync(file)) throw new Error(`Refusing to overwrite existing output: ${file}`);
  }
  mkdirSync(audioDir, { recursive: true });

  for (const source of analyzedSources) {
    if (!isTruePeakMeasurement(source.truePeakDb)) {
      throw new Error(
        `Invalid analyzed source true-peak measurement for track ${pad2(source.number)}: ${String(source.truePeakDb)}`,
      );
    }
  }
  const finiteSourcePeaks = analyzedSources
    .map((source) => source.truePeakDb)
    .filter((value) => value !== null);
  const maxSourceTruePeakDb =
    finiteSourcePeaks.length === 0 ? null : Math.max(...finiteSourcePeaks);
  const plan = gainSearchPlan(maxSourceTruePeakDb);
  if (plan.error) throw new Error(plan.error);

  // Hottest source first catches a failing candidate without encoding every track.
  const encodeOrder = [...analyzedSources].sort(
    (a, b) =>
      (b.truePeakDb === null ? -Infinity : b.truePeakDb) -
      (a.truePeakDb === null ? -Infinity : a.truePeakDb),
  );
  const measurements = new Map();
  let lastFailure = null;

  for (let index = 0; index < plan.candidates.length; index += 1) {
    const gainDb = plan.candidates[index];
    measurements.clear();
    let candidateWarnings = [];
    let candidatePassed = true;
    try {
      for (const source of encodeOrder) {
        const track = tracksByNumber.get(source.number);
        const output = join(audioDir, `${pad2(track.number)}.m4a`);
        runAudioTool('ffmpeg', encodingArgs({ input: source.path, output, gainDb, album, track }));
        const inspected = inspectEncodedAudio(output, {
          album,
          track,
          sourceDuration: source.duration,
          sampleRate: source.sampleRate,
        });
        if (inspected.errors.length > 0) {
          throw new Error(
            `track ${pad2(track.number)} failed encoding verification: ${inspected.errors.join('; ')}`,
          );
        }
        measurements.set(track.number, {
          duration: inspected.duration,
          bitrate: inspected.bitrate,
          truePeakDb: inspected.truePeakDb,
          bytes: inspected.bytes,
        });
        candidateWarnings = [...new Set([...candidateWarnings, ...inspected.warnings])];
        if (!inspected.passesTruePeak) {
          candidatePassed = false;
          lastFailure = {
            gainDb,
            track: track.number,
            truePeakDb: inspected.truePeakDb,
          };
          break;
        }
      }
    } catch (error) {
      removeOutputs(outputPaths);
      throw error;
    }

    if (candidatePassed) {
      if (measurements.size !== album.tracks.length) {
        removeOutputs(outputPaths);
        throw new Error('Internal error: candidate passed without measuring every track');
      }
      return {
        gainDb,
        attempts: index + 1,
        maxSourceTruePeakDb,
        warnings: candidateWarnings,
        tracks: album.tracks.map((track) => ({
          number: track.number,
          ...measurements.get(track.number),
        })),
      };
    }
    removeOutputs(outputPaths);
  }

  const detail = lastFailure
    ? `last candidate ${formatGainDb(lastFailure.gainDb)} dB failed on track ${pad2(lastFailure.track)} at ${lastFailure.truePeakDb.toFixed(3)} dBTP`
    : 'no candidate gain was tested';
  throw new Error(
    `No uniform gain reduction within 0..${AUDIO_SPEC.maxGainReductionDb} dB kept decoded AAC True Peak at or below ${AUDIO_SPEC.maxTruePeakDb} dBTP (${detail}); inspect the lossless sources or treat a standard change as a separate decision`,
  );
}

function main() {
  const [sourceArg, outputArg] = process.argv.slice(2);
  if (!sourceArg || !outputArg) {
    console.error('Usage: node tools/encode-audio.mjs <source-album-dir> <output-album-dir>');
    process.exit(1);
  }
  const loaded = loadSourceAlbum(sourceArg);
  const outputRoot = resolve(outputArg);
  if (outputRoot === loaded.sourceRoot || outputRoot.startsWith(`${loaded.sourceRoot}/`)) {
    throw new Error('Output directory must not be inside the source album directory');
  }
  audioToolVersions();
  const analyzed = analyzeAlbumSources(loaded.manifest, loaded.tracks);
  const result = encodeAlbumAudio({
    album: loaded.manifest,
    analyzedSources: analyzed,
    audioDir: join(outputRoot, 'audio'),
  });
  for (const track of result.tracks) {
    const trackMeta = loaded.manifest.tracks.find((entry) => entry.number === track.number);
    console.log(
      `${pad2(track.number)} ${trackMeta.title}: ${track.bytes} B, ` +
        `${Math.round(track.bitrate / 1000)} kb/s, ${track.duration.toFixed(6)} s, ` +
        `true peak ${formatTruePeakDb(track.truePeakDb)}`,
    );
  }
  for (const warning of result.warnings) console.warn(`WARNING: ${warning}`);
  console.log(
    `Encoded ${result.tracks.length} AAC-LC 256 kb/s track(s), uniform gain ${formatGainDb(result.gainDb)} dB, ` +
      `search attempts ${result.attempts}, ceiling ${AUDIO_SPEC.maxTruePeakDb} dBTP.`,
  );
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    main();
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  }
}
