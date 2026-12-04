import { useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatAppDateTime } from "@shared/format";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Bell, Menu, X } from "lucide-react";
import { useSession } from "@/lib/session";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { DivisionSwitcher } from "./division-switcher";
import { GlobalSearch } from "./global-search";
import { NavTabs, useVisibleModules } from "./nav-tabs";
import { PasswordDialog } from "./password-dialog";

function initials(name: string | null, email: string) {
  const src = name || email;
  return src
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]!.toUpperCase())
    .join("");
}

interface NotificationRow {
  id: number;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: number | null;
  at: number;
}

function NotificationsBell() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ["notifications-count"], queryFn: () => api<{ unread: number }>("/notifications/count"), refetchInterval: 60_000 });
  const list = useQuery({ queryKey: ["notifications"], queryFn: () => api<{ rows: NotificationRow[] }>("/notifications"), enabled: open });
  const unread = data?.unread ?? 0;
  const markRead = async (id?: number) => {
    await api("/notifications/read", { method: "POST", json: id ? { id } : {} });
    await qc.invalidateQueries({ queryKey: ["notifications-count"] });
    await qc.invalidateQueries({ queryKey: ["notifications"] });
  };
  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger className="relative grid size-9 place-items-center rounded text-ink-2 hover:bg-black/5" aria-label={`${t("notifications.title")} (${unread})`} data-testid="notifications">
        <Bell className="size-5" />
        {unread > 0 && <span className="absolute end-1 top-1 grid min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">{unread}</span>}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 w-80 max-w-[calc(100vw-1rem)] rounded-[var(--radius-card)] bg-card py-2 shadow-[var(--shadow-pop)]">
          <div className="flex items-center px-3 pb-2">
            <p className="flex-1 font-semibold">{t("notifications.title")}</p>
            {unread > 0 && (
              <button className="text-xs text-info hover:underline" onClick={() => void markRead()}>
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {!list.data?.rows.length ? (
              <p className="px-3 pb-2 text-muted">{list.isLoading ? t("app.loading") : t("notifications.empty")}</p>
            ) : (
              list.data.rows.map((n) => (
                <DropdownMenu.Item
                  key={n.id}
                  onSelect={() => {
                    if (!n.readAt) void markRead(n.id);
                    if (n.link) navigate(n.link);
                  }}
                  className={cn("block cursor-pointer border-s-4 px-3 py-2 outline-none data-[highlighted]:bg-hover", n.readAt ? "border-transparent" : "border-info")}
                >
                  <p className={cn("text-sm", !n.readAt && "font-semibold")}>{n.title}</p>
                  {n.body && <p className="line-clamp-2 text-xs text-muted">{n.body}</p>}
                  <p className="text-[11px] text-muted">{formatAppDateTime(n.at)}</p>
                </DropdownMenu.Item>
              ))
            )}
          </div>
          <DropdownMenu.Item onSelect={() => navigate("/approvals")} className="mt-1 block cursor-pointer border-t border-line-soft px-3 pt-2 text-center text-sm text-info outline-none data-[highlighted]:underline">
            Pending approvals
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function UserMenu() {
  const { user } = useSession();
  const navigate = useNavigate();
  const [pwOpen, setPwOpen] = useState(false);
  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
    window.location.href = "/";
  };
  return (
    <>
    <PasswordDialog open={pwOpen || user.mustChangePassword} forced={user.mustChangePassword} onOpenChange={setPwOpen} />
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="grid size-9 place-items-center rounded-full bg-[var(--div-primary)] text-xs font-semibold text-[var(--div-on-primary)]" aria-label={user.email}>
        {initials(user.name, user.email)}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 w-64 rounded-[var(--radius-card)] bg-card py-2 shadow-[var(--shadow-pop)]">
          <div className="px-3 pb-2">
            <p className="text-xs text-muted">{t("user.signedInAs")}</p>
            <p className="truncate font-semibold">{user.name}</p>
            <p className="truncate text-xs text-muted">{user.email}</p>
            {user.isSuperAdmin && <p className="mt-1 text-xs font-medium text-success">{t("user.superAdmin")}</p>}
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-line" />
          <DropdownMenu.Item onSelect={() => setPwOpen(true)} className="block cursor-pointer px-3 py-1.5 outline-none data-[highlighted]:bg-hover" data-testid="menu-password">
            {user.hasPassword ? t("user.changePassword") : t("user.setPassword")}
          </DropdownMenu.Item>
          {user.isSuperAdmin && (
            <DropdownMenu.Item onSelect={() => navigate("/admin/users")} className="block cursor-pointer px-3 py-1.5 outline-none data-[highlighted]:bg-hover" data-testid="menu-user-access">
              User access
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Item onSelect={logout} className="block cursor-pointer px-3 py-1.5 outline-none data-[highlighted]:bg-hover" data-testid="menu-logout">
            {t("user.signOut")}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
    </>
  );
}

/** Phone navigation: a drawer listing every tab the user may see. */
function MobileNav() {
  const [open, setOpen] = useState(false);
  const modules = useVisibleModules();
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger className="grid size-9 place-items-center rounded hover:bg-black/5 md:hidden" aria-label={t("nav.menu")} data-testid="mobile-menu">
        <Menu className="size-5" />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/50" />
        <Dialog.Content aria-describedby={undefined} className="fixed inset-y-0 start-0 z-50 flex w-72 max-w-[85vw] flex-col bg-card shadow-[var(--shadow-pop)]">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <Dialog.Title className="font-semibold">{t("nav.menu")}</Dialog.Title>
            <Dialog.Close className="rounded p-1 hover:bg-black/5" aria-label="Close">
              <X className="size-5" />
            </Dialog.Close>
          </div>
          <nav className="flex-1 overflow-y-auto py-2" aria-label="Main">
            {modules.map((m) => (
              <NavLink
                key={m.key}
                to={m.path}
                end={m.path === "/"}
                onClick={() => setOpen(false)}
                className={({ isActive }) => cn("block border-s-4 px-4 py-2.5", isActive ? "border-[var(--div-primary)] bg-hover font-semibold" : "border-transparent")}
              >
                {m.label}
              </NavLink>
            ))}
          </nav>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function AppShell() {
  const { division, divisions } = useSession();
  const group = divisions.find((d) => d.isGroup);
  const rawLogo = (division ?? group)?.logoKey;
  // Header version of the group logo: bigger, without the "Grade A" line (documents keep the full logo).
  const logo = rawLogo === "/brand/logo-elec-qatar.png" ? "/brand/logo-elec-qatar-header.png" : rawLogo;
  const { pathname } = useLocation();
  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded focus:bg-card focus:px-3 focus:py-2">
        Skip to content
      </a>
      <header className="sticky top-0 z-30">
        {/* Division band: the accent colors of the selected division. */}
        <div className="h-1 bg-[linear-gradient(90deg,var(--div-primary)_0_70%,var(--div-accent)_70%)]" aria-hidden />
        <div className="border-b border-line bg-card">
          <div className="mx-auto flex h-16 max-w-[110rem] items-center gap-2 px-2 sm:gap-3 sm:px-4">
            <MobileNav />
            <NavLink to="/" className="hidden h-14 shrink-0 items-center sm:flex" aria-label={t("app.name")}>
              {logo && <img src={logo} alt="" className="h-12 w-auto max-w-48 object-contain" />}
            </NavLink>
            <DivisionSwitcher />
            <GlobalSearch className="mx-auto hidden w-full max-w-xl md:block" />
            <div className="ms-auto flex items-center gap-1 md:ms-0">
              <NotificationsBell />
              <UserMenu />
            </div>
          </div>
          <div className="px-2 pb-2 md:hidden">
            <GlobalSearch />
          </div>
        </div>
        <div className="hidden md:block">
          <NavTabs />
        </div>
      </header>
      <main id="main" key={pathname} className="mx-auto max-w-[110rem] p-3 sm:p-4">
        <Outlet />
      </main>
    </div>
  );
}
