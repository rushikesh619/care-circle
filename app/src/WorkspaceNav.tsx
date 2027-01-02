// The workspace menu (UI/UX step 20): an icon and a name for every page, and a count where
// something is waiting. On a wide screen it is the list in the sidebar. On a phone it is a bar
// at the bottom of the screen with four pages and "More", which opens a sheet with the rest.
// Rules in nav-rules.mts. The simple view of a care recipient (UI/UX step 28) passes its own three
// pages and their names: all of them fit on the bar, so there is no "More".
import { Fragment, useId, useState } from 'react';
import {
  behindMore,
  countBadge,
  countWords,
  menuPages,
  moreCount,
  morePages,
  onBar,
  pageIcons,
  type MenuCounts,
  type MenuPage,
} from './nav-rules.mts';
import { Dialog } from './ui/Dialog';
import { Icon } from './ui/Icon';

export function WorkspaceNav({
  current,
  disabled,
  counts,
  onGo,
  pages,
  labels,
}: {
  /** The open page; '' while Settings or another full view is in front. */
  current: string;
  disabled: boolean;
  counts: MenuCounts;
  onGo: (page: MenuPage) => void;
  /** The pages to offer, when not the full menu. */
  pages?: readonly MenuPage[];
  /** Other names for pages, shown in place of theirs. */
  labels?: Partial<Record<MenuPage, string>>;
}) {
  const shown = pages ?? menuPages,
    few = !!pages;
  const [more, setMore] = useState(false);
  const ids = useId();
  const item = (page: MenuPage, place: 'menu' | 'sheet') => {
    const count = counts[page] ?? 0,
      badge = countBadge(count),
      describedBy = badge ? ids + place + page : undefined;
    // The count's meaning is read out after the name ("Team, 2 join requests are waiting"). Its
    // text stands beside the button, not in it, so that the button is still called "Team".
    return (
      <Fragment key={page}>
        <button
          type="button"
          // A page behind "More" is in the sidebar on a wide screen, and in the sheet on a phone.
          className={
            'nav-item' + (place === 'menu' && !few && !onBar(page) ? ' nav-item-wide' : '')
          }
          aria-current={current === page ? 'page' : undefined}
          aria-describedby={describedBy}
          disabled={disabled}
          onClick={() => {
            setMore(false);
            onGo(page);
          }}
        >
          <Icon name={pageIcons[page]} size={20} />
          <span className="nav-label">{labels?.[page] ?? page}</span>
          {badge && (
            <span className="nav-count" aria-hidden="true">
              {badge}
            </span>
          )}
        </button>
        {badge && (
          <span id={describedBy} className="visually-hidden">
            {countWords(page, count)}
          </span>
        )}
      </Fragment>
    );
  };
  const waiting = moreCount(counts),
    moreBadge = countBadge(waiting);
  return (
    <>
      <nav aria-label="Care workspace">
        {shown.map((page) => item(page, 'menu'))}
        {!few && (
          <button
            type="button"
            className="nav-item nav-more"
            aria-haspopup="dialog"
            aria-current={behindMore(current) ? 'true' : undefined}
            aria-describedby={moreBadge ? ids + 'more' : undefined}
            disabled={disabled}
            onClick={() => setMore(true)}
          >
            <Icon name="more" size={20} />
            <span className="nav-label">More</span>
            {moreBadge && (
              <span className="nav-count" aria-hidden="true">
                {moreBadge}
              </span>
            )}
          </button>
        )}
        {!few && moreBadge && (
          <span id={ids + 'more'} className="visually-hidden">
            {countWords('Team', waiting)}
          </span>
        )}
      </nav>
      {more && (
        <Dialog
          title="More"
          variant="drawer"
          className="nav-more-sheet"
          onClose={() => setMore(false)}
        >
          <div className="nav-sheet">{morePages.map((page) => item(page, 'sheet'))}</div>
        </Dialog>
      )}
    </>
  );
}
