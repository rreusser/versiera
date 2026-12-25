# The Plot API

The `Plot` class from `versiera` shows a [definition](/definition) and
holds its live state: the view, the slider values and the problems.

```js
import { Plot } from 'versiera';

const plot = await Plot.create(document.getElementById('plot'));
plot.set({ cells: [{ value: 'y = sin(x)' }] });
plot.on('diagnostics', all => console.log(all));
```

## The Plot class {#plot}

A `Plot` shows one definition in one element and holds its live state.

### `Plot.create` {#create member=create static}

```ts signature
Plot.create(container: HTMLElement, options?: PlotCreateOptions): Promise<Plot>
```

Creates a viewer in `container`; throws `WebGPUNotSupportedError` where there is no WebGPU.

```js
const plot = await Plot.create(document.getElementById('plot'), { colorScheme: 'auto' });
```

The plot fills `container` and follows its size. Check for WebGPU first with
`isWebGPUSupported()` to show a fallback. The options are in
[`PlotCreateOptions`](/api?s=plotcreateoptions).

See also: [`PlotCreateOptions`](/api?s=plotcreateoptions), [`isWebGPUSupported`](/api?s=iswebgpusupported).

### `set` {#set member=set}

```ts signature
plot.set(definition: unknown): void
```

Shows a whole definition; each problem in it becomes a diagnostic, and the rest still draws.

```js
plot.set({ cells: [{ value: 'y = sin(x)' }] });
```

`set` reconciles the new definition against the last one: a cell keeps its
layer by id, written or assigned, and a change to its display only is applied in
place. It never throws for a bad definition; it throws a `TypeError` only for
input that is not JSON data (a function, a class instance, a cycle). A `set`
without `cells` keeps the cells on screen; one without `interactions` or
`style` keeps those.

See also: [The definition format](/definition).

### `setValue` {#setvalue member=setValue}

```ts signature
plot.setValue(name: string, value: PlotValue): void
```

Sets an editable value, a slider or a checkbox, by the name its cell defines; no shader is rebuilt.

```js
plot.setValue('k', 2.5);
plot.setValue('P', [1.3, 2.4]);
```

`value` is what the cell holds:

| The cell                                | `value`                                                                                                     |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| a number, `k := 3`                      | a number: `2.5`                                                                                             |
| a boolean, `on := false`                | `true` or `false`                                                                                           |
| a string, `s := 'peak'`                 | a string: `'trough'`                                                                                        |
| a point or another tuple, `P := (1, 2)` | an array of its components: `[1.3, 2.4]`                                                                    |
| a complex number, `w := 2 + 3i`         | `[re, im]`: `[-1, 0.5]`                                                                                     |
| a list, `L := [(0, 0), (1, 2)]`         | an array of its members, as long as the list: `[[0, 1], [2, 2]]`                                            |
| a set, `S := {1, 2}`                    | an array of its members, in the order written: `[1, 3]`                                                     |
| a destructure, `(a, b) := (1, 2)`       | its tuple, by the name `(a, b)`: `setValue('(a, b)', [3, 4])`; or one part, by its name: `setValue('a', 3)` |

Nested values are nested arrays: `T := (1, 2i)` takes `[1, [0, 2]]`.

`name` is the name the cell defines, never its id. The cells that read the
name follow it, and the `value` event fires with that name: setting `a`
reports `a` and its part, setting `(a, b)` reports the tuple. A value
out of a slider's range is clamped, with a `warning` diagnostic. A value of
another shape or length, or a number that is not finite, changes nothing and is
an `error` diagnostic at the cell until the next `setValue` or `set`. It
sets a value whose `editable` is `false` or a condition that is false now:
those switch off the controls, not the host. It throws when `name` is not
editable: a plain constant is folded and cannot be set.

See also: [`cells[].editable`](/definition?s=cells-editable), [`cells[].slider`](/definition?s=cells-slider), [`cells[].checkbox`](/definition?s=cells-checkbox), [Animate a plot with time](/guide/animate).

### `getValue` {#getvalue member=getValue}

```ts signature
plot.getValue(name: string): PlotValue | undefined
```

An editable value, a slider’s or a checkbox’s, in the shape `setValue` takes; else `undefined`.

```js
const [x, y] = plot.getValue('P');
```

`name` is the name the cell defines, as for `setValue`. A name of an editable
destructure, `a` of `(a, b) := (1, 2)`, reads its part, `1`; `(a, b)` reads
the tuple, `[1, 2]`.

### `sliderScale` {#sliderscale member=sliderScale}

```ts signature
plot.sliderScale(name: string): SliderScale | null
```

Where a slider’s values sit on its track, for a page that draws its own control.

```js
const scale = plot.sliderScale('f');
if (scale) {
  input.min = scale.min;
  input.max = scale.max;
  input.value = scale.to(plot.getValue('f'));
  input.oninput = () => plot.setValue('f', scale.from(Number(input.value)));
}
```

`to` gives a value's position between `min` and `max`, and `from` the value at
a position, within the slider's range. It is `null` for a slider with no
`transform`, which is linear, for one whose transform can't be used, and for a
name that is not a slider.

See also: [`cells[].slider.transform`](/definition?s=cells-slider-transform).

### `getView` {#getview member=getView}

```ts signature
plot.getView(): ViewDefinition
```

The live view, panned and zoomed, in the form of a definition's `view`.

```js
const { 'x-range': xRange, 'y-range': yRange } = plot.getView();
```

See also: [`ViewDefinition`](/api?s=viewdefinition), [`view`](/definition?s=view).

### `snapshot` {#snapshot member=snapshot}

```ts signature
plot.snapshot(): Definition
```

The live state as a definition: the last one set, with the live view and values.

```js
localStorage.saved = JSON.stringify(plot.snapshot());
```

Each value `setValue` or a control changed is written into its cell's
`value` as a literal, `P := (1.3, 2.4)`, and the rest of the cell is kept as
written, `editable` and `slider` included. Passed to `set`, on this plot or
a new one, it reproduces the view, the values and the diagnostics. A range the
definition gave, `x-range` or `y-range`, is written as it was given until the
reader pans or zooms, and from then on as the window on screen: with `aspect`
the window is wider than what was asked for, and [`getView`](/api?s=getview)
returns that window. It always
says the format it is written in, `version`, first. Ids the viewer assigned are left out and written ones kept:
set back into this plot, the cells keep their assigned ids, and a new plot
assigns them afresh. Folders are returned as written, with the cells in them.

