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
