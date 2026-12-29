type Listener = { remove(): Promise<void> };

type PreferencesBridge = {
    get(options: { key: string }): Promise<{ value: string | null }>;
    set(options: { key: string; value: string }): Promise<void>;
    remove(options: { key: string }): Promise<void>;
};

type NativeBridge = {
    isNativePlatform?(): boolean;
    Plugins?: {
        Preferences?: PreferencesBridge;
        App?: {
            addListener(event: 'appStateChange', handler: (state: { isActive: boolean }) => void): Promise<Listener>;
        };
        Browser?: {
            open(options: { url: string }): Promise<void>;
            addListener(event: 'browserFinished', handler: () => void): Promise<Listener>;
        };
    };
};

function bridge(): NativeBridge | undefined {
    return (globalThis as { Capacitor?: NativeBridge }).Capacitor;
}

export function isMobileApp(): boolean {
    return bridge()?.isNativePlatform?.() === true;
}

async function preference(key: string): Promise<string | null> {
    const preferences = bridge()?.Plugins?.Preferences;
    if (preferences) return (await preferences.get({ key })).value;
    if (isMobileApp()) throw new Error('Chatter could not read the CloudTAK app session.');
    return window.localStorage.getItem(`CapacitorStorage.${key}`);
}

export async function readCloudTAKToken(): Promise<string> {
    let token;
    try {
        token = await preference('token');
    } catch {
        throw new Error('Chatter could not read the CloudTAK sign-in session. Sign in again and reopen Chatter.');
    }
    if (!token) throw new Error('Sign in to CloudTAK before connecting Chatter.');
    return token;
}

export async function cloudTAKOrigin(): Promise<string> {
    if (!isMobileApp()) return window.location.origin;
    const serverUrl = await preference('serverUrl');
    try {
        const url = new URL(serverUrl || '');
        if (url.protocol === 'https:' && !url.username && !url.password
            && url.pathname === '/' && !url.search && !url.hash) return url.origin;
    } catch {
        // The mobile app serves its own interface from a local address.
    }
    throw new Error('Connect the CloudTAK app to your server’s HTTPS address before opening Chatter.');
}

export function mobileDeviceKey(origin: string, username: string): string {
    return `cloudtak-chatter-device-v1:${origin}:${encodeURIComponent(username)}`;
}

export async function readMobileDevice(origin: string, username: string): Promise<string | undefined> {
    if (!username) return undefined;
    return (await preference(mobileDeviceKey(origin, username))) || undefined;
}

export async function saveMobileDevice(origin: string, username: string, token?: string): Promise<void> {
    const preferences = bridge()?.Plugins?.Preferences;
    if (!preferences || !username) return;
    const key = mobileDeviceKey(origin, username);
    if (token) await preferences.set({ key, value: token });
    else await preferences.remove({ key });
}

export async function watchMobileApp(
    onActive: (active: boolean) => void,
    onBrowserFinished: () => void
): Promise<() => void> {
    const app = bridge()?.Plugins?.App;
    const browser = bridge()?.Plugins?.Browser;
    const listeners = await Promise.allSettled([
        app?.addListener('appStateChange', ({ isActive }) => onActive(isActive)),
        browser?.addListener('browserFinished', onBrowserFinished)
    ]);
    return () => {
        for (const listener of listeners) {
            if (listener.status === 'fulfilled') void listener.value?.remove().catch(() => {});
        }
    };
}

export async function openMobileBrowser(url: URL): Promise<void> {
    const browser = bridge()?.Plugins?.Browser;
    if (!browser) throw new Error('This CloudTAK app build cannot open MeshRelay organization sign-in.');
    await browser.open({ url: url.href });
}
