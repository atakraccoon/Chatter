import { AudioOutputRouter } from './audio-output.js';

type CaptureFrameMessage = {
    type: 'capture-frame';
    sampleRate: number;
    samples: Float32Array;
};

type DecodedAudioFrame = {
    numberOfFrames: number;
    numberOfChannels: number;
    sampleRate: number;
    copyTo(destination: Float32Array, options: { planeIndex: number; format: 'f32-planar' }): void;
    close(): void;
};

type AudioDecoderInstance = {
    state: 'unconfigured' | 'configured' | 'closed';
    configure(config: { codec: string; sampleRate: number; numberOfChannels: number }): void;
    decode(chunk: object): void;
    reset(): void;
    close(): void;
};

type AudioDecoderConstructor = {
    new (init: { output(frame: DecodedAudioFrame): void; error(error: Error): void }): AudioDecoderInstance;
    isConfigSupported(config: { codec: string; sampleRate: number; numberOfChannels: number }): Promise<{ supported: boolean }>;
};

type EncodedAudioChunkConstructor = new (init: { type: 'key'; timestamp: number; data: ArrayBuffer }) => object;

type EncodedCaptureChunk = {
    byteLength: number;
    copyTo(destination: Uint8Array): void;
};

type AudioEncoderInstance = {
    state: 'unconfigured' | 'configured' | 'closed';
    configure(config: typeof OPUS_CAPTURE_CONFIG): void;
    encode(data: object): void;
    close(): void;
};

type AudioEncoderConstructor = {
    new (init: { output(chunk: EncodedCaptureChunk): void; error(error: Error): void }): AudioEncoderInstance;
    isConfigSupported(config: typeof OPUS_CAPTURE_CONFIG): Promise<{ supported: boolean }>;
};

type AudioDataConstructor = new (init: {
    format: 'f32';
    sampleRate: number;
    numberOfFrames: number;
    numberOfChannels: number;
    timestamp: number;
    data: Float32Array;
}) => { close(): void };

type WebCodecsWindow = Window & {
    AudioDecoder?: AudioDecoderConstructor;
    EncodedAudioChunk?: EncodedAudioChunkConstructor;
    AudioEncoder?: AudioEncoderConstructor;
    AudioData?: AudioDataConstructor;
};

type PttAudioCallbacks = {
    onAudioFrame(frame: Uint8Array): void;
    onAudioPacketReceived(codec: 'PCM' | 'Opus'): void;
    onAudioActivity(): void;
    onWarning(message: string): void;
};

type OpusPlayback = {
    decode(frame: Uint8Array): { samples?: Float32Array; sampleRate: number };
    close(): void;
};

export type OpusPlaybackFactory = () => Promise<OpusPlayback>;

const MESHRELAY_PCM = 0x00;
const MESHRELAY_OPUS = 0x10;
const MESHRELAY_SAMPLE_RATE = 32000;
const MESHRELAY_FRAME_SAMPLES = 640;
const OPUS_CAPTURE_RATE = 16000;
const OPUS_CAPTURE_SAMPLES = 320;
const OPUS_CAPTURE_CONFIG = {
    codec: 'opus',
    sampleRate: OPUS_CAPTURE_RATE,
    numberOfChannels: 1,
    bitrate: 24000,
    opus: { frameDuration: 20000, complexity: 5 }
};
const WORKLET_URL = '/chatter/ptt-audio-worklet.js';

function resampleMono(input: Float32Array, inputRate: number, length = MESHRELAY_FRAME_SAMPLES, outputRate = MESHRELAY_SAMPLE_RATE): Float32Array {
    const output = new Float32Array(length);
    if (input.length === 0 || inputRate <= 0) return output;
    for (let index = 0; index < output.length; index += 1) {
        const position = index * inputRate / outputRate;
        const leftIndex = Math.min(Math.floor(position), input.length - 1);
        const rightIndex = Math.min(leftIndex + 1, input.length - 1);
        const fraction = Math.min(position - leftIndex, 1);
        output[index] = input[leftIndex] * (1 - fraction) + input[rightIndex] * fraction;
    }
    return output;
}

function floatToPcm16(samples: Float32Array): Uint8Array {
    const output = new Uint8Array(samples.length * 2);
    const view = new DataView(output.buffer);
    for (let index = 0; index < samples.length; index += 1) {
        const bounded = Math.max(-1, Math.min(1, samples[index]));
        const integer = bounded < 0 ? Math.round(bounded * 32768) : Math.round(bounded * 32767);
        view.setInt16(index * 2, integer, true);
    }
    return output;
}

export class PttAudioEngine {
    private readonly context: AudioContext;

    private readonly stream: MediaStream;

    private readonly source: MediaStreamAudioSourceNode;

