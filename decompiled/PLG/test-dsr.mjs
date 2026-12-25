import fs from 'node:fs';
import assert from 'node:assert/strict';
import {preparePlg} from '../../example/web/plg.mjs';
const rom=process.env.DX_ROM||fs.readFileSync(new URL('../../../s-mu2000/S-MU2000 EX PLG - AP AN Live/S-MU2000 EX PLG.vst3/Contents/Resources/dx-rom.txt',import.meta.url),'utf8').trim();
const e={gain:1,previous:{DX:1},levels:{DX:1},buses:new Float32Array(1024)};
await preparePlg(e,[{bytes:[176,0,35]}],{},{DX:new Blob([fs.readFileSync(rom)])});
const rack=e.plg,send=(...b)=>rack.send(b,0);
function block(){e.buses.fill(0);rack.render(e);return e.buses}
function rms(n){let p=0;for(let i=0;i<n;i++){const a=block();for(let j=0;j<128;j++)p+=(a[j]/32768)**2}return Math.sqrt(p/(128*n))}
try{
 const curve=[];
 for(const value of [0,64,127]){
   rack.sysex([240,67,16,76,0,0,126,0,247],0,true);
   send(176,0,35);send(176,32,1);send(192,0);rms(32);
   send(144,60,100);
   const attack=rms(34);
   rack.sysex([240,67,16,76,8,0,27,value,247],0,false);
   rms(295);
   curve.push([attack,rms(34)]);
 }
 console.log('CC75 attack / held',curve);
 assert.equal(curve[0][0],curve[1][0]);assert.equal(curve[1][0],curve[2][0]);
 assert(curve[0][1]<curve[1][1]&&curve[1][1]<curve[2][1]);
 for(const pedal of [0,127]){
 rack.sysex([240,67,16,76,0,0,126,0,247],0,true);
 send(176,0,35);send(176,32,1);send(192,0);rms(32);send(144,60,100);
 const attack=rms(34);rms(270);const held=rms(34);
 send(176,64,pedal);rms(10);send(128,60,0);rms(120);const tail=rms(34);
 send(176,64,0);rms(160);const end=rms(34);
 console.log({pedal,attack,held,tail,end});
 assert(held>0.01&&held<attack);
 assert(pedal?tail>0.01:tail<0.0001);assert(end<0.0001);
 }
 send(144,60,100);rms(60);
 for(const [cc,index] of [[91,1],[93,2],[94,3]]){
 send(176,cc,0);rack.send([176,cc,127],64);
 const a=block();assert(a.slice(0,64).some(x=>x));
 for(let j=0;j<128;j++)assert.equal(a[index*256+j],j<64?0:a[j]);
 }
 for(const [addr,index] of [[18,2],[19,1],[20,3]]){
 rack.sysex([240,67,16,76,8,0,addr,0,247],0,false);
 const a=block();assert(a.slice(0,128).some(x=>x));assert(a.slice(index*256,(index+1)*256).every(x=>x===0));
 }
 for(const cc of [7,11]){
   send(176,cc,0);assert(block().every(x=>x===0));
   send(176,cc,cc===7?100:127);assert(block().slice(0,128).some(x=>x));
 }
 send(176,10,0);assert(block().slice(128,256).every(x=>x===0));
 send(176,10,127);assert(block().slice(0,128).every(x=>x===0));
 send(176,10,64);send(176,91,127);
 rack.sysex([240,67,16,76,8,0,17,0,247],0,false);
 const wet=block();assert(wet.slice(0,256).every(x=>x===0));assert(wet.slice(256,512).some(x=>x));
}finally{rack.close()}

