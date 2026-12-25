class XgOutput extends AudioWorkletProcessor {
  constructor({processorOptions:{module}}) {
    super();
    const a=this.a=new WebAssembly.Instance(module).exports;
    const p=this.p=a.rate_create(sampleRate);
    if(!p)throw Error('Unsupported output sample rate');
    this.src=new Float32Array(a.memory.buffer,a.rate_input(p),4096);
    this.dst=new Float32Array(a.memory.buffer,a.rate_output(p),4096);
    this.monitors=[];this.outstanding=0; this.started=false; this.eof=false;
    this.missing=0;this.underruns=0; this.frames=0;
    this.port.onmessage=({data})=>{
      if(this.eof)return;
      this.outstanding--;
      if(data.monitor)this.monitors.push(data.monitor);
      if(data.pcm){
        const n=data.pcm.length/2;
        if(!Number.isInteger(n)||n<1||n>2048)throw Error('Invalid stereo block');
        this.src.set(data.pcm);
        if(a.rate_push(p,n)!==n)throw Error('XG output overflow');
      }
      if(data.end){this.eof=true;a.rate_end(p);}
      if(this.eof||a.rate_room(p)<=4096)this.started=true;
      this.request();
    };
    this.request();
  }
  request(){
    while(!this.eof&&this.a.rate_room(this.p)>=(this.outstanding+1)*2048){
      this.outstanding++;this.port.postMessage('read');
    }
  }
  process(_,outputs){
    const [l,r]=outputs[0];
    if(!this.started){if(this.underruns)this.missing+=l.length;return true;}
    const n=this.a.rate_pull(this.p,l.length);
    for(let i=0;i<n;i++){l[i]=this.dst[2*i];r[i]=this.dst[2*i+1];}
    this.frames+=n;
    while(this.monitors.length&&this.monitors[0].frame*sampleRate<=this.frames*44100)
      this.port.postMessage({monitor:this.monitors.shift()});
    if(n<l.length){
      l.fill(0,n);r.fill(0,n);
      if(this.eof){this.port.postMessage({done:true,frames:this.frames,underruns:this.underruns,missingFrames:this.missing});return false;}
      this.missing+=l.length-n;this.underruns++;this.started=false;
    }
    this.request();return true;
  }
}
registerProcessor('xg-output',XgOutput);
