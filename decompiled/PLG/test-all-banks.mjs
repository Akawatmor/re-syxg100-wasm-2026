import {banks} from '../../example/web/an-xg.mjs';
import init from '../../example/web/plg-core.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const m=await init(),p=m._malloc(1048576);
for(const kind of ['AN','DX']){
 const bytes=fs.readFileSync(process.env[kind+'_ROM'] || fs.readFileSync(new URL('../../../s-mu2000/S-MU2000 EX PLG - AP AN Live/S-MU2000 EX PLG.vst3/Contents/Resources/'+kind.toLowerCase()+'-rom.txt',import.meta.url),'utf8').trim());
 m.HEAPU8.set(bytes,p);
 const c=m._plg_open(+(kind==='DX'),p,bytes.length);
 assert(c);
 const send=(...b)=>{m.HEAPU8.set(b,p);m._plg_send(c,p,b.length)};
 const render=n=>{m._plg_render(c,p,n);return m.HEAPF32.subarray(p/4,p/4+n*8)};
 let silent=[],count=0,ref=new Map();
 for(const bank of banks.filter(b=>b.kind===kind)){
   for(const v of bank.voices){
     if(kind==='AN')m._plg_reset(c);else send(176,120,0);
     send(176,0,v.msb);send(176,32,v.lsb);send(192,v.pc);
     if(kind==='DX')render(1024);
     send(144,60,100);
     const buf=render(kind==='AN'?22050:5120);
     let peak=0;for(let i=0;i<buf.length;i+=8)peak=Math.max(peak,Math.abs(buf[i]),Math.abs(buf[i+1]));
     assert(Number.isFinite(peak));
     if(!peak)silent.push([v.msb,v.lsb,v.pc,v.name]);
     if(kind==='AN'){
       const b=Buffer.from(buf.buffer,buf.byteOffset,buf.byteLength);
       if(!ref.has(v.preset))ref.set(v.preset,Buffer.from(b));
       else assert(b.equals(ref.get(v.preset)),JSON.stringify(v));
     }
     send(128,60,0);count++;
   }
 }
 console.log(JSON.stringify({kind,count,silent}));m._plg_drop(c);
 assert.equal(count,kind==="AN"?739:1761);assert.deepEqual(silent,[]);
}
m._free(p);
