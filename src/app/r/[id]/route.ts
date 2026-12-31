import { supabaseAdmin } from '@/lib/flows/admin-client';

type Context = { params: Promise<{ id: string }> };

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
// Read to skip programs, never stored. WhatsApp's own fetcher starts with its name;
// a browser opened from the app does not.
const PROGRAM = /bot\b|crawler|spider|facebookexternalhit|^WhatsApp\/|^(curl|wget|python|go-http|java|okhttp|node)/i;

/** A counted campaign link, or (`.gif`) the image that counts email opens. */
export async function GET(request: Request, { params }: Context) {
  const raw = (await params).id;
  const image = raw.endsWith('.gif');
  const id = image ? raw.slice(0, -4) : raw;
  const headers: Record<string, string> = {
    'cache-control': 'no-store, max-age=0',
    'referrer-policy': 'no-referrer',
    'x-robots-tag': 'noindex',
  };

  let url: string | null = null;
  if (/^[0-9a-f]{14}$/.test(id)) {
    const agent = request.headers.get('user-agent') ?? '';
    const count = request.method === 'GET' && agent !== '' && !PROGRAM.test(agent);
    const { data, error } = await supabaseAdmin().rpc('campaign_hit', { p_id: id, p_count: count });
    if (error) console.error('[campaigns] visit not counted:', error.message);
    url = typeof data === 'string' ? data : null;
  }
  if (image) return new Response(new Uint8Array(GIF), { headers: { ...headers, 'content-type': 'image/gif' } });
  // An unknown or unreadable link still brings the client to the salon's site.
  return new Response(null, { status: 302, headers: { ...headers, location: safe(url) } });
}

const FALLBACK = 'https://epilexpress.it/';

/** A header only takes plain characters: accents and the like must be encoded. */
function safe(url: string | null): string {
  try {
    return new URL(url || FALLBACK).href;
  } catch {
    return FALLBACK;
  }
}

/** Mail and safety checkers ask only for the headers: they go through, uncounted. */
export const HEAD = GET;
