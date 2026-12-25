/**
 * The id pass's shared parts (D59 P1, ticket 2312): what every renderer
 * uses to draw itself into the plot's pick target.
 *
 * The target is `rg32uint`, written with no blending. A pixel holds, in
 * `r`, `entry * 4 + class` (0 where nothing is drawn) and in `g` the
 * member of the collection the pixel belongs to. `entry` names what drew
 * the pixel: the plot registers one per drawing that draws into the pass
 * (`PickEntries` in `layer.ts`), so something no cell draws can register
 * its own (D59 P5). `class` is how the pick ranks hits within its radius:
 * points (markers, text and TeX) before lines before fills.
 *
 * A renderer's pick variant is its color shader with a fragment entry
 * that returns `pickOut(alpha, member, class)` instead of the color: the
 * same coverage, a pixel drawn wherever the color pass gives it an alpha
 * of at least `PICK_ALPHA`. The variant is a pipeline (and usually a
 * module) of its own, built at the first pick, never per query and
 * never by a slider move. Its uniforms (`PickBinding`) are a bind group
 * of their own: the entry, and how a pixel's member is found.
 */

/** The pick target's format. */
export const PICK_FORMAT: GPUTextureFormat = 'rg32uint';

/**
 * How a hit ranks within the pick's radius (D59 P2): the lower first.
 * Markers, text and TeX are `point`.
 */
export const PICK_CLASS = { point: 0, line: 1, fill: 2 } as const;
export type PickClassName = keyof typeof PICK_CLASS;

/**
 * The coverage a pixel needs to count as drawn: the least alpha an
 * 8-bit target shows.
 */
export const PICK_ALPHA = 0.5 / 255;

/** How a pixel's member is found from the index the shader passes to `pickMember`. */
export const PickMembers = {
  /** Every pixel is member 0: a single drawing. */
  none: 0,
  /** The index is the member (an instance per member, none left out). */
  identity: 1,
  /** `members[index]`, from `setMembers`. */
  table: 2,
} as const;

/**
 * The pick uniforms and functions, at bind group `group`: `pickMember(i)`
 * maps an index (an instance, a vertex) to its member, and
 * `pickOut(alpha, member, cls)` writes the pixel or discards it.
 */
export function pickWgsl(group: number): string {
  return /* wgsl */ `
struct PickUniforms {
  entry: u32,
  mode: u32,
  _pick0: u32,
  _pick1: u32,
};
@group(${group}) @binding(0) var<uniform> pickU: PickUniforms;
@group(${group}) @binding(1) var<storage, read> pickMembers: array<u32>;

fn pickMember(i: u32) -> u32 {
  if (pickU.mode == 1u) {
    return i;
  }
  if (pickU.mode == 2u) {
    return pickMembers[min(i, arrayLength(&pickMembers) - 1u)];
  }
  return 0u;
}

fn pickOut(alpha: f32, member: u32, cls: u32) -> vec4u {
  if (!(alpha >= ${PICK_ALPHA})) {
    discard;
  }
  // Never taken: it keeps the members' binding in an automatic layout
  // when the entry's member is a constant.
  if (pickU.mode == 3u) {
    return vec4u(0u, pickMembers[0], 0u, 0u);
  }
  return vec4u(pickU.entry * 4u + cls, member, 0u, 0u);
}
`;
}

/**
 * Make a module's color fragment entry into a pick one: the entry
 * `name`, which returns a `vec4f`, is renamed to a plain function, and a
 * new entry of the same name returns `pickOut` of its alpha. `member` and
 * `cls` are WGSL expressions over the entry's input parameter `input`
 * (its attributes, such as `@builtin(position)`, are kept).
 */
export function pickEntry(
  code: string,
  name: string,
  input: string,
  member: string,
  cls: string
): string {
  const header = new RegExp(
    `@fragment\\s*fn\\s+${name}\\s*\\(\\s*((?:@\\w+(?:\\([^)]*\\))?\\s+)*)(\\w+)\\s*:\\s*(\\w+)\\s*\\)\\s*->\\s*@location\\(0\\)\\s*vec4f`
  );
  const m = header.exec(code);
  if (!m) throw new Error(`pickEntry: no fragment entry ${name}`);
  const [, attributes, param, type] = m;
  const renamed = code.replace(header, `fn ${name}_color(${param}: ${type}) -> vec4f`);
  return `${renamed}
@fragment
fn ${name}(${attributes}${input}: ${type}) -> @location(0) vec4u {
  let pickColor = ${name}_color(${input});
  return pickOut(pickColor.a, ${member}, ${cls});
}
`;
}

