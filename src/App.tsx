import { useEffect, useState, type ComponentType } from 'react';
import ErrorBoundary from './components/ErrorBoundary';
import TitleBar from './components/TitleBar';
import Sidebar, { NAV_ITEMS } from './components/Sidebar';
import DashboardPage from './pages/DashboardPage';
import SettingsPage from './pages/SettingsPage';
import ConnectionsPage from './pages/ConnectionsPage';
import ObsControlPage from './pages/ObsControlPage';
import OverlayDisplayPage from './pages/OverlayDisplayPage';
import LocalMediaPage from './pages/LocalMediaPage';
import DevicesPage from './pages/DevicesPage';
import LightScenesPage from './pages/LightScenesPage';
import LightReactionsPage from './pages/LightReactionsPage';
import VoiceCommandsPage from './pages/VoiceCommandsPage';
import WidgetsPage from './pages/WidgetsPage';
import WidgetEditorPage from './pages/WidgetEditorPage';
import ConnectAccountPage from './pages/ConnectAccountPage';
import OverlayStudioPage from './pages/OverlayStudioPage';
import AlertStudioPage from './pages/AlertStudioPage';
import WidgetStudioPage from './pages/WidgetStudioPage';
import ScenesPage from './pages/ScenesPage';
import PulseEnginePage from './pages/PulseEnginePage';
import ChatBotPage from './pages/ChatBotPage';
import ClipSettingsPage from './pages/ClipSettingsPage';
import StreamInfoPage from './pages/StreamInfoPage';
import ChatAlertsPage from './pages/ChatAlertsPage';
import ModerationPage from './pages/ModerationPage';
import CommunityBansPage from './pages/CommunityBansPage';

// Pages that work without an account…
const LOCAL_PAGES: Record<string, ComponentType> = {
  settings: SettingsPage,
  obs: ObsControlPage,
  'overlay-display': OverlayDisplayPage,
  'local-media': LocalMediaPage,
  devices: DevicesPage,
  'light-scenes': LightScenesPage,
  'light-reactions': LightReactionsPage,
};
// …and those that need one (as do Widgets and Connections, handled below).
const ACCOUNT_PAGES: Record<string, ComponentType> = {
  'overlay-studio': OverlayStudioPage,
  'alert-studio': AlertStudioPage,
  'widget-studio': WidgetStudioPage,
  scenes: ScenesPage,
  'pulse-engine': PulseEnginePage,
  chatbot: ChatBotPage,
  'clip-settings': ClipSettingsPage,
  'stream-info': StreamInfoPage,
  'chat-alerts': ChatAlertsPage,
  moderation: ModerationPage,
  'community-bans': CommunityBansPage,
  'voice-commands': VoiceCommandsPage,
};

export default function App() {
  const [active, setActive] = useState('dashboard');
  const [editingWidgetKey, setEditingWidgetKey] = useState<string | null>(null);
  const [status, setStatus] = useState<DesktopStatus | null>(null);

  useEffect(() => {
    window.kickpulseDesktop.getStatus().then(setStatus);
    return window.kickpulseDesktop.onStatus(setStatus);
  }, []);

  const select = (id: string) => {
    // Clicking "Widgets" again while already inside a widget's editor must
    // drop back to the full listing, not leave you stuck in the editor —
    // reported directly ("click the widgets section again... without
    // having to click something else first"). Clearing unconditionally on
    // every click (not just id !== 'widgets') is what makes that work: the
    // active section only actually changes away from 'widgets' when you
    // pick a different nav item, at which point clearing it too is harmless.
    setActive(id);
    setEditingWidgetKey(null);
  };

  const me = status?.me;
  const connected = !!status?.connected;
  const openSettings = () => select('settings');

  const renderPage = () => {
    if (active === 'dashboard') return <DashboardPage onOpenSettings={openSettings} />;
    const LocalPage = LOCAL_PAGES[active];
    if (LocalPage) return <LocalPage />;
    if (!me) {
      const item = NAV_ITEMS.find((n) => n.id === active);
      return item && <ConnectAccountPage item={item} status={status} onOpenSettings={openSettings} />;
    }
    if (active === 'connections') return <ConnectionsPage userId={me.userId} />;
    if (active === 'widgets') {
      return editingWidgetKey
        ? <WidgetEditorPage widgetKey={editingWidgetKey} userId={me.userId || ''} isPremium={!!me.isPremium} onBack={() => setEditingWidgetKey(null)} />
        : <WidgetsPage isPremium={!!me.isPremium} onOpen={setEditingWidgetKey} />;
    }
    const AccountPage = ACCOUNT_PAGES[active];
    return AccountPage && <AccountPage />;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100vw', height: '100vh', overflow: 'hidden', background: '#0b0b10', color: '#fff' }}>
      <TitleBar />
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
      <Sidebar active={active} onSelect={select} connected={connected} />
      <main style={{ flex: 1, overflow: 'auto', minWidth: 0 }}>
      {/* key={active} (2026-11-01) — remounts this boundary on every nav
          change, so switching away from a page that just crashed always
          starts clean, with no leftover error state from the previous
          page. onReset covers the case where the crash happened WHILE
          already on a page (no nav change to remount it) — jump to the
          dashboard, a page with no per-page state of its own to break. */}
      <ErrorBoundary key={active} onReset={() => select('dashboard')}>
        {renderPage()}
      </ErrorBoundary>
      </main>
      </div>
    </div>
  );
}
