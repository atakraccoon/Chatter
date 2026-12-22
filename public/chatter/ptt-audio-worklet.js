/* global AudioWorkletProcessor, registerProcessor, sampleRate */

class ChatterPttAudioProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.captureEnabled = false;
        this.captureFrameLength = Math.max(1, Math.round(sampleRate / 50));
        this.captureFrame = new Float32Array(this.captureFrameLength);
        this.captureOffset = 0;
        this.playbackCapacity = 32000 * 2;
        this.playbackSamples = new Float32Array(this.playbackCapacity);
        this.playbackRead = 0;
        this.playbackWrite = 0;
        this.playbackCount = 0;
        this.playbackPhase = 0;
        this.playbackStarted = false;
        this.playbackMuted = false;
        this.port.onmessage = (event) => {
            if (event.data?.type === 'capture') {
                this.captureEnabled = event.data.enabled === true;
                if (!this.captureEnabled) this.captureOffset = 0;
            } else if (event.data?.type === 'playback-mute') {
                this.playbackMuted = event.data.muted === true;
                if (this.playbackMuted) this.clearPlayback();
            } else if (event.data?.type === 'playback' && event.data.samples instanceof Float32Array) {
                this.enqueuePlayback(event.data.samples);
            }
        };
    }

    clearPlayback() {
        this.playbackRead = 0;
        this.playbackWrite = 0;
        this.playbackCount = 0;
        this.playbackPhase = 0;
        this.playbackStarted = false;
    }

    enqueuePlayback(samples) {
        if (this.playbackMuted) return;
        for (const sample of samples) {
            if (this.playbackCount === this.playbackCapacity) {
                this.playbackRead = (this.playbackRead + 1) % this.playbackCapacity;
                this.playbackCount -= 1;
            }
            this.playbackSamples[this.playbackWrite] = sample;
            this.playbackWrite = (this.playbackWrite + 1) % this.playbackCapacity;
            this.playbackCount += 1;
        }
    }

    capture(inputChannels) {
        if (!this.captureEnabled || inputChannels.length === 0 || inputChannels[0].length === 0) return;
        const left = inputChannels[0];
        const right = inputChannels[1];
        for (let index = 0; index < left.length; index += 1) {
            const mono = right ? (left[index] + right[index]) * 0.5 : left[index];
            this.captureFrame[this.captureOffset] = mono;
            this.captureOffset += 1;
            if (this.captureOffset === this.captureFrameLength) {
                const frame = this.captureFrame.slice();
                this.port.postMessage({
                    type: 'capture-frame',
                    sampleRate,
                    samples: frame
                }, [frame.buffer]);
                this.captureFrame = new Float32Array(this.captureFrameLength);
                this.captureOffset = 0;
            }
        }
    }

    play(output) {
        if (this.playbackMuted) return;
        if (!this.playbackStarted && this.playbackCount >= 1920) {
            this.playbackStarted = true;
        }
        if (!this.playbackStarted) return;

        const step = 32000 / sampleRate;
        let index = 0;
        for (; index < output.length; index += 1) {
            if (this.playbackCount < 2) {
                this.playbackStarted = false;
                this.playbackPhase = 0;
                break;
            }
            const next = (this.playbackRead + 1) % this.playbackCapacity;
            output[index] = this.playbackSamples[this.playbackRead] * (1 - this.playbackPhase)
                + this.playbackSamples[next] * this.playbackPhase;
            this.playbackPhase += step;
            while (this.playbackPhase >= 1) {
                this.playbackRead = (this.playbackRead + 1) % this.playbackCapacity;
                this.playbackCount -= 1;
                this.playbackPhase -= 1;
            }
        }
        for (; index < output.length; index += 1) output[index] = 0;
    }

    process(inputs, outputs) {
        const outputChannels = outputs[0] || [];
        for (const output of outputChannels) output.fill(0);
        this.capture(inputs[0] || []);
        if (outputChannels[0]) this.play(outputChannels[0]);
        return true;
    }
}

registerProcessor('chatter-ptt-audio', ChatterPttAudioProcessor);
