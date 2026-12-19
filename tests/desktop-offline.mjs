// Exercise the actual bundled editor transport against the packaged server.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';

export async function offlineEdit(root, base, chapterId, { beforeEdit, expectSaved = true } = {}) {
  const { CollabProvider, SharedDoc: Doc } = await import(pathToFileURL(path.join(root, 'resources/app.asar.unpacked/public/dist/editor-engines.js')));
  const descriptors = new Map(['window','navigator','WebSocket'].map(k => [k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  const browser = Object.assign(new EventTarget(), {location:new URL(base)});
  const network = {onLine:false};
  const endpoint = '/collab?chapter='+encodeURIComponent(chapterId);
  const docs = [];
  function connect(desktop) {
    const doc = new Doc();
    const provider = new CollabProvider(endpoint, doc, {desktop});
    docs.push({doc,provider});
    return {doc,provider};
  }
  try {
    for (const [key,value] of Object.entries({window:browser,navigator:network,WebSocket})) {
      Object.defineProperty(globalThis,key,{value,configurable:true});
    }
    const web = connect(false);
    assert.equal(web.provider.ws,null,'web must respect offline startup');
    const {doc,provider} = connect(true);
    assert.ok(provider.ws,'local server should connect without external network');
    const socket = provider.ws;
    await once(socket,'open');
    for(let i=0;i<100 && !provider.synced;i++)await delay(25);
    assert.ok(provider.synced,'local sync');
    network.onLine=true;
    browser.dispatchEvent(new Event('online'));
    assert.ok(web.provider.ws);
    await once(web.provider.ws,'open');
    network.onLine=false;
    browser.dispatchEvent(new Event('offline'));
    assert.equal(web.provider.ws,null);
    assert.equal(provider.ws,socket);
    assert.equal(provider.connected,true);
    await beforeEdit?.();
    const text=doc.getText('content');
    text.insert(text.length,'离线续写');
    assert.equal(await provider.flush(4000),expectSaved);
  } finally {
    for (const {doc,provider} of docs) {provider.destroy();doc.destroy();}
    for (const [key,descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis,key,descriptor);
      else delete globalThis[key];
    }
  }
}
