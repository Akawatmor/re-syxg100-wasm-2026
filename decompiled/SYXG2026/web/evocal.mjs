const voices={evy1:'eVY1',miku:'Pocket Miku'};
// The firmware receives the payload without F0/F7 and accepts at most 1024 bytes.
export function vocalPacket(b){
 if(b[0]!==240||b[1]!==67||b[2]!==121||b[3]!==9||b.at(-1)!==247||
    b.length<9||b.length>1026)return;
 for(let i=4;i<b.length-1;i++)if(b[i]>127)return;
 if(b[4]===17&&b[5]===10&&b.length===9)return 'select';
 if(b[4]!==0||b[5]!==80||![16,17].includes(b[6])||b.at(-2)!==0)return;
 for(let i=7;i<b.length-2;i++)if(!b[i])return;
 return b[6]===16?'lyrics':'append';
}
export function detectVocal(events,mode='auto'){
 if(mode==='off')return null;
 let packets=0,notes=0;
 for(const {bytes:b} of events){
  if(b[0]===144&&b[2])notes++;
  const kind=vocalPacket(b);
  if(kind==='select'||(kind&&b.length>9))packets++;
 }
 return mode==='force'||(packets&&notes)?{packets,notes}:null;
}
export async function openVocal(events,options={},read=async name=>{
 const response=await fetch(new URL(name,import.meta.url));
 if(!response.ok)throw Error('Missing local eVocaloid asset '+name);
 return new Uint8Array(await response.arrayBuffer());
}){
 const info=detectVocal(events,options.mode);
 if(!info)return null;
 const id=options.voice||'evy1';
 if(!Object.hasOwn(voices,id))throw Error('Unknown eVocaloid voice');
 const [wasm,bank]=await Promise.all([read('evocal.wasm'),read('voice-'+id+'.dat')]);
 const {instance:{exports:x}}=await WebAssembly.instantiate(wasm,{});
 if(bank.length>1048576)throw Error('Oversized eVocaloid bank');
 new Uint8Array(x.memory.buffer,x.bank_ptr(),bank.length).set(bank);
 if(!x.boot(bank.length))throw Error('Invalid '+voices[id]+' bank');
 return new Vocal(x,voices[id],info);
}
class Vocal{
 constructor(x,voice,info){
  this.x=x;this.voice=voice;this.info=info;this.queue=[];
  this.packet=new Uint8Array(x.memory.buffer,x.packet_ptr(),1024);
  this.audio=new Int16Array(x.memory.buffer,x.audio_ptr(),128);
  this.reset();
 }
 reset(){
  this.x.nsx_reset();this.pan=64;this.sends=[127,40,0,0];
  this.a=this.b=0;this.note=null;this.lyrics=[];
 }
 route(b,at){
  if(b[0]===240){
   const kind=vocalPacket(b);
   if(kind){this.queue.push({at,b,kind});return true;}
   // XG multi-part dry level, effect sends and pan for Part 1.
   if(b[1]===67&&b[3]===76&&b[4]===8&&b[5]===0&&b.at(-1)===247)
    this.queue.push({at,b,kind:'part'});
   return false;
  }
  if(b[0]<128||b[0]>=240||(b[0]&15)!==0)return false;
  this.queue.push({at,b});return true;
 }
 apply({b,kind}){
  const x=this.x;
  if(kind==='reset'){this.reset();return;}
  if(kind==='part'){
   for(let i=7;i<b.length-1;i++){
    const addr=b[6]+i-7;
    if(addr===14)this.pan=b[i];
    if(addr===11)x.nsx_midi(176,7,b[i]);
    if(addr>=17&&addr<=20)this.sends[[0,2,1,3][addr-17]]=b[i];
   }
   return;
  }
  if(kind){
   this.packet.set(b.subarray?b.subarray(1,-1):b.slice(1,-1));
   if(x.nsx_sysex(x.packet_ptr(),b.length-2)!==1)throw Error('Rejected eVocaloid packet');
   x.nsx_sequence(kind==='select'?0:1);
   if(kind!=='select'){
    const words=String.fromCharCode(...b.slice(7,-2)).split(',');
    this.lyrics=(kind==='append'?this.lyrics.concat(words):words).slice(0,128);
   }
   return;
  }
  if(b[0]===176){
   if(b[1]===121){this.reset();return;}
   if(b[1]===10)this.pan=b[2];
   const j=[91,93,94].indexOf(b[1]);if(j>=0)this.sends[j+1]=b[2];
   if(b[1]===120){this.a=this.b=0;}
   if(b[1]===120||b[1]===123)this.note=null;
  }
  if(b[0]===144&&b[2])this.note=b[1];
  else if((b[0]===128||b[0]===144)&&this.note===b[1])this.note=null;
  x.nsx_midi(b[0],b[1],b[2]||0);
 }
 snapshot(){
  const index=this.x.current();
  return {voice:this.voice,note:this.note,syllable:this.lyrics[index]||'#'+(index+1),...this.info};
 }
 render(e){
  const bus=e.generators.bus('EV'),start=e.previous.EV,end=e.levels.EV;
  let pos=0,peak=0;
  const until=stop=>{
   if(stop<=pos)return;
   const count=(stop>>1)-(pos>>1);
   if(count)this.x.render(count);
   const l=Math.min(1,(127-this.pan)/63),r=Math.min(1,this.pan/64);
   let j=0;
   for(;pos<stop;pos++){
    if(pos&1){this.a=this.b;this.b=this.audio[j++];}
    const v=((pos&1)?this.a:(this.a+this.b)*0.5)*0.7*e.gain*(start+(end-start)*(pos+1)/128);
    peak=Math.max(peak,Math.abs(v));
    for(let k=0;k<4;k++){
     const value=v*this.sends[k]/127;
     bus[k*256+pos]+=value*l;bus[k*256+128+pos]+=value*r;
    }
   }
  };
  for(const event of this.queue){until(event.at);this.apply(event);}
  this.queue.length=0;until(128);
  if(e.profile)e.profile.EVPeak=Math.max(e.profile.EVPeak||0,peak/32768);
 }
}
