let atlas;
async function loadArt(){
 const response=await fetch(new URL('./vl-art.json',import.meta.url));
 if(!response.ok)return;
 const data=await response.json();
 await Promise.all(Object.entries(data.images).map(async([key,src])=>{
  const image=new Image();image.src=src;await image.decode();data.images[key]=image;
 }));
 atlas=data;
}
loadArt().catch(()=>{}); // Source checkouts can use the schematic renderer alone.
function pose(p){
 const bank=p.msb===33?p.lsb:([81,97].includes(p.msb)?2:-1);
 const id=atlas.aliases[p.patch]||atlas.banks[bank]?.[p.program]||1;
 return atlas.models[id===1?7:id<8?id-1:id]||atlas.models[7];
}
// Compose the exact-size hand rectangles before resampling. Drawing from a
// scaled strip directly would interpolate the neighboring finger position.
const poseCanvas=document.createElement('canvas');
poseCanvas.width=230;poseCanvas.height=196;
const brush=poseCanvas.getContext('2d');
function original(c,p,t){
 const m=pose(p),img=atlas.images;
 c.clearRect(0,0,320,144);
 c.save();c.scale(.7,.7);
 brush.drawImage(img[m.body],0,0);
 for(const {key,x,y,w,h,notes} of m.hands){
  const index=notes[p.note]??0;
  brush.drawImage(img[key],index*w,0,w,h,x,y,w,h);
 }
 c.drawImage(poseCanvas,0,0);
 c.fillStyle='#080e13';c.fillRect(230,0,230,196);
 c.save();c.translate(230,0);c.beginPath();c.rect(0,0,230,109);c.clip();
 const power=p.active?Math.min(1,Math.sqrt(p.peak/2000)+Math.abs(p.output)*3+Math.abs(p.body)*.4):0;
 const phase=t*(.014+.00016*p.note+.00005*p.mod)+p.body*4;
 const motion=power*Math.sin(phase),breath=p.active?p.breath/127:0;
 c.drawImage(img[m.driver],0,0);
 c.strokeStyle='#a2ef60';c.lineWidth=3;c.lineCap='round';
 function line(d,w=3){c.lineWidth=w;c.stroke(new Path2D(d))}
 if([244,249,297,298,299].includes(m.driver)){
  const strings=({244:[120,149,178,207],249:[120,149,178,207],297:[97,115,133,151,169,187],298:[97,115,133,151,169,187],299:[120,149,178,207]})[m.driver];
  const x=strings[p.note%strings.length];
  if(power){
   const key=m.driver===297?324:m.driver===298?325:326;
   const strip=img[key],step=strip.width===216?9:18;
   c.globalAlpha=.3+.7*power;
   c.drawImage(strip,Math.round(23*(1-power))*step,0,step,86,x-step/2,11,step,86);
   line('M'+x+' 0Q'+(x+motion*34)+' 54 '+x+' 109',2);
   c.globalAlpha=1;
  }
 }else{
  const gap=2+breath*5+motion*5;
  if(m.driver===155||m.driver===245){
   for(const side of [-1,1])line('M4 '+(53+side*21)+' Q56 '+(53+side*32)+' 92 '+(53+side*gap)+' L138 '+(53+side*gap),7);
  }else if(m.driver===162||m.driver===246){
   line('M215 75Q119 75 5 '+(54+motion*16),5);
   if(m.driver===246)line('M215 34Q119 34 5 '+(54-motion*16),5);
  }else{
   line('M11 28Q77 '+(29+motion*16)+' 109 54',4);
  }
  if(power)for(let j=0;j<20;j++){
   const x=(t*(.05+breath*.09)+j*11)%225;
   c.fillStyle='rgba(155,233,255,'+(.2+.7*power)+')';
   c.fillRect(x,53+Math.sin(x*.07+j*23+phase*.3)*(4+breath*8),6,2);
  }
 }
 c.restore();
 c.fillStyle='#93aeb5';c.font='14px monospace';c.textAlign='left';
 c.fillText('VEL '+p.velocity,241,132);c.fillText('BREATH '+p.breath,338,132);
 c.fillStyle='#25434d';c.fillRect(241,140,203,3);c.fillStyle='#a2edc2';c.fillRect(241,140,203*power,3);
 c.strokeStyle='#31515a';c.lineWidth=1;c.stroke(new Path2D('M241 170H444'));
 if(p.active){
  c.strokeStyle='#77ebc7';c.lineWidth=1.6;
  c.stroke(new Path2D(Array.from(p.wave,(x,i)=>(i?'L':'M')+(241+i*203/63)+' '+(170-x*21/Math.max(8,p.peak))).join('')));
 }
 c.restore();
}
// Original schematic illustrations. Finger positions and slow motion are
// illustrative. The scope is the actual dry PVL bus, before the shared effects.
const names=['Synth','Synth','Flute','Trumpet','Strings','Saxophone','Reed','Brass','Guitar','Bass','Harmonica'];
const tones=['#b79cff','#b79cff','#8ae7eb','#ffc875','#ff9770','#f5ce71','#8ae0be','#ffbd73','#f59371','#eab571','#9ec7ff'];
const noteName=n=>['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'][n%12]+(Math.floor(n/12)-1);
function family(p){
 const s=p.patch+' '+p.model;
 if(/trmp|trum|cornet|flug/i.test(s))return 3;
 if(/bone|tuba|horn/i.test(s))return 7;
 if(/sax|tenor|alto/i.test(s))return 5;
 if(/flut|picc|recor|shakuh/i.test(s))return 2;
 if(/harmon|mouthhar/i.test(s))return 10;
 return p.type||1;
}
const ink='#0b1922',paper='#e3f0ed',skin='#f1af89',mint='#7eedbe';
function draw(c,p,t){
 if(atlas)return original(c,p,t);
 const kind=family(p),gold=tones[kind],active=p.active;
 const power=active?Math.min(1,Math.sqrt(p.peak/1600)):0;
 const angle=t*(.015+p.note*.00018+p.mod*.00006);
 const vib=Math.sin(angle)*power,air=active?Math.max(p.breath,p.pressure,p.velocity*.4)/127:0;
 const path=(d,color=gold,w=2,fill=null)=>{
  const a=new Path2D(d);
  if(fill){c.fillStyle=fill;c.fill(a)}
  if(w){c.strokeStyle=color;c.lineWidth=w;c.stroke(a)}
 };
 const dot=(x,y,r,fill,edge=ink)=>{c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=fill;c.fill();c.strokeStyle=edge;c.lineWidth=1;c.stroke()};
 const tube=(d,w=8)=>{path(d,ink,w+3);path(d,gold,w);path(d,'#fff9',1.3)};
 const hand=(x,y,tilt=0)=>{
  c.save();c.translate(x,y);c.rotate(tilt);
  path('M-18 -30L-15 -13Q-22 -3 -16 2L-9 7Q-6 9 -4 4L5 5Q15 2 13 -12L8 -30',ink,1.5,skin);
  for(let i=0;i<3;i++){
   const z=active&&((p.note+3)>>(i+1)&1)?5:0;
   c.save();c.translate(-10+9*i,z);
   path('M-3 -11L-4 2Q-4 9 2 7Q5 6 4 1L4 -9',ink,1.3,skin);
   path('M-2 1Q0 0 2 1','#ba7058',1);c.restore();
  }
  c.restore();
 };
 c.clearRect(0,0,320,144);c.lineCap='round';c.lineJoin='round';
 c.save();c.globalAlpha=active?1:.35;
 // Circular detail view of the exciter.
 c.save();c.translate(47,55);
 dot(0,0,38,'#102a34','#48717a');
 c.clip();
 if([4,8,9].includes(kind)){
  path('M-40 0Q-15 '+(vib*20)+' 0 0T40 0',mint,2.5);
  hand(-6+vib*4,-12,.4);
  if(kind===4)tube('M-20 -36L12 35',4);
 }else if(kind===3||kind===7){
  path('M10 -23Q9 -7 21 -6H44M10 23Q9 7 21 6H44',gold,5);
  for(const sign of [-1,1]){
   c.save();c.scale(1,sign);
   path('M-43 -22Q-15 -10 -7 -18Q10 -19 9 '+(-2-air*4+vib*2)+'Q0 -1 -15 -2L-42 -5',ink,1.5,'#fa967c');
   c.restore();
  }
 }else if(kind===2){
  path('M-34 -24Q-6 -26 -9 -6L-33 -10M-34 14Q-2 13 -9 1L-33 4',skin,1.4,skin);
  path('M1 14L10 13M21 12L37 4L42 23',gold,4);
  path('M-7 -3Q8 '+(vib*9)+' 21 10',mint,2);
 }else if(kind===1){
  for(let i=0;i<3;i++)path('M-36 '+(-16+i*16)+'q12 '+(vib*17)+' 24 0t24 0t24 0',gold,2);
 }else{
  path('M-38 -19L6 -13L18 -6L42 -6M42 12L-12 12',gold,5);
  path('M36 5Q-6 3 -29 '+(vib*11),paper,3);
  path('M-39 19Q-17 3 -8 17L3 35',skin,2,skin);
 }
 for(let j=0;j<4&&air;j++){
  const x=(t*.046+j*17)%72-36;
  dot(x,Math.sin(j+t*.006)*3,1+air,mint,mint);
 }
 c.restore();
 c.save();c.translate(97,9);
 if(kind===3||kind===7){
  tube('M12 50H142Q165 50 165 65Q165 80 142 80H57Q39 80 39 61Q39 34 63 34H160',7);
  path('M142 30Q184 29 199 7V60Q183 39 142 38',ink,2,gold);
  path('M198 9V57','#965327',4);path('M8 42V58',gold,6);
  if(kind===7){
   c.save();c.translate((p.bend-8192)/500+vib*2,0);
   tube('M98 54H35Q16 54 16 72Q16 87 35 87H95',4);hand(62,45,-.16);c.restore();
  }else{
   for(let i=0;i<3;i++){const x=74+i*14,h=active&&((p.note+3)>>(i+1)&1)?5:0;
    tube('M'+x+' '+(26+h)+'V74',7);path('M'+(x-5)+' '+(23+h)+'h10',paper,3)}
   c.save();c.scale(1.55,1);hand(57,16);c.restore();
  }
 }else if(kind===5||kind===6||kind===2){
  const sax=kind===5;
  tube(sax?'M14 23Q56 6 73 34L105 72Q130 96 155 52':'M13 50H193',sax?14:12);
  if(sax)path('M145 55L147 22L189 41L161 65Z',ink,2,gold);
  if(kind===6)path('M172 44L202 29V71L172 56',ink,2,gold);
  for(let i=0;i<8;i++)dot(sax?55+i*8:38+i*17,sax?22+i*8:50,4,(p.note>>i)&1?ink:paper);
  if(kind===2)dot(17,49,4,ink);
  hand(sax?67:60,sax?23:40,sax?.5:0);hand(sax?103:134,sax?59:40,sax?.6:0);
 }else if([4,8,9].includes(kind)){
  path('M9 47C5 10 47 15 57 24C86 5 109 26 97 46C114 78 84 88 57 71C23 90 4 76 9 47Z',ink,2,gold);
  dot(58,48,13,ink);path('M86 42L190 42L204 37V58L86 55Z',gold,1,ink);
  for(let i=0;i<4;i++)path('M25 '+(43+i*3)+'Q86 '+(43+i*3+vib*6)+' 197 '+(43+i*3),paper,1);
  hand(100+(p.note%24)*3,36,.16);
  if(kind===4){tube('M48 3L80 90',3);hand(49,9,-.25)}
  else hand(40,38+vib*4,-.15);
 }else if(kind===10){
  path('M24 30H186V69H24Z',gold,3,ink);
  for(let i=0;i<10;i++)path('M'+(32+16*i)+' 42v14',i===p.note%10?mint:gold,8);
  hand(39,27);hand(169,28);
 }else{
  for(let i=0;i<13;i++)path('M'+(17+i*14)+' 32v48',i===p.note%13?gold:paper,12);
  for(let i=0;i<12;i++)if(![2,6,9].includes(i))path('M'+(24+i*14)+' 30v29',ink,7);
  hand(17+(p.note%13)*14,29+vib*2);
 }
 c.restore();c.restore();
 c.fillStyle='#92adb4';c.font='10px monospace';c.textAlign='center';
 c.fillText(['OSC','OSC','AIR JET','LIPS','BOW','REED','REED','LIPS','PLUCK','PLUCK','REED'][kind],47,108);
 c.fillText(names[kind].toUpperCase(),201,108);
 path('M10 128H310','#30535c',1);
 if(active){
  const scale=11/Math.max(100,p.peak);
  path(Array.from(p.wave,(x,i)=>(i?'L':'M')+(10+i*300/63)+' '+(128-x*scale)).join(''),mint,1.5);
 }
}
export function createPanel(root){
 const cards=new Map();
 let raf=0,last=0;
 function animate(t){
  raf=0;
  if(t-last>=32){
   for(const v of cards.values())if(v.dirty||v.p.active){draw(v.ctx,v.p,t);v.dirty=false}
   last=t;
  }
  if([...cards.values()].some(v=>v.dirty||v.p.active))raf=requestAnimationFrame(animate);
 }
 return function update(m){
  if(!m){cards.clear();root.replaceChildren();root.hidden=true;cancelAnimationFrame(raf);raf=0;return}
  for(const v of cards.values())if(v.p.active){v.p.active=false;v.dirty=true;v.node.classList.add('idle');v.status.textContent='Rest'}
  for(const p of m.parts.sort((a,b)=>a.ch-b.ch).slice(0,8)){
   const key=p.ch*8+p.slot;
   if(!cards.has(key)){
    if(cards.size===8){
     const old=[...cards].find(([,v])=>!v.p.active);
     if(!old)continue;
     old[1].node.remove();cards.delete(old[0]);
    }
    const node=document.createElement('article');
    node.innerHTML='<div><b></b><strong></strong><span></span></div><canvas width="640" height="288"></canvas>';
    const ctx=node.querySelector('canvas').getContext('2d');ctx.scale(2,2);
    node.style.order=key;root.append(node);
    cards.set(key,{node,ctx,status:node.querySelector('span')});
   }
   const v=cards.get(key);v.p={...p,active:true};v.dirty=true;
   v.node.classList.remove('idle');
   v.node.querySelector('b').textContent='CH '+String(p.ch+1).padStart(2,'0');
   v.node.querySelector('strong').textContent=p.patch||p.model||names[family(p)];
   v.status.textContent=noteName(p.note);
   v.node.dataset.art=atlas?'original':'schematic';
   v.node.title=p.model+' · Velocity '+p.velocity+' · Breath '+p.breath+' · Pressure '+p.pressure+' · Bend '+p.bend;
  }
  root.hidden=!cards.size;
  if(cards.size&&!raf)raf=requestAnimationFrame(animate);
 };
}
