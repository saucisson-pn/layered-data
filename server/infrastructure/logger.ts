// Minimal structured logger of the server: one level, one event name,
// named fields - never a pre-rendered sentence. Rendering is configured
// only in the composition root (main.ts wires the console sink);
// harnesses inject a capturing sink to pin the events.

/** Log levels of the server logger, per the logging contract. */
export type LogLevel = "DEBUG" | "INFO" | "WARNING" | "ERROR";

/** Fields of one log call. */
export interface LogCall {
  readonly level: LogLevel;
  readonly event: string;
  readonly fields: Record<string, unknown>;
}

/** A log sink receives one structured log call. */
export type LogSink = (call: LogCall) => void;

// Exhaustive level-to-console mapping, by construction (no cast).
const CONSOLE_METHODS: Record<LogLevel, "debug" | "info" | "warn" | "error"> = {
  DEBUG: "debug",
  INFO: "info",
  WARNING: "warn",
  ERROR: "error",
};

/** The console sink, wired explicitly by the composition root. */
export const CONSOLE_SINK: LogSink = (call) => {
  console[CONSOLE_METHODS[call.level]](call.event, call.fields);
};

let activeSink: LogSink = CONSOLE_SINK;

/**
 * Replaces the active sink; pass undefined to restore the console sink.
 */
export function setLogSink(sink: LogSink | undefined): void {
  activeSink = sink ?? CONSOLE_SINK;
}

/** Emits one structured event through the active sink. */
export function logEvent(call: LogCall): void {
  activeSink(call);
}
