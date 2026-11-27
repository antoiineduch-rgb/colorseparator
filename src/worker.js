import { zipSync } from 'fflate';
import { splitModel } from './geometry.js';
import { make3mf, makeStl, partFilename } from './three-mf.js';

let parts;
self.onmessage = (event) => {
  const { action, data, filename } = event.data;
  try {
    if (action === 'import') {
      // DOMParser lives on the main thread. The importer runs there, and the
      // worker handles the CPU-intensive mesh validation and partition.
      parts = splitModel(data);
      self.postMessage({ action: 'split', parts });
    }
    if (action === 'export') {
      if (!parts?.length) throw new Error('Split a model before downloading parts.');
      const files = { 'assembled.3mf': make3mf(parts) };
      for (const part of parts) files[partFilename(part)] = makeStl(part);
      const archive = zipSync(files);
      self.postMessage({ action: 'export', archive, filename }, [archive.buffer]);
    }
  } catch (error) {
    if (action === 'import') parts = undefined;
    self.postMessage({ action: 'error', operation: action, message: error.message });
  }
};
