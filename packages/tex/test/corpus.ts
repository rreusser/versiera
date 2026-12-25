/**
 * The KaTeX golden corpus (ticket 0624; ticket 0616's `corpus.mjs`): the
 * docs' formulas plus one or more of each construct the walker draws.
 * `[id, TeX, display?]`.
 */
const TEX = String.raw`\int_0^x e^{-t^2}\,dt = \tfrac{\sqrt{\pi}}{2}\,\operatorname{erf}(x)`;
const r = String.raw;

export const corpus: [id: string, src: string, display?: boolean][] = [
  ['tex-label-1', TEX],
  ['tex-label-2', r`e^{-a^2} = 0.3679`],
  ['tex-in-canvas', r`\text{vector: }` + TEX],
  ['frac', r`\frac{1}{2} + \frac{a+b}{c-d}`],
  ['dfrac-partial', r`\dfrac{\partial f}{\partial x} = \tfrac12`],
  ['nested-frac', r`\frac{1}{1+\frac{1}{1+\frac{1}{x}}}`],
  ['scripts', r`x_i^2 + a_{n+1} = a_n^{k} + e^{i\pi} + y_{j}'`],
  ['sqrt', r`\sqrt{x} + \sqrt[3]{x^2+1}`],
  ['sqrt-tall', r`\sqrt{\frac{a}{b}} + \sqrt{\sqrt{\sqrt{x}}}`],
  [
    'left-right-1',
    r`\left( x \right) \left[ \frac{a}{b} \right] \left\{ \frac{\frac{a}{b}}{c} \right\}`,
  ],
  [
    'left-right-tall',
    r`\left( \begin{matrix} a \\ b \\ c \\ d \\ e \end{matrix} \right) \left| \begin{matrix} a \\ b \\ c \end{matrix} \right|`,
  ],
  ['big', r`\big( \Big( \bigg( \Bigg( x \Bigg) \bigg) \Big) \big)`],
  ['int', r`\int_a^b f(x)\,dx + \oint_C \omega + \iint_D g`],
  ['int-inline', r`\int_a^b f(x)\,dx`, false],
  ['sum', r`\sum_{k=1}^{\infty} \frac{1}{k^2} = \frac{\pi^2}{6}`],
  ['sum-inline', r`\sum_{k=1}^{\infty} \frac{1}{k^2} = \frac{\pi^2}{6}`, false],
  ['prod-lim', r`\prod_{p} \frac{1}{1-p^{-s}} \quad \lim_{x \to 0} \frac{\sin x}{x}`],
  [
    'pmatrix',
    r`\begin{pmatrix} 1 & 0 \\ 0 & 1 \end{pmatrix} \begin{bmatrix} a & b \\ c & d \end{bmatrix}`,
  ],
  ['cases', r`|x| = \begin{cases} x & x \ge 0 \\ -x & \text{otherwise} \end{cases}`],
  [
    'cases-heading',
    r`{\def\arraystretch{0.01}\begin{matrix*}[l] \begin{cases} \mathrlap{\text{if } a \le x \le b\text{:}} \\ \hspace{1em}1 & \text{if } d \\ 3 & \text{otherwise} \end{cases} \\ \hphantom{\hspace{1em}\text{if } a \le x \le b\text{:}} \end{matrix*}}`,
  ],
  ['text', r`\text{if } x > 0 \text{ then } y = \mathrm{d}x`],
  ['ams', r`\mathbb{R}^n \leqslant \nexists \mathfrak{g} \mathcal{L} \circledast \varkappa`],
  ['accents', r`\hat{x} + \vec{v} + \bar{y} + \tilde{a} + \dot{x} + \ddot{y}`],
  ['wide-accents', r`\widehat{abc} + \overline{AB} + \underline{x} + \widetilde{xyz}`],
  ['arrows', r`\overrightarrow{AB} + \overleftarrow{CD} + x \xrightarrow{f} y`],
  ['braces', r`\overbrace{a+b+c}^{n} + \underbrace{x+y}_{2}`],
  // Rows that inherit display math's centering (ticket 0730).
  ['under-arrows', r`\underleftarrow{x} + \underrightarrow{AB} + \undergroup{xyz}`],
  ['operatorname', r`\operatorname{sinc}(x) = \frac{\sin x}{x}, \quad \log_2 n, \quad \max_i x_i`],
  ['greek', r`\alpha\beta\gamma\delta\epsilon\varepsilon\Gamma\Delta\Omega\phi\varphi`],
  ['bold', r`\mathbf{x}\cdot\boldsymbol{\nabla} f = \mathbf{F}`],
  ['binom', r`\binom{n}{k} = \frac{n!}{k!(n-k)!}`],
  ['spacing', r`a\,b\:c\;d\quad e\qquad f\!g`],
  ['ops', r`a \times b \div c \pm d \cdot e \leq f \neq g \approx h \in S \subset T`],
  ['color', r`\color{red}{x} + y`],
  ['boxed', r`\boxed{x}`],
  ['cancel', r`\cancel{x}`],
  // Borders, lines, tags and lines of text (ticket 0623).
  ['frames', r`\fbox{text} + \fcolorbox{red}{blue}{x} + \colorbox{red}{y} + \angl{n}`],
  ['strikes', r`\bcancel{5} + \xcancel{ab} + \sout{abc} + a_{\cancel{xy}}`],
  [
    'array-rules',
    r`\begin{array}{c:c|c} a & b & c \\ \hdashline d & e & f \\ \hline g & h & i \end{array}`,
  ],
  ['tag', r`x^2 + y^2 = 1 \tag{1}`],
  ['align', r`\begin{align} a &= b + c \\ d &= \frac{e}{f} \end{align}`],
  ['newline', r`\frac{a}{b} \newline x \newline \sum_{k=1}^n k`],
  ['newline-inline', r`a + b \\ c`, false],
  ['pmb', r`\pmb{\alpha + x}`],
  ['bad', r`\frac{1}`],
];
