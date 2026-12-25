const {chromium}=require('playwright');
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');

const work=path.resolve('build/xg-analysis');
const root=fs.existsSync(path.join(work,'web-next','sg.wasm'))?path.join(work,'web-next'):path.resolve('example/web');
fs.mkdirSync(work,{recursive:true});
const requested=new Set();
const mime={'.wasm':'application/wasm','.js':'text/javascript','.mjs':'text/javascript',
  '.html':'text/html','.json':'application/json'};
const server=http.createServer((req,res)=>{
  const name=req.url.slice(1)||'index.html';
  if(!/^[a-z0-9.-]+$/i.test(name)){res.writeHead(404).end();return;}
  requested.add(name);
  const file=path.join(root,name);
  if(!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404).end();return;}
  res.setHeader('Content-Type',mime[path.extname(name)]||'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
async function main(){
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser=await chromium.launch({channel:'chrome',timeout:60000,headless:true,args:['--mute-audio']});
    const page=await browser.newPage({viewport:{width:1440,height:940}});
    const errors=[];
    page.on('pageerror',err=>{errors.push(err.message);console.log(err.message)});
    await page.addInitScript(()=>{
      const RealWorker=window.Worker;
      window.renderStats=[];
      window.Worker=class extends RealWorker{
        constructor(...args){
          super(...args);
          this.addEventListener('message',({data})=>{if(data.done)window.renderStats.push(data);});
        }
      };
    });
    await page.goto('http://127.0.0.1:'+server.address().port);
    const songs=process.argv.slice(2);
    if(!songs.length)songs.push(path.resolve('example/SG_mura.MID'));
    for(const song of songs){
      await page.locator('#file').setInputFiles(song);
      await page.locator('#play').click();
      await page.waitForFunction(()=>document.querySelector('#singer span').textContent==='Singing',null,{timeout:35000});
      const frames=[];
      for(let i=0;i<19;i++){
        frames.push(await page.evaluate(()=>[document.querySelector('#singer h2').textContent,document.querySelector('#sgNote').textContent,document.querySelector('#sgPhone').textContent,document.querySelector('#sgMouth').style.transform]));
        if(i===4){
          await page.screenshot({path:path.join(work,'sg-formant.png'),fullPage:true});
          assert(await page.locator('#sgBytes b').count()>0);
          assert.equal(await page.locator('.sgBanks em').count(),16);
          assert(await page.locator('#sgMax').textContent().then(t=>t.includes('Hz')));
          assert(await page.locator('.sgBanks i').evaluateAll(items=>items.some(i=>parseFloat(i.style.height)>0)));
        }
        await page.waitForTimeout(150);
      }
      console.log(frames[3],new Set(frames.map(f=>f[2])),new Set(frames.map(f=>f[3])).size);
      assert(frames.some(f=>f[0]==='F-NMusic'));
      assert(new Set(frames.map(f=>f[2])).size>=3);
      assert(new Set(frames.map(f=>f[3])).size>=4);
      assert.deepEqual(errors,[]);
      const play=page.locator('#play');
      await play.waitFor({state:'visible'});
      await page.waitForFunction(()=>!document.querySelector('#play').disabled,null,{timeout:240000});
      const info=await page.locator('#status').textContent();
      console.log(info);
      const stats=await page.evaluate(()=>window.renderStats.pop());
      console.log(JSON.stringify(stats));
      assert.deepEqual(errors,[]);
      assert(stats.profile.workers>=1);
      assert(Math.abs(stats.profile.monitorTicks-stats.sourceFrames*12/44100)<2);
      assert.equal(stats.missingFrames,0);
      assert.equal(stats.underruns,0);

    }
    assert(![...requested].some(name=>name.startsWith('xgl')));
  }catch(error){
    console.error(error);
    process.exitCode=1;
  }finally{
    server.close();
    server.closeAllConnections();
    const deadline=setTimeout(()=>{
      console.error('Chrome shutdown timed out after 60 seconds');
      process.exit(1);
    },60000);
    deadline.unref();
    await browser?.contexts()[0]?.pages()[0]?.close({runBeforeUnload:false});
    await browser?.close();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
