import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";

/**
 * Highlights panel at the top of every record page (SPEC §3):
 * object icon + type, record title, primary actions, and a row of key fields.
 */
export function HighlightsPanel({
  icon,
  objectLabel,
  title,
  actions,
  fields,
}: {
  icon: ReactNode;
  objectLabel: string;
  title: ReactNode;
  actions?: ReactNode;
  fields: { label: string; value: ReactNode }[];
}) {
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start gap-3 px-4 pt-4 pb-3">
        <span className="grid size-10 shrink-0 place-items-center rounded bg-[var(--div-primary)] text-[var(--div-on-primary)] [&_svg]:size-5">{icon}</span>
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted">{objectLabel}</p>
          <h1 className="truncate text-xl leading-tight font-semibold">{title}</h1>
        </div>
        {actions && <div className="flex w-full flex-wrap gap-2 sm:w-auto">{actions}</div>}
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 border-t border-line-soft px-4 py-3 sm:flex sm:flex-wrap">
        {fields.map((f) => (
          <div key={f.label} className="min-w-0 sm:max-w-64">
            <dt className="truncate text-xs text-muted">{f.label}</dt>
            <dd className="truncate">{f.value ?? "—"}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
