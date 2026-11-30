import React, { useEffect, useRef, useState } from 'react';

// The Accounts screen's per-group carousel ("Option A"): a group's tiles sit in one horizontal row
// that snaps tile by tile, with the next tile peeking in so it's clear there is more. Dots under the
// row show where you are and jump on tap. The tiles themselves are passed in unchanged.
//
// A group with a single account still renders as a rail (full width, no dots) so every group reads
// the same way. Revealing a tile from elsewhere (a debit card's name on its bank's tile) needs
// nothing here: scrollIntoView scrolls this row as well as the page, and the scroll listener below
// moves the dots to match.
export const AccountRail: React.FC<{
  label: string;
  /** One per tile, in order: names each dot for screen readers. */
  itemLabels: string[];
  children: React.ReactNode[];
}> = ({ label, itemLabels, children }) => {
  const railRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const count = children.length;

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const items = Array.from(rail.children) as HTMLElement[];
        const padL = parseFloat(getComputedStyle(rail).paddingLeft) || 0;
        // The current tile is the one whose left edge is nearest the row's own left edge, except
        // at the very end, where the last tile can never reach the left: there, it's the last one.
        if (rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 2) { setCurrent(items.length - 1); return; }
        let best = 0, bestD = Infinity;
        items.forEach((el, i) => {
          const d = Math.abs(el.offsetLeft - padL - rail.scrollLeft);
          if (d < bestD) { bestD = d; best = i; }
        });
        setCurrent(best);
      });
    };
    rail.addEventListener('scroll', onScroll, { passive: true });
    return () => { rail.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf); };
  }, []);

  // A tile removed from the end (deleted or archived) can leave the dot index past the last tile.
  const active = Math.min(current, count - 1);

  const goTo = (i: number) => {
    const rail = railRef.current;
    const el = rail?.children[i] as HTMLElement | undefined;
    if (!rail || !el) return;
    const padL = parseFloat(getComputedStyle(rail).paddingLeft) || 0;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    rail.scrollTo({ left: el.offsetLeft - padL, behavior: reduce ? 'auto' : 'smooth' });
  };

  return (
    <div className="flex-col" style={{ gap: '0.6rem' }}>
      <div
        ref={railRef}
        className={`account-rail${count === 1 ? ' single' : ''}`}
        role="group"
        aria-label={label}
        tabIndex={count > 1 ? 0 : undefined}
      >
        {children.map((child, i) => (
          <div key={(React.isValidElement(child) && child.key) || i} className="account-rail-item">{child}</div>
        ))}
      </div>
      {count > 1 && (
        <div className="account-rail-meta">
          <div className="account-rail-dots">
            {itemLabels.map((name, i) => (
              <button
                key={i}
                type="button"
                className={`account-rail-dot${i === active ? ' on' : ''}`}
                aria-label={`Show ${name}`}
                aria-current={i === active ? 'true' : undefined}
                onClick={() => goTo(i)}
              />
            ))}
          </div>
          <span className="text-mono account-rail-pos">{active + 1} / {count}</span>
        </div>
      )}
    </div>
  );
};
