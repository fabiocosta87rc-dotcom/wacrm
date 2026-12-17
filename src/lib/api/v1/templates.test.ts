import { describe, expect, it } from 'vitest';
import { buttonTitles, countBodyParams } from './templates';

describe('countBodyParams', () => {
  it('counts distinct placeholders', () => {
    expect(countBodyParams('Ciao {{1}}, il tuo codice è {{2}}. Ciao ancora {{1}}')).toBe(2);
  });
  it('tolerates spaces and empty bodies', () => {
    expect(countBodyParams('Ciao {{ 1 }}!')).toBe(1);
    expect(countBodyParams('')).toBe(0);
    expect(countBodyParams(null)).toBe(0);
  });
});

describe('buttonTitles', () => {
  it('keeps only non-empty text labels', () => {
    expect(buttonTitles([{ text: 'Prenota', type: 'URL' }, { text: ' ' }, { type: 'URL' }])).toEqual(['Prenota']);
    expect(buttonTitles(null)).toEqual([]);
  });
});
