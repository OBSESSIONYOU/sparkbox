import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {closeServer,launchChromium} from './helpers/chromium.mjs';

const root=process.env.SPARKBOX_TEST_ROOT ? resolve(process.env.SPARKBOX_TEST_ROOT) : resolve(fileURLToPath(new URL(process.env.SPARKBOX_TEST_DIST==='1'?'../dist/':'../',import.meta.url)));
const modes={
  link:{form:'#linkForm',dialog:'#linkDialog',close:'#closeDialog',field:'note',submitButton:'#linkSubmitButton',deleteButton:'#deleteLinkButton',submit:'handleFormSubmit',remove:'handleDialogDelete',visibility:'toggleRemoteVisibility'},
  note:{form:'#noteForm',dialog:'#noteDialog',close:'#closeNoteDialog',field:'content',submitButton:'#noteSubmitButton',deleteButton:'#deleteNoteButton',submit:'handleNoteFormSubmit',remove:'handleNoteDialogDelete',visibility:'toggleNoteVisibility'}
};
function deferred(){let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};}
async function started(gate){let timer;try{await Promise.race([gate.started.promise,new Promise((_,reject)=>timer=setTimeout(()=>reject(new Error('Expected local mutation request did not start')),5000))]);}finally{clearTimeout(timer);}}
function records(kind){return ['a','b'].map(id=>({id:kind+'-'+id,title:kind+' '+id,url:'https://example.com/'+id,category:'测试',tags:[],description:'',note:'旧摘录',content:'旧正文',visibility:'public',source:'remote',...(kind==='note'?{type:'note'}:{})}));}

async function fixture(options={}){
  const links=records('link'),notes=records('note'),requests=[],errors=[],gates=[];let pending,authenticated=true;
  if(options.privateItem){links[0].visibility='private';notes[0].visibility='private';}
  const server=createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,'http://127.0.0.1');
      if(url.pathname.startsWith('/api/')){
        const chunks=[];for await(const chunk of req)chunks.push(chunk);
        const raw=Buffer.concat(chunks).toString('utf8'),body=raw?JSON.parse(raw):null;
        requests.push({method:req.method,path:url.pathname,body});
        let data={authenticated:false,secrets:[]},status=200;
        const mutation=/^\/api\/(links|notes)\/([^/]+)$/.exec(url.pathname);
        const isMutation=mutation&&['DELETE','PUT'].includes(req.method)||url.pathname==='/api/visibility'&&req.method==='PATCH';
        const gate=isMutation?pending:null;if(isMutation)pending=null;
        if(gate){gate.started.resolve();await gate.release.promise;}
        if(gate?.status){status=gate.status;data={error:'Synthetic mutation failure'};}
        else if(gate?.zero)data={requested:1,updated:0,visibility:body.visibility};
        else if(mutation&&['DELETE','PUT'].includes(req.method)){
          const items=mutation[1]==='links'?links:notes,id=decodeURIComponent(mutation[2]),index=items.findIndex(item=>item.id===id);
          if(req.method==='DELETE'){if(index!==-1)items.splice(index,1);data={deleted:true};}
          else{const saved={...body,id,source:'remote'};if(index!==-1)items[index]=saved;data={[mutation[1]==='links'?'link':'note']:saved};}
        }else if(url.pathname==='/api/visibility'&&req.method==='PATCH'){
          let updated=0;for(const item of body.items){const record=(item.type==='note'?notes:links).find(entry=>entry.id===item.id);if(record){record.visibility=body.visibility;updated++;}}
          data={requested:body.items.length,updated};
        }else if(url.pathname==='/api/categories'&&['PATCH','DELETE'].includes(req.method)){
          let updatedLinks=0,updatedNotes=0;
          for(const link of links){if(link.category===body.name){link.category=body.newName||'未分类';updatedLinks++;}}
          for(const note of notes){if(note.category===body.name){note.category=body.newName||'未分类';updatedNotes++;}}
          data={links:updatedLinks,notes:updatedNotes};
        }else if(url.pathname==='/api/links')data={links:links.filter(item=>authenticated||item.visibility==='public')};
        else if(url.pathname==='/api/notes')data={notes:notes.filter(item=>authenticated||item.visibility==='public')};
        else if(url.pathname==='/api/admin/session'&&req.method==='DELETE'){authenticated=false;data={authenticated:false};}
        else if(url.pathname==='/api/admin/preferences')data={preferences:{readingList:[],savedFilterViews:[]},version:1};
        res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));return;
      }
      const path=resolve(root,url.pathname==='/'?'index.html':url.pathname.slice(1));
      if(!path.startsWith(root+sep))throw new Error('Outside local fixture root');
      res.setHeader('Content-Type',({'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'}[extname(path)]||'application/octet-stream'));
      res.end(await readFile(path));
    }catch(error){res.statusCode=500;res.end(String(error));}
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await launchChromium({args:['--explicitly-allowed-ports='+server.address().port]});
  const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await context.addInitScript(()=>sessionStorage.setItem('ai-links.admin-token.v1','synthetic-local-interaction-test'));
  const page=await context.newPage();page.setDefaultTimeout(5000);page.on('pageerror',error=>errors.push(error.message));
  const ready=()=>page.waitForFunction(()=>globalThis.__sparkboxRuntime&&!globalThis.__sparkboxRuntime.state.loadingRemote&&globalThis.__sparkboxRuntime.state.remoteLinks.length+globalThis.__sparkboxRuntime.state.notes.length>0).catch(error=>{throw new Error('Fixture startup failed: '+JSON.stringify(errors),{cause:error});});
  try{await page.goto(origin);await ready();}catch(error){await browser.close();await closeServer(server);throw error;}
  return {page,requests,errors,links,notes,ready,hold(status){const gate={started:deferred(),release:deferred(),status};gates.push(gate);pending=gate;return gate;},async close(){gates.forEach(gate=>gate.release.resolve());await browser.close();await closeServer(server);}};
}

