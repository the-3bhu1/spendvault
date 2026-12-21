import React from 'react';
import { ChevronLeft } from 'lucide-react';

interface SubviewWrapperProps {
  title: React.ReactNode;
  children: React.ReactNode;
  onBack: () => void;
  footer?: React.ReactNode;
  /** For a screen whose action button is the last thing in its content, scrolling with it: end the
   *  scroll with that button where a floating `footer` would sit (80px above the bottom), not higher.
   *  .main-content already leaves 6.5rem below every screen, so drop this wrapper's own padding and
   *  pull its bottom down by the rest. Done on the wrapper, not the button: the wrapper's overflowX
   *  clips vertically too, so a negative margin inside it would cut the button off. */
  endAtFooterLine?: boolean;
}

export const SubviewWrapper = ({ title, children, onBack, footer, endAtFooterLine }: SubviewWrapperProps) => (
  <div className="flex-col gap-6 animate-opacity" style={{ 
    position: 'relative', 
    paddingBottom: footer ? '96px' : endAtFooterLine ? 0 : '40px',
    marginBottom: endAtFooterLine ? 'calc(80px - 6.5rem)' : undefined,
    overflowX: 'hidden',
    /* Only bites where the parent is a flex column WITH a height to give away — the splits tab is
       the one that is, and there it lets an empty list centre itself in what is left of the screen
       instead of hugging its heading. Everywhere else the parent is auto-height or not a flex
       container at all, and this is inert. The inner div below already carries flex:1, so where it
       does bite, the body stretches with it. Grow only: no basis or shrink, so nothing that is
       already taller than the screen gets squeezed. */
    flexGrow: 1
  }}>
    <div className="flex align-center gap-4">
      <button className="btn btn-secondary" style={{ padding: '0.5rem' }} onClick={onBack}>
        <ChevronLeft size={20} />
      </button>
      <div style={{ flex: 1, minWidth: 0 }}>
        {typeof title === 'string' ? (
          <h2 style={{ margin: 0, textTransform: 'lowercase' }}>{title}</h2>
        ) : (
          title
        )}
      </div>
    </div>
    <div className="flex-col gap-6" style={{ flex: 1 }}>
      {children}
    </div>
    {footer && (
      <div className="animate-opacity subview-footer" style={{ 
        position: 'fixed', 
        bottom: 'calc(80px + var(--safe-area-inset-bottom))', 
        zIndex: 100,
        background: 'transparent'
      }}>
        {footer}
      </div>
    )}
  </div>
);
