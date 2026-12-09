#!/usr/bin/env python3
"""
Extract the Airwolf display typeface from Graphics/typeface.png into a
vector TrueType font (.ttf) usable in the browser game.

Zero external dependencies — uses Python standard library only.
"""

from __future__ import annotations

import math
import os
import struct
import zlib
from collections import deque
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC_PNG = ROOT / "Graphics" / "typeface.png"
OUT_TTF = ROOT / "src" / "assets" / "fonts" / "Airwolf.ttf"

UPM = 1000
CAP_HEIGHT = 720
ASCENDER = 800
DESCENDER = -220
SIDE_BEARING = 40
SPACE_ADVANCE = 380

LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"


# ---------------------------------------------------------------------------
# 1. Pure-Python 8-bit RGBA PNG reader
# ---------------------------------------------------------------------------

def read_png_alpha(path: Path) -> tuple[int, int, list[list[float]]]:
    with open(path, "rb") as f:
        if f.read(8) != b"\x89PNG\r\n\x1a\n":
            raise ValueError(f"Not a PNG file: {path}")
        idat = bytearray()
        w = h = bd = ct = 0
        while True:
            hdr = f.read(8)
            if not hdr:
                break
            length, ctype = struct.unpack(">I4s", hdr)
            data = f.read(length)
            f.read(4)  # CRC
            if ctype == b"IHDR":
                w, h, bd, ct, _comp, _filt, interlace = struct.unpack(">IIBBBBB", data)
                if bd != 8 or ct != 6 or interlace != 0:
                    raise ValueError(f"Unsupported PNG format: bd={bd} ct={ct} interlace={interlace}")
            elif ctype == b"IDAT":
                idat.extend(data)
            elif ctype == b"IEND":
                break

    raw = zlib.decompress(bytes(idat))
    bpp = 4
    stride = w * bpp
    recon = bytearray(h * stride)
    pos = 0
    for y in range(h):
        ftype = raw[pos]
        pos += 1
        rs = y * stride
        for x in range(stride):
            v = raw[pos]
            pos += 1
            a = recon[rs + x - bpp] if x >= bpp else 0
            b = recon[rs - stride + x] if y > 0 else 0
            c = recon[rs - stride + x - bpp] if (x >= bpp and y > 0) else 0
            if ftype == 0:
                r = v
            elif ftype == 1:
                r = (v + a) & 0xFF
            elif ftype == 2:
                r = (v + b) & 0xFF
            elif ftype == 3:
                r = (v + ((a + b) >> 1)) & 0xFF
            elif ftype == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                r = (v + pr) & 0xFF
            else:
                raise ValueError(f"Unknown PNG filter {ftype}")
            recon[rs + x] = r

    alpha = [[float(recon[(y * w + x) * 4 + 3]) for x in range(w)] for y in range(h)]
    return w, h, alpha


# ---------------------------------------------------------------------------
# 2. Connected-component segmentation into 26 individual letter masks
# ---------------------------------------------------------------------------

