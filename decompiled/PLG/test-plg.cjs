const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),http=require('node:http');
const root=path.resolve(__dirname,'../../example/web');
const server=http.createServer((req,res)=>{
 const name=req.url.slice(1)||'index.html';if(name==='favicon.ico'){res.writeHead(204).end();return}
 if(!/^[a-z0-9.-]+$/i.test(name)||name.endsWith('.bin')||!fs.existsSync(path.join(root,name))){res.writeHead(404).end();return}
 res.setHeader('Content-Type',({'.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm','.html':'text/html'})[path.extname(name)]||'application/octet-stream');
 fs.createReadStream(path.join(root,name)).pipe(res)
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({timeout:15000,channel:'chrome',headless:true,args:['--mute-audio']});
 try{
 const page=await browser.newPage();
 page.on('pageerror',e=>console.log('pageerror',e.message));
 page.on('console',e=>{if(e.type()==='error')console.log(e.text().slice(0,250))});
 await page.addInitScript(()=>{
 const W=Worker;window.logs=[];window.peak=0;
 window.Worker=class extends W{constructor(...args){super(...args);this.addEventListener('message',({data})=>{if(data.done||data.error||data.cards)window.logs.push(data);
 if(data.trace)for(const v of data.trace)window.peak=Math.max(window.peak,Math.abs(v))})}
 postMessage(data,ports){if(data.file)data.trace=true;super.postMessage(data,ports)}}
 });
 await page.goto('http://127.0.0.1:'+server.address().port);
 for(const k of ['an','dx'])await page.setInputFiles('#'+k+'Rom',process.env[k.toUpperCase()+'_ROM']||fs.readFileSync(path.resolve(__dirname,'../../../s-mu2000/S-MU2000 EX PLG - AP AN Live/S-MU2000 EX PLG.vst3/Contents/Resources/'+k+'-rom.txt'),'utf8').trim());
 await page.setInputFiles('#file',path.join(root,'plg-demo.mid'));
 await page.click('#play');
 const tick=setInterval(async()=>{try{console.log(await page.evaluate(()=>[document.querySelector('#status').textContent,logs.length,peak]))}catch{}},5000);tick.unref();
 await page.waitForFunction(()=>document.querySelector('#stop').disabled,null,{timeout:120000});
 clearInterval(tick);const r=await page.evaluate(()=>({status:document.querySelector('#status').textContent,logs,peak}));console.log(JSON.stringify(r));
 assert.match(r.status,/Finished/);assert(r.peak>0&&r.peak<1.1);
 const stats=r.logs.at(-1);assert(stats.profile.ANPeak>0&&stats.profile.DXPeak>0);assert.equal(stats.underruns,0);
 }finally{await Promise.race([browser.close(),new Promise(r=>setTimeout(r,5000))])}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{server.closeAllConnections();server.close();setTimeout(()=>process.exit(process.exitCode||0),200)});


