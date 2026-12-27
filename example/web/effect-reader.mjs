// Advance by the audio monitor frame, independent of pre-render depth.
export function effectReader(events,engine){
 let cursor=0,parts,sys;
 function reset(){
  parts=Array.from({length:16},()=>({bank:[0,0],pc:0,used:false,hit:-Infinity,send:[127,40,0,0]}));
  sys=new Uint8Array(128);sys.set([1,0]);sys.set([65,0],32);sys[12]=sys[44]=64;
 }
 reset();
 function update({bytes:b,frame}){
  const op=b[0]&240,p=parts[b[0]&15];
  if(op===144&&b[2]){p.used=true;p.hit=frame}
  if(op===192)p.pc=b[1];
  if(op===176){
   if(b[1]===0||b[1]===32)p.bank[b[1]/32]=b[2];
   const j=[91,93,94].indexOf(b[1]);if(j>=0)p.send[j+1]=b[2];
  }
  if(b[0]!==240)return;
  if(b[1]===126&&b[3]===9||b[1]===65&&b[4]===18&&b[5]===64&&b[7]===127)reset();
  if(b[1]!==67||b[3]!==76||(b[2]&240)!==16||b.at(-1)!==247)return;
  const area=b[4],ch=b[5],addr=b[6];
  if(!area&&!ch&&[126,127].includes(addr))reset();
  for(let j=7;j<b.length-1;j++){
   const a=addr+j-7;
   if(area===2&&ch===1&&a<128)sys[a]=b[j];
   if(area!==8||ch>=16)continue;
   if(a===1||a===2)parts[ch].bank[a-1]=b[j];
   if(a===3)parts[ch].pc=b[j];
   if(a>=17&&a<=20)parts[ch].send[[0,2,1,3][a-17]]=b[j];
  }
 }
 return frame=>{
  while(cursor<events.length&&events[cursor].frame<frame)update(events[cursor++]);
  const {fx,parts:dry}=engine.awm.mu,v=fx.variation;
  return {
   types:[sys[0]*128+sys[1],sys[32]*128+sys[33],v[64]*128+v[65]],
   returns:[sys[12],sys[44],v[86]],cross:[sys[46],v[88],v[89]],
   system:v[90]===1,target:v[91],extended:fx.extended,
   master:[1,5,9,13,17].map(i=>fx.eq[16][i]-64),
   slots:fx.slots.map(({part,type,on})=>({part,type,on})),
   rows:parts.map((p,ch)=>{
    const plg=engine.plg,k=plg?.routes.get(ch),card=plg?.cards.get(k+ch),host=card?.fx;
    const vocal=ch===0&&engine.vocal;
    const source=vocal?'eVocaloid':engine.ap?.ch===ch?'AP':k||(engine.mask&(1<<ch)?'SG':[33,81,97].includes(engine.msb[ch])?'PVL':'AWM2');
    const eq=fx.eq[ch],send=vocal?vocal.sends.slice():k==='DX'&&card?[card.part.dry,...card.part.sends.map(x=>Math.round(x*127))]:p.send.slice();
    return {source,voice:vocal?vocal.voice:plg?.programs.get(ch)?.name,pc:p.pc,bank:p.bank.slice(),used:p.used,hit:frame-p.hit<11025,
     send,eq:[eq[1]-64,eq[17]-64],split:!!dry[ch].voice,host:host?.diagram};
   })
  };
 };
}
