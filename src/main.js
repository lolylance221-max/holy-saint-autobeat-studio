import "./styles.css";
import { analyseAudio } from "./audio-analysis.js";
import { createAIProducerPlan } from "./ai-producer.js";
import { GrooveEngine } from "./arrangement-engine.js";
import JSZip from "jszip";
import { processVocal, correctVocalPitch } from "./vocal-processing.js";
import { createMidiSequencer } from "./midi-sequencer.js";
import { inspectWavBlob, formatAudioQuality } from "./audio-quality.js";
const $ = id => document.getElementById(id);
function updateConnectionStatus(){
  const status=$("connection-status");
  if(status)status.textContent=navigator.onLine?"ONLINE":"OFFLINE";
}
updateConnectionStatus();
window.addEventListener("online",updateConnectionStatus);
window.addEventListener("offline",updateConnectionStatus);
let recorder,stream,chunks=[],audioContext,analyser,meterFrame,timerFrame,startedAt,recordingBlob,playbackUrl,lastTempo=112,lastDurationSeconds=0,hasAnalysis=false,lastKeyRoot=0,lastKeyMode="major",lastMelodyMidi=[],lastMelodyEvents=[],lastVocalOnsets=[],decodedVocalBuffer=null;
let clipStart=0,clipEnd=0,clipOffset=0,waveformPeaks=null,timelinePlayhead=null;
let audioTracks=[],extraRecorder=null,extraStream=null,extraChunks=[];
const midiSequencer=createMidiSequencer($("midi-roll"),{instrumentSelect:$("midi-instrument"),onChange:notes=>{const out=$("midi-note-count");if(out)out.textContent=notes.length+" notes";}});

const rackRows=["kick","snare","hat","shaker"];
const rackDefaults={kick:[0,6,10,14],snare:[4,12],hat:[0,2,4,6,8,10,12,14],shaker:[3,11,15]};
let drumPattern=Object.fromEntries(rackRows.map(name=>[name,[...rackDefaults[name]]]));
function renderChannelRack(){
 const host=$("channel-rack");if(!host)return;host.innerHTML="";
 const labels={kick:"KICK",snare:"SNARE",hat:"CLOSED HAT",shaker:"SHAKER"};
 for(const name of rackRows){
  const row=document.createElement("div");row.className="rack-row";
  const label=document.createElement("span");label.className="rack-name";label.textContent=labels[name];row.appendChild(label);
  for(let step=0;step<16;step++){
   const button=document.createElement("button");button.type="button";button.className="rack-step"+(step%4===0?" beat":"")+(drumPattern[name].includes(step)?" active":"");button.textContent=String(step+1);button.setAttribute("aria-label",labels[name]+" step "+(step+1));button.setAttribute("aria-pressed",drumPattern[name].includes(step)?"true":"false");
   button.addEventListener("click",()=>{const set=new Set(drumPattern[name]);if(set.has(step))set.delete(step);else set.add(step);drumPattern[name]=[...set].sort((a,b)=>a-b);renderChannelRack();});
   row.appendChild(button);
  }
  host.appendChild(row);
 }
 const total=rackRows.reduce((sum,name)=>sum+drumPattern[name].length,0);
 $("rack-count").textContent=total+" active drum hits across four channels. Changes apply to beat preview and song export.";
}
function getDrumPattern(){return Object.fromEntries(rackRows.map(name=>[name,[...drumPattern[name]]]));}
$("rack-clear")?.addEventListener("click",()=>{drumPattern=Object.fromEntries(rackRows.map(name=>[name,[]]));renderChannelRack();});
$("rack-default")?.addEventListener("click",()=>{const style=activeStyle();const defaults={afrobeats:{kick:[0,6,10,14],snare:[4,12],hat:[0,2,4,6,8,10,12,14],shaker:[3,11,15]},amapiano:{kick:[0,7,10,14],snare:[4,12],hat:[0,2,4,6,8,10,12,14],shaker:[3,11,15]},highlife:{kick:[0,8],snare:[4,12],hat:[2,6,10,14],shaker:[3,7,11,15]},gospel:{kick:[0,6,8,14],snare:[4,12],hat:[2,6,10,14],shaker:[3,7,11,15]}};drumPattern=JSON.parse(JSON.stringify(defaults[style]||defaults.afrobeats));renderChannelRack();});
renderChannelRack();

$("midi-clear")?.addEventListener("click",()=>midiSequencer.clear());
$("midi-export")?.addEventListener("click",()=>{try{const url=URL.createObjectURL(midiSequencer.exportMidi()),a=document.createElement("a");a.href=url;a.download="holy-saint-midi-arrangement.mid";a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);$("midi-file-status").textContent="MIDI file exported.";}catch(e){$("midi-file-status").textContent=e.message;}});
$("midi-import-file")?.addEventListener("change",async e=>{const file=e.target.files?.[0];if(!file)return;try{const count=await midiSequencer.importMidi(await file.arrayBuffer());$("midi-file-status").textContent=count+" MIDI notes imported into the four-bar piano roll.";}catch(error){$("midi-file-status").textContent=error.message||"Could not import this MIDI file.";}e.target.value="";});
const effectIds=["effect-reverb","effect-delay","effect-tone","effect-bass","effect-mid","effect-treble"];
function getEffects(){return {reverb:Number($("effect-reverb")?.value||0)/100,delay:Number($("effect-delay")?.value||0)/100,tone:Number($("effect-tone")?.value||0),bass:Number($("effect-bass")?.value||0),mid:Number($("effect-mid")?.value||0),treble:Number($("effect-treble")?.value||0)};}
function syncEffectLabels(){
  $("effect-reverb-value").textContent=$("effect-reverb").value+"%";
  $("effect-delay-value").textContent=$("effect-delay").value+"%";
  $("effect-tone-value").textContent=$("effect-tone").value+" dB";
  for(const band of ["bass","mid","treble"])if($( "effect-"+band+"-value"))$("effect-"+band+"-value").textContent=$("effect-"+band).value+" dB";
}
effectIds.forEach(id=>$(id)?.addEventListener("input",syncEffectLabels));syncEffectLabels();
let vocalClips=[],selectedClipId=null,nextClipNumber=1;
function selectedClip(){return vocalClips.find(clip=>clip.id===selectedClipId)||vocalClips[0]||null;}
function syncSelectedClip(){
  const clip=selectedClip();if(!clip)return;
  selectedClipId=clip.id;clipStart=clip.start;clipEnd=clip.end;clipOffset=clip.offset;
}
function refreshClipList(){
  const host=$("clip-list");if(!host)return;
  host.innerHTML="";
  vocalClips.forEach((clip,index)=>{
    const button=document.createElement("button");button.type="button";button.className="clip-chip"+(clip.id===selectedClipId?" active":"");
    button.textContent="Clip "+(index+1)+" · "+clip.start.toFixed(2)+"–"+clip.end.toFixed(2)+"s · at "+clip.offset.toFixed(2)+"s";
    button.addEventListener("click",()=>{selectedClipId=clip.id;syncSelectedClip();syncTimeline();});
    host.appendChild(button);
  });
}
function setInitialClip(duration){
  vocalClips=[{id:"clip-"+(nextClipNumber++),start:0,end:duration,offset:0}];selectedClipId=vocalClips[0].id;syncSelectedClip();refreshClipList();
}
function exportClipList(){
  return vocalClips.map(clip=>({id:clip.id,start:clip.start,end:clip.end,offset:clip.offset}));
}
const grooveEngine=new GrooveEngine();
function renderAudioTrackList(){
  const host=$("audio-track-list");if(!host)return;host.innerHTML="";
  audioTracks.forEach(track=>{
    const row=document.createElement("div");row.className="audio-track-row";
    const heading=document.createElement("strong");heading.textContent=track.name;row.appendChild(heading);
    const offsetLabel=document.createElement("label");offsetLabel.textContent="Start (s) ";
    const offset=document.createElement("input");offset.type="number";offset.min="0";offset.max="300";offset.step=".1";offset.value=track.offset;offset.addEventListener("change",()=>{track.offset=Math.max(0,Math.min(300,Number(offset.value)||0));offset.value=track.offset;drawArrangementTimeline();});offsetLabel.appendChild(offset);row.appendChild(offsetLabel);
    const gainLabel=document.createElement("label");gainLabel.textContent="Level ";
    const gain=document.createElement("input");gain.type="range";gain.min="0";gain.max="150";gain.value=Math.round(track.gain*100);gain.addEventListener("input",()=>track.gain=Number(gain.value)/100);gainLabel.appendChild(gain);row.appendChild(gainLabel);
    const remove=document.createElement("button");remove.type="button";remove.className="secondary-button";remove.textContent="Remove";remove.addEventListener("click",()=>{audioTracks=audioTracks.filter(item=>item.id!==track.id);renderAudioTrackList();});row.appendChild(remove);host.appendChild(row);
  });
  $("audio-track-status").textContent=audioTracks.length+" additional audio track(s) · separate from the main vocal.";
  drawArrangementTimeline();
}
const arrangementCanvas=$("multitrack-timeline");
let arrangementRenderToken=0;
async function drawArrangementTimeline(){
  if(!arrangementCanvas)return;
  const token=++arrangementRenderToken;
  for(const track of audioTracks){
    if(!Number.isFinite(track.duration)){
      try{const decoder=new (window.AudioContext||window.webkitAudioContext)();const b=await decoder.decodeAudioData(await track.blob.arrayBuffer());track.duration=b.duration;await decoder.close();}
      catch{track.duration=0;}
    }
    if(token!==arrangementRenderToken)return;
  }
  const lanes=audioTracks.length+1,h=lanes*58+8;arrangementCanvas.height=h;
  const ctx=arrangementCanvas.getContext("2d"),w=arrangementCanvas.width;
  const duration=Math.max(4,lastDurationSeconds,...vocalClips.map(c=>c.offset+c.end-c.start),...audioTracks.map(t=>t.offset+(t.duration||0)),30);
  ctx.fillStyle="#101528";ctx.fillRect(0,0,w,h);
  for(let s=0;s<=duration;s+=Math.max(5,Math.ceil(duration/8/5)*5)){const x=s/duration*w;ctx.strokeStyle="#343b5b";ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();ctx.fillStyle="#9ba8ce";ctx.font="10px system-ui";ctx.fillText(s+"s",x+3,10);}
  const drawLane=(y,label,clips,color)=>{ctx.fillStyle="#c8cdea";ctx.font="bold 11px system-ui";ctx.fillText(label,8,y+20);for(const c of clips){const x=Math.max(0,c.offset)/duration*w,ww=Math.max(3,(c.length||0)/duration*w);ctx.fillStyle=color;ctx.fillRect(x,y+27,Math.min(w-x,ww),22);ctx.strokeStyle="#d8d2ff";ctx.strokeRect(x,y+27,Math.min(w-x,ww),22);}};
  drawLane(0,"MAIN VOCAL",vocalClips.map(c=>({offset:c.offset,length:c.end-c.start})),"#594a91");
  audioTracks.forEach((t,i)=>drawLane((i+1)*58,t.name,[{offset:t.offset,length:t.duration||0}],"#287f80"));
}
arrangementCanvas?.addEventListener("click",event=>{
  const rect=arrangementCanvas.getBoundingClientRect(),y=(event.clientY-rect.top)/rect.height*arrangementCanvas.height;
  const lane=Math.floor(y/58)-1;if(lane<0||lane>=audioTracks.length)return;
  const rectX=(event.clientX-rect.left)/rect.width,track=audioTracks[lane];
  const duration=Math.max(30,lastDurationSeconds,...audioTracks.map(t=>t.offset+(t.duration||0)));
  track.offset=Math.max(0,Math.min(300,rectX*duration));renderAudioTrackList();drawArrangementTimeline();
});
function addAudioTrack(blob,name){
  if(audioTracks.length>=12){$("audio-track-status").textContent="Maximum of 12 extra audio tracks reached.";return;}
  audioTracks.push({id:"audio-"+Date.now()+"-"+audioTracks.length,name:name||("Audio track "+(audioTracks.length+1)),blob,offset:0,gain:1,pan:0});
  renderAudioTrackList();
}

