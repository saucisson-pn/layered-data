// Minimal structured logger for the dependency-free server: named
// fields only, JSON rendering in production, console locally (ADR-0003).
// The sink is injectable so tests can pin the narration contract.

export type LogLevel = "DEBUG" | "INFO" | "WARNING" | "ERROR";
export type LogFormat = "console" | "json";
export type LogFields = Record<string, string | number | boolean>;

export type Logger = {
  readonly debug: (event: string, fields?: LogFields) => void;
  readonly info: (event: string, fields?: LogFields) => void;
  readonly warning: (event: string, fields?: LogFields) => void;
  readonly error: (event: string, fields?: LogFields) => void;
};

const LEVEL_ORDER: Record<LogLevel, number> = { DEBUG: 10, INFO: 20, WARNING: 30, ERROR: 40 };

/** Build a logger emitting one structured line per event. */
export function createLogger(options: {
  level: LogLevel;
  format: LogFormat;
  sink?: (line: string) => void;
}): Logger {
  const sink = options.sink ?? ((line: string): void => process.stdout.write(`${line}\n`));
  const emit = (level: LogLevel, event: string, fields: LogFields = {}): void => {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[options.level]) return;
    const record = { level, event, ...fields };
    const line = options.format === "json" ? JSON.stringify(record) : formatConsole(record);
    sink(line);
  };
  return {
    debug: (event, fields) => emit("DEBUG", event, fields),
    info: (event, fields) => emit("INFO", event, fields),
    warning: (event, fields) => emit("WARNING", event, fields),
    error: (event, fields) => emit("ERROR", event, fields),
  };
}

function formatConsole(record: Record<string, unknown>): string {
  const fields = Object.entries(record)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(" ");
  return fields;
}
