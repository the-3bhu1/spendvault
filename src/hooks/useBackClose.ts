import { useEffect, useRef } from 'react';

// The pop-ups open right now, in the order they opened. App's Back listener closes the newest one
// before any screen hears about the press, so Back never moves the screen behind an open pop-up.
const openPopups: (() => void)[] = [];

export function registerPopup(close: () => void): () => void {
  // Wrapped so that two pop-ups sharing one close function stay separate entries.
  const entry = () => close();
  openPopups.push(entry);
  return () => {
    const i = openPopups.indexOf(entry);
    if (i !== -1) openPopups.splice(i, 1);
  };
}

/** Closes the newest open pop-up. False when none is open, so the press belongs to the screen. */
export function closeTopPopup(): boolean {
  const close = openPopups[openPopups.length - 1];
  if (!close) return false;
  close();
  return true;
}

/** Makes Android's Back close this pop-up. Every sheet, dialog and picker drawn over a screen calls
 *  it; pass `isOpen` when the component stays mounted while the pop-up is closed. A screen's own
 *  sub-view (a split event, the bill form) can use it too: pop-ups over it open later, so close first. */
export function useBackClose(onClose: () => void, isOpen = true) {
  const latest = useRef(onClose);
  useEffect(() => { latest.current = onClose; });
  useEffect(() => (isOpen ? registerPopup(() => latest.current()) : undefined), [isOpen]);
}
