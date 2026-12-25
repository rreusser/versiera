// What every phase of the pipeline makes for a small program: the parser's
// tree, the symbols, the IR, each annotation, the plan and the generated
// code. docs/architecture/pipeline.md is written from this output.
//
// Run: npx tsx examples/pipeline-phases.ts
//      npx tsx examples/pipeline-phases.ts 'y = if(x < 0, -x, x^2)'
//      npx tsx examples/pipeline-phases.ts --slider a=0:5 'a := 2' 'circle((0, 1), a)'
//
// Each argument is one cell's text. Options: `--slider name=min:max` makes
// the cell that defines `name` a slider; `--hash` prints each IR node's
// structural hash; `--node N` prints node N whole, as it is after the last
// phase; `--extended` loads the extended math library (build it first).
import { composeRegistry, serialize } from '../src/main.js';
import {
  children,
  elaborate,
  fold,
  inferCapability,
  inferDrawables,
  inferRates,
  inferTypes,
  order,
  parseProgram,
  resolve,
  selectAlgorithms,
  simplifyProgram,
  stage,
  statementRoots,
  type CellInput,
  type Diagnostic,
  type ElaboratedStatement,
  type Node,
  type PhaseResult,
  type Program,
  type ProgramInput,
  type SymbolId,
} from '../src/analysis/main.js';
import { compileProgram } from '../src/compiler/main.js';
import { createEvaluator, loadContour } from '../src/evaluator/main.js';
import type { AST } from '../src/parser/ast.js';

// ── The program ─────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const flags = new Set(args.filter(a => a.startsWith('--')));
const sliders = new Map<string, { min: number; max: number }>();
const texts: string[] = [];
let wholeNode: number | undefined;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--node') wholeNode = Number(args[++i]);
  else if (args[i] === '--slider') {
    const [name, range] = args[++i].split('=');
    const [min, max] = range.split(':').map(Number);
    sliders.set(name, { min, max });
  } else if (!args[i].startsWith('--')) texts.push(args[i]);
}

const cells: CellInput[] =
  texts.length > 0
    ? texts.map((source, i) => {
        const name = /^\s*([A-Za-z_]\w*)\s*:=/.exec(source)?.[1];
        const slider = name !== undefined ? sliders.get(name) : undefined;
        return { id: `cell-${i + 1}`, source, ...(slider ? { slider } : {}) };
      })
    : [
        { id: 'a', source: 'a := 2', slider: { min: 0, max: 5 } },
        { id: 'k', source: 'k := sqrt(2) * pi' },
        { id: 'f', source: 'f(t) := t^2' },
        { id: 'curve', source: 'y = f(k * x) + f(a)' },
      ];

const input: ProgramInput = { cells, axes: ['x', 'y'], complex: 'z' };

// The registry createMath() and Plot use. The extended math library is opt-in.
const libraries = flags.has('--extended')
  ? [(await import('@versiera/mathlib-extended')).createExtendedLibrary()]
  : [];
const ctx = { registry: composeRegistry(libraries) };

// ── Printing ────────────────────────────────────────────────────────────

const heading = (title: string) => console.log(`\n── ${title} ${'─'.repeat(66 - title.length)}`);
const short = (id: SymbolId | string) => String(id).replace(/^(axis|def|bound):/, '');
const diagnostics: Diagnostic[] = [];
const take = <T>(r: PhaseResult<T>): T => {
  diagnostics.push(...r.diagnostics);
  return r.value;
};

/** The parser's tree: one line per node, children indented. */
function printAst(node: AST, indent: string): void {
  const n = node as unknown as Record<string, unknown>;
  const label =
    n.type === 'Identifier'
      ? ` ${String(n.name)}`
      : n.type === 'Value'
        ? ` ${serialize(node)}`
        : typeof n.operator === 'string'
          ? ` ${n.operator}`
          : '';
  console.log(`${indent}${String(n.type)}${label}`);
  for (const [key, value] of Object.entries(n)) {
    if (key === 'type' || n.type === 'Value') continue;
    for (const child of Array.isArray(value) ? value : [value]) {
      if (child !== null && typeof child === 'object' && 'type' in child) {
        printAst(child as AST, indent + '  ');
      }
    }
  }
}

