// Shown in place of any page that needs a connected account.
import { useEffect, useState } from 'react';
import { Page, EmptyState, Button, COLORS } from '../components/ui';
import type { NavItem } from '../components/Sidebar';

export default function ConnectAccountPage({ item, status, onOpenSettings }: {
  item: NavItem;
  status: DesktopStatus | null;
  onOpenSettings: () => void;
}) {
  // Whether an account is saved, which `status` doesn't say: it reads "not
  // connected" while still connecting, and when KickPulse can't be reached.
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    window.kickpulseDesktop.getConfig().then((cfg) => setSignedIn(!!cfg.apiKey)).catch(() => setSignedIn(false));
  }, [status]);

  const Icon = item.icon;
  const settings = <Button variant="primary" onClick={onOpenSettings}>Open Settings</Button>;
  return (
    <Page title={item.label} icon={<Icon size={22} color={COLORS.accent} />}>
      {status === null || signedIn === null ? null
        : !signedIn ? (
          <EmptyState title="Connect your account first" body={`${item.label} works with your KickPulse account. Log in with Kick or Twitch in Settings, and it will show up here.`} action={settings} />
        ) : status.error ? (
          <EmptyState title="Couldn't connect to KickPulse" body={`You're signed in, but connecting didn't work: ${status.error}. Check your internet connection, then restart the app.`} action={settings} />
        ) : (
          <EmptyState title="Connecting to KickPulse…" body="This only takes a moment." />
        )}
    </Page>
  );
}
