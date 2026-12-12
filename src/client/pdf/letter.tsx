/**
 * Letter PDF on the division letterhead (SPEC §6, §8): logo, number and date, recipient block, subject,
 * the letter text (bold, italic, underline, lists), stamp when approved, DRAFT watermark otherwise.
 */
import type { ReactNode } from "react";
import { Document, Image, Page, StyleSheet, Text, View, pdf } from "@react-pdf/renderer";
import type { Division } from "@shared/types";
import { APPROVED_STATUSES } from "@shared/documents";
import { formatDocDate } from "@shared/format";
import { api } from "@/lib/api";
import { DivisionFooter, pdfLogoKey, type PdfDivision } from "./document";

const s = StyleSheet.create({
  page: { paddingTop: 28, paddingHorizontal: 48, paddingBottom: 100, fontSize: 10, fontFamily: "Helvetica", color: "#1a1a1a", lineHeight: 1.45 },
  watermark: { position: "absolute", top: 330, left: 40, fontSize: 62, color: "#d0021b", opacity: 0.13, fontFamily: "Helvetica-Bold", transform: "rotate(-35deg)" },
  p: { marginBottom: 7 },
});

type Inline = { bold?: boolean; italic?: boolean; underline?: boolean };

function font(st: Inline) {
  return st.bold && st.italic ? "Helvetica-BoldOblique" : st.bold ? "Helvetica-Bold" : st.italic ? "Helvetica-Oblique" : "Helvetica";
}

/** Inline content of a block: text runs with bold / italic / underline, <br> as new lines. */
function inline(node: Node, st: Inline, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  node.childNodes.forEach((ch, i) => {
    const k = `${key}.${i}`;
    if (ch.nodeType === Node.TEXT_NODE) {
      const t = (ch.textContent ?? "").replace(/\s+/g, " ");
      if (t) out.push(<Text key={k} style={{ fontFamily: font(st), textDecoration: st.underline ? "underline" : "none" }}>{t}</Text>);
      return;
    }
    if (ch.nodeType !== Node.ELEMENT_NODE) return;
    const tag = (ch as Element).tagName.toLowerCase();
    if (tag === "br") out.push(<Text key={k}>{"\n"}</Text>);
    else if (tag === "b" || tag === "strong") out.push(...inline(ch, { ...st, bold: true }, k));
    else if (tag === "i" || tag === "em") out.push(...inline(ch, { ...st, italic: true }, k));
    else if (tag === "u") out.push(...inline(ch, { ...st, underline: true }, k));
    else out.push(...inline(ch, st, k));
  });
  return out;
}

/** Sanitized letter HTML (p, h3, ul, ol, li + inline tags) → PDF blocks. Loose text becomes a paragraph. */
export function htmlToPdf(html: string): ReactNode[] {
  const root = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html").body;
  const blocks: ReactNode[] = [];
  let loose: Node[] = [];
  const flush = () => {
    if (!loose.length) return;
    const holder = document.createElement("p");
    loose.forEach((n) => holder.appendChild(n.cloneNode(true)));
    if (holder.textContent?.trim()) blocks.push(<Text key={`l${blocks.length}`} style={s.p}>{inline(holder, {}, `l${blocks.length}`)}</Text>);
    loose = [];
  };
  root.childNodes.forEach((n) => {
    const tag = n.nodeType === Node.ELEMENT_NODE ? (n as Element).tagName.toLowerCase() : "";
    if (tag === "p" || tag === "h3") {
      flush();
      blocks.push(
        <Text key={`b${blocks.length}`} style={[s.p, tag === "h3" ? { fontFamily: "Helvetica-Bold", fontSize: 11 } : {}]}>
          {inline(n, {}, `b${blocks.length}`)}
        </Text>,
      );
    } else if (tag === "ul" || tag === "ol") {
      flush();
      const items = [...(n as Element).children].filter((c) => c.tagName.toLowerCase() === "li");
      blocks.push(
        <View key={`b${blocks.length}`} style={{ marginBottom: 7 }}>
          {items.map((li, i) => (
            <View key={i} style={{ flexDirection: "row", marginBottom: 2 }}>
              <Text style={{ width: 16 }}>{tag === "ol" ? `${i + 1}.` : "•"}</Text>
              <Text style={{ flex: 1 }}>{inline(li, {}, `li${blocks.length}.${i}`)}</Text>
            </View>
          ))}
        </View>,
      );
    } else loose.push(n);
  });
  flush();
  return blocks;
}

export interface LetterData {
  number: string | null;
  revision: number;
  approved: boolean;
  date: string;
  subject: string;
  bodyHtml: string;
  recipient: { code: string | null; name: string | null; address: string | null; poBox: string | null; city: string | null; country: string | null; attention: string | null };
  projectLabel: string | null;
  division: PdfDivision;
}

