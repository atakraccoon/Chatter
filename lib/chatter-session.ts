import { computed, ref } from 'vue';
import { PttAudioEngine } from './ptt-audio.js';
import type { OpusPlaybackFactory } from './ptt-audio.js';
import { GuestAudioEngine } from './guest-audio.js';
import {
    cloudTAKOrigin,
    isMobileApp,
    openMobileBrowser,
    readCloudTAKToken,
    readMobileDevice,
    saveMobileDevice,
    watchMobileApp
} from './chatter-host.js';

type GatewayMessage = {
    type?: string;
    message?: string;
    cloudTakSessionError?: boolean;
    voiceAvailable?: boolean;
    channels?: ChannelOption[];
    currentChannel?: number;
    agency?: string;
    username?: string;
    credential?: string;
    attemptId?: string;
    channel?: number;
    callsign?: string;
    position?: number;
    reason?: number;
    holder?: string;
    preemptedBy?: string;
    eventId?: string;
    nativeSessionId?: string;
    guest?: boolean;
};

type ChannelOption = {
    id: number;
    name: string;
};

export type GuestEventOption = { id: string; label: string };
export type CallsignMode = 'cloudtak' | 'user';
export type ChatterAdminSettings = {
    meshRelayHost: string;
    meshRelayPort: number;
    meshRelayServerFingerprint: string;
    meshRelayEnrollUrl: string;
    callsignMode: CallsignMode;
    callsignPrompt: string;
    methods: { native: boolean; oidc: boolean; guest: boolean };
    guestEvents: Array<{ id?: string; label: string; url: string }>;
};

export type PttDockPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type PttMode = 'hold' | 'toggle';

const PTT_DOCK_STORAGE_KEY = 'cloudtak-chatter-ptt-dock-position';
const LEGACY_PTT_DOCK_STORAGE_KEY = 'cloudtak-chatter-ptt-dock-side';
const PTT_MODE_STORAGE_KEY = 'cloudtak-chatter-ptt-mode';
const PTT_KEY_CODE_STORAGE_KEY = 'cloudtak-chatter-ptt-key-code';
const ENROLLMENT_SESSION_STORAGE_KEY = 'cloudtak-chatter-enrollment-attempt';
const USER_CALLSIGN_STORAGE_KEY = 'cloudtak-chatter-user-callsign';

type SessionResumeIntent = { type: 'connect' } | { type: 'guest-connect'; eventId: string };
type DeviceSignIn = { agency?: string; username?: string; deviceAvailable?: boolean; sessionId?: string; deviceToken?: string };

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

function initialUserCallsign(): string {
    try {
        return window.localStorage.getItem(USER_CALLSIGN_STORAGE_KEY) || '';
    } catch {
        return '';
    }
}

function hasControlCharacters(value: string): boolean {
    for (const character of value) {
        const codePoint = character.codePointAt(0);
        if (codePoint !== undefined && (codePoint <= 0x1f || codePoint === 0x7f)) return true;
    }
    return false;
}

export const agency = ref('');
export const username = ref('');
export const callsign = ref('');
export const userCallsign = ref(initialUserCallsign());
export const callsignMode = ref<CallsignMode>('cloudtak');
export const callsignPrompt = ref('Callsign');
export const activeCallsign = ref('');
export const pttDockPosition = ref<PttDockPosition>(initialPttDockPosition());
export const pttMode = ref<PttMode>(initialPttMode());
export const pttKeyCode = ref(initialPttKeyCode());
export const busy = ref(false);
export const configLoaded = ref(false);
export const deviceAvailable = ref(false);
export const enrollmentUrl = ref('');
export const manualEnrollmentAvailable = ref(false);
export const signInMethods = ref({ native: false, oidc: false, guest: false });
export const guestEvents = ref<GuestEventOption[]>([]);
export const systemAdmin = ref(false);
export const adminSettings = ref<ChatterAdminSettings>({
    meshRelayHost: '',
    meshRelayPort: 5000,
    meshRelayServerFingerprint: '',
    meshRelayEnrollUrl: '',
    callsignMode: 'cloudtak',
    callsignPrompt: 'Callsign',
    methods: { native: true, oidc: true, guest: false },
    guestEvents: []
});
export const adminSettingsBusy = ref(false);
export const adminSettingsStatus = ref('');
export const selectedGuestEventId = ref('');
export const guestMode = ref(false);
export const authenticated = ref(false);
export const channels = ref<ChannelOption[]>([]);
export const currentChannel = ref<number>();
export const selectedChannel = ref('');
export const pendingChannel = ref<number>();
export const status = ref('Sign in to connect to MeshRelay.');
export const microphoneBusy = ref(false);
export const microphoneEnabled = ref(false);
export const voiceConnectionLabel = computed(() => authenticated.value ? 'Voice connected' : 'Voice disconnected');
export const microphoneStateLabel = computed(() => {
    if (microphoneBusy.value) return 'Microphone changing';
    return microphoneEnabled.value ? 'Microphone on' : 'Microphone off';
});
export const microphoneStateDetail = computed(() => {
    if (microphoneBusy.value) return 'Chatter is starting or changing microphone access.';
    if (!microphoneEnabled.value) return 'Chatter is not using the microphone.';
    if (!authenticated.value) return 'Chatter is disconnected, but its microphone is still on.';
    return 'The microphone is on. Voice is sent when you transmit.';
});
export const microphones = ref<MediaDeviceInfo[]>([]);
export const selectedMicrophone = ref('');
export const audioOutputs = ref<MediaDeviceInfo[]>([]);
export const selectedAudioOutput = ref('');
export const audioOutputBusy = ref(false);
export const audioOutputSelectionSupported = ref(false);
export const audioOutputStatus = ref('Audio uses the system default output.');
export const audioOutputPickerAvailable = computed(() => typeof (navigator.mediaDevices as MediaDevices & {
    selectAudioOutput?: () => Promise<MediaDeviceInfo>;
} | undefined)?.selectAudioOutput === 'function');
export const audioStatus = ref('Enable the microphone to hear and transmit voice.');
export const floorStatus = ref('Hold the button to request the MeshRelay floor.');
export const pttHeld = ref(false);
export const floorRequesting = ref(false);
export const floorGranted = ref(false);
export const floorHolder = ref('');
export const receivingAudio = ref(false);
export const pageVisible = ref(!document.hidden);
export const mobileApp = isMobileApp();
export const mobileEnrollmentWaiting = ref(false);
let receiveActivityTimer: number | undefined;
let socket: WebSocket | undefined;
let audioEngine: PttAudioEngine | undefined;
let guestAudioEngine: GuestAudioEngine | undefined;
let nativeSessionId: string | undefined;
let pttGeneration = 0;
let reconnectingForCallsignChange = false;
let channelToRestoreAfterCallsignChange: number | undefined;
let callsignSentForConnection = '';
const sessionResumeIntent = ref<SessionResumeIntent>();
export const guestSessionActive = computed(() => guestMode.value || sessionResumeIntent.value?.type === 'guest-connect');
export const canSignOut = computed(() => authenticated.value || deviceAvailable.value
    || microphoneEnabled.value || Boolean(sessionResumeIntent.value));
let sessionResumeTimer: number | undefined;
let sessionResumeAttempt = 0;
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
let enrollmentAttemptId: string | undefined;
let mobileEnrollmentAttempt: string | undefined;
let cloudTakIdentity = '';
let cloudTakIdentityInitialized = false;
let configLoadGeneration = 0;
let identityGeneration = 0;
let mobileAppActive = true;
let stopMobileWatch: (() => void) | undefined;
let mobileWatchGeneration = 0;
let opusPlaybackFactory: OpusPlaybackFactory | undefined;
let mobileGatewayOrigin: string | undefined;
let mobileDeviceOwner = '';
let runtimeGatewayCheck = false;

