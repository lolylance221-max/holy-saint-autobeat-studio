import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const main = await readFile(new URL("../src/main.js", import.meta.url), "utf8");

test("every literal DOM ID referenced by the app exists exactly once in index.html", () => {
  const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]);
  const counts = new Map();
  for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
  const duplicates = [...counts].filter(([, count]) => count > 1).map(([id]) => id);
  const references = [...main.matchAll(/\$\(["']([^"']+)["']\)/g)].map(match => match[1]);
  const missing = [...new Set(references.filter(id => !counts.has(id)))];
  assert.deepEqual(duplicates, [], "HTML must not contain duplicate IDs");
  assert.deepEqual(missing, [], "main.js must not reference missing HTML IDs");
});

test("studio keeps the vocal-safe local production and export actions present", () => {
  for (const id of [
    "record-button",
    "audio-file",
    "generate-ai-accompaniment",
    "use-local-producer",
    "mix-song-button",
    "export-mp3",
    "stems-button",
    "save-project",
    "export-project",
    "import-project"
  ]) {
    assert.match(html, new RegExp('id="' + id + '"'), "Missing required studio control: " + id);
  }
  assert.match(main, /Your original vocal is safe and has not been changed/);
  assert.match(main, /renderMix\(recordingBlob/);
});

import { inspectWavBlob, formatAudioQuality } from "../src/audio-quality.js";

function makeTestWav(samples, sampleRate = 24000) {
  const channels = 1, dataSize = samples.length * 2, buffer = new ArrayBuffer(44 + dataSize), view = new DataView(buffer);
  const tag = (at, value) => [...value].forEach((char, index) => view.setUint8(at + index, char.charCodeAt(0)));
  tag(0, "RIFF"); view.setUint32(4, 36 + dataSize, true); tag(8, "WAVE"); tag(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); tag(36, "data"); view.setUint32(40, dataSize, true);
  samples.forEach((sample, index) => view.setInt16(44 + index * 2, sample, true));
  return new Blob([buffer], { type: "audio/wav" });
}

test("WAV quality scan measures peak, RMS, duration and clipping", async () => {
  const report = await inspectWavBlob(makeTestWav([0, 16384, -16384, 32767]));
  assert.equal(report.sampleRate, 24000);
  assert.equal(report.durationSeconds, 4 / 24000);
  assert.ok(Math.abs(report.peakDbfs - 0) < 0.001);
  assert.equal(report.clippedSamples, 1);
  assert.match(formatAudioQuality(report), /Warning/);
});

test("WAV quality scan rejects non-WAV and malformed audio", async () => {
  await assert.rejects(() => inspectWavBlob(new Blob(["not audio"])), /too small/);
  await assert.rejects(() => inspectWavBlob(new Blob([new Uint8Array(64)])), /standard RIFF WAV/);
});
