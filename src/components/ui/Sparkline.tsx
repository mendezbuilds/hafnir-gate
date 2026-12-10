import { useId } from "react";
import { cn } from "@/lib/utils";

export interface SparklineProps {
  points?: number[];
  tone?: "positive" | "negative" | "neutral";
  height?: number;
  className?: string;
}

/**
 * Lightweight SVG area-line sparkline for KPI cards and market telemetry.
 */
export function Sparkline({
  points = [18, 22, 19, 28, 26, 35, 33, 44, 41, 52],
  tone = "positive",
  height = 44,
  className,
}: SparklineProps) {
  const gradId = useId();
  const width = 180;
  const safePoints = points.length >= 2 ? points : [0, 0];
  const min = Math.min(...safePoints);
  const max = Math.max(...safePoints);
  const range = max - min || 1;

  const coords = safePoints.map((val, idx) => {
    const x = (idx / (safePoints.length - 1)) * width;
    const y = height - 4 - ((val - min) / range) * (height - 10);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const linePath = `M ${coords.join(" L ")}`;
  const areaPath = `${linePath} L ${width},${height} L 0,${height} Z`;

  const stroke =
    tone === "negative"
      ? "#f25f6b"
      : tone === "neutral"
        ? "#5e727e"
        : "#3ef58a";

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className={cn("w-full overflow-visible", className)}
      style={{ height }}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.32" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={stroke}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
