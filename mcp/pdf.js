// Text of a PDF for AI apps (read_pdf, read_download), with pdf.js in the main
// process. No scripts in the PDF run: pdf.js only parses it, with eval off.
const path = require('path');
const { pathToFileURL } = require('url');

let lib = null;
async function pdfjs() {
  if (!lib) {
    const base = path.join(__dirname, '..', 'node_modules', 'pdfjs-dist', 'legacy', 'build');
    lib = await import(pathToFileURL(path.join(base, 'pdf.mjs')).href);
    lib.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(base, 'pdf.worker.mjs')).href;
  }
  return lib;
}

// pages: "3" or "2-5" (1-based); max: characters to return.
async function pdfText(data, { pages, max = 50000 } = {}) {
  const { getDocument } = await pdfjs();
  const doc = await getDocument({ data: new Uint8Array(data), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, stopAtErrors: false }).promise;
  try {
    const total = doc.numPages;
    let from = 1, to = total;
    if (pages) {
      const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(String(pages));
      if (!m) throw Object.assign(new Error('pages must look like "3" or "2-5"'), { code: 'user_error' });
      from = Math.max(1, +m[1]); to = Math.min(total, m[2] ? +m[2] : +m[1]);
    }
    const out = [];
    let length = 0, last = from - 1;
    for (let n = from; n <= to && length < max; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let text = '';
      for (const item of content.items) text += (item.str || '') + (item.hasEOL ? '\n' : ' ');
      text = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      out.push(`--- Page ${n} ---\n${text}`);
      length += text.length; last = n;
      page.cleanup();
    }
    const joined = out.join('\n\n');
    return { pages: total, from, to: last, text: joined.slice(0, max), truncated: joined.length > max || last < to };
  } finally { doc.destroy(); }
}

module.exports = { pdfText };
