import {routingGraph} from './routing-graph.mjs';
import {names} from './effect-names.mjs';
const hex=x=>x.toString(16).toUpperCase().padStart(2,'0');
const id=t=>hex(t>>7)+' '+hex(t&127);
const type=t=>(names[t]||'Unknown')+' · '+id(t);
const db=x=>(x>0?'+':'')+x;
const num=i=>String(i+1).padStart(2,'0');
function hostName(t){
 const family={1:'Reverb',2:'Delay',5:'Chorus',6:'Flanger',8:'Auto pan',15:'Enhancer'};
 return (family[t>>7]||'Host FX')+' · '+id(t);
}
export function effectPanel(root){
 root.innerHTML=`<summary>Part effects & routing <small></small></summary>
 <div class="fxKeys" role="group" aria-label="Select MIDI Part"></div>
 <div class="fxToolbar"><b>Signal flow</b><label><input type="checkbox"> All 16 parts</label></div>
 <div class="fxGraph" tabindex="0" aria-label="Scrollable routing diagram"></div>
 <small class="fxHint">Select a Part above or in the diagram. Dots connect sends to shared buses.</small>
 <div class="fxPath"></div>`;
 const status=root.querySelector('small'),grid=root.querySelector('.fxKeys'),path=root.querySelector('.fxPath');
 let state,selected=0,pinned=false,last='';
 const buttons=Array.from({length:16},(_,ch)=>{
  const button=document.createElement('button');button.type='button';
  button.onclick=()=>{selected=ch;pinned=true;draw()};grid.append(button);return button;
 });
 const all=root.querySelector('.fxToolbar input');
 const graph=routingGraph(root.querySelector('.fxGraph'),i=>buttons[i].click(),hostName);
 all.onchange=()=>draw();
 function draw(){
  graph(state,selected,all.checked);
  buttons.forEach((button,i)=>{
   const p=state?.rows[i],label=num(i)+' '+(p?.source||'—');
   if(button.dataset.source!==p?.source)button.dataset.source=p?.source||'';
   if(button.textContent!==label)button.textContent=label;
   button.classList.toggle('used',!!p?.used);button.classList.toggle('hit',!!p?.hit);
   button.setAttribute('aria-pressed',i===selected);
   button.title='Part '+(i+1)+(p?.used?' · MIDI notes received':'');
  });
  if(!state){path.textContent='Play a MIDI file to see the signal path. Select a Part to keep it in view.';last='';return}
  const s=state,p=s.rows[selected],h=p.host,awm=p.source==='AWM2';
  const chain=[],notes=[];
  if(h){
   chain.push('Voice EQ',h.insert?'Host insert · '+hostName(h.types[0]):'Insert bypass');
  }else if(awm){
   chain.push(p.eq.some(Boolean)?'EQ · Low '+db(p.eq[0])+' / High '+db(p.eq[1])+' dB':'EQ flat');
   s.slots.forEach((slot,i)=>{
    if(slot.part===selected)chain.push('INS '+(i+1)+' · '+type(slot.type)+(slot.on?'':' · Bypass'));
   });
   if(!p.split&&(p.eq.some(Boolean)||s.slots.some(x=>x.part===selected&&x.on)))notes.push('MU routing starts on the next note.');
  }
  if(!h&&!s.system&&s.target===selected&&awm)chain.push('Variation insert · '+type(s.types[2]));
  if(!awm&&!h)notes.push('External source · MIDI send settings. MU Part EQ and inserts are AWM2 only.');
  const sends=[['Dry','Direct',p.send[0],null,true]];
  if(h){
   sends.push(['Reverb',hostName(h.types[1]),p.send[1],h.returns[0],h.rev],
    ['Chorus / delay',hostName(h.types[2]),p.send[2],h.returns[1],h.cho]);
   if(h.cross)notes.push('Chorus → Reverb '+h.cross);
  }else{
   for(const [j,name] of ['Reverb','Chorus','Variation'].entries()){
    if(j===2&&!s.system)continue;
    sends.push([name+(j===2&&s.extended?' · MU':''),type(s.types[j]),p.send[j+1],s.returns[j],!!s.types[j]]);
   }
   if(s.cross[0])notes.push('Chorus → Reverb '+s.cross[0]);
   if(s.system&&s.cross[1])notes.push('Variation → Reverb '+s.cross[1]);
   if(s.system&&s.cross[2])notes.push('Variation → Chorus '+s.cross[2]);
  }
  const title='Part '+num(selected)+' · '+p.source+' · '+(p.voice||'Bank '+p.bank.join('/')+' · PC '+p.pc);
  const key=JSON.stringify([title,chain,sends,notes,s.master,h!=null]);
  if(last===key)return;last=key;
  path.replaceChildren();
  const add=(parent,tag,cls,text)=>{
   const el=document.createElement(tag);el.className=cls;el.textContent=text;parent.append(el);return el;
  };
  add(path,'strong','fxTitle',title);
  add(path,'small','',h?'DX host · Model 64':'XG · MIDI settings');
  const line=add(path,'div','fxLine','');
  for(const name of [p.source,...chain,'Sends'])add(line,'span','',name);
  const branches=add(path,'div','fxBranches','');
  for(const [name,algorithm,value,ret,on] of sends){
   const row=add(branches,'div','fxRow'+(on&&value&&ret!==0?'':' off'),'');
   add(row,'b','',name);add(row,'span','',algorithm+(on?'':' · Bypass'));
   const read=add(row,'div','fxValue',value+(ret===null?'':' / '+ret));
   read.title='Send / Return · 0–127';read.style.setProperty('--level',value/127*100+'%');
  }
  if(notes.length)add(path,'small','fxNotes',notes.join(' · '));
  add(path,'div','fxOut','Mix → Master EQ · '+(s.master.some(Boolean)?s.master.map(db).join(' / ')+' dB':'Flat')+' → Stereo out');
  add(path,'small','','Send / Return · 0–127     •     Effect IDs in hex     •     Green dot = recent note');
 }
 const clear=()=>{state=null;pinned=false;selected=0;status.textContent='Idle';draw()};
 clear();
 return {clear,stop(){if(state){status.textContent='Last frame';for(const p of state.rows)p.hit=false;draw()}},
  update(s){if(!s){status.textContent='Waiting for routing data';return}state=s;
   if(!pinned){const i=s.rows.findIndex(p=>p.used);if(i>=0){selected=i;pinned=true}}
   status.textContent='Live · '+s.rows.filter(p=>p.used).length+' / 16 parts used';if(root.open)draw();
  },refresh:draw};
}