export function requireRuntimeGatewayProtocol(): void {
    runtimeGatewayCheck = true;
}

export function setOpusPlaybackFactory(factory: OpusPlaybackFactory): void {
    opusPlaybackFactory = factory;
}

async function authenticatedGatewayFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const token = await readCloudTAKToken();
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${token}`);
    if (!mobileApp) return fetch(path, { ...init, headers, credentials: 'same-origin' });

    const origin = await cloudTAKOrigin();
    mobileGatewayOrigin = origin;
    if (path === '/chatter/config') {
        const device = await readMobileDevice(origin, mobileDeviceOwner || cloudTakIdentity);
        if (device) headers.set('X-Chatter-Device', device);
    }
    return fetch(new URL(path.replace('/chatter/', '/chatter/mobile/'), origin), {
        ...init,
        headers,
        credentials: 'omit',
        redirect: 'error'
    }).catch(() => {
        throw new Error('CloudTAK Mobile could not reach the Chatter gateway. Check HTTPS and upgrade the gateway for runtime Chatter.');
    });
}

async function saveAppDevice(token?: string): Promise<void> {
    const usernameAtStart = mobileDeviceOwner || cloudTakIdentity;
    const origin = mobileGatewayOrigin || await cloudTAKOrigin();
    await saveMobileDevice(origin, usernameAtStart, token);
}

function forgetSavedDevice(): void {
    if (mobileApp) {
        void saveAppDevice().catch(() => {
            status.value = 'Could not remove the saved MeshRelay device from this app.';
        });
    } else {
        void authenticatedGatewayFetch('/chatter/device/logout', { method: 'POST' }).catch(() => {});
    }
}

async function gatewayErrorMessage(response: Response, fallback: string): Promise<string> {
    const contentType = response.headers.get('content-type') || '';
    const responseBody = await response.text().catch(() => '');
    try {
        const result = JSON.parse(responseBody) as { message?: string };
        if (typeof result.message === 'string') return result.message;
    } catch {
        // A missing or non-JSON gateway response needs deployment guidance below.
    }
    if (contentType.includes('text/html') || /^\s*<!doctype html|^\s*<html/iu.test(responseBody)) {
        return `The request reached a web server, not the Chatter gateway (HTTP ${response.status}). Confirm the gateway is running and that CloudTAK routes /chatter and /chatter/* to it.`;
    }
    return fallback;
}

function resetVoiceSessionForIdentityChange(): void {
    const popup = enrollmentPopup;
    finishEnrollmentWait();
    popup?.close();
    reconnectingForCallsignChange = false;
    sessionResumeIntent.value = undefined;
    sessionResumeAttempt = 0;
    if (sessionResumeTimer !== undefined) window.clearTimeout(sessionResumeTimer);
    sessionResumeTimer = undefined;
    channelToRestoreAfterCallsignChange = undefined;
    releasePtt();
    audioEngine?.close();
    guestAudioEngine?.close();
    audioEngine = undefined;
    guestAudioEngine = undefined;
    microphoneEnabled.value = false;
    microphones.value = [];
    selectedMicrophone.value = '';
    resetAudioOutput();
    channels.value = [];
    currentChannel.value = undefined;
    selectedChannel.value = '';
    pendingChannel.value = undefined;
    activeCallsign.value = '';
    agency.value = '';
    username.value = '';
    authenticated.value = false;
    busy.value = false;
    setFloorInactive();
    const activeSocket = socket;
    socket = undefined;
    activeSocket?.close(1000, 'CloudTAK identity changed');
}

export function syncCloudTAKIdentity(value: string | null | undefined): void {
    const nextIdentity = typeof value === 'string' ? value : '';
    if (!cloudTakIdentityInitialized) {
        cloudTakIdentityInitialized = true;
        cloudTakIdentity = nextIdentity;
        if (nextIdentity && configInitialized) void loadGatewayConfig();
        return;
    }
    if (nextIdentity === cloudTakIdentity) return;

    cloudTakIdentity = nextIdentity;
    mobileDeviceOwner = '';
    identityGeneration += 1;
    configLoadGeneration += 1;
    configLoaded.value = false;
    deviceAvailable.value = false;
    enrollmentUrl.value = '';
    manualEnrollmentAvailable.value = false;
    signInMethods.value = { native: false, oidc: false, guest: false };
    guestEvents.value = [];
    systemAdmin.value = false;
    guestMode.value = false;
    nativeSessionId = undefined;
    resetVoiceSessionForIdentityChange();
    if (!nextIdentity) {
        status.value = 'CloudTAK signed out. Chatter is disconnected; your saved MeshRelay device stays with your CloudTAK account.';
        return;
    }
    status.value = 'CloudTAK account changed. Loading this account’s Chatter device…';
    if (configInitialized) void loadGatewayConfig();
}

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
    const callsignChanged = callsign.value !== nextCallsign;
    callsign.value = nextCallsign;
    if (callsignMode.value !== 'cloudtak') return;
    if (!callsignChanged && (guestMode.value || activeCallsign.value === nextCallsign)) return;
    if (nextCallsign.length > 64) {
        status.value = 'Your CloudTAK callsign is longer than MeshRelay allows. Shorten it in CloudTAK Settings.';
        return;
    }
    if (guestMode.value) return;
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

function configuredCallsign(): string {
    return (callsignMode.value === 'cloudtak' ? callsign.value : userCallsign.value).trim();
}

function validateClientCallsign(value: string): boolean {
    return value.length >= 1 && value.length <= 64 && !hasControlCharacters(value);
}

export function persistUserCallsign(): void {
    userCallsign.value = userCallsign.value.trim();
    if (!validateClientCallsign(userCallsign.value)) {
        status.value = `Enter a ${callsignPrompt.value.toLowerCase()} of 1 to 64 characters.`;
        if (authenticated.value) userCallsign.value = activeCallsign.value;
        return;
    }
    try {
        if (userCallsign.value) window.localStorage.setItem(USER_CALLSIGN_STORAGE_KEY, userCallsign.value);
        else window.localStorage.removeItem(USER_CALLSIGN_STORAGE_KEY);
    } catch {
        status.value = 'The Chatter callsign could not be saved in this browser.';
        return;
    }
    if (callsignMode.value !== 'user' || !authenticated.value || activeCallsign.value === userCallsign.value
        || socket?.readyState !== WebSocket.OPEN) return;
    if (!guestMode.value && !deviceAvailable.value) {
        status.value = 'This MeshRelay account cannot be reconnected automatically. Sign out and sign in again to apply the new callsign.';
        return;
    }
    reconnectingForCallsignChange = true;
    channelToRestoreAfterCallsignChange = currentChannel.value;
    releasePtt();
    busy.value = true;
    authenticated.value = false;
    status.value = `Updating MeshRelay callsign to ${userCallsign.value}…`;
    socket.close(1000, 'User callsign changed');
}

function gatewayUrl(origin: string): URL {
    const url = new URL(mobileApp ? '/chatter/mobile/ws' : '/chatter/ws', origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return url;
}

function setFloorInactive(message?: string): void {
    clearReceiveActivity();
    pttGeneration += 1;
    pttHeld.value = false;
    floorRequesting.value = false;
    floorGranted.value = false;
    audioEngine?.setCaptureEnabled(false);
    audioEngine?.setPlaybackMuted(false);
    guestAudioEngine?.setCaptureEnabled(false);
    guestAudioEngine?.setPlaybackMuted(false);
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
    if (!canPushToTalk.value || (!audioEngine && !guestAudioEngine) || pttHeld.value || floorRequesting.value || floorGranted.value) return;
    clearReceiveActivity();
    const generation = pttGeneration + 1;
    pttGeneration = generation;
    pttHeld.value = true;
    floorRequesting.value = true;
    floorStatus.value = 'Requesting the MeshRelay floor…';
    try {
        if (guestMode.value) await guestAudioEngine?.resume();
        else await audioEngine?.resume();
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

function guestAudioCallbacks() {
    return {
        onAudioFrame(frame: Uint8Array) {
            if (!pttHeld.value || !floorGranted.value || socket?.readyState !== WebSocket.OPEN) return;
            try {
                const packet = new ArrayBuffer(frame.byteLength);
                new Uint8Array(packet).set(frame);
                socket.send(packet);
            } catch {
                releasePtt();
                audioStatus.value = 'The guest voice connection closed while sending audio.';
            }
        },
        onAudioActivity(sender: string) {
            audioStatus.value = `Incoming MeshRelay guest audio from ${sender} is reaching Chatter.`;
            noteReceiveActivity();
        },
        onWarning(message: string) {
            audioStatus.value = message;
        }
    };
}

async function refreshAudioDevices(): Promise<void> {
    const generation = identityGeneration;
    try {
        if (!navigator.mediaDevices?.enumerateDevices) return;
        const previousOutputs = audioOutputs.value;
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (generation !== identityGeneration) return;
        microphones.value = devices.filter((device) => device.kind === 'audioinput');
        audioOutputs.value = devices.filter((device) => device.kind === 'audiooutput'
            && device.deviceId && device.deviceId !== 'default');
        if (!selectedMicrophone.value && microphones.value.length > 0) {
            selectedMicrophone.value = audioEngine?.deviceId || guestAudioEngine?.deviceId || microphones.value[0].deviceId;
        }
        if (selectedAudioOutput.value && !audioOutputBusy.value
            && previousOutputs.some((device) => device.deviceId === selectedAudioOutput.value)
            && !audioOutputs.value.some((device) => device.deviceId === selectedAudioOutput.value)) {
            await changeAudioOutput('');
            if (!selectedAudioOutput.value) {
                audioOutputStatus.value = 'The selected output is no longer available. Using the system default.';
            }
        }
    } catch {
        audioOutputStatus.value = 'Could not list audio devices. Check the device permissions.';
    }
}

function resetAudioOutput(): void {
    audioOutputs.value = [];
    selectedAudioOutput.value = '';
    audioOutputBusy.value = false;
    audioOutputSelectionSupported.value = false;
    audioOutputStatus.value = 'Audio uses the system default output.';
}

function outputSelectionError(error: unknown): string {
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
        return 'Output selection was cancelled or not permitted. The previous output remains active.';
    }
    if (error instanceof DOMException && error.name === 'NotFoundError') {
        return 'That output is unavailable. The previous output remains active.';
    }
    return 'Could not change the audio output. Check device access and try again.';
}

async function applyAudioOutput(deviceId: string, engine: PttAudioEngine | GuestAudioEngine): Promise<void> {
    const previous = selectedAudioOutput.value;
    selectedAudioOutput.value = deviceId;
    try {
        await engine.setOutputDevice(deviceId);
        if (engine !== (audioEngine || guestAudioEngine)) return;
        audioOutputStatus.value = deviceId ? 'Audio output selected.' : 'Audio uses the system default output.';
    } catch (error) {
        if (engine !== (audioEngine || guestAudioEngine)) return;
        selectedAudioOutput.value = previous;
        audioOutputStatus.value = outputSelectionError(error);
    }
}

export async function changeAudioOutput(deviceId: string): Promise<void> {
    const engine = audioEngine || guestAudioEngine;
    if (!engine || audioOutputBusy.value || microphoneBusy.value) return;
    audioOutputBusy.value = true;
    try {
        await applyAudioOutput(deviceId, engine);
    } finally {
        if (engine === (audioEngine || guestAudioEngine)) audioOutputBusy.value = false;
    }
}

export async function chooseAudioOutput(): Promise<void> {
    const engine = audioEngine || guestAudioEngine;
    const devices = navigator.mediaDevices as MediaDevices & {
        selectAudioOutput?: () => Promise<MediaDeviceInfo>;
    } | undefined;
    if (!engine || !devices?.selectAudioOutput || audioOutputBusy.value || microphoneBusy.value) return;
    audioOutputBusy.value = true;
    try {
        const device = await devices.selectAudioOutput();
        if (engine !== (audioEngine || guestAudioEngine)) return;
        if (!audioOutputs.value.some((item) => item.deviceId === device.deviceId)) {
            audioOutputs.value = [...audioOutputs.value, device];
        }
        await applyAudioOutput(device.deviceId, engine);
        await refreshAudioDevices();
    } catch (error) {
        if (engine === (audioEngine || guestAudioEngine)) audioOutputStatus.value = outputSelectionError(error);
    } finally {
        if (engine === (audioEngine || guestAudioEngine)) audioOutputBusy.value = false;
    }
}

async function startMicrophone(replaceDevice: boolean): Promise<void> {
    if (!authenticated.value || microphoneBusy.value || audioOutputBusy.value) return;
    const activeSocket = socket;
    microphoneBusy.value = true;
    audioStatus.value = microphoneEnabled.value ? 'Resuming voice audio…' : 'Requesting microphone permission…';
    try {
        if (!replaceDevice && microphoneEnabled.value && (audioEngine || guestAudioEngine)) {
            if (guestMode.value) await guestAudioEngine?.resume();
            else await audioEngine?.resume();
            audioStatus.value = 'Microphone ready.';
            return;
        }
        const workletUrl = mobileGatewayOrigin
            ? new URL('/chatter/mobile/ptt-audio-worklet.js', mobileGatewayOrigin).href
            : undefined;
        const nextEngine = guestMode.value
            ? await GuestAudioEngine.create(selectedMicrophone.value, guestAudioCallbacks(), workletUrl)
            : await PttAudioEngine.create(selectedMicrophone.value, audioCallbacks(), workletUrl, opusPlaybackFactory);
        if (!authenticated.value || socket !== activeSocket) {
            nextEngine.close();
            return;
        }
        if (selectedAudioOutput.value) {
            try {
                await nextEngine.setOutputDevice(selectedAudioOutput.value);
            } catch {
                selectedAudioOutput.value = '';
                audioOutputStatus.value = 'The selected output is unavailable. Using the system default.';
            }
        }
        if (!authenticated.value || socket !== activeSocket) {
            nextEngine.close();
            return;
        }
        audioEngine?.close();
        guestAudioEngine?.close();
        if (nextEngine instanceof GuestAudioEngine) {
            guestAudioEngine = nextEngine;
            audioEngine = undefined;
        } else {
            audioEngine = nextEngine;
            guestAudioEngine = undefined;
        }
        nextEngine.setCaptureEnabled(false);
        microphoneEnabled.value = true;
        audioOutputSelectionSupported.value = nextEngine.outputSelectionSupported;
        selectedMicrophone.value = nextEngine.deviceId || selectedMicrophone.value;
        audioStatus.value = 'Microphone ready.';
        await refreshAudioDevices();
    } catch (error) {
        microphoneEnabled.value = Boolean(audioEngine || guestAudioEngine);
        if (audioEngine?.deviceId || guestAudioEngine?.deviceId) selectedMicrophone.value = audioEngine?.deviceId || guestAudioEngine?.deviceId || '';
        audioStatus.value = error instanceof Error ? error.message : 'Microphone access could not be started.';
    } finally {
        microphoneBusy.value = false;
    }
}

export async function enableMicrophone(): Promise<void> {
    await startMicrophone(false);
}

export async function changeMicrophone(): Promise<void> {
    if (!microphoneEnabled.value || microphoneBusy.value || !selectedMicrophone.value) return;
    releasePtt();
    await startMicrophone(true);
}

export function disableMicrophone(): void {
    if (microphoneBusy.value || audioOutputBusy.value) return;
    releasePtt();
    audioEngine?.close();
    guestAudioEngine?.close();
    audioEngine = undefined;
    guestAudioEngine = undefined;
    microphoneEnabled.value = false;
    microphones.value = [];
    resetAudioOutput();
    audioStatus.value = 'Microphone off. Enable audio when you are ready.';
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
        guestAudioEngine?.setPlaybackMuted(true);
        guestAudioEngine?.setCaptureEnabled(true);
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

function handleGatewayMessage(event: MessageEvent, resumeIntent?: SessionResumeIntent, autoResumeAttempt = false): void {
    if (typeof event.data !== 'string') {
        if (event.data instanceof ArrayBuffer) {
            if (guestMode.value) guestAudioEngine?.receiveGuestPacket(event.data, currentChannel.value, activeCallsign.value);
            else audioEngine?.receiveMeshRelayPacket(event.data);
        } else if (event.data instanceof Blob) {
            void event.data.arrayBuffer().then((packet) => {
                if (guestMode.value) guestAudioEngine?.receiveGuestPacket(packet, currentChannel.value, activeCallsign.value);
                else audioEngine?.receiveMeshRelayPacket(packet);
            });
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
        sessionResumeIntent.value = resumeIntent;
        sessionResumeAttempt = 0;
        authenticated.value = true;
        guestMode.value = reply.guest === true;
        busy.value = false;
        agency.value = reply.agency || agency.value;
        username.value = reply.username || username.value;
        activeCallsign.value = reply.callsign || username.value.trim();
        if (!guestMode.value && callsignSentForConnection !== configuredCallsign()) {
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
        sessionResumeIntent.value = undefined;
        authenticated.value = false;
        busy.value = false;
        channels.value = [];
        currentChannel.value = undefined;
        pendingChannel.value = undefined;
        activeCallsign.value = '';
        status.value = reply.message || 'MeshRelay rejected the CloudTAK callsign. Correct it in CloudTAK Settings.';
        socket?.close();
    } else if (reply.type === 'session-error') {
        if (reply.cloudTakSessionError) {
            // Do not reconnect automatically or keep the microphone open after
            // CloudTAK rejects the session. The socket close handler cleans up.
            sessionResumeIntent.value = undefined;
            channelToRestoreAfterCallsignChange = undefined;
        } else {
            channelToRestoreAfterCallsignChange = currentChannel.value;
        }
        guestMode.value = false;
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
        sessionResumeIntent.value = undefined;
        const wasGuestSession = guestMode.value;
        authenticated.value = false;
        busy.value = false;
        channels.value = [];
        currentChannel.value = undefined;
        selectedChannel.value = '';
        pendingChannel.value = undefined;
        guestMode.value = false;
        status.value = reply.message || 'MeshRelay sign-in failed.';
        if (!autoResumeAttempt && !reply.cloudTakSessionError && !wasGuestSession) {
            deviceAvailable.value = false;
            forgetSavedDevice();
        }
    } else {
        status.value = reply.message || 'Chatter could not complete that request.';
    }
}

async function loadGatewayConfig(): Promise<void> {
    const generation = ++configLoadGeneration;
    try {
        type GatewayConfig = {
            gatewayProtocol?: string;
            capabilities?: string[];
            meshRelayEnrollUrl?: string;
            callsignMode?: CallsignMode;
            callsignPrompt?: string;
            methods?: { native?: boolean; oidc?: boolean; guest?: boolean };
            guestEvents?: GuestEventOption[];
            systemAdmin?: boolean;
            deviceAvailable?: boolean;
            legacyDeviceNeedsReenrollment?: boolean;
            agency?: string;
            username?: string;
            cloudTakUsername?: string;
            cloudTakCallsign?: string;
        };
        async function fetchConfig(): Promise<GatewayConfig> {
            const response = await authenticatedGatewayFetch('/chatter/config');
            if (!response.ok) throw new Error(await gatewayErrorMessage(response, 'Chatter gateway configuration is unavailable.'));
            return response.json() as Promise<GatewayConfig>;
        }
        const ownerAtStart = mobileDeviceOwner || cloudTakIdentity;
        let config = await fetchConfig();
        if (generation !== configLoadGeneration) return;
        if (mobileApp && config.cloudTakUsername) {
            mobileDeviceOwner = config.cloudTakUsername;
            if (mobileGatewayOrigin && mobileDeviceOwner !== ownerAtStart
                && await readMobileDevice(mobileGatewayOrigin, mobileDeviceOwner)) {
                config = await fetchConfig();
            }
        }
        if (generation !== configLoadGeneration) return;
        if (runtimeGatewayCheck && config.gatewayProtocol !== 'chatter-runtime/1') {
            systemAdmin.value = config.systemAdmin === true;
            signInMethods.value = { native: false, oidc: false, guest: false };
            deviceAvailable.value = false;
            manualEnrollmentAvailable.value = false;
            status.value = 'This Chatter plugin needs a matching gateway update. Ask the CloudTAK administrator to update the Chatter gateway.';
            if (systemAdmin.value) await loadAdminSettings(generation);
            return;
        }
        if (!callsign.value && config.cloudTakCallsign) callsign.value = config.cloudTakCallsign;
        callsignMode.value = config.callsignMode === 'user' ? 'user' : 'cloudtak';
        callsignPrompt.value = typeof config.callsignPrompt === 'string' && config.callsignPrompt.trim()
            ? config.callsignPrompt.trim()
            : 'Callsign';
        enrollmentUrl.value = typeof config.meshRelayEnrollUrl === 'string' ? config.meshRelayEnrollUrl : '';
        manualEnrollmentAvailable.value = Array.isArray(config.capabilities)
            && config.capabilities.includes('manual-enrollment-v1');
        signInMethods.value = {
            native: config.methods?.native === true,
            oidc: config.methods?.oidc === true,
            guest: config.methods?.guest === true
        };
        guestEvents.value = Array.isArray(config.guestEvents) ? config.guestEvents : [];
        if (!guestEvents.value.some((event) => event.id === selectedGuestEventId.value)) {
            selectedGuestEventId.value = guestEvents.value[0]?.id || '';
        }
        systemAdmin.value = config.systemAdmin === true;
        deviceAvailable.value = config.deviceAvailable === true;
        if (deviceAvailable.value) {
            agency.value = config.agency || '';
            username.value = config.username || '';
            status.value = mobileApp
                ? 'A MeshRelay device is saved for this CloudTAK account in the app.'
                : 'A MeshRelay device is saved securely in this browser.';
        } else {
            agency.value = '';
            username.value = '';
            if (!signInMethods.value.native && !signInMethods.value.oidc && !signInMethods.value.guest) {
                status.value = 'Chatter sign-in options are not configured yet. Ask your CloudTAK administrator to open Chatter settings.';
            } else if (config.legacyDeviceNeedsReenrollment) {
                status.value = 'Security update: sign in once to link this MeshRelay device to your CloudTAK account.';
            }
        }
        if (systemAdmin.value) await loadAdminSettings(generation);
    } catch (error) {
        if (generation === configLoadGeneration) {
            status.value = error instanceof Error ? error.message : 'Chatter gateway configuration is unavailable.';
        }
    } finally {
        if (generation === configLoadGeneration) configLoaded.value = true;
    }
}

export function reloadGatewayConfig(): void {
    configLoaded.value = false;
    void loadGatewayConfig();
}

async function loadAdminSettings(generation: number): Promise<void> {
    const response = await authenticatedGatewayFetch('/chatter/admin/config');
    if (!response.ok) throw new Error(await gatewayErrorMessage(response, 'Chatter administrator settings could not be loaded.'));
    const config = await response.json() as ChatterAdminSettings;
    if (generation !== configLoadGeneration) return;
    adminSettings.value = {
        meshRelayHost: config.meshRelayHost || '',
        meshRelayPort: Number(config.meshRelayPort) || 5000,
        meshRelayServerFingerprint: config.meshRelayServerFingerprint || '',
        meshRelayEnrollUrl: config.meshRelayEnrollUrl || '',
        callsignMode: config.callsignMode === 'user' ? 'user' : 'cloudtak',
        callsignPrompt: typeof config.callsignPrompt === 'string' ? config.callsignPrompt : 'Callsign',
        methods: {
            native: config.methods?.native === true,
            oidc: config.methods?.oidc === true,
            guest: config.methods?.guest === true
        },
        guestEvents: Array.isArray(config.guestEvents) ? config.guestEvents : []
    };
}

export async function saveAdminSettings(): Promise<void> {
    if (!systemAdmin.value || adminSettingsBusy.value) return;
    adminSettingsBusy.value = true;
    adminSettingsStatus.value = 'Saving Chatter settings…';
    try {
        const response = await authenticatedGatewayFetch('/chatter/admin/config', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(adminSettings.value)
        });
        if (!response.ok) throw new Error(await gatewayErrorMessage(response, 'Chatter settings could not be saved.'));
        adminSettingsStatus.value = 'Chatter settings saved. These sign-in options are now available to CloudTAK users.';
        configLoaded.value = false;
        await loadGatewayConfig();
    } catch (error) {
        adminSettingsStatus.value = error instanceof Error ? error.message : 'Chatter settings could not be saved.';
    } finally {
        adminSettingsBusy.value = false;
    }
}

export function addGuestEvent(): void {
    if (adminSettings.value.guestEvents.length >= 20) {
        adminSettingsStatus.value = 'Chatter supports up to 20 guest events.';
        return;
    }
    adminSettings.value.guestEvents.push({ label: '', url: '' });
}

export function removeGuestEvent(index: number): void {
    adminSettings.value.guestEvents.splice(index, 1);
}

function finishEnrollmentWait(): void {
    mobileEnrollmentAttempt = undefined;
    mobileEnrollmentWaiting.value = false;
    enrollmentChannel?.close();
    enrollmentChannel = undefined;
    if (enrollmentPopupTimer !== undefined) window.clearInterval(enrollmentPopupTimer);
    enrollmentPopupTimer = undefined;
    enrollmentPopup = null;
    if (enrollmentAttemptId) {
        try {
            if (window.sessionStorage.getItem(ENROLLMENT_SESSION_STORAGE_KEY) === enrollmentAttemptId) {
                window.sessionStorage.removeItem(ENROLLMENT_SESSION_STORAGE_KEY);
            }
        } catch {
            // A blocked sessionStorage is reported by the enrollment callback.
        }
    }
    enrollmentAttemptId = undefined;
}

export function signInWithOrganization(): void {
    if (!canSignIn.value) return;
    if (!configLoaded.value || !enrollmentUrl.value) {
        status.value = 'MeshRelay organization sign-in is not configured. Ask your administrator to enable the MeshRelay self-enrollment handoff.';
        return;
    }
    if (mobileApp) {
        void startMobileEnrollment();
        return;
    }
    if (typeof BroadcastChannel !== 'function') {
        status.value = 'This browser does not support the secure Chatter enrollment handoff. Update the browser or use a current Chrome, Edge, Firefox, or Safari release.';
        return;
    }

    finishEnrollmentWait();
    const attemptId = window.crypto.randomUUID();
    try {
        window.sessionStorage.setItem(ENROLLMENT_SESSION_STORAGE_KEY, attemptId);
    } catch {
        status.value = 'This browser blocked the secure enrollment handoff. Allow site storage for CloudTAK and try again.';
        return;
    }
    enrollmentAttemptId = attemptId;
    enrollmentPopup = window.open('about:blank', `chatter-meshrelay-enrollment-${attemptId}`, 'popup,width=620,height=780');
    if (!enrollmentPopup) {
        finishEnrollmentWait();
        status.value = 'The sign-in window was blocked. Allow pop-ups for CloudTAK and try again.';
        return;
    }
    busy.value = true;
    status.value = 'Preparing a secure MeshRelay sign-in…';
    enrollmentPopupTimer = window.setInterval(() => {
        if (enrollmentPopup?.closed) {
            finishEnrollmentWait();
            busy.value = false;
            status.value = 'The MeshRelay sign-in window closed before Chatter received an enrollment code.';
        }
    }, 500);
    void (async () => {
        try {
            const response = await authenticatedGatewayFetch('/chatter/enrollment/start', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ attemptId })
            });
            if (!response.ok) throw new Error(await gatewayErrorMessage(response, 'Chatter could not start the MeshRelay sign-in.'));
            const result = await response.json() as { attemptId?: string };
            if (result.attemptId !== attemptId) {
                throw new Error('Chatter received an invalid enrollment session. Try again.');
            }
            if (!enrollmentPopup || enrollmentPopup.closed) {
                throw new Error('The MeshRelay sign-in window closed before Chatter could start enrollment.');
            }
            enrollmentChannel = new BroadcastChannel(`cloudtak-chatter-enrollment-v1:${result.attemptId}`);
            enrollmentChannel.addEventListener('message', (event: MessageEvent<GatewayMessage>) => {
                const reply = event.data;
                if (reply.attemptId !== enrollmentAttemptId) return;
                if (reply.type === 'chatter-enrollment-error') {
                    finishEnrollmentWait();
                    busy.value = false;
                    status.value = reply.message || 'MeshRelay enrollment could not be completed.';
                    return;
                }
                if (reply.type !== 'chatter-enrollment-code') return;
                finishEnrollmentWait();
                void claimEnrollmentCode(reply);
            });
            enrollmentPopup.location.replace(enrollmentUrl.value);
            status.value = 'Sign in on the MeshRelay page, show your one-time code, then choose Continue to Chatter.';
        } catch (error) {
            const popup = enrollmentPopup;
            finishEnrollmentWait();
            popup?.close();
            busy.value = false;
            status.value = error instanceof Error ? error.message : 'Chatter could not start the MeshRelay sign-in.';
        }
    })();
}

/** Open MeshRelay's own self-enrollment page without a server-side patch. */
export function openMeshRelayEnrollment(): void {
    if (!canSignIn.value || !enrollmentUrl.value || !signInMethods.value.oidc) return;
    const url = new URL(enrollmentUrl.value);
    if (mobileApp) {
        void openMobileBrowser(url).catch(() => {
            status.value = 'Could not open MeshRelay. Open the enrollment page in your browser instead.';
        });
    } else {
        window.open(url.href, '_blank', 'noopener,noreferrer');
    }
}

