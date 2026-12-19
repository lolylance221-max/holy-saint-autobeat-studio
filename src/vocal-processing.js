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
export async function processVocal(blob) {
  const decoder=new AudioContext();
  let input;
  try { input=await decoder.decodeAudioData(await blob.arrayBuffer()); }
  finally { await decoder.close(); }
  reduceRoomNoise(input);
  const offline=new OfflineAudioContext(2,input.length,input.sampleRate);
  const source=offline.createBufferSource(); source.buffer=input;
  const highpass=offline.createBiquadFilter();
  highpass.type="highpass"; highpass.frequency.value=78; highpass.Q.value=0.707;
  const presence=offline.createBiquadFilter();
  presence.type="peaking"; presence.frequency.value=3200; presence.Q.value=0.85; presence.gain.value=1.6;
  const compressor=offline.createDynamicsCompressor();
  compressor.threshold.value=-22; compressor.knee.value=18; compressor.ratio.value=2.7;
  compressor.attack.value=0.008; compressor.release.value=0.18;
  const dry=offline.createGain(); dry.gain.value=0.88;
  const convolver=offline.createConvolver(); convolver.buffer=makeImpulse(offline);
  const wet=offline.createGain(); wet.gain.value=0.12;
  const output=offline.createGain();
  source.connect(highpass); highpass.connect(presence); presence.connect(compressor);
  compressor.connect(dry); dry.connect(output);
  compressor.connect(convolver); convolver.connect(wet); wet.connect(output);
  output.connect(offline.destination); source.start(0);
  return encodeWav(await offline.startRendering());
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
