// Plain DOM helpers. The plugin builds its elements with the element's own document (pop-out
// windows have their own) and standard DOM calls, so the same code runs headless under happy-dom.

export function h<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = doc.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}
