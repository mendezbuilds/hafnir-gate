"use client";

import { useEffect, useState } from "react";

interface VerifiedSignedTxSummary {
  signatureBase58: string;
  blockhash: string;
  verifiedAt: number;
  ata: string;
  payer: string;
  mint: string;
}

interface AtaBroadcastSummary {
  signatureBase58: string;
  status: "ambiguous" | "finalized" | "failed";
  updatedAt: number;
}

interface BroadcastResultState {
  ok: boolean;
  signature?: string;
  confirmationStatus?: string;
  ataVerification?: {
    exists: boolean;
    ata: string;
    owner: string | null;
    mint: string | null;
    program: string | null;
  };
  error?: string;
}

interface SessionState {
  authenticated: boolean;
  expiresAt: number | null;
  csrfToken: string | null;
  solflareConnected: boolean;
  connectedWallet: string | null;
  connectionExpiresAt: number | null;
  verifiedSignedTx: VerifiedSignedTxSummary | null;
  ataBroadcast: AtaBroadcastSummary | null;
}

export default function TreasuryAtaAdminPage() {
  const [secret, setSecret] = useState("");
  const [session, setSession] = useState<SessionState>({
    authenticated: false,
    expiresAt: null,
    csrfToken: null,
    solflareConnected: false,
    connectedWallet: null,
    connectionExpiresAt: null,
    verifiedSignedTx: null,
    ataBroadcast: null,
  });
  const [broadcastResult, setBroadcastResult] = useState<BroadcastResultState | null>(null);
  const [status, setStatus] = useState<string>("Checking session...");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const solflareError = params.get("solflare_error");
    const justConnected = params.get("connected") === "1";
    const justSigned = params.get("signed") === "1";

    fetch("/api/admin/treasury-ata/session", { credentials: "same-origin" })
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          setSession((s) => ({ ...s, authenticated: false }));
          setStatus("Admin authentication required.");
          return;
        }
        const data = (await res.json()) as {
          authenticated?: boolean;
          expiresAt?: number;
          csrfToken?: string;
          solflareConnected?: boolean;
          connectedWallet?: string | null;
          connectionExpiresAt?: number | null;
          verifiedSignedTx?: VerifiedSignedTxSummary | null;
          ataBroadcast?: AtaBroadcastSummary | null;
        };
        setSession({
          authenticated: Boolean(data.authenticated),
          expiresAt: data.expiresAt ?? null,
          csrfToken: data.csrfToken ?? null,
          solflareConnected: Boolean(data.solflareConnected),
          connectedWallet: data.connectedWallet ?? null,
          connectionExpiresAt: data.connectionExpiresAt ?? null,
          verifiedSignedTx: data.verifiedSignedTx ?? null,
          ataBroadcast: data.ataBroadcast ?? null,
        });
        if (solflareError) {
          setStatus(`Solflare cancelled/rejected: ${solflareError}`);
        } else if (justSigned && data.verifiedSignedTx) {
          setStatus(
            "Signed transaction verified independently (NOT broadcast — awaiting Step 4).",
          );
        } else if (justConnected && data.solflareConnected) {
          setStatus("Solflare treasury wallet connected. Ready to prepare & sign WSOL ATA.");
        } else if (data.solflareConnected) {
          setStatus("Authenticated & Solflare treasury wallet connected.");
        } else {
          setStatus("Authenticated. Ready to connect Solflare iOS via Universal Link.");
        }
      })
      .catch(() => {
        if (active) setStatus("Unable to check session.");
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setStatus("Authenticating...");
    const res = await fetch("/api/admin/treasury-ata/session", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      expiresAt?: number;
      csrfToken?: string;
    };
    setSecret("");
    if (!res.ok || !data.ok) {
      setStatus(data.error ?? "Authentication failed.");
      return;
    }
    setSession({
      authenticated: true,
      expiresAt: data.expiresAt ?? null,
      csrfToken: data.csrfToken ?? null,
      solflareConnected: false,
      connectedWallet: null,
      connectionExpiresAt: null,
      verifiedSignedTx: null,
      ataBroadcast: null,
    });
    setBroadcastResult(null);
    setStatus("Authenticated. Ready to connect Solflare iOS via Universal Link.");
  }

  async function handleConnectSolflare() {
    if (!session.csrfToken) return;
    setBusy(true);
    setStatus("Preparing Solflare Universal Link handshake...");
    try {
      const res = await fetch("/api/admin/treasury-ata/connect", {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-CSRF-Token": session.csrfToken },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        connectUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.connectUrl) {
        setStatus(data.error ?? "Failed to initiate Solflare connection.");
        return;
      }
      window.location.assign(data.connectUrl);
    } catch {
      setStatus("Failed to initiate Solflare connection.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSignAta() {
    if (!session.csrfToken) return;
    setBusy(true);
    setStatus("Preparing WSOL ATA v0 transaction for Solflare signing...");
    try {
      const res = await fetch("/api/admin/treasury-ata/sign", {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-CSRF-Token": session.csrfToken },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        signUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.signUrl) {
        setStatus(data.error ?? "Failed to prepare signing request.");
        return;
      }
      window.location.assign(data.signUrl);
    } catch {
      setStatus("Failed to prepare signing request.");
    } finally {
      setBusy(false);
    }
  }

  async function handleBroadcastAta() {
    if (!session.csrfToken || !session.verifiedSignedTx) return;
    setBusy(true);
    setStatus("Validating session-bound transaction and broadcasting to Solana mainnet...");
    try {
      const res = await fetch("/api/admin/treasury-ata/broadcast", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": session.csrfToken,
        },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as BroadcastResultState;
      setBroadcastResult(data);
      if (!res.ok || !data.ok) {
        setStatus(data.error ?? "Broadcast failed or rejected.");
        return;
      }
      setSession((s) => ({ ...s, verifiedSignedTx: null }));
      setStatus("WSOL ATA transaction finalized and verified on-chain.");
    } catch {
      setStatus("Broadcast request failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    if (!session.csrfToken) return;
    await fetch("/api/admin/treasury-ata/session", {
      method: "DELETE",
      credentials: "same-origin",
      headers: { "X-CSRF-Token": session.csrfToken },
    });
    setSession({
      authenticated: false,
      expiresAt: null,
      csrfToken: null,
      solflareConnected: false,
      connectedWallet: null,
      connectionExpiresAt: null,
      verifiedSignedTx: null,
      ataBroadcast: null,
    });
    setBroadcastResult(null);
    setStatus("Session cleared.");
  }

  return (
    <main className="mx-auto max-w-xl px-6 py-12 text-sm">
      <h1 className="text-xl font-semibold">HAFNIR — Treasury WSOL ATA Admin</h1>
      <p className="mt-2 text-neutral-400">
        Step 3: Solflare iOS Universal Link signing &amp; independent verification (no broadcast).
      </p>

      <div className="mt-6 rounded-lg border border-neutral-800 bg-neutral-950 p-5">
        <p className="mb-4 text-neutral-300">{status}</p>
        {!session.authenticated ? (
          <form onSubmit={handleLogin} className="space-y-3">
            <input
              type="password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder="Enter HAFNIR_TREASURY_ADMIN_SECRET"
              autoComplete="off"
              className="w-full rounded border border-neutral-700 bg-neutral-900 px-3 py-2 font-mono text-xs"
            />
            <button
              type="submit"
              className="w-full rounded bg-amber-500 px-4 py-2 font-semibold text-black"
            >
              Authenticate Admin Session
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="rounded border border-neutral-800 bg-neutral-900/60 p-3 text-xs space-y-1">
              <div>
                <strong>Solflare Status:</strong>{" "}
                {session.solflareConnected ? (
                  <span className="text-emerald-400">Connected</span>
                ) : (
                  <span className="text-amber-400">Not connected</span>
                )}
              </div>
              {session.connectedWallet && (
                <div className="font-mono break-all">
                  <strong>Wallet:</strong> {session.connectedWallet}
                </div>
              )}
              <div className="text-neutral-400">
                Admin session expires:{" "}
                {session.expiresAt
                  ? new Date(session.expiresAt).toISOString()
                  : "unknown"}
              </div>
              {session.connectionExpiresAt && (
                <div className="text-neutral-400">
                  Solflare connection expires:{" "}
                  {new Date(session.connectionExpiresAt).toISOString()}
                </div>
              )}
            </div>

            {session.verifiedSignedTx && (
              <div className="rounded border border-emerald-800/70 bg-emerald-950/30 p-3 text-xs space-y-1">
                <div className="font-semibold text-emerald-400">
                  Signed Transaction Verified (Not Broadcast)
                </div>
                <div className="font-mono break-all">
                  <strong>Signature:</strong>{" "}
                  {session.verifiedSignedTx.signatureBase58}
                </div>
                <div className="font-mono break-all">
                  <strong>ATA:</strong> {session.verifiedSignedTx.ata}
                </div>
                <div className="font-mono break-all">
                  <strong>Payer / Owner:</strong>{" "}
                  {session.verifiedSignedTx.payer}
                </div>
                <div className="font-mono break-all">
                  <strong>Mint:</strong> {session.verifiedSignedTx.mint}
                </div>
                <div className="font-mono break-all">
                  <strong>Blockhash:</strong>{" "}
                  {session.verifiedSignedTx.blockhash}
                </div>
                <div>
                  <strong>Instruction:</strong> CreateIdempotent [1]
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleConnectSolflare}
              disabled={busy}
              className="w-full rounded border border-amber-500/60 px-4 py-2 font-semibold text-amber-400 disabled:opacity-50"
            >
              {session.solflareConnected
                ? "Reconnect Solflare (iOS Universal Link)"
                : "Connect Solflare (iOS Universal Link)"}
            </button>

            {session.solflareConnected && (
              <button
                type="button"
                onClick={handleSignAta}
                disabled={busy}
                className="w-full rounded bg-amber-500 px-4 py-2 font-semibold text-black disabled:opacity-50"
              >
                Prepare &amp; Sign WSOL ATA in Solflare
              </button>
            )}

            {session.verifiedSignedTx && (
              <div className="space-y-3 rounded border border-neutral-800 bg-neutral-900/40 p-3">
                <div className="font-semibold text-neutral-200">
                  Step 4: Controlled Mainnet Broadcast
                </div>
                <p className="text-xs text-neutral-400">
                  Broadcasts the Step 3 Solflare-signed transaction bound to your
                  encrypted admin session.
                </p>
                <button
                  type="button"
                  onClick={handleBroadcastAta}
                  disabled={busy}
                  className="w-full rounded bg-emerald-500 px-4 py-2 font-semibold text-black disabled:opacity-50"
                >
                  Broadcast &amp; Verify WSOL ATA
                </button>
              </div>
            )}

            {broadcastResult && (
              <div className="rounded border border-neutral-800 bg-neutral-900/60 p-3 text-xs space-y-1">
                <div>
                  <strong>Broadcast Outcome:</strong>{" "}
                  {broadcastResult.ok ? (
                    <span className="text-emerald-400">Finalized &amp; Verified</span>
                  ) : (
                    <span className="text-rose-400">
                      {broadcastResult.error ?? "Failed"}
                    </span>
                  )}
                </div>
                {broadcastResult.signature && (
                  <div className="font-mono break-all">
                    <strong>Signature:</strong> {broadcastResult.signature}
                  </div>
                )}
                {broadcastResult.confirmationStatus && (
                  <div>
                    <strong>Confirmation:</strong>{" "}
                    {broadcastResult.confirmationStatus}
                  </div>
                )}
                {broadcastResult.ataVerification && (
                  <div className="font-mono break-all">
                    <strong>ATA Verified:</strong>{" "}
                    {String(broadcastResult.ataVerification.exists)} (
                    {broadcastResult.ataVerification.ata})
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleLogout}
              className="rounded border border-neutral-700 px-4 py-2 text-xs font-medium"
            >
              End Session
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
