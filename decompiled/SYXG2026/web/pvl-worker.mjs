import {Voice} from './midi.mjs';
let assets;
const voices=new Map();
onmessage=({data})=>{
  try{
    if(data.assets){assets=data.assets;return;}
    const start=performance.now();
    const output=new Int16Array(data.parts*1024);
    const active=new Uint8Array(data.blocks),parts=[];
    let cursor=0;
    for(const [op,ch,b,c] of data.commands){
      switch(op){
        case 'clear':voices.clear();break;
        case 'create':{
          const v=new Voice(assets,ch,b);
          if(c){
            v.mem.set(c.image,v.e);
            v.pending=c.pending;
            v.ready=true;
          }
          voices.set(ch,v);break;
        }
        case 'prepare':voices.get(ch).prepare(b,c);break;
        case 'send':voices.get(ch).send(b);break;
        case 'event':voices.get(ch).pending.push(b);break;
        case 'block':
          for(const v of voices.values()){
            output.set(v.render(),cursor);cursor+=1024;
            if(b)active[ch]+=v.activeVoices(parts);
          }
          break;
      }
    }
    if(cursor!==output.length)throw Error('PVL block alignment');
    postMessage({output,active,parts,ms:performance.now()-start},[output.buffer]);
  }catch(error){postMessage({error:error.message});}
};
