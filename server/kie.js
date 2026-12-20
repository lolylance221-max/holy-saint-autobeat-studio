import { File } from "node:buffer";

const API_KEY = process.env.KIE_API_KEY || "";
const API_BASE = "https://api.kie.ai";
const UPLOAD_BASE = "https://kieai.redpandaai.co";
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const generatedAudio = new Map();

function sendJson(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

async function readJson(req, limit = 36 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("The uploaded vocal is too large."), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); }
  catch { throw Object.assign(new Error("Request must contain valid JSON."), { status: 400 }); }
}

async function kieJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { Authorization: "Bearer " + API_KEY, ...(options.headers || {}) },
    signal: options.signal || AbortSignal.timeout(60000)
  });
  let data;
  try { data = await response.json(); }
  catch { throw new Error("Kie.ai returned an unreadable response (HTTP " + response.status + ")."); }
  if (!response.ok || (data.code !== undefined && Number(data.code) !== 200)) {
    throw new Error(data.msg || data.message || "Kie.ai request failed (HTTP " + response.status + ").");
  }
  return data;
}

function safeFilename(value) {
  const name = String(value || "holy-saint-vocal.mp3").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
  return /\.[a-z0-9]{2,5}$/i.test(name) ? name : name + ".mp3";
}

function findAudioUrl(value, depth = 0) {
  if (depth > 8 || value == null) return null;
  if (typeof value === "string") return /^https:\/\//i.test(value) ? value : null;
  if (Array.isArray(value)) {
    for (const item of value) { const found = findAudioUrl(item, depth + 1); if (found) return found; }
    return null;
  }
  if (typeof value === "object") {
    for (const key of ["audio_url", "audioUrl", "downloadUrl", "url"]) {
      if (typeof value[key] === "string" && /^https:\/\//i.test(value[key])) return value[key];
    }
    for (const key of ["resultUrls", "data", "result", "tracks", "audio"]) {
      if (value[key] !== undefined) { const found = findAudioUrl(value[key], depth + 1); if (found) return found; }
    }
  }
  return null;
}

async function uploadVocal(buffer, filename, mimeType) {
  const form = new FormData();
  const file = new File([buffer], filename, { type: mimeType || "audio/mpeg" });
  form.append("file", file, filename);
  form.append("uploadPath", "holy-saint-vocals");
  const response = await fetch(UPLOAD_BASE + "/api/file-stream-upload", {
    method: "POST",
    headers: { Authorization: "Bearer " + API_KEY },
    body: form,
    signal: AbortSignal.timeout(120000)
  });
  let result;
  try { result = await response.json(); }
  catch { throw new Error("Kie.ai file upload returned an unreadable response."); }
  if (!response.ok || Number(result.code) !== 200 || result.success === false) {
    throw new Error(result.msg || "Could not upload the vocal to Kie.ai.");
  }
  const data = result.data?.data || result.data || {};
  const uploadUrl = data.downloadUrl || data.download_url || data.url;
  if (!uploadUrl || !/^https:\/\//i.test(uploadUrl)) throw new Error("Kie.ai did not return a usable vocal upload URL.");
  return uploadUrl;
}

async function startGeneration(req, res) {
  if (!API_KEY) return sendJson(res, 503, { error: "KIE_API_KEY is not configured on the studio server." });
  const body = await readJson(req);
  if (typeof body.audioBase64 !== "string") return sendJson(res, 400, { error: "Choose or record a vocal before generating." });
  const buffer = Buffer.from(body.audioBase64, "base64");
  if (!buffer.length) return sendJson(res, 400, { error: "The vocal file is empty." });
  if (buffer.length > MAX_AUDIO_BYTES) return sendJson(res, 413, { error: "Vocal files must be 25 MB or smaller." });

  const creditResponse = await kieJson(API_BASE + "/api/v1/chat/credit");
  const credits = Number(creditResponse.data);
  if (Number.isFinite(credits) && credits < 12) {
    return sendJson(res, 402, { error: "Your Kie.ai balance is below the 12 credits needed for one generation. No generation was started.", credits });
  }

  const filename = safeFilename(body.fileName);
  const mimeType = String(body.mimeType || "audio/mpeg").slice(0, 100);
  const uploadUrl = await uploadVocal(buffer, filename, mimeType);
  const style = String(body.style || "Afro-gospel").slice(0, 300);
  const title = String(body.title || "Holy Saint Vocal Backing").slice(0, 80);
  const energy = ["soft", "balanced", "powerful"].includes(body.energy) ? body.energy : "balanced";
  const energyText = energy === "soft" ? "gentle dynamics, warm soft accompaniment" :
    energy === "powerful" ? "powerful energetic dynamics, full band arrangement" :
    "balanced dynamics, clear supportive accompaniment";
  const task = await kieJson(API_BASE + "/api/v1/jobs/createTask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "ai-music-api/add-instrumental",
      input: {
        upload_url: uploadUrl,
        title,
        tags: style + ", " + energyText + ", professional studio arrangement, backing accompaniment matched to the uploaded vocal",
        negative_tags: "new lead vocals, extra singer, choir, spoken words, harsh clipping, distorted audio",
        model: "V6",
        style_weight: 0.68,
        audio_weight: 0.82,
        weirdness_constraint: 0.35,
        variety: 1
      }
    })
  });
  const taskId = task.data?.taskId || task.data?.task_id;
  if (!taskId) throw new Error("Kie.ai did not return a generation task ID.");
  return sendJson(res, 202, { taskId, status: "waiting", estimatedCredits: 12, estimatedUsd: 0.06, creditsBefore: Number.isFinite(credits) ? credits : null });
}

