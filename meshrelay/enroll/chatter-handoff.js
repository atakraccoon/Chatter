/* global window, document, URL, URLSearchParams */

(() => {
    const code = document.getElementById('enroll-qr');
    const actions = document.querySelector('.enroll-actions');
    const origin = document.body.dataset.chatterOrigin || '';
    if (!code || !actions || !origin) return;

    let chatterOrigin;
    try {
        const parsed = new URL(origin);
        if (parsed.protocol !== 'https:' || parsed.origin !== origin) return;
        chatterOrigin = parsed.origin;
    } catch {
        return;
    }

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'enroll-btn';
    button.textContent = 'Continue to Chatter';
    button.addEventListener('click', () => {
        button.disabled = true;
        button.textContent = 'Opening Chatter…';
        const handoff = new URL('/chatter/enroll/complete', chatterOrigin);
        handoff.hash = new URLSearchParams({
            agency: code.dataset.agency || '',
            username: code.dataset.username || '',
            credential: code.dataset.code || ''
        }).toString();
        window.location.replace(handoff.toString());
    }, { once: true });
    actions.prepend(button);
})();