const generateAccompanimentButton=$("generate-ai-accompaniment");
function syncGenerativeButton(){
  if(generateAccompanimentButton)generateAccompanimentButton.disabled=!recordingBlob||generateAccompanimentButton.dataset.busy==="true";
}
syncGenerativeButton();
$("use-local-producer")?.addEventListener("click",()=>{
  const producerButton=$("mix-song-button");
  if(producerButton){producerButton.scrollIntoView({behavior:"smooth",block:"center"});producerButton.focus({preventScroll:true});producerButton.click();}
});
async function generateAIBacking(){
  if(!recordingBlob){$("ai-generation-note").textContent="Record or import your lead vocal first.";return;}
  const button=$("generate-ai-accompaniment"),status=$("generative-status"),note=$("ai-generation-note");
  if(!button||button.dataset.busy==="true")return;
  button.dataset.busy="true";button.disabled=true;
  const bridge="https://holy-saint-autobeat-bridge.onrender.com";
  try{
    status.textContent="Preparing vocal upload…";
    note.textContent="Sending your vocal through the studio bridge to ACE-Step. Keep this page open.";
    const style=$("generative-style")?.value||"Nigerian Afro-gospel Amapiano instrumental backing with warm piano, energetic log drums, bass and percussion.";
    const prompt=style+" Instrumental accompaniment only; no lead singer, choir or lyrics. Create a complete backing arrangement that follows the source recording's tempo, melody and phrasing as closely as possible.";
    const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||""));reader.onerror=()=>reject(new Error("Could not read the vocal recording."));reader.readAsDataURL(recordingBlob);});
    const audioBase64=dataUrl.split(",")[1]||"";
    status.textContent="Connecting to free music model…";
    const submitted=await fetch(bridge+"/v1/ace/generate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
      audioBase64,mimeType:recordingBlob.type||"audio/wav",fileName:recordingBlob.name||"holy-saint-vocal.wav",prompt,
      bpm:Math.max(30,Math.min(300,Math.round(lastTempo||112))),
      duration:Math.max(10,Math.min(600,Math.round(lastDurationSeconds||180))),
      key:/^(Unclear|—|N\/A)$/i.test($("key-value")?.textContent||"")?"":$("key-value")?.textContent||""
    }),signal:AbortSignal.timeout(240000)});
    const submittedText=await submitted.text();
    let job;
    try{job=JSON.parse(submittedText);}catch{throw new Error("Model gateway returned an unreadable response (HTTP "+submitted.status+").");}
    if(!submitted.ok)throw new Error(job.error||"ACE-Step request failed (HTTP "+submitted.status+").");
    const jobId=job.job_id||job.task_id;
    if(!jobId)throw new Error("ACE-Step did not return a generation job ID.");
    let finished=null;
    const deadline=Date.now()+20*60*1000;
    while(Date.now()<deadline){
      await new Promise(resolve=>setTimeout(resolve,5000));
      const check=await fetch(bridge+"/v1/ace/jobs/"+encodeURIComponent(jobId),{cache:"no-store",signal:AbortSignal.timeout(45000)});
      const checkText=await check.text();let state;
      try{state=JSON.parse(checkText);}catch{throw new Error("Could not read ACE-Step job status (HTTP "+check.status+").");}
      if(!check.ok)throw new Error(state.error||"ACE-Step status check failed.");
      const phase=state.status||state.state;
      if(phase==="succeeded"||phase==="completed"||phase==="success"){finished=state.result||state;break;}
      if(phase==="failed"||phase==="error")throw new Error(state.error||state.message||"ACE-Step could not generate this accompaniment.");
      status.textContent=phase==="running"?"Generating your instrumental…":"Waiting for free GPU…";
      const eta=Number(state.eta_seconds||0);
      note.textContent=phase==="queued"?"Your vocal is in the ACE-Step queue"+(eta>0?"; estimated wait "+Math.ceil(eta/60)+" min.":"; waiting for a free GPU."):"ACE-Step is producing your instrumental. Your original vocal remains safe.";
    }
    if(!finished)throw new Error("ACE-Step is still processing after 20 minutes. Try again later; your original vocal is safe.");
    status.textContent="Downloading generated instrumental…";
    const audioResponse=await fetch(bridge+"/v1/ace/audio?job="+encodeURIComponent(jobId),{cache:"no-store",signal:AbortSignal.timeout(120000)});
    if(!audioResponse.ok)throw new Error("The model generated audio, but the studio could not download it (HTTP "+audioResponse.status+").");
    const generatedBlob=await audioResponse.blob();
    if(!generatedBlob.size)throw new Error("ACE-Step returned an empty audio file.");
    addAudioTrack(generatedBlob,"ACE-Step AI instrumental backing");
    const preview=$("ai-generated-preview");
    if(preview){if(preview.dataset.objectUrl)URL.revokeObjectURL(preview.dataset.objectUrl);const objectUrl=URL.createObjectURL(generatedBlob);preview.dataset.objectUrl=objectUrl;preview.src=objectUrl;preview.hidden=false;}
    status.textContent="Instrumental added";
    note.textContent="ACE-Step returned an instrumental track and it has been added to your arrangement. Listen with your original vocal before exporting.";
  }catch(error){
    status.textContent="Generation unavailable";
    const detail=error?.message||"The model connection failed.";
    const quotaLimited=/zerogpu|runs limit|quota|gpu quota|daily limit/i.test(detail);
    status.textContent=quotaLimited?"Free GPU quota reached":"Generation unavailable";
    note.textContent=(quotaLimited?"The free Hugging Face GPU quota is exhausted. No instrumental was generated. You can continue without paying using the on-device producer below. ":detail+" ")+ "Your original vocal is safe and has not been changed.";
    const localButton=$("use-local-producer");
    if(localButton){localButton.hidden=false;localButton.textContent=quotaLimited?"Create backing with free on-device producer":"Continue with on-device producer";}
  }finally{button.dataset.busy="false";syncGenerativeButton();}
}
generateAccompanimentButton?.addEventListener("click",generateAIBacking);

