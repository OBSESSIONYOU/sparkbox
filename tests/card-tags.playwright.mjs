import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {closeServer,launchChromium} from './helpers/chromium.mjs';

const root=resolve(process.env.SPARKBOX_TEST_ROOT||fileURLToPath(new URL(process.env.SPARKBOX_TEST_DIST==='1'?'../dist/':'../',import.meta.url)));
const out=resolve(process.env.SPARKBOX_TEST_ARTIFACTS||'artifacts/browsing-round2-20261120/tags');
const viewports=[{width:1440,height:1000},{width:390,height:844},{width:320,height:740},{width:844,height:390}];
const longTags=Array.from({length:24},(_,i)=>'研究资料长标签'+String(i).padStart(2,'0'));
const common={category:'资料',source:'remote',visibility:'public',addedAt:'2026-11-20',description:'用于本地卡片标签验证。'};
const links=[{...common,id:'many',title:'含24个标签的收藏',url:'https://example.com/many',tags:longTags}, {...common,id:'few',title:'含4个标签的收藏',url:'https://example.com/few',tags:['甲','乙','丙','丁']}];
const notes=[{...common,id:'note',type:'note',title:'含较多标签的笔记',content:'一段完整笔记正文。',tags:longTags}];

async function fixture(viewport){
  const errors=[],requests=[];
  const server=createServer(async(req,res)=>{
    const pathname=new URL(req.url,'http://127.0.0.1').pathname;
    if(pathname.startsWith('/api/')){
      requests.push({path:pathname,method:req.method});
      const data=pathname==='/api/links'?{links}:pathname==='/api/notes'?{notes}:pathname==='/api/admin/preferences'?{preferences:{readingList:[],savedFilterViews:[]},version:1}:{authenticated:false,secrets:[]};
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));return;
    }
    try{const path=resolve(root,pathname==='/'?'index.html':pathname.slice(1));if(!path.startsWith(root+sep))throw Error('outside');res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'}[extname(path)]||'application/octet-stream'));res.end(await readFile(path));}catch{res.writeHead(404);res.end();}
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await launchChromium({args:['--explicitly-allowed-ports='+server.address().port]});
    const context=await browser.newContext({viewport,serviceWorkers:'block',isMobile:viewport.width<700,hasTouch:viewport.width<700});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage();page.setDefaultTimeout(7000);page.on('pageerror',e=>errors.push(e.message));await page.goto(origin,{waitUntil:'networkidle'});await page.waitForFunction(()=>globalThis.__sparkboxRuntime?.state.notes.length===1&&!globalThis.__sparkboxRuntime.state.loadingRemote);
    await mkdir(out,{recursive:true});return {page,errors,requests,close:async()=>{await browser.close();await closeServer(server);}};
  }catch(e){await browser?.close();await closeServer(server);throw e;}
}
const visibleValues=(page,id)=>page.locator(`[data-id="${id}"] .card-tag:not([hidden])`).evaluateAll(chips=>chips.map(chip=>chip.dataset.filterValue));
const ids=page=>page.locator('#linkGrid > [data-id]').evaluateAll(cards=>cards.map(card=>card.dataset.id).sort());

for(const viewport of viewports){
  test(`card tags keep primary actions reachable and expand with the keyboard at ${viewport.width}x${viewport.height}`,{timeout:40000},async()=>{
    const site=await fixture(viewport);try{
      const {page}=site,card=page.locator('[data-id="many"]'),toggle=card.locator('.card-tags-toggle');
      assert.equal(await card.locator('.card-tag').count(),24,'all tags remain in the DOM');
      assert.equal(await card.locator('.card-tag:not([hidden])').count(),4,'the default card must not show all 24 tags');
      assert.deepEqual(await visibleValues(page,'many'),longTags.slice(0,4));
      assert.equal(await toggle.getAttribute('aria-expanded'),'false');assert.match(await toggle.innerText(),/其余 20 个标签/);
      assert.ok((await toggle.boundingBox()).height>=44,'expand control must retain touch height');
      assert.equal(await page.locator('[data-id="few"] .card-tags-toggle').count(),0);assert.deepEqual(await visibleValues(page,'few'),['甲','乙','丙','丁']);
      assert.deepEqual(await visibleValues(page,'note'),longTags.slice(0,4),'link and note tags share the policy');
      const cardHeight=(await card.boundingBox()).height;assert.ok(cardHeight<650,'default card should not require a full viewport for tags');
      await page.evaluate(()=>{window.cardTagsOriginalCard=document.querySelector('[data-id="many"]');});
      const beforeIds=await ids(page);await toggle.focus();await page.keyboard.press('Enter');
      assert.equal(await toggle.getAttribute('aria-expanded'),'true');assert.equal((await visibleValues(page,'many')).length,24);assert.equal(await card.locator('.card-tags').getAttribute('data-expanded'),'true');assert.equal(await page.evaluate(()=>window.cardTagsOriginalCard===document.querySelector('[data-id="many"]')),true);assert.deepEqual(await ids(page),beforeIds);assert.equal(await page.locator('#searchInput').inputValue(),'');
      await toggle.focus();await page.keyboard.press('Space');
      assert.equal(await toggle.getAttribute('aria-expanded'),'false');assert.deepEqual(await visibleValues(page,'many'),longTags.slice(0,4));assert.equal(await toggle.evaluate(el=>el===document.activeElement),true);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
      await card.scrollIntoViewIfNeeded();await page.screenshot({path:resolve(out,'collapsed-'+viewport.width+'.png')});
      await writeFile(resolve(out,'collapsed-'+viewport.width+'.json'),JSON.stringify({root,viewport,height:cardHeight,visibleTags:await visibleValues(page,'many'),toggleHeight:(await toggle.boundingBox()).height},null,2));
      assert.deepEqual(site.errors,[]);assert.equal(site.requests.filter(r=>r.method!=='GET').length,0);
    }finally{await site.close();}
  });

  test(`applying a later card tag keeps its exact selected chip visible at ${viewport.width}x${viewport.height}`,{timeout:40000},async()=>{
    const site=await fixture(viewport);try{
      const {page}=site,card=page.locator('[data-id="many"]');await card.locator('.card-tags-toggle').click();
      await card.locator('.card-tag').filter({hasText:'#'+longTags[20]}).click();
      assert.deepEqual(await ids(page),['many','note']);
      assert.equal(await page.evaluate(()=>globalThis.__sparkboxRuntime.state.tag),longTags[20]);
      assert.deepEqual(await visibleValues(page,'many'),[...longTags.slice(0,3),longTags[20]]);assert.equal((await visibleValues(page,'many')).length,4);assert.ok((await visibleValues(page,'note')).includes(longTags[20]));
      assert.equal(await card.locator('.card-tags-toggle').getAttribute('aria-expanded'),'false');assert.equal(await page.locator('#searchInput').inputValue(),'');
      await page.locator('#tagList .tag-chip').filter({hasText:'#'+longTags[20]+' '}).click();
      assert.equal(await page.evaluate(()=>globalThis.__sparkboxRuntime.state.tag),'');assert.deepEqual(await ids(page),['few','many','note']);
      assert.deepEqual(site.errors,[]);assert.equal(site.requests.filter(r=>r.method!=='GET').length,0);
    }finally{await site.close();}
  });
}
