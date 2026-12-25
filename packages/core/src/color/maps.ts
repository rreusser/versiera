/*! d3-scale-chromatic (cividis, turbo, sinebow, rainbow) and ColorBrewer
 * (Spectral, RdBu), as Versiera's color maps use them:
 * https://github.com/d3/d3-scale-chromatic (license text from LICENSE,
 * checked 2026-12-13), http://colorbrewer.org/
 *
 * SPDX-License-Identifier: ISC AND Apache-2.0
 *
 * Copyright 2010-2026 Mike Bostock
 *
 * Permission to use, copy, modify, and/or distribute this software for any purpose
 * with or without fee is hereby granted, provided that the above copyright notice
 * and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
 * REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
 * FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
 * INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
 * OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
 * TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
 * THIS SOFTWARE.
 *
 * Apache-Style Software License for ColorBrewer software and ColorBrewer Color Schemes
 *
 * Copyright 2002 Cynthia Brewer, Mark Harrower, and The Pennsylvania State University
 *
 * Licensed under the Apache License, Version 2.0 (the "License"); you may not use
 * this file except in compliance with the License. You may obtain a copy of the
 * License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed
 * under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR
 * CONDITIONS OF ANY KIND, either express or implied. See the License for the
 * specific language governing permissions and limitations under the License.
 *
 * This product includes color specifications and designs developed by
 * Cynthia Brewer (http://colorbrewer.org/).
 */

/**
 * The color maps as functions of t (D40 C3, ticket 1312): their table,
 * their numbers, their WGSL and the same arithmetic in JavaScript.
 *
 * This is the one definition of the maps. Plot's renderer may not
 * import math (the render boundary), so a renderer is handed a map as
 * this file's WGSL inside the module math writes, or as RGBA; plot's
 * own copy (`render/webgpu/colormaps.ts`) was deleted by ticket 2072.
 * The thirteen maps came from that copy with their numbers unchanged
 * (ticket 1312); the wheel (D40 C3, C12) is the fourteenth.
 * `maps.test.ts` pins every map near its reference colors.
 *
 * Sources:
 * - viridis, magma, inferno, plasma: Matt Zucker's polynomial fits to
 *   matplotlib's tables (CC0), within a few /255.
 * - cividis, turbo: d3-scale-chromatic's polynomial approximations
 *   (`interpolateCividis`, `interpolateTurbo`; ISC), expanded to plain
 *   coefficients; they match d3 to rounding. d3's cividis is within
 *   ~13/255 of matplotlib's table at the yellow end; its turbo, Anton
 *   Mikhailov's polynomial, darkens Google's table at the ends.
 * - cubehelix: Green (2011)'s formula with matplotlib's defaults (start
 *   0.5, rotations −1.5, hue 1, gamma 1).
 * - gray: black to white in sRGB.
 * - sinebow, rainbow: d3's cyclic maps (`interpolateSinebow`,
 *   `interpolateRainbow`; ISC): their ends meet, for angles. rainbow is a
 *   cubehelix sweep, gentler and more even in lightness than sinebow.
 * - wheel: the complex field's phase wheel (ticket 0672), unshaded, as a
 *   cyclic map (D40 C3, C12): a second-order Fourier fit in the turn,
 *   `RAINBOW_M1`/`RAINBOW_M2` below, read at `PHASE_WHEEL_ZERO − t`
 *   turns.
 * - ember: Arb's blue/orange phase table (ticket 2236, `arb.ts`),
 *   public domain.
 * - coolwarm: Moreland's endpoints and neutral midpoint, in Oklab (the
 *   conversions of `spaces.ts`).
 * - spectral, rdbu: ColorBrewer's 11-class Spectral and RdBu (Apache
 *   2.0), linear between the stops in sRGB, as matplotlib draws them.
 * - frostfire, redshift, lantern, iris and their `…Light` twins: this
 *   project's own (see `STOPS`).
 * - glacier: this project's own sequential map for a light page (see
 *   `STOPS`).
 *
 * Notices (tickets 1230, 1231): d3-scale-chromatic's ISC notice and
 * ColorBrewer's Apache-2.0 notice are the `/*!` block at the top of
 * this file, which the build keeps. Matt Zucker's fits,
 * https://www.shadertoy.com/view/WlfXRN, are CC0 and need no notice.
 */

import type { Rgba } from './css.js';
import { editDistance } from '../values/closest-name.js';
import { emberRgb } from './arb.js';
import { oklabToSrgb, srgbToOklab, type Vec3 } from './spaces.js';

/**
 * What a map's ends are, for the docs and the picker only (D40 C3): no
 * behavior is keyed on it. A cyclic map's two ends are the same color,
 * so `fract(t)` repeats it with no seam; every map clamps t to [0, 1]
 * (ticket 2083).
 */
