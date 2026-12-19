// Holy Saint AutoBeat Studio — evolving African groove prototype.
// This version cycles through four-bar patterns with rhythmic variation and fills.
// Sounds are still synthesized; licensed sampled instruments are a later engine stage.
export class GrooveEngine {
  constructor(){this.ctx=null;this.timer=null;this.step=0;this.nextTime=0;this.bpm=112;this.style="afrobeats";this.master=null}
  async start({bpm=112,style="afrobeats"}={}){
    this.stop();
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio)throw new Error("Web Audio is not supported in this browser.");
    this.ctx=new Audio();await this.ctx.resume();
    this.master=this.ctx.createGain();this.master.gain.value=.72;this.master.connect(this.ctx.destination);
    this.bpm=Math.max(70,Math.min(180,Number(bpm)||112));this.style=style;this.step=0;this.nextTime=this.ctx.currentTime+.08;
    this.timer=setInterval(()=>this.schedule(),25);
  }
  stop(){if(this.timer)clearInterval(this.timer);this.timer=null;if(this.ctx){const c=this.ctx;this.ctx=null;c.close().catch(()=>{})}}
  schedule(){
    if(!this.ctx)return;
    const sixteenth=60/this.bpm/4;
    while(this.nextTime<this.ctx.currentTime+.12){
      const bar=Math.floor(this.step/16),s=this.step%16;
      this.playStep(s,this.nextTime,bar);
      this.step=(this.step+1)%64;this.nextTime+=sixteenth;
    }
  }
  tone(freq,time,duration,type="sine",gain=.12,filter=900){
    const c=this.ctx,o=c.createOscillator(),g=c.createGain(),f=c.createBiquadFilter();
    o.type=type;o.frequency.setValueAtTime(freq,time);f.type="lowpass";f.frequency.value=filter;
    g.gain.setValueAtTime(.0001,time);g.gain.exponentialRampToValueAtTime(gain,time+.012);
    g.gain.exponentialRampToValueAtTime(.0001,time+duration);
    o.connect(f);f.connect(g);g.connect(this.master);o.start(time);o.stop(time+duration+.03);
  }
  kick(time,power=1){
    const c=this.ctx,o=c.createOscillator(),g=c.createGain();o.type="sine";
    o.frequency.setValueAtTime(125,time);o.frequency.exponentialRampToValueAtTime(42,time+.13);
    g.gain.setValueAtTime(.7*power,time);g.gain.exponentialRampToValueAtTime(.001,time+.22);
    o.connect(g);g.connect(this.master);o.start(time);o.stop(time+.23);
  }
  noise(time,duration,gain,frequency){
    const c=this.ctx,n=Math.floor(c.sampleRate*duration),b=c.createBuffer(1,n,c.sampleRate),d=b.getChannelData(0);
    for(let i=0;i<n;i++)d[i]=Math.random()*2-1;
    const s=c.createBufferSource(),f=c.createBiquadFilter(),g=c.createGain();
    s.buffer=b;f.type="highpass";f.frequency.value=frequency;g.gain.setValueAtTime(gain,time);
    g.gain.exponentialRampToValueAtTime(.001,time+duration);
    s.connect(f);f.connect(g);g.connect(this.master);s.start(time);
  }
  chord(time,notes){
    notes.forEach((n,i)=>this.tone(n,time,1.35,"triangle",.026,1900));
  }
  playStep(s,t,bar){
    const fill=bar===3;
    const patterns={
      afrobeats:[
        [0,6,10,14],[0,7,10,13],[0,5,8,11,14],[0,6,9,12,15]
      ],
      amapiano:[
        [0,7,10,14],[0,6,11,14],[0,5,9,12,15],[0,7,10,13]
      ],
      highlife:[
        [0,8],[0,6,12],[0,8,14],[0,7,12]
      ],
      gospel:[
        [0,6,8,14],[0,4,8,12],[0,7,8,14],[0,6,10,12,14]
      ]
    };
    const kicks=(patterns[this.style]||patterns.afrobeats)[bar%4];
    if(kicks.includes(s))this.kick(t,fill&&s>=12?1.12:1);
    // Backbeat and hand percussion change subtly from bar to bar.
    const clapSteps=this.style==="highlife"?[4,12]:this.style==="gospel"?[4,12]:[4,12];
    if(clapSteps.includes(s))this.noise(t,.105,this.style==="gospel"?.19:.15,1450);
    if(this.style==="amapiano"||this.style==="afrobeats"){
      if(s%2===0)this.noise(t,.028,bar%2===0?.052:.038,6500);
      if((bar===1||bar===3)&&[3,11,15].includes(s))this.noise(t,.045,.045,5200);
    }else{
      if(s%4===2)this.noise(t,.04,.035,4800);
      if(this.style==="highlife"&&[3,7,11,15].includes(s))this.noise(t,.025,.025,7200);
    }
    const bassRoot=this.style==="highlife"?55:this.style==="gospel"?49:49;
    const bassSteps=this.style==="amapiano"?[0,3,7,10,14]:[0,6,10,14];
    if(bassSteps.includes(s)){
      const octave=(s===10||s===14)?1.5:1;
      this.tone(bassRoot*octave,t,.22,this.style==="highlife"?"triangle":"sawtooth",.095,190);
    }
    // Amapiano log-drum-style low accents, with a different answer each bar.
    if(this.style==="amapiano"&&[3,7,11,15].includes(s)){
      const notes=[82,73.42,92.5,82];const f=notes[bar%4]*(s===11?1.25:1);
      this.tone(f,t,.2,"sine",.25,230);this.tone(f*1.34,t+.012,.13,"sine",.1,320);
    }
    // Highlife guitar-like offbeat plucks.
    if(this.style==="highlife"&&[2,6,10,14].includes(s)){
      const roots=[330,349.23,392,440];const f=roots[Math.floor(bar+s/4)%4];
      this.tone(f,t,.12,"triangle",.052,2300);this.tone(f*1.19,t+.022,.1,"triangle",.038,2600);
    }
    // Gospel piano-like chord stabs and a lifted response in the fourth bar.
    if(this.style==="gospel"&&[0,8].includes(s)){
      const shift=bar===2?1:0;
      this.chord(t,shift?[220,277.18,329.63,392]:[196,246.94,293.66,369.99]);
    }
    if(this.style==="afrobeats"&&[0,4,8,12].includes(s)){
      const melody=[293.66,329.63,392,349.23];this.tone(melody[Math.floor(bar+s/4)%4],t,.19,"triangle",.034,1700);
    }
    // Short drum fills at the end of the four-bar phrase.
    if(fill&&[12,13,14,15].includes(s)){
      this.noise(t,.035,s===15?.11:.065,1900);
      if(s===15)this.kick(t,.75);
    }
  }
}
