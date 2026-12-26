"use client";

import { useEffect, useState } from "react";
import { Building2, Check, ChevronsUpDown, Store } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface Workspace {
  id: string;
  name: string;
  b2b_enabled: boolean;
  is_current: boolean;
  connected: boolean;
  unread: number;
}

const SWITCH_KEY = "crm-workspace-switched";

function describe(w: Workspace) {
  const kind = w.b2b_enabled ? "Marketing e B2B" : "Clienti del centro";
  return w.connected ? kind : `${kind} · numero da collegare`;
}

/** Shown only to a person who owns more than one workspace. */
export function WorkspaceSwitcher() {
  const { accountId, isOwner } = useAuth();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    if (!accountId || !isOwner) return;
    let active = true;
    void createClient()
      .rpc("list_my_workspaces")
      .then(({ data }) => {
        if (active) setWorkspaces((data as Workspace[] | null) ?? []);
      });
    return () => {
      active = false;
    };
  }, [accountId, isOwner]);

  // Other open tabs still show the previous workspace: reload them too.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === SWITCH_KEY) window.location.assign("/dashboard");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const current = workspaces.find((w) => w.is_current);
  if (!isOwner || workspaces.length < 2 || !current) return null;

  const change = async (w: Workspace) => {
    if (w.is_current || switching) return;
    setSwitching(true);
    const { error } = await createClient().rpc("switch_workspace", { p_account_id: w.id });
    if (error) {
      setSwitching(false);
      toast.error("Non riesco a cambiare CRM. Riprova.");
      return;
    }
    try {
      localStorage.setItem(SWITCH_KEY, w.id);
    } catch {
      // Private browsing: only this tab reloads.
    }
    window.location.assign("/dashboard");
  };

  const otherUnread = workspaces.some((w) => !w.is_current && w.unread > 0);
  const CurrentIcon = current.b2b_enabled ? Building2 : Store;

  return (
    <div className="border-b border-border p-3">
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={switching}
          aria-label={`CRM aperto: ${current.name}. Cambia CRM`}
          className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2 text-left hover:bg-accent disabled:opacity-60"
        >
          <CurrentIcon className="size-4 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-foreground">{current.name}</span>
            <span className="block text-xs text-muted-foreground">{describe(current)}</span>
          </span>
          {otherUnread && (
            <span className="size-2 shrink-0 rounded-full bg-primary" aria-label="Messaggi non letti in un altro CRM" />
          )}
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={6} className="min-w-56 bg-popover text-popover-foreground ring-border">
          {workspaces.map((w) => {
            const Icon = w.b2b_enabled ? Building2 : Store;
            return (
              <DropdownMenuItem key={w.id} onClick={() => void change(w)} className="min-h-11 gap-2">
                <Icon className="size-4 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-sm", w.is_current && "font-semibold")}>{w.name}</span>
                  <span className="block text-xs text-muted-foreground">{describe(w)}</span>
                </span>
                {w.unread > 0 && (
                  <span aria-label={`${w.unread} chat non lette`} className="rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                    {w.unread}
                  </span>
                )}
                {w.is_current && <Check className="size-4 shrink-0 text-primary" />}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
