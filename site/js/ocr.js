// Screenshot OCR in the browser with Tesseract.js. Images never leave the device.
let loading = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  loading ||= new Promise((ok, bad) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload = () => ok(window.Tesseract);
    s.onerror = () => bad(new Error("Couldn't load the text reader. Check your connection."));
    document.head.appendChild(s);
  });
  return loading;
}

export async function readLines(files, onProgress = () => {}) {
  const T = await loadTesseract();
  const worker = await T.createWorker('eng', 1, { logger: (m) => m.status === 'recognizing text' && onProgress(m.progress) });
  const lines = [];
  try {
    for (const f of files) {
      const { data } = await worker.recognize(f);
      lines.push(...data.text.split('\n').map((l) => l.trim()).filter((l) => l.length > 3));
    }
  } finally {
    await worker.terminate();
  }
  return lines;
}
