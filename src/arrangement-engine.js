import { getAfrobeatsChopNotes, getStyleCompNotes } from "./accompaniment-patterns.js";
// Holy Saint AutoBeat Studio — African groove engine with sample-based instruments.
// Drum transients remain synthesized; melodic instruments use WebAudioFont sample presets.
const PLAYER_URL="https://surikov.github.io/webaudiofont/npm/dist/WebAudioFontPlayer.js";
const SOUND_BASE="https://surikov.github.io/webaudiofontdata/sound/";
const PRESETS={
  piano:{url:"0000_GeneralUserGS_sf2_file.js",name:"_tone_0000_GeneralUserGS_sf2_file"},
  electricPiano:{url:"0004_GeneralUserGS_sf2_file.js",name:"_tone_0004_GeneralUserGS_sf2_file"},
  organ:{url:"0160_GeneralUserGS_sf2_file.js",name:"_tone_0160_GeneralUserGS_sf2_file"},
  guitar:{url:"0240_GeneralUserGS_sf2_file.js",name:"_tone_0240_GeneralUserGS_sf2_file"},
  cleanGuitar:{url:"0027_GeneralUserGS_sf2_file.js",name:"_tone_0027_GeneralUserGS_sf2_file"},
  nylonGuitar:{url:"0024_GeneralUserGS_sf2_file.js",name:"_tone_0024_GeneralUserGS_sf2_file"},
  bass:{url:"0033_GeneralUserGS_sf2_file.js",name:"_tone_0033_GeneralUserGS_sf2_file"},
  synthBass:{url:"0380_GeneralUserGS_sf2_file.js",name:"_tone_0380_GeneralUserGS_sf2_file"},
  strings:{url:"0480_GeneralUserGS_sf2_file.js",name:"_tone_0480_GeneralUserGS_sf2_file"},
  choir:{url:"0520_GeneralUserGS_sf2_file.js",name:"_tone_0520_GeneralUserGS_sf2_file"},
  sax:{url:"0064_GeneralUserGS_sf2_file.js",name:"_tone_0064_GeneralUserGS_sf2_file"},
  flute:{url:"0073_GeneralUserGS_sf2_file.js",name:"_tone_0073_GeneralUserGS_sf2_file"},
  violin:{url:"0040_GeneralUserGS_sf2_file.js",name:"_tone_0040_GeneralUserGS_sf2_file"},
  cello:{url:"0042_GeneralUserGS_sf2_file.js",name:"_tone_0042_GeneralUserGS_sf2_file"},
  trumpet:{url:"0056_GeneralUserGS_sf2_file.js",name:"_tone_0056_GeneralUserGS_sf2_file"},
  clarinet:{url:"0071_GeneralUserGS_sf2_file.js",name:"_tone_0071_GeneralUserGS_sf2_file"},
  oboe:{url:"0068_GeneralUserGS_sf2_file.js",name:"_tone_0068_GeneralUserGS_sf2_file"},
  churchOrgan:{url:"0019_GeneralUserGS_sf2_file.js",name:"_tone_0019_GeneralUserGS_sf2_file"},
  accordion:{url:"0021_GeneralUserGS_sf2_file.js",name:"_tone_0021_GeneralUserGS_sf2_file"},
  vibraphone:{url:"0011_GeneralUserGS_sf2_file.js",name:"_tone_0011_GeneralUserGS_sf2_file"},
  marimba:{url:"0012_GeneralUserGS_sf2_file.js",name:"_tone_0012_GeneralUserGS_sf2_file"},
  harmonica:{url:"0022_GeneralUserGS_sf2_file.js",name:"_tone_0022_GeneralUserGS_sf2_file"},
  synthStrings:{url:"0050_GeneralUserGS_sf2_file.js",name:"_tone_0050_GeneralUserGS_sf2_file"}
};
function encodeStudioWav(buffer,normaliseGain=1) {
  const channels=buffer.numberOfChannels,rate=buffer.sampleRate,frames=buffer.length;
  const dataSize=frames*channels*2,array=new ArrayBuffer(44+dataSize),view=new DataView(array);
  const channelData=Array.from({length:channels},(_,channel)=>buffer.getChannelData(channel));
  const write=(offset,value)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));};
  write(0,"RIFF");view.setUint32(4,36+dataSize,true);write(8,"WAVE");write(12,"fmt ");
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,channels,true);
  view.setUint32(24,rate,true);view.setUint32(28,rate*channels*2,true);view.setUint16(32,channels*2,true);view.setUint16(34,16,true);write(36,"data");view.setUint32(40,dataSize,true);
  let offset=44;
  for(let i=0;i<frames;i++)for(let channel=0;channel<channels;channel++){
    const sample=Math.max(-1,Math.min(1,channelData[channel][i]*normaliseGain));
    view.setInt16(offset,sample<0?sample*32768:sample*32767,true);offset+=2;
  }
  return new Blob([array],{type:"audio/wav"});
}
function estimateBeatPhase(onsets,bpm){
  const period=60/Math.max(40,Math.min(220,Number(bpm)||112));
  if(!Array.isArray(onsets)||onsets.length<6)return {phase:0,confidence:0};
  const events=onsets.filter(Number.isFinite).filter(t=>t>=0).slice(0,480);
  if(events.length<6)return {phase:0,confidence:0};
  const tolerance=Math.min(.075,period*.085);
  let bestPhase=0,bestScore=-1;
  const candidates=Math.max(48,Math.ceil(period/.008));
  for(let c=0;c<candidates;c++){
    const phase=c*period/candidates;
    let score=0,matched=0;
    for(const time of events){
      const beatPosition=((time-phase)%period+period)%period;
      const beatDistance=Math.min(beatPosition,period-beatPosition);
      const halfDistance=Math.abs(beatPosition-period/2);
      if(beatDistance<=tolerance){score+=1-beatDistance/tolerance;matched++;}
      else if(halfDistance<=tolerance){score+=.48*(1-halfDistance/tolerance);matched++;}
    }
    const normalized=score/events.length;
    if(normalized>bestScore){bestScore=normalized;bestPhase=phase;}
  }
  const confidence=Math.max(0,Math.min(1,(bestScore-.12)/.58));
  return confidence>=.18?{phase:bestPhase,confidence}:{phase:0,confidence};
}

