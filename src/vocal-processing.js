// Offline vocal polish: conservative noise gating, gentle EQ,
// compression, and subtle generated-room reverb. Original recording is preserved.
function reduceRoomNoise(buffer) {
  const channels=buffer.numberOfChannels;
  const rate=buffer.sampleRate;
  const frameSize=Math.max(1,Math.round(rate*0.01));
  const threshold=0.0018; // approximately -55 dBFS
  const floorGain=0.28;   // reduce quiet noise, never hard-mute it
  const attack=Math.exp(-1/Math.max(1,rate*0.008));
  const release=Math.exp(-1/Math.max(1,rate*0.11));
  const data=Array.from({length:channels},(_,c)=>buffer.getChannelData(c));
  let gain=1;
  for(let start=0;start<buffer.length;start+=frameSize){
    const end=Math.min(buffer.length,start+frameSize);
    let energy=0,count=0;
    for(let c=0;c<channels;c++) for(let i=start;i<end;i++){
      const sample=data[c][i]; energy+=sample*sample; count++;
    }
    const rms=Math.sqrt(energy/Math.max(1,count));
    // Soft transition avoids abrupt chopping of quiet vocal tails.
    const target=rms<threshold?floorGain+(1-floorGain)*(rms/threshold):1;
    const coefficient=target<gain?attack:release;
    for(let i=start;i<end;i++){
      gain=target+(gain-target)*coefficient;
      for(let c=0;c<channels;c++) data[c][i]*=gain;
    }
  }
  return buffer;
}
function makeImpulse(context, seconds=1.25, decay=2.6) {
  const length=Math.floor(context.sampleRate*seconds);
  const impulse=context.createBuffer(2,length,context.sampleRate);
  for(let channel=0;channel<2;channel++){
    const data=impulse.getChannelData(channel);
    for(let i=0;i<length;i++) data[i]=(Math.random()*2-1)*Math.pow(1-i/length,decay);
  }
  return impulse;
}

