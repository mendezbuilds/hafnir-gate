"use client";

import {
  createContext,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import type { PublicKey } from "@solana/web3.js";
import { useAccount } from "wagmi";
import { ROBINHOOD_MAINNET_CHAIN_ID } from "@/lib/networks/registry";

export interface UnifiedWalletState {
  solanaPublicKey: PublicKey | null;
  solanaAddress: string | null;
  solanaConnected: boolean;
  solanaConnecting: boolean;
  solanaWalletName: string | null;
  evmAddress: string | null;
  evmConnected: boolean;
  evmConnecting: boolean;
  evmChainId: number | null;
  evmOnRobinhood: boolean;
  anyConnected: boolean;
}

const UnifiedWalletContext = createContext<UnifiedWalletState | null>(null);

export function UnifiedWalletBridge({ children }: { children: ReactNode }) {
  const {
    publicKey,
    connected: solConnected,
    connecting: solConnecting,
    wallet: solWallet,
  } = useWallet();
  const {
    address: evmRawAddress,
    isConnected: evmRawConnected,
    isConnecting: evmConnecting,
    chainId: evmRawChainId,
  } = useAccount();

  const value = useMemo<UnifiedWalletState>(() => {
    const solPubkey = publicKey ?? solWallet?.adapter?.publicKey ?? null;
    const isSolConnected =
      Boolean(solPubkey) &&
      (solConnected || Boolean(solWallet?.adapter?.connected));
    const solAddress = isSolConnected && solPubkey ? solPubkey.toBase58() : null;

    const evmAddr = evmRawConnected && evmRawAddress ? evmRawAddress : null;
    const isEvmConnected = Boolean(evmAddr);
    const evmChainId =
      typeof evmRawChainId === "number" ? evmRawChainId : null;

    return {
      solanaPublicKey: isSolConnected ? solPubkey : null,
      solanaAddress: solAddress,
      solanaConnected: isSolConnected,
      solanaConnecting: solConnecting,
      solanaWalletName: solWallet?.adapter?.name ?? null,
      evmAddress: evmAddr,
      evmConnected: isEvmConnected,
      evmConnecting,
      evmChainId,
      evmOnRobinhood: isEvmConnected && evmChainId === ROBINHOOD_MAINNET_CHAIN_ID,
      anyConnected: isSolConnected || isEvmConnected,
    };
  }, [
    publicKey,
    solConnected,
    solConnecting,
    solWallet,
    evmRawAddress,
    evmRawConnected,
    evmConnecting,
    evmRawChainId,
  ]);

  return (
    <UnifiedWalletContext.Provider value={value}>
      {children}
    </UnifiedWalletContext.Provider>
  );
}

export function useOptionalUnifiedWallet(): UnifiedWalletState | null {
  return useContext(UnifiedWalletContext);
}
