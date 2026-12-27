import {effectReader} from './effect-reader.mjs';
import {openVocal} from './evocal.mjs';
import {openAp} from './ap.mjs';
import {preparePlg} from './plg.mjs';
import {PvlPool} from './pvl-pool.mjs';
import {loadSynth,sequenceReader} from './load.mjs';
import {parseMidi} from './smf.mjs';
let engine,read,port,credit=0,queued=0,ended=false,eof=false;
const ahead=[];let sample;let scheduled=false,capacity=64,startAt=24,rendered=0;
const maxBlocks=8192; // 128 MiB of stereo float32 source PCM, excluding engine data.

const times=[];
let renderMs=0,minAhead=Infinity,live=false,pressure=0;
// Yield between WASM reads so the worklet port gets serviced. Repeated
// setTimeout(0) incurs browser timer clamping under sustained load.
const refill=new MessageChannel();
refill.port1.onmessage=fill;
function scheduleFill(){
  if(scheduled||ended||eof||ahead.length>=capacity)return;
  scheduled=true;refill.port2.postMessage(0);
}
async function fill(){
  scheduled=true;
  try{
    for(let i=0;i<(queued?1:2)&&!eof&&ahead.length<capacity;i++){
      const start=performance.now();
      const pcm=await read();
      if(pcm){
        const ms=performance.now()-start;
        times.push(ms);renderMs+=ms;
        if(live){
          // Build additional safety only when rendering approaches the
          // 46.44 ms deadline repeatedly. Leave lightweight songs responsive.
          pressure=Math.max(0,pressure+(ms>32?3:-1));
          if(pressure>=6){capacity=32;pressure=0;}
        }
        if(engine.profile.trace)postMessage({trace:pcm});
      }
      if(!pcm)eof=true;
      else {ahead.push({pcm,monitor:sample});sample=undefined;rendered+=pcm.length/2;}
    }
    if(!queued)postMessage({rendered});
    scheduled=false; pump();
  }catch(e){postMessage({error:e.message});}
}
function pump(){
  // Only the AudioWorklet grants
  // permission to transfer another one into its smaller sample ring.
  scheduleFill();
  if(!queued&&!eof&&ahead.length<startAt)return;
  while(credit>0&&!ended&&(ahead.length||eof)){
    const {pcm,monitor}=ahead.shift()||{};
    if(!pcm){ended=true;port.postMessage({end:true});engine.close();return;}
    credit--;queued+=pcm.length/2;port.postMessage({pcm,monitor},[pcm.buffer]);
    postMessage({queued});
    scheduleFill();
  }
}
// Keep short songs and light PVL loads on the coordinator. Estimate peak
// channel demand from bank selects, but promote only on measured pressure.
function adaptiveReader(events,frames,requested){
  const next=sequenceReader(engine,events,frames),msb=new Uint8Array(16),channels=new Set();
  for(const {bytes:b} of events){
    const ch=b[0]&15;
    if((b[0]&240)===176&&!b[1])msb[ch]=b[2];
    if((b[0]&240)===144&&b[2]&&[33,81,97].includes(msb[ch]))channels.add(ch);
  }
  let pressure=0,disabled=requested===0;
  const jobs=[];
  function promote(count){
    try{
      engine.pool=new PvlPool(engine,count);
      postMessage({workers:count+1});
    }catch(error){
      disabled=true;engine.profile.poolError=error.message;
    }
  }
  if(requested===2||requested===4)promote(requested);
  return async()=>{
    if(!engine.pool){
      const start=performance.now(),pcm=next(2048);
      const cost=performance.now()-start;
      if(pcm&&!disabled&&engine.voices.size>=2){
        pressure=cost>35?pressure+1:Math.max(0,pressure-1);
        if(pressure>=3||cost>90){
          const count=channels.size>4&&navigator.hardwareConcurrency>=4?4:2;
          engine.profile.promotedAt=engine.position;
          promote(count);
        }
      }
      return pcm;
    }
    while(jobs.length<2){
      const pcm=next(2048);
      if(!pcm)break;
      const result=engine.pool.dispatch();
      result.catch(()=>{}); // A prefetched error is rethrown when consumed.
      jobs.push({pcm,result});
    }
    if(!jobs.length)return null;
    const {pcm,result}=jobs.shift();
    return engine.pool.finish(engine,pcm,await result);
  };
}
let levels;
onmessage=async({data})=>{
  if(data.gains){
    levels=data.gains;
    if(!data.file){engine?.setLevels(levels);return;}
  }
  try{
    let {events,frames}=parseMidi(data.file);

    if(!events.some(({bytes:b})=>(b[0]&240)===144&&b[2])&&events.some(({bytes:b})=>b[0]===240))
      throw Error('This MIDI contains setup or bulk data only. No playable notes (Note On).');
    engine=await loadSynth();port=data.port;
    const readEffects=effectReader(events,engine);
    engine.ap=await openAp(data.ap,data.file,frames,events);
    if(engine.ap){
      const ch=engine.ap.ch;
      if(data.parts?.AN===ch+1||data.parts?.DX===ch+1)throw Error('AP already uses channel '+(ch+1));
      events=events.filter(({bytes:b})=>b[0]===240||(b[0]&15)!==ch);
    }
    engine.vocal=await openVocal(events,data.vocal);
    if(engine.vocal&&(engine.ap?.ch===0||+data.parts?.AN===1||+data.parts?.DX===1))
      throw Error('Part 1 is reserved for eVocaloid. Choose another board Part or turn eVocaloid off.');
    const cards=await preparePlg(engine,events,data.parts,data.roms);
    if(engine.vocal)cards.push('eVocaloid · '+engine.vocal.voice+' Ch 1');
    postMessage({vocal:engine.vocal?.snapshot()||null});
    if(engine.ap)cards.push("AP Ch "+(engine.ap.ch+1));
    if(cards.length)postMessage({cards});
    if(levels){
      engine.setLevels(levels,true);
      // Eight of the twelve reserve blocks now live beside the resampler.
      if(!data.prebuffer){live=true;capacity=4;startAt=4;}
    }
    engine.profile={workers:1,awm:0,pvl:0,sg:0,peakPvl:0,sgSkipped:0,pvlSkipped:0,peakHeldNotes:0,trace:!!data.trace};
    if(data.mode!=='auto')engine.reset(data.mode,data.map);
    else engine.send([240,67,16,73,0,0,18,data.map==='native'?1:0,247]);
    if(data.prebuffer){
      capacity=Math.min(maxBlocks,Math.ceil(frames/2048));
      startAt=capacity;
    }
    // Carry the monitor sample with its audio instead of posting the entire
    // song during prebuffering. One 2048-frame transfer spans at most one tick.
    engine.onMonitor=(active,parts,frame,sg)=>{sample={active,parts,frame,sg,vocal:engine.vocal?.snapshot(),effects:readEffects(frame),plg:engine.plg?.snapshot(),workers:engine.profile.pvlWorkers||0};};
    read=adaptiveReader(events,frames,data.pvlWorkers);
    postMessage({frames,workers:engine.profile.workers,preload:Math.min(frames,startAt*2048)});fill();
    port.onmessage=({data})=>{
      try{
        if(data==='read'){
          if(queued&&!eof)minAhead=Math.min(minAhead,ahead.length);
          credit++;pump();
        }
        else if(data.monitor)postMessage(data);
        else if(data.done){
          times.sort((a,b)=>a-b);
          const pct=q=>times[Math.floor(q*(times.length-1))];
          // Await time excludes prefetched work. Only report serial RTF for
          // the serial path. Wall time here also includes playback pacing.
          const timing=engine.profile.pvlWorkers?{coordinatorReadMs:renderMs}:
            {renderMs,rtf:rendered/44.1/renderMs};
          postMessage({...data,sourceFrames:rendered,...timing,
            minAhead,profile:engine.profile,transferMs:{mean:renderMs/times.length,p95:pct(.95),p99:pct(.99),max:times.at(-1)}});
        }
      }catch(e){postMessage({error:e.message});}
    };
  }catch(e){postMessage({error:e.message});}
};


