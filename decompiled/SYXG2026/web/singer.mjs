// Original singing monitor. The phoneme register is a sequence selection,
// not a speech recognizer. The vowel hints are inferred from SG demo data.
const vowels=['','A','I','U','E','O'];
const note=n=>['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'][n%12]+(Math.floor(n/12)-1);
const portrait=`<svg viewBox="0 0 360 324" role="img" aria-label="Animated studio vocalist with headphones">
<defs>
 <linearGradient id="hair" x2=".3" y2="1"><stop stop-color="#ff94ac"/><stop offset=".54" stop-color="#e55380"/><stop offset="1" stop-color="#823874"/></linearGradient>
 <linearGradient id="shell" x2="1" y2=".3"><stop stop-color="#85ffdf"/><stop offset="1" stop-color="#338497"/></linearGradient>
 <pattern id="mesh" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M0 0L5 5M5 0L0 5" stroke="#76959e" stroke-width=".9"/></pattern>
</defs>
<circle cx="169" cy="159" r="141" fill="#24314f" stroke="#4b5175"/>
<circle cx="169" cy="159" r="127" fill="none" stroke="#757497" stroke-dasharray="2 10" stroke-width="4"/>
<g fill="#9efadb"><path d="M35 98l3 12 11 4-11 3-3 12-3-12-12-3 12-4Z"/><path d="M303 50l3 10 10 3-10 3-3 10-3-10-10-3 10-3Z"/></g>
<g stroke="#17192e" stroke-width="4" stroke-linejoin="round" stroke-linecap="round">
<path fill="#293a54" d="M61 325Q65 269 125 259L211 259Q276 267 282 325"/>
<path fill="#ffc7ac" d="M140 221L139 264L170 300L202 264L198 220Z"/>
<path fill="#63dcca" d="M85 325L88 277L132 253L170 298L205 253L253 277L254 325"/>
<path fill="#233348" d="M109 267L141 296L171 303L195 296L233 269L211 325H129Z"/>
<g id="sgHead">
<path fill="url(#hair)" d="M71 168Q40 90 108 49Q172 2 239 49Q282 82 275 162Q261 230 283 253L236 244L245 270L182 248L92 270L99 243L53 251Q79 215 71 168Z"/>
<path fill="#ffc9ad" d="M89 133Q113 57 179 63Q255 79 254 159L247 196Q239 235 177 250Q122 243 103 204Z"/>
<path fill="url(#hair)" d="M74 190Q45 86 119 49Q165 17 230 48Q283 71 269 179Q243 148 238 108Q212 134 181 134L192 104Q165 138 128 144L140 117Q100 144 104 189Z"/>
<path fill="none" stroke="#ffc1c6" stroke-width="6" d="M103 106Q119 79 147 73M164 67L177 65"/>
<path fill="none" stroke="#13182e" stroke-width="17" d="M74 162C46 -29 291 -27 268 168"/>
<path fill="none" stroke="url(#shell)" stroke-width="7" d="M74 157C46 -32 291 -30 268 160"/>
<rect x="248" y="134" width="35" height="70" rx="17" fill="#222d46"/>
<rect x="261" y="142" width="24" height="53" rx="11" fill="url(#shell)"/>
<rect x="67" y="133" width="42" height="77" rx="18" fill="#34435d"/>
<rect x="57" y="141" width="34" height="60" rx="15" fill="url(#shell)"/>
<path d="M69 159V181M77 154V186" stroke="#16485a" stroke-width="3"/>
<path d="M112 179Q129 187 146 174M204 173Q219 186 237 175" stroke-width="5" fill="none" id="sgEyes"/>
<path d="M118 157Q128 149 143 152M205 152Q219 147 230 154" stroke="#883e54" stroke-width="3" fill="none"/>
<path d="M174 177L168 188L176 191" fill="none" stroke="#de866c" stroke-width="2"/>
<path d="M116 196L136 194M213 194L230 195" stroke="#fa957f" stroke-width="8"/>
<g id="sgMouth" transform="translate(176 212)">
<ellipse rx="17" ry="14" fill="#60263f" stroke="#943f59" stroke-width="2"/>
<path d="M-11 8Q0 -1 11 8Q2 17 -11 8" fill="#ff8290" stroke="none"/>
<path d="M-11 -9Q0 -15 11 -9" stroke="white" stroke-width="4"/>
</g>
<path fill="#ffd993" d="M108 206L112 215L122 217L114 224L115 234L107 229L98 233L100 223L94 216L104 215Z"/>
</g>
<path d="M69 200Q44 260 85 324" fill="none"/>
<g transform="rotate(22 267 250)">
<rect x="259" y="245" width="19" height="102" rx="8" fill="#25354a"/>
<rect x="241" y="181" width="53" height="95" rx="24" fill="#172334"/>
<rect x="245" y="185" width="45" height="63" rx="20" fill="url(#mesh)" stroke="#a1b8c0" stroke-width="3"/>
<path d="M244 218H291M243 249H292" stroke="#9bc9ce"/>
<circle id="sgLamp" cx="268" cy="261" r="5" fill="#84ffca" stroke="none"/>
</g></g></svg>`;

