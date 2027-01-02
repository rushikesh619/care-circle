// Keyboard rules for the shared menu (ui/Menu.tsx), kept pure so they can be unit tested.

export type MenuKey = 'ArrowDown' | 'ArrowUp' | 'Home' | 'End';

const menuKeys: readonly string[] = ['ArrowDown', 'ArrowUp', 'Home', 'End'];

/** Whether `key` moves the highlight inside an open menu. */
export const isMenuKey = (key: string): key is MenuKey => menuKeys.includes(key);

/**
 * The item to highlight after `key`. `enabled[i]` says whether item `i` can be chosen; disabled
 * items are skipped and the arrows wrap around. `current` is -1 when nothing is highlighted.
 * Returns -1 when no item can be chosen.
 */
export function nextMenuIndex(key: MenuKey, current: number, enabled: readonly boolean[]): number {
  const count = enabled.length;
  if (!enabled.some(Boolean)) return -1;
  if (key === 'Home') return enabled.indexOf(true);
  if (key === 'End') return enabled.lastIndexOf(true);
  const step = key === 'ArrowDown' ? 1 : -1;
  // From "nothing highlighted", Down starts at the first item and Up at the last.
  let index = current < 0 || current >= count ? (step === 1 ? -1 : count) : current;
  for (let tries = 0; tries < count; tries++) {
    index = (index + step + count) % count;
    if (enabled[index]) return index;
  }
  return -1;
}

/** The item a newly opened menu highlights: the checked one if there is one, else the first. */
export function openingIndex(
  items: readonly { disabled?: boolean; checked?: boolean }[],
  from: 'first' | 'last' = 'first',
): number {
  const enabled = items.map((item) => !item.disabled);
  const checked = items.findIndex((item, i) => item.checked && enabled[i]);
  if (checked >= 0) return checked;
  return nextMenuIndex(from === 'first' ? 'Home' : 'End', -1, enabled);
}
