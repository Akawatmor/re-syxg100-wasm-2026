import fs from 'node:fs';
import assert from 'node:assert/strict';
import {AWM2} from './web/awm.mjs';
import {loadBank} from './web/load.mjs';

const root = new URL('../../build/xg-analysis/', import.meta.url);
const read = path=>fs.readFileSync(new URL(path,root));
const wasm=new WebAssembly.Module(read('web-next/syxg2026.wasm'));
const preview=await loadBank(async file=>new Response(read('web-next/'+file)));
const baseline=new WebAssembly.Module(read('web/syxg2026.wasm'));
const engines=[new AWM2(baseline,read('web/awm.dat')),new AWM2(wasm,preview)];
const configured=JSON.parse(read('addresses.json'));
const regions=JSON.parse(fs.readFileSync(new URL('./panel-regions.json',import.meta.url)));
function render(engine,{msb,lsb,pc,mode,note,velocity},blocks=32){
  engine.send([240,67,16,76,0,0,126,0,247]);
  engine.send([240,67,16,73,0,0,18,mode,247]);
  engine.send([176,0,msb]);engine.send([176,32,lsb]);engine.send([192,pc]);
  engine.send([176,91,0]);engine.send([176,93,0]);engine.send([176,94,0]);
  engine.send([144,note,velocity]);
  const pcm=new Float32Array(256*blocks);
  for(let block=0;block<blocks;block++)pcm.set(engine.block(),block*256);
  assert(pcm.every(Number.isFinite));
  engine.send([176,120,0]);
  for(let block=0;block<32;block++)engine.block();
  return new Uint8Array(pcm.buffer);
}
function compare(selected,{mode,note,velocity},blocks){
  const cfg={...selected,mode,note,velocity};
  return engines.map(engine=>Buffer.from(render(engine,cfg,blocks)));
}
const stats=[];
try {
  for(const mode of [0,1]){
    let common=0, changed=0;
    const silent=[], same=[];
    for(const row of configured){
      const note=[118,120,126,127].includes(row.msb)?38:60;
      const pcm=compare(row,{mode,note,velocity:100},row.mu?32:96);
      if(row.mu){
        assert(pcm[0].equals(pcm[1]),JSON.stringify({row,mode,note}));
        common++;
      }else{
        if(!pcm[1].some(x=>x))silent.push(row.record);
        else if(pcm[0].equals(pcm[1]))same.push(row.record);
        else changed++;
      }
    }
    stats.push({mode,common,changed,silent,same});
  }
  const galaxy=regions.find(r=>r.record===86);
  for(const velocity of [106,107]){
    const input={...galaxy,mode:1,note:60,velocity};
    const withThreshold=threshold=>{
      const engine=new AWM2(wasm,preview);
      try {
        const split=new Uint8Array(engine.a.memory.buffer,engine.a.awm_data(engine.p)+0x5700000+12,1);
        assert.equal(split[0],107);
        split[0]=threshold;
        return Buffer.from(render(engine,input,96));
      }finally{engine.close();}
    };
    const pcm=withThreshold(107);
    const low=withThreshold(128),high=withThreshold(1);
    assert(!low.equals(high),'GalaxyEP velocity pairs must render differently');
    assert(pcm.some(value=>value),`GalaxyEP is silent at velocity ${velocity}`);
    assert(pcm.equals(velocity===106?low:high),`GalaxyEP uses the wrong pair at velocity ${velocity}`);
  }
  const kits=regions.filter(r=>r.keys);
  const drumKeys=kits.flatMap(drum=>drum.keys.map(({note})=>({record:drum.record,note,sounding:render(engines[1],{...drum,mode:1,note,velocity:110},64).some(x=>x)})));
  assert(stats.every(({changed,silent,same})=>changed===65&&!silent.length&&!same.length));
  assert.equal(drumKeys.length,704);
  assert(drumKeys.every(({sounding})=>sounding));
  console.log(JSON.stringify({stats,drumKeys:drumKeys.length,silentKeys:drumKeys.filter(k=>!k.sounding)},null,2));
}finally{
  for(const engine of engines)engine.close();
}
