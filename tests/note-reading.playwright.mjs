import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {closeServer,launchChromium} from './helpers/chromium.mjs';

const root=process.env.SPARKBOX_TEST_ROOT?resolve(process.env.SPARKBOX_TEST_ROOT):resolve(fileURLToPath(new URL(process.env.SPARKBOX_TEST_DIST==='1'?'../dist/':'../',import.meta.url)));
const out=resolve(process.env.SPARKBOX_TEST_ARTIFACTS||'artifacts/browsing-round2-20261120/notes');
const tailKeyword='深部定位关键词';
const publicNote={id:'public-note',type:'note',title:'阅读验收笔记：长篇 Markdown',category:'资料',tags:['阅读'],visibility:'public',source:'remote',addedAt:'2026-11-20',content:'# 开头标题\n\n'+('这是一段用于全文阅读检查的中文正文，包含学习记录与开发说明。'.repeat(35))+'\n\n## '+tailKeyword+'\n\n'+('后段内容用于确认定位后保留文本与 Unicode 完整性。'.repeat(10))+'\n\n- **强调条目**\n- [末尾资料链接](https://example.com/note-tail)\n\n全文最后一句。'};
const unicodeNote={...publicNote,id:'unicode-note',title:'中文与表情笔记',content:'中文起始 🧑🏽‍💻 家庭👨‍👩‍👧‍👦 '+('协作记录，阅读👩‍🔬复核。'.repeat(34))+' 末尾中文。'};
const privateNote={...publicNote,id:'private-note',title:'私有阅读资料',visibility:'private',content:'# 私有标题\n\n仅管理员可见的私有正文标记。\n\n[私有资料链接](https://example.com/private-note-tail)'};

async function fixture({viewport={width:1440,height:1000},admin=false,privateItem=false,contentOverride}={}){
  const notes=[structuredClone(publicNote),structuredClone(unicodeNote),...(privateItem?[structuredClone(privateNote)]:[])],requests=[],errors=[],failedResources=[];
  if(contentOverride!==undefined)notes[0].content=contentOverride;
  let authenticated=admin;
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    if(url.pathname.startsWith('/api/')){
      requests.push({path:url.pathname,method:req.method});
      if(url.pathname==='/api/admin/session'&&req.method==='DELETE')authenticated=false;
      const data=url.pathname==='/api/links'?{links:[]}:url.pathname==='/api/notes'?{notes:notes.filter(n=>authenticated||n.visibility==='public')}:url.pathname==='/api/admin/preferences'?{preferences:{readingList:[],savedFilterViews:[]},version:1}:{authenticated:false,secrets:[]};
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));return;
    }
    try{const path=resolve(root,url.pathname==='/'?'index.html':url.pathname.slice(1));if(!path.startsWith(root+sep))throw Error('outside');res.setHeader('Content-Type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'}[extname(path)]||'application/octet-stream'));res.end(await readFile(path));}catch{res.writeHead(404);res.end();}
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  let browser;
  try{
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await launchChromium({args:['--explicitly-allowed-ports='+server.address().port]});
    const context=await browser.newContext({viewport,serviceWorkers:'block',isMobile:viewport.width<700,hasTouch:viewport.width<700,reducedMotion:'reduce'});
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    if(admin)await context.addInitScript(()=>sessionStorage.setItem('ai-links.admin-token.v1','synthetic-note-reading-only'));
    const page=await context.newPage();page.setDefaultTimeout(5000);page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=400)failedResources.push({path:new URL(r.url()).pathname,status:r.status()});});
    await page.goto(origin);await page.waitForFunction(admin=>globalThis.__sparkboxRuntime?.state.cloudAvailable&&!globalThis.__sparkboxRuntime.state.loadingRemote&&(!admin||globalThis.__sparkboxRuntime.state.preferencesSyncStatus==='ready'),admin);
    await mkdir(out,{recursive:true});
    return{page,requests,errors,async close(){await browser.close();await closeServer(server);}};
  }catch(e){e.message+='\nFixture: '+JSON.stringify({root,errors,failedResources});await browser?.close();await closeServer(server);throw e;}
}

