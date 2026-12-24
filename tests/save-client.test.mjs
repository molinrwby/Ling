import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CollabProvider, SharedDoc } from '../public/dist/editor-engines.js';

test('编辑器仅确认对应的保存请求，迟到回执不确认新稿', async t => {
  const sent=[];
  class Socket {
    static OPEN=1;
    readyState=1;
    send(value){ if(typeof value==='string')sent.push(value); }
    close(){}
  }
  for(const [key,value] of Object.entries({WebSocket:Socket,window:Object.assign(new EventTarget(),{location:new URL('http://127.0.0.1:5000/')})})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key];});
  }
  const doc=new SharedDoc();
  const provider=new CollabProvider('/collab',doc,{desktop:true});
  try {
    const socket=provider.ws;
    socket.onopen();
    let syncCount = 0;
    provider.on('sync', () => { syncCount += 1; });
    // A server Step 1 requests our state; its Step 2 completes this client's sync.
    socket.onmessage({ data: Uint8Array.of(0, 0, 1, 0).buffer });
    assert.equal(provider.synced, false);
    assert.equal(syncCount, 0);
    socket.onmessage({ data: Uint8Array.of(0, 1, 2, 0, 0).buffer });
    assert.equal(provider.synced, true);
    assert.equal(syncCount, 1);
    const first=provider.flush(),second=provider.flush();
    socket.onmessage({data:'flushed'});
    socket.onmessage({data:'flush-error'});
    assert.deepEqual(await Promise.all([first,second]),[true,false]);
    assert.equal(await provider.flush(5),false);
    const retry=provider.flush();
    socket.onmessage({data:'flushed'});
    socket.onmessage({data:'flush-error'});
    assert.equal(await retry,false);
    const pending=provider.flush();
    provider.disconnect();
    assert.equal(await pending,false);
    assert.deepEqual(sent,Array(5).fill('flush'));
  } finally {provider.destroy();doc.destroy();}
});
