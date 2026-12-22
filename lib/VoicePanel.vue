<script setup lang='ts'>
import { onMounted } from 'vue';
import {
    activeCallsign,
    agency,
    authenticated,
    audioStatus,
    busy,
    callsign,
    canPushToTalk,
    changeMicrophone,
    channels,
    clearState,
    configLoaded,
    connectToMeshRelay,
    currentChannel,
    deviceAvailable,
    enableMicrophone,
    enrollmentUrl,
    floorGranted,
    floorRequesting,
    floorStatus,
    initializeChatterSession,
    microphoneBusy,
    microphoneEnabled,
    microphones,
    pendingChannel,
    pttHeld,
    releasePtt,
    selectedChannel,
    selectedMicrophone,
    signInWithOrganization,
    startPtt,
    status,
    switchChannel,
    username
} from './chatter-session.js';

onMounted(initializeChatterSession);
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
                        <div class='text-muted mt-1'>
                            {{ audioStatus }}
                        </div>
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

.chatter-session-status,
.chatter-card,
.chatter-card p,
.form-hint,
.background-guidance {
    overflow-wrap: anywhere;
}

.chatter-card p {
    line-height: 1.45;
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
    min-height: 4rem;
    touch-action: none;
    user-select: none;
    font-weight: 600;
}

.background-guidance summary {
    cursor: pointer;
}

@media (max-width: 640px) {
    .chatter-panel {
        gap: 0.75rem;
        padding: 0.625rem;
    }

    .account-summary {
        grid-template-columns: minmax(0, 1fr);
    }

    .account-summary div:last-child {
        grid-column: auto;
    }

    .chatter-heading,
    .account-heading,
    .ptt-heading {
        align-items: flex-start;
    }

    .chatter-card .card-header {
        flex-wrap: wrap;
    }

    .chatter-card .card-body {
        padding: 0.875rem;
    }

    .signin-form .form-control,
    .signin-form .form-select,
    .signin-form .btn,
    .ptt-body .btn {
        min-height: 2.75rem;
    }
}

@media (max-height: 640px) {
    .chatter-panel {
        gap: 0.625rem;
        padding-block: 0.75rem;
    }
}
</style>
