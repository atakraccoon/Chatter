import { h } from 'vue';
import type { App, Component } from 'vue';
import type { PluginAPI, PluginInstance } from '@tak-ps/cloudtak';

import VoicePanel from './lib/VoicePanel.vue';

const MENU_KEY = 'cloudtak-chatter';
const ROUTE_NAME = 'home-menu-plugin-cloudtak-chatter';

const VoiceIcon: Component = {
    render: () => h('span', {
        class: 'cloudtak-voice-menu-icon',
        role: 'img',
            'aria-label': 'Chatter'
    }, 'PTT')
};

export default class CloudTAKVoicePlugin implements PluginInstance {
    private readonly api: PluginAPI;

    constructor(api: PluginAPI) {
        this.api = api;
    }

    static async install(_app: App, api: PluginAPI): Promise<PluginInstance> {
        return new CloudTAKVoicePlugin(api);
    }

    async enable(): Promise<void> {
        this.api.routes.add({
            path: 'plugin-voice',
            name: ROUTE_NAME,
            component: {
                render: () => h(VoicePanel)
            }
        }, 'home-menu');

        this.api.menu.add({
            key: MENU_KEY,
            label: 'Chatter',
            route: ROUTE_NAME,
            tooltip: 'Chatter',
            description: 'MeshRelay push-to-talk voice',
            icon: VoiceIcon
        });
    }

    async disable(): Promise<void> {
        this.api.menu.remove(MENU_KEY);
        this.api.router.removeRoute(ROUTE_NAME);
    }
}
