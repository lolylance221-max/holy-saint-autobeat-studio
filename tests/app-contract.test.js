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
