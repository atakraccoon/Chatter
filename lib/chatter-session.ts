import { computed, ref } from 'vue';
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

export type PttDockPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type PttMode = 'hold' | 'toggle';

const PTT_DOCK_STORAGE_KEY = 'cloudtak-chatter-ptt-dock-position';
const LEGACY_PTT_DOCK_STORAGE_KEY = 'cloudtak-chatter-ptt-dock-side';
const PTT_MODE_STORAGE_KEY = 'cloudtak-chatter-ptt-mode';
const PTT_KEY_CODE_STORAGE_KEY = 'cloudtak-chatter-ptt-key-code';

function isPttDockPosition(value: string | null): value is PttDockPosition {
    return value === 'top-left' || value === 'top-right' || value === 'bottom-left' || value === 'bottom-right';
}

function initialPttDockPosition(): PttDockPosition {
    try {
        const savedPosition = window.localStorage.getItem(PTT_DOCK_STORAGE_KEY);
        if (isPttDockPosition(savedPosition)) return savedPosition;
        return window.localStorage.getItem(LEGACY_PTT_DOCK_STORAGE_KEY) === 'right' ? 'top-right' : 'top-left';
    } catch {
        return 'top-left';
    }
}

function initialPttMode(): PttMode {
    try {
        return window.localStorage.getItem(PTT_MODE_STORAGE_KEY) === 'toggle' ? 'toggle' : 'hold';
    } catch {
        return 'hold';
    }
}

function initialPttKeyCode(): string {
    try {
        return window.localStorage.getItem(PTT_KEY_CODE_STORAGE_KEY) || 'Space';
    } catch {
        return 'Space';
    }
}

export const agency = ref('');
export const username = ref('');
export const callsign = ref('');
export const activeCallsign = ref('');
export const pttDockPosition = ref<PttDockPosition>(initialPttDockPosition());
export const pttMode = ref<PttMode>(initialPttMode());
export const pttKeyCode = ref(initialPttKeyCode());
export const busy = ref(false);
export const configLoaded = ref(false);
export const deviceAvailable = ref(false);
export const enrollmentUrl = ref('');
export const authenticated = ref(false);
export const channels = ref<ChannelOption[]>([]);
export const currentChannel = ref<number>();
export const selectedChannel = ref('');
export const pendingChannel = ref<number>();
export const status = ref('Sign in through your organization to connect your MeshRelay account.');
export const microphoneBusy = ref(false);
export const microphoneEnabled = ref(false);
export const microphones = ref<MediaDeviceInfo[]>([]);
export const selectedMicrophone = ref('');
export const audioStatus = ref('Enable the microphone to hear and transmit voice.');
export const floorStatus = ref('Hold the button to request the MeshRelay floor.');
export const pttHeld = ref(false);
export const floorRequesting = ref(false);
export const floorGranted = ref(false);
export const floorHolder = ref('');
export const receivingAudio = ref(false);
export const pageVisible = ref(!document.hidden);
let receiveActivityTimer: number | undefined;
let socket: WebSocket | undefined;
let audioEngine: PttAudioEngine | undefined;
let pttGeneration = 0;
let reconnectingForCallsignChange = false;
let channelToRestoreAfterCallsignChange: number | undefined;
let callsignSentForConnection = '';
export const canPushToTalk = computed(() => authenticated.value
    && microphoneEnabled.value
    && currentChannel.value !== undefined
    && pendingChannel.value === undefined
    && pageVisible.value
    && socket?.readyState === WebSocket.OPEN);

export const canSignIn = computed(() => !busy.value && !authenticated.value);
let enrollmentChannel: BroadcastChannel | undefined;
let enrollmentPopup: Window | null = null;
let enrollmentPopupTimer: number | undefined;

export function setPttDockPosition(position: PttDockPosition): void {
    pttDockPosition.value = position;
    try {
        window.localStorage.setItem(PTT_DOCK_STORAGE_KEY, position);
    } catch {
        status.value = 'The PTT position could not be saved in this browser.';
    }
}

