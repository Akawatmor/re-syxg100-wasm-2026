/** Standard MIDI file format 0/1. Convert ticks once, before playback. */
export function parseMidi(buffer){
  const view=new DataView(buffer),bytes=new Uint8Array(buffer);
  let pos=0;
  const u8=()=>view.getUint8(pos++),u16=()=>{const v=view.getUint16(pos);pos+=2;return v;},
    u32=()=>{const v=view.getUint32(pos);pos+=4;return v;};
  function variable(end){
    let n=0;
    for(let j=0;j<4&&pos<end;j++){const b=u8();n=n*128+(b&127);if(b<128)return n;}
    throw Error('Invalid MIDI variable-length value');
  }
  if(u32()!==0x4d546864)throw Error('Expected an MThd header');
  const len=u32(),format=u16(),tracks=u16(),division=u16();
  if(len<6||format>1||!tracks||!division)throw Error('Expected SMF format 0 or 1');
  pos=8+len;
  const timeline=[];
  for(let tr=0;tr<tracks;tr++){
    if(u32()!==0x4d54726b)throw Error('Expected an MTrk chunk');
    const size=u32(),end=pos+size;
    if(end>bytes.length)throw Error('Truncated MIDI track');
    let tick=0,running=0,sysex=null;
    while(pos<end){
      tick+=variable(end);
      let status=bytes[pos];
      if(status>=128){pos++;running=status<240?status:0;}else status=running;
      if(!status)throw Error('Missing MIDI status');
      if(status===255){
        const type=u8(),n=variable(end);
        if(pos+n>end)throw Error('Invalid meta event');
        if(type===81&&n===3)timeline.push({tick,tempo:bytes[pos]*65536+bytes[pos+1]*256+bytes[pos+2]});
        pos+=n;if(type===47)break;
      }else if(status===240||status===247){
        const n=variable(end);
        if(pos+n>end)throw Error('Truncated SysEx');
        if(status===240)sysex=[240];
        if(sysex){
          if(sysex.length+n>65536)throw Error('SysEx exceeds engine buffer');
          for(let i=0;i<n;i++)sysex.push(bytes[pos+i]);
          if(sysex.at(-1)===247){timeline.push({tick,bytes:Uint8Array.from(sysex)});sysex=null;}
        }
        pos+=n;
      }else{
        const n=(status&224)===192?1:2;
        if(status>=240||pos+n>end||bytes[pos]>127||(n===2&&bytes[pos+1]>127))throw Error('Invalid channel message');
        timeline.push({tick,bytes:n===1?[status,u8()]:[status,u8(),u8()]});
      }
    }
    if(sysex)throw Error('Unterminated SysEx');
    timeline.push({tick});pos=end;
  }
  let tick=0,time=0,tempo=500000;
  const events=[],rate=256-(division>>8),smpte=(rate===29?30000/1001:rate)*(division&255);
  for(const item of timeline.sort((a,b)=>a.tick-b.tick)){
    time+=(item.tick-tick)*(division&32768?44100/smpte:tempo*44100/(division*1e6));
    tick=item.tick;
    if(item.tempo)tempo=item.tempo;
    if(item.bytes)events.push({frame:Math.round(time),bytes:item.bytes});
  }
  if(!Number.isSafeInteger(Math.round(time)))throw Error('Invalid MIDI duration');
  return {events,frames:Math.ceil(time)+44100*2};
}
