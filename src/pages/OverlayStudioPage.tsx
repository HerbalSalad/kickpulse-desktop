// Overlay Studio: your hud_layouts rows, edited in the website's own designer.
// The same row feeds the /overlay/:id OBS source.
import { LayoutTemplate } from 'lucide-react';
import { COLORS } from '../components/ui';
import { StudioPage } from '../components/StudioPage';
import { supabase } from '../lib/supabase';

async function load(userId: string) {
  const { data, error } = await supabase.from('hud_layouts').select('id, name, thumbnail').eq('user_id', userId).order('updated_at', { ascending: false });
  if (error) throw error;
  return (data as any[]).map((l) => ({ id: l.id, name: l.name || 'Untitled', thumbnail: l.thumbnail }));
}

async function remove(id: string) {
  const { error } = await supabase.from('hud_layouts').delete().eq('id', id);
  if (error) throw error;
}

export default function OverlayStudioPage() {
  return (
    <StudioPage
      title="Overlay Studio"
      icon={<LayoutTemplate size={22} color={COLORS.accent} />}
      subtitle="Design OBS overlays on a 1920×1080 canvas. Saved changes show up live in the overlay's OBS source."
      createLabel="New Layout"
      emptyTitle="No layouts yet"
      emptyBody="Create one to combine text, images, shapes, a clock and your own widgets in a single overlay."
      load={load}
      remove={remove}
      editorPath={(id) => `/overlays/designer${id ? `?layout=${id}` : ''}`}
    />
  );
}
