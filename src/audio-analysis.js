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

function detectVocalOnsets(samples, sampleRate) {
  const windowSize=Math.max(128,Math.round(sampleRate*0.02));
  const hop=Math.max(64,Math.round(sampleRate*0.01));
  const energy=[];
  for(let start=0;start+windowSize<=samples.length;start+=hop){
    let sum=0;
    for(let i=start;i<start+windowSize;i++)sum+=samples[i]*samples[i];
    energy.push(Math.sqrt(sum/windowSize));
  }
  const novelty=new Float32Array(energy.length);
  let mean=0;
  for(let i=1;i<energy.length;i++){novelty[i]=Math.max(0,energy[i]-energy[i-1]);mean+=novelty[i];}
  mean/=Math.max(1,novelty.length);
  let variance=0;
  for(const value of novelty)variance+=(value-mean)*(value-mean);
  const threshold=mean+Math.sqrt(variance/Math.max(1,novelty.length))*0.75;
  const onsets=[];
  let lastTime=-1;
  for(let i=2;i<novelty.length-2;i++){
    const value=novelty[i];
    if(value<threshold||value<0.0015||value<novelty[i-1]||value<novelty[i+1])continue;
    const time=i*hop/sampleRate;
    if(time-lastTime<0.16)continue;
    onsets.push(Number(time.toFixed(3)));
    lastTime=time;
    if(onsets.length>=160)break;
  }
  return onsets;
}

export async function analyseAudio(blob) {
  const context = new AudioContext();
  try {
    const buffer = await context.decodeAudioData(await blob.arrayBuffer());
    const samples = buffer.getChannelData(0);
    // All analysis uses one lightweight 8 kHz mono working copy to avoid repeated full-resolution scans on phones.
    const pitchStride = Math.max(1, Math.round(buffer.sampleRate / 8000));
    const pitchSamples = new Float32Array(Math.ceil(samples.length / pitchStride));
    for (let i = 0, j = 0; i < samples.length; i += pitchStride, j++) pitchSamples[j] = samples[i];
    const pitchRate = buffer.sampleRate / pitchStride;
    // A slightly shorter, more widely spaced pitch pass reduces the YIN
    // workload on mobile while retaining enough samples for ordinary vocals.
    const frameSize = 512;
    const hopSize = Math.floor(pitchRate * 0.32);
    const pitches = [];
    const melodyMidi = [];
    const melodyEvents = [];
    const pitchClasses = new Array(12).fill(0);

    for (let start = 0; start + frameSize <= pitchSamples.length; start += hopSize) {
      const frame = pitchSamples.subarray(start, start + frameSize);
      const frequency = estimatePitchYin(frame, pitchRate);
      if (frequency && frequency >= 65 && frequency <= 1000) {
        pitches.push(frequency);
        const midi = Math.round(69 + 12 * Math.log2(frequency / 440));
        melodyMidi.push(midi);
        const time=Number((start/pitchRate).toFixed(3));
        if(!melodyEvents.length || melodyEvents[melodyEvents.length-1].midi!==midi) melodyEvents.push({time,midi});
        pitchClasses[(midi % 12 + 12) % 12] += 1;
      }
    }

    const pitchCentre = median(pitches);
    const keyNames = ["C","C♯","D","D♯","E","F","F♯","G","G♯","A","A♯","B"];
    const majorProfile = [6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88];
    const minorProfile = [6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
    let key = null, mode = "major", keyConfidence = 0, bestScore = -Infinity, secondScore = -Infinity;
    const totalPitchFrames = pitchClasses.reduce((sum,n)=>sum+n,0);
    if (totalPitchFrames >= 8) {
      const mean = totalPitchFrames / 12;
      const centered = pitchClasses.map(n => n - mean);
      for (let root=0; root<12; root++) {
        for (const candidateMode of ["major","minor"]) {
          const profile = candidateMode==="major"?majorProfile:minorProfile;
          let score=0, normA=0, normB=0;
          for(let pc=0;pc<12;pc++){
            const x=centered[(pc+root)%12], y=profile[pc]-profile.reduce((s,v)=>s+v,0)/12;
            score+=x*y; normA+=x*x; normB+=y*y;
          }
          score/=Math.sqrt(normA*normB)||1;
          if(score>bestScore){secondScore=bestScore;bestScore=score;key=root;mode=candidateMode;}
          else if(score>secondScore)secondScore=score;
        }
      }
      keyConfidence=Math.max(0,Math.min(1,(bestScore-secondScore)*2.5));
    }
    const melody = melodyMidi.filter((n,i,arr)=>i===0||n!==arr[i-1]).slice(0,48).map(n=>{
      const names=["C","C♯","D","D♯","E","F","F♯","G","G♯","A","A♯","B"];
      return names[(n%12+12)%12]+(Math.floor(n/12)-1);
    });
    const tempoResult = estimateTempo(pitchSamples, pitchRate);
    // Chord suggestions are inferred from the detected monophonic vocal pitch classes.
    // They are hints only: a melody alone cannot establish the full harmony.
    const chordSuggestions=[];
    const chordNames=["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
    const chordTemplates=[];
    for(let root=0;root<12;root++){chordTemplates.push({name:chordNames[root],tones:[root,(root+4)%12,(root+7)%12]});chordTemplates.push({name:chordNames[root]+"m",tones:[root,(root+3)%12,(root+7)%12]});}
    const secondsPerWindow=tempoResult.bpm?Math.max(1.2,240/tempoResult.bpm):2;
    for(let start=0;start<buffer.duration;start+=secondsPerWindow){
      const counts=new Array(12).fill(0);
      melodyEvents.forEach(event=>{if(event.time>=start&&event.time<start+secondsPerWindow)counts[((event.midi%12)+12)%12]++;});
      const total=counts.reduce((a,b)=>a+b,0);if(total<2)continue;
      const ranked=chordTemplates.map(chord=>({name:chord.name,score:chord.tones.reduce((sum,pc)=>sum+counts[pc],0)})).sort((a,b)=>b.score-a.score);
      const best=ranked[0];if(best&&best.score/total>=.55)chordSuggestions.push(best.name);
    }
    const vocalOnsets = detectVocalOnsets(pitchSamples, pitchRate);
    return {
      audioBuffer: buffer,
      duration: buffer.duration,
      tempo: tempoResult.bpm,
      tempoConfidence: tempoResult.confidence,
      pitchName: pitchName(pitchCentre),
      keyName: key===null?null:keyNames[key],
      keyMode: mode,
      keyConfidence,
      melodyNotes: melody,
      melodyEvents: melodyEvents.slice(0,160),
      vocalOnsets,
      chordSuggestions,
      note: "Vocal note tracking and key estimation are approximate. The suggested key is inferred from the notes detected in a single vocal line; it cannot confirm the song's full chords. Tempo is estimated from vocal attacks."
    };
  } finally {
    await context.close();
  }
}
