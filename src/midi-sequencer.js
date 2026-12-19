const NOTE_NAMES=["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
export function createMidiSequencer(canvas,{onChange=()=>{},instrumentSelect=null,initialNotes=[]}={}){
  let notes=Array.isArray(initialNotes)?initialNotes.map(n=>({...n})):[],selected=null;
  const columns=16,rows=24,cellW=canvas.width/columns,cellH=canvas.height/rows;
  function draw(){
    const ctx=canvas.getContext("2d"),w=canvas.width,h=canvas.height;
    ctx.clearRect(0,0,w,h);ctx.fillStyle="#101528";ctx.fillRect(0,0,w,h);
    for(let row=0;row<rows;row++){
      const midi=83-row,black=[1,3,6,8,10].includes(midi%12);
      ctx.fillStyle=black?"#171d31":"#202943";ctx.fillRect(0,row*cellH,w,cellH);
      ctx.fillStyle="#b8c3e5";ctx.font="10px system-ui";ctx.fillText(NOTE_NAMES[midi%12]+Math.floor(midi/12-1),4,row*cellH+cellH*.68);
    }
    for(let col=0;col<=columns;col++){
      ctx.strokeStyle=col%4===0?"#7380ad":"#394361";ctx.lineWidth=col%4===0?1.5:1;
      ctx.beginPath();ctx.moveTo(col*cellW,0);ctx.lineTo(col*cellW,h);ctx.stroke();
    }
    notes.forEach(note=>{
      const row=83-note.midi;if(row<0||row>=rows)return;
      const x=note.step*cellW+2,y=row*cellH+2;
      ctx.fillStyle=note.id===selected?"#f1bd69":"#8a79ed";
      ctx.fillRect(x,y,cellW-4,cellH-4);
    });
    ctx.fillStyle="#9ba8ce";ctx.font="10px system-ui";
    for(let col=0;col<columns;col+=4)ctx.fillText("Beat "+(col/4+1),col*cellW+4,h-4);
  }
  canvas.addEventListener("click",event=>{
    const rect=canvas.getBoundingClientRect(),x=(event.clientX-rect.left)/rect.width*canvas.width,y=(event.clientY-rect.top)/rect.height*canvas.height;
    const step=Math.max(0,Math.min(columns-1,Math.floor(x/cellW))),midi=83-Math.max(0,Math.min(rows-1,Math.floor(y/cellH)));
    const existing=notes.findIndex(n=>n.step===step&&n.midi===midi);
    if(existing>=0){notes.splice(existing,1);selected=null;}
    else{const note={id:"midi-"+Date.now()+"-"+step+"-"+midi,step,midi,durationBeats:.5,velocity:.78,instrument:instrumentSelect?.value||"piano"};notes.push(note);selected=note.id;}
    draw();onChange(notes.map(n=>({...n})));
  });
  draw();
  return {
    getNotes:()=>notes.map(n=>({...n})),
    setNotes:value=>{notes=Array.isArray(value)?value.map(n=>({...n})):[];selected=null;draw();onChange(notes.map(n=>({...n})));},
    clear:()=>{notes=[];selected=null;draw();onChange([]);},
    draw
  };
}
