// Convert one AP part to a firmware register stream. The probe only receives MIDI.
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {parseMidi} from '../../../example/web/smf.mjs';
const [midi,channel,romRoot,directory,probe='target/ap-dsr/ap-live.exe']=process.argv.slice(2);
const ch=Number(channel)-1;
if(!Number.isInteger(ch)||ch<0||ch>15||!directory)throw Error('Expected song.mid channel(1..16) ROM-root output-directory [AP probe]');
const {events,frames}=parseMidi(Uint8Array.from(fs.readFileSync(midi)).buffer);
const pre=88200,lines=[],append=(at,bytes)=>{for(const b of bytes)lines.push(at+' '+b)};
append(44100,[240,67,16,76,112,7,0,0,247]);
append(50000,[176,0,32,176,32,1,192,0]);
let notes=0;
for(const {frame,bytes:b} of events){
 const op=b[0]&240;
 if(op===240){
 if(b[1]===67&&b[3]===76&&b[4]===8&&b[5]===ch&&[1,2,3,26,27,28].includes(b[6]))
 append(pre+frame,b[6]===3?[192,b[7]]:[176,({1:0,2:32,26:73,27:75,28:72})[b[6]],b[7]]);
 continue;
 }
 if((b[0]&15)!==ch)continue;
 if(op===144&&b[2])notes++;
 append(pre+frame,[op,...b.slice(1)]);
}
if(!notes)throw Error('No Note On on selected AP channel');
const dir=path.resolve(directory);
fs.mkdirSync(dir,{recursive:true});
const schedule=path.join(dir,'schedule.txt');
fs.writeFileSync(schedule,lines.join('\n')+'\n');
const env={...process.env,AP_TRACE:'registers.csv',AP_PCM:'1',AP_SCHEDULE:schedule};
delete env.SMU_AP_RX_HEX;
const result=spawnSync(path.resolve(probe),['plgap','-rompath',path.resolve(romRoot),'-video','none','-sound','none','-window','-skip_gameinfo','-nothrottle','-seconds_to_run',String(Math.ceil((pre+frames)/44100)+1),'-cfg_directory','cfg'],{cwd:dir,env,windowsHide:true,stdio:'inherit'});
if(result.status!==0)throw result.error||Error('Firmware render failed '+result.status);
const rows=fs.readFileSync(path.join(dir,'registers.csv'),'utf8').trim().split(/\r?\n/);
const out=Buffer.alloc(52+rows.length*8);out.write('APRG');out.writeUInt32LE(2,4);out.writeUInt32LE(pre,8);out.writeUInt32LE(frames,12);
out.writeUInt32LE(ch,16);
createHash('sha256').update(fs.readFileSync(midi)).digest().copy(out,20);
let keys=0;
for(let i=0;i<rows.length;i++){
 const [time,chip,lane,slot,data]=rows[i].split(',').map((s,j)=>parseInt(s,j>=3?16:10));
 const k=52+i*8;
 out.writeUInt32LE(time,k);out[k+4]=chip*32+lane;out[k+5]=slot;out.writeUInt16LE(data,k+6);
 if(slot===0)keys++;
}
if(!keys)throw Error('AP firmware never committed a note');
fs.writeFileSync(path.join(dir,'part.apreg'),out);
console.log({notes,keys,frames,bytes:out.length});


