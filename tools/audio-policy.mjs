// Canonical audio policy shared by the encoder, verifier, importer and catalog
// validator. Pure constants and checks only: no FFmpeg/ffprobe invocation and no
// filesystem access, so npm test never depends on FFmpeg.
export const AUDIO_SPEC = Object.freeze({
  version: 1,
  codec: 'aac',
  profile: 'LC',
  encoderProfile: 'aac_low',
  codecTag: 'mp4a',
  container: 'mp4',
  majorBrand: 'M4A',
  sampleRates: Object.freeze([44100, 48000]),
  channels: 2,
  targetBitrate: 256000,
  maxMeasuredBitrate: 280000,
  lowBitrateWarningThreshold: 240000,
  durationTolerance: 0.001,
  maxTruePeakDb: -1.0,
  gainStepDb: 0.1,
  maxGainReductionDb: 12.0,
});

export const LOSSLESS_SOURCE_CODECS = Object.freeze({
  wav: Object.freeze(['pcm_s16le', 'pcm_s24le', 'pcm_s32le']),
  flac: Object.freeze(['flac']),
});

export const SOURCE_ARTWORK_CODECS = Object.freeze(['png', 'mjpeg', 'webp']);

export function trackTitle(track) {
  return `${track.title}${track.bonus ? ' (Bonus Track)' : ''}`;
}

export function pad2(number) {
  return String(number).padStart(2, '0');
}

export function expectedTags(album, track) {
  return {
    artist: album.artist,
    album: album.title,
    track: `${track.number}/${album.tracks.length}`,
    title: trackTitle(track),
  };
}

export function formatGainDb(gainDb) {
  if (!Number.isFinite(gainDb)) throw new Error('Gain must be a finite number');
  const value = Math.abs(gainDb) < 1e-9 ? 0 : gainDb;
  return value.toFixed(1);
}

export function validateGainDb(gainDb) {
  if (typeof gainDb !== 'number' || !Number.isFinite(gainDb)) {
    return [`gain ${String(gainDb)} is not a finite number`];
  }
  if (gainDb > 0 || gainDb < -AUDIO_SPEC.maxGainReductionDb) {
    return [
      `gain ${gainDb} dB is outside 0 to -${AUDIO_SPEC.maxGainReductionDb} dB`,
    ];
  }
  const steps = gainDb / AUDIO_SPEC.gainStepDb;
  if (Math.abs(steps - Math.round(steps)) > 1e-6) {
    return [`gain ${gainDb} dB is not on the ${AUDIO_SPEC.gainStepDb} dB grid`];
  }
  return [];
}

export function encodingArgs({ input, output, gainDb, album, track }) {
  const gainErrors = validateGainDb(gainDb);
  if (gainErrors.length > 0) throw new Error(gainErrors.join('; '));
  const tags = expectedTags(album, track);
  const metadata = Object.entries(tags).flatMap(([key, value]) => [
    '-metadata',
    `${key}=${value}`,
  ]);
  return [
    '-v', 'error', '-xerror', '-nostdin', '-n',
    '-i', input,
    '-map', '0:a:0',
    '-map_metadata', '-1',
    '-map_chapters', '-1',
    '-af', `volume=${formatGainDb(gainDb)}dB`,
    '-c:a', AUDIO_SPEC.codec,
    '-profile:a', AUDIO_SPEC.encoderProfile,
    '-b:a', `${AUDIO_SPEC.targetBitrate / 1000}k`,
    '-movflags', '+faststart',
    '-fflags', '+bitexact',
    ...metadata,
    '-f', 'ipod',
    output,
  ];
}

const TRUE_PEAK_METADATA_PREFIX = 'lavfi.r128.true_peak=';
const DECIMAL_PATTERN = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const SIGNED_DECIMAL_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function parseTruePeakSummary(lines) {
  let summary = null;
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].trim() !== 'True peak:') continue;
    const peakLine = lines[index + 1]?.trim() ?? '';
    const match = /^Peak:\s+(.+?)\s+dBFS$/.exec(peakLine);
    if (!match) {
      throw new Error(`Malformed true-peak summary: ${JSON.stringify(peakLine)}`);
    }
    if (summary !== null) throw new Error('Multiple true-peak summary measurements found');
    const raw = match[1].trim();
    if (/^-inf$/i.test(raw)) {
      summary = { silence: true, db: null };
      continue;
    }
    if (!SIGNED_DECIMAL_PATTERN.test(raw)) {
      throw new Error(`Invalid true-peak summary value: ${JSON.stringify(raw)}`);
    }
    const db = Number(raw);
    if (!Number.isFinite(db)) {
      throw new Error(`Invalid true-peak summary value: ${JSON.stringify(raw)}`);
    }
    summary = { silence: false, db };
  }
  if (summary === null) throw new Error('No true-peak summary found in FFmpeg output');
  return summary;
}

