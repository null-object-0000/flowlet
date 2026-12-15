// Account cooldown is local to a proxy controller. Never persist it as a credential failure.
export class AccountCooldowns {
  #until = new Map<string, number>();

  mark(id: string, retryAfter?: string, now = Date.now()): void {
    const value = retryAfter?.trim() ?? "";
    const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
    const until = now + (delay > 0 ? Math.min(delay, 300_000) : 30_000);
    this.#until.set(id, Math.max(until, this.#until.get(id) ?? 0));
  }

  remaining(id: string, now = Date.now()): number {
    const until = this.#until.get(id);
    if (!until) return 0;
    if (until > now) return until - now;
    this.#until.delete(id);
    return 0;
  }
}

// Responses can echo a large tool schema in both created and in_progress.
export const MAX_PREFIX_BYTES = 1024 * 1024;

type Decision = "wait" | "commit" | "limited";

function classify(data: string, event: string): Decision {
  let frame;
  try {
    frame = JSON.parse(data);
  } catch {
    return "commit";
  }
  if (!frame || typeof frame !== "object") return "commit";
  const type = frame.type ?? event;
  const error = type === "response.failed" ? frame.response?.error ?? frame.error
    : type === "error" ? frame.error ?? frame : frame.error;
  if (error && !frame.choices?.length && (!frame.type || type === "error" || type === "response.failed")) {
    const codes = [error.code, error.type, error.status, error.status_code];
    const message = typeof error === "string" ? error : error.message;
    const limitCode = /^(429|rate_limit(ed|_error|_exceeded|_reached)?|too_many_requests)$/i;
    if (codes.some(v => v === 429 || (typeof v === "string" && limitCode.test(v))) ||
        (typeof message === "string" && /\brate[ _-]limit(?:ed|ing)?\b|\btoo many requests\b/i.test(message))) {
      return "limited";
    }
    return "commit";
  }
  // Only known metadata can precede a retry. Unknown events, tool calls, reasoning
  // and text commit the stream even when an error follows in the same TCP chunk.
  if (type === "ping" || type === "response.created" || type === "response.in_progress") {
    return frame.response?.output?.length ? "commit" : "wait";
  }
  if (type === "response.output_item.added" && frame.item?.type === "message" &&
      Array.isArray(frame.item.content) && frame.item.content.length === 0) return "wait";
  if (type === "response.content_part.added" && frame.part?.type === "output_text" &&
      frame.part.text === "") return "wait";
  if (type === "content_block_start" && frame.content_block?.type === "text" &&
      frame.content_block.text === "") return "wait";
  if (type === "message_start" && !frame.message?.content?.length) return "wait";
  if (Array.isArray(frame.choices) && frame.choices.length && frame.choices.every((choice: { delta?: object; finish_reason?: string }) =>
    choice?.delta && !choice.finish_reason && Object.entries(choice.delta).every(([key, value]) =>
      key === "role" || value == null || (key === "content" && value === "")))) return "wait";
  return "commit";
}

// Parse complete SSE events only. A malformed/oversized event disables replay.
export class RateLimitProbe {
  #parts: Buffer[] = [];
  #size = 0;
  #lineHasContent = false;
  #disabled = false;
  committed = false;
  limited = false;

  push(chunk: Buffer): void {
    if (this.#disabled || this.limited) return;
    // Scan each byte once. Decode only complete events, including split UTF-8 and CRLF.
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start);
      const end = newline < 0 ? chunk.length : newline + 1;
      const part = chunk.subarray(start, end);
      this.#size += part.length;
      if (this.#size > MAX_PREFIX_BYTES || this.#parts.length >= 8192) {
        this.committed = this.#disabled = true;
        this.#parts = [];
        return;
      }
      this.#parts.push(part);
      start = end;
      const length = part.length - (newline < 0 ? 0 : 1);
      if (length > 1 || (length === 1 && part[0] !== 13)) this.#lineHasContent = true;
      if (newline < 0) return;
      if (this.#lineHasContent) {
        this.#lineHasContent = false;
        continue;
      }
      const block = Buffer.concat(this.#parts, this.#size).toString("utf8");
      this.#parts = [];
      this.#size = 0;
      let event = "";
      const data: string[] = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (!data.length) continue;
      const decision = classify(data.join("\n"), event);
      if (decision === "commit") this.committed = true;
      if (decision === "limited") {
        this.limited = true;
        return;
      }
    }
  }
}