/** What the annotation phases have added to a node so far. */
interface Ann {
  type?: string;
  rate?: { kind: string; axes?: readonly SymbolId[]; reads?: readonly SymbolId[] };
  capability?: { targets: readonly string[]; blockedBy: Record<string, number> };
  match?: { signature: { argTypes: readonly string[]; returnType: string } };
  impl?: { signature: { argTypes: readonly string[]; returnType: string } };
  mode?: string;
}

function nodeText(node: Node<unknown>): string {
  switch (node.op) {
    case 'literal': {
      const v = node.value;
      const text = typeof v === 'object' ? `${v.re} + ${v.im}i` : String(v);
      return `literal ${text}${node.folded ? '  (folded)' : ''}`;
    }
    case 'ref':
      return `ref ${node.symbol}`;
    case 'call':
      return `call ${node.fn}`;
    case 'compare':
      return `compare ${node.cmp}`;
    case 'reduce':
      return `reduce ${node.reducer} over ${node.symbol}`;
    case 'flow':
    case 'iterate':
      return `${node.op} [${node.index}]`;
    default:
      return node.op;
  }
}

function annText(ann: Ann): string {
  const parts: string[] = [];
  if (ann.type) parts.push(ann.type);
  if (ann.rate) {
    const over = ann.rate.axes?.length ? ` over ${ann.rate.axes.map(short).join(', ')}` : '';
    const reads = ann.rate.reads?.length ? ` reads ${ann.rate.reads.map(short).join(', ')}` : '';
    parts.push(`${ann.rate.kind}${over}${reads}`);
  }
  if (ann.capability) {
    const blocked = Object.entries(ann.capability.blockedBy).map(([t, n]) => `no ${t}: n${n}`);
    parts.push([ann.capability.targets.join('+'), ...blocked].join(', '));
  }
  const sig = (m: NonNullable<Ann['match']>) =>
    `(${m.signature.argTypes.join(', ')}) → ${m.signature.returnType}`;
  if (ann.impl && ann.match && sig(ann.impl) !== sig(ann.match)) {
    parts.push(`typed as ${sig(ann.match)}, computed as ${sig(ann.impl)}`);
  }
  return parts.join(' | ');
}

function printNode(node: Node<unknown>, indent: string): void {
  const text = `${indent}n${node.id} ${nodeText(node)}`;
  const hash = flags.has('--hash') ? `  #${node.hash}` : '';
  const ann = annText(node.ann as Ann);
  console.log(ann ? `${(text + hash).padEnd(48)} ${ann}` : text + hash);
  for (const child of children(node)) printNode(child, indent + '  ');
}

/** A statement's own fields that are not nodes: its form, its shape, its symbols. */
function statementText(stmt: ElaboratedStatement<unknown>): string {
  const plain = Object.entries(stmt).filter(
    ([key, v]) => key !== 'form' && (typeof v === 'string' || typeof v === 'boolean')
  );
  return [stmt.form, ...plain.map(([key, v]) => `${key}: ${String(v)}`)].join('  ');
}

function printProgram(program: Program<unknown>): void {
  for (const [symbol, body] of program.definitions) {
    // The view's complex variable, z = x + i y, unless a cell reads it.
    if (symbol === 'def:z' && !cells.some(c => /\bz\b/.test(c.source))) continue;
    console.log(`definition ${symbol}`);
    printNode(body, '  ');
  }
  for (const id of cells.map(c => c.id)) {
    const stmt = program.cells.get(id);
    if (!stmt) {
      console.log(`cell ${id}: left out (it has an error, or reads a cell that has one)`);
      continue;
    }
    console.log(`cell ${id}: ${statementText(stmt)}`);
    if (stmt.form === 'definition') continue; // its body is printed above
    if (stmt.form === 'relation') {
      console.log('  left');
      printNode(stmt.left, '    ');
      console.log('  right');
      printNode(stmt.right, '    ');
      // A family: the statement is drawn once per value of these symbols.
      for (const b of stmt.family?.bindings ?? []) {
        if (b.kind === 'stepped') {
          console.log(`  once per ${b.symbol} in n${b.start.id}..n${b.end.id}`);
          for (const n of [b.start, b.end, b.step]) printNode(n, '    ');
        } else {
          console.log(`  once per row of ${b.symbols.join(', ')}`);
          for (const row of b.rows) for (const n of row) printNode(n, '    ');
        }
      }
      continue;
    }
    if ((stmt.form === 'points' || stmt.form === 'drawing') && stmt.bindings.length > 0) {
      for (const b of stmt.bindings) {
        const range = b.continuous
          ? `n${b.start.id} <= ${b.symbol} <= n${b.end.id}`
          : `${b.symbol} in n${b.start.id}..n${b.end.id}`;
        console.log(`  parameter ${range}`);
      }
    }
    if (stmt.form === 'drawing') {
      for (const call of stmt.elements) {
        console.log(`  ${call.kind}(${call.args.map(a => a.slot).join(', ')})`);
      }
    }
    for (const root of statementRoots(stmt)) printNode(root, '  ');
  }
}