/** Redeem the code displayed by the unmodified MeshRelay enrollment page. */
export async function signInWithEnrollmentCode(agencyInput: string, usernameInput: string, codeInput: string): Promise<void> {
    if (!canSignIn.value || !signInMethods.value.oidc || !manualEnrollmentAvailable.value) return;
    const cleanAgency = agencyInput.trim();
    const cleanUsername = usernameInput.trim();
    const code = codeInput.trim();
    if (!cleanAgency || !cleanUsername || !code) {
        status.value = 'Enter the agency, username, and one-time code shown by MeshRelay.';
        return;
    }
    if (!validateClientCallsign(configuredCallsign())) {
        status.value = callsignMode.value === 'cloudtak'
            ? 'Set a CloudTAK callsign in CloudTAK Settings before connecting to MeshRelay.'
            : `Enter a ${callsignPrompt.value.toLowerCase()} of 1 to 64 characters.`;
        return;
    }
    if (callsignMode.value === 'user') persistUserCallsign();
    finishEnrollmentWait();
    guestMode.value = false;
    const generation = identityGeneration;
    busy.value = true;
    status.value = 'Registering your MeshRelay device…';
    try {
        const response = await authenticatedGatewayFetch('/chatter/device/enroll-code', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ agency: cleanAgency, username: cleanUsername, code })
        });
        if (!response.ok) throw new Error(await gatewayErrorMessage(response, 'MeshRelay enrollment failed.'));
        const result = await response.json() as DeviceSignIn;
        if (generation !== identityGeneration) return;
        if (!result.deviceAvailable) throw new Error('MeshRelay did not issue a device key. Request a new code.');
        if (mobileApp) {
            if (!result.deviceToken) throw new Error('Chatter could not save this mobile device.');
            await saveAppDevice(result.deviceToken);
            if (generation !== identityGeneration) return;
        }
        agency.value = result.agency || cleanAgency;
        username.value = result.username || cleanUsername;
        deviceAvailable.value = true;
        busy.value = false;
        status.value = 'MeshRelay device registered. Connecting to voice…';
        await connectToMeshRelay();
    } catch (error) {
        if (generation !== identityGeneration) return;
        busy.value = false;
        status.value = error instanceof Error ? error.message : 'MeshRelay enrollment failed.';
    }
}