$("audio-track-files")?.addEventListener("change",event=>{
  for(const file of Array.from(event.target.files||[])){if(file.size<=150*1024*1024)addAudioTrack(file,file.name);}
  event.target.value="";
});
$("record-track-button")?.addEventListener("click",async()=>{
  const button=$("record-track-button");
  if(recorder?.state==="recording"){$("audio-track-status").textContent="Stop the main vocal recording before recording an additional track.";return;}
  button.disabled=true;
  try{
    extraStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});
    extraChunks=[];
    const mime=["audio/webm;codecs=opus","audio/webm","audio/mp4"].find(t=>MediaRecorder.isTypeSupported(t));
    extraRecorder=new MediaRecorder(extraStream,mime?{mimeType:mime}:undefined);
    extraRecorder.ondataavailable=e=>{if(e.data?.size)extraChunks.push(e.data);};
    extraRecorder.onstop=()=>{
      const blob=new Blob(extraChunks,{type:extraRecorder?.mimeType||"audio/webm"});
      if(blob.size)addAudioTrack(blob,"Recorded audio "+(audioTracks.length+1));
      extraStream?.getTracks().forEach(t=>t.stop());extraStream=null;extraRecorder=null;
      $("stop-track-button").disabled=true;button.disabled=false;button.textContent="＋ Record extra track";
    };
    extraRecorder.start(250);$("stop-track-button").disabled=false;button.textContent="Recording extra track…";
  }catch(error){$("audio-track-status").textContent=error.message||"Could not start microphone recording.";button.disabled=false;}
});
$("stop-track-button")?.addEventListener("click",()=>{if(extraRecorder&&extraRecorder.state!=="inactive")extraRecorder.stop();});

const recordButton=$("record-button"),stopButton=$("stop-button"),analyseButton=$("analyse-button"),playback=$("playback");
function noteLabelToMidi(label){const match=/^([A-G])([#♯]?)(-?\d+)$/.exec(label);if(!match)return null;const semitones={C:0,D:2,E:4,F:5,G:7,A:9,B:11};return (Number(match[3])+1)*12+semitones[match[1]]+(match[2]?1:0);}
const formatTime=s=>String(Math.floor(s/60)).padStart(2,"0")+":"+String(Math.floor(s%60)).padStart(2,"0");
function updateTimer(){$("timer").textContent=formatTime((Date.now()-startedAt)/1000);timerFrame=requestAnimationFrame(updateTimer)}
function monitorInput(){if(!analyser)return;const data=new Uint8Array(analyser.fftSize);analyser.getByteTimeDomainData(data);let sum=0;for(const v of data){const x=(v-128)/128;sum+=x*x}$("input-meter").style.width=Math.min(100,Math.sqrt(sum/data.length)*260)+"%";meterFrame=requestAnimationFrame(monitorInput)}
async function startRecording(){if(extraRecorder?.state==="recording"){$("recording-status").textContent="Stop the extra audio take first";return;}hasAnalysis=false;decodedVocalBuffer=null;lastKeyRoot=0;lastKeyMode="major";lastMelodyMidi=[];lastMelodyEvents=[];lastVocalOnsets=[];lastDurationSeconds=0;vocalClips=[];selectedClipId=null;nextClipNumber=1;waveformPeaks=null;syncTimeline();grooveTempo.disabled=false;try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});audioContext=new AudioContext();const source=audioContext.createMediaStreamSource(stream);analyser=audioContext.createAnalyser();analyser.fftSize=1024;source.connect(analyser);const mimeType=["audio/webm;codecs=opus","audio/webm","audio/mp4"].find(t=>MediaRecorder.isTypeSupported(t));recorder=new MediaRecorder(stream,mimeType?{mimeType}:undefined);chunks=[];recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};recorder.onstop=finishRecording;recorder.start(250);startedAt=Date.now();updateTimer();monitorInput();recordButton.disabled=true;recordButton.classList.add("recording");recordButton.innerHTML="<span></span> Recording…";stopButton.disabled=false;analyseButton.disabled=true;$("recording-status").textContent="Recording";$("record-hint").textContent="Sing naturally. Keep a steady distance from your microphone."}catch(e){$("recording-status").textContent="Microphone unavailable";$("record-hint").textContent=e.message||"Check browser microphone permissions."}}
function finishRecording(){recordingBlob=new Blob(chunks,{type:recorder.mimeType||"audio/webm"});syncGenerativeButton();if(playbackUrl)URL.revokeObjectURL(playbackUrl);playbackUrl=URL.createObjectURL(recordingBlob);playback.src=playbackUrl;playback.hidden=false;const ext=recordingBlob.type.includes("mp4")?"m4a":"webm";$("download-link").href=playbackUrl;$("download-link").download="holy-saint-vocal-take."+ext;$("download-link").hidden=false;analyseButton.disabled=false;$("length-value").textContent=formatTime((Date.now()-startedAt)/1000);$("recording-status").textContent="Take ready — analysing automatically";$("record-hint").textContent="Your vocal is being analysed automatically. You can build the accompaniment when analysis finishes.";recordButton.disabled=false;recordButton.classList.remove("recording");recordButton.innerHTML="<span></span> Record again";stopButton.disabled=true;$("input-meter").style.width="0";cancelAnimationFrame(meterFrame);cancelAnimationFrame(timerFrame);stream?.getTracks().forEach(t=>t.stop());audioContext?.close();runAnalysis().then(complete=>{if(complete&&hasAnalysis){$("mix-status").textContent="Vocal ready — tap Create my finished song";$("mix-note").textContent="Vocal analysis is complete. Tap Create my finished song to start production.";}})}
function stopRecording(){if(recorder?.state==="recording")recorder.stop()}
let analysisPromise=null;
function runAnalysis(){
  if(!recordingBlob)return Promise.resolve(false);
  if(analysisPromise)return analysisPromise;
  analysisPromise=(async()=>{
    hasAnalysis=false;
    analyseButton.disabled=true;
    $("analysis-status").textContent="Analysing…";
    $("analysis-note").textContent="Please wait. Production will begin only after vocal analysis is fully complete.";
    try{
      const r=await analyseAudio(recordingBlob);
      decodedVocalBuffer=r.audioBuffer||null;
      $("tempo-value").innerHTML=r.tempo?r.tempo+" <small>BPM</small>":"Unclear";
      if(r.tempo){lastTempo=r.tempo;}else{lastTempo=112;}
      $("groove-tempo").value=lastTempo;
      $("groove-tempo-value").textContent=lastTempo+" BPM";
      grooveTempo.disabled=false;
      $("pitch-value").textContent=r.pitchName||"Unclear";
      $("key-value").textContent=r.keyName?(r.keyName+" "+(r.keyMode==="minor"?"minor":"major")):"Unclear";
      if(r.keyName){
        const roots=["C","C♯","D","D♯","E","F","F♯","G","G♯","A","A♯","B"];
        lastKeyRoot=roots.indexOf(r.keyName);
        lastKeyMode=r.keyMode||"major";
      }
      lastDurationSeconds=Number(r.duration)||0;
      const lengthMinutes=Math.floor(lastDurationSeconds/60),lengthSeconds=Math.floor(lastDurationSeconds%60);
      $("length-value").textContent=lengthMinutes+":"+String(lengthSeconds).padStart(2,"0");
      await loadWaveform(recordingBlob,decodedVocalBuffer);
      if(!vocalClips.length)setInitialClip(lastDurationSeconds);
      else{
        vocalClips=vocalClips.map(c=>({...c,start:Math.min(c.start,Math.max(0,lastDurationSeconds-.1)),end:Math.max(c.start+.1,Math.min(c.end,lastDurationSeconds))}));
        syncSelectedClip();
      }
      syncTimeline();
      lastMelodyMidi=(r.melodyNotes||[]).map(noteLabelToMidi).filter(Number.isFinite).slice(0,48);
      lastMelodyEvents=Array.isArray(r.melodyEvents)?r.melodyEvents:[];
      lastVocalOnsets=Array.isArray(r.vocalOnsets)?r.vocalOnsets:[];
      const chordText=Array.isArray(r.chordSuggestions)?r.chordSuggestions.join(" · "):"";
      if($("chord-value"))$("chord-value").textContent=chordText?"Suggested chords (approx.): "+chordText:"Chord suggestions are unclear in this vocal; choose chords by ear.";
      const melodyText=(r.melodyNotes||[]).slice(0,24).join(" · ");
      $("melody-value").textContent=melodyText?"Detected vocal notes (approx.): "+melodyText:"The melody could not be tracked clearly in this take.";
      $("analysis-status").textContent="Analysis complete";
      $("recording-status").textContent="Vocal analysis complete — ready for production";
      $("analysis-note").textContent=r.note+(r.keyName?" Estimated-key confidence: "+Math.round((r.keyConfidence||0)*100)+"%.":"")+(r.tempo?(r.tempoConfidence<0.18?" The tempo confidence is low, so the beat may need a later correction.":""):" No clear pulse was detected, so the studio will use a 112 BPM starting tempo.");
      // Mark analysis complete only after every analysis result and waveform step is ready.
      hasAnalysis=true;
      return true;
    }catch(e){
      hasAnalysis=false;
      $("analysis-status").textContent="Analysis failed";
      $("analysis-note").textContent=(e.message||"Could not analyse this recording.")+" Production has been stopped. Please try analysing the vocal again.";
      return false;
    }finally{
      analyseButton.disabled=false;
    }
  })();
  return analysisPromise.finally(()=>{analysisPromise=null;});
}


