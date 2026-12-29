import { AudioOutputRouter } from './audio-output.js';

type GuestAudioFrameMessage = {
    type: 'capture-frame';
    sampleRate: number;
    samples: Float32Array;
};

type GuestDecodedFrame = {
    numberOfFrames: number;
    numberOfChannels: number;
    sampleRate: number;
    copyTo(destination: Float32Array, options: { planeIndex: number; format: 'f32-planar' }): void;
    close(): void;
};

type GuestEncodedChunk = {
    byteLength: number;
    copyTo(destination: Uint8Array): void;
};

type GuestAudioEncoderInstance = {
    state: 'unconfigured' | 'configured' | 'closed';
    configure(config: { codec: string; sampleRate: number; numberOfChannels: number; bitrate: number; opus: { frameDuration: number; complexity: number } }): void;
    encode(data: object): void;
    flush(): Promise<void>;
    close(): void;
};

type GuestAudioDecoderInstance = {
    state: 'unconfigured' | 'configured' | 'closed';
    configure(config: { codec: string; sampleRate: number; numberOfChannels: number }): void;
    decode(chunk: object): void;
    close(): void;
};

type GuestAudioEncoderConstructor = {
    new (init: { output(chunk: GuestEncodedChunk): void; error(error: Error): void }): GuestAudioEncoderInstance;
    isConfigSupported(config: object): Promise<{ supported: boolean }>;
};

type GuestAudioDecoderConstructor = {
    new (init: { output(frame: GuestDecodedFrame): void; error(error: Error): void }): GuestAudioDecoderInstance;
    isConfigSupported(config: object): Promise<{ supported: boolean }>;
};

type GuestAudioDataConstructor = new (init: {
    format: 'f32';
    sampleRate: number;
    numberOfFrames: number;
    numberOfChannels: number;
    timestamp: number;
    data: Float32Array;
}) => { close(): void };

type GuestEncodedAudioChunkConstructor = new (init: { type: 'key'; timestamp: number; data: ArrayBuffer }) => object;

type GuestWebCodecsWindow = Window & {
    AudioEncoder?: GuestAudioEncoderConstructor;
    AudioDecoder?: GuestAudioDecoderConstructor;
    AudioData?: GuestAudioDataConstructor;
    EncodedAudioChunk?: GuestEncodedAudioChunkConstructor;
};

export type GuestAudioCallbacks = {
    onAudioFrame(frame: Uint8Array): void;
    onAudioActivity(sender: string): void;
    onWarning(message: string): void;
};

const OPUS_RATE = 16000;
const OPUS_FRAME = 320;
const PLAYBACK_RATE = 32000;
const WORKLET_URL = '/chatter/ptt-audio-worklet.js';
const ENCODER_CONFIG = {
    codec: 'opus',
    sampleRate: OPUS_RATE,
    numberOfChannels: 1,
    bitrate: 24000,
    opus: { frameDuration: 20000, complexity: 5 }
};
const DECODER_CONFIG = { codec: 'opus', sampleRate: OPUS_RATE, numberOfChannels: 1 };

function resample(input: Float32Array, inputRate: number, outputRate: number): Float32Array {
    if (inputRate === outputRate) return input.slice();
    const outputLength = Math.max(1, Math.round(input.length * outputRate / inputRate));
    const output = new Float32Array(outputLength);
    const step = inputRate / outputRate;
    for (let index = 0; index < output.length; index += 1) {
        const position = index * step;
        const left = Math.min(Math.floor(position), input.length - 1);
        const right = Math.min(left + 1, input.length - 1);
        const fraction = position - left;
        output[index] = input[left] * (1 - fraction) + input[right] * fraction;
    }
    return output;
}

export class GuestAudioEngine {
    private readonly context: AudioContext;

    private readonly stream: MediaStream;

    private readonly source: MediaStreamAudioSourceNode;

    private readonly processor: AudioWorkletNode;

    private readonly callbacks: GuestAudioCallbacks;

    private readonly output: AudioOutputRouter;

    private readonly encoder: GuestAudioEncoderInstance;

    private readonly AudioDataType: GuestAudioDataConstructor;

    private readonly EncodedChunkType: GuestEncodedAudioChunkConstructor;

    private readonly decoders = new Map<string, { decoder: GuestAudioDecoderInstance; timestamp: number }>();

    private encodeTimestamp = 0;

