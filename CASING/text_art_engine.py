"""
Vector Typography & Medical-Tech Artwork Engine for manifold3d
Converts Windows TrueType (.ttf) fonts via high-res sub-pixel Marching Squares +
Douglas-Peucker simplification into exact watertight manifold3d.CrossSection solids,
plus crisp parametric paint-pen-ready vector icons (stroke >= 0.90 mm, depth 0.60 mm).
"""

import math
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import manifold3d as m3d

FONT_ERAS_BOLD = r"C:\Windows\Fonts\ERASBD.TTF"     # Sleek modern wearable logo font (LanSia IoT)
FONT_BAUHAUS   = r"C:\Windows\Fonts\BAUHS93.TTF"    # Unique geometric designer font (Team names!)
FONT_AGENCY_B  = r"C:\Windows\Fonts\AGENCYB.TTF"    # Futuristic tech display font (Labels / SOS)


# ==============================================================================
# 1. SUB-PIXEL MARCHING SQUARES CONTOUR EXTRACTOR (PURE NUMPY)
# ==============================================================================
# Lookup table of segment pairs per marching-squares cell index (4-bit: BL, BR, TR, TL)
# Edges: 0=bottom, 1=right, 2=top, 3=left
_MS_TABLE = {
    0:  [],
    1:  [(3, 0)],
    2:  [(0, 1)],
    3:  [(3, 1)],
    4:  [(1, 2)],
    5:  [(3, 2), (0, 1)],
    6:  [(0, 2)],
    7:  [(3, 2)],
    8:  [(2, 3)],
    9:  [(2, 0)],
    10: [(0, 3), (2, 1)],
    11: [(2, 1)],
    12: [(1, 3)],
    13: [(1, 0)],
    14: [(0, 3)],
    15: [],
}


def _dp_simplify(pts, eps):
    """Iterative Douglas-Peucker simplification for a closed polygon ring."""
    n = len(pts)
    if n <= 4:
        return pts
    arr = np.asarray(pts, dtype=np.float64)
    keep = np.zeros(n, dtype=bool)
    keep[0] = True
    keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        i0, i1 = stack.pop()
        if i1 - i0 <= 1:
            continue
        a, b = arr[i0], arr[i1]
        ab = b - a
        ab_len2 = float(ab[0] * ab[0] + ab[1] * ab[1])
        seg = arr[i0 + 1:i1]
        if ab_len2 < 1e-12:
            d2 = np.sum((seg - a) ** 2, axis=1)
        else:
            t = np.clip(((seg - a) @ ab) / ab_len2, 0.0, 1.0)
            proj = a + t[:, None] * ab
            d2 = np.sum((seg - proj) ** 2, axis=1)
        idx = int(np.argmax(d2))
        if d2[idx] > eps * eps:
            mid = i0 + 1 + idx
            keep[mid] = True
            stack.append((i0, mid))
            stack.append((mid, i1))
    return arr[keep].tolist()


