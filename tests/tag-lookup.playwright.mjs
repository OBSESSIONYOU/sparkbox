import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {closeServer,launchChromium} from './helpers/chromium.mjs';

const root=process.env.SPARKBOX_TEST_ROOT?resolve(process.env.SPARKBOX_TEST_ROOT):resolve(fileURLToPath(new URL(process.env.SPARKBOX_TEST_DIST==='1'?'../dist/':'../',import.meta.url)));
const out=resolve(process.env.SPARKBOX_TEST_ARTIFACTS||'artifacts/opensource-20261120/tags');
const viewports=[{width:1440,height:1000},{width:390,height:844},{width:320,height:740},{width:844,height:390}];
const tagsFor=count=>Array.from({length:count},(_,i)=>i===0?'研究':i===1?'JavaScript':'标签'+String(i).padStart(2,'0'));
const linksFor=count=>tagsFor(count).map((tag,i)=>({id:'item-'+i,title:'合成收藏 '+String(i).padStart(2,'0'),url:'https://example.com/item/'+i,category:i<8?'资料':'工具',tags:[tag],description:'仅用于标签查找回归。',visibility:'public',source:'remote',addedAt:'2026-11-20'}));
const localLink={id:'local',title:'本机内容',url:'https://example.com/local',category:'资料',tags:['本机标签'],visibility:'private',source:'local'};

async function fixture({count=13,viewport=viewports[0],admin=true,privateItem=false}={}){
  const links=linksFor(count),requests=[],errors=[],failedResources=[];
  if(privateItem)links.push({id:'private',title:'管理员资料',url:'https://example.com/private',category:'资料',tags:['私密标签'],visibility:'private',source:'remote'});
  let authenticated=admin;
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    if(url.pathname.startsWith('/api/')){
      requests.push({path:url.pathname,method:req.method});
      if(url.pathname==='/api/admin/session'&&req.method==='DELETE')authenticated=false;
      const data=url.pathname==='/api/links'?{links:links.filter(i=>authenticated||i.visibility==='public')}:url.pathname==='/api/notes'?{notes:[]}:url.pathname==='/api/admin/preferences'?{preferences:{readingList:[],savedFilterViews:[]},version:1}:{authenticated:false,secrets:[]};
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));return;
    }
    try{
      const path=resolve(root,url.pathname==='/'?'index.html':url.pathname.slice(1));
      if(!path.startsWith(root+sep))throw Error('outside root');
      res.setHeader('Content-Type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'}[extname(path)]||'application/octet-stream'));
      res.end(await readFile(path));
    }catch{res.writeHead(404);res.end();}
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await launchChromium({args:['--explicitly-allowed-ports='+server.address().port]});
    const context=await browser.newContext({viewport,serviceWorkers:'block',isMobile:viewport.width<700,hasTouch:viewport.width<700});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await context.addInitScript(({admin,localLink})=>{
      if(!sessionStorage.getItem('tag-fixture-initialized')){
        if(admin)sessionStorage.setItem('ai-links.admin-token.v1','synthetic-tag-lookup-only');
        sessionStorage.setItem('tag-fixture-initialized','1');
      }
      localStorage.setItem('ai-links.local.v1',JSON.stringify([localLink]));
    },{admin,localLink});
    const page=await context.newPage();page.setDefaultTimeout(5000);
    page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=400)failedResources.push(new URL(r.url()).pathname);});
    const ready=()=>page.waitForFunction(admin=>globalThis.__sparkboxRuntime?.state.cloudAvailable&&!globalThis.__sparkboxRuntime.state.loadingRemote&&(!admin||globalThis.__sparkboxRuntime.state.preferencesSyncStatus==='ready'),admin);
    await page.goto(origin);await ready();await mkdir(out,{recursive:true});
    return{page,requests,errors,ready,async close(){await browser.close();await closeServer(server);}};
  }catch(error){error.message+='\nFixture: '+JSON.stringify({root,errors,failedResources});await browser?.close();await closeServer(server);throw error;}
}

