"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  getCapabilityUnavailableReason,
  isEcosystemSupported,
  listEnabledEcosystems,
  MARKET_ECOSYSTEMS,
  supportsCapability,
  type EcosystemDefinition,
  type EcosystemId,
  type MarketCapability,
} from "@/lib/market-engine";

export type NetworkHealthStatus = "live" | "degraded" | "unavailable" | "unknown";

export interface NetworkHealthEntry {
  status: NetworkHealthStatus;
  reason: string | null;
}

export interface GlobalNetworkContextValue {
  activeNetwork: EcosystemId;
  definition: EcosystemDefinition;
  networks: EcosystemDefinition[];
  healthByNetwork: Record<EcosystemId, NetworkHealthEntry>;
  isSaving: boolean;
  setActiveNetwork: (network: EcosystemId) => void;
  supports: (capability: MarketCapability) => boolean;
  unavailableReason: (capability: MarketCapability) => string;
}

const STORAGE_KEY = "hafnir.activeNetwork";

const DEFAULT_HEALTH: Record<EcosystemId, NetworkHealthEntry> = {
  all: { status: "unknown", reason: null },
  solana: { status: "unknown", reason: null },
  robinhood: { status: "unknown", reason: null },
  hyperliquid: { status: "unknown", reason: null },
};

const GlobalNetworkContext = createContext<GlobalNetworkContextValue | null>(
  null,
);

interface HealthProbeResponse {
  providerStatus?: {
    robinhood?: { status: "live" | "unavailable"; reason: string | null } | null;
    solana?: { status: "live" | "unavailable"; reason: string | null } | null;
    hyperliquid?: {
      status: "live" | "unavailable";
      reason: string | null;
    } | null;
  };
}

const HEALTH_CLIENT_TTL_MS = 30_000;
let cachedHealthProbe: { value: HealthProbeResponse; expiresAt: number } | null =
  null;
let inFlightHealthProbe: Promise<HealthProbeResponse | null> | null = null;

async function fetchLightweightHealthProbe(): Promise<HealthProbeResponse | null> {
  const now = Date.now();
  if (cachedHealthProbe && cachedHealthProbe.expiresAt > now) {
    return cachedHealthProbe.value;
  }
  if (inFlightHealthProbe) {
    return inFlightHealthProbe;
  }

  inFlightHealthProbe = fetch("/api/markets/health")
    .then((res) => (res.ok ? (res.json() as Promise<HealthProbeResponse>) : null))
    .then((data) => {
      if (data) {
        cachedHealthProbe = {
          value: data,
          expiresAt: Date.now() + HEALTH_CLIENT_TTL_MS,
        };
      }
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inFlightHealthProbe = null;
    });

  return inFlightHealthProbe;
}

export function GlobalNetworkProvider({
  children,
  initialNetwork = "all",
  isAuthenticated = false,
}: {
  children: ReactNode;
  initialNetwork?: string | null;
  isAuthenticated?: boolean;
}) {
  const normalizedInitial: EcosystemId =
    initialNetwork && isEcosystemSupported(initialNetwork)
      ? initialNetwork
      : "all";

  const [activeNetwork, setActiveNetworkState] =
    useState<EcosystemId>(normalizedInitial);
  const [healthProbe, setHealthProbe] = useState<HealthProbeResponse | null>(
    null,
  );
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchLightweightHealthProbe()
      .then((data) => {
        if (!cancelled && data) setHealthProbe(data);
      })
      .catch(() => {
        // Non-fatal: health falls back to unknown
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const setActiveNetwork = useCallback(
    (next: EcosystemId) => {
      if (!isEcosystemSupported(next)) return;
      setActiveNetworkState(next);
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Ignore storage errors
      }
      if (isAuthenticated) {
        setIsSaving(true);
        fetch("/api/markets/preferences", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ preferredMarketChain: next }),
        })
          .catch(() => {
            // Non-fatal preference sync error
          })
          .finally(() => {
            setIsSaving(false);
          });
      }
    },
    [isAuthenticated],
  );

  const healthByNetwork = useMemo<Record<EcosystemId, NetworkHealthEntry>>(() => {
    const p = healthProbe?.providerStatus;
    if (!p) return DEFAULT_HEALTH;

    const sol: NetworkHealthEntry = p.solana
      ? { status: p.solana.status, reason: p.solana.reason }
      : { status: "unknown", reason: null };
    const rh: NetworkHealthEntry = p.robinhood
      ? { status: p.robinhood.status, reason: p.robinhood.reason }
      : { status: "unknown", reason: null };
    const hl: NetworkHealthEntry = p.hyperliquid
      ? { status: p.hyperliquid.status, reason: p.hyperliquid.reason }
      : { status: "unknown", reason: null };

    const statuses = [sol.status, rh.status, hl.status];
    const allLive = statuses.every((s) => s === "live");
    const anyLive = statuses.some((s) => s === "live");
    const allStatus: NetworkHealthStatus = allLive
      ? "live"
      : anyLive
        ? "degraded"
        : "unavailable";

    return {
      all: {
        status: allStatus,
        reason: allLive ? null : "One or more ecosystem feeds are degraded",
      },
      solana: sol,
      robinhood: rh,
      hyperliquid: hl,
    };
  }, [healthProbe]);

  const value = useMemo<GlobalNetworkContextValue>(
    () => ({
      activeNetwork,
      definition: MARKET_ECOSYSTEMS[activeNetwork],
      networks: listEnabledEcosystems(),
      healthByNetwork,
      isSaving,
      setActiveNetwork,
      supports: (cap) => supportsCapability(activeNetwork, cap),
      unavailableReason: (cap) =>
        getCapabilityUnavailableReason(activeNetwork, cap),
    }),
    [activeNetwork, healthByNetwork, isSaving, setActiveNetwork],
  );

  return (
    <GlobalNetworkContext.Provider value={value}>
      {children}
    </GlobalNetworkContext.Provider>
  );
}

/**
 * Returns the active global network context, or a safe standalone fallback
 * when a component is rendered in isolation outside AppShell (e.g. unit tests).
 */
export function useGlobalNetwork(
  fallbackNetwork: EcosystemId = "all",
): GlobalNetworkContextValue {
  const ctx = useContext(GlobalNetworkContext);
  const [localNetwork, setLocalNetwork] = useState<EcosystemId>(fallbackNetwork);

  return useMemo(() => {
    if (ctx) return ctx;
    return {
      activeNetwork: localNetwork,
      definition: MARKET_ECOSYSTEMS[localNetwork],
      networks: listEnabledEcosystems(),
      healthByNetwork: DEFAULT_HEALTH,
      isSaving: false,
      setActiveNetwork: setLocalNetwork,
      supports: (cap) => supportsCapability(localNetwork, cap),
      unavailableReason: (cap) =>
        getCapabilityUnavailableReason(localNetwork, cap),
    };
  }, [ctx, localNetwork]);
}
