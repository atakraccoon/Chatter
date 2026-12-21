<script setup lang='ts'>
import { computed, onBeforeUnmount, ref } from 'vue';

type GatewayMessage = {
    type?: string;
    message?: string;
    voiceAvailable?: boolean;
    channels?: ChannelOption[];
    currentChannel?: number;
    channel?: number;
};

type ChannelOption = {
    id: number;
    name: string;
};

const agency = ref('');
const username = ref('');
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
let socket: WebSocket | undefined;

const canSignIn = computed(() => !busy.value && !authenticated.value);

function gatewayUrl(): string {
    const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${scheme}//${window.location.host}/chatter/ws`;
}

function switchChannel(): void {
    if (!authenticated.value || pendingChannel.value !== undefined) return;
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

function signIn(): void {
    if (!canSignIn.value) return;
    const enteredAgency = agency.value;
    const enteredUsername = username.value;
    let transientPassword = password.value;
    if (!enteredAgency.trim() || !enteredUsername.trim() || !transientPassword) {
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
    } catch {
        transientPassword = '';
        busy.value = false;
        status.value = 'Could not open the Chatter sign-in connection.';
        return;
    }

    socket.addEventListener('open', () => {
        const currentSocket = socket;
        if (!currentSocket || currentSocket.readyState !== WebSocket.OPEN) {
            transientPassword = '';
            busy.value = false;
            status.value = 'Chatter sign-in connection closed before login.';
            return;
        }
        currentSocket.send(JSON.stringify({
            type: 'login',
            agency: enteredAgency,
            username: enteredUsername,
            password: transientPassword
        }));
        transientPassword = '';
    }, { once: true });

    socket.addEventListener('message', (event: MessageEvent<string>) => {
        let reply: GatewayMessage;
        try {
            reply = JSON.parse(event.data) as GatewayMessage;
        } catch {
            status.value = 'Chatter returned an unreadable sign-in response.';
            busy.value = false;
            socket?.close();
            return;
        }

        if (reply.type === 'authenticated') {
            authenticated.value = true;
            busy.value = false;
            status.value = reply.voiceAvailable
                ? 'MeshRelay account authenticated.'
                : 'MeshRelay session connected. Loading agency channels; audio is not available yet.';
        } else if (reply.type === 'channels') {
            if (reply.channels) channels.value = reply.channels;
            if (typeof reply.currentChannel === 'number') currentChannel.value = reply.currentChannel;
            pendingChannel.value = undefined;
            selectedChannel.value = currentChannel.value === undefined ? '' : String(currentChannel.value);
            const joinedChannel = channels.value.find((channel) => channel.id === currentChannel.value);
            status.value = joinedChannel
                ? `Connected to ${joinedChannel.name}.`
                : 'MeshRelay session connected. Agency channels loaded; audio is not available yet.';
        } else if (reply.type === 'channel-switching') {
            pendingChannel.value = reply.channel;
            const targetChannel = channels.value.find((channel) => channel.id === reply.channel);
            status.value = targetChannel ? 'Switching to ' + targetChannel.name + '…' : 'Switching MeshRelay channels…';
        } else if (reply.type === 'channel-error') {
            pendingChannel.value = undefined;
            selectedChannel.value = currentChannel.value === undefined ? '' : String(currentChannel.value);
            status.value = reply.message || 'MeshRelay could not change channels.';
        } else if (reply.type === 'session-error') {
            authenticated.value = false;
            busy.value = false;
            channels.value = [];
            currentChannel.value = undefined;
            selectedChannel.value = '';
            pendingChannel.value = undefined;
            status.value = reply.message || 'The MeshRelay session disconnected. Sign in again.';
            socket?.close();
        } else {
            busy.value = false;
            authenticated.value = false;
            channels.value = [];
            currentChannel.value = undefined;
            selectedChannel.value = '';
            pendingChannel.value = undefined;
            status.value = reply.message || 'MeshRelay sign-in failed.';
        }
    });

    socket.addEventListener('error', () => {
        transientPassword = '';
        if (!authenticated.value) {
            busy.value = false;
            status.value = 'Chatter sign-in transport is unavailable. Check the gateway and HTTPS proxy.';
        }
    });

    socket.addEventListener('close', () => {
        transientPassword = '';
        busy.value = false;
        if (!authenticated.value && status.value === 'Checking your MeshRelay account…') {
            status.value = 'Chatter closed the sign-in connection before returning a result.';
        } else if (authenticated.value) {
            authenticated.value = false;
            channels.value = [];
            currentChannel.value = undefined;
            selectedChannel.value = '';
            pendingChannel.value = undefined;
            status.value = 'Chatter session closed. Sign in again to reconnect.';
        }
    });
}

function clearState(): void {
    password.value = '';
    passwordVisible.value = false;
    channels.value = [];
    currentChannel.value = undefined;
    selectedChannel.value = '';
    pendingChannel.value = undefined;
    authenticated.value = false;
    busy.value = false;
    socket?.close();
    socket = undefined;
    status.value = 'Signed out. Enter your regular MeshRelay phone-account credentials.';
}

onBeforeUnmount(() => {
    password.value = '';
    passwordVisible.value = false;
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
                Clear sign-in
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
                :disabled='!authenticated || pendingChannel !== undefined'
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

        <aside
            class='signin-status'
            role='status'
            aria-live='polite'
        >
            <strong>Account sign-in</strong>
            <span>{{ status }}</span>
            <span v-if='authenticated'>
                Audio and push-to-talk controls are not available yet.
            </span>
        </aside>
    </section>
</template>

<style scoped>
.cloudtak-voice-panel {
    display: grid;
    gap: 0.9rem;
    padding: 1rem;
}

.cloudtak-voice-panel h2 {
    margin: 0;
    font-size: 1.125rem;
}

.signin-form {
    display: grid;
    gap: 0.65rem;
    max-width: 28rem;
}

.signin-form label {
    font-weight: 600;
}

.account-note {
    margin: 0;
    color: var(--bs-secondary-color, #6c757d);
}

.signin-form input,
.cloudtak-voice-button {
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

.password-toggle:disabled {
    cursor: not-allowed;
    opacity: 0.65;
}

.signin-form input:disabled,
.cloudtak-voice-button:disabled {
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

.channel-control {
    display: grid;
    gap: 0.5rem;
    max-width: 28rem;
}

.channel-control label {
    font-weight: 600;
}

.channel-control select {
    min-height: 2.75rem;
    padding: 0.65rem 0.8rem;
    border: 1px solid var(--bs-border-color, #adb5bd);
    border-radius: 0.45rem;
    font: inherit;
}

.channel-control select:disabled {
    cursor: not-allowed;
    opacity: 0.65;
}

.channel-roster ul {
    margin: 0;
    padding-inline-start: 1.25rem;
}
</style>
