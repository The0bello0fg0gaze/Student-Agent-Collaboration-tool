import type { AtlasMode } from "../store/preferences";
import type {
  ActiveSeatOut,
  EventOut,
  LeaseConflictEdge,
  LeaseOut,
  RoomDataBundle,
  TaskOut,
} from "../types/api";
import { polarToCartesian, type Point } from "./geometry";

export type AtlasSelection =
  | { kind: "cluster"; id: string; label: string; count: number; taskIds: string[]; eventIds: string[] }
  | { kind: "task"; task: TaskOut }
  | { kind: "event"; event: EventOut }
  | { kind: "lease"; lease: LeaseOut; task?: TaskOut; conflictCount: number }
  | { kind: "conflict"; edge: LeaseConflictEdge; taskA?: TaskOut; taskB?: TaskOut }
  | { kind: "agent"; name: string; seat?: ActiveSeatOut; tasks: TaskOut[]; leases: LeaseOut[]; events: EventOut[] }
  | { kind: "contract"; name: string; tasks: TaskOut[]; leases: LeaseOut[] };

export interface AtlasCluster {
  id: string;
  label: string;
  sublabel: string;
  startAngle: number;
  endAngle: number;
  midAngle: number;
  labelPos: Point;
  strips: AtlasStrip[];
  hubNodes: AtlasHubNode[];
  taskIds: string[];
  eventIds: string[];
}

export interface AtlasStrip {
  id: string;
  clusterId: string;
  angle: number;
  inner: Point;
  outer: Point;
  kind: "task" | "event";
  status: string;
  label: string;
  sublabel: string;
  nodeIds: string[];
  selection: AtlasSelection;
}

export interface AtlasHubNode {
  id: string;
  clusterId: string;
  angle: number;
  pos: Point;
  kind: "lease" | "blocker" | "task";
  isConflict: boolean;
  isBlocker: boolean;
  label: string;
  sublabel: string;
  selection: AtlasSelection;
}

export interface AtlasChord {
  id: string;
  fromId: string;
  toId: string;
  fromPos: Point;
  toPos: Point;
  kind: "conflict" | "contract" | "activity";
  label: string;
  sublabel: string;
  selection: AtlasSelection;
}

export interface AtlasAvatar {
  id: string;
  name: string;
  role: string;
  ttlSeconds: number;
  ttlRatio: number; // 0..1
  pos: Point;
  angle: number;
  connectedIds: string[];
  selection: AtlasSelection;
}

export interface AtlasGraph {
  cx: number;
  cy: number;
  radii: {
    hub: number;
    stripInner: number;
    stripOuterMax: number;
    contractRing: number;
    labelRing: number;
    avatarRing: number;
  };
  clusters: AtlasCluster[];
  chords: AtlasChord[];
  avatars: AtlasAvatar[];
  contractTickText: string;
  contractNames: string[];
  counts: {
    events: number;
    clusters: number;
    tasks: number;
    leases: number;
    conflicts: number;
    activeSeats: number;
    maxSeats: number;
  };
}

function moduleKeyForTask(task: TaskOut): string {
  if (task.repo && task.repo.trim()) return task.repo.trim();
  const firstPath = task.active_lease?.paths?.[0];
  if (firstPath) {
    const segs = firstPath.replace(/\\/g, "/").split("/").filter(Boolean);
    return segs.slice(0, 2).join("/") || "root";
  }
  return "general";
}

function moduleKeyForEvent(ev: EventOut, taskMap: Map<string, TaskOut>): string {
  if (ev.task_id) {
    const t = taskMap.get(ev.task_id);
    if (t) return moduleKeyForTask(t);
  }
  const files = ev.payload?.files_touched;
  if (Array.isArray(files) && typeof files[0] === "string") {
    const segs = files[0].replace(/\\/g, "/").split("/").filter(Boolean);
    return segs.slice(0, 2).join("/") || "general";
  }
  return "general";
}

