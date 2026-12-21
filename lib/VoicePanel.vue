<script setup lang='ts'>
import { computed, onBeforeUnmount, ref } from 'vue';
import { PttAudioEngine } from './ptt-audio.js';

type GatewayMessage = {
    type?: string;
    message?: string;
    voiceAvailable?: boolean;
    channels?: ChannelOption[];
    currentChannel?: number;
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
const password = ref('');
const passwordVisible = ref(false);
const passwordInputType = computed(() => passwordVisible.value ? 'text' : 'password');
const busy = ref(false);
const authenticated = ref(false);
const channels = ref<ChannelOption[]>([]);
const currentChannel = ref<number>();
const selectedChannel = ref('');
const pendingChannel = ref<number>();
const status = ref('Enter your regular MeshRelay phone-account credentials.');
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
        channels.value = [];
        currentChannel.value = undefined;
        selectedChannel.value = '';
        pendingChannel.value = undefined;
        status.value = reply.message || 'MeshRelay sign-in failed.';
    } else {
        status.value = reply.message || 'Chatter could not complete that request.';
    }
}

function signIn(): void {
    if (!canSignIn.value) return;
    const enteredAgency = agency.value;
    const enteredUsername = username.value;
    const enteredCallsign = callsign.value.trim() || enteredUsername.trim();
    const transientCredentials = { password: password.value };
    if (!enteredAgency.trim() || !enteredUsername.trim() || !transientCredentials.password) {
        status.value = 'Enter your MeshRelay agency, username, and password.';
        return;
    }

    password.value = '';
    passwordVisible.value = false;
    busy.value = true;
    authenticated.value = false;
    status.value = 'Checking your MeshRelay account…';

    try {
        socket = new WebSocket(gatewayUrl());
        socket.binaryType = 'arraybuffer';
    } catch {
        transientCredentials.password = '';
        busy.value = false;
        status.value = 'Could not open the Chatter sign-in connection.';
        return;
    }

    socket.addEventListener('open', () => {
        const currentSocket = socket;
        if (!currentSocket || currentSocket.readyState !== WebSocket.OPEN) {
            transientCredentials.password = '';
            busy.value = false;
            status.value = 'Chatter sign-in connection closed before login.';
            return;
        }
        currentSocket.send(JSON.stringify({
            type: 'login',
            agency: enteredAgency,
            username: enteredUsername,
            callsign: enteredCallsign,
            password: transientCredentials.password
        }));
        transientCredentials.password = '';
    }, { once: true });

    socket.addEventListener('message', handleGatewayMessage);
    socket.addEventListener('error', () => {
        transientCredentials.password = '';
        if (!authenticated.value) {
            busy.value = false;
            status.value = 'Chatter sign-in transport is unavailable. Check the gateway and HTTPS proxy.';
        }
    });
    socket.addEventListener('close', () => {
        transientCredentials.password = '';
        busy.value = false;
        audioEngine?.close();
        audioEngine = undefined;
        microphoneEnabled.value = false;
        microphones.value = [];
        setFloorInactive();
        if (!authenticated.value && status.value === 'Checking your MeshRelay account…') {
            status.value = 'Chatter closed the sign-in connection before returning a result.';
        } else if (authenticated.value) {
            authenticated.value = false;
            channels.value = [];
            currentChannel.value = undefined;
            selectedChannel.value = '';
            pendingChannel.value = undefined;
            activeCallsign.value = '';
            status.value = 'Chatter session closed. Sign in again to reconnect.';
        }
    });
}

function clearState(): void {
    password.value = '';
    passwordVisible.value = false;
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
    setFloorInactive();
    socket?.close();
    socket = undefined;
    status.value = 'Signed out. Enter your regular MeshRelay phone-account credentials.';
    audioStatus.value = 'Enable the microphone to hear and transmit voice.';
    floorStatus.value = 'Hold the button to request the MeshRelay floor.';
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
    password.value = '';
    passwordVisible.value = false;
    audioEngine?.close();
    socket?.close();
});
</script>

