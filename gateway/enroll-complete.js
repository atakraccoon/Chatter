/* global BroadcastChannel, window, document, fetch, URLSearchParams, history, setTimeout */

(() => {
    const statusElement = document.getElementById('handoff-status');
    const setStatus = (message) => {
        if (statusElement) statusElement.textContent = message;
    };
    const channel = typeof BroadcastChannel === 'function'
        ? new BroadcastChannel('cloudtak-chatter-enrollment-v1')
        : undefined;
    const report = (message) => {
        channel?.postMessage(message);
        try {
            if (window.opener) window.opener.postMessage(message, window.location.origin);
        } catch {
            // BroadcastChannel is the preferred same-origin handoff.
        }
    };
    const fragment = window.location.hash.slice(1);
    history.replaceState(null, '', window.location.pathname);
    const params = new URLSearchParams(fragment);
    const enrollment = {
        agency: params.get('agency') || '',
        username: params.get('username') || '',
        credential: params.get('credential') || ''
    };
    if (!enrollment.agency || !enrollment.username || !enrollment.credential) {
        setStatus('The one-time enrollment code is missing. Return to Chatter and try again.');
        report({ type: 'chatter-enrollment-error', message: 'The MeshRelay enrollment code was missing.' });
        channel?.close();
        return;
    }

    void fetch('/chatter/device/claim', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(enrollment)
    }).then(async (response) => {
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.message || 'MeshRelay enrollment could not be completed.');
        const message = {
            type: 'chatter-device-ready',
            agency: result.agency,
            username: result.username
        };
        setStatus('MeshRelay is connected to Chatter. You can return to the CloudTAK tab.');
        report(message);
        channel?.close();
        setTimeout(() => window.close(), 600);
    }).catch((error) => {
        const message = error instanceof Error ? error.message : 'MeshRelay enrollment could not be completed.';
        setStatus(message);
        report({ type: 'chatter-enrollment-error', message });
        channel?.close();
    });
})();
