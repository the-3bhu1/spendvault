import type { ReactNode } from 'react';
import { X } from 'lucide-react';

/* One alert card in the stack pinned to the top of the screen (see App: the bills banner and the gift
   card banner sit in one fixed column, so two at once stack instead of covering each other). */
export default function TopAlert({ urgent, icon, title, subtitle, onOpen, onDismiss }: {
  urgent: boolean;
  icon: (color: string) => ReactNode;
  title: string;
  subtitle: string;
  onOpen: () => void;
  onDismiss: () => void;
}) {
  const color = urgent ? 'var(--danger, #ff4d4d)' : 'var(--warning-color, #fbbf24)';
  return (
    <div className="animate-slide-down">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.75rem',
          background: 'var(--bg-card, #1a1a1a)',
          border: `2px solid ${color}`,
          borderRadius: '14px',
          padding: '0.75rem 1rem',
          boxShadow: `0 4px 24px rgba(0,0,0,0.4), 0 0 0 1px ${color}22`,
          pointerEvents: 'auto'
        }}
      >
        <button
          onClick={onOpen}
          style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flex: 1, background: 'none', border: 'none', cursor: 'pointer', padding: 0, textAlign: 'left', minWidth: 0 }}
        >
          {icon(color)}
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: '0.8rem', fontWeight: 800, color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              {title}
            </p>
            <p style={{ margin: '2px 0 0', fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
              {subtitle}
            </p>
          </div>
        </button>
        <button
          onClick={onDismiss}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: '0.25rem', display: 'flex', alignItems: 'center', flexShrink: 0 }}
          aria-label="Dismiss"
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
}