<template>
    <section
        class='cloudtak-voice-panel'
        aria-labelledby='voice-title'
    >
        <h2 id='voice-title'>
            Chatter
        </h2>

        <p>
            Sign in with a regular MeshRelay phone account. These credentials are separate from your CloudTAK sign-in.
        </p>
        <p class='account-note'>
            Use a locally managed MeshRelay account with its own password. Chatter does not sign in through Authentik, TAK Portal, or directory sync.
        </p>

        <form
            class='signin-form'
            @submit.prevent='signIn'
        >
            <label for='meshrelay-agency'>Agency</label>
            <input
                id='meshrelay-agency'
                v-model='agency'
                type='text'
                autocomplete='organization'
                placeholder='MeshRelay agency'
                :disabled='busy || authenticated'
                required
            >

            <label for='meshrelay-username'>Username</label>
            <input
                id='meshrelay-username'
                v-model='username'
                type='text'
                autocomplete='username'
                placeholder='MeshRelay username'
                :disabled='busy || authenticated'
                required
            >

            <label for='meshrelay-callsign'>Callsign <span class='optional'>(optional)</span></label>
            <input
                id='meshrelay-callsign'
                v-model='callsign'
                type='text'
                autocomplete='nickname'
                placeholder='Defaults to your username'
                :disabled='busy || authenticated'
                maxlength='64'
            >
            <span class='field-note'>MeshRelay checks that the callsign belongs to your account. Other users will see this callsign.</span>

            <label for='meshrelay-password'>Password</label>
            <div class='password-control'>
                <input
                    id='meshrelay-password'
                    v-model='password'
                    :type='passwordInputType'
                    autocomplete='current-password'
                    placeholder='MeshRelay password'
                    :disabled='busy || authenticated'
                    required
                >
                <button
                    type='button'
                    class='password-toggle'
                    :aria-pressed='passwordVisible'
                    :aria-label='passwordVisible ? "Hide password" : "Show password"'
                    :disabled='busy || authenticated'
                    @click='passwordVisible = !passwordVisible'
                >
                    {{ passwordVisible ? 'Hide' : 'Show' }}
                </button>
            </div>

            <button
                v-if='!authenticated'
                type='submit'
                class='cloudtak-voice-button'
                :disabled='busy'
            >
                {{ busy ? 'Signing in…' : 'Sign in to MeshRelay' }}
            </button>
            <button
                v-else
                type='button'
                class='cloudtak-voice-button'
                @click='clearState'
            >
                Sign out
            </button>
        </form>

        <section
            v-if='channels.length > 0'
            class='channel-control'
        >
            <label for='meshrelay-channel'>Switch agency channel</label>
            <select
                id='meshrelay-channel'
                v-model='selectedChannel'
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
            <span
                v-if='pendingChannel !== undefined'
                aria-live='polite'
            >
                Waiting for MeshRelay to confirm the channel change…
            </span>
        </section>

        <section
            v-if='channels.length > 0'
            class='channel-roster'
            aria-label='MeshRelay agency channels'
        >
            <strong>Agency channels</strong>
            <ul>
                <li
                    v-for='channel in channels'
                    :key='channel.id'
                >
                    {{ channel.name }} <span v-if='channel.id === currentChannel'>(joined)</span>
                </li>
            </ul>
        </section>

        <section
            v-if='authenticated'
            class='voice-controls'
            aria-label='Voice controls'
        >
            <h3>Push-to-talk</h3>
            <p>Choose Enable microphone to open the browser permission prompt. Voice playback uses the browser audio output; no separate speaker permission is required.</p>
            <button
                type='button'
                class='cloudtak-voice-button'
                :disabled='microphoneBusy'
                @click='enableMicrophone'
            >
                {{ microphoneBusy ? 'Starting microphone…' : microphoneEnabled ? 'Microphone enabled · Resume audio' : 'Enable microphone' }}
            </button>
            <label
                v-if='microphones.length > 1'
                for='meshrelay-microphone'
            >
                Microphone
            </label>
            <select
                v-if='microphones.length > 1'
                id='meshrelay-microphone'
                v-model='selectedMicrophone'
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
            <button
                type='button'
                class='ptt-button'
                :class='{ "is-held": pttHeld && floorGranted }'
                :disabled='!canPushToTalk'
                :aria-pressed='pttHeld && floorGranted'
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
            <p
                class='floor-status'
                aria-live='polite'
            >
                {{ floorStatus }}
            </p>
            <p
                class='audio-status'
                aria-live='polite'
            >
                {{ audioStatus }}
            </p>
            <p class='background-note'>
                Chatter releases PTT when the tab is hidden or loses focus to prevent a stuck transmission. A web page cannot guarantee live microphone audio while backgrounded or the screen is locked; browser and device power rules vary. Keep Chatter in the foreground for dependable PTT.
            </p>
        </section>

        <aside
            class='signin-status'
            role='status'
            aria-live='polite'
        >
            <strong>Account sign-in</strong>
            <span>{{ status }}</span>
        </aside>
    </section>
