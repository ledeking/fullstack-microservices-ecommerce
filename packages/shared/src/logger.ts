type LogLevel = "debug" | "info" | "warn" | "error";

function write(level: LogLevel, service: string, message: string, meta?: Record<string, unknown>) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    service,
    message,
    ...meta,
  };
  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function createLogger(service: string) {
  return {
    debug: (message: string, meta?: Record<string, unknown>) => write("debug", service, message, meta),
    info: (message: string, meta?: Record<string, unknown>) => write("info", service, message, meta),
    warn: (message: string, meta?: Record<string, unknown>) => write("warn", service, message, meta),
    error: (message: string, meta?: Record<string, unknown>) => write("error", service, message, meta),
  };
}

export type Logger = ReturnType<typeof createLogger>;
