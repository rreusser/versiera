/**
 * The H.264 encoder a recording uses (ticket 2702): `h264-mp4-encoder`,
 * a WebAssembly build of minih264 with an MP4 writer. Its browser bundle
 * is one script that holds its own wasm and sets `window.HME`; it is
 * served from the site as an asset (the site loads nothing from other
 * websites) and loaded by a script tag the first time a video is
 * recorded. This module is imported dynamically, so no page pays for it.
 *
 * Frames are encoded on the main thread, one call a frame; the file is
 * built in the wasm file system and read from it at the end.
 */
import type * as Encoder from 'h264-mp4-encoder';
import { labelColors, rgbaToYuv709 } from './color.js';
import encoderUrl from 'h264-mp4-encoder/embuild/dist/h264-mp4-encoder.web.js?url';

type EncoderModule = typeof Encoder;

let loading: Promise<EncoderModule> | null = null;

function loadEncoder(doc: Document): Promise<EncoderModule> {
  const win = doc.defaultView as (Window & { HME?: EncoderModule }) | null;
  loading ??= new Promise<EncoderModule>((resolve, reject) => {
    if (win?.HME) return resolve(win.HME);
    const script = doc.createElement('script');
    script.src = encoderUrl;
    script.onload = () =>
      win?.HME ? resolve(win.HME) : reject(new Error('The video encoder did not start.'));
    script.onerror = () => reject(new Error('The video encoder could not be loaded.'));
    doc.head.append(script);
  }).catch(e => {
    // A failed load is tried again by the next recording.
    loading = null;
    throw e;
  });
  return loading;
}

export interface Mp4Options {
  /** In pixels; both even. */
  width: number;
  height: number;
  fps: number;
  /** The quantization parameter, 10 (best) to 51. */
  qp: number;
}

/** A file being written: frames in order, then `finish` for its bytes. */
export interface Mp4Stream {
  /** Add a frame: `width * height * 4` bytes of RGBA; alpha is ignored. */
  addFrame(rgba: Uint8Array | Uint8ClampedArray): void;
  /** The file. The stream is closed. */
  finish(): Uint8Array;
  /** Drop the file and free the encoder. Safe after `finish`. */
  close(): void;
}

const FILE = 'recording.mp4';

export async function createMp4Stream(doc: Document, options: Mp4Options): Promise<Mp4Stream> {
  const { width, height } = options;
  if (width % 2 !== 0 || height % 2 !== 0) {
    throw new Error(`A video's size is even on both sides, not ${width} by ${height}.`);
  }
  const encoder = await (await loadEncoder(doc)).createH264MP4Encoder();
  encoder.outputFilename = FILE;
  encoder.width = width;
  encoder.height = height;
  encoder.frameRate = options.fps;
  encoder.quantizationParameter = options.qp;
  encoder.initialize();
  const yuv = new Uint8Array((width * height * 3) / 2);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try {
      encoder.delete();
    } catch {
      // Freed already.
    }
  };
  return {
    addFrame: rgba => encoder.addFrameYuv(rgbaToYuv709(rgba, width, height, yuv)),
    finish() {
      try {
        encoder.finalize();
        // `readFile` gives a view of the wasm heap, which `delete` frees: copy it.
        return labelColors(new Uint8Array(encoder.FS.readFile(FILE)));
      } finally {
        close();
      }
    },
    close,
  };
}
