import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
const base = process.argv[2];
const read = name => readFileSync(join(base,name));
const mod = new WebAssembly.Module(read('pvl.wasm'));
assert.deepEqual(WebAssembly.Module.imports(mod),[]);
const api = new WebAssembly.Instance(mod).exports;
const mem = Buffer.from(api.memory.buffer);
const e = api.__heap_base.value;
const init=e+api.pvl_engine_size(), bank=init+0x16d9c0, audio=bank+396800, msg=audio+32768;
read('init.dat').copy(mem,init);
read('factory.pvl').copy(mem,bank);
const golden=JSON.parse(readFileSync(new URL('golden.json',import.meta.url)));
const check=ok=>assert.equal(ok,1,'fault 0x'+api.pvl_fault(e).toString(16));
const send=m=>check(api.pvl_midi(e,m));
const all = process.argv.includes('--all');
const hashes = process.argv.includes('--hashes');
let sum=0,failed=0,silent=0;
for (let program=0;program<(all?256:2);program++) {
    check(api.pvl_init(e,init,0x16d9c0,bank,396800));
    const actual=Buffer.alloc(149504);
    let offset=0;
    function render(n){
        check(api.pvl_audio(e,audio,n));
        for(let k=0;k<4;k++) mem.copy(actual,k*37376+offset,audio+8192*k,audio+8192*k+n*4);
        offset+=n*4;
    }
    send(0x2100b0);send(0x20b0|((program>>7)<<16));send(0xc0|((program&127)<<8));
    mem.set([0xf0,0x7f,0x7f,4,1,0x7f,0x7f,0xf7],msg);
    check(api.pvl_sysex(e,msg,8));
    check(api.pvl_prepare(e));
    render(256);send(0x663c90);render(2048);
    check(api.pvl_snapshot(e,0,msg));
    const name=mem.toString('ascii',msg,mem.indexOf(0,msg));
    assert.equal(mem[msg+15],60);
    send(0x5000e0);render(1024);
    [0x6002b0,0x140ab0,0x645bb0,0x645db0,0x645eb0].forEach(send);
    render(2048);
    check(api.pvl_snapshot(e,0,msg));
    assert.equal(mem[msg+15],60);
    assert.equal(mem[msg+1372],102);
    assert.equal(mem[msg+1373],96);
    assert.equal(mem.readUInt16LE(msg+1380),10240);
    send(0x3c80);render(2048);send(0x594390);render(1920);
    assert.equal(offset*4,actual.length);
    const sha=createHash('sha256').update(actual).digest('hex');
    assert.equal(sha,golden[program],name);
    if(hashes){sum+=actual.length/2; if(!actual.some(v=>v)) ++silent; continue;}
    const ref=read((all?'matrix/':'blocks/')+program+'.pcm');
    if (!ref.some(v=>v)) ++silent;
    let differences=0;
    for(let i=0;i<ref.length;i+=2) if(ref.readInt16LE(i)!==actual.readInt16LE(i)) ++differences;
    if (!all || differences) console.log({program,name, samples:ref.length/2, differences});
    sum+=ref.length/2;
    if (differences) failed++;
}

console.log({sum,failed,silent});
assert.equal(failed,0);
assert.ok(silent<(all?256:2));


// Check all six editable slots on the real MIDI path, including audio.
for(let slot=0;slot<6;slot++){
    const src=bank+(128+46+slot)*1550;
    check(api.pvl_init(e,init,0x16d9c0,bank,396800));
    check(api.pvl_user_patch(e,slot,src,1550));
    send(0x2100b0);send(0x220b0);send(0xc0|(slot<<8));
    check(api.pvl_prepare(e));send(0x663c90);check(api.pvl_audio(e,audio,2048));
    check(api.pvl_snapshot(e,0,msg));
    assert.equal(mem.toString('ascii',msg,mem.indexOf(0,msg)),mem.toString('ascii',src+163,src+173).trimEnd());
    assert.ok(mem.subarray(audio,audio+8192).some(v=>v));
}
console.log('PASS: six instrument slots via MSB 33 / LSB 2');
