"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button, GlassPanel } from "@/components/ui";
import type {
  TraderHistoryQuery,
  TraderHistoryResponse,
  TraderOverviewResponse,
} from "@/lib/services/trader-overview";
import { TraderHistorySection } from "./TraderHistorySection";
import { TraderOverviewSection } from "./TraderOverviewSection";

const DEFAULT_FILTERS: TraderHistoryQuery = {
  page: 1,
  limit: 20,
  network: "all",
  product: "all",
  side: "all",
  status: "confirmed",
  sort: "newest",
};

async function fetchOverviewPayload(): Promise<TraderOverviewResponse> {
  const res = await fetch("/api/trader/overview", { cache: "no-store" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(body?.error ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as TraderOverviewResponse;
}

async function fetchHistoryPayload(
  q: TraderHistoryQuery,
): Promise<TraderHistoryResponse> {
  const sp = new URLSearchParams({
    page: String(q.page),
    limit: String(q.limit),
    network: q.network,
    product: q.product,
    side: q.side,
    status: q.status,
    sort: q.sort,
  });
  const res = await fetch(`/api/trader/history?${sp.toString()}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(body?.error ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as TraderHistoryResponse;
}

export function TraderDashboardClient() {
  const [overview, setOverview] = useState<TraderOverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [history, setHistory] = useState<TraderHistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [filters, setFilters] = useState<TraderHistoryQuery>(DEFAULT_FILTERS);

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const data = await fetchOverviewPayload();
      setOverview(data);
    } catch (err) {
      setOverviewError(
        err instanceof Error ? err.message : "Failed to load trader overview",
      );
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async (q: TraderHistoryQuery) => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const data = await fetchHistoryPayload(q);
      setHistory(data);
    } catch (err) {
      setHistoryError(
        err instanceof Error ? err.message : "Failed to load trader history",
      );
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchOverviewPayload()
      .then((data) => {
        if (!cancelled) {
          setOverview(data);
          setOverviewError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setOverviewError(
            err instanceof Error ? err.message : "Failed to load trader overview",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setOverviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchHistoryPayload(filters)
      .then((data) => {
        if (!cancelled) {
          setHistory(data);
          setHistoryError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setHistoryError(
            err instanceof Error ? err.message : "Failed to load trader history",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filters]);

  const handleChangeFilters = useCallback(
    (patch: Partial<TraderHistoryQuery>) => {
      setHistoryLoading(true);
      setHistoryError(null);
      setFilters((prev) => ({ ...prev, ...patch }));
    },
    [],
  );

  const handleRefreshAll = useCallback(() => {
    void loadOverview();
    void loadHistory(filters);
  }, [filters, loadHistory, loadOverview]);

  return (
    <PageContainer className="space-y-6">
      <PageHeader
        title="Trader Overview & History"
        description="Verified trading volume, fee accounting, and execution history across Solana and Robinhood Chain"
        actions={
          <Button
            size="sm"
            variant="glass"
            onClick={handleRefreshAll}
            isLoading={overviewLoading || historyLoading}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        }
      />

      {overviewError ? (
        <GlassPanel className="flex flex-wrap items-center justify-between gap-3 border-[#f25f6b]/30 bg-[#f25f6b]/10 text-xs text-[#ff8a93]">
          <span>{overviewError}</span>
          <Button size="sm" variant="glass" onClick={loadOverview}>
            Retry Overview
          </Button>
        </GlassPanel>
      ) : null}

      <TraderOverviewSection overview={overview} loading={overviewLoading} />

      <TraderHistorySection
        history={history}
        filters={filters}
        loading={historyLoading}
        error={historyError}
        onChangeFilters={handleChangeFilters}
        onRetry={() => void loadHistory(filters)}
      />
    </PageContainer>
  );
}
