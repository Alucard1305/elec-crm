import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ClientListRow, Paged } from "@shared/types";
import { api, qs } from "@/lib/api";
import { Input } from "@/components/ui/form";

/** Search box that picks one client by code or name. `value` is the client id as a string. */
export function ClientPicker({ id, value, initialLabel, onChange, disabled }: { id: string; value: string; initialLabel?: string; onChange: (id: string, row?: ClientListRow) => void; disabled?: boolean }) {
  const [text, setText] = useState(initialLabel ?? "");
  const [open, setOpen] = useState(false);
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const h = setTimeout(() => setDebounced(text.trim()), 200);
    return () => clearTimeout(h);
  }, [text]);
  const results = useQuery({
    queryKey: ["client-picker", debounced],
    queryFn: () => api<Paged<ClientListRow>>(`/clients${qs({ q: debounced, pageSize: 8, status: "active" })}`),
    enabled: open && debounced.length > 0,
  });
  return (
    <div className="relative">
      <Input
        id={id}
        data-testid={id}
        value={text}
        disabled={disabled}
        placeholder="Type client code or name…"
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          if (value) onChange("");
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        aria-invalid={!value && text ? true : undefined}
      />
      {open && debounced && (
        <ul role="listbox" className="absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-[var(--radius-card)] bg-card py-1 shadow-[var(--shadow-pop)]">
          {results.isLoading && <li className="px-3 py-1.5 text-muted">Searching…</li>}
          {results.data?.rows.length === 0 && <li className="px-3 py-1.5 text-muted">No client found</li>}
          {results.data?.rows.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                role="option"
                aria-selected={String(r.id) === value}
                className="block w-full px-3 py-1.5 text-start hover:bg-hover"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setText(`${r.code} · ${r.name}`);
                  setOpen(false);
                  onChange(String(r.id), r);
                }}
              >
                <span className="font-medium">{r.code}</span> · {r.name}
                <span className="block text-xs text-muted">{r.city ?? r.country}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