def _extract_contours(field, level=0.5):
    """
    Extract closed 2D iso-contours from a 2D float image (H, W) with 0 border padding.
    Returns list of polygons in (x_col, y_row) coordinates.
    """
    h, w = field.shape
    v00 = field[:-1, :-1]  # TL (row y, col x)
    v10 = field[:-1, 1:]   # TR
    v11 = field[1:, 1:]    # BR
    v01 = field[1:, :-1]   # BL

    # 4-bit case: bit0=BL, bit1=BR, bit2=TR, bit3=TL (Cartesian Y-down matches edge table!)
    case = (
        ((v01 >= level).astype(np.uint8) << 0) |
        ((v11 >= level).astype(np.uint8) << 1) |
        ((v10 >= level).astype(np.uint8) << 2) |
        ((v00 >= level).astype(np.uint8) << 3)
    )

    active = np.argwhere((case != 0) & (case != 15))
    if len(active) == 0:
        return []

    def edge_pt(r, c, edge):
        if edge == 0:  # bottom: BL (r+1, c) -> BR (r+1, c+1)
            a, b = field[r + 1, c], field[r + 1, c + 1]
            t = (level - a) / (b - a) if abs(b - a) > 1e-9 else 0.5
            return (c + t, r + 1.0)
        elif edge == 1:  # right: BR (r+1, c+1) -> TR (r, c+1)
            a, b = field[r + 1, c + 1], field[r, c + 1]
            t = (level - a) / (b - a) if abs(b - a) > 1e-9 else 0.5
            return (c + 1.0, r + 1.0 - t)
        elif edge == 2:  # top: TL (r, c) -> TR (r, c+1)
            a, b = field[r, c], field[r, c + 1]
            t = (level - a) / (b - a) if abs(b - a) > 1e-9 else 0.5
            return (c + t, float(r))
        else:  # left: TL (r, c) -> BL (r+1, c)
            a, b = field[r, c], field[r + 1, c]
            t = (level - a) / (b - a) if abs(b - a) > 1e-9 else 0.5
            return (float(c), r + t)

    # Quantized endpoint key for O(1) contour chaining
    def key(pt):
        return (int(round(pt[0] * 1000)), int(round(pt[1] * 1000)))

    adj = {}
    for r, c in active:
        r, c = int(r), int(c)
        for e_a, e_b in _MS_TABLE[int(case[r, c])]:
            p_a = edge_pt(r, c, e_a)
            p_b = edge_pt(r, c, e_b)
            ka, kb = key(p_a), key(p_b)
            if ka == kb:
                continue
            adj.setdefault(ka, []).append((kb, p_a, p_b))
            adj.setdefault(kb, []).append((ka, p_b, p_a))

    visited_edges = set()
    polys = []
    for start_k in list(adj.keys()):
        for nb_k, p_start, p_next in adj[start_k]:
            ek = (start_k, nb_k) if start_k < nb_k else (nb_k, start_k)
            if ek in visited_edges:
                continue
            ring = [p_start]
            visited_edges.add(ek)
            prev_k = start_k
            curr_k = nb_k
            curr_p = p_next
            while curr_k != start_k:
                ring.append(curr_p)
                found = False
                for nxt_k, _, nxt_p in adj.get(curr_k, []):
                    ek2 = (curr_k, nxt_k) if curr_k < nxt_k else (nxt_k, curr_k)
                    if ek2 not in visited_edges:
                        visited_edges.add(ek2)
                        prev_k = curr_k
                        curr_k = nxt_k
                        curr_p = nxt_p
                        found = True
                        break
                if not found:
                    break
            if len(ring) >= 3:
                polys.append(ring)
    return polys


def text_to_cross_section(text, font_path, cap_height_mm, cx=0.0, cy=0.0,
                          px_per_mm=16.0, dilate_mm=0.0, mirror_x=False, mirror_y=False,
                          max_width_mm=None):
    """
    Render text in a Windows TTF font and return a clean manifold3d.CrossSection
    centered at (cx, cy) with exact visual height cap_height_mm (and optional max_width_mm clamp).
    """
    # Render at large pixel font size for crisp curves
    px_h = max(64, int(round(cap_height_mm * px_per_mm * 1.45)))
    font = ImageFont.truetype(font_path, px_h)
    dummy = Image.new("L", (16, 16), 0)
    dd = ImageDraw.Draw(dummy)
    bbox = dd.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    pad = int(round(max(12, px_per_mm * 1.5)))
    img = Image.new("L", (tw + 2 * pad, th + 2 * pad), 0)
    draw = ImageDraw.Draw(img)
    draw.text((pad - bbox[0], pad - bbox[1]), text, font=font, fill=255)

    # Light Gaussian smoothing gives sub-pixel smooth curved contours via Marching Squares
    img = img.filter(ImageFilter.GaussianBlur(radius=0.8))
    field = np.asarray(img, dtype=np.float64) / 255.0

    # Measure actual glyph pixel span (where field >= 0.5)
    ys, xs = np.where(field >= 0.5)
    if len(xs) == 0:
        raise ValueError(f"Empty text raster for {text!r}")
    x0, x1 = float(xs.min()), float(xs.max())
    y0, y1 = float(ys.min()), float(ys.max())
    real_h_px = max(1.0, y1 - y0)
    real_w_px = max(1.0, x1 - x0)

    scale = cap_height_mm / real_h_px
    if max_width_mm is not None and real_w_px * scale > max_width_mm:
        scale = max_width_mm / real_w_px

    mx = (x0 + x1) / 2.0
    my = (y0 + y1) / 2.0

    raw_polys = _extract_contours(field, level=0.5)
    mm_polys = []
    for ring in raw_polys:
        pts_mm = []
        for px, py in ring:
            x = (px - mx) * scale
            y = -(py - my) * scale  # Flip image Y-down to CAD Y-up
            if mirror_x:
                x = -x
            if mirror_y:
                y = -y
            pts_mm.append([cx + x, cy + y])
        simp = _dp_simplify(pts_mm, eps=0.045)
        if len(simp) >= 3:
            mm_polys.append(simp)

    cs = m3d.CrossSection.even_odd(mm_polys)
    if abs(dilate_mm) > 1e-4:
        cs = cs.offset(dilate_mm, m3d.JoinType.Round)
    return cs


