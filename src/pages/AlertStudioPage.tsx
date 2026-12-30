// Alert Studio: your alert_studio_configs rows, edited in the website's own editor.
// The same row feeds the /widgets/alert-studio OBS source.
import { Sparkles } from 'lucide-react';
import { COLORS } from '../components/ui';
import { StudioPage } from '../components/StudioPage';
import { supabase } from '../lib/supabase';

async function load(userId: string) {
  const { data, error } = await supabase.from('alert_studio_configs').select('id, config, thumbnail').eq('user_id', userId).order('created_at', { ascending: true });
  if (error) throw error;
  return (data as any[]).map((r) => ({ id: r.id, name: r.config?.configName || 'Untitled', thumbnail: r.thumbnail }));
}

async function remove(id: string) {
  const { error } = await supabase.from('alert_studio_configs').delete().eq('id', id);
  if (error) throw error;
}

export default function AlertStudioPage() {
  return (
    <StudioPage
      title="Alert Studio"
      icon={<Sparkles size={22} color={COLORS.accent} />}
      subtitle="Give each Kick or Twitch event its own animated scene. Saved changes show up live in your Alert Studio OBS source."
      createLabel="New Config"
      emptyTitle="No Alert Studio configs yet"
      emptyBody="Create one to assign scenes to events, with different scenes for bigger Kicks, cheers and gift subs."
      load={load}
      remove={remove}
      editorPath={(id) => `/alert-studio/edit${id ? `?config=${id}` : ''}`}
    />
  );
}
