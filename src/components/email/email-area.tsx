"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Mail, Pause, Play, Plus, Send, Upload } from "lucide-react";
import { toast } from "sonner";

import { RequireRole } from "@/components/auth/require-role";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { parseEmailCsv, type EmailRow } from "@/lib/email/parse-csv";

interface Campaign {
  id: string;
  name: string;
  subject: string;
  tags: string[];
  status: "draft" | "sending" | "paused" | "sent";
  pause_reason: string | null;
}
interface Overview {
  ready: boolean;
  campaigns: Campaign[];
  stats: { campaign_id: string; status: string; total: number }[];
  tags: { tag: string; total: number; mailable: number }[];
}

const STATUS = { draft: "Bozza", sending: "In invio", paused: "In pausa", sent: "Inviata" };
const PAUSED: Record<string, string> = {
  manual: "Messa in pausa da te.",
  bounces: "Fermata in automatico: troppi indirizzi inesistenti. Pulisci la lista prima di riprendere.",
  complaints: "Fermata in automatico: troppe segnalazioni di spam. Riprendere può far bloccare l'account Amazon.",
};
const num = (n: number) => n.toLocaleString("it-IT");

async function api<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body === undefined ? undefined : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Errore ${res.status}`);
  return data as T;
}
const showError = (e: unknown) => {
  toast.error(e instanceof Error ? e.message : "Operazione non riuscita");
};

export function EmailArea() {
  const { profileLoading } = useAuth();
  return (
    <RequireRole
      min="admin"
      fallback={
        profileLoading ? null : (
          <p className="text-muted-foreground">
            Questa sezione è riservata agli amministratori.
          </p>
        )
      }
    >
      <EmailBoard />
    </RequireRole>
  );
}

function EmailBoard() {
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [confirm, setConfirm] = useState<{ campaign: Campaign; count: number } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<Overview>("/api/email/campaigns"));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const sending = data?.campaigns.some((c) => c.status === "sending");
  useEffect(() => {
    if (!sending) return;
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [sending, load]);

  const act = async (c: Campaign, action: string, expected?: number) => {
    setBusy(c.id);
    try {
      const res = await api<{ count?: number; to?: string }>(
        `/api/email/campaigns/${c.id}`,
        { action, expected },
      );
      if (action === "count") setConfirm({ campaign: c, count: res.count ?? 0 });
      if (action === "test") toast.success(`Email di prova inviata a ${res.to}`);
      if (action === "send") toast.success("Invio avviato");
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
      void load();
    }
  };

  if (!data) {
    return failed ? (
      <div className="space-y-3">
        <p>Non riesco a caricare le email.</p>
        <Button onClick={load}>Riprova</Button>
      </div>
    ) : (
      <Loader2 className="mx-auto mt-16 size-6 animate-spin text-muted-foreground" />
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Email</h1>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setImporting(true)}>
            <Upload className="size-4" /> Importa contatti
          </Button>
          <Button onClick={() => setWriting(true)} disabled={!data.tags.length}>
            <Plus className="size-4" /> Nuova campagna
          </Button>
        </div>
      </div>

      {!data.ready && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          Amazon SES non è ancora collegato. Puoi importare i contatti e preparare le
          campagne, ma non inviarle.
        </p>
      )}

      <section className="space-y-3">
        <h2 className="font-medium">Campagne</h2>
        {!data.campaigns.length && (
          <p className="text-sm text-muted-foreground">
            {data.tags.length
              ? "Nessuna campagna. Creane una con «Nuova campagna»."
              : "Per iniziare, importa i contatti."}
          </p>
        )}
        {data.campaigns.map((c) => {
          const s: Record<string, number> = {};
          for (const row of data.stats) if (row.campaign_id === c.id) s[row.status] = row.total;
          const sum = (...keys: string[]) => keys.reduce((n, k) => n + (s[k] ?? 0), 0);
          const total = sum(...Object.keys(s));
          const waiting = sum("pending", "sending");
          return (
            <div key={c.id} className="space-y-2 rounded-lg border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium break-words">{c.name}</p>
                  <p className="text-sm break-words text-muted-foreground">
                    {STATUS[c.status]} · {c.subject} · {c.tags.join(", ")}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {c.status === "draft" && (
                    <>
                      <Button variant="outline" size="sm" disabled={!data.ready || busy === c.id} onClick={() => act(c, "test")}>
                        <Mail className="size-4" /> Prova a me
                      </Button>
                      <Button size="sm" disabled={!data.ready || busy === c.id} onClick={() => act(c, "count")}>
                        <Send className="size-4" /> Invia
                      </Button>
                    </>
                  )}
                  {c.status === "sending" && (
                    <Button variant="outline" size="sm" disabled={busy === c.id} onClick={() => act(c, "pause")}>
                      <Pause className="size-4" /> Pausa
                    </Button>
                  )}
                  {c.status === "paused" && (
                    <Button variant="outline" size="sm" disabled={!data.ready || busy === c.id} onClick={() => act(c, "send")}>
                      <Play className="size-4" /> Riprendi
                    </Button>
                  )}
                </div>
              </div>
              {total > 0 && (
                <p className="text-sm text-muted-foreground">
                  {num(sum("sent", "delivered", "bounced", "complained"))} inviate su {num(total)}
                  {" · "}{num(sum("delivered", "complained"))} consegnate
                  {" · "}{num(sum("bounced"))} indirizzi errati
                  {" · "}{num(sum("complained"))} segnalate come spam
                  {sum("failed") > 0 && ` · ${num(sum("failed"))} non riuscite`}
                  {waiting > 0 && ` · ${num(waiting)} in attesa`}
                </p>
              )}
              {c.status === "paused" && c.pause_reason && (
                <p className="text-sm text-amber-600 dark:text-amber-400">
                  {PAUSED[c.pause_reason] ?? `Fermata da Amazon: ${c.pause_reason}`}
                </p>
              )}
            </div>
          );
        })}
      </section>

      {data.tags.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-medium">Gruppi di contatti</h2>
          <ul className="divide-y rounded-lg border bg-card">
            {data.tags.map((g) => (
              <li key={g.tag} className="flex justify-between gap-3 px-4 py-2 text-sm">
                <span className="break-words">{g.tag}</span>
                <span className="shrink-0 text-muted-foreground">
                  {num(g.mailable)} iscritti su {num(g.total)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {importing && <ImportDialog onClose={() => { setImporting(false); void load(); }} />}
      {writing && (
        <CampaignDialog tags={data.tags} onClose={() => { setWriting(false); void load(); }} />
      )}
      <AlertDialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Inviare a {num(confirm?.count ?? 0)} persone?
            </AlertDialogTitle>
            <AlertDialogDescription>
              «{confirm?.campaign.name}» parte subito. Disiscritti, STOP e bloccati sono
              già esclusi. Le email già partite non si possono richiamare.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              disabled={!confirm?.count}
              onClick={() => {
                if (confirm) void act(confirm.campaign, "send", confirm.count);
                setConfirm(null);
              }}
            >
              Invia a {num(confirm?.count ?? 0)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const [tag, setTag] = useState("");
  const [file, setFile] = useState<{ rows: EmailRow[]; invalid: number; hasStatus: boolean } | null>(null);
  const [allOut, setAllOut] = useState(false);
  const [done, setDone] = useState<number | null>(null);

  const read = async (f: File | undefined) => {
    setFile(null);
    if (!f) return;
    const parsed = parseEmailCsv(await f.text());
    if (parsed) setFile(parsed);
    else toast.error("Nel file manca la colonna EMAIL");
  };
  const run = async () => {
    if (!file) return;
    setDone(0);
    try {
      for (let i = 0; i < file.rows.length; i += 1000) {
        const rows = file.rows
          .slice(i, i + 1000)
          .map((r) => (allOut ? { ...r, unsubscribed: true } : r));
        await api("/api/email/contacts", { rows, tag });
        setDone(i + rows.length);
      }
      toast.success(`${num(file.rows.length)} contatti importati`);
      onClose();
    } catch (e) {
      showError(e);
      setDone(null);
    }
  };
  const out = file?.rows.filter((r) => r.unsubscribed).length ?? 0;

  return (
    <Dialog open onOpenChange={(open) => !open && done === null && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Importa contatti</DialogTitle>
          <DialogDescription>
            File CSV con la colonna EMAIL. Chi è già disiscritto resta disiscritto.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email-file">File</Label>
            <Input id="email-file" type="file" accept=".csv,text/csv" onChange={(e) => void read(e.target.files?.[0])} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email-tag">Nome del gruppo</Label>
            <Input id="email-tag" value={tag} maxLength={80} placeholder="Clienti EpilExpress" onChange={(e) => setTag(e.target.value)} />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={allOut} onCheckedChange={(v) => setAllOut(v === true)} />
            Sono tutti disiscritti: non scrivere mai a queste persone
          </label>
          {file && (
            <p className="text-sm text-muted-foreground">
              {num(file.rows.length)} contatti, {num(allOut ? file.rows.length : out)} disiscritti,{" "}
              {num(file.invalid)} righe senza un indirizzo valido.
            </p>
          )}
          {file && !file.hasStatus && !allOut && (
            <p className="text-sm text-amber-600 dark:text-amber-400">
              Il file non dice chi si è disiscritto. Importa anche l&apos;elenco dei
              disiscritti prima di inviare.
            </p>
          )}
        </div>
        <DialogFooter>
          <Button onClick={run} disabled={!file?.rows.length || !tag.trim() || done !== null}>
            {done === null ? "Importa" : `${num(done)} di ${num(file?.rows.length ?? 0)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CampaignDialog({ tags, onClose }: { tags: Overview["tags"]; onClose: () => void }) {
  const [form, setForm] = useState({ name: "", subject: "", html: "" });
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    setSaving(true);
    try {
      await api("/api/email/campaigns", { ...form, tags: picked });
      toast.success("Bozza salvata");
      onClose();
    } catch (e) {
      showError(e);
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Nuova campagna</DialogTitle>
          <DialogDescription>
            Si salva come bozza. Il link per disiscriversi viene aggiunto da solo.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="c-name">Nome interno</Label>
            <Input id="c-name" value={form.name} maxLength={200} onChange={(e) => set("name", e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="c-subject">Oggetto</Label>
            <Input id="c-subject" value={form.subject} maxLength={300} onChange={(e) => set("subject", e.target.value)} />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="c-html">Email in HTML ({"{{nome}}"} diventa il nome)</Label>
              <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                Carica file
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept=".html,.htm"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) set("html", await f.text());
                }}
              />
            </div>
            <Textarea id="c-html" value={form.html} rows={6} className="max-h-48 font-mono text-xs" onChange={(e) => set("html", e.target.value)} />
          </div>
          {form.html && (
            <iframe title="Anteprima" sandbox="" srcDoc={form.html} className="h-72 w-full rounded-md border bg-white" />
          )}
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">A chi</legend>
            {tags.map((g) => (
              <label key={g.tag} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={picked.includes(g.tag)}
                  onCheckedChange={(v) =>
                    setPicked((p) => (v === true ? [...p, g.tag] : p.filter((x) => x !== g.tag)))
                  }
                />
                {g.tag} ({num(g.mailable)})
              </label>
            ))}
          </fieldset>
        </div>
        <DialogFooter>
          <Button
            onClick={save}
            disabled={saving || !picked.length || !form.name.trim() || !form.subject.trim() || !form.html.trim()}
          >
            Salva bozza
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
