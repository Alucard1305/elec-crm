import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Package, Plus, Trash2 } from "lucide-react";
import { formatMoney, formatPercent, formatQty, parseMoney, parseQty, tidyMoney } from "@shared/format";
import { lineTotal, marginBp } from "@shared/documents";
import { api, qs } from "@/lib/api";
import { Input, Textarea } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

/** One editable line: numbers are kept as typed text until saving. */
export interface EditLine {
  key: string;
  productId: number | null;
  code: string;
  description: string;
  unit: string;
  qty: string;
  price: string;
  discount: string;
  cost: string;
  stockQty?: number | null;
}

export interface ApiLine {
  productId: number | null;
  code: string | null;
  description: string;
  unit: string;
  qtyMilli: number;
  unitPrice: number;
  discountBp: number;
  unitCost: number;
  stockQty?: number | null;
}

let seq = 0;
const newKey = () => `l${++seq}`;

export function toEditLine(l: ApiLine): EditLine {
  return {
    key: newKey(),
    productId: l.productId,
    code: l.code ?? "",
    description: l.description,
    unit: l.unit,
    qty: formatQty(l.qtyMilli),
    price: formatMoney(l.unitPrice),
    discount: l.discountBp ? String(l.discountBp / 100) : "",
    cost: l.unitCost ? formatMoney(l.unitCost) : "",
    stockQty: l.stockQty,
  };
}

export const emptyLine = (): EditLine => ({ key: newKey(), productId: null, code: "", description: "", unit: "PCS", qty: "1", price: "", discount: "", cost: "" });