export function parseTruePeakOutput(output) {
  if (typeof output !== 'string') {
    throw new Error('No true-peak measurement found in FFmpeg output');
  }
  const lines = output.split(/\r?\n/);
  let maxLinear = 0;
  let metadataSeen = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith(TRUE_PEAK_METADATA_PREFIX)) continue;
    const raw = trimmed.slice(TRUE_PEAK_METADATA_PREFIX.length).trim();
    const linear = Number(raw);
    if (
      !DECIMAL_PATTERN.test(raw) ||
      !Number.isFinite(linear) ||
      linear < 0
    ) {
      throw new Error(`Invalid true-peak measurement: ${JSON.stringify(raw)}`);
    }
    metadataSeen = true;
    if (linear > maxLinear) maxLinear = linear;
  }
  if (!metadataSeen) throw new Error('No true-peak measurement found in FFmpeg output');

  const summary = parseTruePeakSummary(lines);
  if (summary.silence) {
    if (maxLinear > 0) {
      throw new Error(
        'Contradictory true-peak measurement: summary reports digital silence but frame peak is non-zero',
      );
    }
    // Valid measured digital silence has no finite logarithmic peak value;
    // null is the explicit JSON-safe report representation.
    return null;
  }
  const summaryLinear = 10 ** (summary.db / 20);
  if (!Number.isFinite(summaryLinear)) {
    throw new Error(`Invalid true-peak summary value: ${String(summary.db)} dBFS`);
  }
  const tolerance = Math.max(0.001, summaryLinear * 0.02);
  if (maxLinear > 0) {
    if (Math.abs(maxLinear - summaryLinear) > tolerance) {
      throw new Error(
        `Contradictory true-peak measurements: frame peak ${maxLinear} linear vs summary ${summary.db} dBFS`,
      );
    }
    const truePeakDb = 20 * Math.log10(maxLinear);
    if (!Number.isFinite(truePeakDb)) {
      throw new Error('True-peak measurement is not finite');
    }
    return truePeakDb;
  }
  // Metadata linear values are rounded to three decimals, so extremely quiet
  // material can show all-zero frames while the summary still reports a finite
  // true peak. Only accept that finite value when it is consistent with zero.
  if (summaryLinear > 0.001) {
    throw new Error(
      `Contradictory true-peak measurements: all-zero frame peaks vs summary ${summary.db} dBFS`,
    );
  }
  return summary.db;
}

export function isTruePeakMeasurement(value) {
  return value === null || (typeof value === 'number' && Number.isFinite(value));
}

export function formatTruePeakDb(truePeakDb) {
  if (truePeakDb === null) return '-inf dBTP (measured digital silence)';
  if (typeof truePeakDb !== 'number' || !Number.isFinite(truePeakDb)) {
    throw new Error(`Invalid true-peak measurement: ${String(truePeakDb)}`);
  }
  return `${truePeakDb.toFixed(3)} dBTP`;
}

export function validateMeasuredBitrate(bitrateBps) {
  if (typeof bitrateBps !== 'number' || !Number.isFinite(bitrateBps) || bitrateBps <= 0) {
    return [`measured bitrate is invalid: ${String(bitrateBps)}`];
  }
  if (bitrateBps > AUDIO_SPEC.maxMeasuredBitrate) {
    return [
      `measured bitrate ${bitrateBps} b/s exceeds the ${AUDIO_SPEC.maxMeasuredBitrate} b/s upper safeguard for the ${AUDIO_SPEC.targetBitrate} b/s encoder target`,
    ];
  }
  return [];
}

