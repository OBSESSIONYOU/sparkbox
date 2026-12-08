import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {closeServer,launchChromium} from './helpers/chromium.mjs';

const root=resolve(process.env.SPARKBOX_TEST_ROOT||fileURLToPath(new URL(process.env.SPARKBOX_TEST_DIST==='1'?'../dist/':'../',import.meta.url)));
const keyword='深处搜索命中';
const tags=Array.from({length:9},(_,i)=>'资料标签'+i);
const description='开头 🧑🏽‍💻 中文。'+('这是前段资料说明。'.repeat(55))+keyword+' 结尾内容。';
const common={category:'资料',tags,source:'remote',visibility:'public',addedAt:'2026-11-20'};
const links=[{...common,id:'shared',title:'有长备注的收藏',url:'https://example.com/long',description}];
const notes=[{...common,id:'shared',type:'note',title:'相同标识的笔记',content:'笔记正文。'}];

async function fixture(viewport={width:1440,height:1000}){
  const errors=[],writes=[];
  const server=createServer(async(req,res)=>{
    const pathname=new URL(req.url,'http://127.0.0.1').pathname;
    if(pathname.startsWith('/api/')){
      if(req.method!=='GET')writes.push({path:pathname,method:req.method});
      const data=pathname==='/api/links'?{links}:pathname==='/api/notes'?{notes}:pathname==='/api/admin/preferences'?{preferences:{readingList:[],savedFilterViews:[]},version:1}:{authenticated:false,secrets:[]};
      res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(data));return;
    }
    try{const path=resolve(root,pathname==='/'?'index.html':pathname.slice(1));if(!path.startsWith(root+sep))throw Error('outside');res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'}[extname(path)]||'application/octet-stream'));res.end(await readFile(path));}catch{res.writeHead(404);res.end();}
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  let browser;
  try{
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await launchChromium({args:['--explicitly-allowed-ports='+server.address().port]});
    const context=await browser.newContext({viewport,serviceWorkers:'block'});
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await context.newPage();page.setDefaultTimeout(5000);page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin,{waitUntil:'networkidle'});await page.waitForFunction(()=>globalThis.__sparkboxRuntime?.state.notes.length===1&&!globalThis.__sparkboxRuntime.state.loadingRemote);
    return{page,errors,writes,async close(){await browser.close();await closeServer(server);}};
  }catch(e){await browser?.close();await closeServer(server);throw e;}
}

test('link excerpt shows a deep query match with highlight while retaining the full description',async()=>{
  const site=await fixture();try{
    const {page}=site;await page.locator('#searchInput').fill(keyword);
    const card=page.locator('.link-card:not(.note-card)[data-id="shared"]');
    await page.waitForFunction(()=>document.querySelector('.card-excerpt-snippet')?.textContent.includes('深处搜索命中'));
    const snippet=card.locator('.card-excerpt-snippet');assert.match(await snippet.innerText(),new RegExp(keyword));assert.equal(await snippet.locator('mark').innerText(),keyword);
    assert.ok([...await snippet.textContent()].length<=162);assert.equal((await snippet.textContent()).includes('\uFFFD'),false);
    await card.locator('.card-excerpt > summary').click();assert.equal(await card.locator('.card-excerpt-content').textContent(),description);
    await page.locator('#searchInput').fill('');await page.waitForFunction(()=>!globalThis.__sparkboxRuntime.state.query);
    assert.ok((await card.locator('.card-excerpt-snippet').textContent()).startsWith('开头 🧑🏽‍💻 中文。'));assert.deepEqual(site.errors,[]);assert.deepEqual(site.writes,[]);
  }finally{await site.close();}
});

for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
  test(`same-filter redraw keeps expansion, focus and item identity at ${viewport.width}`,async()=>{
    const site=await fixture(viewport);try{
      const {page}=site,link=page.locator('.link-card:not(.note-card)[data-id="shared"]'),note=page.locator('.note-card[data-id="shared"]');
      await link.locator('.card-excerpt > summary').click();await link.locator('.card-tags-toggle').click();
      await link.locator('.card-tags-toggle').focus();await page.evaluate(()=>globalThis.__sparkboxRuntime.renderCollection());
      assert.equal(await link.locator('.card-excerpt').evaluate(el=>el.open),true);assert.equal(await link.locator('.card-tags-toggle').getAttribute('aria-expanded'),'true');assert.equal(await link.locator('.card-tags-toggle').evaluate(el=>el===document.activeElement),true);
      assert.equal(await note.locator('.card-tags-toggle').getAttribute('aria-expanded'),'false','same id on another type must stay independent');
      await link.locator('.card-excerpt > summary').focus();await page.evaluate(()=>globalThis.__sparkboxRuntime.renderCollection());
      assert.equal(await link.locator('.card-excerpt > summary').evaluate(el=>el===document.activeElement),true);
      await note.locator('.card-tags-toggle').click();await page.evaluate(()=>globalThis.__sparkboxRuntime.renderCollection());assert.equal(await note.locator('.card-tags-toggle').getAttribute('aria-expanded'),'true');
      await page.locator('#searchInput').fill('有长备注');await page.waitForFunction(()=>globalThis.__sparkboxRuntime.state.query==='有长备注');
      assert.equal(await link.locator('.card-excerpt').evaluate(el=>el.open),false);assert.equal(await link.locator('.card-tags-toggle').getAttribute('aria-expanded'),'false');assert.equal(await page.locator('#searchInput').evaluate(el=>el===document.activeElement),true);
      await page.locator('#searchInput').fill('');await page.waitForFunction(()=>!globalThis.__sparkboxRuntime.state.query);
      assert.equal(await note.locator('.card-tags-toggle').getAttribute('aria-expanded'),'false');assert.deepEqual(site.errors,[]);assert.deepEqual(site.writes,[]);
    }finally{await site.close();}
  });
}

test('public note reader remains available after an unrelated collection redraw',async()=>{
  const site=await fixture();try{
    const {page}=site;await page.locator('.note-card .read-note-button').click();await page.locator('#actionDialog').waitFor({state:'visible'});
    await page.evaluate(()=>globalThis.__sparkboxRuntime.renderCollection());assert.equal(await page.locator('#actionDialog').evaluate(el=>el.open),true);assert.equal(await page.locator('#actionDialogMessage').innerText(),'笔记正文。');assert.ok(await page.evaluate(()=>document.querySelector('#actionDialog').contains(document.activeElement)));
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>document.activeElement?.matches('.note-card[data-id="shared"] .read-note-button'));
    assert.deepEqual(site.errors,[]);assert.deepEqual(site.writes,[]);
  }finally{await site.close();}
});

test('note reader entries retain keyboard focus across a background redraw',async()=>{
  const site=await fixture();try{
    const {page}=site;
    for(const selector of ['.read-note-button','.note-title']){
      const entry=page.locator('.note-card[data-id="shared"] '+selector);
      await entry.focus();await page.evaluate(()=>globalThis.__sparkboxRuntime.renderCollection());
      assert.equal(await entry.evaluate(el=>el===document.activeElement),true);
    }
    assert.deepEqual(site.errors,[]);assert.deepEqual(site.writes,[]);
  }finally{await site.close();}
});
