"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import {
  B2B_STAGES,
  B2B_TRACKS,
  describeStageChange,
  findDuplicate,
  parseEuro,
  trackLabel,
  type B2bActivity,
  type B2bLead,
  type B2bTrack,
} from "@/lib/b2b/leads";
import { createClient } from "@/lib/supabase/client";

const KINDS = [
  ["nota", "Nota"],
  ["chiamata", "Chiamata"],
  ["email", "Email"],
  ["whatsapp", "WhatsApp"],
  ["incontro", "Incontro"],
] as const;

const INTEREST_HINT: Record<B2bTrack, string> = {
  macchinari: "es. Nevora Prime",
  gestionale: "es. EpilGest Base, 2 sedi",
  franchising: "es. Corner, Centro, formula prova",
  agenti: "es. agente o procacciatore, zona, settore",
};

const selectClass =
  "h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground";

interface Props {
  lead: B2bLead | null;
  track: B2bTrack;
  leads: B2bLead[];
  accountId: string;
  onClose: () => void;
  onSaved: (track: B2bTrack) => void;
}

export function B2bLeadForm({ lead, track, leads, accountId, onClose, onSaved }: Props) {
  const supabase = createClient();
  const [form, setForm] = useState({
    track: lead?.track ?? track,
    stage: lead?.stage ?? "nuovo",
    name: lead?.name ?? "",
    company: lead?.company ?? "",
    city: lead?.city ?? "",
    phone: lead?.phone ?? "",
    email: lead?.email ?? "",
    source: lead?.source ?? "",
    interest: lead?.interest ?? "",
    value: lead?.value ? String(lead.value).replace(".", ",") : "",
    next_action: lead?.next_action ?? "",
    next_action_on: lead?.next_action_on ?? "",
    do_not_contact: lead?.do_not_contact ?? false,
  });
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [activities, setActivities] = useState<B2bActivity[]>([]);
  const [kind, setKind] = useState("nota");
  const [note, setNote] = useState("");

  const leadId = lead?.id;
  useEffect(() => {
    if (!leadId) return;
    let cancelled = false;
    void supabase
      .from("b2b_activities")
      .select("id, kind, body, created_at")
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false })
      .limit(200)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) toast.error("Storico non caricato.");
        else setActivities(data as B2bActivity[]);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, leadId]);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const text = (
    key: "name" | "company" | "city" | "phone" | "email" | "source" | "interest" | "value" | "next_action",
    label: string,
    props: React.ComponentProps<typeof Input> = {},
  ) => (
    <div className="space-y-1">
      <Label htmlFor={`b2b-${key}`}>{label}</Label>
      <Input
        id={`b2b-${key}`}
        value={form[key]}
        maxLength={200}
        onChange={(e) => set(key, e.target.value)}
        {...props}
      />
    </div>
  );

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = parseEuro(form.value);
    if (!form.name.trim()) return toast.error("Scrivi il nome.");
    if (value === null) return toast.error("Scrivi il valore come numero, per esempio 6.000.");
    const twin = findDuplicate(leads, { id: lead?.id, ...form });
    if (twin) {
      return toast.error(
        `Esiste già una scheda con la stessa email o lo stesso telefono in ${trackLabel(twin.track)}: ${twin.name}.`,
      );
    }
    const row = {
      ...form,
      name: form.name.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      value,
      next_action_on: form.next_action_on || null,
    };
    setSaving(true);
    // `.select()` fa emergere anche una modifica bloccata dai permessi (0 righe).
    const { data, error } = lead
      ? await supabase.from("b2b_leads").update(row).eq("id", lead.id).select("id")
      : await supabase.from("b2b_leads").insert({ ...row, account_id: accountId }).select("id");
    setSaving(false);
    if (error || !data?.length) return toast.error("Scheda non salvata. Riprova.");
    toast.success("Scheda salvata");
    onSaved(form.track);
  };

  const addNote = async () => {
    if (!lead || !note.trim()) return;
    setSaving(true);
    const { data, error } = await supabase
      .from("b2b_activities")
      .insert({ lead_id: lead.id, account_id: accountId, kind, body: note.trim() })
      .select("id, kind, body, created_at")
      .single();
    setSaving(false);
    if (error || !data) return toast.error("Nota non salvata. Riprova.");
    setActivities((prev) => [data as B2bActivity, ...prev]);
    setNote("");
  };

  const remove = async () => {
    if (!lead) return;
    setSaving(true);
    const { data, error } = await supabase
      .from("b2b_leads")
      .delete()
      .eq("id", lead.id)
      .select("id");
    setSaving(false);
    if (error || !data?.length) return toast.error("Scheda non eliminata. Riprova.");
    toast.success("Scheda eliminata");
    onSaved(lead.track);
  };

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{lead ? lead.name : "Nuova scheda"}</SheetTitle>
          <SheetDescription>
            Non entra tra i contatti del centro né negli invii di massa.
          </SheetDescription>
        </SheetHeader>
        <form onSubmit={save} className="space-y-3 px-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="b2b-track">Percorso</Label>
              <select
                id="b2b-track"
                className={selectClass}
                value={form.track}
                onChange={(e) =>
                  // Le fasi cambiano col percorso: si riparte dalla prima.
                  setForm((f) => ({ ...f, track: e.target.value as B2bTrack, stage: "nuovo" }))
                }
              >
                {B2B_TRACKS.map((t) => (
                  <option key={t.key} value={t.key}>{t.label}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="b2b-stage">Fase</Label>
              <select
                id="b2b-stage"
                className={selectClass}
                value={form.stage}
                onChange={(e) => set("stage", e.target.value)}
              >
                {B2B_STAGES[form.track].map((s) => (
                  <option key={s.key} value={s.key}>{s.label}</option>
                ))}
              </select>
            </div>
          </div>
          {text("name", form.track === "agenti" ? "Nome del candidato" : "Nome del centro o della persona", { required: true })}
          <div className="grid grid-cols-2 gap-3">
            {text("company", "Ragione sociale")}
            {text("city", form.track === "agenti" ? "Zona" : "Città")}
            {text("phone", "Telefono", { type: "tel" })}
            {text("email", "Email", { type: "email" })}
          </div>
          {text("interest", "Interesse", { placeholder: INTEREST_HINT[form.track] })}
          <div className="grid grid-cols-2 gap-3">
            {form.track !== "agenti" && text("value", "Valore € + IVA", { inputMode: "decimal", placeholder: "es. 6.000" })}
            {text("source", "Provenienza", { placeholder: "es. sito, LinkedIn, fiera" })}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {text("next_action", "Prossima azione", { placeholder: "es. richiamare" })}
            <div className="space-y-1">
              <Label htmlFor="b2b-when">Entro il</Label>
              <Input
                id="b2b-when"
                type="date"
                value={form.next_action_on}
                onChange={(e) => set("next_action_on", e.target.value)}
              />
            </div>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-5 w-5 accent-primary"
              checked={form.do_not_contact}
              onChange={(e) => set("do_not_contact", e.target.checked)}
            />
            Ha chiesto di non essere contattato
          </label>
          <Button type="submit" className="w-full" disabled={saving}>
            Salva la scheda
          </Button>
        </form>

        {lead && (
          <div className="space-y-3 border-t border-border p-4">
            {!lead.do_not_contact && (lead.phone || lead.email) && (
              <div className="flex flex-wrap gap-2 text-sm">
                {lead.phone && (
                  <a className="rounded-md border border-border px-3 py-2 hover:bg-muted" href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`}>
                    Chiama
                  </a>
                )}
                {lead.email && (
                  <a className="rounded-md border border-border px-3 py-2 hover:bg-muted" href={`mailto:${encodeURIComponent(lead.email)}`}>
                    Scrivi un&apos;email
                  </a>
                )}
              </div>
            )}
            <h3 className="font-semibold">Storico</h3>
            <div className="flex gap-2">
              <select
                aria-label="Tipo di attività"
                className={`${selectClass} max-w-36`}
                value={kind}
                onChange={(e) => setKind(e.target.value)}
              >
                {KINDS.map(([k, l]) => (
                  <option key={k} value={k}>{l}</option>
                ))}
              </select>
              <Button type="button" variant="outline" onClick={addNote} disabled={saving || !note.trim()}>
                Aggiungi
              </Button>
            </div>
            <Textarea
              aria-label="Testo dell'attività"
              placeholder="Cosa vi siete detti?"
              maxLength={5000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <ul className="space-y-2">
              {activities.map((a) => (
                <li key={a.id} className="rounded-lg bg-muted/50 p-2 text-sm">
                  <span className="block text-muted-foreground">
                    {new Date(a.created_at).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })}
                    {" · "}
                    {a.kind === "fase" ? "Fase" : KINDS.find(([k]) => k === a.kind)?.[1]}
                  </span>
                  <span className="break-words whitespace-pre-wrap">
                    {a.kind === "fase" ? describeStageChange(a.body) : a.body}
                  </span>
                </li>
              ))}
            </ul>
            {confirmDelete ? (
              <div className="space-y-2 rounded-lg border border-destructive p-3 text-sm">
                <p>Elimini la scheda e tutto lo storico? Non si può annullare.</p>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={() => setConfirmDelete(false)}>
                    Annulla
                  </Button>
                  <Button type="button" variant="destructive" onClick={remove} disabled={saving}>
                    Elimina
                  </Button>
                </div>
              </div>
            ) : (
              <Button type="button" variant="ghost" className="text-destructive" onClick={() => setConfirmDelete(true)}>
                Elimina la scheda
              </Button>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
