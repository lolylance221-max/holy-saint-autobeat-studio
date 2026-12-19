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
  const windowSize = 1024;
  const hop = 512;
  const envelope = [];

  for (let start = 0; start + windowSize <= samples.length; start += hop) {
    let energy = 0;
    for (let i = start; i < start + windowSize; i++) energy += samples[i] * samples[i];
    envelope.push(Math.sqrt(energy / windowSize));
  }
  if (envelope.length < 40) return null;

  // Positive energy changes approximate note/onset attacks.
  const onset = envelope.map((value, index) => {
    const previous = envelope[Math.max(0, index - 1)];
    return Math.max(0, value - previous);
  });
  const mean = onset.reduce((sum, value) => sum + value, 0) / onset.length;
  for (let i = 0; i < onset.length; i++) onset[i] -= mean;

  const frameRate = sampleRate / hop;
  let best = { bpm: null, score: -Infinity };
  for (let bpm = 60; bpm <= 180; bpm++) {
    const lag = Math.round((frameRate * 60) / bpm);
    if (lag < 2 || lag >= onset.length / 2) continue;

    let cross = 0;
    let energyA = 0;
    let energyB = 0;
    for (let i = lag; i < onset.length; i++) {
      const a = onset[i];
      const b = onset[i - lag];
      cross += a * b;
      energyA += a * a;
      energyB += b * b;
    }
    const score = cross / Math.sqrt((energyA * energyB) || 1);
    if (score > best.score) best = { bpm, score };
  }
  return best.score > 0.08 ? best.bpm : null;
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
      tempo: estimateTempo(samples, buffer.sampleRate),
      pitchName: pitchName(pitchCentre),
      note: "Improved preliminary estimates. Pitch centre is not melody transcription or key/chord detection. Tempo may still be inaccurate for free-time singing or strong syncopation."
    };
  } finally {
    await context.close();
  }
}
