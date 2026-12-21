const resetCC=[[120,0],[121,0],[1,0],[5,0],[7,100],[10,64],[11,127],[64,0],[65,0],[66,0],[67,0],
 [71,64],[72,64],[73,64],[74,64],[75,64],[76,64],[77,64],[78,64],[84,0],[91,0],[93,0],[94,0],
 [101,0],[100,2],[6,64],[101,127],[100,127]];
export class XglPart {
 constructor({xgl,keyboard},msb=0,template=null){
  this.late=[];
  if(template){
    this.a=template.a;this.p=this.a.xgl_clone(template.p);
    this.rev=template.rev;this.cho=template.cho;this.var=template.var;
    return;
  }
  const a=this.a=(xgl.exports??new WebAssembly.Instance(xgl).exports),p=this.p=a.xgl_create();
  if(keyboard.byteLength!==0xa7000+0xd5cc90)throw Error('Invalid XGL data');
  new Uint8Array(a.memory.buffer,a.xgl_data(p),keyboard.byteLength).set(new Uint8Array(keyboard));

  this.reset(msb);
 }
 reset(msb){
  this.late.length=0;this.rev=40;this.cho=this.var=0;
  for(const [cc,value] of resetCC)this.midi(176,cc,value);
  this.midi(176,0,msb);this.midi(176,32,0);this.midi(192,0,0);
 }
 midi(op,a,b){
  const fault=this.a.xgl_midi(this.p,op|a<<8|b<<16);
  if(fault)throw Error('XGL MIDI '+fault.toString(16));
 }
 send([status,a,b],delta=0){
  const op=status&240;
  if(op===176&&[91,93,94].includes(a)){
   this[a===91?'rev':a===93?'cho':'var']=b;b=0;
  }
  if(delta>64&&this.a.xgl_half)this.late.push([op,a,b]);else this.midi(op,a,b);
 }
 render(buses,gain=1){
  let fault;
  if(this.late.length){
    fault=this.a.xgl_half(this.p,0);
    for(const event of this.late)this.midi(...event);
    this.late.length=0;
    fault ||= this.a.xgl_half(this.p,1);
  }else fault=this.a.xgl_audio(this.p);
  if(fault)throw Error('XGL audio '+fault.toString(16));
  if(buses===null)return;
  if(this.output?.buffer!==this.a.memory.buffer)this.output=new Float32Array(this.a.memory.buffer,this.a.xgl_output(this.p),256);
  if(buses)mixPart(buses,this.output,gain,this.rev,this.cho);
 }
 close(){this.a.xgl_free(this.p);}
}
export function mixPart(buses,output,gain,rev,cho){
  const reverb=Math.fround(rev/127),chorus=Math.fround(cho/127);
  for(let c=0;c<2;c++)for(let i=0;i<128;i++){
    const offset=c*128+i,sample=output[2*i+c]*32768*gain;
    buses[offset]+=sample;
    buses[offset+256]+=Math.fround(sample*reverb);
    buses[offset+512]+=Math.fround(sample*chorus);
  }
}
export function hasKeyboardVoice(data,msb,lsb,program){
 const bank=data.getUint8(0xa7000+0x1419c0+64+msb*128+lsb);
 return bank<87&&((!msb&&lsb>=112)||data.getUint16(0xa7000+0x1419c0+0x4040+2*(bank*128+program),true)!==65535);
}