const trimIn=$("clip-trim-in"),trimOut=$("clip-trim-out"),clipMove=$("clip-move");
const timelineCanvas=$("timeline-waveform");
if(timelineCanvas){timelineCanvas.addEventListener("click",event=>{
  if(!recordingBlob||!lastDurationSeconds)return;
  const rect=timelineCanvas.getBoundingClientRect(),ratio=Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width)),songTime=ratio*Math.max(1,lastDurationSeconds,...vocalClips.map(c=>c.offset+c.end-c.start));
  timelinePlayhead=songTime;
  const hit=vocalClips.find(c=>songTime>=c.offset&&songTime<=c.offset+c.end-c.start);
  if(hit){selectedClipId=hit.id;syncSelectedClip();playback.currentTime=hit.start+(songTime-hit.offset);syncTimeline();}
  else drawTimeline();
});}
playback.addEventListener("timeupdate",()=>{
  if(!recordingBlob||!Number.isFinite(playback.currentTime))return;
  const playingClip=vocalClips.find(clip=>playback.currentTime>=clip.start&&playback.currentTime<=clip.end);
  timelinePlayhead=playingClip?playingClip.offset+(playback.currentTime-playingClip.start):null;drawTimeline();
});
playback.addEventListener("ended",()=>{timelinePlayhead=null;drawTimeline();});
function syncTimeline(){
  const duration=Math.max(1,lastDurationSeconds||0),clip=selectedClip();
  if(clip){syncSelectedClip();}
  if(trimIn){trimIn.max=Math.max(0,duration-.1);trimIn.value=Math.min(clipStart,Number(trimIn.max));}
  if(trimOut){trimOut.min=trimIn?.value||0;trimOut.max=duration;trimOut.value=Math.max(Number(trimOut.min)+.1,Math.min(clipEnd||duration,duration));}
  if(clipMove){clipMove.max=Math.min(300,Math.max(30,duration*2));clipMove.value=clipOffset;}
  if($("clip-range-label"))$("clip-range-label").textContent=clip?vocalClips.length+" clip(s) · selected "+clip.start.toFixed(2)+"–"+clip.end.toFixed(2)+"s · timeline "+clip.offset.toFixed(2)+"s":"No clips";
  if($("clip-in-value"))$("clip-in-value").textContent=clipStart.toFixed(2)+"s";
  if($("clip-out-value"))$("clip-out-value").textContent=(clipEnd||duration).toFixed(2)+"s";
  refreshClipList();drawTimeline();
}
async function loadWaveform(blob,cachedBuffer=null){
  waveformPeaks=null;drawTimeline();
  if(!blob)return;
  let decoder;
  try{
    let buffer=cachedBuffer;
    if(!buffer){decoder=new (window.AudioContext||window.webkitAudioContext)();buffer=await decoder.decodeAudioData(await blob.arrayBuffer());}
    const samples=buffer.getChannelData(0),count=900,peaks=new Float32Array(count);
    const bucketSize=Math.max(1,Math.floor(samples.length/count));
    for(let i=0;i<count;i++){
      const start=i*bucketSize,end=Math.min(samples.length,start+bucketSize);
      let peak=0;
      for(let j=start;j<end;j++){const value=Math.abs(samples[j]);if(value>peak)peak=value;}
      peaks[i]=peak;
    }
    waveformPeaks=peaks;
    lastDurationSeconds=buffer.duration;
    syncTimeline();
  }catch(error){waveformPeaks=null;drawTimeline();}
  finally{if(decoder&&decoder.state!=="closed")await decoder.close().catch(()=>{});}
}
function drawTimeline(){
  const canvas=$("timeline-waveform");if(!canvas)return;
  const ctx=canvas.getContext("2d"),w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);
  ctx.fillStyle="#101528";ctx.fillRect(0,0,w,h);
  const duration=Math.max(1,lastDurationSeconds||0,...vocalClips.map(c=>c.offset+c.end-c.start));
  ctx.strokeStyle="#343b5b";ctx.lineWidth=1;
  for(let x=0;x<w;x+=w/8){ctx.beginPath();ctx.moveTo(x,8);ctx.lineTo(x,h-8);ctx.stroke();}
  vocalClips.forEach((clip,index)=>{
    const left=Math.max(0,clip.offset/duration*w),right=Math.min(w,(clip.offset+clip.end-clip.start)/duration*w),clipWidth=Math.max(0,right-left);
    ctx.fillStyle=clip.id===selectedClipId?"#6d5ce7":"#39456f";ctx.fillRect(left,12,clipWidth,h-24);
    if(waveformPeaks&&clipWidth>0){
      ctx.save();ctx.beginPath();ctx.rect(left,12,clipWidth,h-24);ctx.clip();ctx.strokeStyle="#f0edff";ctx.lineWidth=1;
      const mid=h/2,amp=h*.39,span=Math.max(.01,clip.end-clip.start);
      for(let x=Math.floor(left);x<Math.ceil(right);x++){
        const progress=Math.max(0,Math.min(1,(x-left)/Math.max(1,clipWidth))),sourceTime=clip.start+progress*span;
        const idx=Math.min(waveformPeaks.length-1,Math.floor(sourceTime/Math.max(1,lastDurationSeconds)*waveformPeaks.length)),bar=Math.max(1,(waveformPeaks[idx]||0)*amp);
        ctx.beginPath();ctx.moveTo(x,mid-bar);ctx.lineTo(x,mid+bar);ctx.stroke();
      }
      ctx.restore();
    }
    ctx.fillStyle="#fff";ctx.font="11px system-ui";ctx.fillText("V"+(index+1),Math.max(8,left+6),22);
  });
  if(!vocalClips.length){ctx.fillStyle="#d8d2ff";ctx.font="11px system-ui";ctx.fillText("NO VOCAL CLIPS",12,h/2+4);}
  if(Number.isFinite(timelinePlayhead)&&timelinePlayhead>=0&&timelinePlayhead<=duration){const x=timelinePlayhead/duration*w;ctx.strokeStyle="#4bd6bd";ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(x,4);ctx.lineTo(x,h-4);ctx.stroke();}
}
[trimIn,trimOut,clipMove].forEach(el=>el?.addEventListener("input",()=>{
  const clip=selectedClip();if(!clip)return;
  if(el===trimIn){clip.start=Number(trimIn.value);if(clip.start>=Number(trimOut.value))trimOut.value=Math.min(Number(trimOut.max),clip.start+.1);}
  if(el===trimOut)clip.end=Math.max(clip.start+.1,Number(trimOut.value));
  if(el===clipMove)clip.offset=Number(clipMove.value);
  syncSelectedClip();syncTimeline();
}));
$("clip-split")?.addEventListener("click",()=>{
  const clip=selectedClip();if(!clip||!Number.isFinite(timelinePlayhead))return;
  const sourceTime=clip.start+(timelinePlayhead-clip.offset);
  if(sourceTime<=clip.start+.08||sourceTime>=clip.end-.08){$("clip-range-label").textContent="Move the playhead inside the selected clip before splitting.";return;}
  const right={id:"clip-"+(nextClipNumber++),start:sourceTime,end:clip.end,offset:timelinePlayhead};
  clip.end=sourceTime;vocalClips.splice(vocalClips.indexOf(clip)+1,0,right);selectedClipId=right.id;syncSelectedClip();syncTimeline();
});
$("clip-delete")?.addEventListener("click",()=>{
  if(vocalClips.length<=1){$("clip-range-label").textContent="Keep at least one clip. Use Reset clips to restore the original vocal.";return;}
  const index=vocalClips.findIndex(c=>c.id===selectedClipId);if(index<0)return;
  vocalClips.splice(index,1);selectedClipId=vocalClips[Math.max(0,index-1)].id;syncSelectedClip();syncTimeline();
});
$("clip-reset")?.addEventListener("click",()=>{if(lastDurationSeconds)setInitialClip(lastDurationSeconds);syncTimeline();});

