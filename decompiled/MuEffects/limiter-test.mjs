import assert from 'node:assert/strict';
import {GeneratorMix,PeakLimiter,ceiling} from '../../example/web/limiter.mjs';
const mix=new GeneratorMix(),out=new Float32Array(1024);
for(const id of ['SG','PVL','DX','AN','AP']){
 const b=mix.bus(id);
 b[0]=32768;b[128]=-16384;b[512]=65536;
 out.fill(0);mix.flush(id,out);
 assert(Math.abs(out[512]/32768-ceiling)<1e-6);
 assert.equal(out[0],out[512]/2);assert.equal(out[128],-out[0]/2);
 assert(mix.groups[id].limiter.gain<.5);
 for(let j=0;j<500;j++)mix.flush(id,out);
 assert.equal(mix.groups[id].limiter.gain,1);
}
mix.bus('DX')[0]=131072;mix.bus('SG')[1]=1024;
out.fill(0);mix.flush('DX',out);mix.flush('SG',out);
assert.equal(out[1],1024);
const master=new PeakLimiter(),pcm=new Float32Array(256);
pcm.set([4,-2,Infinity,NaN]);master.process(pcm);
assert(Math.abs(pcm[0]-ceiling)<1e-6);assert.equal(pcm[1],-pcm[0]/2);assert(pcm.every(Number.isFinite));
console.log('Independent generators, stereo, send ratios, release, finite output and master passed');
import fs from 'node:fs';

import {AWM2} from '../../example/web/awm.mjs';
const read=f=>fs.readFileSync(new URL('../../example/web/'+f,import.meta.url));
const data=Buffer.concat(JSON.parse(read('awm.json')).parts.map(x=>read(x.file))).buffer;
const wasm=new WebAssembly.Module(read('syxg2026.wasm'));
const e=new AWM2(wasm,data);
const ext=new Float32Array(e.a.memory.buffer,e.a.awm_buses(e.p),1024);
e.send([240,67,16,76,0,0,126,0,247]);for(let i=0;i<12;i++)e.block();
e.mu.buses[0]=65536;e.mu.buses[128]=32768;ext[1]=4096;
const audio=e.block();console.log([...audio.slice(0,6)]);
assert(Math.abs(audio[0]+.89125094)<1e-5);assert(Math.abs(audio[1]+.44562547)<1e-5);
assert(Math.abs(audio[2]+.125)<1e-6);assert(!e.mu.buses.some(Boolean));e.close();
