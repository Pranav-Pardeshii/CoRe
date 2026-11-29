import { useId, useState } from "react";
import { formatAxisPercentile, formatPercentile } from "../lib/formatters";

export type SeriesMarker = "circle" | "square" | "diamond";

export interface CutoffSeries {
  id: string;
  label: string;
  color: string;
  dashArray?: string;
  marker: SeriesMarker;
  points: Record<number, number>;
}

interface CutoffLineChartProps {
  rounds: readonly number[];
  series: readonly CutoffSeries[];
  yDomain: readonly [number, number];
  referenceValue?: number;
  referenceLabel?: string;
  ariaLabel: string;
}

interface ActivePointState {
  seriesId: string;
  seriesLabel: string;
  color: string;
  round: number;
  value: number;
  x: number;
  y: number;
}

const VIEW_WIDTH = 560;
const VIEW_HEIGHT = 240;
const PLOT_LEFT = 58;
const PLOT_RIGHT = 20;
const PLOT_TOP = 16;
const PLOT_BOTTOM = 30;
const PLOT_WIDTH = VIEW_WIDTH - PLOT_LEFT - PLOT_RIGHT;
const PLOT_HEIGHT = VIEW_HEIGHT - PLOT_TOP - PLOT_BOTTOM;

function MarkerGlyph({
  marker,
  x,
  y,
  color,
  active,
}: {
  marker: SeriesMarker;
  x: number;
  y: number;
  color: string;
  active: boolean;
}) {
  const fill = active ? color : "#ffffff";
  const strokeWidth = active ? 2.5 : 2;
  if (marker === "square") {
    const size = active ? 8 : 7;
    return (
      <rect
        x={x - size / 2}
        y={y - size / 2}
        width={size}
        height={size}
        fill={fill}
        stroke={color}
        strokeWidth={strokeWidth}
        className="pointer-events-none"
      />
    );
  }
  if (marker === "diamond") {
    const r = active ? 5.5 : 4.5;
    const pts = `${x},${y - r} ${x + r},${y} ${x},${y + r} ${x - r},${y}`;
    return (
      <polygon
        points={pts}
        fill={fill}
        stroke={color}
        strokeWidth={strokeWidth}
        className="pointer-events-none"
      />
    );
  }
  return (
    <circle
      cx={x}
      cy={y}
      r={active ? 5 : 4}
      fill={fill}
      stroke={color}
      strokeWidth={strokeWidth}
      className="pointer-events-none"
    />
  );
}

function LegendSwatch({
  color,
  dashArray,
  marker,
}: {
  color: string;
  dashArray?: string;
  marker: SeriesMarker;
}) {
  return (
    <svg width="24" height="12" viewBox="0 0 24 12" aria-hidden="true" className="shrink-0">
      <line
        x1="1"
        y1="6"
        x2="23"
        y2="6"
        stroke={color}
        strokeWidth="2.25"
        strokeDasharray={dashArray}
      />
      <MarkerGlyph marker={marker} x={12} y={6} color={color} active={false} />
    </svg>
  );
}

