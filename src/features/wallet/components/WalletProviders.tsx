"use client";

import { useMemo, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  ConnectionProvider,
  WalletProvider,
} from "@solana/wallet-adapter-react";
import {
  PhantomWalletAdapter,
  SolflareWalletAdapter,
} from "@solana/wallet-adapter-wallets";
import { WagmiProvider } from "wagmi";
import { wagmiConfig } from "@/features/wallet/config/wagmi";
import { getSolanaBrowserRpcUrl } from "@/features/wallet/lib/solana-rpc";
import { ConnectWalletModal } from "./ConnectWalletModal";
import {
  UnifiedWalletBridge,
  useOptionalUnifiedWallet,
  type UnifiedWalletState,
} from "./UnifiedWalletContext";
import {
  WalletModalContext,
  useWalletModal,
  type WalletModalContextValue,
} from "./WalletModalContext";

export { useOptionalUnifiedWallet, useWalletModal, type UnifiedWalletState };

export function WalletProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"auth" | "link">("auth");
  const [onSuccessCb, setOnSuccessCb] = useState<(() => void) | undefined>(
    undefined,
  );

  const solanaEndpoint = useMemo(
    () => getSolanaBrowserRpcUrl("mainnet-beta"),
    [],
  );
  const solanaWallets = useMemo(
    () => [new PhantomWalletAdapter(), new SolflareWalletAdapter()],
    [],
  );

  const contextValue = useMemo<WalletModalContextValue>(
    () => ({
      openWalletModal: (options) => {
        setModalMode(options?.mode ?? "auth");
        setOnSuccessCb(() => options?.onSuccess);
        setModalOpen(true);
      },
      closeWalletModal: () => setModalOpen(false),
    }),
    [],
  );

  return (
    <WagmiProvider config={wagmiConfig} reconnectOnMount={true}>
      <QueryClientProvider client={queryClient}>
        <ConnectionProvider endpoint={solanaEndpoint}>
          <WalletProvider wallets={solanaWallets} autoConnect={true}>
            <UnifiedWalletBridge>
              <WalletModalContext.Provider value={contextValue}>
                {children}
                {modalOpen ? (
                  <ConnectWalletModal
                    open={modalOpen}
                    onClose={() => setModalOpen(false)}
                    mode={modalMode}
                    onSuccess={onSuccessCb}
                  />
                ) : null}
              </WalletModalContext.Provider>
            </UnifiedWalletBridge>
          </WalletProvider>
        </ConnectionProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
