const NOTE_NAMES=["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
const STEPS_PER_BAR=16,BARS=4,STEPS=STEPS_PER_BAR*BARS;
export function createMidiSequencer(canvas,{onChange=()=>{},instrumentSelect=null,initialNotes=[]}={}){
  let notes=Array.isArray(initialNotes)?initialNotes.map(n=>({...n,bar:Number.isFinite(n.bar)?n.bar:0})):[],selected=null;
  const rows=24,cellW=canvas.width/STEPS,cellH=canvas.height/rows;
  function draw(){
    const ctx=canvas.getContext("2d"),w=canvas.width,h=canvas.height;
    ctx.clearRect(0,0,w,h);ctx.fillStyle="#101528";ctx.fillRect(0,0,w,h);
    for(let row=0;row<rows;row++){
      const midi=83-row,black=[1,3,6,8,10].includes(midi%12);
      ctx.fillStyle=black?"#171d31":"#202943";ctx.fillRect(0,row*cellH,w,cellH);
      if(row%2===0){ctx.fillStyle="#b8c3e5";ctx.font="9px system-ui";ctx.fillText(NOTE_NAMES[midi%12]+Math.floor(midi/12-1),3,row*cellH+cellH*.68);}
    }
    for(let col=0;col<=STEPS;col++){
      ctx.strokeStyle=col%16===0?"#9b8cf7":col%4===0?"#7380ad":"#394361";ctx.lineWidth=col%16===0?2:col%4===0?1.4:1;
      ctx.beginPath();ctx.moveTo(col*cellW,0);ctx.lineTo(col*cellW,h);ctx.stroke();
    }
    notes.forEach(note=>{
      const row=83-note.midi,bar=Number.isFinite(note.bar)?note.bar:0;
      if(row<0||row>=rows||bar<0||bar>=BARS)return;
      const x=(bar*16+note.step)*cellW+1,y=row*cellH+2;
      const width=Math.max(3,Math.min(STEPS-(bar*16+note.step),Math.max(1,Math.round((note.durationBeats||.5)*4)))*cellW-2);
      ctx.fillStyle=note.id===selected?"#f1bd69":"#8a79ed";ctx.fillRect(x,y,width,cellH-4);
    });
    ctx.fillStyle="#c4c9e2";ctx.font="bold 11px system-ui";
    for(let bar=0;bar<BARS;bar++)ctx.fillText("BAR "+(bar+1),bar*16*cellW+5,12);
  }
  canvas.addEventListener("click",event=>{
    const rect=canvas.getBoundingClientRect(),x=(event.clientX-rect.left)/rect.width*canvas.width,y=(event.clientY-rect.top)/rect.height*canvas.height;
    const step=Math.max(0,Math.min(STEPS-1,Math.floor(x/cellW))),bar=Math.floor(step/16),localStep=step%16,midi=83-Math.max(0,Math.min(rows-1,Math.floor(y/cellH)));
    const existing=notes.findIndex(n=>(Number.isFinite(n.bar)?n.bar:0)===bar&&n.step===localStep&&n.midi===midi);
    if(existing>=0){notes.splice(existing,1);selected=null;}
    else{const note={id:"midi-"+Date.now()+"-"+step+"-"+midi,bar,step:localStep,midi,durationBeats:.5,velocity:.78,instrument:instrumentSelect?.value||"piano"};notes.push(note);selected=note.id;}
    draw();onChange(notes.map(n=>({...n})));
  });
  draw();
  return {
    getNotes:()=>notes.map(n=>({...n})),
    setNotes:value=>{notes=Array.isArray(value)?value.map(n=>({...n,bar:Number.isFinite(n.bar)?n.bar:0})):[];selected=null;draw();onChange(notes.map(n=>({...n})));},
    clear:()=>{notes=[];selected=null;draw();onChange([]);},
    draw,
    exportMidi:()=>encodeMidi(notes),
    importMidi:async buffer=>{notes=parseMidi(buffer);selected=null;draw();onChange(notes.map(n=>({...n})));return notes.length;}
  };
}
function writeVar(value){let v=Math.max(0,Math.floor(value)),bytes=[v&127];while((v>>=7))bytes.unshift((v&127)|128);return bytes;}
function encodeMidi(notes){
  const ppq=480,events=[];
  for(const n of notes){
    const tick=Math.max(0,((n.bar||0)*4+(n.step||0)/4)*ppq),len=Math.max(60,(Number(n.durationBeats)||.5)*ppq);
    const pitch=Math.max(0,Math.min(127,Math.round(n.midi))),vel=Math.max(1,Math.min(127,Math.round((n.velocity||.78)*127)));
    events.push({tick,data:[0x90,pitch,vel]},{tick:tick+len,data:[0x80,pitch,0]});
  }
  events.sort((a,b)=>a.tick-b.tick||a.data[0]-b.data[0]);
  const track=[];let last=0;
  for(const e of events){track.push(...writeVar(e.tick-last),...e.data);last=e.tick;}
  track.push(0,0xff,0x2f,0);
  const bytes=[0x4d,0x54,0x68,0x64,0,0,0,6,0,0,0,1,1,0xe0,0x4d,0x54,0x72,0x6b,(track.length>>>24)&255,(track.length>>>16)&255,(track.length>>>8)&255,track.length&255,...track];
  return new Blob([new Uint8Array(bytes)],{type:"audio/midi"});
}
function parseMidi(buffer){
  const d=new DataView(buffer),u8=i=>d.getUint8(i),u16=i=>d.getUint16(i),u32=i=>d.getUint32(i);
  if(d.byteLength<14||u32(0)!==0x4d546864)throw new Error("This is not a valid MIDI file.");
  const header=u32(4),format=u16(8),tracks=u16(10),division=u16(12);
  if(format>1||division&0x8000)throw new Error("Only standard PPQ MIDI files are supported.");
  let pos=8+header,tempo=500000,events=[];
  for(let t=0;t<tracks&&pos+8<=d.byteLength;t++){
    if(u32(pos)!==0x4d54726b)break;
    const length=u32(pos+4),end=Math.min(d.byteLength,pos+8+length);pos+=8;
    let tick=0,running=0;
    while(pos<end){
      let delta=0,b;do{b=u8(pos++);delta=(delta<<7)|(b&127);}while((b&128)&&pos<end);tick+=delta;
      let status=u8(pos);if(status<0x80){status=running;}else{pos++;if(status<0xf0)running=status;}
      if(status===0xff){const type=u8(pos++);let n=0,v;do{v=u8(pos++);n=(n<<7)|(v&127);}while(v&128&&pos<end);if(type===0x51&&n===3)tempo=(u8(pos)<<16)|(u8(pos+1)<<8)|u8(pos+2);pos+=n;continue;}
      if(status===0xf0||status===0xf7){let n=0,v;do{v=u8(pos++);n=(n<<7)|(v&127);}while(v&128&&pos<end);pos+=n;continue;}
      const kind=status&0xf0,channel=status&15,one=u8(pos++),two=(kind===0xc0||kind===0xd0)?0:u8(pos++);
      if(kind===0x90&&two>0)events.push({tick,pitch:one,velocity:two,channel,on:true});
      else if(kind===0x80||(kind===0x90&&two===0))events.push({tick,pitch:one,channel,on:false});
    }
    pos=end;
  }
  const active=new Map(),out=[];
  for(const e of events){const key=e.channel+":"+e.pitch;if(e.on)active.set(key,e);else if(active.has(key)){const start=active.get(key),beats=(e.tick-start.tick)/division,barBeat=start.tick/division,bar=Math.floor(barBeat/4),beat=barBeat%4,step=Math.max(0,Math.min(15,Math.round(beat*4)));out.push({id:"midi-import-"+out.length,bar:bar%4,step,midi:e.pitch,durationBeats:Math.max(.125,Math.min(4,beats)),velocity:start.velocity/127,instrument:"piano"});active.delete(key);}}
  return out.slice(0,512);
}