    private encodeBuffer = new Float32Array(OPUS_FRAME);

    private encodeFill = 0;

    private captureEnabled = false;

    private playbackMuted = false;

    readonly deviceId: string;

    private constructor(
        context: AudioContext,
        stream: MediaStream,
        source: MediaStreamAudioSourceNode,
        processor: AudioWorkletNode,
        encoder: GuestAudioEncoderInstance,
        AudioDataType: GuestAudioDataConstructor,
        EncodedChunkType: GuestEncodedAudioChunkConstructor,
        callbacks: GuestAudioCallbacks
    ) {
        this.context = context;
        this.stream = stream;
        this.source = source;
        this.processor = processor;
        this.encoder = encoder;
        this.AudioDataType = AudioDataType;
        this.EncodedChunkType = EncodedChunkType;
        this.callbacks = callbacks;
        this.output = new AudioOutputRouter(context, processor);
        this.deviceId = stream.getAudioTracks()[0]?.getSettings().deviceId || '';
        this.processor.port.onmessage = (event: MessageEvent<GuestAudioFrameMessage>) => {
            if (event.data?.type !== 'capture-frame' || !(event.data.samples instanceof Float32Array)) return;
            this.encodeSamples(resample(event.data.samples, event.data.sampleRate, OPUS_RATE));
        };
    }

    static async create(deviceId: string, callbacks: GuestAudioCallbacks, workletUrl = WORKLET_URL): Promise<GuestAudioEngine> {
        const webCodecs = window as GuestWebCodecsWindow;
        const Encoder = webCodecs.AudioEncoder;
        const Decoder = webCodecs.AudioDecoder;
        const AudioDataType = webCodecs.AudioData;
        const EncodedChunkType = webCodecs.EncodedAudioChunk;
        if (!Encoder || !Decoder || !AudioDataType || !EncodedChunkType) {
            throw new Error('This browser does not support the MeshRelay guest Opus audio codec. Use a current Chrome or Safari browser.');
        }
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') {
            throw new Error('MeshRelay guest audio requires a secure HTTPS page and browser microphone support.');
        }