def segment_letters(w: int, h: int, alpha: list[list[float]]) -> dict[str, tuple[int, int, list[list[float]]]]:
    """
    Segment the 26 letters A-Z from the sprite strip.
    Every letter is split across y=18..26, and W/X/Y overhang horizontally
    without touching. Connected components cleanly separate every piece!
    """
    visited = [[False] * w for _ in range(h)]
    comps: list[dict] = []

    for y0 in range(h):
        for x0 in range(w):
            if visited[y0][x0] or alpha[y0][x0] <= 100.0:
                continue
            q = deque([(x0, y0)])
            visited[y0][x0] = True
            pixels = []
            minx = maxx = x0
            miny = maxy = y0
            while q:
                cx, cy = q.popleft()
                pixels.append((cx, cy))
                if cx < minx: minx = cx
                if cx > maxx: maxx = cx
                if cy < miny: miny = cy
                if cy > maxy: maxy = cy
                for dy in (-1, 0, 1):
                    ny = cy + dy
                    if 0 <= ny < h:
                        for dx in (-1, 0, 1):
                            nx = cx + dx
                            if 0 <= nx < w and not visited[ny][nx] and alpha[ny][nx] > 100.0:
                                visited[ny][nx] = True
                                q.append((nx, ny))
            if len(pixels) >= 12:
                comps.append({
                    "pixels": pixels,
                    "minx": minx, "maxx": maxx,
                    "miny": miny, "maxy": maxy,
                    "cx": 0.5 * (minx + maxx),
                })

    # For A-U (21 letters) and Z (1 letter), x-ranges are cleanly separated.
    # For V, W, X, Y (x in 1635..1942), we know their exact non-touching component ranges.
    # Even more generally: group components that belong to the same letter.
    # First separate top-half (maxy < 22) and bottom-half (miny > 22) components.
    # Actually, let's check x-intervals of all components and assign to 26 letter slots!
    # Known clean separator x positions between V, W, X, Y:
    # V: cx in [1638..1703], W: [1704..1813], X: [1813..1875], Y: [1876..1941], Z: [1945..2000]
    # Let's group by horizontal gap > 2px for x < 1635, plus explicit buckets for V, W, X, Y, Z.

    # Build 26 letter buckets using clean x-boundaries for A..U, then V, W, X, Y, Z.
    # Find empty-column spans for x < 1635:
    col_has = [any(alpha[y][x] > 128.0 for y in range(h)) for x in range(1636)]
    buckets: list[tuple[int, int]] = []
    in_b = False
    st = 0
    for x, has in enumerate(col_has):
        if has and not in_b:
            st = x
            in_b = True
        elif not has and in_b:
            buckets.append((st, x - 1))
            in_b = False
    if in_b:
        buckets.append((st, 1635))

    assert len(buckets) == 21, f"Expected 21 letters A-U before x=1636, got {len(buckets)}"

    # Assign each component to a letter index 0..25
    letter_comps: list[list[dict]] = [[] for _ in range(26)]
    for comp in comps:
        cx = comp["cx"]
        assigned = -1
        for i, (bx0, bx1) in enumerate(buckets):
            if bx0 - 2 <= cx <= bx1 + 2:
                assigned = i
                break
        if assigned == -1:
            # V, W, X, Y, Z region
            if cx < 1703.5:
                assigned = 21  # V
            elif cx < 1813.0 and not (comp["miny"] > 22 and comp["minx"] >= 1810):
                assigned = 22  # W
            elif cx < 1875.5 and not (comp["maxy"] < 22 and comp["minx"] >= 1874):
                assigned = 23  # X
            elif cx < 1942.0:
                assigned = 24  # Y
            else:
                assigned = 25  # Z
        letter_comps[assigned].append(comp)

    result: dict[str, tuple[int, int, list[list[float]]]] = {}
    pad = 2
    for idx, ch in enumerate(LETTERS):
        cs = letter_comps[idx]
        if not cs:
            raise RuntimeError(f"No components found for letter {ch}")
        minx = min(c["minx"] for c in cs)
        maxx = max(c["maxx"] for c in cs)
        gw = (maxx - minx + 1) + 2 * pad
        gh = h + 2 * pad
        grid = [[0.0] * gw for _ in range(gh)]
        # Copy only pixels belonging to this letter's components (plus 1px anti-alias halo!)
        owned = set()
        for c in cs:
            for (px, py) in c["pixels"]:
                owned.add((px, py))
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        nx, ny = px + dx, py + dy
                        if 0 <= nx < w and 0 <= ny < h:
                            if alpha[ny][nx] <= 100.0:
                                owned.add((nx, ny))
        for (px, py) in owned:
            gx = (px - minx) + pad
            gy = py + pad
            if 0 <= gx < gw and 0 <= gy < gh:
                grid[gy][gx] = alpha[py][px]
        result[ch] = (gw, gh, grid)

    return result


# ---------------------------------------------------------------------------
# 3. Sub-pixel Marching Squares contour extraction
# ---------------------------------------------------------------------------

def interp(v0: float, v1: float, iso: float) -> float:
    denom = v1 - v0
    if abs(denom) < 1e-9:
        return 0.5
    t = (iso - v0) / denom
    return max(0.0, min(1.0, t))


