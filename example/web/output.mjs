import {requireSimd} from './simd.mjs';
export function openAudio(hz=44100){
  try{return new AudioContext({sampleRate:hz});}
  catch(e){if(e.name!=='NotSupportedError')throw e;return new AudioContext();}
}
// read() supplies up to 2048 interleaved stereo frames at 44100 Hz, or null at EOF.
// Transfer only owned buffers, never a view into the synthesizer's WASM memory.
export async function connectOutput(ctx,read,onDone){
  requireSimd();
  const [module]=await Promise.all([
    WebAssembly.compileStreaming(fetch(new URL('./syxg2026.wasm',import.meta.url))),
    ctx.audioWorklet.addModule(new URL('./output-worklet.js',import.meta.url))
  ]);
  const node=new AudioWorkletNode(ctx,'xg-output',{numberOfInputs:0,numberOfOutputs:1,
    outputChannelCount:[2],processorOptions:{module}});
  let ended=false;
  node.port.onmessage=({data})=>{
    if(data.done){node.disconnect();onDone?.(data);return;}
    if(data!=='read'||ended)return;
    const pcm=read(2048);
    if(!pcm){ended=true;node.port.postMessage({end:true});return;}
    if(!(pcm instanceof Float32Array)||!pcm.length||pcm.length>4096||pcm.length%2)throw Error('Invalid source block');
    const copy=pcm.slice();node.port.postMessage({pcm:copy},[copy.buffer]);
  };
  node.connect(ctx.destination);return node;
}
