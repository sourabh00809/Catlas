import { useEffect } from "react";
import { CircleUserRound, X } from "lucide-react";

import type { AccountState } from "../desktop";

export function AccountDialog({
  open,
  onClose,
  accountState,
  supported,
}: {
  open: boolean;
  onClose: () => void;
  accountState: AccountState;
  supported: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const bridge = typeof window === "undefined" ? undefined : window.codeAtlasDesktop;
  const account = bridge?.account;
  const signedIn = accountState.status === "signed-in";
  const displayName = accountState.name?.trim() || accountState.email?.trim() || "Account";
  const initial = (displayName.charAt(0) || "?").toUpperCase();

  const run = async (action?: () => Promise<AccountState>) => {
    if (!action) return;
    try {
      await action();
    } catch {
      // Provider emits errors through its state channel; don't throw in renderer.
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="account-dialog-title" className="panel w-full max-w-md p-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            {accountState.avatarUrl ? (
              <img src={accountState.avatarUrl} alt="" className="h-10 w-10 rounded-full object-cover" referrerPolicy="no-referrer" />
            ) : signedIn ? (
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-accent/15 font-semibold text-accent">{initial}</span>
            ) : (
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground"><CircleUserRound size={20} /></span>
            )}
            <div>
              <h2 id="account-dialog-title" className="text-sm font-semibold">Account</h2>
              <p className="mt-0.5 text-[0.6875rem] text-muted-foreground">
                {signedIn ? displayName : supported ? "Sign in to use account features" : "Account provider not configured"}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close account" className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-muted"><X size={15} /></button>
        </div>

        <div className="mt-4 space-y-2 text-[0.75rem]">
          {accountState.error ? <p className="rounded-md border border-destructive/30 bg-destructive/10 p-2 text-destructive">{accountState.error}</p> : null}
          {signedIn ? (
            <>
              {accountState.email ? <div className="text-muted-foreground">{accountState.email}</div> : null}
              {accountState.organization ? <div className="text-muted-foreground">{accountState.organization}</div> : null}
            </>
          ) : (
            <p className="leading-relaxed text-muted-foreground">
              {supported
                ? "No account data is shown until the real provider returns it."
                : "This build has no account backend. The titlebar slot is ready; local analysis remains available and no project data is uploaded."}
            </p>
          )}
        </div>

        <div className="mt-4 flex justify-end gap-2">
          {signedIn ? (
            <button type="button" disabled={!account?.signOut} onClick={() => void run(account?.signOut?.bind(account))} className="h-8 rounded-md border border-border px-3 text-xs hover:bg-muted disabled:opacity-50">Sign out</button>
          ) : (
            <button type="button" disabled={!supported || !account?.signIn || accountState.status === "checking"} onClick={() => void run(account?.signIn?.bind(account))} className="h-8 rounded-md border border-accent/40 bg-accent/10 px-3 text-xs text-accent hover:bg-accent/15 disabled:opacity-50">
              {accountState.status === "checking" ? "Checking…" : "Sign in"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
