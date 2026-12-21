type Root = ParentNode & Node;

/** `root` and every open shadow root beneath it, nested ones included. Closed roots stay hidden. */
export function rootsUnder(root: Root): Root[] {
  const roots = [root];
  for (let i = 0; i < roots.length; i++) {
    for (const el of Array.from(roots[i]!.querySelectorAll('*'))) {
      if (el.shadowRoot) roots.push(el.shadowRoot);
    }
  }
  return roots;
}

/** Elements matching `selector` in `root` and every open shadow root beneath it. */
export function queryAll<T extends Element = Element>(root: Root, selector: string): T[] {
  return rootsUnder(root).flatMap((part) => Array.from(part.querySelectorAll<T>(selector)));
}

/** Text of `root` and its open shadow roots, capped at `limit` characters. */
export function textAll(root: Root, limit = 20000): string {
  let text = '';
  for (const part of rootsUnder(root)) {
    text += `${part.nodeType === 9 ? (part as Document).body?.textContent ?? '' : part.textContent ?? ''}\n`;
    if (text.length >= limit) break;
  }
  return text.slice(0, limit);
}
