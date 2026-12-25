/**
 * A small modal question (ticket 2524 §4): a title, a sentence and a
 * row of buttons, on the browser's own `<dialog>`, so focus is kept in
 * it and Escape cancels. The leave dialog of an edited example and the
 * editor page's "Start over" ask with it.
 */

/** One button of the question. */
export interface Choice<T> {
  label: string;
  /** What choosing it answers; absent, it runs `run` and keeps the dialog open. */
  value?: T;
  /** Run on a click, before the dialog closes (or instead, without `value`); may return a status line. */
  run?: () => Promise<string | void> | string | void;
  /** The default button: filled, and focused when the dialog opens. */
  primary?: boolean;
  /** Placed on the left, apart from the answers. */
  start?: boolean;
}

export interface Question<T> {
  title: string;
  text: string;
  /** A link under the text, to read more (the privacy page, before a save). */
  link?: { href: string; text: string };
  choices: readonly Choice<T>[];
  /** The answer when the reader presses Escape or the dialog is otherwise dismissed. */
  cancel: T;
}

/** Ask `question` in a modal dialog in `doc`; resolves with the choice's value. */
export function ask<T>(doc: Document, question: Question<T>): Promise<T> {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const dialog = make('dialog', 'site-dialog');
  const title = make('h2', 'site-dialog-title', question.title);
  title.id = `site-dialog-${++serial}`;
  dialog.setAttribute('aria-labelledby', title.id);
  const text = make('p', 'site-dialog-text', question.text);
  const status = make('p', 'site-dialog-status');
  status.setAttribute('role', 'status');
  const row = make('div', 'site-dialog-actions');
  const start = make('div', 'site-dialog-start');
  const end = make('div', 'site-dialog-end');
  row.append(start, end);
  dialog.append(title, text);
  if (question.link) {
    const more = make('p', 'site-dialog-text');
    const a = make('a', undefined, question.link.text);
    a.href = question.link.href;
    a.target = '_blank';
    a.rel = 'noopener';
    more.append(a);
    dialog.append(more);
  }
  dialog.append(row, status);

  return new Promise<T>(resolve => {
    let answer: T = question.cancel;
    let primary: HTMLButtonElement | null = null;
    for (const choice of question.choices) {
      const button = make('button', choice.primary ? 'primary' : undefined, choice.label);
      button.type = 'button';
      if (choice.primary) primary = button;
      button.addEventListener('click', () => {
        void Promise.resolve(choice.run?.()).then(said => {
          if (typeof said === 'string') status.textContent = said;
          if (choice.value !== undefined) {
            answer = choice.value;
            dialog.close();
          }
        });
      });
      (choice.start ? start : end).append(button);
    }
    // Escape fires `cancel`, then `close`: the answer is still the cancel one.
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(answer);
    });
    doc.body.append(dialog);
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    (primary as HTMLButtonElement | null)?.focus();
  });
}

let serial = 0;
