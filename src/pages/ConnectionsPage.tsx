// src/pages/ConnectionsPage.tsx — native rebuild (2026-10-22, direct
// feedback: "I want the settings and connections page on the desktop app
// to be actually on the app. Not loading the site... Fix these two pages
// of the app"). Was a <webview> embed of the website's own /connections
// page — replaced because a cold webview load inside this app's own
// router/session bootstrap could land on the wrong route entirely (the
// reported "streamer not found" symptom came from the embed, not from
// anything wrong with the real data). Every action here goes through
// electron/main.ts's own IPC handlers (window.kickpulseDesktop.connections),
// which call the SAME server routes the website's own Connections.tsx uses
// — routes/youtube.js, routes/tiktok.js, server.js's /bot-identity/*,
// /platform-accounts/disconnect, /subscribe-events, /subscription-status —
// each widened server-side to also accept this app's own API-key
// credential (see each route's own comment on the server for why that's
// safe). Kick/Twitch "Connect" buttons and bot-account connect both open a
// real OAuth window via electron/oauth-login.ts, same as the Settings tab's own
// "Login with Kick/Twitch" already does — never a webview.
import { useState, useEffect, useCallback } from 'react';
import { Link2, Zap, RefreshCw, Bot, Lock, Crown, Clapperboard } from 'lucide-react';
import { Page, Section, Button, COLORS } from '../components/ui';
import { attempt } from '../lib/attempt';

interface ConnectionsPageProps {
  userId: string | null;
}

const KICK_COLOR = '#53fc18';
const TWITCH_COLOR = '#9146ff';
const YOUTUBE_COLOR = '#ff0000';