test('right-click and keyboard open the existing link management actions', async () => {
  const site = await fixture();
  try {
    const { page } = site;
    const card = page.locator('[data-id="link-a"]');
    const menu = page.getByRole('menu', { name: '收藏操作' });
    await card.locator('.card-title').click({ button: 'right' });
    assert.equal(await menu.getByRole('menuitem', { name: '在新标签页打开' }).isVisible(), true);
    await menu.getByRole('menuitem', { name: '复制网址' }).click();
    await card.locator('.card-title').click({ button: 'right' });
    await menu.getByRole('menuitem', { name: '编辑链接' }).click();
    assert.equal(await page.locator('#linkForm [name=title]').inputValue(), 'link a');
    await page.locator('#closeDialog').click();

    await card.locator('.card-title').press('Shift+F10');
    await menu.getByRole('menuitem', { name: '修改分类' }).click();
    assert.equal(await page.locator('#categorySelect').evaluate((element) => document.activeElement === element), true);
    await page.locator('#closeDialog').click();

    await card.locator('.card-title').click({ button: 'right' });
    await menu.getByRole('menuitem', { name: '删除链接' }).click();
    await page.locator('#actionDialogCancel').click();
    assert.equal(site.requests.filter((request) => request.method === 'DELETE').length, 0);
    await card.locator('.card-title').click({ button: 'right' });
    await menu.getByRole('menuitem', { name: '删除链接' }).click();
    await page.locator('#actionDialogConfirm').click();
    await page.locator('#toastAction').waitFor();
    assert.equal(await page.locator('#toastAction').textContent(), '撤销');
    assert.equal(site.links.some((link) => link.id === 'link-a'), false);
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

test('category context actions relabel cloud links and notes and require confirmation', async () => {
  const site = await fixture();
  try {
    const { page } = site;
    const menu = page.getByRole('menu', { name: '分类操作' });
    const original = page.locator('#categoryList [data-filter-value="测试"]');
    await original.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: '重命名分类' }).click();
    await page.locator('#actionDialogInput').fill('新分类');
    await page.locator('#actionDialogConfirm').click();
    const moved = page.locator('#categoryList [data-filter-value="新分类"]');
    await moved.waitFor();
    assert.deepEqual(site.requests.find((request) => request.path === '/api/categories'), {
      method: 'PATCH', path: '/api/categories', body: { name: '测试', newName: '新分类' }
    });
    assert.ok([...site.links, ...site.notes].every((item) => item.category === '新分类'));

    await moved.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: '删除分类' }).click();
    await page.locator('#actionDialogCancel').click();
    assert.equal(site.requests.filter((request) => request.method === 'DELETE').length, 0);
    await moved.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: '删除分类' }).click();
    await page.locator('#actionDialogConfirm').click();
    await page.locator('#categoryList [data-filter-value="未分类"]').waitFor();
    assert.deepEqual([...site.links, ...site.notes].map((item) => item.category), Array(4).fill('未分类'));
    assert.deepEqual(site.errors, []);
  } finally {
    await site.close();
  }
});

