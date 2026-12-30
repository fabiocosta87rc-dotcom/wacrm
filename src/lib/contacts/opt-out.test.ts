import { describe, expect, it } from 'vitest';
import { isOptOutMessage } from './opt-out';

describe('isOptOutMessage', () => {
  it.each([
    'STOP',
    'Stop',
    ' stop. ',
    'STOP!!! 🛑',
    'Vi ho detto STOP',
    'Vi ho già detto stop',
    'Non scrivermi, non avete il diritto',
    'Per favore non scrivetemi più',
    'non mi mandate più messaggi',
    'Non voglio più ricevere pubblicità',
    'Toglietemi dalla lista',
    'Basta messaggi',
  ])('recognises %j', (text) => {
    expect(isOptOutMessage(text)).toBe(true);
  });

  it.each([
    null,
    '',
    'Fate lo smalto non-stop?',
    'Siete aperti orario non stop?',
    'vorrei cancellare per il 17 intanto',
    'Non mandatemi il promemoria al vecchio numero',
    'Basta una seduta?',
    'Quanto costa il laser?',
    'Non scrivermi domani che lavoro, ci sentiamo lunedì',
  ])('ignores %j', (text) => {
    expect(isOptOutMessage(text)).toBe(false);
  });
});
