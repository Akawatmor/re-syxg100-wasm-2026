import {requireSimd} from './simd.mjs';

// Pull interleaved stereo float32 blocks from a dedicated rendering worker.
// This interface is also usable from another Worker without an AudioContext.
export function createMidiStream(file,{mode='auto',map='native',parts={},roms={},vocal={},signal}={}){
  requireSimd();
  const count=1;
  if(!(file instanceof ArrayBuffer))throw TypeError('Expected a MIDI ArrayBuffer');
  if(signal?.aborted)throw signal.reason;
  const worker=new Worker(new URL('./render-worker.mjs',import.meta.url),{type:'module'});
  const {port1,port2}=new MessageChannel();
  let pending,closed=false,failure;
  const info={workers:count,rate:44100,frames:null};
  function close(reason){
    if(closed)return;
    closed=true;failure=reason;
    signal?.removeEventListener('abort',abort);
    worker.terminate();port1.close();
    if(reason)pending?.reject(reason);else pending?.resolve(null);
    pending=null;
  }
  function abort(){close(signal.reason??new DOMException('Aborted','AbortError'));}
  signal?.addEventListener('abort',abort,{once:true});
  worker.onerror=e=>close(Error(e.message));
  worker.onmessage=({data})=>{
    if(data.workers)info.workers=data.workers;
    if(data.error)close(Error(data.error));
    else if(data.frames)info.frames=data.frames;
  };
  port1.onmessage=({data})=>{
    if(closed)return;
    if(data.end){close();return;}
    pending.resolve(data.pcm);pending=null;
  };
  worker.postMessage({file,workers:count,mode,map,parts,roms,vocal,port:port2,prebuffer:false},[port2]);
  return {
    info,close:()=>close(),
    async read(){
      if(failure)throw failure;
      if(closed)return null;
      if(pending)throw Error('Wait for the previous read before reading again');
      return new Promise((resolve,reject)=>{
        pending={resolve,reject};
        port1.postMessage('read');
      });
    },
    async *[Symbol.asyncIterator](){
      try{for(let pcm;(pcm=await this.read())!==null;)yield pcm;}
      finally{close();}
    }
  };
}
