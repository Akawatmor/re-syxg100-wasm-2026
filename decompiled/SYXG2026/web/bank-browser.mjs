import {banks,findVoice,label} from './an-xg.mjs';

function title({kind,msb,lsb}){
  if(msb===36)return ['Preset 1','Preset 2','User · factory defaults'][lsb];
  if(msb===35)return ['User · factory defaults','Preset 1','Preset 2'][lsb];
  if(msb===67)return 'DX effects';
  if(msb===100&&lsb===97)return 'XG/B · ROM only';
  return kind+' XG/'+(msb<90?'A':'B');
}
export function bankBrowser(preview){
 const root=document.getElementById('library'),panels={};
 for(const kind of ['AN','DX']){
  const all=banks.filter(b=>b.kind===kind),voices=all.flatMap(b=>b.voices);
  const pane=document.createElement('article');
  pane.className='bankPanel';pane.id=kind+'Library';
  pane.innerHTML=`<h3>PLG150-${kind} <small>${all.length} banks · ${voices.length.toLocaleString('en-US')} addresses</small></h3>
    <label>Bank · MSB / LSB<select class="bank"></select></label>
    <label>Search all ${kind} banks<input class="search" type="search" placeholder="Voice name or MSB/LSB/PC"></label>
    <label>Voice · PC 0–127<select class="voice" size="5"></select></label>
    <small class="selection" aria-live="polite"></small>
    <div class="bankActions"><button type="button" class="audition">Preview</button><label><input type="checkbox" class="pin">Use on channel</label></div>
    <small class="live">No active part</small>`;
  root.append(pane);
  const get=s=>pane.querySelector('.'+s),bank=get('bank'),search=get('search'),voice=get('voice'),pin=get('pin'),play=get('audition');
  const part=document.getElementById(kind.toLowerCase()+'Part');
  const key=v=>[v.msb,v.lsb,v.pc].join('/');
  const selected=()=>voice.value?findVoice(...voice.value.split('/').map(Number)):null;
  for(const b of all)bank.add(new Option(`${b.msb} / ${b.lsb} · ${title(b)} (${b.voices.length})`,b.msb+'/'+b.lsb));
  if(kind==='DX')bank.value='35/1';
  function show(){
    const v=selected();
    play.disabled=!v;pin.disabled=!v||part.value==='0';
    if(pin.disabled)pin.checked=false;
    if(v)bank.value=v.msb+'/'+v.lsb;
    get('selection').textContent=v?label(v)+(kind==='AN'&&!(v.msb===36&&v.lsb<2)?' → 36/'+(v.preset>>7)+'/'+(v.preset&127):''):'No matching voices';
    pin.parentElement.title=part.value==='0'?'Select a MIDI channel above first':'Keep this voice during song playback';
  }
  function populate(){
    const q=search.value.trim().toLowerCase(),old=voice.value;
    const list=q?voices.filter(v=>v.name.toLowerCase().includes(q)||key(v).includes(q)):all.find(b=>b.msb+'/'+b.lsb===bank.value).voices;
    voice.replaceChildren(...list.map(v=>new Option((q?key(v):String(v.pc).padStart(3,'0'))+'   '+v.name,key(v))));
    if(list.length)voice.value=list.some(v=>key(v)===old)?old:key(list[0]);
    show();
  }
  bank.onchange=()=>{search.value='';populate()};
  search.oninput=populate;voice.onchange=show;part.addEventListener('change',show);
  play.onclick=()=>{if(selected())preview(selected())};
  panels[kind]={choice:()=>pin.checked?selected():null,live:get('live')};
  populate();
 }
 return {
  choices:()=>Object.fromEntries(Object.entries(panels).map(([k,v])=>[k,v.choice()])),
  busy:state=>{root.disabled=state},
  monitor(parts=[]){
   for(const k of ['AN','DX']){
    const lines=parts.filter(v=>v.kind===k).map(v=>'Ch '+(v.ch+1)+' · '+label(v));
    panels[k].live.textContent=lines.join('  /  ')||'No active part';
   }
  }
 };
}
// Audition through the same SMF parser, renderer, mixer and AudioWorklet.
export function previewMidi(v){
 const tr=[0,176,0,v.msb,0,176,32,v.lsb,0,192,v.pc,96,144,60,100,0x85,0x50,128,60,0,0,255,47,0];
 return new Blob([Uint8Array.from([77,84,104,100,0,0,0,6,0,0,0,1,1,224,77,84,114,107,0,0,0,tr.length,...tr])]);
}

