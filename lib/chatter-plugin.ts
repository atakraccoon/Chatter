import { defineComponent, h, watch } from 'vue';
import type { Component } from 'vue';
import type { PluginAPI, PluginInstance } from '@tak-ps/cloudtak';

import {
    canPushToTalk,
    floorGranted,
    floorRequesting,
    initializeChatterSession,
    pttDockPosition,
    pttKeyCode,
    pttMode,
    pttHeld,
    receivingAudio,
    releasePtt,
    syncCallsignFromCloudTAK,
    syncCloudTAKIdentity,
    shutdownChatterSession,
    startPtt,
    togglePtt
} from './chatter-session.js';
import type { PttDockPosition } from './chatter-session.js';

const MENU_KEY = 'cloudtak-chatter';
const ROUTE_NAME = 'home-menu-plugin-cloudtak-chatter';
const PTT_CONTROL_KEY = 'cloudtak-chatter-ptt';
const PTT_GROUPS: Record<PttDockPosition, string> = {
    'top-left': 'cloudtak-chatter-ptt-top-left',
    'top-right': 'cloudtak-chatter-ptt-top-right',
    'bottom-left': 'cloudtak-chatter-ptt-bottom-left',
    'bottom-right': 'cloudtak-chatter-ptt-bottom-right'
};
const PTT_CONTROL_SIZE = 60;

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
            default: 'var(--tblr-primary, #206bc4)'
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

export class ChatterMapPlugin implements PluginInstance {
    private readonly api: PluginAPI;

    private readonly panel: Component;

    private enabled = false;

    private profileSubscription?: { unsubscribe: () => void };

    private identitySubscription?: { unsubscribe: () => void };

    private stopDockWatch?: () => void;

    private controlStyle?: HTMLStyleElement;

    private mapPttPointerId?: number;

    private ignoreMapPttClick = false;

    private keyboardPttCode?: string;

    constructor(api: PluginAPI, panel: Component) {
        this.api = api;
        this.panel = panel;
    }

