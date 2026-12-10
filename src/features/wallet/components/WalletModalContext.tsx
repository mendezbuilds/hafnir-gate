"use client";

import { createContext, useContext } from "react";

export interface WalletModalContextValue {
  openWalletModal: (options?: {
    mode?: "auth" | "link";
    onSuccess?: () => void;
  }) => void;
  closeWalletModal: () => void;
}

export const WalletModalContext = createContext<WalletModalContextValue | null>(
  null,
);

export function useWalletModal(): WalletModalContextValue {
  const ctx = useContext(WalletModalContext);
  if (!ctx) {
    throw new Error("useWalletModal must be used inside WalletProviders");
  }
  return ctx;
}

export function useOptionalWalletModal(): WalletModalContextValue | null {
  return useContext(WalletModalContext);
}
