import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
const [wasm,rom,...runs]=process.argv.slice(2);
assert(runs.length);
const {instance:{exports:m}}=await WebAssembly.instantiate(fs.readFileSync(wasm));
const wave=Buffer.concat(['x575810.ic09','x575910.ic11'].map(f=>fs.readFileSync(path.join(rom,f))));
assert.equal(wave.length,1<<24);
for(const dir of runs){
 const rows=fs.readFileSync(path.join(dir,'registers.csv'),'utf8').trim().split(/\r?\n/).map(line=>line.split(',').map((s,i)=>parseInt(s,i>=3?16:10)));
 let audible=0;
 for(const [chip,name] of ['first','second'].entries()){
 const c=m.ap_new();new Uint8Array(m.memory.buffer,m.ap_rom(c),wave.length).set(wave);
 const ref=fs.readFileSync(path.join(dir,name+'.pcm')),events=rows.filter(r=>r[1]===chip);
 assert(ref.length>0&&ref.length%8===0);
 let j=0,peak=0;
 for(let t=0;t<ref.length/8;){
 while(events[j]?.[0]===t){const [,,ch,slot,v]=events[j++];m.ap_write(c,ch,slot,v)}
 const n=Math.min(128,ref.length/8-t,(events[j]?.[0]??Infinity)-t);
 assert(n>0);
 const a=new Int32Array(m.memory.buffer,m.ap_render(c,n),2*n);
 for(let i=0;i<a.length;i++){const b=ref.readInt32LE(8*t+4*i);if(a[i]!==b)throw Error([dir,chip,t,i,a[i],b]);peak=Math.max(peak,Math.abs(a[i]))}
 t+=n;
 }
 if(peak)audible++;
 console.log(dir,name,ref.length/4,'values, peak',peak,'mismatch 0');m.ap_drop(c);
 }
 assert(audible>0);
}
