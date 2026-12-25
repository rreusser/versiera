/**
 * What is drawn under a position (D59 P1, P2): draws the pick pass when a
 * pick needs it, and reads the hit from its image. At rest one image of the
 * whole canvas serves every pick until the scene changes; while the view
 * moves, each pick draws a window round the position. A plot nobody picks
 * from never draws it.
 */

import { canvasToData } from '../render/viewport.js';
import type { View } from '../render/view.js';
import {
  intersectRects,
  PickPass,
  type PickImage,
  type PixelRect,
} from '../render/webgpu/pick-pass.js';
import type { FramePacer } from './frame-pacer.js';
import type { FrameContext, Layer, PickEntries } from './layer.js';
import {
  allHits,
  nearestHit,
  pickWindow,
  type PickHit,
  type PickOptions,
  type PickRecord,
  type PixelHit,
} from './pick.js';

/** How many images a pick draws for a plot that changes meanwhile, before it answers from the last. */
const PICK_TRIES = 3;

/** What the picker reads of the plot. */
export interface PickScene {
  /** The device to draw on, or null when there is none: nothing is found then. */
  device(): GPUDevice | null;
  canvas(): { readonly width: number; readonly height: number };
  view(): View;
  /** The plot area on the canvas, device px: what a layer clipped to it is drawn in. */
  plotArea(): PixelRect;
  /** The cells' layers drawn now, in the order drawn: the cell on top last. */
  drawn(): readonly (readonly [cellId: string, layer: Layer])[];
  /** A cell's layer, drawn now or not. */
  layer(cellId: string): Layer | undefined;
  /** Whether the view or the drawing moves on its own: a gesture, or an animated plot. */
  moving(): boolean;
  /** The point that can be dragged under a position, which wins over every drawing (D59 P1). */
  handleAt(x: number, y: number): PickHit | null;
  /** Frames, to know when an image is out of date and to wait for the next. */
  readonly frames: Pick<FramePacer, 'scene' | 'shows' | 'nextFrame'>;
}

/** An image of the pick pass, with what each of its entries names. */
interface Drawn {
  image: PickImage;
  records: readonly PickRecord[];
}

/** The device pixel a pick is at, and how far from it a drawing counts. */
interface Query {
  x: number;
  y: number;
  radius: number;
}

export class Picker {
  private pass: Pick<PickPass, 'capture' | 'destroy'> | null = null;
  /** The at-rest image of every layer, by the frame it shows. */
  private atRest: (Drawn & { frame: number }) | null = null;
  /** The at-rest image being drawn, which every pick meanwhile shares. */
  private drawing: Promise<void> | null = null;

  constructor(
    private readonly scene: PickScene,
    private readonly newPass = (device: GPUDevice): Pick<PickPass, 'capture' | 'destroy'> =>
      new PickPass(device)
  ) {}

  /** `Plot.pick`. */
  pick(x: number, y: number, options: PickOptions = {}): Promise<PickHit | null> {
    const handle = this.scene.handleAt(x, y);
    if (handle) return Promise.resolve(handle);
    if (!this.scene.device()) return Promise.resolve(null);
    const query = this.query(x, y, options);
    const now = this.current();
    return now ? Promise.resolve(this.nearest(now, query)) : this.pickLater(query);
  }

  /** `Plot.pickAll`. */
  async pickAll(x: number, y: number, options: PickOptions = {}): Promise<PickHit[]> {
    const { scene } = this;
    const handle = scene.handleAt(x, y);
    const out: PickHit[] = handle ? [handle] : [];
    await scene.frames.nextFrame();
    if (!scene.device()) return out;
    const query = this.query(x, y, options);
    const window = this.window(query);
    if (!window) return out;
    const records: PickRecord[] = [];
    const layers = this.pickable().reverse();
    const images = await this.capture(
      window,
      layers.map(l => [l]),
      records,
      false
    );
    for (const hit of images ? allHits(images, query.x, query.y, query.radius) : []) {
      const found = this.toHit(hit, records, query);
      if (!found) continue;
      if (handle && found.cellId === handle.cellId && found.member === handle.member) continue;
      out.push(found);
    }
    return out;
  }

  /** The device is gone: what was drawn on it goes too. */
  reset(): void {
    this.pass?.destroy();
    this.pass = null;
    this.atRest = null;
    this.drawing = null;
  }

  /** A pick that draws: the at-rest image, or a window while the view moves. */
  private async pickLater(query: Query): Promise<PickHit | null> {
    const { scene } = this;
    // The pass draws what the next frame shows (a value set, a cell changed).
    await scene.frames.nextFrame();
    for (let tries = 1; ; tries++) {
      if (!scene.device()) return null;
      if (scene.moving()) {
        const window = this.window(query);
        if (!window) return null;
        const records: PickRecord[] = [];
        const images = await this.capture(window, [this.pickable()], records, false);
        return images ? this.nearest({ image: images[0], records }, query) : null;
      }
      const now = this.current();
      if (now) return this.nearest(now, query);
      // At rest: the whole image, drawn once for the frame and shared.
      await (this.drawing ??= this.drawAtRest());
      if (!scene.device() || !this.atRest) return null;
      if (this.current()) continue;
      // A frame drawn while the image was read back made it stale: again,
      // but a plot that keeps changing would never answer (ticket 2691).
      if (tries >= PICK_TRIES) return this.nearest(this.atRest, query);
      await scene.frames.nextFrame();
    }
  }

