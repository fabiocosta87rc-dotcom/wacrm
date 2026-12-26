"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, Download, Plus, Search } from "lucide-react";
import { toast } from "sonner";

import { RequireRole } from "@/components/auth/require-role";
import { B2bLeadForm } from "@/components/b2b/b2b-lead-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import {
  B2B_STAGES,
  B2B_TRACKS,
  CLOSED_STAGES,
  csvCell,
  isDue,
  localDay,
  stageLabel,
  trackLabel,
  type B2bLead,
  type B2bTrack,
} from "@/lib/b2b/leads";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const PAGE = 1000;

const euro = (n: number) =>
  new Intl.NumberFormat("it-IT", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
    useGrouping: "always",
  }).format(n);

const day = (iso: string) => iso.split("-").reverse().join("/");

export function B2bArea() {
  const { profileLoading, account } = useAuth();
  if (!profileLoading && !account?.b2b_enabled) {
    return (
      <p className="text-muted-foreground">
        L&apos;area B2B si trova nel CRM Marketing e B2B, non in quello dei centri.
      </p>
    );
  }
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
      <B2bBoard />
    </RequireRole>
  );
}

function B2bBoard() {
  const { accountId } = useAuth();
  const supabase = createClient();
  const [leads, setLeads] = useState<B2bLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [track, setTrack] = useState<B2bTrack>("macchinari");
  const [query, setQuery] = useState("");
  const [onlyDue, setOnlyDue] = useState(false);
  const [editing, setEditing] = useState<B2bLead | "new" | null>(null);

  const load = useCallback(async () => {
    const all: B2bLead[] = [];
    // PostgREST si ferma a 1000 righe per richiesta.
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from("b2b_leads")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, from + PAGE - 1);
      if (error) {
        setFailed(true);
        setLoading(false);
        return;
      }
      all.push(
        ...(data ?? []).map((l) => ({ ...l, value: Number(l.value) }) as B2bLead),
      );
      if (!data || data.length < PAGE) break;
    }
    setLeads(all);
    setFailed(false);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    void load();
  }, [load]);

  const today = localDay();
  const due = useMemo(
    () => leads.filter((l) => isDue(l, today)),
    [leads, today],
  );
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return leads.filter(
      (l) =>
        l.track === track &&
        (!onlyDue || isDue(l, today)) &&
        (!q ||
          [l.name, l.company, l.city, l.phone, l.email, l.source, l.interest]
            .join(" ")
            .toLowerCase()
            .includes(q)),
    );
  }, [leads, track, onlyDue, query, today]);

  const move = async (lead: B2bLead, stage: string) => {
    setLeads((prev) => prev.map((l) => (l.id === lead.id ? { ...l, stage } : l)));
    const { error } = await supabase
      .from("b2b_leads")
      .update({ stage })
      .eq("id", lead.id);
    if (error) {
      toast.error("Fase non salvata. Riprova.");
      void load();
    }
  };

  const exportCsv = () => {
    const rows = [
      ["Nome", "Azienda", "Città", "Telefono", "Email", "Interesse", "Fase", "Valore", "Provenienza", "Prossima azione", "Entro il", "Non contattare"],
      ...shown.map((l) => [l.name, l.company, l.city, l.phone, l.email, l.interest, stageLabel(l.track, l.stage), String(l.value).replace(".", ","), l.source, l.next_action, l.next_action_on ? day(l.next_action_on) : "", l.do_not_contact ? "sì" : ""]),
    ];
    const csv = "\uFEFF" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n");
    const href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = href;
    a.download = `b2b-${track}-${today}.csv`;
    a.click();
    URL.revokeObjectURL(href);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Area B2B</h1>
          <p className="text-sm text-muted-foreground">
            Aziende e candidati agenti, separati dalle clienti del centro. La
            vedono solo gli amministratori.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={exportCsv} disabled={!shown.length}>
            <Download className="h-4 w-4" />
            Scarica
          </Button>
          <Button onClick={() => setEditing("new")} disabled={!accountId}>
            <Plus className="h-4 w-4" />
            Nuova scheda
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {B2B_TRACKS.map((t) => {
          const open = leads.filter(
            (l) => l.track === t.key && !CLOSED_STAGES.includes(l.stage),
          );
          const total = open.reduce((sum, l) => sum + l.value, 0);
          return (
            <button
              key={t.key}
              type="button"
              aria-pressed={track === t.key}
              onClick={() => setTrack(t.key)}
              className={cn(
                "rounded-xl border bg-card p-3 text-left transition-colors hover:bg-muted",
                track === t.key ? "border-primary" : "border-border",
              )}
            >
              <span className="block font-semibold text-foreground">{t.label}</span>
              <span className="block text-sm text-muted-foreground">
                {open.length} {open.length === 1 ? "aperta" : "aperte"}
                {t.key !== "agenti" && total > 0 ? ` · ${euro(total)}` : ""}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <Search className="absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Cerca nelle schede"
            placeholder="Cerca nome, città, telefono…"
            className="pl-8"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <Button
          variant={onlyDue ? "default" : "outline"}
          aria-pressed={onlyDue}
          onClick={() => setOnlyDue((v) => !v)}
        >
          <CalendarClock className="h-4 w-4" />
          Da fare oggi ({due.filter((l) => l.track === track).length})
        </Button>
      </div>

      {due.some((l) => l.track !== track) && (
        <p className="text-sm text-muted-foreground">
          Da fare anche in:{" "}
          {B2B_TRACKS.filter(
            (t) => t.key !== track && due.some((l) => l.track === t.key),
          )
            .map((t) => `${trackLabel(t.key)} (${due.filter((l) => l.track === t.key).length})`)
            .join(", ")}
        </p>
      )}

      {failed ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center">
          <p className="mb-3 text-foreground">Non riesco a caricare le schede.</p>
          <Button variant="outline" onClick={() => void load()}>
            Riprova
          </Button>
        </div>
      ) : loading ? (
        <div className="h-64 animate-pulse rounded-xl bg-muted/50" />
      ) : (
        <div className="flex gap-3 overflow-x-auto pb-3">
          {B2B_STAGES[track].map((stage) => {
            const cards = shown.filter((l) => l.stage === stage.key);
            return (
              <section
                key={stage.key}
                aria-label={stage.label}
                className="w-72 shrink-0 rounded-xl bg-muted/40 p-2"
              >
                <h2 className="px-1 pb-2 text-sm font-semibold text-foreground">
                  {stage.label}{" "}
                  <span className="text-muted-foreground">{cards.length}</span>
                </h2>
                <div className="space-y-2">
                  {cards.map((lead) => (
                    <article
                      key={lead.id}
                      className="rounded-lg border border-border bg-card p-3"
                    >
                      <button
                        type="button"
                        className="block w-full text-left"
                        onClick={() => setEditing(lead)}
                      >
                        <span className="block font-medium break-words text-foreground">
                          {lead.name}
                        </span>
                        <span className="block text-sm break-words text-muted-foreground">
                          {[lead.company, lead.city, lead.interest]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                        {lead.value > 0 && (
                          <span className="block text-sm text-foreground">
                            {euro(lead.value)}
                          </span>
                        )}
                        {lead.next_action_on && (
                          <span
                            className={cn(
                              "mt-1 block text-sm",
                              isDue(lead, today)
                                ? "font-semibold text-red-600 dark:text-red-400"
                                : "text-muted-foreground",
                            )}
                          >
                            {day(lead.next_action_on)}
                            {lead.next_action ? ` · ${lead.next_action}` : ""}
                          </span>
                        )}
                        {lead.do_not_contact && (
                          <span className="mt-1 block text-sm font-semibold text-red-600 dark:text-red-400">
                            Non contattare
                          </span>
                        )}
                      </button>
                      <select
                        aria-label={`Fase di ${lead.name}`}
                        className="mt-2 h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
                        value={lead.stage}
                        onChange={(e) => void move(lead, e.target.value)}
                      >
                        {B2B_STAGES[track].map((s) => (
                          <option key={s.key} value={s.key}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {editing && accountId && (
        <B2bLeadForm
          key={editing === "new" ? "new" : editing.id}
          lead={editing === "new" ? null : editing}
          track={track}
          leads={leads}
          accountId={accountId}
          onClose={() => setEditing(null)}
          onSaved={(savedTrack) => {
            setEditing(null);
            setTrack(savedTrack);
            void load();
          }}
        />
      )}
    </div>
  );
}