export type ColorMapKind = 'sequential' | 'cyclic' | 'diverging';

/** One built-in map: its short name, its function's name, and its kind. */
export interface ColorMapEntry {
  /** The map's name, `colormap(t, name)`'s string, and the WGSL `color_<name>`. */
  readonly name: string;
  /**
   * The map's function before D64 M5 (`interpolateViridis`): removed, and
   * kept here only so the resolver can name its replacement,
   * `colormap(t, 'viridis')`. A map added after D64 has none.
   */
  readonly fn?: string;
  readonly kind: ColorMapKind;
}

/**
 * The built-in maps, in D40 C3's order (sequential, cyclic, diverging).
 * A map's index is its position here, and `color_map` takes it; nothing
 * else depends on the order. A map is read as `colormap(t, name)` (D64
 * M1); each removed function name is written here and nowhere else.
 */
export const COLOR_MAPS = [
  { name: 'viridis', fn: 'interpolateViridis', kind: 'sequential' },
  { name: 'magma', fn: 'interpolateMagma', kind: 'sequential' },
  { name: 'inferno', fn: 'interpolateInferno', kind: 'sequential' },
  { name: 'plasma', fn: 'interpolatePlasma', kind: 'sequential' },
  { name: 'cividis', fn: 'interpolateCividis', kind: 'sequential' },
  { name: 'turbo', fn: 'interpolateTurbo', kind: 'sequential' },
  { name: 'cubehelix', fn: 'interpolateCubehelixDefault', kind: 'sequential' },
  { name: 'gray', fn: 'interpolateGray', kind: 'sequential' },
  { name: 'glacier', kind: 'sequential' },
  { name: 'wheel', fn: 'interpolateWheel', kind: 'cyclic' },
  { name: 'sinebow', fn: 'interpolateSinebow', kind: 'cyclic' },
  { name: 'rainbow', fn: 'interpolateRainbow', kind: 'cyclic' },
  { name: 'ember', fn: 'interpolateEmber', kind: 'cyclic' },
  { name: 'coolwarm', fn: 'interpolateCoolwarm', kind: 'diverging' },
  { name: 'spectral', fn: 'interpolateSpectral', kind: 'diverging' },
  { name: 'rdbu', fn: 'interpolateRdBu', kind: 'diverging' },
  { name: 'frostfire', fn: 'interpolateFrostfire', kind: 'diverging' },
  { name: 'redshift', fn: 'interpolateRedshift', kind: 'diverging' },
  { name: 'lantern', fn: 'interpolateLantern', kind: 'diverging' },
  { name: 'iris', fn: 'interpolateIris', kind: 'diverging' },
  { name: 'frostfireLight', fn: 'interpolateFrostfireLight', kind: 'diverging' },
  { name: 'redshiftLight', fn: 'interpolateRedshiftLight', kind: 'diverging' },
  { name: 'lanternLight', fn: 'interpolateLanternLight', kind: 'diverging' },
  { name: 'irisLight', fn: 'interpolateIrisLight', kind: 'diverging' },
] as const satisfies readonly ColorMapEntry[];

/**
 * The map functions D64 M5 removed, each with its map's name: the
 * resolver's error names `colormap(t, name)`. A map added since has none.
 */
export const REMOVED_MAP_FUNCTIONS: readonly { readonly fn: string; readonly name: string }[] =
  COLOR_MAPS.flatMap(m => ('fn' in m ? [{ fn: m.fn, name: m.name }] : []));

/** A built-in map's short name. */
export type ColorMapName = (typeof COLOR_MAPS)[number]['name'];

/**
 * Polynomial coefficients `c0`…`c6` per channel, lowest power first:
 * `c0 + t * (c1 + t * (… + t * c6))`. Data, so the WGSL below and
 * `mapColor` read the same numbers.
 */
