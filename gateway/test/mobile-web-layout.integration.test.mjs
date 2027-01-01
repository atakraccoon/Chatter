import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const browserPath = process.env.CHATTER_BROWSER_BINARY;
const stage = process.env.CHATTER_LAYOUT_STAGE || 'full';
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The sidebar and top bar reproduce the relevant CloudTAK 14.10 layout:
// a clipped surface inside a z-index-4 sidebar below a separate top bar.
const page = `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html, body { margin: 0; width: 100%; height: 100%; }
  .host-top { position: absolute; z-index: 20; top: 8px; left: 8px; right: 8px;
    height: 52px; background: #ddd; }
  .host-sidebar { position: absolute; z-index: 4; top: 76px; right: 8px;
    width: 400px; height: calc(100% - 92px); }
  .host-surface { overflow: hidden; position: relative; width: 100%; height: 100%; }
  #app { width: 100%; height: 100%; }
</style>
<div class="host-top">CloudTAK top bar</div>
<div class="host-sidebar"><div class="host-surface"><div id="app"></div></div></div>
<script type="module">
  import * as Vue from '/vue.js';
  globalThis.__CLOUDTAK__ = { vue: Vue };
  localStorage.setItem('CapacitorStorage.token', 'fixture-token');
  if (new URL(location.href).searchParams.has('native')) {
    // Native CloudTAK renders the router directly, outside the web sidebar.
    document.querySelector('.host-sidebar').style.cssText = 'position:static;width:100%;height:100%';
    document.querySelector('.host-surface').style.overflow = 'visible';
    globalThis.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { Preferences: { get: async () => ({ value: null }) } }
    };
  }
  try {
    const { default: Plugin } = await import('/plugin.js');
    const current = Vue.shallowRef(null);
    let routeComponent;
    const api = {
      routes: { add(route) { routeComponent = route.component; current.value = route.component; } },
      menu: { add() {}, remove() {} },
      controls: { add() {}, remove() {} },
      profile: { stream() { return { subscribe() { return { unsubscribe() {} }; } }; } },
      router: {
        hasRoute() { return false; },
        removeRoute() {},
        push(route) { if (route.name === 'home') current.value = null; return Promise.resolve(); }
      }
    };
    const app = Vue.createApp({ setup: () => () => current.value ? Vue.h(current.value) : null });
    app.mount('#app');
    const plugin = Plugin.install(app, api);
    await plugin.enable();
    await Vue.nextTick();
    window.__fixture = { open() { current.value = routeComponent; } };
    window.__ready = true;
  } catch (error) {
    window.__fixtureError = String(error && error.stack || error);
  }
</script>`;