export function CutoffLineChart({
  rounds,
  series,
  yDomain,
  referenceValue,
  referenceLabel = "Your %ile",
  ariaLabel,
}: CutoffLineChartProps) {
  const chartTitleId = useId();
  const [activePoint, setActivePoint] = useState<ActivePointState | null>(null);

  const [yMin, yMax] = yDomain;
  const ySpan = yMax > yMin ? yMax - yMin : 1;

  const getX = (roundIndex: number): number => {
    if (rounds.length <= 1) {
      return PLOT_LEFT + PLOT_WIDTH / 2;
    }
    return PLOT_LEFT + (roundIndex / (rounds.length - 1)) * PLOT_WIDTH;
  };

  const getY = (value: number): number => {
    const clamped = Math.min(yMax, Math.max(yMin, value));
    const ratio = (clamped - yMin) / ySpan;
    return PLOT_TOP + PLOT_HEIGHT - ratio * PLOT_HEIGHT;
  };

  const yTickCount = 4;
  const yTicks = Array.from({ length: yTickCount + 1 }, (_, i) => {
    const value = yMin + (i / yTickCount) * ySpan;
    return { value, y: getY(value) };
  });

  const showReference =
    referenceValue !== undefined && referenceValue >= yMin && referenceValue <= yMax;
  const referenceY = showReference ? getY(referenceValue) : 0;

  return (
    <div className="w-full select-none">
      <div className="relative w-full" onMouseLeave={() => setActivePoint(null)}>
        <svg
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          role="img"
          aria-labelledby={chartTitleId}
          className="h-auto w-full overflow-visible"
        >
          <title id={chartTitleId}>{ariaLabel}</title>

          {/* Horizontal gridlines and Y-axis labels */}
          {yTicks.map((tick, idx) => (
            <g key={idx}>
              <line
                x1={PLOT_LEFT}
                y1={tick.y}
                x2={PLOT_LEFT + PLOT_WIDTH}
                y2={tick.y}
                stroke="oklch(0.892 0.006 252)"
                strokeDasharray={idx === 0 ? undefined : "3 3"}
              />
              <text
                x={PLOT_LEFT - 8}
                y={tick.y + 4}
                textAnchor="end"
                className="fill-ink-secondary font-mono text-[11px]"
              >
                {formatAxisPercentile(tick.value)}
              </text>
            </g>
          ))}

          {/* Vertical gridlines and X-axis round ticks */}
          {rounds.map((round, idx) => {
            const x = getX(idx);
            return (
              <g key={round}>
                <line
                  x1={x}
                  y1={PLOT_TOP}
                  x2={x}
                  y2={PLOT_TOP + PLOT_HEIGHT}
                  stroke="oklch(0.930 0.004 252)"
                  strokeDasharray="3 3"
                />
                <text
                  x={x}
                  y={PLOT_TOP + PLOT_HEIGHT + 18}
                  textAnchor="middle"
                  className="fill-ink-secondary font-sans text-[11.5px] font-medium"
                >
                  R{round}
                </text>
              </g>
            );
          })}

          {/* Axes baselines */}
          <line
            x1={PLOT_LEFT}
            y1={PLOT_TOP}
            x2={PLOT_LEFT}
            y2={PLOT_TOP + PLOT_HEIGHT}
            stroke="oklch(0.785 0.010 252)"
          />
          <line
            x1={PLOT_LEFT}
            y1={PLOT_TOP + PLOT_HEIGHT}
            x2={PLOT_LEFT + PLOT_WIDTH}
            y2={PLOT_TOP + PLOT_HEIGHT}
            stroke="oklch(0.785 0.010 252)"
          />

          {/* Reference percentile line */}
          {showReference && (
            <g>
              <line
                x1={PLOT_LEFT}
                y1={referenceY}
                x2={PLOT_LEFT + PLOT_WIDTH}
                y2={referenceY}
                stroke="oklch(0.410 0.095 178)"
                strokeWidth="1.5"
                strokeDasharray="4 4"
              />
              <text
                x={PLOT_LEFT + PLOT_WIDTH - 4}
                y={referenceY > PLOT_TOP + 14 ? referenceY - 5 : referenceY + 12}
                textAnchor="end"
                className="fill-safe font-sans text-[10.5px] font-semibold"
              >
                {referenceLabel}
              </text>
            </g>
          )}

          {/* Data series lines & markers */}
          {series.map((s) => {
            const coords = rounds
              .map((round, idx) => {
                const value = s.points[round];
                if (value === undefined) return null;
                return { round, value, x: getX(idx), y: getY(value) };
              })
              .filter((pt): pt is NonNullable<typeof pt> => pt !== null);

            const pathD = coords
              .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
              .join(" ");

            return (
              <g key={s.id}>
                {coords.length >= 2 && (
                  <path
                    d={pathD}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={2.25}
                    strokeDasharray={s.dashArray}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {coords.map((pt) => {
                  const isActive =
                    activePoint?.seriesId === s.id && activePoint?.round === pt.round;
                  return (
                    <g key={`${s.id}-r${pt.round}`}>
                      <MarkerGlyph
                        marker={s.marker}
                        x={pt.x}
                        y={pt.y}
                        color={s.color}
                        active={isActive}
                      />
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={16}
                        fill="transparent"
                        tabIndex={0}
                        role="button"
                        aria-label={`${s.label}, Round ${pt.round}: ${formatPercentile(pt.value)}`}
                        onMouseEnter={() =>
                          setActivePoint({
                            seriesId: s.id,
                            seriesLabel: s.label,
                            color: s.color,
                            round: pt.round,
                            value: pt.value,
                            x: pt.x,
                            y: pt.y,
                          })
                        }
                        onFocus={() =>
                          setActivePoint({
                            seriesId: s.id,
                            seriesLabel: s.label,
                            color: s.color,
                            round: pt.round,
                            value: pt.value,
                            x: pt.x,
                            y: pt.y,
                          })
                        }
                        onBlur={() =>
                          setActivePoint((prev) =>
                            prev?.seriesId === s.id && prev?.round === pt.round ? null : prev,
                          )
                        }
                        onClick={() =>
                          setActivePoint((prev) =>
                            prev?.seriesId === s.id && prev?.round === pt.round
                              ? null
                              : {
                                  seriesId: s.id,
                                  seriesLabel: s.label,
                                  color: s.color,
                                  round: pt.round,
                                  value: pt.value,
                                  x: pt.x,
                                  y: pt.y,
                                },
                          )
                        }
                        className="cursor-pointer outline-none"
                      />
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>

        {/* Non-clipped accessible tooltip */}
        {activePoint && (() => {
          const isHighY = activePoint.y < VIEW_HEIGHT * 0.35;
          const leftPct = (activePoint.x / VIEW_WIDTH) * 100;
          const topPct = isHighY
            ? Math.min(94, ((activePoint.y + 12) / VIEW_HEIGHT) * 100)
            : Math.max(6, ((activePoint.y - 12) / VIEW_HEIGHT) * 100);
          const xAlignClass =
            activePoint.x < VIEW_WIDTH * 0.35
              ? "translate-x-0"
              : activePoint.x > VIEW_WIDTH * 0.65
                ? "-translate-x-full"
                : "-translate-x-1/2";
          const yAlignClass = isHighY ? "translate-y-2" : "-translate-y-full";

          return (
            <div
              role="status"
              style={{
                left: `${leftPct}%`,
                top: `${topPct}%`,
              }}
              className={`pointer-events-none absolute z-20 max-w-[260px] rounded-[4px] border border-rule-strong bg-surface px-2.5 py-1.5 text-[12px] shadow-md ${xAlignClass} ${yAlignClass}`}
            >
              <div className="flex items-center gap-1.5 font-medium text-ink">
                <span
                  className="inline-block h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: activePoint.color }}
                />
                <span className="truncate">
                  {activePoint.seriesLabel} · R{activePoint.round}
                </span>
              </div>
              <div className="tabular-nums mt-0.5 font-mono text-[12.5px] font-semibold text-ink">
                {formatPercentile(activePoint.value)}
              </div>
            </div>
          );
        })()}
      </div>

      {/* Legend */}
      <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[12px] text-ink-secondary">
        {series.map((s) => (
          <span key={s.id} className="inline-flex items-center gap-1.5">
            <LegendSwatch color={s.color} dashArray={s.dashArray} marker={s.marker} />
            <span>{s.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
