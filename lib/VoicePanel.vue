<script setup lang='ts'>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { PttAudioEngine } from './ptt-audio.js';

type GatewayMessage = {
    type?: string;
    message?: string;
    voiceAvailable?: boolean;
    channels?: ChannelOption[];
    currentChannel?: number;
    agency?: string;
    username?: string;
    channel?: number;
    callsign?: string;
    position?: number;
    reason?: number;
    holder?: string;
    preemptedBy?: string;
};

type ChannelOption = {
    id: number;
    name: string;
};

const agency = ref('');
const username = ref('');
const callsign = ref('');
const activeCallsign = ref('');
const busy = ref(false);
const configLoaded = ref(false);
const deviceAvailable = ref(false);
const enrollmentUrl = ref('');
const authenticated = ref(false);
const channels = ref<ChannelOption[]>([]);
const currentChannel = ref<number>();
const selectedChannel = ref('');
const pendingChannel = ref<number>();
const status = ref('Sign in through your organization to connect your MeshRelay account.');
const microphoneBusy = ref(false);
const microphoneEnabled = ref(false);
const microphones = ref<MediaDeviceInfo[]>([]);
const selectedMicrophone = ref('');
const audioStatus = ref('Enable the microphone to hear and transmit voice.');
const floorStatus = ref('Hold the button to request the MeshRelay floor.');
const pttHeld = ref(false);
const floorRequesting = ref(false);
const floorGranted = ref(false);
const floorHolder = ref('');
const pageVisible = ref(!document.hidden);
let socket: WebSocket | undefined;
let audioEngine: PttAudioEngine | undefined;
let pttGeneration = 0;
const canPushToTalk = computed(() => authenticated.value
    && microphoneEnabled.value
    && currentChannel.value !== undefined
    && pendingChannel.value === undefined
    && pageVisible.value
    && socket?.readyState === WebSocket.OPEN);

const canSignIn = computed(() => !busy.value && !authenticated.value);
let enrollmentChannel: BroadcastChannel | undefined;
let enrollmentPopup: Window | null = null;
let enrollmentPopupTimer: number | undefined;

function gatewayUrl(): string {
    const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${scheme}//${window.location.host}/chatter/ws`;
}

function setFloorInactive(message?: string): void {
    pttGeneration += 1;
    pttHeld.value = false;
    floorRequesting.value = false;
    floorGranted.value = false;
    audioEngine?.setCaptureEnabled(false);
    if (message) floorStatus.value = message;
}

function releasePtt(): void {
    const shouldRelease = pttHeld.value || floorRequesting.value || floorGranted.value;
    setFloorInactive('Push-to-talk is released.');
    if (shouldRelease && socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'ptt-up' }));
    }
}

async function startPtt(event?: PointerEvent | KeyboardEvent): Promise<void> {
    if (event instanceof KeyboardEvent && event.repeat) return;
    if (event instanceof PointerEvent) {
        if (event.button !== 0) return;
        const button = event.currentTarget;
        if (button instanceof HTMLButtonElement && !button.hasPointerCapture(event.pointerId)) {
            button.setPointerCapture(event.pointerId);
        }
    }
    if (!canPushToTalk.value || !audioEngine || pttHeld.value || floorRequesting.value || floorGranted.value) return;
    const generation = pttGeneration + 1;
    pttGeneration = generation;
    pttHeld.value = true;
    floorRequesting.value = true;
    floorStatus.value = 'Requesting the MeshRelay floor…';
    try {
        await audioEngine.resume();
        if (pttGeneration !== generation || !pttHeld.value || !canPushToTalk.value || socket?.readyState !== WebSocket.OPEN) return;
        socket.send(JSON.stringify({ type: 'ptt-down' }));
    } catch {
        if (pttGeneration === generation) setFloorInactive('Audio could not start. Check browser sound settings and try again.');
    }
}

function switchChannel(): void {
    if (!authenticated.value || pendingChannel.value !== undefined || pttHeld.value || floorRequesting.value || floorGranted.value) return;
    const channelId = Number(selectedChannel.value);
    const channel = channels.value.find((option) => option.id === channelId);
    const currentSocket = socket;
    if (!channel || !currentSocket || currentSocket.readyState !== WebSocket.OPEN) {
        selectedChannel.value = currentChannel.value === undefined ? '' : String(currentChannel.value);
        status.value = 'The Chatter session is not ready to change channels.';
        return;
    }
    if (channel.id === currentChannel.value) return;

    pendingChannel.value = channel.id;
    status.value = 'Switching to ' + channel.name + '…';
    try {
        currentSocket.send(JSON.stringify({ type: 'join-channel', channel: channel.id }));
    } catch {
        pendingChannel.value = undefined;
        selectedChannel.value = currentChannel.value === undefined ? '' : String(currentChannel.value);
        status.value = 'Chatter could not send the channel change.';
    }
}

