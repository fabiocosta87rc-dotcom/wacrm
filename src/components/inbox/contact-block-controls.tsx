"use client";

import { useState } from "react";
import { Ban, BellOff, Loader2, MoreVertical, ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Contact } from "@/types";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useCan } from "@/hooks/use-can";

type Action = "blocked" | "spam" | "stop";

interface ContactControlsProps {
  contact: Contact;
  onChange: (contactId: string, patch: Partial<Contact>) => void;
}

interface ContactResponse {
  contact?: Partial<Contact>;
  on_whatsapp?: boolean;
  error?: string;
}

async function callContactApi(
  contactId: string,
  path: "block" | "opt-out",
  method: "POST" | "DELETE",
  body?: unknown,
): Promise<ContactResponse> {
  const res = await fetch(`/api/contacts/${contactId}/${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = (await res.json().catch(() => ({}))) as ContactResponse;
  if (!res.ok) throw new Error(payload.error || `HTTP ${res.status}`);
  return payload;
}

/** Thread-header menu: block, report as spam, or record a STOP. */
export function ContactBlockMenu({ contact, onChange }: ContactControlsProps) {
  const t = useTranslations("Inbox.contactBlock");
  const canAct = useCan("send-messages");
  // `action` outlives `open` so the text doesn't change while closing.
  const [action, setAction] = useState<Action>("blocked");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!canAct || contact.blocked_at) return null;

  const ask = (next: Action) => {
    setAction(next);
    setOpen(true);
  };

  const confirm = async () => {
    setBusy(true);
    try {
      const res =
        action === "stop"
          ? await callContactApi(contact.id, "opt-out", "POST")
          : await callContactApi(contact.id, "block", "POST", { reason: action });
      onChange(contact.id, res.contact ?? {});
      if (action === "stop") toast.success(t("stopDone"));
      else if (res.on_whatsapp) toast.success(t("blockDone"));
      else toast.success(t("blockDoneCrmOnly"));
      setOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t("menu")}
          title={t("menu")}
          className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:h-7 lg:w-7"
        >
          <MoreVertical className="h-4 w-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64 border-border bg-popover">
          <DropdownMenuItem onClick={() => ask("blocked")} className="text-sm">
            <Ban className="mr-2 h-4 w-4" />
            {t("block")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => ask("spam")}
            className="text-sm text-red-400"
          >
            <ShieldAlert className="mr-2 h-4 w-4" />
            {t("spam")}
          </DropdownMenuItem>
          {!contact.opted_out_at && (
            <DropdownMenuItem onClick={() => ask("stop")} className="text-sm">
              <BellOff className="mr-2 h-4 w-4" />
              {t("stop")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(`${action}Title`)}</AlertDialogTitle>
            <AlertDialogDescription>{t(`${action}Desc`)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant={action === "stop" ? "default" : "destructive"}
              onClick={confirm}
              disabled={busy}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t(`${action}Confirm`)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Strip above the composer saying why the contact is silenced, with undo. */
export function ContactSuppressionBanner({
  contact,
  onChange,
}: ContactControlsProps) {
  const t = useTranslations("Inbox.contactBlock");
  const canAct = useCan("send-messages");
  const [busy, setBusy] = useState(false);

  if (!contact.blocked_at && !contact.opted_out_at) return null;
  const blocked = Boolean(contact.blocked_at);

  const undo = async () => {
    setBusy(true);
    try {
      const res = await callContactApi(
        contact.id,
        blocked ? "block" : "opt-out",
        "DELETE",
      );
      onChange(contact.id, res.contact ?? {});
      toast.success(t(blocked ? "unblockDone" : "resumeDone"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("failed"));
    } finally {
      setBusy(false);
    }
  };

  const text = !blocked
    ? t("stopBanner")
    : contact.blocked_reason === "spam"
      ? t("spamBanner")
      : t("blockedBanner");

  return (
    <div className="flex items-center justify-between gap-3 border-t border-border bg-card px-4 py-2">
      <p className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        {blocked ? (
          <Ban className="h-4 w-4 shrink-0 text-red-400" />
        ) : (
          <BellOff className="h-4 w-4 shrink-0 text-amber-500" />
        )}
        <span>{text}</span>
      </p>
      {canAct && (
        <Button
          variant="outline"
          size="sm"
          onClick={undo}
          disabled={busy}
          className="shrink-0"
        >
          {t(blocked ? "unblock" : "resume")}
        </Button>
      )}
    </div>
  );
}
