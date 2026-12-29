import { defineComponent, h, ref } from 'vue';
import type { VNode } from 'vue';
import * as voice from '../lib/chatter-session.js';
import type { CallsignMode, PttDockPosition, PttMode } from '../lib/chatter-session.js';

type Option = { value: string; label: string };

// The gateway retains organization enrollment for a future release. Keep the
// saved settings intact while the beta does not offer that sign-in flow.
const ORGANIZATION_SIGN_IN_AVAILABLE = false;

const positions: Option[] = [
    { value: 'top-left', label: 'Top left' },
    { value: 'top-right', label: 'Top right' },
    { value: 'bottom-left', label: 'Bottom left' },
    { value: 'bottom-right', label: 'Bottom right' }
];

function field(
    id: string,
    label: string,
    value: string,
    update: (value: string) => void,
    attributes: { type?: string; autocomplete?: string; maxlength?: number; inputmode?: string } = {}
): VNode {
    return h('div', { class: 'chatter-mobile-field' }, [
        h('label', { for: id, class: 'form-label' }, label),
        h('input', {
            ...attributes,
            id,
            class: 'form-control',
            value,
            onInput: (event: Event) => {
                if (event.target instanceof HTMLInputElement) update(event.target.value);
            }
        })
    ]);
}

function selectField(
    id: string,
    label: string,
    value: string,
    options: Option[],
    update: (value: string) => void,
    disabled = false
): VNode {
    return h('div', { class: 'chatter-mobile-field' }, [
        h('label', { for: id, class: 'form-label' }, label),
        h('select', {
            id,
            class: 'form-select',
            value,
            disabled,
            onChange: (event: Event) => {
                if (event.target instanceof HTMLSelectElement) update(event.target.value);
            }
        }, options.map((option) => h('option', {
            key: option.value,
            value: option.value,
            selected: option.value === value
        }, option.label)))
    ]);
}

function button(label: string, click: () => void, disabled = false, color = 'outline-primary'): VNode {
    return h('button', { type: 'button', class: `btn btn-${color}`, disabled, onClick: click }, label);
}

function section(title: string, content: VNode[]): VNode {
    return h('section', { class: 'chatter-mobile-card' }, [h('h3', title), ...content]);
}

function disclosure(title: string, content: VNode[]): VNode {
    return h('details', { class: 'chatter-mobile-card' }, [
        h('summary', title),
        h('div', { class: 'chatter-mobile-details' }, content)
    ]);
}

function checkbox(label: string, value: boolean, update: (value: boolean) => void): VNode {
    return h('label', { class: 'form-check d-flex align-items-center gap-2' }, [
        h('input', {
            type: 'checkbox',
            class: 'form-check-input',
            checked: value,
            onChange: (event: Event) => {
                if (event.target instanceof HTMLInputElement) update(event.target.checked);
            }
        }),
        h('span', { class: 'form-check-label' }, label)
    ]);
}