function audioCallbacks() {
    return {
        onAudioFrame(frame: Uint8Array) {
            if (!pttHeld.value || !floorGranted.value || socket?.readyState !== WebSocket.OPEN) return;
            try {
                const packet = new ArrayBuffer(frame.byteLength);
                new Uint8Array(packet).set(frame);
                socket.send(packet);
            } catch {
                releasePtt();
                audioStatus.value = 'The voice connection closed while sending audio.';
            }
        },
        onAudioPacketReceived(codec: 'PCM' | 'Opus') {
            audioStatus.value = `Incoming MeshRelay ${codec} audio is reaching Chatter.`;
        },
        onWarning(message: string) {
            audioStatus.value = message;
        }
    };
}

async function refreshMicrophones(): Promise<void> {
    try {
        microphones.value = await PttAudioEngine.listMicrophones();
        if (!selectedMicrophone.value && microphones.value.length > 0) {
            selectedMicrophone.value = audioEngine?.deviceId || microphones.value[0].deviceId;
        }
    } catch {
        audioStatus.value = 'Chatter could not list available microphones.';
    }
}

async function enableMicrophone(): Promise<void> {
    if (!authenticated.value || microphoneBusy.value) return;
    const activeSocket = socket;
    microphoneBusy.value = true;
    audioStatus.value = microphoneEnabled.value ? 'Resuming voice audio…' : 'Requesting microphone permission…';
    try {
        if (microphoneEnabled.value && audioEngine) {
            await audioEngine.resume();
            audioStatus.value = 'Voice audio is ready. The microphone stream remains open while you stay signed in.';
            return;
        }
        const nextEngine = await PttAudioEngine.create(selectedMicrophone.value, audioCallbacks());
        if (!authenticated.value || socket !== activeSocket) {
            nextEngine.close();
            return;
        }
        const previousEngine = audioEngine;
        audioEngine = nextEngine;
        previousEngine?.close();
        audioEngine.setCaptureEnabled(false);
        microphoneEnabled.value = true;
        selectedMicrophone.value = nextEngine.deviceId || selectedMicrophone.value;
        audioStatus.value = 'Microphone enabled. Chatter keeps permission active while this session stays connected.';
        await refreshMicrophones();
    } catch (error) {
        microphoneEnabled.value = Boolean(audioEngine);
        if (audioEngine?.deviceId) selectedMicrophone.value = audioEngine.deviceId;
        audioStatus.value = error instanceof Error ? error.message : 'Microphone access could not be started.';
    } finally {
        microphoneBusy.value = false;
    }
}

async function changeMicrophone(): Promise<void> {
    if (!microphoneEnabled.value || microphoneBusy.value || !selectedMicrophone.value) return;
    releasePtt();
    await enableMicrophone();
}

function handleFloorMessage(reply: GatewayMessage): boolean {
    if (reply.type === 'floor-requesting') {
        floorRequesting.value = true;
        floorStatus.value = 'Requesting the MeshRelay floor…';
    } else if (reply.type === 'floor-queued') {
        floorRequesting.value = true;
        floorStatus.value = `Queued for the floor at position ${reply.position ?? 'unknown'}. Keep holding to stay in the queue.`;
    } else if (reply.type === 'floor-granted') {
        if (!pttHeld.value) return true;
        floorRequesting.value = false;
        floorGranted.value = true;
        floorHolder.value = activeCallsign.value;
        audioEngine?.setCaptureEnabled(true);
        floorStatus.value = `Transmitting as ${activeCallsign.value}. Release to stop.`;
    } else if (reply.type === 'floor-released') {
        setFloorInactive('Push-to-talk is released.');
        floorHolder.value = '';
    } else if (reply.type === 'floor-denied') {
        const holder = reply.holder ? ` ${reply.holder} currently holds the floor.` : '';
        setFloorInactive(`MeshRelay denied the floor request (reason ${reply.reason ?? 'unknown'}).${holder}`);
    } else if (reply.type === 'floor-preempted') {
        const who = reply.preemptedBy ? ` ${reply.preemptedBy} has priority.` : '';
        setFloorInactive(`Your floor request was preempted.${who}`);
    } else if (reply.type === 'floor-state') {
        floorHolder.value = reply.holder || '';
        floorStatus.value = floorHolder.value ? `${floorHolder.value} holds the floor.` : 'The MeshRelay floor is idle.';
    } else if (reply.type === 'floor-error' || reply.type === 'audio-error') {
        setFloorInactive(reply.message || 'MeshRelay voice is not available right now.');
    } else {
        return false;
    }
    return true;
}

