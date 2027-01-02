// The filters of a list (UI/UX step 20, part 2). On a phone they are behind a "Filters" button
// that counts the filters in use and opens them in a sheet from the bottom of the screen; the
// list behind follows each choice at once, and "Show results" closes the sheet. On a wide
// screen they are on the page: always, or (for a list that needs them rarely) folded under the
// same button.
import { useId, useState, type ReactNode } from 'react';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { useNarrowScreen } from './use-narrow-screen';

export function FilterPanel({
  title,
  count,
  wide = 'shown',
  children,
}: {
  /** What the sheet is called on a phone, for example "Filter handovers". */
  title: string;
  /** How many filters narrow the list; shown on the button as "Filters (2)". */
  count: number;
  /** On a wide screen: `shown` keeps the filters on the page, `folded` puts them under the button. */
  wide?: 'shown' | 'folded';
  /** The controls; they keep their own group name and "Clear filters". */
  children: ReactNode;
}) {
  const narrow = useNarrowScreen();
  const [open, setOpen] = useState(false);
  const region = useId();
  if (!narrow && wide === 'shown') return <>{children}</>;
  const button = (
    <button
      type="button"
      className="filters-toggle with-icon"
      {...(narrow
        ? { 'aria-haspopup': 'dialog' as const }
        : { 'aria-expanded': open, 'aria-controls': region })}
      onClick={() => setOpen(!open)}
    >
      <Icon name="filter" size={18} />
      {count ? 'Filters (' + count + ')' : 'Filters'}
    </button>
  );
  if (!narrow)
    return (
      <>
        {button}
        <div id={region}>{open && children}</div>
      </>
    );
  return (
    <>
      {button}
      {open && (
        <Dialog
          title={title}
          variant="drawer"
          className="filter-sheet"
          onClose={() => setOpen(false)}
        >
          {children}
          <div className="actions ui-dialog-actions">
            <button type="button" className="primary" onClick={() => setOpen(false)}>
              Show results
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
