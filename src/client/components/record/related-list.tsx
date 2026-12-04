import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Card, CardHeader } from "@/components/ui/card";
import { t } from "@/lib/i18n";

/** Related list card on a record page (e.g. a client's Projects, Invoices, Contacts). */
export function RelatedList<T>({
  icon,
  title,
  items,
  total,
  getKey,
  renderItem,
  viewAllHref,
  actions,
  emptyText = t("record.none"),
  showAll,
  footer,
}: {
  /** Show every item instead of the first 6. */
  showAll?: boolean;
  footer?: ReactNode;
  icon: ReactNode;
  title: string;
  items: T[];
  total?: number;
  getKey: (item: T) => string | number;
  renderItem: (item: T) => ReactNode;
  viewAllHref?: string;
  actions?: ReactNode;
  emptyText?: string;
}) {
  return (
    <Card>
      <CardHeader icon={icon} title={title} count={total ?? items.length} actions={actions} />
      {items.length === 0 ? (
        <p className="px-4 pb-4 text-muted">{emptyText}</p>
      ) : (
        <ul className="divide-y divide-line-soft px-4">
          {(showAll ? items : items.slice(0, 6)).map((it) => (
            <li key={getKey(it)} className="py-2">
              {renderItem(it)}
            </li>
          ))}
        </ul>
      )}
      {footer}
      {viewAllHref && items.length > 0 && (
        <div className="border-t border-line-soft py-2 text-center">
          <Link to={viewAllHref} className="text-sm text-info hover:underline">
            {t("record.viewAll")}
          </Link>
        </div>
      )}
    </Card>
  );
}