export function setPttMode(mode: PttMode): void {
    if (pttMode.value !== mode && (pttHeld.value || floorRequesting.value || floorGranted.value)) {
        releasePtt();
    }
    pttMode.value = mode;
    try {
        window.localStorage.setItem(PTT_MODE_STORAGE_KEY, mode);
    } catch {
        status.value = 'The PTT mode could not be saved in this browser.';
    }
}

export function setPttKeyCode(code: string): void {
    if (!code) return;
    if (pttKeyCode.value !== code && (pttHeld.value || floorRequesting.value || floorGranted.value)) {
        releasePtt();
    }
    pttKeyCode.value = code;
    try {
        window.localStorage.setItem(PTT_KEY_CODE_STORAGE_KEY, code);
    } catch {
        status.value = 'The PTT keyboard key could not be saved in this browser.';
    }
}

export function togglePtt(): void {
    if (pttHeld.value || floorRequesting.value || floorGranted.value) {
        releasePtt();
        return;
    }
    void startPtt();
}

function clearReceiveActivity(): void {
    if (receiveActivityTimer !== undefined) {
        window.clearTimeout(receiveActivityTimer);
        receiveActivityTimer = undefined;
    }
    receivingAudio.value = false;
}

function noteReceiveActivity(): void {
    if (floorGranted.value) return;
    receivingAudio.value = true;
    if (receiveActivityTimer !== undefined) window.clearTimeout(receiveActivityTimer);
    receiveActivityTimer = window.setTimeout(() => {
        receiveActivityTimer = undefined;
        receivingAudio.value = false;
    }, 700);
}

export function syncCallsignFromCloudTAK(value: string | undefined): void {
    if (typeof value !== 'string') return;
    const nextCallsign = value.trim();
    if (callsign.value === nextCallsign && activeCallsign.value === nextCallsign) return;
    callsign.value = nextCallsign;
    if (nextCallsign.length > 64) {
        status.value = 'Your CloudTAK callsign is longer than MeshRelay allows. Shorten it in CloudTAK Settings.';
        return;
    }
    if (!authenticated.value || !deviceAvailable.value || activeCallsign.value === nextCallsign) return;
    if (reconnectingForCallsignChange || socket?.readyState !== WebSocket.OPEN) return;

    reconnectingForCallsignChange = true;
    channelToRestoreAfterCallsignChange = currentChannel.value;
    releasePtt();
    busy.value = true;
    authenticated.value = false;
    status.value = `Updating MeshRelay callsign to ${nextCallsign}…`;
    socket.close(1000, 'CloudTAK callsign changed');
}

function gatewayUrl(): string {
    const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${scheme}//${window.location.host}/chatter/ws`;
}

function setFloorInactive(message?: string): void {
    clearReceiveActivity();
    pttGeneration += 1;
    pttHeld.value = false;
    floorRequesting.value = false;
    floorGranted.value = false;
    audioEngine?.setCaptureEnabled(false);
    audioEngine?.setPlaybackMuted(false);
    if (message) floorStatus.value = message;
}

export function releasePtt(): void {
    const shouldRelease = pttHeld.value || floorRequesting.value || floorGranted.value;
    setFloorInactive('Push-to-talk is released.');
    if (shouldRelease && socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'ptt-up' }));
    }
}

