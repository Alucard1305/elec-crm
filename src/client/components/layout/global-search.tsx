import { useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Building2, Factory, FolderKanban, Package, Search } from "lucide-react";
import type { SearchResult } from "@shared/types";
import { api, qs } from "@/lib/api";
import { useSession } from "@/lib/session";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

const ICONS = { client: Building2, project: FolderKanban, product: Package, supplier: Factory, document: Search };

/** Global search box (SPEC §3): clients, projects, products and suppliers. Keyboard: ↑ ↓ Enter Esc, "/" to focus. */
export function GlobalSearch({ className }: { className?: string }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const listId = useId();
  const q = useDebounced(text.trim(), 200);
  const { division } = useSession();
  const { data, isFetching } = useQuery({
    queryKey: ["search", q, division?.id],
    queryFn: () => api<{ results: SearchResult[] }>(`/search${qs({ q, divisionId: division?.id })}`),
    enabled: q.length >= 2,
    staleTime: 30_000,
  });
  const results = q.length >= 2 ? (data?.results ?? []) : [];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.key === "/" && !/input|textarea|select/i.test(target.tagName)) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (r: SearchResult) => {
    navigate(r.href);
    setOpen(false);
    setText("");
    inputRef.current?.blur();
  };

  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-expanded={open && text.length > 0}
        aria-controls={listId}
        aria-label={t("search.placeholder")}
        placeholder={t("search.placeholder")}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, results.length - 1));
          else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
          else if (e.key === "Enter" && results[active]) go(results[active]);
          else if (e.key === "Escape") {
            setOpen(false);
            inputRef.current?.blur();
          }
        }}
        className="h-9 w-full rounded border border-line bg-white ps-8 pe-3 text-sm placeholder:text-muted focus:border-info focus:outline-none focus:ring-1 focus:ring-info"
        data-testid="global-search"
      />
      {open && text.trim().length > 0 && (
        <ul id={listId} role="listbox" className="absolute inset-x-0 top-full z-50 mt-1 max-h-96 overflow-y-auto rounded-[var(--radius-card)] bg-card py-1 shadow-[var(--shadow-pop)]">
          {text.trim().length < 2 ? (
            <li className="px-3 py-2 text-muted">{t("search.minChars")}</li>
          ) : results.length === 0 ? (
            <li className="px-3 py-2 text-muted">{isFetching ? t("app.loading") : t("search.noResults", { q: text.trim() })}</li>
          ) : (
            results.map((r, i) => {
              const Icon = ICONS[r.kind];
              return (
                <li
                  key={`${r.kind}-${r.id}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => go(r)}
                  onMouseEnter={() => setActive(i)}
                  className={cn("flex cursor-pointer items-center gap-3 px-3 py-2", i === active && "bg-hover")}
                >
                  <span className="grid size-7 place-items-center rounded bg-[var(--div-primary)] text-[var(--div-on-primary)]">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{r.title}</span>
                    <span className="block truncate text-xs text-muted">{r.subtitle}</span>
                  </span>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
