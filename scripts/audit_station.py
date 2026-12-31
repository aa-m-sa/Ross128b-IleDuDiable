#!/usr/bin/env python3
"""
Île du Diable — Station Map & Connectivity Audit Tool

Replicates the ring geometry, occupancy metrics, capacity estimates, artery
passage checks, connection-rule reachability, and pedestrian graph connected
components against `definitions/Ile du Diable locations.csv` and
`definitions/connection-rules.json`.

Usage:
    python3 scripts/audit_station.py
    python3 scripts/audit_station.py --verbose
"""

from __future__ import annotations

import argparse
import csv
import json
from collections import defaultdict, deque
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CSV_PATH = ROOT / "definitions" / "Ile du Diable locations.csv"
RULES_PATH = ROOT / "definitions" / "connection-rules.json"

SECTORS_COUNT = 48
LANES = ["A", "B", "C", "D", "E", "F"]
DECKS = [1, 2, 3, 4]
SPOKE_HUBS = {48, 12, 24, 36}
SPOKE_D4_HUBS = {24, 36}  # Spokes C and D stop at Deck 4

SECTOR_ARC_M = 1404.7 / 48.0
LANE_W_M = 74.0 / 6.0
CELL_AREA_M2 = SECTOR_ARC_M * LANE_W_M
TOTAL_CELLS = SECTORS_COUNT * len(LANES) * len(DECKS)


def expand_secs(s1: str | int, s2: str | int | None) -> list[int]:
    a = int(s1)
    b = int(s2 or a)
    out: list[int] = []
    cur = a
    for _ in range(SECTORS_COUNT):
        out.append(cur)
        if cur == b:
            break
        cur = 1 if cur == SECTORS_COUNT else cur + 1
    return out


def expand_lanes(l1: str, l2: str | None) -> list[int]:
    i1 = LANES.index(l1.upper())
    i2 = LANES.index((l2 or l1).upper())
    return list(range(min(i1, i2), max(i1, i2) + 1))


def expand_decks(d1: str | int, d2: str | int | None) -> list[int]:
    a = int(d1)
    b = int(d2 or a)
    return list(range(min(a, b), max(a, b) + 1))


def is_open_space(row: dict[str, str]) -> bool:
    return row["layer"] == "atrium" or row["type"] == "open_area"


def is_walkway(row: dict[str, str]) -> bool:
    return row["type"] == "walkway"


def node_key(s: float, l: float, d: float, df: float) -> tuple[int, int, int]:
    return (round(s * 4), round(l * 4), round((d + df) * 4))


def can_direct(t_a: str, t_b: str, rules: dict) -> bool:
    links = rules.get("directBuildingLinks", {})
    allow_a = links.get(t_a)
    allow_b = links.get(t_b)
    if not allow_a or not allow_b:
        return False
    return ("*" in allow_a or t_b in allow_a) and ("*" in allow_b or t_a in allow_b)