async function startMobileEnrollment(): Promise<void> {
    finishEnrollmentWait();
    guestMode.value = false;
    const generation = identityGeneration;
    busy.value = true;
    status.value = 'Preparing MeshRelay organization sign-in…';
    try {
        const response = await authenticatedGatewayFetch('/chatter/enrollment/start', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}'
        });
        if (!response.ok) throw new Error(await gatewayErrorMessage(response, 'Chatter could not start MeshRelay enrollment.'));
        const result = await response.json() as { attemptId?: string; ticket?: string };
        if (generation !== identityGeneration) return;
        if (!mobileGatewayOrigin || !result.attemptId || !result.ticket
            || !/^[A-Za-z0-9_-]{43}$/.test(result.attemptId)
            || !/^[A-Za-z0-9_-]{43}$/.test(result.ticket)) {
            throw new Error('Chatter received an invalid mobile enrollment session. Try again.');
        }
        const launchUrl = new URL('/chatter/enroll/mobile', mobileGatewayOrigin);
        launchUrl.hash = new URLSearchParams({ ticket: result.ticket }).toString();
        mobileEnrollmentAttempt = result.attemptId;
        mobileEnrollmentWaiting.value = true;
        status.value = 'In MeshRelay, sign in, show your code, choose Continue to Chatter, then close the browser.';
        busy.value = false;
        await openMobileBrowser(launchUrl);
    } catch (error) {
        if (generation !== identityGeneration) return;
        finishEnrollmentWait();
        busy.value = false;
        status.value = error instanceof Error ? error.message : 'Chatter could not start MeshRelay enrollment.';
    }
}

