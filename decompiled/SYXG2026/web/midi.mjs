import {GeneratorMix} from './limiter.mjs';
import {AWM2} from './awm.mjs';
const packed=b=>b[0]|b[1]<<8|b[2]<<16;
const hex=s=>Uint8Array.from(s.match(/../g),v=>parseInt(v,16));
export class Voice {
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
  activeVoices(parts){
    // PvlDspMonitor ABI in pvl_patch.h. The scratch message is reused by SysEx.
    let active=0;
    const m=this.mem.subarray(this.msg,this.msg+1395);
    const view=new DataView(m.buffer,m.byteOffset,m.length);
    const ascii=(offset,n)=>String.fromCharCode(...m.subarray(offset,offset+n)).split('\0')[0].trim();
    for(let i=0;i<8&&this.a.pvl_snapshot(this.e,i,this.msg);i++){
      if(!m[12])continue;
      active++;
      if(!parts)continue;
      const wave=new Int16Array(64);
      let peak=0,source=0;
      for(let j=0;j<1024;j++){
        if(Math.abs(this.scratch[j])>peak){
          peak=Math.abs(this.scratch[j]);source=(j&~255)+(j&1);
        }
      }
      for(let j=0;j<64;j++)wave[j]=this.scratch[source+4*j];
      parts.push({ch:this.ch,slot:i,model:ascii(0,10),type:m[11],note:m[15],
        velocity:m[1372],breath:m[1373],mod:m[1374],pressure:m[1375],
        bend:view.getUint16(1380,true),msb:m[1382],lsb:m[1383],program:m[1384],patch:ascii(1385,8),
        body:view.getFloat32(32,true),output:view.getFloat32(40,true),
        peak,wave});
    }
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
    this.levels={SG:1,PVL:1,AWM2:1,AN:1,DX:1,AP:1,EV:1};this.previous=this.levels;this.assets=assets;this.awm=new AWM2(assets.xg,assets.data);
    this.sg=new WebAssembly.Instance(assets.sg).exports;
    const {a,p}=this.awm;
    this.generators=new GeneratorMix();
    this.buses=new Float32Array(a.memory.buffer,a.awm_buses(p),1024);
    this.monitorAt=0;this.position=0;this.basic=false;this.mode='xg';this.clear();
  }
  clear(){
    this.pool?.reset();
    this.held=new Set();
    if(this.s)this.sg.sg_free(this.s);
    this.singerKey=null;this.singerPcm=new Int16Array(1024);this.sgWrite=0;this.sgPower=0;this.sgPeak=0;this.sgCount=0;this.sgEvents=[];this.sgHistory=[];this.setupStart=this.position;this.gain=1;this.setup=[];this.assigned=new Set();this.s=0;this.mask=0;this.voices=new Map();
    this.msb=new Uint8Array(16);this.lsb=new Uint8Array(16);
  }
  reset(mode='xg',map='native'){
    const {resets,maps}=this.assets.config;
    if(!Array.isArray(resets[mode])||!maps[map])throw Error('Unknown reset or voice map');
    for(const m of resets[mode])this.send(hex(m));
    this.send(hex(maps[map]));
  }
  send(b,delta=0){
    if(this.vocal?.route(b,delta))return;
    if(b[0]===240){
      const key=Array.from(b,v=>v.toString(16).padStart(2,'0')).join('');
      const reset=Object.entries(this.assets.config.resets).find(([mode,seq])=>mode!=='mt32'&&seq[0]===key);
      this.plg?.sysex(b,delta,reset);
      if(reset){
        this.vocal?.queue.push({at:delta,kind:'reset'});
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
        this.sg.sg_meter_enable?.(this.s,1);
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
    if(this.plg?.send(b,delta)){
      if(release){this.sendAwm(b);this.voices.get(ch)?.pending.push({at:128+delta,b:Uint8Array.from(b)});}
      return;
    }
    const sg=this.mask&(1<<ch),vl=!sg&&[33,81,97].includes(this.msb[ch]);
    this.queueSg(b,delta);
    if((cc&&(b[1]===0||b[1]===32))||(vl&&op!==144&&op!==128&&!this.voices.has(ch)))this.setup.push(Uint8Array.from(b));
    if(vl&&op===144&&b[2]&&!this.voices.has(ch)&&(!this.assigned.size||this.assigned.has(ch))){
      const v=this.pool?this.pool.create(ch,this.assigned.size>0):new Voice(this.assets,ch,this.assigned.size>0);this.voices.set(ch,v);
      v.prepare(this.setup,b);
    }
    if(vl||release)this.voices.get(ch)?.pending.push({at:128+delta,b:Uint8Array.from(b)});
    if((!vl&&!sg)||release||(cc&&(b[1]===0||b[1]===32))){
      this.sendAwm(b);
    }
  }
  sendAwm(b){
    if(this.pool)this.pool.messages.push(b);else this.awm.send(b);
  }
  delaySg(frames){
    while(frames>0){
      const n=Math.min(2048,frames);this.awm.check(this.sg.sg_audio(this.s,n));frames-=n;
    }
  }
  sendSg(b){
    const ch=b[0]&15,op=b[0]&240;
    if(this.mask&(1<<ch)){
      if(op===144&&b[2])this.singerKey={ch,note:b[1],velocity:b[2]};
      if(this.singerKey?.ch===ch&&(((op===128||op===144&&!b[2])&&this.singerKey.note===b[1])||
         (op===176&&[120,123].includes(b[1]))))this.singerKey=null;
    }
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
  setLevels({AWM2,SG,PVL,AN=1,DX=1,AP=1,EV=1,cards={}},initial=false){
    if(![AWM2,SG,PVL,AN,DX,AP,EV].every(x=>Number.isFinite(x)&&x>=0&&x<=2))return;
    if(!this.pool)this.awm.setGain(AWM2);
    this.levels={SG,PVL,AWM2,AN,DX,AP,EV,cards};
    if(initial)this.previous=this.levels;
  }
  singerSnapshot(){
    if(!this.s||!this.mask)return null;
    const a=this.sg;
    const name=String.fromCharCode(...new Uint8Array(a.memory.buffer,a.sg_program_name(this.s),8)).replace(/\0.*$/,'').trim();
    const wave=new Int16Array(1024);
    wave.set(this.singerPcm.subarray(this.sgWrite));
    wave.set(this.singerPcm.subarray(0,this.sgWrite),1024-this.sgWrite);
    const ch=this.singerKey?.ch??Math.log2(this.mask&-this.mask);
    const ptr=a.sg_monitor?.(this.s,ch);
    // Copy before the next WASM call. The monitor owns a single C snapshot.
    const view=ptr?new Uint16Array(a.memory.buffer,ptr,24).slice():null;
    const sequence=ptr?new Uint8Array(a.memory.buffer,ptr+48,view[23]).slice():[];
    const part=ptr?new Uint16Array(a.memory.buffer,ptr+176,1)[0]:0;
    const rms=Math.sqrt(this.sgPower/Math.max(1,this.sgCount)),peak=this.sgPeak;
    this.sgPeak=this.sgPower=this.sgCount=0;
    return {name,mask:this.mask,key:this.singerKey,phoneme:view?.[18]??a.sg_phoneme?.(this.s)??0,
      lanes:view?.slice(0,16),gains:view?.slice(16,18),cc:view?.slice(19,23),sequence,
      wave,peak,rms,part};
  }
  renderSg(){
    let pos=0;
    const until=end=>{
      const n=end-pos;if(!n)return;
      this.awm.check(this.sg.sg_audio(this.s,n));
      const pcm=new Int16Array(this.sg.memory.buffer,this.sg.sg_output(this.s),8*n);
      if(this.mask)for(let i=0;i<n;i++){
        const l=pcm[i*2],r=pcm[i*2+1];
        const x=Math.abs(l)>Math.abs(r)?l:r;
        this.singerPcm[this.sgWrite]=x;this.sgWrite=(this.sgWrite+1)&1023;
        this.sgPeak=Math.max(this.sgPeak,Math.abs(x));this.sgPower+=x*x;this.sgCount++;
      }
      this.mix(pcm,2*n,1,pos,n,'SG');
      pos=end;
    };
    for(const item of this.sgEvents){until(item.delta);this.sendSg(item.b);}
    until(128);this.sgEvents.length=0;
  }
  mix(src,stride,gain=1,offset=0,n=128,part='PVL'){
    // Calibrate PVL at +4.5 dB in both local and pooled rendering.
    const trim=part==='PVL'?3.5*10**(4.5/20):3.5;
    const start=this.previous[part],end=this.levels[part];
    if(start===0&&end===0)return;
    const dest=this.generators.bus(part);
    for(let plane=0;plane<4;plane++)for(let i=0;i<n;i++){
      const j=plane*stride+i*2,k=plane*256+i+offset;
      const level=gain*(start+(end-start)*((i+offset+1)/128));
      dest[k]+=src[j]*trim*level;dest[k+128]+=src[j+1]*trim*level;
    }
  }
  block(){
    const stats=this.profile;
    let t=stats?performance.now():0;
    const monitor=this.position>=this.monitorAt;
    if(this.s)this.renderSg();
    else if(stats)stats.sgSkipped=(stats.sgSkipped||0)+1;
    if(stats&&!this.voices.size)stats.pvlSkipped=(stats.pvlSkipped||0)+1;
    if(stats){stats.sg+=performance.now()-t;t=performance.now();}
    this.sgView=monitor?this.singerSnapshot():null;
    if(monitor)this.monitorAt+=44100/12;
    this.vocal?.render(this);
    this.ap?.render(this);
    if(this.plg){
      const start=performance.now();this.plg.render(this);
      if(stats){const elapsed=performance.now()-start;stats.plg=(stats.plg||0)+elapsed;t+=elapsed;}
    }
    for(const id of ['SG','AP','AN','DX','EV'])this.generators.flush(id,this.buses);
    this.position+=128;
    if(this.pool){
      this.pool.stage(this,monitor);
      this.previous=this.levels;
      return this.pool.empty;
    }
    let sounding=0,active=0;const parts=monitor?[]:null;
    for(const v of this.voices.values()){
      const plane=v.render();
      if(monitor&&stats)active+=v.activeVoices(parts);
      let i=0;while(i<plane.length&&plane[i]===0)i++;
      if(i<plane.length){this.mix(plane,256,this.gain);sounding++;}
    }
    if(monitor&&stats)this.observe(active,parts,this.position);
    if(stats)stats.peakActivePvl=Math.max(stats.peakActivePvl||0,active);
    if(stats)stats.peakSoundingPvl=Math.max(stats.peakSoundingPvl||0,sounding);
    if(stats){stats.pvl+=performance.now()-t;stats.peakPvl=Math.max(stats.peakPvl||0,this.voices.size);t=performance.now();}
    this.previous=this.levels;
    this.generators.flush('PVL',this.buses);
    const out=this.awm.block();
    if(stats)stats.awm+=performance.now()-t;
    return out;
  }
  observe(active,parts,frame,sg=this.sgView){
    const p=this.profile;
    p.monitorTicks=(p.monitorTicks||0)+1;
    p.peakActivePvl=Math.max(p.peakActivePvl||0,active);
    this.onMonitor?.(active,parts,frame,sg);
  }
  close(){this.vocal=null;this.ap?.close();this.ap=null;this.plg?.close();this.plg=null;this.pool?.close();this.pool=null;this.clear();this.awm.close();}
}