function handleGatewayMessage(event: MessageEvent): void {
    if (typeof event.data !== 'string') {
        if (event.data instanceof ArrayBuffer) {
            audioEngine?.receiveMeshRelayPacket(event.data);
        } else if (event.data instanceof Blob) {
            void event.data.arrayBuffer().then((packet) => audioEngine?.receiveMeshRelayPacket(packet));
        }
        return;
    }

    let reply: GatewayMessage;
    try {
        reply = JSON.parse(event.data) as GatewayMessage;
    } catch {
        status.value = 'Chatter returned an unreadable response.';
        busy.value = false;
        socket?.close();
        return;
    }

    if (handleFloorMessage(reply)) return;
    if (reply.type === 'authenticated') {
        authenticated.value = true;
        busy.value = false;
        agency.value = reply.agency || agency.value;
        username.value = reply.username || username.value;
        activeCallsign.value = reply.callsign || username.value.trim();
        status.value = `MeshRelay account authenticated as ${activeCallsign.value}.`;
    } else if (reply.type === 'channels') {
        if (reply.channels) channels.value = reply.channels;
        if (typeof reply.currentChannel === 'number') currentChannel.value = reply.currentChannel;
        pendingChannel.value = undefined;
        selectedChannel.value = currentChannel.value === undefined ? '' : String(currentChannel.value);
        const joinedChannel = channels.value.find((channel) => channel.id === currentChannel.value);
        status.value = joinedChannel ? `Connected to ${joinedChannel.name}.` : 'MeshRelay agency channels loaded.';
    } else if (reply.type === 'channel-switching') {
        pendingChannel.value = reply.channel;
        const targetChannel = channels.value.find((channel) => channel.id === reply.channel);
        status.value = targetChannel ? 'Switching to ' + targetChannel.name + '…' : 'Switching MeshRelay channels…';
    } else if (reply.type === 'channel-error') {
        pendingChannel.value = undefined;
        selectedChannel.value = currentChannel.value === undefined ? '' : String(currentChannel.value);
        status.value = reply.message || 'MeshRelay could not change channels.';
    } else if (reply.type === 'callsign-error') {
        authenticated.value = false;
        busy.value = false;
        channels.value = [];
        currentChannel.value = undefined;
        pendingChannel.value = undefined;
        activeCallsign.value = '';
        status.value = reply.message || 'MeshRelay rejected this callsign. Edit it and sign in again.';
        socket?.close();
    } else if (reply.type === 'session-error') {
        authenticated.value = false;
        busy.value = false;
        channels.value = [];
        currentChannel.value = undefined;
        selectedChannel.value = '';
        pendingChannel.value = undefined;
        activeCallsign.value = '';
        status.value = reply.message || 'The MeshRelay session disconnected. Sign in again.';
        socket?.close();
    } else if (reply.type === 'login-error') {
        authenticated.value = false;
        busy.value = false;
        deviceAvailable.value = false;
        channels.value = [];
        currentChannel.value = undefined;
        selectedChannel.value = '';
        pendingChannel.value = undefined;
        status.value = reply.message || 'MeshRelay sign-in failed.';
        void fetch('/chatter/device/logout', { method: 'POST', credentials: 'same-origin' });
    } else {
        status.value = reply.message || 'Chatter could not complete that request.';
    }
}

