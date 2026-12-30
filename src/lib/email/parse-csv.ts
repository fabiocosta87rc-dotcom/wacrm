export interface EmailRow {
  email: string;
  name: string;
  phone: string;
  unsubscribed: boolean;
}

/** CSV rows with quotes, embedded newlines, and `;` `,` or tab separators. */
export function parseCsv(source: string): string[][] {
  const text = source.replace(/^\uFEFF/, '');
  const head = text.slice(0, text.search(/\r?\n|$/));
  const sep = [';', '\t', ','].reduce((a, b) =>
    head.split(b).length > head.split(a).length ? b : a
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (c !== '\r') cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((v) => v.trim()));
}

const key = (h: string) => h.toLowerCase().replace(/[^a-z]/g, '');
const TRUE = /^(1|true|yes|y|si|sì|vero|blacklisted|blocklisted|unsubscribed)$/i;

/** Null when the file has no email column. */
export function parseEmailCsv(
  text: string
): { rows: EmailRow[]; invalid: number; hasStatus: boolean } | null {
  const [header, ...lines] = parseCsv(text);
  const keys = (header ?? []).map(key);
  const find = (...names: string[]) => keys.findIndex((k) => names.includes(k));
  const email = find('email', 'emailaddress', 'mail', 'indirizzoemail');
  if (email < 0) return null;
  const first = find('firstname', 'fname', 'prenom', 'nome', 'name');
  const last = find('lastname', 'lname', 'cognome');
  const phone = find('sms', 'phone', 'telefono', 'cellulare');
  const whatsapp = find('whatsapp');
  const status = keys.findIndex(
    (k) =>
      /^e?mail(is)?(blacklisted|blocklisted|unsubscribed)$/.test(k) ||
      /^(blacklisted|blocklisted|unsubscribed|disiscritto)$/.test(k)
  );

  const rows: EmailRow[] = [];
  let invalid = 0;
  for (const line of lines) {
    const get = (i: number) => (i < 0 ? '' : (line[i] ?? '').trim());
    const address = get(email).toLowerCase();
    if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/.test(address)) {
      invalid++;
      continue;
    }
    rows.push({
      email: address,
      name: [get(first), get(last)].filter(Boolean).join(' ').slice(0, 200),
      phone: (get(phone) || get(whatsapp)).replace(/\D/g, '').replace(/^00/, ''),
      unsubscribed: TRUE.test(get(status)),
    });
  }
  return { rows, invalid, hasStatus: status >= 0 };
}
