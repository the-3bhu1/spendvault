import { useEffect, useState } from 'react';

// A text-entry element: one the on-screen keyboard opens for. Checkboxes, radios, ranges, buttons,
// colour and date pickers don't raise a keyboard, so focusing them must not hide anything.
const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'color', 'date', 'datetime-local', 'file', 'hidden', 'image', 'month', 'radio', 'range', 'reset', 'submit', 'time', 'week']);
function isTextEntry(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(el.type) && !el.readOnly && !el.disabled;
  return el instanceof HTMLElement && el.isContentEditable;
}

// The keyboard takes well over this much height on any phone; smaller drops are the browser's own
// toolbar showing and hiding.
const KEYBOARD_MIN_PX = 150;

/**
 * True while the on-screen keyboard is up. Android shrinks the WebView for the keyboard, so
 * anything fixed to the bottom of the screen (the nav bar) rides up on top of it.
 *
 * The keyboard counts as open when a text field has focus AND the visible viewport is at least
 * KEYBOARD_MIN_PX shorter than the tallest it has been at this width. Focus alone isn't enough:
 * the back gesture closes the keyboard but leaves the field focused. A shorter viewport alone
 * isn't either: a desktop window can be resized. The baseline resets when the width changes
 * (rotation, window resize), since the full height is different there.
 *
 * Once open, it stays open until the viewport actually grows back, even after the field loses
 * focus. Tapping a button under the field (Save Key, say) blurs the field a few ms after the finger
 * goes down, while the keyboard is still up and the WebView still short. Showing the nav at that
 * moment puts the pill right over the button, the finger lifts on the pill, and the browser sends the
 * click to their common ancestor instead of the button: the first tap does nothing.
 */
export function useSoftKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const vv = window.visualViewport;
    const height = () => vv?.height ?? window.innerHeight;
    let baseWidth = window.innerWidth;
    let baseHeight = height();
    let isOpen = false;

    const update = () => {
      if (window.innerWidth !== baseWidth) {
        baseWidth = window.innerWidth;
        baseHeight = height();
      }
      const h = height();
      baseHeight = Math.max(baseHeight, h);
      const shrunk = baseHeight - h > KEYBOARD_MIN_PX;
      // Opening needs a focused text field; staying open only needs the viewport to stay short.
      isOpen = shrunk && (isOpen || isTextEntry(document.activeElement));
      setOpen(isOpen);
    };

    // focusout fires before focus lands on the next field: wait a tick so moving from one field to
    // another doesn't flash the nav back for a frame.
    const onFocusOut = () => setTimeout(update, 0);
    const target: EventTarget = vv ?? window;
    target.addEventListener('resize', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', onFocusOut);
    update();
    return () => {
      target.removeEventListener('resize', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  return open;
}
