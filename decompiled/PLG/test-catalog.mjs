import test from 'node:test';
import assert from 'node:assert/strict';
import {banks,findVoice} from '../../example/web/an-xg.mjs';
import {previewMidi} from '../../example/web/bank-browser.mjs';
test('Every ROM address is unique, searchable and produces the intended audition events',async()=>{
 const totals={};
 for(const [kind,n] of [['AN',49],['DX',54]])assert.equal(banks.filter(b=>b.kind===kind).length,n);
 for(const b of banks)for(const v of b.voices){
  const {msb,lsb,pc}=v;
  assert.equal(findVoice(msb,lsb,pc),v);
  assert.ok(v.name.trim());
  const bytes=new Uint8Array(await previewMidi(v).arrayBuffer());
  assert.deepEqual([...bytes.slice(22,33)],[0,176,0,msb,0,176,32,lsb,0,192,pc]);
  totals[msb]=(totals[msb]||0)+1;
 }
 assert.deepEqual(totals,{35:256,36:384,67:63,83:849,84:236,99:593,100:119});
 assert.equal(findVoice(100,97,102).preset,204);
 for(let i=0;i<128;i++)assert.ok(findVoice(36,2,i));
});