async function pollGeneration(taskId, res) {
  if (!API_KEY) return sendJson(res, 503, { error: "KIE_API_KEY is not configured on the studio server." });
  const cached = generatedAudio.get(taskId);
  if (cached) return sendJson(res, 200, { status: "success", audioReady: true });
  const result = await kieJson(API_BASE + "/api/v1/jobs/recordInfo?taskId=" + encodeURIComponent(taskId));
  const data = result.data || {};
  const state = String(data.state || "waiting").toLowerCase();
  if (state === "success") {
    let resultJson = data.resultJson || data.result_json || {};
    if (typeof resultJson === "string") { try { resultJson = JSON.parse(resultJson); } catch { resultJson = {}; } }
    const audioUrl = findAudioUrl(resultJson) || findAudioUrl(data);
    if (!audioUrl) return sendJson(res, 502, { status: "failed", error: "Kie.ai completed the task but did not return a recognised audio download URL." });
    const audioResponse = await fetch(audioUrl, { signal: AbortSignal.timeout(120000) });
    if (!audioResponse.ok) return sendJson(res, 502, { status: "failed", error: "Could not download the generated audio from Kie.ai." });
    const contentType = String(audioResponse.headers.get("content-type") || "audio/mpeg");
    if (!contentType.toLowerCase().startsWith("audio/") && !contentType.includes("octet-stream")) {
      return sendJson(res, 502, { status: "failed", error: "Kie.ai returned a file that was not recognised as audio." });
    }
    const audio = Buffer.from(await audioResponse.arrayBuffer());
    if (!audio.length || audio.length > 150 * 1024 * 1024) return sendJson(res, 502, { status: "failed", error: "The generated audio file was empty or too large." });
    generatedAudio.set(taskId, { audio, contentType, createdAt: Date.now() });
    return sendJson(res, 200, { status: "success", audioReady: true, creditsConsumed: data.creditsConsumed ?? null });
  }
  if (state === "fail" || state === "failed") {
    return sendJson(res, 200, { status: "failed", error: data.failMsg || data.fail_msg || "Kie.ai generation failed. Failed tasks are not charged according to the provider's documentation." });
  }
  return sendJson(res, 200, { status: state, progress: data.progress ?? null });
}

export async function handleKieRequest(req, res, url) {
  try {
    if (req.method === "GET" && url.pathname === "/v1/kie/health") {
      if (!API_KEY) { sendJson(res, 200, { configured: false, provider: "Kie.ai", credits: null }); return true; }
      const result = await kieJson(API_BASE + "/api/v1/chat/credit");
      sendJson(res, 200, { configured: true, provider: "Kie.ai", credits: Number(result.data) }); return true;
    }
    if (req.method === "POST" && url.pathname === "/v1/kie/generate") { await startGeneration(req, res); return true; }
    const match = url.pathname.match(/^\/v1\/kie\/jobs\/([a-zA-Z0-9_-]+)$/);
    if (req.method === "GET" && match) { await pollGeneration(match[1], res); return true; }
    const audioMatch = url.pathname.match(/^\/v1\/kie\/audio\/([a-zA-Z0-9_-]+)$/);
    if (req.method === "GET" && audioMatch) {
      const item = generatedAudio.get(audioMatch[1]);
      if (!item) { sendJson(res, 404, { error: "Generated audio is not ready or has expired. Check the task status again." }); return true; }
      res.writeHead(200, { "Content-Type": item.contentType, "Content-Length": item.audio.length, "Cache-Control": "no-store" });
      res.end(item.audio);
      return true;
    }
    return false;
  } catch (error) {
    sendJson(res, error.status || 502, { error: error.message || "Kie.ai request failed." }); return true;
  }
}

setInterval(() => {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [id, item] of generatedAudio) if (item.createdAt < cutoff) generatedAudio.delete(id);
}, 10 * 60 * 1000).unref();
