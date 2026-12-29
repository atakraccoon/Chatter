import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const source = stripTypeScriptTypes(readFileSync(new URL('../runtime/VoicePanel.ts', import.meta.url), 'utf8'), { mode: 'transform' })
    .replace("import { defineComponent, h, ref } from 'vue';", '')
    .replace("import * as voice from '../lib/chatter-session.js';", '')
    .replace('export default defineComponent(', 'return defineComponent(');

function renderPanel({ native = true, guest = true, oidc = true, deviceAvailable = false } = {}) {
    let saved;
    const settings = {
        meshRelayHost: 'relay.example.test', meshRelayPort: 5000,
        meshRelayServerFingerprint: 'ab'.repeat(32),
        meshRelayEnrollUrl: 'https://relay.example.test/enroll', callsignMode: 'cloudtak',
        callsignPrompt: 'Callsign', methods: { native, guest, oidc }, guestEvents: []
    };
    const values = {
        adminSettings: settings, signInMethods: { native, guest, oidc },
        guestEvents: [], configLoaded: true, systemAdmin: true, deviceAvailable,
        authenticated: false, status: 'Sign in to connect to MeshRelay.', callsignMode: 'cloudtak'
    };
    const refs = {};
    for (const [key, value] of Object.entries(values)) refs[key] = { value };
    const voice = new Proxy(refs, {
        get(target, key) {
            if (key === 'saveAdminSettings') return () => { saved = structuredClone(settings); };
            if (key in target) return target[key];
            return { value: false };
        }
    });
    const h = (tag, props, children) => {
        if (children === undefined && (typeof props !== 'object' || props === null || Array.isArray(props))) {
            children = props;
            props = {};
        }
        return { tag, props: props || {}, children };
    };
    const component = new Function('voice', 'defineComponent', 'h', 'ref', source)(voice, (x) => x, h, (value) => ({ value }));
    const tree = component.setup({}, { emit() {} })();
    return { tree, settings, saved: () => saved };
}
function nodes(node) {
    if (node == null) return [];
    if (Array.isArray(node)) return node.flatMap(nodes);
    if (typeof node !== 'object') return [node];
    return [node, ...nodes(node.children)];
}

test('runtime hides organization controls and preserves existing settings when saving', () => {
    const { tree, settings, saved } = renderPanel();
    const all = nodes(tree);
    const text = all.filter((x) => typeof x === 'string').join(' ');
    assert.doesNotMatch(text, /organization sign-in|https enrollment url|one-time code/i);
    assert.match(text, /MeshRelay account sign-in/);
    assert.match(text, /Join a guest event/);
    const save = all.find((x) => x?.tag === 'button' && x.children === 'Save Chatter settings');
    assert.ok(save);
    save.props.onClick();
    assert.deepEqual(saved().methods, settings.methods);
    assert.equal(saved().meshRelayEnrollUrl, settings.meshRelayEnrollUrl);
});

test('runtime explains when only the hidden sign-in method is configured', () => {
    const { tree } = renderPanel({ native: false, guest: false, oidc: true });
    const text = nodes(tree).filter((x) => typeof x === 'string').join(' ');
    assert.match(text, /No sign-in options are available/);
    assert.doesNotMatch(text, /organization sign-in|one-time code/i);
});