def marching_squares(grid: list[list[float]], iso: float = 127.5) -> list[list[tuple[float, float]]]:
    """
    Extract closed sub-pixel contours from a 2D scalar grid using marching squares.
    Returns list of closed polylines in grid coordinates (x right, y down).
    """
    gh = len(grid)
    gw = len(grid[0])

    # Directed edge segments: map quantized start point -> list of (start, end)
    # Edge conventions on cell (x, y) with corners:
    #   tl=(x,y), tr=(x+1,y), br=(x+1,y+1), bl=(x,y+1)
    # Edges:
    #   0: top    (tl -> tr)
    #   1: right  (tr -> br)
    #   2: bottom (bl -> br)
    #   3: left   (tl -> bl)
    # Segment orientation: inside (>= iso) is to the RIGHT of directed segment in Y-down
    # (which is CCW in Y-down = CW in Y-up for outer contours!).

    def edge_pt(x: int, y: int, edge: int) -> tuple[float, float]:
        tl = grid[y][x]
        tr = grid[y][x + 1]
        br = grid[y + 1][x + 1]
        bl = grid[y + 1][x]
        if edge == 0:
            return (x + interp(tl, tr, iso), float(y))
        elif edge == 1:
            return (float(x + 1), y + interp(tr, br, iso))
        elif edge == 2:
            return (x + interp(bl, br, iso), float(y + 1))
        else:
            return (float(x), y + interp(tl, bl, iso))

    # Lookup table: bit0=tl, bit1=tr, bit2=br, bit3=bl
    # Each entry is list of (from_edge, to_edge) pairs with inside on RIGHT in Y-down
    TABLE = {
        0:  [],
        1:  [(0, 3)],
        2:  [(1, 0)],
        3:  [(1, 3)],
        4:  [(2, 1)],
        6:  [(2, 0)],
        7:  [(2, 3)],
        8:  [(3, 2)],
        9:  [(0, 2)],
        11: [(1, 2)],
        12: [(3, 1)],
        13: [(0, 1)],
        14: [(3, 0)],
        15: [],
    }

    adj: dict[tuple[int, int], list[tuple[tuple[float, float], tuple[float, float]]]] = {}

    def qkey(pt: tuple[float, float]) -> tuple[int, int]:
        return (round(pt[0] * 10000), round(pt[1] * 10000))

    for y in range(gh - 1):
        for x in range(gw - 1):
            tl = grid[y][x]
            tr = grid[y][x + 1]
            br = grid[y + 1][x + 1]
            bl = grid[y + 1][x]
            idx = (1 if tl >= iso else 0) | (2 if tr >= iso else 0) | (4 if br >= iso else 0) | (8 if bl >= iso else 0)
            if idx == 0 or idx == 15:
                continue
            if idx == 5:
                avg = 0.25 * (tl + tr + br + bl)
                pairs = [(0, 1), (2, 3)] if avg >= iso else [(0, 3), (2, 1)]
            elif idx == 10:
                avg = 0.25 * (tl + tr + br + bl)
                pairs = [(1, 2), (3, 0)] if avg >= iso else [(1, 0), (3, 2)]
            else:
                pairs = TABLE[idx]
            for e0, e1 in pairs:
                p0 = edge_pt(x, y, e0)
                p1 = edge_pt(x, y, e1)
                if qkey(p0) == qkey(p1):
                    continue
                adj.setdefault(qkey(p0), []).append((p0, p1))

    # Stitch segments into closed loops
    contours: list[list[tuple[float, float]]] = []
    while adj:
        start_key = next(iter(adj))
        seg = adj[start_key].pop()
        if not adj[start_key]:
            del adj[start_key]
        pts = [seg[0], seg[1]]
        cur_key = qkey(seg[1])
        while cur_key != start_key:
            lst = adj.get(cur_key)
            if not lst:
                break
            nxt = lst.pop()
            if not lst:
                del adj[cur_key]
            pts.append(nxt[1])
            cur_key = qkey(nxt[1])
        if len(pts) >= 4 and qkey(pts[0]) == qkey(pts[-1]):
            pts.pop()  # remove duplicate closing vertex
            contours.append(pts)

    return contours


# ---------------------------------------------------------------------------
# 4. Simplification & Corner-Preserving Quadratic Curve Fitting
# ---------------------------------------------------------------------------

def signed_area(pts: list[tuple[float, float]]) -> float:
    a = 0.0
    n = len(pts)
    for i in range(n):
        x0, y0 = pts[i]
        x1, y1 = pts[(i + 1) % n]
        a += x0 * y1 - x1 * y0
    return 0.5 * a