function estimateF0(samples, center, sampleRate) {
  const minLag=Math.max(2,Math.floor(sampleRate/420));
  const maxLag=Math.min(Math.floor(sampleRate/75),Math.floor(samples.length/2)-2);
  const radius=Math.floor(sampleRate*0.018);
  let bestLag=0,best=-1;
  for(let lag=minLag;lag<=maxLag;lag++){
    let cross=0,a=0,b=0;
    for(let i=-radius;i<radius;i++){
      const x=samples[center+i]||0,y=samples[center+i+lag]||0;
      cross+=x*y;a+=x*x;b+=y*y;
    }
    const score=cross/Math.sqrt((a*b)||1);
    if(score>best){best=score;bestLag=lag;}
  }
  return best>0.72&&bestLag?sampleRate/bestLag:0;
}
function nearestScaleFrequency(frequency,keyRoot,keyMode) {
  const midi=69+12*Math.log2(frequency/440);
  const allowed=keyMode==="minor"?[0,2,3,5,7,8,10]:[0,2,4,5,7,9,11];
  let best=midi,distance=Infinity;
  for(let note=Math.round(midi)-2;note<=Math.round(midi)+2;note++){
    const pc=((note-(keyRoot||0))%12+12)%12;
    if(!allowed.includes(pc))continue;
    const d=Math.abs(note-midi);
    if(d<distance){distance=d;best=note;}
  }
  return 440*Math.pow(2,(best-69)/12);
}
// Experimental monophonic PSOLA-style correction for a single lead vocal.
// Unvoiced sounds are retained; pitch movement is limited to one semitone.
function tuneBuffer(input,keyRoot=0,keyMode="major",strength=0.72) {
  const rate=input.sampleRate,length=input.length,channels=input.numberOfChannels;
  const mono=new Float32Array(length);
  const source=Array.from({length:channels},(_,c)=>input.getChannelData(c));
  for(let c=0;c<channels;c++)for(let i=0;i<length;i++)mono[i]+=source[c][i]/channels;
  const decimation=4,analysisRate=rate/decimation;
  const analysis=new Float32Array(Math.ceil(length/decimation));
  for(let i=0;i<analysis.length;i++){let sum=0,count=0;for(let j=0;j<decimation&&i*decimation+j<length;j++){sum+=mono[i*decimation+j];count++;}analysis[i]=sum/count;}
  const hop=Math.max(1,Math.round(rate*0.01));
  const sums=Array.from({length:channels},()=>new Float32Array(length));
  const weights=new Float32Array(length);
  for(let center=Math.round(rate*0.025);center<length-Math.round(rate*0.025);center+=hop){
    const f0=estimateF0(analysis,Math.round(center/decimation),analysisRate);
    if(!f0)continue;
    const target=nearestScaleFrequency(f0,keyRoot,keyMode);
    const maxSemitones=strength>=0.95?3:1.5;
    const correction=Math.pow(target/f0,Math.max(0,Math.min(1,strength)));
    const limited=Math.max(f0/Math.pow(2,maxSemitones/12),Math.min(f0*Math.pow(2,maxSemitones/12),f0*correction));
    const sourcePeriod=rate/f0,targetPeriod=rate/limited;
    const half=Math.max(8,Math.min(Math.round(sourcePeriod),Math.round(rate*0.012)));
    const grainRange=Math.ceil(hop/targetPeriod)+2;
    for(let n=-grainRange;n<=grainRange;n++){
      const srcCenter=Math.round(center+n*sourcePeriod);
      const dstCenter=Math.round(center+n*targetPeriod);
      for(let offset=-half;offset<=half;offset++){
        const src=srcCenter+offset,dst=dstCenter+offset;
        if(src<0||src>=length||dst<0||dst>=length)continue;
        const window=0.5+0.5*Math.cos(Math.PI*offset/(half+1));
        weights[dst]+=window;
        for(let c=0;c<channels;c++)sums[c][dst]+=source[c][src]*window;
      }
    }
  }
  const output=new OfflineAudioContext(channels,length,rate).createBuffer(channels,length,rate);
  for(let c=0;c<channels;c++){
    const out=output.getChannelData(c);
    for(let i=0;i<length;i++)out[i]=weights[i]>0?sums[c][i]/weights[i]:source[c][i];
  }
  return output;
}
export async function correctVocalPitch(blob,keyRoot=0,keyMode="major",strength=0.72) {
  const decoder=new AudioContext();
  let input;
  try { input=await decoder.decodeAudioData(await blob.arrayBuffer()); }
  finally { await decoder.close(); }
  const tuned=tuneBuffer(input,keyRoot,keyMode,strength);
  const offline=new OfflineAudioContext(tuned.numberOfChannels,tuned.length,tuned.sampleRate);
  const source=offline.createBufferSource();source.buffer=tuned;
  const highpass=offline.createBiquadFilter();highpass.type="highpass";highpass.frequency.value=75;
  const compressor=offline.createDynamicsCompressor();compressor.threshold.value=-22;compressor.ratio.value=2.2;
  source.connect(highpass);highpass.connect(compressor);compressor.connect(offline.destination);source.start(0);
  return encodeWav(await offline.startRendering());
}

