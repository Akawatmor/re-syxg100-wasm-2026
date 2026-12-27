import {requireSimd} from './simd.mjs';
import {MidiEngine} from './midi.mjs';
import {validBankSize} from './awm.mjs';
export async function loadSynth(root=new URL('./',import.meta.url)){
  requireSimd();
  const get=async file=>{
    const response=await fetch(new URL(file,root));
    if(!response.ok)throw Error(file+' HTTP '+response.status);
    return response;
  };
  const bytes=async file=>(await get(file)).arrayBuffer();
  const wasm=async file=>WebAssembly.compile(await bytes(file));
  const [xg,sg,pvl,data,init,bank,config]=await Promise.all([
    wasm('syxg2026.wasm?v=limit1'),wasm('sg.wasm'),wasm('pvl.wasm'),
    loadBank(get),bytes('init.dat'),bytes('factory.pvl'),get('resets.json').then(r=>r.json())
  ]);
  return new MidiEngine({xg,sg,pvl,data,init,bank,config});
}
export async function loadBank(get){
  const {size,parts}=await (await get('awm.json')).json();
  if(!validBankSize(size)||!Array.isArray(parts)||!parts.length)throw Error('Invalid AWM manifest');
  const data=new Uint8Array(size);
  let offset=0;
  for(const {file,length} of parts){
    if(!/^awm-[0-9a-f]{64}\.dat$/.test(file)||!Number.isInteger(length)||length<=0||length>20000000||offset+length>size)
      throw Error('Invalid AWM part');
    const chunk=await (await get(file)).arrayBuffer();
    if(chunk.byteLength!==length)throw Error('Truncated '+file);
    if(globalThis.crypto?.subtle){
      const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',chunk));
      if(Array.from(hash,x=>x.toString(16).padStart(2,'0')).join('')!==file.slice(4,-4))throw Error('Corrupt '+file);
    }
    data.set(new Uint8Array(chunk),offset);offset+=length;
  }
  if(offset!==size)throw Error('Incomplete AWM bank');
  return data.buffer;
}
// Event timestamps are source frames. Preserve the unused part of the last
// 128-frame DSP block across reads, including when a host asks for odd sizes.
export function sequenceReader(engine,events,frames){
  let next=0,pos=0,offset=128,block;
  return limit=>{
    if(pos>=frames)return null;
    const n=Math.min(limit,frames-pos),out=new Float32Array(n*2);
    for(let i=0;i<n;){
      if(offset===128){
        while(next<events.length&&events[next].frame<pos+128){const e=events[next++];engine.send(e.bytes,Math.max(0,e.frame-pos));}
        // Bound dry voice lookahead to this synchronous read. No queued
        // samples survive a mixer change, pool promotion or odd-size read.
        if(!engine.pool&&engine.awm?.mu?.voiceCount>1&&engine.awm.mu.pool.core)
          engine.awm.mu.plan(events,next,pos,Math.min(16,Math.ceil((n-i)/128)));
        block=engine.block();offset=0;
      }
      const size=Math.min(n-i,128-offset);
      out.set(block.subarray(2*offset,2*(offset+size)),2*i);
      offset+=size;pos+=size;i+=size;
    }
    return out;
  };
}
