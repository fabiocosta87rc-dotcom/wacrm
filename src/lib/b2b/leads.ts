// Area B2B: percorsi, fasi e regole pure. Le stesse fasi sono nel vincolo
// `b2b_leads_track_stage` della migrazione 072.

export const B2B_TRACKS = [
  { key: "macchinari", label: "Macchinari" },
  { key: "gestionale", label: "Gestionale" },
  { key: "franchising", label: "Franchising" },
  { key: "agenti", label: "Ricerca agenti" },
] as const;

export type B2bTrack = (typeof B2B_TRACKS)[number]["key"];

const SALES = [
  { key: "nuovo", label: "Nuovo" },
  { key: "contattato", label: "Contattato" },
  { key: "incontro", label: "Incontro o demo" },
  { key: "offerta", label: "Offerta inviata" },
  { key: "contratto", label: "Contratto" },
  { key: "vinto", label: "Concluso" },
  { key: "perso", label: "Perso" },
];

export const B2B_STAGES: Record<B2bTrack, { key: string; label: string }[]> = {
  macchinari: SALES,
  gestionale: SALES,
  franchising: SALES,
  agenti: [
    { key: "nuovo", label: "Candidatura" },
    { key: "contattato", label: "Contattato" },
    { key: "colloquio", label: "Colloquio" },
    { key: "contratto", label: "Contratto" },
    { key: "attivo", label: "Attivo" },
    { key: "perso", label: "Non idoneo" },
  ],
};

export const CLOSED_STAGES = ["vinto", "attivo", "perso"];

export interface B2bLead {
  id: string;
  track: B2bTrack;
  stage: string;
  name: string;
  company: string;
  city: string;
  phone: string;
  email: string;
  source: string;
  interest: string;
  value: number;
  next_action: string;
  next_action_on: string | null;
  do_not_contact: boolean;
  stage_changed_at: string;
  created_at: string;
}

export interface B2bActivity {
  id: string;
  kind: string;
  body: string;
  created_at: string;
}

export function trackLabel(track: string): string {
  return B2B_TRACKS.find((t) => t.key === track)?.label ?? track;
}

export function stageLabel(track: string, stage: string): string {
  return (
    B2B_STAGES[track as B2bTrack]?.find((s) => s.key === stage)?.label ?? stage
  );
}

/** «macchinari/nuovo > macchinari/offerta» scritto dal database, in parole. */
export function describeStageChange(body: string): string {
  const parts = body.split(" > ").map((p) => p.split("/"));
  if (parts.length !== 2 || parts.some((p) => p.length !== 2)) return body;
  const [[fromTrack, from], [toTrack, to]] = parts;
  const moved = `Da «${stageLabel(fromTrack, from)}» a «${stageLabel(toTrack, to)}»`;
  return fromTrack === toTrack ? moved : `${moved} (${trackLabel(toTrack)})`;
}

/** Data locale AAAA-MM-GG (non UTC: di notte il giorno sarebbe sbagliato). */
export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function isDue(lead: B2bLead, today = localDay()): boolean {
  return (
    !!lead.next_action_on &&
    lead.next_action_on <= today &&
    !CLOSED_STAGES.includes(lead.stage)
  );
}

/** «6.000», «6.000,50», «6000.50» → numero; null se non è un importo valido. */
export function parseEuro(text: string): number | null {
  let v = text.replace(/[€\s]/g, "");
  if (!v) return 0;
  if (v.includes(",")) v = v.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  const n = Number(v);
  return n < 1e10 ? n : null;
}

export function phoneKey(phone: string): string {
  const digits = phone.replace(/\D/g, "").replace(/^00/, "");
  return digits.length > 10 && digits.startsWith("39")
    ? digits.slice(2)
    : digits;
}

/** Stesso percorso e stessa email o stesso telefono: è la stessa scheda. */
export function findDuplicate(
  leads: B2bLead[],
  draft: { id?: string; track: string; email: string; phone: string },
): B2bLead | undefined {
  const email = draft.email.trim().toLowerCase();
  const phone = phoneKey(draft.phone);
  return leads.find(
    (l) =>
      l.id !== draft.id &&
      l.track === draft.track &&
      ((!!email && l.email.trim().toLowerCase() === email) ||
        (phone.length >= 6 && phoneKey(l.phone) === phone)),
  );
}

/** Cella CSV: virgolette raddoppiate e niente formule eseguite da Excel. */
export function csvCell(value: unknown): string {
  let s = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