const PROJECT_DB="holy-saint-daw-projects",PROJECT_STORE="sessions";
function openProjectDB(){
  return new Promise((resolve,reject)=>{
    if(!("indexedDB" in window)){reject(new Error("This browser does not support local project storage."));return;}
    const request=indexedDB.open(PROJECT_DB,1);
    request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains(PROJECT_STORE))db.createObjectStore(PROJECT_STORE);};
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error||new Error("Could not open project storage."));
  });
}
async function projectDBAction(mode,value){
  const db=await openProjectDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(PROJECT_STORE,mode==="get"?"readonly":"readwrite");
    const store=tx.objectStore(PROJECT_STORE);
    const req=mode==="put"?store.put(value,"current"):store.get("current");
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error||new Error("Project storage operation failed."));
    tx.oncomplete=()=>db.close();
    tx.onerror=()=>{db.close();reject(tx.error||new Error("Project storage transaction failed."));};
  });
}
async function saveProject(){
  if(!recordingBlob){$("project-status").textContent="Record or import a vocal before saving a project.";return;}
  const saveButton=$("save-project");saveButton.disabled=true;$("project-status").textContent="Saving project on this device…";
  try{
    const project={version:5,name:$("project-name").value.trim()||"My Holy Saint Project",savedAt:new Date().toISOString(),audio:recordingBlob,audioType:recordingBlob.type||"audio/webm",tempo:Number(grooveTempo.value)||112,style:grooveStyle.value,harmony:!!$("harmony-enabled").checked,trackLevels:getTrackLevels(),trackControls:getTrackControls(),masterLevels:getMasterLevels(),drumPattern:getDrumPattern(),clipStart,clipEnd,clipOffset,vocalClips:exportClipList(),selectedClipId,audioTracks,midiNotes:midiSequencer.getNotes(),effects:getEffects()};
    await projectDBAction("put",project);
    $("project-status").textContent="Project saved on this device. You can close the page and load it again later in this browser.";
  }catch(error){$("project-status").textContent=(error.message||"Could not save project.")+" Check available device storage.";}
  finally{saveButton.disabled=false;}
}
async function loadProject(){
  const loadButton=$("load-project");loadButton.disabled=true;$("project-status").textContent="Looking for a saved project…";
  try{
    const project=await projectDBAction("get");
    if(!project){$("project-status").textContent="No saved project was found on this device.";return;}
    recordingBlob=project.audio;syncGenerativeButton();waveformPeaks=null;vocalClips=Array.isArray(project.vocalClips)&&project.vocalClips.length?project.vocalClips.map(c=>({id:String(c.id||("clip-"+(nextClipNumber++))),start:Number(c.start)||0,end:Number(c.end)||0,offset:Number(c.offset)||0})).filter(c=>c.end>c.start):[];selectedClipId=project.selectedClipId||vocalClips[0]?.id||null;nextClipNumber=Math.max(nextClipNumber,...vocalClips.map(c=>Number((c.id.match(/(\d+)$/)||[])[1])||0))+1;if(!vocalClips.length){clipStart=Number(project.clipStart)||0;clipEnd=Number(project.clipEnd)||0;clipOffset=Number(project.clipOffset)||0;}else syncSelectedClip();
    if(playbackUrl)URL.revokeObjectURL(playbackUrl);
    playbackUrl=URL.createObjectURL(recordingBlob);playback.src=playbackUrl;playback.hidden=false;
    audioTracks=Array.isArray(project.audioTracks)?project.audioTracks:[];renderAudioTrackList();
    midiSequencer.setNotes(project.midiNotes||[]);if(project.drumPattern&&typeof project.drumPattern==="object"){drumPattern=Object.fromEntries(rackRows.map(name=>[name,Array.isArray(project.drumPattern[name])?project.drumPattern[name].filter(n=>Number.isInteger(n)&&n>=0&&n<16):[]]));renderChannelRack();}
    const effectElements={reverb:"effect-reverb",delay:"effect-delay",tone:"effect-tone",bass:"effect-bass",mid:"effect-mid",treble:"effect-treble"};
    for(const [id,value] of Object.entries(project.effects||{})){
      const el=$(effectElements[id]);
      if(el)el.value=id==="reverb"||id==="delay"?Math.round(Number(value)*100):Number(value)||0;
    }
    syncEffectLabels();
    $("project-name").value=project.name||"My Holy Saint Project";
    grooveTempo.value=project.tempo||112;lastTempo=Number(grooveTempo.value)||112;grooveTempo.disabled=false;$("groove-tempo-value").textContent=lastTempo+" BPM";
    grooveStyle.value=project.style||"auto";$("harmony-enabled").checked=!!project.harmony;
    for(const [name,level] of Object.entries(project.trackLevels||{})){const slider=$(name+"-level");if(slider)slider.value=Math.round(Math.max(0,Math.min(1.5,Number(level)||0))*100);}
    for(const [name,control] of Object.entries(project.trackControls||{})){
      const pan=document.querySelector('[data-pan="'+name+'"]');if(pan)pan.value=Math.round((control.pan||0)*100);
      for(const type of ["mute","solo"]){const button=document.querySelector('[data-'+type+'="'+name+'"]');if(button){button.classList.toggle("active",!!control[type]);button.setAttribute("aria-pressed",control[type]?"true":"false");}}
    }
    for(const [name,value] of Object.entries(project.masterLevels||{})){const slider=$(name==="vocalLevel"?"vocal-master-level":name==="beatLevel"?"beat-master-level":"");if(slider)slider.value=Math.round(Math.max(0,Math.min(1.5,Number(value)||0))*100);}
    syncMasterBalance();syncMixerLabels();grooveEngine.setTrackLevels(getTrackLevels());grooveEngine.setTrackControls(getTrackControls());
    $("recording-status").textContent="Saved project loaded";$("record-hint").textContent="Loaded: "+(project.name||"My Holy Saint Project");
    $("download-link").href=playbackUrl;$("download-link").download="holy-saint-project-vocal";$("download-link").hidden=false;
    analyseButton.disabled=false;hasAnalysis=false;
    $("project-status").textContent="Project restored. Reanalysing vocal to rebuild melody and timing data…";
    await runAnalysis();
    $("project-status").textContent="Project loaded. Review the vocal and continue working.";
  }catch(error){$("project-status").textContent=error.message||"Could not load the saved project.";}
  finally{loadButton.disabled=false;}
}
$("save-project").addEventListener("click",saveProject);
$("export-project").addEventListener("click",async()=>{
  if(!recordingBlob){$("project-status").textContent="Record or import a vocal before exporting a project backup.";return;}
  const button=$("export-project");button.disabled=true;$("project-status").textContent="Packaging project backup…";
  try{
    const mime=recordingBlob.type||"audio/webm";
    const ext=mime.includes("mp4")?"m4a":mime.includes("wav")?"wav":mime.includes("ogg")?"ogg":"webm";
    const audioFile="vocal."+ext;
    const metadata={version:5,name:$("project-name").value.trim()||"My Holy Saint Project",savedAt:new Date().toISOString(),audioFile,audioType:mime,tempo:Number(grooveTempo.value)||112,style:grooveStyle.value,harmony:!!$("harmony-enabled").checked,trackLevels:getTrackLevels(),trackControls:getTrackControls(),masterLevels:getMasterLevels(),drumPattern:getDrumPattern(),clipStart,clipEnd,clipOffset,vocalClips:exportClipList(),selectedClipId,midiNotes:midiSequencer.getNotes(),effects:getEffects(),audioTracks:audioTracks.map((track,index)=>({id:track.id,name:track.name,file:"track-"+(index+1)+".audio",offset:track.offset,gain:track.gain,pan:track.pan}))};
    const zip=new JSZip();zip.file("project.json",JSON.stringify(metadata,null,2));zip.file(audioFile,recordingBlob);
    for(let index=0;index<audioTracks.length;index++)zip.file(metadata.audioTracks[index].file,audioTracks[index].blob);
    const backup=await zip.generateAsync({type:"blob",compression:"STORE"});
    const url=URL.createObjectURL(backup),link=document.createElement("a");
    link.href=url;link.download=(metadata.name.replace(/[^a-z0-9-_]+/gi,"-").replace(/^-|-$/g,"")||"holy-saint-project")+".zip";
    document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    $("project-status").textContent="Project backup exported. Keep the ZIP file somewhere safe; it includes your vocal and mixer settings.";
  }catch(error){$("project-status").textContent=error.message||"Could not export project backup.";}
  finally{button.disabled=false;}
});
$("import-project").addEventListener("click",()=>$("project-backup-file").click());
$("project-backup-file").addEventListener("change",async event=>{
  const file=event.target.files?.[0];if(!file)return;
  const button=$("import-project");button.disabled=true;$("project-status").textContent="Reading project backup…";
  try{
    const zip=await JSZip.loadAsync(file),metaFile=zip.file("project.json");
    if(!metaFile)throw new Error("This ZIP does not contain a Holy Saint project.json file.");
    const meta=JSON.parse(await metaFile.async("string"));
    const audioEntry=zip.file(meta.audioFile||"vocal.webm");
    if(!audioEntry)throw new Error("The project backup is missing its vocal audio file.");
    const audio=await audioEntry.async("blob");
    const restoredTracks=[];
    for(const track of (meta.audioTracks||[])){const entry=zip.file(track.file);if(entry)restoredTracks.push({...track,blob:await entry.async("blob")});}
    const project={...meta,audio,audioTracks:restoredTracks};
    await projectDBAction("put",project);
    $("project-status").textContent="Backup imported. Restoring project…";
    await loadProject();
  }catch(error){$("project-status").textContent=error.message||"Could not import this project backup.";}
  finally{button.disabled=false;event.target.value="";}
});

