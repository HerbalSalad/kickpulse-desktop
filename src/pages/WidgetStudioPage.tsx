// Widget Studio: your widget_studio_configs rows, edited in the website's own editor.
// The same row feeds the /widgets/widget-studio OBS source.
import { Blocks } from 'lucide-react';
import { COLORS } from '../components/ui';
import { StudioPage } from '../components/StudioPage';
import { supabase } from '../lib/supabase';

async function load(userId: string) {
  const { data, error } = await supabase.from('widget_studio_configs').select('id, config, thumbnail').eq('user_id', userId).order('created_at', { ascending: true });
  if (error) throw error;
  return (data as any[]).map((r) => ({ id: r.id, name: r.config?.configName || 'Untitled', thumbnail: r.thumbnail }));
}

async function remove(id: string) {
  const { error } = await supabase.from('widget_studio_configs').delete().eq('id', id);
  if (error) throw error;
}

export default function WidgetStudioPage() {
  return (
    <StudioPage
      title="Widget Studio"
      icon={<Blocks size={22} color={COLORS.accent} />}
      subtitle="Build your own widget from bars, rings, numbers, feeds, images and chat. Saved changes show up live in your Widget Studio OBS source."
      createLabel="New Config"
      emptyTitle="No Widget Studio configs yet"
      emptyBody="Create one to build a widget from live numbers, progress bars, event feeds, images, sounds and chat."
      load={load}
      remove={remove}
      editorPath={(id) => `/widget-studio/edit${id ? `?config=${id}` : ''}`}
    />
  );
}