See also: [`cells[].id`](/definition?s=cells-id).

### `on` {#on member=on}

```ts signature
plot.on(
  event: 'view' | 'value' | 'diagnostics' | 'select' | 'hover' | 'time',
  handler
): () => void
```

Subscribes to the view, values, diagnostics, selection, hover or time; returns an unsubscribe.

```js
const off = plot.on('diagnostics', all => console.log(all));
```

- `view` fires after a pan, zoom, reset, resize or changed `view`, at most
  once a frame, with a [`ViewDefinition`](/api?s=viewdefinition).
- `value` fires after `setValue`, or a slider, checkbox or point drag changed
  a value, with a [`ValueEvent`](/api?s=valueevent).
- `diagnostics` fires with the whole list of
  [`Diagnostic`](/api?s=diagnostic)s when it changes.
- `select` fires when the selection changes: with the
  [`PickHit`](/api?s=pickhit) a click, a tap or a point's drag selected, with
  `{ cellId, member }` after [`select`](/api?s=select), and with `null`
  when it is cleared (a click on empty space, `select(null)`, or the selected
  cell removed by `set`).
- `hover` fires when the hit under the pointer changes, to another drawing
  or member or to another point on it, with the `PickHit`, or `null` where
  nothing is drawn and when the pointer leaves. A plot with no `hover`
  handler, and no drawing whose `readout` holds, picks nothing as the
  pointer moves.
- `time` fires with [`currentTime`](/api?s=currenttime) after a frame that drew
  another time, on `pause` and `play`, and when
  [`animated`](/api?s=animated) changes.

See also: [`ViewDefinition`](/api?s=viewdefinition), [`Diagnostic`](/api?s=diagnostic).

### `diagnostics` {#diagnostics member=diagnostics}

```ts signature
plot.diagnostics(): Diagnostic[]
```

Every current problem and note, replaced after each `set` and `setValue`.

```js
const errors = plot.diagnostics().filter(d => d.severity === 'error');
```

A GPU device the browser loses (a driver reset, a change of GPU) is one error
with no cell, until the plot has made itself again on another device, which it
does on its own.

See also: [`Diagnostic`](/api?s=diagnostic).

### `cellIds` {#cellids member=cellIds}

```ts signature
plot.cellIds(): string[]
```

The id of each cell of the last `set`, in order: the written id or the one assigned.

```js
const first = plot.describe(plot.cellIds()[0]);
```

Notes and invalid cells are included. An editor that holds cells by position
uses it to call `describe` and to file diagnostics under rows.

See also: [`cells[].id`](/definition?s=cells-id).

### `systemValues` {#systemvalues member=systemValues}

```ts signature
plot.systemValues(): Record<string, number | string | boolean | [number, number] | null>
```

The values the plot provides now, by their `@` names: `@width`, `@time`, `@pointer`, …

```js
const seconds = plot.systemValues()['@time'];
```

An editor shows them beside each name in its completion list. `@value`,
`@index` and `@cell` belong to a drawing, not to the plot, and are not here.

