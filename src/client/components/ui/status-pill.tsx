import { cn } from "@/lib/cn";

type Tone = "neutral" | "info" | "success" | "warning" | "danger";

/** Status → tone for every status used across the app. */
const TONES: Record<string, Tone> = {
  draft: "neutral",
  submitted: "info",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
  archived: "neutral",
  sent: "info",
  accepted: "success",
  lost: "danger",
  unpaid: "warning",
  partially_paid: "info",
  paid: "success",
  overdue: "danger",
  late: "danger",
  active: "success",
  inactive: "neutral",
  open: "info",
  in_progress: "info",
  on_hold: "warning",
  completed: "success",
  pending: "warning",
  cleared: "success",
  bounced: "danger",
  unallocated: "warning",
  replied: "success",
  not_received: "warning",
  partially_received: "info",
  received: "success",
  scheduled: "info",
  done: "success",
  skipped: "neutral",
  expired: "danger",
  renewed: "neutral",
  on_leave: "warning",
  terminated: "neutral",
  new: "warning",
  offer_sent: "info",
  won: "success",
};

const toneClass: Record<Tone, string> = {
  neutral: "bg-[#ecebea] text-ink-2",
  info: "bg-[#d8e6fe] text-[#0b3a7a]",
  success: "bg-[#cdefc4] text-[#194e31]",
  warning: "bg-[#fbe3b6] text-[#6b3e00]",
  danger: "bg-[#fddde3] text-[#8e030f]",
};

export function statusLabel(status: string): string {
  const s = status.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function StatusPill({ status, className }: { status: string; className?: string }) {
  const tone = TONES[status] ?? "neutral";
  return (
    <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", toneClass[tone], className)}>
      {statusLabel(status)}
    </span>
  );
}
