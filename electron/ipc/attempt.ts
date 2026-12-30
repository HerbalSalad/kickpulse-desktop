/** Runs something a page asked for and turns a failure into an answer it can
 *  show, instead of a rejected call. */
export async function attempt(run: () => unknown, fallback: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await run();
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || fallback };
  }
}
