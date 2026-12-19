import http from "node:http";
import { randomBytes, randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { Client, handle_file } from "@gradio/client";

const PORT = Number(process.env.PORT || 10000);
const STUDIO_URL = process.env.STUDIO_URL || "https://lolylance221-max.github.io/holy-saint-autobeat-studio/";
const API_TOKEN = process.env.STUDIO_API_TOKEN || "";
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const JOB_TTL_MS = 30 * 60 * 1000;
const jobs = new Map();
const generationUsage = new Map();
const generationJobs = new Map();
let aceStepClientPromise = null;
async function getAceStepClient() {
  if (!aceStepClientPromise) aceStepClientPromise = Client.connect(process.env.ACESTEP_SPACE_ID || "ACE-Music/Ace-Step-v1.5").catch(error => { aceStepClientPromise = null; throw error; });
  return aceStepClientPromise;
}
const allowedOrigins = new Set([
  "https://lolylance221-max.github.io",
  ...(process.env.EXTRA_ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean)
]);

function json(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}
function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Music-Prompt, X-Vocal-BPM, X-Vocal-Key, X-Vocal-Duration");
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
  }
}
function safeEqual(a, b) {
  const aa = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
function bearerValid(req) {
  if (!API_TOKEN) return false;
  const supplied = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  return safeEqual(supplied, API_TOKEN);
}
function readJson(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", chunk => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error("Request body is too large."), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
      catch { reject(Object.assign(new Error("Request body must be valid JSON."), { status: 400 })); }
    });
    req.on("error", reject);
  });
}
function allowedFileHost(hostname) {
  return hostname === "files.oaiusercontent.com" ||
    hostname.endsWith(".oaiusercontent.com") ||
    hostname === "files.openai.com";
}
async function fetchOpenAIFile(downloadLink) {
  let current = new URL(downloadLink);
  for (let redirects = 0; redirects <= 3; redirects++) {
    if (current.protocol !== "https:" || !allowedFileHost(current.hostname)) {
      throw new Error("The supplied file link is not an approved OpenAI file URL.");
    }
    const response = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(25000) });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirects === 3) throw new Error("The OpenAI file link redirected too many times.");
      current = new URL(location, current);
      continue;
    }
    if (!response.ok) throw new Error("Could not download the attached audio from ChatGPT (HTTP " + response.status + ").");
    const declaredLength = Number(response.headers.get("content-length") || 0);
    if (declaredLength > MAX_FILE_BYTES) throw new Error("The audio file is larger than 25 MB.");
    const reader = response.body?.getReader();
    if (!reader) throw new Error("The audio download returned no file data.");
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_FILE_BYTES) {
        await reader.cancel();
        throw new Error("The audio file is larger than 25 MB.");
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, total);
  }
  throw new Error("Unable to retrieve the ChatGPT attachment.");
}
function readRawAudio(req, limit = 50 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", chunk => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error("Vocal file exceeds the 50 MB generation limit."), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks, size)));
    req.on("error", reject);
  });
}
function findFileReference(value, depth = 0) {
  if (depth > 6 || value == null) return null;
  if (typeof value === "string") {
    if (/^https?:\/\//i.test(value) || value.startsWith("/file=") || value.startsWith("/gradio_api/file=") || value.startsWith("/tmp/")) return { path: value };
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) { const found = findFileReference(item, depth + 1); if (found) return found; }
    return null;
  }
  if (typeof value === "object") {
    if (typeof value.url === "string" || typeof value.path === "string") return value;
    for (const item of Object.values(value)) { const found = findFileReference(item, depth + 1); if (found) return found; }
  }
  return null;
}
async function createAceStepAccompaniment(audio, mime, headers) {
  const prompt = String(headers["x-music-prompt"] || "Nigerian Afro-gospel Amapiano instrumental backing. Energetic kick and clap, warm gospel piano chords, deep melodic log drums and bass, syncopated shakers, percussion, uplifting strings and musical fills. Instrumental only, no lead vocals, no choir, preserve the supplied vocal melody and timing.").slice(0, 1000);
  const bpmValue = Number(headers["x-vocal-bpm"]);
  const bpm = Number.isFinite(bpmValue) && bpmValue >= 40 && bpmValue <= 220 ? Math.round(bpmValue) : null;
  const keyScale = String(headers["x-vocal-key"] || "").slice(0, 40);
  const durationValue = Number(headers["x-vocal-duration"]);
  const duration = Number.isFinite(durationValue) && durationValue >= 10 ? Math.min(600, Math.round(durationValue)) : null;
  const client = await getAceStepClient();
  const modelBase = process.env.ACESTEP_SPACE_URL || "https://ace-music-ace-step-v1-5.hf.space";
  const configResponse = await fetch(modelBase + "/config", { signal: AbortSignal.timeout(20000) });
  if (!configResponse.ok) throw new Error("ACE-Step is unavailable while its public Space wakes up (HTTP " + configResponse.status + ").");
  const config = await configResponse.json();
  const dependency = (config.dependencies || []).find(item => item.api_name === "generation_wrapper");
  if (!dependency) throw new Error("The public ACE-Step Space no longer exposes its generation endpoint.");
  const components = new Map((config.components || []).map(item => [item.id, item]));
  const values = (dependency.inputs || []).map(id => {
    const component = components.get(id);
    const props = component?.props || {};
    let value = props.value ?? null;
    if (id === 66) return value || "acestep-v15-xl-turbo";
    if (id === 70) return "cover";
    if (id === 74 || id === 95) return prompt;
    if (id === 75 || id === 116) return "unknown";
    if (id === 85) return handle_file(audio);
    if (id === 92) return null;
    if (id === 96) return "[Instrumental]";
    if (id === 112) return bpm ?? 0;
    if (id === 113) return keyScale;
    if (id === 114) return "4";
    if (id === 115) return duration ?? -1;
    if (id === 117) return 1;
    if (id === 120) return 8;
    if (id === 121) return "-1";
    if (id === 122) return "mp3";
    if (id === 126) return true;
    if (id === 127) return "ode";
    if (id === 138) return 0.92;
    if (id === 152) return "cover";
    if (id === 153) return "Generate audio semantic tokens based on the given conditions:";
    if (id === 157) return false;
    if (id === 158) return 0;
    if (id === 149 || id === 150) return false;
    return value;
  });
  const result = await client.predict("/generation_wrapper", values);
  const fileRef = findFileReference(result?.data || []);
  if (!fileRef) throw new Error("ACE-Step finished but returned no audio file. Its public generation queue may have failed.");
  let fileUrl = fileRef.url || fileRef.path;
  if (fileUrl.startsWith("/tmp/")) fileUrl = modelBase + "/gradio_api/file=" + encodeURIComponent(fileUrl);
  else if (fileUrl.startsWith("/file=") || fileUrl.startsWith("/gradio_api/file=")) fileUrl = modelBase + fileUrl;
  const audioResponse = await fetch(fileUrl, { signal: AbortSignal.timeout(90000) });
  if (!audioResponse.ok) throw new Error("Generated audio could not be retrieved from ACE-Step (HTTP " + audioResponse.status + ").");
  const generated = Buffer.from(await audioResponse.arrayBuffer());
  if (!generated.length || generated.length > 100 * 1024 * 1024) throw new Error("The generated audio is empty or exceeds the 100 MB return limit.");
  return { audio: generated, mime: fileRef.mime_type || audioResponse.headers.get("content-type") || "audio/mpeg" };
}

