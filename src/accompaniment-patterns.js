// Deterministic offbeat chord chops for a vocal-safe Afrobeats guitar pocket.
export function getAfrobeatsChopNotes({ step, bar = 0, seed = 0, chord = [], vocalBusy = false } = {}) {
  if (vocalBusy || ![2, 6, 10, 14].includes(step) || !Array.isArray(chord) || chord.length < 3) return [];
  const tones = chord.slice(0, 3).filter(Number.isFinite);
  if (tones.length < 3) return [];
  const index = ((bar + Math.floor(step / 4) + seed % 3) % 3 + 3) % 3;
  const notes = [{ midi: tones[index] + 12, velocity: step === 14 ? 0.9 : 1 }];
  if (step === 14 && (bar + seed) % 2 === 0) {
    notes.push({ midi: tones[(index + 1) % 3] + 19, velocity: 0.58, delay: 0.012 });
  }
  return notes;
}


// Style-aware melodic fills. Every lane respects active vocal phrases.
export function getStyleCompNotes({ style, step, bar = 0, seed = 0, chord = [], vocalBusy = false } = {}) {
  if (vocalBusy || !Array.isArray(chord) || chord.length < 3) return [];
  const triad = chord.slice(0, 3).filter(Number.isFinite);
  if (triad.length < 3) return [];
  if (style === "highlife" && [2, 6, 10, 14].includes(step)) {
    const index = (bar + Math.floor(step / 4) + seed) % 3;
    return [
      { instrument: "cleanGuitar", midi: triad[index] + 12, duration: 0.30, velocity: 0.82 },
      { instrument: "guitar", midi: triad[(index + 1) % 3] + 19, duration: 0.24, velocity: 0.48, delay: 0.018 }
    ];
  }
  if (style === "amapiano" && [6, 14].includes(step)) {
    const inversion = (bar + seed) % 2;
    const voicing = inversion ? [triad[1], triad[2], triad[0] + 12] : triad;
    return voicing.map((midi, index) => ({
      instrument: "electricPiano", midi: midi + 12, duration: 0.26,
      velocity: index === 0 ? 0.68 : 0.52, delay: index * 0.006
    }));
  }
  if (style === "gospel" && [6, 14].includes(step)) {
    const voicing = [triad[0], triad[1], triad[2]].map(note => note + 12);
    return voicing.map((midi, index) => ({
      instrument: "organ", midi, duration: step === 14 ? 0.42 : 0.34,
      velocity: index === 0 ? 0.62 : 0.46, delay: index * 0.008
    }));
  }
  return [];
}
