import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown } from "lucide-react";
import { MODULES, type ModuleDef } from "@shared/modules";
import { permissionFor, useSession } from "@/lib/session";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";

// Urban Capital only rents: no client POs (Dad #940) and no AMC (#942); tenants and landlords (#850, #915/#934).
const UC_HIDDEN = ["client_pos", "amc"];
const UC_LABELS: Record<string, string> = { clients: "Tenants", projects: "Landlords" };

export function useVisibleModules(): ModuleDef[] {
  const { user, division } = useSession();
  const uc = division?.slug === "urban-capital";
  return useMemo(
    () =>
      MODULES.filter(
        (m) =>
          permissionFor(user, division, m.key) !== "none" &&
          (m.key !== "rentals" || (uc && user?.isSuperAdmin)) && // Rentals: Super Admins only (Dad #938)
          !(uc && UC_HIDDEN.includes(m.key)),
      ).map((m) => (uc && UC_LABELS[m.key] ? { ...m, label: UC_LABELS[m.key]! } : m)),
    [user, division, uc],
  );
}

function isActive(path: string, pathname: string) {
  return path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(path + "/");
}

/** Navigation tabs with a "More" menu for whatever does not fit the width (SPEC §3). Desktop/tablet only. */
export function NavTabs() {
  const modules = useVisibleModules();
  const { pathname } = useLocation();
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(modules.length);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;
    const compute = () => {
      const widths = Array.from(measure.children).map((c) => (c as HTMLElement).offsetWidth);
      const moreWidth = 90;
      const available = container.clientWidth;
      let used = 0;
      let n = 0;
      for (let i = 0; i < widths.length; i++) {
        const w = widths[i]!;
        const needMore = i < widths.length - 1;
        if (used + w + (needMore ? moreWidth : 0) > available) break;
        used += w;
        n++;
      }
      setFit(n === widths.length ? n : Math.max(1, n));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(container);
    return () => ro.disconnect();
  }, [modules]);

  // Keep the active tab visible: if it is in the overflow, swap it into the last visible slot.
  let visible = modules.slice(0, fit);
  let overflow = modules.slice(fit);
  const activeOverflow = overflow.find((m) => isActive(m.path, pathname));
  if (activeOverflow && visible.length) {
    const last = visible[visible.length - 1]!;
    visible = [...visible.slice(0, -1), activeOverflow];
    overflow = [last, ...overflow.filter((m) => m !== activeOverflow)];
  }

  const tabClass = (active: boolean) =>
    cn(
      "relative flex h-10 items-center px-3 text-sm whitespace-nowrap hover:bg-white/10 hover:text-white",
      active ? "font-semibold text-white after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:bg-[var(--div-accent)]" : "text-[#d3d6dc]",
    );

  return (
    <nav aria-label="Main" className="relative overflow-hidden border-b border-[#2f333b] bg-[#43474f]">
      <div ref={measureRef} aria-hidden className="pointer-events-none invisible absolute flex">
        {modules.map((m) => (
          <span key={m.key} className="px-3 text-sm font-semibold whitespace-nowrap">
            {m.label}
          </span>
        ))}
      </div>
      <div ref={containerRef} className="mx-auto flex max-w-[110rem] items-stretch px-2">
        {visible.map((m) => (
          <NavLink key={m.key} to={m.path} end={m.path === "/"} className={({ isActive: a }) => tabClass(a)} data-testid={`tab-${m.key}`}>
            {m.label}
          </NavLink>
        ))}
        {overflow.length > 0 && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger className={cn(tabClass(false), "gap-1")}>
              {t("nav.more")} <ChevronDown className="size-4" aria-hidden />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={2} className="z-50 min-w-48 rounded-[var(--radius-card)] bg-card py-1 shadow-[var(--shadow-pop)]">
                {overflow.map((m) => (
                  <DropdownMenu.Item key={m.key} asChild>
                    <NavLink to={m.path} className="block px-3 py-1.5 outline-none data-[highlighted]:bg-hover">
                      {m.label}
                    </NavLink>
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}
      </div>
    </nav>
  );
}