export default function ConnectionsPage({ userId }: ConnectionsPageProps) {
  const [status, setStatus] = useState<DesktopStatus | null>(null);
  const [linking, setLinking] = useState<'kick' | 'twitch' | null>(null);
  const [disconnectingTwitch, setDisconnectingTwitch] = useState(false);

  const loadStatus = useCallback(() => { window.kickpulseDesktop.getStatus().then(setStatus); }, []);
  useEffect(() => { loadStatus(); return window.kickpulseDesktop.onStatus(setStatus); }, [loadStatus]);

  // Kick web session for Clips (2026-10-29) — separate from the OAuth link
  // above; see electron/kickWebLogin.ts's header for why this needs its
  // own dedicated, discoverable affordance instead of "disconnect then
  // reconnect Kick."
  const [kickWebSession, setKickWebSession] = useState<{ loggedIn: boolean } | null>(null);
  const [kickWebLoggingIn, setKickWebLoggingIn] = useState(false);
  const loadKickWebSession = useCallback(() => {
    window.kickpulseDesktop.connections.getKickWebSessionStatus().then(setKickWebSession).catch(() => {});
  }, []);
  useEffect(() => { loadKickWebSession(); }, [loadKickWebSession]);
  const openKickWebLogin = async () => {
    setKickWebLoggingIn(true);
    const result = await window.kickpulseDesktop.connections.openKickWebLogin().catch(() => null);
    setKickWebLoggingIn(false);
    if (result) setKickWebSession(result);
  };

  const [youtubeInfo, setYoutubeInfo] = useState<Awaited<ReturnType<typeof window.kickpulseDesktop.connections.getYoutubeStatus>> | null>(null);
  const [ytHandleInput, setYtHandleInput] = useState('');
  const [ytSecondaryInput, setYtSecondaryInput] = useState('');
  const [connectingYt, setConnectingYt] = useState(false);
  const [connectingYtSecondary, setConnectingYtSecondary] = useState(false);
  const [disconnectingYt, setDisconnectingYt] = useState(false);
  const [disconnectingYtSecondary, setDisconnectingYtSecondary] = useState(false);
  const loadYoutube = useCallback(() => { window.kickpulseDesktop.connections.getYoutubeStatus().then(setYoutubeInfo).catch(() => {}); }, []);

  const [tiktokInfo, setTiktokInfo] = useState<Awaited<ReturnType<typeof window.kickpulseDesktop.connections.getTiktokStatus>> | null>(null);
  const [tiktokHandleInput, setTiktokHandleInput] = useState('');
  const [connectingTiktok, setConnectingTiktok] = useState(false);
  const [disconnectingTiktok, setDisconnectingTiktok] = useState(false);
  const loadTiktok = useCallback(() => { window.kickpulseDesktop.connections.getTiktokStatus().then(setTiktokInfo).catch(() => {}); }, []);

  const [botStatus, setBotStatus] = useState<Awaited<ReturnType<typeof window.kickpulseDesktop.connections.getBotStatus>> | null>(null);
  // botStatusError (2026-10-22 fix — direct report: "it doesnt look like
  // connections recognizes that I am an ultimate user") — a failed fetch
  // (server not deployed yet, network hiccup) used to leave botStatus null
  // forever, and `!botStatus?.isUltimate` reads null exactly like "confirmed
  // not Ultimate," showing the locked/Upgrade UI even for a real Ultimate
  // account whose status just hasn't loaded. Now tracked separately so a
  // failed load shows its own honest "couldn't check" message instead of a
  // false negative.
  const [botStatusError, setBotStatusError] = useState(false);
  const [botConnecting, setBotConnecting] = useState<'kick' | 'twitch' | null>(null);
  const [botDisconnecting, setBotDisconnecting] = useState<'kick' | 'twitch' | null>(null);
  const loadBotStatus = useCallback(() => {
    window.kickpulseDesktop.connections.getBotStatus()
      .then(d => { setBotStatus(d); setBotStatusError(false); })
      .catch(() => setBotStatusError(true));
  }, []);

  const [subs, setSubs] = useState<{ kick: boolean; twitch: boolean }>({ kick: false, twitch: false });
  const [subsLoading, setSubsLoading] = useState(false);
  const [subscribing, setSubscribing] = useState<'kick' | 'twitch' | null>(null);
  const loadSubs = useCallback(() => {
    setSubsLoading(true);
    window.kickpulseDesktop.connections.getSubscriptionStatus().then(setSubs).catch(() => {}).finally(() => setSubsLoading(false));
  }, []);

  useEffect(() => {
    if (!userId) return;
    loadYoutube(); loadTiktok(); loadBotStatus(); loadSubs();
  }, [userId, loadYoutube, loadTiktok, loadBotStatus, loadSubs]);

  if (!userId || !status) {
    return (
      <Page title="Connections" icon={<Link2 size={22} color={COLORS.accent} />} subtitle="Platforms, bot accounts, and everything else your stream connects to.">
        <Section><p style={{ fontSize: 13, color: COLORS.textDim }}>Loading…</p></Section>
      </Page>
    );
  }
  const me = status.me;

  const linkKick = async () => {
    setLinking('kick');
    const res = await window.kickpulseDesktop.connections.linkKick();
    setLinking(null);
    if (!res.ok) alert(res.error || 'Failed to connect Kick');
    else loadStatus();
  };
  const linkTwitch = async () => {
    setLinking('twitch');
    const res = await window.kickpulseDesktop.connections.linkTwitch();
    setLinking(null);
    if (!res.ok) alert(res.error || 'Failed to connect Twitch');
    else loadStatus();
  };
  const disconnectTwitch = async () => {
    if (!me?.kickConnected) {
      alert("Can't disconnect Twitch — it's your only connected platform. Connect Kick first.");
      return;
    }
    if (!confirm('Disconnect Twitch? This will stop Twitch events and chat from working.')) return;
    setDisconnectingTwitch(true);
    await attempt('Disconnecting Twitch', () => window.kickpulseDesktop.connections.disconnectTwitch());
    setDisconnectingTwitch(false);
    loadStatus();
    loadSubs();
  };

  const connectYoutube = async () => {
    if (!ytHandleInput.trim()) return;
    setConnectingYt(true);
    try {
      await window.kickpulseDesktop.connections.connectYoutube(ytHandleInput.trim());
      setYtHandleInput('');
      loadYoutube();
    } catch (e: any) { alert(e.message || 'Failed to connect'); }
    finally { setConnectingYt(false); }
  };
  const connectYoutubeSecondary = async () => {
    if (!ytSecondaryInput.trim()) return;
    setConnectingYtSecondary(true);
    try {
      await window.kickpulseDesktop.connections.connectYoutubeSecondary(ytSecondaryInput.trim());
      setYtSecondaryInput('');
      loadYoutube();
    } catch (e: any) { alert(e.message || 'Failed to connect'); }
    finally { setConnectingYtSecondary(false); }
  };
  const disconnectYoutube = async () => {
    if (!confirm('Disconnect YouTube? This will stop YouTube live chat capture and song requests from that platform.')) return;
    setDisconnectingYt(true);
    await attempt('Disconnecting YouTube', () => window.kickpulseDesktop.connections.disconnectYoutube());
    setDisconnectingYt(false);
    loadYoutube();
  };
  const disconnectYoutubeSecondary = async () => {
    setDisconnectingYtSecondary(true);
    await attempt('Disconnecting the second channel', () => window.kickpulseDesktop.connections.disconnectYoutubeSecondary());
    setDisconnectingYtSecondary(false);
    loadYoutube();
  };

  const connectTiktok = async () => {
    if (!tiktokHandleInput.trim()) return;
    setConnectingTiktok(true);
    try {
      await window.kickpulseDesktop.connections.connectTiktok(tiktokHandleInput.trim());
      setTiktokHandleInput('');
      loadTiktok();
    } catch (e: any) { alert(e.message || 'Failed to connect'); }
    finally { setConnectingTiktok(false); }
  };
  const disconnectTiktok = async () => {
    if (!confirm('Disconnect TikTok? This will stop TikTok live chat capture.')) return;
    setDisconnectingTiktok(true);
    await attempt('Disconnecting TikTok', () => window.kickpulseDesktop.connections.disconnectTiktok());
    setDisconnectingTiktok(false);
    loadTiktok();
  };

  const connectBot = async (platform: 'kick' | 'twitch') => {
    setBotConnecting(platform);
    const res = await window.kickpulseDesktop.connections.connectBot(platform);
    setBotConnecting(null);
    if (!res.ok) alert(res.error || 'Failed to connect bot account');
    else loadBotStatus();
  };
  const disconnectBot = async (platform: 'kick' | 'twitch') => {
    setBotDisconnecting(platform);
    await attempt('Disconnecting the bot account', () => window.kickpulseDesktop.connections.disconnectBot(platform));
    setBotDisconnecting(null);
    loadBotStatus();
  };
  const subscribe = async (platform: 'kick' | 'twitch') => {
    setSubscribing(platform);
    try {
      await window.kickpulseDesktop.connections.subscribeEvents(platform);
      setSubs(prev => ({ ...prev, [platform]: true }));
    } catch (e: any) {
      alert(`Subscription failed: ${e.message || 'unknown error'}`);
    } finally {
      setSubscribing(null);
    }
  };

  return (
    <Page title="Connections" icon={<Link2 size={22} color={COLORS.accent} />} subtitle="Platforms, bot accounts, and everything else your stream connects to.">
      {/* Connected Platforms */}
      <Section title="Connected Platforms">
        <p style={{ fontSize: 12, color: COLORS.textDim, marginBottom: 10 }}>
          Connecting Kick or Twitch here is the ONE step each needs for live events, reading chat, AND
          replying/sending chat as yourself from the Dashboard — there's no separate login for chat.
          Kick Clips and your own bot account (below) are the only two things with their own extra step.
        </p>
        <PlatformRow
          icon={<span style={{ color: KICK_COLOR, fontWeight: 900, fontSize: 13 }}>K</span>}
          name="Kick" color={KICK_COLOR}
          connected={!!me?.kickConnected} username={me?.username || undefined}
          onConnect={linkKick} connecting={linking === 'kick'}
          needsReauth={!!me?.kickNeedsReauth}
        />
        <PlatformRow
          icon={<span style={{ color: TWITCH_COLOR, fontWeight: 900, fontSize: 13 }}>T</span>}
          name="Twitch" color={TWITCH_COLOR}
          connected={!!me?.twitchConnected} username={me?.twitchUsername || undefined}
          onConnect={linkTwitch} connecting={linking === 'twitch'}
          onDisconnect={me?.twitchConnected ? disconnectTwitch : undefined} disconnecting={disconnectingTwitch}
          needsReauth={!!me?.twitchNeedsReauth}
        />

        {/* YouTube — typed handle, no OAuth (no official API at all — see
            CLAUDE.md's YouTube live chat capture section). */}
        <div style={rowBox}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={iconBox}><span style={{ color: YOUTUBE_COLOR, fontWeight: 900, fontSize: 13 }}>▶</span></div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>YouTube</div>
                {youtubeInfo?.connected
                  ? <div style={{ fontSize: 11, color: YOUTUBE_COLOR }}>{youtubeInfo.channelTitle}</div>
                  : <div style={{ fontSize: 11, color: COLORS.textFaint }}>Live chat capture + song requests</div>}
              </div>
            </div>
            {youtubeInfo?.connected && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={connectedPill(YOUTUBE_COLOR)}>Connected ✓</span>
                <Button onClick={disconnectYoutube} disabled={disconnectingYt}>{disconnectingYt ? 'Disconnecting…' : 'Disconnect'}</Button>
              </div>
            )}
          </div>
          {!youtubeInfo?.connected && (
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <input value={ytHandleInput} onChange={e => setYtHandleInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') connectYoutube(); }}
                placeholder="@yourchannel" style={{ ...inputStyle, flex: 1 }} />
              <Button variant="primary" onClick={connectYoutube} disabled={connectingYt || !ytHandleInput.trim()}>
                {connectingYt ? 'Connecting…' : 'Connect →'}
              </Button>
            </div>
          )}
          {youtubeInfo?.connected && (
            <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${COLORS.border}` }}>
              <p style={{ fontSize: 11, color: COLORS.textFaint, marginBottom: 6 }}>Second channel (optional) — both merge into one feed.</p>
              {youtubeInfo.secondary ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 12, color: YOUTUBE_COLOR }}>{youtubeInfo.secondary.channelTitle}</span>
                  <Button onClick={disconnectYoutubeSecondary} disabled={disconnectingYtSecondary}>
                    {disconnectingYtSecondary ? 'Disconnecting…' : 'Disconnect'}
                  </Button>
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 8 }}>
                  <input value={ytSecondaryInput} onChange={e => setYtSecondaryInput(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') connectYoutubeSecondary(); }}
                    placeholder="@anotherchannel" style={{ ...inputStyle, flex: 1 }} />
                  <Button onClick={connectYoutubeSecondary} disabled={connectingYtSecondary || !ytSecondaryInput.trim()}>
                    {connectingYtSecondary ? 'Connecting…' : 'Add →'}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* TikTok — typed handle only, no API/verification at all exists. */}
        <div style={rowBox}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={iconBox}><span style={{ fontWeight: 900, fontSize: 13 }}>♪</span></div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>TikTok</div>
                {tiktokInfo?.connected
                  ? <div style={{ fontSize: 11, color: COLORS.textDim }}>@{tiktokInfo.username}</div>
                  : <div style={{ fontSize: 11, color: COLORS.textFaint }}>Live chat capture</div>}
              </div>
            </div>
            {tiktokInfo?.connected && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={connectedPill(COLORS.textDim)}>Connected ✓</span>
                <Button onClick={disconnectTiktok} disabled={disconnectingTiktok}>{disconnectingTiktok ? 'Disconnecting…' : 'Disconnect'}</Button>
              </div>
            )}
          </div>
          {!tiktokInfo?.connected && (
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <input value={tiktokHandleInput} onChange={e => setTiktokHandleInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') connectTiktok(); }}
                placeholder="@yourusername" style={{ ...inputStyle, flex: 1 }} />
              <Button variant="primary" onClick={connectTiktok} disabled={connectingTiktok || !tiktokHandleInput.trim()}>
                {connectingTiktok ? 'Connecting…' : 'Connect →'}
              </Button>
            </div>
          )}
        </div>
      </Section>

      {/* Kick Clips — separate from the Kick connection above on purpose:
          !clip/the Create Kick Clip Pulse Engine action need a real,
          logged-in kick.com browser session in THIS app, which the Kick
          OAuth connection above does not by itself guarantee (it's a
          different credential — see electron/kickWebLogin.ts). */}
      <Section title="Kick Clips">
        <div style={rowBox}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={iconBox}>
                <Clapperboard size={14} color={KICK_COLOR} />
              </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Log in to Kick for Clips</div>
                <div style={{ fontSize: 11, color: COLORS.textFaint }}>
                  Needed for !clip and the Create Kick Clip Pulse Engine action — separate from your Kick connection above.
                </div>
              </div>
            </div>
            {kickWebSession?.loggedIn ? (
              <span style={connectedPill(KICK_COLOR)}>Ready ✓</span>
            ) : (
              <Button variant="primary" onClick={openKickWebLogin} disabled={kickWebLoggingIn}>
                {kickWebLoggingIn ? 'Opening…' : 'Log in →'}
              </Button>
            )}
          </div>
          {kickWebSession?.loggedIn && (
            <div style={{ marginTop: 8 }}>
              <button onClick={openKickWebLogin} disabled={kickWebLoggingIn} style={{ ...linkBtn, fontSize: 11, color: COLORS.textFaint }}>
                {kickWebLoggingIn ? 'Opening…' : 'Not working, or switched accounts? Log in again →'}
              </button>
            </div>
          )}
        </div>
      </Section>

      {/* Bot Account */}
      <Section title="Bot Account">
        <p style={{ fontSize: 12, color: COLORS.textDim, marginBottom: 10 }}>
          Your bot messages post using KickPulse's official bot account by default. Connect your own
          account below to have chat commands, alerts, and replies post as THAT account instead. Either
          way, it can post without being a moderator as long as your chat has no restrictions
          (followers-only, account-age, etc) blocking it — modding it in your channel is what fixes those.
        </p>
        {(['kick', 'twitch'] as const).map(platform => {
          const custom = botStatus?.custom.find(b => b.platform === platform);
          const official = botStatus?.official.find(b => b.platform === platform);
          return (
            <div key={platform} style={rowBox}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, textTransform: 'capitalize' }}>{platform}</div>
              {botStatusError ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 8, background: COLORS.panel, border: `1px solid ${COLORS.border}` }}>
                  <span style={{ fontSize: 11, color: COLORS.textFaint }}>Couldn't check bot account status — try again.</span>
                  <button onClick={loadBotStatus} style={{ ...linkBtn, color: COLORS.textDim }}><RefreshCw size={13} /></button>
                </div>
              ) : !botStatus ? null : !botStatus.isUltimate ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 8, background: COLORS.panel, border: `1px solid ${COLORS.border}` }}>
                  <span style={{ fontSize: 11, color: COLORS.textFaint, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Lock size={12} /> Connecting your own bot account requires Ultimate
                  </span>
                  <button onClick={() => window.kickpulseDesktop.openExternal('https://www.kickpulsebot.com/pricing')}
                    style={{ ...linkBtn, color: COLORS.warn, display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Crown size={12} /> Upgrade
                  </button>
                </div>
              ) : custom ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 12, color: '#38bdf8' }}>@{custom.username}{custom.needs_reauth && ' — needs reconnect'}</span>
                  <Button onClick={() => disconnectBot(platform)} disabled={botDisconnecting === platform}>
                    {botDisconnecting === platform ? 'Disconnecting…' : 'Disconnect'}
                  </Button>
                </div>
              ) : (
                <Button onClick={() => connectBot(platform)} disabled={botConnecting === platform}>
                  <Bot size={13} /> {botConnecting === platform ? 'Connecting…' : 'Connect your own bot account →'}
                </Button>
              )}

              {official && !custom && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, paddingTop: 10, borderTop: `1px solid ${COLORS.border}` }}>
                  <div>
                    <div style={{ fontSize: 12, color: COLORS.text }}>Using KickPulse's official bot (@{official.username})</div>
                    <div style={{ fontSize: 11, color: COLORS.textFaint }}>No setup needed unless your chat has follower/sub-only restrictions.</div>
                  </div>
                  <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 700, color: '#38bdf8', background: '#38bdf822', padding: '4px 10px', borderRadius: 999 }}>Active</span>
                </div>
              )}
            </div>
          );
        })}
      </Section>

      {/* Event Subscriptions */}
      <Section>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <div style={{ fontSize: 14, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Zap size={15} color={COLORS.success} /> Event Subscriptions
          </div>
          <button onClick={loadSubs} disabled={subsLoading} title="Refresh status" style={{ ...linkBtn, color: COLORS.textFaint }}>
            <RefreshCw size={14} style={{ opacity: subsLoading ? 0.5 : 1 }} />
          </button>
        </div>
        <SubRow label="Kick Events" sub="Follows, subs, gifts, kicks, raids" active={subs.kick}
          onSubscribe={() => subscribe('kick')} subscribing={subscribing === 'kick'} />
        <SubRow label="Twitch Events" sub="Follows, subs, bits, gifts, chat" active={subs.twitch}
          onSubscribe={() => subscribe('twitch')} subscribing={subscribing === 'twitch'}
          disabled={!me?.twitchConnected} disabledReason="Connect Twitch first" />
      </Section>
    </Page>
  );
}

function PlatformRow({ icon, name, color, connected, username, onConnect, connecting, onDisconnect, disconnecting, needsReauth }: {
  icon: React.ReactNode; name: string; color: string; connected: boolean; username?: string;
  onConnect: () => void; connecting: boolean; onDisconnect?: () => void; disconnecting?: boolean; needsReauth?: boolean;
}) {
  return (
    <div style={rowBox}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={iconBox}>
            {icon}
          </div>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{name}</div>
            {connected && username && <div style={{ fontSize: 11, color }}>@{username}</div>}
          </div>
        </div>
        {connected && needsReauth ? (
          // needsReauth (2026-11-12) — the connection is real but a stored
          // token went stale or is missing a scope this app now needs (e.g.
          // chat replies' user:write:chat) — same "Connect" OAuth flow fixes
          // it; re-running it re-grants whatever's currently missing and
          // clears this flag server-side (migrations/2026-08-11_clear_
          // needs_reauth_on_login.sql).
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: COLORS.warn }}>Needs reconnect</span>
            <Button variant="primary" onClick={onConnect} disabled={connecting}>{connecting ? 'Connecting…' : 'Reconnect →'}</Button>
          </div>
        ) : connected ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={connectedPill(color)}>Connected ✓</span>
            {onDisconnect && <Button onClick={onDisconnect} disabled={disconnecting}>{disconnecting ? 'Disconnecting…' : 'Disconnect'}</Button>}
          </div>
        ) : (
          <Button variant="primary" onClick={onConnect} disabled={connecting}>{connecting ? 'Connecting…' : 'Connect →'}</Button>
        )}
      </div>
    </div>
  );
}

function SubRow({ label, sub, active, onSubscribe, subscribing, disabled, disabledReason }: {
  label: string; sub: string; active: boolean; onSubscribe: () => void; subscribing: boolean;
  disabled?: boolean; disabledReason?: string;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', borderRadius: 10, background: COLORS.panelAlt, marginBottom: 8 }}>
      <div>
        <div style={{ fontSize: 13, fontWeight: 600 }}>{label}</div>
        <div style={{ fontSize: 11, color: COLORS.textFaint }}>{sub}</div>
      </div>
      {active ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={connectedPill(COLORS.success)}>Active ✓</span>
          <button onClick={onSubscribe} disabled={subscribing} title="Re-subscribe" style={{ ...linkBtn, color: COLORS.textFaint }}>
            <RefreshCw size={13} />
          </button>
        </div>
      ) : disabled ? (
        <span style={{ fontSize: 11, color: COLORS.textFaint }}>{disabledReason}</span>
      ) : (
        <Button variant="primary" onClick={onSubscribe} disabled={subscribing}>{subscribing ? 'Subscribing…' : 'Subscribe'}</Button>
      )}
    </div>
  );
}

function connectedPill(color: string): React.CSSProperties {
  return { fontSize: 10, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: `${color}22`, color, border: `1px solid ${color}44` };
}
const iconBox: React.CSSProperties = { width: 28, height: 28, borderRadius: 8, background: COLORS.panel, border: `1px solid ${COLORS.border}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 };
const rowBox: React.CSSProperties = { padding: 12, borderRadius: 10, background: COLORS.panelAlt, marginBottom: 10 };
const linkBtn: React.CSSProperties = { background: 'none', border: 'none', cursor: 'pointer', padding: 4, display: 'flex', alignItems: 'center' };
const inputStyle: React.CSSProperties = {
  padding: '7px 10px', borderRadius: 8, border: `1px solid ${COLORS.border}`,
  background: COLORS.panel, color: COLORS.text, fontSize: 13,
};
