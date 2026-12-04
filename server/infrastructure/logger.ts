// Minimal structured logger of the server: one event name plus named
// fields, never a pre-rendered sentence. The sink defaults to
// console.info; harnesses inject a capturing sink to pin the events.

/** A log sink receives an event name and its named fields. */
export type LogSink = (event: string, fields: Record<string, unknown>) => void;

const CONSOLE_SINK: LogSink = (event, fields) => {
  console.info(event, fields);
};

let activeSink: LogSink = CONSOLE_SINK;

/**
 * Replaces the active sink; pass undefined to restore the console sink.
 */
export function setLogSink(sink: LogSink | undefined): void {
  activeSink = sink ?? CONSOLE_SINK;
}

/** Emits one structured event through the active sink. */
export function logEvent(event: string, fields: Record<string, unknown>): void {
  activeSink(event, fields);
}
