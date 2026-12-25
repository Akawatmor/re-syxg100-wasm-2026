import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pluginData,PluginEffects,nativeEdit} from '../../example/web/plg-effects.mjs';
import {parseMidi} from '../../example/web/smf.mjs';
import {preparePlg} from '../../example/web/plg.mjs';

const read=path=>Uint8Array.from(readFileSync(path));
const {events}=parseMidi(read(process.argv[2]||'02COLORS.mid').buffer);
const list=events.filter(e=>e.bytes[0]===240);
const parsed=list.map(e=>pluginData(e.bytes)).filter(Boolean);
const blocks=parsed.filter(p=>p.block!==undefined);
const edits=parsed.filter(p=>p.address!==undefined);
assert.equal(blocks.length,80);
assert.equal(edits.length,1763);
assert.equal(new Set(edits.map(p=>p.address)).size,4);
const bad=Uint8Array.from(list[1].bytes);
bad[9]^=1;
assert.equal(pluginData(bad),undefined);
assert.deepEqual(nativeEdit(16,10,66),[240,67,16,98,96,0,22,66,247]);
assert.equal(nativeEdit(16,65,0),undefined);
const first={};
for(const {block,data} of blocks.slice(0,8))first[block]=data;
assert.deepEqual([...first[16].slice(0,3)],[83,0,4]);
assert.deepEqual([...first[0].slice(11,13)],[40,43]);
const part={volume:100,expression:127,pan:64,dry:127};
const silence=new Float32Array(8*128);
const fx=new PluginEffects(first);
let tail=0;
for(let i=0;i<240;i++){
  silence.fill(0);
  if(i===0)silence[0]=silence[1]=1;
  fx.render(silence,0,silence.length,part);
  if(i>30)for(const n of silence)tail+=n*n;
}
assert(tail>1e-7&&Number.isFinite(tail));
const e={gain:1,levels:{DX:1},previous:{DX:1},buses:new Float32Array(1024)};
const rom=new Blob([read(process.env.DX_ROM||'dx.bin')]);
await preparePlg(e,events,{},{DX:rom});
const rack=e.plg;
try{
  const queue=[];
  const scenes=[];
  let pedalReleases=0;
  for(const {bytes,frame} of events){
    if(bytes[0]!==240){
      if((bytes[0]&240)===176){
        rack.send(bytes,frame%128);
        const dx=rack.cards.get('DX0');
        if(dx)dx.queue.length=0;
      }
      continue;
    }
    rack.sysex(bytes,frame%128,false);
    const card=rack.cards.get('DX0');
    if(!card)continue;
    for(const event of card.queue){
      if(event.scene)scenes.push(new PluginEffects(event.scene));
      if(event.b?.[0]===176&&event.b[1]===64&&event.b[2]===0)pedalReleases++;
      if(event.b?.[3]===98)queue.push(event.b);
    }
    card.queue.length=0;
  }
  assert.equal(scenes.length,10);
  assert.equal(pedalReleases,1);
  assert(scenes.every(s=>s.reverb&&s.chorus&&s.insert));
  assert(queue.length>=edits.length);
  // Last system effect is a tempo cross-delay. Check the first two
  // arrivals and the return loss without the room or the voice EQ.
  const echo=scenes.at(-1).chorus;
  const firstEcho=Array.from(echo(1,1));
  assert.deepEqual(firstEcho,[0,0]);
  const peaks=[];
  for(let i=1;i<=66150;i++){
    const [l,r]=echo(0,0);
    if(Math.abs(l)+Math.abs(r)>1e-5)peaks.push([i,l,r]);
  }
  assert.equal(peaks[0][0],22050);
  assert.equal(peaks[1][0],44100);
  assert.equal(peaks[0][2],1);
  assert.equal(peaks[1][1],0.25);
  assert.equal(rack.cards.size,1);
  for(const msg of queue)assert([0x13,0x14,0x16,0x17].includes(msg[6]));
  console.log('10 voices, 80 plug-in blocks,',edits.length,'automations,',queue.length,'board edits including restores, impulse tail energy',tail);
}finally{rack.close()}

