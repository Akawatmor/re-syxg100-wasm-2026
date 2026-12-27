import init from './mu-dsp.mjs';

// Registers are XG bytes. The DSP uses the address and width in fx_params.h.
const flat=()=>Int32Array.of(0,64,12,7,0,64,28,7,0,64,34,7,0,64,46,7,0,64,52,7,0);
const curves=[[0,0,0,0,0], [3,-2,-1,2,3], [-1,2,3,1,-2], [4,1,-3,1,4], [2,-1,-2,1,2]];
const slot=()=>({reg:new Int32Array(128).fill(-1),part:127,type:0,on:false});
export class MuEffects {
  constructor(){
    this.slots=Array.from({length:4},slot);
    this.eq=Array.from({length:17},flat);
    this.enabled=new Set();
    this.variation=new Int32Array(128).fill(-1);
    this.variation.set([5,0],64);
    this.variation.set([64,64,0,0,0,127],86);
    this.wet=new Float32Array(256);
    this.extended=false;
  }
  start(){
    if(this.m)return;
    const m={};init(m); // SINGLE_FILE, synchronous WASM instantiation
    m._setup();this.m=m;
    this.reg=m.HEAP32.subarray(m._regs()/4,m._regs()/4+128);
    this.buf=m.HEAPF32.subarray(m._buffer()/4,m._buffer()/4+256);
  }
  setSlot(i,addr,bytes){
    const s=this.slots[i],old=s.part;
    if(addr<2){
      const type=((addr===0?bytes[0]:s.type>>7)<<7)|(bytes[1-addr]??(s.type&127));
      if(type!==s.type){s.type=type;s.reg.fill(-1);this.m?._clear(i)}
    }
    s.reg.set(bytes,addr);
    if(addr<=12&&addr+bytes.length>12)s.part=s.reg[12];
    if(old!==s.part)this.m?._clear(i);
    s.on=false;
    if(!s.type||s.type===8192)return;
    this.start();this.reg.set(s.reg);
    s.on=!!this.m._configure(i,s.type);
  }
  setVariation(addr,bytes){
    const prior=this.variation.slice(90,92);
    const v=this.variation;
    if(addr<=65&&addr+bytes.length>64){
      v.fill(-1,66,86);v.fill(-1,112,118);this.m?._clear(4);
    }
    v.set(bytes,addr);
    if(prior[0]!==v[90]||prior[1]!==v[91])this.m?._clear(4);
    const msb=v[64],lsb=v[65];
    // Keep the original XG algorithms, including the host's system routing.
    const extra=msb>=0x50 || [0x15,0x16].includes(msb) ||
      (msb===0x45&&lsb>0)||(msb===0x47&&lsb===1)||
      ([0x49,0x4a,0x4b,0x4e].includes(msb)&&lsb>0);
    this.extended=false;
    if(!extra)return;
    this.start();this.reg.set(v);
    this.extended=!!this.m._configure(4,msb*128+lsb,v[90]===1?1:0);
  }
  useVariation(ch,send){
    return this.extended&&(this.variation[90]===1?send>0:this.variation[91]===ch);
  }
  applyVariation(pcm){
    this.buf.set(pcm);this.m._process(4);pcm.set(this.buf);
  }
  returnVariation(buses){
    const v=this.variation;
    if(!this.extended||v[90]!==1)return;
    this.applyVariation(this.wet);
    for(let side=0;side<2;side++){
      const pan=Math.min(1,side?v[87]/64:(127-v[87])/63);
      for(let i=0;i<128;i++){
        const x=-32768*this.wet[2*i+side]*pan,k=side*128+i;
        buses[k]+=x*v[86]/64;
        buses[256+k]+=x*(v[88]/127)**2;
        buses[512+k]+=x*(v[89]/127)**2;
      }
    }
    this.wet.fill(0);
  }
  setEq(ch,addr,bytes){
    const r=this.eq[ch];
    for(const v of bytes){
      if(ch===16){
        if(addr===0&&curves[v]){
          r.set(flat());r[0]=v;
          curves[v].forEach((db,j)=>r[1+4*j]=64+db);
        }else if(addr>0&&addr<21)r[addr]=v;
      }else{
        const dest=({114:1,115:17,118:2,119:18})[addr];
        if(dest)r[dest]=v;
      }
      addr++;
    }
    if([1,5,9,13,17].some(k=>r[k]!==64)){
      this.start();this.enabled.add(ch);this.reg.set(r);this.m._equalize(ch);
    }else if(this.enabled.delete(ch))this.m._clear(5+ch);
  }
  active(ch){return this.enabled.has(ch)||this.slots.some(s=>s.on&&s.part===ch)}
  process(ch,pcm){
    if(ch===16?!this.enabled.has(16):!this.active(ch))return;
    this.buf.set(pcm);
    if(this.enabled.has(ch))this.m._process(5+ch);
    if(ch!==16)for(let i=0;i<4;i++){
      const s=this.slots[i];if(s.on&&s.part===ch)this.m._process(i);
    }
    pcm.set(this.buf);
  }
}
