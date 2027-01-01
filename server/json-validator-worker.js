import { parentPort } from 'node:worker_threads';

const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true });

if (parentPort) {
  parentPort.on('message', (message) => {
    const id = message?.id;
    const bytes = message?.bytes;
    let valid = false;
    try {
      if (bytes instanceof Uint8Array) {
        const text = UTF8_FATAL_DECODER.decode(bytes);
        JSON.parse(text);
        valid = true;
      }
    } catch {
      valid = false;
    }
    parentPort.postMessage({ id, valid });
  });
}
