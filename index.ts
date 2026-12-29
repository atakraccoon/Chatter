import type { App } from 'vue';
import type { PluginAPI, PluginInstance } from '@tak-ps/cloudtak';
import { ChatterMapPlugin } from './lib/chatter-plugin.js';
import VoicePanel from './lib/VoicePanel.vue';

export default class CloudTAKVoicePlugin {
    static install(_app: App, api: PluginAPI): PluginInstance {
        return new ChatterMapPlugin(api, VoicePanel);
    }
}