$("load-project").addEventListener("click",loadProject);

const mixerDefaults={drums:1,bass:1,keys:1,guitar:1,strings:1,choir:1,audio:1};
function getMasterLevels(){
  const vocal=Number($("vocal-master-level")?.value??100)/100;
  const beat=Number($("beat-master-level")?.value??100)/100;
  return {vocalLevel:Math.max(0,Math.min(1.5,vocal)),beatLevel:Math.max(0,Math.min(1.5,beat))};
}
function syncMasterBalance(){
  if($("vocal-master-value"))$("vocal-master-value").textContent=$("vocal-master-level").value+"%";
  if($("beat-master-value"))$("beat-master-value").textContent=$("beat-master-level").value+"%";
}
$("vocal-master-level")?.addEventListener("input",syncMasterBalance);
$("beat-master-level")?.addEventListener("input",syncMasterBalance);
syncMasterBalance();
function getTrackLevels(){return Object.fromEntries(Object.keys(mixerDefaults).map(name=>[name,Math.max(0,Math.min(1.5,(Number($(name+"-level")?.value)||0)/100))]));}
function getTrackControls(){return Object.fromEntries(Object.keys(mixerDefaults).map(name=>[name,{mute:!!document.querySelector('[data-mute="'+name+'"]')?.classList.contains("active"),solo:!!document.querySelector('[data-solo="'+name+'"]')?.classList.contains("active"),pan:(Number(document.querySelector('[data-pan="'+name+'"]')?.value)||0)/100}]));}
function syncMixerLabels(){for(const name of Object.keys(mixerDefaults)){const slider=$(name+"-level"),out=$(name+"-level-value");if(slider&&out)out.textContent=slider.value+"%";}}
function applyMixer(){syncMixerLabels();grooveEngine.setTrackLevels(getTrackLevels());grooveEngine.setTrackControls(getTrackControls());}
document.querySelectorAll(".mixer-fader").forEach(slider=>slider.addEventListener("input",applyMixer));
document.querySelectorAll("[data-mute],[data-solo]").forEach(button=>button.addEventListener("click",()=>{button.classList.toggle("active");button.setAttribute("aria-pressed",button.classList.contains("active")?"true":"false");applyMixer();}));
document.querySelectorAll("[data-pan]").forEach(slider=>slider.addEventListener("input",applyMixer));
$("mixer-reset").addEventListener("click",()=>{for(const name of Object.keys(mixerDefaults)){const slider=$(name+"-level"),pan=document.querySelector('[data-pan="'+name+'"]');if(slider)slider.value=100;if(pan)pan.value=0;for(const type of ["mute","solo"]){const button=document.querySelector('[data-'+type+'="'+name+'"]');button?.classList.remove("active");button?.setAttribute("aria-pressed","false");}}applyMixer();});
syncMixerLabels();

const groovePlay=$("groove-play"),grooveStop=$("groove-stop"),grooveTempo=$("groove-tempo"),grooveStyle=$("groove-style");
// Manual tempo is always available; vocal analysis may suggest a starting value.
grooveTempo.addEventListener("input",()=>{lastTempo=Number(grooveTempo.value)||112;$("groove-tempo-value").textContent=lastTempo+" BPM";});
const matchButton=$("match-vocal-button");
function chooseAfricanStyle(bpm){if(bpm<90)return "gospel";if(bpm<108)return "highlife";if(bpm<138)return "amapiano";return "afrobeats";}
function activeStyle(){return grooveStyle.value==="auto"?chooseAfricanStyle(Number(grooveTempo.value)||112):grooveStyle.value;}
function styleLabel(style){return ({afrobeats:"Afrobeats",amapiano:"Amapiano",highlife:"Highlife",gospel:"African Gospel"})[style]||style;}
function aiProducerPlan(){
  return createAIProducerPlan({
    bpm:Number(grooveTempo.value)||lastTempo,
    preferredStyle:grooveStyle.value,
    vocalOnsets:lastVocalOnsets,
    melodyEvents:lastMelodyEvents,
    duration:lastDurationSeconds
  });
}
function showProducerPlan(plan){
  const note=$("groove-note");
  if(note)note.textContent="AI Producer chose "+styleLabel(plan.style)+" at "+plan.bpm+" BPM. It detected "+plan.phraseStarts+" phrase entrances and "+plan.vocalDensity.toFixed(1)+" vocal attacks/second, then shaped the drum density and offbeat movement to leave room for your singing.";
}
matchButton.addEventListener("click",async()=>{
  if(!recordingBlob){$("groove-status").textContent="Record a vocal first";$("groove-note").textContent="Record your singing, then analyse it before matching the groove.";return;}
  if(!hasAnalysis){$("groove-status").textContent="Analysing your vocal…";await runAnalysis();if(!hasAnalysis){$("groove-status").textContent="Could not find a clear pulse";$("groove-note").textContent="This recording has no reliable automatic tempo estimate. Try a vocal take with a clearer rhythmic pulse.";return;}}
  matchButton.disabled=true;groovePlay.disabled=true;
  $("groove-status").textContent="Building your beat around the vocal…";
  $("groove-note").textContent="Loading the selected African instruments at your analysed tempo.";
  try{
    grooveEngine.stop();playback.pause();playback.currentTime=0;
    const producer=aiProducerPlan(),selectedStyle=producer.style;
    showProducerPlan(producer);
    await grooveEngine.start({bpm:producer.bpm,style:selectedStyle,beatMode:true,keyRoot:lastKeyRoot,keyMode:lastKeyMode,melodyNotes:lastMelodyMidi,melodyEvents:lastMelodyEvents,midiNotes:midiSequencer.getNotes(),harmonyEnabled:!!$("harmony-enabled")?.checked,vocalOnsets:lastVocalOnsets,durationSeconds:lastDurationSeconds,drumPattern:producer.drumPattern,trackLevels:getTrackLevels(),trackControls:getTrackControls(),decodedVocalBuffer,vocalClips:exportClipList()});
    playback.pause();playback.currentTime=0;
    grooveStop.disabled=false;
    $("groove-status").textContent="Beat playing with your vocal";
    $("groove-note").textContent="Your vocal is playing with "+styleLabel(selectedStyle)+" at "+grooveTempo.value+" BPM, using the estimated "+$("key-value").textContent+" key for a suggested chord bed. The chord progression is an arrangement guess, not confirmed chord recognition.";
  }catch(e){
    grooveEngine.stop();groovePlay.disabled=false;grooveStop.disabled=true;
    $("groove-status").textContent="Could not start matched playback";
    $("groove-note").textContent=e.message||"Try previewing the beat again.";
  }finally{matchButton.disabled=false;}
});

groovePlay.addEventListener("click",async()=>{groovePlay.disabled=true;$("groove-status").textContent="Loading instruments…";$("groove-note").textContent="Preparing sampled instruments. The first load may take a little while.";try{const producer=aiProducerPlan(),selectedStyle=producer.style;await grooveEngine.start({bpm:producer.bpm,style:selectedStyle,beatMode:true,drumPattern:getDrumPattern(),keyRoot:lastKeyRoot,keyMode:lastKeyMode,melodyNotes:lastMelodyMidi,melodyEvents:lastMelodyEvents,harmonyEnabled:!!$("harmony-enabled")?.checked,vocalOnsets:lastVocalOnsets,trackLevels:getTrackLevels(),trackControls:getTrackControls(),clipStart,clipEnd:clipEnd||lastDurationSeconds,clipOffset,vocalClips:exportClipList(),midiNotes:midiSequencer.getNotes()});grooveStop.disabled=false;$("groove-status").textContent="Playing preview";$("groove-note").textContent="Playing "+styleLabel(selectedStyle)+" with the sampled instrument layer and African beat pattern."}catch(e){groovePlay.disabled=false;$("groove-status").textContent="Could not load instruments";$("groove-note").textContent=e.message||"Check your internet connection and try again."}});
grooveStop.addEventListener("click",()=>{grooveEngine.stop();playback.pause();groovePlay.disabled=false;grooveStop.disabled=true;$("groove-status").textContent="Preview stopped";$("groove-note").textContent="Choose a beat style and play again. Previously loaded instrument files may be served from your browser cache."});

const processButton=$("process-vocal-button"),processedPlayback=$("processed-playback"),processedDownload=$("processed-download");
let processedUrl=null;
processButton.addEventListener("click",async()=>{
  if(!recordingBlob){$("processing-status").textContent="Record a vocal first";return;}
  processButton.disabled=true;
  $("processing-status").textContent="Processing vocal offline…";
  try{
    const result=await processVocal(recordingBlob);
    if(processedUrl)URL.revokeObjectURL(processedUrl);
    processedUrl=URL.createObjectURL(result);
    processedPlayback.src=processedUrl;
    processedPlayback.hidden=false;
    processedDownload.href=processedUrl;
    processedDownload.download="holy-saint-processed-vocal.wav";
    processedDownload.hidden=false;
    $("processing-status").textContent="Auto polish complete";
    $("processing-note").textContent="A processed WAV is ready. Your original take remains unchanged. This pass gently reduces low-level room noise and applies EQ, compression and room reverb. It is not advanced noise removal and does not yet perform pitch correction or timing repair.";
  }catch(error){
    $("processing-status").textContent="Processing failed";
    $("processing-note").textContent=error.message||"Try recording again in a supported browser.";
  }finally{processButton.disabled=false;}
});