// 1024-sample Hann spectrum. Spectral maxima include pitch harmonics.
// No filter center frequency or bandwidth is inferred from a bin.
export function spectrum(wave){
 const n=1024,re=new Float64Array(n),im=new Float64Array(n);
 for(let i=0,j=0;i<n;i++){
  re[j]=wave[i]*(.5-.5*Math.cos(2*Math.PI*i/(n-1)));
  let bit=n>>1;
  while(j&bit){j^=bit;bit>>=1}
  j^=bit;
 }
 for(let len=2;len<=n;len*=2){
  for(let k=0;k<len/2;k++){
   const angle=-2*Math.PI*k/len,c=Math.cos(angle),s=Math.sin(angle);
   for(let a=k;a<n;a+=len){
    const b=a+len/2,r=re[b]*c-im[b]*s,t=re[b]*s+im[b]*c;
    re[b]=re[a]-r;im[b]=im[a]-t;re[a]+=r;im[a]+=t;
   }
  }
 }
 return re.slice(0,187).map((r,i)=>Math.hypot(r,im[i])/(32768*n/4));
}
const hex=n=>n.toString(16).padStart(2,'0').toUpperCase();
const db=x=>x>0?(20*Math.log10(x/32768)).toFixed(1):'−∞';
const level=x=>Math.min(1,Math.max(0,1+20*Math.log10(x||1e-8)/84));

