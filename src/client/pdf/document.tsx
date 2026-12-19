/**
 * A4 document PDFs (SPEC §8), drawn in the browser with @react-pdf/renderer.
 * Modelled on the current documents (docs/assets): framed title box, info block, recipient box,
 * full-height lines table, totals box, stamp only when approved, DRAFT watermark otherwise,
 * division activity line and footer band.
 */
import { Document, Font, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { formatDocDate, formatMoney, formatPercent, formatQty } from "@shared/format";

export interface PdfLine {
  code: string | null;
  description: string;
  unit: string;
  qtyMilli: number;
  unitPrice: number;
  discountBp: number;
  lineTotal: number;
}

export interface PdfDivision {
  slug?: string;
  name: string;
  legalName: string;
  tagline: string | null;
  activityLine: string | null;
  address: string | null;
  poBox: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  crNumber: string | null;
  logoUrl: string | null;
  stampUrl: string | null;
  certUrl: string | null;
  primaryColor: string;
  accentColor: string;
}

export interface PdfData {
  kind:
    | "estimate"
    | "client_po"
    | "invoice"
    | "delivery_note"
    | "rfq"
    | "supplier_po";
  title: string;
  number: string | null;
  revision: number;
  approved: boolean;
  docDate: string;
  infoRows: [string, string][];
  client: { code: string; name: string; address: string | null; poBox: string | null; city: string | null; country: string | null };
  attention: string | null;
  /** "279-71 - Pressure Switch Feed Line", in the recipient box (Dad #733). */
  project: string | null;
  currency: string;
  prices: boolean;
  lines: PdfLine[];
  totals: { label: string; value: number; strong?: boolean }[];
  /** System lines: VAT note, RFQ request. */
  notes: string[];
  /** The document's own notes, printed under "Notes:" (#623). */
  remarks: string | null;
  bottomNote: string | null;
  banks: { bankName: string; accountName: string; accountNumber: string | null; iban: string | null; swift: string | null; currency: string }[];
  signatureBoxes: boolean;
  division: PdfDivision;
}

// Words are not hyphenated ("WA-TER"); a very long run without spaces breaks anywhere so it cannot run out of its column (#739).
Font.registerHyphenationCallback((word) => (word.length > 24 ? Array.from(word) : [word]));

const INK = "#1a1a1a";
const LINE = "#555555";

const s = StyleSheet.create({
  // paddingBottom: content runs down to just above the footer band; PageBreakRule sits at the same height (Dad #766).
  page: { paddingTop: 28, paddingHorizontal: 30, paddingBottom: 66, fontSize: 9.5, fontFamily: "Helvetica", color: INK },
  row: { flexDirection: "row" },
  titleBox: {
    borderWidth: 1,
    borderColor: LINE,
    borderRadius: 6,
    backgroundColor: "#f1f1f1",
    paddingVertical: 6,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "baseline",
  },
  title: { fontSize: 14, fontFamily: "Helvetica-Bold" },
  info: { borderWidth: 0.75, borderColor: LINE, width: 250 },
  infoRow: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: LINE, minHeight: 13 },
  infoLabel: { width: 56, paddingHorizontal: 3, paddingVertical: 2, fontFamily: "Helvetica-Bold", fontSize: 8.5 },
  infoValue: { flex: 1, paddingHorizontal: 3, paddingVertical: 2, fontSize: 8.5 },
  recipient: { borderWidth: 0.75, borderColor: LINE, borderRadius: 6, backgroundColor: "#f6f6f6", padding: 8, width: 230, minHeight: 92 },
  th: { fontSize: 8.5, paddingVertical: 4, paddingHorizontal: 3, fontFamily: "Helvetica-Bold" }, // column headings in bold (Dad #1360)
  td: { paddingVertical: 3, paddingHorizontal: 3, fontSize: 9 },
  num: { textAlign: "right" },
  totalsBox: { borderWidth: 0.75, borderColor: LINE, borderRadius: 6, backgroundColor: "#f6f6f6", paddingVertical: 4, paddingHorizontal: 10, width: 150 }, // shorter box, half the gap between label and amount (Dad #1086)
  watermark: {
    position: "absolute",
    top: 330,
    left: 40,
    fontSize: 62,
    color: "#d0021b",
    opacity: 0.13,
    fontFamily: "Helvetica-Bold",
    transform: "rotate(-35deg)",
  },
  footer: { position: "absolute", left: 30, right: 30, bottom: 20 },
  /** "This document is electronically signed…", "VAT IS NOT…", "Note: RETURN SIGNED…": one font, capitals (#619). */
  statement: { fontSize: 8.5, marginBottom: 3 },
});