type Polynomial = 'viridis' | 'magma' | 'inferno' | 'plasma' | 'cividis' | 'turbo';
const POLYNOMIALS: Record<Polynomial, readonly (readonly [number, number, number])[]> = {
  viridis: [
    [0.2777273272234177, 0.005407344544966578, 0.3340998053353061],
    [0.1050930431085774, 1.404613529898575, 1.384590162594685],
    [-0.3308618287255563, 0.214847559468213, 0.09509516302823659],
    [-4.634230498983486, -5.799100973351585, -19.33244095627987],
    [6.228269936347081, 14.17993336680509, 56.69055260068105],
    [4.776384997670288, -13.74514537774601, -65.35303263337234],
    [-5.435455855934631, 4.645852612178535, 26.3124352495832],
  ],
  magma: [
    [-0.002136485053939582, -0.000749655052795221, -0.005386127855323933],
    [0.2516605407371642, 0.6775232436837668, 2.494026599312351],
    [8.353717279216625, -3.577719514958484, 0.3144679030132573],
    [-27.66873308576866, 14.26473078096533, -13.64921318813922],
    [52.17613981234068, -27.94360607168351, 12.94416944238394],
    [-50.76852536473588, 29.04658282127291, 4.23415299384598],
    [18.65570506591883, -11.48977351997711, -5.601961508734096],
  ],
  inferno: [
    [0.0002189403691192265, 0.001651004631001012, -0.01948089843709184],
    [0.1065134194856116, 0.5639564367884091, 3.932712388889277],
    [11.60249308247187, -3.972853965665698, -15.9423941062914],
    [-41.70399613139459, 17.43639888205313, 44.35414519872813],
    [77.162935699427, -33.40235894210092, -81.80730925738993],
    [-71.31942824499214, 32.62606426397723, 73.20951985803202],
    [25.13112622477341, -12.24266895238567, -23.07032500287172],
  ],
  plasma: [
    [0.05873234392399702, 0.02333670892565664, 0.5433401826748754],
    [2.176514634195958, 0.2383834171260182, 0.7539604599784036],
    [-2.689460476458034, -7.455851135738909, 3.110799939717086],
    [6.130348345893603, 42.3461881477227, -28.51885465332158],
    [-11.10743619062271, -82.66631109428045, 60.13984767418263],
    [10.02306557647065, 71.41361770095349, -54.07218655560067],
    [-3.658713842777788, -22.93153465461149, 18.19190778539828],
  ],
  // d3's nested byte-valued polynomial, expanded and divided by 255.
  cividis: [
    [-0.0178039215686, 0.127411764706, 0.318588235294],
    [-0.138588235294, 0.669529411765, 1.73474509804],
    [9.34011764706, 0.207137254902, -9.73501960784],
    [-25.108627451, -0.515529411765, 24.185254902],
    [27.5479215686, 0.692470588235, -25.9409411765],
    [-10.6296862745, -0.264196078431, 9.70850980392],
  ],
  // d3's interpolateTurbo (Mikhailov's polynomial), expanded and divided by 255.
  turbo: [
    [0.135725490196, 0.0914117647059, 0.106666666667],
    [4.59737254902, 2.18560784314, 12.5925490196],
    [-42.3276862745, 4.80521568627, -60.1096862745],
    [130.588705882, -14.0194509804, 109.074509804],
    [-150.566627451, 4.2108627451, -88.5065882353],
    [58.1374509804, 2.77474509804, 26.8182745098],
  ],
};

/** The maps stored as evenly spaced stops, linear in sRGB between them. */
type Stopped =
  | 'spectral'
  | 'rdbu'
  | 'frostfire'
  | 'redshift'
  | 'lantern'
  | 'iris'
  | 'frostfireLight'
  | 'redshiftLight'
  | 'lanternLight'
  | 'irisLight'
  | 'glacier';

/**
 * Stops, sRGB bytes, low end first. `spectral` and `rdbu` are
 * ColorBrewer's 11 classes. The other four are this project's own
 * dark-centered diverging maps (2026-12-16), 33 stops each: two arms in
 * OKLCH from a neutral at lightness 0.2 in the middle to 0.9 at each
 * end, lightness linear in the distance from the middle on both arms, so
 * values of equal size on either side are equally light. Chroma swells
 * to a peak partway and eases toward the end, the hue turns along the
 * arm, and chroma is reduced where sRGB cannot show it. The low end is
 * the cool arm, as `coolwarm`'s is.
 *
 * - frostfire: blue to pale cyan, against red to amber and pale yellow.
 * - redshift: blue against red, one hue per arm.
 * - lantern: teal against amber; told apart with red-green color blindness.
 * - iris: indigo to lilac, against copper to gold.
 *
 * Each has a light-centered twin, `<name>Light`, for a light page: the
 * same hue on each arm at the same lightness, lightness mirrored, from a
 * near-white neutral in the middle (Oklab L 0.96) to 0.32 at each end,
 * linear in the distance on both arms. Chroma rises from zero at the
 * middle to the dark map's peak at the ends, reduced where sRGB cannot
 * show it. A hue is the dark map's at that lightness, held at its first
 * colored stop below, so a warm arm that ends in pale yellow ends here
 * in deep amber-brown. The stops are then smoothed twice by [1, 2, 1]/4,
 * the middle included: a light middle makes the V where the arms meet
 * steep in sRGB, and the lookup table (`map-table.ts`), with no texel at
 * t = ½, would cut it by more than half an 8-bit step.
 *
 * glacier is a sequential map whose low end is light, for a light page
 * (2026-12-19), 33 stops: Oklab lightness linear from 0.97 at t = 0 to
 * 0.28 at t = 1, the hue turning from pale yellow through green and
 * teal to indigo, and chroma rising from 0.03 to a peak of 0.15 past
 * the middle and easing to 0.10. Hue and chroma are smoothed, and the
 * chroma meets the edge of sRGB by a soft minimum, not a clip: a clip
 * puts a corner in a channel that the lookup table would cut.
 */
