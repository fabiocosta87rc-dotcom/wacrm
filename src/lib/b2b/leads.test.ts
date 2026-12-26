import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  B2B_STAGES,
  B2B_TRACKS,
  csvCell,
  describeStageChange,
  findDuplicate,
  isDue,
  localDay,
  parseEuro,
  phoneKey,
  type B2bLead,
} from "./leads";

const lead = (over: Partial<B2bLead> = {}): B2bLead => ({
  id: "1", track: "macchinari", stage: "nuovo", name: "Centro finto", company: "", city: "",
  phone: "", email: "", source: "", interest: "", value: 0, next_action: "",
  next_action_on: null, do_not_contact: false, stage_changed_at: "", created_at: "", ...over,
});

describe("area B2B", () => {
  it("ha le stesse fasi del vincolo nel database", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/072_b2b_leads.sql"), "utf8");
    const lists = [...sql.matchAll(/stage IN \(([^)]+)\)/g)].map((m) =>
      [...m[1].matchAll(/'([a-z]+)'/g)].map((x) => x[1]),
    );
    expect(B2B_STAGES.macchinari.map((s) => s.key)).toEqual(lists[0]);
    expect(B2B_STAGES.agenti.map((s) => s.key)).toEqual(lists[1]);
    for (const t of B2B_TRACKS) expect(sql).toContain(`'${t.key}'`);
  });

  it("legge gli importi scritti all'italiana e rifiuta il resto", () => {
    expect(parseEuro("6.000")).toBe(6000);
    expect(parseEuro("€ 6.000,50")).toBe(6000.5);
    expect(parseEuro("6000.50")).toBe(6000.5);
    expect(parseEuro("")).toBe(0);
    expect(parseEuro("-5")).toBeNull();
    expect(parseEuro("circa 100")).toBeNull();
  });

  it("riconosce i doppioni solo nello stesso percorso", () => {
    const all = [lead({ phone: "+39 333 1234567", email: "A@prova.test" })];
    expect(findDuplicate(all, { track: "macchinari", phone: "3331234567", email: "" })?.id).toBe("1");
    expect(findDuplicate(all, { track: "macchinari", phone: "", email: "a@PROVA.test" })?.id).toBe("1");
    expect(findDuplicate(all, { track: "agenti", phone: "3331234567", email: "" })).toBeUndefined();
    expect(findDuplicate(all, { id: "1", track: "macchinari", phone: "3331234567", email: "" })).toBeUndefined();
    expect(findDuplicate([lead()], { track: "macchinari", phone: "", email: "" })).toBeUndefined();
    expect(phoneKey("0039 055 123456")).toBe("055123456");
  });

  it("segnala solo le azioni scadute di schede aperte", () => {
    expect(isDue(lead({ next_action_on: "2026-12-26" }), "2026-12-26")).toBe(true);
    expect(isDue(lead({ next_action_on: "2026-12-27" }), "2026-12-26")).toBe(false);
    expect(isDue(lead({ next_action_on: "2026-12-01", stage: "perso" }), "2026-12-26")).toBe(false);
    expect(localDay(new Date(2026, 0, 5, 0, 30))).toBe("2026-01-05");
  });

  it("racconta il cambio di fase e protegge il CSV", () => {
    expect(describeStageChange("agenti/nuovo > agenti/colloquio")).toBe("Da «Candidatura» a «Colloquio»");
    expect(csvCell('=1+"1"')).toBe(`"'=1+""1"""`);
  });
});