// ── The phases, one at a time ───────────────────────────────────────────
// `compileProgram` runs exactly these, in this order (analysis/analyze.ts).

heading('the program');
for (const cell of cells) {
  const slider = cell.slider ? `   (slider, ${cell.slider.min} to ${cell.slider.max})` : '';
  console.log(`${cell.id.padEnd(8)} ${cell.source}${slider}`);
}

heading('1 parse: text → the statement and the parser tree (AST)');
const parsed = take(parseProgram(input, ctx.registry));
for (const cell of parsed.cells) {
  console.log(`cell ${cell.id}: ${cell.form?.kind ?? 'no statement'}`);
  if (cell.ast) printAst(cell.ast, '  ');
}

heading('2 resolve: every name → one symbol');
const resolved = take(resolve(parsed, input, ctx));
for (const cell of resolved.cells) {
  const names = new Map([...cell.bindings].map(([node, id]) => [node.name, id]));
  console.log(`cell ${cell.id}: ${[...names].map(([name, id]) => `${name} → ${id}`).join(',  ')}`);
}
console.log('symbols the program and the view define:');
for (const s of resolved.symbols.all()) {
  if (!['axis', 'definition', 'function-definition', 'parameter', 'bound'].includes(s.kind))
    continue;
  const slider =
    s.kind === 'definition' && s.slider ? `  slider ${s.slider.min}..${s.slider.max}` : '';
  console.log(`  ${String(s.id).padEnd(12)} ${s.kind}${slider}`);
}

heading('3 order: dependencies first');
const ordered = take(order(resolved));
console.log(`order: ${ordered.order.join(', ')}`);
for (const cell of cells) {
  const reads = ordered.graph.dependsOn(cell.id);
  if (reads.length > 0) console.log(`  ${cell.id} reads ${reads.join(', ')}`);
}

heading('4 elaborate: the IR (names are symbols, functions are inlined)');
const elaborated = take(elaborate(ordered, ctx.registry));
printProgram(elaborated);

heading('5 type: real, complex or boolean');
const typed = take(inferTypes(elaborated, ctx, {}));
printProgram(typed);

heading('6 rate: constant, uniform or sample');
const rated = take(inferRates(typed));
printProgram(rated);

heading('7 capability: which targets can compute the node');
const capable = take(inferCapability(rated));
printProgram(capable);

heading('8 drawable: what each cell draws');
const drawn = take(inferDrawables(capable, input, ctx));
for (const [id, d] of drawn.drawings) {
  console.log(`cell ${id}: ${d.drawable.kind}  (${d.drawable.reason})`);
  // The node the drawing computes, when the phase built it: an implicit
  // curve `left = right` draws the zero set of `left - right`.
  const stmt = drawn.cells.get(id);
  const expr = 'expr' in d.drawable ? d.drawable.expr : undefined;
  if (stmt && expr !== undefined && !statementRoots(stmt).some(n => n.id === expr)) {
    console.log('  it computes a node of its own:');
    printNode(drawn.node(expr), '    ');
  }
}

heading('9 fold, then the CAS pass: constant subtrees → literals');
const folded = take(fold(drawn, ctx));
const simplified = simplifyProgram(folded, ctx).value;
const refolded = simplified === folded ? folded : take(fold(simplified, ctx));
printProgram(refolded);

heading('10 select: the real algorithm or the complex one');
const selected = selectAlgorithms(refolded, ctx);
printProgram(selected);

