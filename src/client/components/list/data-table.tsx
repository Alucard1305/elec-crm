import { useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type SortingState, type VisibilityState } from "@tanstack/react-table";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Columns3, Download, Search } from "lucide-react";
import type { Paged } from "@shared/types";
import { formatNumber } from "@shared/format";
import { api, qs } from "@/lib/api";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/form";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";

export interface SavedView {
  key: string;
  label: string;
  /** Extra query parameters this view sends to the API. */
  params: Record<string, string | number>;
  /** Column headers this view renames, by column id (Dad #1651: Cost EUR in the EUR view). */
  headers?: Record<string, string>;
}

export type ListColumn<T> = ColumnDef<T> & {
  /** Plain-text value for export and the phone card layout. */
  exportValue?: (row: T) => string | number | null;
  /** Right-align numbers. */
  numeric?: boolean;
  /** Footer cell (totals row). */
  total?: (rows: T[]) => ReactNode;
};

/**
 * Dense list view (SPEC §3): saved views, inline search, sorting, column chooser, status pills,
 * totals row, export, server-side pagination (50 rows default). On phones rows become cards.
 */
export function DataTable<T extends { id: number }>({
  title,
  icon,
  endpoint,
  queryKey,
  columns: baseColumns,
  views,
  extraParams,
  rowHref,
  actions,
  initialSort,
  mobileTitle,
  mobileSubtitle,
  bulkActions,
  searchClassName = "sm:w-64",
}: {
  title: string;
  icon: ReactNode;
  endpoint: string;
  queryKey: string;
  columns: ListColumn<T>[];
  views?: SavedView[];
  extraParams?: Record<string, string | number | undefined>;
  rowHref?: (row: T) => string;
  actions?: ReactNode;
  initialSort?: SortingState;
  mobileTitle: (row: T) => ReactNode;
  mobileSubtitle?: (row: T) => ReactNode;
  /** Extra buttons shown when rows are ticked (Dad #951). Every list can tick rows to omit them (Dad #986). */
  bulkActions?: (selected: T[], clear: () => void) => ReactNode;
  /** Width of the search box from sm up (Dad #1591: Products stretches it to the Supplier column). */
  searchClassName?: string;
}) {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [sorting, setSorting] = useState<SortingState>(initialSort ?? []);
  const [visibility, setVisibility] = useState<VisibilityState>({});
  const [viewKey, setViewKey] = useState(views?.[0]?.key ?? "");
  const view = views?.find((v) => v.key === viewKey);
  const columns = useMemo(
    () => (view?.headers ? baseColumns.map((c) => ({ ...c, header: view.headers![c.id ?? (c as { accessorKey?: string }).accessorKey ?? ""] ?? c.header })) as ListColumn<T>[] : baseColumns),
    [baseColumns, view],
  );
  const pageSize = 50;

  const params = {
    page,
    pageSize,
    q: search.trim() || undefined,
    sort: sorting[0]?.id,
    dir: sorting[0] ? (sorting[0].desc ? "desc" : "asc") : undefined,
    ...view?.params,
    ...extraParams,
  };
  const query = useQuery({
    queryKey: [queryKey, params],
    queryFn: () => api<Paged<T>>(`${endpoint}${qs(params)}`),
    placeholderData: keepPreviousData,
  });
  // Omit (FileMaker's Cmd+T, Dad #986): ticked rows leave the screen until "Show all". Nothing is deleted.
  const [omitted, setOmitted] = useState<Set<number>>(new Set());
  const rows = useMemo(() => (query.data?.rows ?? []).filter((r) => !omitted.has(r.id)), [query.data, omitted]);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  // Only rows on the current page count, so a new page, view or search never acts on hidden rows.
  const selected = rows.filter((r) => ticked.has(r.id));
  const clearTicked = () => setTicked(new Set());
  const toggle = (id: number) =>
    setTicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const total = query.data?.total ?? 0;

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting, columnVisibility: visibility },
    onSortingChange: (s) => {
      setSorting(s);
      setPage(1);
    },
    onColumnVisibilityChange: setVisibility,
    manualSorting: true,
    manualPagination: true,
    getCoreRowModel: getCoreRowModel(),
  });

  const hasTotals = columns.some((c) => c.total);
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  const exportCsv = () => {
    const visibleCols = table.getVisibleLeafColumns().map((c) => columns.find((cc) => (cc.id ?? (cc as { accessorKey?: string }).accessorKey) === c.id)!);
    const header = visibleCols.map((c) => JSON.stringify(typeof c.header === "string" ? c.header : (c.id ?? "")));
    const lines = rows.map((r) =>
      visibleCols
        .map((c) => {
          const v = c.exportValue ? c.exportValue(r) : (r as Record<string, unknown>)[(c as { accessorKey?: string }).accessorKey ?? ""];
          return JSON.stringify(v ?? "");
        })
        .join(","),
    );
    const blob = new Blob(["﻿" + [header.join(","), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${title.toLowerCase().replace(/\s+/g, "-")}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <Card className="overflow-hidden">
      {/* List header: object icon, title + saved views, actions */}
      <div className="flex flex-wrap items-center gap-3 px-4 pt-3 pb-3">
        <span className="grid size-9 shrink-0 place-items-center rounded bg-[var(--div-primary)] text-[var(--div-on-primary)] [&_svg]:size-5">{icon}</span>
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted">{title}</p>
          {views && views.length > 1 ? (
            <Select
              aria-label="List view"
              value={viewKey}
              onChange={(e) => {
                setViewKey(e.target.value);
                setPage(1);
              }}
              className="-ms-2 h-7 w-auto border-transparent bg-transparent ps-2 text-lg font-semibold hover:border-line"
            >
              {views.map((v) => (
                <option key={v.key} value={v.key}>
                  {v.label}
                </option>
              ))}
            </Select>
          ) : (
            <h1 className="text-lg font-semibold">{view?.label ?? title}</h1>
          )}
        </div>
        {actions}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-y border-line-soft bg-[#fafaf9] px-4 py-2">
        <p className="w-full text-xs text-muted sm:w-auto" aria-live="polite">
          {t("list.showing", { from: formatNumber(from), to: formatNumber(to), total: formatNumber(total) })}
          {omitted.size > 0 && ` · ${formatNumber(omitted.size)} omitted`}
          {query.isFetching && !query.isLoading ? " · …" : ""}
        </p>
        {omitted.size > 0 && (
          <Button variant="neutral" onClick={() => setOmitted(new Set())} data-testid="show-omitted">
            Show all
          </Button>
        )}
        <div className={`relative ms-auto min-w-0 flex-1 basis-40 sm:flex-none ${searchClassName}`}>
          <Search className="pointer-events-none absolute start-2 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={t("list.search")}
            aria-label={t("list.search")}
            className="h-8 w-full rounded border border-line bg-white ps-8 pe-2 text-sm focus:border-info focus:ring-1 focus:ring-info focus:outline-none"
          />
        </div>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button size="icon" aria-label={t("list.columns")} className="hidden md:inline-flex">
              <Columns3 />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-48 rounded-[var(--radius-card)] bg-card py-1 shadow-[var(--shadow-pop)]">
              <DropdownMenu.Label className="px-3 py-1 text-xs text-muted">{t("list.columns")}</DropdownMenu.Label>
              {table.getAllLeafColumns().map((c) => (
                <DropdownMenu.CheckboxItem
                  key={c.id}
                  checked={c.getIsVisible()}
                  onCheckedChange={(v) => c.toggleVisibility(!!v)}
                  onSelect={(e) => e.preventDefault()}
                  className="flex cursor-pointer items-center gap-2 px-3 py-1.5 outline-none data-[highlighted]:bg-hover"
                >
                  <span className={cn("grid size-4 place-items-center rounded border", c.getIsVisible() ? "border-info bg-info text-white" : "border-line")} aria-hidden>
                    {c.getIsVisible() ? "✓" : ""}
                  </span>
                  {typeof c.columnDef.header === "string" ? c.columnDef.header : c.id}
                </DropdownMenu.CheckboxItem>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <Button size="icon" aria-label={t("list.export")} title={t("list.export")} onClick={exportCsv} disabled={!rows.length}>
          <Download />
        </Button>
        {selected.length > 0 && (
          <div className="flex w-full flex-wrap items-center gap-2 rounded border border-info/30 bg-[#d8e6fe] px-2 py-1 text-sm" data-testid="bulk-bar">
            <span className="font-medium">{selected.length} selected</span>
            {bulkActions?.(selected, clearTicked)}
            <Button
              variant="neutral"
              onClick={() => {
                setOmitted((o) => new Set([...o, ...selected.map((r) => r.id)]));
                clearTicked();
              }}
              title="Hide these rows from the list (nothing is deleted)"
              data-testid="omit-rows"
            >
              Omit
            </Button>
            <Button variant="neutral" onClick={clearTicked}>
              Clear
            </Button>
          </div>
        )}
      </div>

      {query.isLoading ? (
        <Spinner label={t("list.loading")} />
      ) : query.isError ? (
        <ErrorState message={t("list.error")} onRetry={() => query.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("list.empty")} />
      ) : (
        <>
          {/* Desktop / tablet: dense table */}
          {/* Rows scroll inside a screen-high box so the column headers stay fixed on top (Dad #760). */}
          <div className="hidden max-h-[calc(100dvh-19rem)] overflow-auto md:block">
            <table className="w-full border-collapse text-xs [&_td]:h-6">
              <thead className="sticky top-0 z-10 shadow-[0_1px_0_var(--color-line)]">
                {table.getHeaderGroups().map((hg) => (
                  <tr key={hg.id} className="border-b border-line bg-[#fafaf9]">
                    <th scope="col" className="h-7 w-8 ps-3">
                      <input
                        type="checkbox"
                        aria-label="Select all rows on this page"
                        checked={rows.length > 0 && selected.length === rows.length}
                        onChange={(e) => setTicked(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())}
                      />
                    </th>
                    {hg.headers.map((h) => {
                      const col = h.column.columnDef as ListColumn<T>;
                      const sorted = h.column.getIsSorted();
                      return (
                        <th
                          key={h.id}
                          scope="col"
                          aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                          className={cn("h-7 px-3 text-xs font-semibold text-ink-2", col.numeric ? "text-end" : "text-start")}
                        >
                          {h.column.getCanSort() ? (
                            <button className={cn("inline-flex items-center gap-1 hover:text-ink", col.numeric && "flex-row-reverse")} onClick={h.column.getToggleSortingHandler()}>
                              {flexRender(h.column.columnDef.header, h.getContext())}
                              {sorted === "asc" ? <ArrowUp className="size-3" /> : sorted === "desc" ? <ArrowDown className="size-3" /> : null}
                            </button>
                          ) : (
                            flexRender(h.column.columnDef.header, h.getContext())
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody>
                {table.getRowModel().rows.map((r) => (
                  <tr
                    key={r.id}
                    className={cn("border-b border-line-soft hover:bg-hover", rowHref && "cursor-pointer")}
                    onClick={(e) => {
                      if (rowHref && !(e.target as HTMLElement).closest("a,button,select,input")) navigate(rowHref(r.original));
                    }}
                  >
                    <td className="h-7 w-8 ps-3">
                      <input type="checkbox" aria-label={`Select row ${r.index + 1}`} checked={ticked.has(r.original.id)} onChange={() => toggle(r.original.id)} />
                    </td>
                    {r.getVisibleCells().map((c) => (
                      <td key={c.id} className={cn("h-7 px-3", (c.column.columnDef as ListColumn<T>).numeric && "num")}>
                        {flexRender(c.column.columnDef.cell, c.getContext())}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {hasTotals && (
                <tfoot>
                  <tr className="bg-[#fafaf9] font-semibold">
                    <td />
                    {table.getVisibleLeafColumns().map((c, i) => {
                      const col = c.columnDef as ListColumn<T>;
                      return (
                        <td key={c.id} className={cn("h-7 px-3", col.numeric && "num")}>
                          {col.total ? col.total(selected.length ? selected : rows) : i === 0 ? (selected.length ? `${t("list.total")} (${selected.length})` : t("list.total")) : null}
                        </td>
                      );
                    })}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          {/* Phone: cards */}
          <ul className="divide-y divide-line-soft md:hidden">
            {rows.map((row) => (
              <li key={row.id}>
                <button className="w-full px-4 py-3 text-start hover:bg-hover" onClick={() => rowHref && navigate(rowHref(row))}>
                  <p className="font-semibold text-info">{mobileTitle(row)}</p>
                  {mobileSubtitle && <div className="mt-0.5 text-sm text-ink-2">{mobileSubtitle(row)}</div>}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {total > pageSize && (
        <div className="flex items-center justify-end gap-2 border-t border-line-soft px-4 py-2">
          <Button size="icon" aria-label={t("list.prev")} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            <ChevronLeft className="rtl:rotate-180" />
          </Button>
          <span className="text-xs text-muted">
            {page} / {Math.ceil(total / pageSize)}
          </span>
          <Button size="icon" aria-label={t("list.next")} disabled={to >= total} onClick={() => setPage((p) => p + 1)}>
            <ChevronRight className="rtl:rotate-180" />
          </Button>
        </div>
      )}
    </Card>
  );
}
