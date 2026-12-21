<template>
    <section
        class='cloudtak-voice-panel'
        aria-labelledby='voice-title'
    >
        <h2 id='voice-title'>
            Chatter
        </h2>

        <p>
            Sign in with a regular MeshRelay phone account. Your MeshRelay credentials are
            separate from your CloudTAK sign-in.
        </p>

        <form
            class='signin-form'
            @submit.prevent
        >
            <label for='meshrelay-agency'>Agency</label>
            <input
                id='meshrelay-agency'
                type='text'
                autocomplete='organization'
                placeholder='MeshRelay agency'
                disabled
            >

            <label for='meshrelay-username'>Username</label>
            <input
                id='meshrelay-username'
                type='text'
                autocomplete='username'
                placeholder='MeshRelay username'
                disabled
            >

            <label for='meshrelay-password'>Password</label>
            <input
                id='meshrelay-password'
                type='password'
                autocomplete='current-password'
                placeholder='MeshRelay password'
                disabled
            >

            <button
                type='submit'
                class='cloudtak-voice-button'
                disabled
            >
                Sign-in transport unavailable
            </button>
        </form>

        <aside
            class='signin-status'
            role='status'
        >
            <strong>Regular account sign-in is not connected yet.</strong>
            <span>
                MeshRelay's browser guest event is separate from phone-account login, and the
                documented regular-client protocol uses UDP. This plugin still needs an
                authenticated browser transport before it can accept credentials or connect voice.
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

.signin-form input,
.cloudtak-voice-button {
    min-height: 2.75rem;
    padding: 0.65rem 0.8rem;
    border: 1px solid var(--bs-border-color, #adb5bd);
    border-radius: 0.45rem;
    font: inherit;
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
</style>