export function createSinger(root){
 root.innerHTML=`<div class="sgTitle"><b>SG / FORMANT SINGING</b><strong></strong><span></span></div>
 <div class="sgBody"><div class="portrait">${portrait}</div><div class="sgRead">
 <small>VOICE PRESET</small><h2></h2>
 <div class="sgPair"><div><small>NOTE</small><b id="sgNote"></b></div><div><small>VELOCITY</small><b id="sgVel"></b></div><div><small>CODE · HEX</small><b id="sgPhone"></b></div></div>
 <div id="sgVowels">${vowels.slice(1).map(x=>'<i>'+x+'</i>').join('')}</div>
 <small>ESTIMATED VOWEL</small>
 <div class="sgCtl">${['Expression · 11','Modulation · 1','Volume · 7','Pitch bend'].map(n=>'<div><label>'+n+'</label><em><i></i></em><b></b></div>').join('')}</div>
 <div class="sgSeq"><small>PhoneSEQ · PHONE / DURATION · HEX</small><div id="sgBytes"></div></div>
 </div></div>
 <div class="sgPanel">
 <div><small>OSCILLATOR PEAKS · PRE-GATE</small>
 <div class="sgBanks">${['Tone','Noise'].map(n=>'<div><b>'+n+'</b>'+Array.from({length:8},(_,i)=>'<em><i></i><u>'+(i+1)+'</u></em>').join('')+'</div>').join('')}</div>
 <small id="sgLevels"></small></div>
 <div><small>SG SPECTRUM · 0–8 kHz</small><canvas id="sgSpec" width="640" height="156" aria-label="SG spectrum with smoothed outline"></canvas>
 <small id="sgMax"></small></div>
 </div>
 <div class="sgStrip"><small>NOTE &amp; EXPRESSION · 6 SEC</small><small>SG WAVE · PRE-FADER</small></div>
 <canvas id="sgHistory" width="1200" height="110" aria-label="Note and expression history and SG waveform"></canvas>`;
 const q=s=>root.querySelector(s),ctx=q('#sgHistory').getContext('2d'),spec=q('#sgSpec').getContext('2d');
 const meters=[...root.querySelectorAll('.sgBanks em')],controls=[...root.querySelectorAll('.sgCtl div')];
 let history=[],energy=0,previous='';
 function trace(s){
  const c=ctx;c.clearRect(0,0,1200,110);
  history.push([s.key?.note,s.cc?.[0]]);if(history.length>72)history.shift();
  const mid=12*Math.round((history.findLast(v=>v[0]!=null)?.[0]??60)/12);
  c.fillStyle='#314058';for(let y=10;y<110;y+=22)c.fillRect(0,y,1200,1);
  c.strokeStyle='#77eccc';c.lineWidth=2;c.beginPath();
  history.forEach(([n,cc],i)=>{
   const x=576-(history.length-i)*8;
   if(n!=null){c.fillStyle='#ffacbe';c.fillRect(x,Math.max(2,Math.min(98,50-(n-mid)*4)),8,6)}
   if(cc!=null)c.lineTo(x,103-cc*.75);
  });
  c.stroke();c.beginPath();
  for(let i=0;i<512;i++)c.lineTo(620+i*1.13,54-s.wave[512+i]*48/Math.max(120,s.peak));
  c.stroke();
  const bins=spectrum(s.wave);
  spec.clearRect(0,0,640,156);
  spec.fillStyle='#385166';for(let i=0;i<5;i++)spec.fillRect(i*159,0,1,156);
  spec.beginPath();spec.lineWidth=3;spec.strokeStyle='#ffb2c5';
  let max=1;
  bins.forEach((v,i)=>{
   if(i&&v>bins[max])max=i;
   const h=level(v)*154;
   spec.fillStyle='#58d3c9';spec.fillRect(i*3.42,156-h,2.6,h);
   let power=0;
   for(let k=-5;k<=5;k++)power+=(bins[i+k]||0)**2*(6-Math.abs(k));
   spec.lineTo(i*3.42,156-154*level(Math.sqrt(power/36)));
  });
  spec.stroke();
  q('#sgMax').textContent='STRONGEST BIN  '+(bins[max]>0.000063?Math.round(max*44100/1024)+' Hz':'—')+'   ·   43 Hz / BIN';
 }
 return function update(s){
  root.hidden=!s;
  if(!s){history=[];energy=0;previous='';return}
  const voiced=s.peak>4,ph=s.phoneme,vowel=vowels[ph]||'';
  energy=.25*energy+.75*Math.min(1,Math.sqrt(s.rms/600));
  const ch=s.key?.ch??Math.log2(s.mask&-s.mask);
  q('strong').textContent='CH '+String(ch+1).padStart(2,'0');
  q('span').textContent=voiced?'Singing':s.key?'Attack':'Rest';
  q('h2').textContent=s.name||'SG';
  q('#sgNote').textContent=s.key?note(s.key.note):'—';
  q('#sgVel').textContent=s.key?.velocity??'—';
  q('#sgPhone').textContent=(voiced||s.key)&&ph?hex(ph):'—';
  root.querySelectorAll('#sgVowels i').forEach(i=>i.classList.toggle('lit',voiced&&i.textContent===vowel));
  const width=[.82,1,.99,.48,.96,.68][ph]??.78;
  const height=[.65,1,.39,.62,.6,.95][ph]??.68;
  q('#sgMouth').style.transform='translate(176px,212px) scale('+width+','+(.07+energy*height*1.18)+')';
  q('#sgHead').style.transform='translateY('+(-energy*5)+'px) rotate('+((s.key?.note??60)-60)*.16+'deg)';
  q('#sgLamp').setAttribute('fill',voiced?'#75ffd2':'#47566d');
  q('#sgEyes').setAttribute('d',voiced?'M112 179Q129 187 146 174M204 173Q219 186 237 175':'M116 177Q129 166 144 177M205 177Q219 166 235 177');
  controls.forEach((row,i)=>{
   const value=s.cc?.[[0,1,3,2][i]],bar=row.querySelector('i'),bend=i===3;
   const raw=value==null?0:value-(bend?8192:0);
   row.querySelector('b').textContent=value==null?'—':raw;
   bar.style.width=Math.abs(raw)*100/(bend?16384:127)+'%';
   bar.style.left=(bend?50+Math.min(raw,0)*100/16384:0)+'%';
  });
  const seq=s.sequence??[],id=s.part+":"+seq.join()+':'+ph+':'+voiced;
  if(id!==previous){
   previous=id;const box=q('#sgBytes');box.textContent=seq.length?'P'+hex(s.part)+'  ':'—';
   for(let i=0;i<seq.length;i+=2){
    const tag=document.createElement('b');
    const special=i+1===seq.length;
    tag.textContent=special?'SP '+hex(seq[i]):hex(seq[i])+' / '+hex(seq[i+1]);
    tag.title=special?'Special symbol':'Phone '+seq[i]+' · duration code '+seq[i+1];
    if(!special&&voiced&&ph===seq[i])tag.className='match';
    box.append(tag);
   }
  }
  meters.forEach((m,i)=>{
   const peak=s.lanes?.[i]??0;
   m.firstChild.style.height=100*level(peak/32768)+'%';
   m.title=(i<8?'Tone ':'Noise ')+(1+i%8)+' · '+peak+' peak';
  });
  q('#sgLevels').textContent='RMS '+db(s.rms)+'  ·  PEAK '+db(s.peak)+' dBFS';
  trace(s);
 };
}