function adminPanel(): VNode {
    const settings = voice.adminSettings.value;
    const options: Option[] = [
        { value: 'cloudtak', label: 'CloudTAK callsign' },
        { value: 'user', label: 'Ask the user' }
    ];
    const events = settings.guestEvents.map((event, index) => h('fieldset', {
        key: event.id || index,
        class: 'chatter-mobile-card'
    }, [
        h('legend', `Guest event ${index + 1}`),
        field(`chatter-event-name-${index}`, 'Display name', event.label, (value) => { event.label = value; }, { maxlength: 80 }),
        field(`chatter-event-link-${index}`, 'Guest invite URL', event.url, (value) => { event.url = value; }, {
            type: 'password',
            autocomplete: 'off'
        }),
        button('Remove event', () => voice.removeGuestEvent(index), false, 'outline-danger')
    ]));
    return disclosure('Administrator settings', [
        h('p', { class: 'text-secondary' }, 'These settings apply to everyone using this gateway. Enter the MeshRelay server address as the gateway can reach it.'),
        field('chatter-host', 'MeshRelay host', settings.meshRelayHost, (value) => { settings.meshRelayHost = value; }),
        field('chatter-port', 'UDP port', String(settings.meshRelayPort || ''), (value) => {
            settings.meshRelayPort = Number(value);
        }, { inputmode: 'numeric' }),
        field('chatter-fingerprint', 'Server fingerprint', settings.meshRelayServerFingerprint, (value) => {
            settings.meshRelayServerFingerprint = value;
        }),
        ...(ORGANIZATION_SIGN_IN_AVAILABLE ? [field('chatter-enrollment-url', 'HTTPS enrollment URL', settings.meshRelayEnrollUrl, (value) => {
            settings.meshRelayEnrollUrl = value;
        }, { type: 'url' }),
        h('p', { class: 'text-secondary' }, 'Organization sign-in uses MeshRelay’s regular self-enrollment page and one-time code.')] : []),
        selectField('chatter-callsign-mode', 'Callsign source', settings.callsignMode, options, (value) => {
            settings.callsignMode = value as CallsignMode;
        }),
        ...(settings.callsignMode === 'user' ? [field('chatter-callsign-prompt', 'Callsign label', settings.callsignPrompt, (value) => {
            settings.callsignPrompt = value;
        }, { maxlength: 48 })] : []),
        checkbox('MeshRelay username and password', settings.methods.native, (value) => { settings.methods.native = value; }),
        ...(ORGANIZATION_SIGN_IN_AVAILABLE ? [checkbox('Organization sign-in', settings.methods.oidc, (value) => {
            settings.methods.oidc = value;
        })] : []),
        checkbox('Guest events', settings.methods.guest, (value) => { settings.methods.guest = value; }),
        ...events,
        button('Add guest event', voice.addGuestEvent, settings.guestEvents.length >= 20),
        button('Save Chatter settings', () => void voice.saveAdminSettings(), voice.adminSettingsBusy.value, 'primary'),
        h('p', { role: 'status' }, voice.adminSettingsStatus.value)
    ]);
}