export function bitrateWarnings(bitrateBps, label = '') {
  if (
    typeof bitrateBps !== 'number' ||
    !Number.isFinite(bitrateBps) ||
    bitrateBps <= 0 ||
    bitrateBps >= AUDIO_SPEC.lowBitrateWarningThreshold
  ) {
    return [];
  }
  const prefix = label ? `${label}: ` : '';
  return [
    `${prefix}measured average bitrate ${(bitrateBps / 1000).toFixed(1)} kb/s is below the ${AUDIO_SPEC.lowBitrateWarningThreshold / 1000} kb/s diagnostic level for the ${AUDIO_SPEC.targetBitrate / 1000} kb/s encoder target; low-complexity or quiet material can legitimately encode below the target.`,
  ];
}

export function sourceWarnings(sources) {
  return sources
    .filter(
      (source) =>
        typeof source.truePeakDb === 'number' &&
        Number.isFinite(source.truePeakDb) &&
        source.truePeakDb > AUDIO_SPEC.maxTruePeakDb,
    )
    .map(
      (source) =>
        `Source master for track ${pad2(source.number)} peaks at ${source.truePeakDb.toFixed(3)} dBTP (above ${AUDIO_SPEC.maxTruePeakDb} dBTP); the uniform gain correction preserves relative loudness but does not repair clipping already present in the source master.`,
    );
}

export function validateTruePeak(truePeakDb, ceilingDb = AUDIO_SPEC.maxTruePeakDb) {
  if (typeof ceilingDb !== 'number' || !Number.isFinite(ceilingDb)) {
    return [`true peak ceiling is invalid: ${String(ceilingDb)}`];
  }
  if (!isTruePeakMeasurement(truePeakDb)) {
    return [`true peak measurement is invalid: ${String(truePeakDb)}`];
  }
  if (truePeakDb !== null && truePeakDb > ceilingDb) {
    return [`true peak ${truePeakDb} dBTP exceeds ${ceilingDb} dBTP ceiling`];
  }
  return [];
}

export function sourceExtension(filename) {
  const match = /\.([A-Za-z0-9]+)$/.exec(filename);
  return match ? match[1].toLowerCase() : '';
}

export function validateLosslessSource(info, filename) {
  const streams = info?.streams ?? [];
  const stream = streams[0] ?? {};
  const format = info?.format ?? {};
  const errors = [];
  const extension = sourceExtension(filename);
  const expectedCodecs = LOSSLESS_SOURCE_CODECS[extension];

  if (streams.length !== 1 || Number(format.nb_streams) !== 1) {
    errors.push(`expected exactly one audio stream, found ${streams.length}`);
  }
  if (stream.codec_type !== 'audio') {
    errors.push(`stream is ${JSON.stringify(stream.codec_type)}, expected "audio"`);
  }
  if (!expectedCodecs) {
    errors.push(
      `unsupported source extension .${extension || '(none)'}; use lossless WAV or FLAC masters`,
    );
  } else if (!expectedCodecs.includes(stream.codec_name)) {
    errors.push(
      `actual codec is ${JSON.stringify(stream.codec_name)}, expected ${expectedCodecs.join(' or ')} for .${extension}`,
    );
  }
  if (!format.format_name?.split(',').includes(extension === 'flac' ? 'flac' : 'wav')) {
    errors.push(
      `container is ${JSON.stringify(format.format_name)}, expected ${extension === 'flac' ? 'FLAC' : 'WAV'}`,
    );
  }
  if (Number(stream.channels) !== AUDIO_SPEC.channels) {
    errors.push(
      `channels is ${stream.channels}, expected stereo (${AUDIO_SPEC.channels}); unsupported channel configurations are rejected rather than downmixed`,
    );
  }
  const sampleRate = Number(stream.sample_rate);
  if (!AUDIO_SPEC.sampleRates.includes(sampleRate)) {
    errors.push(
      `sample rate is ${stream.sample_rate} Hz; supported rates are ${AUDIO_SPEC.sampleRates.join('/')} Hz (no resampling is performed)`,
    );
  }
  const duration = Number(format.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    errors.push(`source duration is invalid: ${String(format.duration)}`);
  }
  return errors;
}

export function sourceSummary(info) {
  const stream = info.streams?.[0] ?? {};
  const format = info.format ?? {};
  return {
    codec: stream.codec_name,
    container: format.format_name,
    sampleRate: Number(stream.sample_rate),
    channels: Number(stream.channels),
    duration: Number(format.duration),
  };
}

