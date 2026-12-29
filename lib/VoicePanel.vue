<script setup lang='ts'>
import { computed, onMounted, ref } from 'vue';
import {
    activeCallsign,
    agency,
    addGuestEvent,
    adminSettings,
    adminSettingsBusy,
    adminSettingsStatus,
    authenticated,
    audioOutputBusy,
    audioOutputPickerAvailable,
    audioOutputSelectionSupported,
    audioOutputs,
    audioOutputStatus,
    audioStatus,
    busy,
    callsign,
    callsignMode,
    callsignPrompt,
    canPushToTalk,
    canSignOut,
    changeMicrophone,
    changeAudioOutput,
    chooseAudioOutput,
    channels,
    clearState,
    configLoaded,
    connectToMeshRelay,
    currentChannel,
    deviceAvailable,
    disableMicrophone,
    enableMicrophone,
    enrollmentUrl,
    floorGranted,
    floorRequesting,
    floorStatus,
    initializeChatterSession,
    microphoneBusy,
    microphoneEnabled,
    microphoneStateDetail,
    microphoneStateLabel,
    microphones,
    pendingChannel,
    pttDockPosition,
    pttKeyCode,
    pttMode,
    pttHeld,
    receivingAudio,
    releasePtt,
    removeGuestEvent,
    selectedChannel,
    selectedMicrophone,
    selectedAudioOutput,
    selectedGuestEventId,
    guestEvents,
    guestSessionActive,
    signInMethods,
    signInToGuestEvent,
    signInWithMeshRelay,
    signInWithOrganization,
    saveAdminSettings,
    systemAdmin,
    startPtt,
    togglePtt,
    status,
    setPttDockPosition,
    setPttKeyCode,
    setPttMode,
    userCallsign,
    voiceConnectionLabel,
    persistUserCallsign,
    switchChannel,
    username
} from './chatter-session.js';
import type { PttDockPosition, PttMode } from './chatter-session.js';
import MenuTemplate from '../../../src/components/CloudTAK/util/MenuTemplate.vue';

const outputIsListed = computed(() => audioOutputs.value.some((device) => device.deviceId === selectedAudioOutput.value));
const currentChannelName = computed(() => channels.value.find((channel) => channel.id === currentChannel.value)?.name || 'Not joined');

function onAudioOutputChange(event: Event): void {
    if (event.target instanceof HTMLSelectElement) void changeAudioOutput(event.target.value);
}

const pttLabel = computed(() => {
    if (floorGranted.value) return 'Transmitting';
    if (floorRequesting.value) return 'Requesting floor';
    if (receivingAudio.value) return 'Receiving';
    return pttMode.value === 'toggle' ? 'Tap to talk' : 'Hold to talk';
});
const pttInstructions = computed(() => {
    if (floorGranted.value) {
        if (pttMode.value === 'toggle') return 'Tap again to stop transmitting';
        return 'Release to stop transmitting';
    }
    if (floorRequesting.value) {
        if (pttMode.value === 'toggle') return 'Tap again to cancel the request';
        return 'Keep holding to stay in queue';
    }
    if (receivingAudio.value) return 'Incoming MeshRelay audio is active';
    if (pttMode.value === 'toggle') return 'Tap once to transmit, then tap again to stop';
    return 'Press and hold, then release to stop';
});
const pttAriaLabel = computed(() => {
    if (floorGranted.value) {
        if (pttMode.value === 'toggle') return 'Transmitting. Tap to stop.';
        return 'Transmitting. Release to stop.';
    }
    if (floorRequesting.value) {
        if (pttMode.value === 'toggle') return 'Requesting the floor. Tap to cancel.';
        return 'Requesting the floor. Keep holding.';
    }
    if (receivingAudio.value) return 'Receiving MeshRelay audio.';
    if (pttMode.value === 'toggle') return 'Tap to start transmitting.';
    return 'Hold to talk.';
});
const pttDockPositionLabel = computed(() => {
    const labels: Record<PttDockPosition, string> = {
        'top-left': 'Top left',
        'top-right': 'Top right',
        'bottom-left': 'Bottom left',
        'bottom-right': 'Bottom right'
    };
    return labels[pttDockPosition.value];
});
const pttModeLabel = computed(() => pttMode.value === 'toggle' ? 'Tap to toggle' : 'Press and hold');
const showFloorStatus = computed(() => ![
    'Hold the button to request the MeshRelay floor.',
    'Push-to-talk is released.',
    'The MeshRelay floor is idle.'
].includes(floorStatus.value));
const capturingPttKey = ref(false);
const nativeAgency = ref('');
const nativeUsername = ref('');
const nativePassword = ref('');
const showNativePassword = ref(false);
const pttKeyLabel = computed(() => {
    if (pttKeyCode.value === 'Space') return 'Space';
    if (pttKeyCode.value.startsWith('Key')) return pttKeyCode.value.slice(3);
    if (pttKeyCode.value.startsWith('Digit')) return pttKeyCode.value.slice(5);
    if (pttKeyCode.value.startsWith('Numpad')) return `Numpad ${pttKeyCode.value.slice(6)}`;
    return pttKeyCode.value.replace(/Left|Right/g, '').replace(/([A-Z])/g, ' $1').trim();
});

function changePttDockPosition(event: Event): void {
    if (!(event.target instanceof HTMLSelectElement)) return;
    const position = event.target.value as PttDockPosition;
    if (position === 'top-left' || position === 'top-right' || position === 'bottom-left' || position === 'bottom-right') {
        setPttDockPosition(position);
    }
}