    private readonly processor: AudioWorkletNode;

    private readonly callbacks: PttAudioCallbacks;

    private readonly output: AudioOutputRouter;

    private decoder: AudioDecoderInstance | undefined;

    private encodedChunk: EncodedAudioChunkConstructor | undefined;

    private opusPlayback: OpusPlayback | undefined;

    private decoderTimestamp = 0;

    private opusWarningSent = false;

    private receivedAudioPacket = false;

    private playbackMuted = false;

    private captureEnabled = false;

    private captureGeneration = 0;

    private captureTimestamp = 0;

    private captureEncoder: AudioEncoderInstance | undefined;

    private captureEncoderType: AudioEncoderConstructor | undefined;

    private captureAudioDataType: AudioDataConstructor | undefined;

    readonly deviceId: string;

    private constructor(
        context: AudioContext,
        stream: MediaStream,
        source: MediaStreamAudioSourceNode,
        processor: AudioWorkletNode,
        callbacks: PttAudioCallbacks
    ) {
        this.context = context;
        this.stream = stream;
        this.source = source;
        this.processor = processor;
        this.callbacks = callbacks;
        this.output = new AudioOutputRouter(context, processor);
        this.deviceId = stream.getAudioTracks()[0]?.getSettings().deviceId || '';
        this.processor.port.onmessage = (event: MessageEvent<CaptureFrameMessage>) => {
            if (!this.captureEnabled || event.data?.type !== 'capture-frame' || !(event.data.samples instanceof Float32Array)) return;
            this.sendCapturedAudio(event.data.samples, event.data.sampleRate);
        };
    }

    static async listMicrophones(): Promise<MediaDeviceInfo[]> {
        if (!navigator.mediaDevices?.enumerateDevices) return [];
        return (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'audioinput');
    }

    static async create(
        deviceId: string,
        callbacks: PttAudioCallbacks,
        workletUrl = WORKLET_URL,
        opusFactory?: OpusPlaybackFactory
    ): Promise<PttAudioEngine> {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
            throw new Error('Microphone access requires a secure HTTPS CloudTAK page and a browser with media capture support.');
        }
        if (typeof AudioWorkletNode === 'undefined') {
            throw new Error('This browser does not support the low-latency audio processor Chatter needs.');
        }

