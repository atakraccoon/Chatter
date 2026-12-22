<script setup lang='ts'>
import { computed, onMounted } from 'vue';
import {
    activeCallsign,
    authenticated,
    busy,
    canPushToTalk,
    channels,
    connectToMeshRelay,
    currentChannel,
    deviceAvailable,
    enableMicrophone,
    floorGranted,
    floorRequesting,
    initializeChatterSession,
    microphoneBusy,
    microphoneEnabled,
    releasePtt,
    startPtt,
    username
} from './chatter-session.js';

const props = defineProps<{
    openPanel: () => void;
}>();

const currentChannelName = computed(() => channels.value.find((channel) => channel.id === currentChannel.value)?.name || '');
const voiceState = computed(() => {
    if (floorGranted.value) return 'Transmitting';
    if (floorRequesting.value) return 'Requesting floor';
    if (authenticated.value) return 'Ready';
    return 'Not connected';
});

onMounted(initializeChatterSession);
</script>

<template>
    <section
        class='chatter-floating-control'
        aria-label='Chatter push to talk'
    >
        <div class='chatter-floating-status'>
            <span
                class='chatter-state-dot'
                :class='{ "is-live": floorGranted, "is-waiting": floorRequesting, "is-ready": authenticated && !floorRequesting }'
                aria-hidden='true'
            />
            <span
                class='chatter-state-text'
                aria-live='polite'
            >
                {{ voiceState }}
            </span>
            <button
                type='button'
                class='btn btn-sm btn-icon btn-ghost-secondary chatter-open-controls'
                aria-label='Open Chatter controls'
                title='Open Chatter controls'
                @click='props.openPanel'
            >
                <span aria-hidden='true'>⚙</span>
            </button>
        </div>

        <p
            v-if='authenticated'
            class='chatter-floating-account mb-0'
        >
            <span class='chatter-floating-channel'>{{ currentChannelName || 'No channel joined' }}</span>
            <span class='chatter-floating-callsign'>{{ activeCallsign || username }}</span>
        </p>

        <button
            v-if='authenticated && microphoneEnabled'
            type='button'
            class='btn btn-lg w-100 chatter-floating-ptt'
            :class='floorGranted ? "btn-danger" : floorRequesting ? "btn-warning" : "btn-primary"'
            :disabled='!canPushToTalk'
            :aria-pressed='floorGranted'
            :aria-label='floorGranted ? "Transmitting. Release to stop." : floorRequesting ? "Requesting the floor. Keep holding." : "Hold to talk"'
            @pointerdown='startPtt'
            @pointerup='releasePtt'
            @pointercancel='releasePtt'
            @lostpointercapture='releasePtt'
            @keydown.space.prevent='startPtt'
            @keyup.space.prevent='releasePtt'
            @keydown.enter.prevent='startPtt'
            @keyup.enter.prevent='releasePtt'
            @blur='releasePtt'
            @contextmenu.prevent
        >
            <svg class='chatter-floating-mic' viewBox='0 0 24 24' aria-hidden='true'>
                <path d='M12 14.5a3.5 3.5 0 0 0 3.5-3.5V6a3.5 3.5 0 0 0-7 0v5a3.5 3.5 0 0 0 3.5 3.5Z' />
                <path d='M5.5 10.5v.7a6.5 6.5 0 0 0 13 0v-.7M12 17.7V21m-3.2 0h6.4' />
            </svg>
            <span class='chatter-floating-button-copy'>
                <strong>{{ floorGranted ? 'Transmitting' : floorRequesting ? 'Requesting…' : 'Hold to talk' }}</strong>
                <small>{{ floorGranted ? 'Release to stop' : floorRequesting ? 'Keep holding' : 'Press and hold' }}</small>
            </span>
        </button>

        <button
            v-else-if='authenticated'
            type='button'
            class='btn btn-primary w-100 chatter-floating-ptt'
            :disabled='microphoneBusy'
            @click='enableMicrophone'
        >
            {{ microphoneBusy ? 'Starting microphone…' : 'Enable microphone' }}
        </button>

        <button
            v-else-if='deviceAvailable'
            type='button'
            class='btn btn-primary w-100 chatter-floating-ptt'
            :disabled='busy'
            @click='connectToMeshRelay'
        >
            {{ busy ? 'Connecting…' : 'Connect saved device' }}
        </button>

        <button
            v-else
            type='button'
            class='btn btn-primary w-100 chatter-floating-ptt'
            :disabled='busy'
            @click='props.openPanel'
        >
            {{ busy ? 'Signing in…' : 'Sign in to Chatter' }}
        </button>

        <button
            type='button'
            class='btn btn-sm btn-outline-secondary w-100 chatter-open-panel'
            @click='props.openPanel'
        >
            Channels and settings
        </button>
    </section>
</template>

<style scoped>
.chatter-floating-control {
    box-sizing: border-box;
    display: grid;
    gap: 0.7rem;
    width: 100%;
    min-width: 0;
    padding: 0.8rem;
}

.chatter-floating-status {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    min-width: 0;
}

.chatter-state-dot {
    width: 0.6rem;
    height: 0.6rem;
    flex: 0 0 auto;
    border-radius: 50%;
    background: var(--tblr-secondary, #667085);
}

.chatter-state-dot.is-ready {
    background: var(--tblr-success, #2fb344);
}

.chatter-state-dot.is-waiting {
    background: var(--tblr-warning, #f59f00);
}

.chatter-state-dot.is-live {
    background: var(--tblr-danger, #d63939);
    box-shadow: 0 0 0 0.2rem rgba(214, 57, 57, 0.2);
}

.chatter-state-text {
    overflow: hidden;
    font-size: 0.9rem;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.chatter-open-controls {
    width: 2rem;
    height: 2rem;
    flex: 0 0 auto;
    margin-left: auto;
}

.chatter-floating-account {
    display: grid;
    gap: 0.1rem;
    min-width: 0;
    line-height: 1.35;
}

.chatter-floating-channel {
    overflow: hidden;
    font-size: 0.92rem;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.chatter-floating-callsign {
    overflow: hidden;
    color: var(--tblr-secondary-color, #667085);
    font-size: 0.78rem;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.chatter-floating-ptt {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.7rem;
    min-height: 4.7rem;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    white-space: normal;
}

.chatter-floating-ptt.btn-danger {
    box-shadow: 0 0.2rem 0.65rem rgba(214, 57, 57, 0.25);
}

.chatter-floating-mic {
    flex: 0 0 auto;
    width: 2rem;
    height: 2rem;
    fill: none;
    stroke: currentColor;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-width: 1.8;
}

.chatter-floating-button-copy {
    display: grid;
    gap: 0.15rem;
    min-width: 0;
    text-align: left;
}

.chatter-floating-button-copy strong {
    font-size: 1rem;
    line-height: 1.2;
}

.chatter-floating-button-copy small {
    font-size: 0.77rem;
    font-weight: 500;
    line-height: 1.2;
}

.chatter-open-panel {
    min-height: 2.75rem;
    white-space: normal;
}
</style>