function changePttMode(event: Event): void {
    if (!(event.target instanceof HTMLSelectElement)) return;
    const mode = event.target.value as PttMode;
    if (mode === 'hold' || mode === 'toggle') setPttMode(mode);
}

function capturePttKey(event: KeyboardEvent): void {
    if (!capturingPttKey.value) return;
    if (event.code === 'Tab') {
        capturingPttKey.value = false;
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.code === 'Escape') {
        capturingPttKey.value = false;
        return;
    }
    if (event.repeat || ['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(event.code)) return;
    if (event.code.startsWith('AudioVolume')) return;
    setPttKeyCode(event.code);
    capturingPttKey.value = false;
}

function onPanelPttPointerDown(event: PointerEvent): void {
    if (pttMode.value === 'hold') void startPtt(event);
}

function onPanelPttPointerUp(): void {
    if (pttMode.value === 'hold') releasePtt();
}

function onPanelPttClick(): void {
    if (pttMode.value === 'toggle') togglePtt();
}

async function submitNativeSignIn(): Promise<void> {
    const password = nativePassword.value;
    nativePassword.value = '';
    await signInWithMeshRelay(nativeAgency.value, nativeUsername.value, password);
}

function submitGuestSignIn(): void {
    void signInToGuestEvent(selectedGuestEventId.value, userCallsign.value);
}

onMounted(() => {
    initializeChatterSession();
});
</script>

<template>
    <MenuTemplate
        name='Chatter'
        subtitle='MeshRelay voice'
        :back='false'
        standalone
        scroll
    >
        <template #buttons>
            <span
                v-if='authenticated'
                class='badge bg-success-lt text-success chatter-connected'
            >
                Connected
            </span>
        </template>

        <section
            class='chatter-panel cloudtak-panel'
            aria-label='Chatter voice controls'
        >
            <div
                class='chatter-privacy-status'
                :class='{ "is-connected": authenticated }'
                role='status'
                aria-live='polite'
            >
                <strong>
                    {{ voiceConnectionLabel }} · {{ microphoneStateLabel }}
                </strong>
                <p>
                    {{ microphoneStateDetail }}
                </p>
                <button
                    v-if='!authenticated && microphoneEnabled'
                    type='button'
                    class='btn btn-sm btn-outline-secondary'
                    :disabled='microphoneBusy || audioOutputBusy'
                    @click='disableMicrophone'
                >
                    Turn off microphone
                </button>
            </div>

            <div
                class='chatter-session-status'
                role='status'
                aria-live='polite'
            >
                <span
                    class='status-indicator'
                    :class='{ "is-connected": authenticated }'
                    aria-hidden='true'
                />
                <span>{{ status }}</span>
            </div>

            <section
                v-if='!authenticated'
                class='card chatter-signin-card'
                aria-labelledby='signin-title'
            >
                <div class='card-body'>
                    <div class='signin-intro'>
                        <span
                            class='signin-symbol'
                            aria-hidden='true'
                        >
                            MR
                        </span>
                        <div>
                            <p class='chatter-eyebrow'>
                                Your voice account
                            </p>
                            <h3 id='signin-title'>
                                Sign in to Chatter
                            </h3>
                        </div>
                    </div>
                    <p class='signin-description'>
                        Choose an account sign-in or join a guest event configured by your CloudTAK administrator.
                    </p>

                    <div
                        v-if='callsignMode === "user"'
                        class='signin-call-sign'
                    >
                        <label
                            for='chatter-user-callsign'
                            class='form-label'
                        >
                            {{ callsignPrompt }}
                        </label>
                        <input
                            id='chatter-user-callsign'
                            v-model='userCallsign'
                            class='form-control chatter-control'
                            autocomplete='nickname'
                            maxlength='64'
                            :disabled='busy'
                            @change='persistUserCallsign'
                        >
                        <p class='form-hint'>
                            MeshRelay will use this name on the voice channel. It is saved only in this browser.
                        </p>
                    </div>

                    <div class='signin-form'>
                        <button
                            v-if='deviceAvailable'
                            type='button'
                            class='btn btn-outline-primary chatter-action-button'
                            :disabled='busy'
                            @click='connectToMeshRelay()'
                        >
                            {{ busy ? 'Connecting…' : 'Reconnect saved account' }}
                        </button>

                        <section
                            v-if='signInMethods.native'
                            class='signin-method'
                            aria-labelledby='native-signin-title'
                        >
                            <h4 id='native-signin-title'>
                                MeshRelay account
                            </h4>
                            <label
                                for='meshrelay-agency'
                                class='form-label'
                            >
                                Agency
                            </label>
                            <input
                                id='meshrelay-agency'
                                v-model='nativeAgency'
                                class='form-control chatter-control'
                                autocomplete='organization'
                                :disabled='busy'
                            >
                            <label
                                for='meshrelay-username'
                                class='form-label'
                            >
                                Username
                            </label>
                            <input
                                id='meshrelay-username'
                                v-model='nativeUsername'
                                class='form-control chatter-control'
                                autocomplete='username'
                                :disabled='busy'
                            >
                            <label
                                for='meshrelay-password'
                                class='form-label'
                            >
                                Password
                            </label>
                            <div class='password-entry'>
                                <input
                                    id='meshrelay-password'
                                    v-model='nativePassword'
                                    :type='showNativePassword ? "text" : "password"'
                                    class='form-control chatter-control'
                                    autocomplete='current-password'
                                    :disabled='busy'
                                >
                                <button
                                    type='button'
                                    class='btn btn-outline-secondary password-toggle'
                                    :aria-label='showNativePassword ? "Hide password" : "Show password"'
                                    :disabled='busy'
                                    @click='showNativePassword = !showNativePassword'
                                >
                                    {{ showNativePassword ? 'Hide' : 'Show' }}
                                </button>
                            </div>
                            <button
                                type='button'
                                class='btn btn-primary chatter-action-button'
                                :disabled='busy || !nativeAgency.trim() || !nativeUsername.trim() || !nativePassword'
                                @click='submitNativeSignIn'
                            >
                                {{ busy ? 'Signing in…' : 'Sign in with MeshRelay' }}
                            </button>
                        </section>

                        <button
                            v-if='signInMethods.oidc && enrollmentUrl'
                            type='button'
                            class='btn btn-primary chatter-action-button'
                            :disabled='busy'
                            @click='signInWithOrganization'
                        >
                            {{ busy ? 'Waiting for sign-in…' : 'Sign in with Authentik' }}
                        </button>

                        <section
                            v-if='signInMethods.guest && guestEvents.length > 0'
                            class='signin-method'
                            aria-labelledby='guest-signin-title'
                        >
                            <h4 id='guest-signin-title'>
                                Guest event
                            </h4>
                            <label
                                for='chatter-guest-event'
                                class='form-label'
                            >
                                Event
                            </label>
                            <select
                                id='chatter-guest-event'
                                v-model='selectedGuestEventId'
                                class='form-select chatter-control'
                                :disabled='busy'
                            >
                                <option
                                    v-for='event in guestEvents'
                                    :key='event.id'
                                    :value='event.id'
                                >
                                    {{ event.label }}
                                </option>
                            </select>
                            <button
                                type='button'
                                class='btn btn-primary chatter-action-button'
                                :disabled='busy || !selectedGuestEventId || (callsignMode === "user" && !userCallsign.trim()) || (callsignMode === "cloudtak" && !callsign.trim())'
                                @click='submitGuestSignIn'
                            >
                                {{ busy ? 'Joining event…' : 'Join as guest' }}
                            </button>
                            <p class='form-hint'>
                                MeshRelay limits which channels guests can see and use.
                            </p>
                        </section>

                        <div
                            v-if='!configLoaded'
                            class='form-hint'
                            role='status'
                        >
                            Loading sign-in settings…
                        </div>
                        <div
                            v-else-if='!signInMethods.native && !signInMethods.oidc && !signInMethods.guest'
                            class='form-hint text-danger'
                            role='alert'
                        >
                            No sign-in methods are enabled. Ask a CloudTAK system administrator to configure Chatter.
                        </div>
                    </div>
                </div>
            </section>

            <template v-else>
                <section
                    class='card chatter-ptt-card'
                    aria-label='Push-to-talk controls'
                >
                    <p class='ptt-current-channel'>
                        Current channel: {{ currentChannelName }}
                    </p>
                    <button
                        type='button'
                        class='ptt-button'
                        :class='{ "is-transmitting": floorGranted, "is-requesting": floorRequesting, "is-receiving": receivingAudio && !floorGranted && !floorRequesting }'
                        :disabled='!canPushToTalk'
                        :aria-label='pttAriaLabel'
                        :aria-pressed='pttHeld'
                        @click='onPanelPttClick'
                        @pointerdown='onPanelPttPointerDown'
                        @pointerup='onPanelPttPointerUp'
                        @pointercancel='onPanelPttPointerUp'
                        @lostpointercapture='onPanelPttPointerUp'
                        @blur='onPanelPttPointerUp'
                        @contextmenu.prevent
                    >
                        <svg
                            class='ptt-mic-icon'
                            viewBox='0 0 24 24'
                            aria-hidden='true'
                        >
                            <path d='M12 14.5a3.5 3.5 0 0 0 3.5-3.5V6a3.5 3.5 0 0 0-7 0v5a3.5 3.5 0 0 0 3.5 3.5Z' />
                            <path d='M5.5 10.5v.7a6.5 6.5 0 0 0 13 0v-.7M12 17.7V21m-3.2 0h6.4' />
                        </svg>
                        <span class='ptt-button-copy'>
                            <strong>
                                {{ pttLabel }}
                            </strong>
                            <small>
                                {{ pttInstructions }}
                            </small>
                        </span>
                    </button>

                    <div
                        v-if='!microphoneEnabled'
                        class='microphone-enable'
                    >
                        <p>
                            Enable your microphone to hear and transmit on this channel.
                        </p>
                        <button
                            type='button'
                            class='btn btn-primary chatter-action-button'
                            :disabled='microphoneBusy'
                            @click='enableMicrophone'
                        >
                            {{ microphoneBusy ? 'Starting microphone…' : 'Enable microphone' }}
                        </button>
                    </div>

                    <div
                        class='voice-feedback'
                        role='status'
                        aria-live='polite'
                    >
                        <p v-if='showFloorStatus'>
                            {{ floorStatus }}
                        </p>
                        <p class='voice-audio-status'>
                            {{ audioStatus }}
                        </p>
                    </div>
                </section>

                <details class='card chatter-details-card'>
                    <summary>
                        <strong>
                            Voice channel
                        </strong>
                        <span class='settings-state'>{{ currentChannelName }}</span>
                    </summary>
                    <div class='details-content'>
                        <label
                            for='meshrelay-channel'
                            class='form-label'
                        >
                            Channel
                        </label>
                        <select
                            id='meshrelay-channel'
                            v-model='selectedChannel'
                            class='form-select chatter-control'
                            :disabled='!channels.length || pendingChannel !== undefined || pttHeld || floorRequesting || floorGranted'
                            @change='switchChannel'
                        >
                            <option
                                v-for='channel in channels'
                                :key='channel.id'
                                :value='String(channel.id)'
                            >
                                {{ channel.name }}{{ channel.id === currentChannel ? ' · Joined' : '' }}
                            </option>
                        </select>
                        <p
                            v-if='pendingChannel !== undefined'
                            class='channel-waiting'
                            role='status'
                        >
                            Waiting for MeshRelay to confirm…
                        </p>
                    </div>
                </details>

            </template>

            <details class='card chatter-details-card'>
                <summary>
                    <span>
                        <strong>
                            PTT controls
                        </strong>
                    </span>
                    <span class='settings-state'>{{ pttDockPositionLabel }} · {{ pttModeLabel }}</span>
                </summary>
                <div class='details-content'>
                    <label
                        for='chatter-ptt-position'
                        class='form-label'
                    >
                        Button position when Chatter is closed
                    </label>
                    <select
                        id='chatter-ptt-position'
                        :value='pttDockPosition'
                        class='form-select chatter-control'
                        @change='changePttDockPosition'
                    >
                        <option value='top-left'>
                            Top left, below the zoom controls
                        </option>
                        <option value='top-right'>
                            Top right, at the right edge
                        </option>
                        <option value='bottom-left'>
                            Bottom left, above the location panel
                        </option>
                        <option value='bottom-right'>
                            Bottom right, above the map attribution
                        </option>
                    </select>
                    <label
                        for='chatter-ptt-mode'
                        class='form-label'
                    >
                        Talk button behavior
                    </label>
                    <select
                        id='chatter-ptt-mode'
                        :value='pttMode'
                        class='form-select chatter-control'
                        @change='changePttMode'
                    >
                        <option value='hold'>
                            Press and hold to talk
                        </option>
                        <option value='toggle'>
                            Tap to start and stop talking
                        </option>
                    </select>
                    <label
                        for='chatter-ptt-key'
                        class='form-label'
                    >
                        Keyboard PTT key
                    </label>
                    <button
                        id='chatter-ptt-key'
                        type='button'
                        class='btn btn-outline-secondary chatter-action-button chatter-key-capture'
                        data-chatter-ptt-key-capture
                        @click='capturingPttKey = true'
                        @keydown='capturePttKey'
                        @blur='capturingPttKey = false'
                    >
                        {{ capturingPttKey ? 'Press a key… (Esc to cancel)' : `Set key · ${pttKeyLabel}` }}
                    </button>
                    <p class='details-note'>
                        The key works while CloudTAK is active, except while typing or using another control. Phone volume buttons are controlled by the device and are not reliable browser PTT keys.
                    </p>
                </div>
            </details>

            <template v-if='authenticated'>
                <details class='card chatter-details-card'>
                    <summary>
                        <span>
                            <strong>
                                Audio settings
                            </strong>
                        </span>
                        <span class='settings-state'>{{ microphoneEnabled ? 'Ready' : 'Off' }}</span>
                    </summary>
                    <div class='details-content'>
                        <div v-if='microphones.length > 1'>
                            <label
                                for='meshrelay-microphone'
                                class='form-label'
                            >
                                Input device
                            </label>
                            <select
                                id='meshrelay-microphone'
                                v-model='selectedMicrophone'
                                class='form-select chatter-control'
                                :disabled='microphoneBusy || audioOutputBusy || pttHeld || floorRequesting || floorGranted'
                                @change='changeMicrophone'
                            >
                                <option
                                    v-for='(microphone, index) in microphones'
                                    :key='microphone.deviceId'
                                    :value='microphone.deviceId'
                                >
                                    {{ microphone.label || `Microphone ${index + 1}` }}
                                </option>
                            </select>
                        </div>
                        <div
                            v-else
                            class='microphone-one-device'
                        >
                            <span>{{ microphoneEnabled ? 'Microphone is on' : 'No microphone is active' }}</span>
                            <button
                                type='button'
                                class='btn btn-sm btn-outline-secondary'
                                :disabled='microphoneBusy'
                                @click='enableMicrophone'
                            >
                                {{ microphoneBusy ? 'Starting…' : 'Resume audio' }}
                            </button>
                        </div>
                        <div v-if='microphoneEnabled && audioOutputSelectionSupported'>
                            <label
                                for='meshrelay-audio-output'
                                class='form-label'
                            >
                                Audio output
                            </label>
                            <select
                                id='meshrelay-audio-output'
                                :value='selectedAudioOutput'
                                class='form-select chatter-control'
                                :disabled='audioOutputBusy || microphoneBusy || pttHeld || floorRequesting || floorGranted'
                                @change='onAudioOutputChange'
                            >
                                <option value=''>
                                    System default
                                </option>
                                <option
                                    v-for='(output, index) in audioOutputs'
                                    :key='output.deviceId'
                                    :value='output.deviceId'
                                >
                                    {{ output.label || `Audio output ${index + 1}` }}
                                </option>
                                <option
                                    v-if='selectedAudioOutput && !outputIsListed'
                                    :value='selectedAudioOutput'
                                >
                                    Selected output
                                </option>
                            </select>
                            <button
                                v-if='audioOutputPickerAvailable'
                                type='button'
                                class='btn btn-sm btn-outline-secondary mt-2'
                                :disabled='audioOutputBusy || microphoneBusy || pttHeld || floorRequesting || floorGranted'
                                @click='chooseAudioOutput'
                            >
                                Choose another audio output
                            </button>
                            <p
                                class='details-note'
                                role='status'
                            >
                                {{ audioOutputStatus }}
                            </p>
                        </div>
                        <p
                            v-else
                            class='details-note'
                        >
                            {{ microphoneEnabled ? 'Audio output follows your device’s system settings.' : 'Enable audio to choose a microphone or audio output.' }}
                        </p>
                        <button
                            v-if='microphoneEnabled'
                            type='button'
                            class='btn btn-sm btn-outline-secondary'
                            :disabled='microphoneBusy || audioOutputBusy'
                            @click='disableMicrophone'
                        >
                            Turn off microphone
                        </button>
                        <p class='details-note'>
                            Chatter retries after a background suspension. Mobile browsers can still pause audio or networking while the screen is locked.
                        </p>
                    </div>
                </details>

                <details class='card chatter-details-card account-details'>
                    <summary>
                        <span>
                            <span class='chatter-eyebrow'>Account</span>
                            <strong>
                                {{ activeCallsign || username }}
                            </strong>
                        </span>
                    </summary>
                    <div class='details-content'>
                        <div
                            v-if='callsignMode === "user"'
                            class='account-callsign-edit'
                        >
                            <label
                                for='chatter-account-callsign'
                                class='form-label'
                            >
                                {{ callsignPrompt }}
                            </label>
                            <input
                                id='chatter-account-callsign'
                                v-model='userCallsign'
                                class='form-control chatter-control'
                                maxlength='64'
                                :disabled='busy'
                                @change='persistUserCallsign'
                            >
                            <p class='form-hint'>
                                Saving reconnects Chatter with the new voice callsign.
                            </p>
                        </div>
                        <dl class='account-summary'>
                            <div>
                                <dt>
                                    Agency
                                </dt>
                                <dd>
                                    {{ agency }}
                                </dd>
                            </div>
                            <div>
                                <dt>
                                    Username
                                </dt>
                                <dd>
                                    {{ username }}
                                </dd>
                            </div>
                            <div>
                                <dt>
                                    CloudTAK callsign
                                </dt>
                                <dd>
                                    {{ callsign }}
                                </dd>
                            </div>
                            <div>
                                <dt>
                                    MeshRelay callsign
                                </dt>
                                <dd>
                                    {{ activeCallsign }}
                                </dd>
                            </div>
                        </dl>
                    </div>
                </details>
            </template>

            <details
                v-if='systemAdmin'
                class='card chatter-details-card chatter-admin-card'
            >
                <summary>
                    <span>
                        <strong>
                            Chatter sign-in setup
                        </strong>
                    </span>
                </summary>
                <div class='details-content admin-settings-form'>
                    <p class='form-hint'>
                        These settings are saved by the Chatter gateway and apply to everyone using this CloudTAK server.
                    </p>
                    <label
                        for='chatter-meshrelay-host'
                        class='form-label'
                    >
                        MeshRelay server host
                    </label>
                    <input
                        id='chatter-meshrelay-host'
                        v-model='adminSettings.meshRelayHost'
                        class='form-control chatter-control'
                        placeholder='meshrelay.example.org'
                        autocomplete='url'
                        :disabled='adminSettingsBusy'
                    >
                    <label
                        for='chatter-meshrelay-port'
                        class='form-label'
                    >
                        MeshRelay UDP port
                    </label>
                    <input
                        id='chatter-meshrelay-port'
                        v-model.number='adminSettings.meshRelayPort'
                        type='number'
                        min='1'
                        max='65535'
                        class='form-control chatter-control'
                        :disabled='adminSettingsBusy'
                    >
                    <label
                        for='chatter-meshrelay-fingerprint'
                        class='form-label'
                    >
                        Pinned MeshRelay server fingerprint
                    </label>
                    <input
                        id='chatter-meshrelay-fingerprint'
                        v-model='adminSettings.meshRelayServerFingerprint'
                        type='password'
                        class='form-control chatter-control'
                        placeholder='64 hexadecimal characters'
                        autocomplete='off'
                        spellcheck='false'
                        :disabled='adminSettingsBusy'
                    >
                    <label
                        for='chatter-meshrelay-enroll-url'
                        class='form-label'
                    >
                        MeshRelay enrollment page for Authentik
                    </label>
                    <input
                        id='chatter-meshrelay-enroll-url'
                        v-model='adminSettings.meshRelayEnrollUrl'
                        class='form-control chatter-control'
                        placeholder='https://meshrelay.example.org/enroll'
                        autocomplete='url'
                        :disabled='adminSettingsBusy'
                    >

                    <fieldset class='admin-callsign-settings'>
                        <legend>Voice callsign</legend>
                        <label
                            for='chatter-callsign-mode'
                            class='form-label'
                        >
                            Callsign source
                        </label>
                        <select
                            id='chatter-callsign-mode'
                            v-model='adminSettings.callsignMode'
                            class='form-select chatter-control'
                            :disabled='adminSettingsBusy'
                        >
                            <option value='cloudtak'>
                                Use each user's CloudTAK callsign
                            </option>
                            <option value='user'>
                                Let each user enter a callsign
                            </option>
                        </select>
                        <template v-if='adminSettings.callsignMode === "user"'>
                            <label
                                for='chatter-callsign-prompt'
                                class='form-label'
                            >
                                Prompt shown to users
                            </label>
                            <input
                                id='chatter-callsign-prompt'
                                v-model='adminSettings.callsignPrompt'
                                class='form-control chatter-control'
                                maxlength='48'
                                placeholder='Callsign'
                                :disabled='adminSettingsBusy'
                            >
                            <p class='form-hint'>
                                Users enter this value before signing in. MeshRelay uses it as their channel name.
                            </p>
                        </template>
                    </fieldset>

                    <fieldset class='admin-methods'>
                        <legend>Allow these sign-in options</legend>
                        <label class='form-check'>
                            <input
                                v-model='adminSettings.methods.native'
                                type='checkbox'
                                class='form-check-input'
                                :disabled='adminSettingsBusy'
                            >
                            <span class='form-check-label'>MeshRelay agency, username, and password</span>
                        </label>
                        <label class='form-check'>
                            <input
                                v-model='adminSettings.methods.oidc'
                                type='checkbox'
                                class='form-check-input'
                                :disabled='adminSettingsBusy'
                            >
                            <span class='form-check-label'>Authentik organization sign-in</span>
                        </label>
                        <label class='form-check'>
                            <input
                                v-model='adminSettings.methods.guest'
                                type='checkbox'
                                class='form-check-input'
                                :disabled='adminSettingsBusy'
                            >
                            <span class='form-check-label'>Guest events</span>
                        </label>
                    </fieldset>

                    <div class='guest-event-admin-list'>
                        <div class='section-heading'>
                            <div>
                                <p class='chatter-eyebrow'>
                                    Guest access
                                </p>
                                <h4>
                                    MeshRelay event links
                                </h4>
                            </div>
                            <button
                                type='button'
                                class='btn btn-sm btn-outline-primary'
                                :disabled='adminSettingsBusy || adminSettings.guestEvents.length >= 20'
                                @click='addGuestEvent'
                            >
                                Add event
                            </button>
                        </div>
                        <p class='form-hint'>
                            Paste the complete HTTPS invite URL from the MeshRelay guest event QR code. Treat it like an event invitation.
                        </p>
                        <div
                            v-for='(event, index) in adminSettings.guestEvents'
                            :key='event.id || index'
                            class='guest-event-admin-entry'
                        >
                            <label
                                :for='`chatter-guest-label-${index}`'
                                class='form-label'
                            >
                                Display name
                            </label>
                            <input
                                :id='`chatter-guest-label-${index}`'
                                v-model='event.label'
                                class='form-control chatter-control'
                                maxlength='80'
                                :disabled='adminSettingsBusy'
                            >
                            <label
                                :for='`chatter-guest-url-${index}`'
                                class='form-label'
                            >
                                Guest invite URL
                            </label>
                            <input
                                :id='`chatter-guest-url-${index}`'
                                v-model='event.url'
                                type='password'
                                class='form-control chatter-control'
                                placeholder='https://meshrelay.example.org/guest#…'
                                autocomplete='off'
                                :disabled='adminSettingsBusy'
                            >
                            <button
                                type='button'
                                class='btn btn-sm btn-outline-danger'
                                :disabled='adminSettingsBusy'
                                @click='removeGuestEvent(index)'
                            >
                                Remove event
                            </button>
                        </div>
                    </div>

                    <p
                        v-if='adminSettingsStatus'
                        class='form-hint'
                        role='status'
                        aria-live='polite'
                    >
                        {{ adminSettingsStatus }}
                    </p>
                    <button
                        type='button'
                        class='btn btn-primary chatter-action-button'
                        :disabled='adminSettingsBusy'
                        @click='saveAdminSettings'
                    >
                        {{ adminSettingsBusy ? 'Saving…' : 'Save Chatter settings' }}
                    </button>
                </div>
            </details>

            <button
                v-if='canSignOut'
                type='button'
                class='btn btn-outline-danger sign-out-button'
                @click='clearState'
            >
                {{ guestSessionActive ? 'Leave guest event' : 'Sign out of Chatter' }}
            </button>
        </section>
    </MenuTemplate>
</template>

<style scoped>
.chatter-panel {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.75rem;
    width: 100%;
    min-height: min-content;
    height: auto;
    max-height: none;
    overflow: visible;
    padding: 0.875rem;
    padding-bottom: max(1rem, env(safe-area-inset-bottom));
}

.chatter-panel > * {
    flex: 0 0 auto;
}

.signin-symbol {
    display: grid;
    flex: 0 0 auto;
    place-items: center;
    width: 2.6rem;
    height: 2.6rem;
    border-radius: 50%;
    background: var(--tblr-primary-lt, #e8f1ff);
    color: var(--tblr-primary, #206bc4);
    font-size: 0.75rem;
    font-weight: 800;
    letter-spacing: 0.03em;
}

.chatter-connected {
    margin-left: auto;
    white-space: nowrap;
}

.chatter-privacy-status {
    display: grid;
    gap: 0.35rem;
    padding: 0.8rem;
    border: 1px solid var(--tblr-border-color, #dce1e7);
    border-radius: 0.7rem;
    background: var(--tblr-bg-surface-secondary, #f6f8fa);
}

.chatter-privacy-status.is-connected {
    border-color: var(--tblr-success, #2fb344);
}

.chatter-privacy-status p {
    margin: 0;
}

.ptt-current-channel {
    margin: 0 0 0.75rem;
    font-weight: 600;
    overflow-wrap: anywhere;
}

.sign-out-button {
    width: 100%;
    min-height: 44px;
    font-weight: 600;
}

.chatter-session-status {
    display: flex;
    align-items: flex-start;
    gap: 0.55rem;
    padding: 0.7rem 0.8rem;
    border: 1px solid var(--tblr-border-color, #dce1e7);
    border-radius: 0.7rem;
    background: var(--tblr-bg-surface-secondary, #f6f8fa);
    color: var(--tblr-body-color, #182433);
    font-size: 0.9rem;
    line-height: 1.4;
    overflow-wrap: anywhere;
}

.status-indicator {
    flex: 0 0 auto;
    width: 0.6rem;
    height: 0.6rem;
    margin-top: 0.3rem;
    border-radius: 50%;
    background: var(--tblr-secondary, #667085);
}

.status-indicator.is-connected {
    background: var(--tblr-success, #2fb344);
    box-shadow: 0 0 0 0.2rem rgba(47, 179, 68, 0.12);
}

.chatter-signin-card,
.chatter-ptt-card,
.chatter-section-card,
.chatter-details-card {
    min-width: 0;
    overflow: hidden;
    border-radius: 0.9rem;
}

.chatter-signin-card .card-body,
.chatter-section-card {
    padding: 1rem;
}

.signin-intro {
    display: flex;
    align-items: center;
    gap: 0.75rem;
}

.signin-symbol {
    width: 2.6rem;
    height: 2.6rem;
    border-radius: 50%;
    font-size: 0.75rem;
}

.chatter-eyebrow {
    margin: 0 0 0.2rem;
    color: var(--tblr-secondary-color, #667085);
    font-size: 0.74rem;
    font-weight: 700;
    letter-spacing: 0.055em;
    line-height: 1.2;
    text-transform: uppercase;
}

.signin-intro h3,
.section-heading h3 {
    margin: 0;
    font-size: 1.1rem;
    font-weight: 700;
    line-height: 1.35;
    overflow-wrap: anywhere;
}

.signin-description {
    margin: 1rem 0;
    color: var(--tblr-secondary-color, #667085);
    font-size: 0.95rem;
    line-height: 1.55;
}

.callsign-sync-note {
    margin: -0.25rem 0 0;
    color: var(--tblr-secondary-color, #667085);
    font-size: 0.88rem;
    line-height: 1.45;
}

.signin-form {
    display: grid;
    gap: 1rem;
}

.signin-call-sign {
    display: grid;
    gap: 0.4rem;
    margin-bottom: 0.9rem;
}

.account-callsign-edit {
    display: grid;
    gap: 0.4rem;
    margin-bottom: 0.9rem;
}

.signin-method {
    display: grid;
    gap: 0.55rem;
    min-width: 0;
    padding: 0.85rem;
    border: 1px solid var(--tblr-border-color, #dce1e7);
    border-radius: 0.75rem;
    background: var(--tblr-bg-surface-secondary, #f8fafc);
}

.signin-method h4,
.guest-event-admin-list h4 {
    margin: 0;
    font-size: 0.98rem;
    font-weight: 700;
}

.password-entry {
    display: flex;
    gap: 0.45rem;
}

.password-toggle {
    min-width: 4.25rem;
}

.chatter-admin-card {
    border-color: var(--tblr-primary-lt, #cfe2ff);
}

.admin-settings-form {
    display: grid;
    gap: 0.65rem;
}

.admin-methods {
    display: grid;
    gap: 0.6rem;
    margin: 0.4rem 0;
    padding: 0.75rem;
    border: 1px solid var(--tblr-border-color, #dce1e7);
    border-radius: 0.7rem;
}

.admin-callsign-settings {
    display: grid;
    gap: 0.55rem;
    margin: 0.4rem 0;
    padding: 0.75rem;
    border: 1px solid var(--tblr-border-color, #dce1e7);
    border-radius: 0.7rem;
}

.admin-callsign-settings legend {
    float: none;
    width: auto;
    margin: 0;
    font-size: 0.88rem;
    font-weight: 700;
}

.admin-methods legend {
    float: none;
    width: auto;
    margin: 0;
    font-size: 0.88rem;
    font-weight: 700;
}

.guest-event-admin-list {
    display: grid;
    gap: 0.7rem;
    min-width: 0;
}

.guest-event-admin-entry {
    display: grid;
    gap: 0.45rem;
    padding: 0.75rem;
    border: 1px solid var(--tblr-border-color, #dce1e7);
    border-radius: 0.7rem;
    min-width: 0;
}

.chatter-control {
    min-height: 3rem;
    font-size: 1rem;
}

.form-hint {
    margin-top: 0.35rem;
    color: var(--tblr-secondary-color, #667085);
    font-size: 0.82rem;
    line-height: 1.4;
    overflow-wrap: anywhere;
}

.chatter-action-button {
    width: 100%;
    min-height: 3.1rem;
    padding-inline: 1rem;
    font-size: 0.96rem;
    font-weight: 650;
    white-space: normal;
}

.chatter-ptt-card {
    display: grid;
    gap: 0.9rem;
    padding: 1rem;
    background: var(--tblr-bg-surface, #fff);
}

.section-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-width: 0;
}

.section-heading > div {
    min-width: 0;
}

.ptt-button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.9rem;
    width: 100%;
    min-height: 6.25rem;
    padding: 1rem;
    border: 0;
    border-radius: 0.9rem;
    background: var(--tblr-primary, #206bc4);
    box-shadow: 0 0.25rem 0.75rem rgba(32, 107, 196, 0.2);
    color: #fff;
    cursor: pointer;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    transition: background-color 120ms ease, transform 120ms ease, box-shadow 120ms ease;
}

.ptt-button:active:not(:disabled) {
    transform: scale(0.985);
}

.ptt-button:focus-visible {
    outline: 3px solid var(--tblr-primary, #206bc4);
    outline-offset: 3px;
}

.ptt-button:disabled {
    cursor: not-allowed;
    opacity: 0.55;
}

.ptt-button.is-requesting {
    background: var(--tblr-warning, #f59f00);
    box-shadow: 0 0.25rem 0.75rem rgba(245, 159, 0, 0.2);
}

.ptt-button.is-transmitting {
    background: var(--tblr-danger, #d63939);
    box-shadow: 0 0.25rem 0.75rem rgba(214, 57, 57, 0.25);
}

.ptt-button.is-receiving {
    background: var(--tblr-success, #2fb344);
    box-shadow: 0 0.25rem 0.75rem rgba(47, 179, 68, 0.25);
}

.ptt-mic-icon {
    flex: 0 0 auto;
    width: 2.5rem;
    height: 2.5rem;
    fill: none;
    stroke: currentColor;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-width: 1.8;
}

.ptt-button-copy {
    display: grid;
    gap: 0.25rem;
    min-width: 0;
    text-align: left;
}

.ptt-button-copy strong {
    font-size: 1.15rem;
    font-weight: 750;
    line-height: 1.2;
}

.ptt-button-copy small {
    font-size: 0.82rem;
    font-weight: 500;
    line-height: 1.35;
    opacity: 0.92;
}

.voice-feedback {
    display: grid;
    gap: 0.35rem;
    color: var(--tblr-body-color, #182433);
    font-size: 0.88rem;
    line-height: 1.4;
    overflow-wrap: anywhere;
}

.voice-feedback p {
    margin: 0;
}

.voice-audio-status {
    color: var(--tblr-secondary-color, #667085);
    font-size: 0.82rem;
}

.microphone-enable {
    display: grid;
    gap: 0.75rem;
    padding-top: 0.25rem;
}

.microphone-enable p {
    margin: 0;
    color: var(--tblr-secondary-color, #667085);
    font-size: 0.95rem;
    line-height: 1.5;
}

.chatter-section-card {
    display: grid;
    gap: 0.75rem;
}

.channel-waiting {
    margin: 0;
    color: var(--tblr-secondary-color, #667085);
    font-size: 0.85rem;
    line-height: 1.4;
}

.chatter-details-card {
    padding: 0 1rem;
    overflow: visible;
}

.chatter-details-card summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-height: 3.6rem;
    cursor: pointer;
    list-style: none;
}

.chatter-details-card summary::-webkit-details-marker {
    display: none;
}

.chatter-details-card summary::after {
    flex: 0 0 auto;
    width: 0.55rem;
    height: 0.55rem;
    border-right: 2px solid currentColor;
    border-bottom: 2px solid currentColor;
    content: '';
    transform: rotate(45deg) translateY(-0.15rem);
    transition: transform 120ms ease;
}

.chatter-details-card[open] summary::after {
    transform: rotate(225deg) translate(-0.1rem, -0.05rem);
}

.chatter-details-card summary > span:first-child {
    display: grid;
    gap: 0.15rem;
    min-width: 0;
}

.chatter-details-card summary strong {
    overflow: hidden;
    font-size: 0.95rem;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.settings-state {
    flex: 0 0 auto;
    color: var(--tblr-secondary-color, #667085);
    font-size: 0.82rem;
}

.details-content {
    display: grid;
    gap: 0.75rem;
    padding: 0.75rem 0 1rem;
    border-top: 1px solid var(--tblr-border-color, #dce1e7);
}

.microphone-one-device {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    color: var(--tblr-secondary-color, #667085);
    font-size: 0.9rem;
}

.details-note {
    margin: 0;
    color: var(--tblr-secondary-color, #667085);
    font-size: 0.82rem;
    line-height: 1.45;
}

.account-summary {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.75rem;
    margin: 0;
}

.account-summary dt {
    color: var(--tblr-secondary-color, #667085);
    font-size: 0.78rem;
}

.account-summary dd {
    margin: 0.15rem 0 0;
    font-size: 0.92rem;
    font-weight: 600;
    overflow-wrap: anywhere;
}

@media (max-width: 520px) {
    .chatter-panel {
        gap: 0.7rem;
        padding: 0.7rem;
        padding-bottom: max(0.8rem, env(safe-area-inset-bottom));
    }

    .chatter-session-status {
        padding: 0.65rem 0.75rem;
        font-size: 0.9rem;
    }

    .chatter-signin-card .card-body,
    .chatter-section-card,
    .chatter-ptt-card {
        padding: 0.875rem;
    }

    .ptt-button {
        min-height: 6.5rem;
        border-radius: 1rem;
    }

    .ptt-button-copy strong {
        font-size: 1.18rem;
    }

    .chatter-control {
        min-height: 3.15rem;
        font-size: 16px;
    }

    .account-summary {
        grid-template-columns: minmax(0, 1fr);
    }
}

</style>
