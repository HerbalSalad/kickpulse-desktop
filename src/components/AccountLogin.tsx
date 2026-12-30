// Kick/Twitch login, the only way into the app since 0.2.29.
import { useState } from 'react';
import { Button } from './ui';

export function LoginButtons() {
  const [busy, setBusy] = useState<'kick' | 'twitch' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const login = async (platform: 'kick' | 'twitch') => {
    setBusy(platform);
    setError(null);
    const app = window.kickpulseDesktop;
    const res = await (platform === 'kick' ? app.loginWithKick() : app.loginWithTwitch())
      .catch((e: any) => ({ ok: false, error: e?.message as string | undefined }));
    setBusy(null);
    if (!res.ok) setError(res.error || `${platform === 'kick' ? 'Kick' : 'Twitch'} login failed`);
  };
  return (
    <div>
      <div style={{ display: 'flex', gap: 10 }}>
        <Button onClick={() => login('kick')} disabled={busy !== null} style={{ flex: 1, background: '#00ff9d', color: '#04120c' }}>
          {busy === 'kick' ? 'Waiting for login…' : 'Login with Kick'}
        </Button>
        <Button onClick={() => login('twitch')} disabled={busy !== null} style={{ flex: 1, background: '#9146ff', color: '#fff' }}>
          {busy === 'twitch' ? 'Waiting for login…' : 'Login with Twitch'}
        </Button>
      </div>
      {error && <div style={{ color: '#f87171', fontSize: 13, marginTop: 8 }}>{error}</div>}
    </div>
  );
}
