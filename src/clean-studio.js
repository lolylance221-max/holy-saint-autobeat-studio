import "./clean-studio.css";

const BRIDGE = "https://holy-saint-autobeat-bridge.onrender.com";
const $ = id => document.getElementById(id);
let vocalBlob = null;
let recorder = null;
let recordStream = null;
let chunks = [];
let sourceUrl = null;
let resultUrl = null;
let busy = false;

function say(id, message) { $(id).textContent = message; }
function formatTime(seconds) {
  const m = Math.floor(seconds / 60), s = Math.floor(seconds % 60);
  return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
}
function setConnection(text) { $("connection").textContent = text; }

async function api(path, options = {}) {
  const response = await fetch(BRIDGE + path, options);
  let data;
  try { data = await response.json(); } catch { throw new Error("The studio server returned an unreadable response."); }
  if (!response.ok) throw new Error(data.error || "Studio server error (" + response.status + ").");
  return data;
}
async function checkProvider() {
  try {
    setConnection("CONNECTING");
    const result = await api("/v1/kie/health");
    if (!result.configured) {
      say("provider-state", "API key needed");
      say("credit-note", "The neural engine is ready to connect, but the KIE_API_KEY secret has not yet been added to the studio server. No generation will run until it is configured.");
      setConnection("CLOUD NOT CONFIGURED");
      $("build").disabled = true;
      return;
    }
    say("provider-state", "Kie.ai connected");
    say("credit-note", "Available balance: " + result.credits + " credits. Each accompaniment generation uses 12 credits (about $0.06). The studio checks your balance before submitting and will not automatically top up.");
    setConnection("CLOUD ONLINE");
    $("build").disabled = !vocalBlob || result.credits < 12;
    if (result.credits < 12) say("build-state", "Your Kie.ai balance is below 12 credits. Add credits only if you choose to; this app will not purchase them.");
  } catch (error) {
    say("provider-state", "Cloud unavailable");
    say("credit-note", error.message + " The Render bridge may be waking up; refresh in a moment.");
    setConnection("CLOUD OFFLINE");
    $("build").disabled = true;
  }
}

function loadVocal(blob, name) {
  if (!blob) return;
  vocalBlob = blob;
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  sourceUrl = URL.createObjectURL(blob);
  $("source-player").src = sourceUrl;
  $("source-player").hidden = false;
  $("source-name").textContent = name + " · " + formatTime(0) + " (loaded)";
  say("input-state", "Vocal ready");
  $("build").disabled = false;
  checkProvider();
}
$("vocal-file").addEventListener("change", event => {
  const file = event.target.files?.[0];
  if (file) loadVocal(file, file.name);
  event.target.value = "";
});

$("record").addEventListener("click", async () => {
  try {
    recordStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const types = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
    const mime = types.find(type => MediaRecorder.isTypeSupported(type));
    recorder = new MediaRecorder(recordStream, mime ? { mimeType: mime } : undefined);
    chunks = [];
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => {
      recordStream?.getTracks().forEach(track => track.stop());
      const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
      loadVocal(blob, "Microphone recording");
    };
    recorder.start(250);
    $("record").disabled = true;
    $("stop-record").disabled = false;
    say("input-state", "Recording…");
  } catch (error) {
    say("input-state", error.message || "Microphone permission was denied.");
  }
});
$("stop-record").addEventListener("click", () => {
  if (recorder?.state === "recording") recorder.stop();
  $("record").disabled = false;
  $("stop-record").disabled = true;
});

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(new Error("Could not read the vocal file."));
    reader.readAsDataURL(blob);
  });
}
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function generate() {
  if (!vocalBlob || busy) return;
  busy = true;
  $("build").disabled = true;
  say("input-state", "Preparing your vocal…");
  say("mix-state", "Generation in progress");
  say("build-state", "Uploading your vocal securely to the neural music service…");
  try {
    const audioBase64 = await toBase64(vocalBlob);
    const started = await api("/v1/kie/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        audioBase64,
        fileName: vocalBlob.name || "holy-saint-vocal.webm",
        mimeType: vocalBlob.type || "audio/webm",
        style: $("style").value,
        energy: $("energy").value,
        title: $("title").value.trim() || "Holy Saint Vocal Backing"
      })
    });
    const taskId = started.taskId;
    if (!taskId) throw new Error("The neural service did not return a task ID.");
    say("input-state", "Vocal uploaded");
    say("build-state", "Neural generation started. Your task is queued; this can take a few minutes. Please keep this page open.");
    let completed = false;
    for (let attempt = 0; attempt < 120; attempt++) {
      await sleep(5000);
      const status = await api("/v1/kie/jobs/" + encodeURIComponent(taskId));
      if (status.status === "success" && status.audioReady) {
        completed = true;
        break;
      }
      if (status.status === "failed") throw new Error(status.error || "The neural generation failed.");
      const progress = status.progress == null ? "" : " (" + status.progress + "%)";
      say("build-state", "Neural model is " + status.status + progress + ". Please wait…");
    }
    if (!completed) throw new Error("Generation is taking longer than expected. Your task ID is " + taskId + ". You can try checking again later.");
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = BRIDGE + "/v1/kie/audio/" + encodeURIComponent(taskId);
    $("mix-player").src = resultUrl;
    $("mix-player").hidden = false;
    $("download").href = resultUrl;
    $("download").hidden = false;
    $("mix-state").textContent = "Ready to listen";
    say("input-state", "Vocal preserved");
    say("build-state", "Your neural AI result is ready. Listen before downloading.");
    await checkProvider();
  } catch (error) {
    say("mix-state", "Generation stopped");
    say("build-state", error.message || "Could not generate accompaniment.");
  } finally {
    busy = false;
    $("build").disabled = !vocalBlob;
    if ($("provider-state").textContent === "API key needed" || $("provider-state").textContent === "Cloud unavailable") $("build").disabled = true;
  }
}
$("build").addEventListener("click", generate);
$("connection").textContent = "CONNECTING";
checkProvider();
window.addEventListener("online", checkProvider);
window.addEventListener("offline", () => setConnection("OFFLINE"));
