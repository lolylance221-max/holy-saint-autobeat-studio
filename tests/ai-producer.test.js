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