export async function finishMobileEnrollment(): Promise<void> {
    const attemptId = mobileEnrollmentAttempt;
    if (!attemptId || busy.value || authenticated.value) return;
    const generation = identityGeneration;
    busy.value = true;
    try {
        const response = await authenticatedGatewayFetch('/chatter/device/claim', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ attemptId })
        });
        if (generation !== identityGeneration || attemptId !== mobileEnrollmentAttempt) return;
        if (response.status === 202) {
            status.value = 'Still waiting for MeshRelay. Show the code and choose Continue to Chatter in the browser.';
            return;
        }
        if (!response.ok) throw new Error(await gatewayErrorMessage(response, 'MeshRelay enrollment could not be completed.'));
        const result = await response.json() as DeviceSignIn;
        if (generation !== identityGeneration || attemptId !== mobileEnrollmentAttempt) return;
        if (!result.deviceToken) throw new Error('MeshRelay did not return a saved mobile device.');
        await saveAppDevice(result.deviceToken);
        if (generation !== identityGeneration || attemptId !== mobileEnrollmentAttempt) return;
        finishEnrollmentWait();
        agency.value = result.agency || '';
        username.value = result.username || '';
        deviceAvailable.value = true;
        busy.value = false;
        status.value = 'MeshRelay account enrolled. Connecting to voice…';
        await connectToMeshRelay();
    } catch (error) {
        if (generation !== identityGeneration) return;
        finishEnrollmentWait();
        busy.value = false;
        status.value = error instanceof Error ? error.message : 'MeshRelay enrollment could not be completed.';
    } finally {
        if (generation === identityGeneration && attemptId === mobileEnrollmentAttempt) busy.value = false;
    }
}

