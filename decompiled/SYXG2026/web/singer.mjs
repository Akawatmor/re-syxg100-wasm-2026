// Original singing monitor. The phoneme register is a sequence selection,
// not a speech recognizer. The vowel hints are inferred from SG demo data.
const vowels=['','A','I','U','E','O'];
const note=n=>['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'][n%12]+(Math.floor(n/12)-1);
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
 <div class="sgBody"><div class="sgRead">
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
 let history=[],previous='';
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
  if(!s){history=[];previous='';return}
  const voiced=s.peak>4,ph=s.phoneme,vowel=vowels[ph]||'';
  const ch=s.key?.ch??Math.log2(s.mask&-s.mask);
  q('strong').textContent='CH '+String(ch+1).padStart(2,'0');
  q('span').textContent=voiced?'Singing':s.key?'Attack':'Rest';
  q('h2').textContent=s.name||'SG';
  q('#sgNote').textContent=s.key?note(s.key.note):'—';
  q('#sgVel').textContent=s.key?.velocity??'—';
  q('#sgPhone').textContent=(voiced||s.key)&&ph?hex(ph):'—';
  root.querySelectorAll('#sgVowels i').forEach(i=>i.classList.toggle('lit',voiced&&i.textContent===vowel));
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
