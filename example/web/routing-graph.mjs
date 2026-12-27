import {names} from './effect-names.mjs';
const colors=['#a2edc2','#77caff','#d0a6ff','#ffca82'];
const bus=['Dry','Reverb','Chorus','Variation'];
const hex=t=>[t>>7,t&127].map(n=>n.toString(16).toUpperCase().padStart(2,'0')).join(' ');
const name=t=>names[t]||hex(t);
const signed=v=>v>0?'+'+v:String(v);
export function routingGraph(container,select,hostName){
 let previous='',focus=-1;
 container.onclick=e=>{
  const item=e.target.closest('[data-part]');
  if(item)select(+item.dataset.part);
 };
 return (s,selected,all)=>{
  if(!s){previous='';focus=-1;container.replaceChildren();return}
  const routes=[];
  s.rows.forEach((p,ch)=>{
   const inserts=s.slots.flatMap((slot,i)=>slot.part===ch?[{...slot,i}]:[]);
   if(!(all||ch===selected||p.used||inserts.length||p.eq.some(Boolean)||p.host||!s.system&&s.target===ch))return;
   const blocks=[],h=p.host;
   if(h){
    blocks.push(['Voice EQ',h.insert?hostName(h.types[0]):'Insert bypass']);
    blocks.push(['Host sends · parallel','Rev '+(h.rev?p.send[1]:0)+' / Mod '+(h.cho?p.send[2]:0)]);
   }else if(p.source==='AWM2'){
    if(p.eq.some(Boolean))blocks.push(['Part EQ',p.eq.map(signed).join(' / ')+' dB']);
    for(const x of inserts)blocks.push(['INS '+(x.i+1)+(x.on?'':' · bypass'),name(x.type)]);
    if(!s.system&&s.target===ch)blocks.push(['Variation insert',name(s.types[2])]);
   }
   const sends=h?[null,0,0,0]:p.send.map((v,j)=>j===3&&!s.system?0:v);
   routes.push({ch,source:p.source,voice:p.voice||'PC '+p.pc,blocks,sends,host:!!h});
  });
  const key=JSON.stringify([routes,selected,s.types,s.returns,s.master,s.system,s.cross]);
  if(previous===key)return;previous=key;
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
  function el(tag,attrs,text,parent=svg){
   const node=document.createElementNS(ns,tag);
   for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);
   if(text!=null)node.textContent=text;
   parent.append(node);return node;
  }
  const width=Math.max(460,routes.length*150+175),step=(width-175)/routes.length;
  const top=88+Math.max(0,...routes.map(r=>r.blocks.length))*50;
  const count=s.system?4:3,base=top+count*44+14,height=base+86;
  svg.setAttribute('viewBox','0 0 '+width+' '+height);
  svg.setAttribute('role','img');svg.setAttribute('aria-label','Part routing to shared effects and master output');
  svg.style.cssText='display:block;margin:auto;width:100%;max-width:'+Math.round(width*1.46)+'px;min-width:'+width+'px';
  const line=(d,color='#658495')=>el('path',{d,fill:'none',stroke:color,'stroke-width':1.6});
  const text=(x,y,t,color='#dbeaf3',size=12,g)=>el('text',{x,y,fill:color,'text-anchor':'middle','font-size':size},t,g);
  function box(x,y,w,a,b,c,g){
   el('rect',{x:x-w/2,y,width:w,height:38,rx:6,fill:'#172f3c',stroke:c},null,g);
   text(x,y+15,a,c,12,g);text(x,y+30,b,'#e7f1f5',11,g);
  }
  const hub=width-86,mid=width/2;
  const used=bus.map((_,j)=>routes.some(r=>r.sends[j]>0||j===0&&r.host));
  if(s.system&&used[3]&&s.types[2]){if(s.cross[1])used[1]=true;if(s.cross[2])used[2]=true}
  if(used[2]&&s.types[1]&&s.cross[0])used[1]=true;
  for(let j=0;j<count;j++){
   const y=top+44*j,c=used[j]?colors[j]:'#71909e';
   line('M12 '+y+' H'+(hub-69),used[j]?c:'#304854');
   box(hub,y-19,138,j?bus[j]+' · '+s.returns[j-1]:'Direct',j?name(s.types[j-1]):'Dry / host mix',c);
   if(used[j]&&(!j||s.returns[j-1]&&s.types[j-1]))line('M'+(hub+69)+' '+y+' H'+(width-6)+' V'+base+' H'+mid,c);
  }
  let selectedX;
  for(const [i,r] of routes.entries()){
   const x=step*(i+.5)+6,active=r.ch===selected,c=({DX:'#e4b2ff',AN:'#ffc580'})[r.source]||(active?'#a2edc2':'#88afc6');
   if(active)selectedX=x;
   const g=el('g',{'data-part':r.ch,style:'cursor:pointer'});
   box(x,6,136,'Part '+String(r.ch+1).padStart(2,'0')+' · '+r.source,r.voice,c,g);
   let y=44;
   r.blocks.forEach(([a,b])=>{
    line('M'+x+' '+y+' v12',c);
    box(x,y+12,136,a,b,'#ffcb8e',g);y+=50;
   });
   const fork=top-32;
   line('M'+x+' '+y+' V'+fork,c);
   for(let j=0;j<count;j++){
    const v=r.sends[j];if(!v&&!(j===0&&r.host))continue;
    const dx=x+(j-(count-1)/2)*31,by=top+j*44;
    line('M'+x+' '+fork+' H'+dx+' V'+by,colors[j]);
    el('circle',{cx:dx,cy:by,r:4,fill:colors[j],stroke:'#10202b'});
    el('rect',{x:dx-13,y:by-23,width:26,height:15,rx:3,fill:'#10202b'});
    text(dx,by-12,r.host?'Mix':v,colors[j],11);
   }
  }
  line('M'+mid+' '+base+' v14',colors[0]);
  box(mid,base+14,240,'Master EQ',s.master.some(Boolean)?s.master.map(signed).join(' / ')+' dB':'Flat',colors[0]);
  text(mid,base+73,'▼  Stereo out',colors[0]);
  const offset=container.scrollLeft;
  container.replaceChildren(svg);
  container.scrollLeft=focus!==selected?Math.max(0,selectedX-container.clientWidth/2):offset;
  focus=selected;
 };
}
