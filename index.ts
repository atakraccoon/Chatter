import { defineComponent, h, watch } from 'vue';
import type { App, Component } from 'vue';
import type { PluginAPI, PluginInstance } from '@tak-ps/cloudtak';

import VoicePanel from './lib/VoicePanel.vue';
import {
    canPushToTalk,
    floorGranted,
    floorRequesting,
    initializeChatterSession,
    pttDockSide,
    pttHeld,
    releasePtt,
    syncCallsignFromCloudTAK,
    shutdownChatterSession,
    startPtt
} from './lib/chatter-session.js';

const MENU_KEY = 'cloudtak-chatter';
const ROUTE_NAME = 'home-menu-plugin-cloudtak-chatter';
const PTT_CONTROL_KEY = 'cloudtak-chatter-ptt';
const PTT_RIGHT_GROUP = 'cloudtak-chatter-ptt-right';

const VoiceIcon: Component = {
    render: () => h('span', {
        class: 'cloudtak-voice-menu-icon',
        role: 'img',
        'aria-label': 'Chatter'
    }, 'PTT')
};

const PttControlIcon = defineComponent({
    inheritAttrs: false,
    props: {
        color: {
            type: String,
            default: '#d63939'
        },
        size: {
            type: Number,
            default: 24
        },
        stroke: {
            type: [String, Number],
            default: 2
        }
    },
    setup(props) {
        return () => h('span', {
            class: 'cloudtak-chatter-edge-icon',
            style: { backgroundColor: props.color },
            'aria-hidden': 'true'
        }, 'PTT');
    }
});

export default class CloudTAKVoicePlugin implements PluginInstance {
    private readonly api: PluginAPI;

    private profileSubscription?: { unsubscribe: () => void };

    private stopDockWatch?: () => void;

    private controlStyle?: HTMLStyleElement;

    private mapPttPointerId?: number;

    private ignoreMapPttClick = false;

    constructor(api: PluginAPI) {
        this.api = api;
    }

    static async install(_app: App, api: PluginAPI): Promise<PluginInstance> {
        return new CloudTAKVoicePlugin(api);
    }

    async enable(): Promise<void> {
        initializeChatterSession();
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

        this.profileSubscription = this.api.profile.stream('tak_callsign').subscribe((value) => {
            syncCallsignFromCloudTAK(value);
        });
        this.stopDockWatch = watch(pttDockSide, () => this.addPttControl());
        this.addPttControl();
        this.addRightControlStyle();
        document.addEventListener('pointerdown', this.onMapPttPointerDown, true);
        document.addEventListener('pointerup', this.onMapPttPointerUp, true);
        document.addEventListener('pointercancel', this.onMapPttPointerCancel, true);
    }

    async disable(): Promise<void> {
        this.profileSubscription?.unsubscribe();
        this.profileSubscription = undefined;
        this.stopDockWatch?.();
        this.stopDockWatch = undefined;
        document.removeEventListener('pointerdown', this.onMapPttPointerDown, true);
        document.removeEventListener('pointerup', this.onMapPttPointerUp, true);
        document.removeEventListener('pointercancel', this.onMapPttPointerCancel, true);
        this.controlStyle?.remove();
        this.controlStyle = undefined;
        this.api.controls.remove(PTT_CONTROL_KEY);
        shutdownChatterSession();
        this.api.menu.remove(MENU_KEY);
        this.api.router.removeRoute(ROUTE_NAME);
    }

    private addPttControl(): void {
        const side = pttDockSide.value;
        this.api.controls.add({
            key: PTT_CONTROL_KEY,
            group: side === 'left' ? 'map' : PTT_RIGHT_GROUP,
            order: side === 'left' ? 550 : 0,
            icon: PttControlIcon,
            title: () => pttHeld.value ? 'Release push to talk' : 'Push to talk',
            color: () => pttHeld.value ? '#2fb344' : '#d63939',
            visible: () => this.api.router.currentRoute.value.name !== ROUTE_NAME,
            onClick: () => {
                if (this.ignoreMapPttClick) {
                    this.ignoreMapPttClick = false;
                    return;
                }
                if (!canPushToTalk.value) {
                    void this.api.router.push({ name: ROUTE_NAME });
                    return;
                }
                if (pttHeld.value || floorRequesting.value || floorGranted.value) releasePtt();
                else void startPtt();
            }
        });
    }

    private addRightControlStyle(): void {
        if (this.controlStyle) return;
        this.controlStyle = document.createElement('style');
        this.controlStyle.dataset.chatterPttDock = 'right';
        this.controlStyle.textContent = `
            .cloudtak-left-controls .cloudtak-ctrl-group[data-group='${PTT_RIGHT_GROUP}'] {
                position: fixed;
                z-index: 4;
                top: calc(68px + var(--status-bar-height, 0px));
                right: calc(8px + env(safe-area-inset-right, 0px));
                left: auto;
                width: 40px;
                background: #fff;
                border: 1px solid #dce1e7;
                border-radius: 0.5rem;
                box-shadow: 0 2px 8px rgba(24, 36, 51, 0.16);
            }
            .cloudtak-left-controls .cloudtak-ctrl-btn[data-control='${PTT_CONTROL_KEY}'] {
                background: #fff;
                touch-action: none;
                user-select: none;
                -webkit-user-select: none;
            }
            .cloudtak-left-controls .cloudtak-ctrl-btn[data-control='${PTT_CONTROL_KEY}']:hover,
            .cloudtak-left-controls .cloudtak-ctrl-btn[data-control='${PTT_CONTROL_KEY}']:focus-visible {
                background: #fff;
            }
            @media (max-width: 767.98px) {
                .cloudtak-left-controls--nav .cloudtak-ctrl-group[data-group='${PTT_RIGHT_GROUP}'] {
                    top: calc(126px + var(--status-bar-height, 0px));
                }
            }
            .cloudtak-chatter-edge-icon {
                display: grid;
                place-items: center;
                width: 28px;
                height: 28px;
                border-radius: 50%;
                color: #fff;
                font-size: 9px;
                font-weight: 800;
                letter-spacing: -0.03em;
                line-height: 1;
            }
        `;
        document.head.appendChild(this.controlStyle);
    }

    private readonly onMapPttPointerDown = (event: PointerEvent): void => {
        if (event.button !== 0 || !canPushToTalk.value || this.mapPttPointerId !== undefined) return;
        if (!(event.target instanceof Element)) return;
        const control = event.target.closest(`[data-control='${PTT_CONTROL_KEY}']`);
        if (!(control instanceof HTMLElement)) return;
        this.mapPttPointerId = event.pointerId;
        event.preventDefault();
        try {
            control.setPointerCapture(event.pointerId);
        } catch {
            // Document-level pointer listeners still release PTT if capture is unavailable.
        }
        void startPtt();
    };

    private readonly onMapPttPointerUp = (event: PointerEvent): void => {
        if (this.mapPttPointerId !== event.pointerId) return;
        this.mapPttPointerId = undefined;
        this.ignoreMapPttClick = true;
        releasePtt();
        window.setTimeout(() => {
            this.ignoreMapPttClick = false;
        }, 0);
    };

    private readonly onMapPttPointerCancel = (event: PointerEvent): void => {
        if (this.mapPttPointerId !== event.pointerId) return;
        this.mapPttPointerId = undefined;
        releasePtt();
    };
}
