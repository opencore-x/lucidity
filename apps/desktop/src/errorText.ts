/** Electron's transport wrapper is diagnostic detail, not the user message. */
export function errorText(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': (?:[\w.]*Error: )?/, '',
  );
}