const tuneButton=$("tune-vocal-button"),tunedPlayback=$("tuned-playback"),tunedDownload=$("tuned-download");
let tunedUrl=null;
tuneButton.addEventListener("click",async()=>{
  if(!recordingBlob){$("tuning-status").textContent="Record a vocal first";return;}
  if(!/major|minor/i.test($("key-value").textContent)){
    $("tuning-status").textContent="Analyse the vocal first";
    $("tuning-note").textContent="A clear estimated key is needed before scale-based tuning can run. Record a clear solo vocal and reanalyse.";
    return;
  }
  tuneButton.disabled=true;
  $("tuning-status").textContent="Tuning vocal…";
  $("tuning-note").textContent="Applying gentle scale-based correction to clear, voiced notes. This experimental process may take a little time.";
  try{
    const result=await correctVocalPitch(recordingBlob,lastKeyRoot,lastKeyMode);
    if(tunedUrl)URL.revokeObjectURL(tunedUrl);
    tunedUrl=URL.createObjectURL(result);
    tunedPlayback.src=tunedUrl;tunedPlayback.hidden=false;
    tunedDownload.href=tunedUrl;tunedDownload.download="holy-saint-tuned-vocal.wav";tunedDownload.hidden=false;
    $("tuning-status").textContent="Pitch correction ready";
    $("tuning-note").textContent="A separate tuned WAV is ready. Your original take is unchanged. This experimental monophonic tuner uses the estimated key and limits correction to about one semitone; review the result because it may create artifacts on vibrato, harmonies or noisy recordings.";
  }catch(error){
    $("tuning-status").textContent="Tuning failed";
    $("tuning-note").textContent=error.message||"Try a clear, single-voice recording in a supported browser.";
  }finally{tuneButton.disabled=false;}
});


const vocalAiButton=$("vocal-ai-process"),vocalAiPlayback=$("vocal-ai-playback"),vocalAiDownload=$("vocal-ai-download");
let vocalAiUrl=null;
vocalAiButton?.addEventListener("click",async()=>{
  if(!recordingBlob){$("vocal-ai-status").textContent="Record a vocal first";return;}
  if(!/major|minor/i.test($("key-value").textContent)){
    $("vocal-ai-status").textContent="Analyse the vocal first";
    $("vocal-ai-note").textContent="A clear estimated song key is needed for note correction. Record or upload a clear solo lead and analyse it again.";
    return;
  }
  const mode=$("vocal-ai-mode").value;
  vocalAiButton.disabled=true;
  $("vocal-ai-status").textContent="Tuning and polishing…";
  $("vocal-ai-note").textContent="Correcting the lead toward the detected key, smoothing phrase levels and applying vocal compression. Longer recordings may take a little while.";
  try{
    const tuned=await correctVocalPitch(recordingBlob,lastKeyRoot,lastKeyMode,mode==="tight"?0.96:0.62);
    const polished=await processVocal(tuned,mode);
    if(vocalAiUrl)URL.revokeObjectURL(vocalAiUrl);
    vocalAiUrl=URL.createObjectURL(polished);
    vocalAiPlayback.src=vocalAiUrl;vocalAiPlayback.hidden=false;
    vocalAiDownload.href=vocalAiUrl;vocalAiDownload.download="holy-saint-polished-vocal.wav";vocalAiDownload.hidden=false;
    $("vocal-ai-status").textContent="Polished vocal ready";
    $("vocal-ai-note").textContent=(mode==="tight"?"Tight":"Natural")+" correction is ready. Listen before using it in the final mix; strong correction can sound artificial on slides, harmonies or expressive vibrato. Your original recording remains unchanged.";
  }catch(error){
    $("vocal-ai-status").textContent="Processing failed";
    $("vocal-ai-note").textContent=error.message||"Could not process this vocal. Try a shorter or clearer recording.";
  }finally{vocalAiButton.disabled=false;}
});

const mixButton=$("mix-song-button"),mixPlayback=$("mix-playback"),mixDownload=$("mix-download");
let mixUrl=null,lastMixBlob=null;
const mp3Button=$("export-mp3"),mp3Download=$("mp3-download");
async function encodeMp3(wavBlob){
  const module=await import("lamejs"),encoderApi=module.default||module;
  const Decoder=window.AudioContext||window.webkitAudioContext,decoder=new Decoder();
  let buffer;try{buffer=await decoder.decodeAudioData(await wavBlob.arrayBuffer());}finally{await decoder.close();}
  const channels=Math.min(2,buffer.numberOfChannels),encoder=new encoderApi.Mp3Encoder(channels,buffer.sampleRate,192),chunks=[];
  const left=buffer.getChannelData(0),right=channels>1?buffer.getChannelData(1):null,frame=1152;
  for(let offset=0;offset<buffer.length;offset+=frame){
    const size=Math.min(frame,buffer.length-offset),l=new Int16Array(size),r=right?new Int16Array(size):null;
    for(let i=0;i<size;i++){l[i]=Math.max(-32768,Math.min(32767,left[offset+i]*32767));if(r)r[i]=Math.max(-32768,Math.min(32767,right[offset+i]*32767));}
    const encoded=r?encoder.encodeBuffer(l,r):encoder.encodeBuffer(l);if(encoded.length)chunks.push(encoded);
  }
  const tail=encoder.flush();if(tail.length)chunks.push(tail);
  return new Blob(chunks,{type:"audio/mpeg"});
}
mp3Button.addEventListener("click",async()=>{
  if(!lastMixBlob)return;
  mp3Button.disabled=true;$("mix-status").textContent="Encoding MP3…";
  try{
    const mp3=await encodeMp3(lastMixBlob),url=URL.createObjectURL(mp3);
    if(mp3Download.href)URL.revokeObjectURL(mp3Download.href);
    mp3Download.href=url;mp3Download.download="holy-saint-mixed-song.mp3";mp3Download.hidden=false;
    $("mix-status").textContent="MP3 export ready";
  }catch(error){$("mix-status").textContent="MP3 export failed";$("mix-note").textContent=error.message||"Could not encode MP3 on this device.";}
  finally{mp3Button.disabled=false;}
});
mixButton.addEventListener("click",async()=>{
  if(!recordingBlob){$("mix-status").textContent="Record a vocal first";$("mix-note").textContent="Record and analyse your singing before creating the finished mix.";return;}
  if(!hasAnalysis){
     $("mix-status").textContent="Analysing vocal…";
     const analysisComplete=await runAnalysis();
     if(!analysisComplete||!hasAnalysis){$("mix-status").textContent="Vocal analysis did not finish";$("mix-note").textContent="Production has not started. Please retry the vocal analysis.";return;}
     $("mix-status").textContent="Vocal ready — tap Create my finished song again";
     $("mix-note").textContent="Analysis has just finished. Tap Create my finished song once more to start audio production.";
     return;
   }
  mixButton.disabled=true;mp3Button.disabled=true;
  $("mix-status").textContent="Preparing your song…";
  $("mix-note").textContent="The studio is analysing the vocal timing, building the backing arrangement and preparing a phone-optimised WAV render. Keep this page open.";
  try{
    // renderMix already applies vocal EQ, compression, loudness matching and ducking.
    // Pass the original take directly to avoid a costly extra offline vocal render.
    const producer=aiProducerPlan(),selectedStyle=producer.style;
    $("mix-note").textContent="AI Producer selected "+styleLabel(selectedStyle)+", built a locked drum beat and is arranging bass, keys and percussion on the same tempo grid.";
    const result=await grooveEngine.renderMix(recordingBlob,{bpm:producer.bpm,style:selectedStyle,keyRoot:lastKeyRoot,keyMode:lastKeyMode,melodyNotes:lastMelodyMidi,melodyEvents:lastMelodyEvents,harmonyEnabled:!!$("harmony-enabled")?.checked,vocalOnsets:lastVocalOnsets,trackLevels:getTrackLevels(),trackControls:getTrackControls(),clipStart,clipEnd:clipEnd||lastDurationSeconds,clipOffset,vocalClips:exportClipList(),midiNotes:midiSequencer.getNotes(),drumPattern:producer.drumPattern,beatMode:true,leadInApplied:false,audioTracks,decodedVocalBuffer,effects:getEffects(),...getMasterLevels(),onProgress:stage=>{$("mix-status").textContent=stage;$("mix-note").textContent="AI Producer is arranging and mixing your vocal. Please keep this page open.";}});
    let qualityReport="";
    try{qualityReport=formatAudioQuality(await inspectWavBlob(result));}catch(error){qualityReport=" Export quality scan unavailable: "+(error.message||"unknown WAV format")+". ";}
    $( "mix-status" ).textContent="Audio render complete…";
    const extension="wav";
    if(mixUrl)URL.revokeObjectURL(mixUrl);
    lastMixBlob=result;mp3Button.disabled=false;mp3Download.hidden=true;
    mixUrl=URL.createObjectURL(result);
    mixPlayback.src=mixUrl;mixPlayback.hidden=false;
    mixDownload.href=mixUrl;
    mixDownload.download="holy-saint-mixed-song."+extension;
    mixDownload.textContent="Download mixed song ("+extension.toUpperCase()+")";
    mixDownload.hidden=false;
    mp3Download.hidden=true;
    mp3Button.disabled=false;
    $("mix-status").textContent="Your WAV song is ready";
    const syncNote=grooveEngine.beatSync?.phase>0.01?" Beat start was adjusted using the timing of your vocal attacks.":" The vocal rhythm was not clear enough for a reliable phase adjustment, so the estimated BPM grid was retained.";
    $("mix-note").textContent="Your WAV is ready. The vocal was loudness-adjusted, EQ and compression were applied, and the beat was ducked under stronger vocal phrases."+syncNote+qualityReport+" Use Export MP3 only if you also need an MP3 file.";
  }catch(error){
    grooveEngine.stop();
    $("mix-status").textContent="Mix export failed";
    $("mix-note").textContent=error.message||"Try again in Chrome with the page kept open.";
  }finally{mixButton.disabled=false;}
});


