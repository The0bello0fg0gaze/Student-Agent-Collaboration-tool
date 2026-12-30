import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import type { AtlasGraph, AtlasSelection } from "../../atlas/buildAtlasGraph";
import {
  describeArcPath,
  describeCirclePath,
  describeSweepChord,
  labelAlignment,
} from "../../atlas/geometry";
import type { AtlasLayers } from "../../store/preferences";
import { initials } from "../../utils/format";

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

interface TooltipInfo {
  x: number;
  y: number;
  title: string;
  subtitle: string;
  badge?: string;
  accent?: "conflict" | "contract" | "normal";
}

interface RadialAtlasProps {
  graph: AtlasGraph;
  layers: AtlasLayers;
  camera: CameraState;
  onCameraChange: (cam: CameraState) => void;
  onSelect: (sel: AtlasSelection) => void;
  highlightedId?: string | null;
}

function stripStrokeColor(status: string): string {
  switch (status) {
    case "blocked":
    case "blocker":
      return "var(--conflict)";
    case "claimed":
    case "claim":
      return "var(--accent)";
    case "in_review":
    case "handoff":
      return "var(--warning)";
    case "done":
    case "release":
      return "var(--success)";
    default:
      return "var(--text-muted)";
  }
}

export function RadialAtlas({
  graph,
  layers,
  camera,
  onCameraChange,
  onSelect,
  highlightedId,
}: RadialAtlasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number; moved: boolean }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
    moved: false,
  });

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<TooltipInfo | null>(null);

  const activeFocusId = hoveredId ?? highlightedId ?? null;

  // Build adjacency map for fast hover-isolation highlighting
  const relatedSet = useMemo(() => {
    if (!activeFocusId) return null;
    const set = new Set<string>([activeFocusId]);
    for (const c of graph.chords) {
      if (c.fromId === activeFocusId || c.toId === activeFocusId || c.id === activeFocusId) {
        set.add(c.id);
        set.add(c.fromId);
        set.add(c.toId);
      }
    }
    for (const cl of graph.clusters) {
      if (cl.id === activeFocusId) {
        for (const s of cl.strips) set.add(s.id);
        for (const h of cl.hubNodes) {
          set.add(h.id);
          for (const c of graph.chords) {
            if (c.fromId === h.id || c.toId === h.id) {
              set.add(c.id);
              set.add(c.fromId);
              set.add(c.toId);
            }
          }
        }
      }
      for (const s of cl.strips) {
        if (s.id === activeFocusId || s.nodeIds.includes(activeFocusId)) {
          set.add(s.id);
          set.add(cl.id);
        }
      }
      for (const h of cl.hubNodes) {
        if (h.id === activeFocusId) {
          set.add(cl.id);
        }
      }
    }
    for (const av of graph.avatars) {
      if (av.id === activeFocusId) {
        for (const cid of av.connectedIds) {
          set.add(cid);
          for (const c of graph.chords) {
            if (c.fromId === cid || c.toId === cid) {
              set.add(c.id);
              set.add(c.fromId);
              set.add(c.toId);
            }
          }
        }
      } else if (av.connectedIds.includes(activeFocusId)) {
        set.add(av.id);
      }
    }
    return set;
  }, [activeFocusId, graph]);

  const opacityFor = (id: string, base = 1): number => {
    if (!relatedSet) return base;
    return relatedSet.has(id) ? Math.min(1, base + 0.15) : 0.12;
  };

  // Prevent browser page scroll when zooming inside the Atlas
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const stopWheel = (e: globalThis.WheelEvent) => e.preventDefault();
    el.addEventListener("wheel", stopWheel, { passive: false });
    return () => el.removeEventListener("wheel", stopWheel);
  }, []);

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const pointerX = e.clientX - rect.left - rect.width / 2;
    const pointerY = e.clientY - rect.top - rect.height / 2;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextZoom = Math.max(0.4, Math.min(4.0, camera.zoom * factor));
    const scaleRatio = nextZoom / camera.zoom;
    onCameraChange({
      zoom: Number(nextZoom.toFixed(3)),
      x: pointerX - (pointerX - camera.x) * scaleRatio,
      y: pointerY - (pointerY - camera.y) * scaleRatio,
    });
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Ignore drags initiated directly on interactive SVG buttons/nodes
    if ((e.target as Element).closest?.("[data-interactive='true']")) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: camera.x,
      origY: camera.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragRef.current.moved = true;
      onCameraChange({
        ...camera,
        x: dragRef.current.origX + dx,
        y: dragRef.current.origY + dy,
      });
    }
    if (tooltip) {
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect) {
        setTooltip((t) =>
          t ? { ...t, x: e.clientX - rect.left, y: e.clientY - rect.top } : null,
        );
      }
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current.active) {
      dragRef.current.active = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if already released.
      }
    }
  };

  const showTip = (e: ReactPointerEvent<SVGElement>, info: Omit<TooltipInfo, "x" | "y">) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setTooltip({
      ...info,
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    });
  };

  const clearHover = () => {
    setHoveredId(null);
    setTooltip(null);
  };

  const contractPathD = useMemo(
    () => describeCirclePath(graph.cx, graph.cy, graph.radii.contractRing),
    [graph.cx, graph.cy, graph.radii.contractRing],
  );

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onDoubleClick={(e) => {
        if (!(e.target as Element).closest?.("[data-interactive='true']")) {
          onCameraChange({ x: 0, y: 0, zoom: 1 });
        }
      }}
      className="relative h-full w-full overflow-hidden select-none"
      style={{
        cursor: dragRef.current.active ? "grabbing" : "grab",
        background:
          "radial-gradient(circle at 50% 48%, rgba(237,232,223,0.035) 0%, transparent 56%)",
      }}
    >
      <svg
        viewBox="0 0 1280 1000"
        className="h-full w-full"
        aria-label="Agentic Work Board Radial Command Atlas"
      >
        <defs>
          <path id="atlas-contract-circle" d={contractPathD} />
          <filter id="conflict-glow" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="3.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <g
          style={{
            transform: `translate(${graph.cx}px, ${graph.cy}px) translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom}) translate(-${graph.cx}px, -${graph.cy}px)`,
            transition: dragRef.current.active ? "none" : "transform 110ms ease-out",
          }}
        >
          {/* Subtle architectural concentric guide rings */}
          <circle
            cx={graph.cx}
            cy={graph.cy}
            r={graph.radii.hub}
            fill="none"
            stroke="var(--atlas-grid)"
            strokeWidth="1"
          />
          <circle
            cx={graph.cx}
            cy={graph.cy}
            r={graph.radii.stripInner}
            fill="none"
            stroke="var(--hairline)"
            strokeWidth="0.9"
          />
          <circle
            cx={graph.cx}
            cy={graph.cy}
            r={graph.radii.stripOuterMax + 10}
            fill="none"
            stroke="var(--atlas-grid)"
            strokeDasharray="2 5"
            strokeWidth="1"
          />
          {/* Subtle crosshair at exact origin */}
          <line
            x1={graph.cx - 8}
            y1={graph.cy}
            x2={graph.cx + 8}
            y2={graph.cy}
            stroke="var(--hairline)"
            strokeWidth="0.9"
          />
          <line
            x1={graph.cx}
            y1={graph.cy - 8}
            x2={graph.cx}
            y2={graph.cy + 8}
            stroke="var(--hairline)"
            strokeWidth="0.9"
          />

          {/* Curved Perimeter Contract & Event Tick Ring */}
          {layers.contractRing && (
            <text
              fill="var(--atlas-ring-tick)"
              fontSize={9.5 * layers.labelScale}
              fontFamily="var(--font-mono)"
              letterSpacing="1.3"
              style={{ pointerEvents: "none" }}
            >
              <textPath href="#atlas-contract-circle" startOffset="2%">
                {graph.contractTickText}
              </textPath>
            </text>
          )}

          {/* Central Bezier Sweep Chords (conflict, contract, activity lineage) */}
          <g>
            {graph.chords.map((chord) => {
              if (chord.kind === "conflict" && !layers.conflictThreads) return null;
              if (chord.kind === "contract" && !layers.contractThreads) return null;
              if (chord.kind === "activity" && !layers.activityLines) return null;

              const d = describeSweepChord(
                chord.fromPos,
                chord.toPos,
                graph.cx,
                graph.cy,
                layers.curvature,
              );
              const isConflict = chord.kind === "conflict";
              const isContract = chord.kind === "contract";
              const stroke = isConflict
                ? "var(--conflict)"
                : isContract
                  ? "var(--accent)"
                  : "var(--text-muted)";
              const baseOpacity = isConflict ? 0.78 : isContract ? 0.42 : 0.22;
              const width = isConflict ? 1.8 : isContract ? 1.2 : 0.85;
              const isHot = relatedSet?.has(chord.id);

              return (
                <g key={chord.id}>
                  {/* Wider invisible hit target so clicking chords feels effortless */}
                  <path
                    d={d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth="12"
                    data-interactive="true"
                    style={{ cursor: "pointer" }}
                    onPointerEnter={(e) => {
                      setHoveredId(chord.id);
                      showTip(e, {
                        title: chord.label,
                        subtitle: chord.sublabel,
                        badge: chord.kind.toUpperCase(),
                        accent: isConflict ? "conflict" : isContract ? "contract" : "normal",
                      });
                    }}
                    onPointerLeave={clearHover}
                    onClick={() => onSelect(chord.selection)}
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isHot ? width + 1.1 : width}
                    strokeLinecap="round"
                    filter={isConflict && layers.pulseAnimation ? "url(#conflict-glow)" : undefined}
                    style={{
                      opacity: opacityFor(chord.id, baseOpacity),
                      transition: "opacity 140ms ease, stroke-width 140ms ease",
                      pointerEvents: "none",
                    }}
                  />
                </g>
              );
            })}
          </g>

          {/* Module / Cluster Histogram Strip Bars + Outer Labels */}
          {graph.clusters.map((cluster) => {
            const align = labelAlignment(cluster.midAngle);
            const clOpacity = opacityFor(cluster.id, 1);

            return (
              <g key={cluster.id}>
                {/* Subtle radial connector fan from hub nodes to inner strip ring */}
                {layers.moduleBars &&
                  cluster.strips.map((strip) => (
                    <line
                      key={`fan-${strip.id}`}
                      x1={strip.inner.x}
                      y1={strip.inner.y}
                      x2={
                        cluster.hubNodes[0]?.pos.x ??
                        graph.cx + Math.sin(cluster.midAngle) * graph.radii.hub
                      }
                      y2={
                        cluster.hubNodes[0]?.pos.y ??
                        graph.cy - Math.cos(cluster.midAngle) * graph.radii.hub
                      }
                      stroke="var(--hairline)"
                      strokeWidth="0.45"
                      style={{
                        opacity: opacityFor(strip.id, 0.24),
                        pointerEvents: "none",
                      }}
                    />
                  ))}

                {/* Individual Task / Event Micro-Bar Strips (every single strip is clickable!) */}
                {layers.moduleBars &&
                  cluster.strips.map((strip) => {
                    const color = stripStrokeColor(strip.status);
                    const isHot = hoveredId === strip.id;
                    return (
                      <g key={strip.id}>
                        <line
                          x1={strip.inner.x}
                          y1={strip.inner.y}
                          x2={strip.outer.x}
                          y2={strip.outer.y}
                          stroke="transparent"
                          strokeWidth="10"
                          data-interactive="true"
                          style={{ cursor: "pointer" }}
                          onPointerEnter={(e) => {
                            setHoveredId(strip.id);
                            showTip(e, {
                              title: strip.label,
                              subtitle: strip.sublabel,
                              badge: `${strip.kind.toUpperCase()} · ${strip.status}`,
                              accent:
                                strip.status === "blocked" || strip.status === "blocker"
                                  ? "conflict"
                                  : strip.kind === "task"
                                    ? "contract"
                                    : "normal",
                            });
                          }}
                          onPointerLeave={clearHover}
                          onClick={() => onSelect(strip.selection)}
                        />
                        <line
                          x1={strip.inner.x}
                          y1={strip.inner.y}
                          x2={strip.outer.x}
                          y2={strip.outer.y}
                          stroke={color}
                          strokeWidth={isHot ? 5.2 : 3.1}
                          strokeLinecap="round"
                          style={{
                            opacity: opacityFor(strip.id, strip.kind === "task" ? 0.92 : 0.62),
                            transition: "opacity 120ms ease, stroke-width 120ms ease",
                            pointerEvents: "none",
                          }}
                        />
                      </g>
                    );
                  })}

                {/* Inner Hub Nodes (active leases + open blockers) */}
                {cluster.hubNodes.map((hub) => {
                  const isHot = hoveredId === hub.id || relatedSet?.has(hub.id);
                  const dotColor =
                    hub.isConflict || hub.isBlocker
                      ? "var(--conflict)"
                      : hub.kind === "lease"
                        ? "var(--accent)"
                        : "var(--text)";

                  return (
                    <g
                      key={hub.id}
                      data-interactive="true"
                      style={{
                        cursor: "pointer",
                        opacity: opacityFor(hub.id, 1),
                        transition: "opacity 140ms ease",
                      }}
                      onPointerEnter={(e) => {
                        setHoveredId(hub.id);
                        showTip(e, {
                          title: hub.label,
                          subtitle: hub.sublabel,
                          badge: hub.isConflict
                            ? "CONFLICT"
                            : hub.isBlocker
                              ? "BLOCKER"
                              : hub.kind.toUpperCase(),
                          accent: hub.isConflict || hub.isBlocker ? "conflict" : "contract",
                        });
                      }}
                      onPointerLeave={clearHover}
                      onClick={() => onSelect(hub.selection)}
                    >
                      {(hub.isConflict || hub.isBlocker) && (
                        <circle
                          cx={hub.pos.x}
                          cy={hub.pos.y}
                          r={14}
                          fill="var(--conflict-soft)"
                          className={layers.pulseAnimation ? "atlas-pulse-dot" : undefined}
                        />
                      )}
                      <circle
                        cx={hub.pos.x}
                        cy={hub.pos.y}
                        r={isHot ? 9.5 : 7.5}
                        fill="var(--bg)"
                        stroke={dotColor}
                        strokeWidth={hub.isConflict || hub.isBlocker ? 1.8 : 1.3}
                      />
                      <circle cx={hub.pos.x} cy={hub.pos.y} r={3.2} fill={dotColor} />
                    </g>
                  );
                })}

                {/* Cluster / Module Outer Label */}
                <g
                  data-interactive="true"
                  style={{
                    cursor: "pointer",
                    opacity: clOpacity,
                    transition: "opacity 140ms ease",
                  }}
                  onPointerEnter={(e) => {
                    setHoveredId(cluster.id);
                    showTip(e, {
                      title: cluster.label,
                      subtitle: cluster.sublabel,
                      badge: "CLICK TO INSPECT",
                    });
                  }}
                  onPointerLeave={clearHover}
                  onClick={() =>
                    onSelect({
                      kind: "cluster",
                      id: cluster.id,
                      label: cluster.label,
                      count: cluster.taskIds.length + cluster.eventIds.length,
                      taskIds: cluster.taskIds,
                      eventIds: cluster.eventIds,
                    })
                  }
                >
                  <text
                    x={cluster.labelPos.x + align.dx}
                    y={cluster.labelPos.y - 3}
                    textAnchor={align.anchor}
                    fill="var(--text)"
                    fontSize={13 * layers.labelScale}
                    fontWeight={600}
                    fontFamily="var(--font-sans)"
                  >
                    {cluster.label.length > 22 ? `${cluster.label.slice(0, 20)}…` : cluster.label}
                  </text>
                  <text
                    x={cluster.labelPos.x + align.dx}
                    y={cluster.labelPos.y + 13}
                    textAnchor={align.anchor}
                    fill="var(--text-muted)"
                    fontSize={10.5 * layers.labelScale}
                    fontFamily="var(--font-mono)"
                  >
                    {cluster.sublabel}
                  </text>
                </g>
              </g>
            );
          })}

          {/* Outer Floating Agent Avatar Ring with Live Redis Seat TTL Arc */}
          {layers.avatars &&
            graph.avatars.map((av) => {
              const ringR = 24;
              const isActive = av.ttlSeconds > 0;
              return (
                <g
                  key={av.id}
                  data-interactive="true"
                  style={{
                    cursor: "pointer",
                    opacity: opacityFor(av.id, 1),
                    transition: "opacity 140ms ease",
                  }}
                  onPointerEnter={(e) => {
                    setHoveredId(av.id);
                    showTip(e, {
                      title: `${av.name} (${av.role})`,
                      subtitle: isActive
                        ? `Active Redis seat · ${av.ttlSeconds}s TTL remaining`
                        : "Offline / no live Redis seat",
                      badge: isActive ? "LIVE SEAT" : "IDLE",
                      accent: isActive ? "contract" : "normal",
                    });
                  }}
                  onPointerLeave={clearHover}
                  onClick={() => onSelect(av.selection)}
                >
                  {/* Base circle */}
                  <circle
                    cx={av.pos.x}
                    cy={av.pos.y}
                    r={ringR}
                    fill="var(--surface-low)"
                    stroke="var(--border-strong)"
                    strokeWidth="1.2"
                  />
                  {/* Live Redis TTL radial arc */}
                  {isActive && (
                    <path
                      d={describeArcPath(
                        av.pos.x,
                        av.pos.y,
                        ringR + 3,
                        0,
                        av.ttlRatio * Math.PI * 2,
                      )}
                      fill="none"
                      stroke={av.ttlSeconds < 90 ? "var(--warning)" : "var(--accent)"}
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                  )}
                  <text
                    x={av.pos.x}
                    y={av.pos.y + 4}
                    textAnchor="middle"
                    fill="var(--text)"
                    fontSize={12}
                    fontWeight={600}
                    fontFamily="var(--font-mono)"
                  >
                    {initials(av.name)}
                  </text>
                  <text
                    x={av.pos.x}
                    y={av.pos.y + ringR + 18}
                    textAnchor="middle"
                    fill="var(--text-muted)"
                    fontSize={10.5 * layers.labelScale}
                    fontFamily="var(--font-mono)"
                  >
                    {av.name}
                  </text>
                </g>
              );
            })}
        </g>
      </svg>

      {/* Crisp Floating Pointer Tooltip */}
      {tooltip && (
        <div
          className="pointer-events-none absolute z-30 max-w-xs rounded-lg border px-3 py-2 shadow-2xl backdrop-blur-md"
          style={{
            left: Math.min(tooltip.x + 16, (containerRef.current?.clientWidth ?? 900) - 270),
            top: Math.max(12, tooltip.y - 14),
            backgroundColor: "var(--surface-high)",
            borderColor:
              tooltip.accent === "conflict"
                ? "var(--conflict)"
                : tooltip.accent === "contract"
                  ? "var(--accent)"
                  : "var(--border-strong)",
          }}
        >
          {tooltip.badge && (
            <div
              className="font-mono-code mb-0.5 text-[10px] font-semibold tracking-wider uppercase"
              style={{
                color:
                  tooltip.accent === "conflict"
                    ? "var(--conflict)"
                    : tooltip.accent === "contract"
                      ? "var(--accent)"
                      : "var(--text-muted)",
              }}
            >
              {tooltip.badge}
            </div>
          )}
          <div className="text-xs font-semibold leading-snug" style={{ color: "var(--text)" }}>
            {tooltip.title}
          </div>
          <div className="mt-0.5 font-mono-code text-[11px]" style={{ color: "var(--text-muted)" }}>
            {tooltip.subtitle}
          </div>
        </div>
      )}
    </div>
  );
}
