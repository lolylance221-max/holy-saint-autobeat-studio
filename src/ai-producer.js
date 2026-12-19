// On-device AI producer: turns measured vocal features into an arrangement plan.
// It runs locally, so no paid model/API key or upload to a third-party AI service is required.
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const uniqueSorted=values=>[...new Set(values)].sort((a,b)=>a-b);

export function createAIProducerPlan({bpm=112,preferredStyle="auto",vocalOnsets=[],melodyEvents=[],duration=0}={}){
  const tempo=clamp(Number(bpm)||112,40,220);
  const onsets=Array.isArray(vocalOnsets)?vocalOnsets.filter(Number.isFinite).sort((a,b)=>a-b):[];
  const notes=Array.isArray(melodyEvents)?melodyEvents.filter(e=>e&&Number.isFinite(e.time)&&Number.isFinite(e.midi)):[];

  const span=Math.max(Number(duration)||0,onsets.length?onsets[onsets.length-1]:0,1);
  const vocalDensity=onsets.length/span;
  const gaps=[];
  for(let i=1;i<onsets.length;i++)gaps.push(onsets[i]-onsets[i-1]);
  const phraseGaps=gaps.filter(g=>g>=.48);
  const phraseStarts=phraseGaps.length;
  const averageGap=gaps.length?gaps.reduce((a,b)=>a+b,0)/gaps.length:0;
  const noteRange=notes.length?Math.max(...notes.map(e=>e.midi))-Math.min(...notes.map(e=>e.midi)):0;
  const melodyDensity=notes.length/span;

  let style=preferredStyle;
  if(!["afrobeats","amapiano","highlife","gospel"].includes(style)){
    if(tempo<84)style="gospel";
    else if(tempo<102&&vocalDensity<1.8)style="highlife";
    else if(tempo<=138)style="amapiano";
    else style="afrobeats";
    // A busy, rhythmically dense lead often benefits from a more open Afrobeats pocket.
    if(vocalDensity>3.4&&tempo>=96)style="afrobeats";
    // A wide, sustained melodic lead can carry a spacious gospel arrangement.
    if(noteRange>=17&&melodyDensity<.55&&tempo<116)style="gospel";
  }

  const base={
    afrobeats:{kick:[0,6,10,14],snare:[4,12],hat:[0,2,4,6,8,10,12,14],shaker:[3,11,15]},
    amapiano:{kick:[0,7,10,14],snare:[4,12],hat:[0,2,4,6,8,10,12,14],shaker:[3,11,15]},
    highlife:{kick:[0,8],snare:[4,12],hat:[2,6,10,14],shaker:[3,7,11,15]},
    gospel:{kick:[0,6,8,14],snare:[4,12],hat:[2,6,10,14],shaker:[3,7,11,15]}
  }[style];

  // Leave more space when the singer is syllable-dense; add motion when the lead is sparse.
  let kick=[...base.kick],snare=[...base.snare],hat=[...base.hat],shaker=[...base.shaker];
  if(vocalDensity>3.2){
    hat=hat.filter((step,index)=>index%2===0);
    shaker=shaker.filter((step,index)=>index%2===0);
    kick=kick.filter(step=>[0,8,10,14].includes(step));
  }else if(vocalDensity<1.25){
    if(style==="amapiano")kick=uniqueSorted([...kick,3,11]);
    else if(style==="afrobeats")shaker=uniqueSorted([...shaker,7]);
    hat=uniqueSorted([...hat,15]);
  }
  if(phraseStarts>0&&onsets.length){
    const barSeconds=240/tempo;
    for(let i=0;i<onsets.length;i++){
      const previous=i?onsets[i-1]:-Infinity;
      if(i===0||onsets[i]-previous>=.62){
        const within=((onsets[i]%barSeconds)+barSeconds)%barSeconds;
        const step=Math.round(within/barSeconds*16)%16;
        const beatStep=Math.round(step/4)*4%16;
        if([0,4,8,12].includes(beatStep))kick.push(beatStep);
      }
    }
  }
  // Compose a bass phrase as well as the drum groove. The phrase changes with
  // vocal density so the low end supports the singer instead of crowding syllables.
  let bassSteps=style==="amapiano"?[0,3,7,10,14]:style==="highlife"?[0,8]:[0,6,10,14];
  if(vocalDensity>3.2)bassSteps=style==="amapiano"?[0,7,14]:[0,8,14];
  else if(vocalDensity<1.25)bassSteps=uniqueSorted([...bassSteps,style==="amapiano"?11:13]);
  const bassOffsets=style==="amapiano"
    ?{0:0,3:7,7:5,10:12,11:10,14:7}
    :{0:0,6:7,8:5,10:12,13:10,14:7};
  const drumPattern={
    kick:uniqueSorted(kick),
    snare:uniqueSorted(snare),
    hat:uniqueSorted(hat),
    shaker:uniqueSorted(shaker),
    bassSteps:uniqueSorted(bassSteps),
    bassOffsets
  };
  return {
    style,bpm:tempo,drumPattern,
    vocalDensity,phraseStarts,averageGap,
    melodyDensity,noteRange,
    productionNote:style+" arrangement at "+Math.round(tempo)+" BPM"
  };
}
