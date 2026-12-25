import {rows} from './plg-catalog.mjs';
const byBank=new Map();
export const banks=rows.map(([kind,msb,lsb,data])=>{
  const voices=Object.entries(data).map(([pc,value])=>({
    kind,msb,lsb,pc:Number(pc),name:kind==='AN'?value[1]:value,
    preset:kind==='AN'?value[0]:undefined
  }));
  const bank={kind,msb,lsb,voices};
  byBank.set(msb*128+lsb,bank);
  return bank;
});
export function findVoice(msb,lsb,pc){
  if(![msb,lsb,pc].every(v=>Number.isInteger(v)&&v>=0&&v<128))return;
  return byBank.get(msb*128+lsb)?.voices.find(v=>v.pc===pc);
}
export function anPreset(msb,lsb,pc){return findVoice(msb,lsb,pc)?.preset}
export function label(v){return v.msb+'/'+v.lsb+' · PC '+v.pc+' · '+v.name}

