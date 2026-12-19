import "./styles.css";
import { analyseAudio } from "./audio-analysis.js";
import { GrooveEngine } from "./arrangement-engine.js";
const $ = id => document.getElementById(id);
let recorder,stream,chunks=[],audioContext,analyser,meterFrame,timerFrame,startedAt,recordingBlob,playbackUrl,lastTempo=112,hasAnalysis=false,tapTimes=[];
const grooveEngine=new GrooveEngine();
const recordButton=$("record-button"),stopButton=$("stop-button"),analyseButton=$("analyse-button"),playback=$("playback");
const formatTime=s=>String(Math.floor(s/60)).padStart(2,"0")+":"+String(Math.floor(s%60)).padStart(2,"0");
function updateTimer(){$("timer").textContent=formatTime((Date.now()-startedAt)/1000);timerFrame=requestAnimationFrame(updateTimer)}
function monitorInput(){if(!analyser)return;const data=new Uint8Array(analyser.fftSize);analyser.getByteTimeDomainData(data);let sum=0;for(const v of data){const x=(v-128)/128;sum+=x*x}$("input-meter").style.width=Math.min(100,Math.sqrt(sum/data.length)*260)+"%";meterFrame=requestAnimationFrame(monitorInput)}
async function startRecording(){try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});audioContext=new AudioContext();const source=audioContext.createMediaStreamSource(stream);analyser=audioContext.createAnalyser();analyser.fftSize=1024;source.connect(analyser);const mimeType=["audio/webm;codecs=opus","audio/webm","audio/mp4"].find(t=>MediaRecorder.isTypeSupported(t));recorder=new MediaRecorder(stream,mimeType?{mimeType}:undefined);chunks=[];recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};recorder.onstop=finishRecording;recorder.start(250);startedAt=Date.now();updateTimer();monitorInput();recordButton.disabled=true;recordButton.classList.add("recording");recordButton.innerHTML="<span></span> Recording…";stopButton.disabled=false;analyseButton.disabled=true;$("recording-status").textContent="Recording";$("record-hint").textContent="Sing naturally. Keep a steady distance from your microphone."}catch(e){$("recording-status").textContent="Microphone unavailable";$("record-hint").textContent=e.message||"Check browser microphone permissions."}}
function finishRecording(){recordingBlob=new Blob(chunks,{type:recorder.mimeType||"audio/webm"});if(playbackUrl)URL.revokeObjectURL(playbackUrl);playbackUrl=URL.createObjectURL(recordingBlob);playback.src=playbackUrl;playback.hidden=false;const ext=recordingBlob.type.includes("mp4")?"m4a":"webm";$("download-link").href=playbackUrl;$("download-link").download="holy-saint-vocal-take."+ext;$("download-link").hidden=false;analyseButton.disabled=false;$("length-value").textContent=formatTime((Date.now()-startedAt)/1000);$("recording-status").textContent="Take ready";$("record-hint").textContent="Download the recording to keep a copy.";recordButton.disabled=false;recordButton.classList.remove("recording");recordButton.innerHTML="<span></span> Record again";stopButton.disabled=true;$("input-meter").style.width="0";cancelAnimationFrame(meterFrame);cancelAnimationFrame(timerFrame);stream?.getTracks().forEach(t=>t.stop());audioContext?.close()}
function stopRecording(){if(recorder?.state==="recording")recorder.stop()}
async function runAnalysis(){if(!recordingBlob)return;analyseButton.disabled=true;$("analysis-status").textContent="Analysing…";try{const r=await analyseAudio(recordingBlob);$("tempo-value").innerHTML=r.tempo?r.tempo+" <small>BPM</small>":"Unclear";if(r.tempo){lastTempo=r.tempo<80?Math.min(180,r.tempo*2):r.tempo;$("groove-tempo").value=lastTempo;$("groove-tempo-value").textContent=lastTempo+" BPM";hasAnalysis=true;}$("pitch-value").textContent=r.pitchName||"Unclear";$("analysis-status").textContent="Analysis complete";$("analysis-note").textContent=r.note}catch(e){$("analysis-status").textContent="Analysis failed";$("analysis-note").textContent=e.message||"Could not analyse this recording."}finally{analyseButton.disabled=false}}
const groovePlay=$("groove-play"),grooveStop=$("groove-stop"),grooveTempo=$("groove-tempo"),grooveStyle=$("groove-style");
grooveTempo.addEventListener("input",()=> $("groove-tempo-value").textContent=grooveTempo.value+" BPM");
const tapButton=$("tap-tempo-button");
tapButton.addEventListener("click",()=>{
  const now=performance.now();
  if(tapTimes.length&&now-tapTimes[tapTimes.length-1]>2200)tapTimes=[];
  tapTimes.push(now);
  if(tapTimes.length>6)tapTimes.shift();
  if(tapTimes.length>=4){
    const intervals=[];for(let i=1;i<tapTimes.length;i++)intervals.push(tapTimes[i]-tapTimes[i-1]);
    intervals.sort((a,b)=>a-b);
    const mid=Math.floor(intervals.length/2);
    const beatMs=intervals.length%2?intervals[mid]:(intervals[mid-1]+intervals[mid])/2;
    const bpm=Math.round(60000/beatMs);
    if(bpm>=60&&bpm<=200){
      grooveTempo.value=bpm;$("groove-tempo-value").textContent=bpm+" BPM";
      $("tap-tempo-note").textContent="Tap tempo set to "+bpm+" BPM. Tap again if it doesn't feel right.";
    }else $("tap-tempo-note").textContent="That tap speed is outside 60–200 BPM. Try tapping the main beat more steadily.";
  }else $("tap-tempo-note").textContent="Keep tapping the main beat… "+tapTimes.length+"/4";
});
const matchButton=$("match-vocal-button");
matchButton.addEventListener("click",async()=>{
  if(!recordingBlob){$("groove-status").textContent="Record a vocal first";$("groove-note").textContent="Record your singing, then analyse it before matching the groove.";return;}
  if(!hasAnalysis){$("groove-status").textContent="Analyse your vocal first";$("groove-note").textContent="Tap “Analyse my recording” in Step 02, then build the matching groove.";return;}
  matchButton.disabled=true;groovePlay.disabled=true;
  $("groove-status").textContent="Building vocal-matched groove…";
  $("groove-note").textContent="Loading the selected African instruments at your analysed tempo.";
  try{
    grooveEngine.stop();playback.pause();playback.currentTime=0;
    await grooveEngine.start({bpm:grooveTempo.value,style:grooveStyle.value});
    await playback.play();
    grooveStop.disabled=false;
    $("groove-status").textContent="Playing with your vocal";
    $("groove-note").textContent="Your recorded vocal is playing with the selected groove at "+grooveTempo.value+" BPM. This first matching stage uses estimated tempo; melody and chord matching are future upgrades.";
  }catch(e){
    grooveEngine.stop();groovePlay.disabled=false;grooveStop.disabled=true;
    $("groove-status").textContent="Could not start matched playback";
    $("groove-note").textContent=e.message||"Try playing the groove again.";
  }finally{matchButton.disabled=false;}
});