async function claimEnrollmentCode(enrollment: GatewayMessage): Promise<void> {
    if (!enrollment.attemptId || !enrollment.agency || !enrollment.username || !enrollment.credential) {
        finishEnrollmentWait();
        busy.value = false;
        status.value = 'MeshRelay returned an incomplete enrollment code. Request a new code and try again.';
        return;
    }
    status.value = 'Saving this MeshRelay device to your CloudTAK account…';
    try {
        const response = await authenticatedGatewayFetch('/chatter/device/claim', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                attemptId: enrollment.attemptId,
                agency: enrollment.agency,
                username: enrollment.username,
                credential: enrollment.credential
            })
        });
        if (!response.ok) throw new Error(await gatewayErrorMessage(response, 'MeshRelay enrollment could not be completed.'));
        const result = await response.json() as { agency?: string; username?: string };
        agency.value = result.agency || enrollment.agency;
        username.value = result.username || enrollment.username;
        deviceAvailable.value = true;
        finishEnrollmentWait();
        busy.value = false;
        status.value = 'MeshRelay account enrolled. Connecting to voice…';
        await connectToMeshRelay();
    } catch (error) {
        finishEnrollmentWait();
        busy.value = false;
        status.value = error instanceof Error ? error.message : 'MeshRelay enrollment could not be completed.';
    }
}

export async function signInWithMeshRelay(agencyInput: string, usernameInput: string, passwordInput: string): Promise<void> {
    if (!canSignIn.value || !signInMethods.value.native) return;
    guestMode.value = false;
    const cleanAgency = agencyInput.trim();
    const cleanUsername = usernameInput.trim();
    if (!cleanAgency || !cleanUsername || !passwordInput) {
        status.value = 'Enter your MeshRelay agency, username, and password.';
        return;
    }
    const signInCallsign = configuredCallsign();
    if (!validateClientCallsign(signInCallsign)) {
        status.value = callsignMode.value === 'cloudtak'
            ? 'Set a CloudTAK callsign in CloudTAK Settings before connecting Chatter.'
            : `Enter a ${callsignPrompt.value.toLowerCase()} of 1 to 64 characters.`;
        return;
    }
    if (callsignMode.value === 'user') persistUserCallsign();
    finishEnrollmentWait();
    const generation = identityGeneration;
    busy.value = true;
    status.value = 'Checking your MeshRelay account…';
    try {
        const response = await authenticatedGatewayFetch('/chatter/device/login', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ agency: cleanAgency, username: cleanUsername, password: passwordInput })
        });
        if (!response.ok) throw new Error(await gatewayErrorMessage(response, 'MeshRelay sign-in failed.'));
        const result = await response.json() as DeviceSignIn;
        if (generation !== identityGeneration) return;
        if (mobileApp && result.deviceAvailable) {
            if (!result.deviceToken) throw new Error('The Chatter gateway did not return a mobile device. Upgrade the gateway and try again.');
            await saveAppDevice(result.deviceToken);
            if (generation !== identityGeneration) return;
        }
        agency.value = result.agency || cleanAgency;
        username.value = result.username || cleanUsername;
        nativeSessionId = result.sessionId;
        deviceAvailable.value = result.deviceAvailable === true;
        busy.value = false;
        status.value = 'MeshRelay account verified. Connecting to voice…';
        await connectToMeshRelay();
    } catch (error) {
        if (generation !== identityGeneration) return;
        busy.value = false;
        status.value = error instanceof Error ? error.message : 'MeshRelay sign-in failed.';
    }
}

