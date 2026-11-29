/** A minimal logger: the Pi service has no framework, so it logs plain lines to stdout/stderr (journald adds timestamps). */
export interface Logger {
  debug(msg: string): void;
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

const LEVELS = ["debug", "info", "warn", "error"] as const;
type Level = (typeof LEVELS)[number];

export function createLogger(level: string): Logger {
  const min = Math.max(0, LEVELS.indexOf(level as Level));
  const at = (l: Level, out: (s: string) => void) => (msg: string) => {
    if (LEVELS.indexOf(l) >= min) out(`${l.toUpperCase().padEnd(5)} ${msg}`);
  };
  return {
    debug: at("debug", console.log),
    info: at("info", console.log),
    warn: at("warn", console.warn),
    error: at("error", console.error),
  };
}
