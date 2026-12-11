/** Deals area (#797): where a request came from and how far it got. Dad: "we'll adjust as we use it". */
export const DEAL_SOURCES = ["email", "phone", "whatsapp", "visit", "other"] as const;
export const DEAL_STAGES = ["new", "in_progress", "offer_sent", "won", "lost"] as const;
export const DEAL_SOURCE_LABEL: Record<(typeof DEAL_SOURCES)[number], string> = { email: "Email (info@elec-qatar.com)", phone: "Phone", whatsapp: "WhatsApp", visit: "Visit", other: "Other" };
export const DEAL_STAGE_LABEL: Record<(typeof DEAL_STAGES)[number], string> = { new: "New", in_progress: "In progress", offer_sent: "Offer sent", won: "Won", lost: "Lost" };
