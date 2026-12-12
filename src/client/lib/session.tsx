import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CurrentUser, Division } from "@shared/types";
import { SUPER_ADMIN_ONLY } from "@shared/modules";
import { api } from "./api";
import { readableTextOn } from "./color";

interface SessionValue {
  user: CurrentUser;
  divisions: Division[];
  /** null = All Divisions */
  division: Division | null;
  setDivisionSlug: (slug: string | null) => void;
}

const SessionContext = createContext<SessionValue | null>(null);
const STORAGE_KEY = "eq.division";

function readStoredSlug(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function useSessionQueries() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<CurrentUser>("/me"), retry: false, staleTime: 5 * 60_000 });
  const divisions = useQuery({
    queryKey: ["divisions"],
    queryFn: () => api<Division[]>("/divisions"),
    enabled: me.isSuccess,
    staleTime: 10 * 60_000,
  });
  return { me, divisions };
}

export function SessionProvider({ user, divisions, children }: { user: CurrentUser; divisions: Division[]; children: ReactNode }) {
  const [slug, setSlug] = useState<string | null>(() => readStoredSlug());
  // One visible division (#779): always that one, no "All Divisions".
  const division = useMemo(() => (divisions.length === 1 ? divisions[0]! : (divisions.find((d) => d.slug === slug) ?? null)), [divisions, slug]);

  // Switch the accent colors of the whole app to the selected division (SPEC §3 branding).
  useEffect(() => {
    const group = divisions.find((d) => d.isGroup) ?? divisions[0];
    const d = division ?? group;
    const root = document.documentElement.style;
    const primary = d?.primaryColor ?? "#1a1a1a";
    const accent = d?.accentColor ?? "#f2e030";
    root.setProperty("--div-primary", primary);
    root.setProperty("--div-accent", accent);
    root.setProperty("--div-on-primary", readableTextOn(primary));
    root.setProperty("--div-on-accent", readableTextOn(accent));
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", primary);
  }, [division, divisions]);

  const value = useMemo<SessionValue>(
    () => ({
      user,
      divisions,
      division,
      setDivisionSlug: (s) => {
        setSlug(s);
        try {
          if (s) localStorage.setItem(STORAGE_KEY, s);
          else localStorage.removeItem(STORAGE_KEY);
        } catch {
          /* storage unavailable: selection lasts for this visit only */
        }
      },
    }),
    [user, divisions, division],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error("useSession must be used inside SessionProvider");
  return v;
}

/** Permission level of a user for a module in a division (SPEC §5). Missing rows = edit. */
export function permissionFor(user: CurrentUser, division: Division | null, moduleKey: string): "none" | "view" | "edit" {
  if (user.isSuperAdmin) return "edit";
  if (SUPER_ADMIN_ONLY.has(moduleKey)) return "none";
  const perModule = user.permissions[moduleKey];
  if (!perModule) return "edit";
  if (division) return perModule[String(division.id)] ?? "edit";
  // All Divisions: the best level any division gives. The permissions matrix writes a row for every division.
  const levels = Object.values(perModule);
  return levels.includes("edit") ? "edit" : levels.includes("view") ? "view" : levels.length ? "none" : "edit";
}

export function usePermission(moduleKey: string): "none" | "view" | "edit" {
  const { user, division } = useSession();
  return permissionFor(user, division, moduleKey);
}

/** Urban Capital workspace (Dad #848/#850/#852): one division only, and its clients are tenants. */
export function useIsUc(): boolean {
  return useSession().division?.slug === "urban-capital";
}