async function loadGatewayConfig(): Promise<void> {
    try {
        const response = await fetch('/chatter/config', { credentials: 'same-origin' });
        if (!response.ok) throw new Error('Chatter gateway configuration is unavailable.');
        const config = await response.json() as {
            meshRelayEnrollUrl?: string;
            deviceAvailable?: boolean;
            agency?: string;
            username?: string;
        };
        enrollmentUrl.value = typeof config.meshRelayEnrollUrl === 'string' ? config.meshRelayEnrollUrl : '';
        deviceAvailable.value = config.deviceAvailable === true;
        if (deviceAvailable.value) {
            agency.value = config.agency || '';
            username.value = config.username || '';
            status.value = 'A MeshRelay device is saved securely in this browser.';
        } else if (!enrollmentUrl.value) {
            status.value = 'MeshRelay organization sign-in is not configured on the Chatter gateway.';
        }
    } catch (error) {
        status.value = error instanceof Error ? error.message : 'Chatter gateway configuration is unavailable.';
    } finally {
        configLoaded.value = true;
    }
}

function finishEnrollmentWait(): void {
    enrollmentChannel?.close();
    enrollmentChannel = undefined;
    if (enrollmentPopupTimer !== undefined) window.clearInterval(enrollmentPopupTimer);
    enrollmentPopupTimer = undefined;
    enrollmentPopup = null;
}

function signInWithOrganization(): void {
    if (!canSignIn.value) return;
    if (!configLoaded.value || !enrollmentUrl.value) {
        status.value = 'MeshRelay organization sign-in is not configured. Ask your administrator to enable the MeshRelay self-enrollment handoff.';
        return;
    }
    if (typeof BroadcastChannel !== 'function') {
        status.value = 'This browser does not support the secure Chatter enrollment handoff. Update the browser or use a current Chrome, Edge, Firefox, or Safari release.';
        return;
    }

    finishEnrollmentWait();
    enrollmentChannel = new BroadcastChannel('cloudtak-chatter-enrollment-v1');
    enrollmentChannel.addEventListener('message', (event: MessageEvent<GatewayMessage>) => {
        const reply = event.data;
        if (reply.type === 'chatter-enrollment-error') {
            finishEnrollmentWait();
            busy.value = false;
            status.value = reply.message || 'MeshRelay enrollment could not be completed.';
            return;
        }
        if (reply.type !== 'chatter-device-ready') return;
        agency.value = reply.agency || '';
        username.value = reply.username || '';
        deviceAvailable.value = true;
        finishEnrollmentWait();
        busy.value = false;
        status.value = 'MeshRelay account enrolled. Connecting to voice…';
        connectToMeshRelay();
    });

    enrollmentPopup = window.open(enrollmentUrl.value, 'chatter-meshrelay-enrollment', 'popup,width=620,height=780');
    if (!enrollmentPopup) {
        finishEnrollmentWait();
        status.value = 'The sign-in window was blocked. Allow pop-ups for CloudTAK and try again.';
        return;
    }
    busy.value = true;
    status.value = 'Sign in on the MeshRelay page, show your one-time code, then choose Continue to Chatter.';
    enrollmentPopupTimer = window.setInterval(() => {
        if (enrollmentPopup?.closed) {
            finishEnrollmentWait();
            busy.value = false;
            status.value = 'The MeshRelay sign-in window closed before Chatter received an enrollment code.';
        }
    }, 500);
}

function connectToMeshRelay(): void {
    if (!deviceAvailable.value || busy.value || authenticated.value) return;
    busy.value = true;
    authenticated.value = false;
    status.value = 'Checking the saved MeshRelay device…';
    socket?.close();
    try {
        socket = new WebSocket(gatewayUrl());
        socket.binaryType = 'arraybuffer';
    } catch {
        busy.value = false;
        status.value = 'Could not open the Chatter voice connection.';
        return;
    }

    socket.addEventListener('open', () => {
        const currentSocket = socket;
        if (!currentSocket || currentSocket.readyState !== WebSocket.OPEN) {
            busy.value = false;
            status.value = 'Chatter closed before checking the saved MeshRelay device.';
            return;
        }
        currentSocket.send(JSON.stringify({ type: 'connect', callsign: callsign.value.trim() }));
    }, { once: true });
    socket.addEventListener('message', handleGatewayMessage);
    socket.addEventListener('error', () => {
        if (!authenticated.value) {
            busy.value = false;
            status.value = 'Chatter sign-in transport is unavailable. Check the gateway and HTTPS proxy.';
        }
    });
    socket.addEventListener('close', () => {
        busy.value = false;
        audioEngine?.close();
        audioEngine = undefined;
        microphoneEnabled.value = false;
        microphones.value = [];
        setFloorInactive();
        if (!authenticated.value && status.value === 'Checking the saved MeshRelay device…') {
            deviceAvailable.value = false;
            void fetch('/chatter/device/logout', { method: 'POST', credentials: 'same-origin' });
            status.value = 'The saved MeshRelay device is no longer valid. Sign in through your organization again.';
        } else if (authenticated.value) {
            authenticated.value = false;
            channels.value = [];
            currentChannel.value = undefined;
            selectedChannel.value = '';
            pendingChannel.value = undefined;
            activeCallsign.value = '';
            status.value = 'Chatter session closed. Connect again to restore voice.';
        }
    });
}