groovePlay.addEventListener("click",async()=>{groovePlay.disabled=true;$("groove-status").textContent="Loading instruments…";$("groove-note").textContent="Preparing sampled instruments. The first load may take a little while.";try{await grooveEngine.start({bpm:grooveTempo.value,style:grooveStyle.value});grooveStop.disabled=false;$("groove-status").textContent="Playing preview";$("groove-note").textContent="Sampled melodic instruments are playing with the African drum pattern. Try another style after stopping."}catch(e){groovePlay.disabled=false;$("groove-status").textContent="Could not load instruments";$("groove-note").textContent=e.message||"Check your internet connection and try again."}});
grooveStop.addEventListener("click",()=>{grooveEngine.stop();playback.pause();groovePlay.disabled=false;grooveStop.disabled=true;$("groove-status").textContent="Preview stopped";$("groove-note").textContent="Choose a style and play again. Previously loaded instrument files may be served from your browser cache."});
recordButton.addEventListener("click",startRecording);stopButton.addEventListener("click",stopRecording);analyseButton.addEventListener("click",runAnalysis);
$("connection-status").textContent=navigator.onLine?"ONLINE":"OFFLINE";window.addEventListener("online",()=>$("connection-status").textContent="ONLINE");window.addEventListener("offline",()=>$("connection-status").textContent="OFFLINE");
if("serviceWorker"in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register(import.meta.env.BASE_URL+"sw.js").catch(()=>{}));