/** Percent text "12.5" → 1250 basis points. Null when not a number. */
export function parsePercent(v: string): number | null {
  const s = v.trim().replace(/%$/, "").replace(/,/g, ".");
  if (!s) return 0;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

/** Text lines → API lines. Throws a readable message on the first bad number. */
export function toApiLines(lines: EditLine[]): ApiLine[] {
  return lines
    .filter((l) => l.description.trim() || l.code.trim())
    .map((l, i) => {
      const n = i + 1;
      const qtyMilli = parseQty(l.qty || "0");
      if (qtyMilli === null) throw new Error(`Line ${n}: the quantity is not a number.`);
      const unitPrice = parseMoney(l.price || "0");
      if (unitPrice === null) throw new Error(`Line ${n}: the unit price is not an amount (e.g. 1,900.00).`);
      const discountBp = parsePercent(l.discount);
      if (discountBp === null) throw new Error(`Line ${n}: the discount must be a percentage (e.g. 10).`);
      const unitCost = parseMoney(l.cost || "0");
      if (unitCost === null || unitCost < 0) throw new Error(`Line ${n}: the cost is not an amount.`);
      if (!l.description.trim()) throw new Error(`Line ${n}: write a description.`);
      return { productId: l.productId, code: l.code.trim() || null, description: l.description.trim(), unit: l.unit.trim() || "PCS", qtyMilli, unitPrice, discountBp, unitCost };
    });
}

/** Safe live total of a line while typing (0 when a number is incomplete). */
export function liveTotal(l: EditLine): number {
  return lineTotal({ qtyMilli: parseQty(l.qty || "0") ?? 0, unitPrice: parseMoney(l.price || "0") ?? 0, discountBp: parsePercent(l.discount) ?? 0 });
}
export function liveCost(l: EditLine): number {
  return Math.round(((parseQty(l.qty || "0") ?? 0) * (parseMoney(l.cost || "0") ?? 0)) / 1000);
}

interface ProductHit {
  id: number;
  code: string;
  description: string;
  brand: string | null;
  unit: string;
  sellingPrice: number;
  costQar: number | null;
  stockQty: number;
}

/** Search-as-you-type over 2–3,000 products: code first, then words in the description. */
function ProductSearch({ onPick }: { onPick: (p: ProductHit) => void }) {
  const [text, setText] = useState("");
  const [debounced, setDebounced] = useState("");
  const [active, setActive] = useState(0);
  useEffect(() => {
    const h = setTimeout(() => setDebounced(text.trim()), 150);
    return () => clearTimeout(h);
  }, [text]);
  const results = useQuery({
    queryKey: ["product-search", debounced],
    queryFn: () => api<{ results: ProductHit[] }>(`/products/search${qs({ q: debounced })}`),
    enabled: debounced.length > 0,
  });
  const hits = results.data?.results ?? [];
  const pick = (p: ProductHit) => {
    onPick(p);
    setText("");
    setDebounced("");
    setActive(0);
  };
  return (
    <div className="relative w-full sm:max-w-md">
      <Package className="pointer-events-none absolute start-2 top-2 size-4 text-muted" />
      <Input
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (!hits.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, hits.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            pick(hits[active]!);
          }
        }}
        placeholder="Add a product: type code or name…"
        className="ps-8"
        autoComplete="off"
        data-testid="line-product-search"
        aria-label="Search products"
      />
      {debounced && (
        <ul role="listbox" className="absolute z-40 mt-1 max-h-80 w-full overflow-y-auto rounded-[var(--radius-card)] bg-card py-1 shadow-[var(--shadow-pop)] sm:w-[36rem]">
          {results.isLoading && <li className="px-3 py-1.5 text-muted">Searching…</li>}
          {!results.isLoading && hits.length === 0 && <li className="px-3 py-1.5 text-muted">No product found. Use “Free line” for items not in the list.</li>}
          {hits.map((p, i) => (
            <li key={p.id}>
              <button
                type="button"
                role="option"
                aria-selected={i === active}
                className={cn("flex w-full items-start gap-3 px-3 py-1.5 text-start hover:bg-hover", i === active && "bg-hover")}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(p)}
              >
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{p.code}</span> · {p.description}
                  <span className="block text-xs text-muted">
                    {[p.brand, p.unit].filter(Boolean).join(" · ")} · Stock {formatQty(p.stockQty)}
                  </span>
                </span>
                <span className="text-end text-sm whitespace-nowrap tabular-nums">
                  {formatMoney(p.sellingPrice)}
                  {p.costQar != null && p.costQar > 0 && <span className="block text-xs text-muted">cost {formatMoney(p.costQar)}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Line items grid (SPEC §3 line-item grid): product search, free lines, quantity, unit price,
 * discount %, internal cost and margin. `prices=false` for delivery notes (quantities only).
 */
export function LineGrid({ lines, onChange, prices, currency }: { lines: EditLine[]; onChange: (lines: EditLine[]) => void; prices: boolean; currency: string }) {
  const set = (key: string, patch: Partial<EditLine>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const move = (i: number, d: number) => {
    const next = [...lines];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x!);
    onChange(next);
  };
  const addProduct = (p: ProductHit) =>
    onChange([
      ...lines.filter((l) => l.description.trim() || l.code.trim()),
      {
        key: newKey(),
        productId: p.id,
        code: p.code,
        description: p.description,
        unit: p.unit,
        qty: "1",
        price: prices ? formatMoney(p.sellingPrice) : "",
        discount: "",
        cost: prices && p.costQar ? formatMoney(p.costQar) : "",
        stockQty: p.stockQty,
      },
    ]);
  const cell = "px-1.5 py-1 align-top";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <ProductSearch onPick={addProduct} />
        <Button type="button" onClick={() => onChange([...lines, emptyLine()])} data-testid="line-add-free">
          <Plus /> Free line
        </Button>
        {prices && currency !== "QAR" && <p className="text-xs text-warning">Product prices are in QAR. Check them for this {currency} document.</p>}
      </div>
      <div className="overflow-x-auto rounded border border-line">
        <table className="w-full min-w-[72rem] text-sm">
          <thead className="bg-canvas text-xs text-ink-2">
            <tr>
              <th className="w-8 px-1.5 py-1.5 text-start">#</th>
              <th className="w-28 px-1.5 py-1.5 text-start">Code</th>
              <th className="min-w-[16rem] px-1.5 py-1.5 text-start">Description</th>
              <th className="w-20 px-1.5 py-1.5 text-start">Unit</th>
              <th className="w-24 px-1.5 py-1.5 text-end">Qty</th>
              {prices && (
                <>
                  <th className="w-32 px-1.5 py-1.5 text-end">Unit {currency}</th>
                  <th className="w-20 px-1.5 py-1.5 text-end">Disc. %</th>
                  <th className="w-32 px-1.5 py-1.5 text-end">Total {currency}</th>
                  <th className="w-28 px-1.5 py-1.5 text-end" title="Internal only, never printed">
                    Unit cost
                  </th>
                  <th className="w-16 px-1.5 py-1.5 text-end">Margin</th>
                </>
              )}
              <th className="w-20" />
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 && (
              <tr>
                <td colSpan={prices ? 11 : 6} className="px-3 py-6 text-center text-muted">
                  No lines yet. Search a product above or add a free line.
                </td>
              </tr>
            )}
            {lines.map((l, i) => {
              const total = liveTotal(l);
              const m = marginBp(total, liveCost(l));
              const short = !prices && l.productId && l.stockQty != null && (parseQty(l.qty || "0") ?? 0) > l.stockQty;
              return (
                <tr key={l.key} className="border-t border-line-soft" data-testid={`line-${i}`}>
                  <td className={cn(cell, "pt-2.5 text-muted")}>{i + 1}</td>
                  <td className={cell}>
                    <Input value={l.code} onChange={(e) => set(l.key, { code: e.target.value })} aria-label={`Line ${i + 1} code`} />
                  </td>
                  <td className={cell}>
                    <Textarea
                      value={l.description}
                      onChange={(e) => set(l.key, { description: e.target.value })}
                      className="min-h-8 py-1"
                      rows={Math.min(6, Math.max(1, l.description.split("\n").length))}
                      aria-label={`Line ${i + 1} description`}
                      data-testid={`line-${i}-description`}
                    />
                    {short && <p className="text-xs text-warning">Only {formatQty(l.stockQty)} in stock.</p>}
                  </td>
                  <td className={cell}>
                    <Input value={l.unit} onChange={(e) => set(l.key, { unit: e.target.value.toUpperCase() })} aria-label={`Line ${i + 1} unit`} />
                  </td>
                  <td className={cell}>
                    <Input value={l.qty} inputMode="decimal" className="text-end" onChange={(e) => set(l.key, { qty: e.target.value })} aria-label={`Line ${i + 1} quantity`} data-testid={`line-${i}-qty`} />
                  </td>
                  {prices && (
                    <>
                      <td className={cell}>
                        <Input value={l.price} inputMode="decimal" className="text-end" placeholder="0.00" onChange={(e) => set(l.key, { price: e.target.value })} onBlur={(e) => set(l.key, { price: tidyMoney(e.target.value) })} aria-label={`Line ${i + 1} unit price`} data-testid={`line-${i}-price`} />
                      </td>
                      <td className={cell}>
                        <Input value={l.discount} inputMode="decimal" className="text-end" placeholder="0" onChange={(e) => set(l.key, { discount: e.target.value })} aria-label={`Line ${i + 1} discount`} />
                      </td>
                      <td className={cn(cell, "pt-2.5 text-end font-medium tabular-nums")}>{formatMoney(total)}</td>
                      <td className={cell}>
                        <Input value={l.cost} inputMode="decimal" className="bg-[#fffbea] text-end" placeholder="0.00" onChange={(e) => set(l.key, { cost: e.target.value })} onBlur={(e) => set(l.key, { cost: tidyMoney(e.target.value) })} aria-label={`Line ${i + 1} unit cost (internal)`} />
                      </td>
                      <td className={cn(cell, "pt-2.5 text-end text-xs tabular-nums", m !== null && m < 1000 ? "text-danger" : "text-muted")}>{m === null ? "—" : formatPercent(m)}</td>
                    </>
                  )}
                  <td className={cn(cell, "whitespace-nowrap")}>
                    <button type="button" className="rounded p-1 text-muted hover:bg-black/5 disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                      <ArrowUp className="size-4" />
                    </button>
                    <button type="button" className="rounded p-1 text-muted hover:bg-black/5 disabled:opacity-30" disabled={i === lines.length - 1} onClick={() => move(i, 1)} aria-label="Move down">
                      <ArrowDown className="size-4" />
                    </button>
                    <button type="button" className="rounded p-1 text-danger hover:bg-black/5" onClick={() => onChange(lines.filter((x) => x.key !== l.key))} aria-label={`Remove line ${i + 1}`}>
                      <Trash2 className="size-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
