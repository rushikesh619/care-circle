// Grey placeholders in the shape of the cards that are loading, so the page does not jump when
// they arrive. Screen readers get the label once instead of the shapes.
export function SkeletonCards({ count = 3, label }: { count?: number; label: string }) {
  return (
    <div role="status" className="skeleton-list">
      <span className="visually-hidden">{label}</span>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="card skeleton-card" aria-hidden="true">
          <span className="skeleton-line skeleton-title" />
          <span className="skeleton-line" />
          <span className="skeleton-line skeleton-short" />
        </div>
      ))}
    </div>
  );
}
