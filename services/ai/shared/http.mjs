export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function readBoundedBytes(body, maxBytes, error) {
  const reader = body?.getReader();
  if (!reader) throw error;
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw error;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export async function readBoundedJson(body, maxBytes, error, parseError = error) {
  if (!body?.getReader) throw parseError;
  const bytes = await readBoundedBytes(body, maxBytes, error);
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw parseError; }
}

// Callers supply only fixed event/operation names and numeric metadata. Never
// include request bodies, user text, images, credentials or exception messages.
export function logMetadata(event, values) {
  console.info(JSON.stringify({ event, ...values }));
}
