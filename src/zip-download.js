export const MAX_ZIP_BYTES = 64 * 1024 * 1024;

export async function readZipResponse(response, limit = MAX_ZIP_BYTES) {
  const reader = response.body?.getReader();
  if (!reader) throw Error("ZIP response body unavailable");
  let bytes = new Uint8Array(0);
  let size = 0;
  try {
    if (Number(response.headers.get("content-length")) > limit) throw Error("ZIP download size limit exceeded");
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const nextSize = size + value.byteLength;
      if (nextSize > limit) throw Error("ZIP download size limit exceeded");
      if (nextSize > bytes.length) {
        const capacity = Math.min(limit, Math.max(nextSize, bytes.length * 2, 65536));
        const larger = new Uint8Array(capacity);
        larger.set(bytes.subarray(0, size));
        bytes = larger;
      }
      bytes.set(value, size);
      size = nextSize;
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  return bytes.subarray(0, size);
}

export async function zipErrorPayload(response) {
  try {
    return JSON.parse(new TextDecoder().decode(await readZipResponse(response, 65536)));
  } catch {
    return null;
  }
}
