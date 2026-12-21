import {AWM2} from './awm.mjs';
const packed=b=>b[0]|b[1]<<8|b[2]<<16;
const hex=s=>Uint8Array.from(s.match(/../g),v=>parseInt(v,16));
class Voice {
  constructor({pvl,init,bank},ch,assigned){
    this.scratch=new Int16Array(1024);this.pending=[];this.ch=ch;this.native=assigned?2:ch;
    const a=this.a=new WebAssembly.Instance(pvl).exports;
    const e=this.e=a.__heap_base.value,ip=e+a.pvl_engine_size(),bp=ip+init.byteLength;
    this.audio=bp+bank.byteLength;this.msg=this.audio+32768;
    this.mem=new Uint8Array(a.memory.buffer);
    this.mem.set(new Uint8Array(init),ip);this.mem.set(new Uint8Array(bank),bp);
    this.samples=new Int16Array(a.memory.buffer,this.audio,16384);
    this.check(a.pvl_init(e,ip,init.byteLength,bp,bank.byteLength));
  }
  check(ok){if(ok!==1)throw Error('PVL fault '+this.a.pvl_fault(this.e));}
  send(b){
    if(b[0]===240){
      if(b[1]===67&&b[3]===76&&b.length>=9){
        if(b[4]===8||b[4]===9){if(b[5]!==this.ch)return;b=Uint8Array.from(b);b[5]=this.native;}
        if(b[4]===112&&!b[5]){if(b[7]!==this.ch)return;b=Uint8Array.from(b);b[6]=0;b[7]=this.native;}
      }
      this.mem.set(b,this.msg);this.check(this.a.pvl_sysex(this.e,this.msg,b.length));
    }else this.check(this.a.pvl_midi(this.e,(packed(b)&~15)|this.native));
  }
  activeVoices(){
    // PvlDspMonitor.voice.active follows the 11-byte name and illustration.
    let active=0;
    for(let i=0;i<8&&this.a.pvl_snapshot(this.e,i,this.msg);i++)active+=this.mem[this.msg+12];
    return active;
  }
  prepare(setup,note){
    const replay=()=>{for(const b of setup)if(b[0]===240||(b[0]&15)===this.ch)this.send(b);};
    const key=note[1]===127?126:note[1]+1;
    replay();this.send([144,key,note[2]]);this.check(this.a.pvl_prepare(this.e));this.send([144,key,0]);
    replay();this.send([144,key,note[2]]);this.check(this.a.pvl_audio(this.e,this.audio,512));this.send([144,key,0]);
    this.ready=true;
  }
  render(){
    if(!this.ready){this.check(this.a.pvl_prepare(this.e));this.ready=true;}
    let pos=0;
    const until=end=>{
      const size=end-pos;if(!size)return;
      this.check(this.a.pvl_audio(this.e,this.audio,size));
      for(let k=0;k<4;k++)this.scratch.set(this.samples.subarray(k*4096,k*4096+2*size),k*256+pos*2);
      pos=end;
    };
    while(this.pending.length&&this.pending[0].at<=128){
      const {at,b}=this.pending.shift();until(at);this.send(b);
    }
    for(const item of this.pending)item.at-=128;
    until(128);return this.scratch;
  }
}
export class MidiEngine {
  constructor(assets){
    this.levels={SG:1,PVL:1};this.previous=this.levels;this.assets=assets;this.awm=new AWM2(assets.xg,assets.data);
    this.sg=new WebAssembly.Instance(assets.sg).exports;
    const {a,p}=this.awm;
    this.buses=new Float32Array(a.memory.buffer,a.awm_buses(p),1024);
    this.position=0;this.basic=false;this.mode='xg';this.clear();
  }
  clear(){
    this.held=new Set();
    if(this.s)this.sg.sg_free(this.s);
    this.sgEvents=[];this.sgHistory=[];this.setupStart=this.position;this.gain=1;this.setup=[];this.assigned=new Set();this.s=0;this.mask=0;this.voices=new Map();
    this.msb=new Uint8Array(16);this.lsb=new Uint8Array(16);
  }
  reset(mode='xg',map='native'){
    const {resets,maps}=this.assets.config;
    if(!Array.isArray(resets[mode])||!maps[map])throw Error('Unknown reset or voice map');
    for(const m of resets[mode])this.send(hex(m));
    this.send(hex(maps[map]));
  }
  send(b,delta=0){
    if(b[0]===240){
      const key=Array.from(b,v=>v.toString(16).padStart(2,'0')).join('');
      const reset=Object.entries(this.assets.config.resets).find(([mode,seq])=>mode!=='mt32'&&seq[0]===key);
      if(reset){
        this.clear();this.mode=reset[0];
      }
      let level;
      if(b.length===8&&b[1]===127&&b[3]===4&&b[4]===1)level=(b[5]|b[6]<<7)/16383;
      if(b[1]===67&&b[3]===76&&!b[4]&&!b[5]&&b[6]<=4&&11-b[6]<b.length-1)level=b[11-b[6]]/127;
      if(level!==undefined)this.gain=Math.fround(Math.fround(level)**2);
      if(b.length===9&&b[1]===67&&(b[2]&240)===16&&b[3]===73&&!b[4]&&!b[5]&&b[6]===18&&b[7]<=1)this.basic=b[7]===0;
      if(b[1]===67&&b[3]===76&&b[4]===112&&!b[5]&&b[6]<8&&b[7]<16)this.assigned.add(b[7]);
      if(b[1]===67&&b[3]===93&&!this.s){
        this.s=this.sg.sg_create(44100);
        let cursor=this.setupStart;
        for(const item of this.sgHistory){
          this.delaySg(item.time-cursor);this.sendSg(item.b);cursor=item.time;
        }
        this.delaySg(this.position+delta-cursor);this.sgHistory.length=0;
      }
      this.setup.push(Uint8Array.from(b));
      this.queueSg(b,delta);
      for(const v of this.voices.values())v.send(b);
      this.sendAwm(b);return;
    }
    const ch=b[0]&15,op=b[0]&240,cc=op===176;
    if(this.profile){
      const note=ch*128+b[1];
      if(op===144&&b[2])this.held.add(note);
      if(op===128||(op===144&&!b[2]))this.held.delete(note);
      if(cc&&(b[1]===120||b[1]===123))for(const k of this.held)if(k>>7===ch)this.held.delete(k);
      this.profile.peakHeldNotes=Math.max(this.profile.peakHeldNotes||0,this.held.size);
    }
    const release=op===128||(op===144&&!b[2])||(cc&&(b[1]===120||b[1]===123||(b[1]===64&&b[2]<64)));
    if(cc&&b[1]===0)this.msb[ch]=b[2];
    if(cc&&b[1]===32)this.lsb[ch]=b[2];
    const sg=this.mask&(1<<ch),vl=!sg&&[33,81,97].includes(this.msb[ch]);
    this.queueSg(b,delta);
    if((cc&&(b[1]===0||b[1]===32))||(vl&&op!==144&&op!==128&&!this.voices.has(ch)))this.setup.push(Uint8Array.from(b));
    if(vl&&op===144&&b[2]&&!this.voices.has(ch)&&(!this.assigned.size||this.assigned.has(ch))){
      const v=new Voice(this.assets,ch,this.assigned.size>0);this.voices.set(ch,v);
      v.prepare(this.setup,b);
    }
    if(vl||release)this.voices.get(ch)?.pending.push({at:128+delta,b:Uint8Array.from(b)});
    if((!vl&&!sg)||release||(cc&&(b[1]===0||b[1]===32))){
      this.sendAwm(b);
    }
  }
  sendAwm(b){
this.awm.send(b);
  }
  delaySg(frames){
    while(frames>0){
      const n=Math.min(2048,frames);this.awm.check(this.sg.sg_audio(this.s,n));frames-=n;
    }
  }
  sendSg(b){
    if(b[0]===240){
      new Uint8Array(this.sg.memory.buffer,this.sg.sg_message(this.s),65536).set(b);
      this.awm.check(this.sg.sg_sysex(this.s,b.length));this.mask=this.sg.sg_route_mask(this.s);
    }else this.awm.check(this.sg.sg_midi(this.s,packed(b)));
  }
  queueSg(bytes,delta){
    const b=Uint8Array.from(bytes);
    if(this.s)this.sgEvents.push({b,delta});
    else if((b[0]&240)!==128&&(b[0]&240)!==144&&this.sgHistory.length<4096)
      this.sgHistory.push({time:this.position+delta,b});
  }
  setLevels({AWM2,SG,PVL},initial=false){
    if(![AWM2,SG,PVL].every(x=>Number.isFinite(x)&&x>=0&&x<=2))return;
    this.awm.a.awm_set_gain(this.awm.p,AWM2);
    this.levels={SG,PVL};
    if(initial)this.previous=this.levels;
  }
  renderSg(){
    let pos=0;
    const until=end=>{
      const n=end-pos;if(!n)return;
      this.awm.check(this.sg.sg_audio(this.s,n));
      this.mix(new Int16Array(this.sg.memory.buffer,this.sg.sg_output(this.s),8*n),2*n,1,pos,n,'SG');
      pos=end;
    };
    for(const item of this.sgEvents){until(item.delta);this.sendSg(item.b);}
    until(128);this.sgEvents.length=0;
  }
  mix(src,stride,gain=1,offset=0,n=128,part='PVL'){
    const start=this.previous[part],end=this.levels[part];
    if(start===0&&end===0)return;
    for(let plane=0;plane<4;plane++)for(let i=0;i<n;i++){
      const j=plane*stride+i*2,k=plane*256+i+offset;
      const level=gain*(start+(end-start)*((i+offset+1)/128));
      this.buses[k]+=src[j]*3.5*level;this.buses[k+128]+=src[j+1]*3.5*level;
    }
  }
  block(){
    const stats=this.profile;
    let t=stats?performance.now():0;
    if(this.s)this.renderSg();
    else if(stats)stats.sgSkipped=(stats.sgSkipped||0)+1;
    if(stats&&!this.voices.size)stats.pvlSkipped=(stats.pvlSkipped||0)+1;
    if(stats){stats.sg+=performance.now()-t;t=performance.now();}
    this.position+=128;
    let sounding=0,active=0;
    for(const v of this.voices.values()){
      const plane=v.render();
      if(stats)active+=v.activeVoices();
      let i=0;while(i<plane.length&&plane[i]===0)i++;
      if(i<plane.length){this.mix(plane,256,this.gain);sounding++;}
    }
    if(stats)stats.peakActivePvl=Math.max(stats.peakActivePvl||0,active);
    if(stats)stats.peakSoundingPvl=Math.max(stats.peakSoundingPvl||0,sounding);
    if(stats){stats.pvl+=performance.now()-t;stats.peakPvl=Math.max(stats.peakPvl||0,this.voices.size);t=performance.now();}
    this.previous=this.levels;
    const out=this.awm.block();
    if(stats)stats.awm+=performance.now()-t;
    return out;
  }
  close(){this.clear();this.awm.close();}
}