    async enable(): Promise<void> {
        // A web client can have both the legacy build and the mobile bundle installed.
        if (this.enabled || this.api.router.hasRoute(ROUTE_NAME)) return;
        this.enabled = true;
        this.api.routes.add({
            path: 'plugin-voice',
            name: ROUTE_NAME,
            component: {
                render: () => h(this.panel)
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
        this.identitySubscription = this.api.profile.stream('username').subscribe((value) => {
            syncCloudTAKIdentity(value);
        });
        initializeChatterSession();
        this.stopDockWatch = watch(pttDockPosition, () => {
            this.addPttControl();
        });
        this.addPttControl();
        this.addRightControlStyle();
        document.addEventListener('pointerdown', this.onMapPttPointerDown, true);
        document.addEventListener('pointerup', this.onMapPttPointerUp, true);
        document.addEventListener('pointercancel', this.onMapPttPointerCancel, true);
        document.addEventListener('keydown', this.onKeyboardKeyDown, true);
        document.addEventListener('keyup', this.onKeyboardKeyUp, true);
        window.addEventListener('blur', this.onKeyboardBlur);
    }

    async disable(): Promise<void> {
        if (!this.enabled) return;
        this.enabled = false;
        this.profileSubscription?.unsubscribe();
        this.profileSubscription = undefined;
        this.identitySubscription?.unsubscribe();
        this.identitySubscription = undefined;
        this.stopDockWatch?.();
        this.stopDockWatch = undefined;
        document.removeEventListener('pointerdown', this.onMapPttPointerDown, true);
        document.removeEventListener('pointerup', this.onMapPttPointerUp, true);
        document.removeEventListener('pointercancel', this.onMapPttPointerCancel, true);
        document.removeEventListener('keydown', this.onKeyboardKeyDown, true);
        document.removeEventListener('keyup', this.onKeyboardKeyUp, true);
        window.removeEventListener('blur', this.onKeyboardBlur);
        this.releaseKeyboardPtt();
        this.controlStyle?.remove();
        this.controlStyle = undefined;
        this.api.controls.remove(PTT_CONTROL_KEY);
        shutdownChatterSession();
        this.api.menu.remove(MENU_KEY);
        this.api.router.removeRoute(ROUTE_NAME);
    }

    private addPttControl(): void {
        const position = pttDockPosition.value;
        this.api.controls.add({
            key: PTT_CONTROL_KEY,
            group: PTT_GROUPS[position],
            order: 550,
            icon: PttControlIcon,
            title: () => {
                if (floorGranted.value) {
                    return pttMode.value === 'toggle' ? 'Transmitting. Tap to stop.' : 'Transmitting. Release to stop.';
                }
                if (floorRequesting.value) {
                    return pttMode.value === 'toggle' ? 'Requesting the floor. Tap to cancel.' : 'Requesting the floor. Keep holding.';
                }
                if (receivingAudio.value) return 'Receiving MeshRelay audio';
                return pttMode.value === 'toggle' ? 'Tap to transmit' : 'Push to talk';
            },
            color: () => {
                if (floorGranted.value) return 'var(--tblr-danger, #d63939)';
                if (floorRequesting.value) return 'var(--tblr-warning, #f59f00)';
                if (receivingAudio.value) return 'var(--tblr-success, #2fb344)';
                return 'var(--tblr-primary, #206bc4)';
            },
            onClick: () => {
                if (this.ignoreMapPttClick) {
                    this.ignoreMapPttClick = false;
                    return;
                }
                if (!canPushToTalk.value) {
                    void this.api.router.push({ name: ROUTE_NAME });
                    return;
                }
                if (pttMode.value === 'toggle') {
                    togglePtt();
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
            .cloudtak-left-controls .cloudtak-ctrl-group[data-group='${PTT_GROUPS['top-right']}'] {
                box-sizing: border-box;
                position: fixed;
                z-index: 6;
                top: calc(76px + var(--status-bar-height, 0px));
                right: calc(16px + var(--map-side-offset, 0px) + env(safe-area-inset-right, 0px));
                left: auto;
                width: ${PTT_CONTROL_SIZE}px;
                height: ${PTT_CONTROL_SIZE}px;
                background: var(--cloudtak-panel-bg, #fff);
                border: 1px solid var(--tblr-border-color, #dce1e7);
                border-radius: 0.5rem;
                box-shadow: 0 2px 8px rgba(24, 36, 51, 0.16);
            }
            .cloudtak-left-controls .cloudtak-ctrl-group[data-group='${PTT_GROUPS['bottom-left']}'] {
                box-sizing: border-box;
                position: fixed;
                z-index: 6;
                bottom: calc(var(--map-gps-panel-size, 84px) + var(--map-gps-chip-size, 0px) + 16px + var(--map-bottom-inset, env(safe-area-inset-bottom, 0px)));
                left: calc(8px + env(safe-area-inset-left, 0px));
                width: ${PTT_CONTROL_SIZE}px;
                height: ${PTT_CONTROL_SIZE}px;
                background: var(--cloudtak-panel-bg, #fff);
                border: 1px solid var(--tblr-border-color, #dce1e7);
                border-radius: 0.5rem;
                box-shadow: 0 2px 8px rgba(24, 36, 51, 0.16);
            }
            .cloudtak-left-controls .cloudtak-ctrl-group[data-group='${PTT_GROUPS['bottom-right']}'] {
                box-sizing: border-box;
                position: fixed;
                z-index: 6;
                bottom: calc(var(--map-gps-panel-size, 84px) + var(--map-gps-chip-size, 0px) + 16px + var(--map-bottom-inset, env(safe-area-inset-bottom, 0px)));
                right: calc(16px + var(--map-side-offset, 0px) + env(safe-area-inset-right, 0px));
                width: ${PTT_CONTROL_SIZE}px;
                height: ${PTT_CONTROL_SIZE}px;
                background: var(--cloudtak-panel-bg, #fff);
                border: 1px solid var(--tblr-border-color, #dce1e7);
                border-radius: 0.5rem;
                box-shadow: 0 2px 8px rgba(24, 36, 51, 0.16);
            }
            .cloudtak-left-controls .cloudtak-ctrl-group[data-group='${PTT_GROUPS['top-left']}'] {
                box-sizing: border-box;
                z-index: 5;
                width: ${PTT_CONTROL_SIZE}px;
                height: ${PTT_CONTROL_SIZE}px;
                background: var(--cloudtak-panel-bg, #fff);
                border: 1px solid var(--tblr-border-color, #dce1e7);
                border-radius: 0.5rem;
                box-shadow: 0 2px 8px rgba(24, 36, 51, 0.16);
            }
            .cloudtak-left-controls .cloudtak-ctrl-group[data-group='${PTT_GROUPS['top-left']}'] .cloudtak-ctrl-btn,
            .cloudtak-left-controls .cloudtak-ctrl-group[data-group='${PTT_GROUPS['top-right']}'] .cloudtak-ctrl-btn,
            .cloudtak-left-controls .cloudtak-ctrl-group[data-group='${PTT_GROUPS['bottom-left']}'] .cloudtak-ctrl-btn,
            .cloudtak-left-controls .cloudtak-ctrl-group[data-group='${PTT_GROUPS['bottom-right']}'] .cloudtak-ctrl-btn {
                box-sizing: border-box;
                display: grid;
                place-items: center;
                width: ${PTT_CONTROL_SIZE}px;
                min-width: ${PTT_CONTROL_SIZE}px;
                height: ${PTT_CONTROL_SIZE}px;
                min-height: ${PTT_CONTROL_SIZE}px;
                padding: 0;
                border: 0;
                background: transparent;
                touch-action: none;
                user-select: none;
                -webkit-user-select: none;
            }
            .cloudtak-left-controls .cloudtak-ctrl-btn[data-control='${PTT_CONTROL_KEY}'] {
                background: transparent;
            }
            .cloudtak-left-controls .cloudtak-ctrl-btn[data-control='${PTT_CONTROL_KEY}']:hover,
            .cloudtak-left-controls .cloudtak-ctrl-btn[data-control='${PTT_CONTROL_KEY}']:focus-visible {
                background: transparent;
            }
            .cloudtak-chatter-edge-icon {
                display: grid;
                place-items: center;
                width: 42px;
                height: 42px;
                border-radius: 50%;
                color: #fff;
                font-size: 11px;
                font-weight: 800;
                letter-spacing: -0.03em;
                line-height: 1;
            }
            @media (max-width: 767.98px), (pointer: coarse) and (hover: none) {
                .cloudtak-left-controls .cloudtak-ctrl-group[data-group='${PTT_GROUPS['top-right']}'],
                .cloudtak-left-controls .cloudtak-ctrl-group[data-group='${PTT_GROUPS['bottom-right']}'] {
                    right: calc(8px + env(safe-area-inset-right, 0px));
                }
            }
        `;
        document.head.appendChild(this.controlStyle);
    }

    private readonly onMapPttPointerDown = (event: PointerEvent): void => {
        if (pttMode.value === 'toggle' || event.button !== 0 || !canPushToTalk.value || this.mapPttPointerId !== undefined) return;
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

    private readonly onKeyboardKeyDown = (event: KeyboardEvent): void => {
        if (event.code !== pttKeyCode.value || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.target instanceof Element) {
            if (event.target.closest('[data-chatter-ptt-key-capture]')) return;
            if (event.target.closest('input, textarea, select, summary, [contenteditable="true"]')) return;
            const pttControl = event.target.closest(`.ptt-button, [data-control='${PTT_CONTROL_KEY}']`);
            if (event.target.closest('button, a, [role="button"]') && !pttControl) return;
        }
        if (!canPushToTalk.value) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        if (pttMode.value === 'toggle') {
            togglePtt();
            return;
        }
        if (this.keyboardPttCode || pttHeld.value || floorRequesting.value || floorGranted.value) return;
        this.keyboardPttCode = event.code;
        void startPtt();
    };

    private readonly onKeyboardKeyUp = (event: KeyboardEvent): void => {
        if (event.code !== this.keyboardPttCode) return;
        this.keyboardPttCode = undefined;
        event.preventDefault();
        event.stopPropagation();
        releasePtt();
    };

    private readonly onKeyboardBlur = (): void => {
        this.releaseKeyboardPtt();
    };

    private releaseKeyboardPtt(): void {
        if (!this.keyboardPttCode) return;
        this.keyboardPttCode = undefined;
        releasePtt();
    }
}