const chipValues=page=>page.locator('#tagList .tag-chip').evaluateAll(chips=>chips.map(chip=>chip.dataset.filterValue));
const focusedLookup=page=>page.locator('#tagLookupInput').evaluate(el=>el===document.activeElement);
const collectionIds=page=>page.locator('#linkGrid [data-id]').evaluateAll(cards=>cards.map(c=>c.dataset.id));

test('tag lookup is hidden for 12 tags and appears for 13 tags',async()=>{
  for(const count of [12,13]){
    const site=await fixture({count});try{
      assert.equal(await site.page.locator('#tagLookup').isVisible(),count>12);
      assert.equal((await chipValues(site.page)).length,count);
      assert.deepEqual(site.errors,[]);
    }finally{await site.close();}
  }
});

for(const viewport of viewports){
  test(`tag lookup filters locally without changing cards or main search at ${viewport.width}x${viewport.height}`,async()=>{
    const site=await fixture({viewport});try{
      const {page}=site;
      const before=await collectionIds(page);
      await page.evaluate(()=>{window.tagTestFirstCard=document.querySelector('#linkGrid [data-id]');});
      await page.locator('#tagLookupInput').fill('java');
      assert.deepEqual(await chipValues(page),['JavaScript']);
      assert.equal(await page.locator('#searchInput').inputValue(),'');assert.equal(await focusedLookup(page),true);
      assert.deepEqual(await collectionIds(page),before);
      assert.equal(await page.evaluate(()=>window.tagTestFirstCard===document.querySelector('#linkGrid [data-id]')),true,'lookup must not redraw result cards');
      await page.locator('#tagLookupInput').fill('没有这个标签');
      assert.deepEqual(await chipValues(page),[]);assert.match(await page.locator('#tagLookupStatus').innerText(),/没有匹配的标签/);
      await page.locator('#clearTagLookup').click();
      assert.equal(await page.locator('#tagLookupInput').inputValue(),'');assert.equal(await focusedLookup(page),true);assert.equal((await chipValues(page)).length,13);
      assert.equal(site.requests.filter(i=>i.method!=='GET').length,0);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
      assert.deepEqual(site.errors,[]);
    }finally{await site.close();}
  });
}

