// A button that opens a list of actions or choices. Follows the menu-button keyboard pattern:
// Enter, Space or the arrows open it; arrows, Home and End move; Escape closes and returns focus.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon } from './Icon';
import { isMenuKey, nextMenuIndex, openingIndex } from './menu-rules.mts';

export type MenuItem = {
  id: string;
  label: string;
  /** A second, quieter line under the label. */
  hint?: string;
  icon?: ReactNode;
  /** Set on every item of a pick-one group; true on the current choice. */
  checked?: boolean;
  disabled?: boolean;
  tone?: 'danger';
  onSelect: () => void;
};
export type MenuGroup = { label?: string; items: MenuItem[] };

type Props = {
  /** What the button shows. */
  trigger: ReactNode;
  /** Name for the button when `trigger` has no readable text of its own (an icon or initials). */
  triggerLabel?: string;
  /** Name of the opened list. */
  menuLabel: string;
  groups: MenuGroup[];
  /** Shown above the items; not a choice. */
  header?: ReactNode;
  /** Which edge of the button the list lines up with. */
  align?: 'start' | 'end';
  disabled?: boolean;
  title?: string;
  className?: string;
};

export function Menu({
  trigger,
  triggerLabel,
  menuLabel,
  groups,
  header,
  align = 'start',
  disabled = false,
  title,
  className,
}: Props) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null),
    button = useRef<HTMLButtonElement>(null),
    items = useRef<(HTMLButtonElement | null)[]>([]),
    // The item to focus once the list has been drawn.
    openAt = useRef(-1);
  const id = useId();
  const flat = groups.flatMap((g) => g.items);

  useEffect(() => {
    if (!open) return;
    items.current[openAt.current]?.focus();
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !wrapper.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  // A menu that becomes unusable while open (offline, a save in progress) closes.
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  function show(from: 'first' | 'last') {
    openAt.current = openingIndex(flat, from);
    setOpen(true);
  }
  function dismiss() {
    setOpen(false);
    button.current?.focus();
  }
  function onItemKey(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.key === 'Escape') {
      e.preventDefault();
      // Handled here: an open dialog underneath must not also close on this key press.
      e.stopPropagation();
      dismiss();
    } else if (e.key === 'Tab') setOpen(false);
    else if (isMenuKey(e.key)) {
      e.preventDefault();
      const next = nextMenuIndex(
        e.key,
        index,
        flat.map((item) => !item.disabled),
      );
      items.current[next]?.focus();
    }
  }
  // Position of each group's first item in the flat list the arrow keys walk through.
  const offsets = groups.map((_, g) =>
    groups.slice(0, g).reduce((sum, earlier) => sum + earlier.items.length, 0),
  );
  return (
    <div
      ref={wrapper}
      className={'menu' + (className ? ' ' + className : '')}
      onBlur={(e) => {
        // Focus moved somewhere outside the menu (Tab, or a click on another control).
        if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget))
          setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className="menu-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={triggerLabel}
        title={title}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show('first'))}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          show(e.key === 'ArrowDown' ? 'first' : 'last');
        }}
      >
        {trigger}
      </button>
      {open && (
        <div className={'menu-popup menu-' + align}>
          {/* Outside the menu role: a menu may only hold items and groups of items. */}
          {header && <div className="menu-header">{header}</div>}
          <div id={id} role="menu" aria-label={menuLabel}>
            {groups.map((group, g) => (
              <div
                key={group.label ?? g}
                className="menu-group"
                role="group"
                aria-label={group.label}
              >
                {group.label && (
                  <span className="menu-group-label" aria-hidden="true">
                    {group.label}
                  </span>
                )}
                {group.items.map((item, i) => {
                  const at = offsets[g] + i;
                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        items.current[at] = el;
                      }}
                      type="button"
                      role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
                      aria-checked={item.checked}
                      tabIndex={-1}
                      className={'menu-item' + (item.tone === 'danger' ? ' menu-item-danger' : '')}
                      disabled={item.disabled}
                      onKeyDown={(e) => onItemKey(e, at)}
                      onClick={() => {
                        dismiss();
                        item.onSelect();
                      }}
                    >
                      <span className="menu-item-icon" aria-hidden="true">
                        {item.checked ? <Icon name="check" size={18} /> : item.icon}
                      </span>
                      <span className="menu-item-text">
                        {item.label}
                        {item.hint && <small>{item.hint}</small>}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
