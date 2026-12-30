import { useEffect, useState } from 'react';
import { FolderOpen, Plus, Copy, Check, Trash2, Music, Film } from 'lucide-react';
import { Page, Section, Button, IconButton, EmptyState, COLORS } from '../components/ui';
import { errorText } from '../lib/attempt';

const api = window.kickpulseDesktop;
const isImage = (name: string) => /\.(png|jpe?g|gif|webp)$/i.test(name);
const isAudio = (name: string) => /\.(mp3|wav|ogg)$/i.test(name);

export default function LocalMediaPage() {
  const [items, setItems] = useState<LocalMediaItem[] | null>(null);
  const [server, setServer] = useState<MediaServerInfo | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (what: () => Promise<unknown>) => {
    setError(null);
    try {
      await what();
      setItems(await api.listMediaFiles());
    } catch (err) {
      setError(errorText(err));
    }
  };
  useEffect(() => { run(async () => setServer(await api.getMediaServerInfo())); }, []);
  useEffect(() => {
    if (!copiedId) return;
    const timer = setTimeout(() => setCopiedId(null), 1500);
    return () => clearTimeout(timer);
  }, [copiedId]);

  const urlFor = (id: string) => (server?.port ? `${server.baseUrl}/media/${id}` : null);
  const copy = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const add = <Button variant="primary" onClick={() => run(api.addMediaFile)}><Plus size={14} />Add File</Button>;
  return (
    <Page
      title="Local Media"
      icon={<FolderOpen size={22} color={COLORS.accent} />}
      subtitle={'Turn a file on this PC into a link you can paste into any widget\'s "paste a URL" field. Links work on this PC while the app is running.'}
      actions={items?.length ? add : undefined}
    >
      {server && !server.port && (
        <Section style={{ borderColor: 'rgba(245,158,11,0.4)' }}>
          <div style={{ fontSize: 13, color: COLORS.warn }}>
            The local media server couldn't start, so links won't work. Another copy of KickPulse Desktop may be running. Close it, then restart the app.
          </div>
        </Section>
      )}
      {error && <div style={{ color: '#f87171', fontSize: 12, marginBottom: 12 }}>{error}</div>}
      {items?.length === 0 && (
        <EmptyState title="No files yet" body="Add an image, video or sound to get a link for it." action={add} />
      )}
      {!!items?.length && (
        <Section title="Your files">
          {items.map((item) => {
            const url = urlFor(item.id);
            return (
              <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 8px', borderBottom: `1px solid ${COLORS.border}` }}>
                <div style={{ width: 40, height: 40, borderRadius: 8, flexShrink: 0, overflow: 'hidden', background: COLORS.panelAlt, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {url && isImage(item.fileName)
                    ? <img src={url} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    : isAudio(item.fileName) ? <Music size={16} color={COLORS.textDim} /> : <Film size={16} color={COLORS.textDim} />}
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div title={item.filePath} style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.fileName}</div>
                  {url && <div style={{ fontSize: 11, color: COLORS.textDim, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{url}</div>}
                </div>
                <Button disabled={!url} onClick={() => url && copy(item.id, url)}>
                  {copiedId === item.id ? <><Check size={13} />Copied</> : <><Copy size={13} />Copy link</>}
                </Button>
                <IconButton title="Remove" danger onClick={() => run(() => api.removeMediaFile(item.id))}><Trash2 size={13} /></IconButton>
              </div>
            );
          })}
        </Section>
      )}
    </Page>
  );
}