def estimate_capacity(rows: list[dict[str, str]]) -> dict[str, tuple[int, int, int]]:
    """Heuristic permanent & transient capacity estimate by module tier."""
    perm_lo = perm_hi = perm_cells = 0
    trans_lo = trans_hi = trans_cells = 0

    for r in rows:
        if r["zone"] != "ring" or r["layer"] in ("artery", "marker") or r["type"] == "marker":
            continue
        t = r["type"]
        nm = r["name"].lower()
        n = (
            len(expand_secs(r["sector_start"], r["sector_end"]))
            * len(expand_lanes(r["lane_start"], r["lane_end"]))
            * len(expand_decks(r["deck_start"], r["deck_end"]))
        )
        area = n * CELL_AREA_M2

        if t == "residential" or (t == "diplomatic" and "mansion" in nm):
            perm_cells += n
            if "mansion" in nm or "house" in nm:
                m2_lo, m2_hi = 150, 300
            elif "lux" in nm and "mid-lux" not in nm:
                m2_lo, m2_hi = 40, 70
            elif "high civil" in nm:
                m2_lo, m2_hi = 40, 70
            elif "mid-lux" in nm or "detach" in nm or "staff" in nm or "hydroponics" in nm:
                m2_lo, m2_hi = 20, 32
            elif "cancriform" in nm:
                m2_lo, m2_hi = 12, 20
            elif "mid" in nm or "clerks" in nm or "d4 apart" in nm or "temporary" in nm or "academy" in nm or "upper enclave" in nm or "stellar workers" in nm or "new boomside" in nm or "s41-d3-4" in nm:
                m2_lo, m2_hi = 12, 18
            else:
                # High-density workers / low-class / micro-flats / tenements
                m2_lo, m2_hi = 7, 10
            perm_lo += round(area / m2_hi)
            perm_hi += round(area / m2_lo)
        elif t == "hospitality":
            trans_cells += n
            if "grand" in nm or "diplomat" in nm or "hotel 5" in nm:
                m2_lo, m2_hi = 22, 35
            elif "exchange" in nm:
                m2_lo, m2_hi = 14, 20
            elif "pod" in nm or "capsule" in nm:
                m2_lo, m2_hi = 4, 7
            elif "staging" in nm or "bunkhouse" in nm:
                m2_lo, m2_hi = 5, 9
            else:
                m2_lo, m2_hi = 8, 14
            trans_lo += round(area / m2_hi)
            trans_hi += round(area / m2_lo)

    # Add live-in embassy staff estimate (~150-300 across non-mansion diplomatic blocks)
    perm_lo += 150
    perm_hi += 300
    return {
        "permanent": (perm_cells, perm_lo, perm_hi),
        "transient": (trans_cells, trans_lo, trans_hi),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Audit Île du Diable station map & connectivity.")
    parser.add_argument("--verbose", "-v", action="store_true", help="Show full per-type and tunnel lists")
    args = parser.parse_args()

    with RULES_PATH.open(encoding="utf-8") as f:
        rules = json.load(f)
    with CSV_PATH.open(newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))

    ring = [r for r in rows if r["zone"] == "ring" and r["layer"] != "marker" and r["type"] != "marker"]
    walkways = [r for r in ring if is_walkway(r)]
    atriums = [r for r in ring if is_open_space(r)]
    buildings = [r for r in ring if r["layer"] != "artery" and not is_open_space(r) and not is_walkway(r)]
    arteries = [r for r in ring if r["layer"] == "artery"]

    # 1. Occupancy & real overlaps (matching geometry.ts detectOverlaps)
    cell_occupants: dict[tuple[int, int, int], list[dict[str, str]]] = defaultdict(list)
    by_type: dict[str, int] = defaultdict(int)
    occupied: set[tuple[int, int, int]] = set()
    deck_counts = {d: 0 for d in DECKS}

    for r in ring:
        if r["layer"] == "artery":
            continue
        secs = expand_secs(r["sector_start"], r["sector_end"])
        lanes = expand_lanes(r["lane_start"], r["lane_end"])
        decks = expand_decks(r["deck_start"], r["deck_end"])
        by_type[r["type"]] += len(secs) * len(lanes) * len(decks)
        for s in secs:
            for l in lanes:
                for d in decks:
                    occupied.add((s, l, d))
                    cell_occupants[(s, l, d)].append(r)

    for _, _, d in occupied:
        deck_counts[d] += 1

    overlaps: list[tuple[str, str]] = []
    seen_pairs: set[tuple[str, str]] = set()
    for occ_list in cell_occupants.values():
        if len(occ_list) < 2:
            continue
        for i in range(len(occ_list)):
            for j in range(i + 1, len(occ_list)):
                a, b = occ_list[i], occ_list[j]
                if is_open_space(a) and is_open_space(b):
                    continue
                if a["layer"] == "bridge" and (is_open_space(b) or is_walkway(b)):
                    continue
                if b["layer"] == "bridge" and (is_open_space(a) or is_walkway(a)):
                    continue
                pk = tuple(sorted([a["id"], b["id"]]))
                if pk not in seen_pairs:
                    seen_pairs.add(pk)
                    overlaps.append((a["name"], b["name"]))

    print("=== STATION SUMMARY ===")
    print(f"CSV rows: {len(rows)} | Occupied: {len(occupied)}/{TOTAL_CELLS} ({100*len(occupied)/TOTAL_CELLS:.1f}%) | Empty: {TOTAL_CELLS-len(occupied)}")
    print(f"Deck fill: D1={deck_counts[1]}/288  D2={deck_counts[2]}/288  D3={deck_counts[3]}/288  D4={deck_counts[4]}/288")
    print(f"Solid overlaps: {len(overlaps)}")
    for a, b in overlaps:
        print(f"  [OVERLAP] {a} <-> {b}")

    cap = estimate_capacity(rows)
    pc, plo, phi = cap["permanent"]
    tc, tlo, thi = cap["transient"]
    print(f"\nEstimated Permanent Capacity ({pc}c): {plo:,} - {phi:,} (mid ~{(plo+phi)//2:,})")
    print(f"Estimated Transient Capacity ({tc}c): {tlo:,} - {thi:,} (mid ~{(tlo+thi)//2:,})")

    if args.verbose:
        print("\n=== AREA BY TYPE ===")
        for k, v in sorted(by_type.items(), key=lambda x: -x[1]):
            print(f"  {k:12s}: {v:3d}c | {v*CELL_AREA_M2:8,.0f} m2 ({100*v/TOTAL_CELLS:4.1f}%)")

    # 2. Connectivity & safe vertical lifts (matching updated connections.ts)
    occ_by_deck: dict[int, dict[tuple[int, int], dict[str, str]]] = {d: {} for d in DECKS}
    bb_by_deck: dict[int, dict[tuple[int, int], str]] = {d: {} for d in DECKS}
    for d in DECKS:
        if d in (1, 3):
            for sec in SPOKE_HUBS:
                bb_by_deck[d][(sec, 2)] = f"spoke-hub-s{sec}"
                bb_by_deck[d][(sec, 3)] = f"spoke-hub-s{sec}"
        if d == 4:
            for sec in SPOKE_D4_HUBS:
                bb_by_deck[d][(sec, 2)] = f"spoke-hub-s{sec}"
                bb_by_deck[d][(sec, 3)] = f"spoke-hub-s{sec}"
        if rules.get("connectToWalkways", True):
            for w in walkways:
                if d in expand_decks(w["deck_start"], w["deck_end"]):
                    for s in expand_secs(w["sector_start"], w["sector_end"]):
                        for l in expand_lanes(w["lane_start"], w["lane_end"]):
                            bb_by_deck[d][(s, l)] = w["id"]
        if rules.get("connectToAtriums", True):
            for a in atriums:
                if d in expand_decks(a["deck_start"], a["deck_end"]):
                    for s in expand_secs(a["sector_start"], a["sector_end"]):
                        for l in expand_lanes(a["lane_start"], a["lane_end"]):
                            bb_by_deck[d][(s, l)] = a["id"]
        for b in buildings:
            if d in expand_decks(b["deck_start"], b["deck_end"]):
                for s in expand_secs(b["sector_start"], b["sector_end"]):
                    for l in expand_lanes(b["lane_start"], b["lane_end"]):
                        occ_by_deck[d][(s, l)] = b

    dirs = [(0, -1), (0, 1), (-1, 0), (1, 0)]
    connected_ids: set[str] = set()
    direct_adj: dict[str, set[str]] = defaultdict(set)
    alley_count = 0

    for d in DECKS:
        bb = bb_by_deck[d]
        b_at = occ_by_deck[d]
        for b in buildings:
            if d not in expand_decks(b["deck_start"], b["deck_end"]):
                continue
            cells = [
                (s, l)
                for s in expand_secs(b["sector_start"], b["sector_end"])
                for l in expand_lanes(b["lane_start"], b["lane_end"])
            ]
            touches_bb = any(c in bb for c in cells)
            if touches_bb:
                connected_ids.add(b["id"])
            for s, l in cells:
                for ds, dl in dirs:
                    ns = ((s - 1 + ds) % SECTORS_COUNT) + 1
                    nl = l + dl
                    if nl < 0 or nl >= 6:
                        continue
                    if (ns, nl) in bb and bb[(ns, nl)] != b["id"]:
                        touches_bb = True
                        connected_ids.add(b["id"])
                    nb = b_at.get((ns, nl))
                    if nb and nb["id"] != b["id"] and can_direct(b["type"], nb["type"], rules):
                        direct_adj[b["id"]].add(nb["id"])
                        direct_adj[nb["id"]].add(b["id"])

            if not touches_bb and bb:
                q = deque([(c, [c]) for c in cells])
                vis = set(cells)
                found = None
                max_steps = rules.get("maxAlleySteps", 5)
                while q and not found:
                    cur, path = q.popleft()
                    if len(path) > max_steps + 1:
                        continue
                    for ds, dl in dirs:
                        ns = ((cur[0] - 1 + ds) % SECTORS_COUNT) + 1
                        nl = cur[1] + dl
                        if nl < 0 or nl >= 6 or (ns, nl) in vis:
                            continue
                        if (ns, nl) in bb:
                            found = path + [(ns, nl)]
                            break
                        if (ns, nl) not in b_at:
                            vis.add((ns, nl))
                            q.append(((ns, nl), path + [(ns, nl)]))
                if found and len(found) >= 3:
                    connected_ids.add(b["id"])
                    alley_count += 1

    # Transitive reachability propagation across valid direct building links
    q_reach = deque(connected_ids)
    while q_reach:
        cur_id = q_reach.popleft()
        for nb_id in direct_adj.get(cur_id, ()):
            if nb_id not in connected_ids:
                connected_ids.add(nb_id)
                q_reach.append(nb_id)

    # Check remaining buildings via safe vertical lifts (1 deck up/down to backbone/empty/compatible)
    safe_lifts = []
    unsafe_lifts = []
    isolated = []
    for b in buildings:
        if b["id"] in connected_ids:
            continue
        decks = expand_decks(b["deck_start"], b["deck_end"])
        secs = expand_secs(b["sector_start"], b["sector_end"])
        lanes = expand_lanes(b["lane_start"], b["lane_end"])
        # Candidate target decks 1 step away
        cand_targets = []
        if min(decks) > 1:
            cand_targets.append((min(decks), min(decks) - 1))
        if max(decks) < 4:
            cand_targets.append((max(decks), max(decks) + 1))

        best = None  # (score, fd, td, s, l, target_desc)
        for fd, td in cand_targets:
            for s in secs:
                for l in lanes:
                    if (s, l) in bb_by_deck[td]:
                        cand = (0, fd, td, s, l, "BACKBONE")
                    elif (s, l) not in occ_by_deck[td]:
                        cand = (1, fd, td, s, l, "EMPTY")
                    else:
                        tb = occ_by_deck[td][(s, l)]
                        if can_direct(b["type"], tb["type"], rules):
                            cand = (2, fd, td, s, l, f"{tb['name']} [{tb['type']}]")
                        else:
                            cand = None
                    if cand and (best is None or cand[0] < best[0]):
                        best = cand

        if best is not None:
            connected_ids.add(b["id"])
            safe_lifts.append((b["name"], b["type"], best[1], best[2], best[3], LANES[best[4]], best[5]))
        else:
            isolated.append((b["name"], b["type"], f"S{secs[0]:02d}-{secs[-1]:02d} {LANES[lanes[0]]}-{LANES[lanes[-1]]} D{decks[0]}-{decks[-1]}"))

    # Re-propagate reachability after safe lifts
    q_reach = deque(connected_ids)
    while q_reach:
        cur_id = q_reach.popleft()
        for nb_id in direct_adj.get(cur_id, ()):
            if nb_id not in connected_ids:
                connected_ids.add(nb_id)
                q_reach.append(nb_id)
    isolated = [x for x in isolated if not any(b["name"] == x[0] and b["id"] in connected_ids for b in buildings)]

    print("\n=== CONNECTIVITY AUDIT ===")
    print(f"Alleys: {alley_count} | Safe vertical lifts: {len(safe_lifts)} | Unsafe lifts: {len(unsafe_lifts)} | Isolated buildings: {len(isolated)}")
    for item in safe_lifts:
        if args.verbose:
            print(f"  [LIFT] {item[0]} [{item[1]}] D{item[2]}->D{item[3]} at S{item[4]:02d}:{item[5]} -> {item[6]}")
    for item in isolated:
        print(f"  [ISOLATED] {item[0]} [{item[1]}] ({item[2]})")

    # 3. Exterior walkway + atrium graph connected components (with atrium stairs & Spoke C/D D4 hubs)
    adj: dict[tuple[int, int, int], set[tuple[int, int, int]]] = defaultdict(set)
    labels: dict[tuple[int, int, int], set[str]] = defaultdict(set)

    def add_edge(a: tuple[float, float, float, float], b: tuple[float, float, float, float], lbl: str) -> None:
        ka, kb = node_key(*a), node_key(*b)
        adj[ka].add(kb)
        adj[kb].add(ka)
        labels[ka].add(lbl)
        labels[kb].add(lbl)

    for w in walkways:
        decks = expand_decks(w["deck_start"], w["deck_end"])
        lanes = expand_lanes(w["lane_start"], w["lane_end"])
        secs = expand_secs(w["sector_start"], w["sector_end"])
        ring_wide = len(secs) == SECTORS_COUNT
        for d in decks:
            if len(secs) > 1:
                ml = lanes[len(lanes) // 2]
                lim = len(secs) if ring_wide else len(secs) - 1
                for i in range(lim):
                    add_edge((secs[i], ml, d, 0.18), (secs[(i + 1) % len(secs)], ml, d, 0.18), f"W:{w['name']}")
            if len(lanes) > 1:
                ms = secs[len(secs) // 2]
                for i in range(len(lanes) - 1):
                    add_edge((ms, lanes[i], d, 0.18), (ms, lanes[i + 1], d, 0.18), f"W:{w['name']}")

    for sec in SPOKE_HUBS:
        add_edge((sec, 2, 1, 0.18), (sec, 3, 1, 0.18), f"Spoke:{sec}")
        add_edge((sec, 2, 1, 0.18), (sec, 2, 3, 0.18), f"Spoke:{sec}")
        add_edge((sec, 3, 1, 0.18), (sec, 2, 3, 0.18), f"Spoke:{sec}")
        if sec in SPOKE_D4_HUBS:
            add_edge((sec, 2, 3, 0.18), (sec, 2, 4, 0.18), f"SpokeD4:{sec}")
            add_edge((sec, 2, 4, 0.18), (sec, 3, 4, 0.18), f"SpokeD4:{sec}")

    open_cells: dict[tuple[int, int, int], list[tuple[str, int, float, str]]] = defaultdict(list)
    for atr in atriums:
        secs = expand_secs(atr["sector_start"], atr["sector_end"])
        lanes = expand_lanes(atr["lane_start"], atr["lane_end"])
        decks = expand_decks(atr["deck_start"], atr["deck_end"])
        l0, l1 = lanes[0], lanes[-1]
        ms = secs[len(secs) // 2]
        ml = (l0 + l1) / 2.0
        for d in decks:
            for i in range(len(secs) - 1):
                add_edge((secs[i], ml, d, 0.18), (secs[i + 1], ml, d, 0.18), f"A:{atr['name']}")
            for i in range(len(lanes) - 1):
                add_edge((ms, lanes[i], d, 0.18), (ms, lanes[i + 1], d, 0.18), f"A:{atr['name']}")
            for s in secs:
                for l in lanes:
                    open_cells[(d, s, l)].append((atr["id"], ms, ml, atr["name"]))
        # Multi-deck atrium vertical stairs/lifts
        for i in range(len(decks) - 1):
            add_edge((ms, ml, decks[i], 0.18), (ms, ml, decks[i + 1], 0.18), f"Stairs:{atr['name']}")
            if l0 != l1:
                add_edge((ms, l0, decks[i], 0.18), (ms, l0, decks[i + 1], 0.18), f"Stairs:{atr['name']}")
                add_edge((ms, l1, decks[i], 0.18), (ms, l1, decks[i + 1], 0.18), f"Stairs:{atr['name']}")

    # Link walkways overlapping OR orthogonally adjacent to open spaces on any cell
    for w in walkways:
        for d in expand_decks(w["deck_start"], w["deck_end"]):
            for s in expand_secs(w["sector_start"], w["sector_end"]):
                for l in expand_lanes(w["lane_start"], w["lane_end"]):
                    for ds, dl in [(0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)]:
                        ns = ((s - 1 + ds) % SECTORS_COUNT) + 1
                        nl = l + dl
                        if nl < 0 or nl >= 6:
                            continue
                        for _, ms, ml, anm in open_cells.get((d, ns, nl), ()):
                            add_edge((s, l, d, 0.18), (ms, ml, d, 0.18), f"W<->A:{w['name']}<->{anm}")

    # Multi-deck public buildings connect decks vertically when touching at least one corridor/atrium
    public_types = {"commercial", "hospitality", "building", "education", "athletics"}
    for b in buildings:
        if b["type"] not in public_types:
            continue
        decks = expand_decks(b["deck_start"], b["deck_end"])
        if len(decks) < 2:
            continue
        secs = expand_secs(b["sector_start"], b["sector_end"])
        lanes = expand_lanes(b["lane_start"], b["lane_end"])
        ms = secs[len(secs) // 2]
        ml = lanes[len(lanes) // 2]
        touches = []
        for d in decks:
            for s in secs:
                for l in lanes:
                    for ds, dl in [(0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)]:
                        ns = ((s - 1 + ds) % SECTORS_COUNT) + 1
                        nl = l + dl
                        if nl < 0 or nl >= 6:
                            continue
                        for _, ams, aml, anm in open_cells.get((d, ns, nl), ()):
                            touches.append((d, ams, aml, anm))
                        if (ns, nl) in bb_by_deck[d]:
                            touches.append((d, ns, nl, bb_by_deck[d][(ns, nl)]))
        if not touches:
            continue
        for i in range(len(decks) - 1):
            add_edge((ms, ml, decks[i], 0.18), (ms, ml, decks[i + 1], 0.18), f"PubLift:{b['name']}")
        for d, ts, tl, tnm in touches:
            add_edge((ms, ml, d, 0.18), (ts, tl, d, 0.18), f"Pub<->BB:{b['name']}<->{tnm}")

    for (d, s, l), la in list(open_cells.items()):
        for ds, dl in [(0, 0), (1, 0), (0, 1)]:
            ns = ((s - 1 + ds) % SECTORS_COUNT) + 1
            nl = l + dl
            if nl >= 6:
                continue
            lb = open_cells.get((d, ns, nl))
            if not lb:
                continue
            for a in la:
                for b in lb:
                    if a[0] == b[0]:
                        continue
                    add_edge((a[1], a[2], d, 0.18), (s, l, d, 0.18), f"Link:{a[3]}<->{b[3]}")
                    add_edge((s, l, d, 0.18), (b[1], b[2], d, 0.18), f"Link:{a[3]}<->{b[3]}")

    vis_n: set[tuple[int, int, int]] = set()
    comps = []
    for n in adj:
        if n in vis_n:
            continue
        q = deque([n])
        vis_n.add(n)
        cnt = 0
        lbls: set[str] = set()
        while q:
            cur = q.popleft()
            cnt += 1
            lbls |= labels[cur]
            for nxt in adj[cur]:
                if nxt not in vis_n:
                    vis_n.add(nxt)
                    q.append(nxt)
        comps.append((cnt, sorted(lbls)))
    comps.sort(reverse=True)

    print(f"\n=== EXTERIOR WALK GRAPH COMPONENTS: {len(comps)} ===")
    for idx, (cnt, lbls) in enumerate(comps):
        tag = "MAIN NETWORK" if idx == 0 else "DISCONNECTED ISLAND"
        preview = ", ".join(lbls[:5]) if idx > 0 else f"{len(lbls)} corridors/atriums"
        print(f"  #{idx+1} ({tag}, {cnt} nodes): {preview}")


if __name__ == "__main__":
    main()
