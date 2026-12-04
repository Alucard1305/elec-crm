import type { ReactNode } from "react";
import { AlertTriangle, Inbox, Loader2 } from "lucide-react";
import { Button } from "./button";
import { t } from "@/lib/i18n";

export function Spinner({ label = t("app.loading") }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-10 text-muted">
      <Loader2 className="size-4 animate-spin" aria-hidden />
      {label}
    </div>
  );
}

export function EmptyState({ title, body, action, icon }: { title: string; body?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <div className="mb-3 text-muted [&_svg]:size-8">{icon ?? <Inbox />}</div>
      <p className="font-semibold">{title}</p>
      {body && <p className="mt-1 max-w-md text-muted">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <EmptyState
      icon={<AlertTriangle className="text-danger" />}
      title={message}
      action={onRetry && <Button onClick={onRetry}>{t("list.retry")}</Button>}
    />
  );
}
