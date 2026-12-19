const wait=ms=>new Promise(ok=>setTimeout(ok,ms));
async function until(fn,msg){for(let i=0;i<100;i++){if(await fn())return;await wait(100)}throw Error(msg)}
async function api(p,data){const r=await fetch('/api/'+p,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{});if(!r.ok)throw Error(p+' '+r.status);return r.json()}
const report=async title=>{await api('books',{title});await wait(300);window.close()};
try{
 if(!(await api('library')).books.length) await api('books',{title:'UI loaded'});
 await until(()=>window.lingApp?.getState().plugins.length===8,'plugins');
 const {books}=await api('library');const key='隔离测试';let book=books.find(b=>b.title===key);
 if(!book){book=(await api('books',{title:key})).book;for(const docType of ['plain','markdown','rich'])await api('books/'+book.id+'/chapters',{title:docType,docType});location.reload()}
 else {
 const again=books.some(b=>b.title==='PASS1');
 const music=document.querySelector('[data-plugin-action="music-companion:open"]');
 if(!music)throw Error('music action');
 music.click();
 const dock=document.querySelector('.ling-music');
 await until(()=>dock&&!dock.hidden&&!dock.querySelector('.lm-card').hidden,'music opens');
 dock.querySelector('[data-fold]').click();
 if(!dock.hidden)throw Error('empty music dock should close');
 const shortcut=(key,ctrlKey=false)=>{
   const event=new KeyboardEvent('keydown',{key,ctrlKey,bubbles:true,cancelable:true});
   document.dispatchEvent(event);
   if(!event.defaultPrevented)throw Error('shortcut not handled '+key);
 };
 shortcut('k',true);
 await until(()=>!document.querySelector('#palette').hidden,'Ctrl+K opens palette');
 shortcut('Escape');
 await until(()=>document.querySelector('#palette').hidden,'Escape closes palette');
 if(!again){
   // Simulate the renderer's network status without changing the host network.
   Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
   window.dispatchEvent(new Event('offline'));
 }
 for(const c of book.chapters){
 await window.lingApp.openBook(book.id,c.id);
 await until(()=>window.lingApp.getState().editorMode===c.title,'mode '+c.title);
 const selector=c.title==='rich'?'.ProseMirror':'.cm-content';const sample='跨进程验收'+c.title;
 await until(()=>window.lingApp.saveCurrent(),'sync '+c.title);
 if(!again){if(!window.lingApp.insertText(sample))throw Error('insert');shortcut('s',true);}
 await until(()=>document.querySelector(selector)?.textContent.includes(sample),'visible '+c.title);
 await until(async()=> (await api('chapters/'+c.id)).chapter.content.includes(sample),'persisted '+c.title);
 }
 if(!again){
 delete navigator.onLine;
 window.dispatchEvent(new Event('online'));
 const chapterId=book.chapters[0].id;
 const beforeCheck=(await api('chapters/'+chapterId)).chapter;
 const manual=(await api('backups',{})).backup;
 const beforeBackups=(await api('backups')).backups.map(item=>item.id);
 document.querySelector('#admin-btn').click();
 await until(()=>document.querySelector('[data-admin-tab="backups"]'),'admin tabs');
 document.querySelector('[data-admin-tab="backups"]').click();
 const verifySelector=`[data-backup-verify="${CSS.escape(manual.id)}"]`;
 await until(()=>document.querySelector(verifySelector),'backup check button');
 document.querySelector(verifySelector).click();
 await until(()=>document.querySelector('#toast-stack').textContent.includes('个文件，未执行恢复'),'backup check confirmation');
 const afterCheck=(await api('chapters/'+chapterId)).chapter;
 if(afterCheck.content!==beforeCheck.content || afterCheck.rev!==beforeCheck.rev)throw Error('preflight changed chapter');
 if(JSON.stringify((await api('backups')).backups.map(item=>item.id))!==JSON.stringify(beforeBackups))throw Error('preflight changed backup list');
 shortcut('Escape');
 if(!window.showDirectoryPicker)throw Error('picker unavailable');
 const picker=window.showDirectoryPicker;
 const directory=await navigator.storage.getDirectory();
 const open=async()=>{window.lingApp.showCommandPalette();await wait(100);const option=[...document.querySelectorAll('.palette-item')].find(el=>el.textContent.includes('网盘同步'));if(!option)throw Error('missing sync');option.click();await wait(200)};
 try {
   window.showDirectoryPicker=undefined;
   await open();
   await until(()=>document.querySelector('#modal-body')?.textContent.includes('当前窗口不支持选择本地文件夹'),'unsupported picker guidance');
   if(document.querySelector('[data-receive]'))throw Error('receive offered without directory picker');
   shortcut('Escape');
 } finally { window.showDirectoryPicker=picker; }
 window.showDirectoryPicker=async()=>{throw new DOMException('fixture permission denied','NotAllowedError');};
 await open();
 document.querySelector('[data-receive]').click();
 await until(()=>document.querySelector('[data-sync-panel] [role=status]').textContent.includes('未获准访问该文件夹'),'picker denial guidance');
 if(document.querySelector('[data-receive]').disabled)throw Error('receive disabled after picker denial');
 window.showDirectoryPicker=async()=>{throw new DOMException('fixture cancellation','AbortError');};
 document.querySelector('[data-receive]').click();
 await until(()=>document.querySelector('[data-sync-panel] [role=status]').textContent.includes('已取消选择'),'picker cancellation');
 shortcut('Escape');
 window.showDirectoryPicker=async()=>directory;
 await open();document.querySelector('[data-send]').click();
 await until(()=>document.querySelector('[data-sync-panel] [role=status]').textContent.includes('已写入'),'write '+document.querySelector('[data-sync-panel]').innerText);
 document.querySelector('[data-receive]').click();await until(()=>document.querySelector('[data-results] button'),'receive');document.querySelector('[data-results] button').click();
 const originalFetch=window.fetch;
 let imports=0;
 let releaseImport;
 const heldImport=new Promise(resolve=>{ releaseImport=resolve; });
 window.fetch=function(request,options){
   if(String(request).endsWith('/api/library/import')){
     imports++;
     return originalFetch.call(this,request,options).then(async response=>{await heldImport;return response;});
   }
   return originalFetch.call(this,request,options);
 };
 try {
   const submit=document.querySelector('[data-modal-submit]');
   submit.click();
   // dispatchEvent reaches the delegated handler even while the button is disabled.
   submit.dispatchEvent(new MouseEvent('click',{bubbles:true}));
   await until(()=>imports>0,'import request');
   shortcut('Escape');
   document.querySelector('#admin-btn').click();
   await until(()=>document.querySelector('[data-admin-tab="backups"]'),'replacement modal');
   releaseImport();
   await until(()=>document.querySelector('#toast-stack').textContent.includes('已接收副本'),'import completion');
   await until(()=>window.lingApp.getState().books.filter(b=>b.title===key).length===2,'library refreshed');
   if(!document.querySelector('[data-admin-tab="backups"]'))throw Error('old import closed the replacement modal');
   if(imports!==1)throw Error('duplicate snapshot import request');
   shortcut('Escape');
 } finally { releaseImport(); window.fetch=originalFetch; }
 await until(async()=> (await api('library')).books.filter(b=>b.title===key&&b.chapters.length===3).length===2,'copy');
 }
 await report(again?'PASS2':'PASS1');
 }
}catch(e){await report('FAIL '+e.message.slice(0,55))}
