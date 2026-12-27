import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const [web,rom,bank,...targets]=process.argv.slice(2);
const load=p=>import(pathToFileURL(resolve(p)));
const {banks}=await load(web+'/an-xg.mjs');
async function board(path,data,dx=0){
 const m=await (await load(path)).default(),p=m._malloc(1048576);
 m.HEAPU8.set(data,p);
 const c=m._plg_open(dx,p,data.length);
 assert(c,path);
 return {reset:()=>m._plg_reset(c), send(...msg){m.HEAPU8.set(msg,p);m._plg_send(c,p,msg.length)},
 render(n){m._plg_render(c,p,n);return Buffer.from(m.HEAPU8.buffer,p,n*32)}};
}
const ref=await board(web+'/plg-core.mjs',readFileSync(rom));
const list=await Promise.all(targets.map(t=>board(t,readFileSync(bank))));
let count=0;
for(const v of banks.filter(b=>b.kind==='AN').flatMap(b=>b.voices)){
 for(const a of [ref,...list]){
  a.reset();a.send(176,0,v.msb);a.send(176,32,v.lsb);a.send(192,v.pc);a.send(144,60,100);
 }
 for(const n of [8192,4096]){
  const r=ref.render(n);
  if(n===8192)assert(r.some(x=>x),JSON.stringify(v));
  for(const a of list) assert(a.render(n).equals(r),JSON.stringify(v));
  for(const a of [ref,...list])a.send(128,60,0);
 }
 count++;
}
assert.equal(count,739);
console.log({count,frames:count*12288,targets});
if(process.env.DX_ROM){
 const data=readFileSync(process.env.DX_ROM);
 const pair=await Promise.all([web+'/plg-core.mjs',targets.at(-1)].map(p=>board(p,data,1)));
 let sound=false;
 for(const msg of [[176,0,35],[176,32,1],[192,0],[144,60,100],[176,75,40],[224,0,70],[128,60,0]]){
  for(const a of pair)a.send(...msg);
  const r=pair[0].render(8192);sound ||= r.some(x=>x);assert(pair[1].render(8192).equals(r));
 }
 assert(sound);console.log('DX firmware PCM matched');
}
