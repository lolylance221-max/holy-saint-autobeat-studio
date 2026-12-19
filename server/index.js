import http from "node:http";
import { randomBytes, randomUUID, createHash, timingSafeEqual } from "node:crypto";

const PORT = Number(process.env.PORT || 10000);
const STUDIO_URL = process.env.STUDIO_URL || "https://lolylance221-max.github.io/holy-saint-autobeat-studio/";
const API_TOKEN = process.env.STUDIO_API_TOKEN || "";
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const JOB_TTL_MS = 30 * 60 * 1000;
const jobs = new Map();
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
  if (req.method === "GET" && url.pathname === "/v1/model-info") {
    try {
      const modelBase = process.env.ACESTEP_SPACE_URL || "https://ace-music-ace-step-v1-5.hf.space";
      const response = await fetch(modelBase + "/config", { signal: AbortSignal.timeout(20000) });
      if (!response.ok) return json(res, 502, { error: "The public ACE-Step Space did not return its Gradio configuration.", upstreamStatus: response.status });
      const config = await response.json();
      const components = new Map((config.components || []).map(item => [item.id, item]));
      const endpoints = (config.dependencies || []).filter(dep => dep.api_name).map(dep => ({
        api_name: dep.api_name,
        inputs: (dep.inputs || []).map(id => {
          const c = components.get(id);
          return { id, type: c?.type || "unknown", label: c?.props?.label || c?.props?.name || "", component: c?.component || "" };
        }),
        outputs: (dep.outputs || []).map(id => {
          const c = components.get(id);
          return { id, type: c?.type || "unknown", label: c?.props?.label || c?.props?.name || "", component: c?.component || "" };
        })
      }));
      return json(res, 200, { ok: true, model: "ACE-Step 1.5", space: modelBase, version: config.version || null, endpoints });
    } catch (error) {
      return json(res, 502, { error: "Could not inspect the ACE-Step Space API.", detail: error.message });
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