export async function processVocal(blob,mode="natural") {
  const decoder=new AudioContext();
  let input;
  try { input=await decoder.decodeAudioData(await blob.arrayBuffer()); }
  finally { await decoder.close(); }
  reduceRoomNoise(input);
  // Smoothed 50 ms phrase-level gain riding; quiet breaths/noise are not boosted.
  const windowSize=Math.max(1,Math.round(input.sampleRate*0.05));
  const channelData=Array.from({length:input.numberOfChannels},(_,c)=>input.getChannelData(c));
  let appliedGain=1;
  const targetRms=mode==="tight"?0.16:0.125;
  for(let start=0;start<input.length;start+=windowSize){
    const end=Math.min(input.length,start+windowSize);let energy=0,count=0;
    for(const channel of channelData)for(let i=start;i<end;i++){energy+=channel[i]*channel[i];count++;}
    const rms=Math.sqrt(energy/Math.max(1,count));
    const desired=rms<0.003?1:Math.max(0.72,Math.min(mode==="tight"?3.2:2.2,targetRms/Math.max(rms,0.0001)));
    const smooth=desired<appliedGain?0.32:0.12;
    for(let i=start;i<end;i++){appliedGain+=(desired-appliedGain)*smooth;for(const channel of channelData)channel[i]*=appliedGain;}
  }
  const offline=new OfflineAudioContext(2,input.length,input.sampleRate);
  const source=offline.createBufferSource(); source.buffer=input;
  const highpass=offline.createBiquadFilter();
  highpass.type="highpass"; highpass.frequency.value=100; highpass.Q.value=0.707;
  const breathControl=offline.createBiquadFilter();
  breathControl.type="highshelf"; breathControl.frequency.value=7600; breathControl.gain.value=-1.2;
  const presence=offline.createBiquadFilter();
  presence.type="peaking"; presence.frequency.value=3200; presence.Q.value=0.85; presence.gain.value=1.2;
  const compressor=offline.createDynamicsCompressor();
  compressor.threshold.value=mode==="tight"?-25:-22; compressor.knee.value=18; compressor.ratio.value=mode==="tight"?3.4:2.7;
  compressor.attack.value=0.008; compressor.release.value=0.18;
  // Split-band de-essing: keep the vocal body intact while gently controlling sharp sibilants.
  const bodyBand=offline.createBiquadFilter();bodyBand.type="lowpass";bodyBand.frequency.value=6200;bodyBand.Q.value=.707;
  const sibilanceBand=offline.createBiquadFilter();sibilanceBand.type="highpass";sibilanceBand.frequency.value=6200;sibilanceBand.Q.value=.707;
  const deEsser=offline.createDynamicsCompressor();deEsser.threshold.value=-30;deEsser.knee.value=8;deEsser.ratio.value=3.5;deEsser.attack.value=.002;deEsser.release.value=.075;
  const sibilanceGain=offline.createGain();sibilanceGain.gain.value=.62;
  const vocalSum=offline.createGain();
  const dry=offline.createGain(); dry.gain.value=0.88;
  const convolver=offline.createConvolver(); convolver.buffer=makeImpulse(offline);
  const wet=offline.createGain(); wet.gain.value=0.12;
  const output=offline.createGain();
  // Main lead plus two quiet, short-delayed stereo copies for gentle vocal thickening.
  const doubleL=offline.createDelay(0.05); doubleL.delayTime.value=0.012;
  const doubleR=offline.createDelay(0.05); doubleR.delayTime.value=0.019;
  const panL=offline.createStereoPanner(); panL.pan.value=-0.38;
  const panR=offline.createStereoPanner(); panR.pan.value=0.38;
  const gainL=offline.createGain(); gainL.gain.value=0.16;
  const gainR=offline.createGain(); gainR.gain.value=0.16;
  source.connect(highpass); highpass.connect(breathControl); breathControl.connect(presence); presence.connect(compressor);
  compressor.connect(bodyBand);bodyBand.connect(vocalSum);
  compressor.connect(sibilanceBand);sibilanceBand.connect(deEsser);deEsser.connect(sibilanceGain);sibilanceGain.connect(vocalSum);
  vocalSum.connect(dry); dry.connect(output);
  vocalSum.connect(doubleL); doubleL.connect(panL); panL.connect(gainL); gainL.connect(output);
  vocalSum.connect(doubleR); doubleR.connect(panR); panR.connect(gainR); gainR.connect(output);
  vocalSum.connect(convolver); convolver.connect(wet); wet.connect(output);
  output.connect(offline.destination); source.start(0);
  return encodeWav(await offline.startRendering());
}

