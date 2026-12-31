"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Clock, Gift } from "lucide-react";

interface TradeRewardEarnedBadgeProps {
  chainFamily: "solana" | "evm";
  executionId: string;
}

type RewardState =
  | { status: "loading" }
  | { status: "earned"; amountUsd: string }
  | { status: "pending" }
  | { status: "none" };

/**
 * Fetches the signed-in user's actual Trader Rewards row for a confirmed trade.
 * Never guesses an amount; held-for-review and processing rows show "pending".
 */
export function TradeRewardEarnedBadge({
  chainFamily,
  executionId,
}: TradeRewardEarnedBadgeProps) {
  const [state, setState] = useState<RewardState>({ status: "loading" });

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ chainFamily, executionId });
    fetch(`/api/rewards/by-execution?${params.toString()}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          setState({ status: "pending" });
          return;
        }
        const json = (await res.json()) as {
          status?: string;
          amountUsd?: string | null;
        };
        if (json.status === "earned" && json.amountUsd) {
          setState({ status: "earned", amountUsd: json.amountUsd });
        } else if (json.status === "none") {
          setState({ status: "none" });
        } else {
          setState({ status: "pending" });
        }
      })
      .catch(() => {
        if (active) setState({ status: "pending" });
      });
    return () => {
      active = false;
    };
  }, [chainFamily, executionId]);

  if (state.status === "none") return null;

  if (state.status === "earned") {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-[#19e6a2]/30 bg-[#19e6a2]/10 px-2.5 py-1.5 text-[11px] text-[#84fbe0]">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Gift className="h-3.5 w-3.5 text-[#19e6a2]" />
          You earned <strong className="font-mono">${state.amountUsd}</strong> in Trader Rewards
        </span>
        <Link href="/rewards" className="font-mono text-[10px] underline">
          Rewards
        </Link>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-[#96aab6]">
      <span className="inline-flex items-center gap-1.5">
        <Clock className="h-3.5 w-3.5 text-[#84fbe0]" />
        {state.status === "loading"
          ? "Checking Trader Rewards…"
          : "Trader Rewards pending — check Rewards shortly."}
      </span>
      <Link href="/rewards" className="font-mono text-[10px] text-[#84fbe0] underline">
        View
      </Link>
    </div>
  );
}
