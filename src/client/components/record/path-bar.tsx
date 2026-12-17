import { Check } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * Path / stage bar (SPEC §3), e.g. Draft → Submitted → Approved → Sent → Accepted.
 * Stages before the current one show a check; a terminal "off-path" state (Rejected, Lost) is shown in red.
 * green: the stage that shows green when it is the current one (an active client, Dad #1366).
 */
export function PathBar({ stages, current, offPath, green }: { stages: { key: string; label: string }[]; current: string; offPath?: { label: string }; green?: string }) {
  const idx = stages.findIndex((s) => s.key === current);
  return (
    <ol className="flex w-full overflow-x-auto rounded-full bg-[#ecebea] p-0.5 text-sm" aria-label="Status">
      {stages.map((s, i) => {
        const done = idx > i;
        const isCurrent = idx === i && !offPath;
        return (
          <li
            key={s.key}
            aria-current={isCurrent ? "step" : undefined}
            className={cn(
              "flex min-w-24 flex-1 items-center justify-center gap-1 px-4 py-1.5 whitespace-nowrap first:rounded-s-full last:rounded-e-full",
              "[clip-path:polygon(0_0,calc(100%-10px)_0,100%_50%,calc(100%-10px)_100%,0_100%,10px_50%)] first:[clip-path:polygon(0_0,calc(100%-10px)_0,100%_50%,calc(100%-10px)_100%,0_100%)] last:[clip-path:polygon(0_0,100%_0,100%_100%,0_100%,10px_50%)]",
              done && "bg-[#2e844a] text-white",
              isCurrent && (s.key === green ? "bg-[#2e844a] font-semibold text-white" : "bg-[var(--div-primary)] font-semibold text-[var(--div-on-primary)]"),
              !done && !isCurrent && "text-ink-2",
            )}
          >
            {done && <Check className="size-3.5" aria-hidden />}
            {s.label}
          </li>
        );
      })}
      {offPath && (
        <li aria-current="step" className="ms-1 flex items-center rounded-full bg-danger px-4 py-1.5 font-semibold whitespace-nowrap text-white">
          {offPath.label}
        </li>
      )}
    </ol>
  );
}