function clearState(): void {
    audioEngine?.close();
    audioEngine = undefined;
    microphoneEnabled.value = false;
    microphones.value = [];
    selectedMicrophone.value = '';
    channels.value = [];
    currentChannel.value = undefined;
    selectedChannel.value = '';
    pendingChannel.value = undefined;
    activeCallsign.value = '';
    authenticated.value = false;
    busy.value = false;
    deviceAvailable.value = false;
    setFloorInactive();
    socket?.close();
    socket = undefined;
    status.value = 'Signed out of this browser device.';
    audioStatus.value = 'Enable the microphone to hear and transmit voice.';
    floorStatus.value = 'Hold the button to request the MeshRelay floor.';
    void fetch('/chatter/device/logout', { method: 'POST', credentials: 'same-origin' });
}

function onVisibilityChange(): void {
    pageVisible.value = !document.hidden;
    if (document.hidden) {
        if (pttHeld.value || floorRequesting.value || floorGranted.value) {
            releasePtt();
            floorStatus.value = 'PTT released because Chatter moved to the background. The mic permission stays active while connected, but browsers can suspend hidden-page audio.';
        }
    } else if (microphoneEnabled.value) {
        void audioEngine?.resume().catch(() => {});
    }
}

function onWindowBlur(): void {
    releasePtt();
}

document.addEventListener('visibilitychange', onVisibilityChange);
window.addEventListener('blur', onWindowBlur);
navigator.mediaDevices?.addEventListener?.('devicechange', refreshMicrophones);

onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('blur', onWindowBlur);
    navigator.mediaDevices?.removeEventListener?.('devicechange', refreshMicrophones);
    finishEnrollmentWait();
    audioEngine?.close();
    socket?.close();
});

onMounted(() => {
    void loadGatewayConfig();
});
</script>