/** The parts of `webgpu-instanced-lines`' fragment entry that `pickLineEntry` replaces. */
const LINE_ENTRY = [
  [
    'fn fragmentMain(input: FragmentInput) -> @location(0) vec4f {',
    'fn fragmentMain(input: FragmentInput) -> @location(0) vec4u {',
  ],
  ['return getColor(input.lineCoord', 'return pickLine(input.lineCoord'],
] as const;

/**
 * The line library's fragment module, `code`, with its entry returning
 * the pick target's `vec4u` from our `pickLine`. A module without
 * `pickLine` (the vertex stage's) is returned as it is. The library has no
 * option for this, so its text is replaced and its version is exact in
 * `package.json`; text that is not there throws (ticket 2824).
 */
export function pickLineEntry(code: string): string {
  if (!code.includes('fn pickLine(')) return code;
  return LINE_ENTRY.reduce((out, [from, to]) => {
    if (out.split(from).length !== 2) {
      throw new Error(
        `picking a line needs \`${from}\` once in the shader of webgpu-instanced-lines; ` +
          'this version of the library writes another one'
      );
    }
    return out.replace(from, to);
  }, code);
}

/**
 * A renderer's pick uniforms: the entry it draws as, and the members of
 * its indices, in a 16-byte uniform and a storage buffer. Written only
 * when they change, at a pick draw; nothing is allocated until then.
 */
export class PickBinding {
  private readonly device: GPUDevice;
  private uniform: GPUBuffer | null = null;
  private members: GPUBuffer | null = null;
  private readonly words = new Uint32Array(4);
  private written = false;
  /** The members to upload at the next draw; null when uploaded. */
  private pending: Uint32Array | null = new Uint32Array(1);
  private groups = new WeakMap<GPUBindGroupLayout, GPUBindGroup>();

  constructor(device: GPUDevice) {
    this.device = device;
  }

  /**
   * How a pixel's member is found (`PickMembers`) and, for `table`, the
   * members by index. Kept on the CPU until a pick draws.
   */
  setMembers(mode: number, members?: ArrayLike<number> | null): void {
    if (this.words[1] !== mode) {
      this.words[1] = mode;
      this.written = false;
    }
    if (mode === PickMembers.table) {
      this.pending = members instanceof Uint32Array ? members : Uint32Array.from(members ?? []);
    }
  }

  /** The bind group for a pick pipeline's `layout`, with `entry` written. */
  bindGroup(layout: GPUBindGroupLayout, entry: number): GPUBindGroup {
    const device = this.device;
    this.uniform ??= device.createBuffer({
      label: 'pick-uniforms',
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    if (this.words[0] !== entry) {
      this.words[0] = entry;
      this.written = false;
    }
    if (!this.written) {
      device.queue.writeBuffer(this.uniform, 0, this.words);
      this.written = true;
    }
    const pending = this.pending;
    if (pending) {
      this.pending = null;
      const bytes = Math.max(16, pending.byteLength);
      if (!this.members || this.members.size < bytes) {
        this.members?.destroy();
        this.members = device.createBuffer({
          label: 'pick-members',
          size: Math.max(bytes, (this.members?.size ?? 0) * 2),
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        this.groups = new WeakMap();
      }
      if (pending.byteLength > 0) device.queue.writeBuffer(this.members, 0, pending);
    }
    let group = this.groups.get(layout);
    if (!group) {
      group = device.createBindGroup({
        label: 'pick',
        layout,
        entries: [
          { binding: 0, resource: { buffer: this.uniform } },
          { binding: 1, resource: { buffer: this.members! } },
        ],
      });
      this.groups.set(layout, group);
    }
    return group;
  }

  destroy(): void {
    this.uniform?.destroy();
    this.members?.destroy();
    this.uniform = null;
    this.members = null;
  }
}

/** A color target for the pick pass: the format, no blending. */
export const PICK_TARGET: GPUColorTargetState = { format: PICK_FORMAT };
