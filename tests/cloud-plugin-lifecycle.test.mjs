import test from 'node:test';
import assert from 'node:assert/strict';
import { ClientPluginHost } from '../public/js/plugin-host.js';

const plugin = { id: 'fixture', name: 'Fixture', version: '1.0.0', enabled: true, active: true, clientUrl: '/plugin-assets/fixture/client.js' };
const local = { ...plugin, styles: ['/plugin-assets/fixture/style.css'] };
const latch = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test('cloud state revokes local UI, styles, commands and listeners and can re-enable', async t => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const styles = new Set();
  globalThis.window = { location: { origin: 'http://127.0.0.1' } };
  globalThis.document = {
    createElement: () => ({ dataset: {}, remove() { styles.delete(this); } }),
    head: { appendChild(link) { styles.add(link); } }
  };
  t.after(() => { globalThis.window = previousWindow; globalThis.document = previousDocument; });

  const listeners = new Set();
  const events = { on(name, handler) { listeners.add(handler); return () => listeners.delete(handler); } };
  let catalog = { plugins: [{ ...plugin, enabled: false, defaultEnabled: true }] };
  const host = new ClientPluginHost({ events }, {
    readCloudPlugins: async () => { if (catalog instanceof Error) throw catalog; return catalog; },
    readLocalPlugins: async () => [local]
  });
  let activations = 0, stops = 0, commandRuns = 0;
  host._importClient = async () => ({ activate(ctx) {
    activations++;
    ctx.on('state:changed', () => {});
    ctx.ui.addHeaderAction({ id: 'fixture', label: 'Fixture', onClick() {} });
    ctx.ui.addCommand({ id: 'fixture', title: 'Fixture', run() { commandRuns++; } });
    return async () => { await Promise.resolve(); stops++; };
  } });

  await host.load();
  assert.equal(activations, 0);
  assert.equal(styles.size, 0);
  catalog = { plugins: [plugin] };
  await host.load();
  assert.equal(activations, 1);
  assert.equal(styles.size, 1);
  assert.equal(host.slots.header.length, 1);
  assert.equal(listeners.size, 1);
  assert.ok(host.getClientModule(plugin.id));
  assert.equal(await host.load(), false, 'unchanged catalog preserves the current generation');
  const staleCommand = host.getCommands()[0];
  staleCommand.run();
  assert.equal(commandRuns, 1);

  catalog = { plugins: [{ ...plugin, active: false, enabled: false }] };
  await host.load();
  staleCommand.run();
  assert.equal(commandRuns, 1, 'a retained command cannot execute after revocation');
  assert.equal(stops, 1);
  assert.equal(styles.size, 0);
  assert.equal(host.slots.header.length, 0);
  assert.equal(host.getCommands().length, 0);
  assert.equal(host.getClientModule(plugin.id), undefined);
  assert.equal(listeners.size, 0);

  catalog = { plugins: [plugin] };
  await host.load();
  assert.equal(activations, 2);
  catalog = new Error('current bookroom unreachable');
  await assert.rejects(host.load(), /current bookroom unreachable/);
  assert.equal(stops, 2);
  assert.deepEqual(host.plugins, []);
  assert.equal(styles.size, 0);
  assert.equal(listeners.size, 0);
});

test('a revoked or superseded cloud generation cannot activate or register late', async t => {
  const previousWindow = globalThis.window;
  globalThis.window = { location: { origin: 'http://127.0.0.1' } };
  t.after(() => { globalThis.window = previousWindow; });
  let catalog = { plugins: [plugin] };
  const host = new ClientPluginHost({}, { readCloudPlugins: async () => catalog, readLocalPlugins: async () => [plugin] });
  const importing = latch(), module = latch();
  host._importClient = () => { importing.resolve(); return module.promise; };
  const old = host.load();
  await importing.promise;
  catalog = { plugins: [] };
  assert.equal(await host.load(), true);
  module.resolve({ activate() { assert.fail('stale imported plugin activated'); } });
  assert.equal(await old, false);

  const activating = latch(), finish = latch();
  let stopped = 0;
  catalog = { plugins: [plugin] };
  host._importClient = async () => ({ async activate(ctx) {
    activating.resolve();
    await finish.promise;
    ctx.ui.addCommand({ id: 'late', title: 'Late', run() {} });
    ctx.onState(() => {}); // stale listener must not touch the app (which has no event emitter)
    return () => { stopped++; };
  } });
  const pending = host.load();
  await activating.promise;
  await host.unload();
  finish.resolve();
  assert.equal(await pending, false);
  assert.equal(stopped, 1);
  assert.deepEqual(host.getCommands(), []);
  assert.deepEqual(host.plugins, []);
});
