import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {closeServer,launchChromium} from './helpers/chromium.mjs';

const root=resolve(process.env.SPARKBOX_TEST_ROOT||fileURLToPath(new URL(process.env.SPARKBOX_TEST_DIST==='1'?'../dist/':'../',import.meta.url)));
const description='## 详细使用记录\n\n'+('保留完整的中文资料与使用说明，展开后可以阅读全部内容。\n\n'.repeat(40))+'[最后一条参考](https://example.com/reference)';
const common={category:'资料',tags:['参考','测试'],source:'remote',visibility:'public',addedAt:'2026-11-20',description:'一条简短的收藏备注。'};
const records=[
 {...common,id:'placeholder',title:'常用开发文档',url:'https://example.com/docs?Case=AbC#part'},
 {...common,id:'cover',title:'保留真实封面的收藏',url:'https://example.com/cover',imageUrl:'https://fixture.invalid/cover.svg'},
 {...common,id:'favicon',title:'只有站点图标的收藏',url:'https://example.com/favicon',faviconUrl:'https://fixture.invalid/icon.svg'},
 {...common,id:'broken',title:'封面无法加载的收藏',url:'https://example.com/broken',imageUrl:'https://fixture.invalid/missing.svg'},
 {...common,id:'long',title:'长备注仍可完整阅读',url:'https://example.com/long',description}
];
async function fixture(viewport,theme='classic',admin=true){
 const server=createServer(async(req,res)=>{try{const name=new URL(req.url,'http://127.0.0.1').pathname;const path=resolve(root,name==='/'?'index.html':name.slice(1));if(!path.startsWith(root+sep))throw Error('outside');res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'}[extname(path)]||'application/octet-stream'));res.end(await readFile(path));}catch{res.writeHead(404);res.end();}});
 await new Promise(done=>server.listen(0,'127.0.0.1',done));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await launchChromium({args:['--explicitly-allowed-ports='+server.address().port]});
 try{
  const context=await browser.newContext({viewport,serviceWorkers:'block',isMobile:viewport.width<700,hasTouch:viewport.width<700,permissions:['clipboard-read','clipboard-write']});
  const errors=[],writes=[];
  await context.route('**/*',route=>{const req=route.request(),u=new URL(req.url());
   if(u.hostname==='fixture.invalid')return u.pathname==='/missing.svg'?route.fulfill({status:404,body:'missing'}):route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#236b8e"/></svg>'});
   if(u.origin!==origin)return route.abort();if(!u.pathname.startsWith('/api/'))return route.continue();if(req.method()!=='GET')writes.push({path:u.pathname,method:req.method()});
   return route.fulfill({json:u.pathname==='/api/links'?{links:records}:u.pathname==='/api/notes'?{notes:[]}:u.pathname==='/api/admin/preferences'?{preferences:{readingList:[],savedFilterViews:[]},version:1}:{authenticated:false,secrets:[]}});
  });
  await context.addInitScript(({theme,admin})=>{localStorage.setItem('ai-links.theme.v1',theme);if(admin)sessionStorage.setItem('ai-links.admin-token.v1','synthetic-display-only');},{theme,admin});
  const page=await context.newPage();page.setDefaultTimeout(7000);page.on('pageerror',e=>errors.push(e.message));await page.goto(origin,{waitUntil:'networkidle'});await page.waitForFunction(()=>globalThis.__sparkboxRuntime?.state.remoteLinks.length===5&&!globalThis.__sparkboxRuntime.state.loadingRemote);
  return {page,errors,writes,close:async()=>{await browser.close();await closeServer(server);}};
 }catch(e){await browser.close();await closeServer(server);throw e;}
}

for(const viewport of [{width:1440,height:1000},{width:390,height:844},{width:320,height:740},{width:844,height:390}]){
 test(`collection preserves covers, compact fallbacks, actions and complete notes at ${viewport.width}x${viewport.height}`,{timeout:60000},async()=>{
  const site=await fixture(viewport);const {page}=site;try{
   const card=id=>page.locator(`[data-id="${id}"]`);
   for(const id of ['placeholder','favicon','broken']){
    await card(id).scrollIntoViewIfNeeded();
    if(id==='broken')await card(id).locator('.card-media').evaluate(el=>el.querySelector('img').loading='eager');
    if(id==='broken')await page.waitForFunction(()=>document.querySelector('[data-id="broken"] .card-media').classList.contains('is-placeholder'));
    const media=await card(id).locator('.card-media').boundingBox();assert.ok(media.height<=48&&media.width<=48,id+' should have a small identity image');
    const top=await card(id).locator('.card-top').boundingBox();assert.ok(top.x>=media.x+media.width-1,id+' badges must sit beside the icon');assert.ok(Math.abs(top.y-media.y)<3,id+' badges share the identity row');
   }
   const cover=card('cover').locator('.card-media');assert.ok((await cover.boundingBox()).height>90);assert.equal(await cover.evaluate(el=>el.classList.contains('is-placeholder')),false);
   assert.ok(await card('placeholder').locator('.button-link').isVisible());await card('placeholder').locator('.copy-button').click();await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('已复制'));assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),records[0].url);
   const excerpt=card('long').locator('.card-excerpt');assert.equal(await excerpt.evaluate(el=>el.open),false);
   const closed=(await card('long').boundingBox()).height;assert.ok(closed<650,'long description must not dominate the collection');
   const reference=excerpt.getByRole('link',{name:'最后一条参考'});assert.equal(await reference.isVisible(),false);
   const summary=excerpt.locator('summary');await summary.focus();await page.keyboard.press('Enter');await reference.waitFor({state:'visible'});assert.ok((await card('long').boundingBox()).height>closed+100);assert.ok((await excerpt.locator('.card-excerpt-content').innerText()).includes('最后一条参考'));
   await summary.focus();await page.keyboard.press('Enter');await reference.waitFor({state:'hidden'});assert.equal(await summary.evaluate(el=>document.activeElement===el),true);
   await card('placeholder').locator('.edit-button').click();await page.locator('#linkDialog').waitFor({state:'visible'});await page.locator('#closeDialog').click();
   await page.locator('#densityToggleButton').click();for(const id of ['placeholder','cover','favicon'])assert.ok((await card(id).locator('.card-media').boundingBox()).height<=60);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));assert.deepEqual(site.errors,[]);assert.deepEqual(site.writes,[]);
  }finally{await site.close();}
 });
}

for(const theme of ['night','obsession'])test(`collection identity and excerpt controls remain readable in ${theme}`,{timeout:30000},async()=>{
 const site=await fixture({width:390,height:844},theme,false);try{
  const {page}=site;assert.equal(await page.locator('html').getAttribute('data-theme'),theme);assert.equal(await page.locator('[data-id="placeholder"] .bulk-select').isVisible(),false);
  const media=await page.locator('[data-id="placeholder"] .card-media').boundingBox(),top=await page.locator('[data-id="placeholder"] .card-top').boundingBox();assert.ok(Math.abs(media.y-top.y)<3);
  await page.locator('[data-id="long"] .card-excerpt summary').click();assert.equal(await page.locator('[data-id="long"] .card-excerpt-content').isVisible(),true);assert.deepEqual(site.errors,[]);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
 }finally{await site.close();}
});
