/**
 * Batch 4E-2: one-shot text case changes on rich-text HTML. Only text nodes
 * change; tags, attributes and inline formatting are kept. Block boundaries
 * (div, p, li, br) start a new sentence. (UPPERCASE stays a reversible style
 * flag on the element — `uppercase` — so it is not handled here.)
 */
export type TextCase = "lower" | "sentence" | "title";

const BLOCK = new Set(["DIV", "P", "LI", "BR", "UL", "OL", "H1", "H2", "H3", "H4", "H5", "H6"]);

export function applyTextCase(html: string, mode: TextCase): string {
  if (typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  let sentenceStart = true;
  let wordStart = true;
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        const src = child.textContent ?? "";
        let out = "";
        for (const ch of src) {
          const letter = ch.toLowerCase() !== ch.toUpperCase();
          if (!letter) {
            out += ch;
            if (/\s/.test(ch)) wordStart = true;
            if (/[.!?]/.test(ch)) sentenceStart = true;
            if (/[-/(\["“]/.test(ch)) wordStart = true;
            continue;
          }
          const upper = (mode === "sentence" && sentenceStart) || (mode === "title" && wordStart);
          out += upper ? ch.toUpperCase() : ch.toLowerCase();
          sentenceStart = false;
          wordStart = false;
        }
        child.textContent = out;
      } else if (child.nodeType === 1) {
        const tag = (child as Element).tagName;
        if (BLOCK.has(tag)) sentenceStart = wordStart = true;
        walk(child);
        if (BLOCK.has(tag)) sentenceStart = wordStart = true;
      }
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}