        const context = new AudioContext();
        const resumePromise = context.resume().catch(() => {});
        let stream: MediaStream | undefined;
        try {
            const audio: MediaTrackConstraints = {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true
            };
            if (deviceId) audio.deviceId = { exact: deviceId };
            stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
            stream.getAudioTracks().forEach((track) => {
                track.addEventListener('mute', () => {
                    callbacks.onWarning('The browser or device paused microphone capture. Bring Chatter to the foreground and check microphone settings.');
                });
                track.addEventListener('unmute', () => {
                    callbacks.onWarning('Microphone capture resumed.');
                });
                track.addEventListener('ended', () => {
                    callbacks.onWarning('The microphone is no longer available. Enable it again to use push-to-talk.');
                }, { once: true });
            });
            await Promise.all([resumePromise, context.audioWorklet.addModule(workletUrl)]);
            if (context.state === 'suspended') await context.resume().catch(() => {});
            const processor = new AudioWorkletNode(context, 'chatter-ptt-audio', {
                numberOfInputs: 1,
                numberOfOutputs: 1,
                outputChannelCount: [1],
                channelCount: 1,
                channelCountMode: 'explicit'
            });
            const source = context.createMediaStreamSource(stream);
            source.connect(processor);
            processor.connect(context.destination);

            const engine = new PttAudioEngine(context, stream, source, processor, callbacks);
            await Promise.all([engine.configureOpusDecoder(opusFactory), engine.configureOpusCapture()]);
            return engine;
        } catch (error) {
            stream?.getTracks().forEach((track) => track.stop());
            if (context.state !== 'closed') await context.close();
            throw error;
        }
    }

    private async configureOpusDecoder(opusFactory?: OpusPlaybackFactory): Promise<void> {
        const webCodecs = window as WebCodecsWindow;
        const Decoder = webCodecs.AudioDecoder;
        const EncodedChunk = webCodecs.EncodedAudioChunk;
        if (Decoder && EncodedChunk) {
            let decoder: AudioDecoderInstance | undefined;
            try {
                const config = { codec: 'opus', sampleRate: 48000, numberOfChannels: 1 };
                if ((await Decoder.isConfigSupported(config)).supported) {
                    decoder = new Decoder({
                        output: (frame) => this.playDecodedAudio(frame),
                        error: (error) => {
                            this.decoder = undefined;
                            this.encodedChunk = undefined;
                            this.opusWarningSent = true;
                            this.callbacks.onWarning(`Incoming MeshRelay Opus audio could not be decoded: ${error.message}`);
                        }
                    });
                    decoder.configure(config);
                    this.decoder = decoder;
                    this.encodedChunk = EncodedChunk;
                    return;
                }
            } catch {
                if (decoder && decoder.state !== 'closed') {
                    try { decoder.close(); } catch { /* The browser may have closed it already. */ }
                }
            }
        }
        if (opusFactory) {
            try {
                this.opusPlayback = await opusFactory();
            } catch {
                // Some browsers block WebAssembly; incoming Opus will report a warning.
            }
        }
    }

    private async configureOpusCapture(): Promise<void> {
        const { AudioEncoder: Encoder, AudioData: AudioDataType } = window as WebCodecsWindow;
        if (!Encoder || !AudioDataType) return;
        try {
            if (!(await Encoder.isConfigSupported(OPUS_CAPTURE_CONFIG)).supported) return;
            this.captureEncoderType = Encoder;
            this.captureAudioDataType = AudioDataType;
        } catch {
            // PCM remains available when the browser cannot encode Opus.
        }
    }

    private closeCaptureEncoder(): void {
        const encoder = this.captureEncoder;
        this.captureEncoder = undefined;
        if (encoder && encoder.state !== 'closed') {
            try { encoder.close(); } catch { /* An encoder can close after an error. */ }
        }
    }

    private disableOpusCapture(): void {
        this.captureEncoderType = undefined;
        this.captureAudioDataType = undefined;
        this.closeCaptureEncoder();
        this.callbacks.onWarning('The browser could not encode Opus. Chatter is using PCM audio.');
    }

    private sendCapturedAudio(samples: Float32Array, sampleRate: number): void {
        const encoder = this.captureEncoder;
        const AudioDataType = this.captureAudioDataType;
        if (encoder?.state === 'configured' && AudioDataType) {
            try {
                const data = new AudioDataType({
                    format: 'f32',
                    sampleRate: OPUS_CAPTURE_RATE,
                    numberOfFrames: OPUS_CAPTURE_SAMPLES,
                    numberOfChannels: 1,
                    timestamp: this.captureTimestamp,
                    data: resampleMono(samples, sampleRate, OPUS_CAPTURE_SAMPLES, OPUS_CAPTURE_RATE)
                });
                this.captureTimestamp += 20000;
                try { encoder.encode(data); } finally { data.close(); }
                return;
            } catch {
                this.disableOpusCapture();
            }
        }
        const pcm = floatToPcm16(resampleMono(samples, sampleRate));
        const frame = new Uint8Array(pcm.length + 1);
        frame[0] = MESHRELAY_PCM;
        frame.set(pcm, 1);
        this.callbacks.onAudioFrame(frame);
    }

    setCaptureEnabled(enabled: boolean): void {
        if (this.captureEnabled === enabled) return;
        this.captureEnabled = enabled;
        this.captureGeneration += 1;
        this.closeCaptureEncoder();
        if (enabled && this.captureEncoderType && this.captureAudioDataType) {
            const generation = this.captureGeneration;
            try {
                const encoder = new this.captureEncoderType({
                    output: (chunk) => {
                        if (!this.captureEnabled || this.captureGeneration !== generation || this.captureEncoder !== encoder
                            || chunk.byteLength < 1 || chunk.byteLength > 4000) return;
                        const frame = new Uint8Array(chunk.byteLength + 1);
                        frame[0] = MESHRELAY_OPUS;
                        chunk.copyTo(frame.subarray(1));
                        this.callbacks.onAudioFrame(frame);
                    },
                    error: () => {
                        if (this.captureGeneration === generation && this.captureEncoder === encoder) this.disableOpusCapture();
                    }
                });
                this.captureEncoder = encoder;
                this.captureTimestamp = 0;
                encoder.configure(OPUS_CAPTURE_CONFIG);
            } catch {
                this.disableOpusCapture();
            }
        }
        this.processor.port.postMessage({ type: 'capture', enabled });
    }

    setPlaybackMuted(muted: boolean): void {
        if (this.playbackMuted === muted) return;
        this.playbackMuted = muted;
        this.processor.port.postMessage({ type: 'playback-mute', muted });
        if (!muted || !this.decoder || this.decoder.state !== 'configured') return;

        try {
            // Drop frames already queued in WebCodecs when PTT begins so they
            // cannot emerge as delayed sidetone after the user starts talking.
            this.decoder.reset();
            this.decoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 });
            this.decoderTimestamp = 0;
        } catch {
            this.decoder = undefined;
            this.encodedChunk = undefined;
            this.opusWarningSent = true;
            this.callbacks.onWarning('Incoming Opus audio needs a microphone restart after push-to-talk was muted.');
        }
    }

    async resume(): Promise<void> {
        if (this.context.state !== 'running' && this.context.state !== 'closed') await this.context.resume();
    }

    get outputSelectionSupported(): boolean {
        return this.output.supported;
    }

    async setOutputDevice(deviceId: string): Promise<void> {
        await this.output.select(deviceId);
    }

    receiveMeshRelayPacket(packet: ArrayBuffer): void {
        const bytes = new Uint8Array(packet);
        if (bytes.length < 9 || (bytes[0] !== MESHRELAY_PCM && bytes[0] !== MESHRELAY_OPUS)) return;
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const usernameLength = view.getUint16(1);
        const audioLengthOffset = 3 + usernameLength;
        if (audioLengthOffset + 4 > bytes.length) return;
        const audioLength = view.getInt32(audioLengthOffset);
        const audioStart = audioLengthOffset + 4;
        if (audioLength < 1 || audioLength > 4000 || audioStart + audioLength !== bytes.length) return;

        if (!this.receivedAudioPacket) {
            this.receivedAudioPacket = true;
            this.callbacks.onAudioPacketReceived(bytes[0] === MESHRELAY_PCM ? 'PCM' : 'Opus');
        }
        if (this.playbackMuted) return;

        if (bytes[0] === MESHRELAY_PCM) {
            if (audioLength % 2 !== 0) return;
            const pcm = new Float32Array(audioLength / 2);
            for (let index = 0; index < pcm.length; index += 1) {
                pcm[index] = view.getInt16(audioStart + index * 2, true) / 32768;
            }
            this.queuePlayback(pcm);
            return;
        }

        if (this.opusPlayback) {
            try {
                const { samples, sampleRate } = this.opusPlayback.decode(bytes.subarray(audioStart));
                if (samples?.length) this.queueDecodedSamples(samples, sampleRate);
                return;
            } catch {
                this.callbacks.onWarning('Chatter could not decode an incoming MeshRelay Opus packet.');
                return;
            }
        }
        const decoder = this.decoder;
        const EncodedChunk = this.encodedChunk;
        if (!decoder || !EncodedChunk) {
            if (!this.opusWarningSent) {
                this.opusWarningSent = true;
                this.callbacks.onWarning('This browser can send voice but cannot decode incoming MeshRelay Opus audio. Use a browser with WebCodecs Opus AudioDecoder support.');
            }
            return;
        }
        const encoded = bytes.slice(audioStart);
        try {
            decoder.decode(new EncodedChunk({
                type: 'key',
                timestamp: this.decoderTimestamp,
                data: encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength) as ArrayBuffer
            }));
            this.decoderTimestamp += 20000;
        } catch {
            this.decoder = undefined;
            this.encodedChunk = undefined;
            this.opusWarningSent = true;
            this.callbacks.onWarning('The browser rejected an incoming MeshRelay Opus frame.');
        }
    }

    close(): void {
        this.setCaptureEnabled(false);
        const decoder = this.decoder;
        this.decoder = undefined;
        this.encodedChunk = undefined;
        this.opusPlayback?.close();
        this.opusPlayback = undefined;
        if (decoder && decoder.state !== 'closed') {
            try {
                decoder.close();
            } catch {
                // A decoder can close itself after a decode failure.
            }
        }
        this.source.disconnect();
        this.output.close();
        this.processor.disconnect();
        this.stream.getTracks().forEach((track) => track.stop());
        if (this.context.state !== 'closed') void this.context.close();
    }

    private playDecodedAudio(frame: DecodedAudioFrame): void {
        try {
            if (this.playbackMuted) return;
            const mono = new Float32Array(frame.numberOfFrames);
            if (frame.numberOfChannels === 1) {
                frame.copyTo(mono, { planeIndex: 0, format: 'f32-planar' });
            } else {
                const channel = new Float32Array(frame.numberOfFrames);
                for (let plane = 0; plane < frame.numberOfChannels; plane += 1) {
                    frame.copyTo(channel, { planeIndex: plane, format: 'f32-planar' });
                    for (let index = 0; index < mono.length; index += 1) mono[index] += channel[index] / frame.numberOfChannels;
                }
            }
            this.queueDecodedSamples(mono, frame.sampleRate);
        } finally {
            frame.close();
        }
    }

    private queueDecodedSamples(samples: Float32Array, sampleRate: number): void {
        const length = Math.round(samples.length * MESHRELAY_SAMPLE_RATE / sampleRate);
        if (length > 0) this.queuePlayback(resampleMono(samples, sampleRate, length));
    }

    private queuePlayback(samples: Float32Array): void {
        if (this.playbackMuted) return;
        this.callbacks.onAudioActivity();
        const copy = samples.slice();
        this.processor.port.postMessage({ type: 'playback', samples: copy }, [copy.buffer]);
    }
}
