import { defineComponent, h } from 'vue';
import type { App } from 'vue';
import type { PluginAPI, PluginInstance } from '@tak-ps/cloudtak';
import { ChatterMapPlugin } from '../lib/chatter-plugin.js';
import { requireRuntimeGatewayProtocol, setOpusPlaybackFactory } from '../lib/chatter-session.js';
import VoicePanel from './VoicePanel.js';
import { panelStyle } from './panel-style.js';
import { createOpusPlayback } from './opus-playback.mjs';

export default class ChatterRuntimePlugin {
    static install(_app: App, api: PluginAPI): PluginInstance {
        requireRuntimeGatewayProtocol();
        setOpusPlaybackFactory(createOpusPlayback);
        const panel = defineComponent({
            setup() {
                return () => [
                    h('style', panelStyle),
                    h(VoicePanel, { onClose: () => { void api.router.push({ name: 'home' }); } })
                ];
            }
        });
        return new ChatterMapPlugin(api, panel);
    }
}