const STOPS: Record<Stopped, readonly (readonly [number, number, number])[]> = {
  spectral: [
    [158, 1, 66],
    [213, 62, 79],
    [244, 109, 67],
    [253, 174, 97],
    [254, 224, 139],
    [255, 255, 191],
    [230, 245, 152],
    [171, 221, 164],
    [102, 194, 165],
    [50, 136, 189],
    [94, 79, 162],
  ],
  rdbu: [
    [103, 0, 31],
    [178, 24, 43],
    [214, 96, 77],
    [244, 165, 130],
    [253, 219, 199],
    [247, 247, 247],
    [209, 229, 240],
    [146, 197, 222],
    [67, 147, 195],
    [33, 102, 172],
    [5, 48, 97],
  ],
  frostfire: [
    [143, 240, 251],
    [110, 228, 246],
    [73, 214, 241],
    [12, 200, 236],
    [0, 184, 224],
    [0, 168, 212],
    [0, 153, 199],
    [0, 137, 186],
    [0, 122, 174],
    [0, 108, 161],
    [0, 93, 148],
    [0, 79, 135],
    [2, 65, 121],
    [20, 53, 97],
    [25, 42, 72],
    [25, 32, 47],
    [22, 22, 22],
    [47, 25, 23],
    [71, 27, 20],
    [95, 28, 9],
    [113, 35, 0],
    [127, 49, 0],
    [141, 63, 0],
    [155, 76, 0],
    [168, 91, 0],
    [181, 105, 0],
    [194, 120, 0],
    [207, 135, 0],
    [219, 151, 0],
    [230, 167, 0],
    [235, 186, 64],
    [240, 204, 101],
    [245, 222, 135],
  ],
  redshift: [
    [194, 226, 255],
    [167, 214, 255],
    [139, 200, 255],
    [109, 187, 255],
    [82, 172, 251],
    [60, 158, 241],
    [38, 144, 230],
    [19, 130, 216],
    [3, 116, 199],
    [0, 103, 180],
    [5, 90, 160],
    [12, 78, 138],
    [18, 66, 115],
    [22, 55, 91],
    [24, 44, 68],
    [24, 33, 44],
    [22, 22, 22],
    [45, 27, 25],
    [67, 30, 27],
    [90, 33, 29],
    [112, 35, 30],
    [134, 38, 32],
    [155, 43, 34],
    [175, 50, 38],
    [194, 60, 44],
    [212, 72, 53],
    [227, 87, 65],
    [239, 104, 81],
    [250, 123, 98],
    [255, 145, 121],
    [255, 168, 148],
    [255, 190, 174],
    [255, 210, 199],
  ],
  lantern: [
    [163, 239, 229],
    [133, 228, 218],
    [102, 215, 207],
    [66, 203, 197],
    [0, 190, 187],
    [0, 175, 174],
    [0, 159, 161],
    [0, 144, 148],
    [0, 130, 135],
    [0, 115, 122],
    [0, 101, 109],
    [0, 88, 96],
    [0, 74, 83],
    [0, 61, 70],
    [7, 49, 55],
    [19, 35, 39],
    [22, 22, 22],
    [43, 28, 20],
    [63, 35, 14],
    [84, 41, 0],
    [99, 51, 0],
    [114, 62, 0],
    [129, 73, 0],
    [144, 85, 0],
    [159, 97, 0],
    [174, 110, 0],
    [190, 123, 0],
    [205, 137, 0],
    [220, 151, 0],
    [228, 168, 57],
    [236, 184, 90],
    [243, 201, 120],
    [251, 218, 149],
  ],
  iris: [
    [227, 214, 255],
    [215, 196, 255],
    [202, 179, 255],
    [189, 160, 255],
    [176, 144, 250],
    [162, 129, 241],
    [147, 114, 230],
    [133, 101, 216],
    [119, 89, 199],
    [105, 79, 181],
    [91, 69, 160],
    [77, 61, 139],
    [64, 53, 116],
    [52, 46, 92],
    [41, 38, 68],
    [31, 30, 45],
    [22, 22, 22],
    [42, 29, 20],
    [61, 36, 14],
    [80, 43, 1],
    [95, 54, 0],
    [109, 65, 0],
    [124, 77, 0],
    [138, 89, 0],
    [152, 102, 0],
    [167, 115, 0],
    [181, 129, 0],
    [195, 143, 0],
    [207, 158, 24],
    [215, 174, 66],
    [224, 190, 97],
    [232, 206, 126],
    [240, 222, 155],
  ],
  frostfireLight: [
    [0, 47, 109],
    [0, 61, 120],
    [0, 75, 131],
    [0, 88, 143],
    [2, 102, 155],
    [11, 116, 166],
    [30, 130, 175],
    [52, 144, 183],
    [75, 157, 189],
    [97, 170, 196],
    [119, 183, 202],
    [141, 195, 209],
    [163, 207, 216],
    [186, 219, 224],
    [209, 230, 233],
    [229, 240, 241],
    [241, 244, 241],
    [240, 238, 228],
    [232, 225, 206],
    [222, 211, 182],
    [214, 196, 158],
    [206, 181, 134],
    [200, 165, 110],
    [194, 149, 87],
    [188, 133, 64],
    [181, 116, 40],
    [172, 100, 19],
    [161, 85, 6],
    [149, 71, 1],
    [136, 58, 0],
    [123, 45, 0],
    [109, 32, 0],
    [96, 18, 0],
  ],
  redshiftLight: [
    [0, 51, 99],
    [0, 62, 117],
    [0, 73, 135],
    [2, 85, 153],
    [10, 98, 170],
    [26, 111, 182],
    [48, 124, 192],
    [68, 137, 201],
    [88, 151, 209],
    [108, 164, 216],
    [128, 177, 222],
    [149, 190, 227],
    [170, 202, 232],
    [191, 215, 237],
    [212, 228, 242],
    [231, 238, 246],
    [244, 242, 243],
    [247, 234, 231],
    [245, 219, 213],
    [240, 202, 192],
    [235, 184, 172],
    [230, 167, 152],
    [224, 149, 134],
    [217, 132, 115],
    [209, 115, 98],
    [200, 98, 81],
    [191, 80, 64],
    [180, 61, 48],
    [169, 42, 33],
    [155, 22, 20],
    [139, 8, 12],
    [121, 1, 8],
    [102, 0, 7],
  ],
  lanternLight: [
    [0, 58, 67],
    [0, 70, 79],
    [0, 83, 92],
    [0, 96, 104],
    [0, 109, 117],
    [3, 123, 129],
    [15, 137, 141],
    [40, 150, 152],
    [70, 162, 162],
    [97, 173, 172],
    [122, 185, 182],
    [145, 196, 192],
    [167, 208, 203],
    [189, 219, 215],
    [211, 230, 227],
    [230, 240, 238],
    [242, 244, 240],
    [241, 237, 228],
    [233, 225, 207],
    [224, 210, 183],
    [216, 195, 160],
    [208, 180, 136],
    [200, 165, 113],
    [192, 150, 90],
    [184, 135, 65],
    [175, 120, 39],
    [165, 105, 16],
    [152, 92, 3],
    [138, 80, 0],
    [123, 69, 0],
    [109, 58, 0],
    [94, 48, 0],
    [80, 38, 0],
  ],
  irisLight: [
    [53, 14, 130],
    [64, 30, 142],
    [75, 46, 154],
    [87, 60, 165],
    [100, 74, 175],
    [112, 88, 185],
    [125, 102, 194],
    [137, 116, 202],
    [150, 130, 209],
    [164, 145, 215],
    [177, 160, 221],
    [189, 175, 227],
    [202, 190, 232],
    [215, 206, 237],
    [228, 222, 242],
    [239, 236, 246],
    [244, 242, 242],
    [240, 238, 229],
    [231, 226, 208],
    [220, 212, 185],
    [210, 197, 162],
    [201, 183, 139],
    [192, 169, 116],
    [184, 154, 93],
    [176, 139, 69],
    [167, 124, 43],
    [157, 110, 20],
    [145, 97, 6],
    [132, 84, 1],
    [118, 73, 0],
    [104, 62, 0],
    [91, 51, 0],
    [77, 40, 0],
  ],
  glacier: [
    [249, 246, 224],
    [241, 240, 212],
    [232, 234, 201],
    [222, 228, 191],
    [211, 223, 181],
    [199, 218, 173],
    [186, 213, 165],
    [173, 208, 158],
    [158, 203, 153],
    [143, 198, 149],
    [126, 194, 147],
    [108, 188, 146],
    [90, 183, 147],
    [72, 176, 149],
    [57, 169, 151],
    [45, 162, 152],
    [36, 154, 152],
    [29, 146, 152],
    [25, 138, 151],
    [22, 131, 148],
    [20, 123, 146],
    [19, 115, 142],
    [19, 107, 139],
    [18, 100, 135],
    [18, 92, 131],
    [18, 85, 127],
    [19, 77, 122],
    [20, 70, 118],
    [22, 62, 114],
    [23, 54, 110],
    [25, 47, 105],
    [28, 40, 96],
    [29, 33, 88],
  ],
};

