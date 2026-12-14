import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ClientListRow, Paged } from "@shared/types";
import { api, qs } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Input } from "@/components/ui/form";

/** Search box that picks one client by code or name. `value` is the client id as a string. */
export function ClientPicker(props: {
  id: string;
  value: string;
  initialLabel?: string;
  onChange: (id: string, row?: ClientListRow) => void;
  disabled?: boolean;
  divisionId?: number;
  noun?: string;
  placeholder?: string;
}) {
  const { divisionId, noun = "client", placeholder = "Type client code or name…", ...rest } = props;
  return (
    <SearchPicker<ClientListRow>
      {...rest}
      endpoint="/clients"
      extra={{ status: "active", ...(divisionId ? { divisionId: String(divisionId) } : {}) }}
      noun={noun}
      placeholder={placeholder}
      sub={(r) => r.city ?? r.country}
    />
  );
}

export interface ProjectPickRow {
  id: number;
  code: string;
  description: string;
  clientName: string;
  divisionId: number;
  divisionName: string;
}

/** Search box that picks one open project by code, name or client. */
export function ProjectPicker(props: {
  id: string;
  value: string;
  initialLabel?: string;
  onChange: (id: string, row?: ProjectPickRow) => void;
  disabled?: boolean;
}) {
  const { division } = useSession(); // Dad #1134: only the selected company's projects
  return (
    <SearchPicker<ProjectPickRow & { name: string }>
      {...props}
      endpoint="/projects"
      extra={division ? { divisionId: String(division.id) } : undefined}
      noun="project"
      placeholder="Type project code, name or client…"
      label={(r) => `${r.code} - ${r.description}`}
      sub={(r) => `${r.clientName} · ${r.divisionName}`}
    />
  );
}

function SearchPicker<R extends { id: number; code: string; name?: string }>({
  id,
  value,
  initialLabel,
  onChange,
  disabled,
  endpoint,
  extra,
  noun,
  placeholder,
  label = (r) => `${r.code} · ${r.name}`,
  sub,
}: {
  id: string;
  value: string;
  initialLabel?: string;
  onChange: (id: string, row?: R) => void;
  disabled?: boolean;
  endpoint: string;
  extra?: Record<string, string>;
  noun: string;
  placeholder: string;
  label?: (r: R) => string;
  sub: (r: R) => string | null;
}) {
  const [text, setText] = useState(initialLabel ?? "");
  const [open, setOpen] = useState(false);
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const h = setTimeout(() => setDebounced(text.trim()), 200);
    return () => clearTimeout(h);
  }, [text]);
  const results = useQuery({
    queryKey: [`${noun}-picker`, debounced, extra],
    queryFn: () =>
      api<Paged<R>>(
        `${endpoint}${qs({ q: debounced, pageSize: 8, ...extra })}`,
      ),
    enabled: open && debounced.length > 0,
  });
  return (
    <div className="relative">
      <Input
        id={id}
        data-testid={id}
        value={text}
        disabled={disabled}
        placeholder={placeholder}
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
        <ul
          role="listbox"
          className="absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-[var(--radius-card)] bg-card py-1 shadow-[var(--shadow-pop)]"
        >
          {results.isLoading && (
            <li className="px-3 py-1.5 text-muted">Searching…</li>
          )}
          {results.data?.rows.length === 0 && (
            <li className="px-3 py-1.5 text-muted">No {noun} found</li>
          )}
          {results.data?.rows.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                role="option"
                aria-selected={String(r.id) === value}
                className="block w-full px-3 py-1.5 text-start hover:bg-hover"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setText(label(r));
                  setOpen(false);
                  onChange(String(r.id), r);
                }}
              >
                {label(r)}
                <span className="block text-xs text-muted">{sub(r)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
