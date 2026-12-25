/**
 * The colors of a recorded video (ticket 2850). The encoder's own RGBA
 * input converts with the standard-definition matrix (BT.601) and says so
 * nowhere in the file, so players that take a video for BT.709 show it
 * faded. A recording is converted to BT.709 here instead, and the file is
 * labeled with it.
 */

/**
 * A frame of RGBA as planar YUV 4:2:0 in BT.709, limited range: `width *
 * height` bytes of Y, then U and V at half the size, each the mean of four
 * pixels. Alpha is ignored; both sides are even.
 */
export function rgbaToYuv709(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  out: Uint8Array = new Uint8Array((width * height * 3) / 2)
): Uint8Array {
  const pixels = width * height;
  let u = pixels;
  let v = pixels + pixels / 4;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; k < 4; k++) {
        const at = (y + (k >> 1)) * width + x + (k & 1);
        const R = rgba[4 * at];
        const G = rgba[4 * at + 1];
        const B = rgba[4 * at + 2];
        out[at] = 16.5 + 0.182586 * R + 0.614231 * G + 0.062007 * B;
        r += R;
        g += G;
        b += B;
      }
      out[u++] = 128.5 - 0.0251609 * r - 0.0846427 * g + 0.1098036 * b;
      out[v++] = 128.5 + 0.1098036 * r - 0.0997337 * g - 0.0100699 * b;
    }
  }
  return out;
}

/** The boxes round the description of the video track, outermost first, and the bytes before each one's children. */
const PATH = [
  ['moov', 8],
  ['trak', 8],
  ['mdia', 8],
  ['minf', 8],
  ['stbl', 8],
  ['stsd', 16],
  ['avc1', 86],
] as const;

/**
 * BT.709 primaries and matrix, limited range, and the sRGB curve, which is
 * what a canvas holds: the codes of ITU-T H.273, the same in both places.
 */
const PRIMARIES = 1;
const TRANSFER = 13;
const MATRIX = 1;

/**
 * An H.264 sequence parameter set with those colors in its VUI, the last
 * part of the set. The set must have none yet, and the encoder writes none.
 */
export function labelSps(sps: Uint8Array): Uint8Array {
  // A 3 after two zeros is only there so that no start code appears.
  const raw = [...sps].filter((b, i) => !(b === 3 && sps[i - 1] === 0 && sps[i - 2] === 0));
  let bits = raw.map(b => b.toString(2).padStart(8, '0')).join('');
  // The set ends in a stop bit and zeros; before it, a 0 that says no VUI follows.
  bits = bits.slice(0, bits.lastIndexOf('1'));
  const byte = (n: number) => n.toString(2).padStart(8, '0');
  bits = bits.slice(0, -1) + '1';
  bits += '00'; // no aspect ratio, no overscan
  bits += '1' + '101' + '0' + '1' + byte(PRIMARIES) + byte(TRANSFER) + byte(MATRIX);
  bits += '000000'; // no chroma place, timing, HRD (two), picture structure or restriction
  bits += '1';
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    const b = parseInt(bits.slice(i, i + 8).padEnd(8, '0'), 2);
    if (b <= 3 && out.at(-1) === 0 && out.at(-2) === 0) out.push(3);
    out.push(b);
  }
  return new Uint8Array(out);
}

/**
 * The MP4 `file` with its colors named, twice: in the video's own header,
 * which Chrome reads, and in a `colr` box, which macOS reads. A file laid
 * out in a way this does not expect is returned as it is: a video with no
 * label is better than none.
 */
export function labelColors(file: Uint8Array): Uint8Array {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const find = (name: string, from: number, to: number): number => {
    for (let at = from; at + 8 <= to; ) {
      const size = view.getUint32(at);
      if (String.fromCharCode(...file.subarray(at + 4, at + 8)) === name) return at;
      if (size < 8) return -1;
      at += size;
    }
    return -1;
  };
  const boxes: number[] = [];
  let from = 0;
  let to = file.length;
  for (const [name, header] of PATH) {
    const at = find(name, from, to);
    if (at < 0) return file;
    boxes.push(at);
    from = at + header;
    to = at + view.getUint32(at);
  }
  // The index stores where the frames are, so they must not move.
  const data = find('mdat', 0, file.length);
  if (data < 0 || data > boxes[0]) return file;

  // `avcC`: six bytes, the length of the one parameter set, and the set.
  const config = find('avcC', from, to);
  if (config < 0 || (file[config + 13] & 31) !== 1) return file;
  const start = config + 16;
  const end = start + view.getUint16(config + 14);
  const sps = labelSps(file.subarray(start, end));
  const letters = [...'colrnclx'].map(c => c.charCodeAt(0));
  const colr = [0, 0, 0, 19, ...letters, 0, PRIMARIES, 0, TRANSFER, 0, MATRIX, 0];

  const longer = sps.length - (end - start);
  const out = new Uint8Array(file.length + longer + colr.length);
  out.set(file.subarray(0, start));
  out.set(sps, start);
  out.set(file.subarray(end, to), start + sps.length);
  out.set(colr, to + longer);
  out.set(file.subarray(to), to + longer + colr.length);
  const sizes = new DataView(out.buffer);
  sizes.setUint16(config + 14, sps.length);
  sizes.setUint32(config, view.getUint32(config) + longer);
  for (const at of boxes) sizes.setUint32(at, view.getUint32(at) + longer + colr.length);
  return out;
}
