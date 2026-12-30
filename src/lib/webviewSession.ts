// src/lib/webviewSession.ts: builds the one-time #desktop_session fragment
// consumed by the real website's own src/main.tsx bootstrap. A fragment, not a
// query param, so it never reaches server logs, and the website strips it from
// the address the moment it loads.
//
// Carries the account's own session tokens when this app has them (it was
// logged into with Kick/Twitch). An app connected with only an API key has
// none, so just the userId goes along.
export interface EditorSession { kickToken: string | null; twitchToken: string | null }

export function desktopSessionFragment(userId: string, session: EditorSession | null): string {
  const payload = btoa(JSON.stringify({
    userId,
    ...(session?.kickToken ? { kickToken: session.kickToken } : {}),
    ...(session?.twitchToken ? { twitchToken: session.twitchToken } : {}),
  }));
  return `#desktop_session=${encodeURIComponent(payload)}`;
}