See also: [System values](/language/host#host-values).

### `measuredRanges` {#measuredranges member=measuredRanges}

```ts signature
plot.measuredRanges(id: string): Promise<{ text: string, min: number, max: number }[]>
```

What `@min(v)` and `@max(v)` are now in a cell's display: each expression measured, and its range.

```js
const [range] = await plot.measuredRanges('field');
```

`text` is the expression as written, such as `abs(@value)`. An expression
`normalize(v)` measures is here too. The ranges follow the view, so ask again
after it moves; a cell that measures nothing gives an empty array.

See also: [System values](/language/host#host-values).

### `describe` {#describe member=describe}

```ts signature
plot.describe(cellId: string, options?: DescribeOptions): CellDescription | undefined
```

What a cell draws and why, in the language’s own words; `undefined` for an unknown id.

```js
plot.describe('cell-1').drawnAs; // 'line'
```

The answer is a [`CellDescription`](/api?s=celldescription). Four options
add more, for tools:

- `constraints: true` adds `constraints`: each subexpression of the cell's
  `value` with its `range`, its type and the interval the compiler proved for
  it (`"[0, 10]"` for a slider over that range, `"ℝ"` for an axis). It depends
  on slider ranges, never on a slider's value or the view.
- `algorithms: true` adds `algorithms`: for each call, its `range`,
  `function`, the `algorithm` that computes it (`"real"`, `"real-or-nan"`
  or `"complex"`) and a `reason`. In `y = sqrt(x)` the `sqrt` is
  `"real-or-nan"`; in `y = sqrt(x)^2` it is `"complex"`, so the line is
  drawn for x < 0 too. The choice never changes what is drawn.
- `colors: true` adds `colors`: what each color property the cell writes
  says, by name, with ranges into its text, so a style panel can edit the text
  and nothing else. A literal is `{ kind: "constant", rgba, range }`; one call
  of a map is `{ kind: "map", name, nameRange, t, fit? }`, where `fit`
  describes a `normalize` or `centered` argument and its ends; anything else
  is `{ kind: "expression" }`.
- `value: true` adds `value`: what a cell that draws nothing, or whose value
  is a number or a collection of them, works out to, when it is known without running. `a := pi/2` gives
  `{ text: "1.5708", real: 1.5707963267948966, truncated: false }`. `text` is
  the value in the language, numbers to 6 significant digits; `real` is there
  for one real number; `truncated` is `true` when a long list or text is cut,
  as in `[1, 4, 9, …] (100 members)`, and `full` then has up to 100 members. A
  value that reads a slider or an editable value is worked out at what that is now; ask again
  after a `value` event. A function, a slider, a cell with an error and a value that reads an
  axis or a system value have none. Add
  `source`, a text, for the value the cell would have with that text, which
  is not set: `describe("e", { value: true, source: "e := c + d" })`.

See also: [`CellDescription`](/api?s=celldescription).

### `catalog` {#catalog member=catalog}

```ts signature
plot.catalog(): CatalogEntry[]
```

Every name a cell of this plot can write, and what each one is, for an editor.

```js
const functions = plot.catalog().filter(e => e.kind === 'function' && e.available);
```

Each name is there once, as a [`CatalogEntry`](/api?s=catalogentry): the names
the cells define, the axes, every function and constant of the plot’s libraries,
the `@` names and the language’s own words. A definition hides a library name,
as it does in a cell. A name bound inside a function or a comprehension is not
there, nor is a display property. The list changes when a `set` does.

See also: [`CatalogEntry`](/api?s=catalogentry), [Functions and constants](/functions).

### `pick` {#pick member=pick}

```ts signature
plot.pick(x: number, y: number, options?: { radius?: number }): Promise<PickHit | null>
```

What is drawn at a point of the canvas: the cell, which member, and where in data units.

```js
const hit = await plot.pick(event.offsetX, event.offsetY, { radius: 6 });
```

`x` and `y` are CSS pixels from the canvas's top left, as a pointer event's
`offsetX` and `offsetY`. The answer is a [`PickHit`](/api?s=pickhit), or
`null` where nothing is drawn. It agrees with the picture: the cell drawn on
top wins, and a line is hit where its width and dashes draw it, a field where
it is defined, a drawing `omit` leaves out nowhere.

`radius` (CSS pixels, default 0) widens the search: within it the nearest
thing drawn wins, points, text and TeX labels before lines before fills, so a
thin line over a field is found without hitting it exactly. A draggable point
under the pointer wins over everything.

The plot draws its drawings once more, into a target of its own, the first
time a pick needs it after the picture changes, and keeps that image: a pick
of a plot at rest is a lookup, and its promise is already resolved. While a
gesture moves the view or the plot animates, each pick draws a small window
around the point instead. A plot that is never picked never draws it.

See also: [`pickAll`](/api?s=pickall), [Find what is under the pointer](/guide/embed?s=find-what-is-under-the-pointer).

### `pickAll` {#pickall member=pickAll}

```ts signature
plot.pickAll(x: number, y: number, options?: { radius?: number }): Promise<PickHit[]>
```

Everything drawn at a point of the canvas, one hit per cell and member, the drawing on top first.

```js
const under = await plot.pickAll(x, y); // [topmost, …, bottom]
```

As [`pick`](/api?s=pick), but every cell that draws there, not only the one
on top: a disc over a field gives both, the disc first. Within `radius` each
cell and member is listed once, at its nearest pixel. It draws each cell into a
small window around the point, so its promise resolves after a frame's work.

See also: [`pick`](/api?s=pick).

### `select` {#select member=select}

```ts signature
plot.select(cellId: string | null, member?: number): void
```

Selects a cell's drawing, or a member of its collection, or clears the selection.

```js
plot.select('wave'); // plot.select('dots', 2), plot.select(null)
```

A click or tap on a drawing selects it and a click on empty space clears it;
`select` does the same from your code, and fires `select` when the
selection changes. `member` (default 0) is the index in the cell's
collection, as [`PickHit`](/api?s=pickhit) counts it. An id that is not
one of [`cellIds`](/api?s=cellids) throws, as does a member that is not
a whole number. Dragging a point selects it too. A pan, a zoom or a pinch
selects nothing.

The plot shows the selection where a display expression reads
`selected` (`"line-width": "if(selected, 3, 1.5)"`), and with the halo
of [`selectionHalo`](/api?s=plotcreateoptions) if you ask for one:
selecting changes a value and builds nothing, as a slider does. The halo has two strengths. A
member that was picked, by a click or by `select` with a `member`, has it whole, and the rest of
its cell a quarter of it. A cell selected with no `member` has a quarter of it all over. The selection survives
`set` while its cell does, and is not part of
[`snapshot`](/api?s=snapshot).

See also: [`selection`](/api?s=selection), [`on`](/api?s=on), [Show the selected drawing](/guide/embed?s=show-the-selected-drawing).

### `highlight` {#highlight member=highlight}

```ts signature
plot.highlight(cellIds: readonly string[]): void
```

Draws the selection's halo round several cells' drawings, without selecting them.

```js
plot.highlight(['wave', 'dots']); // plot.highlight([])
```

For a group of drawings, such as the cells of a folder. It draws the halo of
[`selectionHalo`](/api?s=plotcreateoptions), at a quarter of its strength, so it shows nothing without that
option, and nothing on a scalar field. Display expressions that read `selected` do not
see it, and no event fires. Each call replaces the last, and the next `select`,
click or tap clears it. An id that is not one of [`cellIds`](/api?s=cellids) throws.

See also: [`select`](/api?s=select).

### `selection` {#selection member=selection}

```ts signature
plot.selection(): { cellId: string; member: number } | null
```

The selected cell and member, or `null`.

```js
const { cellId, member } = plot.selection() ?? {};
```

See also: [`select`](/api?s=select).

### `pause` {#pause member=pause}

```ts signature
plot.pause(): void
```

Holds `@time` where it is: an animated plot stops moving.

```js
button.onclick = () => (plot.paused ? plot.play() : plot.pause());
```

A paused plot still follows a pan, a slider and `set`; it only draws no frames
of its own, so [`whenIdle`](/api?s=whenidle) resolves. The clock is live
state, not part of the definition: `set` keeps it, and
[`snapshot`](/api?s=snapshot) does not record it. An attached layer in
`continuous` mode keeps drawing.

See also: [`currentTime`](/api?s=currenttime), [Pause an animation from your page](/guide/animate?s=pause-it-or-change-its-speed-from-your-page).

### `play` {#play member=play}

```ts signature
plot.play(): void
```

Runs `@time` on from where `pause` held it.

```js
plot.play();
```

See also: [`pause`](/api?s=pause).

### `paused` {#paused member=paused getter}

```ts signature
plot.paused: boolean
```

Whether the clock is held: `true` from `pause()` to `play()`. Read-only.

```js
button.textContent = plot.paused ? 'Play' : 'Pause';
```

See also: [`pause`](/api?s=pause).

### `animated` {#animated member=animated getter}

```ts signature
plot.animated: boolean
```

Whether a cell reads `@time`, so that the plot moves unless it is paused. Read-only.

```js
playButton.hidden = !plot.animated;
```

See also: [`paused`](/api?s=paused), [`on`](/api?s=on).

### `currentTime` {#currenttime member=currentTime getter}

```ts signature
plot.currentTime: number
```

`@time` in seconds, as last drawn. Set it to seek, playing or paused.

```js
plot.pause();
plot.currentTime = 2;
```

The clock starts at 0, or at the start of `view.time-range`, and counts while the plot is animating: while a cell reads
`@time` and frames are drawn. A hidden tab draws none, so the clock goes on from
where it was when the tab comes back, and a frame that took longer than 0.1 s
counts as 0.1 s. A time below 0 is a time like any other. A seek holds automatic color ranges, as a
frame does. Throws a `TypeError` for a number that is not finite.

See also: [`pause`](/api?s=pause), [System values](/language/host#host-values).

### `playbackRate` {#playbackrate member=playbackRate getter}

```ts signature
plot.playbackRate: number
```

How many seconds `@time` moves in a second. Default 1.

```js
slider.oninput = () => (plot.playbackRate = Number(slider.value));
```

A new rate counts from now on, so the plot changes speed without a jump. 0 holds
the clock, and a negative rate runs it back, to 0, where it stops. Throws a
`TypeError` for a number that is not finite.

See also: [`currentTime`](/api?s=currenttime), [Pause an animation from your page](/guide/animate?s=pause-it-or-change-its-speed-from-your-page).

### `attachLayer` {#attachlayer member=attachLayer}

```ts signature
plot.attachLayer(options: CustomLayerOptions): AttachedLayer
```

Adds your own WebGPU drawing to the plot, synced to its pan and zoom.

```js
const layer = plot.attachLayer({
  frame: ({ pass }) => {
    /* draw */
  },
});
```

Its `init` is given the GPU device, once, and again with a new one if the
browser loses the first; its `frame`, the render pass and the
view matrix each time the plot draws. The handle has `invalidate()` (draw
again), `detach()` and `setRenderMode()`. `set` never touches attached layers.

See also: [`CustomLayerOptions`](/api?s=customlayeroptions), [`ZOrder`](/api?s=zorder).

### `setColorScheme` {#setcolorscheme member=setColorScheme}

```ts signature
plot.setColorScheme(colorScheme: 'light' | 'dark' | 'auto'): void
```

Switches between light and dark: the host value `@colorScheme`; `'auto'` follows the system's setting.

```js
plot.setColorScheme('dark');
```

Sets the host value `@colorScheme` that cells and style colors read, so the
default theme's colors and any `if(@colorScheme == 'dark', …, …)` follow it. A
plot that reads `@colorScheme` in a cell is made again, which may build shaders;
one that reads it only in its style writes colors and rebuilds nothing.

See also: [`colorScheme`](/api?s=colorscheme), [`style`](/definition?s=style).

### `setStyle` {#setstyle member=setStyle}

```ts signature
plot.setStyle(style: StyleOverrides): void
```

Replaces the host's style overrides; the definition's `style` applies over them.

```js
plot.setStyle({ background: "if(@colorScheme == 'dark', '#000000', 'white')" });
```

Any subset of the [style properties](/display?s=style), one flat
object; a color may be an expression of constants and `@colorScheme`. `{}` clears them. An unknown key or a bad value is
warned about on the console and left out. No shader is rebuilt.

See also: [`style`](/definition?s=style), [`THEMES`](/api?s=themes).

### `colorScheme` {#colorscheme member=colorScheme getter}

```ts signature
plot.colorScheme: 'light' | 'dark'
```

The color scheme in effect, `'auto'` resolved. Read-only.

```js
if (plot.colorScheme === 'dark') {
  /* … */
}
```

### `style` {#style member=style getter}

```ts signature
plot.style: PlotStyle
```

The complete style in effect: the theme with every override applied. Read-only.

```js
const background = plot.style.background;
```

### `whenIdle` {#whenidle member=whenIdle}

```ts signature
plot.whenIdle(): Promise<void>
```

Resolves once the plot has drawn what it has and nothing is in flight.

```js
plot.setValue('a', 2);
await plot.whenIdle();
console.log(plot.diagnostics());
```

Nothing in flight means no frame scheduled, no shader compiling, no renderer
loading, no color range waiting for the view to settle, no attached layer
`busy()`, and the GPU done with the work submitted. An animated plot that is
not paused never stops drawing; for it, `whenIdle` resolves once the rest holds and a frame has
been drawn. To read the plot's pixels use [`capture`](/api?s=capture), which waits
in the same way: the canvas itself reads as empty once its frame is shown. If the browser loses the GPU
device, it waits for the plot to be drawn on another, and resolves with nothing
drawn when there is none.

### `capture` {#capture member=capture}

```ts signature
plot.capture(options?: { time?: number }): Promise<ImageBitmap>
```

Resolves with the plot’s pixels: the frame as it is now, or the frame at a given `@time`.

```js
plot.pause();
const frame = await plot.capture({ time: 2 });
context2d.drawImage(frame, 0, 0);
```

It waits until the plot is idle, as [`whenIdle`](/api?s=whenidle) does, draws a frame
and copies the canvas. A WebGPU canvas can be read only in the task that drew it,
and the plot draws in an animation frame of its own, so a page that reads the
canvas itself may read nothing: ask for the frame here.

With `time`, the clock is moved there first, as setting
[`currentTime`](/api?s=currenttime) moves it, and it stays there. Call
[`pause`](/api?s=pause) before taking a sequence of frames, so that the clock does
not run on between them. The image has the canvas's size in device pixels;
[`setFixedSize`](/api?s=setfixedsize) chooses it. What is made of the frames (a
PNG, a video) is the page's own work. Rejects after `destroy`, and when the GPU
device is lost.

See also: [`setFixedSize`](/api?s=setfixedsize), [`currentTime`](/api?s=currenttime).

### `setFixedSize` {#setfixedsize member=setFixedSize}

```ts signature
plot.setFixedSize(size: { width: number; height: number; pixelRatio?: number } | null): void
```

Draws at a given size and pixel ratio, whatever the size of the container.

```js
// A 1920 by 1080 canvas on any screen.
plot.setFixedSize({ width: 1280, height: 720, pixelRatio: 1.5 });
const frame = await plot.capture();
plot.setFixedSize(null);
```

`width` and `height` are CSS pixels, the unit of line widths and text sizes, and
`pixelRatio` is device pixels per CSS pixel (the screen's when left out). The
canvas has `width * pixelRatio` by `height * pixelRatio` pixels, never more than
the GPU's largest texture. The canvas is stretched to the container, which the page
may size as it likes; pointer positions are right only where the container has
this size. With an aspect lock the view is refitted, as on a resize. `null`
follows the container again. Throws a `TypeError` for a size that is not finite
and positive.

See also: [`capture`](/api?s=capture).

### `destroy` {#destroy member=destroy}

```ts signature
plot.destroy(): void
```

Removes the canvas and its listeners and frees the GPU device the plot made.

```js
plot.destroy();
```

The device an attached layer was given is lost with it. Calling it again does
nothing.

## Other exports {#exports}

Helpers for a host page, from `versiera` where the sample shows no import.
`versiera/render` is the renderer on its own, `versiera/properties` the
display and style properties as data, and `versiera/editor` the editor and what
it needs. [Embed a plot](/guide/embed) says where to load them from.

### `isWebGPUSupported` {#iswebgpusupported exports=isWebGPUSupported}

```ts signature
isWebGPUSupported(): Promise<boolean>
```

Whether this browser can create a plot, so a page can show a fallback instead.

```js
if (!(await isWebGPUSupported())) el.textContent = 'This plot needs WebGPU.';
```

See also: [`Plot.create`](/api?s=create).

### `WebGPUNotSupportedError` {#webgpunotsupportederror exports=WebGPUNotSupportedError}

```ts signature
class WebGPUNotSupportedError extends Error
```

What `Plot.create` throws without WebGPU; its `message` says why.

```js
catch (e) { if (e instanceof WebGPUNotSupportedError) showFallback(); }
```

### `DEFAULT_INTERACTIONS` {#default-interactions exports=DEFAULT_INTERACTIONS}

```ts signature
const DEFAULT_INTERACTIONS: readonly ('pan' | 'zoom' | 'reset')[];
```

The gestures a definition without `interactions` gets; send it to return to them.

```js
plot.set({ ...definition, interactions: [...DEFAULT_INTERACTIONS] });
```

See also: [`interactions`](/definition?s=interactions).

### `DEFINITION_VERSION, migrateDefinition` {#definition-version exports=DEFINITION_VERSION,migrateDefinition}

```ts signature
const DEFINITION_VERSION: number;
function migrateDefinition(definition: unknown): {
  definition: unknown;
  notes: MigrationNote[];
  problems: VersionProblem[];
};
```

The definition format this library reads and writes, and the function that brings an older definition up to it.

```js
const { definition, notes } = migrateDefinition(JSON.parse(localStorage.saved));
```

`set` calls `migrateDefinition` itself; call it to read or store a definition
without a plot, as a server that saves plots does. A definition without a
`version`, or with the current one, comes back as it was. An older one comes
back in the current format, with a note for each change. A version the library
cannot read is a problem at `version`, and the definition comes back without it.

See also: [`version`](/definition?s=version).

### `ZOrder` {#zorder exports=ZOrder}

```ts signature
const ZOrder: { AxesBackground: 100; Data: 500; AxesForeground: 900; Labels: 1000 };
```

The depths of the plot's own layers, for placing an attached layer among them.

```js
plot.attachLayer({ zOrder: ZOrder.Data - 10, frame });
```

Every cell is drawn at `ZOrder.Data`, the first on top. An attached layer's
default, `ZOrder.Data + 10`, is over every cell; below `ZOrder.Data` it is under
them. Of two layers at the same depth, the one attached later is on top.

See also: [`CustomLayerOptions`](/api?s=customlayeroptions).

### `parsePlotSpec` {#parseplotspec exports=parsePlotSpec}

```ts signature
parsePlotSpec(input: unknown): PlotSpec
```

Checks a definition against the schema and throws a `SchemaError` at its first problem.

```js
parsePlotSpec({ view: { aspect: true } }); // throws at view.aspect
```

See also: [`parsePlotSpecParts`](/api?s=parseplotspecparts).

### `parsePlotSpecParts` {#parseplotspecparts exports=parsePlotSpecParts}

```ts signature
parsePlotSpecParts(input: unknown): { spec: PlotSpec; problems: SpecProblem[]; cellIndices: number[]; cellPaths: (string | number)[][] }
```

Checks a definition part by part, as `set` does: a bad part is left out and reported.

```js
const { problems } = parsePlotSpecParts(definition);
```

A bad `view`, `display` or `interactions` reads as absent; a bad cell, or
one whose written id repeats an earlier one, is dropped from `spec.cells`.
Each problem has a `path`, a `message` and, inside a cell with a written id,
its `cellId`.

`spec.cells` is the flat list, with each folder replaced by the cells it holds,
as it is from `parsePlotSpec`. `cellIndices` gives each kept cell's position in
the input's flat list, and `cellPaths` its path as written,
`['cells', 1, 'cells', 0]` for a cell in a folder.

### `applyFix` {#applyfix exports=applyFix}

```ts signature
applyFix(definition, diagnostic: Diagnostic, index = 0): definition
```

A new definition with one of a diagnostic's `fixes` made.

```js
const [problem] = plot.diagnostics();
plot.set(applyFix(definition, problem));
```

Pass the definition the plot was last set to. The result is that same object
when there is nothing to do: the diagnostic has no fix at `index`, or its cell
or its text is gone. The plot itself is not changed until you `set` the result.

See also: [`Diagnostic`](/api?s=diagnostic).

### `SchemaError` {#schemaerror exports=SchemaError}

```ts signature
class SchemaError extends Error {
  path: (string | number)[];
  detail: string;
}
```

What `parsePlotSpec` throws: `path` says where, `detail` what is wrong.

```js
catch (e) { if (e instanceof SchemaError) mark(e.path, e.detail); }
```

### `THEMES, THEME_NAMES` {#themes exports=THEMES,THEME_NAMES}

```ts signature
const THEMES: Record<ThemeName, Theme>;
const THEME_NAMES: readonly ThemeName[];
```

The built-in themes as style properties, and their names, `default` first.

```js
plot.setStyle(THEMES.topology); // the topology theme's look
```

A theme sets the colors, the foreground and the three color maps. `default`'s
colors are conditionals on `@colorScheme`; the others are plain colors.

See also: [`style`](/definition?s=style), [Themes](/display?s=themes).

### `PROPERTY_SPEC` {#property-spec}

```ts signature
const PROPERTY_SPEC: { drawings: readonly DrawingSpec[]; properties: readonly PropertySpec[] };
```

Every display and style property as plain data: name, type, range, default, label and group.

```js
import { PROPERTY_SPEC } from 'versiera/properties';

PROPERTY_SPEC.properties.find(p => p.name === 'complex-field-mag-contour-opacity').label; // 'Opacity'
```

The plot's own checks and defaults are derived from it, and an editor can build
its controls from it alone: one control per `type`, the rest from the entry.
`versiera/properties` loads nothing else of the plot, and
`versiera/properties.json` is the same as JSON.
`type` and `axes` are marked `perCell`: their values are decided per cell.

See also: [Display properties, as data](/display?s=as-data).

### `PART_ATTRIBUTES` {#part-attributes}

```ts signature
const PART_ATTRIBUTES: Record<PartName, readonly PartAttribute[]>; partPropertyNames(part: PartDeclaration): string[]
```

The attributes of each part a drawing paints (`line`, `fill`, `contour`, `halo`, `head`), and their names.

```js
import { partPropertyNames } from 'versiera/properties';

partPropertyNames({ part: 'halo', prefix: 'text-halo' }); // ['text-halo-width', 'text-halo-color']
```

A part has the same attributes on every drawing that has it. Each of
`PROPERTY_SPEC.drawings` lists its `parts` beside its body, as `{ part, prefix }`;
`partPropertyName(prefix, attribute)` is one attribute's property, and a head's
`ends` is the prefix itself.

See also: [Display properties, as data](/display?s=as-data).

### `View` {#view}

```ts signature
new View(container: HTMLElement, margins?: ViewMargins)
```

The window onto the data and its pan and zoom, for drawing with the renderers alone.

```js
import { View } from 'versiera/render';

const view = new View(container);
view.apply({ xRange: [-1, 1], yRange: [-1, 1] });
```

It reads `viewport`, `plotRect`, `cssWidth`, `cssHeight` and `dpr` for
each frame. A `Plot` makes its own, and gives it to an attached layer.

### `dataToCanvas, canvasToData` {#datatocanvas}

```ts signature
dataToCanvas(x: number, y: number, viewport: Viewport, rect: PlotRect): [number, number]
canvasToData(px: number, py: number, viewport: Viewport, rect: PlotRect): [number, number]
```

Converts between data coordinates and CSS pixels on the canvas, for a view and plot area.

```js
import { dataToCanvas } from 'versiera/render';

const [px, py] = dataToCanvas(1, 0, view.viewport, view.plotRect);
```

### `dataToClipMatrix, pixelToClipMatrix` {#datatoclipmatrix}

```ts signature
dataToClipMatrix(viewport: Viewport, rect: PlotRect, cssWidth: number, cssHeight: number): Float32Array
pixelToClipMatrix(cssWidth: number, cssHeight: number): Float32Array
```

The 4×4 matrices from data coordinates, or CSS pixels, to clip space, for a shader.

```js
import { dataToClipMatrix } from 'versiera/render';

const m = dataToClipMatrix(view.viewport, view.plotRect, view.cssWidth, view.cssHeight);
```

### `editorSupport` {#editorsupport}

```ts signature
editorSupport(plot: Plot | (() => Plot | null), options?: { libraries?; colorScheme? }): EditorSupport
```

What an editor needs to know of a plot's language and style, from `versiera/editor`.

```js
import { attachEditor, editorSupport } from 'versiera/editor';

const support = editorSupport(plot, { libraries });
const editor = attachEditor(document.getElementById('editor'), plot, { support });
```

It holds the display properties and themes, the color maps, the functions a
cell can call and the names in scope as one is typed. Give it the `libraries`
the plot was created with. A page with no editor loads none of it.

See also: [Add the editor](/guide/embed?s=add-the-editor).

## Payloads {#types}

The shapes the members return and the events carry.

### `PlotCreateOptions` {#plotcreateoptions}

```ts signature
interface PlotCreateOptions
```

Options of `Plot.create`: libraries, colors, style, font, TeX, halo, shaders, evaluation, `unsafeEval`, `editorLink`.

```js
{ libraries: [createExtendedLibrary()], colorScheme: 'auto', tex: createTexTypesetter() }
```

| Option          | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `libraries`     | More function libraries, after the built-in ones. The extended math library is opt-in: `createExtendedLibrary()` from `versiera/extended`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `colorScheme`   | `'light'` (the default), `'dark'` or `'auto'`, which follows the system: the host value `@colorScheme`. The old name, `theme`, warns and is ignored.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `style`         | Style overrides, as `setStyle` takes them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `text`          | The label font's atlas URLs (`defaultFontAtlas()` by default), or `false` for no text.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `tex`           | A TeX typesetter for `tex` cells: `createTexTypesetter()` from `versiera/tex`. Without it a `tex` cell is an error that names the package.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `selectionHalo` | `{ width, color }`: a halo round the selected drawing, fading out over `width` CSS pixels on each side, in a CSS color. A member that was picked has it whole, and the rest of its cell, or all of a cell selected with no member, a quarter of it. It takes the place of any halo the definition gives the drawing. Text and formulas keep their own halo, and this one goes round it, a little away from the letters, so they can be read. None by default. A complex field has a faint one along its contours, and a scalar field none.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `shaders`       | `false` turns shader cells off, for a host that shows definitions it did not write: a shader cell is then an error and draws nothing. Default `true`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `evaluation`    | Where costly drawings are computed (implicit curves, for now), so a slow one does not hold up a slider or a pan. `'auto'`, the default, computes on the main thread until a drawing takes 4 ms or more, then in the plot's own worker; meanwhile the plot shows the last result until the next arrives. The picture is the same either way. With `libraries`, `'auto'` stays on the main thread, because a worker cannot be sent functions: pass a worker that serves them, `{ worker: () => new Worker(new URL('./evaluation-worker.js', import.meta.url), { type: 'module' }) }`, whose module is `serveEvaluation({ libraries: [createExtendedLibrary()] })` from `versiera/core/worker`. `'main'`: never a worker. `inlineMs` is the time that sends a drawing to the worker (`0`: every time). When the worker cannot start or fails or computes with other functions than the page, the plot computes on the main thread and says so in an `info` diagnostic. |
| `unsafeEval`    | Whether the plot may make JavaScript from its formulas, which a page with a content security policy has to allow with `'unsafe-eval'` in `script-src`. Default `true`: the plot does so where the page allows it; where it does not, the plot still draws, and says in an `info` diagnostic that it is slower. `false`: it never does, and says nothing. The picture is the same. What the page's processor computes (curves, sets of points, implicit curves, shared values) takes about three times as long in a typical plot, and up to some 50 times in one with long loops. Scalar and complex fields are computed on the graphics card and are as fast as before.                                                                                                                                                                                                                                                                                             |
| `editorLink`    | Whether a small button shows at the plot's top right corner while the mouse is over it. It opens the plot as it is now, sliders and view included, in the editor at versiera.xyz, in a new tab: a copy, which changes nothing on your page. Default `true`; `false` leaves it out. The plot is in the part of the address after `#`, which browsers do not send, so no server sees it. The editor has the extended math library, but not `libraries` of your own.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

See also: [`Plot.create`](/api?s=create).

### `Diagnostic` {#diagnostic}

```ts signature
interface Diagnostic {
  severity: 'error' | 'warning' | 'info';
  phase: 'schema' | 'parse' | 'resolve' | 'type' | 'plan' | 'codegen' | 'gpu';
  message: string;
  cellId?: string;
  path?: (string | number)[];
  range?: [number, number];
  code?: DiagnosticCode;
  limit?: LimitId;
  docs?: { page: 'language' | 'functions' | 'definition'; id: string };
  fixes?: Fix[];
}
```

One problem or note: how bad, which phase found it, what it says, and where.

```json
{
  "severity": "error",
  "phase": "parse",
  "code": "missing-operator",
  "message": "there is no operator between `2` and `x`; to multiply them write `2 * x`",
  "cellId": "cell-1",
  "path": ["cells", 0, "value"],
  "range": [5, 6],
  "fixes": [{ "title": "Write `2 * x`", "edits": [{ "range": [5, 5], "text": " * " }] }]
}
```

`path` points into the definition; `range` is half-open character offsets
into the cell's `value`: enough for an editor to mark the text. The other
fields are for a tool that does more than show the message. A later version may
add fields, so ignore the ones you do not know.

`code` says which mistake it is. It stays the same when the wording improves, so
test it and never the message. These are the ones an editor treats differently:

- `not-supported`: the program means something that cannot run yet; the
  language reference lists these under "Limits today".
- `display-not-applicable`, `display-not-per-sample`,
  `display-type-fallback`: a display setting that is kept but does not apply
  to what the cell draws now, which an editor shows dimmed, not as a mistake.
- `incomplete-input`: a `parse` warning on text that reads as unfinished;
  `range` marks where it ends.

`limit` goes with `not-supported` and names the row of "Limits today".
`docs` is the reference section that explains the rule, as a page and a section's
id, for a host to make a link of. `fixes` holds at most two ways out, the
likeliest first. Each has a `title` to put on a button, and `edits` of the text
or a cell to add, `addCell`, which [`applyFix`](/api?s=applyfix) makes.

See also: [`diagnostics`](/api?s=diagnostics), [Limits today](/language).

### `CellDescription` {#celldescription}

```ts signature
interface CellDescription
```

What `describe` returns: the value's type, the drawing chosen and why, and the other choices.

```json
{
  "type": "a curve",
  "drawnAs": "line",
  "reason": "…",
  "alternatives": ["scalar-field", "complex-field"]
}
```

| Field                                          | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`                                         | The value's type in the language's words: `"a set of 9 points"`, `"a real field"`, `"an equation"`. Absent when nothing is drawn.                                                                                                                                                                                                                                                                                                                                    |
| `drawnAs`                                      | The drawing, one of the names `display.type` takes (`line`, `scalar-field`, `points`, `circle`, …), or `null`.                                                                                                                                                                                                                                                                                                                                                       |
| `reason`                                       | Why: `"a real expression in both x and y, drawn as a complex field (display.type)"`.                                                                                                                                                                                                                                                                                                                                                                                 |
| `alternatives`                                 | The other `display.type` values the value allows, for an editor's menu.                                                                                                                                                                                                                                                                                                                                                                                              |
| `displayTypes`                                 | Every `display.type` the value allows, the default first.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `properties`                                   | The display properties the drawing reads.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `defaults`                                     | Where the style gives a property's default (a line's color and width, a label's color, size and halo), the value this cell is drawn with.                                                                                                                                                                                                                                                                                                                            |
| `perSample`                                    | The display properties whose expressions vary over the drawing.                                                                                                                                                                                                                                                                                                                                                                                                      |
| `fixed`                                        | For points: why the pointer can drag none of them now, such as "the points read no editable value". Absent when one drags.                                                                                                                                                                                                                                                                                                                                           |
| `axes`                                         | A cell with `display.axes`: its own screen variables.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `numbers`                                      | `"real"` on a cell computed in ℝ.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `completed`                                    | For text that reads as unfinished, the completed text it was read as.                                                                                                                                                                                                                                                                                                                                                                                                |
| `evaluation`, `pending`                        | `"worker"` when the drawing was last computed in the plot's worker (`evaluation`); `pending` is `true` while a computation for it is on its way.                                                                                                                                                                                                                                                                                                                     |
| `editable`                                     | A cell whose value is editable, a slider's included: `{ name, takes, control, enabled }`. `takes` says what `setValue` takes; `control` is `"slider"`, `"checkbox"` (a boolean), `"drag"` when a drawn point drags it (a point, a list of points, a complex number, or a value a dragged point is computed from) or `null` when only `setValue` sets it; `enabled` is `false` while `editable` is `false` or its condition is false, so an editor greys the control. |
| `constraints`, `algorithms`, `colors`, `value` | Added by `describe`'s options.                                                                                                                                                                                                                                                                                                                                                                                                                                       |

The same value written another way (a literal set, a name, a function's result)
has the same `type` and the same drawing.

See also: [`describe`](/api?s=describe).

### `CatalogEntry` {#catalogentry}

```ts signature
interface CatalogEntry
```

What `catalog` says of one name: how it is written, what it is and where it is documented.

```json
{
  "name": "besselj",
  "kind": "function",
  "usage": "besselj(n, x)",
  "params": ["n", "x"],
  "summary": "Bessel function of the first kind",
  "notation": "J_{n}(x)",
  "source": "extended",
  "available": true
}
```

| Field                                     | What it is                                                                                                                        |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `name`, `kind`                            | The name, and `"function"`, `"constant"`, `"axis"`, `"host"` (an `@` name), `"definition"` or `"keyword"`.                        |
| `usage`, `calls`                          | How a function is written, with its arguments named, and every way to call it.                                                    |
| `params`, `variadic`                      | The names of the arguments in `usage`; `variadic` when the last one repeats.                                                      |
| `summary`, `description`, `documentation` | A few words, one line, and the full text. A definition's `summary` says what its value is: `"a slider"`, `"a list of 3 numbers"`. |
| `notation`                                | A function or a constant as LaTeX.                                                                                                |
| `examples`                                | Some functions: calls, each with its value.                                                                                       |
| `source`                                  | The library that supplies it, `"language"`, or `"plot"` for an axis, an `@` name or a definition.                                 |
| `available`                               | `false` for a function of the extended math library when it is not loaded; the entry then has only `name`, `kind` and `source`.   |
| `gpu`, `realDomain`                       | Whether a function runs on the GPU, and where it is real when that is not everywhere: `"[0, ∞)"`.                                 |
| `value`                                   | A constant's value.                                                                                                               |
| `cellId`                                  | The cell that defines the name.                                                                                                   |
| `scope`                                   | Which expressions can read an `@` name: `"everywhere"`, `"cell"`, `"display"` or `"element"`.                                     |
| `group`, `sample`                         | The group a function is listed under, and cells that use it.                                                                      |
| `maps`                                    | On `colormap`: every map it can name.                                                                                             |
| `docs`, `url`                             | A page of these references and a section of it, and an outside page.                                                              |

Without a plot, `catalog(registry)` from `versiera/core` gives the entries of a set of
libraries.

See also: [`catalog`](/api?s=catalog).

### `PickHit` {#pickhit}

```ts signature
interface PickHit {
  cellId: string;
  member: number;
  kind: string;
  point: [number, number];
  parameter?: number;
  value?: number | [number, number];
  modulus?: number;
  argument?: number;
}
```

What `pick` and `pickAll` return: what is drawn at a point, and where.

```json
{ "cellId": "cell-2", "member": 0, "kind": "drawing", "point": [1.25, 0.949], "parameter": 1.25 }
```

| Field                 | What it is                                                                                                                                                                                                                                                                                                                             |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cellId`              | The cell that draws it: its `id`, or the one the plot assigned (`cell-2`).                                                                                                                                                                                                                                                             |
| `member`              | Which member of the cell's collection: the index of the point, curve, shape or label among those the value lists, counting any `omit` leaves out. 0 for a single drawing.                                                                                                                                                              |
| `kind`                | What was hit: `"drawing"`, a cell's drawing.                                                                                                                                                                                                                                                                                           |
| `point`               | Where, in data units. On a curve, the point of the curve nearest the point asked (see below); on a point of a set, a text or a TeX label, its own point; on a field, the point asked (the pixel hit, when only the radius reached the field). Otherwise the center of the pixel hit, the nearest to the point asked within the radius. |
| `parameter`           | On a curve, its parameter at `point`: `x` on a graph `y = f(x)` (`y` on `x = g(y)`), `t` on a parametric curve or a trajectory. Absent elsewhere, an implicit curve included.                                                                                                                                                          |
| `value`               | On a field, its value at `point` in double precision, from the cell's expression: a number on a scalar field, `[re, im]` on a complex one, `NaN` where it is not defined.                                                                                                                                                              |
| `modulus`, `argument` | On a complex field, `value`'s modulus and its argument, in radians from −π to π.                                                                                                                                                                                                                                                       |

What each drawing adds:

| Drawing                          | `point`                                                                   | Also                           |
| -------------------------------- | ------------------------------------------------------------------------- | ------------------------------ |
| A graph                          | The nearest point of the curve, within a pixel of it                      | `parameter`: `x` (or `y`)      |
| A parametric curve, a trajectory | The nearest point of the member's curve                                   | `parameter`: `t`               |
| An implicit curve                | The nearest point of the curve; the pixel hit where it is drawn per pixel |                                |
| A point of a set                 | The point                                                                 |                                |
| A text or TeX label              | Its position                                                              |                                |
| A scalar field                   | The point asked                                                           | `value`                        |
| A complex field                  | The point asked                                                           | `value`, `modulus`, `argument` |
| A shape, a shader cell           | The pixel hit                                                             |                                |

See also: [`pick`](/api?s=pick), [`pickAll`](/api?s=pickall).

### `ViewDefinition` {#viewdefinition}

```ts signature
interface ViewDefinition {
  'x-range': [number, number];
  'y-range': [number, number];
  aspect?: number;
  axes?: [string, string];
  complex?: string | null;
  'time-range'?: [number, number];
  'time-loop'?: boolean;
}
```

The live view, as a definition's `view` with every range a number.

```json
{ "x-range": [-3.2, 3.2], "y-range": [-1.8, 1.8], "aspect": 1 }
```

`time-range` and `time-loop` are there when the definition last set has them: no gesture changes
them.

See also: [`getView`](/api?s=getview), [`view`](/definition?s=view).

### `ValueEvent` {#valueevent}

```ts signature
interface ValueEvent {
  name: string;
  value: PlotValue;
}
```

The `value` event's payload: the name set and its new value, after any clamping, in the shape `setValue` takes.

```js
plot.on('value', ({ name, value }) => label(name, value));
```

The name is what was set: with `(a, b) := (1, 2)` marked editable, `a` and
its part, or `(a, b)` and the tuple. A drag that moves one part reports that
part.

See also: [`on`](/api?s=on), [`setValue`](/api?s=setvalue).

### `CustomLayerOptions` {#customlayeroptions}

```ts signature
interface CustomLayerOptions
```

What `attachLayer` takes: a `frame` function that draws, and optional depth and mode.

```js
{ zOrder: ZOrder.Data + 10, render: 'continuous', frame: ({ pass, viewMatrix }) => {} }
```

| Field            | What it is                                                                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frame`          | Called each frame the plot draws, with the render pass, the view, its data-to-clip `viewMatrix` and the time. Required.                                             |
| `init`           | Called with the GPU device, its format and the view, to build pipelines: once, and again after `destroy` if the browser loses the device and the plot gets another. |
| `zOrder`         | The depth among the plot's layers; see `ZOrder`.                                                                                                                    |
| `render`         | `'reactive'` (the default) draws when something changes; `'continuous'` every frame.                                                                                |
| `clipToPlotRect` | Clip the drawing to the plot area.                                                                                                                                  |
| `busy`           | Returns true while the layer has work in flight (a texture loading); `whenIdle` waits for it.                                                                       |
| `destroy`        | Called on `detach()` or `plot.destroy()`, and before `init` runs again.                                                                                             |

See also: [`attachLayer`](/api?s=attachlayer).
