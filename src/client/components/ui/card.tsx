import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-[var(--radius-card)] bg-card shadow-[var(--shadow-card)]", className)} {...props} />;
}

/** Card header with an icon tile, title, optional count and actions (Lightning-style). */
export function CardHeader({ icon, title, count, actions, className }: { icon?: ReactNode; title: ReactNode; count?: number; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5 px-4 pt-3 pb-2", className)}>
      {icon && <span className="grid size-7 shrink-0 place-items-center rounded bg-[var(--div-primary)] text-[var(--div-on-primary)] [&_svg]:size-4">{icon}</span>}
      <h2 className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold">
        {title}
        {count !== undefined && <span className="ms-1 font-normal text-muted">({count})</span>}
      </h2>
      {actions}
    </div>
  );
}