# ==============================================================================
# 2. PARAMETRIC VECTOR ARTWORK PRIMITIVES (PAINT-PEN-READY: STROKE >= 0.90 MM!)
# ==============================================================================
def polyline_cs(points, stroke_w, closed=False, seg=16):
    """Create a thick rounded-cap polyline CrossSection from a list of 2D points."""
    parts = []
    r = stroke_w / 2.0
    n = len(points)
    count = n if closed else n - 1
    for i in range(count):
        p0 = points[i]
        p1 = points[(i + 1) % n]
        c0 = m3d.CrossSection.circle(r, seg).translate(p0)
        c1 = m3d.CrossSection.circle(r, seg).translate(p1)
        parts.append(m3d.CrossSection.batch_hull([c0, c1]))
    return m3d.CrossSection.batch_boolean(parts, m3d.OpType.Add)


def circle_ring_cs(cx, cy, r_mid, stroke_w, seg=36):
    r_out = r_mid + stroke_w / 2.0
    r_in = max(0.1, r_mid - stroke_w / 2.0)
    return (m3d.CrossSection.circle(r_out, seg) - m3d.CrossSection.circle(r_in, seg)).translate([cx, cy])


def arc_cs(cx, cy, r_mid, deg0, deg1, stroke_w, steps=20):
    pts = []
    for i in range(steps + 1):
        a = math.radians(deg0 + (deg1 - deg0) * (i / steps))
        pts.append([cx + r_mid * math.cos(a), cy + r_mid * math.sin(a)])
    return polyline_cs(pts, stroke_w, closed=False, seg=12)


def art_ecg_pulse(width, height, stroke=0.95, cx=0.0, cy=0.0):
    """Crisp medical ECG heartbeat waveform centered at (cx, cy)."""
    hw = width / 2.0
    hh = height / 2.0
    # Classic P-QRS-T ECG wave normalized to [-1..1] x [-1..1]
    norm = [
        (-1.00,  0.00),
        (-0.48,  0.00),
        (-0.38,  0.22),  # P wave
        (-0.28,  0.00),
        (-0.18,  0.00),
        (-0.12, -0.35),  # Q dip
        (-0.02,  1.00),  # R peak!
        ( 0.08, -0.75),  # S dip!
        ( 0.16,  0.00),
        ( 0.28,  0.00),
        ( 0.40,  0.30),  # T wave
        ( 0.52,  0.00),
        ( 1.00,  0.00),
    ]
    pts = [[cx + x * hw, cy + y * hh] for x, y in norm]
    # Add clean round terminal pads at both ends
    wave = polyline_cs(pts, stroke, closed=False)
    dot_l = m3d.CrossSection.circle(stroke * 0.85, 18).translate([cx - hw, cy])
    dot_r = m3d.CrossSection.circle(stroke * 0.85, 18).translate([cx + hw, cy])
    return m3d.CrossSection.batch_boolean([wave, dot_l, dot_r], m3d.OpType.Add)


def art_heart_pulse(size=10.0, stroke=0.95, cx=0.0, cy=0.0):
    """Iconic Care Heart outline with integrated mini ECG pulse across the center."""
    pts = []
    # Smooth parametric heart curve sampled at 40 pts
    for i in range(40):
        t = 2.0 * math.pi * (i / 40.0)
        x = 16.0 * (math.sin(t) ** 3)
        y = 13.0 * math.cos(t) - 5.0 * math.cos(2 * t) - 2.0 * math.cos(3 * t) - math.cos(4 * t)
        pts.append([cx + (x / 32.0) * size, cy + ((y + 2.0) / 30.0) * size])
    heart = polyline_cs(pts, stroke, closed=True, seg=12)
    pulse = polyline_cs([
        [cx - size * 0.34, cy - size * 0.02],
        [cx - size * 0.14, cy - size * 0.02],
        [cx - size * 0.05, cy + size * 0.22],
        [cx + size * 0.06, cy - size * 0.22],
        [cx + size * 0.15, cy - size * 0.02],
        [cx + size * 0.34, cy - size * 0.02],
    ], stroke * 0.85, closed=False, seg=10)
    return heart + pulse


