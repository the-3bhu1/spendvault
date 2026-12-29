import { describe, it, expect } from 'vitest';
import { closeTopPopup, registerPopup } from './useBackClose';

describe('closeTopPopup', () => {
  it('closes the newest pop-up first, then leaves Back to the screen', () => {
    const closed: string[] = [];
    const open = (name: string) => {
      const remove = registerPopup(() => { closed.push(name); remove(); });
    };
    open('form');
    open('picker');
    expect(closeTopPopup()).toBe(true);
    expect(closeTopPopup()).toBe(true);
    expect(closeTopPopup()).toBe(false);
    expect(closed).toEqual(['picker', 'form']);
  });

  it('forgets a pop-up that closed some other way, even from under a newer one', () => {
    const closed: string[] = [];
    const removeLower = registerPopup(() => closed.push('lower'));
    const removeUpper = registerPopup(() => closed.push('upper'));
    removeLower();
    expect(closeTopPopup()).toBe(true);
    removeUpper();
    expect(closeTopPopup()).toBe(false);
    expect(closed).toEqual(['upper']);
  });

  it('keeps the press while a busy pop-up refuses to close', () => {
    const remove = registerPopup(() => {});
    expect(closeTopPopup()).toBe(true);
    expect(closeTopPopup()).toBe(true);
    remove();
  });
});
