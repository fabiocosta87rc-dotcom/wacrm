import { describe, expect, it } from 'vitest';
import { isAppointmentReminder, isSuppressed } from './suppression';

describe('isAppointmentReminder', () => {
  const row = (category: string, body_text: string, name = 'x') => ({ category, body_text, name });

  it('accepts only Utility templates about an appointment', () => {
    expect(isAppointmentReminder(row('Utility', 'Ti ricordiamo l’appuntamento di domani'))).toBe(true);
    expect(isAppointmentReminder(row('Utility', 'Ci vediamo domani', 'promemoria_24h'))).toBe(true);
    expect(isAppointmentReminder(row('Utility', 'Ho girato la tua richiesta'))).toBe(false);
    expect(isAppointmentReminder(row('Marketing', 'Prenota un appuntamento a -20%'))).toBe(false);
    expect(isAppointmentReminder(null)).toBe(false);
  });
});

describe('isSuppressed', () => {
  it('lets a reminder through a STOP but never through a block', () => {
    expect(isSuppressed({ opted_out_at: 'x' })).toBe(true);
    expect(isSuppressed({ opted_out_at: 'x' }, true)).toBe(false);
    expect(isSuppressed({ blocked_at: 'x', opted_out_at: 'x' }, true)).toBe(true);
  });
});