/** Cubehelix (Green 2011): its RGB direction matrix and matplotlib's defaults. */
const CUBEHELIX = {
  start: 0.5,
  rotations: -1.5,
  hue: 1,
  r: [-0.14861, 1.78277],
  g: [-0.29227, -0.90649],
  b: [1.97294, 0],
} as const;

/** Moreland's cool-warm endpoints and neutral midpoint, sRGB bytes. */
const COOLWARM: readonly (readonly [number, number, number])[] = [
  [59, 76, 192],
  [221, 221, 221],
  [180, 4, 38],
];

/**
 * The phase wheel (ticket 0672): a second-order Fourier fit in the turn
 * θ, with the complex field's shading as a linear term. Each row here is
 * one column of WGSL's column-major mat3x3f. The color at θ and shading
 * σ is `M1 · (1, 2σ − 1, sin θ) + M2 · (cos θ, sin θ cos θ, cos 2θ)`;
 * the `wheel` map is σ = ½ (unshaded).
 */
export const RAINBOW_M1: readonly (readonly number[])[] = [
  [0.5230851, 0.56637411, 0.46725319],
  [0.12769652, 0.14082407, 0.13691271],
  [-0.25934743, -0.12121582, 0.2348705],
];
export const RAINBOW_M2: readonly (readonly number[])[] = [
  [0.3555664, -0.11472876, -0.01250831],
  [0.15243126, -0.03668075, 0.0765231],
  [-0.00192128, -0.01350681, -0.0036526],
];

