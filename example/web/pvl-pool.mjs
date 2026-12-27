// Preserve per-channel DSP state and the serial order of all four stereo sends.
// Transfer only rendered int16 planes, never the AWM bank or the SG instance.
export class PvlPool {
  constructor(engine,count){
    this.empty=new Float32Array(256);
    this.batch=[];this.messages=[];this.slots=[];this.index=0;
    const {pvl,init,bank}=engine.assets;
    try{
      for(let i=0;i<count;i++){
        const worker=new Worker(new URL('./pvl-worker.mjs',import.meta.url),{type:'module'});
        const slot={worker,commands:[],parts:0,queue:[]};
        this.slots.push(slot);
        const fail=error=>{
          slot.error=error;
          for(const job of slot.queue.splice(0))job.reject(error);
        };
        worker.onerror=e=>fail(Error(e.message));
        worker.onmessageerror=()=>fail(Error('PVL worker message failed'));
        worker.onmessage=({data})=>{
          if(data.error)fail(Error(data.error));
          else slot.queue.shift()?.resolve(data);
        };
        worker.postMessage({assets:{pvl,init,bank}});
      }
    }catch(err){this.close();throw err;}
    // Migration is only allowed between complete 128-frame renders. The table
    // pointers in PvlEngine refer to the same offsets in the same WASM module.
    for(const [ch,v] of engine.voices){
      const image=v.mem.slice(v.e,v.e+v.a.pvl_engine_size());
      engine.voices.set(ch,this.create(ch,v.native!==ch,{image,pending:v.pending}));
    }
    engine.profile.workers=1+count;
    engine.profile.pvlWorkers=count;
  }
  create(ch,assigned,state){
    const slot=this.slots[this.index++%this.slots.length];
    slot.commands.push(['create',ch,assigned,state]);
    return {slot,prepare:(setup,note)=>slot.commands.push(['prepare',ch,setup.slice(),note]),
      send:b=>slot.commands.push(['send',ch,b]),
      pending:{push:item=>slot.commands.push(['event',ch,item])}};
  }
  reset(){
    this.index=0;
    for(const s of this.slots)s.commands.push(['clear']);
  }
  stage(e,monitor){
    const order=[];
    for(const v of e.voices.values())order.push([this.slots.indexOf(v.slot),v.slot.parts++*1024]);
    for(const s of this.slots)s.commands.push(['block',this.batch.length,monitor]);
    this.batch.push({order,monitor,frame:e.position,sg:e.sgView,messages:this.messages,buses:e.buses.slice(),gain:e.gain,
      previous:e.previous,levels:e.levels});
    this.messages=[];e.buses.fill(0);
  }
  dispatch(){
    const batch=this.batch;this.batch=[];
    const jobs=this.slots.map(s=>new Promise((resolve,reject)=>{
      if(s.error){reject(s.error);return;}
      s.queue.push({resolve,reject});
      s.worker.postMessage({commands:s.commands,parts:s.parts,blocks:batch.length});
      s.commands=[];s.parts=0;
    }));
    return Promise.all(jobs).then(results=>({batch,results}));
  }
  finish(e,pcm,{batch,results}){
    const p=e.profile,start=performance.now();
    const previous=e.previous,levels=e.levels;
    p.pvl+=Math.max(...results.map(r=>r.ms));
    for(let i=0;i<batch.length;i++){
      const b=batch[i];
      for(const msg of b.messages)e.awm.send(msg);
      if(b.previous.AWM2!==b.levels.AWM2)e.awm.setGain(b.levels.AWM2);
      e.buses.set(b.buses);e.previous=b.previous;e.levels=b.levels;
      let sounding=0;
      for(const [slot,offset] of b.order){
        const plane=results[slot].output.subarray(offset,offset+1024);
        let k=0;while(k<1024&&!plane[k])k++;
        if(k<1024){e.mix(plane,256,b.gain);sounding++;}
      }
      if(b.monitor)e.observe(results.reduce((n,r)=>n+r.active[i],0),results.flatMap(r=>r.parts),b.frame,b.sg);
      p.peakPvl=Math.max(p.peakPvl,b.order.length);
      p.peakSoundingPvl=Math.max(p.peakSoundingPvl||0,sounding);
      e.generators.flush('PVL',e.buses);
      pcm.set(e.awm.block().subarray(0,Math.min(256,pcm.length-i*256)),i*256);
    }
    e.previous=previous;e.levels=levels;
    p.awm+=performance.now()-start;
    return pcm;
  }
  close(){for(const slot of this.slots)slot.worker.terminate();}
}
