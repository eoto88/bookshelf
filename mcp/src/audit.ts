import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';

/** One line per tool call, written as JSON. */
export interface AuditEntry {
  time: string;
  tool: string;
  params: unknown;
  outcome: 'ok' | 'tool_error' | 'protocol_error';
  durationMs: number;
  /** Size of the answer sent back, in characters: what the call cost in context. */
  resultChars: number;
  /** A few non-sensitive facts about the answer (counts, preview or write, error text). */
  result?: Record<string, unknown>;
}

export type AuditSink = (entry: AuditEntry) => void;

/** Writes to stderr: with the stdio transport, stdout carries the protocol and must stay clean. */
export const stderrSink: AuditSink = (entry) => process.stderr.write(JSON.stringify(entry) + '\n');

/** Personal text and secrets: logged as their length only. */
const SENSITIVE_KEYS = new Set(['note', 'notes', 'comment', 'friend', 'contact', 'confirmationToken']);
const MAX_LOGGED_STRING = 120;
/** Answer fields safe and useful to log. */
const RESULT_FACTS = ['status', 'total', 'returned', 'page', 'totalPages', 'id', 'written'];

/** Copy of the arguments that can go to a log file: personal text is replaced by its length. */
export function redact(value: unknown, key?: string): unknown {
  if (key && SENSITIVE_KEYS.has(key) && value !== undefined && value !== null) {
    return `[redacted ${typeof value === 'string' ? value.length + ' chars' : typeof value}]`;
  }
  if (typeof value === 'string') {
    return value.length > MAX_LOGGED_STRING ? value.slice(0, MAX_LOGGED_STRING) + '…' : value;
  }
  if (Array.isArray(value)) return value.map((v) => redact(v));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v, k)]));
  }
  return value;
}

/**
 * Wraps a transport to log every tool call, as it goes over the wire.
 *
 * Logging here rather than inside each tool means nothing escapes: calls rejected by the
 * SDK's schema validation, unknown tools and crashes are logged too. It works the same for
 * any transport (stdio today, Streamable HTTP later).
 */
export function withAudit(inner: Transport, sink: AuditSink = stderrSink, now: () => number = performance.now.bind(performance)): Transport {
  const pending = new Map<string | number, { tool: string; params: unknown; started: number }>();

  const outer: Transport = {
    start: () => inner.start(),
    close: () => inner.close(),
    get sessionId() {
      return inner.sessionId;
    },
    setProtocolVersion: inner.setProtocolVersion?.bind(inner),
    async send(message, options) {
      if ('id' in message && message.id !== undefined && !('method' in message)) {
        const call = pending.get(message.id);
        if (call) {
          pending.delete(message.id);
          sink(describe(call, message, now()));
        }
      }
      return inner.send(message, options);
    },
  };

  inner.onmessage = (message, extra) => {
    if ('method' in message && message.method === 'tools/call' && 'id' in message) {
      const params = (message.params ?? {}) as { name?: unknown; arguments?: unknown };
      pending.set(message.id, { tool: String(params.name), params: redact(params.arguments ?? {}), started: now() });
    }
    outer.onmessage?.(message, extra);
  };
  inner.onclose = () => outer.onclose?.();
  inner.onerror = (error) => outer.onerror?.(error);
  return outer;
}

function describe(call: { tool: string; params: unknown; started: number }, message: JSONRPCMessage, end: number): AuditEntry {
  const entry: AuditEntry = {
    time: new Date().toISOString(),
    tool: call.tool,
    params: call.params,
    outcome: 'ok',
    durationMs: Math.round((end - call.started) * 10) / 10,
    resultChars: JSON.stringify(message).length,
  };
  if ('error' in message) {
    entry.outcome = 'protocol_error';
    entry.result = { error: message.error.message.slice(0, 300) };
    return entry;
  }
  const result = ('result' in message ? message.result : {}) as {
    isError?: boolean;
    content?: { type: string; text?: string }[];
    structuredContent?: Record<string, unknown>;
  };
  if (result.isError) {
    entry.outcome = 'tool_error';
    entry.result = { error: result.content?.find((c) => c.type === 'text')?.text?.slice(0, 300) };
  } else if (result.structuredContent) {
    const facts = Object.fromEntries(RESULT_FACTS.filter((k) => k in result.structuredContent!).map((k) => [k, result.structuredContent![k]]));
    if (Object.keys(facts).length) entry.result = facts;
  }
  return entry;
}
