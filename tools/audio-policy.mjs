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
  minBitrate: 240000,
  maxBitrate: 280000,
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

export function parseTruePeakOutput(output) {
  let maxLinear = 0;
  let found = false;
  for (const line of String(output ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('lavfi.r128.true_peak=')) continue;
    const raw = trimmed.slice('lavfi.r128.true_peak='.length).trim();
    const linear = Number(raw);
    if (
      !/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw) ||
      !Number.isFinite(linear) ||
      linear < 0 ||
      (linear === 0 && found)
    ) {
      throw new Error(`Invalid true-peak measurement: ${JSON.stringify(raw)}`);
    }
    // ebur128 emits a 0.000 placeholder on the first frame before measuring.
    if (linear === 0) continue;
    found = true;
    if (linear > maxLinear) maxLinear = linear;
  }
  if (!found) throw new Error('No true-peak measurement found in FFmpeg output');
  const truePeakDb = 20 * Math.log10(maxLinear);
  if (!Number.isFinite(truePeakDb)) throw new Error('True-peak measurement is not finite');
  return truePeakDb;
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
  if (typeof truePeakDb !== 'number' || !Number.isFinite(truePeakDb)) {
    return [`true peak measurement is invalid: ${String(truePeakDb)}`];
  }
  if (typeof ceilingDb !== 'number' || !Number.isFinite(ceilingDb)) {
    return [`true peak ceiling is invalid: ${String(ceilingDb)}`];
  }
  if (truePeakDb > ceilingDb) {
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
  const minBytes = Math.floor((duration * AUDIO_SPEC.minBitrate) / 8 * 0.8);
  const maxBytes = Math.ceil((duration * AUDIO_SPEC.maxBitrate) / 8 * 1.25 + 65536);
  if (fileBytes < minBytes || fileBytes > maxBytes) {
    return [
      `file size ${fileBytes} B is outside the expected ${minBytes}-${maxBytes} B range for ${duration} s at ${AUDIO_SPEC.minBitrate}-${AUDIO_SPEC.maxBitrate} b/s`,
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
  if (
    !Number.isFinite(encodedBitrate) ||
    encodedBitrate < AUDIO_SPEC.minBitrate ||
    encodedBitrate > AUDIO_SPEC.maxBitrate
  ) {
    errors.push(
      `bitrate ${encodedBitrate} b/s is outside ${AUDIO_SPEC.minBitrate}-${AUDIO_SPEC.maxBitrate} b/s`,
    );
  }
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