export function validateFileSize(fileBytes, duration) {
  if (!Number.isFinite(fileBytes) || fileBytes <= 0) {
    return [`file size is invalid: ${String(fileBytes)}`];
  }
  if (!Number.isFinite(duration) || duration <= 0) {
    return [`cannot validate file size for duration ${String(duration)}`];
  }
  // Content-dependent AAC output has no mandatory lower bitrate floor, so
  // only the upper size safeguard is enforced; structural/decoder checks catch
  // truncated containers.
  const maxBytes = Math.ceil(
    (duration * AUDIO_SPEC.maxMeasuredBitrate) / 8 * 1.25 + 65536,
  );
  if (fileBytes > maxBytes) {
    return [
      `file size ${fileBytes} B exceeds the ${maxBytes} B upper safeguard for ${duration} s at ${AUDIO_SPEC.maxMeasuredBitrate} b/s`,
    ];
  }
  return [];
}

export function validateAudioInfo(
  info,
  { track, album, sourceDuration = track.duration, sampleRate, fileBytes } = {},
) {
  const streams = info?.streams ?? [];
  const stream = streams[0] ?? {};
  const format = info?.format ?? {};
  const formatName = String(format.format_name ?? '');
  const majorBrand = String(format.tags?.major_brand ?? '').trim();
  const encodedDuration = Number(format.duration);
  const encodedBitrate = Number(stream.bit_rate ?? format.bit_rate);
  const errors = [];

  if (streams.length !== 1 || Number(format.nb_streams) !== 1) {
    errors.push(`expected exactly one stream, found ${streams.length}`);
  }
  if (stream.codec_type !== 'audio') {
    errors.push(`stream is ${JSON.stringify(stream.codec_type)}, expected "audio"`);
  }
  if (stream.codec_name !== AUDIO_SPEC.codec) {
    errors.push(`codec is ${JSON.stringify(stream.codec_name)}, expected "aac"`);
  }
  if (stream.profile !== AUDIO_SPEC.profile) {
    errors.push(`profile is ${JSON.stringify(stream.profile)}, expected AAC-LC ("LC")`);
  }
  if (stream.codec_tag_string !== AUDIO_SPEC.codecTag) {
    errors.push(`codec tag is ${JSON.stringify(stream.codec_tag_string)}, expected "mp4a"`);
  }
  if (!formatName.split(',').includes(AUDIO_SPEC.container)) {
    errors.push(`container is ${JSON.stringify(formatName)}, expected MP4/M4A`);
  }
  if (majorBrand !== AUDIO_SPEC.majorBrand) {
    errors.push(`major brand is ${JSON.stringify(majorBrand)}, expected "M4A"`);
  }
  const actualSampleRate = Number(stream.sample_rate);
  if (sampleRate !== undefined) {
    if (actualSampleRate !== sampleRate) {
      errors.push(`sample rate is ${stream.sample_rate}, expected source rate ${sampleRate} Hz`);
    }
  } else if (!AUDIO_SPEC.sampleRates.includes(actualSampleRate)) {
    errors.push(
      `sample rate is ${stream.sample_rate}, expected one of ${AUDIO_SPEC.sampleRates.join('/')} Hz`,
    );
  }
  if (Number(stream.channels) !== AUDIO_SPEC.channels) {
    errors.push(`channels is ${stream.channels}, expected ${AUDIO_SPEC.channels}`);
  }
  errors.push(...validateMeasuredBitrate(encodedBitrate));
  if (
    !Number.isFinite(encodedDuration) ||
    Math.abs(encodedDuration - sourceDuration) > AUDIO_SPEC.durationTolerance
  ) {
    errors.push(
      `duration ${encodedDuration} s differs from ${sourceDuration} s by more than ${AUDIO_SPEC.durationTolerance} s`,
    );
  }
  if (fileBytes !== undefined) {
    errors.push(...validateFileSize(fileBytes, encodedDuration));
  }
  if (track && album) {
    const tags = { ...format.tags, ...stream.tags };
    for (const [key, expected] of Object.entries(expectedTags(album, track))) {
      if (tags[key] !== expected) {
        errors.push(`tag ${key} is ${JSON.stringify(tags[key])}, expected ${JSON.stringify(expected)}`);
      }
    }
  } else {
    errors.push('track and album metadata are required for tag verification');
  }
  return errors;
}
