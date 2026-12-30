// Shared by Overlay Studio, Alert Studio, Widget Studio and Scenes: a grid of
// what you've saved, and the website's own editor for whichever one you open.
// Editing the real thing in the real editor means there's no second copy of
// each studio's format here to drift out of step with the website.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { Page, Button, EmptyState, Loading } from './ui';
import { ConfigGrid, type ConfigCardItem } from './ConfigGrid';
import { EditorWebview } from './EditorWebview';
import { desktopSessionFragment } from '../lib/webviewSession';
import { attempt, errorText } from '../lib/attempt';
import { WEBSITE } from '../constants';

interface StudioPageProps {
  title: string;
  icon: ReactNode;
  subtitle: string;
  createLabel: string;
  emptyTitle: string;
  emptyBody: string;
  /** All three throw if they fail. */
  load: (userId: string) => Promise<ConfigCardItem[]>;
  remove: (id: string, userId: string) => Promise<void>;
  /** Makes a new one and returns its id. Leave out if the editor does that itself. */
  create?: (userId: string) => Promise<string | null>;
  /** Website path of the editor; `id` is null for a new one. */
  editorPath: (id: string | null) => string;
}

export function StudioPage({ title, icon, subtitle, createLabel, emptyTitle, emptyBody, load, remove, create, editorPath }: StudioPageProps) {
  const [userId, setUserId] = useState<string | null>(null);
  const [items, setItems] = useState<ConfigCardItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string | null } | null>(null);
  const [creating, setCreating] = useState(false);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const uid = (await window.kickpulseDesktop.getStatus()).me?.userId;
      if (!uid) throw new Error('Your account isn\'t connected');
      setUserId(uid);
      setItems(await load(uid));
    } catch (err) {
      setError(errorText(err));
    }
  }, [load]);
  useEffect(() => { refresh(); }, [refresh]);

  const onCreate = async () => {
    if (!create) { setOpen({ id: null }); return; }
    if (creating || !userId) return;
    setCreating(true);
    await attempt('Creating it', async () => { const id = await create(userId); setOpen({ id }); });
    setCreating(false);
  };

  const onDelete = async (id: string) => {
    if (!userId) return;
    if (await attempt('Deleting it', () => remove(id, userId))) {
      setItems((prev) => prev && prev.filter((i) => i.id !== id));
    }
  };

  // Reload the grid on the way back, to pick up new names and previews.
  const backToGrid = () => { setOpen(null); refresh(); };

  const url = open && `${WEBSITE}${editorPath(open.id)}`;

  return (
    <Page title={title} icon={icon} subtitle={subtitle} fullBleed
      actions={url ? (
        <>
          <Button onClick={backToGrid}><ArrowLeft size={14} />Back to all</Button>
          <Button onClick={() => window.kickpulseDesktop.openExternal(url)}><ExternalLink size={14} />Open in browser</Button>
        </>
      ) : undefined}
    >
      {url && userId ? (
        <EditorWebview src={`${url}${desktopSessionFragment(userId)}`} />
      ) : error ? (
        <EmptyState title={`Couldn't load ${title}`} body={`${error[0].toUpperCase()}${error.slice(1)}.`} action={<Button variant="primary" onClick={refresh}>Try again</Button>} />
      ) : !items ? (
        <Loading />
      ) : (
        <ConfigGrid items={items} onOpen={(id) => setOpen({ id })} onDelete={onDelete} onCreate={onCreate}
          createLabel={createLabel} emptyTitle={emptyTitle} emptyBody={emptyBody} />
      )}
    </Page>
  );
}