for(const viewport of [{width:1440,height:1000},{width:390,height:844},{width:320,height:740},{width:844,height:390}]){
  test(`visitor can read complete Markdown and return focus to its button at ${viewport.width}x${viewport.height}`,async()=>{
    const site=await fixture({viewport});try{
      const {page}=site,card=page.locator('[data-id="public-note"]'),read=card.locator('.read-note-button');
      assert.equal(await read.isVisible(),true);
      assert.equal(await card.locator('.edit-button').isVisible(),false);
      await read.click();await page.locator('#actionDialog').waitFor({state:'visible'});
      assert.equal(await page.locator('#actionDialogTitle').innerText(),publicNote.title);
      assert.match(await page.locator('#actionDialogMessage').innerText(),/全文最后一句/);
      assert.equal(await page.locator('#actionDialogMessage h4').innerText(),'开头标题');
      const link=page.locator('#actionDialogMessage a').filter({hasText:'末尾资料链接'});
      assert.equal(await link.getAttribute('href'),'https://example.com/note-tail');
      await link.scrollIntoViewIfNeeded();assert.equal(await link.isVisible(),true);
      await page.keyboard.press('Escape');assert.equal(await read.evaluate(el=>document.activeElement===el),true);
      await read.press('Enter');await page.locator('#actionDialog').waitFor({state:'visible'});
      await page.locator('#actionDialogConfirm').click();assert.equal(await read.evaluate(el=>document.activeElement===el),true);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));assert.deepEqual(site.errors,[]);
      assert.equal(site.requests.filter(r=>r.method!=='GET').length,0);
    }finally{await site.close();}
  });
}

test('note title and read button open the same full reader while preview has no hidden focusable links',async()=>{
  const site=await fixture();try{
    const {page}=site,card=page.locator('[data-id="public-note"]');
    const preview=card.locator('.note-content-preview');
    assert.equal(await preview.locator('a,button,input,select,textarea,[tabindex]').count(),0,'excerpt must contain text only');
    assert.ok([...await preview.textContent()].length<=201,'excerpt must be bounded rather than only clipped by CSS');
    await card.locator('.note-title').click();await page.locator('#actionDialog').waitFor({state:'visible'});
    const first=await page.locator('#actionDialogMessage').innerHTML();
    await page.locator('#actionDialogClose').click();
    assert.equal(await card.locator('.note-title').evaluate(el=>document.activeElement===el),true);
    await card.locator('.read-note-button').click();assert.equal(await page.locator('#actionDialogMessage').innerHTML(),first);
    assert.deepEqual(site.errors,[]);
  }finally{await site.close();}
});

test('deep note search brings its matching text into the preview and highlights it',async()=>{
  const site=await fixture();try{
    const {page}=site;
    await page.locator('#searchInput').fill(tailKeyword);
    const card=page.locator('[data-id="public-note"]');await card.waitFor({state:'visible'});
    assert.equal(await page.locator('.note-card').count(),1);
    assert.match(await card.locator('.note-content-preview').innerText(),new RegExp(tailKeyword));
    assert.match(await card.locator('.note-content-preview mark').first().innerText(),new RegExp(tailKeyword));
    await card.scrollIntoViewIfNeeded();await page.screenshot({path:resolve(out,'preview-search-1440.png')});
    await card.locator('.read-note-button').click();assert.match(await page.locator('#actionDialogMessage').innerText(),/开头标题/);assert.match(await page.locator('#actionDialogMessage').innerText(),/全文最后一句/);
    await page.waitForFunction(()=>Number(getComputedStyle(document.getElementById('actionDialog')).opacity)===1);
    await page.screenshot({path:resolve(out,'reader-search-1440.png')});
    await writeFile(resolve(out,'note-evidence.json'),JSON.stringify({root,query:tailKeyword,preview:await card.locator('.note-content-preview').textContent(),fullTailPresent:(await page.locator('#actionDialogMessage').innerText()).includes('全文最后一句'),requests:site.requests,errors:site.errors},null,2));
    assert.deepEqual(site.errors,[]);
  }finally{await site.close();}
});