test('runtime panel stays usable in a phone browser and preserves desktop and app layouts', {
    skip: !browserPath && 'Set CHATTER_BROWSER_BINARY to run the real-browser layout test',
    timeout: 60000
}, async () => {
    const files = {
        '/plugin.js': await readFile(join(root, 'runtime/dist/index.js')),
        '/vue.js': await readFile(join(root, 'runtime/node_modules/vue/dist/vue.esm-browser.prod.js'))
    };
    const app = createServer((request, response) => {
        const path = new URL(request.url, 'http://localhost').pathname;
        if (path === '/') {
            response.setHeader('content-type', 'text/html');
            response.end(page);
        } else if (files[path]) {
            response.setHeader('content-type', 'application/javascript');
            response.end(files[path]);
        } else if (path === '/chatter/config') {
            response.setHeader('content-type', 'application/json');
            response.end(JSON.stringify({
                gatewayProtocol: 'chatter-runtime/1',
                methods: { native: true, oidc: false, guest: true },
                guestEvents: [{ id: 'demo', label: 'Demo event' }],
                systemAdmin: false,
                deviceAvailable: false
            }));
        } else {
            response.writeHead(404).end();
        }
    });
    app.listen(0, '127.0.0.1');
    await once(app, 'listening');
    const debug = createServer();
    debug.listen(0, '127.0.0.1');
    await once(debug, 'listening');
    const debugPort = debug.address().port;
    await new Promise((resolve) => debug.close(resolve));
    const directory = await mkdtemp(join(tmpdir(), 'chatter-layout-'));
    let browser;
    let socket;
    let browserLog = '';
    try {
        browser = spawn(browserPath, [
            '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
            '--disable-background-networking', `--user-data-dir=${directory}`,
            `--remote-debugging-port=${debugPort}`, 'about:blank'
        ], { stdio: ['ignore', 'ignore', 'pipe'] });
        browser.stderr.on('data', (part) => { browserLog += part; });
        let target;
        for (let attempt = 0; attempt < 300; attempt += 1) {
            try {
                const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
                target = targets.find((item) => item.type === 'page' && item.webSocketDebuggerUrl);
                if (target) break;
            } catch { /* Chrome is starting. */ }
            if (browser.exitCode !== null) throw new Error(`Chrome exited: ${browserLog}`);
            await delay(50);
        }
        if (!target) throw new Error(`Chrome DevTools did not start: ${browserLog}`);
        socket = new WebSocket(target.webSocketDebuggerUrl);
        await once(socket, 'open');
        const pending = new Map();
        let nextId = 0;
        socket.on('message', (raw) => {
            const message = JSON.parse(raw.toString());
            const item = pending.get(message.id);
            if (!item) return;
            pending.delete(message.id);
            if (message.error) item.reject(new Error(message.error.message));
            else item.resolve(message.result);
        });
        const call = (method, params = {}) => new Promise((resolve, reject) => {
            const id = ++nextId;
            pending.set(id, { resolve, reject });
            socket.send(JSON.stringify({ id, method, params }));
        });
        const evaluate = async (expression) => {
            const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
            if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
            return result.result.value;
        };
        const waitFor = async (expression, label) => {
            for (let attempt = 0; attempt < 200; attempt += 1) {
                const failure = await evaluate('window.__fixtureError');
                if (failure) throw new Error(failure);
                if (await evaluate(expression)) return;
                await delay(50);
            }
            throw new Error(`Timed out waiting for ${label}`);
        };
        const viewport = async (width, height, touch) => {
            await call('Emulation.setTouchEmulationEnabled', { enabled: touch });
            await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: touch });
        };
        const layout = async () => evaluate(`(() => {
            const panel = document.querySelector('.chatter-mobile-panel');
            if (!panel) return null;
            const rect = panel.getBoundingClientRect();
            const close = panel.querySelector('.chatter-mobile-header button');
            const button = close.getBoundingClientRect();
            const hit = document.elementFromPoint(button.left + button.width / 2, button.top + button.height / 2);
            const body = panel.querySelector('.chatter-mobile-body');
            return {
              width: innerWidth, height: innerHeight, left: rect.left, top: rect.top,
              right: rect.right, bottom: rect.bottom, panelWidth: rect.width,
              inBody: panel.parentElement === document.body,
              inSidebar: Boolean(panel.closest('.host-sidebar')),
              webClass: panel.classList.contains('chatter-mobile-web-panel'),
              appClass: panel.classList.contains('chatter-mobile-app-panel'),
              closeVisible: hit === close || close.contains(hit),
              scrollHeight: body.scrollHeight, clientHeight: body.clientHeight,
              marker: panel.dataset.testMarker || ''
            };
        })()`);
        const assertPhone = (value) => {
            assert.ok(value.inBody && value.webClass, JSON.stringify(value));
            assert.ok(value.left >= 0 && value.left <= 16, JSON.stringify(value));
            assert.ok(value.top >= 0 && value.top <= 16, JSON.stringify(value));
            assert.ok(value.right <= value.width && value.bottom <= value.height, JSON.stringify(value));
            assert.ok(value.panelWidth >= value.width - 32, JSON.stringify(value));
            assert.ok(value.closeVisible, JSON.stringify(value));
        };
        await call('Page.enable');
        await viewport(390, 844, true);
        await call('Page.navigate', { url: `http://127.0.0.1:${app.address().port}/` });
        await waitFor('Boolean(window.__ready && document.querySelector(".chatter-mobile-panel"))', 'phone panel');
        if (stage === 'mount') return;
        await waitFor('Boolean(document.querySelector(".chatter-mobile-card"))', 'account controls');
        if (stage === 'controls') return;
        let result = await layout();
        assertPhone(result);
        if (stage === 'portrait') return;
        await viewport(390, 420, true);
        await waitFor('innerHeight === 420', 'short phone viewport');
        result = await layout();
        assertPhone(result);
        assert.ok(result.scrollHeight > result.clientHeight, JSON.stringify(result));
        assert.equal(await evaluate(`(() => {
            const body = document.querySelector('.chatter-mobile-body');
            body.scrollTop = body.scrollHeight;
            return body.scrollTop > 0;
        })()`), true);
        if (stage === 'scroll') return;
        await evaluate('document.querySelector(".chatter-mobile-panel").dataset.testMarker = "same-panel"');
        await viewport(844, 390, true);
        await waitFor('Boolean(innerWidth === 844 && document.querySelector(".chatter-mobile-web-panel"))', 'landscape phone');
        result = await layout();
        assertPhone(result);
        assert.equal(result.marker, 'same-panel');
        if (stage === 'landscape') return;
        await viewport(1280, 800, false);
        await waitFor('innerWidth === 1280 && !document.querySelector(".chatter-mobile-web-panel")', 'desktop sidebar');
        result = await layout();
        assert.ok(result.inSidebar && !result.inBody && !result.appClass, JSON.stringify(result));
        assert.ok(result.panelWidth <= 400, JSON.stringify(result));
        assert.equal(result.marker, 'same-panel');
        if (stage === 'desktop') return;
        await viewport(390, 844, true);
        await waitFor('Boolean(document.querySelector(".chatter-mobile-web-panel"))', 'phone panel after resize');
        await evaluate('document.querySelector(".chatter-mobile-header button").click()');
        await waitFor('!document.querySelector(".chatter-mobile-panel")', 'close button');
        if (stage === 'close') return;
        await call('Page.navigate', { url: `http://127.0.0.1:${app.address().port}/?native=1` });
        await waitFor('Boolean(window.__ready && document.querySelector(".chatter-mobile-app-panel"))', 'native app panel');
        result = await layout();
        assert.ok(result.appClass && !result.webClass && !result.inBody, JSON.stringify(result));
        assert.ok(result.closeVisible, JSON.stringify(result));
    } finally {
        socket?.terminate();
        if (browser && browser.exitCode === null && browser.signalCode === null) {
            browser.kill('SIGTERM');
            await once(browser, 'exit');
        }
        await new Promise((resolve) => app.close(resolve));
        // Chromium subprocesses may briefly keep writing after browser exit.
        await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
});