async function open(page,kind,id='a'){await page.locator(`[data-id="${kind}-${id}"] .edit-button`).click();}
async function fill(page,kind,title='新的已编辑标题'){await page.locator(modes[kind].form+' [name=title]').fill(title);await page.locator(modes[kind].form+` [name=${modes[kind].field}]`).fill('新的未丢失正文');await page.locator(modes[kind].form+' [name=title]').focus();}
async function run(page,kind,action){
  // Preserve the exact handler promise for deterministic late-response checks.
  await page.evaluate(({kind,action,handler})=>{const runtime=globalThis.__sparkboxRuntime;window['interaction'+action]=action==='visibility'?runtime[handler]((kind==='link'?runtime.state.remoteLinks:runtime.state.notes).find(item=>item.id===kind+'-a')):runtime[handler]({preventDefault(){}});},{kind,action,handler:modes[kind][action]});
}
async function finish(page,gate,action){gate.release.resolve();await page.evaluate(async action=>{await window['interaction'+action];},action);}
async function record(page,kind){return page.evaluate(kind=>(kind==='link'?globalThis.__sparkboxRuntime.state.remoteLinks:globalThis.__sparkboxRuntime.state.notes).find(item=>item.id===kind+'-a'),kind);}
async function drafts(page){return page.evaluate(()=>JSON.parse(sessionStorage.getItem('sparkbox.editor-drafts.v1')||'{}'));}

