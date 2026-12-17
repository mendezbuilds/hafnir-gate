import { describe, expect, it } from "vitest";
import {
  formatCompactUsd,
  formatCount,
  formatDetailUsd,
  formatDiscoveryAge,
  formatSignedPct,
  formatTrenchesTokenIdentity,
} from "../lib/trenches-card-format";

describe("trenches-card-format", () => {
  it("formats unavailable numeric USD metrics as $0.00 while preserving valid values", () => {
    expect(formatCompactUsd(null)).toBe("$0.00");
    expect(formatCompactUsd(undefined)).toBe("$0.00");
    expect(formatCompactUsd(Number.NaN)).toBe("$0.00");
    expect(formatCompactUsd(Number.POSITIVE_INFINITY)).toBe("$0.00");
    expect(formatCompactUsd(Number.NEGATIVE_INFINITY)).toBe("$0.00");
    expect(formatCompactUsd(0)).toBe("$0.00");
    expect(formatCompactUsd(0.000123)).toBe("$0.000123");
    expect(formatCompactUsd(1_500_000)).toBe("$1.50M");

    expect(formatDetailUsd(null)).toBe("$0.00");
    expect(formatDetailUsd(undefined)).toBe("$0.00");
    expect(formatDetailUsd(Number.NaN)).toBe("$0.00");
    expect(formatDetailUsd(Number.POSITIVE_INFINITY)).toBe("$0.00");
    expect(formatDetailUsd(0)).toBe("$0.00");
    expect(formatDetailUsd(12.34)).toBe("$12.34");
  });

  it("formats unavailable 24h percentage as +0.0% and preserves positive and negative values", () => {
    expect(formatSignedPct(null)).toBe("+0.0%");
    expect(formatSignedPct(undefined)).toBe("+0.0%");
    expect(formatSignedPct(Number.NaN)).toBe("+0.0%");
    expect(formatSignedPct(Number.POSITIVE_INFINITY)).toBe("+0.0%");
    expect(formatSignedPct(0)).toBe("+0.0%");
    expect(formatSignedPct(18.42)).toBe("+18.4%");
    expect(formatSignedPct(-12.34)).toBe("-12.3%");
  });

  it("formats unavailable buy/sell counts as 0 and never renders — while preserving valid counts", () => {
    expect(formatCount(null)).toBe("0");
    expect(formatCount(undefined)).toBe("0");
    expect(formatCount(Number.NaN)).toBe("0");
    expect(formatCount(Number.POSITIVE_INFINITY)).toBe("0");
    expect(formatCount(Number.NEGATIVE_INFINITY)).toBe("0");
    expect(formatCount(0)).toBe("0");
    expect(formatCount(1234)).toBe("1,234");
  });

  it("keeps Age formatting unchanged (returns — when unavailable)", () => {
    expect(formatDiscoveryAge(null)).toBe("—");
    expect(formatDiscoveryAge(undefined)).toBe("—");
    expect(formatDiscoveryAge(Number.NaN)).toBe("—");
  });

  it("formats placeholder Unknown Token / UNKNOWN without rendering Unknown TokenUNKNOWN", () => {
    expect(
      formatTrenchesTokenIdentity({
        name: "Unknown Token",
        symbol: "UNKNOWN",
        address: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
      }),
    ).toEqual({
      displayName: "7xKX…gAsU",
      displaySymbol: "Pending",
      isPendingMetadata: true,
    });

    expect(
      formatTrenchesTokenIdentity({
        name: "Hafnir Cat",
        symbol: "HCAT",
        address: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
      }),
    ).toEqual({
      displayName: "Hafnir Cat",
      displaySymbol: "HCAT",
      isPendingMetadata: false,
    });
  });
});
