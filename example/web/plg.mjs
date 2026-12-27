import {pluginData,nativeEdit,PluginEffects} from './plg-effects.mjs';
// One independent firmware/scene state per selected MIDI channel.
import {anPreset,findVoice} from './an-xg.mjs';
const types={35:'DX',67:'DX',83:'DX',99:'DX',36:'AN',84:'AN',100:'AN'};
// Yamaha plug-in common voice bulk (4C 10 00) targets the board part.
// XG multipart parameters 01/02/03 also select MSB, LSB and program.
function selection(b){
  if(b[0]!==240||b[1]!==67||b.at(-1)!==247)return;
  if(b.length===46&&b[2]<16&&b[3]===100&&b[4]===0&&b[5]===35&&
     b[6]===76&&b[7]===16&&b[8]===0&&types[b[9]])
    return [[176,0,b[9]],[176,32,b[10]],[192,b[11]]];
  if(b.length===9&&b[3]===76&&b[4]===8&&b[5]<16){
    const ch=b[5],v=b[7];
    if(b[6]===1)return [[176+ch,0,v]];
    if(b[6]===2)return [[176+ch,32,v]];
    if(b[6]===3)return [[192+ch,v]];
  }
}
const assign=b=>b.length===9&&b[0]===240&&b[1]===67&&b[3]===76&&b[4]===112&&[2,3].includes(b[5])&&b[6]===0;
const model=b=>b[5]===2?'DX':'AN';
const bank=k=>k==='DX'?35:36;
export async function preparePlg(engine,events,parts={},files={},root=new URL('./',import.meta.url)){
  const requested=new Set(),forced=new Map();
  for(const kind of ['AN','DX']){
    const ch=Number(parts[kind])-1;
    if(Number.isInteger(ch)&&ch>=0&&ch<16){
      if(forced.has(ch))throw Error('Choose separate MIDI channels for AN and DX');
      forced.set(ch,kind);requested.add(kind);
    }
  }
  for(const {bytes:b} of events){
    if(engine.vocal&&b[0]<240&&(b[0]&15)===0)continue;
    if(!forced.has(b[0]&15)&&(b[0]&240)===176&&b[1]===0&&types[b[2]])requested.add(types[b[2]]);
    const first=selection(b)?.[0];
    if(engine.vocal&&((first&&(first[0]&15)===0)||(assign(b)&&b[7]===0)))continue;
    if(first?.[1]===0&&(first[0]&240)===176&&types[first[2]]&&!forced.has(first[0]&15))requested.add(types[first[2]]);
    if(assign(b)&&b[7]<16&&!forced.has(b[7]))requested.add(model(b));
  }
  if(!requested.size)return [];
  const roms={};
  const [{default:init}]=await Promise.all([import(new URL('plg-core.mjs',root).href),...[...requested].map(async k=>{
    let res=files[k];
    if(k==='AN'&&!res&&['127.0.0.1','localhost','[::1]'].includes(root.hostname)){
      const local=await fetch(new URL('an-private.dat',root),{cache:'no-store',redirect:'error'});
      if(local.ok)res=local;
    }
    if(!res)throw Error('Select the local '+k+' ROM'+(k==='AN'?' or verified AN bank':'')+' before playback');
    const bytes=new Uint8Array(await res.arrayBuffer());
    const bank=k==='AN'&&bytes.length===21520;
    if(!bank&&bytes.length!==1048576)throw Error('Invalid '+k+' ROM or bank size');
    if(!globalThis.crypto?.subtle)throw Error('PLG verification requires localhost or HTTPS');
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    const expected=bank?'4cb83a2f54f6f1eae85a781e4a6b9b03ae1f1653d0bf25e664fd323cf4ffb6fb':
      k==='DX'?'bb09836a2dc13f1fecb0bf5c64c26f5cd86da98967c1d5278417d157043a73dd':'6796ec4244c24957f931106b95f3746e439e52955a15db61bc0da76fe7231d38';
    if(hash!==expected)throw Error('Unknown '+k+(bank?' bank':' ROM'));
    roms[k]=bytes;
  })]);
  const m=await init();
  engine.plg=new Rack(m,roms,forced,parts.voices||{});
  engine.plg.vocal=!!engine.vocal;
  engine.plg.awmFallback=(ch,pc)=>{
    for(const msg of [[176+ch,0,0],[176+ch,32,0],[192+ch,pc]])engine.sendAwm(msg);
  };
  return [...requested];
}
// Host Part controls. The external card firmware leaves CC7/10/11 to its host.
const partDefaults=()=>({volume:100,expression:127,pan:64,dry:127,sends:[40/127,0,0]});
function hostControl(m,b){
  if(b[0]!==176)return false;
  const v=b[2];
  switch(b[1]){
    case 7:m.volume=v;break;
    case 10:m.pan=v;break;
    case 11:m.expression=v;break;
    case 91:m.sends[0]=v/127;break;
    case 93:m.sends[1]=v/127;break;
    case 94:m.sends[2]=v/127;break;
    case 121:m.expression=127;return false; // still deliver pedal and bend reset
    default:return false;
  }
  return true;
}
// Host trim follows the card DSP. Balance attenuates one side of each
// stereo bus without overriding CC10 or changing the other MIDI Parts.
export function cardTrim(levels,key,side){
  const v=levels.cards?.[key];
  if(!v)return 1;
  if(v.mute)return 0;
  if(!Number.isFinite(v.level)||!Number.isFinite(v.balance))return 1;
  const balance=Math.min(1,Math.max(-1,v.balance/100));
  return Math.max(0,Math.min(2,v.level/100))*(1-Math.max(0,side?-balance:balance));
}
class Rack{
  constructor(m,roms,forced,choices){
    this.choices=choices;this.dry=new Uint8Array(16).fill(127);
    this.programs=new Map();
    this.bulk=new Map();
    this.element=null;
    this.m=m;this.roms=roms;this.forced=forced;this.cards=new Map();this.routes=new Map(forced);
    this.input=m._malloc(1048576);this.out=m._malloc(4096);this.assignments=new Map();
    this.msb=new Uint8Array(16);this.lsb=new Uint8Array(16);
    this.history=Array.from({length:16},()=>new Map());
  }
  card(ch,k,at){
    const id=k+ch;
    if(!this.cards.has(id)){
      const m=this.m;
      m.HEAPU8.set(this.roms[k],this.input);
      const ptr=m._plg_open(+(k==='DX'),this.input,this.roms[k].length);
      if(!ptr)throw Error(k+' firmware initialization failed');
      const card={ptr,k,ch,queue:[],part:partDefaults()};card.part.dry=this.dry[ch];this.cards.set(id,card);
      for(const b of this.history[ch].values())card.queue.push({at,b});
    }
    return this.cards.get(id);
  }
  snapshot(){return [...this.programs.values()]}
  switch(ch,k,at){
    const old=this.routes.get(ch);
    if(old===k)return;
    if(this.element?.card.ch===ch)this.element=null;
    this.programs.delete(ch);
    if(old)this.cards.get(old+ch)?.queue.push({at,b:[176,120,0]});
    if(k)this.routes.set(ch,k);else this.routes.delete(ch);
  }
  // Modular hosts load a sequence of common / FX / board blocks. Do not
  // affect another card, or an earlier sample in the same render quantum.
  modular(packet,at){
    const {device,block,data,address,value}=packet;
    if(block===undefined){
      const msg=nativeEdit(device,address,value);
      if(!msg||this.element?.device!==device)return;
      const card=this.element.card;
      card.offsets??=Array(13).fill(64);
      card.offsets[address]=value;
      card.queue.push({at,b:msg});
      return;
    }
    if(block===112){
      this.element=null;
      this.bulk.set(device,{[block]:data});
      return;
    }
    const blocks=this.bulk.get(device);
    if(!blocks)return;
    blocks[block]=data;
    if(block===16){
      this.element=null;
      const ch=[...this.forced].find(([,kind])=>kind==='DX')?.[0]??0;
      if((this.vocal&&ch===0)||!this.roms.DX||types[data[0]]!=='DX'||this.forced.get(ch)==='AN')return;
      this.switch(ch,'DX',at);
      const card=this.card(ch,'DX',at);
      // Loading a complete host voice starts a new pedal state. Without
      // this, a preceding CC64 can keep subsequent voices latched until EOF.
      const pedal=this.history[ch].get(64);
      if(pedal?.[2]>=64){
        card.queue.push({at,b:[176,64,0]});
        this.history[ch].delete(64);
      }
      // A pinned preview may override the board patch, but the host's
      // EQ, sends and automation still belong to this part.
      const pin=this.forced.has(ch)&&this.choices.DX;
      const [msb,lsb,pc]=pin?[pin.msb,pin.lsb,pin.pc]:data;
      const voice=findVoice(msb,lsb,pc);
      if(!voice||voice.kind!=='DX')return;
      this.msb[ch]=msb;this.lsb[ch]=lsb;
      card.initialized=true;card.silent=false;
      this.programs.set(ch,{...voice,ch});
      for(const msg of [[176,0,msb],[176,32,lsb],[192,pc]])card.queue.push({at,b:msg});
      this.element={device,card};
      if(blocks[0])card.queue.push({at,scene:{...blocks}});
    }else if(block===32&&this.element?.device===device){
      // Restore edits carried across a program change, with one neutral
      // packet only for each parameter that was actually modified.
      const card=this.element.card;
      for(let i=0;i<13;i++){
        if((card.offsets?.[i]??64)!==data[i])card.queue.push({at,b:nativeEdit(device,i,data[i])});
      }
      card.offsets=Array.from(data.slice(0,13));
      this.bulk.delete(device);
    }
  }
  sysex(b,at,reset){
    const packet=pluginData(b);
    if(packet){
      this.modular(packet,at);
      if(packet.block!==16||this.element)return;
    }
    const messages=selection(b);
    if(b.length===9&&b[0]===240&&b[1]===67&&b[3]===76&&b[4]===8&&b[5]<16&&b[8]===247){
      const cc=({11:7,14:10,18:93,19:91,20:94,26:73,27:75,28:72})[b[6]];
      if(cc!==undefined)this.send([176+b[5],cc,b[7]],at);
      if(b[6]===17){
        const ch=b[5],dry={at,dry:b[7]};
        this.dry[ch]=b[7];
        if(this.routes.get(ch)==='DX')this.card(ch,'DX',at).queue.push(dry);
      }
    }
    if(reset){
      this.bulk.clear();this.element=null;
      this.dry.fill(127);this.programs.clear();this.msb.fill(0);this.lsb.fill(0);
      this.routes=new Map(this.forced);this.assignments.clear();
      for(const history of this.history)history.clear();
      for(const c of this.cards.values()){c.initialized=false;c.silent=false;c.offsets=null;c.queue.push({at,reset:true});}
    }else if(messages){
      for(const msg of messages)this.send(msg,at);
    }else if(assign(b)){
      const k=model(b),old=this.assignments.get(k);
      if(old!==undefined&&!this.forced.has(old)&&this.routes.get(old)===k)this.switch(old,null,at);
      this.assignments.delete(k);
      if(!(this.vocal&&b[7]===0)&&b[7]<16&&this.roms[k]&&!this.forced.has(b[7])){
        this.assignments.set(k,b[7]);this.switch(b[7],k,at);
      }
    }else if(b[1]===67&&[0x5c,0x62,0x43,0x4e,0x4f].includes(b[3])){
      for(const [ch,k] of this.routes)if((k==='AN')===(b[3]===0x5c))this.card(ch,k,at).queue.push({at,b});
    }
  }
  send(b,at){
    const ch=b[0]&15,op=b[0]&240,cc=op===176;
    if(this.vocal&&ch===0)return true;
    const fixed=this.forced.get(ch);
    if(cc&&b[1]===32)this.lsb[ch]=b[2];
    if(cc&&b[1]===0&&!fixed){
      this.msb[ch]=b[2];
      const k=types[b[2]]||[...this.assignments].find(([,part])=>part===ch)?.[0];
      this.switch(ch,k&&this.roms[k]?k:null,at);
    }
    const k=this.routes.get(ch);
    const msg=[op,b[1],b[2]||0];
    if(cc&&![0,32,120,123].includes(b[1])){
      if(b[1]===121)this.history[ch].clear();else this.history[ch].set(b[1],msg);
    }
    if(!k)return false;
    if(fixed&&cc&&(b[1]===0||b[1]===32))return true;
    const card=this.card(ch,k,at);
    const choice=fixed&&this.choices[k];
    if(choice){
      const v=findVoice(choice.msb,choice.lsb,choice.pc);
      if(v?.kind!==k)throw Error('Invalid '+k+' voice selection');
      if(!card.initialized){
        for(const value of [[176,0,v.msb],[176,32,v.lsb],[192,v.pc]])card.queue.push({at,b:value});
        this.programs.set(ch,{...v,ch});card.initialized=true;
      }
      if(op===192)return true;
    }
    if(!choice&&(op===192||(!this.programs.has(ch)&&op===144&&b[2]))){
      const msb=fixed||types[this.msb[ch]]!==k?bank(k):this.msb[ch];
      const lsb=fixed||types[this.msb[ch]]!==k?+(k==='DX'):this.lsb[ch];
      const v=findVoice(msb,lsb,op===192?b[1]:0);
      if(v)this.programs.set(ch,{...v,ch});else this.programs.delete(ch);
    }
    if(card.silent&&op===144&&b[2])return true;
    if(op===192)card.silent=false;
    if(!card.initialized){
      card.initialized=true;
      // Preserve SCI byte timing for songs that already provide a bank.
      if(fixed||!cc||b[1]!==0){
        for(const setup of [[176,0,bank(k)],[176,32,k==='DX'?1:0]])card.queue.push({at,b:setup});
        if(op!==192)card.queue.push({at,b:[192,0,0]});
      }
    }
    if(!fixed&&k==='AN'&&[84,100].includes(this.msb[ch])){
      if(cc&&(b[1]===0||b[1]===32))return true;
      if(op===192){
        const index=anPreset(this.msb[ch],this.lsb[ch],b[1]);
        if(index===undefined){
          card.silent=true;
          card.queue.push({at,b:[176,120,0]});
          if(this.msb[ch]===100){
            this.switch(ch,null,at);
            this.awmFallback(ch,b[1]);
          }
          return true;
        }
        for(const value of [[176,0,36],[176,32,index>>7],[192,index&127]])card.queue.push({at,b:value});
        return true;
      }
    }
    card.queue.push({at,b:msg});return true;
  }
  render(e){
    const m=this.m;
    for(const c of this.cards.values()){
      let pos=0;
      const until=end=>{
        if(end<=pos)return;
        m._plg_render(c.ptr,this.out+pos*32,end-pos);
        // Board dry output enters the host XG effects before the AWM mixer.
        // Split at the MIDI timestamp so a later CC cannot change earlier samples.
        if(c.fx){
          // Modular voices use host insertion followed by two parallel system
          // sends. Do not send the same dry signal through XG a second time.
          const a=m.HEAPF32,base=this.out/4;
          c.fx.render(a,base+pos*8,base+end*8,c.part);
        }else if(c.k==='DX'){
          const a=m.HEAPF32,base=this.out/4;
          const {volume,expression,pan,dry,sends}=c.part;
          const gain=(volume*expression/(100*127))**2;
          const left=gain*Math.min(1,(127-pan)/63),right=gain*Math.min(1,pan/64);
          for(let i=base+pos*8;i<base+end*8;i+=8){
            const l=a[i]*left,r=a[i+1]*right;
            a[i]=l*dry/127;a[i+1]=r*dry/127;
            for(let j=0;j<3;j++){
              a[i+2+j*2]+=l*sends[j];a[i+3+j*2]+=r*sends[j];
            }
          }
        }
        pos=end;
      };
      for(const event of c.queue){
        until(event.at);
        if(event.reset){m._plg_reset(c.ptr);c.part=partDefaults();c.fx=null;}
        else if(event.scene){
          c.fx=new PluginEffects(event.scene);
          c.part.pan=event.scene[112][33];
          c.part.sends[0]=event.scene[0][11]/127;
          c.part.sends[1]=event.scene[0][12]/127;
        }
        else if(event.dry!==undefined)c.part.dry=event.dry;
        else if(c.k==='DX'&&hostControl(c.part,event.b))continue;
        else{m.HEAPU8.set(event.b,this.input);m._plg_send(c.ptr,this.input,event.b.length);}
      }
      c.queue.length=0;until(128);
      const a=m.HEAPF32,base=this.out/4;
      const dest=e.generators?.bus(c.k)??e.buses;
      const start=e.previous[c.k],end=e.levels[c.k],key=c.k+c.ch;
      const l0=cardTrim(e.previous,key,0),l1=cardTrim(e.levels,key,0);
      const r0=cardTrim(e.previous,key,1),r1=cardTrim(e.levels,key,1);
      let peak=0;
      for(let i=0;i<128;i++){
        const gain=(start+(end-start)*(i+1)/128)*e.gain*32768;
        const t=(i+1)/128,left=l0+(l1-l0)*t,right=r0+(r1-r0)*t;
        for(let j=0;j<8;j++){
          const x=a[base+8*i+j]*(j&1?right:left);
          if(j<2)peak=Math.max(peak,Math.abs(x));
          dest[j*128+i]+=x*gain;
        }
      }
      if(e.profile)e.profile[c.k+'Peak']=Math.max(e.profile[c.k+'Peak']||0,peak);
    }
  }
  close(){
    for(const c of this.cards.values())this.m._plg_drop(c.ptr);
    this.cards.clear();this.m._free(this.input);this.m._free(this.out);
  }
}