export async function signInToGuestEvent(eventId: string, name: string): Promise<void> {
    if (!canSignIn.value || !signInMethods.value.guest) return;
    const event = guestEvents.value.find((item) => item.id === eventId);
    const cleanName = callsignMode.value === 'cloudtak' ? configuredCallsign() : name.trim();
    if (!event) {
        status.value = 'Choose an available guest event.';
        return;
    }
    if (!cleanName || cleanName.length > 64 || hasControlCharacters(cleanName)) {
        status.value = callsignMode.value === 'cloudtak'
            ? 'Set a CloudTAK callsign in CloudTAK Settings before joining a guest event.'
            : `Enter a ${callsignPrompt.value.toLowerCase()} of 1 to 64 characters.`;
        return;
    }
    if (callsignMode.value === 'user') {
        userCallsign.value = cleanName;
        persistUserCallsign();
    }
    finishEnrollmentWait();
    selectedGuestEventId.value = eventId;
    guestMode.value = true;
    activeCallsign.value = cleanName;
    callsignSentForConnection = cleanName;
    await openGatewayConnection('guest-connect', cleanName, { eventId }, `Joining ${event.label}…`);
}

async function openGatewayConnection(
    connectionType: 'connect' | 'guest-connect',
    signInCallsign: string,
    extra: Record<string, string>,
    connectingMessage: string,
    autoResumeAttempt = false
): Promise<void> {
    busy.value = true;
    authenticated.value = false;
    status.value = connectingMessage;
    const generation = identityGeneration;
    let cloudTakToken: string;
    let origin: string;
    let deviceToken: string | undefined;
    try {
        cloudTakToken = await readCloudTAKToken();
        origin = await cloudTAKOrigin();
        if (mobileApp && connectionType === 'connect' && !extra.nativeSessionId) {
            deviceToken = await readMobileDevice(origin, mobileDeviceOwner || cloudTakIdentity);
            if (!deviceToken) throw new Error('Sign in to MeshRelay again to save a device in this CloudTAK app.');
        }
    } catch (error) {
        if (generation !== identityGeneration) return;
        busy.value = false;
        if (autoResumeAttempt) sessionResumeIntent.value = undefined;
        status.value = error instanceof Error ? error.message : 'Sign in to CloudTAK before connecting Chatter.';
        return;
    }
    if (generation !== identityGeneration) return;
    if (connectionType === 'connect' && !deviceAvailable.value && !nativeSessionId) {
        busy.value = false;
        return;
    }
    socket?.close();
    let nextSocket: WebSocket;
    try {
        nextSocket = new WebSocket(gatewayUrl(origin));
        nextSocket.binaryType = 'arraybuffer';
        socket = nextSocket;
    } catch {
        busy.value = false;
        status.value = 'Could not open the Chatter voice connection.';
        if (autoResumeAttempt) scheduleSessionResume();
        return;
    }

    nextSocket.addEventListener('open', () => {
        if (socket !== nextSocket || nextSocket.readyState !== WebSocket.OPEN) {
            busy.value = false;
            status.value = 'Chatter closed before the MeshRelay session started.';
            return;
        }
        nextSocket.send(JSON.stringify({
            type: connectionType,
            callsign: signInCallsign,
            cloudTakToken,
            deviceToken,
            ...extra
        }));
        cloudTakToken = '';
        deviceToken = undefined;
        nativeSessionId = undefined;
    }, { once: true });
    let connectionWasEstablished = false;
    const resumeIntent: SessionResumeIntent = connectionType === 'guest-connect'
        ? { type: 'guest-connect', eventId: extra.eventId || '' }
        : { type: 'connect' };
    nextSocket.addEventListener('message', (event: MessageEvent) => {
        if (socket !== nextSocket) return;
        if (typeof event.data === 'string') {
            try {
                const reply = JSON.parse(event.data) as GatewayMessage;
                if (reply.type === 'authenticated') connectionWasEstablished = true;
            } catch {
                // The normal message handler reports malformed gateway responses.
            }
        }
        handleGatewayMessage(event, resumeIntent, autoResumeAttempt);
    });
    nextSocket.addEventListener('error', () => {
        if (socket !== nextSocket) return;
        if (!authenticated.value) {
            busy.value = false;
            status.value = 'Chatter sign-in transport is unavailable. Check the gateway and HTTPS proxy.';
        }
    });
    nextSocket.addEventListener('close', () => {
        cloudTakToken = '';
        deviceToken = undefined;
        if (socket !== nextSocket) return;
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
                if (sessionResumeIntent.value?.type === 'guest-connect') scheduleSessionResume();
                else if (deviceAvailable.value && !authenticated.value) void connectToMeshRelay();
            }, 0);
            return;
        }
        busy.value = false;
        setFloorInactive();
        if ((connectionWasEstablished || autoResumeAttempt) && sessionResumeIntent.value) {
            if (channelToRestoreAfterCallsignChange === undefined) {
                channelToRestoreAfterCallsignChange = currentChannel.value;
            }
            const needsAccountSignIn = sessionResumeIntent.value.type === 'connect' && !deviceAvailable.value;
            authenticated.value = false;
            channels.value = [];
            currentChannel.value = undefined;
            selectedChannel.value = '';
            pendingChannel.value = undefined;
            activeCallsign.value = '';
            guestMode.value = false;
            if (needsAccountSignIn) {
                // Password-only MeshRelay sessions do not contain a reusable
                // device credential. Do not promise a retry that cannot run,
                // or leave the microphone open while waiting for a sign-in.
                sessionResumeIntent.value = undefined;
                sessionResumeAttempt = 0;
                audioEngine?.close();
                guestAudioEngine?.close();
                audioEngine = undefined;
                guestAudioEngine = undefined;
                microphoneEnabled.value = false;
                microphones.value = [];
                resetAudioOutput();
                audioStatus.value = 'Microphone off. Enable audio after signing in again.';
                status.value = 'Voice disconnected. Sign in with your MeshRelay account again.';
                return;
            }
            status.value = 'Voice connection paused. Chatter will reconnect when the browser is active and the network is available.';
            scheduleSessionResume();
            return;
        }
        audioEngine?.close();
        guestAudioEngine?.close();
        audioEngine = undefined;
        guestAudioEngine = undefined;
        microphoneEnabled.value = false;
        microphones.value = [];
        if (!authenticated.value && connectionType === 'connect' && status.value === connectingMessage) {
            deviceAvailable.value = false;
            forgetSavedDevice();
            status.value = 'The saved MeshRelay sign-in is no longer valid. Sign in again with an enabled option.';
        } else if (authenticated.value) {
            authenticated.value = false;
            channels.value = [];
            currentChannel.value = undefined;
            selectedChannel.value = '';
            pendingChannel.value = undefined;
            activeCallsign.value = '';
            guestMode.value = false;
            status.value = 'Chatter session closed. Connect again to restore voice.';
        }
    });
}

