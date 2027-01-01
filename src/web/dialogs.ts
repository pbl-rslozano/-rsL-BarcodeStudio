/** Small in-page dialogs for the shells that have no native window of their own. Text is always set as text, never as HTML. */

type Child = Node | string;
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

/** Opens a dialog and resolves with the value given to `close` (null when dismissed). */
export function openDialog<T>(title: string, build: (body: HTMLElement, foot: HTMLElement, close: (v: T | null) => void) => void, className = ''): Promise<T | null> {
  return new Promise((resolve) => {
    let value: T | null = null;
    const d = el('dialog', { className: `rsl-dialog web-dialog ${className}` });
    const close = (v: T | null) => { value = v; d.close(); };
    const head = el('div', { className: 'dlg-head' }, el('h2', { textContent: title }),
      el('button', { type: 'button', className: 'btn small dlg-close', textContent: '✕', ariaLabel: 'Close', onclick: () => close(null) }));
    const body = el('div', { className: 'dlg-body' });
    const foot = el('div', { className: 'dlg-foot' });
    build(body, foot, close);
    d.ariaLabel = title;
    d.append(head, body, foot);
    d.addEventListener('close', () => { d.remove(); resolve(value); });
    document.body.append(d);
    d.showModal();
  });
}

export const button = (label: string, onclick: () => void, primary = false) =>
  el('button', { type: 'button', className: `btn${primary ? ' primary' : ''}`, textContent: label, onclick });

export function choose<T extends string>(title: string, message: string, choices: Array<[T, string]>): Promise<T | null> {
  return openDialog<T>(title, (body, foot, close) => {
    body.append(el('p', { textContent: message }));
    foot.append(...choices.map(([id, label], i) => button(label, () => close(id), i === 0)));
  });
}

export function askName(title: string, label: string, value: string): Promise<string | null> {
  return openDialog<string>(title, (body, foot, close) => {
    const input = el('input', { type: 'text', value, maxLength: 80, enterKeyHint: 'done' });
    const ok = () => { if (input.value.trim()) close(input.value.trim()); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    body.append(el('label', { className: 'web-field' }, label, input));
    foot.append(button('Cancel', () => close(null)), button('Save', ok, true));
  });
}

/** Shows a report (HTML) or a notice (plain text) on top of the app. */
export async function viewDocument(title: string, doc: { html?: string; text?: string }, actions: Array<[string, (frame: HTMLIFrameElement | null) => void]>): Promise<void> {
  await openDialog(title, (body, foot, close) => {
    let frame: HTMLIFrameElement | null = null;
    if (doc.html !== undefined) {
      frame = el('iframe', { title, srcdoc: doc.html });
      frame.setAttribute('sandbox', 'allow-same-origin allow-modals'); // no scripts: a report is only a page to read and print
      body.append(frame);
    } else body.append(el('pre', { textContent: doc.text ?? '' }));
    foot.append(...actions.map(([label, run]) => button(label, () => run(frame))), button('Close', () => close(null), true));
  }, 'web-viewer');
}
