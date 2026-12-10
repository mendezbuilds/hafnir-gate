"use client";

import { create } from "zustand";

export type ChainFilter = "all" | "evm" | "solana";

interface DashboardUiState {
  chainFilter: ChainFilter;
  hideBalances: boolean;
  setChainFilter: (filter: ChainFilter) => void;
  toggleHideBalances: () => void;
}

export const useDashboardStore = create<DashboardUiState>((set) => ({
  chainFilter: "all",
  hideBalances: false,
  setChainFilter: (chainFilter) => set({ chainFilter }),
  toggleHideBalances: () =>
    set((state) => ({ hideBalances: !state.hideBalances })),
}));