if (wholeNode !== undefined) {
  heading(`node n${wholeNode}, whole`);
  // Children are shown by id, and a signature by its types: the rest is as stored.
  const brief = (key: string, value: unknown): unknown => {
    if (typeof value === 'bigint') return value.toString(16);
    if (Array.isArray(value) && value.every(v => v && typeof v === 'object' && 'op' in v)) {
      return value.map(v => `n${(v as Node<unknown>).id}`);
    }
    if (value && typeof value === 'object' && 'op' in value && key !== '') {
      return `n${(value as Node<unknown>).id}`;
    }
    if (key === 'signature') {
      const sig = value as { argTypes: readonly string[]; returnType: string };
      return `(${sig.argTypes.join(', ')}) → ${sig.returnType}`;
    }
    if (key === 'constraint') {
      // An interval of ℝ, or a box of ℂ: [min, max] of the real part, then of the imaginary.
      type End = { value: number | null; inclusive: boolean };
      const side = ({ min, max }: { min: End; max: End }) =>
        `${min.inclusive ? '[' : '('}${min.value ?? '-∞'}, ${max.value ?? '∞'}${max.inclusive ? ']' : ')'}`;
      const box = value as { real: { min: End; max: End }; imag: { min: End; max: End } };
      return `re in ${side(box.real)}, im in ${side(box.imag)}`;
    }
    return value;
  };
  const json = JSON.stringify(selected.node(wholeNode as Node<unknown>['id']), brief, 2);
  // Lists of numbers, names and nulls on one line.
  console.log(
    json.replace(/\[\s+([^[\]{}]*?)\s+\]/g, (_, items: string) => `[${items.replace(/\s+/g, ' ')}]`)
  );
}

heading('11 stage: the plan');
const plan = take(stage(selected));
for (const slot of plan.slots) {
  console.log(`slot ${slot.id.padEnd(6)} ${slot.type}  ${JSON.stringify(slot.source)}`);
}
for (const s of plan.stages) {
  console.log(`stage ${s.id}  ${s.kind}`);
  for (const [key, value] of Object.entries(s)) {
    if (key !== 'id' && key !== 'kind') console.log(`  ${key.padEnd(12)}${JSON.stringify(value)}`);
  }
}
console.log(`hoisted (node → slot): ${JSON.stringify(plan.hoisted ?? {})}`);

heading('12 codegen: the code of each stage');
// The whole chain in one call: what the viewer runs.
const compiled = compileProgram(input, ctx);
for (const [id, code] of Object.entries(compiled.value.code)) {
  console.log(`// ${id}  ${code.kind}`);
  console.log(code.kind === 'js' ? code.source : code.module.trimEnd());
}
if (Object.keys(compiled.value.code).length === 0) console.log('(no stage has code to compile)');

heading('13 evaluator: the plan, running');
// The evaluator makes one JS function per CPU stage, once, and holds the slots.
await loadContour(); // an implicit curve's contouring code loads on demand
const ev = createEvaluator(compiled.value, ctx);
const [X, Y] = plan.axes;
const view = { ranges: { [X]: [-4, 4], [Y]: [-3, 3] } as const, samples: 5 };
const slotIds = plan.slots.map(s => s.id).join(', ');
const round = (v: number) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : v);
const report = (when: string) => {
  const out = ev.run(ev.all(), view);
  console.log(`${when}: slots [${slotIds}] = [${[...ev.slots].map(round).join(', ')}]`);
  for (const [id, curve] of Object.entries(out.curves)) {
    const points = [...curve.xs].map((x, i) => `(${round(x)}, ${round(curve.ys[i])})`);
    console.log(`  ${id} sampled the curve at ${points.join(' ')}`);
  }
  for (const [id, set] of Object.entries(out.sets)) {
    console.log(
      `  ${id} made ${set.xs.length} point(s), the first (${round(set.xs[0])}, ${round(set.ys[0])})`
    );
  }
  for (const [id, contour] of Object.entries(out.contours)) {
    console.log(`  ${id} traced ${contour.xs.length} vertices`);
  }
  for (const s of plan.stages) {
    if (s.kind === 'gpu-field') {
      console.log(
        `  ${s.id} runs on the GPU: ${ev.packUniforms(s.id).byteLength} bytes of uniforms packed for it`
      );
    }
  }
};
report('at the start');
const slider = plan.slots.find(s => s.source.kind === 'slider');
if (slider && slider.source.kind === 'slider') {
  const symbol = slider.source.symbol;
  const rerun = ev.setUniform(symbol, 3);
  console.log(`setUniform(${symbol}, 3) → re-run [${rerun.join(', ')}]`);
  report('after it');
}

heading('diagnostics');
for (const d of compiled.diagnostics) {
  console.log(
    `${d.severity.padEnd(8)}${d.phase.padEnd(9)}${(d.cellId ?? '').padEnd(8)} ${d.message}`
  );
}