/** RFQ body text at 10.5 pt (Dad #1244 asked bigger, #1261 found double too big, #1277 a little bigger than 9.5). Other documents keep their sizes. */
const textScale = (d: PdfData) => (d.kind === "rfq" ? 2 : 1);
const sized = (k: number, n: number) => (k > 1 ? 10.5 : n);

/** Column widths (points) of the lines table; description takes the rest. */
function columns(prices: boolean, k = 1) {
  // At 10.5 pt (estimates, Dad #1356) code and amounts get wider so 12,999,999.00 stays on one line.
  return prices
    ? [
        { key: "ref", label: "Ref", w: 24, align: "center" as const },
        { key: "code", label: "Code", w: k > 1 ? 72 : 62 },
        { key: "desc", label: "Description", w: 0 },
        { key: "unit", label: "Unit", w: 34, align: "center" as const },
        { key: "qty", label: "Qty", w: 36, align: "right" as const },
        { key: "price", label: "Unit", w: k > 1 ? 78 : 66, align: "right" as const },
        { key: "total", label: "Total", w: k > 1 ? 86 : 74, align: "right" as const },
      ]
    : [
        { key: "ref", label: "Ref", w: k > 1 ? 28 : 24, align: "center" as const },
        { key: "code", label: "Code", w: k > 1 ? 86 : 80 },
        { key: "desc", label: "Description", w: 0 },
        { key: "unit", label: "Unit", w: k > 1 ? 54 : 50, align: "center" as const },
        { key: "qty", label: "Qty", w: 60, align: k > 1 ? ("center" as const) : ("right" as const) }, // RFQ: centred (Dad #1374)
      ];
}

function Header({ d }: { d: PdfData }) {
  const k = textScale(d);
  const f = (n: number) => ({ fontSize: sized(k, n) });
  return (
    <View style={[s.row, { justifyContent: "space-between", alignItems: "flex-start" }]}>
      {/* Title and info block move down together (#647); title box a bit shorter and close to the info block (#694). */}
      <View style={{ paddingTop: 30, width: 250 }}>
        {/* At least 205 wide, wider when a long title needs it ("Request for Quotation", Dad #1244). */}
        <View style={[s.titleBox, { minWidth: 205, alignSelf: "flex-start", height: 30, justifyContent: "space-between" }]}>
          <Text style={s.title}>{d.title}</Text>
          <Text style={[s.title, { marginLeft: 10 }]}>#{"\u00A0\u00A0"}{d.number ?? "DRAFT"}</Text>
        </View>
        {/* Info block top in line with the recipient box (30 + 30 + 12 = 58 + 14) (#694). */}
        <View style={[s.info, { marginTop: 12, width: 250 }]}>
          <View style={s.infoRow}>
            <Text style={[s.infoLabel, f(8.5), k > 1 ? { width: 64 } : {}]}>Date</Text>
            <Text style={[s.infoValue, f(8.5)]}>{formatDocDate(d.docDate)}</Text>
            <Text style={{ width: k > 1 ? 56 : 50, paddingVertical: 2, fontSize: sized(k, 8.5) }}>REV. {d.revision}</Text>
          </View>
          {d.infoRows.map(([label, v], i) => (
            // The box's own border closes the last row: no double line under it (#600). Estimates: Object has room for two more lines (Dad #1356).
            <View key={label} style={[s.infoRow, i === d.infoRows.length - 1 ? { borderBottomWidth: 0 } : {}, d.kind === "estimate" && label === "Object" ? { minHeight: 39 } : {}]}>
              <Text style={[s.infoLabel, f(8.5), k > 1 ? { width: 64 } : {}]}>{label}</Text>
              <Text style={[s.infoValue, f(8.5)]}>{v}</Text>
            </View>
          ))}
        </View>
      </View>
      <View style={{ width: 230 }}>
        {/* Room for the logo, which PageLogo draws on every page. */}
        <View style={{ height: logoHeight(d.division) }} />
        <View style={[s.recipient, { marginTop: 14 }]}>
          <Text style={{ fontFamily: "Helvetica-Bold", fontSize: 11, marginBottom: 6 }}>{d.client.name}</Text>
          {d.client.address ? <Text>{d.client.address}</Text> : null}
          {d.client.poBox ? <Text style={{ marginTop: 2 }}>PO Box {d.client.poBox}</Text> : null}
          <Text style={{ fontFamily: "Helvetica-Bold", marginTop: 2 }}>{[d.client.city, d.client.country].filter(Boolean).join(" - ").toUpperCase()}</Text>
          {/* Not on invoices (Dad #762), RFQs (#1248), supplier POs (#1250) or estimates (#1356), which show the code in the info block. */}
          {d.project && !["invoice", "rfq", "supplier_po", "estimate"].includes(d.kind) ? <Text style={{ fontSize: 8.5, marginTop: 6 }}>PROJECT {d.project}</Text> : null}
          {/* Attention and client code sit at the bottom of the box, code bottom right (#694). */}
          <View style={[s.row, { marginTop: "auto", paddingTop: 6, justifyContent: "space-between" }]}>
            <Text style={{ fontSize: 8.5 }}>{d.attention ? `ATT. ${d.attention}` : ""}</Text>
            <Text style={{ fontSize: 8.5 }}>{d.client.code}</Text>
          </View>
        </View>
      </View>
    </View>
  );
}