function cleanName(name) {
  return String(name || "chatgpt-vocal-audio").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
}
function openApiDocument(baseUrl) {
  return {
    openapi: "3.1.0",
    info: {
      title: "Holy Saint AutoBeat Studio Bridge",
      version: "1.0.0",
      description: "Securely transfers a vocal audio attachment from a ChatGPT conversation to Holy Saint AutoBeat Studio."
    },
    servers: [{ url: baseUrl }],
    paths: {
      "/v1/import-vocal": {
        post: {
          operationId: "sendVocalToHolySaintStudio",
          summary: "Send the user's attached vocal recording to Holy Saint AutoBeat Studio",
          description: "Call this when the user has attached or sent a singing/vocal audio file and asks to produce it in Holy Saint AutoBeat Studio. Include the conversation attachment in openaiFileIdRefs. Accepts one audio file, up to 25 MB. Returns a one-time studio link that imports the vocal into the user's studio.",
          security: [{ bearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    openaiFileIdRefs: {
                      type: "array",
                      minItems: 1,
                      maxItems: 1,
                      items: { type: "string" },
                      description: "The user's attached singing/vocal audio file from this ChatGPT conversation. Pass the file reference objects provided by ChatGPT without modifying them."
                    }
                  },
                  required: ["openaiFileIdRefs"]
                }
              }
            }
          },
          responses: {
            "200": {
              description: "Vocal transferred. Open the returned studioImportUrl to load the recording into the studio.",
              content: { "application/json": { schema: {
                type: "object",
                properties: {
                  success: { type: "boolean" },
                  filename: { type: "string" },
                  expiresInMinutes: { type: "integer" },
                  studioImportUrl: { type: "string", format: "uri" },
                  nextStep: { type: "string" }
                },
                required: ["success", "studioImportUrl", "nextStep"]
              } } }
            },
            "400": { description: "Missing or unsupported audio attachment." },
            "401": { description: "Invalid bridge key." },
            "413": { description: "Audio file exceeds 25 MB." },
            "502": { description: "ChatGPT attachment could not be downloaded." }
          }
        }
      }
    },
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "API key" }
      }
    }
  };
}
const server = http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const baseUrl = process.env.RENDER_EXTERNAL_URL || "https://holy-saint-autobeat-bridge.onrender.com";
  const url = new URL(req.url || "/", baseUrl);

  if (req.method === "GET" && url.pathname === "/health") {
    return json(res, 200, { ok: true, service: "holy-saint-autobeat-bridge", activeJobs: jobs.size, configured: Boolean(API_TOKEN) });
  }
  if (req.method === "POST" && url.pathname === "/v1/generate-accompaniment") {
    const origin = req.headers.origin;
    if (!origin || !allowedOrigins.has(origin)) return json(res, 403, { error: "This generation endpoint only accepts requests from the Holy Saint studio." });
    const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown").split(",")[0].trim();
    const usage = generationUsage.get(ip) || { count: 0, resetAt: Date.now() + 60 * 60 * 1000 };
    if (Date.now() > usage.resetAt) { usage.count = 0; usage.resetAt = Date.now() + 60 * 60 * 1000; }
    if (usage.count >= 2) return json(res, 429, { error: "The free model is limited to two generation requests per hour from this connection. Please wait before trying again." });
    usage.count++;
    generationUsage.set(ip, usage);
    try {
      const mime = String(req.headers["content-type"] || "audio/wav").split(";")[0].toLowerCase();
      if (!mime.startsWith("audio/") && mime !== "application/octet-stream") return json(res, 415, { error: "Upload an audio recording." });
      const audio = await readRawAudio(req);
      if (!audio.length) return json(res, 400, { error: "The vocal recording is empty." });
      const id = randomUUID();
      const job = { status: "queued", createdAt: Date.now(), audio: null, mime: null, error: null };
      generationJobs.set(id, job);
      createAceStepAccompaniment(audio, mime, req.headers).then(result => {
        job.audio = result.audio; job.mime = result.mime; job.status = "succeeded";
      }).catch(error => {
        job.error = error.message || "ACE-Step generation failed."; job.status = "failed";
      });
      return json(res, 202, { jobId: id, status: "queued", pollUrl: "/v1/generate-accompaniment/" + id });
    } catch (error) {
      return json(res, error.status || 502, { error: error.message || "Could not accept the vocal recording." });
    }
  }
  const generationMatch = url.pathname.match(/^\/v1\/generate-accompaniment\/([0-9a-f-]+)(\/audio)?$/i);
  if (req.method === "GET" && generationMatch) {
    const job = generationJobs.get(generationMatch[1]);
    if (!job || Date.now() - job.createdAt > 30 * 60 * 1000) {
      generationJobs.delete(generationMatch[1]);
      return json(res, 404, { error: "This generation job has expired. Start a new generation." });
    }
    if (generationMatch[2] === "/audio") {
      if (job.status !== "succeeded" || !job.audio) return json(res, 409, { error: "The generated accompaniment is not ready yet." });
      res.writeHead(200, { "Content-Type": job.mime || "audio/wav", "Content-Length": job.audio.length, "Content-Disposition": 'attachment; filename="holy-saint-ai-accompaniment.wav"', "Cache-Control": "no-store" });
      return res.end(job.audio);
    }
    return json(res, 200, { jobId: generationMatch[1], status: job.status, error: job.error, audioUrl: job.status === "succeeded" ? "/v1/generate-accompaniment/" + generationMatch[1] + "/audio" : null });
  }
  if (req.method === "GET" && url.pathname === "/v1/model-info") {
    try {
      const client = await getAceStepClient();
      const api = await client.view_api();
      return json(res, 200, { ok: true, model: "ACE-Step 1.5", space: process.env.ACESTEP_SPACE_ID || "ACE-Music/Ace-Step-v1.5", api });
    } catch (error) {
      return json(res, 502, { error: "Could not connect to the public ACE-Step Gradio API.", detail: error.message });
    }
  }

  if (req.method === "GET" && url.pathname === "/openapi.json") {
    return json(res, 200, openApiDocument(baseUrl));
  }
  if (req.method === "POST" && url.pathname === "/v1/import-vocal") {
    if (!bearerValid(req)) return json(res, 401, { error: "Unauthorized. Check the Holy Saint bridge API key." });
    try {
      const body = await readJson(req);
      const refs = body.openaiFileIdRefs;
      if (!Array.isArray(refs) || refs.length !== 1) return json(res, 400, { error: "Attach exactly one vocal audio file and try again." });
      const ref = refs[0];
      const downloadLink = ref && (ref.download_link || ref.download_url);
      if (!ref || typeof ref !== "object" || typeof downloadLink !== "string") {
        return json(res, 400, { error: "ChatGPT did not provide a downloadable audio attachment. Attach the recording directly to your message." });
      }
      const mime = String(ref.mime_type || "").toLowerCase();
      const name = cleanName(ref.name || ref.file_name || "chatgpt-vocal-audio");
      const audioExtension = /\.(wav|mp3|m4a|aac|ogg|oga|opus|webm|flac)$/i.test(name);
      if (!mime.startsWith("audio/") && !audioExtension) return json(res, 400, { error: "The attachment must be an audio recording (WAV, MP3, M4A, AAC, OGG, OPUS, WEBM or FLAC)." });
      const audio = await fetchOpenAIFile(downloadLink);
      if (!audio.length) return json(res, 400, { error: "The attached audio file is empty." });
      const id = randomUUID();
      const token = randomBytes(32).toString("hex");
      const tokenHash = createHash("sha256").update(token).digest("hex");
      const contentType = mime.startsWith("audio/") ? mime : "application/octet-stream";
      jobs.set(id, { audio, name, contentType, tokenHash, expiresAt: Date.now() + JOB_TTL_MS });
      const studio = new URL(STUDIO_URL);
      studio.searchParams.set("bridge", baseUrl);
      studio.searchParams.set("job", id);
      studio.searchParams.set("token", token);
      return json(res, 200, {
        success: true,
        filename: name,
        expiresInMinutes: Math.floor(JOB_TTL_MS / 60000),
        studioImportUrl: studio.toString(),
        nextStep: "Open the studio import link to load this vocal. The studio will analyse it automatically; then tap Create my finished song."
      });
    } catch (error) {
      return json(res, error.status || 502, { error: error.message || "Could not import this vocal recording." });
    }
  }
  const fileMatch = url.pathname.match(/^\/v1\/jobs\/([0-9a-f-]+)\/file$/i);
  if (req.method === "GET" && fileMatch) {
    const job = jobs.get(fileMatch[1]);
    if (!job || job.expiresAt < Date.now()) {
      jobs.delete(fileMatch[1]);
      return json(res, 404, { error: "This vocal import has expired. Send the recording to the Producer GPT again." });
    }
    const suppliedHash = createHash("sha256").update(url.searchParams.get("token") || "").digest("hex");
    if (!safeEqual(suppliedHash, job.tokenHash)) return json(res, 401, { error: "Invalid or expired import link." });
    res.writeHead(200, {
      "Content-Type": job.contentType,
      "Content-Length": job.audio.length,
      "Content-Disposition": 'attachment; filename="' + job.name.replace(/["\\]/g, "_") + '"',
      "Cache-Control": "no-store"
    });
    return res.end(job.audio);
  }
  return json(res, 404, { error: "Route not found." });
});

setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs) if (job.expiresAt < now) jobs.delete(id);
}, 60_000).unref();

server.listen(PORT, "0.0.0.0", () => {
  console.log("Holy Saint AutoBeat Bridge listening on port " + PORT);
});
