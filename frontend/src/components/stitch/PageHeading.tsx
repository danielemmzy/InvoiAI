/**
 * Canonical page heading — Kevin's desktop navigation revision.
 *
 * One composition for every customer page: an uppercase eyebrow, a Manrope
 * display title and an optional action slot on the right (Consistent Customer
 * Desktop p2–p5: "FINANCE WORKSPACE" 10px #234edc, title 35px Manrope Bold
 * #142643). Pages keep their own title and actions; they never re-implement
 * the layout.
 */
export function PageHeading({
  eyebrow,
  title,
  actions,
  note,
}: {
  eyebrow?: string;
  title: string;
  actions?: React.ReactNode;
  /** Optional short supporting line under the title. */
  note?: string;
}) {
  return (
    <div className="sk-page-head">
      <div className="sk-page-title">
        {eyebrow ? <span className="sk-eyebrow">{eyebrow}</span> : null}
        <h1 className="sk-headline-lg sk-wq-title">{title}</h1>
        {note ? <span className="sk-page-sub">{note}</span> : null}
      </div>
      {actions ? <div className="sk-page-actions">{actions}</div> : null}
    </div>
  );
}

export default PageHeading;
