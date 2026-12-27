// AP playback consumes the two local wave ROMs and H8 register writes, never cached PCM.
const sha=async data=>new Uint8Array(await crypto.subtle.digest('SHA-256',data));
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const ids=['1f3a161d265392f38a2b40afb82afc679f7da1d755dc9f539db39eb8a5ba13d6','e23df7b3643ff95af63181b9ec4d6e22b7ec3025fb959b5f26170109797aaa31'];
// Both chips feed the variation return in all captured AP programs.
// Volume, expression and pan are already in the register stream. Only the
// host dry level and system sends are applied here.
export function apSends(ch, events){
 const changes=[];
 for(const {frame,bytes:b} of events){
  if(b[0]===(176|ch)&&[91,93,94].includes(b[1])){
   changes.push([frame,[91,93,94].indexOf(b[1])+1,b[2]/127]);
  }else if(b.length===9&&b[0]===240&&b[1]===67&&b[3]===76&&b[4]===8&&b[5]===ch&&b[6]>=17&&b[6]<=20&&b[8]===247){
   changes.push([frame,[0,2,1,3][b[6]-17],b[7]/127]);
  }else if(b[0]===240&&b[1]===67&&b[3]===76&&b[4]===0&&b[5]===0&&[126,127].includes(b[6])&&b[7]===0&&b[8]===247){
   changes.push([frame,-1,0]);
  }
 }
 const levels=[1,40/127,0,0];
 let next=0;
 return frame=>{
  while(next<changes.length&&changes[next][0]<=frame){
   const [,bus,value]=changes[next++];
   if(bus<0)levels.splice(0,4,1,40/127,0,0);
   else levels[bus]=value;
  }
  return levels;
 };
}
export async function openAp(files,midi,frames,events=[]){
 if(!files?.trace)return null;
 if(!files.ic09||!files.ic11)throw Error('AP needs both wave ROMs');
 if(files.trace.size>128*1024*1024)throw Error('AP register file too large');
 const trace=await files.trace.arrayBuffer(),d=new DataView(trace);
 if(trace.byteLength<60||(trace.byteLength-52)%8||d.getUint32(0)!==0x41505247||d.getUint32(4,true)!==2)throw Error('Invalid AP register file');
 const ch=d.getUint32(16,true),pre=d.getUint32(8,true);
 if(ch>=16||pre!==88200||d.getUint32(12,true)!==frames||hex(await sha(midi))!==hex(new Uint8Array(trace,20,32)))throw Error('Choose the MIDI used to create this AP part');
 const rows=[[],[]],last=[0,0];
 for(let p=52;p<trace.byteLength;p+=8){
  const t=d.getUint32(p,true),lane=d.getUint8(p+4),slot=d.getUint8(p+5),chip=lane>>5;
  if(chip>1||t<last[chip]||!(slot===0||slot===5||(slot>=19&&slot<=27)))throw Error('Invalid SWX00 register sequence');
  last[chip]=t;rows[chip].push(p);
 }
 const {instance:{exports:m}}=await WebAssembly.instantiateStreaming(fetch(new URL('./ap-core.wasm',import.meta.url)));
 const waves=new Uint8Array(1<<24);
 for(const [i,file] of [files.ic09,files.ic11].entries()){
  if(file.size!==8388608)throw Error('Invalid AP wave ROM length');
  const data=await file.arrayBuffer();
  if(hex(await sha(data))!==ids[i])throw Error('Unknown AP wave ROM IC'+(i?'11':'09'));
  waves.set(new Uint8Array(data),i*8388608);
 }
 const chips=rows.map(events=>{
  const c=m.ap_new();new Uint8Array(m.memory.buffer,m.ap_rom(c),waves.length).set(waves);
  let j=0,t=0;
  function run(length,stereo){
   const end=t+length;
   while(t<end){
    while(j<events.length&&d.getUint32(events[j],true)===t){
     const p=events[j++];m.ap_write(c,d.getUint8(p+4)&31,d.getUint8(p+5),d.getUint16(p+6,true));
    }
    const n=Math.min(128,end-t,j===events.length?Infinity:d.getUint32(events[j],true)-t);
    const ptr=m.ap_render(c,n);
    if(stereo){
     const a=new Int32Array(m.memory.buffer,ptr,n*2),offset=(length-end+t)*2;
     for(let i=0;i<2*n;i++)stereo[offset+i]+=a[i];
    }
    t+=n;
   }
  }
  run(pre);
  return {run,close:()=>m.ap_drop(c)};
 });
 const stereo=new Int32Array(256);
 const sends=apSends(ch,events);
 let frame=0;
 return {ch,close(){for(const c of chips)c.close()},render(e){
  stereo.fill(0);for(const c of chips)c.run(128,stereo);
  const dest=e.generators?.bus("AP")??e.buses;
  const start=e.previous.AP,end=e.levels.AP;
  let peak=0;
  for(let i=0;i<128;i++){
   const levels=sends(frame++);
   const gain=(start+(end-start)*(i+1)/128)*e.gain;
   for(let k=0;k<2;k++){
    // Preserve the two-chip sum until after part gain and host effects.
    const x=stereo[2*i+k];
    for(let bus=0;bus<4;bus++)dest[256*bus+128*k+i]+=x*gain*levels[bus];
    peak=Math.max(peak,Math.abs(x));
   }
  }
  if(e.profile)e.profile.APPeak=Math.max(e.profile.APPeak||0,peak/32768);
 }};
}
