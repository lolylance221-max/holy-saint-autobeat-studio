import test from "node:test";
import assert from "node:assert/strict";
import { createAIProducerPlan } from "../src/ai-producer.js";

test("producer returns a valid Afrobeats groove at the requested tempo", () => {
  const plan = createAIProducerPlan({
    bpm: 124,
    preferredStyle: "afrobeats",
    vocalOnsets: [0.1, 0.6, 1.1, 1.6, 2.1, 2.6],
    duration: 8
  });
  assert.equal(plan.style, "afrobeats");
  assert.equal(plan.bpm, 124);
  for (const lane of ["kick", "snare", "hat", "shaker", "bassSteps"]) {
    assert.ok(Array.isArray(plan.drumPattern[lane]), lane + " must be an array");
    assert.ok(plan.drumPattern[lane].every(step => Number.isInteger(step) && step >= 0 && step < 16));
    assert.deepEqual(plan.drumPattern[lane], [...new Set(plan.drumPattern[lane])].sort((a,b)=>a-b));
  }
});

test("producer clamps unsafe tempo values and handles missing vocal analysis", () => {
  const low = createAIProducerPlan({ bpm: 1, preferredStyle: "gospel" });
  const high = createAIProducerPlan({ bpm: 999, preferredStyle: "gospel" });
  const empty = createAIProducerPlan();
  assert.equal(low.bpm, 40);
  assert.equal(high.bpm, 220);
  assert.equal(empty.bpm, 112);
  assert.equal(empty.style, "amapiano");
  assert.ok(empty.drumPattern.kick.length > 0);
});

test("automatic style selection always returns a supported African production style", () => {
  const cases = [
    { bpm: 72, vocalOnsets: [0, 1, 2, 3], duration: 8 },
    { bpm: 96, vocalOnsets: [0, 0.8, 1.6, 2.4], duration: 8 },
    { bpm: 120, vocalOnsets: [0, 0.2, 0.4, 0.6, 0.8, 1], duration: 8 },
    { bpm: 160, vocalOnsets: [0, 0.3, 0.6, 0.9], duration: 8 }
  ];
  for (const input of cases) {
    const plan = createAIProducerPlan(input);
    assert.ok(["afrobeats", "amapiano", "highlife", "gospel"].includes(plan.style));
    assert.ok(plan.drumPattern.snare.length > 0);
  }
});

test("producer ignores invalid onset and melody entries", () => {
  const plan = createAIProducerPlan({
    bpm: 110,
    vocalOnsets: [0, NaN, -1, 0.5, Infinity, 1],
    melodyEvents: [null, { time: 0.2, midi: 60 }, { time: NaN, midi: 62 }, { time: 0.4, midi: 1000 }],
    duration: 4
  });
  assert.ok(Number.isFinite(plan.vocalDensity));
  assert.ok(Number.isFinite(plan.melodyDensity));
  assert.ok(plan.drumPattern.kick.every(Number.isInteger));
});

import { getAfrobeatsChopNotes } from "../src/accompaniment-patterns.js";

test("Afrobeats guitar chops use syncopated offbeats and deterministic chord tones", () => {
  const chord = [60, 64, 67, 71];
  for (const step of [2, 6, 10, 14]) {
    const notes = getAfrobeatsChopNotes({ step, bar: 2, seed: 1, chord });
    assert.ok(notes.length >= 1);
    assert.ok(notes.every(note => chord.map(value => value + 12).includes(note.midi) || chord.map(value => value + 19).includes(note.midi)));
  }
  assert.deepEqual(getAfrobeatsChopNotes({ step: 1, bar: 2, seed: 1, chord }), []);
  assert.deepEqual(getAfrobeatsChopNotes({ step: 6, bar: 2, seed: 1, chord, vocalBusy: true }), []);
});


import { getStyleCompNotes } from "../src/accompaniment-patterns.js";

test("style accompaniment creates distinct, vocal-safe fills", () => {
  const chord = [60, 64, 67, 71];
  const highlife = getStyleCompNotes({ style: "highlife", step: 6, bar: 1, chord });
  assert.equal(highlife.length, 2);
  assert.deepEqual(highlife.map(note => note.instrument), ["cleanGuitar", "guitar"]);
  const piano = getStyleCompNotes({ style: "amapiano", step: 14, bar: 2, chord });
  assert.equal(piano.length, 3);
  assert.ok(piano.every(note => note.instrument === "electricPiano"));
  const gospel = getStyleCompNotes({ style: "gospel", step: 6, chord });
  assert.equal(gospel.length, 3);
  assert.ok(gospel.every(note => note.instrument === "organ"));
  for (const style of ["highlife", "amapiano", "gospel"]) {
    assert.deepEqual(getStyleCompNotes({ style, step: 6, chord, vocalBusy: true }), []);
  }
  assert.deepEqual(getStyleCompNotes({ style: "gospel", step: 5, chord }), []);
});

test("fresh seeds generate different grooves while the same seed is reproducible", () => {
  const input = { bpm: 118, preferredStyle: "afrobeats", seed: 101, vocalOnsets: [0, .24, .48, .96, 1.2, 1.8, 2.4], duration: 4 };
  const first = createAIProducerPlan(input);
  const same = createAIProducerPlan(input);
  const other = createAIProducerPlan({ ...input, seed: 202 });
  assert.deepEqual(first.drumPattern, same.drumPattern);
  assert.notDeepEqual(first.drumPattern, other.drumPattern);
  assert.equal(first.seed, 101);
});

test("vocal phrase entrances influence the generated kick pocket", () => {
  const plan = createAIProducerPlan({
    bpm: 120, preferredStyle: "gospel", seed: 9,
    vocalOnsets: [0, .25, .5, 1, 1.25, 2, 2.25, 3], duration: 4
  });
  assert.ok(Array.isArray(plan.vocalRhythm.sixteenthAttackCounts));
  assert.equal(plan.vocalRhythm.sixteenthAttackCounts.length, 16);
  assert.ok(plan.vocalRhythm.phraseKickSteps.every(step => [0, 4, 8, 12].includes(step)));
  assert.ok(plan.drumPattern.kick.includes(0));
  assert.ok(plan.drumPattern.snare.includes(4));
  assert.ok(plan.drumPattern.snare.includes(12));
});