        const context = new AudioContext({ latencyHint: 'interactive' });
        let stream: MediaStream | undefined;
        let encoder: GuestAudioEncoderInstance | undefined;
        try {
            const resumePromise = context.resume().catch(() => {});
            const audio: MediaTrackConstraints = {
                channelCount: 1,
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true
            };
            if (deviceId) audio.deviceId = { exact: deviceId };
            stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
            const [encodeSupport, decodeSupport] = await Promise.all([
                Encoder.isConfigSupported(ENCODER_CONFIG),
                Decoder.isConfigSupported(DECODER_CONFIG),
                resumePromise,
                context.audioWorklet.addModule(workletUrl)
            ]);
            if (!encodeSupport.supported || !decodeSupport.supported) {
                throw new Error('This device cannot encode and decode guest Opus audio. Try a MeshRelay account sign-in.');
            }
            if (context.state === 'suspended') await context.resume();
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
            encoder = new Encoder({
                output: (chunk) => {
                    const frame = new Uint8Array(1 + chunk.byteLength);
                    frame[0] = 0xb0;
                    chunk.copyTo(frame.subarray(1));
                    callbacks.onAudioFrame(frame);
                },
                error: (error) => callbacks.onWarning(`MeshRelay guest Opus encoding failed: ${error.message}`)
            });
            encoder.configure(ENCODER_CONFIG);
            return new GuestAudioEngine(context, stream, source, processor, encoder, AudioDataType, EncodedChunkType, callbacks);
        } catch (error) {
            stream?.getTracks().forEach((track) => track.stop());
            if (encoder && encoder.state !== 'closed') encoder.close();
            if (context.state !== 'closed') await context.close();
            throw error;
        }
    }

    setCaptureEnabled(enabled: boolean): void {
        this.captureEnabled = enabled;
        if (!enabled) {
            this.encodeFill = 0;
            this.encodeBuffer = new Float32Array(OPUS_FRAME);
        }
        this.processor.port.postMessage({ type: 'capture', enabled });
    }

    setPlaybackMuted(muted: boolean): void {
        this.playbackMuted = muted;
        this.processor.port.postMessage({ type: 'playback-mute', muted });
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

    receiveGuestPacket(packet: ArrayBuffer, currentChannel: number | undefined, ownCallsign: string): void {
        const bytes = new Uint8Array(packet);
        if (bytes.length < 9 || bytes[0] !== 0xa0) return;
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const channel = view.getUint32(1);
        let offset = 5;
        const senderLength = view.getUint16(offset);
        offset += 2;
        if (offset + senderLength + 2 > bytes.length) return;
        const sender = new TextDecoder().decode(bytes.subarray(offset, offset + senderLength));
        offset += senderLength;
        const agencyLength = view.getUint16(offset);
        offset += 2 + agencyLength;
        if (offset >= bytes.length || (currentChannel !== undefined && channel !== currentChannel)
            || sender === ownCallsign) return;
        const webCodecs = window as GuestWebCodecsWindow;
        const Decoder = webCodecs.AudioDecoder;
        if (!Decoder || !webCodecs.EncodedAudioChunk) return;
        let entry = this.decoders.get(sender);
        if (!entry) {
            const created = new Decoder({
                output: (frame) => {
                    try {
                        if (this.playbackMuted) return;
                        const mono = new Float32Array(frame.numberOfFrames);
                        if (frame.numberOfChannels === 1) {
                            frame.copyTo(mono, { planeIndex: 0, format: 'f32-planar' });
                        } else {
                            const plane = new Float32Array(frame.numberOfFrames);
                            for (let index = 0; index < frame.numberOfChannels; index += 1) {
                                frame.copyTo(plane, { planeIndex: index, format: 'f32-planar' });
                                for (let sample = 0; sample < mono.length; sample += 1) mono[sample] += plane[sample] / frame.numberOfChannels;
                            }
                        }
                        const playback = resample(mono, frame.sampleRate, PLAYBACK_RATE);
                        this.processor.port.postMessage({ type: 'playback', samples: playback }, [playback.buffer]);
                        this.callbacks.onAudioActivity(sender);
                    } finally {
                        frame.close();
                    }
                },
                error: (error) => this.callbacks.onWarning(`Incoming guest audio from ${sender} could not be decoded: ${error.message}`)
            });
            created.configure(DECODER_CONFIG);
            entry = { decoder: created, timestamp: 0 };
            this.decoders.set(sender, entry);
        }
        const encoded = bytes.slice(offset);
        try {
            entry.decoder.decode(new this.EncodedChunkType({
                type: 'key',
                timestamp: entry.timestamp,
                data: encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength) as ArrayBuffer
            }));
            entry.timestamp += 20000;
        } catch {
            this.callbacks.onWarning(`Incoming guest audio from ${sender} was rejected by the browser.`);
        }
    }

    close(): void {
        this.setCaptureEnabled(false);
        for (const { decoder } of this.decoders.values()) {
            if (decoder.state !== 'closed') {
                try { decoder.close(); } catch { /* Decoder may already be closed after a decode failure. */ }
            }
        }
        this.decoders.clear();
        if (this.encoder.state !== 'closed') {
            try { this.encoder.close(); } catch { /* Encoder may already be closed after a codec failure. */ }
        }
        this.source.disconnect();
        this.output.close();
        this.processor.disconnect();
        this.stream.getTracks().forEach((track) => track.stop());
        if (this.context.state !== 'closed') void this.context.close();
    }

    private encodeSamples(samples: Float32Array): void {
        if (!this.captureEnabled || this.encoder.state !== 'configured') return;
        for (let offset = 0; offset < samples.length;) {
            const count = Math.min(OPUS_FRAME - this.encodeFill, samples.length - offset);
            this.encodeBuffer.set(samples.subarray(offset, offset + count), this.encodeFill);
            this.encodeFill += count;
            offset += count;
            if (this.encodeFill !== OPUS_FRAME) continue;
            const frameSamples = new Float32Array(OPUS_FRAME);
            frameSamples.set(this.encodeBuffer);
            const data = new this.AudioDataType({
                format: 'f32',
                sampleRate: OPUS_RATE,
                numberOfFrames: OPUS_FRAME,
                numberOfChannels: 1,
                timestamp: this.encodeTimestamp,
                data: frameSamples
            });
            this.encodeTimestamp += 20000;
            try { this.encoder.encode(data); } finally { data.close(); }
            this.encodeBuffer = new Float32Array(OPUS_FRAME);
            this.encodeFill = 0;
        }
    }
}