const stemsButton=$("stems-button"),stemsDownload=$("stems-download");
stemsButton.addEventListener("click",async()=>{
  if(!recordingBlob){$("mix-status").textContent="Record a vocal first";$("mix-note").textContent="Record and analyse a vocal before exporting multitrack stems.";return;}
  if(!hasAnalysis){
    const analysisComplete=await runAnalysis();
    if(!analysisComplete||!hasAnalysis){
      $("mix-status").textContent="Vocal analysis failed";
      $("mix-note").textContent="Stem export was stopped because the vocal could not be analysed. Fix the analysis issue and try again.";
      return;
    }
  }
  stemsButton.disabled=true;mixButton.disabled=true;
  $("mix-status").textContent="Preparing multitrack stems…";
  $("mix-note").textContent="The studio is rendering each part separately. This can take several minutes on a phone. Keep this page open.";
  try{
    const polished=await processVocal(recordingBlob);
    const producer=aiProducerPlan(),style=producer.style;
    const base={bpm:producer.bpm,style,keyRoot:lastKeyRoot,keyMode:lastKeyMode,melodyNotes:lastMelodyMidi,melodyEvents:lastMelodyEvents,harmonyEnabled:!!$("harmony-enabled")?.checked,vocalOnsets:lastVocalOnsets,trackLevels:getTrackLevels(),trackControls:getTrackControls(),clipStart,clipEnd:clipEnd||lastDurationSeconds,clipOffset,vocalClips:exportClipList(),midiNotes:midiSequencer.getNotes(),drumPattern:producer.drumPattern,audioTracks,effects:getEffects(),...getMasterLevels()};
    const names=["vocal","drums","bass","keys"];
    if(audioTracks.length)names.push("audio");
    if(style==="afrobeats"||style==="highlife")names.push("guitar");
    if(style==="gospel")names.push("strings");
    if(base.harmonyEnabled)names.push("choir");
    const zip=new JSZip();
    for(let i=0;i<names.length;i++){
      const stem=names[i];
      $("mix-status").textContent="Rendering stem "+(i+1)+" of "+names.length+": "+stem;
      const blob=await grooveEngine.renderMix(polished,{...base,soloStem:stem,normalize:false});
      zip.file("Holy-Saint-"+stem+".wav",blob);
    }
    $("mix-status").textContent="Packaging stems…";
    const archive=await zip.generateAsync({type:"blob",compression:"STORE"});
    const url=URL.createObjectURL(archive);
    stemsDownload.href=url;stemsDownload.download="holy-saint-multitrack-stems.zip";stemsDownload.hidden=false;
    $("mix-status").textContent="Multitrack stems ready";
    $("mix-note").textContent="Separate WAV files are ready for vocal, drums, bass, keys, guitar, strings"+(base.harmonyEnabled?" and choir":"")+". Stem levels are kept unnormalised so they can be imported together into a DAW.";
  }catch(error){
    grooveEngine.stop();$("mix-status").textContent="Stem export failed";
    $("mix-note").textContent=error.message||"The phone may have run out of memory. Try a shorter recording.";
  }finally{stemsButton.disabled=false;mixButton.disabled=false;}
});


const audioFile=$("audio-file");
function loadAudioFile(file){
  if(!file)return;
  const audioExtensions=/\.(wav|mp3|m4a|aac|ogg|oga|opus|webm|flac)$/i;
  if(!file.size){$("recording-status").textContent="Empty audio file";$("record-hint").textContent="This file is empty. Choose another vocal recording.";return;}
  if(file.size>150*1024*1024){$("recording-status").textContent="File too large";$("record-hint").textContent="Please choose an audio file smaller than 150 MB.";return;}
  if(!(file.type||"").toLowerCase().startsWith("audio/")&&!audioExtensions.test(file.name||"")){$("recording-status").textContent="Unsupported file";$("record-hint").textContent="Choose an audio file such as WAV, MP3, M4A, AAC, OGG, OPUS, WEBM or FLAC.";return;}
  analysisPromise=null;
  hasAnalysis=false;lastDurationSeconds=0;clipStart=0;clipEnd=0;clipOffset=0;vocalClips=[];selectedClipId=null;audioTracks=[];renderAudioTrackList();syncTimeline();lastKeyRoot=0;lastKeyMode="major";lastMelodyMidi=[];lastMelodyEvents=[];lastVocalOnsets=[];grooveTempo.disabled=false;
  recordingBlob=file;syncGenerativeButton();
  if(playbackUrl)URL.revokeObjectURL(playbackUrl);
  playbackUrl=URL.createObjectURL(file);playback.src=playbackUrl;playback.hidden=false;
  const name=file.name||"Imported vocal";
  $("recording-status").textContent="Imported vocal ready";
  $("record-hint").textContent=name+" — original file preserved. Analyse it before building your arrangement.";
  $("length-value").textContent="Loading…";
  $("download-link").href=playbackUrl;$("download-link").download=name;$("download-link").textContent="Download original vocal";$("download-link").hidden=false;
  analyseButton.disabled=false;
  $("recording-status").textContent="Analysing imported vocal…";
  runAnalysis().then(complete=>{if(complete&&hasAnalysis){$("mix-status").textContent="Vocal ready — tap Create my finished song";$("mix-note").textContent="Vocal analysis is complete. Tap Create my finished song to start production."; }});
}
audioFile.addEventListener("change",()=>{const file=audioFile.files?.[0];loadAudioFile(file);audioFile.value="";});

async function importVocalFromChatGPT(){
  const params=new URLSearchParams(location.search);
  const bridge=params.get("bridge"),job=params.get("job"),token=params.get("token");
  if(!bridge&&!job&&!token)return;
  try{
    if(!bridge||!job||!token)throw new Error("The ChatGPT import link is incomplete. Send your vocal to Holy Saint Producer again.");
    const api=new URL(bridge);
    if(api.protocol!=="https:"||!api.hostname.endsWith(".onrender.com"))throw new Error("This is not a recognised Holy Saint bridge link.");
    $("recording-status").textContent="Receiving your ChatGPT vocal…";
    $("record-hint").textContent="Downloading your private vocal transfer. Please keep this page open.";
    const response=await fetch(api.origin+"/v1/jobs/"+encodeURIComponent(job)+"/file?token="+encodeURIComponent(token),{cache:"no-store"});
    if(!response.ok){let detail="The vocal transfer could not be found.";try{detail=(await response.json()).error||detail;}catch{}throw new Error(detail);}
    const blob=await response.blob();
    if(!blob.size)throw new Error("The imported vocal file is empty.");
    const disposition=response.headers.get("content-disposition")||"";
    const filename=disposition.match(/filename="([^"]+)"/i)?.[1]||"holy-saint-chatgpt-vocal.webm";
    const file=new File([blob],filename,{type:blob.type||"audio/webm"});
    loadAudioFile(file);
    history.replaceState(null,"",location.pathname+location.hash);
    $("record-hint").textContent="Your ChatGPT vocal has been imported. Analysis is starting automatically.";
  }catch(error){
    $("recording-status").textContent="ChatGPT import failed";
    $("record-hint").textContent=error.message||"Could not import the vocal. Send it to Holy Saint Producer again.";
  }
}
window.addEventListener("load",importVocalFromChatGPT);
recordButton.addEventListener("click",startRecording);stopButton.addEventListener("click",stopRecording);analyseButton.addEventListener("click",runAnalysis);
updateConnectionStatus();
if("serviceWorker"in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register(import.meta.env.BASE_URL+"sw.js").catch(()=>{}));