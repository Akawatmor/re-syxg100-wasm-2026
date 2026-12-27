import assert from 'node:assert/strict';
import fs from 'node:fs';
import {AWM2} from '../../example/web/awm.mjs';
const read=f=>fs.readFileSync(new URL('../../example/web/'+f,import.meta.url));
const data=Buffer.concat(JSON.parse(read('awm.json')).parts.map(x=>read(x.file))).buffer;
const module=new WebAssembly.Module(read('syxg2026.wasm'));
function render(target,chan){
 const a=new AWM2(module,data);
 a.send([240,67,16,76,0,0,126,0,247]);
 a.send([176+chan,91,0]);a.send([192+chan,29]);
 if(target>=0){
 a.send([240,67,16,76,3,0,0,73,0,247]);
 a.send([240,67,16,76,3,0,12,target,247]);}
 a.send([144+chan,60,100]);const y=[];
 for(let i=0;i<100;i++)y.push(...a.block());
 a.close();return y
}
const a=render(-1,0),b=render(0,0),c=render(1,0);
console.log(Math.max(...a),Math.max(...b),Math.max(...a.map((x,i)=>Math.abs(x-c[i]))));

assert.deepEqual(a,c);assert.notDeepEqual(a,b);assert.ok(b.every(Number.isFinite));

import {createHash} from 'node:crypto';
function fourParts(shared) {
const e=new AWM2(module,data);
e.send([240,67,16,76,0,0,126,0,247]);
if(!shared)e.mu.pool.create=e.mu.pool.make;
const base=process.memoryUsage().rss;
const start=performance.now();
for(let i=0;i<4;i++){
 e.send([240,67,16,76,3,i,0,[73,69,83,78][i],0,247]);e.send([240,67,16,76,3,i,12,i,247]);e.send([144+i,60+3*i,90]);
}
const ready=performance.now();let peak=0;
const hash=createHash('sha256');
for(let i=0;i<345;i++){
 if(i===40)e.send([177,64,127]);
 if(i===70)e.send([145,66,88]);
 if(i===88)e.send([226,30,90]);
 if(i===116)e.send([240,67,16,76,8,2,114,73,247]);
 if(i===222)for(let ch=0;ch<4;ch++)e.send([176+ch,123,0]);
 const pcm=e.block();hash.update(pcm);peak=Math.max(peak,...pcm.map(Math.abs));
}
const digest=hash.digest('hex');
console.log({peak,initMs:ready-start,renderMs:performance.now()-ready,extraMiB:(process.memoryUsage().rss-base)/1048576});
e.close();return digest;

}
assert.equal(fourParts(false),fourParts(true));
console.log('Four independent and bank-sharing AWM renders matched sample for sample');
