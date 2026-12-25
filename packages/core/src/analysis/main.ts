/**
 * The analysis layer (docs/compiler.md, ADR D29): pure phases over the
 * whole program. Level 4 — may import parser/, cas/, registry/, types/
 * and values/; nothing below it may import it.
 */

export * from './input.js';
export * from './codes.js';
export * from './limits.js';
export * from './parse.js';
export * from './symbols.js';
export * from './resolve.js';
export * from './scope.js';
export * from './program-names.js';
export * from './order.js';
export * from './ir.js';
export * from './elaborate.js';
export * from './type.js';
export * from './rate.js';
export * from './capability.js';
export * from './drawable.js';
export * from './fold.js';
export * from './plan.js';
export * from './stage.js';
export { BAKE_DEFAULT_RESOLUTION } from './stage-build.js';
export { liftOf, presenceConditions, type Lift, type Presence } from './lift.js';
export { NODE_TEXT_LIMIT, nodeText } from './node-text.js';
export { steppedCount } from './stepped.js';
export * from './display-axes.js';
export * from './analyze.js';
export * from './slot-layout.js';
export * from './definition.js';
export * from './simplify.js';
export * from './display.js';
export * from './editable.js';
export * from './color.js';
export * from './color-description.js';
export * from './constant-color.js';
export { foldConstantNumber, type ConstantNumber } from './constant-number.js';
export * from './constraints.js';
export { describeValues, type CellValue } from './cell-value.js';
export * from './select.js';
export * from './algorithms.js';
export * from './system-names.js';