def pt_line_dist(p: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> float:
    dx = b[0] - a[0]
    dy = b[1] - a[1]
    l2 = dx * dx + dy * dy
    if l2 < 1e-12:
        return math.hypot(p[0] - a[0], p[1] - a[1])
    return abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / math.sqrt(l2)


def rdp_open(pts: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
    if len(pts) <= 2:
        return pts
    max_d = -1.0
    max_i = 0
    a, b = pts[0], pts[-1]
    for i in range(1, len(pts) - 1):
        d = pt_line_dist(pts[i], a, b)
        if d > max_d:
            max_d = d
            max_i = i
    if max_d > eps:
        left = rdp_open(pts[: max_i + 1], eps)
        right = rdp_open(pts[max_i:], eps)
        return left[:-1] + right
    return [a, b]


def simplify_closed(pts: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
    """RDP simplification on a closed polygon, starting at the sharpest corner."""
    n = len(pts)
    if n <= 4:
        return pts
    # Find point with sharpest local turn over a 2-step window
    best_i = 0
    best_dot = 2.0
    for i in range(n):
        p_prev = pts[(i - 2) % n]
        p_curr = pts[i]
        p_next = pts[(i + 2) % n]
        v1 = (p_curr[0] - p_prev[0], p_curr[1] - p_prev[1])
        v2 = (p_next[0] - p_curr[0], p_next[1] - p_curr[1])
        l1 = math.hypot(*v1)
        l2 = math.hypot(*v2)
        if l1 > 1e-6 and l2 > 1e-6:
            dot = (v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2)
            if dot < best_dot:
                best_dot = dot
                best_i = i
    rotated = pts[best_i:] + pts[:best_i] + [pts[best_i]]
    simp = rdp_open(rotated, eps)
    if len(simp) > 1 and simp[0] == simp[-1]:
        simp.pop()
    return simp


def fit_tt_contour(pts: list[tuple[float, float]]) -> list[tuple[int, int, bool]]:
    """
    Convert a simplified closed polyline (in font units) into TrueType points
    [(x, y, on_curve), ...].
    - Sharp corners (turn angle > 35 deg or long straight segments) stay on-curve.
    - Smooth curved runs (short chords with gentle turning) become off-curve
      quadratic B-spline control points so rounded corners render silky-smooth!
    """
    n = len(pts)
    if n < 3:
        return []

    # Determine whether each vertex is a corner
    is_corner = [False] * n
    for i in range(n):
        p0 = pts[(i - 1) % n]
        p1 = pts[i]
        p2 = pts[(i + 1) % n]
        v1 = (p1[0] - p0[0], p1[1] - p0[1])
        v2 = (p2[0] - p1[0], p2[1] - p1[1])
        l1 = math.hypot(*v1)
        l2 = math.hypot(*v2)
        if l1 < 1e-6 or l2 < 1e-6:
            is_corner[i] = True
            continue
        cos_a = max(-1.0, min(1.0, (v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2)))
        angle_deg = math.degrees(math.acos(cos_a))
        # Sharp corner if turning > 38 deg OR both adjacent segments are long straight runs
        if angle_deg > 38.0 or (l1 > 110.0 and l2 > 110.0):
            is_corner[i] = True

    out: list[tuple[int, int, bool]] = []
    for i in range(n):
        p0 = pts[(i - 1) % n]
        p1 = pts[i]
        p2 = pts[(i + 1) % n]
        if is_corner[i]:
            out.append((round(p1[0]), round(p1[1]), True))
        else:
            # If the previous or next vertex is a corner and the chord is long,
            # keep on-curve transition point; otherwise make this vertex an off-curve control point.
            l1 = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
            l2 = math.hypot(p2[0] - p1[0], p2[1] - p1[1])
            if (is_corner[(i - 1) % n] and l1 > 90.0) or (is_corner[(i + 1) % n] and l2 > 90.0):
                out.append((round(p1[0]), round(p1[1]), True))
            else:
                out.append((round(p1[0]), round(p1[1]), False))

    # Remove consecutive duplicate integer coordinates
    cleaned: list[tuple[int, int, bool]] = []
    for pt in out:
        if not cleaned or (pt[0] != cleaned[-1][0] or pt[1] != cleaned[-1][1]):
            cleaned.append(pt)
    if len(cleaned) > 1 and cleaned[0][0] == cleaned[-1][0] and cleaned[0][1] == cleaned[-1][1]:
        cleaned.pop()

    return cleaned


def extract_glyph_contours(gw: int, gh: int, grid: list[list[float]]) -> tuple[list[list[tuple[int, int, bool]]], int, int, int, int]:
    """
    Extract font-space TrueType contours for one glyph mask.
    Returns (contours, xMin, yMin, xMax, yMax).
    """
    pad = 2
    scale = CAP_HEIGHT / 59.0  # 59px cap height -> 720 font units
    baseline_y_grid = pad + 58.5
    top_y_grid = pad - 0.5
    split_top_y_grid = pad + 17.5
    split_bot_y_grid = pad + 26.5

    raw_contours = marching_squares(grid, iso=127.5)

    # Convert to font space (Y-up), snap key horizontal alignments, simplify
    font_polys: list[list[tuple[float, float]]] = []
    for poly in raw_contours:
        if len(poly) < 4:
            continue
        # Filter tiny dust artifacts
        area_px = abs(signed_area(poly))
        if area_px < 4.0:
            continue

        # Snap points very close to exact horizontal guide lines (top, split, baseline)
        snapped: list[tuple[float, float]] = []
        for (gx, gy) in poly:
            for guide in (top_y_grid, split_top_y_grid, split_bot_y_grid, baseline_y_grid):
                if abs(gy - guide) < 0.35:
                    gy = guide
                    break
            fx = (gx - pad) * scale
            fy = (baseline_y_grid - gy) * scale
            snapped.append((fx, fy))

        # Simplify in font units (eps ~ 3.5 font units ≈ 0.29 px)
        simp = simplify_closed(snapped, eps=3.5)
        if len(simp) >= 3:
            font_polys.append(simp)

    if not font_polys:
        return [], 0, 0, 0, 0

    # Shift horizontally so xMin == SIDE_BEARING
    raw_min_x = min(p[0] for poly in font_polys for p in poly)
    shift_x = SIDE_BEARING - raw_min_x

    tt_contours: list[list[tuple[int, int, bool]]] = []
    for poly in font_polys:
        shifted = [(x + shift_x, y) for (x, y) in poly]
        # Marching squares produced CW in Y-up for outer contours (signed_area < 0)
        # and CCW in Y-up for holes (signed_area > 0) — exactly TrueType convention!
        tt_pts = fit_tt_contour(shifted)
        if len(tt_pts) >= 3:
            tt_contours.append(tt_pts)

    all_x = [p[0] for c in tt_contours for p in c]
    all_y = [p[1] for c in tt_contours for p in c]
    return tt_contours, min(all_x), min(all_y), max(all_x), max(all_y)


# ---------------------------------------------------------------------------
# 5. Pure-Python TrueType (.ttf) Binary Builder
# ---------------------------------------------------------------------------

def pad4(b: bytes) -> bytes:
    rem = len(b) & 3
    return b + (b"\x00" * (4 - rem) if rem else b"")


def calc_checksum(b: bytes) -> int:
    b = pad4(b)
    total = 0
    for i in range(0, len(b), 4):
        total = (total + struct.unpack(">I", b[i : i + 4])[0]) & 0xFFFFFFFF
    return total


def encode_glyf_entry(contours: list[list[tuple[int, int, bool]]], xMin: int, yMin: int, xMax: int, yMax: int) -> bytes:
    if not contours:
        return b""

    num_contours = len(contours)
    header = struct.pack(">hhhhh", num_contours, xMin, yMin, xMax, yMax)

    end_pts = []
    all_pts: list[tuple[int, int, bool]] = []
    for c in contours:
        all_pts.extend(c)
        end_pts.append(len(all_pts) - 1)

    end_pts_bytes = struct.pack(f">{num_contours}H", *end_pts)
    instruction_len = struct.pack(">H", 0)

    flags = bytearray()
    x_coords = bytearray()
    y_coords = bytearray()

    prev_x = 0
    prev_y = 0
    for (x, y, on_curve) in all_pts:
        dx = x - prev_x
        dy = y - prev_y
        prev_x, prev_y = x, y

        flag = 0x01 if on_curve else 0x00

        if dx == 0:
            flag |= 0x10
        elif -255 <= dx <= 255:
            flag |= 0x02
            if dx > 0:
                flag |= 0x10
            x_coords.append(abs(dx))
        else:
            x_coords.extend(struct.pack(">h", dx))

        if dy == 0:
            flag |= 0x20
        elif -255 <= dy <= 255:
            flag |= 0x04
            if dy > 0:
                flag |= 0x20
            y_coords.append(abs(dy))
        else:
            y_coords.extend(struct.pack(">h", dy))

        flags.append(flag)

    raw = header + end_pts_bytes + instruction_len + bytes(flags) + bytes(x_coords) + bytes(y_coords)
    return pad4(raw)


def build_cmap_table(char_to_gid: dict[int, int]) -> bytes:
    """Build cmap table with Format 4 subtable (Unicode BMP)."""
    codes = sorted(char_to_gid.keys())
    # Group into contiguous segments
    segments: list[tuple[int, int, int]] = []  # (start, end, idDelta)
    for cp in codes:
        gid = char_to_gid[cp]
        delta = (gid - cp) & 0xFFFF
        if segments and segments[-1][1] + 1 == cp and segments[-1][2] == delta:
            s0, _, d0 = segments[-1]
            segments[-1] = (s0, cp, d0)
        else:
            segments.append((cp, cp, delta))
    # Sentinel segment
    segments.append((0xFFFF, 0xFFFF, 1))

    seg_count = len(segments)
    seg_count_x2 = seg_count * 2
    search_range = 2 * (1 << int(math.floor(math.log2(seg_count))))
    entry_selector = int(math.floor(math.log2(seg_count)))
    range_shift = seg_count_x2 - search_range

    end_codes = struct.pack(f">{seg_count}H", *[s[1] for s in segments])
    start_codes = struct.pack(f">{seg_count}H", *[s[0] for s in segments])
    id_deltas = struct.pack(f">{seg_count}H", *[s[2] for s in segments])
    id_range_offsets = struct.pack(f">{seg_count}H", *([0] * seg_count))

    subtable_body = (
        struct.pack(">HHHH", seg_count_x2, search_range, entry_selector, range_shift)
        + end_codes
        + struct.pack(">H", 0)  # reservedPad
        + start_codes
        + id_deltas
        + id_range_offsets
    )
    subtable_len = 6 + len(subtable_body)
    subtable = struct.pack(">HHH", 4, subtable_len, 0) + subtable_body

    # Header with 2 encoding records (Platform 0/3 Unicode BMP & Platform 3/1 Windows Unicode)
    num_tables = 2
    offset = 4 + num_tables * 8
    header = struct.pack(">HH", 0, num_tables)
    records = (
        struct.pack(">HHI", 0, 3, offset)
        + struct.pack(">HHI", 3, 1, offset)
    )
    return header + records + subtable


def build_name_table(family: str, subfamily: str = "Regular", ps_name: str = "Airwolf-Regular") -> bytes:
    records_data = [
        (0, "Extracted for Airwolf Browser Game"),
        (1, family),
        (2, subfamily),
        (3, f"{family}-{subfamily}-1.0"),
        (4, f"{family} {subfamily}"),
        (5, "Version 1.000"),
        (6, ps_name),
    ]
    entries = []
    string_pool = bytearray()

    # Platform 1 (Mac Roman) + Platform 3 (Windows UTF-16BE)
    for platform_id, enc_id, lang_id, encoder in [
        (1, 0, 0, lambda s: s.encode("ascii")),
        (3, 1, 0x0409, lambda s: s.encode("utf-16-be")),
    ]:
        for name_id, text in records_data:
            b = encoder(text)
            off = len(string_pool)
            string_pool.extend(b)
            entries.append((platform_id, enc_id, lang_id, name_id, len(b), off))

    entries.sort(key=lambda e: (e[0], e[1], e[2], e[3]))
    count = len(entries)
    str_offset = 6 + count * 12
    out = bytearray(struct.pack(">HHH", 0, count, str_offset))
    for e in entries:
        out.extend(struct.pack(">HHHHHH", *e))
    out.extend(string_pool)
    return bytes(out)


def build_ttf(glyphs: list[dict], char_to_gid: dict[int, int]) -> bytes:
    """
    glyphs: list of dicts with keys:
      contours, xMin, yMin, xMax, yMax, advanceWidth, lsb
    Index 0 must be .notdef.
    """
    num_glyphs = len(glyphs)

    # Build glyf & loca (long 32-bit offsets, indexToLocFormat = 1)
    glyf_buf = bytearray()
    loca_offsets = []
    max_pts = 0
    max_contours = 0
    all_xmin = []
    all_ymin = []
    all_xmax = []
    all_ymax = []
    max_adv = 0

    for g in glyphs:
        loca_offsets.append(len(glyf_buf))
        entry = encode_glyf_entry(g["contours"], g["xMin"], g["yMin"], g["xMax"], g["yMax"])
        glyf_buf.extend(entry)
        if g["contours"]:
            pts_count = sum(len(c) for c in g["contours"])
            max_pts = max(max_pts, pts_count)
            max_contours = max(max_contours, len(g["contours"]))
            all_xmin.append(g["xMin"])
            all_ymin.append(g["yMin"])
            all_xmax.append(g["xMax"])
            all_ymax.append(g["yMax"])
        max_adv = max(max_adv, g["advanceWidth"])

    loca_offsets.append(len(glyf_buf))

    font_xmin = min(all_xmin) if all_xmin else 0
    font_ymin = min(all_ymin) if all_ymin else DESCENDER
    font_xmax = max(all_xmax) if all_xmax else 500
    font_ymax = max(all_ymax) if all_ymax else CAP_HEIGHT

    glyf_table = bytes(glyf_buf)
    loca_table = struct.pack(f">{len(loca_offsets)}I", *loca_offsets)

    # hmtx
    hmtx_buf = bytearray()
    for g in glyphs:
        hmtx_buf.extend(struct.pack(">Hh", g["advanceWidth"], g["lsb"]))
    hmtx_table = bytes(hmtx_buf)

    # hhea (17 fields, 36 bytes)
    hhea_table = struct.pack(
        ">IhhhHhhhhhhhhhhhH",
        0x00010000,      # version
        ASCENDER,        # ascent
        DESCENDER,       # descent
        0,               # lineGap
        max_adv,         # advanceWidthMax
        font_xmin,       # minLeftSideBearing
        0,               # minRightSideBearing
        font_xmax,       # xMaxExtent
        1, 0, 0,         # caretSlopeRise, caretSlopeRun, caretOffset
        0, 0, 0, 0,      # reserved
        0,               # metricDataFormat
        num_glyphs,      # numOfLongHorMetrics
    )

    # maxp (v1.0)
    maxp_table = struct.pack(
        ">IHHHHHHHHHHHHHH",
        0x00010000,
        num_glyphs,
        max_pts,
        max_contours,
        0, 0,  # maxCompositePoints, maxCompositeContours
        2, 0, 0, 0, 0, 0, 0, 0, 0,
    )

    # head (checksumAdjustment filled after assembly)
    head_table_placeholder = struct.pack(
        ">II II HH qq hhhh HH hhh",
        0x00010000,   # majorVersion/minorVersion
        0x00010000,   # fontRevision
        0,            # checkSumAdjustment (patched later)
        0x5F0F3CF5,   # magicNumber
        0x000B,       # flags (baseline y=0, lsb x=0, integer ppem)
        UPM,          # unitsPerEm
        0, 0,         # created, modified
        font_xmin, font_ymin, font_xmax, font_ymax,
        0,            # macStyle (Regular)
        8,            # lowestRecPPEM
        2,            # fontDirectionHint
        1,            # indexToLocFormat (long 32-bit)
        0,            # glyphDataFormat
    )

    # OS/2 (version 4)
    avg_adv = round(sum(g["advanceWidth"] for g in glyphs[1:]) / max(1, len(glyphs) - 1))
    panose = bytes([2, 11, 8, 9, 2, 2, 3, 2, 2, 4])
    os2_table = struct.pack(
        ">HhHHHhhhhhhhhhhh10sIIII4sHHHhhhHHIIhhHHH",
        4,               # version
        avg_adv,         # xAvgCharWidth
        700,             # usWeightClass (Bold)
        7,               # usWidthClass (Expanded)
        0,               # fsType (installable)
        650, 600, 0, 75, # subscript
        650, 600, 0, 350,# superscript
        50, 320,         # strikeout
        0,               # sFamilyClass
        panose,
        0x00000001, 0, 0, 0,  # ulUnicodeRange1..4 (Basic Latin)
        b"AIRW",         # achVendID
        0x0040,          # fsSelection (REGULAR)
        0x0020,          # usFirstCharIndex
        0x007A,          # usLastCharIndex
        ASCENDER,        # sTypoAscender
        DESCENDER,       # sTypoDescender
        0,               # sTypoLineGap
        ASCENDER,        # usWinAscent
        abs(DESCENDER),  # usWinDescent
        0x00000001, 0,   # ulCodePageRange1..2 (Latin 1)
        CAP_HEIGHT,      # sxHeight (all-caps)
        CAP_HEIGHT,      # sCapHeight
        0,               # usDefaultChar
        0x0020,          # usBreakChar
        1,               # usMaxContext
    )

    # cmap, name, post
    cmap_table = build_cmap_table(char_to_gid)
    name_table = build_name_table("Airwolf", "Regular", "Airwolf-Regular")
    post_table = struct.pack(">IihhIIIII", 0x00030000, 0, -100, 50, 0, 0, 0, 0, 0)

    tables = {
        b"OS/2": os2_table,
        b"cmap": cmap_table,
        b"glyf": glyf_table,
        b"head": head_table_placeholder,
        b"hhea": hhea_table,
        b"hmtx": hmtx_table,
        b"loca": loca_table,
        b"maxp": maxp_table,
        b"name": name_table,
        b"post": post_table,
    }

    sorted_tags = sorted(tables.keys())
    num_tables = len(sorted_tags)
    entry_selector = int(math.floor(math.log2(num_tables)))
    search_range = (1 << entry_selector) * 16
    range_shift = num_tables * 16 - search_range

    sfnt_header = struct.pack(">IHHHH", 0x00010000, num_tables, search_range, entry_selector, range_shift)

    # Compute table offsets
    offset = 12 + num_tables * 16
    records = bytearray()
    body = bytearray()
    head_offset = 0

    for tag in sorted_tags:
        tdata = tables[tag]
        csum = calc_checksum(tdata)
        if tag == b"head":
            head_offset = offset
        records.extend(struct.pack(">4sIII", tag, csum, offset, len(tdata)))
        padded = pad4(tdata)
        body.extend(padded)
        offset += len(padded)

    font_bytes = bytearray(sfnt_header + records + body)
    whole_csum = calc_checksum(bytes(font_bytes))
    check_adj = (0xB1B0AFBA - whole_csum) & 0xFFFFFFFF
    struct.pack_into(">I", font_bytes, head_offset + 8, check_adj)

    return bytes(font_bytes)


# ---------------------------------------------------------------------------
# 6. Main
# ---------------------------------------------------------------------------

def main() -> None:
    print(f"Reading {SRC_PNG}...")
    w, h, alpha = read_png_alpha(SRC_PNG)
    print(f"Image size: {w}x{h}")

    letter_masks = segment_letters(w, h, alpha)

    # Glyph 0: .notdef (simple hollow rectangle)
    notdef_contours = [
        [(60, 0, True), (60, 700, True), (460, 700, True), (460, 0, True)],
        [(120, 60, True), (400, 60, True), (400, 640, True), (120, 640, True)],
    ]
    glyphs: list[dict] = [
        {
            "name": ".notdef",
            "contours": notdef_contours,
            "xMin": 60, "yMin": 0, "xMax": 460, "yMax": 700,
            "advanceWidth": 520, "lsb": 60,
        },
        {
            "name": "space",
            "contours": [],
            "xMin": 0, "yMin": 0, "xMax": 0, "yMax": 0,
            "advanceWidth": SPACE_ADVANCE, "lsb": 0,
        },
    ]
    char_to_gid: dict[int, int] = {0x20: 1}

    for ch in LETTERS:
        gw, gh, grid = letter_masks[ch]
        contours, xmin, ymin, xmax, ymax = extract_glyph_contours(gw, gh, grid)
        adv = xmax + SIDE_BEARING
        gid = len(glyphs)
        glyphs.append({
            "name": ch,
            "contours": contours,
            "xMin": xmin, "yMin": ymin, "xMax": xmax, "yMax": ymax,
            "advanceWidth": adv, "lsb": xmin,
        })
        # Map both uppercase and lowercase to the same all-caps glyph
        char_to_gid[ord(ch)] = gid
        char_to_gid[ord(ch.lower())] = gid
        total_pts = sum(len(c) for c in contours)
        print(f"  {ch}: {len(contours)} contours, {total_pts:3d} pts, bbox=[{xmin}..{xmax}]x[{ymin}..{ymax}], adv={adv}")

    ttf_bytes = build_ttf(glyphs, char_to_gid)
    OUT_TTF.parent.mkdir(parents=True, exist_ok=True)
    OUT_TTF.write_bytes(ttf_bytes)
    print(f"\nWrote {OUT_TTF} ({len(ttf_bytes):,} bytes)")


if __name__ == "__main__":
    main()