/**
 * Where arg w = 0 sits on the wheel, in turns (ticket 0672): positive
 * reals a salmon red, arg π/2 an olive yellow, ±π teal, -π/2
 * purple-blue, the hue rising counter-clockwise, as in Wegert's phase
 * portraits. The `wheel` map reads the fit at PHASE_WHEEL_ZERO - t, so
 * `colormap(arg(w) / 2π, 'wheel')` is the complex field's fill.
 */
export const PHASE_WHEEL_ZERO = -0.04;

// ---- the WGSL, generated from the numbers above ----

/** A WGSL float literal: always with a decimal point. */
const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));
const vec = (v: readonly number[]): string => `vec3f(${v.map(f).join(', ')})`;
const mat3 = (m: readonly (readonly number[])[]): string => `mat3x3f(${m.map(vec).join(', ')})`;

/** `c0 + t * (c1 + t * (…))` for coefficients `c0…cn`, as WGSL. */
function horner(n: number): string {
  let out = `c${n}`;
  for (let i = n - 1; i >= 0; i--) out = `c${i} + t * (${out})`;
  return out;
}

function polynomialWgsl(name: Polynomial): string {
  const c = POLYNOMIALS[name];
  return [
    `fn color_${name}(t: f32) -> vec3f {`,
    ...c.map((v, i) => `  let c${i} = ${vec(v)};`),
    `  return ${horner(c.length - 1)};`,
    '}',
  ].join('\n');
}

/** Linear between evenly spaced stops, in sRGB. */
function stopsWgsl(name: keyof typeof STOPS): string {
  const s = STOPS[name];
  const n = s.length;
  return [
    `fn color_${name}(t: f32) -> vec3f {`,
    `  var s = array<vec3f, ${n}>(`,
    ...s.map(v => `    ${vec(v)},`),
    '  );',
    `  let x = t * ${f(n - 1)};`,
    `  let i = min(u32(x), ${n - 2}u);`,
    '  return mix(s[i], s[i + 1u], x - f32(i)) / 255.0;',
    '}',
  ].join('\n');
}

const { start, rotations, hue } = CUBEHELIX;
const cubehelixWgsl = [
  '// The cubehelix direction for the angle a: shared by cubehelix and rainbow.',
  'fn color_helix(a: f32) -> vec3f {',
  '  let cs = vec2f(cos(a), sin(a));',
  `  return vec3f(dot(cs, vec2f(${CUBEHELIX.r.map(f).join(', ')})), dot(cs, vec2f(${CUBEHELIX.g.map(f).join(', ')})), dot(cs, vec2f(${CUBEHELIX.b.map(f).join(', ')})));`,
  '}',
  'fn color_cubehelix(t: f32) -> vec3f {',
  `  let a = 6.283185307179586 * (${f(start / 3 + 1)} + ${f(rotations)} * t);`,
  `  return t + ${f(hue / 2)} * t * (1.0 - t) * color_helix(a);`,
  '}',
].join('\n');

/**
 * Each map's WGSL function, `color_<name>(t: f32) -> vec3f`: t already
 * clamped into [0, 1], the result not clamped. The coolwarm
 * map calls `color_toOklab` and `color_fromOklab` (`wgsl.ts`).
 */
