import {MuEffects} from '../SYXG2026/web/mu-effects.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const f=new MuEffects(),names=[];
for(const [,msb,lsb,name] of fs.readFileSync(new URL('./xg/fx_params.h',import.meta.url),'utf8').matchAll(/\{ (0x\w+), (0x\w+), FX_.*?\/\/ (.*)/g)){
 f.setSlot(0,0,[+msb,+lsb]);f.setSlot(0,12,[0]);
 assert.ok(f.active(0),name);
 names.push(name);
 let peak=0;
 for(let n=0;n<600;n++){
  const x=Float32Array.from({length:256},(_,i)=>.05*Math.sin(.07*(n*256+i)));
  f.process(0,x);peak=Math.max(peak,...x.map(Math.abs));
 }
 assert.ok(Number.isFinite(peak)&&peak>0&&peak<10,name+' peak '+peak);
}
assert.ok(names.length>=116);console.log(names.length,"DSP entries passed");
const source=Float32Array.from({length:256},(_,i)=>.1*Math.sin(i*.12));
const sx=(area,ch,addr,...data)=>[240,67,16,76,area,ch,addr,...data,247];
const {MuRouter}=await import('../SYXG2026/web/mu-router.mjs');
const buses=new Float32Array(1024);
const router=new MuRouter(()=>({send(){},block:()=>source.slice(),close(){}}),buses);
for(let i=0;i<4;i++){
 router.route(sx(3,i,0,73+i%2,0));router.route(sx(3,i,12,i));
 router.route([144+i,60,110]);
 assert.ok(router.fx.active(i));
}
router.mix();assert.ok(buses.some(x=>x)&&buses.every(Number.isFinite));
router.route(sx(8,5,114,74));router.route(sx(2,64,1,70));
for(const id of [5,16]){
 const copy=source.slice();router.fx.process(id,copy);assert.notDeepEqual(copy,source);
}
router.route(sx(2,1,64,83,0));router.route(sx(2,1,90,1));
router.route([180,94,100]);router.route([148,60,100]);
assert.ok(router.fx.useVariation(4,100));router.mix();assert.ok(buses.every(Number.isFinite));
router.route(sx(0,0,126,0));assert.ok(!router.fx.active(0)&&!router.fx.enabled.size);
router.route(sx(3,1,0,127,127));router.route(sx(3,1,12,1));assert.ok(!router.fx.active(1));
console.log('Four slots, Part EQ, Master EQ, additional Variation, reset and bypass passed');
