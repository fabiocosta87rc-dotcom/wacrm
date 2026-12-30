const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** `{{nome}}`, plus the tags found in emails copied from Brevo. */
const NAME =
  /\{\{\s*(?:nome|contact\.(?:FIRSTNAME|FNAME|PRENOM|NOME))\s*(?:\|[^}]*)?\}\}/gi;
const UNSUBSCRIBE = /\{\{\s*(?:disiscrizione|unsubscribe)\s*\}\}/gi;

/** Merge tags we would send out as literal text. */
export function unknownTags(source: string): string[] {
  const rest = source.replace(NAME, '').replace(UNSUBSCRIBE, '');
  return [...new Set(rest.match(/\{\{[^}]*\}\}|\{%[^%]*%\}/g) ?? [])];
}

export function renderEmail(
  source: { subject: string; html: string },
  contact: { name: string },
  unsubscribeUrl: string,
  sender = process.env.EMAIL_FOOTER || 'EpilExpress, via del Sansovino 12A, Firenze'
): { subject: string; html: string; text: string } {
  const name = contact.name.trim().split(/\s+/)[0] ?? '';
  let html = source.html
    .replace(NAME, () => escapeHtml(name))
    .replace(UNSUBSCRIBE, unsubscribeUrl);

  if (!html.includes(unsubscribeUrl)) {
    const footer = `<div style="padding:24px;text-align:center;font:12px/1.5 Arial,sans-serif;color:#666">${escapeHtml(sender)}<br><a href="${unsubscribeUrl}" style="color:#666">Non vuoi più ricevere le nostre email? Disiscriviti</a></div>`;
    html = /<\/body>/i.test(html)
      ? html.replace(/<\/body>/i, () => `${footer}</body>`)
      : html + footer;
  }

  const text = html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<(br|\/p|\/div|\/tr|\/h\d|\/li)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n\s*/g, '\n')
    .trim();
  return {
    subject: source.subject.replace(NAME, () => name).replace(/\s+/g, ' ').trim(),
    html,
    text,
  };
}