export function LetterPdf({ d }: { d: LetterData }) {
  const div = d.division;
  const r = d.recipient;
  return (
    <Document title={`Letter ${d.number ?? "DRAFT"}`} author={div.legalName} creator="Elec Qatar CRM">
      <Page size="A4" style={s.page}>
        {!d.approved && (
          <Text style={s.watermark} fixed>
            DRAFT – NOT VALID
          </Text>
        )}
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
          <View style={{ paddingTop: 14, fontSize: 9 }}>
            <Text>
              Ref. <Text style={{ fontFamily: "Helvetica-Bold" }}>{d.number ?? "DRAFT"}</Text>
              {d.revision ? ` REV. ${d.revision}` : ""}
            </Text>
            <Text>Doha, {formatDocDate(d.date)}</Text>
          </View>
          {div.logoUrl ? <Image src={div.logoUrl} style={{ maxHeight: 58, maxWidth: 200, objectFit: "contain" }} /> : <Text style={{ fontSize: 16, fontFamily: "Helvetica-Bold" }}>{div.name}</Text>}
        </View>
        <View style={{ marginTop: 22, marginBottom: 18 }}>
          {r.name ? (
            <>
              <Text style={{ fontFamily: "Helvetica-Bold" }}>{r.name}</Text>
              {r.address ? <Text>{r.address}</Text> : null}
              {r.poBox ? <Text>PO Box {r.poBox}</Text> : null}
              <Text>{[r.city, r.country].filter(Boolean).join(" - ")}</Text>
              {r.attention ? <Text style={{ marginTop: 4 }}>Attn. {r.attention}</Text> : null}
            </>
          ) : (
            <Text>To whom it may concern</Text>
          )}
        </View>
        <Text style={{ fontFamily: "Helvetica-Bold", marginBottom: 12 }}>
          Subject: {d.subject}
          {d.projectLabel ? ` – ${d.projectLabel}` : ""}
        </Text>
        {htmlToPdf(d.bodyHtml)}
        <View wrap={false} style={{ marginTop: 18, alignItems: "flex-start" }}>
          <Text>For {div.legalName}</Text>
          {d.approved && div.stampUrl ? <Image src={div.stampUrl} style={{ width: 110, marginTop: 6 }} /> : <View style={{ height: 50 }} />}
          {d.approved ? <Text style={{ fontSize: 7.5, color: "#555", marginTop: 4 }}>This document is electronically signed and is valid without a handwritten signature.</Text> : null}
        </View>
        <DivisionFooter div={div} />
      </Page>
    </Document>
  );
}

const abs = (u: string | null | undefined) => (u ? (u.startsWith("data:") || u.startsWith("http") ? u : `${window.location.origin}${u}`) : null);
const str = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v));

/** Letter row (GET /letters/:id or the public link) + division → PDF data. */
export function letterData(l: Record<string, unknown>, division: Division): LetterData {
  return {
    number: str(l.number),
    revision: Number(l.revision ?? 0),
    approved: APPROVED_STATUSES.includes(String(l.status)),
    date: String(l.doc_date),
    subject: String(l.subject ?? ""),
    bodyHtml: String(l.body ?? ""),
    recipient: {
      code: str(l.party_code),
      name: str(l.party_name),
      address: str(l.party_address),
      poBox: str(l.party_po_box),
      city: str(l.party_city),
      country: str(l.party_country),
      attention: l.contact_name ? `${l.contact_title ? `${String(l.contact_title)} ` : ""}${String(l.contact_name)}` : null,
    },
    projectLabel: l.project_code ? `${String(l.project_code)} ${String(l.project_name ?? "")}`.trim() : null,
    division: {
      slug: division.slug,
      name: division.name,
      legalName: division.legalName,
      tagline: division.tagline,
      activityLine: division.activityLine,
      address: division.address,
      poBox: division.poBox,
      city: division.city,
      phone: division.phone,
      email: division.email,
      website: division.website,
      crNumber: division.crNumber,
      logoUrl: abs(pdfLogoKey(division.logoKey)),
      stampUrl: abs(division.stampKey),
      certUrl: abs("/brand/cert-iso.png"),
      primaryColor: division.primaryColor,
      accentColor: division.accentColor,
    },
  };
}

export const letterFileName = (l: Record<string, unknown>) => `Letter-${l.number ? `${String(l.number)}${Number(l.revision) ? `-REV${String(l.revision)}` : ""}` : `DRAFT-${String(l.id)}`}.pdf`;

export async function renderLetter(l: Record<string, unknown>, division: Division): Promise<Blob> {
  return pdf(<LetterPdf d={letterData(l, division)} />).toBlob();
}

export async function openLetterPdf(id: number): Promise<{ url: string; fileName: string }> {
  const [payload, divisions] = await Promise.all([api<{ letter: Record<string, unknown> }>(`/letters/${id}`), api<Division[]>("/divisions")]);
  const division = divisions.find((x) => x.id === Number(payload.letter.division_id));
  if (!division) throw new Error("Division not found.");
  const blob = await renderLetter(payload.letter, division);
  return { url: URL.createObjectURL(blob), fileName: letterFileName(payload.letter) };
}
