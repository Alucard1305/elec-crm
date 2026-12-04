import { CheckCircle2, FilePlus2, Mail, Pencil, Send, Upload, Wallet, XCircle, Circle } from "lucide-react";
import type { ActivityItem } from "@shared/types";
import { formatAppDateTime } from "@shared/format";
import { Card, CardHeader } from "@/components/ui/card";
import { t } from "@/lib/i18n";

const ICONS: Record<string, { icon: typeof Circle; color: string }> = {
  create: { icon: FilePlus2, color: "#0b5cab" },
  import: { icon: Upload, color: "#5c6370" },
  update: { icon: Pencil, color: "#5c6370" },
  submit: { icon: Send, color: "#a96404" },
  approve: { icon: CheckCircle2, color: "#2e844a" },
  reject: { icon: XCircle, color: "#ba0517" },
  email: { icon: Mail, color: "#0b5cab" },
  payment: { icon: Wallet, color: "#2e844a" },
};

/** Activity timeline (SPEC §3): created, edited, submitted, approved, emailed, paid — with user and time. */
export function ActivityTimeline({ items }: { items: ActivityItem[] }) {
  return (
    <Card>
      <CardHeader title={t("record.activity")} />
      {items.length === 0 ? (
        <p className="px-4 pb-4 text-muted">{t("record.noActivity")}</p>
      ) : (
        <ol className="relative mx-4 mb-4 border-s border-line">
          {items.map((a) => {
            const { icon: Icon, color } = ICONS[a.action] ?? { icon: Circle, color: "#5c6370" };
            return (
              <li key={a.id} className="relative ps-6 pb-3 last:pb-0">
                <span className="absolute -start-3 top-0 grid size-6 place-items-center rounded-full bg-card" style={{ color }}>
                  <Icon className="size-4" aria-hidden />
                </span>
                <p>{a.summary ?? a.action}</p>
                <p className="text-xs text-muted">
                  {a.userName ? `${a.userName}, ` : ""}
                  {formatAppDateTime(a.at)}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}
