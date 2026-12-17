// Helpers for GET /api/v1/templates (kept out of the route file:
// Next.js only allows HTTP-method exports from a route module).

/** Distinct {{n}} placeholders in a template body. */
export function countBodyParams(body: string | null | undefined): number {
  if (!body) return 0;
  const seen = new Set<string>();
  for (const m of body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) seen.add(m[1]);
  return seen.size;
}

/** Visible button labels from the stored `buttons` jsonb. */
export function buttonTitles(buttons: unknown): string[] {
  if (!Array.isArray(buttons)) return [];
  return buttons
    .map((b) => (b && typeof b === 'object' ? (b as { text?: unknown }).text : null))
    .filter((t): t is string => typeof t === 'string' && t.trim() !== '');
}
