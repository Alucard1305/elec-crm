/** Deals area (#797): where a request came from and how far it got. Dad: "we'll adjust as we use it". */
export const DEAL_SOURCES = ["email", "phone", "whatsapp", "visit", "other"] as const;
export const DEAL_STAGES = ["new", "in_progress", "offer_sent", "won", "lost"] as const;
export const DEAL_SOURCE_LABEL: Record<(typeof DEAL_SOURCES)[number], string> = { email: "Email (info@elec-qatar.com)", phone: "Phone", whatsapp: "WhatsApp", visit: "Visit", other: "Other" };
export const DEAL_STAGE_LABEL: Record<(typeof DEAL_STAGES)[number], string> = { new: "New", in_progress: "In progress", offer_sent: "Offer sent", won: "Won", lost: "Lost" };

/** Dad #1297: list columns that sort. */
export type DealSortKey = "receivedDate" | "company" | "subject" | "project" | "margin" | "source" | "stage" | "reminderDate";
type Sortable = { stage: (typeof DEAL_STAGES)[number] } & Record<Exclude<DealSortKey, "stage">, string | null>;

/** Stage sorts in pipeline order; empty values (no reminder) go last either way. */
export function sortDeals<T extends Sortable>(rows: T[], sort: { key: DealSortKey; desc: boolean } | null): T[] {
  if (!sort) return rows;
  const val = (d: T): string | number => (sort.key === "stage" ? DEAL_STAGES.indexOf(d.stage) : (d[sort.key] ?? "").toLowerCase());
  return [...rows].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    if (x === "" || y === "") return x === y ? 0 : x === "" ? 1 : -1;
    const c = x < y ? -1 : x > y ? 1 : 0;
    return sort.desc ? -c : c;
  });
}
