import test from 'node:test';
import assert from 'node:assert/strict';
import {anPreset} from '../SYXG2026/web/an-xg.mjs';
import {preparePlg} from '../SYXG2026/web/plg.mjs';

test('AN XG addresses use zero-based MIDI programs and both factory banks',()=>{
  for(const [m,l,p,id] of [[84,0,50,110],[84,66,118,216],[84,96,114,212],
    [84,74,127,250],[100,74,38,47],[100,66,38,1],[100,0,80,66],[84,75,126,0]])
    assert.equal(anPreset(m,l,p),id);
  assert.equal(anPreset(100,96,114),undefined);
  assert.equal(anPreset(84,64,54),undefined);
});
test('Select only the required ROM before starting a worker',async()=>{
  const check=async(bytes,card)=>assert.rejects(preparePlg({},[{bytes}]),new RegExp('local '+card+' ROM'));
  for(const m of [35,67,83,99])await check([176,0,m],'DX');
  for(const m of [36,84,100])await check([176,0,m],'AN');
  await check([240,67,16,76,8,0,1,36,247],'AN');
  await check([240,67,0,100,0,35,76,16,0,83,0,4,...Array(33).fill(0),247],'DX');
  assert.deepEqual(await preparePlg({},[{bytes:[176,0,0]}]),[]);
});
