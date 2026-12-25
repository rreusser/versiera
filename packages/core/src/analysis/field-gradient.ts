/**
 * The gradient of each scalar field, for its shader (ticket 1002, D43 R5).
 *
 * With `options.fieldGradients`, a pass between `select` and `stage`
 * differentiates each scalar field along its two screen axes
 * (`differentiate`, the transform behind `diff` and `grad`, with the
 * registry's rules). The partial derivatives are ordinary expressions, so
 * `stage` gives what they read its uniform slots, and codegen writes them
 * with the value in one function, `versiera_field_grad`, which shares their
 * common subexpressions.
 *
 * They are built before the slots are: the derivative of `sin(a^2 * x)`
 * reads `a^2` outside the sine, and one of `(a + x)^2` reads sliders in
 * places the value does not.
 *
 * A field that has no gradient here says why, for the renderer's fallback
 * (differences between pixels) and for `describe`.
 */

import { NoDerivative, differentiate } from './derivative.js';
import type { DrawnProgram } from './drawable.js';
import { Synthesizer } from './drawable.js';
import type { CompileContext } from './input.js';
import type { Node, NodeId } from './ir.js';
import type { Capable } from './capability.js';
import { symbolId } from './symbols.js';

/** The nodes of ∂f/∂(horizontal) and ∂f/∂(vertical), or why there are none. */
export type FieldGradient = { exprs: readonly [NodeId, NodeId] } | { missing: string };

export function withFieldGradients(program: DrawnProgram, ctx: CompileContext): DrawnProgram {
  const synth = new Synthesizer(program, ctx);
  const gradients = new Map<string, FieldGradient>();
  const known = new Set(program.symbols.all().map(s => s.id));
  for (const [cellId, { drawable, screen }] of program.drawings) {
    if (drawable.kind !== 'scalar-field' || screen.length < 2) continue;
    gradients.set(cellId, gradientOf(program.node(drawable.expr), cellId));
  }
  const node = (id: NodeId): Node<Capable> => synth.nodes.get(id) ?? program.node(id);
  return { ...program, node, gradients };

  function gradientOf(value: Node<Capable>, cellId: string): FieldGradient {
    const [across, up] = program.drawings.get(cellId)!.screen;
    try {
      const partials = [across, up].map(axis =>
        differentiate(value, axis, {
          make: body => synth.node(body as Parameters<Synthesizer['node']>[0], cellId),
          fn: name => {
            const id = symbolId(`lib:${name}`);
            if (!known.has(id)) throw new NoDerivative('rule', name);
            return id;
          },
          nameOf: id => program.symbols.get(id).name,
          ruleOf: name => ctx.registry.getDerivative(name),
          // The axes are real.
          alongReal: () => {},
          bodyOf: id => program.definitions.get(id),
        })
      ) as Node<Capable>[];
      if (partials.some(p => !p.ann.capability.targets.includes('wgsl'))) {
        return { missing: 'its derivative calls a function with no shader code' };
      }
      return { exprs: [partials[0].id, partials[1].id] };
    } catch (e) {
      if (!(e instanceof NoDerivative)) throw e;
      return {
        missing:
          e.why === 'rule'
            ? `\`${e.what}\` has no derivative rule`
            : e.why === 'loop'
              ? `it has ${e.what}, which is not differentiated`
              : 'it is true or false',
      };
    }
  }
}
