/** Periodically check the CloudTAK identity for an established voice session. */
export function monitorCloudTakSession({ verify, token, username, onInvalid, intervalMs = 60000,
    schedule = setInterval, cancel = clearInterval }) {
    let active = true;
    let checking = false;
    let credential = token;
    const timer = schedule(async () => {
        if (!active || checking) return;
        checking = true;
        try {
            const current = await verify(credential);
            if (active && current.cloudTakUsername !== username) onInvalid();
        } catch (error) {
            // An expired or revoked session must not continue using voice.
            // A temporary CloudTAK outage is retried on the next interval.
            if (active && error?.status === 401) onInvalid();
        } finally {
            checking = false;
        }
    }, intervalMs);
    timer?.unref?.();
    return () => {
        active = false;
        credential = undefined;
        cancel(timer);
    };
}
