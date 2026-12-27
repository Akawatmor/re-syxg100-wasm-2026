import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {detectVocal,openVocal,vocalPacket} from '../../example/web/evocal.mjs';
const lyric=[240,67,121,9,0,80,16,97,44,105,0,247],note=[144,60,100];
const events=(...all)=>all.map(bytes=>({bytes}));
test('Auto needs an NSX vocal packet and channel 1 notes',()=>{
 for(const data of [events(note),events(lyric),events(lyric,[145,60,100]),events([240,67,16,76,0,0,126,0,247],note),events([240,67,121,9,17,112,0,0,247],note),events(lyric.slice(0,-1),note),events([...lyric.slice(0,-2),247],note)])assert.equal(detectVocal(data),null);
 assert.equal(detectVocal(events(lyric,note)).packets,1);
 assert.equal(detectVocal(events(lyric,note),'off'),null);
 assert.equal(detectVocal(events(note),'force').packets,0);
 assert.equal(vocalPacket([240,67,121,9,17,10,1,0,247]),'select');
 assert.equal(vocalPacket([240,67,121,9,0,80,17,97,0,247]),'append');
});
test('ordinary files never load bank or WASM',async()=>{
 assert.equal(await openVocal(events(note),{},()=>assert.fail()),null);
});
for(const voice of ['evy1','miku'])test(voice+' renders timed notes exclusively on channel 1',async()=>{
 const v=await openVocal(events(lyric,note),voice==='evy1'?{}:{voice},name=>readFileSync(new URL('../../example/web/'+name,import.meta.url)));
 assert.equal(v.voice,voice==='evy1'?'eVY1':'Pocket Miku');
 const buf=new Float32Array(1024),e={generators:{bus:()=>buf},gain:1,levels:{EV:1},previous:{EV:1},profile:{}};
 assert(!v.route([145,60,100],0));assert(v.route(lyric,0));assert(v.route(note,57));
 v.render(e);assert(buf.slice(0,57).every(x=>x===0));assert.equal(v.snapshot().syllable,'a');
 for(let i=0;i<120;i++){buf.fill(0);v.render(e);}
 assert(e.profile.EVPeak>0);assert(buf.some(x=>x));assert(buf.slice(256,512).some(x=>x));
 v.route([128,60,0],0);v.route([144,62,100],5);v.render(e);assert.equal(v.snapshot().syllable,'i');
 v.route([176,120,0],0);buf.fill(0);v.render(e);assert.equal(v.snapshot().note,null);
});