const MAP_WGSL: Record<ColorMapName, string> = {
  viridis: polynomialWgsl('viridis'),
  magma: polynomialWgsl('magma'),
  inferno: polynomialWgsl('inferno'),
  plasma: polynomialWgsl('plasma'),
  cividis: polynomialWgsl('cividis'),
  turbo: polynomialWgsl('turbo'),
  cubehelix: cubehelixWgsl,
  gray: 'fn color_gray(t: f32) -> vec3f {\n  return vec3f(t);\n}',
  sinebow: [
    'fn color_sinebow(t: f32) -> vec3f {',
    '  let a = 3.141592653589793 * (0.5 - t) + vec3f(0.0, 1.0471975511965976, 2.0943951023931953);',
    '  let s = sin(a);',
    '  return s * s;',
    '}',
  ].join('\n'),
  rainbow: [
    'fn color_rainbow(t: f32) -> vec3f {',
    '  let d = abs(t - 0.5);',
    '  let l = 0.8 - 0.9 * d;',
    '  let amp = (1.5 - 1.5 * d) * l * (1.0 - l);',
    '  return l + amp * color_helix(6.283185307179586 * t + 0.3490658503988659);',
    '}',
  ].join('\n'),
  wheel: [
    'fn color_wheel(t: f32) -> vec3f {',
    `  let theta = 6.283185307179586 * (${f(PHASE_WHEEL_ZERO)} - t);`,
    '  let c = cos(theta);',
    '  let s = sin(theta);',
    `  let m1 = ${mat3(RAINBOW_M1)};`,
    `  let m2 = ${mat3(RAINBOW_M2)};`,
    '  return m1 * vec3f(1.0, 0.0, s) + m2 * vec3f(c, s * c, c * c - s * s);',
    '}',
  ].join('\n'),
  ember: 'fn color_ember(t: f32) -> vec3f {\n  return color_arb_ember(t);\n}',
  coolwarm: [
    'fn color_coolwarm(t: f32) -> vec3f {',
    `  let cool = color_toOklab(${vec(COOLWARM[0])} / 255.0);`,
    `  let mid = color_toOklab(${vec(COOLWARM[1])} / 255.0);`,
    `  let warm = color_toOklab(${vec(COOLWARM[2])} / 255.0);`,
    '  if (t < 0.5) { return color_fromOklab(mix(cool, mid, t * 2.0)); }',
    '  return color_fromOklab(mix(mid, warm, t * 2.0 - 1.0));',
    '}',
  ].join('\n'),
  spectral: stopsWgsl('spectral'),
  rdbu: stopsWgsl('rdbu'),
  frostfire: stopsWgsl('frostfire'),
  redshift: stopsWgsl('redshift'),
  lantern: stopsWgsl('lantern'),
  iris: stopsWgsl('iris'),
  frostfireLight: stopsWgsl('frostfireLight'),
  glacier: stopsWgsl('glacier'),
  redshiftLight: stopsWgsl('redshiftLight'),
  lanternLight: stopsWgsl('lanternLight'),
  irisLight: stopsWgsl('irisLight'),
};

/**
 * Every map's own function, `color_<name>(t: f32) -> vec3f`, in table
 * order. `wgsl.ts` adds `color_map` and the call that reads one map.
 */
export const MAP_FUNCTIONS_WGSL = COLOR_MAPS.map(m => MAP_WGSL[m.name]).join('\n');

// ---- the same maps in JavaScript, from the same numbers ----

type Rgb = [number, number, number];
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * A map's color at `k`, already clamped into [0, 1]; not
 * clamped: `mapColor` without its last step. The table of all the maps
 * (`map-table.ts`, ticket 2061) holds these values, so the shader can
 * clamp after interpolating.
 */
