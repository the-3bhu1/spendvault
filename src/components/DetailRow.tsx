import { useState } from 'react';
import { Copy } from 'lucide-react';
import { copyToClipboard, showToast } from './ViewCardOverlay';

const MONO = "'Overpass Mono', monospace";
const SMALL_BTN: React.CSSProperties = { minHeight: 'auto', padding: '0.35rem 0.6rem', display: 'flex' };

/** One labelled value in a details sheet, with a copy button. A `secret` value (a PIN, an MPIN)
 *  shows as dots until its 👁️ is tapped, the same eye a card's CVV uses. */
export function DetailRow({ label, value, shown, toastLabel, secret, mono = true }: {
  label: string;
  value: string;
  /** What to display, when it differs from what's copied (e.g. a number in groups of four). */
  shown?: string;
  /** Says what was copied: "PIN copied". Defaults to the label. */
  toastLabel?: string;
  secret?: boolean;
  mono?: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  const display = secret && !revealed ? '•'.repeat(value.length) : (shown ?? value);
  return (
    <div className="flex-col gap-1">
      <span className="text-mono text-muted" style={{ fontSize: '10px', letterSpacing: '1px' }}>{label}</span>
      <div className="flex justify-between row-with-action align-center gap-3">
        <span style={{ fontFamily: mono ? MONO : undefined, fontSize: mono ? '1.15rem' : '0.95rem', color: 'var(--text-primary)', wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>{display}</span>
        <div className="flex gap-3" style={{ flexShrink: 0 }}>
          {secret && (
            <button
              className="btn btn-secondary"
              style={SMALL_BTN}
              onClick={() => setRevealed(v => !v)}
              aria-label={revealed ? `Hide ${label}` : `Show ${label}`}
            >
              <span style={{ fontSize: '0.85rem', lineHeight: 1 }}>{revealed ? '🙈' : '👁️'}</span>
            </button>
          )}
          <button
            className="btn btn-secondary"
            style={SMALL_BTN}
            onClick={() => { void copyToClipboard(value); showToast(`${toastLabel ?? label} copied`); }}
            aria-label={`Copy ${label}`}
          >
            <Copy size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

/** "6001220012345678" → "6001 2200 1234 5678". */
export const inFours = (code: string) => code.replace(/(.{4})(?=.)/g, '$1 ');
