import { h } from 'vue';
import type { App, Component } from 'vue';
import type { PluginAPI, PluginInstance } from '@tak-ps/cloudtak';

import VoicePanel from './lib/VoicePanel.vue';
import PttFloatingControl from './lib/PttFloatingControl.vue';
import { shutdownChatterSession } from './lib/chatter-session.js';

const MENU_KEY = 'cloudtak-chatter';
const ROUTE_NAME = 'home-menu-plugin-cloudtak-chatter';
const FLOAT_UID = 'cloudtak-chatter-ptt';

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

        if (!this.api.float.has(FLOAT_UID)) {
            const width = window.innerWidth < 520 ? Math.min(280, Math.max(220, window.innerWidth - 24)) : 280;
            this.api.float.add({
                uid: FLOAT_UID,
                name: 'Chatter PTT',
                component: PttFloatingControl,
                props: {
                    openPanel: () => {
                        void this.api.router.push({ name: ROUTE_NAME });
                    }
                },
                width,
                height: 270,
                x: Math.max(12, window.innerWidth - width - 16),
                y: Math.max(108, window.innerHeight - 386)
            });
        }
    }

    async disable(): Promise<void> {
        this.api.float.remove(FLOAT_UID);
        shutdownChatterSession();
        this.api.menu.remove(MENU_KEY);
        this.api.router.removeRoute(ROUTE_NAME);
    }
}
