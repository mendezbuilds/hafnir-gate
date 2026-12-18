"use client";

import bs58 from "bs58";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import { useWallet } from "@solana/wallet-adapter-react";
import {
  useAccount,
  useConnect,
  useDisconnect,
  useSignMessage,
  useSwitchChain,
} from "wagmi";
import { Badge, Button, GlassPanel, Modal } from "@/components/ui";
import { ROBINHOOD_CHAIN_ID } from "@/lib/market-engine/providers/robinhood-rpc";
import { isSupportedChain, type ChainFamily } from "@/lib/wallet/chains";
import { requestEvmChainSwitch } from "../lib/switch-evm-chain";
import { WalletIcon, type WalletTileId } from "./WalletIcon";

export interface ConnectWalletModalProps {
  open: boolean;
  onClose: () => void;
  mode?: "auth" | "link";
  onSuccess?: () => void;
}

interface WalletOption {
  id: WalletTileId;
  label: string;
  chainFamily: ChainFamily;
  subtitle: string;
}

const WALLET_OPTIONS: readonly WalletOption[] = [
  { id: "metamask", label: "MetaMask", chainFamily: "evm", subtitle: "EVM" },
  { id: "phantom", label: "Phantom", chainFamily: "solana", subtitle: "Solana" },
  { id: "solflare", label: "Solflare", chainFamily: "solana", subtitle: "Solana" },
  { id: "coinbase", label: "Coinbase Wallet", chainFamily: "evm", subtitle: "EVM" },
  { id: "okx", label: "OKX Wallet", chainFamily: "evm", subtitle: "Multi-Chain" },
  { id: "walletconnect", label: "WalletConnect", chainFamily: "evm", subtitle: "QR / Mobile" },
] as const;

type ModalStep = "select" | "connected" | "signing" | "verified";

function shortenAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * Liquid Glass wallet selection and cryptographic ownership-verification modal.
 */
