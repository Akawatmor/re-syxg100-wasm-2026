import {Voice} from './web/midi.mjs';
import fs from 'node:fs';
const read=name=>Uint8Array.from(fs.readFileSync('build/xg-analysis/'+name)).buffer;
const init=read('web-next/init.dat'),bank=read('web-next/factory.pvl');
const modules=process.argv.slice(2).map(file=>new WebAssembly.Module(read(file)));
for(const i of [0,1,1,0]){
 const v=new Voice({pvl:modules[i],init,bank},0,false);
 const note=[144,60,100];
 v.prepare([[176,0,33],[176,32,0],[192,90]],note);
 v.send(note);
 for(let k=0;k<100;k++)v.render();
 const start=performance.now();
 for(let k=0;k<1600;k++)v.render();
 console.log(i,performance.now()-start,v.activeVoices());
}
