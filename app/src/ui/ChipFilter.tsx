// One choice from a short list, shown as a row of chips; the first chip ("All") clears it.
// Used for the Vault's categories and the Timeline's activity types.

export type ChipOption = { value: string; label: string };

export function ChipFilter({
  label,
  value,
  options,
  onChange,
  allLabel = 'All',
  scroll = false,
}: {
  /** What is being chosen; the name of the group for a screen reader. */
  label: string;
  /** The chosen value; '' when nothing narrows the list. */
  value: string;
  options: readonly ChipOption[];
  onChange: (value: string) => void;
  allLabel?: string;
  /**
   * For a long list: on a phone the chips stay on one line that is moved sideways, so that
   * the list under them starts on the first screen. On a wide screen they wrap as usual.
   */
  scroll?: boolean;
}) {
  const chip = (chipValue: string, text: string) => (
    <button
      key={chipValue}
      type="button"
      className={value === chipValue ? 'chip-toggle selected' : 'chip-toggle'}
      aria-pressed={value === chipValue}
      onClick={() => onChange(chipValue)}
    >
      {text}
    </button>
  );
  return (
    <div
      className={scroll ? 'chip-filter chip-filter-scroll' : 'chip-filter'}
      role="group"
      aria-label={label}
    >
      {chip('', allLabel)}
      {options.map((o) => chip(o.value, o.label))}
    </div>
  );
}
