import { z } from "zod";

/** Standard pagination query: ?page=1&pageSize=50 (max 200). SPEC §2: paginate every list. */
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

/** Escapes LIKE wildcards in user search text. Use with ESCAPE '\\'. */
export function likePattern(text: string, mode: "prefix" | "contains" = "contains"): string {
  const escaped = text.replace(/[\\%_]/g, (m) => "\\" + m);
  return mode === "prefix" ? `${escaped}%` : `%${escaped}%`;
}
