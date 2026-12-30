// src/lib/attempt.ts — run something that can fail and tell the user if it
// does. Without this a failed save or delete looks exactly like one that
// worked, because the rejected promise goes nowhere.

/** Electron wraps errors from the main process as "Error invoking remote
 *  method 'x': Error: <the real message>". Returns only the real message. */
export function errorText(err: unknown, fallback = 'Something went wrong'): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : (err as any)?.message;
  if (!raw) return fallback;
  if (/Failed to fetch/.test(raw)) return "couldn't reach KickPulse. Check your internet connection";
  return String(raw).replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^(\w*Error):\s*/, '') || fallback;
}

/** Returns true if it worked. On failure shows why and returns false. */
export async function attempt(what: string, fn: () => Promise<unknown>): Promise<boolean> {
  try {
    await fn();
    return true;
  } catch (err) {
    alert(`${what} didn't work: ${errorText(err)}`);
    return false;
  }
}
