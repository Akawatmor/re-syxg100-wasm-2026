// One detector per generator. All four stereo planes share one gain so that
// peak control never shifts pan or changes the dry/send balance.
export const ceiling=10**(-1/20);
export class PeakLimiter {
 constructor(scale=1){this.limit=scale*ceiling;this.gain=1}
 process(samples,planar=false){
  let peak=0;
  for(let i=0;i<samples.length;i++){
   const x=Math.abs(samples[i]);
   if(!Number.isFinite(x)){samples[i]=0;continue}
   if(x>peak)peak=x;
  }
  if(peak<=this.limit&&this.gain===1)return;
  const target=peak>this.limit?this.limit/peak:1;
  const start=Math.min(this.gain,target);
  const end=Math.min(target,start+(1-start)*.028608);
  this.gain=end>.99999&&target===1?1:end;
  const step=(this.gain-start)/128;
  for(let i=0;i<samples.length;i++){
   const frame=planar?i&127:i>>1;
   samples[i]*=start+step*(frame+1);
  }
 }
}
export class GeneratorMix {
 constructor(){
  this.groups={};
  for(const id of ['SG','PVL','AN','DX','AP','EV']){
   this.groups[id]={samples:new Float32Array(1024),limiter:new PeakLimiter(32768),dirty:false};
  }
 }
 bus(id){
  const g=this.groups[id];g.dirty=true;return g.samples;
 }
 flush(id,out){
  const g=this.groups[id];
  if(!g.dirty&&g.limiter.gain===1)return;
  g.limiter.process(g.samples,true);
  if(!g.dirty)return;
  for(let i=0;i<1024;i++)out[i]+=g.samples[i];
  g.samples.fill(0);g.dirty=false;
 }
}
