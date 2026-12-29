import { OpusDecoder } from 'opus-decoder';

export async function createOpusPlayback() {
    const decoder = new OpusDecoder({
        sampleRate: 48000,
        channels: 1,
        streamCount: 1,
        coupledStreamCount: 0,
        channelMappingTable: [0]
    });
    await decoder.ready;
    return {
        decode(frame) {
            const decoded = decoder.decodeFrame(frame);
            return { samples: decoded.channelData[0], sampleRate: decoded.sampleRate };
        },
        close() {
            decoder.free();
        }
    };
}