test('selected tag remains visible when lookup does not match it, and can be deselected',async()=>{
  const site=await fixture();try{
    const {page}=site;
    await page.locator('#tagList [data-filter-value="研究"]').click();
    assert.deepEqual(await collectionIds(page),['item-0']);
    await page.locator('#tagLookupInput').fill('java');
    assert.deepEqual(await chipValues(page),['研究','JavaScript']);
    assert.equal(await page.locator('#tagList [data-filter-value="研究"]').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#tagList [data-lookup-retained="true"]').count(),1);
    assert.match(await page.locator('#tagLookupStatus').innerText(),/已保留当前选择/);
    await page.locator('#tagList [data-filter-value="研究"]').focus();
    await page.keyboard.press('Space');
    assert.deepEqual(await chipValues(page),['JavaScript']);assert.equal((await collectionIds(page)).length,13);
    assert.equal(await focusedLookup(page),true,'removing the focused retained chip restores lookup focus');
    assert.equal(await page.locator('#tagLookupInput').inputValue(),'java');assert.deepEqual(site.errors,[]);
  }finally{await site.close();}
});

test('tag lookup Escape preserves focus and ignores an unfinished IME composition',async()=>{
  const site=await fixture();try{
    const {page}=site,input=page.locator('#tagLookupInput');
    await page.locator('#searchInput').fill('合成');
    await input.focus();await input.dispatchEvent('compositionstart');await input.fill('研究');
    assert.equal((await chipValues(page)).length,13,'composing text must not filter early');
    await input.dispatchEvent('keydown',{key:'Escape',isComposing:true});assert.equal(await input.inputValue(),'研究','app must not clear a composing input');
    await input.dispatchEvent('compositionend');assert.deepEqual(await chipValues(page),['研究']);assert.equal(await focusedLookup(page),true);
    await input.press('Escape');assert.equal(await input.inputValue(),'');assert.equal(await focusedLookup(page),true);
    assert.equal(await page.locator('#searchInput').inputValue(),'合成');assert.equal((await chipValues(page)).length,13);
    await input.press('/');assert.equal(await input.inputValue(),'/','slash types into lookup instead of moving to main search');
    assert.equal(await focusedLookup(page),true);assert.deepEqual(site.errors,[]);
  }finally{await site.close();}
});

test('new collection conditions retain lookup text and focused input across tag redraws',async()=>{
  const site=await fixture();try{
    const {page}=site,input=page.locator('#tagLookupInput');
    await input.fill('标签');
    await page.locator('#categoryList [data-filter-value="资料"]').click();
    assert.equal(await input.inputValue(),'标签');assert.equal(await page.locator('#tagLookup').isVisible(),true,'query keeps lookup visible for a short tag list');
    await input.focus();
    await page.locator('#sortSelect').selectOption('title');await input.focus();
    await page.evaluate(()=>globalThis.__sparkboxRuntime.render());
    assert.equal(await input.inputValue(),'标签');assert.equal(await focusedLookup(page),true,'refresh must not replace or focus away from input');
    assert.deepEqual(await chipValues(page),tagsFor(8).filter(t=>t.includes('标签')));
    await input.press('Escape');assert.equal(await focusedLookup(page),true);assert.equal(await page.locator('#tagLookup').isVisible(),true);
    await page.locator('#searchInput').focus();await page.waitForFunction(()=>document.getElementById('tagLookup').hidden);
    assert.equal(await page.locator('#tagLookup').isVisible(),false);assert.deepEqual(site.errors,[]);
  }finally{await site.close();}
});

test('tag lookup respects cloud, local, and visitor visibility without persistence',async()=>{
  const site=await fixture({privateItem:true});try{
    const {page}=site,input=page.locator('#tagLookupInput');
    assert.ok((await chipValues(page)).includes('私密标签'));assert.equal((await chipValues(page)).includes('本机标签'),false);
    await page.locator('#includeLocalToggle').check();assert.ok((await chipValues(page)).includes('本机标签'));
    await input.fill('私密');assert.deepEqual(await chipValues(page),['私密标签']);
    await page.locator('#adminModeButton').click();
    await page.waitForFunction(()=>!globalThis.__sparkboxRuntime.state.adminToken&&!globalThis.__sparkboxRuntime.state.loadingRemote);
    assert.equal(await input.inputValue(),'','administrator lookup text must clear at logout');
    assert.equal((await chipValues(page)).includes('私密标签'),false);assert.equal((await chipValues(page)).includes('本机标签'),false);
    await input.fill('Java');assert.deepEqual(await chipValues(page),['JavaScript']);
    const saved=await page.evaluate(()=>[...Object.keys(localStorage),...Object.keys(sessionStorage)].filter(k=>/tag.?lookup/i.test(k)));assert.deepEqual(saved,[]);
    await page.reload();await page.waitForFunction(()=>globalThis.__sparkboxRuntime?.state.cloudAvailable&&!globalThis.__sparkboxRuntime.state.loadingRemote);
    assert.equal(await input.inputValue(),'');assert.equal((await chipValues(page)).includes('私密标签'),false);
    assert.equal(site.requests.filter(i=>!['GET','DELETE'].includes(i.method)).length,0);assert.deepEqual(site.errors,[]);
  }finally{await site.close();}
});

test('lookup handles remote list refresh without replacing focused input',async()=>{
  const site=await fixture();try{
    const {page}=site,input=page.locator('#tagLookupInput');
    await input.fill('java');await page.evaluate(async()=>await globalThis.__sparkboxRuntime.loadRemoteLinks());
    assert.equal(await focusedLookup(page),true);assert.equal(await input.inputValue(),'java');assert.deepEqual(await chipValues(page),['JavaScript']);
    await input.scrollIntoViewIfNeeded();await page.screenshot({path:resolve(out,'tag-lookup-1440.png')});
    await writeFile(resolve(out,'tag-lookup-evidence.json'),JSON.stringify({root,filteredTags:await chipValues(page),inputFocused:await focusedLookup(page),mainQuery:await page.locator('#searchInput').inputValue(),requests:site.requests,errors:site.errors},null,2));
    assert.deepEqual(site.errors,[]);
  }finally{await site.close();}
});
