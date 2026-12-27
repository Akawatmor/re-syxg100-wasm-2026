import {PeakLimiter} from './limiter.mjs';
import {MuRouter} from './mu-router.mjs';
const romSize=0x5700000, heapSize=0x144bf0, baseSize=romSize+heapSize;
export const validBankSize=size=>Number.isInteger(size)&&size>=baseSize&&size<=baseSize+0x4000000;

export class AWM2 {
  constructor(module, data, isolate=false) {
    if(!validBankSize(data.byteLength))throw Error('Wrong AWM2 data length');
    this.a=new WebAssembly.Instance(module).exports;
    this.p=this.a.awm_create();
    const a=this.a,p=this.p;
    const bankStart=a.awm_data(p);
    const heapStart=a.awm_message(p)-0x201000;
    const snapshot=new Uint8Array(data);
    const overlaySize=snapshot.byteLength-baseSize;
    if(bankStart+romSize+overlaySize>heapStart){
      this.close();
      throw Error('AWM2 bank exceeds the ROM allocation');
    }
    new Uint8Array(a.memory.buffer,bankStart,romSize).set(snapshot.subarray(0,romSize));
    new Uint8Array(a.memory.buffer,heapStart,heapSize).set(snapshot.subarray(romSize,baseSize));
    if(overlaySize){
      new Uint8Array(a.memory.buffer,bankStart+romSize,overlaySize).set(snapshot.subarray(baseSize));
    }
    if(!isolate)this.master=new PeakLimiter();
    if(!isolate)this.mu=new MuRouter(()=>new AWM2(module,data,true),
      new Float32Array(a.memory.buffer,a.awm_part_buses(p),1024));
    this.bank=new DataView(a.memory.buffer,a.awm_data(p),0x57000);
    this.message=new Uint8Array(a.memory.buffer,a.awm_message(p),65536);
    this.output=new Float32Array(a.memory.buffer,a.awm_output(p),256);
  }
  check(code){if(code)throw Error('AWM2 fault 0x'+code.toString(16));}
  send(b){
    if(!this.p)throw Error('Closed engine');
    const route=this.mu?.route(b);
    if(route===true)return;
    if(route)b=route;
    if(b[0]===240){
      if(b.length>65536||b[b.length-1]!==247)throw Error('Invalid SysEx');
      if(b.length===9&&b[1]===67&&(b[2]&240)===16&&b[3]===73&&!b[4]&&!b[5]&&b[6]===18&&b[7]<=1){
        // MAP2 has eight 128-byte basic lookups. Native uses the saved ROM addresses.
        const d=this.bank,basic=b[7]===0;
        if(d.getUint8(0x56dc1)===1){
          d.setUint8(0x56dc0,+basic);
          [0x552d0,0x552cc,0x552f8,0x552e8,0x552d8,0x552d4,0x552e4,0x552e0].forEach((ptr,i)=>
            d.setUint32(ptr,basic?d.getUint32(0x56dc4,true)+8+128*i:d.getUint32(0x56dc8+4*i,true),true));
        }
      }
      this.message.set(b);this.check(this.a.awm_sysex(this.p,b.length));
    }else this.check(this.a.awm_midi(this.p,b[0]|b[1]<<8|b[2]<<16));
  }
  block(){
    if(!this.p)throw Error('Closed engine');
    this.mu?.mix();
    this.check(this.a.awm_audio(this.p));
    this.mu?.fx.process(16,this.output);
    this.master?.process(this.output);
    return this.output;
  }
  setGain(value){
    this.a.awm_set_gain(this.p,value);
    if(this.mu)this.mu.gain=value;
  }
  close(){this.mu?.close();if(this.p)this.a.awm_free(this.p);this.p=0;}
}