for(const kind of ['link','note']){
  test(`real ${kind} delete button cannot close editor B on a late response`,async()=>{
    const site=await fixture();try{
      await open(site.page,kind);const gate=site.hold();
      await site.page.locator(modes[kind].deleteButton).click();await site.page.locator('#actionDialogConfirm').click();await started(gate);
      await site.page.locator(modes[kind].close).click();await open(site.page,kind,'b');await fill(site.page,kind,'UI B 新内容');
      gate.release.resolve();await site.page.waitForFunction(kind=>!(kind==='link'?globalThis.__sparkboxRuntime.state.remoteLinks:globalThis.__sparkboxRuntime.state.notes).some(item=>item.id===kind+'-a'),kind);
      assert.equal(await site.page.locator(modes[kind].dialog).evaluate(node=>node.open),true);
      assert.equal((await drafts(site.page))[kind+':'+kind+'-b'].fields.title,'UI B 新内容');assert.deepEqual(site.errors,[]);
    }finally{await site.close();}
  });

  test(`real ${kind} visibility menu and save button preserve edits during slow PATCH`,async()=>{
    const site=await fixture();try{
      const gate=site.hold(),card=site.page.locator(`[data-id="${kind}-a"]`);
      await card.locator('.card-more summary').click();await card.locator('.visibility-button').click();await started(gate);
      assert.equal(site.requests.at(-1).path,'/api/visibility');assert.equal(site.requests.at(-1).method,'PATCH');
      await open(site.page,kind);await fill(site.page,kind);await site.page.locator(modes[kind].submitButton).click();
      await site.page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('正在保存或切换'));
      assert.equal(site.requests.filter(request=>request.method==='PUT').length,0);
      gate.release.resolve();await site.page.waitForFunction(({kind,form})=>(kind==='link'?globalThis.__sparkboxRuntime.state.remoteLinks:globalThis.__sparkboxRuntime.state.notes).find(item=>item.id===kind+'-a').visibility==='private'&&document.querySelector(form).elements.visibility.value==='private',{kind,form:modes[kind].form});
      await site.page.locator(modes[kind].submitButton).click();await site.page.waitForFunction(selector=>!document.querySelector(selector).open,modes[kind].dialog);
      const saved=await record(site.page,kind);assert.equal(saved.title,'新的已编辑标题');assert.equal(saved[modes[kind].field],'新的未丢失正文');assert.equal(saved.visibility,'private');assert.deepEqual(site.errors,[]);
    }finally{await site.close();}
  });

  test(`late ${kind} deletion keeps editor B and its recoverable draft intact`,async()=>{
    const site=await fixture();try{
      await open(site.page,kind);await fill(site.page,kind,'A 的旧草稿');const gate=site.hold();
      await run(site.page,kind,'remove');await site.page.locator('#actionDialogConfirm').click();await started(gate);
      await site.page.locator(modes[kind].close).click();await open(site.page,kind,'b');await fill(site.page,kind,'B 的未保存标题');
      assert.ok((await drafts(site.page))[kind+':'+kind+'-b']);
      await finish(site.page,gate,'remove');
      assert.equal(await site.page.locator(modes[kind].dialog).evaluate(node=>node.open),true);
      assert.equal((await drafts(site.page))[kind+':'+kind+'-b'].fields.title,'B 的未保存标题');
      assert.equal((await drafts(site.page))[kind+':'+kind+'-a'],undefined);
      await site.page.reload();await site.ready();await open(site.page,kind,'b');
      assert.equal(await site.page.locator(modes[kind].form+' [name=title]').inputValue(),'B 的未保存标题');
      assert.deepEqual(site.errors,[]);
    }finally{await site.close();}
  });

  test(`late ${kind} deletion does not close or erase a newer editor for A itself`,async()=>{
    const site=await fixture();try{
      await open(site.page,kind);const gate=site.hold();await run(site.page,kind,'remove');await site.page.locator('#actionDialogConfirm').click();await started(gate);
      await site.page.locator(modes[kind].close).click();await open(site.page,kind);await fill(site.page,kind,'重新打开 A 的新草稿');
      await finish(site.page,gate,'remove');
      assert.equal(await site.page.locator(modes[kind].dialog).evaluate(node=>node.open),true);
      assert.equal((await drafts(site.page))[kind+':'+kind+'-a'].fields.title,'重新打开 A 的新草稿');
      assert.deepEqual(site.errors,[]);
    }finally{await site.close();}
  });

  test(`${kind} visibility sends a field-only PATCH and protects an overlapping editor save`,async()=>{
    const site=await fixture();try{
      const gate=site.hold();await run(site.page,kind,'visibility');await started(gate);
      assert.deepEqual(site.requests.filter(request=>request.method==='PATCH').at(-1),{method:'PATCH',path:'/api/visibility',body:{items:[{type:kind,id:kind+'-a'}],visibility:'private'}});
      await open(site.page,kind);await fill(site.page,kind);await run(site.page,kind,'submit');await site.page.evaluate(async()=>await window.interactionsubmit);
      assert.equal(site.requests.filter(request=>request.method==='PUT').length,0,'in-flight visibility must not race a full record save');
      assert.equal(await site.page.locator(modes[kind].dialog).evaluate(node=>node.open),true);
      assert.equal((await drafts(site.page))[kind+':'+kind+'-a'].fields.title,'新的已编辑标题');
      await finish(site.page,gate,'visibility');
      assert.equal(await site.page.locator(modes[kind].form+' [name=visibility]').inputValue(),'private');
      await run(site.page,kind,'submit');await site.page.evaluate(async()=>await window.interactionsubmit);
      const saved=await record(site.page,kind);assert.equal(saved.title,'新的已编辑标题');assert.equal(saved[modes[kind].field],'新的未丢失正文');assert.equal(saved.visibility,'private');
      assert.deepEqual(site.errors,[]);
    }finally{await site.close();}
  });

  test(`${kind} visibility cannot race a save whose editor has already closed`,async()=>{
    const site=await fixture();try{
      await open(site.page,kind);await fill(site.page,kind);const gate=site.hold();await run(site.page,kind,'submit');await started(gate);
      await site.page.locator(modes[kind].close).click();await run(site.page,kind,'visibility');await site.page.evaluate(async()=>await window.interactionvisibility);
      assert.equal(site.requests.filter(request=>request.path==='/api/visibility').length,0);
      assert.equal(site.requests.filter(request=>request.method==='PUT').length,1);
      await finish(site.page,gate,'submit');await run(site.page,kind,'visibility');await site.page.evaluate(async()=>await window.interactionvisibility);
      const saved=await record(site.page,kind);assert.equal(saved.title,'新的已编辑标题');assert.equal(saved.visibility,'private');
      assert.deepEqual(site.errors,[]);
    }finally{await site.close();}
  });

  test(`failed ${kind} visibility retains the draft and releases its operation lock`,async()=>{
    const site=await fixture();try{
      const gate=site.hold(503);await run(site.page,kind,'visibility');await started(gate);
      await open(site.page,kind);await fill(site.page,kind);await finish(site.page,gate,'visibility');
      assert.equal((await record(site.page,kind)).visibility,'public');
      assert.equal((await drafts(site.page))[kind+':'+kind+'-a'].fields.title,'新的已编辑标题');
      await run(site.page,kind,'submit');await site.page.evaluate(async()=>await window.interactionsubmit);
      assert.equal((await record(site.page,kind)).title,'新的已编辑标题');
      assert.deepEqual(site.errors,[]);
    }finally{await site.close();}
  });

  test(`${kind} visibility updated=0 leaves state unchanged and permits retry`,async()=>{
    const site=await fixture();try{
      const gate=site.hold();gate.zero=true;await run(site.page,kind,'visibility');await started(gate);await finish(site.page,gate,'visibility');
      assert.equal((await record(site.page,kind)).visibility,'public');
      assert.match(await site.page.locator('#toast').textContent(),/未更新/);
      await run(site.page,kind,'visibility');await site.page.evaluate(async()=>await window.interactionvisibility);
      assert.equal((await record(site.page,kind)).visibility,'private');assert.deepEqual(site.errors,[]);
    }finally{await site.close();}
  });

  test(`failed ${kind} save releases the lock for a visibility retry`,async()=>{
    const site=await fixture();try{
      await open(site.page,kind);await fill(site.page,kind);const gate=site.hold(503);await run(site.page,kind,'submit');await started(gate);await finish(site.page,gate,'submit');
      assert.equal((await drafts(site.page))[kind+':'+kind+'-a'].fields.title,'新的已编辑标题');
      await site.page.locator(modes[kind].close).click();await run(site.page,kind,'visibility');await site.page.evaluate(async()=>await window.interactionvisibility);
      assert.equal((await record(site.page,kind)).visibility,'private');assert.deepEqual(site.errors,[]);
    }finally{await site.close();}
  });

  test(`late ${kind} visibility cannot refill private data after logout`,async()=>{
    const site=await fixture();try{
      const gate=site.hold();await run(site.page,kind,'visibility');await started(gate);
      await site.page.evaluate(()=>globalThis.__sparkboxRuntime.toggleAdminMode());
      await site.page.waitForFunction(()=>!globalThis.__sparkboxRuntime.state.adminToken&&!globalThis.__sparkboxRuntime.state.loadingRemote);
      await finish(site.page,gate,'visibility');
      const state=await site.page.evaluate(()=>({privateItems:globalThis.__sparkboxRuntime.getAllItems().filter(item=>item.visibility==='private').length,drafts:sessionStorage.getItem('sparkbox.editor-drafts.v1')}));
      assert.equal(state.privateItems,0);assert.equal(state.drafts,null);assert.deepEqual(site.errors,[]);
    }finally{await site.close();}
  });

  test(`${kind} visibility retries an expired administrator token and keeps editor drafts`,async()=>{
    const site=await fixture({privateItem:true});try{
      const prompts=[];site.page.on('dialog',async dialog=>{prompts.push(dialog.type());await dialog.accept('synthetic-retry-token-local-only');});
      const gate=site.hold(401);await run(site.page,kind,'visibility');await started(gate);
      await open(site.page,kind);await fill(site.page,kind,'重新验证后保留的草稿');
      await finish(site.page,gate,'visibility');
      assert.deepEqual(prompts,['prompt']);
      assert.equal(site.requests.filter(request=>request.path==='/api/visibility').length,2);
      assert.equal((await record(site.page,kind)).visibility,'public');
      assert.equal((await drafts(site.page))[kind+':'+kind+'-a'].fields.title,'重新验证后保留的草稿');
      assert.deepEqual(site.errors,[]);
    }finally{await site.close();}
  });

  test(`canceling ${kind} visibility authentication keeps the draft and releases its lock`,async()=>{
    const site=await fixture();try{
      const prompts=[];site.page.on('dialog',async dialog=>{prompts.push(dialog.type());await dialog.dismiss();});
      const gate=site.hold(403);await run(site.page,kind,'visibility');await started(gate);
      await open(site.page,kind);await fill(site.page,kind,'取消验证后保留的草稿');
      await finish(site.page,gate,'visibility');
      assert.deepEqual(prompts,['prompt']);assert.equal(site.requests.filter(request=>request.path==='/api/visibility').length,1);
      assert.equal((await drafts(site.page))[kind+':'+kind+'-a'].fields.title,'取消验证后保留的草稿');
      await site.page.evaluate(()=>{const runtime=globalThis.__sparkboxRuntime;runtime.saveAdminToken('synthetic-local-relogin');runtime.state.adminAuthenticated=true;});
      await run(site.page,kind,'visibility');await site.page.evaluate(async()=>await window.interactionvisibility);
      assert.equal((await record(site.page,kind)).visibility,'private');assert.deepEqual(site.errors,[]);
    }finally{await site.close();}
  });
}