function addInstrumentalLeadIn(clips,onsets,bpm){
  const beat=60/Math.max(40,Math.min(220,Number(bpm)||112));
  const mapped=(Array.isArray(onsets)?onsets:[]).filter(Number.isFinite).flatMap(onset=>
    clips.filter(clip=>onset>=clip.start&&onset<clip.end).map(clip=>clip.offset+onset-clip.start)
  ).sort((a,b)=>a-b);
  const sync=estimateBeatPhase(mapped,bpm);
  const phaseNudge=sync.confidence>=.18?((beat-sync.phase)%beat+beat)%beat:0;
  const leadIn=beat*4+phaseNudge;
  return {clips:clips.map(clip=>({...clip,offset:clip.offset+leadIn})),leadIn,sync};
}
let playerScriptPromise;
function loadScript(url){
  if(!playerScriptPromise&&url===PLAYER_URL){
    playerScriptPromise=new Promise((resolve,reject)=>{
      const s=document.createElement("script");s.src=url;s.async=true;
      s.onload=resolve;s.onerror=()=>reject(new Error("Could not load the sample instrument player. Check your internet connection."));
      document.head.appendChild(s);
    });
  }
  if(url===PLAYER_URL)return playerScriptPromise;
  return new Promise((resolve,reject)=>{
    const s=document.createElement("script");s.src=url;s.async=true;
    s.onload=resolve;s.onerror=()=>reject(new Error("Could not load an instrument sample: "+url.split("/").pop()));
    document.head.appendChild(s);
  });
}
export class GrooveEngine {
  constructor(){this.generationSeed=Math.floor(Math.random()*1000000000);this.ctx=null;this.timer=null;this.step=0;this.nextTime=0;this.bpm=112;this.style="afrobeats";this.beatMode=false;this.keyRoot=0;this.keyMode="major";this.melodyNotes=[];this.melodyEvents=[];this.harmonyEnabled=false;this.harmonyCursor=0;this.vocalOnsets=[];this.songLengthBars=0;this.songStartTime=0;this.onsetCursor=0;this.lastVocalKickTime=-10;this.master=null;this.musicBus=null;this.trackBuses=null;this.player=null;this.presets={};this.soloStem="all";this.trackLevels={};this.trackBaseGains={};this.trackControls={};this.trackPanners={};}
  setupTrackBuses(ctx){
    const make=(name,{gain=1,pan=0,filter=0,threshold=-20,ratio=2}={})=>{
      const input=ctx.createGain();this.trackBaseGains[name]=gain;const level=Number.isFinite(Number(this.trackLevels?.[name]))?Math.max(0,Math.min(1.5,Number(this.trackLevels[name]))):1;input.gain.value=gain*level;
      const compressor=ctx.createDynamicsCompressor();compressor.threshold.value=threshold;compressor.knee.value=12;compressor.ratio.value=ratio;compressor.attack.value=.01;compressor.release.value=.16;
      let last=compressor;
      if(filter){const eq=ctx.createBiquadFilter();eq.type="lowpass";eq.frequency.value=filter;input.connect(eq);eq.connect(compressor);}
      else input.connect(compressor);
      if(typeof ctx.createStereoPanner==="function"){const panner=ctx.createStereoPanner();panner.pan.value=Number.isFinite(Number(this.trackControls?.[name]?.pan))?this.trackControls[name].pan:pan;this.trackPanners[name]=panner;compressor.connect(panner);last=panner;}
      last.connect(this.musicBus);
      return input;
    };
    this.trackBaseGains={};
    this.trackBuses={
      drums:make("drums",{gain:(this.soloStem==="all"||this.soloStem==="drums") ? .9 : 0,threshold:-18,ratio:3}),
      bass:make("bass",{gain:(this.soloStem==="all"||this.soloStem==="bass") ? .86 : 0,filter:850,threshold:-22,ratio:2.6}),
      keys:make("keys",{gain:(this.soloStem==="all"||this.soloStem==="keys") ? .82 : 0,pan:-.08,threshold:-20,ratio:1.8}),
      guitar:make("guitar",{gain:(this.soloStem==="all"||this.soloStem==="guitar") ? .78 : 0,pan:.16,threshold:-21,ratio:2}),
      strings:make("strings",{gain:(this.soloStem==="all"||this.soloStem==="strings") ? .58 : 0,pan:-.2,threshold:-22,ratio:1.6}),
      choir:make("choir",{gain:(this.soloStem==="all"||this.soloStem==="choir") ? .62 : 0,pan:.08,threshold:-22,ratio:1.7}),
      audio:make("audio",{gain:(this.soloStem==="all"||this.soloStem==="audio") ? .92 : 0,threshold:-18,ratio:2})
    };
  }
  setTrackLevels(levels={}) {
    this.trackLevels={...this.trackLevels,...levels};
    if(!this.trackBuses)return;
    const anySolo=Object.values(this.trackControls).some(control=>control?.solo);
    for(const [name,node] of Object.entries(this.trackBuses)){
      const raw=Number(this.trackLevels[name]);
      const level=Number.isFinite(raw)?Math.max(0,Math.min(1.5,raw)):1;
      const base=this.trackBaseGains[name]??1;
      const control=this.trackControls[name]||{};
      const audible=!control.mute&&(!anySolo||control.solo);
      node.gain.setTargetAtTime(audible?base*level:0,this.ctx?.currentTime||0,.015);
    }
  }
  setTrackControls(controls={}) {
    this.trackControls={...this.trackControls,...controls};
    for(const [name,panner] of Object.entries(this.trackPanners)){
      const pan=Number(this.trackControls[name]?.pan);
      if(Number.isFinite(pan))panner.pan.setTargetAtTime(Math.max(-1,Math.min(1,pan)),this.ctx?.currentTime||0,.015);
    }
    this.setTrackLevels(this.trackLevels);
  }
  trackForInstrument(key){
    if(key==="bass"||key==="synthBass")return this.trackBuses?.bass||this.musicBus;
    if(key==="guitar"||key==="cleanGuitar"||key==="nylonGuitar")return this.trackBuses?.guitar||this.musicBus;
    if(key==="strings")return this.trackBuses?.strings||this.musicBus;
    if(key==="choir")return this.trackBuses?.choir||this.musicBus;
    return this.trackBuses?.keys||this.musicBus;
  }
  async loadPreset(key){
    if(this.presets[key])return this.presets[key];
    const p=PRESETS[key];if(!p||!this.player?.loader)return null;
    try{
      this.player.loader.startLoad(this.ctx,SOUND_BASE+p.url,p.name);
      await Promise.race([
        new Promise(resolve=>this.player.loader.waitLoad(resolve)),
        new Promise(resolve=>setTimeout(resolve,2200))
      ]);
      const preset=window[p.name];
      if(preset)this.presets[key]=preset;
      return preset||null;
    }catch(error){return null;}
  }
  async loadInstruments(style,extraKeys=[]){
    const keys=style==="highlife"?["piano","electricPiano","guitar","cleanGuitar","bass"]:style==="gospel"?["piano","electricPiano","organ","strings","bass"]:style==="amapiano"?["piano","electricPiano","bass","synthBass"]:["piano","electricPiano","guitar","cleanGuitar","bass"];
    const wanted=[...new Set([...keys,...extraKeys])].filter(k=>PRESETS[k]);
    try{
      await Promise.race([
        loadScript(PLAYER_URL),
        new Promise((_,reject)=>setTimeout(()=>reject(new Error("Sample player connection timed out")),2200))
      ]);
      if(!window.WebAudioFontPlayer)throw new Error("Sample player unavailable");
      this.player=new window.WebAudioFontPlayer();
      for(const key of wanted){
        const p=PRESETS[key];
        try{this.player.loader.startLoad(this.ctx,SOUND_BASE+p.url,p.name);}catch(error){}
      }
      await Promise.race([
        new Promise(resolve=>this.player.loader.waitLoad(resolve)),
        new Promise(resolve=>setTimeout(resolve,2200))
      ]);
      for(const key of wanted){
        const preset=window[PRESETS[key].name];
        if(preset)this.presets[key]=preset;
      }
    }catch(error){
      // Continue with the built-in Web Audio synthesizer when remote samples fail.
      this.player=null;
      this.presets={};
    }
  }
  async start({bpm=112,style="afrobeats",keyRoot=0,keyMode="major",melodyNotes=[],melodyEvents=[],midiNotes=[],harmonyEnabled=false,vocalOnsets=[],durationSeconds=0,trackLevels={},trackControls={},drumPattern=null,beatMode=false,decodedVocalBuffer=null,vocalClips=[],scheduleVocal=true,leadInApplied=false}={}){
    this.stop();
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio)throw new Error("Web Audio is not supported in this browser.");
    this.ctx=new Audio();
    let resumeTimer;
    try{
      await Promise.race([
        this.ctx.resume(),
        new Promise((_,reject)=>{resumeTimer=setTimeout(()=>reject(new Error("The phone did not start its audio engine. Tap Create my finished song again and allow audio playback.")),5000);})
      ]);
    }catch(error){this.stop();throw error;}
    finally{if(resumeTimer)clearTimeout(resumeTimer);}
    if(this.ctx?.state!=="running"){this.stop();throw new Error("The phone audio engine is paused. Tap Create my finished song again to allow audio playback.");}
    this.trackLevels={...trackLevels};this.trackControls={...trackControls};
    this.master=this.ctx.createGain();this.master.gain.value=.95;this.master.connect(this.ctx.destination);this.musicBus=this.ctx.createGain();this.musicBus.gain.value=.72;this.musicBus.connect(this.master);this.soloStem="all";this.setupTrackBuses(this.ctx);
    this.generationSeed=Math.floor(Math.random()*1000000000);this.bpm=Math.max(40,Math.min(220,Number(bpm)||112));this.style=style;this.beatMode=!!beatMode;this.keyRoot=((Number(keyRoot)||0)%12+12)%12;this.keyMode=keyMode==="minor"?"minor":"major";
    const sourceOnsets=Array.isArray(vocalOnsets)?vocalOnsets.filter(n=>Number.isFinite(n)&&n>=0&&n<600).slice(0,480):[];
    const sourceClips=(Array.isArray(vocalClips)&&vocalClips.length?vocalClips:[{start:0,end:decodedVocalBuffer?.duration||durationSeconds||600,offset:0}]).map((clip,index)=>({id:String(clip.id||("clip-"+(index+1))),start:Math.max(0,Number(clip.start)||0),end:Math.max((Number(clip.start)||0)+.05,Number(clip.end)||decodedVocalBuffer?.duration||durationSeconds||600),offset:Math.max(0,Number(clip.offset)||0)}));
    const timeline=decodedVocalBuffer&&scheduleVocal&&!leadInApplied?addInstrumentalLeadIn(sourceClips,sourceOnsets,this.bpm):{clips:sourceClips,leadIn:0,sync:estimateBeatPhase(sourceOnsets,this.bpm)};
    this.vocalClips=timeline.clips;this.vocalLeadIn=timeline.leadIn;this.beatSync=timeline.sync;this.beatPhase=0;
    this.melodyNotes=Array.isArray(melodyNotes)?melodyNotes.filter(n=>Number.isFinite(n)&&n>=36&&n<=96).slice(0,48):[];
    this.melodyEvents=(Array.isArray(melodyEvents)?melodyEvents:[]).filter(e=>e&&Number.isFinite(e.time)&&Number.isFinite(e.midi)&&e.time>=0&&e.midi>=36&&e.midi<=96).flatMap(event=>this.vocalClips.filter(clip=>event.time>=clip.start&&event.time<clip.end).map(clip=>({time:clip.offset+event.time-clip.start,midi:event.midi}))).sort((a,b)=>a.time-b.time).slice(0,480);
    this.midiNotes=Array.isArray(midiNotes)?midiNotes.filter(n=>n&&Number.isFinite(n.step)&&Number.isFinite(n.midi)&&n.step>=0&&n.step<16&&n.midi>=36&&n.midi<=96).slice(0,512):[];
    this.drumPattern=drumPattern&&typeof drumPattern==="object"?drumPattern:null;this.harmonyEnabled=!!harmonyEnabled;this.harmonyCursor=0;
    this.vocalOnsets=sourceOnsets.flatMap(onset=>this.vocalClips.filter(clip=>onset>=clip.start&&onset<clip.end).map(clip=>clip.offset+onset-clip.start)).sort((a,b)=>a-b).slice(0,480);
    this.onsetCursor=0;this.lastVocalKickTime=-10;this.songLengthBars=Number.isFinite(durationSeconds)&&durationSeconds>0?Math.max(1,Math.ceil((durationSeconds+this.vocalLeadIn)*this.bpm/240)):0;this.step=0;
    try{await this.loadInstruments(style,[...new Set(this.midiNotes.map(n=>n.instrument||"piano"))]);if(this.harmonyEnabled)await this.loadPreset("choir");}
    catch(error){this.player=null;this.presets={};this.stop();throw error;}
    // Start the arrangement clock only after every required sample has loaded.
    // This keeps vocal melody events and onset accents aligned with playback.
    this.songStartTime=this.ctx.currentTime+.12;this.nextTime=this.songStartTime;
    if(decodedVocalBuffer&&scheduleVocal){
      for(const clip of this.vocalClips){
        const source=this.ctx.createBufferSource();source.buffer=decodedVocalBuffer;
        const highpass=this.ctx.createBiquadFilter();highpass.type="highpass";highpass.frequency.value=65;
        const compressor=this.ctx.createDynamicsCompressor();compressor.threshold.value=-20;compressor.knee.value=12;compressor.ratio.value=2.2;compressor.attack.value=.012;compressor.release.value=.18;
        const gain=this.ctx.createGain();gain.gain.value=.92;
        source.connect(highpass);highpass.connect(compressor);compressor.connect(gain);gain.connect(this.master);
        source.start(this.songStartTime+clip.offset,clip.start,clip.end-clip.start);
      }
    }
    this.timer=setInterval(()=>this.schedule(),25);
  }
  stop(){
    if(this.timer)clearInterval(this.timer);
    this.timer=null;
    if(this.ctx){
      const c=this.ctx;this.ctx=null;
      // OfflineAudioContext has no close() method. Only live AudioContext
      // instances should be closed when moving between stem renders.
      if(typeof c.close==="function"){
        try{const closing=c.close();if(closing&&typeof closing.catch==="function")closing.catch(()=>{});}catch(error){}
      }
    }
    this.player=null;this.presets={};this.musicBus=null;this.trackBuses=null;this.trackPanners={};this.master=null;this.midiNotes=[];
  }
  async renderMix(blob,options={}) {
    const Decoder=window.AudioContext||window.webkitAudioContext;
    const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
    const mobileDevice=/Android|iPhone|iPad|iPod/i.test(navigator.userAgent||"");
    if(!Decoder||(!mobileDevice&&!Offline))throw new Error("Audio rendering is not supported in this browser. Use the latest Chrome.");
    this.stop();
    let vocalBuffer=options.decodedVocalBuffer||null;
    if(!vocalBuffer){
      const decoder=new Decoder();
      try{vocalBuffer=await decoder.decodeAudioData(await blob.arrayBuffer());}
      finally{await decoder.close();}
    }
    const sampleRate=mobileDevice?24000:32000; // Faster phone rendering; desktop keeps the higher sample rate.
    const requestedClips=Array.isArray(options.vocalClips)&&options.vocalClips.length?options.vocalClips:[{start:options.clipStart,end:options.clipEnd,offset:options.clipOffset}];
    let vocalClips=requestedClips.map((clip,index)=>{
      const start=Math.max(0,Math.min(vocalBuffer.duration-.05,Number(clip.start)||0));
      const end=Math.max(start+.05,Math.min(vocalBuffer.duration,Number(clip.end)||vocalBuffer.duration));
      return {id:String(clip.id||("clip-"+(index+1))),start,end,offset:Math.max(0,Math.min(300,Number(clip.offset)||0))};
    }).filter(clip=>clip.end-clip.start>=.05).sort((x,y)=>x.offset-y.offset);
    if(!vocalClips.length)throw new Error("Add at least one valid vocal clip before rendering.");
    const vocalTimeline=options.leadInApplied?{clips:vocalClips,leadIn:0,sync:estimateBeatPhase(options.vocalOnsets,this.bpm)}:addInstrumentalLeadIn(vocalClips,options.vocalOnsets,options.bpm||112);
    vocalClips=vocalTimeline.clips;
    const audioTrackBuffers=[];
    for(const track of (Array.isArray(options.audioTracks)?options.audioTracks:[]).slice(0,12)){
      if(!track?.blob)continue;
      const trackDecoder=new Decoder();let audioBuffer;
      try{audioBuffer=await trackDecoder.decodeAudioData(await track.blob.arrayBuffer());}
      finally{await trackDecoder.close();}
      audioTrackBuffers.push({id:String(track.id||"audio-track"),buffer:audioBuffer,offset:Math.max(0,Math.min(300,Number(track.offset)||0)),gain:Number.isFinite(Number(track.gain))?Math.max(0,Math.min(1.5,Number(track.gain))):1,pan:Math.max(-1,Math.min(1,Number(track.pan)||0))});
    }
    const duration=Math.max(...vocalClips.map(clip=>clip.offset+clip.end-clip.start),...audioTrackBuffers.map(track=>track.offset+track.buffer.duration)),tailSeconds=2.5;
    if(!Number.isFinite(duration)||duration<=0||duration>600)throw new Error("The vocal must be between 1 second and 10 minutes long.");
    if(mobileDevice){
      options.onProgress?.("Preparing phone-friendly live render…");
      const captured=await this.exportMix(blob,{...options,vocalClips,leadInApplied:true,scheduleVocal:false,decodedVocalBuffer:vocalBuffer,decodedAudioTracks:audioTrackBuffers,durationSeconds:duration,drumPattern:options.drumPattern});
      options.onProgress?.("Converting phone recording to WAV…");
      const decoder=new Decoder();
      let liveBuffer;
      try{liveBuffer=await decoder.decodeAudioData(await captured.arrayBuffer());}
      finally{await decoder.close();}
      options.onProgress?.("Finalising WAV export…");
      let livePeak=0;
      for(let channel=0;channel<liveBuffer.numberOfChannels;channel++){
        const data=liveBuffer.getChannelData(channel);
        for(let i=0;i<data.length;i++)livePeak=Math.max(livePeak,Math.abs(data[i]));
      }
      const liveGain=livePeak>0.000001&&options.normalize!==false?Math.min(2.5,Math.pow(10,-1/20)/livePeak):1;
      return encodeStudioWav(liveBuffer,liveGain);
    }
    // Estimate vocal loudness from active 20 ms frames only, ignoring silence.
    // This creates a sensible starting vocal level before the final bus limiter.
    let activeEnergy=0,activeSamples=0;
    const loudnessFrame=Math.max(1,Math.round(vocalBuffer.sampleRate*.05));
    for(let offset=0;offset<vocalBuffer.length;offset+=loudnessFrame){
      const end=Math.min(vocalBuffer.length,offset+loudnessFrame);
      let energy=0,count=0;
      for(let channel=0;channel<vocalBuffer.numberOfChannels;channel++){
        const data=vocalBuffer.getChannelData(channel);
        for(let i=offset;i<end;i++){energy+=data[i]*data[i];count++;}
      }
      const frameRms=Math.sqrt(energy/Math.max(1,count));
      if(frameRms>.008){activeEnergy+=energy;activeSamples+=count;}
    }
    const activeVocalRms=Math.sqrt(activeEnergy/Math.max(1,activeSamples));
    const autoVocalGain=activeVocalRms>.001?Math.max(.65,Math.min(1.8,.14/activeVocalRms)):1;
    const vocalLevel=Number.isFinite(Number(options.vocalLevel))?Math.max(0,Math.min(1.5,Number(options.vocalLevel))):1;
    const beatLevel=Number.isFinite(Number(options.beatLevel))?Math.max(0,Math.min(1.5,Number(options.beatLevel))):1;
    this.ctx=new Offline(2,Math.ceil((duration+tailSeconds)*sampleRate),sampleRate);
    const ctx=this.ctx;
    this.soloStem=options.soloStem||"all";this.trackLevels={...(options.trackLevels||{})};this.trackControls={...(options.trackControls||{})};
    this.master=ctx.createGain();
    const highpass=ctx.createBiquadFilter();highpass.type="highpass";highpass.frequency.value=28;
    const lowShelf=ctx.createBiquadFilter();lowShelf.type="lowshelf";lowShelf.frequency.value=110;lowShelf.gain.value=-.35;
    const mud=ctx.createBiquadFilter();mud.type="peaking";mud.frequency.value=280;mud.Q.value=.8;mud.gain.value=-.8;
    const air=ctx.createBiquadFilter();air.type="highshelf";air.frequency.value=10500;air.gain.value=.45;
    const glue=ctx.createDynamicsCompressor();glue.threshold.value=-18;glue.knee.value=14;glue.ratio.value=1.8;glue.attack.value=.018;glue.release.value=.22;
    const limiter=ctx.createDynamicsCompressor();limiter.threshold.value=this.soloStem==="all"?-2.5:0;limiter.knee.value=0;limiter.ratio.value=this.soloStem==="all"?12:1;limiter.attack.value=.003;limiter.release.value=.12;
    if(this.soloStem!=="all"){glue.threshold.value=0;glue.ratio.value=1;}
    this.master.connect(highpass);highpass.connect(lowShelf);lowShelf.connect(mud);mud.connect(air);air.connect(glue);glue.connect(limiter);limiter.connect(ctx.destination);
    this.musicBus=ctx.createGain();this.musicBus.gain.value=.60*beatLevel;this.musicBus.connect(this.master);
    const effects=options.effects||{};
    const reverbMix=Math.max(0,Math.min(.5,Number(effects.reverb)||0));
    const delayMix=Math.max(0,Math.min(.45,Number(effects.delay)||0));
    const impulseLength=Math.floor(sampleRate*.9),impulse=ctx.createBuffer(2,impulseLength,sampleRate);
    for(let ch=0;ch<2;ch++){const data=impulse.getChannelData(ch);for(let i=0;i<impulseLength;i++)data[i]=(Math.random()*2-1)*Math.pow(1-i/impulseLength,2.6);}
    const convolver=ctx.createConvolver();convolver.buffer=impulse;const reverbWet=ctx.createGain();reverbWet.gain.value=reverbMix;
    this.musicBus.connect(convolver);convolver.connect(reverbWet);reverbWet.connect(this.master);
    const delay=ctx.createDelay(1);delay.delayTime.value=.26;const feedback=ctx.createGain();feedback.gain.value=.18;
    const delayWet=ctx.createGain();delayWet.gain.value=delayMix;this.musicBus.connect(delay);delay.connect(feedback);feedback.connect(delay);delay.connect(delayWet);delayWet.connect(this.master);
    const eqLow=ctx.createBiquadFilter();eqLow.type="lowshelf";eqLow.frequency.value=120;eqLow.gain.value=Math.max(-6,Math.min(6,Number(effects.bass)||0));const eqMid=ctx.createBiquadFilter();eqMid.type="peaking";eqMid.frequency.value=1100;eqMid.Q.value=.8;eqMid.gain.value=Math.max(-6,Math.min(6,Number(effects.mid)||0));const eqHigh=ctx.createBiquadFilter();eqHigh.type="highshelf";eqHigh.frequency.value=5200;eqHigh.gain.value=Math.max(-6,Math.min(6,(Number(effects.tone)||0)+(Number(effects.treble)||0)));this.musicBus.connect(eqLow);eqLow.connect(eqMid);eqMid.connect(eqHigh);eqHigh.connect(this.master);eqHigh.connect(convolver);eqHigh.connect(delay);
    this.setupTrackBuses(ctx);
    this.bpm=Math.max(40,Math.min(220,Number(options.bpm)||112));
    this.style=options.style||"afrobeats";this.generationSeed=Math.floor(Math.random()*1000000000);
    this.keyRoot=((Number(options.keyRoot)||0)%12+12)%12;
    this.keyMode=options.keyMode==="minor"?"minor":"major";
    this.melodyNotes=Array.isArray(options.melodyNotes)?options.melodyNotes.filter(n=>Number.isFinite(n)&&n>=36&&n<=96).slice(0,48):[];
    const sourceEvents=Array.isArray(options.melodyEvents)?options.melodyEvents.filter(e=>e&&Number.isFinite(e.time)&&Number.isFinite(e.midi)&&e.time>=0&&e.midi>=36&&e.midi<=96):[];
    this.melodyEvents=sourceEvents.flatMap(event=>vocalClips.filter(clip=>event.time>=clip.start&&event.time<clip.end).map(clip=>({time:clip.offset+event.time-clip.start,midi:event.midi}))).sort((x,y)=>x.time-y.time).slice(0,480);
    this.harmonyEnabled=!!options.harmonyEnabled;this.harmonyCursor=0;
    const sourceOnsets=Array.isArray(options.vocalOnsets)?options.vocalOnsets.filter(Number.isFinite):[];
    this.vocalOnsets=sourceOnsets.flatMap(onset=>vocalClips.filter(clip=>onset>=clip.start&&onset<clip.end).map(clip=>clip.offset+onset-clip.start)).sort((x,y)=>x-y).slice(0,480);
    this.onsetCursor=0;this.lastVocalKickTime=-10;this.beatSync=vocalTimeline.sync;this.beatPhase=0;this.beatMode=!!options.beatMode;this.songLengthBars=Math.max(1,Math.ceil(duration*this.bpm/240));this.songStartTime=.12;this.melodySourceOffset=0;this.step=0;
    this.midiNotes=Array.isArray(options.midiNotes)?options.midiNotes.filter(n=>n&&Number.isFinite(n.step)&&Number.isFinite(n.midi)&&n.step>=0&&n.step<16&&n.midi>=36&&n.midi<=96).slice(0,512):[];this.drumPattern=options.drumPattern&&typeof options.drumPattern==="object"?options.drumPattern:null;
    try{
      options.onProgress?.(mobileDevice?"Preparing lightweight phone instruments…":"Loading instrument sounds…");
      // WebAudioFont's multi-sample voices create a large number of scheduled
      // nodes and can stall OfflineAudioContext on older Android devices.
      // Use the built-in synth on phones; desktop keeps the sampled instruments.
      if(!mobileDevice){
        await this.loadInstruments(this.style,[...new Set(this.midiNotes.map(n=>n.instrument||"piano"))]);
        if(this.harmonyEnabled&&this.melodyEvents.length)await this.loadPreset("choir");
      }else{
        this.player=null;
        this.presets={};
      }
      for(const track of audioTrackBuffers){
        const source=ctx.createBufferSource();source.buffer=track.buffer;
        const gain=ctx.createGain();gain.gain.value=(this.soloStem==="all"||this.soloStem==="audio")?track.gain:0;
        source.connect(gain);
        if(typeof ctx.createStereoPanner==="function"){const pan=ctx.createStereoPanner();pan.pan.value=track.pan;gain.connect(pan);pan.connect(this.trackBuses.audio);}
        else gain.connect(this.trackBuses.audio);
        source.start(this.songStartTime+track.offset);
      }
      for(const clip of vocalClips){
        const vocal=ctx.createBufferSource();vocal.buffer=vocalBuffer;
        const vocalHighpass=ctx.createBiquadFilter();vocalHighpass.type="highpass";vocalHighpass.frequency.value=65;
        const vocalPresence=ctx.createBiquadFilter();vocalPresence.type="peaking";vocalPresence.frequency.value=3200;vocalPresence.Q.value=.9;vocalPresence.gain.value=.55;
        const vocalComp=ctx.createDynamicsCompressor();vocalComp.threshold.value=-20;vocalComp.knee.value=12;vocalComp.ratio.value=1.7;vocalComp.attack.value=.012;vocalComp.release.value=.18;
        const vocalGain=ctx.createGain();vocalGain.gain.value=(this.soloStem==="all"||this.soloStem==="vocal")?Math.min(2.2,autoVocalGain*.92*vocalLevel):0;
        vocal.connect(vocalHighpass);vocalHighpass.connect(vocalPresence);vocalPresence.connect(vocalComp);vocalComp.connect(vocalGain);vocalGain.connect(this.master);
        const clipDuration=clip.end-clip.start,when=this.songStartTime+clip.offset;
        const fade=Math.min(.012,clipDuration/4);
        vocalGain.gain.setValueAtTime(0,when);vocalGain.gain.linearRampToValueAtTime((this.soloStem==="all"||this.soloStem==="vocal")?Math.min(2.2,autoVocalGain*.92*vocalLevel):0,when+fade);
        vocalGain.gain.setValueAtTime((this.soloStem==="all"||this.soloStem==="vocal")?Math.min(2.2,autoVocalGain*.92*vocalLevel):0,when+clipDuration-fade);
        vocalGain.gain.linearRampToValueAtTime(0,when+clipDuration);
        const frameSize=Math.max(1,Math.round(sampleRate*.08));
        for(let offset=Math.floor(clip.start*sampleRate);offset<Math.floor(clip.end*sampleRate);offset+=frameSize){
          const end=Math.min(vocalBuffer.length,offset+frameSize);let energy=0,count=0;
          for(let channel=0;channel<vocalBuffer.numberOfChannels;channel++){
            const data=vocalBuffer.getChannelData(channel);
            for(let i=offset;i<end;i++){energy+=data[i]*data[i];count++;}
          }
          const rms=Math.sqrt(energy/Math.max(1,count));
          const duck=Math.max(.34,Math.min(.60,.60-Math.max(0,Math.min(1,(rms-.008)/.045))*.26));
          this.musicBus.gain.setTargetAtTime(duck*beatLevel,this.songStartTime+clip.offset+(offset/sampleRate-clip.start),rms>.018?.035:.11);
        }
        this.musicBus.gain.setTargetAtTime(.60*beatLevel,when+clipDuration,.12);
        vocal.start(when,clip.start,clipDuration);
      }
      const sixteenth=60/this.bpm/4,totalSteps=Math.ceil(duration/sixteenth);
      // Start the instrumental at time zero. The lead vocal has a measured,
      // one-bar instrumental lead-in and a beat-grid nudge before it enters.
      for(let step=0;step<totalSteps;step++){
        const stepInBar=step%16;
        const swing=[2,6,10,14].includes(stepInBar)?Math.min(.035,60/this.bpm*.055):0;
        const eventTime=this.songStartTime+step*sixteenth+swing;
        if(eventTime>this.songStartTime+duration)break;
        this.step=step;
        this.playStep(step%16,eventTime,Math.floor(step/16));
      }
      options.onProgress?.("Rendering your vocal and backing track…");
      const rendered=await ctx.startRendering();
      options.onProgress?.("Finalising WAV export…");
      let peak=0;
      for(let channel=0;channel<rendered.numberOfChannels;channel++){
        const data=rendered.getChannelData(channel);
        for(let i=0;i<data.length;i++)peak=Math.max(peak,Math.abs(data[i]));
      }
      const normaliseGain=peak>0.000001&&options.normalize!==false?Math.min(2.5,Math.pow(10,-1/20)/peak):1;
      // Apply peak normalisation during WAV encoding instead of rewriting the
      // entire rendered buffer first. This removes one expensive full-buffer pass.
      return encodeStudioWav(rendered,normaliseGain);
    }finally{
      this.ctx=null;this.player=null;this.presets={};this.musicBus=null;this.trackBuses=null;this.trackPanners={};this.master=null;this.timer=null;
    }
  }
  async exportMix(blob,options={}) {
    if(!window.MediaRecorder)throw new Error("Audio recording export is not supported in this browser. Update Chrome and try again.");
    const Decoder=window.AudioContext||window.webkitAudioContext;
    if(!Decoder)throw new Error("Web Audio is not supported in this browser.");
    let vocalBuffer=options.decodedVocalBuffer;
    if(!vocalBuffer||typeof vocalBuffer.getChannelData!=="function"||!Number.isFinite(vocalBuffer.duration)){
      const decoder=new Decoder();
      try{vocalBuffer=await decoder.decodeAudioData(await blob.arrayBuffer());}
      finally{if(decoder.state!=="closed")await decoder.close().catch(()=>{});}
    }
    options.onProgress?.("Building the backing arrangement…");
    await this.start({...options,durationSeconds:options.durationSeconds||vocalBuffer.duration,scheduleVocal:false,leadInApplied:true});
    const ctx=this.ctx;
    if(!ctx||ctx.state==="closed")throw new Error("The phone audio engine could not start.");
    if(this.timer)clearInterval(this.timer);
    this.songStartTime=ctx.currentTime+.15;
    this.nextTime=this.songStartTime;
    this.step=0;this.harmonyCursor=0;this.onsetCursor=0;
    // Restart the scheduler after resetting its clock. Without this timer,
    // the vocal records but no drum, bass, chord or instrument events are played.
    this.timer=setInterval(()=>this.schedule(),25);
    const capture=ctx.createMediaStreamDestination();
    this.master.connect(capture);
    const requested=Array.isArray(options.vocalClips)&&options.vocalClips.length?options.vocalClips:[{start:options.clipStart||0,end:options.clipEnd||vocalBuffer.duration,offset:options.clipOffset||0}];
    const clips=requested.map(clip=>{
      const start=Math.max(0,Math.min(vocalBuffer.duration-.05,Number(clip.start)||0));
      const end=Math.max(start+.05,Math.min(vocalBuffer.duration,Number(clip.end)||vocalBuffer.duration));
      return {start,end,offset:Math.max(0,Math.min(300,Number(clip.offset)||0))};
    }).filter(clip=>clip.end-clip.start>=.05);
    if(!clips.length)throw new Error("Add at least one valid vocal clip before rendering.");
    const startAt=this.songStartTime;
    const sources=[];
    let expectedEnd=0;
    // Route the lead vocal through a light phone-friendly polish chain.
    const vocalHighpass=ctx.createBiquadFilter();vocalHighpass.type="highpass";vocalHighpass.frequency.value=65;
    const vocalPresence=ctx.createBiquadFilter();vocalPresence.type="peaking";vocalPresence.frequency.value=3200;vocalPresence.Q.value=.9;vocalPresence.gain.value=.55;
    // Estimate active vocal level and bring quieter recordings forward before the master bus.
    let activeEnergy=0,activeSamples=0;
    const levelFrame=Math.max(1,Math.round(vocalBuffer.sampleRate*.05));
    for(let offset=0;offset<vocalBuffer.length;offset+=levelFrame){
      const finish=Math.min(vocalBuffer.length,offset+levelFrame);let energy=0,count=0;
      for(let channel=0;channel<vocalBuffer.numberOfChannels;channel++){
        const data=vocalBuffer.getChannelData(channel);
        for(let i=offset;i<finish;i++){energy+=data[i]*data[i];count++;}
      }
      const rms=Math.sqrt(energy/Math.max(1,count));
      if(rms>.008){activeEnergy+=energy;activeSamples+=count;}
    }
    const activeRms=Math.sqrt(activeEnergy/Math.max(1,activeSamples));
    const autoVocalGain=activeRms>.001?Math.max(.75,Math.min(2.0,.13/activeRms)):1;
    const vocalLevel=Number.isFinite(Number(options.vocalLevel))?Math.max(0,Math.min(1.5,Number(options.vocalLevel))):1;
    const beatLevel=Number.isFinite(Number(options.beatLevel))?Math.max(0,Math.min(1.5,Number(options.beatLevel))):1;
    if(this.musicBus)this.musicBus.gain.value=.72*beatLevel;
    const vocalComp=ctx.createDynamicsCompressor();vocalComp.threshold.value=-24;vocalComp.knee.value=14;vocalComp.ratio.value=3.0;vocalComp.attack.value=.009;vocalComp.release.value=.19;
    const vocalGain=ctx.createGain();vocalGain.gain.value=Math.min(2.4,autoVocalGain*vocalLevel);
    vocalHighpass.connect(vocalPresence);vocalPresence.connect(vocalComp);vocalComp.connect(vocalGain);vocalGain.connect(this.master);
    for(const clip of clips){
      const source=ctx.createBufferSource();source.buffer=vocalBuffer;source.connect(vocalHighpass);
      const length=clip.end-clip.start;
      source.start(startAt+clip.offset,clip.start,length);
      sources.push(source);
      expectedEnd=Math.max(expectedEnd,clip.offset+length);
    }
    // Reuse already-decoded extra tracks; do not decode the same audio again.
    for(const track of (Array.isArray(options.decodedAudioTracks)?options.decodedAudioTracks:[])){
      if(!track?.buffer)continue;
      const source=ctx.createBufferSource();source.buffer=track.buffer;
      const gain=ctx.createGain();gain.gain.value=Number.isFinite(track.gain)?Math.max(0,Math.min(1.5,track.gain)):1;
      source.connect(gain);
      if(typeof ctx.createStereoPanner==="function"){const pan=ctx.createStereoPanner();pan.pan.value=Math.max(-1,Math.min(1,Number(track.pan)||0));gain.connect(pan);pan.connect(this.trackBuses?.audio||this.master);}
      else gain.connect(this.trackBuses?.audio||this.master);
      const offset=Math.max(0,Math.min(300,Number(track.offset)||0));
      source.start(startAt+offset);
      sources.push(source);
      expectedEnd=Math.max(expectedEnd,offset+track.buffer.duration);
    }
    if(!sources.length)throw new Error("No audio clips were available to render.");
    // Apply a low-cost vocal ducking envelope to the music bus.
    if(this.musicBus){
      const bus=this.musicBus.gain,rate=vocalBuffer.sampleRate;
      const frameSize=Math.max(1,Math.round(rate*.20));
      const mono=Array.from({length:vocalBuffer.numberOfChannels},(_,i)=>vocalBuffer.getChannelData(i));
      for(const clip of clips){
        for(let offset=Math.floor(clip.start*rate);offset<Math.floor(clip.end*rate);offset+=frameSize){
          const finish=Math.min(vocalBuffer.length,offset+frameSize);let energy=0,count=0;
          for(const data of mono)for(let i=offset;i<finish;i++){energy+=data[i]*data[i];count++;}
          const rms=Math.sqrt(energy/Math.max(1,count));
          const value=rms>.035?.48*beatLevel:.72*beatLevel;
          bus.setTargetAtTime(value,startAt+clip.offset+(offset/rate-clip.start),.085);
        }
        bus.setTargetAtTime(.72*beatLevel,startAt+clip.offset+(clip.end-clip.start),.18);
      }
    }
    const supported=["audio/webm;codecs=opus","audio/webm","audio/mp4"].find(type=>MediaRecorder.isTypeSupported?.(type));
    let recorder;
    try{recorder=new MediaRecorder(capture.stream,supported?{mimeType:supported}:undefined);}
    catch(error){this.stop();throw new Error("This browser cannot record the live mix. Update Chrome or try a shorter vocal.");}
    return await new Promise((resolve,reject)=>{
      const chunks=[];
      let settled=false,watchdog=null;
      const cleanup=()=>{
        if(settled)return;settled=true;
        if(watchdog)clearTimeout(watchdog);
        capture.stream.getTracks().forEach(track=>track.stop());
        this.stop();
      };
      const fail=message=>{cleanup();reject(message instanceof Error?message:new Error(String(message)));};
      recorder.ondataavailable=event=>{if(event.data?.size)chunks.push(event.data);};
      recorder.onerror=()=>fail(new Error("The browser stopped recording the final mix. Keep the page open and try a shorter vocal."));
      recorder.onstop=()=>{
        const result=new Blob(chunks,{type:recorder.mimeType||"audio/webm"});
        cleanup();
        if(!result.size)reject(new Error("The phone created an empty audio recording. Please try again in Chrome."));
        else resolve(result);
      };
      try{
        recorder.start(500);
        options.onProgress?.("Recording your song in real time…");
        // Failsafe: never leave the production screen waiting forever if an
        // Android browser fails to dispatch an AudioBufferSource onended event.
        watchdog=setTimeout(()=>{
          if(recorder.state==="recording"){
            options.onProgress?.("Finishing the phone recording…");
            recorder.stop();
          }
        },Math.ceil((expectedEnd+2.5)*1000));
      }catch(error){fail(error);}
    });
  }
  schedule(){
    if(!this.ctx)return;
    const sixteenth=60/this.bpm/4;
    while(this.nextTime<this.ctx.currentTime+.12){
      const bar=Math.floor(this.step/16),s=this.step%16;
      this.playStep(s,this.nextTime,bar);
      // Calculate every step from the original song clock. Adding swing to
      // each interval accumulates timing error and makes the beat drift.
      this.step++;
      const nextStep=this.step%16;
      const nextSwing=[2,6,10,14].includes(nextStep)?Math.min(.025,60/this.bpm*.04):0;
      this.nextTime=this.songStartTime+(this.beatPhase||0)+this.step*sixteenth+nextSwing;
    }
  }
  tone(freq,time,duration,type="sine",gain=.12,filter=900){
    const c=this.ctx,o=c.createOscillator(),g=c.createGain(),f=c.createBiquadFilter();
    o.type=type;o.frequency.setValueAtTime(freq,time);f.type="lowpass";f.frequency.value=filter;
    g.gain.setValueAtTime(.0001,time);g.gain.exponentialRampToValueAtTime(gain,time+.012);
    g.gain.exponentialRampToValueAtTime(.0001,time+duration);
    o.connect(f);f.connect(g);g.connect(this.trackBuses?.drums||this.musicBus||this.master);o.start(time);o.stop(time+duration+.03);
  }
  sample(key,midi,time,duration,volume=.5){
    const preset=this.presets[key];
    const destination=this.trackForInstrument(key);
    if(preset&&this.player&&this.ctx){
      this.player.queueWaveTable(this.ctx,destination,preset,time,midi,duration,volume);
      return;
    }
    // Local Web Audio fallback keeps the beat playable if remote samples fail.
    if(!this.ctx||!destination||!Number.isFinite(midi))return;
    const c=this.ctx,frequency=440*Math.pow(2,(midi-69)/12);
    const osc=c.createOscillator(),gain=c.createGain(),filter=c.createBiquadFilter();
    const isBass=key==="bass"||key==="synthBass";
    const isString=key==="strings"||key==="synthStrings"||key==="violin"||key==="cello";
    const isGuitar=key==="guitar"||key==="cleanGuitar"||key==="nylonGuitar";
    osc.type=isBass?"triangle":isGuitar?"sawtooth":isString?"sawtooth":"triangle";
    osc.frequency.setValueAtTime(frequency,time);
    filter.type="lowpass";
    filter.frequency.setValueAtTime(isBass?520:isGuitar?2400:isString?3600:5200,time);
    const peak=Math.max(.0001,Math.min(.16,volume*(isBass?.105:isGuitar?.045:isString?.035:.065)));
    const attack=isGuitar?.006:isString?.09:.025;
    const release=isGuitar?.12:isString?.22:.09;
    const end=time+Math.max(.06,duration);
    gain.gain.setValueAtTime(.0001,time);
    gain.gain.linearRampToValueAtTime(peak,time+attack);
    gain.gain.setValueAtTime(peak,end);
    gain.gain.linearRampToValueAtTime(.0001,end+release);
    osc.connect(filter);filter.connect(gain);gain.connect(destination);
    osc.start(time);osc.stop(end+release+.02);
  }
  kick(time,power=1){
    const c=this.ctx,dest=this.trackBuses?.drums||this.musicBus||this.master;
    const o=c.createOscillator(),g=c.createGain(),body=c.createBiquadFilter();
    o.type="sine";o.frequency.setValueAtTime(148,time);o.frequency.exponentialRampToValueAtTime(43,time+.145);
    body.type="lowpass";body.frequency.value=190;
    g.gain.setValueAtTime(.0001,time);g.gain.exponentialRampToValueAtTime(.82*power,time+.006);g.gain.exponentialRampToValueAtTime(.0001,time+.235);
    o.connect(body);body.connect(g);g.connect(dest);o.start(time);o.stop(time+.245);
    const click=c.createBuffer(1,Math.floor(c.sampleRate*.018),c.sampleRate),data=click.getChannelData(0);
    for(let i=0;i<data.length;i++)data[i]=(Math.random()*2-1)*Math.pow(1-i/data.length,3);
    const src=c.createBufferSource(),hp=c.createBiquadFilter(),cg=c.createGain();src.buffer=click;hp.type="highpass";hp.frequency.value=2600;
    cg.gain.setValueAtTime(.12*power,time);cg.gain.exponentialRampToValueAtTime(.0001,time+.018);
    src.connect(hp);hp.connect(cg);cg.connect(dest);src.start(time);
  }
  snare(time,power=1){
    const c=this.ctx,dest=this.trackBuses?.drums||this.musicBus||this.master;
    const n=Math.floor(c.sampleRate*.22),buffer=c.createBuffer(1,n,c.sampleRate),data=buffer.getChannelData(0);
    for(let i=0;i<n;i++)data[i]=(Math.random()*2-1)*(i<Math.floor(c.sampleRate*.012)?1:.72);
    const source=c.createBufferSource(),filter=c.createBiquadFilter(),noiseGain=c.createGain();source.buffer=buffer;
    filter.type="bandpass";filter.frequency.value=2150;filter.Q.value=.72;
    noiseGain.gain.setValueAtTime(.0001,time);noiseGain.gain.linearRampToValueAtTime(.38*power,time+.004);noiseGain.gain.exponentialRampToValueAtTime(.0001,time+.19);
    source.connect(filter);filter.connect(noiseGain);noiseGain.connect(dest);source.start(time);
    const osc=c.createOscillator(),body=c.createGain();osc.type="triangle";osc.frequency.setValueAtTime(205,time);osc.frequency.exponentialRampToValueAtTime(112,time+.085);
    body.gain.setValueAtTime(.0001,time);body.gain.linearRampToValueAtTime(.22*power,time+.003);body.gain.exponentialRampToValueAtTime(.0001,time+.13);
    osc.connect(body);body.connect(dest);osc.start(time);osc.stop(time+.14);
    for(const offset of [.012,.026]){const clap=c.createBufferSource(),cg=c.createGain(),cf=c.createBiquadFilter();clap.buffer=buffer;cf.type="highpass";cf.frequency.value=1250;
      cg.gain.setValueAtTime(.0001,time+offset);cg.gain.linearRampToValueAtTime(.075*power,time+offset+.002);cg.gain.exponentialRampToValueAtTime(.0001,time+offset+.075);
      clap.connect(cf);cf.connect(cg);cg.connect(dest);clap.start(time+offset);}
  }
  hat(time,duration=.025,volume=.08){
    const c=this.ctx,dest=this.trackBuses?.drums||this.musicBus||this.master,n=Math.max(1,Math.floor(c.sampleRate*duration));
    const buffer=c.createBuffer(1,n,c.sampleRate),data=buffer.getChannelData(0);for(let i=0;i<n;i++)data[i]=(Math.random()*2-1)*(.7+.3*Math.random());
    const source=c.createBufferSource(),filter=c.createBiquadFilter(),gain=c.createGain();source.buffer=buffer;filter.type="highpass";filter.frequency.value=8500;filter.Q.value=.55;
    gain.gain.setValueAtTime(.0001,time);gain.gain.linearRampToValueAtTime(volume,time+.002);gain.gain.exponentialRampToValueAtTime(.0001,time+duration);
    source.connect(filter);filter.connect(gain);gain.connect(dest);source.start(time);
    [1,1.47,1.91].forEach((ratio,index)=>{const osc=c.createOscillator(),og=c.createGain(),hp=c.createBiquadFilter();osc.type="square";osc.frequency.value=6100*ratio;hp.type="highpass";hp.frequency.value=5200;
      og.gain.setValueAtTime(.0001,time);og.gain.linearRampToValueAtTime(volume*(index===0?.12:.065),time+.001);og.gain.exponentialRampToValueAtTime(.0001,time+duration*.72);
      osc.connect(hp);hp.connect(og);og.connect(dest);osc.start(time);osc.stop(time+duration);});
  }
  percussion(time,pitch=1,volume=.045){
    const c=this.ctx,dest=this.trackBuses?.drums||this.musicBus||this.master,n=Math.max(1,Math.floor(c.sampleRate*.075));
    const buffer=c.createBuffer(1,n,c.sampleRate),data=buffer.getChannelData(0);for(let i=0;i<n;i++)data[i]=(Math.random()*2-1)*Math.pow(1-i/n,2.2);
    const src=c.createBufferSource(),band=c.createBiquadFilter(),gain=c.createGain();src.buffer=buffer;band.type="bandpass";band.frequency.value=950+pitch*620;band.Q.value=1.1;
    gain.gain.setValueAtTime(.0001,time);gain.gain.linearRampToValueAtTime(volume,time+.003);gain.gain.exponentialRampToValueAtTime(.0001,time+.075);
    src.connect(band);band.connect(gain);gain.connect(dest);src.start(time);
  }
  shaker(time,duration=.05,volume=.04){
    const c=this.ctx,n=Math.max(1,Math.floor(c.sampleRate*duration));
    const buffer=c.createBuffer(1,n,c.sampleRate),data=buffer.getChannelData(0);
    for(let i=0;i<n;i++)data[i]=(Math.random()*2-1)*(Math.random()>.45?1:.25);
    const source=c.createBufferSource(),filter=c.createBiquadFilter(),gain=c.createGain();
    source.buffer=buffer;filter.type="highpass";filter.frequency.value=4200;
    gain.gain.setValueAtTime(volume,time);gain.gain.exponentialRampToValueAtTime(.0001,time+duration);
    source.connect(filter);filter.connect(gain);gain.connect(this.trackBuses?.drums||this.musicBus);source.start(time);
  }
  tom(time,frequency=100,volume=.08){
    const c=this.ctx,osc=c.createOscillator(),gain=c.createGain();
    osc.type="sine";osc.frequency.setValueAtTime(frequency*1.7,time);osc.frequency.exponentialRampToValueAtTime(frequency,time+.09);
    gain.gain.setValueAtTime(volume,time);gain.gain.exponentialRampToValueAtTime(.0001,time+.20);
    osc.connect(gain);gain.connect(this.trackBuses?.drums||this.musicBus);osc.start(time);osc.stop(time+.21);
  }
  rim(time,duration=.035,volume=.045){
    const c=this.ctx,osc=c.createOscillator(),gain=c.createGain(),filter=c.createBiquadFilter();
    osc.type="square";osc.frequency.value=1850;filter.type="highpass";filter.frequency.value=1200;
    gain.gain.setValueAtTime(volume,time);gain.gain.exponentialRampToValueAtTime(.0001,time+duration);
    osc.connect(filter);filter.connect(gain);gain.connect(this.trackBuses?.drums||this.musicBus);osc.start(time);osc.stop(time+duration+.005);
  }
  noise(time,duration,gain,frequency){
    const c=this.ctx,n=Math.floor(c.sampleRate*duration),b=c.createBuffer(1,n,c.sampleRate),d=b.getChannelData(0);
    for(let i=0;i<n;i++)d[i]=Math.random()*2-1;
    const s=c.createBufferSource(),f=c.createBiquadFilter(),g=c.createGain();
    s.buffer=b;f.type="highpass";f.frequency.value=frequency;g.gain.setValueAtTime(gain,time);
    g.gain.exponentialRampToValueAtTime(.001,time+duration);
    s.connect(f);f.connect(g);g.connect(this.trackBuses?.drums||this.musicBus||this.master);s.start(time);
  }
  scaleTranspose(note,steps){
    const scale=this.keyMode==="minor"?[0,2,3,5,7,8,10]:[0,2,4,5,7,9,11];
    let value=note,remaining=Math.abs(steps),direction=Math.sign(steps);
    while(remaining>0){value+=direction;const pc=((value-this.keyRoot)%12+12)%12;if(scale.includes(pc))remaining--;}
    return value;
  }
  nearestChordTone(note,chord){
    const tones=chord.map(n=>((n%12)+12)%12);
    let best=note,bestDistance=Infinity;
    for(let candidate=note-6;candidate<=note+6;candidate++){
      if(tones.includes(((candidate%12)+12)%12)){
        const distance=Math.abs(candidate-note);
        if(distance<bestDistance){best=candidate;bestDistance=distance;}
      }
    }
    return best;
  }
  sectionForBar(bar){
    if(!this.songLengthBars)return "loop";
    const p=bar/this.songLengthBars;
    if(bar===0)return "intro";
    const bodyProgress=(bar-1)/Math.max(1,this.songLengthBars-1);
    if(bodyProgress<.30)return "verse";
    if(bodyProgress<.42)return "pre";
    if(bodyProgress<.68)return "chorus";
    if(bodyProgress<.82)return "verse";
    if(bodyProgress<.96)return "final";
    return "outro";
  }
  sectionEnergy(section){return ({intro:.72,verse:.68,pre:.84,chorus:1,final:1.08,outro:.34,loop:.82})[section]||.7;}
  chordForBar(bar){
    // Four-bar pop/gospel/Afrobeats progressions with seventh colours.
    const major=[
      {degree:0,intervals:[0,4,7,11]},
      {degree:7,intervals:[0,4,7,10]},
      {degree:9,intervals:[0,3,7,10]},
      {degree:5,intervals:[0,4,7,11]}
    ];
    const minor=[
      {degree:0,intervals:[0,3,7,10]},
      {degree:8,intervals:[0,4,7,11]},
      {degree:3,intervals:[0,4,7,11]},
      {degree:10,intervals:[0,4,7,10]}
    ];
    const progressionOffset=this.generationSeed%4;
    const item=(this.keyMode==="minor"?minor:major)[((bar+progressionOffset)%4+4)%4];
    const root=48+this.keyRoot+item.degree;
    return item.intervals.map(interval=>root+interval);
  }
  bassNoteForBar(bar){return this.chordForBar(bar)[0]-12;}
  scaleNoteForBar(bar,degree,octave=60){
    const scale=this.keyMode==="minor"?[0,2,3,5,7,8,10]:[0,2,4,5,7,9,11];
    const root=this.keyRoot+scale[((degree%7)+7)%7];
    return octave+root;
  }

  playBeatStep(s,t,bar){
    const elapsed=t-this.songStartTime;
    const vocalBusy=this.melodyEvents.some(event=>event.time>=elapsed-.06&&event.time<=elapsed+.20);
    const chord=this.chordForBar(bar);
    const custom=this.drumPattern||{};
    const kickSteps=Array.isArray(custom.kick)?custom.kick:[0,6,10,14];
    const snareSteps=Array.isArray(custom.snare)?custom.snare:[4,12];
    const hatSteps=Array.isArray(custom.hat)?custom.hat:[0,2,4,6,8,10,12,14];
    const shakerSteps=Array.isArray(custom.shaker)?custom.shaker:[3,11,15];
    const bassSteps=Array.isArray(custom.bassSteps)?custom.bassSteps:(this.style==="amapiano"?[0,3,7,10,14]:[0,6,10,14]);
    const bassOffsets=custom.bassOffsets&&typeof custom.bassOffsets==="object"?custom.bassOffsets:{};
    const section=this.sectionForBar(bar);
    const energy=this.sectionEnergy(section);
    const intro=section==="intro",outro=section==="outro";
    const chorus=section==="chorus"||section==="final";
    // Reinforce only clear vocal phrase entrances, at their measured sample time.
    // The cooldown prevents rapid syllables from becoming a stream of kick drums.
    let vocalPhraseKick=false;
    const onsetWindow=60/this.bpm/4;
    while(this.onsetCursor<this.vocalOnsets.length&&this.vocalOnsets[this.onsetCursor]<elapsed-.055)this.onsetCursor++;
    const vocalAttack=this.vocalOnsets[this.onsetCursor];
    if(Number.isFinite(vocalAttack)&&vocalAttack>=elapsed-.055&&vocalAttack<elapsed+onsetWindow-.005){
      const previous=this.vocalOnsets[this.onsetCursor-1];
      const phraseStart=!Number.isFinite(previous)||vocalAttack-previous>=.42;
      const attackTime=t+Math.max(0,vocalAttack-elapsed);
      if(phraseStart&&vocalAttack-(this.lastVocalKickTime??-10)>=.48){
        this.kick(attackTime,1.08*energy);
        this.lastVocalKickTime=vocalAttack;
        vocalPhraseKick=true;
      }
      this.rim(attackTime,.03,.028*energy);
      this.onsetCursor++;
    }
    // A strong, repeatable drum foundation. The singer's phrase kick replaces
    // the grid hit in this sixteenth so the two transients do not double.
    if(!outro&&kickSteps.includes(s)&&(!intro||s===0||s===8)&&!vocalPhraseKick)this.kick(t,(s===0?1.12:1)*(intro?.72:energy));
    if(!outro&&snareSteps.includes(s)&&(!intro||s===12))this.snare(t,(intro?.48:chorus?.98:.88)*energy);
    if(!outro&&hatSteps.includes(s)){
      const accent=s%4===0?1:.72;
      this.hat(t,.032,(this.style==="amapiano"?.085:.078)*accent*energy);
    }
    if(!outro&&shakerSteps.includes(s)&&(!intro||s%4===0))this.shaker(t,.052,.052*(intro?.65:energy));
    // Small end-of-four-bar fills only; they never disturb the main beat.
    if(!intro&&!outro&&bar%4===3&&[14,15].includes(s)){
      if(s===14)this.tom(t,58,.075*energy);
      else this.snare(t,.34*energy);
    }
    // Keep the bass locked to the same 16-step clock as the drums.
    const bassMidi=this.bassNoteForBar(bar);
    if(!intro&&!outro&&bassSteps.includes(s)){
      const offset=Number.isFinite(Number(bassOffsets[s]))?Number(bassOffsets[s]):((s===10||s===14)?12:0);
      const instrument=this.style==="amapiano"?"synthBass":"bass";
      this.sample(instrument,bassMidi+offset,t,this.style==="amapiano"?.34:.42,(this.style==="amapiano"?.50:.43)*energy);
    }
    // Chords are deliberately simple and leave the lead singer in front.
    if(s===0&&!outro){
      chord.forEach((note,index)=>this.sample("piano",note,t,1.05,(this.style==="gospel"?.18:.12)*energy));
      if(this.style==="amapiano"&&!intro)this.sample("electricPiano",chord[1]+12,t+.015,.62,.085*energy);
    }
    if(this.style==="afrobeats"&&!intro&&!outro&&!vocalBusy&&[4,12].includes(s)){
      this.sample("cleanGuitar",chord[(bar+Math.floor(s/4))%3]+12,t,.24,.12*energy);
    }
    if(this.style==="afrobeats"&&!intro&&!outro){
      for(const hit of getAfrobeatsChopNotes({step:s,bar,seed:this.generationSeed,chord,vocalBusy})){
        this.sample(hit.delay?"guitar":"cleanGuitar",hit.midi,t+(hit.delay||0),hit.delay ? 0.16 : 0.20,(chorus?.17:.12)*energy*hit.velocity);
      }
    }
    if(!intro&&!outro){
      for(const hit of getStyleCompNotes({style:this.style,step:s,bar,seed:this.generationSeed,chord,vocalBusy})){
        this.sample(hit.instrument,hit.midi,t+(hit.delay||0),hit.duration,(chorus?.17:.12)*energy*hit.velocity);
      }
    }
  }
  playStep(s,t,bar){
    if(this.beatMode){this.playBeatStep(s,t,bar);return;}
    const elapsed=t-this.songStartTime;
    // Keep melodic accompaniment out of the lead singer's way. The analysis
    // events are mapped to the arrangement timeline during export and preview.
    const vocalBusy=this.melodyEvents.some(event=>event.time>=elapsed-.07&&event.time<=elapsed+.24);
    const chord=this.chordForBar(bar);
    for(const note of this.midiNotes||[]){
      if(note.step!==s||(Number.isFinite(note.bar)&&note.bar!==bar%4))continue;
      const instrument=PRESETS[note.instrument]?note.instrument:"piano";
      const duration=Math.max(.08,Math.min(4,(Number(note.durationBeats)||.5)*60/this.bpm));
      this.sample(instrument,Math.max(36,Math.min(96,Math.round(note.midi))),t,duration,Math.max(.02,Math.min(1,Number(note.velocity)||.75)));
    }
    if(this.harmonyEnabled&&this.melodyEvents.length){
      // Vocal pitch samples are not quantised to the beat grid. Schedule every
      // detected note inside this sixteenth-note window at its real offset.
      const sixteenth=60/this.bpm/4;
      while(this.harmonyCursor<this.melodyEvents.length){
        const event=this.melodyEvents[this.harmonyCursor];
        if(event.time>=elapsed+sixteenth)break;
        this.harmonyCursor++;
        if(event.time<elapsed-.025)continue;
        const eventTime=t+Math.max(0,event.time-elapsed);
        const nextEvent=this.melodyEvents[this.harmonyCursor];
        const duration=Math.max(.16,Math.min(.68,(nextEvent?.time-event.time)||.40));
        const lead=event.midi;
        const soprano=this.nearestChordTone(this.scaleTranspose(lead,2)+12,chord.map(n=>n+12));
        const alto=this.nearestChordTone(this.scaleTranspose(lead,-2),chord);
        const tenor=this.nearestChordTone(this.scaleTranspose(lead,-4),chord.map(n=>n-12));
        this.sample("choir",Math.max(64,Math.min(88,soprano)),eventTime,duration,.082);
        this.sample("choir",Math.max(52,Math.min(78,alto)),eventTime,duration,.073);
        this.sample("choir",Math.max(43,Math.min(69,tenor)),eventTime,duration,.068);
      }
    }
    // Lock percussion to the singer's detected attacks, not only to a generic loop.
    // A minimum spacing avoids turning every syllable into a kick drum hit.
    let vocalAttack=false;
    while(this.onsetCursor<this.vocalOnsets.length&&this.vocalOnsets[this.onsetCursor]<elapsed-.055)this.onsetCursor++;
    const attack=this.vocalOnsets[this.onsetCursor];
    if(Number.isFinite(attack)&&attack>=elapsed-.055&&attack<elapsed+60/this.bpm/4-.005){
      const attackTime=t+Math.max(0,attack-elapsed);
      this.rim(attackTime,.035,.045);
      const previous=this.lastVocalKickTime??-10;
      const beatPeriod=60/this.bpm;
      const beatOffset=((attack-(this.beatPhase||0))%beatPeriod+beatPeriod)%beatPeriod;
      const distanceToBeat=Math.min(beatOffset,beatPeriod-beatOffset);
      const previousOnset=this.vocalOnsets[this.onsetCursor-1];
      const phraseStart=!Number.isFinite(previousOnset)||attack-previousOnset>=.42;
      // Only reinforce clear phrase starts that sit on the song's beat grid.
      // This keeps kicks musical instead of firing on every syllable.
      if(phraseStart&&distanceToBeat<=Math.min(.12,beatPeriod*.16)&&attack-previous>=.48){
        this.kick(attackTime,1.18);
        this.lastVocalKickTime=attack;
        vocalAttack=true;
      }
      this.onsetCursor++;
    }
    const section=this.sectionForBar(bar),energy=this.sectionEnergy(section);
    const chorus=section==="chorus"||section==="final";
    const intro=section==="intro",outro=section==="outro";
    const fill=(bar%4===3)&&!intro&&!outro;
    if(s===0&&!outro){
      const padLevel=vocalBusy ? 0.62 : 1;
      chord.forEach(n=>this.sample("piano",n,t,1.25,(this.style==="gospel"?.19:.105)*energy*padLevel));
      if(!intro&&!vocalBusy)this.sample("electricPiano",chord[1]+12,t+.018,.72,.07*energy);
    }
    if(s===8&&!intro&&!outro&&this.style!=="highlife"){
      if(!vocalBusy)chord.slice(0,3).forEach(n=>this.sample("electricPiano",n+12,t,.58,(chorus?.10:.06)*energy));
    }
    // Sparse call-and-response follows the detected vocal contour in the actual key.
    if(!vocalBusy&&this.melodyNotes.length&&[2,6,10,14].includes(s)){
      const phraseIndex=(bar*4+[2,6,10,14].indexOf(s))%this.melodyNotes.length;
      const sungNote=this.melodyNotes[phraseIndex];
      const responseNote=Math.max(48,Math.min(88,sungNote+12));
      const instrument=this.style==="gospel"?"organ":this.style==="amapiano"?"piano":"cleanGuitar";
      this.sample(instrument,responseNote,t,.24,this.style==="gospel"?.11:.13);
    }
    const patterns={
      afrobeats:[[0,6,10,14],[0,7,10,13],[0,5,8,11,14],[0,6,9,12,15]],
      amapiano:[[0,7,10,14],[0,6,11,14],[0,5,9,12,15],[0,7,10,13]],
      highlife:[[0,8],[0,6,12],[0,8,14],[0,7,12]],
      gospel:[[0,6,8,14],[0,4,8,12],[0,7,8,14],[0,6,10,12,14]]
    };
    // Rotate the groove phrase for each new generation, then shift it every four bars.
    // This prevents every uploaded vocal from receiving the same four-bar drum loop.
    const phraseShift=this.generationSeed%4;
    const generatedKicks=(patterns[this.style]||patterns.afrobeats)[(bar+phraseShift+Math.floor(bar/4))%4];
    const variation=this.generationSeed%4;
    const snarePatterns={
      afrobeats:[[4,12],[4,11,12],[3,7,12],[4,12,15]],
      amapiano:[[4,12],[4,11,12],[4,10,12],[3,7,12]],
      highlife:[[4,12],[4,12,14],[3,11],[4,10,12]],
      gospel:[[4,12],[4,11,12],[3,7,12],[4,12,15]]
    };
    const hatPatterns=[
      [0,2,4,6,8,10,12,14],[1,3,5,7,9,11,13,15],
      [0,3,4,7,8,11,12,15],[0,2,5,6,8,10,13,14]
    ];
    const generatedSnares=(snarePatterns[this.style]||snarePatterns.afrobeats)[(bar+variation)%4];
    const generatedHats=hatPatterns[(variation+Math.floor(bar/2))%4];
    const generatedShakers=this.style==="highlife"?[3,7,11,15]:variation===0?[3,11,15]:variation===1?[2,6,10,14]:variation===2?[1,5,9,13]:[3,7,11,15];
    const custom=this.drumPattern||{};
    const kicks=Array.isArray(custom.kick)?custom.kick:generatedKicks;
    const snareSteps=Array.isArray(custom.snare)?custom.snare:generatedSnares;
    const hatSteps=Array.isArray(custom.hat)?custom.hat:generatedHats;
    const shakerSteps=Array.isArray(custom.shaker)?custom.shaker:generatedShakers;
    if(!intro&&!outro&&kicks.includes(s)&&!vocalAttack)this.kick(t,(fill&&s>=12?1.1:1)*energy);
    if(!intro&&!outro&&snareSteps.includes(s))this.snare(t,.92*energy);
    if(!intro&&!outro){
      const defaultHat=(this.style==="amapiano"||this.style==="afrobeats")?hatSteps.includes(s):s%4===2||hatSteps.includes(s);
      if(defaultHat)this.hat(t,.028,(bar%2===0?.075:.055)*energy);
      if(shakerSteps.includes(s))this.shaker(t,.04,.04*energy);
    }
    const bassMidi=this.bassNoteForBar(bar);
    const bassGrooveShift=this.generationSeed%2;
    const generatedBassSteps=this.style==="amapiano"?[[0,3,7,10,14],[0,2,7,11,14]][bassGrooveShift]:[[0,6,10,14],[0,5,10,13]][bassGrooveShift];
    const bassSteps=Array.isArray(custom.bassSteps)?custom.bassSteps:generatedBassSteps;
    const bassOffsets=custom.bassOffsets&&typeof custom.bassOffsets==="object"?custom.bassOffsets:null;
    if(!intro&&!outro&&bassSteps.includes(s)){
      const fallbackOffset=(s===10||s===14)?12:0;
      const note=bassMidi+(bassOffsets&&Number.isFinite(Number(bassOffsets[s]))?Number(bassOffsets[s]):fallbackOffset);
      const bassDuration=this.style==="amapiano"?.34:.42;
      this.sample(this.style==="amapiano"?"synthBass":"bass",note,t,bassDuration,(this.style==="amapiano"?.46:.40)*energy);
    }
    if(this.style==="amapiano"&&!intro&&!outro&&[3,7,11,15].includes(s)){
      const offsets=[7,5,10,7];
      this.sample("synthBass",bassMidi+offsets[bar%4]+(s===11?5:0),t,.30,.56*energy);
    }
    if(this.style==="highlife"&&!intro&&!outro&&!vocalBusy&&[2,6,10,14].includes(s)){
      const n=chord[(bar+Math.floor(s/4))%3]+12;
      this.sample("cleanGuitar",n,t,.34,.34*energy);
      this.sample("guitar",n+7,t+.025,.28,.20*energy);
    }
    if(this.style==="gospel"&&!intro&&!outro&&[0,8].includes(s)){
      chord.forEach(n=>this.sample("piano",n,t,1.05,.18*energy));
      if(s===8)this.sample("organ",chord[0]-12,t,.9,.18*energy);
      if(s===0)this.sample("strings",chord[0]-12,t,1.6,.12*energy);
    }
    // Syncopated guitar chops give the Afrobeats groove a clear offbeat pocket.
    // The helper is deterministic and leaves space whenever the singer is active.
    if(this.style==="afrobeats"&&!intro&&!outro){
      for(const hit of getAfrobeatsChopNotes({step:s,bar,seed:this.generationSeed,chord,vocalBusy})){
        this.sample(hit.delay?"guitar":"cleanGuitar",hit.midi,t+(hit.delay||0),hit.delay ? 0.16 : 0.20,(chorus?.17:.12)*energy*hit.velocity);
      }
    }
    if(this.style==="afrobeats"&&!intro&&!outro&&!vocalBusy&&[0,4,8,12].includes(s)){
      const melody=chord[(bar+s/4)%3]+12;
      this.sample("cleanGuitar",melody,t,.35,(chorus?.22:.14)*energy);
    }
    if(this.style==="amapiano"&&!intro&&!outro&&[0,8].includes(s)){
      chord.forEach(n=>this.sample("electricPiano",n+12,t,.8,(chorus?.17:.12)*energy));
    }
    // Light offbeat chord answers add the warm, bouncy Amapiano pocket.
    // Keep them quiet and skip them whenever the singer is active.
    if(this.style==="amapiano"&&!intro&&!outro&&!vocalBusy&&[6,14].includes(s)){
      chord.slice(0,3).forEach(n=>this.sample("electricPiano",n+12,t,.34,.075*energy));
    }
    if(!intro&&!outro){
      const percSteps=this.style==="highlife"?[2,6,10,14]:this.style==="gospel"?[3,7,11,15]:[2,5,9,13];
      if(percSteps.includes(s))this.percussion(t,(bar+s)%3,.035*energy);
      if((this.style==="afrobeats"||this.style==="highlife")&&[7,15].includes(s))this.rim(t,.028,.032*energy);
      if(fill&&s===11)this.snare(t,.24*energy);
    }
    if(!intro&&!outro&&fill&&[12,13,14,15].includes(s)){
      if(s===12||s===14)this.tom(t,s===12?54:45,.10*energy);
      else this.snare(t,.50*energy);
      if(s===15)this.kick(t,.78*energy);
    }
  }
}
