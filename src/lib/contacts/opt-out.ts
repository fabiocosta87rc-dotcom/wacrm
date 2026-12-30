/** Whole messages that mean "stop writing to me". */
const EXACT = new Set([
  'stop',
  'stop grazie',
  'stop per favore',
  'stop messaggi',
  'stop pubblicita',
  'stop promozioni',
  'stop promo',
  'interrompi promozioni',
  'blocca promozioni',
  'basta',
  'basta grazie',
  'basta messaggi',
  'basta pubblicita',
  'cancellami',
  'cancellatemi',
  'cancella iscrizione',
  'annulla iscrizione',
  'disiscrivimi',
  'disiscrivetemi',
  'disiscrizione',
  'unsubscribe',
  'opt out',
  'stop promotions',
]);

/** Requests that are clear even inside a longer message. */
const PHRASES = [
  /\bnon (scrivermi|scrivetemi|contattarmi|contattatemi|mandatemi|mandarmi|inviatemi|inviarmi)( piu)?( (messaggi|pubblicita|promozioni|nulla|niente))?( grazie)?\s*(?=$|[,.;!?\n])/,
  /\bnon mi (scrivete|scriva|scrivere|contattate|contatti|contattare|mandate|mandare|inviate|inviare) piu\b/,
  /\bnon voglio( piu)? (ricevere|essere contattat[ao])\b/,
  /\bnon desidero( piu)? (ricevere|essere contattat[ao])\b/,
  /\b(cancellatemi|cancellami|toglietemi|toglimi|rimuovetemi|rimuovimi|eliminatemi)( subito)? (dalla|dalle|da questa|dai) (lista|liste|rubrica|contatti)\b/,
  /\b(vi|ti) ho( gia)? (detto|scritto)( di)? stop\b/,
];

/** True when a customer's message asks us to stop messaging them. */
export function isOptOutMessage(text: string | null | undefined): boolean {
  if (!text) return false;
  const lower = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const words = lower.replace(/[^a-z0-9]+/g, ' ').trim();
  return EXACT.has(words) || PHRASES.some((p) => p.test(lower));
}
