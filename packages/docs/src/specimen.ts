/**
 * The reading specimen (ticket 2113), `specimen.html` on the dev server:
 * prose, headings, lists, a quote, the four callouts, a markdown table, a
 * reference table, highlighted code in each language and the language
 * reference's sample list, on one page. `?theme=dark` shows the dark set.
 */
import { setMarkdown } from './markdown.js';
import { formatReference } from './pages/reference-format.js';
import { sampleList } from './pages/sample-list.js';

const theme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.theme = theme;
document.documentElement.style.colorScheme = theme;

const PROSE = `
A plot is a small program: a list of cells, each written in one expression
language. This paragraph is body text at the prose measure, with inline
\`code\`, a long name such as \`createExtendedLibrary\`, a [link](/guide), a key
<kbd>Ctrl</kbd> + <kbd>Enter</kbd>, and math $x^2 + y^2 = 1$.

## A section

A section starts under a rule. Its first paragraph follows the heading
closely, and the next one leaves a little room.

- A list item, short.
- A list item that runs long enough to wrap onto a second line, so its
  hanging indent shows.
- \`sin(x)\` as an item.

1. First, write a cell.
2. Then drag the slider.

### A subsection

A subsection sits close under its section.

> A plain block quote stays a quote: a remark in someone's words.

> **Note**: A note says something worth knowing on the way, with \`code\`.

> **Tip**
> A tip offers a shorter road: write \`a..b\` for the integers from a to b.

> **Limit**: A sum over a list is not supported yet. Write \`sum(k, k in 1..n)\`
> over an integer range instead.

> **Try it**: Drag the point in the figure above and watch the curve follow.

$$
\\int_0^1 x^2 \\, dx = \\frac{1}{3}
$$

| The cell's value | Drawn as | Also |
| --- | --- | --- |
| a point: a pair of reals | \`point\` | |
| a real number that reads one axis | its graph, a curve: \`sin(x)\` is \`y = sin(x)\` | a field, read as heights or as levels |
| a list or set of points | each member | |

## Code

\`\`\`json
{
  "view": { "x": [-5, 5], "y": [-3, 3] },
  "cells": [
    { "id": "a", "value": "a := 1", "slider": { "min": 0, "max": 2 } },
    { "value": "y = a * sin(x) < 2 && x > 0" },
    { "text": "A note, with <html> kept as text" }
  ]
}
\`\`\`

\`\`\`js
import { Plot } from '@versiera/plot';
// Create a plot and listen for problems.
const plot = await Plot.create(document.getElementById('plot'), { libraries: [] });
plot.set({ cells: [{ value: 'y = sin(x)' }] });
plot.on('diagnostics', all => console.log(all.length, true));
\`\`\`

\`\`\`wgsl
@fragment
fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let r = length(uv) * 2.0; // a radial ramp
  return vec4f(r, 0.5, 1.0 - r, 1.0);
}
\`\`\`

\`\`\`versiera
f(x) := x ** 2 - 3 * x + 1
y = f(x) + 2i * sum(k, k in 1..10)
\`\`\`

\`\`\`
plain text, two lines,
no language
\`\`\`
`;

const el = document.getElementById('app')!;
const head = document.createElement('h1');
head.textContent = 'Reading specimen';
const prose = document.createElement('div');
prose.className = 'prose';
setMarkdown(prose, PROSE);

const refHeading = document.createElement('h2');
refHeading.textContent = 'A reference table';
const table = document.createElement('table');
table.className = 'lang-table';
const rows: [string, string, string, string, string][] = [
  ['Field', 'Type', 'Default', 'Description', ''],
  [
    'view.axes',
    '[string, string]',
    '["x", "y"]',
    'The names of the two free variables a cell may read; any other name must be defined by a cell or a library.',
    '{"view": {"axes": ["u", "v"]}}',
  ],
  [
    'cells',
    'Cell[]',
    '[]',
    'The cells, in order. Each has an optional id and a value.',
    '{"cells": [{"value": "y = x"}]}',
  ],
];
rows.forEach(([a, b, c, d, sample], i) => {
  const tr = document.createElement('tr');
  if (i === 0) {
    for (const t of [a, b, c, d])
      tr.append(Object.assign(document.createElement('th'), { textContent: t }));
  } else {
    const cell = (text: string, code: boolean) => {
      const td = document.createElement('td');
      if (code) td.append(Object.assign(document.createElement('code'), { textContent: text }));
      else td.textContent = text;
      return td;
    };
    const desc = cell(d, false);
    desc.append(
      Object.assign(document.createElement('code'), {
        textContent: sample,
        className: 'row-sample',
      })
    );
    tr.append(cell(a, true), cell(b, true), cell(c, true), desc);
  }
  table.append(tr);
});

const samplesHeading = document.createElement('h2');
samplesHeading.textContent = 'The sample list';
const samples = sampleList(
  document,
  [
    {
      source: 'y = x^2',
      readsAs: 'y = x ** 2',
      status: 'draws',
      note: 'A caret is a power: it reads as `**`.',
    },
    {
      source: 'f(x) := x + 1',
      readsAs: 'f(x) := x + 1',
      status: 'defines',
      note: 'A definition draws nothing; other cells call `f`.',
    },
    {
      source: 'f(2)',
      with: ['f(x) := x + 1'],
      readsAs: 'f(2)',
      status: 'not-drawn',
      note: 'A number that reads no axis is a value to read.',
    },
    {
      source: 'y = x > 0 && x < 1',
      readsAs: '(y = x > 0) && (x < 1)',
      status: 'error',
      note: '`=` binds tighter than `&&`, so the comparison is of a number with a boolean. Put the right-hand side in parentheses.',
    },
    { source: 'sum(k, k in [1, 2, 3])', readsAs: 'sum(k, k in [1, 2, 3])', status: 'error' },
  ],
  s =>
    s.source.startsWith('sum')
      ? 'A sum over a list is not supported yet: write `sum(k, k in 1..3)`.'
      : '`y = …` compares a number with a boolean <here>: put the right-hand side in parentheses.'
);

el.replaceChildren(head, prose, refHeading, table, samplesHeading, samples);
formatReference(el, [
  ['.row-sample', 'json'],
  ['.lang-table td > code', 'versiera'],
]);
