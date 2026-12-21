import {loadSynth,sequenceReader} from './load.mjs';
import {parseMidi} from './smf.mjs';
let engine,read,port,credit=0,queued=0,ended=false,eof=false;
const ahead=[];let scheduled=false,capacity=64,startAt=24,rendered=0;
const maxBlocks=8192; // 128 MiB of stereo float32 source PCM, excluding engine data.

const times=[];
let renderMs=0,minAhead=Infinity;
async function fill(){
  scheduled=true;
  try{
    for(let i=0;i<2&&!eof&&ahead.length<capacity;i++){
      const start=performance.now();
      const pcm=await read();
      if(pcm){
        const ms=performance.now()-start;
        times.push(ms);renderMs+=ms;
        if(engine.profile.trace)postMessage({trace:pcm});
      }
      if(!pcm)eof=true;
      else {ahead.push(pcm);rendered+=pcm.length/2;}
    }
    if(!queued)postMessage({rendered});
    scheduled=false; pump();
  }catch(e){postMessage({error:e.message});}
}
function pump(){
  // Only the AudioWorklet grants
  // permission to transfer another one into its smaller sample ring.
  if(!ended&&!eof&&ahead.length<capacity&&!scheduled){scheduled=true;setTimeout(fill,0);}
  if(!queued&&!eof&&ahead.length<startAt)return;
  while(credit>0&&!ended&&(ahead.length||eof)){
    const pcm=ahead.shift();
    if(!pcm){ended=true;port.postMessage({end:true});engine.close();return;}
    credit--;queued+=pcm.length/2;port.postMessage({pcm},[pcm.buffer]);
    postMessage({queued});
    if(!eof&&!scheduled){scheduled=true;setTimeout(fill,0);}
  }
}
let levels;
onmessage=async({data})=>{
  if(data.gains){
    levels=data.gains;
    if(!data.file){engine?.setLevels(levels);return;}
  }
  try{
    const {events,frames}=parseMidi(data.file);

    engine=await loadSynth();port=data.port;
    if(levels){
      engine.setLevels(levels,true);
      if(!data.prebuffer){capacity=5;startAt=4;}
    }
    engine.profile={workers:1,awm:0,pvl:0,sg:0,peakPvl:0,sgSkipped:0,pvlSkipped:0,peakHeldNotes:0,trace:!!data.trace};
    if(data.mode!=='auto')engine.reset(data.mode,data.map);
    else engine.send([240,67,16,73,0,0,18,data.map==='native'?1:0,247]);
    if(data.prebuffer){
      capacity=Math.min(maxBlocks,Math.ceil(frames/2048));
      startAt=capacity;
    }
    const next=sequenceReader(engine,events,frames);read=()=>next(2048);
    postMessage({frames,workers:1,preload:Math.min(frames,startAt*2048)});fill();
    port.onmessage=({data})=>{
      try{
        if(data==='read'){
          if(queued&&!eof)minAhead=Math.min(minAhead,ahead.length);
          credit++;pump();
        }
        else if(data.done){
          times.sort((a,b)=>a-b);
          const pct=q=>times[Math.floor(q*(times.length-1))];
          postMessage({...data,sourceFrames:rendered,renderMs,rtf:rendered/44.1/renderMs,
            minAhead,profile:engine.profile,transferMs:{mean:renderMs/times.length,p95:pct(.95),p99:pct(.99),max:times.at(-1)}});
        }
      }catch(e){postMessage({error:e.message});}
    };
  }catch(e){postMessage({error:e.message});}
};


