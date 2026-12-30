// Scenes, edited in the website's own editor. Unlike the other studios there's
// one scenes_configs row per user, holding every scene in config.scenes.
import { Clapperboard } from 'lucide-react';
import { COLORS } from '../components/ui';
import { StudioPage } from '../components/StudioPage';
import { supabase } from '../lib/supabase';
import { newPulseScene, type PulseScene } from '../lib/sceneTypes';

async function readRow(userId: string): Promise<{ id: string; config: any; scenes: PulseScene[] } | null> {
  const { data, error } = await supabase.from('scenes_configs').select('id, config').eq('user_id', userId).order('created_at', { ascending: true }).limit(1).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const { id, config } = data as any;
  return { id, config, scenes: config?.scenes ?? [] };
}

// Always starts from what's saved right now, never from what this page showed
// earlier: every scene is in this one list, so writing back an old copy would
// undo edits made on the website since.
async function changeScenes(userId: string, change: (scenes: PulseScene[]) => PulseScene[]): Promise<boolean> {
  const row = await readRow(userId);
  if (!row) return false;
  const { error } = await supabase.from('scenes_configs').update({ config: { ...row.config, scenes: change(row.scenes) } }).eq('id', row.id).eq('user_id', userId);
  if (error) throw error;
  return true;
}

async function load(userId: string) {
  const row = await readRow(userId);
  return (row?.scenes ?? []).map((s) => ({ id: s.id, name: s.name || 'Untitled Scene', thumbnail: (s as any).thumbnailUrl ?? null }));
}

async function remove(id: string, userId: string) {
  await changeScenes(userId, (scenes) => {
    const rest = scenes.filter((s) => s.id !== id);
    // The editor always starts you off with one scene, so an empty list can't last.
    if (rest.length === 0) throw new Error('this is your only scene. Add another one first, or edit this one');
    return rest;
  });
}

async function create(userId: string) {
  let id = '';
  const saved = await changeScenes(userId, (scenes) => {
    const scene = newPulseScene(`Scene ${scenes.length + 1}`);
    id = scene.id;
    return [...scenes, scene];
  });
  return saved ? id : null; // nothing saved yet: the editor makes the first one
}

export default function ScenesPage() {
  return (
    <StudioPage
      title="Scenes"
      icon={<Clapperboard size={22} color={COLORS.accent} />}
      subtitle="Full-screen moments built from text, media, lights and shapes. Play them from a Pulse Engine rule."
      createLabel="New Scene"
      emptyTitle="No scenes yet"
      emptyBody="Create one, then add a “Trigger Scene” action in Pulse Engine to play it on stream."
      load={load}
      remove={remove}
      create={create}
      editorPath={(id) => `/scenes/edit${id ? `?scene=${id}` : ''}`}
    />
  );
}
