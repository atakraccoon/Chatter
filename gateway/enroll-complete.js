(() => {
    const statusElement = document.getElementById('handoff-status');
    const setStatus = (message) => {
        if (statusElement) statusElement.textContent = message;
    };
    let attemptId = '';
    try {
        attemptId = sessionStorage.getItem('cloudtak-chatter-enrollment-attempt') || '';
        sessionStorage.removeItem('cloudtak-chatter-enrollment-attempt');
    } catch {
        // The main Chatter tab reports the popup as incomplete if storage is blocked.
    }
    const validAttempt = /^[A-Za-z0-9_-]{20,64}$/.test(attemptId);
    const channel = validAttempt && typeof BroadcastChannel === 'function'
        ? new BroadcastChannel(`cloudtak-chatter-enrollment-v1:${attemptId}`)
        : undefined;
    const fragment = window.location.hash.slice(1);
    history.replaceState(null, '', window.location.pathname);
    const report = (message) => {
        channel?.postMessage({ ...message, attemptId });
        try {
            if (window.opener) window.opener.postMessage({ ...message, attemptId }, window.location.origin);
        } catch {
            // BroadcastChannel is the preferred same-origin handoff.
        }
    };
    if (!validAttempt) {
        setStatus('The secure Chatter enrollment state is missing. Return to Chatter and start the sign-in again.');
        return;
    }
    const params = new URLSearchParams(fragment);
    const enrollment = {
        agency: params.get('agency') || '',
        username: params.get('username') || '',
        credential: params.get('credential') || ''
    };
    if (!enrollment.agency || !enrollment.username || !enrollment.credential) {
        setStatus('The one-time enrollment code is missing. Return to Chatter and try again.');
        report({ type: 'chatter-enrollment-error', message: 'The MeshRelay enrollment code was missing.' });
        setTimeout(() => channel?.close(), 100);
        return;
    }

    const message = {
        type: 'chatter-enrollment-code',
        ...enrollment
    };
    setStatus('Sending the one-time code to your signed-in CloudTAK tab…');
    report(message);
    setTimeout(() => {
        channel?.close();
        window.close();
    }, 600);
})();