def art_wifi_signal(size=10.0, stroke=0.95, cx=0.0, cy=0.0):
    """Crisp IoT 3-arc WiFi/BLE wireless icon + bold node dot."""
    base_y = cy - size * 0.36
    dot = m3d.CrossSection.circle(stroke * 0.95, 20).translate([cx, base_y])
    a1 = arc_cs(cx, base_y, size * 0.28, 42, 138, stroke)
    a2 = arc_cs(cx, base_y, size * 0.54, 42, 138, stroke)
    a3 = arc_cs(cx, base_y, size * 0.80, 42, 138, stroke)
    return m3d.CrossSection.batch_boolean([dot, a1, a2, a3], m3d.OpType.Add)


def art_sound_waves(size=8.0, stroke=0.90, cx=0.0, cy=0.0):
    """Acoustic speaker sound-wave arcs pointing right."""
    a1 = arc_cs(cx - size * 0.35, cy, size * 0.30, -45, 45, stroke)
    a2 = arc_cs(cx - size * 0.35, cy, size * 0.62, -45, 45, stroke)
    a3 = arc_cs(cx - size * 0.35, cy, size * 0.94, -45, 45, stroke)
    return m3d.CrossSection.batch_boolean([a1, a2, a3], m3d.OpType.Add)


def art_corner_brackets(w, h, arm=4.5, stroke=0.95, cx=0.0, cy=0.0):
    """4 Futuristic HUD corner brackets framing the LCD bezel."""
    hw, hh = w / 2.0, h / 2.0
    parts = []
    for sx in (-1, 1):
        for sy in (-1, 1):
            x, y = cx + sx * hw, cy + sy * hh
            pts = [[x - sx * arm, y], [x, y], [x, y - sy * arm]]
            parts.append(polyline_cs(pts, stroke, closed=False, seg=12))
    return m3d.CrossSection.batch_boolean(parts, m3d.OpType.Add)


def art_circuit_divider(width=46.0, stroke=0.90, cx=0.0, cy=0.0):
    """Sleek symmetrical PCB trace divider with 45-deg jogs and solder-pad nodes."""
    hw = width / 2.0
    pts_l = [[cx - hw, cy], [cx - hw * 0.42, cy], [cx - hw * 0.32, cy + 1.6], [cx - hw * 0.14, cy + 1.6]]
    pts_r = [[cx + hw, cy], [cx + hw * 0.42, cy], [cx + hw * 0.32, cy + 1.6], [cx + hw * 0.14, cy + 1.6]]
    parts = [
        polyline_cs(pts_l, stroke),
        polyline_cs(pts_r, stroke),
        m3d.CrossSection.circle(stroke * 0.95, 18).translate([cx - hw, cy]),
        m3d.CrossSection.circle(stroke * 0.95, 18).translate([cx + hw, cy]),
        m3d.CrossSection.circle(stroke * 0.95, 18).translate([cx, cy + 1.6]),
    ]
    return m3d.CrossSection.batch_boolean(parts, m3d.OpType.Add)


def art_tech_frame(w, h, chamfer=4.5, stroke=0.95, cx=0.0, cy=0.0):
    """Octagonal cyber-medical frame with 45-deg cut corners (clean perimeter border)."""
    hw, hh = w / 2.0, h / 2.0
    c = chamfer
    pts = [
        [cx - hw + c, cy + hh], [cx + hw - c, cy + hh],
        [cx + hw, cy + hh - c], [cx + hw, cy - hh + c],
        [cx + hw - c, cy - hh], [cx - hw + c, cy - hh],
        [cx - hw, cy - hh + c], [cx - hw, cy + hh - c],
    ]
    return polyline_cs(pts, stroke, closed=True, seg=12)


