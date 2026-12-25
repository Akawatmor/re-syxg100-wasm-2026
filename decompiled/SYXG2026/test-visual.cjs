const {chromium}=require('playwright');
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');

const work=path.resolve('build/xg-analysis');
const root=path.join(work,'web-next');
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
    browser=await chromium.launch({channel:'chrome',timeout:15000,headless:true,args:['--mute-audio']});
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
    if(!songs.length)songs.push(path.join(work,'reference/test.mid'));
    for(const song of songs){
      await page.locator('#file').setInputFiles(song);
      await page.locator('#play').click();
      const count=/8[.]mid/i.test(song)?8:5;
      await page.waitForFunction(n=>document.querySelectorAll('#voices article:not(.idle)').length===n,count,{timeout:25000});
      await page.waitForTimeout(740);
      console.log(await page.locator('#voices article').allTextContents());
      assert(requested.has('vl-art.json'));
      assert.equal(await page.locator('[data-art="original"]').count(),count);
      const first=await page.locator('#voices canvas').first().evaluate(c=>c.toDataURL());
      await page.screenshot({path:path.join(work,'visual-'+count+'.png')});
      await page.waitForTimeout(280);
      assert.notEqual(first,await page.locator('#voices canvas').first().evaluate(c=>c.toDataURL()));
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
      if(/pvl8[.]mid$/i.test(song))assert.equal(stats.profile.peakSoundingPvl,8);
      if(/pvl4[.]mid$/i.test(song))assert.equal(stats.profile.peakSoundingPvl,4);
      if(/PRckStar[.]mid$/i.test(song))assert.equal(stats.profile.peakSoundingPvl,5);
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
    await browser?.contexts()[0]?.close();
    await browser?.close();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
