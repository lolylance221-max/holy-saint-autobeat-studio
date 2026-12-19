// Holy Saint AutoBeat Studio — first playable groove prototype.
// Procedural tones are used here; licensed sampled instruments are a later engine stage.
export class GrooveEngine {
  constructor(){this.ctx=null;this.timer=null;this.step=0;this.nextTime=0;this.bpm=112;this.style="afrobeats";this.master=null}
  async start({bpm=112,style="afrobeats"}={}){
    this.stop();
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio)throw new Error("Web Audio is not supported in this browser.");
    this.ctx=new Audio();await this.ctx.resume();this.master=this.ctx.createGain();this.master.gain.value=.72;this.master.connect(this.ctx.destination);
    this.bpm=Math.max(70,Math.min(180,Number(bpm)||112));this.style=style;this.step=0;this.nextTime=this.ctx.currentTime+.08;
    this.timer=setInterval(()=>this.schedule(),25);
  }
  stop(){if(this.timer)clearInterval(this.timer);this.timer=null;if(this.ctx){const c=this.ctx;this.ctx=null;c.close().catch(()=>{})}}
  schedule(){
    if(!this.ctx)return;const sixteenth=60/this.bpm/4;
    while(this.nextTime<this.ctx.currentTime+.12){this.playStep(this.step,this.nextTime);this.step=(this.step+1)%16;this.nextTime+=sixteenth}
  }
  tone(freq,time,duration,type="sine",gain=.12,filter=900){
    const c=this.ctx,o=c.createOscillator(),g=c.createGain(),f=c.createBiquadFilter();o.type=type;o.frequency.setValueAtTime(freq,time);f.type="lowpass";f.frequency.value=filter;g.gain.setValueAtTime(.0001,time);g.gain.exponentialRampToValueAtTime(gain,time+.012);g.gain.exponentialRampToValueAtTime(.0001,time+duration);o.connect(f);f.connect(g);g.connect(this.master);o.start(time);o.stop(time+duration+.03);
  }
  kick(time){const c=this.ctx,o=c.createOscillator(),g=c.createGain();o.type="sine";o.frequency.setValueAtTime(125,time);o.frequency.exponentialRampToValueAtTime(42,time+.13);g.gain.setValueAtTime(.7,time);g.gain.exponentialRampToValueAtTime(.001,time+.22);o.connect(g);g.connect(this.master);o.start(time);o.stop(time+.23)}
  noise(time,duration,gain,frequency){const c=this.ctx,n=Math.floor(c.sampleRate*duration),b=c.createBuffer(1,n,c.sampleRate),d=b.getChannelData(0);for(let i=0;i<n;i++)d[i]=Math.random()*2-1;const s=c.createBufferSource(),f=c.createBiquadFilter(),g=c.createGain();s.buffer=b;f.type="highpass";f.frequency.value=frequency;g.gain.setValueAtTime(gain,time);g.gain.exponentialRampToValueAtTime(.001,time+duration);s.connect(f);f.connect(g);g.connect(this.master);s.start(time)}
  chord(time,notes){notes.forEach((n,i)=>this.tone(n,time,1.1,"triangle",.035,1800))}
  playStep(s,t){
    const amap=[0,7,10,14],high=[0,8],gospel=[0,6,8,14],piano=[0,4,8,12];
    const kicks=this.style==="highlife"?high:this.style==="gospel"?gospel:amap;
    if(kicks.includes(s))this.kick(t);
    if(s===4||s===12)this.noise(t,.12,.16,1500);
    if(this.style==="amapiano"||this.style==="afrobeats"){if(s%2===0)this.noise(t,.035,.055,6500)}
    else if(s%4===2)this.noise(t,.045,.035,4800);
    const bassRoot=this.style==="highlife"?55:this.style==="gospel"?49:49;
    if([0,6,10,14].includes(s))this.tone(bassRoot*(s===10?1.5:1),t,.24,"sawtooth",.11,180);
    if(this.style==="amapiano"&&[3,7,11,15].includes(s)){this.tone(82,t,.19,"sine",.28,220);this.tone(110,t+.015,.14,"sine",.14,300)}
    if(this.style==="highlife"&&[2,6,10,14].includes(s)){this.tone(330,t,.13,"triangle",.055,2200);this.tone(392,t+.025,.11,"triangle",.045,2500)}
    if(this.style==="gospel"&&[0,8].includes(s))this.chord(t,[196,246.94,293.66,369.99]);
    if(this.style==="afrobeats"&&[0,4,8,12].includes(s))this.tone(293.66,t,.22,"triangle",.035,1600);
  }
}
