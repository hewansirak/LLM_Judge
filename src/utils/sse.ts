/**
 * Incremental parser for server-sent events. Network chunks can end anywhere,
 * so the trailing partial line is held back until it is complete.
 */
export class SSEParser {
  private buffer = "";
  private decoder = new TextDecoder();

  /** Feed a chunk and get back the `data:` payloads that are now complete. */
  push(chunk: Uint8Array): string[] {
    this.buffer += this.decoder.decode(chunk, { stream: true });
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() ?? "";
    return lines.flatMap(payload);
  }

  /** Return whatever is left when the stream ends without a final newline. */
  flush(): string[] {
    const rest = this.buffer + this.decoder.decode();
    this.buffer = "";
    return payload(rest);
  }
}

function payload(line: string): string[] {
  const trimmed = line.trim();
  return trimmed.startsWith("data:") ? [trimmed.slice(5).trim()] : [];
}

/** Read a byte stream to the end, yielding each `data:` payload. */
export async function* readSSE(
  stream: ReadableStream<Uint8Array>
): AsyncGenerator<string> {
  const parser = new SSEParser();
  const reader = stream.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      yield* parser.push(value);
    }
    yield* parser.flush();
  } finally {
    reader.releaseLock();
  }
}
