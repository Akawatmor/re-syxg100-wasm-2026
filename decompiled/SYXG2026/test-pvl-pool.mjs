import {Worker as Thread,parentPort,workerData} from 'node:worker_threads';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {parseMidi} from './web/smf.mjs';
import {MidiEngine} from './web/midi.mjs';
import {sequenceReader,loadBank} from './web/load.mjs';
import {PvlPool} from './web/pvl-pool.mjs';

if(parentPort){
  globalThis.onmessage=null;
  globalThis.postMessage=(data,transfer)=>parentPort.postMessage(data,transfer);
  await import(workerData);
  parentPort.on('message',data=>globalThis.onmessage({data}));
}else{
  globalThis.Worker=class extends Thread{
    constructor(url){
      super(new URL(import.meta.url),{workerData:url.href});
      this.on('message',data=>this.onmessage({data}));
      this.on('error',error=>this.onerror(error));
    }
  };
  const read=n=>fs.readFileSync('build/xg-analysis/web-next/'+n);
  const wasm=n=>new WebAssembly.Module(read(n+'.wasm'));
  const assets={xg:wasm('syxg2026'),sg:wasm('sg'),pvl:wasm('pvl'),init:Uint8Array.from(read('init.dat')).buffer,
    bank:Uint8Array.from(read('factory.pvl')).buffer,config:JSON.parse(read('resets.json')),
    data:await loadBank(async n=>new Response(read(n)))};
  const [file,count,limit=1000,promote=3,baseline]=process.argv.slice(2);
  const {events,frames}=parseMidi(Uint8Array.from(fs.readFileSync(file)).buffer);
  const engines=[new MidiEngine({...assets,pvl:baseline?new WebAssembly.Module(fs.readFileSync(baseline)):assets.pvl}),new MidiEngine(assets)];
  const readers=engines.map(e=>{
    e.profile={awm:0,sg:0,pvl:0,peakPvl:0};
    e.send([240,67,16,73,0,0,18,1,247]);
    return sequenceReader(e,events,Math.min(frames,limit*44100));
  });
  const e=engines[1];
  let samples=0;
  try{
    for(let i=0;;i++){
      if(i===Number(promote))e.pool=new PvlPool(e,Number(count));
      const a=readers[0](2048),b=readers[1](2048);
      if(!a)break;
      if(e.pool)e.pool.finish(e,b,await e.pool.dispatch());
      const diff=Buffer.compare(Buffer.from(a.buffer),Buffer.from(b.buffer));
      assert.equal(diff,0,'PCM mismatch at frame '+(samples/2)+' first differing sample '+a.findIndex((x,k)=>!Object.is(x,b[k])));
      samples+=a.length;
    }
    assert(e.pool&&e.profile.peakPvl>0);
    assert.equal(e.profile.monitorTicks,engines[0].profile.monitorTicks);
    console.log({file,count,samples,peak:e.profile.peakPvl,monitor:e.profile.monitorTicks});
  }finally{engines.forEach(e=>e.close());}
}
