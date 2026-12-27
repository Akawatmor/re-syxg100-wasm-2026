class XgOutput extends AudioWorkletProcessor {
  constructor({processorOptions:{module}}) {
    super();
    const a=this.a=new WebAssembly.Instance(module).exports;
    const p=this.p=a.rate_create(sampleRate);
    if(!p)throw Error('Unsupported output sample rate');
    this.src=new Float32Array(a.memory.buffer,a.rate_input(p),4096);
    this.dst=new Float32Array(a.memory.buffer,a.rate_output(p),4096);
    // Keep eight transferred blocks on the consumer side. The render
    // worker cannot answer port messages while inside synchronous WASM.
    this.pending=[];this.endReceived=false;
    this.guard=1;this.release=1-Math.exp(-1/(sampleRate*.1));
    this.monitors=[];this.outstanding=0; this.started=false; this.eof=false;
    this.missing=0;this.underruns=0; this.frames=0;
    this.port.onmessage=({data})=>{
      if(this.endReceived)return;
      this.outstanding--;
      if(data.monitor)this.monitors.push(data.monitor);
      if(data.pcm)this.pending.push(data.pcm);
      if(data.end)this.endReceived=true;
      this.feed();
      this.request();
    };
    this.request();
  }
  feed(){
    const a=this.a,p=this.p;
    while(this.pending.length&&a.rate_room(p)>=this.pending[0].length/2){
      const pcm=this.pending.shift(),n=pcm.length/2;
      if(!Number.isInteger(n)||n<1||n>2048)throw Error('Invalid stereo block');
      this.src.set(pcm);
      if(a.rate_push(p,n)!==n)throw Error('XG output overflow');
    }
    if(this.endReceived&&!this.pending.length&&!this.eof){
      this.eof=true;a.rate_end(p);
    }
    if(this.endReceived||this.pending.length>=6)this.started=true;
  }
  request(){
    const target=8+Math.floor(this.a.rate_room(this.p)/2048);
    while(!this.endReceived&&this.pending.length+this.outstanding<target){
      this.outstanding++;this.port.postMessage('read');
    }
  }
  process(_,outputs){
    const [l,r]=outputs[0];
    if(!this.started){if(this.underruns)this.missing+=l.length;return true;}
    const n=this.a.rate_pull(this.p,l.length);
    // Resampling can create fresh overshoots after the source master.
    for(let i=0;i<n;i++){
      const a=this.dst[2*i],b=this.dst[2*i+1],peak=Math.max(Math.abs(a),Math.abs(b));
      if(!Number.isFinite(peak)){l[i]=r[i]=0;continue}
      const target=peak > 0.89125094 ? 0.89125094/peak : 1;
      this.guard=Math.min(target,this.guard+(1-this.guard)*this.release);
      l[i]=a*this.guard;r[i]=b*this.guard;
    }
    this.frames+=n;
    while(this.monitors.length&&this.monitors[0].frame*sampleRate<=this.frames*44100)
      this.port.postMessage({monitor:this.monitors.shift()});
    if(n<l.length){
      l.fill(0,n);r.fill(0,n);
      if(this.eof){this.port.postMessage({done:true,frames:this.frames,underruns:this.underruns,missingFrames:this.missing});return false;}
      this.missing+=l.length-n;this.underruns++;this.started=false;
    }
    this.feed();this.request();return true;
  }
}
registerProcessor('xg-output',XgOutput);
