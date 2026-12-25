/** `Plan.nodes`: what each node a drawing computes is, as plain data. */

import type { Capable } from './capability.js';
import { colorLeaves } from '../color/tree.js';
import { displayOwner } from './display.js';
import type { Drawable, DrawnProgram, PointExpr, SetParameter } from './drawable.js';
import {
  children,
  definitionBody,
  familyBindingNodes,
  walkNodes,
  type Node,
  type NodeId,
} from './ir.js';
import { nodeText } from './node-text.js';
import type { PlanNode } from './plan.js';
import { familyOf } from './stage-drafts.js';

/** Every node the drawings refer to, through definition refs, as plain data. */
export function planNodes(program: DrawnProgram): Record<NodeId, PlanNode> {
  const out: Record<NodeId, PlanNode> = {};
  const enter = (node: Node<Capable>): readonly Node<Capable>[] => {
    out[node.id] = {
      op: node.op,
      text: node.origin.standsFor ?? nodeText(node, program.symbols),
      type: node.ann.type,
      rate: node.ann.rate,
      targets: node.ann.capability.targets,
      origin: node.origin,
    };
    const body = definitionBody(node, program);
    return body ? [body] : children(node);
  };
  const seen = new Set<NodeId>();
  const visit = (node: Node<Capable>) => walkNodes(node, enter, seen);
  for (const { cellId, drawable } of program.drawings.values()) {
    for (const id of drawnNodes(drawable)) visit(program.node(id));
    familyOf(program, cellId).flatMap(familyBindingNodes).forEach(visit);
  }
  for (const [id, stmt] of program.cells) {
    if (stmt.form === 'shader') stmt.refs.forEach(visit);
    if (stmt.form === 'expression' && displayOwner(id) !== null) visit(stmt.body);
    if (stmt.form === 'color') colorLeaves(stmt.tree).forEach(visit);
    if (stmt.form === 'numbers') stmt.elements.forEach(visit);
  }
  return out;
}

/** The nodes a drawing computes, by id. */
function drawnNodes(d: Drawable): readonly NodeId[] {
  switch (d.kind) {
    case 'explicit-curve':
    case 'complex-field':
    case 'scalar-field':
      return [d.expr];
    case 'condition-region': {
      const edges = d.edges ?? [];
      return [d.expr, ...edges.flatMap(e => (e.omit === undefined ? [e.expr] : [e.expr, e.omit]))];
    }
    case 'implicit-curve':
      return [d.expr, d.left, d.right];
    case 'point':
      return pointNodes(d.element);
    case 'point-set':
      return [...d.elements.flatMap(pointNodes), ...d.parameters.flatMap(rangeNodes)];
    case 'parametric-curve':
    case 'parametric-region':
      return [...pointNodes(d.element), ...d.parameters.flatMap(rangeNodes)];
    case 'trajectory': {
      const { start, begin = [], field, project = [], time } = d.flow;
      return [
        ...pointNodes(start),
        ...begin,
        ...field,
        ...project,
        time,
        ...d.parameters.flatMap(rangeNodes),
      ];
    }
    case 'text':
    case 'line':
    case 'circle':
    case 'polygon':
    case 'segment':
    case 'tex':
      return [
        ...d.drawings.flatMap(item => [
          ...item.positions.flatMap(pointNodes),
          ...item.reals,
          ...(item.holes ?? []),
          ...[...(item.vertices ?? []), ...(item.parameters ?? [])].flatMap(rangeNodes),
        ]),
        ...d.parameters.flatMap(rangeNodes),
      ];
    case 'shader':
    case 'none':
      return [];
  }
}

function pointNodes(e: PointExpr): NodeId[] {
  return 'complex' in e ? [e.complex] : [e.x, e.y];
}

/** The ends, step and listed values of a parameter. */
function rangeNodes(p: SetParameter): NodeId[] {
  return [p.start, p.end, ...(p.step !== undefined ? [p.step] : []), ...(p.values ?? [])];
}
