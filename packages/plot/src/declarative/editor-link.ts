/**
 * The small button at a plot's top right corner that opens it in the
 * site's editor (ticket 2883), in a new tab. It shows while a mouse or a
 * pen is over the plot, or when it has the keyboard's focus.
 *
 * The plot travels after the `#` of the address, which a browser does not
 * send, so no server sees it; the site reads it in
 * `packages/docs/src/pages/plot-link.ts`, and `mcp/src/open.ts` writes the
 * same links.
 */

export const EDITOR_URL = 'https://versiera.xyz/editor';

/** The address that opens `definition` in the editor: its JSON, deflated, in base64url. */
export async function editorLink(definition: unknown): Promise<string> {
  const stream = new Blob([JSON.stringify(definition)])
    .stream()
    .pipeThrough(new CompressionStream('deflate-raw'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  const payload = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${EDITOR_URL}#plot=${payload}`;
}

export interface EditorButtonPlot {
  /** The plot as the reader sees it. */
  definition(): unknown;
  /** The corner of the plot's frame, in CSS pixels from the container's top and right. */
  corner(): { top: number; right: number };
  dark(): boolean;
}

const SIZE = 24;
/** From the frame's edges. */
const INSET = 6;

/** Put the button in `container`; returns what takes it away. */
export function attachEditorButton(container: HTMLElement, plot: EditorButtonPlot): () => void {
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  if (win?.getComputedStyle(container).position === 'static') {
    container.style.position = 'relative';
  }
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'versiera-editor-link';
  button.title = 'Open in the Versiera editor';
  button.setAttribute('aria-label', button.title);
  // Set through the style object, which a content security policy allows.
  button.style.cssText =
    `all:unset;position:absolute;box-sizing:border-box;width:${SIZE}px;height:${SIZE}px;` +
    'padding:5px;border-radius:5px;cursor:pointer;opacity:0;pointer-events:none;' +
    'transition:opacity 120ms;-webkit-user-select:none;user-select:none;';
  button.append(icon(doc));

  let over = false;
  let hovered = false;
  let focused = false;
  const show = (): void => {
    const on = over || focused;
    if (on) {
      const { top, right } = plot.corner();
      const dark = plot.dark();
      button.style.top = `${top + INSET}px`;
      button.style.right = `${right + INSET}px`;
      button.style.color = dark ? '#eee' : '#333';
      button.style.background = dark ? 'rgba(40,40,40,0.75)' : 'rgba(255,255,255,0.75)';
    }
    button.style.opacity = !on ? '0' : hovered || focused ? '1' : '0.55';
    // Unseen, it takes no click or tap from the plot.
    button.style.pointerEvents = on ? 'auto' : 'none';
    button.style.outline = focused ? '2px solid currentColor' : 'none';
  };

  const enter = (e: PointerEvent): void => {
    // A finger does not hover: a tap would show it under the next one.
    if (e.pointerType === 'touch') return;
    over = true;
    show();
  };
  const leave = (): void => {
    over = false;
    show();
  };
  container.addEventListener('pointerenter', enter);
  container.addEventListener('pointerleave', leave);
  button.addEventListener('pointerenter', () => {
    hovered = true;
    show();
  });
  button.addEventListener('pointerleave', () => {
    hovered = false;
    show();
  });
  button.addEventListener('focus', () => {
    focused = button.matches(':focus-visible');
    show();
  });
  button.addEventListener('blur', () => {
    focused = false;
    show();
  });
  button.addEventListener('click', e => {
    // The page's own handlers on the plot, such as a click that picks, are not for this.
    e.stopPropagation();
    // Opened within the click, as browsers block a window opened later, and
    // cut off from this page before it goes anywhere.
    const tab = win?.open('about:blank', '_blank');
    if (!tab) return;
    tab.opener = null;
    editorLink(plot.definition()).then(
      url => tab.location.replace(url),
      (error: unknown) => {
        tab.close();
        console.error('versiera: the plot could not be opened in the editor', error);
      }
    );
  });
  container.append(button);

  return () => {
    container.removeEventListener('pointerenter', enter);
    container.removeEventListener('pointerleave', leave);
    button.remove();
  };
}

/** A pencil, drawn in the button's color. */
function icon(doc: Document): SVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none;';
  const path = doc.createElementNS(ns, 'path');
  path.setAttribute(
    'd',
    'M2.5 13.5l.8-3.3 7.6-7.6a1.4 1.4 0 0 1 2 0l.5.5a1.4 1.4 0 0 1 0 2l-7.6 7.6zM9.6 3.9l2.5 2.5'
  );
  for (const [name, value] of Object.entries({
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.4',
    'stroke-linejoin': 'round',
    'stroke-linecap': 'round',
  }))
    path.setAttribute(name, value);
  svg.append(path);
  return svg;
}
