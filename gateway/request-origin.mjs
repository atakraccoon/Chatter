/**
 * Check that a browser request came from the CloudTAK origin.
 *
 * Standalone deployments can pin CHATTER_ALLOWED_ORIGIN. Marketplace installs
 * do not have a per-site environment editor, so they use the original Host and
 * HTTPS scheme forwarded by Caddy. The gateway is only published on loopback;
 * Caddy is the public entry point for /chatter/*.
 */
export function isSameCloudTakOrigin(request, configuredOrigin = '') {
    const origin = request?.headers?.origin;
    if (typeof origin !== 'string' || !origin) return false;

    const fetchSite = request.headers['sec-fetch-site'];
    if (fetchSite && fetchSite !== 'same-origin') return false;

    if (configuredOrigin) return origin === configuredOrigin;

    const forwardedProtoHeader = request.headers['x-forwarded-proto'];
    const forwardedProto = typeof forwardedProtoHeader === 'string'
        ? forwardedProtoHeader.split(',', 1)[0].trim().toLowerCase()
        : '';
    const host = request.headers.host;
    if (forwardedProto !== 'https' || typeof host !== 'string' || !host) return false;

    try {
        const parsedOrigin = new URL(origin);
        const expectedOrigin = new URL(`https://${host}`);
        return parsedOrigin.protocol === 'https:'
            && parsedOrigin.origin === origin
            && parsedOrigin.origin === expectedOrigin.origin
            && !parsedOrigin.username
            && !parsedOrigin.password;
    } catch {
        return false;
    }
}

const mobileOrigins = new Set(['capacitor://localhost', 'https://localhost', 'http://localhost']);

export function cloudTakMobileOrigin(request) {
    const origin = request?.headers?.origin;
    return mobileOrigins.has(origin) ? origin : undefined;
}

const mobileRoutes = new Map([
    ['/config', ['GET']],
    ['/admin/config', ['GET', 'PUT']],
    ['/device/login', ['POST']],
    ['/device/enroll-code', ['POST']],
    ['/device/claim', ['POST']],
    ['/enrollment/start', ['POST']],
    ['/ptt-audio-worklet.js', ['GET']]
]);

export function mobileHttpRoute(url) {
    if (typeof url !== 'string' || !url.startsWith('/chatter/mobile/')) return undefined;
    const path = url.slice('/chatter/mobile'.length);
    const methods = mobileRoutes.get(path);
    return methods ? { url: `/chatter${path}`, methods } : undefined;
}