export async function connectToMeshRelay(): Promise<void> {
    await connectToMeshRelayInternal(false);
}

async function connectToMeshRelayInternal(autoResumeAttempt: boolean): Promise<void> {
    if ((!deviceAvailable.value && !nativeSessionId) || busy.value || authenticated.value) return;
    const signInCallsign = configuredCallsign();
    if (!validateClientCallsign(signInCallsign)) {
        status.value = callsignMode.value === 'cloudtak'
            ? 'Set a CloudTAK callsign in CloudTAK Settings before connecting Chatter.'
            : `Enter a ${callsignPrompt.value.toLowerCase()} of 1 to 64 characters.`;
        return;
    }
    guestMode.value = false;
    callsignSentForConnection = signInCallsign;
    if (callsignMode.value === 'user') persistUserCallsign();
    await openGatewayConnection(
        'connect',
        callsignSentForConnection,
        nativeSessionId ? { nativeSessionId } : {},
        autoResumeAttempt ? 'Restoring your MeshRelay voice connection…' : 'Checking your CloudTAK session and saved MeshRelay device…',
        autoResumeAttempt
    );
}

function scheduleSessionResume(): void {
    const resumeIntent = sessionResumeIntent.value;
    if (!resumeIntent || !pageVisible.value || authenticated.value || busy.value || sessionResumeTimer !== undefined) return;
    const delay = Math.min(1000 * (2 ** Math.min(sessionResumeAttempt, 5)), 30000);
    sessionResumeAttempt += 1;
    sessionResumeTimer = window.setTimeout(() => {
        sessionResumeTimer = undefined;
        if (sessionResumeIntent.value !== resumeIntent || !pageVisible.value || authenticated.value || busy.value) return;
        if (resumeIntent.type === 'connect') {
            if (deviceAvailable.value) void connectToMeshRelayInternal(true);
            return;
        }
        const event = guestEvents.value.find((item) => item.id === resumeIntent.eventId);
        if (!event) {
            sessionResumeIntent.value = undefined;
            status.value = 'The guest event is no longer configured. Ask your CloudTAK administrator for an updated event link.';
            return;
        }
        const signInCallsign = configuredCallsign();
        if (!validateClientCallsign(signInCallsign)) {
            sessionResumeIntent.value = undefined;
            status.value = 'Set a valid Chatter callsign before reconnecting.';
            return;
        }
        callsignSentForConnection = signInCallsign;
        void openGatewayConnection('guest-connect', signInCallsign, { eventId: event.id }, `Reconnecting to ${event.label}…`, true);
    }, delay);
}

export function clearState(): void {
    identityGeneration += 1;
    const signedOutFromGuest = guestSessionActive.value;
    const popup = enrollmentPopup;
    finishEnrollmentWait();
    popup?.close();
    reconnectingForCallsignChange = false;
    sessionResumeIntent.value = undefined;
    sessionResumeAttempt = 0;
    if (sessionResumeTimer !== undefined) window.clearTimeout(sessionResumeTimer);
    sessionResumeTimer = undefined;
    configLoadGeneration += 1;
    channelToRestoreAfterCallsignChange = undefined;
    audioEngine?.close();
    guestAudioEngine?.close();
    audioEngine = undefined;
    guestAudioEngine = undefined;
    microphoneEnabled.value = false;
    microphones.value = [];
    selectedMicrophone.value = '';
    resetAudioOutput();
    channels.value = [];
    currentChannel.value = undefined;
    selectedChannel.value = '';
    pendingChannel.value = undefined;
    activeCallsign.value = '';
    agency.value = '';
    username.value = '';
    authenticated.value = false;
    busy.value = false;
    if (!signedOutFromGuest) deviceAvailable.value = false;
    guestMode.value = false;
    nativeSessionId = undefined;
    setFloorInactive();
    socket?.close();
    socket = undefined;
    if (signedOutFromGuest) {
        status.value = deviceAvailable.value
            ? 'Disconnected from the guest event. Your saved MeshRelay account is still available.'
            : 'Disconnected from the guest event.';
    } else {
        status.value = mobileApp ? 'Signed out of Chatter on this device.' : 'Signed out of this browser device.';
    }
    audioStatus.value = 'Enable the microphone to hear and transmit voice.';
    floorStatus.value = 'Hold the button to request the MeshRelay floor.';
    if (!signedOutFromGuest) forgetSavedDevice();
}

function onVisibilityChange(): void {
    pageVisible.value = !document.hidden && mobileAppActive;
    if (!pageVisible.value) {
        clearReceiveActivity();
        if (pttHeld.value || floorRequesting.value || floorGranted.value) {
            releasePtt();
            floorStatus.value = 'PTT released because Chatter moved to the background. The mic permission stays active while connected, but browsers can suspend hidden-page audio.';
        }
    } else if (microphoneEnabled.value) {
        void audioEngine?.resume().catch(() => {});
        void guestAudioEngine?.resume().catch(() => {});
    }
    if (pageVisible.value) scheduleSessionResume();
}

function onPageResume(): void {
    if (!document.hidden) scheduleSessionResume();
}

function onWindowBlur(): void {
    releasePtt();
}

let listenersRegistered = false;
let configInitialized = false;

export function initializeChatterSession(): void {
    pageVisible.value = !document.hidden && mobileAppActive;
    if (!listenersRegistered) {
        document.addEventListener('visibilitychange', onVisibilityChange);
        window.addEventListener('pageshow', onPageResume);
        window.addEventListener('online', onPageResume);
        window.addEventListener('blur', onWindowBlur);
        navigator.mediaDevices?.addEventListener?.('devicechange', refreshAudioDevices);
        listenersRegistered = true;
        if (mobileApp) {
            const generation = ++mobileWatchGeneration;
            void watchMobileApp((isActive) => {
                if (generation !== mobileWatchGeneration) return;
                mobileAppActive = isActive;
                onVisibilityChange();
                if (isActive) void finishMobileEnrollment();
            }, () => {
                if (generation === mobileWatchGeneration) void finishMobileEnrollment();
            }).then((remove) => {
                if (generation === mobileWatchGeneration) stopMobileWatch = remove;
                else remove();
            });
        }
    }
    if (!configInitialized) {
        configInitialized = true;
        void loadGatewayConfig();
    }
}

export function shutdownChatterSession(): void {
    identityGeneration += 1;
    configLoadGeneration += 1;
    mobileWatchGeneration += 1;
    stopMobileWatch?.();
    stopMobileWatch = undefined;
    mobileAppActive = true;
    mobileDeviceOwner = '';
    reconnectingForCallsignChange = false;
    sessionResumeIntent.value = undefined;
    sessionResumeAttempt = 0;
    if (sessionResumeTimer !== undefined) window.clearTimeout(sessionResumeTimer);
    sessionResumeTimer = undefined;
    channelToRestoreAfterCallsignChange = undefined;
    if (listenersRegistered) {
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('pageshow', onPageResume);
        window.removeEventListener('online', onPageResume);
        window.removeEventListener('blur', onWindowBlur);
        navigator.mediaDevices?.removeEventListener?.('devicechange', refreshAudioDevices);
        listenersRegistered = false;
    }
    configInitialized = false;
    configLoaded.value = false;
    nativeSessionId = undefined;
    resetVoiceSessionForIdentityChange();
}