/** The logo sits a little above the page margin (28), raised for pages 2+ (Dad #1358); it is fixed, so page 1 moves with them. */
const LOGO_TOP = 22;
/** Height of the pages 2+ title box (10 pt text, 6 pt padding, borders). */
const CONT_BOX = 26;

/** Urban Capital's logo is 20% bigger (Dad #862). */
const logoHeight = (div: PdfDivision) => (div.slug === "urban-capital" ? 70 : 58);

/** The logo, right-aligned above the recipient box on every page (Dad #854, #893, #1088). Kept out of render(): react-pdf does not load images drawn there. */
function PageLogo({ div }: { div: PdfDivision }) {
  const h = logoHeight(div);
  return (
    <View fixed style={{ position: "absolute", top: LOGO_TOP, right: 30, width: 230, alignItems: "flex-end" }}>
      {div.logoUrl ? <Image src={div.logoUrl} style={{ height: h, width: 230, objectFit: "contain", objectPosition: "right" }} /> : <Text style={{ fontSize: 16, fontFamily: "Helvetica-Bold" }}>{div.name}</Text>}
    </View>
  );
}

/** Pages 2+, top left beside the logo: "ESTIMATE - PAGE 2/3   # 26-001 REV. 1   Date 09-12-2026" (#604), above the repeated column headings. */
function ContinuationHeader({ d }: { d: PdfData }) {
  const date = formatDocDate(d.docDate);
  const ref = `#\u00A0\u00A0${d.number ?? "DRAFT"}${d.revision ? ` REV. ${d.revision}` : ""}`;
  const gap = { marginLeft: 14 };
  return (
    <View
      fixed
      // View's render type omits totalPages, but react-pdf passes it (as it does to Text).
      render={(p) => {
        const { pageNumber, totalPages } = p as typeof p & { totalPages: number };
        return pageNumber > 1 ? (
          // Box bottom level with the logo bottom (Dad #1358).
          <View style={[s.row, { height: 64, alignItems: "flex-start", paddingTop: LOGO_TOP + logoHeight(d.division) - 28 - CONT_BOX, marginBottom: 4 }]}>
            <View style={[s.titleBox, { height: CONT_BOX }]}>
              <Text style={{ fontSize: 10, fontFamily: "Helvetica-Bold" }}>
                {d.title.toUpperCase()} - PAGE {pageNumber}/{totalPages}
              </Text>
              <Text style={[{ fontSize: 10, fontFamily: "Helvetica-Bold" }, gap]}>{ref}</Text>
              {date ? <Text style={[{ fontSize: 10, fontFamily: "Helvetica-Bold" }, gap]}>Date {date}</Text> : null}
            </View>
          </View>
        ) : null;
      }}
    />
  );
}

