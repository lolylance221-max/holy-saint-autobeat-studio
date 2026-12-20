import http from "node:http";
import { File } from "node:buffer";
import { Client, handle_file } from "@gradio/client";
import { randomBytes, randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { handleKieRequest } from "./kie.js";

const PORT = Number(process.env.PORT || 10000);
const STUDIO_URL = process.env.STUDIO_URL || "https://lolylance221-max.github.io/holy-saint-autobeat-studio/";
const API_TOKEN = process.env.STUDIO_API_TOKEN || "";
const ACE_SPACE_ID = process.env.ACE_SPACE_ID || "ACE-Music/Ace-Step-v1.5";
const ACE_SPACE_HOST = process.env.ACE_SPACE_HOST || "https://ace-music-ace-step-v1-5.hf.space";
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const JOB_TTL_MS = 30 * 60 * 1000;
const jobs = new Map();
const aceJobs = new Map();
let aceClientPromise = null;
function getAceClient() {
  if (!aceClientPromise) aceClientPromise = Client.connect(ACE_SPACE_ID, process.env.HF_TOKEN ? { hf_token: process.env.HF_TOKEN } : {}).catch(error => { aceClientPromise = null; throw error; });
  return aceClientPromise;
}
function findAudioRef(value, depth = 0) {
  if (depth > 8 || value == null) return null;
  if (typeof value === "string") return /^https?:\/\//i.test(value) || value.startsWith("/tmp/") || value.startsWith("/gradio_api/file=") || value.startsWith("/file=") ? { path: value } : null;
  if (Array.isArray(value)) { for (const item of value) { const found = findAudioRef(item, depth + 1); if (found) return found; } return null; }
  if (typeof value === "object") {
    if (typeof value.url === "string" || typeof value.path === "string") return value;
    for (const item of Object.values(value)) { const found = findAudioRef(item, depth + 1); if (found) return found; }
  }
  return null;
}
async function runAceGeneration(job, input) {
  try {
    job.status = "connecting";
    const app = await getAceClient();
    const dependency = (app.config?.dependencies || []).find(item => item.api_name === "generation_wrapper");
    if (!dependency) throw new Error("The ACE-Step Space does not expose generation_wrapper.");
    const components = new Map((app.config.components || []).map(item => [item.id, item]));
    const audio = Buffer.from(input.audioBase64, "base64");
    if (!audio.length) throw new Error("The uploaded vocal is empty.");
    if (audio.length > 40 * 1024 * 1024) throw new Error("The vocal exceeds the 40 MB upload limit.");
    const sourceBlob = new File([audio], input.fileName || "holy-saint-vocal.wav", { type: input.mimeType || "audio/wav" });
    const sourceFile = handle_file(sourceBlob);
    // The older official ACE-Step Space lazily loads the standard Turbo model.
    // Its generation_wrapper input order is stable and documented by the Space.
    const values = (dependency.inputs || []).map((id, index) => {
      const props = components.get(id)?.props || {};
      const defaultValue = props.value ?? null;
      if (index === 0) return "acestep-v15-turbo"; // selected_model: avoid the newer XL startup path
      if (index === 1) return "custom";             // generation_mode
      if (index === 2) return "";                   // simple_query_input
      if (index === 3) return "en";                 // simple_vocal_language
      const arg = index - 4;
      switch (arg) {
        case 0: return input.prompt;                 // captions
        case 1: return "[Instrumental]";             // lyrics / instrumental hint
        case 2: return input.bpm || 112;             // bpm
        case 3: return input.key || "";               // key_scale
        case 5: return "unknown";                    // vocal_language
        case 6: return 8;                            // turbo inference steps
        case 9: return -1;                           // random seed
        case 10: return null;                         // reference_audio
        case 11: return Math.max(10, Math.min(600, Math.round(input.duration || 180)));
        case 12: return 1;                           // batch_size
        case 13: return sourceFile;                  // src_audio
        case 14: return "";                          // audio_code_string
        case 17: return "Create an instrumental backing arrangement for the supplied vocal. Preserve its melody and phrasing as a guide. Do not generate lead vocals, choir, lyrics, or spoken words. " + input.prompt;
        case 18: return 0.55;                        // cover strength: preserve source phrasing, allow new backing
        case 19: return "cover";                     // task_type
        case 26: return "mp3";                       // audio_format
        case 43: return defaultValue; // keep the Space-provided valid instrument category
        default: return defaultValue;
      }
    });
    job.status = "generating";
    const result = await app.predict("/generation_wrapper", values);
    const resultData = Array.isArray(result?.data) ? result.data : [];
    // Prefer outputs explicitly labelled as generated audio/music before scanning
    // all outputs. This avoids mistaking a preview image or diagnostic URL for audio.
    const outputIds = dependency.outputs || [];
    const audioOutputIndexes = resultData.map((item, index) => {
      const component = components.get(outputIds[index]);
      const label = String(component?.props?.label || component?.props?.name || component?.type || "");
      return /audio|music|sound|wav|mp3/i.test(label) ? index : -1;
    }).filter(index => index >= 0);
    let audioRef = null;
    for (const index of audioOutputIndexes) {
      audioRef = findAudioRef(resultData[index]);
      if (audioRef) break;
    }
    if (!audioRef) audioRef = findAudioRef(resultData);
    if (!audioRef) {
      const shape = resultData.map((item, index) => {
        const component = components.get(outputIds[index]);
        const label = component?.props?.label || component?.props?.name || component?.type || "output";
        if (item == null) return index + "[" + label + "]:null";
        if (typeof item === "string") return index + "[" + label + "]:string(" + item.slice(0, 180).replace(/\\s+/g, " ") + ")";
        if (Array.isArray(item)) return index + "[" + label + "]:array(" + item.length + ")";
        if (typeof item === "object") return index + "[" + label + "]:object(type=" + (item.__type__ || "none") + ";keys=" + Object.keys(item).slice(0, 12).join(",") + ")";
        return index + "[" + label + "]:" + typeof item;
      }).join("; ");
      throw new Error("ACE-Step returned " + resultData.length + " outputs but no downloadable audio path was found. Output shape: " + (shape || "empty response"));
    }
    const modelBase = ACE_SPACE_HOST;
    let audioUrl = audioRef.url || audioRef.path;
    if (audioUrl.startsWith("/tmp/")) audioUrl = modelBase + "/gradio_api/file=" + encodeURIComponent(audioUrl);
    else if (audioUrl.startsWith("/file=") || audioUrl.startsWith("/gradio_api/file=")) audioUrl = modelBase + audioUrl;
    job.status = "downloading";
    const response = await fetch(audioUrl, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error("ACE-Step audio download failed (HTTP " + response.status + ").");
    const downloadedType = String(response.headers.get("content-type") || "").toLowerCase();
    if (downloadedType && !downloadedType.startsWith("audio/") && !downloadedType.includes("octet-stream")) {
      throw new Error("ACE-Step returned a non-audio file (" + downloadedType.split(";")[0] + ").");
    }
    const declaredAudioLength = Number(response.headers.get("content-length") || 0);
    if (declaredAudioLength > 100 * 1024 * 1024) throw new Error("ACE-Step audio exceeds the 100 MB download limit.");
    const output = Buffer.from(await response.arrayBuffer());
    if (!output.length) throw new Error("ACE-Step returned an empty audio file.");
    if (output.length > 100 * 1024 * 1024) throw new Error("ACE-Step audio exceeds the 100 MB download limit.");
    job.audio = output;
    job.contentType = response.headers.get("content-type") || "audio/mpeg";
    job.status = "succeeded";
  } catch (error) {
    job.status = "failed";
    job.error = error?.message || "ACE-Step generation failed.";
  }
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
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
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
                      items: {
                        type: "object",
                        properties: {
                          download_link: { type: "string", format: "uri" },
                          download_url: { type: "string", format: "uri" },
                          mime_type: { type: "string" },
                          name: { type: "string" },
                          file_name: { type: "string" }
                        },
                        anyOf: [{ required: ["download_link"] }, { required: ["download_url"] }],
                        additionalProperties: true
                      },
                      description: "The user's attached singing/vocal audio file reference. Pass the reference object provided by ChatGPT without modifying it."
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
    return json(res, 200, { ok: true, service: "holy-saint-autobeat-bridge", activeJobs: jobs.size + [...aceJobs.values()].filter(item => ["queued", "connecting", "generating", "downloading"].includes(item.status)).length, configured: Boolean(API_TOKEN), aceProviderConfigured: Boolean(ACE_SPACE_ID && ACE_SPACE_HOST), hfTokenConfigured: Boolean(process.env.HF_TOKEN) });
  }
  if (req.method === "GET" && url.pathname === "/openapi.json") {
    return json(res, 200, openApiDocument(baseUrl));
  }
  if (req.method === "GET" && url.pathname === "/v1/ace/health") {
    try {
      const app = await getAceClient();
      const hasGeneration = (app.config?.dependencies || []).some(item => item.api_name === "generation_wrapper");
      return json(res, 200, {
        ok: true,
        provider: "ACE-Step 1.5",
        spaceId: ACE_SPACE_ID,
        spaceHost: ACE_SPACE_HOST,
        modelInitialization: "not_verified",
        modelInitializationNote: "The Space config confirms API connectivity only. A successful generation is required to verify that model weights and encoders are loaded.",
        hfTokenConfigured: Boolean(process.env.HF_TOKEN),
        spaceConnected: true,
        generationEndpointAvailable: hasGeneration
      });
    } catch (error) {
      return json(res, 502, {
        ok: false,
        provider: "ACE-Step 1.5",
        spaceId: ACE_SPACE_ID,
        spaceHost: ACE_SPACE_HOST,
        hfTokenConfigured: Boolean(process.env.HF_TOKEN),
        spaceConnected: false,
        error: error?.message || "Could not connect to ACE-Step."
      });
    }
  }
  // Server-side Gradio proxy: avoids cross-origin model requests from mobile browsers.
  if (req.method === "POST" && url.pathname === "/v1/ace/generate") {
    if ((req.headers.origin || "") !== "https://lolylance221-max.github.io") return json(res, 403, { error: "Origin not allowed." });
    try {
      const body = await readJson(req, 55 * 1024 * 1024);
      if (typeof body.audioBase64 !== "string" || body.audioBase64.length > 54 * 1024 * 1024) return json(res, 400, { error: "Missing vocal audio or upload too large." });
      const activeAceJobs = [...aceJobs.values()].filter(item => ["queued", "connecting", "generating", "downloading"].includes(item.status)).length;
      if (activeAceJobs >= 2) return json(res, 429, { error: "The studio is already processing two AI generations. Please wait for one to finish." });
      const id = randomUUID();
      const job = { status: "queued", error: null, audio: null, contentType: "audio/mpeg", createdAt: Date.now() };
      aceJobs.set(id, job);
      runAceGeneration(job, body);
      return json(res, 202, { job_id: id, status: job.status });
    } catch (error) {
      return json(res, error.status || 400, { error: error.message || "Could not start ACE-Step generation." });
    }
  }
  const aceJobMatch = url.pathname.match(/^\/v1\/ace\/jobs\/([a-f0-9-]+)$/i);
  if (req.method === "GET" && aceJobMatch) {
    const job = aceJobs.get(aceJobMatch[1]);
    if (!job) return json(res, 404, { error: "ACE-Step job not found or expired." });
    return json(res, 200, { status: job.status, error: job.error || null });
  }
  if (req.method === "GET" && url.pathname === "/v1/ace/audio") {
    const job = aceJobs.get(url.searchParams.get("job") || "");
    if (!job || job.status !== "succeeded" || !job.audio) return json(res, 404, { error: "Generated audio is not ready." });
    res.writeHead(200, { "Content-Type": job.contentType, "Content-Length": job.audio.length, "Cache-Control": "no-store" });
    return res.end(job.audio);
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
  if (url.pathname.startsWith("/v1/kie/")) {
    const handled = await handleKieRequest(req, res, url);
    if (handled) return;
  }
  return json(res, 404, { error: "Route not found." });
});

setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs) if (job.expiresAt < now) jobs.delete(id);
  for (const [id, job] of aceJobs) if (now - job.createdAt > JOB_TTL_MS) aceJobs.delete(id);
}, 60_000).unref();

server.listen(PORT, "0.0.0.0", () => {
  console.log("Holy Saint AutoBeat Bridge listening on port " + PORT);
});
