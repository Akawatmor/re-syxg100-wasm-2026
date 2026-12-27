import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {AWM2} from '../../example/web/awm.mjs';
import {sequenceReader} from '../../example/web/load.mjs';

const read=f=>fs.readFileSync(new URL('../../example/web/'+f,import.meta.url));
const data=Buffer.concat(JSON.parse(read('awm.json')).parts.map(x=>read(x.file))).buffer;
const wasm=new WebAssembly.Module(read('syxg2026.wasm'));
const events=[];
function at(frame,...bytes){events.push({frame,bytes})}
function sx(frame,...data){at(frame,240,67,16,76,...data,247)}
for(const start of [0,12551]){
 sx(start,0,0,126,0);
 for(let ch=0;ch<5;ch++){
  sx(start,8,ch,114,66+ch);
  if(ch<4){sx(start,3,ch,0,[73,69,83,78][ch],0);sx(start,3,ch,12,ch)}
  at(start,192+ch,10+ch);at(start+ch*171,144+ch,55+ch,92);
  at(start+1300+ch*263,176+ch,91,25+ch);
  at(start+2943+ch*123,224+ch,1,72);
  at(start+4212+ch*317,128+ch,55+ch,0);
 }
 sx(start+3777,8,1,115,60);
 sx(start+4560,3,0,2,88);
 sx(start+6956,0,0,4,95);
}
events.sort((a,b)=>a.frame-b.frame);
function render(sizes,serial){
 const awm=new AWM2(wasm,data);
 if(serial)awm.mu.plan=()=>{};
 const engine={awm,send:b=>awm.send(b),block:()=>awm.block()};
 const next=sequenceReader(engine,events,29007),hash=createHash('sha256');
 let n=0;
 try{
  for(;;){
   const pcm=next(sizes[n++%sizes.length]);if(!pcm)break;
   hash.update(pcm);
   assert(!awm.mu.parts.some(p=>p.left),'prefetch escaped its read');
  }
  return hash.digest('hex');
 }finally{awm.close()}
}
const reference=render([128],true);
for(const sizes of [[2048],[77,271,3501,128,4096]])assert.equal(render(sizes,false),reference);
console.log('Shared-bank lookahead matches serial PCM for normal and odd reads, controller edits and reset.');
