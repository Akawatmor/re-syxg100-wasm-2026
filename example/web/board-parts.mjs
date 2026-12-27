export function boardParts(root,gains,send,inspect){
 gains.cards={};
 const panels=['DX','AN'].map(kind=>{
  const panel=document.createElement('div');
  panel.className='boardPart '+kind;
  panel.innerHTML=`<div class="boardHead"><b>${kind}</b><select aria-label="${kind} Part"></select><button type="button">Show path</button></div>
   <small></small><fieldset>
   <label>Level<input type="range" min="0" max="200" value="100"><span></span></label>
   <label>Balance<input type="range" min="-100" max="100" value="0"><span></span></label>
   <button type="button" aria-pressed="false">Mute</button><button type="button">Reset</button></fieldset>`;
  root.append(panel);
  const select=panel.querySelector('select'),voice=panel.querySelector('small');
  const [level,pan]=panel.querySelectorAll('input'),[vl,vp]=panel.querySelectorAll('span');
  const [show,mute,reset]=panel.querySelectorAll('button');
  const field=panel.querySelector('fieldset');
  for(let ch=0;ch<16;ch++)select.add(new Option('Part '+String(ch+1).padStart(2,'0'),ch));
  let rows=[],manual=false,last='';
  const key=()=>kind+select.value;
  function display(){
   const part=rows[+select.value],active=part?.source===kind;
   voice.textContent=active?(part.voice||kind+' · PC '+part.pc):'No '+kind+' assigned to this Part';
   show.disabled=!active;
   vl.textContent=level.value+'%';
   vp.textContent=+pan.value?(+pan.value<0?'L ':'R ')+Math.abs(+pan.value):'Center';
   mute.textContent=mute.ariaPressed==='true'?'Unmute':'Mute';
  }
  function load(){
   const v=gains.cards[key()];
   level.value=v?.level??100;pan.value=v?.balance??0;mute.ariaPressed=String(!!v?.mute);display();
  }
  function save(){
   gains.cards[key()]={level:+level.value,balance:+pan.value,mute:mute.ariaPressed==='true'};
   display();send();
  }
  level.oninput=pan.oninput=save;
  mute.onclick=()=>{mute.ariaPressed=String(mute.ariaPressed!=='true');save()};
  reset.onclick=()=>{delete gains.cards[key()];load();send()};
  select.onchange=()=>{manual=true;load()};
  show.onclick=()=>inspect(+select.value);
  load();
  return {update(data){
   rows=data||[];
   const channels=rows.flatMap((p,i)=>p.source===kind?[i]:[]),id=channels.join(',');
   if(id!==last){
    last=id;
    for(const o of select.options)o.textContent='Part '+String(+o.value+1).padStart(2,'0')+(channels.includes(+o.value)?' •':'');
    if(!manual&&channels.length&&!channels.includes(+select.value)){select.value=channels[0];load()}
   }
   display();
  },lock(value){field.disabled=value},clear(){manual=false;this.update([])},load};
 });
 return {update:s=>panels.forEach(p=>p.update(s?.rows)),start(locked){panels.forEach(p=>{p.clear();p.lock(locked)})},
  stop(){panels.forEach(p=>p.lock(false))},reset(){gains.cards={};panels.forEach(p=>p.load());send()}};
}
