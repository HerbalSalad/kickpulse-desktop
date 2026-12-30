import { useMemo, useState, type CSSProperties } from 'react';
import { Blocks } from 'lucide-react';
import { Page, TextInput, EmptyState, COLORS } from '../components/ui';
import { WIDGET_CATALOG } from '../lib/widgetCatalog';

interface WidgetsPageProps {
  isPremium: boolean;
  onOpen: (key: string) => void;
}

const CATEGORIES = ['All', ...Array.from(new Set(WIDGET_CATALOG.map((w) => w.category)))];

export default function WidgetsPage({ isPremium, onOpen }: WidgetsPageProps) {
  const [category, setCategory] = useState('All');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return WIDGET_CATALOG.filter(
      (w) =>
        (category === 'All' || w.category === category) &&
        (!q || w.label.toLowerCase().includes(q) || w.desc.toLowerCase().includes(q))
    );
  }, [category, search]);

  return (
    <Page
      title="Widgets" icon={<Blocks size={22} color={COLORS.accent} />} wide
      subtitle={`${WIDGET_CATALOG.length} widgets. Click one to edit its settings. Changes go straight to the sources already in OBS.`}
    >
      <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        <TextInput value={search} onChange={setSearch} placeholder="Search widgets…" style={{ width: 220 }} />
        {CATEGORIES.map((c) => (
          <button
            key={c}
            onClick={() => setCategory(c)}
            style={{
              padding: '6px 12px',
              borderRadius: 999,
              border: 'none',
              fontSize: 12,
              cursor: 'pointer',
              background: category === c ? COLORS.accent : '#1b1b24',
              color: category === c ? '#fff' : '#9ca3af',
            }}
          >
            {c}
          </button>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
        {filtered.map((w) => {
          const locked = w.premium && !isPremium;
          return (
            <button
              key={w.key}
              onClick={() => onOpen(w.key)}
              style={{
                ...cardStyle,
                opacity: locked ? 0.55 : 1,
                textAlign: 'left',
              }}
            >
              <div style={{ fontSize: 22, marginBottom: 6 }}>{w.icon}</div>
              <div style={{ fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
                {w.label}
                {w.premium && (
                  <span style={{ fontSize: 10, background: '#7c3aed', padding: '1px 6px', borderRadius: 999 }}>
                    {locked ? '🔒 Premium' : 'Premium'}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12, color: '#9ca3af', marginTop: 4, lineHeight: 1.4 }}>{w.desc}</div>
            </button>
          );
        })}
      </div>
      {filtered.length === 0 && <EmptyState title="No widgets match" body="Try another word or category." />}
    </Page>
  );
}

const cardStyle: CSSProperties = {
  background: COLORS.panel,
  borderRadius: 12,
  padding: 14,
  border: '1px solid rgba(255,255,255,0.06)',
  cursor: 'pointer',
  color: '#fff',
  display: 'flex',
  flexDirection: 'column',
};
