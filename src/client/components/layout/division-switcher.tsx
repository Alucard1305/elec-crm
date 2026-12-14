import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, LayoutGrid } from "lucide-react";
import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useSession } from "@/lib/session";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";

/** "App launcher" grid: All Divisions + one tile per division (SPEC §3). */
export function DivisionSwitcher() {
  const { divisions, division, setDivisionSlug } = useSession();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const pick = (slug: string | null) => {
    setDivisionSlug(slug);
    setOpen(false);
    // Dad #1134: switching company leaves a record of the old one; go back to that tab's list. Products are shared (#1136).
    const m = /^\/([a-z-]+)\/(\d+|new)(\/|$)/.exec(pathname);
    if (slug && m && !["products", "clients", "suppliers"].includes(m[1]!)) navigate(`/${m[1]}`);
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className="flex h-9 min-w-0 items-center gap-2 rounded px-2 text-start hover:bg-black/5"
        aria-label={t("division.switch")}
        data-testid="division-switcher"
      >
        <LayoutGrid className="size-5 shrink-0 text-muted" aria-hidden />
        <span className="min-w-0">
          <span className="block truncate text-[0.9375rem] font-semibold leading-tight">{division?.name ?? t("division.all")}</span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} className="z-50 w-[min(34rem,calc(100vw-1rem))] rounded-[var(--radius-card)] bg-card p-3 shadow-[var(--shadow-pop)]">
          <p className="px-1 pb-2 text-xs font-semibold text-muted">{t("division.switch")}</p>
          {/* Hidden when the user sees one division only (#779). */}
          {divisions.length > 1 && (
          <button
            onClick={() => pick(null)}
            className={cn("mb-2 flex w-full items-center gap-3 rounded border px-3 py-2.5 text-start hover:bg-hover", !division ? "border-info bg-[#eef4ff]" : "border-line")}
          >
            <span className="grid size-9 grid-cols-2 gap-0.5 rounded p-1.5" aria-hidden>
              {divisions.slice(0, 4).map((d) => (
                <span key={d.id} className="rounded-sm" style={{ background: d.isGroup ? d.accentColor : d.primaryColor }} />
              ))}
            </span>
            <span className="flex-1">
              <span className="block font-semibold">{t("division.all")}</span>
              <span className="block text-xs text-muted">{t("division.allHint")}</span>
            </span>
            {!division && <Check className="size-4 text-info" />}
          </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            {divisions.map((d) => {
              const active = division?.id === d.id;
              return (
                <button
                  key={d.id}
                  onClick={() => pick(d.slug)}
                  className={cn("group relative flex flex-col overflow-hidden rounded border text-start hover:bg-hover", active ? "border-info" : "border-line")}
                  data-testid={`division-${d.slug}`}
                >
                  <span className="h-1.5" style={{ background: `linear-gradient(90deg, ${d.primaryColor} 0 60%, ${d.accentColor} 60%)` }} aria-hidden />
                  <span className="grid h-16 place-items-center bg-white px-3">
                    {d.logoKey && <img src={d.logoKey} alt="" className="max-h-12 max-w-full object-contain" />}
                  </span>
                  <span className="flex items-center gap-1 border-t border-line-soft px-3 py-1.5">
                    <span className="flex-1 truncate text-sm font-medium">{d.name}</span>
                    {active && <Check className="size-4 text-info" />}
                  </span>
                </button>
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
