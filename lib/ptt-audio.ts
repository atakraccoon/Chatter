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

type WebCodecsWindow = Window & {
    AudioDecoder?: AudioDecoderConstructor;
    EncodedAudioChunk?: EncodedAudioChunkConstructor;
};

type PttAudioCallbacks = {
    onAudioFrame(frame: Uint8Array): void;
    onAudioPacketReceived(codec: 'PCM' | 'Opus'): void;
    onAudioActivity(): void;
    onWarning(message: string): void;
};

const MESHRELAY_PCM = 0x00;
const MESHRELAY_OPUS = 0x10;
const MESHRELAY_SAMPLE_RATE = 32000;
const MESHRELAY_FRAME_SAMPLES = 640;
const WORKLET_URL = '/chatter/ptt-audio-worklet.js';

function resampleMono(input: Float32Array, inputRate: number): Float32Array {
    const output = new Float32Array(MESHRELAY_FRAME_SAMPLES);
    if (input.length === 0 || inputRate <= 0) return output;
    for (let index = 0; index < output.length; index += 1) {
        const position = index * inputRate / MESHRELAY_SAMPLE_RATE;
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

    private decoder: AudioDecoderInstance | undefined;

    private encodedChunk: EncodedAudioChunkConstructor | undefined;

    private decoderTimestamp = 0;

    private opusWarningSent = false;

    private receivedAudioPacket = false;

    private playbackMuted = false;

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
        this.deviceId = stream.getAudioTracks()[0]?.getSettings().deviceId || '';
        this.processor.port.onmessage = (event: MessageEvent<CaptureFrameMessage>) => {
            if (event.data?.type !== 'capture-frame' || !(event.data.samples instanceof Float32Array)) return;
            const samples = resampleMono(event.data.samples, event.data.sampleRate);
            const pcm = floatToPcm16(samples);
            const frame = new Uint8Array(pcm.length + 1);
            frame[0] = MESHRELAY_PCM;
            frame.set(pcm, 1);
            this.callbacks.onAudioFrame(frame);
        };
    }

    static async listMicrophones(): Promise<MediaDeviceInfo[]> {
        if (!navigator.mediaDevices?.enumerateDevices) return [];
        return (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'audioinput');
    }

    static async create(deviceId: string, callbacks: PttAudioCallbacks): Promise<PttAudioEngine> {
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
            await Promise.all([resumePromise, context.audioWorklet.addModule(WORKLET_URL)]);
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
            await engine.configureOpusDecoder();
            return engine;
        } catch (error) {
            stream?.getTracks().forEach((track) => track.stop());
            if (context.state !== 'closed') await context.close();
            throw error;
        }
    }

    private async configureOpusDecoder(): Promise<void> {
        const webCodecs = window as WebCodecsWindow;
        const Decoder = webCodecs.AudioDecoder;
        const EncodedChunk = webCodecs.EncodedAudioChunk;
        if (!Decoder || !EncodedChunk) return;
        try {
            const config = { codec: 'opus', sampleRate: 48000, numberOfChannels: 1 };
            if (!(await Decoder.isConfigSupported(config)).supported) return;
            this.encodedChunk = EncodedChunk;
            this.decoder = new Decoder({
                output: (frame) => this.playDecodedAudio(frame),
                error: (error) => {
                    this.decoder = undefined;
                    this.encodedChunk = undefined;
                    this.opusWarningSent = true;
                    this.callbacks.onWarning(`Incoming MeshRelay Opus audio could not be decoded: ${error.message}`);
                }
            });
            this.decoder.configure(config);
        } catch {
            this.decoder = undefined;
            this.encodedChunk = undefined;
        }
    }

    setCaptureEnabled(enabled: boolean): void {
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
            this.queuePlayback(resampleMono(pcm, MESHRELAY_SAMPLE_RATE));
            return;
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
        if (decoder && decoder.state !== 'closed') {
            try {
                decoder.close();
            } catch {
                // A decoder can close itself after a decode failure.
            }
        }
        this.source.disconnect();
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
            this.queuePlayback(resampleMono(mono, frame.sampleRate));
        } finally {
            frame.close();
        }
    }

    private queuePlayback(samples: Float32Array): void {
        if (this.playbackMuted) return;
        this.callbacks.onAudioActivity();
        const copy = samples.slice();
        this.processor.port.postMessage({ type: 'playback', samples: copy }, [copy.buffer]);
    }
}
