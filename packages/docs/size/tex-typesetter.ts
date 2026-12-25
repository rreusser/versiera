/**
 * Size check (tickets 0084, 0471): a page that creates the opt-in TeX
 * typesetter and typesets one formula. Its core must hold no KaTeX
 * (`lazyOnly`); KaTeX and the layout walker are the lazy chunk the
 * `tex-lazy` budget measures, and the per-font glyph modules are
 * `tex-fonts` (ticket 0622).
 */
import { createTexTypesetter } from '@versiera/tex';

const tex = createTexTypesetter();
document.querySelector('button')?.addEventListener('click', () => {
  void tex.typeset('\\frac{1}{2}').then(r => console.log(r));
});
