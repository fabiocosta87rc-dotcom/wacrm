'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';

/**
 * Re-verification of the business number (Meta error 133006): Meta sends
 * a 6-digit code by SMS or voice call to the number, the owner types it
 * here, then saves the PIN again above to register the number.
 */
export function WhatsAppVerifyNumber({ disabled }: { disabled?: boolean }) {
  const [busy, setBusy] = useState<'SMS' | 'VOICE' | 'verify' | null>(null);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  async function call(payload: Record<string, unknown>) {
    const res = await fetch('/api/whatsapp/config/verify-number', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Richiesta non riuscita');
    return data;
  }

  async function requestCode(method: 'SMS' | 'VOICE') {
    setBusy(method);
    setMessage(null);
    try {
      await call({ action: 'request', method });
      const text =
        method === 'SMS'
          ? 'Codice inviato per SMS al numero WhatsApp. Scrivilo qui sotto.'
          : 'Meta sta chiamando il numero WhatsApp: ascolta il codice e scrivilo qui sotto.';
      setMessage(text);
      toast.success(text);
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Richiesta non riuscita';
      setMessage(text);
      toast.error(text, { duration: 10000 });
    } finally {
      setBusy(null);
    }
  }

  async function verify() {
    setBusy('verify');
    setMessage(null);
    try {
      await call({ action: 'verify', code });
      const text = 'Numero verificato. Ora scrivi il PIN qui sopra e premi «Salva configurazione».';
      setMessage(text);
      setCode('');
      toast.success(text, { duration: 10000 });
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Codice non accettato';
      setMessage(text);
      toast.error(text, { duration: 10000 });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-foreground">Verifica del numero</CardTitle>
        <CardDescription className="text-muted-foreground">
          Serve solo se Meta chiede di verificare di nuovo il numero. Meta manda un codice di 6 cifre
          al numero WhatsApp aziendale, per SMS o con una chiamata. Non usare l&apos;app WhatsApp del telefono.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={disabled || busy !== null} onClick={() => requestCode('SMS')}>
            {busy === 'SMS' ? 'Invio…' : 'Invia codice per SMS'}
          </Button>
          <Button type="button" variant="outline" disabled={disabled || busy !== null} onClick={() => requestCode('VOICE')}>
            {busy === 'VOICE' ? 'Chiamata…' : 'Ricevi codice con una chiamata'}
          </Button>
        </div>
        <div className="space-y-2">
          <Label htmlFor="wa-verify-code" className="text-muted-foreground">Codice ricevuto</Label>
          <div className="flex gap-2">
            <Input
              id="wa-verify-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              placeholder="123456"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="max-w-40"
            />
            <Button
              type="button"
              disabled={disabled || busy !== null || code.replace(/\D+/g, '').length !== 6}
              onClick={verify}
            >
              {busy === 'verify' ? 'Verifica…' : 'Conferma codice'}
            </Button>
          </div>
        </div>
        {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}
      </CardContent>
    </Card>
  );
}
