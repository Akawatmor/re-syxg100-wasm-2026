import fs from 'node:fs';
import {XglPart} from './web/xgl.mjs';

const root = new URL('../../build/xg-analysis/', import.meta.url);
const read = file => fs.readFileSync(new URL(file, root));
const xgl = await WebAssembly.compile(read('web/xgl.wasm'));
const keyboard = Buffer.concat(['lookup.bin', 'init.raw'].map(file => read('xgl/' + file)));
const template = new XglPart({xgl, keyboard});
const table = 0xa7000 + 0x1419c0;
const waveAddress = 0x201f0910;
const marker = Buffer.alloc(4);
marker.writeUInt32LE(waveAddress);
const state = part => Buffer.from(part.a.memory.buffer, part.a.xgl_data(part.p), keyboard.length);

const descriptors = new Map();
for (let offset = 0x9ce8c; offset < 0xa69f0; offset += 4) {
  const at = table + offset;
  const key = [keyboard.readUInt32LE(at)*4, keyboard.readUInt32LE(at+4), keyboard.readUInt32LE(at+8)].join(',');
  const matches = descriptors.get(key) ?? [];
  matches.push(offset);
  descriptors.set(key, matches);
}

function readWaves(part) {
  const memory = state(part);
  let offset = 0xa7000;
  const waves = [];
  while ((offset = memory.indexOf(marker, offset + 1)) >= 0 && offset < table) {
    if (offset % 4 || memory.readUInt32LE(offset-12) > 12) continue;
    const wave = [4,8,12].map(n => memory.readUInt32LE(offset+n));
    const candidates = descriptors.get(wave.join(','));
    if (!candidates || !wave[0]) continue;
    const sample = Buffer.alloc(12);
    sample.writeUInt32LE(waveAddress+wave[0],0);
    sample.writeUInt32LE(wave[1],4);
    sample.writeUInt32LE(wave[2],8);
    let step = null;
    let sampler = offset;
    while ((sampler = memory.indexOf(sample,sampler+4)) >= 0 && sampler < table) {
      const candidate = memory.readInt32LE(sampler+0xac);
      if(candidate>0 && candidate<0x200000){step=candidate;break;}
    }
    waves.push({candidates, offset, step});
  }
  return waves;
}
function probe({msb,lsb,pc}, region, note, velocity) {
  const part = new XglPart({}, 0, template);
  try {
    if (region) {
      const {voice, element, size} = region;
      const memory = state(part);
      memory[voice+2] = 1;
      keyboard.copy(memory, voice+16, element, element+size);
      memory[voice+16] = 0;
    }
    part.midi(176, 0, msb);
    part.midi(176, 32, lsb);
    part.midi(192, pc, 0);
    part.midi(144, note, velocity);
    if(part.a.xgl_half(part.p,0))throw Error("XGL probe fault");
    const initial = readWaves(part);
    let later=initial;
    for(let block=0;block<160 && later.some(w=>!w.step);block++){
      if(part.a.xgl_half(part.p,1))throw Error('XGL probe fault');
      later=readWaves(part);
    }
    return initial.map(a => ({
      candidates:a.candidates,
      step: later.find(b=>b.offset===a.offset)?.step ?? a.step
    }));
  } finally {part.close();}
}
function regions(record) {
  const voice=table+keyboard.readUInt32LE(table+0x9740+4*record);
  const elements=[];
  let element=voice+16;
  for(let i=0;i<keyboard[voice+2];i++){
    const size=12+16*keyboard[element+1];
    const header=Array.from(keyboard.subarray(element,element+12));
    const zones=[];
    for(let offset=element+12;offset<element+size;offset+=16){
      const [hi,lo,max,min]=keyboard.subarray(offset,offset+4);
      if(lo>hi||min>max||max>127||hi>127)continue;
      zones.push({lo,hi,min,max,wave:keyboard.readUInt32LE(offset+12)});
    }
    elements.push({voice,element,size,header,zones});
    element+=size;
  }
  return elements;
}
try {
  const rows = JSON.parse(read('addresses.json')).filter(row=>!row.mu);
  const output = [];
  for(const row of rows){
    if(process.argv[2] && row.record!==Number(process.argv[2]))continue;
    if(row.msb===127||row.msb===120){
      const keys=[];
      for(let note=0;note<128;note++){
        const waves=probe(row,null,note,110);
        if(waves.length)keys.push({note,waves});
      }
      output.push({...row,keys});
    }else{
      const elements=regions(row.record);
      for(const region of elements)for(const zone of region.zones){
        const note=Math.floor((zone.lo+zone.hi)/2);
        const velocity=Math.floor((zone.min+zone.max)/2);
        Object.assign(zone,{note,velocity,waves:probe(row,region,note,velocity)});
      }
      output.push({...row,elements});
    }
  }
  const name=process.argv[2] ? 'panel-regions-'+process.argv[2]+'.json' : 'panel-regions.json';
  fs.writeFileSync(new URL(name,root),JSON.stringify(output,null,2));
  for(const row of output)console.log(row.name,row.keys?.length??row.elements.map(e=>e.zones.map(z=>z.waves.length).join('')).join(' '));
} finally {template.close();}