</template>

<style scoped>
.cloudtak-voice-panel {
    display: grid;
    gap: 0.9rem;
    padding: 1rem;
}

.cloudtak-voice-panel h2,
.voice-controls h3 {
    margin: 0;
    font-size: 1.125rem;
}

.signin-form,
.voice-controls,
.channel-control {
    display: grid;
    gap: 0.65rem;
    max-width: 32rem;
}

.signin-form label,
.voice-controls label,
.channel-control label {
    font-weight: 600;
}

.account-note,
.field-note,
.background-note {
    margin: 0;
    color: var(--bs-secondary-color, #6c757d);
}

.field-note {
    margin-top: -0.4rem;
    font-size: 0.9rem;
}

.optional {
    color: var(--bs-secondary-color, #6c757d);
    font-size: 0.9rem;
    font-weight: 400;
}

.signin-form input,
.channel-control select,
.voice-controls select,
.cloudtak-voice-button,
.ptt-button {
    min-height: 2.75rem;
    padding: 0.65rem 0.8rem;
    border: 1px solid var(--bs-border-color, #adb5bd);
    border-radius: 0.45rem;
    font: inherit;
}

.password-control {
    display: flex;
    gap: 0.5rem;
}

.password-control input {
    flex: 1;
    min-width: 0;
}

.password-toggle {
    min-width: 4.5rem;
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--bs-border-color, #adb5bd);
    border-radius: 0.45rem;
    color: var(--bs-body-color, #212529);
    background: var(--bs-body-bg, #fff);
    font: inherit;
    cursor: pointer;
}

.password-toggle:disabled,
.signin-form input:disabled,
.channel-control select:disabled,
.voice-controls select:disabled,
.cloudtak-voice-button:disabled,
.ptt-button:disabled {
    cursor: not-allowed;
    opacity: 0.65;
}

.cloudtak-voice-button {
    width: fit-content;
    color: var(--bs-btn-color, #fff);
    background: var(--bs-primary, #0d6efd);
    cursor: pointer;
}

.cloudtak-voice-button:hover,
.cloudtak-voice-button:focus-visible {
    filter: brightness(0.92);
}

.ptt-button {
    min-height: 4rem;
    width: min(100%, 22rem);
    color: #fff;
    background: #235d9f;
    font-weight: 700;
    touch-action: none;
    user-select: none;
    cursor: pointer;
}

.ptt-button.is-held {
    background: #9b2c27;
}

.ptt-button:focus-visible {
    outline: 3px solid var(--bs-info, #0dcaf0);
    outline-offset: 2px;
}

.floor-status,
.audio-status {
    margin: 0;
}

.background-note {
    max-width: 48rem;
    font-size: 0.9rem;
}

.signin-status {
    display: grid;
    gap: 0.25rem;
    padding: 0.75rem;
    color: var(--bs-secondary-color, #6c757d);
    border-inline-start: 3px solid var(--bs-info, #0dcaf0);
}

.signin-status strong {
    color: var(--bs-body-color, inherit);
}

.channel-roster {
    display: grid;
    gap: 0.35rem;
}

.channel-roster ul {
    margin: 0;
    padding-inline-start: 1.25rem;
}
</style>
