// The website's own editor, embedded. Says so while it loads, and offers a
// retry if the site can't be reached (a bare <webview> just stays blank).
import { useCallback, useEffect, useState } from 'react';
import { Section, Button, EmptyState, Loading } from './ui';
import { useWebviewPreloadUrl, useWebviewLocalFileBridge } from '../lib/webviewBridge';
import { desktopSessionFragment, type EditorSession } from '../lib/webviewSession';

const ABORTED = -3; // Chromium's code for "replaced by another navigation"

export function EditorWebview({ url, userId }: { url: string; userId: string }) {
  const preloadUrl = useWebviewPreloadUrl();
  const bridgeRef = useWebviewLocalFileBridge();
  const [el, setEl] = useState<any>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [tries, setTries] = useState(0);
  // undefined = still asking; null = connected with an API key, no session to pass on
  const [session, setSession] = useState<EditorSession | null | undefined>(undefined);
  useEffect(() => {
    let gone = false;
    window.kickpulseDesktop.getEditorSession().catch(() => null).then((s) => { if (!gone) setSession(s); });
    return () => { gone = true; };
  }, []);

  const ref = useCallback((node: any) => { bridgeRef(node); setEl(node); }, [bridgeRef]);

  useEffect(() => {
    if (!el) return;
    const onReady = () => setState((s) => (s === 'failed' ? s : 'ready'));
    const onFail = (e: any) => { if (e.isMainFrame && e.errorCode !== ABORTED) setState('failed'); };
    el.addEventListener('dom-ready', onReady);
    el.addEventListener('did-fail-load', onFail);
    return () => {
      el.removeEventListener('dom-ready', onReady);
      el.removeEventListener('did-fail-load', onFail);
    };
  }, [el]);

  const retry = () => { setState('loading'); setTries((n) => n + 1); };

  if (state === 'failed') {
    return (
      <EmptyState title="Couldn't open the editor" body="The KickPulse website didn't respond. Check your internet connection, then try again."
        action={<Button variant="primary" onClick={retry}>Try again</Button>} />
    );
  }

  return (
    <Section style={{ padding: 0, overflow: 'hidden', flex: 1, minHeight: 500, marginBottom: 0, position: 'relative' }}>
      {state === 'loading' && <div style={{ position: 'absolute', inset: 0 }}><Loading what="the editor" /></div>}
      {/* `preload` only counts if it's set before the first load, so wait for it. */}
      {preloadUrl !== null && session !== undefined && (
        <webview key={tries} ref={ref} src={`${url}${desktopSessionFragment(userId, session)}`} preload={preloadUrl || undefined} partition="persist:kickpulse-webembed"
          style={{ width: '100%', height: '100%', display: 'flex' }} />
      )}
    </Section>
  );
}
