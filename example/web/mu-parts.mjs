// Share one read-only PCM bank between dry Parts. The current lifted engine
// stores writable XG RAM at HEAP, plus CPU state in its Rust Engine object.
// Only use this path for the known wasm32 layout. Other builds get a separate
// instance per Part. Never swap the main instance or allocator metadata.
export class DryParts {
  constructor(make){this.make=make}
  create(){
    if(!this.core){
      const core=this.make(),{a,p}=core;
      if(!a)return core;
      const rom=a.awm_data(p);
      const heap=a.awm_message(p)-0x201000,mem=a.memory.buffer;
      const view=new DataView(mem);
      if(heap-rom!==0x9700000||p-heap!==0x310008||
         view.getUint32(p+288,true)!==0x20144bf0||
         view.getUint32(p+324,true)!==rom)return core;
      this.core=core;
      this.live=[new Uint8Array(mem,p,352),new Uint8Array(mem,heap,0x1f0000),
        new Uint8Array(mem,rom+0x55000,0x2000)];
      this.initial=this.live.map(x=>x.slice());
    }
    const state=this.initial.map(x=>x.slice());
    const select=()=>{
      if(this.current===state)return;
      // OUT and STACK are call scratch. Save the allocated part of HEAP
      // including dynamic allocations up to Engine::xg_340aa's upper bound.
      const end=new DataView(this.live[0].buffer,this.live[0].byteOffset,352).getUint32(288,true)-0x20000000;
      const next=new DataView(state[0].buffer).getUint32(288,true)-0x20000000;
      const length=Math.min(0x1f0000,Math.max(0x145000,end,next));
      for(let i=0;i<this.live.length;i++){
        if(i===1){
          if(this.current)this.current[i].set(this.live[i].subarray(0,length));
          this.live[i].set(state[i].subarray(0,length));continue;
        }
        if(this.current)this.current[i].set(this.live[i]);
        this.live[i].set(state[i]);
      }
      this.current=state;
    };
    return {send:b=>{select();this.core.send(b)},block:()=>{select();return this.core.block()},close(){}};
  }
  close(){this.core?.close();this.core=this.live=this.current=this.initial=null}
}
