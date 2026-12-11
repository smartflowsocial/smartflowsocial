import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { postAgeRows } from "./post-age";

export default function PostAgeChart({
  rows,
  horizon,
  unit,
  compare = false,
}: {
  rows: Array<
    ReturnType<typeof postAgeRows>[number] & { second?: number | null }
  >;
  horizon: 48 | 720;
  unit: string;
  compare?: boolean;
}) {
  const scale = horizon === 48 ? 1 : 24;
  const ticks = horizon === 48 ? [6, 12, 24, 36, 48] : [24, 168, 336, 504, 720];
  const label = (hour: number) => `${hour / scale}${scale === 1 ? "h" : "d"}`;
  return (
    <div className="h-56 w-full min-w-0 sm:h-64">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <ComposedChart
          data={rows}
          margin={{ top: 8, right: 12, bottom: 4, left: 0 }}
          accessibilityLayer
        >
          <CartesianGrid vertical={false} stroke="var(--color-border)" />
          <XAxis
            dataKey="hour"
            type="number"
            domain={[scale, horizon]}
            ticks={ticks}
            tickFormatter={label}
            fontSize={11}
            stroke="var(--color-text-secondary)"
            tickLine={false}
          />
          <YAxis
            width={40}
            domain={[0, "auto"]}
            fontSize={11}
            stroke="var(--color-text-secondary)"
            tickLine={false}
          />
          <Tooltip
            labelFormatter={(hour) =>
              `${label(Number(hour))} after publication`
            }
            contentStyle={{
              background: "var(--color-surface)",
              borderColor: "var(--color-border)",
              borderRadius: "0.5rem",
              color: "var(--color-text)",
              fontSize: "0.75rem",
            }}
          />
          {compare ? (
            <Line
              dataKey="second"
              name="Second note"
              unit={` ${unit}`}
              stroke="var(--color-chart-2)"
              strokeDasharray="5 5"
              strokeWidth={2}
              dot={{ r: 2, strokeWidth: 0, fill: "var(--color-chart-2)" }}
              connectNulls={false}
              isAnimationActive={false}
            />
          ) : (
            <>
              <Area
                dataKey="range"
                name="Middle half of earlier notes"
                unit={` ${unit}`}
                fill="var(--color-brand)"
                fillOpacity={0.18}
                stroke="none"
                connectNulls={false}
                isAnimationActive={false}
              />
              <Line
                dataKey="typical"
                name="Earlier-note median"
                unit={` ${unit}`}
                stroke="var(--color-text-secondary)"
                strokeDasharray="5 5"
                strokeWidth={2}
                dot={false}
                connectNulls={false}
                isAnimationActive={false}
              />
            </>
          )}
          <Line
            dataKey="value"
            name={compare ? "First note" : "This note"}
            unit={` ${unit}`}
            stroke="var(--color-brand-strong)"
            strokeWidth={2.5}
            dot={{ r: 2, strokeWidth: 0, fill: "var(--color-brand-strong)" }}
            connectNulls={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