export async function startPtt(event?: PointerEvent | KeyboardEvent): Promise<void> {
    if (event instanceof KeyboardEvent && event.repeat) return;
    if (event instanceof PointerEvent) {
        if (event.button !== 0) return;
        const button = event.currentTarget;
        if (button instanceof HTMLButtonElement && !button.hasPointerCapture(event.pointerId)) {
            button.setPointerCapture(event.pointerId);
        }
    }
    if (!canPushToTalk.value || !audioEngine || pttHeld.value || floorRequesting.value || floorGranted.value) return;
    clearReceiveActivity();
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

export function switchChannel(): void {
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
        onAudioActivity() {
            noteReceiveActivity();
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

export async function enableMicrophone(): Promise<void> {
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

export async function changeMicrophone(): Promise<void> {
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
        clearReceiveActivity();
        floorRequesting.value = false;
        floorGranted.value = true;
        floorHolder.value = activeCallsign.value;
        audioEngine?.setPlaybackMuted(true);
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
        if (callsignSentForConnection !== callsign.value.trim()) {
            syncCallsignFromCloudTAK(callsign.value);
            return;
        }
        status.value = `MeshRelay account authenticated as ${activeCallsign.value}.`;
    } else if (reply.type === 'channels') {
        if (reconnectingForCallsignChange && channelToRestoreAfterCallsignChange === undefined
            && typeof reply.currentChannel === 'number') {
            channelToRestoreAfterCallsignChange = reply.currentChannel;
        }
        if (reply.channels) channels.value = reply.channels;
        if (typeof reply.currentChannel === 'number') currentChannel.value = reply.currentChannel;
        pendingChannel.value = undefined;
        selectedChannel.value = currentChannel.value === undefined ? '' : String(currentChannel.value);
        const joinedChannel = channels.value.find((channel) => channel.id === currentChannel.value);
        const restoreChannel = channelToRestoreAfterCallsignChange;
        channelToRestoreAfterCallsignChange = undefined;
        if (restoreChannel !== undefined && restoreChannel !== currentChannel.value
            && channels.value.some((channel) => channel.id === restoreChannel)) {
            selectedChannel.value = String(restoreChannel);
            switchChannel();
            return;
        }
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
        status.value = reply.message || 'MeshRelay rejected the CloudTAK callsign. Correct it in CloudTAK Settings.';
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

export function signInWithOrganization(): void {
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

export function connectToMeshRelay(): void {
    if (!deviceAvailable.value || busy.value || authenticated.value) return;
    if (callsign.value.trim().length > 64) {
        status.value = 'Your CloudTAK callsign is longer than MeshRelay allows. Shorten it in CloudTAK Settings.';
        return;
    }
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
        callsignSentForConnection = callsign.value.trim();
        currentSocket.send(JSON.stringify({ type: 'connect', callsign: callsignSentForConnection }));
    }, { once: true });
    socket.addEventListener('message', handleGatewayMessage);
    socket.addEventListener('error', () => {
        if (!authenticated.value) {
            busy.value = false;
            status.value = 'Chatter sign-in transport is unavailable. Check the gateway and HTTPS proxy.';
        }
    });
    socket.addEventListener('close', () => {
        if (reconnectingForCallsignChange) {
            reconnectingForCallsignChange = false;
            setFloorInactive();
            floorHolder.value = '';
            channels.value = [];
            currentChannel.value = undefined;
            selectedChannel.value = '';
            pendingChannel.value = undefined;
            busy.value = false;
            window.setTimeout(() => {
                if (deviceAvailable.value && !authenticated.value) connectToMeshRelay();
            }, 0);
            return;
        }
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

export function clearState(): void {
    reconnectingForCallsignChange = false;
    channelToRestoreAfterCallsignChange = undefined;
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
        clearReceiveActivity();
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

let listenersRegistered = false;
let configInitialized = false;

export function initializeChatterSession(): void {
    pageVisible.value = !document.hidden;
    if (!listenersRegistered) {
        document.addEventListener('visibilitychange', onVisibilityChange);
        window.addEventListener('blur', onWindowBlur);
        navigator.mediaDevices?.addEventListener?.('devicechange', refreshMicrophones);
        listenersRegistered = true;
    }
    if (!configInitialized) {
        configInitialized = true;
        void loadGatewayConfig();
    }
}

export function shutdownChatterSession(): void {
    reconnectingForCallsignChange = false;
    channelToRestoreAfterCallsignChange = undefined;
    if (listenersRegistered) {
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('blur', onWindowBlur);
        navigator.mediaDevices?.removeEventListener?.('devicechange', refreshMicrophones);
        listenersRegistered = false;
    }
    configInitialized = false;
    finishEnrollmentWait();
    releasePtt();
    audioEngine?.close();
    audioEngine = undefined;
    microphoneEnabled.value = false;
    socket?.close();
    socket = undefined;
}
