import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const load=name=>readFileSync(new URL('../../example/web/'+name,import.meta.url));
const module=new WebAssembly.Module(load('syxg2026.wasm'));
for(const sampleRate of [44100,48000]){
 for(const length of [513,8192,20480,88201]){
  let Processor,requests=0,done,played=0,pos=0,monitors=0;
  const port={postMessage(data){
   if(data==='read')requests++;
   else if(data.done)done=data;
   else if(data.monitor){
    assert(data.monitor.frame*sampleRate<=(played+128)*44100);monitors++;
   }
  }};
  vm.runInNewContext(load('output-worklet.js').toString(),{
    sampleRate,AudioWorkletProcessor:class{constructor(){this.port=port}},
    registerProcessor:(_,p)=>Processor=p
  });
  const processor=new Processor({processorOptions:{module}});
  for(let step=0;step<3000&&!done;step++){
   // Simulate a busy worker unable to handle requests for about 200 ms.
   if(step<16||step>=86)while(requests&&pos<=length){
    requests--;
    if(pos===length){port.onmessage({data:{end:true}});pos++;break}
    const n=Math.min(2048,length-pos);
    port.onmessage({data:{monitor:{frame:pos},pcm:new Float32Array(2*n).fill(2)}});
    pos+=n;
   }
   const stereo=[new Float32Array(128),new Float32Array(128)];
   processor.process([], [stereo]);played=processor.frames;
   for(const side of stereo)for(const v of side)assert(Number.isFinite(v)&&Math.abs(v)<=0.891252);
   assert(processor.pending.length<=9);
  }
  assert.equal(done?.underruns,0);
  assert.equal(monitors,Math.ceil(length/2048));
  assert(Math.abs(done.frames-length*sampleRate/44100)<2);
 }
}
console.log('Worklet queue: 44.1/48 kHz, short and partial blocks, monitor timing and stalled producer passed.');
