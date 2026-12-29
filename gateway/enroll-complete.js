(() => {
    const statusElement = document.getElementById('handoff-status');
    const setStatus = (message) => {
        if (statusElement) statusElement.textContent = message;
    };
    const mobileStorageKey = 'cloudtak-chatter-mobile-enrollment';
    const fragment = window.location.hash.slice(1);
    history.replaceState(null, '', window.location.pathname);
    const params = new URLSearchParams(fragment);
    const enrollment = {
        agency: params.get('agency') || '',
        username: params.get('username') || '',
        credential: params.get('credential') || ''
    };
    async function mobileRequest(action, body) {
        const response = await fetch(`/chatter/enroll/mobile/${action}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || 'Chatter enrollment expired.');
        return result;
    }
    if (document.body.hasAttribute('data-chatter-mobile-launch')) {
        void (async () => {
            try {
                const ticket = params.get('ticket') || '';
                if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) throw new Error('Start sign-in in the CloudTAK app.');
                const result = await mobileRequest('start', { ticket });
                sessionStorage.setItem(mobileStorageKey, ticket);
                window.location.replace(result.enrollUrl);
            } catch (error) {
                setStatus(error instanceof Error ? error.message : 'Start sign-in again in the CloudTAK app.');
            }
        })();
        return;
    }
    let mobileTicket = '';
    let attemptId = '';
    try {
        mobileTicket = sessionStorage.getItem(mobileStorageKey) || '';
        sessionStorage.removeItem(mobileStorageKey);
        attemptId = sessionStorage.getItem('cloudtak-chatter-enrollment-attempt') || '';
        sessionStorage.removeItem('cloudtak-chatter-enrollment-attempt');
    } catch {
        // The main Chatter tab reports the popup as incomplete if storage is blocked.
    }
    if (mobileTicket) {
        void (async () => {
            try {
                if (!enrollment.agency || !enrollment.username || !enrollment.credential) {
                    throw new Error('MeshRelay did not return the one-time code. Start sign-in again in the CloudTAK app.');
                }
                await mobileRequest('complete', { ticket: mobileTicket, ...enrollment });
                setStatus('Enrollment received. Close this screen to return to Chatter in the CloudTAK app.');
            } catch (error) {
                setStatus(error instanceof Error ? error.message : 'Return to Chatter and start sign-in again.');
            }
        })();
        return;
    }
    const validAttempt = /^[A-Za-z0-9_-]{20,64}$/.test(attemptId);
    const channel = validAttempt && typeof BroadcastChannel === 'function'
        ? new BroadcastChannel(`cloudtak-chatter-enrollment-v1:${attemptId}`)
        : undefined;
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