export function ConnectWalletModal({
  open,
  onClose,
  mode = "auth",
  onSuccess,
}: ConnectWalletModalProps) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<WalletTileId>("metamask");
  const [activeFamily, setActiveFamily] = useState<ChainFamily>("evm");
  const [step, setStep] = useState<ModalStep>("select");
  const [error, setError] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);

  // EVM (wagmi)
  const { address: evmAddress, chainId: evmChainId, isConnected: evmConnected } =
    useAccount();
  const { connectors, connectAsync } = useConnect();
  const { disconnectAsync: disconnectEvm } = useDisconnect();
  const { signMessageAsync: signEvmMessage } = useSignMessage();
  const { switchChainAsync } = useSwitchChain();

  // Solana (wallet-adapter)
  const {
    wallets: solanaWallets,
    wallet: selectedSolanaWallet,
    select: selectSolanaWallet,
    connect: connectSolana,
    disconnect: disconnectSolana,
    publicKey: solanaPublicKey,
    connected: solanaConnected,
    signMessage: signSolanaMessage,
  } = useWallet();

  // Defer connect() until WalletProvider commits the newly selected adapter
  // so select() + connect() never races on the same React render tick.
  const pendingSolanaWalletRef = useRef<string | null>(null);

  useEffect(() => {
    const pendingName = pendingSolanaWalletRef.current;
    if (!pendingName || selectedSolanaWallet?.adapter.name !== pendingName) {
      return;
    }

    pendingSolanaWalletRef.current = null;
    let cancelled = false;
    const targetAdapter = selectedSolanaWallet.adapter;

    (async () => {
      try {
        if (!targetAdapter.connected) {
          await connectSolana();
        }
        if (!cancelled) {
          setStep("connected");
        }
      } catch (err) {
        if (!cancelled) {
          const msg =
            err instanceof Error
              ? err.message
              : "Wallet connection was cancelled.";
          setError(
            msg.toLowerCase().includes("reject")
              ? "Connection request was rejected in your wallet."
              : msg,
          );
        }
      } finally {
        if (!cancelled) {
          setIsConnecting(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedSolanaWallet, connectSolana]);

  const connectedAddress =
    activeFamily === "solana"
      ? solanaPublicKey?.toBase58() ?? null
      : evmAddress ?? null;

  const isWalletConnected =
    activeFamily === "solana" ? solanaConnected : evmConnected;

  const isUnsupportedEvmNetwork =
    activeFamily === "evm" &&
    evmConnected &&
    evmChainId !== undefined &&
    !isSupportedChain("evm", String(evmChainId));

  function isOptionInstalled(option: WalletOption): boolean {
    if (option.chainFamily === "solana") {
      return solanaWallets.some(
        (w) =>
          w.adapter.name.toLowerCase().includes(option.id) &&
          w.readyState === "Installed",
      );
    }
    if (option.id === "walletconnect") return true;
    if (typeof window === "undefined") return false;
    const eth = (window as unknown as { ethereum?: Record<string, unknown> })
      .ethereum;
    if (!eth) return false;
    if (option.id === "metamask") return Boolean(eth.isMetaMask);
    if (option.id === "coinbase") return Boolean(eth.isCoinbaseWallet);
    if (option.id === "okx") return Boolean(eth.isOkxWallet);
    return true;
  }

  async function handleConnect(option: WalletOption) {
    setError(null);
    setSelectedId(option.id);
    setActiveFamily(option.chainFamily);
    setIsConnecting(true);

    try {
      if (option.chainFamily === "solana") {
        const target = solanaWallets.find((w) =>
          w.adapter.name.toLowerCase().includes(option.id),
        );

        if (!target) {
          setError(`No compatible ${option.label} wallet detected. Install ${option.label} to continue.`);
          return;
        }

        if (selectedSolanaWallet?.adapter.name === target.adapter.name) {
          pendingSolanaWalletRef.current = null;
          if (!selectedSolanaWallet.adapter.connected) {
            await connectSolana();
          }
          setStep("connected");
          return;
        }

        pendingSolanaWalletRef.current = target.adapter.name;
        selectSolanaWallet(target.adapter.name);
        return;
      }

      pendingSolanaWalletRef.current = null;

      // EVM connector selection
      let connector = connectors.find((c) => {
        const name = c.name.toLowerCase();
        if (option.id === "walletconnect") return c.id === "walletConnect";
        if (option.id === "coinbase") return name.includes("coinbase");
        return c.id === "injected" || name.includes(option.id);
      });

      if (!connector) {
        connector = connectors.find((c) => c.id === "injected") ?? connectors[0];
      }

      if (!connector) {
        setError(
          option.id === "walletconnect"
            ? "WalletConnect is not configured. Set NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID."
            : `${option.label} is not detected in this browser.`,
        );
        return;
      }

      await connectAsync({ connector });
      setStep("connected");
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Wallet connection was cancelled.";
      setError(
        msg.toLowerCase().includes("reject")
          ? "Connection request was rejected in your wallet."
          : msg,
      );
    } finally {
      if (pendingSolanaWalletRef.current === null) {
        setIsConnecting(false);
      }
    }
  }

  async function handleDisconnect() {
    setError(null);
    pendingSolanaWalletRef.current = null;
    setIsConnecting(false);
    try {
      if (activeFamily === "solana" && solanaConnected) {
        await disconnectSolana();
      } else if (evmConnected) {
        await disconnectEvm();
      }
    } finally {
      setStep("select");
    }
  }

  async function handleSwitchEvmChain(targetChainId: number, label: string) {
    setError(null);
    const res = await requestEvmChainSwitch(switchChainAsync, targetChainId, label);
    if (!res.ok && res.error) {
      setError(res.error);
    }
  }

  async function handleSignAndAuthenticate() {
    if (!connectedAddress) {
      setError("Connect a wallet first.");
      return;
    }

    if (isUnsupportedEvmNetwork) {
      setError(
        "Unsupported EVM network. Switch to Ethereum, Arbitrum, Base, Optimism, Polygon, or Robinhood Chain.",
      );
      return;
    }

    setError(null);
    setStep("signing");

    try {
      const adapterChains = (
        selectedSolanaWallet?.adapter as unknown as {
          wallet?: { accounts?: Array<{ chains?: readonly string[] }> };
        }
      )?.wallet?.accounts?.[0]?.chains;
      let chainId =
        activeFamily === "solana"
          ? adapterChains?.includes("solana:devnet") &&
            !adapterChains?.includes("solana:mainnet")
            ? "solana:devnet"
            : "solana:mainnet"
          : String(evmChainId ?? 1);

      const requestNonce = async (targetChainId: string) => {
        const res = await fetch("/api/auth/wallet/nonce", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chainFamily: activeFamily,
            chainId: targetChainId,
            address: connectedAddress,
            purpose: mode,
          }),
        });
        const data = (await res.json()) as {
          nonce?: string;
          message?: string;
          error?: string;
        };
        return { ok: res.ok, data };
      };

      const initialNonce = await requestNonce(chainId);

      if (
        !initialNonce.ok ||
        !initialNonce.data.nonce ||
        !initialNonce.data.message
      ) {
        setError(
          initialNonce.data.error ??
            "Failed to create authentication challenge.",
        );
        setStep("connected");
        return;
      }
      let nonceData = initialNonce.data;
      let nonceMessage = initialNonce.data.message;

      let signature: string;
      if (activeFamily === "solana") {
        if (!signSolanaMessage) {
          setError("Connected Solana wallet does not support message signing.");
          setStep("connected");
          return;
        }
        try {
          const encoded = new TextEncoder().encode(nonceMessage);
          const sigBytes = await signSolanaMessage(encoded);
          signature = bs58.encode(sigBytes);
        } catch (signErr) {
          const msg = signErr instanceof Error ? signErr.message : "";
          if (chainId === "solana:mainnet" && /chain id does not match/i.test(msg)) {
            chainId = "solana:devnet";
            const retry = await requestNonce(chainId);
            if (!retry.ok || !retry.data.nonce || !retry.data.message) {
              setError(
                retry.data.error ?? "Failed to create authentication challenge.",
              );
              setStep("connected");
              return;
            }
            nonceData = retry.data;
            nonceMessage = retry.data.message;
            const encoded = new TextEncoder().encode(nonceMessage);
            const sigBytes = await signSolanaMessage(encoded);
            signature = bs58.encode(sigBytes);
          } else {
            throw signErr;
          }
        }
      } else {
        signature = await signEvmMessage({ message: nonceMessage });
      }

      const verifyEndpoint =
        mode === "link" ? "/api/profile/wallets" : "/api/auth/wallet/verify";

      const verifyRes = await fetch(verifyEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nonce: nonceData.nonce,
          chainFamily: activeFamily,
          chainId,
          address: connectedAddress,
          signature,
          walletProvider: selectedId,
        }),
      });

      const verifyData = (await verifyRes.json()) as {
        error?: string;
        needsOnboarding?: boolean;
      };

      if (!verifyRes.ok) {
        setError(verifyData.error ?? "Wallet verification failed.");
        setStep("connected");
        return;
      }

      setStep("verified");

      if (onSuccess) {
        onSuccess();
      }

      if (mode === "auth") {
        onClose();
        router.push(
          verifyData.needsOnboarding ? "/onboarding/profile" : "/dashboard",
        );
        router.refresh();
      } else {
        onClose();
        router.refresh();
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Signature request failed.";
      setError(
        msg.toLowerCase().includes("reject") ||
          msg.toLowerCase().includes("denied")
          ? "Signature cancelled. No changes were made."
          : msg,
      );
      setStep("connected");
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      badge={
        <Badge variant="emerald" dot className="font-mono text-[10px] uppercase tracking-[0.14em]">
          {mode === "link" ? "Link Wallet" : "Multi-Chain Auth"}
        </Badge>
      }
      title={
        mode === "link" ? "Link External Wallet" : "Connect Your Wallet"
      }
      description="Connect an existing wallet and sign a gas-free ownership message to continue."
      className="max-w-lg rounded-3xl"
    >
      {error ? (
        <GlassPanel
          variant="subtle"
          padding="sm"
          className="mb-4 rounded-2xl border-[#f25f6b]/40 bg-[#f25f6b]/12"
          role="alert"
        >
          <div className="flex items-start gap-2.5 text-xs text-[#ff9fa7]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        </GlassPanel>
      ) : null}

      {!isWalletConnected || step === "select" ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {WALLET_OPTIONS.map((option) => {
              const isSelected = selectedId === option.id;
              const installed = isOptionInstalled(option);

              return (
                <button
                  key={option.id}
                  type="button"
                  disabled={isConnecting}
                  onClick={() => handleConnect(option)}
                  className={`group relative flex flex-col items-center justify-center gap-2 rounded-2xl border p-4 text-center transition-all duration-150 cursor-pointer ${
                    isSelected
                      ? "border-[#19e6a2]/45 bg-[#19e6a2]/10 shadow-[inset_0_1px_0_rgba(124,248,208,0.22)]"
                      : "hafnir-glass-nested hover:border-[rgba(220,236,245,0.22)] hover:bg-white/[0.04]"
                  }`}
                >
                  {installed ? (
                    <span
                      title="Detected"
                      className="absolute right-2.5 top-2.5 h-1.5 w-1.5 rounded-full bg-[#19e6a2]"
                    />
                  ) : null}
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.04] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]">
                    <WalletIcon id={option.id} className="h-6 w-6" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#f4f8fa]">
                      {option.label}
                    </p>
                    <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#6d828e]">
                      {option.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="mt-5 flex flex-col gap-2.5">
            <Button
              variant="primary"
              size="lg"
              className="h-11 w-full rounded-full"
              isLoading={isConnecting}
              rightIcon={<ArrowRight className="h-4 w-4" />}
              onClick={() => {
                const chosen =
                  WALLET_OPTIONS.find((o) => o.id === selectedId) ??
                  WALLET_OPTIONS[0];
                void handleConnect(chosen);
              }}
            >
              Connect Wallet
            </Button>

            <button
              type="button"
              onClick={onClose}
              className="py-1.5 text-center text-xs font-medium text-[#96aab6] transition-colors hover:text-[#f4f8fa] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-4">
          <GlassPanel variant="nested" padding="md" className="rounded-2xl">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#19e6a2]/30 bg-[#19e6a2]/12">
                  <WalletIcon id={selectedId} className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-[#19e6a2]" />
                    <p className="text-xs font-semibold text-[#f4f8fa]">
                      {activeFamily.toUpperCase()} Connected
                    </p>
                  </div>
                  <p className="mt-0.5 font-mono text-xs text-[#96aab6]">
                    {connectedAddress ? shortenAddress(connectedAddress) : ""}
                  </p>
                </div>
              </div>

              <Button
                variant="ghost"
                size="sm"
                leftIcon={<LogOut className="h-3.5 w-3.5" />}
                onClick={handleDisconnect}
              >
                Disconnect
              </Button>
            </div>
          </GlassPanel>

          {isUnsupportedEvmNetwork ? (
            <GlassPanel
              variant="subtle"
              padding="sm"
              className="rounded-2xl border-[#f0b44c]/40 bg-[#f0b44c]/10"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[#f6cb78]">
                  Unsupported EVM network detected.
                </p>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="glass"
                    size="sm"
                    onClick={() => void handleSwitchEvmChain(1, "Ethereum")}
                  >
                    Ethereum
                  </Button>
                  <Button
                    variant="glass"
                    size="sm"
                    onClick={() =>
                      void handleSwitchEvmChain(
                        ROBINHOOD_CHAIN_ID,
                        "Robinhood Chain",
                      )
                    }
                  >
                    Robinhood Chain
                  </Button>
                </div>
              </div>
            </GlassPanel>
          ) : null}

          <GlassPanel variant="subtle" padding="sm" className="rounded-2xl">
            <div className="flex items-start gap-2.5 text-xs text-[#96aab6]">
              {step === "verified" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#19e6a2]" />
              ) : (
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#19e6a2]" />
              )}
              <span>
                {step === "signing"
                  ? "Approve the signature request in your wallet. No transaction or gas fee is required."
                  : step === "verified"
                    ? "Ownership verified. Preparing your HAFNIR session..."
                    : "Sign a one-time cryptographic challenge to prove wallet ownership."}
              </span>
            </div>
          </GlassPanel>

          <Button
            variant="primary"
            size="lg"
            className="h-11 w-full rounded-full"
            disabled={step === "signing" || step === "verified" || isUnsupportedEvmNetwork}
            onClick={handleSignAndAuthenticate}
            rightIcon={
              step === "signing" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowRight className="h-4 w-4" />
              )
            }
          >
            {step === "signing"
              ? "Waiting for Signature..."
              : mode === "link"
                ? "Sign & Link Wallet"
                : "Sign & Continue"}
          </Button>
        </div>
      )}
    </Modal>
  );
}
