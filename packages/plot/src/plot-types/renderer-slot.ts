/**
 * The renderer of a layer whose shader is generated from the reader's
 * expression (tickets 0314, 2820): compiling, ready or refused.
 *
 * The device says whether it takes a module only after `set` has
 * returned, and drawing with one it refuses drops the whole frame, every
 * other cell's drawing included. So a layer draws `shown`: the current
 * renderer once its modules are accepted, and until then the last one
 * that was, so an edit does not flash an empty plot. A refused renderer
 * draws nothing, and its problems go to the layer as `gpu` diagnostics.
 */

import type { GpuProblem, LayerReporter } from '../declarative/layer.js';
import {
  formatProblem,
  type CompileStatus,
  type WgslProblem,
} from '../render/webgpu/shader-check.js';

/** What a slot holds: a renderer that says whether its modules compiled. */
export interface CheckedRenderer {
  /** Settles once the device has judged every generated module; null when there is none. */
  readonly status: Promise<CompileStatus> | null;
  destroy(): void;
}

export interface RendererSlotOptions<R> {
  report: LayerReporter;
  /** A refused module's problem, as the cell's diagnostic. */
  problem: (p: WgslProblem) => GpuProblem;
  /** The current renderer was accepted or refused: before the frame it asks for. */
  onSettled?: (accepted: boolean) => void;
  /** A renderer kept only until its successor compiles: detach what it reports to the layer. */
  onRetire?: (renderer: R) => void;
}

export class RendererSlot<R extends CheckedRenderer> {
  /** The renderer the layer writes to: the last one put. */
  current: R;
  private state: 'compiling' | 'ready' | 'refused' | 'destroyed' = 'compiling';
  /** The last renderer accepted, while the current one compiles. */
  private previous: R | null = null;

  constructor(
    first: R,
    private readonly options: RendererSlotOptions<R>
  ) {
    this.current = first;
    this.watch();
  }

  /** Replace the renderer; the old one is drawn until the new one is accepted. */
  put(next: R): void {
    if (this.state === 'ready') {
      this.previous = this.current;
      this.options.onRetire?.(this.previous);
    } else {
      this.current.destroy();
    }
    this.current = next;
    this.watch();
  }

  /** What to draw now; null for nothing. */
  get shown(): R | null {
    return this.state === 'ready' ? this.current : this.previous;
  }

  /** Every renderer that is or will be drawn: what a view or a style is written to. */
  get all(): readonly R[] {
    return this.previous ? [this.current, this.previous] : [this.current];
  }

  /** Whether the picture will change once the device has answered (`Plot.whenIdle`). */
  get compiling(): boolean {
    return this.state === 'compiling';
  }

  /** Whether the device refused the current renderer: it never draws. */
  get refused(): boolean {
    return this.state === 'refused';
  }

  destroy(): void {
    this.state = 'destroyed';
    this.current.destroy();
    this.dropPrevious();
  }

  private watch(): void {
    const renderer = this.current;
    const { report } = this.options;
    report.gpu([]);
    if (renderer.status === null) {
      this.state = 'ready';
      this.dropPrevious();
      return;
    }
    this.state = 'compiling';
    void renderer.status.then(status => {
      if (renderer !== this.current || this.state === 'destroyed') return;
      this.dropPrevious();
      this.state = status.ok ? 'ready' : 'refused';
      if (!status.ok) report.gpu(status.problems.map(this.options.problem));
      this.options.onSettled?.(status.ok);
      report.invalidate();
    });
  }

  private dropPrevious(): void {
    this.previous?.destroy();
    this.previous = null;
  }
}

/**
 * The problem of a module that is not the reader's own text: with its
 * line in the stage's generated module (`module`), which starts the
 * region it was mapped into, or with none when it is in the code after it.
 */
export function generatedProblem(module: string, where: string): (p: WgslProblem) => GpuProblem {
  const lines = module === '' ? 0 : module.split('\n').length;
  return p => ({
    message: formatProblem(
      p.line !== undefined && p.line <= lines ? p : { message: p.message },
      where
    ),
  });
}
