// Minimal structured logger of the server: one level, one event name,
// named fields - never a pre-rendered sentence. Rendering is configured
// only in the composition root (main.ts wires the console sink);
// harnesses inject a capturing sink to pin the events.

/** Log levels of the server logger. */
export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";

/** A log sink receives a level, an event name and its named fields. */
export type LogSink = (level: LogLevel, event: string, fields: Record<string, unknown>) => void;

/** The console sink, wired explicitly by the composition root. */
export const CONSOLE_SINK: LogSink = (level, event, fields) => {
  console[level.toLowerCase() as "debug" | "info" | "warn" | "error"](event, fields);
};

let activeSink: LogSink = CONSOLE_SINK;

/**
 * Replaces the active sink; pass undefined to restore the console sink.
 */
export function setLogSink(sink: LogSink | undefined): void {
  activeSink = sink ?? CONSOLE_SINK;
}

/** Fields of a log event. */
export interface LogEvent {
  readonly level: LogLevel;
  readonly event: string;
  readonly fields: Record<string, unknown>;
}

/** Emits one structured event through the active sink. */
export function logEvent(options: LogEvent): void {
  const { level, event, fields } = options;
  activeSink(level, event, fields);
}