<template>
    <section
        class='chatter-panel cloudtak-panel'
        aria-labelledby='voice-title'
    >
        <header class='chatter-heading'>
            <div>
                <h2
                    id='voice-title'
                    class='h3 mb-1'
                >
                    Chatter
                </h2>
                <p class='text-muted small mb-0'>
                    MeshRelay group voice
                </p>
            </div>
            <span
                v-if='authenticated'
                class='badge bg-success-lt text-success'
            >
                Connected
            </span>
        </header>

        <div
            class='alert alert-secondary py-2 mb-0 chatter-session-status'
            role='status'
            aria-live='polite'
        >
            {{ status }}
        </div>

        <section
            v-if='!authenticated'
            class='card chatter-card'
            aria-labelledby='signin-title'
        >
            <div class='card-header'>
                <h3
                    id='signin-title'
                    class='card-title'
                >
                    Organization sign in
                </h3>
            </div>
            <div class='card-body'>
                <p class='text-muted small mb-3'>
                    MeshRelay matches your Authentik identity to its directory-synced account and applies that account's channel permissions. Chatter does not collect or store your Authentik password.
                </p>
                <div class='signin-form'>
                    <div>
                        <label
                            for='meshrelay-callsign'
                            class='form-label'
                        >
                            Callsign <span class='text-muted fw-normal'>(optional)</span>
                        </label>
                        <input
                            id='meshrelay-callsign'
                            v-model='callsign'
                            class='form-control'
                            type='text'
                            autocomplete='nickname'
                            placeholder='Defaults to your MeshRelay username'
                            :disabled='busy'
                            maxlength='64'
                        >
                        <div class='form-hint'>
                            MeshRelay checks ownership. Other users see this callsign.
                        </div>
                    </div>
                    <button
                        v-if='deviceAvailable'
                        type='button'
                        class='btn btn-primary w-100'
                        :disabled='busy'
                        @click='connectToMeshRelay'
                    >
                        {{ busy ? 'Connecting…' : 'Connect saved MeshRelay device' }}
                    </button>
                    <button
                        v-if='configLoaded && enrollmentUrl'
                        type='button'
                        class='btn'
                        :class='deviceAvailable ? "btn-outline-primary w-100" : "btn-primary w-100"'
                        :disabled='busy'
                        @click='signInWithOrganization'
                    >
                        {{ busy ? 'Waiting for organization sign-in…' : 'Sign in with Authentik' }}
                    </button>
                    <div
                        v-if='!configLoaded'
                        class='form-hint'
                        role='status'
                    >
                        Loading Chatter sign-in settings…
                    </div>
                    <div
                        v-else-if='!enrollmentUrl'
                        class='form-hint text-danger'
                        role='alert'
                    >
                        The gateway needs the MeshRelay enrollment URL and MeshRelay handoff enabled.
                    </div>
                </div>
            </div>
        </section>

        <section
            v-else
            class='card chatter-card'
            aria-labelledby='account-title'
        >
            <div class='card-header account-heading'>
                <h3
                    id='account-title'
                    class='card-title'
                >
                    MeshRelay account
                </h3>
                <button
                    type='button'
                    class='btn btn-sm btn-outline-secondary'
                    @click='clearState'
                >
                    Sign out
                </button>
            </div>
            <div class='card-body py-2'>
                <dl class='account-summary mb-0'>
                    <div>
                        <dt>Agency</dt>
                        <dd>{{ agency }}</dd>
                    </div>
                    <div>
                        <dt>Username</dt>
                        <dd>{{ username }}</dd>
                    </div>
                    <div>
                        <dt>Callsign</dt>
                        <dd>{{ activeCallsign }}</dd>
                    </div>
                </dl>
            </div>
        </section>

        <section
            v-if='authenticated && channels.length > 0'
            class='card chatter-card'
            aria-labelledby='channels-title'
        >
            <div class='card-header'>
                <h3
                    id='channels-title'
                    class='card-title'
                >
                    Agency channels
                </h3>
                <span class='badge bg-secondary-lt text-secondary'>
                    {{ channels.length }}
                </span>
            </div>
            <div class='card-body'>
                <label
                    for='meshrelay-channel'
                    class='form-label'
                >Switch channel</label>
                <select
                    id='meshrelay-channel'
                    v-model='selectedChannel'
                    class='form-select'
                    :disabled='!authenticated || pendingChannel !== undefined || pttHeld || floorRequesting || floorGranted'
                    @change='switchChannel'
                >
                    <option
                        v-for='channel in channels'
                        :key='channel.id'
                        :value='String(channel.id)'
                    >
                        {{ channel.name }}
                    </option>
                </select>
                <div
                    v-if='pendingChannel !== undefined'
                    class='form-hint'
                    aria-live='polite'
                >
                    Waiting for MeshRelay to confirm the channel change…
                </div>
                <ul
                    class='list-group list-group-flush channel-list mt-3'
                    aria-label='MeshRelay agency channels'
                >
                    <li
                        v-for='channel in channels'
                        :key='channel.id'
                        class='list-group-item d-flex align-items-center justify-content-between gap-2 px-0'
                    >
                        <span>{{ channel.name }}</span>
                        <span
                            v-if='channel.id === currentChannel'
                            class='badge bg-primary-lt text-primary'
                        >
                            Joined
                        </span>
                    </li>
                </ul>
            </div>
        </section>

        <section
            v-if='authenticated'
            class='card chatter-card ptt-card'
            aria-labelledby='ptt-title'
        >
            <div class='card-header ptt-heading'>
                <h3
                    id='ptt-title'
                    class='card-title'
                >
                    Push to talk
                </h3>
                <span
                    class='badge'
                    :class='floorGranted ? "bg-danger-lt text-danger" : floorRequesting ? "bg-warning-lt text-warning" : "bg-secondary-lt text-secondary"'
                >
                    {{ floorGranted ? 'Transmitting' : floorRequesting ? 'Requesting floor' : 'Ready' }}
                </span>
            </div>
            <div class='card-body ptt-body'>
                <p class='text-muted small mb-0'>
                    Enable the microphone first. Hold the button to talk; release it to stop.
                </p>

                <button
                    v-if='!microphoneEnabled'
                    type='button'
                    class='btn btn-primary w-100'
                    :disabled='microphoneBusy'
                    @click='enableMicrophone'
                >
                    {{ microphoneBusy ? 'Starting microphone…' : 'Enable microphone' }}
                </button>

                <template v-else>
                    <div
                        v-if='microphones.length > 1'
                        class='microphone-picker'
                    >
                        <label
                            for='meshrelay-microphone'
                            class='form-label'
                        >Choose microphone</label>
                        <select
                            id='meshrelay-microphone'
                            v-model='selectedMicrophone'
                            class='form-select'
                            :disabled='microphoneBusy || pttHeld || floorRequesting || floorGranted'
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
                        class='d-flex align-items-center justify-content-between gap-2'
                    >
                        <span class='text-muted small'>Microphone enabled</span>
                        <button
                            type='button'
                            class='btn btn-sm btn-outline-secondary'
                            :disabled='microphoneBusy'
                            @click='enableMicrophone'
                        >
                            {{ microphoneBusy ? 'Starting…' : 'Resume audio' }}
                        </button>
                    </div>

                    <button
                        type='button'
                        class='btn btn-lg w-100 ptt-button'
                        :class='floorGranted ? "btn-danger" : floorRequesting ? "btn-warning" : "btn-primary"'
                        :disabled='!canPushToTalk'
                        :aria-pressed='floorGranted'
                        @pointerdown='startPtt'
                        @pointerup='releasePtt'
                        @pointercancel='releasePtt'
                        @lostpointercapture='releasePtt'
                        @keydown.space.prevent='startPtt'
                        @keyup.space.prevent='releasePtt'
                        @keydown.enter.prevent='startPtt'
                        @keyup.enter.prevent='releasePtt'
                        @blur='releasePtt'
                    >
                        {{ floorGranted ? 'Transmitting — release to stop' : floorRequesting ? 'Requesting floor…' : 'Hold to talk' }}
                    </button>

                    <div
                        class='voice-feedback small'
                        role='status'
                        aria-live='polite'
                    >
                        <div>
                            {{ floorStatus }}
                        </div>
                        <div class='text-muted mt-1'>{{ audioStatus }}</div>
                    </div>
                </template>

                <details class='background-guidance text-muted small'>
                    <summary>Background audio behavior</summary>
                    <p class='mb-0 mt-2'>
                        Chatter releases PTT when the tab is hidden or loses focus to prevent a stuck transmission. The microphone permission stays active while the session is connected, but a browser or device can suspend background capture or playback. Keep Chatter in the foreground for dependable PTT.
                    </p>
                </details>
            </div>
        </section>
    </section>