function LinesTable({ d }: { d: PdfData }) {
  // The estimate table is at 10.5 pt like the RFQ's (Dad #1356); the rest of the estimate keeps its sizes.
  const k = d.kind === "estimate" ? 2 : textScale(d);
  const cols = columns(d.prices, k);
  const cell = (c: (typeof cols)[number]) => [s.td, { fontSize: sized(k, 9) }, c.w ? { width: c.w } : { flex: 1 }, c.align === "right" ? s.num : c.align === "center" ? { textAlign: "center" as const } : {}];
  return (
    <View style={{ marginTop: 12, flexGrow: 1 }}>
      <View style={[s.row, { borderWidth: 0.75, borderColor: LINE, borderRadius: 4 }]} fixed>
        {cols.map((c) => (
          <Text key={c.key} style={[...cell(c), s.th, { textAlign: "center", fontSize: sized(k, 8.5) }]}>
            {c.label}
            {(c.key === "price" || c.key === "total") && ` ${d.currency}`}
          </Text>
        ))}
      </View>
      <View style={{ flexGrow: 1, borderWidth: 0.75, borderColor: LINE, marginTop: 3, position: "relative" }}>
        {/* Full-height column lines, as on the current documents. */}
        {cols.slice(0, -1).map((c, i) => {
          const left = cols.slice(0, i + 1).reduce((x, cc) => x + (cc.w || 0), 0);
          if (cols.slice(0, i + 1).some((cc) => !cc.w)) return null;
          return <View key={c.key} style={{ position: "absolute", top: 0, bottom: 0, left, borderLeftWidth: 0.5, borderLeftColor: LINE }} />;
        })}
        {cols
          .slice()
          .reverse()
          .slice(0, -1)
          .map((c, i) => {
            const right = cols.slice(cols.length - 1 - i).reduce((x, cc) => x + (cc.w || 0), 0);
            if (cols.slice(cols.length - 1 - i).some((cc) => !cc.w)) return null;
            return <View key={`r${c.key}`} style={{ position: "absolute", top: 0, bottom: 0, right, borderRightWidth: 0.5, borderRightColor: LINE }} />;
          })}
        {d.lines.map((l, i) => (
          <View key={i} style={s.row} wrap={false}>
            {cols.map((c) => {
              let v = "";
              if (c.key === "ref") v = String(i + 1);
              else if (c.key === "code") v = l.code ?? "";
              else if (c.key === "desc") v = l.description + (l.discountBp ? `\n(discount ${formatPercent(l.discountBp)})` : "");
              else if (c.key === "unit") v = l.unit;
              else if (c.key === "qty") v = formatQty(l.qtyMilli);
              else if (c.key === "price") v = formatMoney(l.unitPrice);
              else if (c.key === "total") v = formatMoney(l.lineTotal);
              return (
                <Text key={c.key} style={[...cell(c), c.key === "total" ? { fontFamily: "Helvetica-Bold" } : {}]}>
                  {v}
                </Text>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

function Bottom({ d }: { d: PdfData }) {
  const div = d.division;
  // Each line starts with "- "; the e-signature line goes under "VAT IS NOT…" (#729, #743), short form (#764).
  // Estimates: "VAT IS NOT…" moves under the NOTES (Dad #1453).
  const vatUnderNotes = d.kind === "estimate";
  const statements = [
    ...(vatUnderNotes ? [] : d.notes),
    ...(d.bottomNote ? [`Note: ${d.bottomNote}`] : []), // right under "VAT IS NOT…" (#613)
    ...(d.approved ? ["This document is electronically signed."] : []),
  ].map((n) => `- ${n}`);
  // Estimates and invoices: no signature lines, the stamp sits on the right level with the bank details (Dad #1081, #1083).
  const stampByBank = d.kind === "estimate" || d.kind === "invoice";
  // RFQs: the stamp sits low, level with our signature on the left (Dad #1285).
  const stampBySignature = d.kind === "rfq";
  const k = textScale(d);
  const stamp = d.approved && div.stampUrl ? <Image src={div.stampUrl} style={{ width: 92, height: 82, objectFit: "contain", marginLeft: "auto", marginRight: 30 }} /> : null;
  // Pinned to the bottom of the last page, close to the footer band, even when it moves to page 2 (Dad #766).
  return (
    <View wrap={false} style={{ marginTop: "auto", paddingTop: 6 }}>
      <View style={[s.row, { justifyContent: "space-between", alignItems: "flex-start" }]}>
        <View style={{ flex: 1, paddingRight: 10 }}>
          {statements.map((n, i) => (
            <Text key={i} style={[s.statement, { fontSize: sized(k, 8.5) }]}>
              {n.toUpperCase()}
            </Text>
          ))}
          {/* Notes under the statements, beside the stamp (#623, #770). */}
          {d.remarks && d.kind !== "estimate" && (
            <View style={{ marginTop: 10 }}>
              <Text style={{ fontFamily: "Helvetica-Bold", marginBottom: 2, fontSize: sized(k, 9.5) }}>Notes:</Text>
              <Text style={{ fontSize: sized(k, 9.5) }}>{d.remarks}</Text>
            </View>
          )}
        </View>
        {/* Totals, then the stamp under them on the right (#617). */}
        <View style={{ alignItems: "flex-end" }}>
          {d.prices && d.totals.length > 0 && (
            <View style={s.totalsBox}>
              {d.totals.map((t) => (
                <View key={t.label} style={[s.row, { justifyContent: "space-between", paddingVertical: 2 }, t.strong && d.totals.length > 1 ? { borderTopWidth: 0.5, borderTopColor: LINE, marginTop: 2, paddingTop: 4 } : {}]}>
                  <Text style={t.strong ? { fontSize: 10 } : {}}>{t.label}</Text>
                  <Text style={[s.num, t.strong ? { fontSize: 11, fontFamily: "Helvetica-Bold" } : {}]}>{formatMoney(t.value)}</Text>
                </View>
              ))}
            </View>
          )}
          {!stampByBank && !stampBySignature && d.approved && div.stampUrl ? <Image src={div.stampUrl} style={{ width: 92, height: 82, objectFit: "contain", marginTop: 4, marginRight: 30 }} /> : null}
        </View>
      </View>
      {d.signatureBoxes ? (
        <View style={[s.row, { marginTop: 10, gap: 10 }]}>
          {["Received by (name)", "Signature & stamp", "Date"].map((t) => (
            <View key={t} style={{ flex: 1, borderTopWidth: 0.75, borderTopColor: LINE, paddingTop: 2, marginTop: 26 }}>
              <Text style={{ fontSize: 7.5 }}>{t}</Text>
            </View>
          ))}
        </View>
      ) : d.kind === "estimate" ? (
        <>
          {/* Estimates are signed electronically: no signature lines (Dad #1015, #1083). The notes (sales conditions, exclusions) on the left. */}
          {d.remarks && (
            <View style={{ marginTop: 14 }}>
              <Text style={{ fontFamily: "Helvetica-Bold", marginBottom: 2 }}>NOTES:</Text>
              <Text>{d.remarks}</Text>
            </View>
          )}
          {d.notes.length > 0 && (
            <View style={{ marginTop: 8 }}>
              {d.notes.map((n, i) => (
                <Text key={i} style={[s.statement, { fontSize: sized(k, 8.5) }]}>
                  {`- ${n}`.toUpperCase()}
                </Text>
              ))}
            </View>
          )}
          <View style={[s.row, { marginTop: 8, alignItems: "flex-end" }]}>
            {d.banks.length > 0 && <BankDetails banks={d.banks} />}
            {stamp}
          </View>
        </>
      ) : (
        // Invoices and the rest: bank details bottom left, just above the footer band; signature on the right (#747, #749, #751).
        // Invoices have no signature line, only the stamp level with the bank (Dad #858, #1081).
        <View style={[s.row, { marginTop: 22, justifyContent: "space-between", alignItems: "flex-end" }]}>
          {d.banks.length > 0 && <BankDetails banks={d.banks} />}
          {d.kind === "invoice" ? stamp : <OurSignature legalName={div.legalName} k={k} />}
          {stampBySignature && stamp}
        </View>
      )}
    </View>
  );
}

/** "For   <legal name>" with room to sign under it (#745; no "M/S", Dad #1285). */
function OurSignature({ legalName, k = 1 }: { legalName: string; k?: number }) {
  return (
    <View style={{ width: 230 }}>
      <Text style={{ fontSize: sized(k, 9.5) }}>For{"\u00A0\u00A0\u00A0"}{legalName.toUpperCase()}</Text>
      <View style={{ borderTopWidth: 0.75, borderTopColor: LINE, marginTop: 30, paddingTop: 2 }}>
        <Text style={{ fontSize: 7.5 }}>Name and signature</Text>
      </View>
    </View>
  );
}

/** Labelled lines between two rules, as on Dad's current quotations (#592, #613, #615). */
function BankDetails({ banks }: { banks: PdfData["banks"] }) {
  return (
    <View style={{ marginTop: 8, width: 270 }}>
      <Text style={{ fontSize: 8.5, marginBottom: 2 }}>Bank details:</Text>
      {banks.map((b, i) => (
        <View key={i} style={{ borderTopWidth: 0.75, borderBottomWidth: 0.75, borderColor: INK, paddingVertical: 3, marginBottom: 3 }}>
          {(
            [
              ["Account Name", b.accountName],
              ["Bank", b.bankName],
              ["Account Number", b.accountNumber],
              ["IBAN Number", b.iban],
              ["SWIFT Code", b.swift],
              ["Currency", b.currency],
            ] as const
          )
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <View key={k} style={s.row}>
                <Text style={{ width: 78, fontSize: 8.5 }}>{k}:</Text>
                <Text style={{ flex: 1, fontSize: 8.5 }}>{v}</Text>
              </View>
            ))}
        </View>
      ))}
    </View>
  );
}

/** Closes the lines table with a bottom rule on every page but the last (#735): the table runs to the page bottom there. */
function PageBreakRule({ bottom }: { bottom: number }) {
  return (
    <View
      fixed
      style={{ position: "absolute", left: 30, right: 30, bottom }}
      render={(p) => {
        const { pageNumber, totalPages } = p as typeof p & { totalPages: number };
        return pageNumber < totalPages ? <View style={{ borderTopWidth: 0.75, borderTopColor: LINE }} /> : null;
      }}
    />
  );
}

function Footer({ d }: { d: PdfData }) {
  return <DivisionFooter div={d.division} plain={d.kind === "rfq" || d.kind === "supplier_po"} bandless={d.kind === "estimate"} />;
}

/** Activity line, legal name band and certification logo, on every page (also used by letters). */
/** plain (Dad #1246, #1252, RFQs and supplier POs): no colour band, no certification logo, name on one line and the address on one line. */
/** bandless (Dad #1354, estimates): no colour band, no certification logo; the page number sits above the footer's top rule, right (Dad #1553).
 *  Estimates (Dad #1455): the footer on two lines, the name, then the address and contacts on one line; page number at 10.5 pt (Dad #1457). */
export function DivisionFooter({ div, plain = false, bandless = false }: { div: PdfDivision; plain?: boolean; bandless?: boolean }) {
  const place = [[div.address, div.city && `${div.city} Qatar`].filter(Boolean).join(" - "), div.poBox && `PO Box ${div.poBox}`];
  const reach = [div.phone && `T. ${div.phone}`, div.email, div.crNumber && `CR ${div.crNumber}`];
  const join = (parts: unknown[]) => parts.filter(Boolean).join(" - ");
  if (div.slug === "carlen") return <CarlenFooter div={div} />;
  // EQ Technical: name and address 2 pt bigger on every document, so the address takes two lines (Dad #1063, #1067).
  const big = div.slug === "eq-technical" ? 2 : 0;
  const lines = big && !plain && !bandless ? [join(place), join(reach)] : [join([...place, ...reach])];
  const lineSize = bandless ? 7 + big / 2 : 7 + big; // one line must fit the page width
  const band = plain || bandless ? "#ffffff" : div.accentColor;
  const cert = plain || bandless ? null : div.certUrl;
  return (
    <View style={s.footer} fixed>
      {/* The activity line above the band was removed (#613); the page number sits there instead. */}
      <Text style={{ textAlign: "right", fontSize: bandless ? 10.5 : 7.5, color: "#555", marginBottom: 3, paddingRight: cert ? 68 : bandless ? 6 : 0 }} render={pageLabel} />
      <View style={[s.row, { alignItems: "center" }]}>
        <View style={{ flex: 1, backgroundColor: band, paddingVertical: 4, paddingHorizontal: 6, borderTopWidth: 0.75, borderBottomWidth: 0.75, borderColor: LINE }}>
          <Text style={{ textAlign: "center", fontFamily: "Helvetica-Bold", fontSize: 7.5 + big, color: readable(band) }}>{div.legalName.toUpperCase()}</Text>
          {lines.map((l) => (
            <Text key={l} style={{ textAlign: "center", fontSize: lineSize, color: readable(band) }}>{l}</Text>
          ))}
        </View>
        {cert ? <Image src={cert} style={{ width: 62, marginLeft: 6 }} /> : null}
      </View>
    </View>
  );
}

const pageLabel = ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) => (totalPages > 1 ? `Page ${pageNumber} / ${totalPages}` : "");

/** Carlen Pools (Dad #895, sample #897): activity line, then the address between two rules in Carlen blue, no band. */
function CarlenFooter({ div }: { div: PdfDivision }) {
  const rule = { borderTopWidth: 2, borderColor: div.accentColor };
  const line1 = [`${div.legalName.toUpperCase()}`, div.address && `${div.address}- ${div.city ?? "Doha"} Qatar`, div.poBox && `PO Box ${div.poBox}`, div.phone && `T. ${div.phone}`].filter(Boolean).join(" - ");
  const line2 = [div.email && `E. ${div.email}`, div.crNumber && `CR ${div.crNumber}`].filter(Boolean).join(" - ");
  return (
    <View style={s.footer} fixed>
      <Text style={{ textAlign: "right", fontSize: 7.5, color: "#555", marginBottom: 2 }} render={({ pageNumber, totalPages }) => (totalPages > 1 ? `Page ${pageNumber} / ${totalPages}` : "")} />
      {div.activityLine ? <Text style={{ textAlign: "center", fontFamily: "Helvetica-Bold", fontSize: 7.5, marginBottom: 3 }}>{div.activityLine}</Text> : null}
      <View style={[rule, { paddingVertical: 3 }]}>
        <Text style={{ textAlign: "center", fontSize: 7.5 }}>{line1}</Text>
        <Text style={{ textAlign: "center", fontSize: 7.5 }}>{line2}</Text>
      </View>
      <View style={rule} />
    </View>
  );
}

/** Documents use EQ Technical's full logo, with the "Maintenance, Trading & Contracting" strip (Dad #589); the app keeps the plain one. */
export function pdfLogoKey(logoKey: string | null): string | null {
  return logoKey === "/brand/logo-eq-technical-line.png" ? "/brand/logo-eq-technical.png" : logoKey;
}

/** Black or white text, whichever reads better on the band color. */
export function readable(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return INK;
  const n = parseInt(m[1]!, 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? INK : "#ffffff";
}

export function DocumentPdf({ d }: { d: PdfData }) {
  // Estimates (Dad #1553): the page number sits above the footer, so the table stops 14 pt higher to keep clear of it.
  const bottom = d.kind === "estimate" ? 80 : 66;
  return (
    <Document title={`${d.title} ${d.number ?? "DRAFT"}${d.revision ? ` REV. ${d.revision}` : ""}`} author={d.division.legalName} creator="Elec Qatar CRM">
      <Page size="A4" style={[s.page, { paddingBottom: bottom }]}>
        {!d.approved && (
          <Text style={s.watermark} fixed>
            DRAFT – NOT VALID
          </Text>
        )}
        <PageLogo div={d.division} />
        <ContinuationHeader d={d} />
        <Header d={d} />
        <LinesTable d={d} />
        <Bottom d={d} />
        <PageBreakRule bottom={bottom} />
        <Footer d={d} />
      </Page>
    </Document>
  );
}
