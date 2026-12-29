type SinkableContext = AudioContext & {
    setSinkId?: (deviceId: string) => Promise<void>;
};

type SinkableAudio = HTMLAudioElement & {
    setSinkId?: (deviceId: string) => Promise<void>;
};

/** Route the worklet's playback without changing its microphone input. */
export class AudioOutputRouter {
    private readonly context: AudioContext;

    private readonly processor: AudioWorkletNode;

    private element: SinkableAudio | undefined;

    private destination: MediaStreamAudioDestinationNode | undefined;

    private closed = false;

    constructor(context: AudioContext, processor: AudioWorkletNode) {
        this.context = context;
        this.processor = processor;
    }

    get supported(): boolean {
        const context = this.context as SinkableContext;
        if (typeof context.setSinkId === 'function') return true;
        return typeof HTMLMediaElement !== 'undefined'
            && typeof (HTMLMediaElement.prototype as SinkableAudio).setSinkId === 'function'
            && typeof this.context.createMediaStreamDestination === 'function';
    }

    async select(deviceId: string): Promise<void> {
        if (this.closed) throw new Error('Voice audio is no longer active.');
        const context = this.context as SinkableContext;
        if (typeof context.setSinkId === 'function') {
            await context.setSinkId(deviceId);
            return;
        }

        // The ordinary Web Audio destination already follows the system default.
        if (!deviceId && !this.element) return;
        if (!this.supported) throw new Error('This browser uses the system audio output.');

        if (!deviceId) {
            this.processor.connect(this.context.destination);
            this.releaseElement();
            return;
        }
        if (this.element) {
            await this.element.setSinkId?.(deviceId);
            return;
        }

        // Some browsers expose setSinkId on media elements, but not AudioContext.
        const destination = this.context.createMediaStreamDestination();
        const element = document.createElement('audio') as SinkableAudio;
        element.autoplay = true;
        element.setAttribute('playsinline', '');
        element.srcObject = destination.stream;
        try {
            if (!element.setSinkId) throw new Error('Output selection is unavailable.');
            await element.setSinkId(deviceId);
            if (this.closed) throw new Error('Voice audio is no longer active.');
            this.processor.connect(destination);
            await element.play();
            if (this.closed) throw new Error('Voice audio is no longer active.');
            this.processor.disconnect(this.context.destination);
            this.destination = destination;
            this.element = element;
        } catch (error) {
            try { this.processor.disconnect(destination); } catch { /* It may not have been connected. */ }
            element.pause();
            element.srcObject = null;
            destination.stream.getTracks().forEach((track) => track.stop());
            throw error;
        }
    }

    close(): void {
        this.closed = true;
        this.releaseElement();
    }

    private releaseElement(): void {
        if (this.destination) {
            try { this.processor.disconnect(this.destination); } catch { /* Already disconnected. */ }
            this.destination.stream.getTracks().forEach((track) => track.stop());
        }
        this.element?.pause();
        if (this.element) this.element.srcObject = null;
        this.element = undefined;
        this.destination = undefined;
    }
}