export function mapRgb(name: ColorMapName, k: number): Rgb {
  if (name in POLYNOMIALS) {
    const c = POLYNOMIALS[name as Polynomial];
    const out: Rgb = [0, 0, 0];
    for (let ch = 0; ch < 3; ch++) {
      let v = c[c.length - 1][ch];
      for (let i = c.length - 2; i >= 0; i--) v = c[i][ch] + k * v;
      out[ch] = v;
    }
    return out;
  }
  if (name in STOPS) {
    const s = STOPS[name as Stopped];
    const x = k * (s.length - 1);
    const i = Math.min(Math.floor(x), s.length - 2);
    const u = x - i;
    return s[i].map((v, ch) => (v + (s[i + 1][ch] - v) * u) / 255) as Rgb;
  }
  if (name === 'cubehelix') {
    const a = 2 * Math.PI * (start / 3 + 1 + rotations * k);
    const amp = (hue / 2) * k * (1 - k);
    const [c, sn] = [Math.cos(a), Math.sin(a)];
    return [CUBEHELIX.r, CUBEHELIX.g, CUBEHELIX.b].map(
      ([p, q]) => k + amp * (p * c + q * sn)
    ) as Rgb;
  }
  if (name === 'gray') return [k, k, k];
  if (name === 'sinebow') {
    return [0, 1, 2].map(j => Math.sin(Math.PI * (0.5 - k) + (j * Math.PI) / 3) ** 2) as Rgb;
  }
  if (name === 'rainbow') {
    // d3: cubehelix(360 t − 100, 1.5 − 1.5 d, 0.8 − 0.9 d), d = |t − ½|;
    // d3-color turns hue h into the angle (h + 120)°.
    const d = Math.abs(k - 0.5);
    const l = 0.8 - 0.9 * d;
    const amp = (1.5 - 1.5 * d) * l * (1 - l);
    const a = 2 * Math.PI * k + (20 * Math.PI) / 180;
    const [c, sn] = [Math.cos(a), Math.sin(a)];
    return [CUBEHELIX.r, CUBEHELIX.g, CUBEHELIX.b].map(
      ([p, q]) => l + amp * (p * c + q * sn)
    ) as Rgb;
  }
  if (name === 'ember') return emberRgb(k);
  if (name === 'wheel') {
    const theta = 2 * Math.PI * (PHASE_WHEEL_ZERO - k);
    const [c, sn] = [Math.cos(theta), Math.sin(theta)];
    const v1 = [1, 0, sn];
    const v2 = [c, sn * c, c * c - sn * sn];
    return [0, 1, 2].map(i =>
      [0, 1, 2].reduce((acc, j) => acc + RAINBOW_M1[j][i] * v1[j] + RAINBOW_M2[j][i] * v2[j], 0)
    ) as Rgb;
  }
  // coolwarm
  const [cool, mid, warm] = COOLWARM.map(c => srgbToOklab(c.map(x => x / 255) as unknown as Vec3));
  const [a, b, s] = k < 0.5 ? [cool, mid, k * 2] : [mid, warm, k * 2 - 1];
  return [...oklabToSrgb(a.map((x, i) => x + (b[i] - x) * s) as unknown as Vec3)] as Rgb;
}

/**
 * A map's entry, by its index in `COLOR_MAPS` or by its short name; null
 * for anything else.
 */
export function colorMapEntry(map: number | string): (typeof COLOR_MAPS)[number] | null {
  if (typeof map === 'number') return Number.isInteger(map) ? (COLOR_MAPS[map] ?? null) : null;
  return COLOR_MAPS.find(m => m.name === map) ?? null;
}

/**
 * The map at `t`, alpha 1: what `color_map` gives on the GPU. Every
 * map clamps t to [0, 1], a cyclic one too (D40 C3, ticket 2083): a
 * repeat is written `fract(t)`. The channels are clamped to [0, 1]. `map` is an
 * index into `COLOR_MAPS` or a short name; null for an unknown one.
 */
export function mapColor(map: number | string, t: number): Rgba | null {
  const entry = colorMapEntry(map);
  if (!entry) return null;
  const k = clamp01(t);
  const [r, g, b] = mapRgb(entry.name, k);
  return [clamp01(r), clamp01(g), clamp01(b), 1];
}

/**
 * `mapColor(entry, t)` written into `out[0..3]`, for a loop over many
 * samples (ticket 2021): the same numbers, with no array made for a
 * polynomial map (viridis and the others fitted that way) or `gray`.
 */
export function mapColorInto(
  entry: (typeof COLOR_MAPS)[number],
  t: number,
  out: Float64Array
): void {
  const k = clamp01(t);
  const name = entry.name;
  if (name in POLYNOMIALS) {
    const c = POLYNOMIALS[name as Polynomial];
    for (let ch = 0; ch < 3; ch++) {
      let v = c[c.length - 1][ch];
      for (let i = c.length - 2; i >= 0; i--) v = c[i][ch] + k * v;
      out[ch] = clamp01(v);
    }
  } else if (name === 'gray') {
    out[0] = out[1] = out[2] = clamp01(k);
  } else {
    const [r, g, b] = mapRgb(name, k);
    out[0] = clamp01(r);
    out[1] = clamp01(g);
    out[2] = clamp01(b);
  }
  out[3] = 1;
}

/** The map whose name is nearest `name`, for "did you mean" (D64 M1). */
export function nearestColorMap(name: string): string | undefined {
  const lower = name.toLowerCase();
  let best: string | undefined;
  let bestD = Infinity;
  for (const m of COLOR_MAPS) {
    const d = editDistance(lower, m.name.toLowerCase());
    if (d < bestD) {
      bestD = d;
      best = m.name;
    }
  }
  return bestD <= Math.max(2, Math.floor(name.length / 3)) ? best : undefined;
}
