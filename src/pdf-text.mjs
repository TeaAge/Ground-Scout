// The text of a PDF without running anything it contains.
import { getDocumentProxy } from 'unpdf';

const PDF_OPTIONS = {
  isEvalSupported: false,
  disableFontFace: true,
  useSystemFonts: false,
  verbosity: 0,
};
// `wanted` names the pages from the number of pages; the others stay empty.
export async function pdfPages(bytes, wanted) {
  const doc = await getDocumentProxy(new Uint8Array(bytes), PDF_OPTIONS);
  const pages = [];
  try {
    for (const n of wanted(doc.numPages).filter((x) => x >= 1 && x <= doc.numPages)) {
      const { items } = await (await doc.getPage(n)).getTextContent();
      pages[n - 1] = items.map((x) => (x.str ?? '') + (x.hasEOL ? '\n' : '')).join('');
    }
  } finally {
    await doc.destroy?.();
  }
  return Array.from(pages, (x) => x ?? '');
}
