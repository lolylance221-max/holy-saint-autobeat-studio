// Vocal-led procedural producer. Each generation uses a fresh seed to create a
// new, style-safe arrangement from measured tempo, attack density and phrase gaps.
// It creates musical combinations locally; it does not claim to contain millions
// of recorded sample files or to be a neural music-generation model.
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const uniqueSorted=values=>[...new Set(values)].sort((a,b)=>a-b);
const STYLES=["afrobeats","amapiano","highlife","gospel"];
const TEMPLATES={
 afrobeats:{kick:[[0,6,10,14],[0,5,8,11,14],[0,7,10,13],[0,6,9,12,15],[0,4,8,10,14]],snare:[[4,12],[4,11,12],[3,7,12],[4,12,15]],hat:[[0,2,4,6,8,10,12,14],[1,3,5,7,9,11,13,15],[0,3,4,7,8,11,12,15],[0,2,5,6,8,10,13,14]],shaker:[[3,11,15],[2,6,10,14],[1,5,9,13],[3,7,11,15]]},
 amapiano:{kick:[[0,7,10,14],[0,6,11,14],[0,5,9,12,15],[0,3,7,10,14]],snare:[[4,12],[4,11,12],[4,10,12],[3,7,12]],hat:[[0,2,4,6,8,10,12,14],[1,3,5,7,9,11,13,15],[0,3,4,7,8,11,12,15]],shaker:[[3,11,15],[2,6,10,14],[1,5,9,13],[3,7,11,15]]},
 highlife:{kick:[[0,8],[0,6,12],[0,8,14],[0,7,12]],snare:[[4,12],[4,12,14],[3,11],[4,10,12]],hat:[[2,6,10,14],[0,4,8,12],[2,5,10,13]],shaker:[[3,7,11,15],[1,5,9,13],[3,11,15]]},
 gospel:{kick:[[0,6,8,14],[0,4,8,12],[0,7,8,14],[0,6,10,12,14]],snare:[[4,12],[4,11,12],[3,7,12],[4,12,15]],hat:[[2,6,10,14],[0,4,8,12],[2,5,10,13]],shaker:[[3,7,11,15],[1,5,9,13],[3,11,15]]}
};
function randomFor(seed){let state=(Number(seed)>>>0)||1;return ()=>{state=(state+0x6D2B79F5)>>>0;let t=state;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};}
function pick(rng,items){return items[Math.floor(rng()*items.length)];}
function mutateSteps(source,rng,{add=.12,remove=.08,protect=[]}={}){
 const result=new Set(source);
 for(let step=0;step<16;step++){
  if(protect.includes(step))continue;
  const roll=rng();
  if(result.has(step)&&roll<remove)result.delete(step);
  else if(!result.has(step)&&roll<remove+add)result.add(step);
 }
 return [...result].sort((a,b)=>a-b);
}
function rhythmMap(onsets,bpm){
 const sixteenth=60/bpm/4,counts=Array(16).fill(0);
 for(const time of onsets){const step=((Math.round(time/sixteenth)%16)+16)%16;counts[step]++;}
 return counts;
}
export function createAIProducerPlan({bpm=112,preferredStyle="auto",vocalOnsets=[],melodyEvents=[],duration=0,seed=Math.floor(Math.random()*0x7fffffff)}={}){
 const tempo=clamp(Number(bpm)||112,40,220);
 const onsets=Array.isArray(vocalOnsets)?vocalOnsets.filter(n=>Number.isFinite(n)&&n>=0).sort((a,b)=>a-b):[];
 const notes=Array.isArray(melodyEvents)?melodyEvents.filter(e=>e&&Number.isFinite(e.time)&&Number.isFinite(e.midi)): [];
 const span=Math.max(Number(duration)||0,onsets.length?onsets[onsets.length-1]:0,1);
 const vocalDensity=onsets.length/span,gaps=[];
 for(let i=1;i<onsets.length;i++)gaps.push(onsets[i]-onsets[i-1]);
 const phraseGaps=gaps.filter(g=>g>=.42),phraseStarts=phraseGaps.length;
 const averageGap=gaps.length?gaps.reduce((a,b)=>a+b,0)/gaps.length:0;
 const noteRange=notes.length?Math.max(...notes.map(e=>e.midi))-Math.min(...notes.map(e=>e.midi)):0;
 const melodyDensity=notes.length/span;
 let style=preferredStyle;
 if(!STYLES.includes(style)){
  if(tempo<84)style="gospel";
  else if(tempo<102&&vocalDensity<1.8)style="highlife";
  else if(tempo<=138)style="amapiano";
  else style="afrobeats";
  if(vocalDensity>3.4&&tempo>=96)style="afrobeats";
  if(noteRange>=17&&melodyDensity<.55&&tempo<116)style="gospel";
 }
 const rng=randomFor(seed),pool=TEMPLATES[style];
 let kick=[...pick(rng,pool.kick)],snare=[...pick(rng,pool.snare)],hat=[...pick(rng,pool.hat)],shaker=[...pick(rng,pool.shaker)];
 // Dense syllables receive fewer competing hats and bass hits; open phrases
 // receive more syncopation and small fills. The singer remains the lead.
 if(vocalDensity>3.2){hat=hat.filter((_,i)=>i%2===0);shaker=shaker.filter((_,i)=>i%2===0);kick=kick.filter(step=>[0,8,10,14].includes(step));}
 else if(vocalDensity<1.25){hat=uniqueSorted([...hat,15]);if(style==="amapiano")kick=uniqueSorted([...kick,3,11]);else shaker=uniqueSorted([...shaker,7]);}
 kick=mutateSteps(kick,rng,{add:vocalDensity<2.6?.17:.05,remove:.04,protect:[0]});
 snare=mutateSteps(snare,rng,{add:.07,remove:.035,protect:[4,12]});
 hat=mutateSteps(hat,rng,{add:vocalDensity>3.2?.025:.13,remove:.12});
 shaker=mutateSteps(shaker,rng,{add:.11,remove:.14});
 const attacks=rhythmMap(onsets,tempo);
 // Let phrase entrances influence kick placement only when they fall near a
 // strong beat; never turn every sung syllable into a kick.
 const phraseKickSteps=new Set();
 for(let i=0;i<onsets.length;i++){
  const gap=i?onsets[i]-onsets[i-1]:Infinity;
  if(gap<.42)continue;
  const step=((Math.round(onsets[i]/(60/tempo/4))%16)+16)%16;
  if([0,4,8,12].includes(step))phraseKickSteps.add(step);
 }
 if(vocalDensity<3.2)kick=uniqueSorted([...kick,...phraseKickSteps]);
 let bassSteps=style==="amapiano"?[0,3,7,10,14]:style==="highlife"?[0,8]:[0,6,10,14];
 if(vocalDensity>3.2)bassSteps=style==="amapiano"?[0,7,14]:[0,8,14];
 else if(vocalDensity<1.25)bassSteps=uniqueSorted([...bassSteps,style==="amapiano"?11:13]);
 bassSteps=mutateSteps(bassSteps,rng,{add:style==="amapiano"?.16:.09,remove:vocalDensity>3.2?.18:.08,protect:[0]});
 const bassOffsets=style==="amapiano"?{0:0,3:7,7:5,10:12,11:10,14:7}:{0:0,6:7,8:5,10:12,13:10,14:7};
 return {
  style,bpm:tempo,seed:Number(seed)>>>0,
  drumPattern:{kick:uniqueSorted(kick),snare:uniqueSorted(snare),hat:uniqueSorted(hat),shaker:uniqueSorted(shaker),bassSteps:uniqueSorted(bassSteps),bassOffsets},
  vocalDensity,phraseStarts,averageGap,melodyDensity,noteRange,
  vocalRhythm:{sixteenthAttackCounts:attacks,phraseKickSteps:[...phraseKickSteps]},
  productionNote:style+" beat at "+Math.round(tempo)+" BPM · fresh arrangement "+(Number(seed)>>>0)
 };
}