export async function masterMix(blob) {
  const Decoder=window.AudioContext||window.webkitAudioContext;
  if(!Decoder)throw new Error("Audio mastering is not supported in this browser.");
  const decoder=new Decoder();
  let input;
  try { input=await decoder.decodeAudioData(await blob.arrayBuffer()); }
  finally { await decoder.close(); }

  const channels=Math.max(1,Math.min(2,input.numberOfChannels));
  const offline=new OfflineAudioContext(channels,input.length,input.sampleRate);
  const source=offline.createBufferSource();source.buffer=input;
  const highpass=offline.createBiquadFilter();
  highpass.type="highpass";highpass.frequency.value=28;highpass.Q.value=0.707;
  const lowShelf=offline.createBiquadFilter();
  lowShelf.type="lowshelf";lowShelf.frequency.value=120;lowShelf.gain.value=-0.5;
  const mudCut=offline.createBiquadFilter();
  mudCut.type="peaking";mudCut.frequency.value=300;mudCut.Q.value=0.8;mudCut.gain.value=-1.0;
  const air=offline.createBiquadFilter();
  air.type="highshelf";air.frequency.value=9000;air.gain.value=0.6;
  const compressor=offline.createDynamicsCompressor();
  compressor.threshold.value=-16;compressor.knee.value=12;compressor.ratio.value=2.2;
  compressor.attack.value=0.012;compressor.release.value=0.16;
  const limiter=offline.createDynamicsCompressor();
  limiter.threshold.value=-2.0;limiter.knee.value=0;limiter.ratio.value=16;
  limiter.attack.value=0.003;limiter.release.value=0.12;
  source.connect(highpass);highpass.connect(lowShelf);lowShelf.connect(mudCut);
  mudCut.connect(air);air.connect(compressor);compressor.connect(limiter);
  limiter.connect(offline.destination);source.start(0);
  const rendered=await offline.startRendering();

  // Conservative peak normalisation to -1 dBFS after dynamics processing.
  let peak=0;
  for(let c=0;c<rendered.numberOfChannels;c++){
    const data=rendered.getChannelData(c);
    for(let i=0;i<data.length;i++)peak=Math.max(peak,Math.abs(data[i]));
  }
  if(peak>0.00001){
    const gain=Math.min(4,Math.pow(10,-1/20)/peak);
    for(let c=0;c<rendered.numberOfChannels;c++){
      const data=rendered.getChannelData(c);
      for(let i=0;i<data.length;i++)data[i]*=gain;
    }
  }
  return encodeWav(rendered);
}

export async function convertAudioBlobToWav(blob) {
  const Decoder=window.AudioContext||window.webkitAudioContext;
  if(!Decoder)throw new Error("Audio conversion is not supported in this browser.");
  const decoder=new Decoder();
  let decoded;
  try { decoded=await decoder.decodeAudioData(await blob.arrayBuffer()); }
  finally { await decoder.close(); }
  return encodeWav(decoded);
}

function encodeWav(buffer) {
  const channels=buffer.numberOfChannels, rate=buffer.sampleRate, frames=buffer.length;
  const dataSize=frames*channels*2, array=new ArrayBuffer(44+dataSize), view=new DataView(array);
  const write=(offset,s)=>{for(let i=0;i<s.length;i++)view.setUint8(offset+i,s.charCodeAt(i));};
  write(0,"RIFF"); view.setUint32(4,36+dataSize,true); write(8,"WAVE");
  write(12,"fmt "); view.setUint32(16,16,true); view.setUint16(20,1,true);
  view.setUint16(22,channels,true); view.setUint32(24,rate,true);
  view.setUint32(28,rate*channels*2,true); view.setUint16(32,channels*2,true);
  view.setUint16(34,16,true); write(36,"data"); view.setUint32(40,dataSize,true);
  let offset=44;
  for(let i=0;i<frames;i++) for(let c=0;c<channels;c++){
    const sample=Math.max(-1,Math.min(1,buffer.getChannelData(c)[i]));
    view.setInt16(offset,sample<0?sample*32768:sample*32767,true); offset+=2;
  }
  return new Blob([array],{type:"audio/wav"});
}
