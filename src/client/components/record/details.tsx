import type { ReactNode } from "react";
import { Card, CardHeader } from "@/components/ui/card";
import { t } from "@/lib/i18n";

/** Two-column read-only details section (SPEC §3). */
export function DetailsSection({ title = t("record.details"), fields }: { title?: string; fields: { label: string; value: ReactNode; wide?: boolean }[] }) {
  return (
    <Card>
      <CardHeader title={title} />
      <dl className="grid grid-cols-1 gap-x-8 px-4 pb-4 sm:grid-cols-2">
        {fields.map((f) => (
          // Label and value on one line, so the whole record fits on one screen (Dad #727).
          <div key={f.label} className={`flex items-baseline gap-3 border-b border-line-soft py-1 ${f.wide ? "sm:col-span-2" : ""}`}>
            <dt className="w-28 shrink-0 text-xs text-muted">{f.label}</dt>
            <dd className="min-h-5 min-w-0 flex-1 break-words whitespace-pre-line">{f.value === null || f.value === undefined || f.value === "" ? <span className="text-muted">—</span> : f.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** Record page layout: main column + related lists on the right; stacks on phones. */
/** `stack`: the side cards go under the main column, so a wide editor gets the whole screen width (Dad #1281). */
export function RecordLayout({ header, path, main, side, stack }: { header: ReactNode; path?: ReactNode; main: ReactNode; side: ReactNode; stack?: boolean }) {
  return (
    <div className="space-y-3">
      {header}
      {path && <div className="rounded-[var(--radius-card)] bg-card p-3 shadow-[var(--shadow-card)]">{path}</div>}
      <div className={`grid grid-cols-1 gap-3 ${stack ? "" : "lg:grid-cols-[minmax(0,2fr)_minmax(20rem,1fr)]"}`}>
        <div className="min-w-0 space-y-3">{main}</div>
        <aside className="min-w-0 space-y-3">{side}</aside>
      </div>
    </div>
  );
}