export default defineComponent({
    name: 'ChatterRuntimeVoicePanel',
    emits: ['close'],
    setup(_props, { emit }) {
        const agencyInput = ref('');
        const usernameInput = ref('');
        const passwordInput = ref('');
        const enrollmentAgency = ref('');
        const enrollmentUsername = ref('');
        const enrollmentCode = ref('');
        const showPassword = ref(false);
        const captureKey = ref(false);
        let pttPointer: number | undefined;

        function endHold(event: PointerEvent): void {
            if (event.pointerId !== pttPointer) return;
            pttPointer = undefined;
            voice.releasePtt();
        }

        function pttButton(): VNode {
            const transmitting = voice.floorGranted.value;
            const requesting = voice.floorRequesting.value;
            const receiving = voice.receivingAudio.value;
            const toggle = voice.pttMode.value === 'toggle';
            const label = transmitting ? (toggle ? 'Stop transmitting' : 'Transmitting')
                : requesting ? (toggle ? 'Cancel request' : 'Requesting channel')
                    : receiving ? 'Receiving' : toggle ? 'Tap to talk' : 'Hold to talk';
            return h('button', {
                type: 'button',
                class: ['btn ptt-button chatter-mobile-ptt', {
                    'btn-danger': transmitting,
                    'btn-warning': requesting,
                    'btn-success': receiving && !transmitting && !requesting,
                    'btn-primary': !transmitting && !requesting && !receiving
                }],
                disabled: !voice.canPushToTalk.value,
                'aria-pressed': toggle ? (transmitting || requesting) : undefined,
                onPointerdown: (event: PointerEvent) => {
                    if (toggle || event.button !== 0 || pttPointer !== undefined) return;
                    pttPointer = event.pointerId;
                    void voice.startPtt(event);
                },
                onPointerup: endHold,
                onPointercancel: endHold,
                onLostpointercapture: endHold,
                onContextmenu: (event: Event) => event.preventDefault(),
                onClick: () => { if (toggle) voice.togglePtt(); }
            }, label);
        }

        function callsignField(): VNode {
            return voice.callsignMode.value === 'user'
                ? field('chatter-mobile-callsign', voice.callsignPrompt.value, voice.userCallsign.value, (value) => {
                    voice.userCallsign.value = value;
                }, { maxlength: 64 })
                : h('p', { class: 'text-secondary' }, `CloudTAK callsign: ${voice.callsign.value || 'Set one in CloudTAK Settings'}`);
        }

        function signInPanels(): VNode[] {
            const panels: VNode[] = [];
            const methods = voice.signInMethods.value;
            const busy = voice.busy.value;
            if (!voice.configLoaded.value) return panels;
            if (!methods.native && !methods.guest && !(ORGANIZATION_SIGN_IN_AVAILABLE && methods.oidc)
                && !voice.deviceAvailable.value) {
                return [h('p', { role: 'status' }, 'No sign-in options are available. Contact your CloudTAK administrator.')];
            }
            panels.push(callsignField());
            if (voice.deviceAvailable.value) {
                panels.push(section('Saved MeshRelay account', [
                    h('p', voice.username.value),
                    button('Connect to voice', () => void voice.connectToMeshRelay(), busy, 'primary'),
                    button('Forget saved device', voice.clearState, busy)
                ]));
            }
            if (methods.native) {
                panels.push(disclosure('MeshRelay account sign-in', [
                    h('form', {
                        class: 'chatter-mobile-details',
                        onSubmit: (event: Event) => {
                            event.preventDefault();
                            const password = passwordInput.value;
                            passwordInput.value = '';
                            void voice.signInWithMeshRelay(agencyInput.value, usernameInput.value, password);
                        }
                    }, [
                        field('chatter-login-agency', 'Agency', agencyInput.value, (value) => { agencyInput.value = value; }),
                        field('chatter-login-user', 'Username', usernameInput.value, (value) => { usernameInput.value = value; }, {
                            autocomplete: 'username'
                        }),
                        field('chatter-login-password', 'Password', passwordInput.value, (value) => { passwordInput.value = value; }, {
                            type: showPassword.value ? 'text' : 'password',
                            autocomplete: 'current-password'
                        }),
                        checkbox('Show password', showPassword.value, (value) => { showPassword.value = value; }),
                        h('button', {
                            type: 'submit',
                            class: 'btn btn-primary',
                            disabled: busy || !agencyInput.value.trim() || !usernameInput.value.trim() || !passwordInput.value
                        }, 'Sign in and connect')
                    ])
                ]));
            }
            if (ORGANIZATION_SIGN_IN_AVAILABLE && methods.oidc) {
                panels.push(section('Organization sign-in', [
                    h('p', 'Open MeshRelay, sign in with your organization, and select Show my code. Enter the agency, username, and one-time code below.'),
                    button('Open MeshRelay enrollment', voice.openMeshRelayEnrollment, busy),
                    h('p', { class: 'text-secondary' }, `Enrollment page: ${voice.enrollmentUrl.value}`),
                    ...(!voice.manualEnrollmentAvailable.value ? [
                        h('p', { class: 'text-danger', role: 'status' }, 'Update the Chatter gateway to use enrollment without modifying MeshRelay.')
                    ] : [h('form', {
                        class: 'chatter-mobile-details',
                        onSubmit: (event: Event) => {
                            event.preventDefault();
                            const code = enrollmentCode.value;
                            enrollmentCode.value = '';
                            void voice.signInWithEnrollmentCode(enrollmentAgency.value, enrollmentUsername.value, code);
                        }
                    }, [
                        field('chatter-enroll-agency', 'Agency', enrollmentAgency.value, (value) => { enrollmentAgency.value = value; }),
                        field('chatter-enroll-user', 'Username', enrollmentUsername.value, (value) => { enrollmentUsername.value = value; }, {
                            autocomplete: 'username'
                        }),
                        field('chatter-enroll-code', 'One-time code', enrollmentCode.value, (value) => { enrollmentCode.value = value; }, {
                            type: 'password',
                            autocomplete: 'off',
                            maxlength: 256
                        }),
                        h('button', {
                            type: 'submit',
                            class: 'btn btn-primary',
                            disabled: busy || !enrollmentAgency.value.trim() || !enrollmentUsername.value.trim() || !enrollmentCode.value.trim()
                        }, 'Register device and connect')
                    ])])
                ]));
            }
            if (methods.guest) {
                const events = voice.guestEvents.value.map((event) => ({ value: event.id, label: event.label }));
                panels.push(section('Join a guest event', [
                    selectField('chatter-guest-event', 'Event', voice.selectedGuestEventId.value, events, (id) => {
                        voice.selectedGuestEventId.value = id;
                    }, busy),
                    button('Join event', () => void voice.signInToGuestEvent(
                        voice.selectedGuestEventId.value,
                        voice.userCallsign.value
                    ), busy || !voice.selectedGuestEventId.value)
                ]));
            }
            return panels;
        }

        function connectedPanels(): VNode[] {
            const options = voice.channels.value.map((channel) => ({ value: String(channel.id), label: channel.name }));
            const audio = voice.microphones.value.map((device, index) => ({
                value: device.deviceId,
                label: device.label || `Microphone ${index + 1}`
            }));
            const outputs = [
                { value: '', label: 'System default' },
                ...voice.audioOutputs.value.map((device, index) => ({
                    value: device.deviceId,
                    label: device.label || `Audio output ${index + 1}`
                }))
            ];
            if (voice.selectedAudioOutput.value && !outputs.some((device) => device.value === voice.selectedAudioOutput.value)) {
                outputs.push({ value: voice.selectedAudioOutput.value, label: 'Selected output' });
            }
            const floorBusy = voice.pttHeld.value || voice.floorRequesting.value || voice.floorGranted.value;
            const currentChannel = voice.channels.value.find((channel) => channel.id === voice.currentChannel.value);
            return [
                section('Push to talk', [
                    h('p', { class: 'chatter-current-channel' }, `Current channel: ${currentChannel?.name || 'Not joined'}`),
                    pttButton(),
                    ...(!voice.microphoneEnabled.value ? [
                        button('Enable microphone and speaker', () => void voice.enableMicrophone(), voice.microphoneBusy.value, 'primary')
                    ] : []),
                    h('p', { class: 'chatter-mobile-status', role: 'status' }, voice.audioStatus.value),
                    ...(voice.microphoneEnabled.value && voice.floorStatus.value !== 'Push-to-talk is released.'
                        ? [h('p', { class: 'chatter-mobile-status text-secondary' }, voice.floorStatus.value)]
                        : [])
                ]),
                disclosure('Voice channel', [
                    selectField('chatter-mobile-channel', 'Channel', voice.selectedChannel.value, options, (id) => {
                        voice.selectedChannel.value = id;
                        voice.switchChannel();
                    }, !options.length || voice.pendingChannel.value !== undefined || floorBusy)
                ]),
                pttSettings(),
                disclosure('Audio settings', [
                    ...(audio.length && voice.microphoneEnabled.value ? [
                        selectField('chatter-mobile-mic', 'Microphone', voice.selectedMicrophone.value, audio, (id) => {
                            voice.selectedMicrophone.value = id;
                            void voice.changeMicrophone();
                        }, voice.microphoneBusy.value || voice.audioOutputBusy.value || floorBusy)
                    ] : []),
                    ...(voice.microphoneEnabled.value && voice.audioOutputSelectionSupported.value ? [
                        selectField('chatter-mobile-output', 'Audio output', voice.selectedAudioOutput.value, outputs, (id) => {
                            void voice.changeAudioOutput(id);
                        }, voice.audioOutputBusy.value || voice.microphoneBusy.value || floorBusy),
                        ...(voice.audioOutputPickerAvailable.value ? [
                            button('Choose another audio output', () => void voice.chooseAudioOutput(),
                                voice.audioOutputBusy.value || voice.microphoneBusy.value || floorBusy)
                        ] : []),
                        h('p', { class: 'text-secondary', role: 'status' }, voice.audioOutputStatus.value)
                    ] : [h('p', { class: 'text-secondary' }, voice.microphoneEnabled.value
                        ? 'Audio output follows your device’s system settings.'
                        : 'Enable audio to choose a microphone or audio output.')]),
                    button(voice.microphoneEnabled.value ? 'Resume audio' : 'Enable audio', () => void voice.enableMicrophone(), voice.microphoneBusy.value),
                    ...(voice.microphoneEnabled.value ? [
                        button('Turn off microphone', voice.disableMicrophone, voice.microphoneBusy.value || voice.audioOutputBusy.value, 'outline-secondary')
                    ] : []),
                    h('p', { class: 'text-secondary' }, 'Keep CloudTAK open during voice use.')
                ]),
                disclosure('Account', [
                    h('p', `${voice.agency.value} · ${voice.username.value}`),
                    h('p', `Callsign: ${voice.activeCallsign.value || 'Waiting for MeshRelay'}`),
                    ...(voice.callsignMode.value === 'user' ? [
                        callsignField(),
                        button('Apply callsign', voice.persistUserCallsign, floorBusy)
                    ] : [])
                ])
            ];
        }

        function pttSettings(): VNode {
            return disclosure('PTT controls', [
                selectField('chatter-mobile-position', 'Map button position', voice.pttDockPosition.value, positions, (value) => {
                    voice.setPttDockPosition(value as PttDockPosition);
                }),
                selectField('chatter-mobile-ptt-mode', 'Button behavior', voice.pttMode.value, [
                    { value: 'hold', label: 'Press and hold' },
                    { value: 'toggle', label: 'Tap to toggle' }
                ], (value) => voice.setPttMode(value as PttMode)),
                h('button', {
                    type: 'button',
                    class: 'btn btn-outline-secondary',
                    'data-chatter-ptt-key-capture': '',
                    onClick: () => { captureKey.value = !captureKey.value; },
                    onBlur: () => { captureKey.value = false; },
                    onKeydown: (event: KeyboardEvent) => {
                        if (!captureKey.value || event.code === 'Tab') return;
                        event.preventDefault();
                        event.stopPropagation();
                        if (!event.repeat && event.code !== 'Escape' && !event.code.startsWith('AudioVolume')
                            && !['Alt', 'Control', 'Shift', 'Meta'].includes(event.key)) voice.setPttKeyCode(event.code);
                        captureKey.value = false;
                    }
                }, captureKey.value ? 'Press a key, or Escape to cancel' : `Keyboard shortcut: ${voice.pttKeyCode.value}`)
            ]);
        }

        return () => h('section', {
            class: ['chatter-mobile-panel', { 'chatter-mobile-app-panel': voice.mobileApp }],
            'aria-label': 'Chatter radio'
        }, [
            h('header', { class: 'chatter-mobile-header' }, [
                h('h2', 'Chatter'),
                button('Back to map', () => emit('close'), false, 'outline-secondary')
            ]),
            h('div', { class: 'chatter-mobile-body' }, [
                h('div', {
                    class: ['chatter-voice-state', { 'is-connected': voice.authenticated.value }],
                    role: 'status',
                    'aria-live': 'polite'
                }, [
                    h('strong', `${voice.voiceConnectionLabel.value} · ${voice.microphoneStateLabel.value}`),
                    h('p', voice.microphoneStateDetail.value),
                    ...(!voice.authenticated.value && voice.microphoneEnabled.value ? [
                        button('Turn off microphone', voice.disableMicrophone, voice.microphoneBusy.value || voice.audioOutputBusy.value, 'outline-secondary')
                    ] : [])
                ]),
                h('p', { class: 'chatter-mobile-status', role: 'status' }, voice.status.value),
                ...(!voice.configLoaded.value ? [] : voice.authenticated.value ? connectedPanels() : signInPanels()),
                ...(!voice.authenticated.value && voice.configLoaded.value && !voice.busy.value ? [
                    button('Reload connection options', voice.reloadGatewayConfig, false, 'outline-secondary')
                ] : []),
                ...(!voice.authenticated.value ? [pttSettings()] : []),
                ...(voice.systemAdmin.value ? [adminPanel()] : []),
                ...(voice.canSignOut.value ? [
                    h('button', {
                        type: 'button',
                        class: 'btn btn-outline-danger chatter-mobile-signout',
                        onClick: voice.clearState
                    }, voice.guestSessionActive.value ? 'Leave guest event' : 'Sign out of Chatter')
                ] : [])
            ])
        ]);
    }
});
