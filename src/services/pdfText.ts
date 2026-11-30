// Text out of a (usually password-protected) statement PDF, for statementParsers.ts.
//
// pdf.js is loaded on first use only: it is about a megabyte and nothing else in the app needs it.
// The legacy build, because Android System WebView can lag a few Chrome versions behind and the
// modern build leans on very recent JS features.

export class PdfPasswordError extends Error {
  readonly reason: 'needed' | 'wrong';
  constructor(reason: 'needed' | 'wrong') {
    super(reason === 'needed' ? 'This statement PDF needs a password.' : "The statement password didn't open the PDF.");
    this.reason = reason;
  }
}

let pdfjs: Promise<typeof import('pdfjs-dist')> | null = null;
const loadPdfjs = () => {
  pdfjs ??= (async () => {
    const lib = await import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as typeof import('pdfjs-dist');
    const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  })();
  return pdfjs;
};

/** The text of the first `maxPages` pages, items joined by spaces (layout is not preserved; the
 *  parsers normalise whitespace and match on order). */
export const extractPdfText = async (data: Uint8Array, password?: string, maxPages = 2): Promise<string> => {
  const lib = await loadPdfjs();
  let doc;
  try {
    doc = await lib.getDocument({ data, password, isEvalSupported: false }).promise;
  } catch (e) {
    if (e && typeof e === 'object' && (e as { name?: string }).name === 'PasswordException') {
      // Code 1: no password given; 2: the one given was wrong.
      throw new PdfPasswordError((e as { code?: number }).code === 1 ? 'needed' : 'wrong');
    }
    throw e;
  }
  try {
    const parts: string[] = [];
    for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      for (const item of content.items) if ('str' in item) parts.push(item.str);
    }
    return parts.join(' ');
  } finally {
    void doc.destroy();
  }
};
