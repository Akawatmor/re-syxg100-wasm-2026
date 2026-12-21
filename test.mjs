import test from 'node:test';
import assert from 'node:assert/strict';
import {parseMidi} from './decompiled/SYXG2026/web/smf.mjs';
import {sequenceReader,loadBank} from './decompiled/SYXG2026/web/load.mjs';

test('a quarter note at 120 BPM spans 22050 frames, including running status',()=>{
  const track=[0,144,60,90,96,60,0,0,255,47,0];
  const midi=Uint8Array.from([77,84,104,100,0,0,0,6,0,0,0,1,0,96,
    77,84,114,107,0,0,0,track.length,...track]);
  const {events}=parseMidi(midi.buffer);
  assert.deepEqual(events.map(e=>[e.frame,...e.bytes]),[[0,144,60,90],[22050,144,60,0]]);
  assert.throws(()=>parseMidi(midi.slice(0,-1).buffer),/Truncated/);
});

test('odd reads preserve stereo frames and schedule events at block boundaries',()=>{
  let sample=0;
  const calls=[];
  const next=sequenceReader({
    send:(bytes,offset)=>calls.push([bytes[0],offset]),
    block:()=>Float32Array.from({length:256},()=>sample++)
  },[{frame:127,bytes:[1]},{frame:128,bytes:[2]}],131);
  assert.deepEqual([...next(3),...next(126),...next(30)],Array.from({length:262},(_,i)=>i));
  assert.deepEqual(calls,[[1,127],[2,0]]);
  assert.equal(next(1),null);
});

test('invalid AWM manifests fail before any part request',async()=>{
  await assert.rejects(loadBank(async name=>{
    assert.equal(name,'awm.json');
    return Response.json({size:1,parts:[]});
  }),/Invalid AWM manifest/);
});