test('CJK and emoji preview stays readable and complete reader preserves the original Unicode',async()=>{
  const site=await fixture();try{
    const {page}=site,card=page.locator('[data-id="unicode-note"]');
    const preview=await card.locator('.note-content-preview').textContent();
    assert.ok(preview.startsWith('中文起始 🧑🏽‍💻 家庭👨‍👩‍👧‍👦'));assert.equal(preview.includes('\uFFFD'),false);assert.ok([...preview].length<=201);
    await card.locator('.read-note-button').focus();await page.keyboard.press('Space');await page.locator('#actionDialog').waitFor({state:'visible'});
    assert.equal(await page.locator('#actionDialogMessage').innerText(),unicodeNote.content);
    assert.deepEqual(site.errors,[]);
  }finally{await site.close();}
});

test('note text preview preserves Markdown list and line-break boundaries',async()=>{
  const site=await fixture({contentOverride:'# 标题\n\n- Alpha\n- Beta\n\n首行\n次行\n\n> 引用一\n> 引用二'});try{
    const {page}=site,card=page.locator('[data-id="public-note"]');
    const preview=await card.locator('.note-content-preview').textContent();
    assert.match(preview,/Alpha\nBeta/,'list items must not concatenate into AlphaBeta');
    assert.match(preview,/首行\n次行/,'br must remain a text boundary');
    assert.match(preview,/引用一\n引用二/,'blockquote soft line breaks remain readable');
    assert.equal(await card.locator('.note-content-preview a, .note-content-preview li').count(),0,'preview remains plain text after conversion');
    assert.deepEqual(site.errors,[]);
  }finally{await site.close();}
});

test('administrator logout closes and clears the private note reader',async()=>{
  const site=await fixture({admin:true,privateItem:true});try{
    const {page}=site;
    await page.locator('[data-id="private-note"] .read-note-button').click();
    assert.match(await page.locator('#actionDialogMessage').innerText(),/仅管理员可见的私有正文标记/);
    await page.evaluate(()=>globalThis.__sparkboxRuntime.toggleAdminMode());
    await page.waitForFunction(()=>!globalThis.__sparkboxRuntime.state.adminToken&&!globalThis.__sparkboxRuntime.state.loadingRemote);
    assert.equal(await page.locator('#actionDialog').evaluate(el=>el.open),false);
    assert.equal((await page.locator('#actionDialogMessage').textContent()).includes('仅管理员可见的私有正文标记'),false);
    assert.equal(await page.locator('[data-id="private-note"]').count(),0);
    assert.equal(site.requests.filter(r=>!['GET','DELETE'].includes(r.method)).length,0);assert.deepEqual(site.errors,[]);
  }finally{await site.close();}
});

test('invalid administrator session clears an already-open private note reader',async()=>{
  const site=await fixture({admin:true,privateItem:true});try{
    const {page}=site;
    await page.locator('[data-id="private-note"] .read-note-button').click();
    await page.evaluate(()=>globalThis.__sparkboxRuntime.clearInvalidAdminToken());
    assert.equal(await page.locator('#actionDialog').evaluate(el=>el.open),false);
    assert.equal(await page.locator('#actionDialogMessage').textContent(),'');
    assert.equal(await page.locator('#actionDialogTitle').textContent(),'');
    assert.equal(await page.locator('[data-id="private-note"]').count(),0);
    assert.deepEqual(site.errors,[]);
  }finally{await site.close();}
});
