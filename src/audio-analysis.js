// Vocal analysis foundation: YIN-style monophonic pitch detection and
// onset-envelope autocorrelation for a more stable preliminary tempo estimate.

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function rms(frame) {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
  return Math.sqrt(sum / frame.length);
}

function estimatePitchYin(frame, sampleRate) {
  const level = rms(frame);
  if (level < 0.012) return null;

  const minLag = Math.max(2, Math.floor(sampleRate / 1000));
  const maxLag = Math.min(Math.floor(sampleRate / 65), Math.floor(frame.length / 2));
  const difference = new Float32Array(maxLag + 1);

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const limit = frame.length - maxLag;
    for (let i = 0; i < limit; i++) {
      const delta = frame[i] - frame[i + lag];
      sum += delta * delta;
    }
    difference[lag] = sum;
  }

  let runningSum = 0;
  const cmnd = new Float32Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    runningSum += difference[lag];
    cmnd[lag] = runningSum > 0 ? (difference[lag] * lag) / runningSum : 1;
  }

  const threshold = 0.16;
  let selectedLag = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (cmnd[lag] < threshold) {
      while (lag + 1 <= maxLag && cmnd[lag + 1] < cmnd[lag]) lag++;
      selectedLag = lag;
      break;
    }
  }
  if (selectedLag < 0) return null;

  // Parabolic interpolation improves pitch resolution between adjacent lags.
  const left = cmnd[selectedLag - 1] ?? cmnd[selectedLag];
  const centre = cmnd[selectedLag];
  const right = cmnd[selectedLag + 1] ?? centre;
  const denominator = 2 * (2 * centre - left - right);
  const adjustment = denominator ? (right - left) / denominator : 0;
  const refinedLag = selectedLag + Math.max(-1, Math.min(1, adjustment));
  return refinedLag > 0 ? sampleRate / refinedLag : null;
}

function pitchName(frequency) {
  if (!frequency) return null;
  const names = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
  const midi = Math.round(69 + 12 * Math.log2(frequency / 440));
  return names[(midi % 12 + 12) % 12] + (Math.floor(midi / 12) - 1);
}

function estimateTempo(samples, sampleRate) {
  // Short-time energy envelope. Vocal attacks and consonants provide pulse clues,
  // but free-time singing may not contain a reliable beat.
  const windowSize = 2048;
  const hop = 512;
  const envelope = [];
  for (let start = 0; start + windowSize <= samples.length; start += hop) {
    let energy = 0;
    for (let i = start; i < start + windowSize; i++) energy += samples[i] * samples[i];
    envelope.push(Math.sqrt(energy / windowSize));
  }
  if (envelope.length < 60) return { bpm: null, confidence: 0 };

  // Positive energy changes form a simple onset-strength curve.
  const onset = new Float32Array(envelope.length);
  let mean = 0;
  for (let i = 1; i < envelope.length; i++) {
    onset[i] = Math.max(0, envelope[i] - envelope[i - 1]);
    mean += onset[i];
  }
  mean /= onset.length;
  for (let i = 0; i < onset.length; i++) onset[i] = Math.max(0, onset[i] - mean * 0.65);

  const frameRate = sampleRate / hop;
  const candidates = [];
  for (let bpm = 40; bpm <= 220; bpm++) {
    const lag = Math.round((frameRate * 60) / bpm);
    if (lag < 2 || lag >= onset.length / 2) continue;
    let cross = 0, aa = 0, bb = 0;
    for (let i = lag; i < onset.length; i++) {
      const x = onset[i], y = onset[i - lag];
      cross += x * y; aa += x * x; bb += y * y;
    }
    const score = cross / Math.sqrt((aa * bb) || 1);
    candidates.push({ bpm, score });
  }
  candidates.sort((x, y) => y.score - x.score);
  if (!candidates.length || candidates[0].score < 0.10) return { bpm: null, confidence: 0 };

  // Prefer a musically plausible pulse when half/double-time candidates are close.
  const best = candidates[0];
  const related = candidates.filter(c =>
    Math.abs(c.bpm - best.bpm * 2) <= 3 ||
    Math.abs(c.bpm * 2 - best.bpm) <= 3 ||
    Math.abs(c.bpm - best.bpm / 2) <= 3
  );
  let chosen = best;
  for (const c of related) {
    const plausible = c.bpm >= 70 && c.bpm <= 160;
    if (plausible && c.score >= best.score * 0.82 && c.score > chosen.score * 0.82) chosen = c;
  }
  return { bpm: chosen.bpm, confidence: Math.min(1, Math.max(0, chosen.score)) };
}

export async function analyseAudio(blob) {
  const context = new AudioContext();
  try {
    const buffer = await context.decodeAudioData(await blob.arrayBuffer());
    const samples = buffer.getChannelData(0);
    const frameSize = 2048;
    const hopSize = Math.floor(buffer.sampleRate * 0.22);
    const pitches = [];

    for (let start = 0; start + frameSize <= samples.length; start += hopSize) {
      const frame = samples.subarray(start, start + frameSize);
      const frequency = estimatePitchYin(frame, buffer.sampleRate);
      if (frequency && frequency >= 65 && frequency <= 1000) pitches.push(frequency);
    }

    const pitchCentre = median(pitches);
    return {
      ...(() => { const tempoResult = estimateTempo(samples, buffer.sampleRate); return { tempo: tempoResult.bpm, tempoConfidence: tempoResult.confidence }; })(),
      pitchName: pitchName(pitchCentre),
      note: "Improved preliminary estimates. Pitch centre is not melody transcription or key/chord detection. Tempo is estimated automatically from vocal attacks. Free-time singing or unclear pulse can still make the estimate uncertain."
    };
  } finally {
    await context.close();
  }
}