  private async drawAtRest(): Promise<void> {
    const frame = this.scene.frames.scene;
    const { width, height } = this.scene.canvas();
    const records: PickRecord[] = [];
    const images = await this.capture(
      { x: 0, y: 0, width, height },
      [this.pickable()],
      records,
      true
    );
    this.drawing = null;
    this.atRest = images ? { frame, image: images[0], records } : null;
  }

  /** The at-rest image, if it shows what is drawn now. */
  private current(): Drawn | null {
    return this.atRest && this.scene.frames.shows(this.atRest.frame) ? this.atRest : null;
  }

  private query(x: number, y: number, options: PickOptions): Query {
    const { dpr } = this.scene.view();
    return { x: x * dpr, y: y * dpr, radius: Math.max(0, options.radius ?? 0) * dpr };
  }

  private window(query: Query): PixelRect | null {
    const { width, height } = this.scene.canvas();
    return pickWindow(query.x, query.y, query.radius, width, height);
  }

  private nearest({ image, records }: Drawn, query: Query): PickHit | null {
    return this.toHit(nearestHit(image, query.x, query.y, query.radius), records, query);
  }

  /** The layers drawn into the pick pass, in the order drawn: the cell on top last. */
  private pickable(): Layer[] {
    return this.scene
      .drawn()
      .map(([, l]) => l)
      .filter(l => l.drawPick !== undefined);
  }

  /**
   * Draw `groups` of layers (one image each) into the pick target,
   * inside `window`, and read them back; `records` gets each entry the
   * layers add, by its number less one.
   */
  private async capture(
    window: PixelRect,
    groups: readonly Layer[][],
    records: PickRecord[],
    hold: boolean
  ): Promise<PickImage[] | null> {
    const { scene } = this;
    const device = scene.device();
    if (!device) return null;
    this.pass ??= this.newPass(device);
    const view = scene.view();
    const { width, height } = scene.canvas();
    const frame: FrameContext = {
      canvasPxWidth: width,
      canvasPxHeight: height,
      cssWidth: view.cssWidth,
      cssHeight: view.cssHeight,
      dpr: view.dpr,
    };
    const ids = new Map(scene.drawn().map(([id, l]) => [l, id]));
    let current = '';
    const entries: PickEntries = {
      add: (kind = 'drawing', cellId = current) => records.push({ cellId, kind }),
    };
    const area = scene.plotArea();
    return this.pass.capture(
      width,
      height,
      window,
      groups.map(layers => (pass, win) => {
        for (const layer of layers) {
          const clip = intersectRects(layer.clipToPlotRect ? area : win, win);
          if (!clip) continue;
          pass.setScissorRect(clip.x, clip.y, clip.width, clip.height);
          current = ids.get(layer) ?? '';
          layer.drawPick!(pass, frame, entries);
        }
      }),
      hold
    );
  }

  /**
   * A pixel hit as `pick` returns it: its entry's cell and kind, and the
   * pixel's center in data units, refined by the cell's layer (ticket
   * 2313, `Layer.locate`) toward the query.
   */
  private toHit(
    hit: PixelHit | null,
    records: readonly PickRecord[],
    query: Query
  ): PickHit | null {
    const record = hit && records[hit.entry - 1];
    if (!hit || !record) return null;
    const { viewport, plotRect, dpr } = this.scene.view();
    const [px, py] = canvasToData((hit.x + 0.5) / dpr, (hit.y + 0.5) / dpr, viewport, plotRect);
    const out: PickHit = {
      cellId: record.cellId,
      member: hit.member,
      kind: record.kind,
      point: [px, py],
    };
    if (record.kind !== 'drawing') return out;
    const layer = this.scene.layer(record.cellId);
    if (!layer?.locate) return out;
    // The pointer itself where it is over the pixel hit, else that pixel.
    const own = Math.floor(query.x) === hit.x && Math.floor(query.y) === hit.y;
    const at = own ? canvasToData(query.x / dpr, query.y / dpr, viewport, plotRect) : out.point;
    const [x0, x1] = viewport.xRange;
    const [y0, y1] = viewport.yRange;
    const scale: [number, number] = [
      plotRect.width / Math.abs(x1 - x0),
      plotRect.height / Math.abs(y1 - y0),
    ];
    const detail = layer.locate({ member: hit.member, at: [at[0], at[1]], scale });
    return detail ? { ...out, ...detail } : out;
  }
}
