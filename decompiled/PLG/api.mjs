import init from './plg-dsp.mjs';

export async function createDSP(options={}) {
  const m=await init(options);
  function board(dx,bank) {
    const p=m._malloc(32768);
    let c;
    if(dx)c=m._dx_new();
    else {
      if(!(bank instanceof Uint8Array)||bank.length!==21520){
        m._free(p);
        throw Error('Supply a 21520-byte AN01 bank as Uint8Array');
      }
      m.HEAPU8.set(bank,p);
      c=m._plg_open(0,p,bank.length);
    }
    if(!c){m._free(p);throw Error('Board initialization failed');}
    const check=()=>{if(!c)throw Error('Closed board');};
    const controls=dx?{
      write(address,value){
        check();
        if(!Number.isInteger(address)||address<0||address>1024||!Number.isInteger(value)||value<0||value>255)throw RangeError('Invalid register or value');
        m._dx_write(c,address,value);
      }
    }:{
      send(message){
        check();
        if(!message.length||message.length>32768)throw RangeError('Invalid MIDI length');
        m.HEAPU8.set(message,p);
        m._plg_send(c,p,message.length);
      },
      reset(){check();m._plg_reset(c);}
    };
    return {...controls,
      render(frames){
        check();
        if(!Number.isInteger(frames)||frames<1||frames>1024)throw RangeError('Use 1 to 1024 frames per call');
        (dx?m._dx_render:m._plg_render)(c,p,frames);
        return m.HEAPF32.slice(p/4,p/4+frames*8);
      },
      close(){if(c){(dx?m._dx_drop:m._plg_drop)(c);m._free(p);c=0;}}
    };
  }
  return {an:bank=>board(false,bank),dxRegisters:()=>board(true)};
}
