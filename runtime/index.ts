import { defineComponent, h, onBeforeUnmount, onMounted, ref, Teleport } from 'vue';
import type { App } from 'vue';
import type { PluginAPI, PluginInstance } from '@tak-ps/cloudtak';
import { ChatterMapPlugin } from '../lib/chatter-plugin.js';
import { mobileApp, requireRuntimeGatewayProtocol, setOpusPlaybackFactory } from '../lib/chatter-session.js';
import VoicePanel from './VoicePanel.js';
import { panelStyle } from './panel-style.js';
import { createOpusPlayback } from './opus-playback.mjs';

export default class ChatterRuntimePlugin {
    static install(_app: App, api: PluginAPI): PluginInstance {
        requireRuntimeGatewayProtocol();
        setOpusPlaybackFactory(createOpusPlayback);
        const panel = defineComponent({
            setup() {
                // CloudTAK places web plugins inside its desktop sidebar even
                // on a phone. Move only the small-screen web panel to the body
                // so that the sidebar's clipping and stacking do not hide it.
                const compactLayout = window.matchMedia('(max-width: 600px), (max-height: 500px) and (pointer: coarse)');
                const mobileWeb = ref(!mobileApp && compactLayout.matches);
                const updateViewport = () => { mobileWeb.value = !mobileApp && compactLayout.matches; };
                onMounted(() => compactLayout.addEventListener('change', updateViewport));
                onBeforeUnmount(() => compactLayout.removeEventListener('change', updateViewport));
                return () => [
                    h('style', panelStyle),
                    h(Teleport, { to: 'body', disabled: !mobileWeb.value }, [
                        h(VoicePanel, {
                            class: mobileWeb.value ? 'chatter-mobile-web-panel' : undefined,
                            onClose: () => { void api.router.push({ name: 'home' }); }
                        })
                    ])
                ];
            }
        });
        return new ChatterMapPlugin(api, panel);
    }
}
