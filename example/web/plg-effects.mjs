// Yamaha CS6x/CS6R Data List pp. 17–20, 37, Plug-in Voice (model 64).
// The board supplies FM; these are host effect models at the board clock.
const rate=44100, tau=2*Math.PI;
const clip=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const ms=x=>Math.max(1,Math.round(rate*x/1000));
const hz=x=>Math.min(20000,1000*2**((x-34)/6));
const pole=f=>1-Math.exp(-tau*f/rate);
const types={0:13,1:24,2:25,3:22,5:10,16:35,32:68,112:56};
export function pluginData(b){
  if(b[0]!==240||b[1]!==67||b[3]!==100||b.at(-1)!==247)return;
  if(b.length===9&&(b[2]&240)===16&&b[4]===76&&b[5]===32)
    return {address:b[6],value:b[7],device:b[2]};
  if(b[2]>=16||b.length<11||b[6]!==76||b[8]!==0)return;
  const size=b[4]*128+b[5],block=b[7];
  if(size!==types[block]||b.length!==size+11)return;
  let sum=0;
  for(let i=4;i<b.length-1;i++)sum+=b[i];
  if(sum&127)return;
  return {block,data:b.slice(9,-2),device:b[2]|16};
}

// The DX element stores the two six-operator level groups contiguously
// around feedback. Board firmware takes care of non-applicable operators.
export function nativeEdit(device,address,value){
  if(address<0||address>12)return;
  const reg=address<6?0x0b+address:address===6?0x1b:0x13+address-7;
  return [240,67,device,0x62,0x60,0,reg,address===6?clip(value,57,71):value,247];
}
function parameters(d){
  const p=[0];
  for(let i=2;i<22;i+=2)p.push(128*d[i]+d[i+1]);
  return p;
}
function tone(lo,lg,hi,hg){
  const low=pole(hz(lo)),high=pole(hz(hi));
  const bass=10**(clip(lg,-12,12)/20)-1,treble=10**(clip(hg,-12,12)/20)-1;
  let l=0,h=0;
  return x=>{
    l+=low*(x-l);h+=high*(x-h);
    return x+l*bass+(x-h)*treble;
  };
}
function lfo(index){
  const speed=index<=70?index*0.042:2.94*2**((index-70)/15.2);
  const step=tau*Math.min(speed,39.7)/rate;
  let phase=0;
  return ()=>{phase+=step;if(phase>=tau)phase-=tau;return phase};
}
function line(length){
  const buf=new Float32Array(length+3);
  let head=0;
  return {
    read(samples){
      let i=head-clip(samples,1,buf.length-2);
      if(i<0)i+=buf.length;
      const a=Math.floor(i);
      return buf[a]+(buf[a+1===buf.length?0:a+1]-buf[a])*(i-a);
    },
    write(x){buf[head]=x;if(++head===buf.length)head=0}
  };
}
function modulated(d,insert){
  const p=parameters(d),flange=d[0]===6;
  const osc=lfo(p[1]),depth=p[2]*0.029*44.1;
  const delay=p[4]*4.41;
  const feedback=(p[3]-64)/64,phase=flange?(p[5]-64)*Math.PI/64:Math.PI/2;
  const left=line(ms(64)),right=line(ms(64));
  const wet=insert?clip(p[10]/127,0,1):1;
  const out=[0,0];
  return (l,r)=>{
    const t=osc(),center=delay+depth+1;
    const a=left.read(center+depth*Math.sin(t)),b=right.read(center+depth*Math.sin(t+phase));
    left.write(l+a*feedback);right.write(r+b*feedback);
    out[0]=l*(1-wet)+a*wet;out[1]=r*(1-wet)+b*wet;
    return out;
  };
}
function echo(d,bpm){
  const p=parameters(d),cross=d[1]===96,control=d[1]===64;
  const beat=60000/clip(bpm,25,300);
  // Tempo division is stored in the host voice, independently of SMF ticks.
  // At 120 BPM the reference has 500 ms L→R at 14 and 510/490 ms
  // with division 11 and +10 ms lag on the mono tempo algorithm.
  const beats=[0,0,1/32,1/24,1/16,1/12,1/8,1/6,3/16,1/4,1/3,1/2,2/3,3/4,1];
  const duration=x=>beat*beats[clip(x,2,14)];
  // System blocks store feedback and damping ahead of input/lag.
  // Unlike insertion, they have no dry/wet parameter in the middle.
  const lag=control?0:p[6]-64;
  // Compact host control-delay values are indices. Measured 300 ms at
  // index 53 on two separate voices. Interpolate the remaining 7-bit range;
  // full 14-bit delay words are in tenths of a millisecond.
  const ctrlTime=x=>x>127?x/10:x<=53?300*x/53:300+(1486-300)*(x-53)/74;
  const a=control?ctrlTime(p[1]):duration(p[1])+lag;
  const b=cross?duration(p[2])+lag:control?a:duration(p[1])-lag+(p[5]-64);
  const dl=ms(Math.min(4000,a)),dr=ms(Math.min(4000,b));
  const left=line(dl),right=line(dr);
  const feedback=clip((p[3]-64)/64,-0.97,0.97);
  const damp=clip(p[4]/10,0.1,1);
  const out=[0,0];
  let fl=0,fr=0;
  return (l,r)=>{
    const x=left.read(dl),y=right.read(dr);
    fl+=damp*(x-fl);fr+=damp*(y-fr);
    if(cross){
      left.write((p[5]===0?0:r)+fr*feedback);
      right.write((p[5]===1?0:l)+fl*feedback);
    }else{
      const mono=(l+r)*0.5;
      left.write(mono+feedback*fl);right.write(mono+feedback*fr);
    }
    out[0]=x;out[1]=y;return out;
  };
}
function insertEffect(d){
  const p=parameters(d),out=[0,0];
  if(d[0]===5||d[0]===6)return modulated(d,true);
  if(d[0]===8&&d[1]===0){
    const osc=lfo(p[1]),depth=p[2]/127,phase=(p[4]-64)*Math.PI/64;
    return (l,r)=>{
      const t=osc();
      out[0]=l*(1-depth*(1-Math.cos(t))*.5);
      out[1]=r*(1-depth*(1-Math.cos(t+phase))*.5);
      return out;
    };
  }
  if(d[0]===15&&d[1]===16){
    const cutoff=pole(hz(p[1])),drive=1+p[2]/12,mix=p[3]/127;
    let a=0,b=0;
    return (l,r)=>{
      a+=cutoff*(l-a);b+=cutoff*(r-b);
      out[0]=l+mix*Math.tanh((l-a)*drive);
      out[1]=r+mix*Math.tanh((r-b)*drive);
      return out;
    };
  }
  return null;
}
// Eight mutually coupled delays. The reflection matrix preserves energy;
// frequency-dependent loss sets the decay independently of room size.
function room(d){
  const p=parameters(d),stage=d[1]===32||d[1]===33;
  const time=clip(.3+p[1]*.1,.3,30),size=stage?.78:d[1]>=16?.63:1;
  const pre=ms(p[3]*.1),input=line(pre);
  const lengths=[1171,1361,1543,1789,1999,2137,2371,2539].map(n=>Math.round(n*size));
  const taps=lengths.map(n=>new Float32Array(n));
  const decay=lengths.map(n=>10**(-3*n/(rate*time)));
  const pos=new Uint32Array(8),state=new Float64Array(8),out=[0,0];
  const damping=clip(p[9]*.1,.1,1),high=pole(hz(p[4])),low=pole(hz(p[5]));
  let bass=0,treble=0;
  return x=>{
    bass+=high*(x-bass);treble+=low*(x-bass-treble);
    const feed=input.read(pre);input.write(treble);
    let sum=0;
    for(let i=0;i<8;i++){
      state[i]+=damping*(taps[i][pos[i]]-state[i]);sum+=state[i];
    }
    for(let i=0;i<8;i++){
      taps[i][pos[i]]=(i&1?-feed:feed)+(state[i]-.25*sum)*decay[i];
      if(++pos[i]===lengths[i])pos[i]=0;
    }
    out[0]=(state[0]+state[1]-state[4]+state[6])*.5;
    out[1]=(state[2]-state[3]+state[5]+state[7])*.5;
    return out;
  };
}
export class PluginEffects{
  constructor(blocks){
    const common=blocks[0],rev=blocks[1],cho=blocks[2],ins=blocks[3],voice=blocks[16];
    const bpm=blocks[112]?128*blocks[112][31]+blocks[112][32]:120;
    // Voice level precedes the part fader. A full-scale voice is 127.
    this.volume=(common[0]/127)**2;
    this.eq=tone(voice[32],(voice[30]-64)*12/64,voice[33],(voice[31]-64)*12/64);
    this.insert=ins&&insertEffect(ins);
    this.reverb=rev?.[0]===1&&room(rev);
    this.chorus=cho&&([5,6].includes(cho[0])?modulated(cho,false):
      cho[0]===2&&[64,80,96].includes(cho[1])?echo(cho,bpm):null);
    this.defaultSends=[common[11]/127,common[12]/127];
    this.revReturn=rev?rev[22]/96:0;
    this.choReturn=cho?cho[22]/96:0;
    this.toRev=cho?cho[24]/127:0;
    this.diagram={types:[ins,rev,cho].map(d=>d?d[0]*128+d[1]:0),
      insert:!!this.insert,rev:!!this.reverb,cho:!!this.chorus,
      returns:[rev?.[22]??0,cho?.[22]??0],cross:cho?.[24]??0};
  }
  render(a,from,to,part){
    const {volume,expression,pan,dry,sends=this.defaultSends}=part;
    const [revSend,choSend]=sends;
    const gain=this.volume*(volume*expression/(100*127))**2;
    const left=gain*Math.min(1,(127-pan)/63),right=gain*Math.min(1,pan/64);
    for(let j=from;j<to;j+=8){
      const x=this.eq((a[j]+a[j+1])*.5);
      const ins=this.insert?.(x,x);
      const l=(ins?ins[0]:x)*left,r=(ins?ins[1]:x)*right;
      const mod=this.chorus?.(l*choSend,r*choSend);
      const ml=mod?mod[0]*this.choReturn:0,mr=mod?mod[1]*this.choReturn:0;
      const tail=this.reverb?.(((l+r)*revSend+(ml+mr)*this.toRev)*.5);
      a[j]=l*dry/127+ml+(tail?tail[0]*this.revReturn:0);
      a[j+1]=r*dry/127+mr+(tail?tail[1]*this.revReturn:0);
    }
  }
}

