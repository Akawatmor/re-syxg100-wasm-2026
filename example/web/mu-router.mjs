import {DryParts} from './mu-parts.mjs';
import {MuEffects} from './mu-effects.mjs';
const part=()=>({sends:[127,40,0,0],messages:new Map()});
const sx=(ch,addr,v)=>[240,67,16,76,8,ch,addr,v,247];
const sendIndex={91:1,93:2,94:3};
const partIndex={17:0,18:2,19:1,20:3};
// Only a Part with an active insert or shelf needs its own dry render.
// Reinject before the original system DSP so the other Parts stay untouched.
export class MuRouter {
  constructor(make,buses){this.pool=new DryParts(make);this.buses=buses;this.reset()}
  reset(){
    this.close();this.voiceCount=0;this.parts=Array.from({length:16},part);
    this.fx=new MuEffects();this.global=new Map();this.gain??=1;
  }
  close(){if(this.parts)for(const p of this.parts)p.voice?.close();this.pool.close()}
  remember(map,key,b){
    map.delete(key);map.set(key,Uint8Array.from(b));
    if(map.size>512)map.delete(map.keys().next().value);
  }
  open(ch,p){
    const v=this.pool.create();
    for(const b of this.global.values())v.send(b);
    for(const b of p.messages.values())v.send(b);
    v.send(sx(ch,17,127));
    for(const cc of [91,93,94])v.send([176+ch,cc,0]);
    // These instances only supply dry samples. The main AWM instance
    // owns the real system effects and receives all post-insert sends.
    for(const addr of [0,32,64])v.send([240,67,16,76,2,1,addr,0,0,247]);
    this.voiceCount++;
    p.voice=v;
  }
  route(b){
    if(b[0]===240){
      if(b.at(-1)!==247)return false;
      const xg=b[1]===67&&b[3]===76&&(b[2]&240)===16&&b.length>=9;
      const [area,ch,a]=[b[4],b[5],b[6]];
      if((xg&&area===0&&ch===0&&[126,127].includes(a))||
         (b[1]===126&&b[3]===9)|| (b[1]===65&&b[4]===18&&b[5]===64&&b[7]===127))this.reset();
      if(xg){
        const bytes=b.slice(7,-1);
        if(a+bytes.length>128||bytes.some(v=>v>127))return false;
        if(area===3&&ch<4){this.fx.setSlot(ch,a,bytes);return true}
        if(area===2&&ch===64){this.fx.setEq(16,a,bytes);return true}
        if(area===2&&ch===1&&a>=64){
          this.fx.setVariation(a,bytes);
          // Disable native Variation while the additional algorithm owns it.
          if(this.fx.extended)return [240,67,16,76,2,1,64,0,0,247];
        }
        if(area===2)return false;
        if(area===8&&ch<16){
          const p=this.parts[ch];
          if(a+bytes.length>114&&a<=119)this.fx.setEq(ch,a,bytes);
          for(let j=0;j<bytes.length;j++){
            const addr=a+j,v=bytes[j],idx=partIndex[addr];
            if(idx!==undefined){p.sends[idx]=v;continue}
            if([114,115,118,119].includes(addr))continue;
            const msg=sx(ch,addr,v);
            this.remember(p.messages,'x'+addr,msg);p.voice?.send(msg);
          }
          return a>=114&&a+bytes.length<=120;
        }
      }
      if(xg||b[1]===126||b[1]===127||b[3]===73){
        this.remember(this.global,Array.from(b.slice(1,7)).join(),b);
        for(const p of this.parts)p.voice?.send(b);
      }
      return false;
    }
    const op=b[0]&240,ch=b[0]&15,p=this.parts[ch];
    if(op===144&&b[2]){
      if(!p.voice&&(this.fx.active(ch)||this.fx.useVariation(ch,p.sends[3])))this.open(ch,p);
      if(p.voice){p.voice.send(b);return true}
    }else if(op===128||op===144||op===160)p.voice?.send(b);
    else if(op<240){
      if(op===176&&sendIndex[b[1]])p.sends[sendIndex[b[1]]]=b[2];
      else{
        if(op!==176||b[1]<120)this.remember(p.messages,op===176?'c'+b[1]:op,b);
        p.voice?.send(b);
      }
    }
    return false;
  }
  // With a shared PCM bank, switching Parts copies a full writable heap.
  // Render consecutive dry quanta while that Part is resident. Effects and
  // sends still run in the original per-quantum, ascending-channel order.
  plan(events,next,pos,count){
    const span=this.span??=new Uint8Array(16);
    span.fill(count);
    for(let i=next;i<events.length&&events[i].frame<pos+128*count;i++){
      const {frame,bytes}=events[i],blocks=Math.floor((frame-pos)/128);
      // SG phonemes are not forwarded to dry AWM instances.
      if(bytes[0]===240&&bytes[1]===67&&bytes[3]===93)continue;
      if(bytes[0]>=240){
        for(let j=0;j<16;j++)span[j]=Math.min(span[j],blocks);
        break;
      }
      const ch=bytes[0]&15;
      span[ch]=Math.min(span[ch],blocks);
    }
  }
  dry(p,ch){
    if(p.left){
      p.left--;
      return p.cache[p.index++];
    }
    const count=this.span?.[ch]||1;
    if(count===1)return p.voice.block();
    p.cache??=Array.from({length:16},()=>new Float32Array(256));
    for(let j=0;j<count;j++)p.cache[j].set(p.voice.block());
    p.index=1;p.left=count-1;
    return p.cache[0];
  }
  mix(){
    for(let ch=0;ch<16;ch++){
      const p=this.parts[ch];if(!p.voice)continue;
      const pcm=this.dry(p,ch);
      this.fx.process(ch,pcm);
      if(this.fx.useVariation(ch,p.sends[3])){
        if(this.fx.variation[90]===0)this.fx.applyVariation(pcm);
        else{
          const level=this.gain*(p.sends[3]/127)**2;
          for(let i=0;i<256;i++)this.fx.wet[i]+=pcm[i]*level;
        }
      }
      // The XG dry bus is inverted and expressed in signed 16-bit units.
      for(let bus=0;bus<4;bus++){
        if(!p.sends[bus]||(bus===3&&this.fx.extended))continue;
        const scale=-32768*this.gain*(p.sends[bus]/127)**2;
        for(let i=0;i<128;i++){
          this.buses[256*bus+i]+=pcm[2*i]*scale;
          this.buses[256*bus+128+i]+=pcm[2*i+1]*scale;
        }
      }
    }
    this.fx.returnVariation(this.buses);
    this.span?.fill(1);
  }
}