</template>

<style scoped>
.chatter-panel {
    box-sizing: border-box;
    display: grid;
    align-content: start;
    gap: 0.875rem;
    width: 100%;
    height: 100%;
    min-height: 0;
    max-height: calc(100vh - 6rem - var(--status-bar-height, 0px));
    max-height: calc(100dvh - 6rem - var(--status-bar-height, 0px));
    overflow-y: auto;
    overscroll-behavior-y: contain;
    -webkit-overflow-scrolling: touch;
    padding: 1rem;
}

.chatter-heading,
.account-heading,
.ptt-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
}

.chatter-heading h2,
.chatter-card .card-title {
    margin-bottom: 0;
}

.chatter-card {
    min-width: 0;
}

.chatter-card .card-body {
    min-width: 0;
}

.signin-form {
    display: grid;
    gap: 1rem;
}

.account-summary {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.75rem;
}

.account-summary dt {
    color: var(--tblr-secondary-color, #6c757d);
    font-size: 0.75rem;
    font-weight: 400;
}

.account-summary dd {
    margin: 0;
    overflow-wrap: anywhere;
    font-weight: 600;
}

.channel-list .list-group-item:first-child {
    padding-top: 0;
}

.channel-list .list-group-item:last-child {
    padding-bottom: 0;
}

.ptt-body {
    display: grid;
    gap: 1rem;
}

.ptt-button {
    min-height: 3.5rem;
    touch-action: none;
    user-select: none;
    font-weight: 600;
}

.background-guidance summary {
    cursor: pointer;
}

@media (max-width: 575.98px) {
    .chatter-panel {
        gap: 0.75rem;
        padding: 0.75rem;
    }

    .account-summary {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .account-summary div:last-child {
        grid-column: 1 / -1;
    }
}

@media (max-height: 640px) {
    .chatter-panel {
        gap: 0.625rem;
        padding-block: 0.75rem;
    }
}
</style>
