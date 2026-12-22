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
            <span>{{ activeCallsign || username }}</span>
            <span v-if='currentChannelName'> · {{ currentChannelName }}</span>
        </p>

        <button
            v-if='authenticated && microphoneEnabled'
            type='button'
            class='btn btn-lg w-100 chatter-floating-ptt'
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
            @contextmenu.prevent
        >
            {{ floorGranted ? 'Transmitting' : floorRequesting ? 'Requesting…' : 'Hold to talk' }}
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
    gap: 0.5rem;
    width: 100%;
    min-width: 0;
    padding: 0.65rem;
}

.chatter-floating-status {
    display: flex;
    align-items: center;
    gap: 0.45rem;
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
    font-size: 0.82rem;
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
    overflow: hidden;
    color: var(--tblr-secondary-color, #667085);
    font-size: 0.78rem;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.chatter-floating-ptt {
    min-height: 3.6rem;
    touch-action: none;
    user-select: none;
    font-size: 1rem;
    font-weight: 700;
}

.chatter-open-panel {
    min-height: 2.5rem;
    white-space: normal;
}
</style>