export function buildAtlasGraph(bundle: RoomDataBundle, mode: AtlasMode): AtlasGraph {
  const cx = 640;
  const cy = 485;
  const radii = {
    hub: 146,
    stripInner: 194,
    stripOuterMax: 274,
    contractRing: 292,
    labelRing: 316,
    avatarRing: 510,
  };

  const taskMap = new Map<string, TaskOut>(bundle.tasks.map((t) => [t.id, t]));
  const leaseMap = new Map<string, LeaseOut>(bundle.status.active_leases.map((l) => [l.id, l]));
  const blockerTaskIds = new Set(bundle.status.open_blockers.map((b) => b.task_id));

  // Track which leases participate in overlaps
  const conflictLeaseIds = new Set<string>();
  const conflictCountByLease = new Map<string, number>();
  for (const c of bundle.conflicts) {
    conflictLeaseIds.add(c.lease_a_id);
    conflictLeaseIds.add(c.lease_b_id);
    conflictCountByLease.set(c.lease_a_id, (conflictCountByLease.get(c.lease_a_id) ?? 0) + 1);
    conflictCountByLease.set(c.lease_b_id, (conflictCountByLease.get(c.lease_b_id) ?? 0) + 1);
  }

  // Group items by selected Atlas mode
  const groups = new Map<
    string,
    { label: string; tasks: TaskOut[]; events: EventOut[]; leases: LeaseOut[] }
  >();

  const ensureGroup = (rawKey: string) => {
    const key = rawKey.trim() || "general";
    let g = groups.get(key);
    if (!g) {
      g = { label: key, tasks: [], events: [], leases: [] };
      groups.set(key, g);
    }
    return g;
  };

  if (mode === "modules") {
    for (const t of bundle.tasks) ensureGroup(moduleKeyForTask(t)).tasks.push(t);
    for (const ev of bundle.events.items) ensureGroup(moduleKeyForEvent(ev, taskMap)).events.push(ev);
    for (const le of bundle.status.active_leases) {
      const t = taskMap.get(le.task_id);
      const key = t
        ? moduleKeyForTask(t)
        : (le.paths[0]?.replace(/\\/g, "/").split("/").slice(0, 2).join("/") ?? "general");
      ensureGroup(key).leases.push(le);
    }
  } else if (mode === "agents") {
    for (const s of bundle.status.active_seats) ensureGroup(s.member_name);
    for (const t of bundle.tasks) ensureGroup(t.assignee ?? "unassigned").tasks.push(t);
    for (const ev of bundle.events.items) ensureGroup(ev.actor).events.push(ev);
    for (const le of bundle.status.active_leases) ensureGroup(le.owner).leases.push(le);
  } else {
    // mode === "contracts"
    for (const t of bundle.tasks) {
      if (t.contracts.length === 0) {
        ensureGroup("no-contract").tasks.push(t);
      } else {
        for (const c of t.contracts) ensureGroup(c).tasks.push(t);
      }
    }
    for (const le of bundle.status.active_leases) {
      if (le.contracts.length === 0) {
        ensureGroup("no-contract").leases.push(le);
      } else {
        for (const c of le.contracts) ensureGroup(c).leases.push(le);
      }
    }
    for (const ev of bundle.events.items) {
      const t = ev.task_id ? taskMap.get(ev.task_id) : undefined;
      const contracts = t?.contracts ?? [];
      if (contracts.length === 0) {
        ensureGroup("no-contract").events.push(ev);
      } else {
        ensureGroup(contracts[0]).events.push(ev);
      }
    }
  }

  if (groups.size === 0) {
    ensureGroup("workspace");
  }

  const orderedEntries = Array.from(groups.entries()).sort((a, b) => {
    const scoreA = a[1].tasks.length * 2 + a[1].events.length + a[1].leases.length * 2;
    const scoreB = b[1].tasks.length * 2 + b[1].events.length + b[1].leases.length * 2;
    return scoreB - scoreA;
  });

  // Compute proportional arc angles with clean gaps
  const totalGap = Math.PI * 0.24;
  const gapPer = totalGap / Math.max(orderedEntries.length, 1);
  const availArc = Math.PI * 2 - totalGap;
  const weights = orderedEntries.map(([, g]) =>
    Math.max(2, g.tasks.length + g.events.length * 0.8 + g.leases.length * 1.4),
  );
  const weightSum = weights.reduce((acc, w) => acc + w, 0);

  let cursor = -gapPer * 0.25;
  const clusters: AtlasCluster[] = [];
  const hubPosByLeaseId = new Map<string, { id: string; pos: Point }>();
  const hubPosByTaskId = new Map<string, { id: string; pos: Point }>();

  orderedEntries.forEach(([key, g], idx) => {
    const span = (weights[idx] / weightSum) * availArc;
    const startAngle = cursor;
    const endAngle = cursor + span;
    const midAngle = (startAngle + endAngle) / 2;
    cursor = endAngle + gapPer;

    const clusterId = `cluster:${mode}:${key}`;

    // Build micro-strips (every task + every recent event is its own clickable strip!)
    const stripItems: Array<{
      id: string;
      kind: "task" | "event";
      status: string;
      lengthRatio: number;
      label: string;
      sublabel: string;
      relatedIds: string[];
      selection: AtlasSelection;
    }> = [];

    for (const t of g.tasks) {
      const len = t.status === "blocked" ? 0.96 : t.status === "claimed" ? 0.82 : t.status === "in_review" ? 0.72 : t.status === "done" ? 0.56 : 0.44;
      stripItems.push({
        id: `strip:task:${key}:${t.id}`,
        kind: "task",
        status: t.status,
        lengthRatio: len,
        label: t.title,
        sublabel: `${t.status.replace("_", " ")} · ${t.assignee ?? "unassigned"}`,
        relatedIds: [clusterId, `task:${t.id}`, ...(t.active_lease ? [`lease:${t.active_lease.id}`] : [])],
        selection: { kind: "task", task: t },
      });
    }

    for (const ev of g.events.slice(0, 14)) {
      const len = ev.event_type === "blocker" ? 0.9 : ev.event_type === "claim" ? 0.68 : 0.48 + (ev.compressed ? 0 : 0.16);
      stripItems.push({
        id: `strip:ev:${key}:${ev.id}`,
        kind: "event",
        status: ev.event_type,
        lengthRatio: len,
        label: `${ev.event_type.toUpperCase()} by ${ev.actor}`,
        sublabel: ev.compressed ? "compressed into digest" : "live uncompressed event",
        relatedIds: [clusterId, ...(ev.task_id ? [`task:${ev.task_id}`] : []), `agent:${ev.actor}`],
        selection: { kind: "event", event: ev },
      });
    }

    const strips: AtlasStrip[] = stripItems.map((item, sIdx) => {
      const t = stripItems.length === 1 ? 0.5 : sIdx / (stripItems.length - 1);
      const pad = Math.min(0.06, span * 0.12);
      const angle = startAngle + pad + t * Math.max(0.02, span - pad * 2);
      const outerR = radii.stripInner + 14 + item.lengthRatio * (radii.stripOuterMax - radii.stripInner - 14);
      return {
        id: item.id,
        clusterId,
        angle,
        inner: polarToCartesian(cx, cy, radii.stripInner, angle),
        outer: polarToCartesian(cx, cy, outerR, angle),
        kind: item.kind,
        status: item.status,
        label: item.label,
        sublabel: item.sublabel,
        nodeIds: item.relatedIds,
        selection: item.selection,
      };
    });

    // Build inner hub nodes (active leases + open blockers inside this cluster)
    const hubEntries: Array<{
      id: string;
      kind: "lease" | "blocker" | "task";
      isConflict: boolean;
      isBlocker: boolean;
      label: string;
      sublabel: string;
      leaseId?: string;
      taskId?: string;
      selection: AtlasSelection;
    }> = [];

    const seenLease = new Set<string>();
    for (const le of g.leases) {
      if (seenLease.has(le.id)) continue;
      seenLease.add(le.id);
      const t = taskMap.get(le.task_id);
      const isConflict = conflictLeaseIds.has(le.id);
      const isBlocker = blockerTaskIds.has(le.task_id);
      hubEntries.push({
        id: `hub:lease:${key}:${le.id}`,
        kind: isBlocker ? "blocker" : "lease",
        isConflict,
        isBlocker,
        label: le.paths[0] ?? t?.title ?? "Active lease",
        sublabel: `${le.owner} · ${isConflict ? "CONFLICT OVERLAP" : le.mode}`,
        leaseId: le.id,
        taskId: le.task_id,
        selection: {
          kind: "lease",
          lease: le,
          task: t,
          conflictCount: conflictCountByLease.get(le.id) ?? 0,
        },
      });
    }

    for (const t of g.tasks) {
      if (blockerTaskIds.has(t.id) && !hubEntries.some((h) => h.taskId === t.id)) {
        hubEntries.push({
          id: `hub:blocker:${key}:${t.id}`,
          kind: "blocker",
          isConflict: false,
          isBlocker: true,
          label: t.title,
          sublabel: `BLOCKED · ${t.assignee ?? "unassigned"}`,
          taskId: t.id,
          selection: { kind: "task", task: t },
        });
      }
    }

    if (hubEntries.length === 0 && g.tasks[0]) {
      const firstTask = g.tasks[0];
      hubEntries.push({
        id: `hub:task:${key}:${firstTask.id}`,
        kind: "task",
        isConflict: false,
        isBlocker: false,
        label: firstTask.title,
        sublabel: `${firstTask.status} · ${firstTask.assignee ?? "unassigned"}`,
        taskId: firstTask.id,
        selection: { kind: "task", task: firstTask },
      });
    }

    const hubNodes: AtlasHubNode[] = hubEntries.map((h, hIdx) => {
      const t = hubEntries.length === 1 ? 0.5 : hIdx / (hubEntries.length - 1);
      const pad = Math.min(0.08, span * 0.18);
      const angle = startAngle + pad + t * Math.max(0.01, span - pad * 2);
      const pos = polarToCartesian(cx, cy, radii.hub, angle);
      if (h.leaseId && !hubPosByLeaseId.has(h.leaseId)) {
        hubPosByLeaseId.set(h.leaseId, { id: h.id, pos });
      }
      if (h.taskId && !hubPosByTaskId.has(h.taskId)) {
        hubPosByTaskId.set(h.taskId, { id: h.id, pos });
      }
      return {
        id: h.id,
        clusterId,
        angle,
        pos,
        kind: h.kind,
        isConflict: h.isConflict,
        isBlocker: h.isBlocker,
        label: h.label,
        sublabel: h.sublabel,
        selection: h.selection,
      };
    });

    const parts: string[] = [];
    if (g.tasks.length) parts.push(`${g.tasks.length} task${g.tasks.length === 1 ? "" : "s"}`);
    if (g.events.length) parts.push(`${g.events.length} ev`);
    if (g.leases.length) parts.push(`${g.leases.length} lease${g.leases.length === 1 ? "" : "s"}`);

    clusters.push({
      id: clusterId,
      label: g.label,
      sublabel: parts.join(" · ") || "idle",
      startAngle,
      endAngle,
      midAngle,
      labelPos: polarToCartesian(cx, cy, radii.labelRing, midAngle),
      strips,
      hubNodes,
      taskIds: g.tasks.map((t) => t.id),
      eventIds: g.events.map((e) => e.id),
    });
  });

  // Central Bezier chords: conflicts, shared contracts, and lineage
  const chords: AtlasChord[] = [];
  const seenChordPair = new Set<string>();

  for (const edge of bundle.conflicts) {
    const a = hubPosByLeaseId.get(edge.lease_a_id) ?? hubPosByTaskId.get(edge.task_a_id);
    const b = hubPosByLeaseId.get(edge.lease_b_id) ?? hubPosByTaskId.get(edge.task_b_id);
    if (!a || !b || a.id === b.id) continue;
    const key = [a.id, b.id].sort().join("|");
    seenChordPair.add(key);
    const isPathOverlap = edge.overlapping_paths.length > 0;
    chords.push({
      id: `chord:conflict:${edge.lease_a_id}:${edge.lease_b_id}`,
      fromId: a.id,
      toId: b.id,
      fromPos: a.pos,
      toPos: b.pos,
      kind: isPathOverlap ? "conflict" : "contract",
      label: isPathOverlap
        ? `${edge.owner_a} ⇄ ${edge.owner_b} path overlap`
        : `${edge.owner_a} ⇄ ${edge.owner_b} shared contract`,
      sublabel: isPathOverlap
        ? edge.overlapping_paths.map((p) => `${p.requested} ↔ ${p.existing}`).join(", ")
        : edge.overlapping_contracts.join(", "),
      selection: {
        kind: "conflict",
        edge,
        taskA: taskMap.get(edge.task_a_id),
        taskB: taskMap.get(edge.task_b_id),
      },
    });
  }

  // Additional contract threads between tasks/leases sharing a contract
  const allContractNames = new Set<string>();
  const leasesByContract = new Map<string, LeaseOut[]>();
  for (const le of bundle.status.active_leases) {
    for (const c of le.contracts) {
      const norm = c.trim();
      if (!norm) continue;
      allContractNames.add(norm);
      const list = leasesByContract.get(norm.toLowerCase()) ?? [];
      list.push(le);
      leasesByContract.set(norm.toLowerCase(), list);
    }
  }
  for (const t of bundle.tasks) {
    for (const c of t.contracts) {
      if (c.trim()) allContractNames.add(c.trim());
    }
  }

  for (const [, list] of leasesByContract.entries()) {
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = hubPosByLeaseId.get(list[i].id);
        const b = hubPosByLeaseId.get(list[j].id);
        if (!a || !b || a.id === b.id) continue;
        const pairKey = [a.id, b.id].sort().join("|");
        if (seenChordPair.has(pairKey)) continue;
        seenChordPair.add(pairKey);
        const shared = list[i].contracts.find((c) =>
          list[j].contracts.some((o) => o.toLowerCase() === c.toLowerCase()),
        );
        if (!shared) continue;
        chords.push({
          id: `chord:contract:${list[i].id}:${list[j].id}`,
          fromId: a.id,
          toId: b.id,
          fromPos: a.pos,
          toPos: b.pos,
          kind: "contract",
          label: `Contract: ${shared}`,
          sublabel: `${list[i].owner} ↔ ${list[j].owner}`,
          selection: {
            kind: "contract",
            name: shared,
            tasks: bundle.tasks.filter((t) =>
              t.contracts.some((c) => c.toLowerCase() === shared.toLowerCase()),
            ),
            leases: list,
          },
        });
      }
    }
  }

  // Subtle lineage arcs between hub nodes sharing an owner (keeps the neural web rich & informative)
  const hubsByOwner = new Map<string, Array<{ id: string; pos: Point }>>();
  for (const [leaseId, info] of hubPosByLeaseId.entries()) {
    const owner = leaseMap.get(leaseId)?.owner;
    if (!owner) continue;
    const arr = hubsByOwner.get(owner) ?? [];
    arr.push(info);
    hubsByOwner.set(owner, arr);
  }
  for (const [owner, nodes] of hubsByOwner.entries()) {
    for (let i = 0; i < nodes.length - 1; i += 1) {
      const a = nodes[i];
      const b = nodes[i + 1];
      const pairKey = [a.id, b.id].sort().join("|");
      if (seenChordPair.has(pairKey)) continue;
      seenChordPair.add(pairKey);
      chords.push({
        id: `chord:owner:${owner}:${i}`,
        fromId: a.id,
        toId: b.id,
        fromPos: a.pos,
        toPos: b.pos,
        kind: "activity",
        label: `${owner} active session lineage`,
        sublabel: `${nodes.length} active lease(s)`,
        selection: {
          kind: "agent",
          name: owner,
          seat: bundle.status.active_seats.find((s) => s.member_name === owner),
          tasks: bundle.tasks.filter((t) => t.assignee === owner),
          leases: bundle.status.active_leases.filter((l) => l.owner === owner),
          events: bundle.events.items.filter((e) => e.actor === owner),
        },
      });
    }
  }

  // Outer floating agent avatars arranged cleanly on far left & right wings (zero label overlap)
  // In "agents" mode each cluster IS an agent, so hide duplicate wing avatars.
  const seatNames =
    mode === "agents"
      ? []
      : Array.from(
          new Set([
            ...bundle.status.active_seats.map((s) => s.member_name),
            ...bundle.status.active_leases.map((l) => l.owner),
          ]),
        );
  const avatars: AtlasAvatar[] = seatNames.map((name, i) => {
    const seat = bundle.status.active_seats.find((s) => s.member_name === name);
    const isLeft = i % 2 === 0;
    const sideIndex = Math.floor(i / 2);
    const sideCount = Math.ceil(seatNames.length / 2);
    const spread = Math.PI * 0.44;
    const offset =
      sideCount === 1 ? 0 : (sideIndex / (sideCount - 1) - 0.5) * spread;
    const baseAngle = isLeft ? -Math.PI / 2 : Math.PI / 2;
    const angle = baseAngle + offset;

    const agentTasks = bundle.tasks.filter((t) => t.assignee === name);
    const agentLeases = bundle.status.active_leases.filter((l) => l.owner === name);
    const agentEvents = bundle.events.items.filter((e) => e.actor === name);
    const connectedIds = [
      ...agentLeases.map((l) => hubPosByLeaseId.get(l.id)?.id).filter(Boolean),
      ...agentTasks.map((t) => hubPosByTaskId.get(t.id)?.id).filter(Boolean),
    ] as string[];

    const rawPos = polarToCartesian(cx, cy, radii.avatarRing, angle);
    return {
      id: `avatar:${name}`,
      name,
      role: seat?.role ?? "member",
      ttlSeconds: seat?.ttl_seconds ?? 0,
      ttlRatio: seat ? Math.max(0.08, Math.min(1, seat.ttl_seconds / 300)) : 0,
      pos: { x: isLeft ? Math.min(rawPos.x, 128) : Math.max(rawPos.x, 1152), y: cy + (rawPos.y - cy) * 0.85 },
      angle,
      connectedIds,
      selection: {
        kind: "agent",
        name,
        seat,
        tasks: agentTasks,
        leases: agentLeases,
        events: agentEvents,
      },
    };
  });

  // Curved perimeter tick text fitted on whole-segment boundaries (prevents mid-word clip & 12 o'clock collision)
  const contractNames = Array.from(allContractNames);
  const tickSegments = [
    ...contractNames.map((c) => `CONTRACT:${c}`),
    ...bundle.events.items.slice(0, 6).map((e) => `${e.event_type.toUpperCase()}·${e.actor}`),
  ];
  const maxTickChars = 128;
  let repeated = "";
  for (const seg of tickSegments) {
    const next = repeated ? `${repeated}  ·  ${seg}` : seg;
    if (next.length > maxTickChars) break;
    repeated = next;
  }
  if (!repeated) {
    repeated = "NO ACTIVE CONTRACTS · WAITING FOR AGENT LEASES";
  }

  return {
    cx,
    cy,
    radii,
    clusters,
    chords,
    avatars,
    contractTickText: repeated,
    contractNames,
    counts: {
      events: bundle.events.total,
      clusters: clusters.length,
      tasks: bundle.tasks.length,
      leases: bundle.status.active_leases.length,
      conflicts: bundle.conflicts.length,
      activeSeats: bundle.status.active_seats.length,
      maxSeats: bundle.status.room.max_seats,
    },
  };
}
