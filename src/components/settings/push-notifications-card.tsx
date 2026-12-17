'use client';

import { useEffect, useState } from 'react';
import { BellRing, CircleAlert, Loader2, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import {
  disablePush,
  enablePush,
  getCurrentPushSubscription,
  getLastPushError,
  isPushSupported,
  needsInstallForPush,
  sendTestPush,
} from '@/lib/push/push-client';

type Status = 'loading' | 'unsupported' | 'install' | 'ready';

/**
 * "Phone notifications" card — Web Push for this device. Unlike the
 * browser-notifications card, alerts arrive even when the app is
 * closed, so an installed home-screen app behaves like a native one.
 */
export function PushNotificationsCard({ className }: { className?: string }) {
  const t = useTranslations('Settings.pushNotifications');
  const [status, setStatus] = useState<Status>('loading');
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (needsInstallForPush()) {
        if (!cancelled) setStatus('install');
        return;
      }
      if (!isPushSupported()) {
        if (!cancelled) setStatus('unsupported');
        return;
      }
      const sub = await getCurrentPushSubscription();
      if (cancelled) return;
      setSubscribed(Boolean(sub));
      setDenied(Notification.permission === 'denied');
      setStatus('ready');
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const onToggle = async (next: boolean) => {
    setBusy(true);
    try {
      if (!next) {
        await disablePush();
        setSubscribed(false);
        return;
      }
      const result = await enablePush();
      if (result === 'ok') {
        setSubscribed(true);
        toast.success(t('enabledToast'));
      } else if (result === 'denied') {
        setDenied(true);
        toast.error(t('statusDenied'), { description: t('deniedHint') });
      } else if (result === 'not-configured') {
        toast.error(t('notConfigured'));
      } else if (result === 'unsupported') {
        toast.error(t('unsupported'));
      } else {
        const detail = getLastPushError();
        toast.error(t('error'), detail ? { description: detail, duration: 15000 } : undefined);
      }
    } catch (err) {
      console.error('[push] toggle failed:', err);
      toast.error(t('error'), {
        description: err instanceof Error ? err.message : String(err),
        duration: 15000,
      });
    } finally {
      setBusy(false);
    }
  };

  const onTest = async () => {
    setBusy(true);
    try {
      const ok = await sendTestPush();
      if (ok) toast.success(t('testSent'));
      else toast.error(t('error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Smartphone className="size-4 text-muted-foreground" />
          {t('title')}
        </CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {status === 'loading' && (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        )}

        {status === 'install' && (
          <div className="space-y-2 rounded-md border border-border p-3 text-sm text-foreground">
            <p className="font-medium">{t('installTitle')}</p>
            <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>{t('installStep1')}</li>
              <li>{t('installStep2')}</li>
              <li>{t('installStep3')}</li>
            </ol>
          </div>
        )}

        {status === 'unsupported' && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CircleAlert className="size-4 shrink-0" />
            {t('unsupported')}
          </p>
        )}

        {status === 'ready' && (
          <>
            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{t('toggleLabel')}</p>
                <p className="text-xs text-muted-foreground">{t('toggleDesc')}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {busy && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
                <Switch
                  checked={subscribed}
                  onCheckedChange={(next) => void onToggle(next)}
                  disabled={busy || (denied && !subscribed)}
                  aria-label={t('toggleLabel')}
                />
              </div>
            </div>

            {denied && !subscribed && (
              <p className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
                <span>{t('deniedHint')}</span>
              </p>
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void onTest()}
              disabled={!subscribed || busy}
            >
              <BellRing className="size-4" />
              {t('sendTest')}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