def art_care_shield(size=11.0, stroke=0.95, cx=0.0, cy=0.0):
    """Guardian Medical Shield emblem with crisp inner medical '+' cross."""
    s = size / 2.0
    shield_pts = [
        [cx, cy + s * 1.05],
        [cx + s * 0.88, cy + s * 0.65],
        [cx + s * 0.80, cy - s * 0.20],
        [cx, cy - s * 1.05],
        [cx - s * 0.80, cy - s * 0.20],
        [cx - s * 0.88, cy + s * 0.65],
    ]
    shield = polyline_cs(shield_pts, stroke, closed=True, seg=12)
    cross_v = polyline_cs([[cx, cy - s * 0.36], [cx, cy + s * 0.42]], stroke * 1.05)
    cross_h = polyline_cs([[cx - s * 0.38, cy + s * 0.03], [cx + s * 0.38, cy + s * 0.03]], stroke * 1.05)
    return m3d.CrossSection.batch_boolean([shield, cross_v, cross_h], m3d.OpType.Add)


def art_hex_cluster(cx=0.0, cy=0.0, r=2.6, stroke=0.85, flip_x=False):
    """Small sleek 3-hexagon tech pattern (set flip_x=True for exact left/right mirror symmetry!)."""
    def one_hex(hx, hy):
        pts = [[hx + r * math.cos(math.radians(60 * i + 30)),
                hy + r * math.sin(math.radians(60 * i + 30))] for i in range(6)]
        return polyline_cs(pts, stroke, closed=True, seg=10)
    dx = (r * math.sqrt(3) + 0.5) * (-1.0 if flip_x else 1.0)
    dy = r * 1.5 + 0.4
    return m3d.CrossSection.batch_boolean([
        one_hex(cx, cy),
        one_hex(cx + dx * 0.5, cy + dy),
        one_hex(cx + dx * 0.5, cy - dy),
    ], m3d.OpType.Add)


def art_lightning_bolt(height=7.0, cx=0.0, cy=0.0):
    """Crisp solid charging lightning bolt icon (for TP4056 USB-C port & SS12D10)."""
    s = height / 10.0
    pts = [
        [cx + 1.0 * s, cy + 5.0 * s],
        [cx - 2.6 * s, cy - 0.4 * s],
        [cx + 0.2 * s, cy - 0.4 * s],
        [cx - 1.2 * s, cy - 5.0 * s],
        [cx + 2.8 * s, cy + 0.6 * s],
        [cx + 0.0 * s, cy + 0.6 * s],
    ]
    return m3d.CrossSection([pts])


def art_battery_icon(w=6.4, h=3.6, stroke=0.85, cx=0.0, cy=0.0):
    """Clean battery symbol beside SS12D10 switch."""
    hw, hh = w / 2.0, h / 2.0
    body = polyline_cs([
        [cx - hw, cy - hh], [cx + hw - 0.9, cy - hh],
        [cx + hw - 0.9, cy + hh], [cx - hw, cy + hh],
    ], stroke, closed=True, seg=10)
    nub = m3d.CrossSection.square([1.1, h * 0.55], center=True).translate([cx + hw, cy])
    bar = m3d.CrossSection.square([stroke * 1.1, h * 0.55], center=True).translate([cx - hw * 0.35, cy])
    return m3d.CrossSection.batch_boolean([body, nub, bar], m3d.OpType.Add)


if __name__ == "__main__":
    cs1 = text_to_cross_section("LanSia IoT", FONT_ERAS_BOLD, 6.8)
    cs2 = text_to_cross_section("RAFFA • DIAS", FONT_BAUHAUS, 6.4)
    cs3 = text_to_cross_section("FABIAN • TOMY", FONT_BAUHAUS, 6.4)
    cs4 = art_heart_pulse(10.0)
    cs5 = art_care_shield(11.0)
    for name, c in [("LanSia IoT", cs1), ("RAFFA DIAS", cs2), ("FABIAN TOMY", cs3), ("Heart", cs4), ("Shield", cs5)]:
        b = c.bounds()
        m = m3d.Manifold.extrude(c, 0.6)
        print(f"  {name:14s}: area={c.area():6.2f} mm2 | size={b[2]-b[0]:5.2f}x{b[3]-b[1]:5.2f} mm | manifold={m.status()}")
