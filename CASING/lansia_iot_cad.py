"""
LanSia IoT Wearable Enclosure — Konsep C v3 FINAL (3-Part Modular Medical Pager)
Data-Driven Parametric 3D CAD Generator (manifold3d + trimesh + TrueType Vector Art)

Single Source of Truth:
  data/PickAndPlace_PCB1_2026_12_15.csv (EasyEDA Pro Pick-and-Place)
  Cross-verified with 3D_PCB1_2026-12-15 (4).obj for FR4 outline & component Z heights.

v3 Final Engineering & Aesthetic Highlights:
  1. Unified M3 x 10 mm screws across ENTIRE product (clip flanges thickened to 4.55 mm so
     M3x10 stops +0.60 mm clear of boss bottom; lower bridge uses clean 1x centered M3!).
  2. ESP32-WROOM-32U + Flexible FPC Antenna: dedicated smooth RF sticker zone on upper-right
     inner wall (40x18 mm w/ alignment ticks) + upper top inner wall (36x18 mm) + IPEX coax slot.
  3. Zero internal overhangs on Mid-Chassis (45-deg self-supporting north-left PCB ramp).
  4. Active Z Hold-Down columns on Front Lid locking SS12D10 & TP4056 cleanly without hot glue.
  5. 3x wider D-pad flange clearance (0.60 mm) + 4 sturdy PCB clamp posts + LED light-pipe baffles
     (Ø1.85 mm ready for optional clear 1.75 mm PLA filament light-pipes!).
  6. Paint-Pen-Ready Debossed Typography & Medical-Tech Artwork (0.60 mm deep = 3 layers @ 0.20 mm):
     - Front Lid: "LanSia IoT" (Eras Bold ITC), ECG Pulse, Care Heart, IoT WiFi, HUD brackets,
       circuit divider, speaker waves, "SOS" label.
     - Sides: Charging lightning bolt (TP4056), Battery & Bolt mode icons (SS12D10).
     - Rear Battery Cover: Guardian Shield + ECG + Octagonal Tech Frame + Honeycomb accents +
       "RAFFA", "DIAS", "FABIAN", "TOMY" (Bauhaus 93 bold stencil-safe typography!).
     - Belt Loop Bridge outer face: vertical ECG heartbeat & grip accent.

Outputs (output_stl/):
  01_rear_battery_cover.stl      (Rear outer face down, Z=0)
  02_main_mid_chassis.stl        (Rear rim down, electronics bay UP)
  03_front_lid.stl               (Front outer face down, Z=0)
  04_buttons_and_plug_set.stl    (Cap faces & Dust Plug down, Z=0, 0% support)
  05a_belt_loop_bridge.stl       (Flat on side, Z=0, 0% support, 3x M3x10)
  05b_belt_clip_spring.stl       (Flat on side, Z=0, 0% support, 2x M3x10)
  06_full_assembly_preview.stl   (Full assembly preview in assembly coordinates)
"""

import csv
import math
import os
import sys
import numpy as np
import manifold3d as m3d
import trimesh

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)
import text_art_engine as art

# ==============================================================================
# 0. PATHS & CSV PARSING (SINGLE SOURCE OF TRUTH)
# ==============================================================================
CSV_PATH = os.path.join(BASE_DIR, "data", "PickAndPlace_PCB1_2026_12_15.csv")
OUT_DIR = os.path.join(BASE_DIR, "output_stl")
os.makedirs(OUT_DIR, exist_ok=True)


def parse_pick_and_place(csv_path):
    comps = {}
    with open(csv_path, "r", encoding="utf-16") as f:
        reader = csv.DictReader(f, delimiter="\t")
        for row in reader:
            des = row["Designator"].strip()
            def mm(s):
                return float(s.replace("mm", "").strip())
            comps[des] = {
                "device": row["Device"].strip(),
                "footprint": row["Footprint"].strip(),
                "x": mm(row["Mid X"]),
                "y": mm(row["Mid Y"]),
                "ref_x": mm(row["Ref X"]),
                "ref_y": mm(row["Ref Y"]),
                "pad_x": mm(row["Pad X"]),
                "pad_y": mm(row["Pad Y"]),
                "layer": row["Layer"].strip(),
                "rot": float(row["Rotation"].strip()),
            }
    return comps


COMPS = parse_pick_and_place(CSV_PATH)

# Exact FR4 outline from 3D OBJ (mtl41/mtl42) in the same CSV coordinate system:
PCB_CSV_X0 = 65.7158
PCB_CSV_Y0 = -97.0985
PCB_W = 30.575       # X span of FR4 (65.7158 .. 96.2905)
PCB_L = 55.975       # Y span of FR4 (-97.0985 .. -41.1238)
PCB_T = 1.600        # FR4 thickness
PCB_CORNER_R = 2.00  # FR4 corner fillet

# ==============================================================================
# 1. CENTRALIZED PARAMETRIC CONFIGURATION (ALL DIMENSIONS IN MM)
# ==============================================================================
SEG = 48
TOL_FIT = 0.30       # PETG-tuned lid-body step-lip clearance (clean snap in Bambu A1 PETG!)
TOL_BTN = 0.40       # PETG-tuned button sliding radial clearance (butter-smooth PETG-on-PETG!)
TOL_PLUG = 0.25      # PETG-tuned snap-in dust plug clearance (firm fit without seizing!)
TOL_BAT_XY = 1.50    # LiPo battery tolerance per side in X & Y
ENGRAVE_D = 0.60     # 3 layers @ 0.20 mm -> crisp paint-pen-ready deboss depth!
BRIDGE_MEMBRANE = 0.40  # 2-layer sacrificial Voron bridge @ 0.20mm -> ZERO supports on Front Lid & Rear Cover!

# --- Outer Enclosure Envelope (v5 ULTRA-COMPACT STACKED Opsi A: 54 x 78.5 x 38 mm, -36% volume!) ---
ENC_W = 54.00        # X: -27.0 .. +27.0 (-8.0 mm narrower than v3.1!)
ENC_L = 78.50        # Y:   0.0 ..  78.5 (-17.5 mm shorter body than v3.1!)
ENC_R = 5.80         # Smooth ergonomic corner fillet radius
WALL = 2.40          # Perimeter wall thickness (6 perimeters @ 0.4 mm PETG — rock-solid!)
BEVEL_OUT = 1.40     # 45-deg front & rear perimeter chamfer

# --- Master Z-Stackup (v5 STACKED: STILL 38.0 mm thin! ZERO extra height, ALL 0.20 mm multiples!) ---
Z_REAR_OUT = 0.00
Z_REAR_IN = 1.80       # 1.80 mm floor (0.60 mm engraving leaves 1.20 mm = 6 solid PETG layers)
Z_REAR_SPLIT = 2.80    # Rear Cover / Mid-Chassis outer seam
Z_BAT_TOP = 7.20       # 5.40 mm clear for 5.0 mm LiPo
Z_MID_TOP = 8.60       # 1.40 mm = 7 solid PETG layers anti-puncture Mid-Deck
Z_PCB_BOT = 23.40      # 14.80 mm clear for UNCUT 17 mm male pin headers U13/U14!
Z_PCB_TOP = 25.00      # 1.60 mm FR4
Z_FRONT_SPLIT = 33.60  # Mid-Chassis / Front Lid seam
Z_LID_IN = 35.80       # 10.80 mm above PCB top (4.30 mm above ESP32-U, 1.80 mm above mated IPEX!)
Z_FRONT_OUT = 38.00    # 2.20 mm thick front roof (0.60 mm engraving leaves 1.60 mm solid + full M2x4 depth!)

# --- PCB Placement in Enclosure Coordinates ---
PCB_X0 = -PCB_W / 2.0
PCB_Y0 = 3.00


def pcb_xy(des):
    c = COMPS[des]
    return (PCB_X0 + (c["x"] - PCB_CSV_X0), PCB_Y0 + (c["y"] - PCB_CSV_Y0))


# --- 4x Structural M3 Corner Bosses (Unified M3 x 10 mm self-tapping!) ---
M3_BOSS_POS = [(-20.20, 6.40), (20.20, 6.40), (-20.20, 72.10), (20.20, 72.10)]
M3_BOSS_OD = 7.00
M3_PILOT_D = 2.65
M3_CLEAR_D = 3.40
M3_CBORE_D = 6.20
M3_CBORE_DEPTH = 2.80
Z_REAR_BOSS_MATE = 5.00

# --- Rear LiPo Battery Bay (55 x 40 x 5.0 mm, PCM + cables on 55 mm right long side) ---
TOL_BAT_XY = 1.00
BAT_CELL_W = 40.00
BAT_CELL_L = 55.00
BAT_CELL_T = 5.00
BAT_POCKET_W = BAT_CELL_W + 2 * TOL_BAT_XY   # 42.00 mm (X: -21.00 .. +21.00)
BAT_POCKET_L = BAT_CELL_L + 2 * TOL_BAT_XY   # 57.00 mm (Y:  10.75 ..  67.75)
BAT_Y_MIN = 10.75
BAT_Y_MAX = BAT_Y_MIN + BAT_POCKET_L         # 67.75 mm
BAT_X_MIN = -BAT_POCKET_W / 2.0              # -21.00 mm
BAT_X_MAX = BAT_POCKET_W / 2.0               # +21.00 mm
BAT_PCM_X_MAX = 24.20                        # 4.20 mm right-side PCM & wire channel!

# --- Dual Interchangeable Belt System (Unified M3 x 10 mm — ZERO bottoming out!) ---
#     Upper pad (Y=72.3): 2x M3 at X=±7.00 -> used by BOTH 05a Bridge & 05b Spring Clip
#     Lower pad (Y=6.2):  1x centered M3 at X=0.00 -> clean 3-point triangle for 05a Bridge!
#     Screw head sits at Z=-4.00 -> M3x10 tip reaches Z=+6.00 vs pilot bottom Z=+6.60 (+0.60 mm margin!)
CLIP_W = 22.00
CLIP_SCREW_X = 7.00
CLIP_TOP_Y = 72.30
CLIP_BOT_Y = 6.20
CLIP_RECESS_W = CLIP_W + 0.60   # 22.60 mm
CLIP_TOP_RECESS_H = 7.20        # Y: 68.7 .. 75.9
CLIP_BOT_RECESS_H = 7.20        # Y:  2.6 ..  9.8
CLIP_RECESS_D = 1.00
CLIP_SCREW_HEAD_Z = -4.00       # Guarantees M3x10 stops at +6.00 inside +6.60 deep boss!

# --- Top-Right Shoulder Lanyard Loop (offset cleanly to +X so Top-Center TP4056 USB-C is 100% clear!) ---
LAN_CX = 15.80
LAN_W = 12.00
LAN_PROTRUDE = 5.40
LAN_Z0 = 14.00
LAN_Z1 = 21.60
LAN_SLOT_W = 6.20
LAN_SLOT_H = 3.20

# --- Off-Board Modules ---
# 1. LCD ST7789 1.3" 7-pin SPI (GMT130-V1.0) + M2 Metric Bolt Force-Fit Bosses
LCD_PCB_W = 27.78
LCD_PCB_L = 39.22
LCD_PCB_T = 1.60
LCD_GLASS_T = 1.55
LCD_M2_PX = 22.78
LCD_M2_PY = 34.22
LCD_CENTER_X = 0.00
LCD_CENTER_Y = 52.00          # Compact Stacked Y: LCD PCB 32.4..71.6, active window 41.0..65.0!
LCD_WIN_OFFSET_Y = 1.00       # Active window centered at Y = 53.00
LCD_WIN_W = 24.00
LCD_WIN_H = 24.00
LCD_STANDOFF_H = 1.80
M2_BOLT_PILOT_D = 1.85        # Calibrated for M2 metric machine bolt force-fit into PETG
M2_BOSS_OD = 4.20

# 2. GY-BNO055 + flat horizontal JST-XH 4-pin (mounted by user directly under PCB; Z=17.4..23.4 clears TP4056 Z<=15.1!)
BNO_W = 12.00
BNO_L = 20.50
BNO_T = 2.50
BNO_POCKET_W = BNO_W + 0.50
BNO_POCKET_L = BNO_L + 0.50
BNO_CX = 0.00
BNO_Y_MIN = 23.50             # Backup floor pocket cleanly SOUTH of TP4056 (Y>=47.5)!
BNO_Y_MAX = BNO_Y_MIN + BNO_POCKET_L

# 3. TP4056 Type-C — ROTATED PORTRAIT (17.5 W x 28.0 L) & TUCKED UNDER NORTH PCB BETWEEN U13 & U14!
#    Flush at TOP WALL (Y = 76.10), USB-C exits TOP CENTER ("CAS ⚡"), 2.35 mm clear of U13/U14 pins!
TP_W = 17.50                  # Portrait width in X (fits inside 25.4 mm tunnel between U13 & U14!)
TP_L = 28.00                  # Portrait length in Y (tucks 11.5 mm under PCB north end, 8.3 mm below PCB!)
TP_H = 5.50
TP_POCKET_W = TP_W + 0.80     # 18.30 mm (X: -9.15 .. +9.15)
TP_POCKET_L = TP_L + 0.60     # 28.60 mm (Y: 47.50 .. 76.10)
TP_CX = 0.00
TP_Y_MAX = ENC_L - WALL       # 76.10 mm (flush against inner top wall!)
TP_Y_MIN = TP_Y_MAX - TP_POCKET_L  # 47.50 mm
TP_RIB_H = 1.00
TP_USBC_CZ = Z_MID_TOP + TP_RIB_H + 1.40 + 1.60  # 12.60 mm (fits 1.2/1.6mm PCB + optional thin tape!)

# 4. Mini Step-Up 5V Boost Converter — VERTICAL ON THIN 3.8 mm EDGE IN LEFT CORRIDOR!
#    Zero extra length in Y, zero extra height in Z! Slides into vertical slot X = -24.4..-19.8, Y = 33.5..56.3!
STEP_T = 3.80                 # Board thickness in X (vertical orientation)
STEP_L = 22.00                # Length in Y
STEP_H = 11.00                # Width standing upright in Z (Z = 9.6..20.6, 2.8 mm clear below PCB!)
STEP_POCKET_X = STEP_T + 0.80 # 4.60 mm vertical slot (X: -24.40 .. -19.80)
STEP_X_MIN = -(ENC_W / 2.0 - WALL) + 0.20  # -24.40 mm
STEP_Y_MIN = 33.50
STEP_POCKET_L = STEP_L + 0.80 # 22.80 mm (Y: 33.50 .. 56.30)
STEP_RIB_H = 1.00

# 5. SS12D10 Slide Switch (Right wall Y = 28.2 .. 41.4)
SW_BODY_L = 12.80
SW_BODY_D = 6.70
SW_BODY_H = 6.50
SW_CY = 34.80
SW_CZ = 16.50
SW_POCKET_L = SW_BODY_L + 0.40
SW_POCKET_D = SW_BODY_D + 0.30
SW_POCKET_H = SW_BODY_H + 0.50
SW_SLOT_L = 8.40
SW_SLOT_H = 4.20

# --- 5 Large Ergonomic Elderly Buttons (Flange 0.80 mm -> 0.60 mm neighbor flange gap!) ---
SW_POS = {k: pcb_xy(k) for k in ["UP", "DOWN", "BACK", "OK", "START"]}
SW_TOP_Z = {
    "UP": Z_PCB_TOP + 5.00,
    "DOWN": Z_PCB_TOP + 5.00,
    "BACK": Z_PCB_TOP + 5.00,
    "OK": Z_PCB_TOP + 5.00,
    "START": Z_PCB_TOP + 1.95,
}
BTN_COLLAR_H = {"UP": 3.20, "DOWN": 3.20, "BACK": 3.20, "OK": 3.20, "START": 5.00}
BTN_SPECS = {
    "UP":    dict(cx=0.00,   cy=20.80, w=8.40, h=7.00, r=1.80, prot=2.00, stem_d=3.60, sym="up"),
    "DOWN":  dict(cx=0.00,   cy=9.00,  w=8.40, h=7.00, r=1.80, prot=2.00, stem_d=3.60, sym="down"),
    "BACK":  dict(cx=-10.20, cy=14.10, w=7.60, h=7.60, r=1.70, prot=2.00, stem_d=3.60, sym="left"),
    "OK":    dict(cx=10.20,  cy=14.10, w=7.60, h=7.60, r=1.70, prot=2.00, stem_d=3.60, sym="dot"),
    # START: Squircle (r=1.60 instead of near-circle 3.20!) + hidden LEFT anti-rotation poka-yoke keying spline!
    "START": dict(cx=-12.30, cy=24.80, w=8.20, h=7.60, r=1.60, prot=2.80, stem_d=3.00, sym="play",
                  key_protr=1.80, key_w=2.40),
}
BTN_FLANGE_W = 0.80     # 3x wider clearance between adjacent D-pad flanges (0.60 mm!)
BTN_FLANGE_H = 1.20
BTN_PRELOAD_GAP = 0.20

# --- USB-C Upload Port U1 Parameters ---
U1_INNER_W = 10.20
U1_INNER_H = 4.60
U1_INNER_R = 1.60
U1_BOOT_W = 13.60
U1_BOOT_H = 7.60
U1_BOOT_R = 2.60
U1_BOOT_DEPTH = 1.50


# ==============================================================================
# 2. GEOMETRY PRIMITIVES (MANIFOLD3D)
# ==============================================================================
def rrect_cs(w, h, r, cx=0.0, cy=0.0, seg=SEG):
    r = min(r, w / 2.0 - 0.01, h / 2.0 - 0.01)
    if r <= 0.01:
        return m3d.CrossSection.square([w, h], center=True).translate([cx, cy])
    pts = []
    hx, hy = w / 2.0 - r, h / 2.0 - r
    n = max(4, seg // 4)
    corners = [(hx, hy, 0.0), (-hx, hy, math.pi / 2), (-hx, -hy, math.pi), (hx, -hy, 3 * math.pi / 2)]
    for x0, y0, a0 in corners:
        for i in range(n + 1):
            a = a0 + (math.pi / 2.0) * (i / n)
            pts.append([cx + x0 + r * math.cos(a), cy + y0 + r * math.sin(a)])
    return m3d.CrossSection([pts])


def extrude_cs(cs, z0, z1):
    h = z1 - z0
    assert h > 0, f"Invalid extrude height z0={z0}, z1={z1}"
    return m3d.Manifold.extrude(cs, h).translate([0.0, 0.0, z0])


def box(x0, x1, y0, y1, z0, z1):
    return m3d.Manifold.cube([x1 - x0, y1 - y0, z1 - z0], center=False).translate([x0, y0, z0])


def rbox(w, h, r, z0, z1, cx=0.0, cy=0.0, seg=SEG):
    return extrude_cs(rrect_cs(w, h, r, cx, cy, seg), z0, z1)


def cyl(cx, cy, z0, z1, d_bot, d_top=None, seg=SEG):
    if d_top is None:
        d_top = d_bot
    return m3d.Manifold.cylinder(z1 - z0, d_bot / 2.0, d_top / 2.0, seg).translate([cx, cy, z0])


def beveled_rbox(w, h, r, z0, z1, cx=0.0, cy=0.0, bot_chamfer=0.0, top_chamfer=0.0, seg=SEG):
    slabs = []
    eps = 0.02
    if bot_chamfer > 0:
        slabs.append(rbox(w - 2 * bot_chamfer, h - 2 * bot_chamfer, max(0.5, r - bot_chamfer),
                          z0, z0 + eps, cx, cy, seg))
        slabs.append(rbox(w, h, r, z0 + bot_chamfer, z0 + bot_chamfer + eps, cx, cy, seg))
    else:
        slabs.append(rbox(w, h, r, z0, z0 + eps, cx, cy, seg))
    if top_chamfer > 0:
        slabs.append(rbox(w, h, r, z1 - top_chamfer - eps, z1 - top_chamfer, cx, cy, seg))
        slabs.append(rbox(w - 2 * top_chamfer, h - 2 * top_chamfer, max(0.5, r - top_chamfer),
                          z1 - eps, z1, cx, cy, seg))
    else:
        slabs.append(rbox(w, h, r, z1 - eps, z1, cx, cy, seg))
    return m3d.Manifold.batch_hull(slabs)


def union_all(parts):
    parts = [p for p in parts if p is not None and not p.is_empty()]
    if not parts:
        return m3d.Manifold()
    if len(parts) == 1:
        return parts[0]
    return m3d.Manifold.batch_boolean(parts, m3d.OpType.Add)


def diff_all(base, cuts):
    cuts = [c for c in cuts if c is not None and not c.is_empty()]
    if not cuts:
        return base
    return base - union_all(cuts)


def make_outer_envelope_section(z0, z1, bot_ch=0.0, top_ch=0.0):
    return beveled_rbox(ENC_W, ENC_L, ENC_R, z0, z1, 0.0, ENC_L / 2.0,
                        bot_chamfer=bot_ch, top_chamfer=top_ch, seg=SEG)


def make_grip_grooves(z0, z1):
    """4 tactile grip grooves strictly at Y=11.2..19.3 (100% clear of SS12D10 & Mini Step-Up vents!)."""
    cuts = []
    for side in (-1, 1):
        gx = side * (ENC_W / 2.0 + 0.55)
        for gy in [11.2, 13.9, 16.6, 19.3]:
            cuts.append(cyl(gx, gy, z0, z1, 2.0, 2.0, seg=24))
    return cuts


def engrave_on_left_wall(cs_2d, depth=ENGRAVE_D):
    """Map 2D (u=Y, v=Z) CrossSection into a deboss cut on the LEFT outer wall (X = -ENC_W/2)."""
    m = m3d.Manifold.extrude(cs_2d, depth + 0.30)
    mat = np.array([
        [0.0, 0.0, 1.0, -ENC_W / 2.0 - 0.30],
        [1.0, 0.0, 0.0,  0.0],
        [0.0, 1.0, 0.0,  0.0],
    ], dtype=np.float64)
    return m.transform(mat)


def engrave_on_right_wall(cs_2d, depth=ENGRAVE_D):
    """Map 2D (u=Y, v=Z) CrossSection into a deboss cut on the RIGHT outer wall (X = +ENC_W/2)."""
    m = m3d.Manifold.extrude(cs_2d, depth + 0.30)
    mat = np.array([
        [0.0, 0.0, 1.0, ENC_W / 2.0 - depth],
        [1.0, 0.0, 0.0, 0.0],
        [0.0, 1.0, 0.0, 0.0],
    ], dtype=np.float64)
    return m.transform(mat)


def engrave_on_bottom_wall(cs_2d, depth=ENGRAVE_D):
    """Map 2D (u=X, v=Z) CrossSection into a deboss cut on the BOTTOM outer wall (Y = 0)."""
    m = m3d.Manifold.extrude(cs_2d, depth + 0.30)
    # Local (u=X, v=Z, w=0..depth+0.3) -> world (X = u, Y = -0.30 + w, Z = v)
    mat = np.array([
        [1.0, 0.0, 0.0,  0.0],
        [0.0, 0.0, 1.0, -0.30],
        [0.0, 1.0, 0.0,  0.0],
    ], dtype=np.float64)
    return m.transform(mat)


def engrave_on_top_wall(cs_2d, depth=ENGRAVE_D):
    """Map 2D (u=X, v=Z) CrossSection into a deboss cut on the TOP outer wall (Y = ENC_L)."""
    m = m3d.Manifold.extrude(cs_2d, depth + 0.30)
    mat = np.array([
        [1.0, 0.0, 0.0,  0.0],
        [0.0, 0.0, 1.0, ENC_L - depth],
        [0.0, 1.0, 0.0,  0.0],
    ], dtype=np.float64)
    return m.transform(mat)


# ==============================================================================
# 3. PART 1: REAR BATTERY COVER (01_rear_battery_cover.stl)
# ==============================================================================
def build_rear_battery_cover():
    """
    Rear Battery Cover (Z = 0.00 .. 3.00 outer shell, step-lip to 4.20, 4x M3 corner pillars to 5.20).
    - Upper boss pad (Y=82.5): 2x M3 at X=±7.50, hole depth Z=0.50..7.00 (safe for M3x10!)
    - Lower boss pad (Y=10.8): 1x centered M3 at X=0.00, hole depth Z=0.50..7.00 (clean 3-point Bridge!)
    - Paint-pen-ready debossed back plaque (0.60 mm deep, mirrored in X so reads L->R from behind!):
      Octagonal Tech Frame + Guardian Shield + ECG Pulse + "DESIGNED BY" +
      "RAFFA", "DIAS", "FABIAN", "TOMY" (Bauhaus 93 bold) + Honeycomb accents + "LanSia IoT"!
    """
    shell = make_outer_envelope_section(Z_REAR_OUT, Z_REAR_SPLIT, bot_ch=BEVEL_OUT, top_ch=0.0)
    inner_w = ENC_W - 2 * WALL
    inner_l = ENC_L - 2 * WALL
    inner_r = max(1.0, ENC_R - WALL)
    cavity = rbox(inner_w, inner_l, inner_r, Z_REAR_IN, Z_REAR_SPLIT + 0.5, 0.0, ENC_L / 2.0)
    cover = shell - cavity

    # Step-lip (Z = 1.80 .. 4.00)
    lip_out_w = inner_w - 2 * TOL_FIT
    lip_out_l = inner_l - 2 * TOL_FIT
    lip_out_r = max(1.0, inner_r - TOL_FIT)
    lip_thk = 1.30
    lip_outer = rbox(lip_out_w, lip_out_l, lip_out_r, Z_REAR_IN, 4.00, 0.0, ENC_L / 2.0)
    lip_inner = rbox(lip_out_w - 2 * lip_thk, lip_out_l - 2 * lip_thk,
                     max(0.8, lip_out_r - lip_thk), Z_REAR_IN - 0.1, 4.10, 0.0, ENC_L / 2.0)
    lip = lip_outer - lip_inner
    lip_notches = [cyl(bx, by, Z_REAR_IN - 0.1, 4.3, M3_BOSS_OD + 1.2) for bx, by in M3_BOSS_POS]
    lip_notches.append(box(BAT_PCM_X_MAX - 1.2, ENC_W / 2.0, BAT_Y_MIN - 1.0, BAT_Y_MAX + 1.0, Z_REAR_IN - 0.1, 4.3))
    lip = diff_all(lip, lip_notches)

    # 4x M3 Corner Pillars (rise to Z = 5.00)
    pillars = []
    for bx, by in M3_BOSS_POS:
        pillars.append(cyl(bx, by, Z_REAR_IN - 0.2, Z_REAR_BOSS_MATE, M3_BOSS_OD))
        sx = 1 if bx > 0 else -1
        x_a, x_b = (bx, bx + sx * 4.8) if sx > 0 else (bx + sx * 4.8, bx)
        pillars.append(box(x_a, x_b, by - 1.8, by + 1.8, Z_REAR_IN - 0.2, Z_REAR_SPLIT))

    # Upper & Lower Solid Boss Blocks for Dual Belt System (Z = 1.6 .. 7.00 -> 0.40mm closed roof above Z=6.60 hole!)
    clip_top_block = rbox(24.0, CLIP_TOP_RECESS_H, 1.8, Z_REAR_IN - 0.2, 7.00, 0.0, CLIP_TOP_Y)
    clip_bot_block = rbox(24.0, CLIP_BOT_RECESS_H, 1.8, Z_REAR_IN - 0.2, 7.00, 0.0, CLIP_BOT_Y)

    # Gentle Battery Cushioning Ribs (0.20 mm high -> 5.20 mm net battery height!)
    bat_ribs = [
        box(-14.5, 14.5, 19.0, 21.0, Z_REAR_IN - 0.1, 2.00),
        box(-14.5, 14.5, 57.5, 59.5, Z_REAR_IN - 0.1, 2.00),
    ]

    cover = union_all([cover, lip, clip_top_block, clip_bot_block] + pillars + bat_ribs)
    env_full = make_outer_envelope_section(Z_REAR_OUT, 10.0, bot_ch=BEVEL_OUT, top_ch=0.0)
    cover = cover ^ env_full

    # Structural Screw & Keying Recess Cuts (with 0.40 mm sacrificial Voron bridge for 100% SUPPORT-FREE PETG!)
    cuts = []
    for bx, by in M3_BOSS_POS:
        cuts.append(cyl(bx, by, -0.5, M3_CBORE_DEPTH, M3_CBORE_D))
        cuts.append(cyl(bx, by, M3_CBORE_DEPTH + BRIDGE_MEMBRANE, Z_REAR_BOSS_MATE + 0.5, M3_CLEAR_D))

    # Upper Belt Keying Recess & 2x M3 pilot holes (depth Z = 0.50 .. 6.60 -> +0.60 mm clearance for M3x10!)
    cuts.append(rbox(CLIP_RECESS_W, CLIP_TOP_RECESS_H, 0.30, -0.2, CLIP_RECESS_D, 0.0, CLIP_TOP_Y))
    for sx in (-CLIP_SCREW_X, CLIP_SCREW_X):
        cuts.append(cyl(sx, CLIP_TOP_Y, 0.50, 6.60, M3_PILOT_D))

    # Lower Belt Keying Recess & 1x centered M3 pilot hole (clean 3-point Bridge attachment!)
    cuts.append(rbox(CLIP_RECESS_W, CLIP_BOT_RECESS_H, 0.30, -0.2, CLIP_RECESS_D, 0.0, CLIP_BOT_Y))
    cuts.append(cyl(0.0, CLIP_BOT_Y, 0.50, 6.60, M3_PILOT_D))

    # --- PAINT-PEN-READY REAR TYPOGRAPHY & UNIQUE CYBER-MEDICAL ARTWORK (54 x 78.5 mm Ultra-Compact!) ---
    rear_art_cs = [
        art.art_tech_frame(45.0, 54.0, chamfer=4.2, stroke=0.95, cx=0.0, cy=39.25),
        art.art_care_shield(8.4, stroke=0.95, cx=0.0, cy=59.2),
        art.art_ecg_pulse(13.0, 3.8, stroke=0.90, cx=-13.2, cy=59.2),
        art.art_ecg_pulse(13.0, 3.8, stroke=0.90, cx=+13.2, cy=59.2),
        art.text_to_cross_section("OUR TIM", art.FONT_AGENCY_B, 3.6, cx=0.0, cy=51.4,
                                  mirror_x=True, max_width_mm=20.0),
        art.text_to_cross_section("RAFFA",  art.FONT_BAUHAUS, 5.1, cx=0.0, cy=44.2, mirror_x=True, max_width_mm=28.0),
        art.text_to_cross_section("DIAS",   art.FONT_BAUHAUS, 5.1, cx=0.0, cy=37.4, mirror_x=True, max_width_mm=28.0),
        art.text_to_cross_section("FABIAN", art.FONT_BAUHAUS, 5.1, cx=0.0, cy=30.6, mirror_x=True, max_width_mm=30.0),
        art.text_to_cross_section("TOMY",   art.FONT_BAUHAUS, 5.1, cx=0.0, cy=23.8, mirror_x=True, max_width_mm=28.0),
        art.text_to_cross_section("LanSia IoT", art.FONT_ERAS_BOLD, 3.3, cx=0.0, cy=17.0,
                                  mirror_x=True, max_width_mm=25.0),
        art.art_hex_cluster(cx=-16.0, cy=36.0, r=1.9, stroke=0.85, flip_x=True),
        art.art_hex_cluster(cx=+16.0, cy=36.0, r=1.9, stroke=0.85, flip_x=False),
    ]
    rear_art_union = m3d.CrossSection.batch_boolean(rear_art_cs, m3d.OpType.Add)
    cuts.append(extrude_cs(rear_art_union, -0.20, ENGRAVE_D))

    cover = diff_all(cover, cuts)
    return cover


# ==============================================================================
# 4. PART 2: MAIN MID-CHASSIS (02_main_mid_chassis.stl)
# ==============================================================================
def build_main_mid_chassis():
    """
    Main Mid-Chassis (Z = 3.00 .. 36.80):
      - Rear side (Z = 3.00 .. 7.60): LiPo 55x40x5 + PCM channel + upper & lower belt boss cavities
      - Solid 1.80 mm Anti-Puncture Mid-Deck (Z = 7.60 .. 9.40)
      - Front side (Z = 9.40 .. 36.80):
          * GY-BNO055 flat precision pocket + flat JST-XH 4-pin bay
          * TP4056 Type-C bay FLUSH at LEFT wall (Y=64..82.3) + chamfered USB-C + Charge LED + Bolt icon!
          * Mini Step-Up 5V bay (left corridor Y=35.5..58.3)
          * SS12D10 slide switch clamp + right-wall slot + Battery/Bolt icons!
          * Dedicated ESP32-U Flexible FPC Antenna RF Zone (inner right-upper wall 40x18 mm smooth
            w/ corner alignment ticks + inner top wall 36x18 mm smooth + IPEX coax routing notch!)
          * 100% support-free North-Left PCB cradle ramp (45-deg self-supporting chamfer!)
    """
    inner_w = ENC_W - 2 * WALL
    inner_l = ENC_L - 2 * WALL
    inner_r = max(1.0, ENC_R - WALL)

    shell = make_outer_envelope_section(Z_REAR_SPLIT, Z_FRONT_SPLIT, bot_ch=0.0, top_ch=0.0)
    front_cav = rbox(inner_w, inner_l, inner_r, Z_MID_TOP, Z_FRONT_SPLIT + 0.5, 0.0, ENC_L / 2.0)

    # Rear side cavities (Z = 2.80 .. 7.20)
    rear_lip_cav = rbox(inner_w, inner_l, inner_r, Z_REAR_SPLIT - 0.2, 4.25, 0.0, ENC_L / 2.0)
    bat_cav = rbox(BAT_PCM_X_MAX - BAT_X_MIN, BAT_POCKET_L, 2.0,
                   Z_REAR_SPLIT - 0.2, Z_BAT_TOP,
                   (BAT_X_MIN + BAT_PCM_X_MAX) / 2.0, (BAT_Y_MIN + BAT_Y_MAX) / 2.0)
    clip_top_recv = rbox(24.0 + 0.70, CLIP_TOP_RECESS_H + 0.70, 2.0, Z_REAR_SPLIT - 0.2, Z_BAT_TOP, 0.0, CLIP_TOP_Y)
    clip_bot_recv = rbox(24.0 + 0.70, CLIP_BOT_RECESS_H + 0.70, 2.0, Z_REAR_SPLIT - 0.2, Z_BAT_TOP, 0.0, CLIP_BOT_Y)
    rear_pillar_cavs = [cyl(bx, by, Z_REAR_SPLIT - 0.2, Z_REAR_BOSS_MATE, M3_BOSS_OD + 0.60)
                        for bx, by in M3_BOSS_POS]

    chassis = diff_all(shell, [front_cav, rear_lip_cav, bat_cav, clip_top_recv, clip_bot_recv] + rear_pillar_cavs)

    # 4x Structural M3 Corner Bosses (gussets stop 1.40 mm below Z_FRONT_SPLIT for Front Lid step-lip)
    bosses = []
    for bx, by in M3_BOSS_POS:
        bosses.append(cyl(bx, by, Z_REAR_BOSS_MATE, Z_FRONT_SPLIT, M3_BOSS_OD))
        sx = 1 if bx > 0 else -1
        sy = 1 if by > ENC_L / 2 else -1
        xa, xb = (bx, bx + sx * 4.5) if sx > 0 else (bx + sx * 4.5, bx)
        bosses.append(box(xa, xb, by - 1.5, by + 1.5, Z_MID_TOP - 0.2, Z_FRONT_SPLIT - 1.40))
        ya, yb = (by, by + sy * 4.5) if sy > 0 else (by + sy * 4.5, by)
        bosses.append(box(bx - 1.5, bx + 1.5, ya, yb, Z_MID_TOP - 0.2, Z_FRONT_SPLIT - 1.40))

    # Top-Right Shoulder Lanyard Loop (cleanly offset from Top-Center TP4056 USB-C port!)
    lan_arch = beveled_rbox(LAN_W, LAN_PROTRUDE + 3.0, 3.6, LAN_Z0, LAN_Z1,
                            LAN_CX, ENC_L + (LAN_PROTRUDE - 3.0) / 2.0, bot_chamfer=1.0, top_chamfer=1.0)
    lan_slot = rbox(LAN_SLOT_W, LAN_SLOT_H, 1.5, LAN_Z0 - 0.5, LAN_Z1 + 0.5, LAN_CX, ENC_L + 2.2)
    lan_arch = lan_arch - lan_slot

    # INTERNAL ELECTRONICS CRADLES ON MID-DECK (100% SUPPORT-FREE!)
    cradles = []

    # 6A. Backup Floor Space for GY-BNO055 (Y=23.5..44.5, cleanly south of TP4056 Y>=47.5!)
    #     Low 2.0 mm guide rails only, leaving full height open for user's PCB-underside BNO055 + JST-XH!
    bno_wall_t = 1.20
    cradles.append(box(-BNO_POCKET_W / 2.0 - bno_wall_t, -BNO_POCKET_W / 2.0,
                       BNO_Y_MIN, BNO_Y_MAX, Z_MID_TOP - 0.1, Z_MID_TOP + 2.2))
    cradles.append(box(BNO_POCKET_W / 2.0, BNO_POCKET_W / 2.0 + bno_wall_t,
                       BNO_Y_MIN, BNO_Y_MAX, Z_MID_TOP - 0.1, Z_MID_TOP + 2.2))

    # 6B. TP4056 Type-C Bay — PORTRAIT (X=-9.15..+9.15, Y=47.50..76.10), TUCKED BETWEEN U13 & U14!
    tp_wt = 1.20
    tp_h = 4.60
    tp_x0 = TP_CX - TP_POCKET_W / 2.0
    tp_x1 = TP_CX + TP_POCKET_W / 2.0
    tp_y0 = TP_Y_MIN
    tp_y1 = TP_Y_MAX
    # Left & Right retainer walls (X=-10.35..-9.15 and +9.15..+10.35 -> 2.35 mm clear of U13/U14!)
    cradles.append(box(tp_x0 - tp_wt, tp_x0, tp_y0 - tp_wt, tp_y1 + 0.2, Z_MID_TOP - 0.1, Z_MID_TOP + tp_h))
    cradles.append(box(tp_x1, tp_x1 + tp_wt, tp_y0 - tp_wt, tp_y1 + 0.2, Z_MID_TOP - 0.1, Z_MID_TOP + tp_h))
    # South end-stop tabs (open center slot X=-4.5..+4.5 for B+/B-/OUT+/OUT- wires!)
    cradles.append(box(tp_x0 - tp_wt, -4.5, tp_y0 - tp_wt, tp_y0, Z_MID_TOP - 0.1, Z_MID_TOP + tp_h + 0.6))
    cradles.append(box(+4.5, tp_x1 + tp_wt, tp_y0 - tp_wt, tp_y0, Z_MID_TOP - 0.1, Z_MID_TOP + tp_h + 0.6))
    # Cooling ribs under TP4056 (1.00 mm)
    for ry in (53.0, 62.0, 71.0):
        cradles.append(box(tp_x0 + 0.8, tp_x1 - 0.8, ry - 0.8, ry + 0.8, Z_MID_TOP - 0.1, Z_MID_TOP + TP_RIB_H))

    # 6C. Mini Step-Up 5V Vertical Edge Slot — LEFT CORRIDOR (X=-24.4..-19.8, Y=33.5..56.3, Z=9.6..20.6)!
    st_wt = 1.30
    st_h = 8.80  # Tall vertical cradle walls holding the upright 11 mm tall board rock-steady!
    st_x0, st_x1 = STEP_X_MIN, STEP_X_MIN + STEP_POCKET_X
    st_y0, st_y1 = STEP_Y_MIN, STEP_Y_MIN + STEP_POCKET_L
    # Right vertical cradle wall (X = -19.80 .. -18.50 -> 1.80 mm clear of PCB left rail!)
    cradles.append(box(st_x1, st_x1 + st_wt, st_y0 - st_wt, st_y1 + st_wt, Z_MID_TOP - 0.1, Z_MID_TOP + st_h))
    # South & North end stops (with open upper wire notches!)
    cradles.append(box(st_x0 - 0.4, st_x1 + st_wt, st_y0 - st_wt, st_y0, Z_MID_TOP - 0.1, Z_MID_TOP + st_h))
    cradles.append(box(st_x0 - 0.4, st_x1 + st_wt, st_y1, st_y1 + st_wt, Z_MID_TOP - 0.1, Z_MID_TOP + st_h))
    for ry in (st_y0 + 5.0, st_y1 - 5.0):
        cradles.append(box(st_x0 + 0.3, st_x1 - 0.3, ry - 0.8, ry + 0.8, Z_MID_TOP - 0.1, Z_MID_TOP + STEP_RIB_H))

    # 6D. SS12D10 Slide Switch Precision Housing (Right Wall X=+17.6..+24.6, Y=28.2..41.4)
    sw_x_in = ENC_W / 2.0 - WALL - SW_POCKET_D
    sw_x_wall = ENC_W / 2.0 - WALL
    sw_y0 = SW_CY - SW_POCKET_L / 2.0
    sw_y1 = SW_CY + SW_POCKET_L / 2.0
    sw_z0 = SW_CZ - SW_POCKET_H / 2.0
    sw_z1 = SW_CZ + SW_POCKET_H / 2.0
    cradles.append(box(sw_x_in - 1.3, sw_x_wall + 0.2, sw_y0 - 1.3, sw_y1 + 1.3, Z_MID_TOP - 0.1, sw_z0))
    cradles.append(box(sw_x_in - 1.3, sw_x_wall + 0.2, sw_y0 - 1.3, sw_y0, sw_z0 - 0.1, sw_z1 + 0.5))
    cradles.append(box(sw_x_in - 1.3, sw_x_wall + 0.2, sw_y1, sw_y1 + 1.3, sw_z0 - 0.1, sw_z1 + 0.5))
    cradles.append(box(sw_x_in - 1.3, sw_x_in, sw_y0 - 1.3, SW_CY - 4.0, sw_z0 - 0.1, sw_z1 + 0.5))
    cradles.append(box(sw_x_in - 1.3, sw_x_in, SW_CY + 4.0, sw_y1 + 1.3, sw_z0 - 0.1, sw_z1 + 0.5))

    # 6E. ESP32-U Flexible FPC Antenna Subtle Alignment Guide Ticks (Right Inner Wall Y=28..68, Z=21.2..32.4!)
    #     Full 40.0 x 11.2 mm smooth flat RF sticker area above SS12D10 & south of Top-Right M3 boss!
    for ay in (27.6, 68.2):
        cradles.append(box(ENC_W / 2.0 - WALL - 0.6, ENC_W / 2.0 - WALL + 0.1, ay - 0.4, ay + 0.4, 21.2, 32.0))

    # 6F. PCB UTAMA CRADLE SHELVES (100% SUPPORT-FREE, ZERO INTERFERENCE WITH STACKED MODULES!)
    pcb_x_l = PCB_X0
    pcb_x_r = PCB_X0 + PCB_W
    pcb_y_b = PCB_Y0
    pcb_y_t = PCB_Y0 + PCB_L
    pcb_tol = 0.25

    cradles.append(box(pcb_x_l - 1.4, pcb_x_l + 2.4, pcb_y_b, pcb_y_b + 13.0, Z_MID_TOP - 0.1, Z_PCB_BOT))
    cradles.append(box(pcb_x_r - 2.4, pcb_x_r + 1.4, pcb_y_b, pcb_y_b + 13.0, Z_MID_TOP - 0.1, Z_PCB_BOT))
    cradles.append(box(pcb_x_l - 1.4, pcb_x_r + 1.4, pcb_y_b - 0.5, pcb_y_b + 1.7, Z_MID_TOP - 0.1, Z_PCB_BOT))
    # Mid-Left (south of Step-Up Y<=31.5) & Mid-Right (south of SS12D10 Y<=26.5)
    cradles.append(box(pcb_x_l - 1.4, pcb_x_l + 0.95, 21.0, 31.5, Z_MID_TOP - 0.1, Z_PCB_BOT))
    cradles.append(box(pcb_x_r - 1.2, pcb_x_r + 1.4, 21.0, 26.5, Z_MID_TOP - 0.1, Z_PCB_BOT))
    # North-Right Shelf (north of SS12D10 Y>=44.5, cleanly right of TP4056 X>=+10.35!)
    cradles.append(box(pcb_x_r - 1.2, pcb_x_r + 1.4, 44.5, pcb_y_t + 0.3, Z_MID_TOP - 0.1, Z_PCB_BOT))
    # North-Left Shelf (north of Mini Step-Up Y>=58.0, cleanly left of TP4056 X<=-10.35!) + 45-deg ramp!
    cradles.append(box(pcb_x_l - 2.0, pcb_x_l - 0.25, 58.0, 60.4, Z_MID_TOP - 0.1, Z_PCB_BOT))
    nl_ramp = m3d.Manifold.batch_hull([
        box(pcb_x_l - 2.0, pcb_x_l - 0.25, 58.0, 60.4, 21.8, 22.0),
        box(pcb_x_l - 2.0, pcb_x_l + 0.95, 58.0, 60.4, Z_PCB_BOT - 0.2, Z_PCB_BOT),
    ])
    cradles.append(nl_ramp)

    # Lateral & North PCB Locating Walls (100% support-free, clear of ESP32-U can X=-9.1..+8.9 & IPEX!)
    loc_z1 = Z_PCB_TOP + 1.40
    cradles.append(box(pcb_x_l - pcb_tol - 1.2, pcb_x_l - pcb_tol, pcb_y_b, pcb_y_b + 13.0, Z_PCB_BOT - 0.2, loc_z1))
    cradles.append(box(pcb_x_l - pcb_tol - 1.2, pcb_x_l - pcb_tol, 21.0, 31.5, Z_PCB_BOT - 0.2, loc_z1))
    cradles.append(box(pcb_x_l - pcb_tol - 1.2, pcb_x_l - pcb_tol, 58.0, pcb_y_t + 1.4, Z_PCB_BOT - 0.2, loc_z1))
    cradles.append(box(pcb_x_r + pcb_tol, pcb_x_r + pcb_tol + 1.2, pcb_y_b, pcb_y_b + 13.0, Z_PCB_BOT - 0.2, loc_z1))
    cradles.append(box(pcb_x_r + pcb_tol, pcb_x_r + pcb_tol + 1.2, 21.0, 26.5, Z_PCB_BOT - 0.2, loc_z1))
    cradles.append(box(pcb_x_r + pcb_tol, pcb_x_r + pcb_tol + 1.2, 44.5, 55.5, Z_PCB_BOT - 0.2, loc_z1))
    # Dual North-Corner PCB Stops rising solidly from Mid-Deck (X=-16.7..-11.5 and +11.5..+16.7, clear of TP4056 & ESP32!)
    cradles.append(box(pcb_x_l - pcb_tol - 1.2, -11.5, pcb_y_t + pcb_tol, 60.4, Z_MID_TOP - 0.1, loc_z1))
    cradles.append(box(+11.5, pcb_x_r + pcb_tol + 1.2, pcb_y_t + pcb_tol, 60.4, Z_MID_TOP - 0.1, loc_z1))

    chassis = union_all([chassis, lan_arch] + bosses + cradles)

    # ALL SUBTRACTIVE CUTOUTS ON MID-CHASSIS
    cuts = []

    # 7A. Independent Rear & Front M3 Pilot Holes (10.4 mm solid PETG between them!)
    for bx, by in M3_BOSS_POS:
        cuts.append(cyl(bx, by, Z_REAR_BOSS_MATE - 0.2, 13.80, M3_PILOT_D))
        cuts.append(cyl(bx, by, Z_FRONT_SPLIT - 9.40, Z_FRONT_SPLIT + 0.5, M3_PILOT_D))

    # 7B. Battery Wire Pass-Through Portal through Solid Mid-Deck (X=+20.4, Y=63.2 -> over PCM channel!)
    cuts.append(rbox(6.0, 4.4, 1.8, Z_BAT_TOP - 0.3, Z_MID_TOP + 0.3, 20.4, 63.2))

    # 7C. ESP32 Upload USB-C Port (U1 from CSV!) on Bottom Edge + Clear "◀ UPLOAD" Label!
    u1_x, _ = pcb_xy("U1")
    u1_z_center = Z_PCB_TOP + 3.17 / 2.0
    usb_inner = rbox(U1_INNER_W, U1_INNER_H, U1_INNER_R, -1.0, WALL + 1.2, 0.0, 0.0)
    usb_inner = usb_inner.rotate([90, 0, 0]).translate([u1_x, WALL + 0.6, u1_z_center])
    cuts.append(usb_inner)
    usb_boot = rbox(U1_BOOT_W, U1_BOOT_H, U1_BOOT_R, -0.5, U1_BOOT_DEPTH, 0.0, 0.0)
    usb_boot = usb_boot.rotate([90, 0, 0]).translate([u1_x, U1_BOOT_DEPTH, u1_z_center])
    cuts.append(usb_boot)
    upload_arrow = m3d.CrossSection([[[-0.8, u1_z_center], [1.4, u1_z_center - 1.4], [1.4, u1_z_center + 1.4]]])
    upload_txt = art.text_to_cross_section("UPLOAD", art.FONT_AGENCY_B, 4.6, cx=10.8, cy=u1_z_center, max_width_mm=15.5)
    cuts.append(engrave_on_bottom_wall(upload_arrow + upload_txt))

    # 7D. DEDICATED TP4056 USB-C CHARGING PORT + LED FUNNEL + CLEAR "CAS ⚡" LABEL ON TOP WALL (Y = ENC_L)!
    tp_inner = rbox(10.6, 5.2, 1.7, -1.0, WALL + 2.0, 0.0, 0.0)
    tp_inner = tp_inner.rotate([90, 0, 0]).translate([TP_CX, ENC_L + 0.8, TP_USBC_CZ])
    cuts.append(tp_inner)
    tp_boot = m3d.Manifold.batch_hull([
        rbox(13.8, 7.8, 2.6, 0.0, 0.02, 0.0, 0.0),
        rbox(14.6, 8.6, 3.0, 1.68, 1.70, 0.0, 0.0),
    ]).rotate([-90, 0, 0]).translate([TP_CX, ENC_L - 1.40, TP_USBC_CZ])
    cuts.append(tp_boot)
    tp_led_funnel = m3d.Manifold.batch_hull([
        rbox(4.6, 2.0, 0.9, 0.0, 0.05, 0.0, 0.0).rotate([90, 0, 0]).translate([TP_CX, ENC_L + 0.3, 18.6]),
        rbox(5.6, 2.6, 1.0, 0.0, 0.05, 0.0, 0.0).rotate([90, 0, 0]).translate([TP_CX, ENC_L - WALL - 0.5, 16.4]),
    ])
    cuts.append(tp_led_funnel)
    # Top wall viewed from +Y with Front (+Z) UP -> -X is RIGHT, so mirror_x=True in u=X coordinates!
    cas_txt = art.text_to_cross_section("CAS", art.FONT_AGENCY_B, 5.2, cx=TP_CX, cy=26.2,
                                        mirror_x=True, max_width_mm=13.0)
    cas_bolt = art.art_lightning_bolt(6.4, cx=-11.6, cy=14.0)
    cuts.append(engrave_on_top_wall(cas_txt + cas_bolt))

    # 7E. SS12D10 Slide Switch Slot + Scallop + Clear "ON | OFF" & Battery/Bolt Icons (RIGHT WALL)
    sw_slot = rbox(SW_SLOT_L, SW_SLOT_H, 1.4, 0.0, WALL + 2.0, 0.0, 0.0)
    sw_slot = sw_slot.rotate([90, 0, 90]).translate([ENC_W / 2.0 - WALL - 0.8, SW_CY, SW_CZ])
    cuts.append(sw_slot)
    sw_scallop = rbox(15.0, 8.6, 3.0, 0.0, 1.4, 0.0, 0.0)
    sw_scallop = sw_scallop.rotate([90, 0, 90]).translate([ENC_W / 2.0 - 1.0, SW_CY, SW_CZ])
    cuts.append(sw_scallop)
    sw_art = m3d.CrossSection.batch_boolean([
        art.art_battery_icon(5.6, 3.1, stroke=0.85, cx=SW_CY - 10.6, cy=SW_CZ),
        art.art_lightning_bolt(6.0, cx=SW_CY + 10.4, cy=SW_CZ),
        art.text_to_cross_section("ON",  art.FONT_AGENCY_B, 4.6, cx=SW_CY - 6.4, cy=25.8, max_width_mm=8.5),
        art.text_to_cross_section("OFF", art.FONT_AGENCY_B, 4.6, cx=SW_CY + 6.8, cy=25.8, max_width_mm=10.5),
        art.polyline_cs([[SW_CY, 23.4], [SW_CY, 28.2]], stroke_w=0.85),
    ], m3d.OpType.Add)
    cuts.append(engrave_on_right_wall(sw_art))

    # 7F. Thermal Cooling Micro-Vents:
    #     - Left wall directly beside vertical Mini Step-Up 5V (Y=38..50, Z=15.0)
    #     - Right upper exhaust (Y=55..65, Z=12.8 -> BELOW the Z=21.2..32.4 smooth FPC Antenna zone!)
    for vy in [38.0, 42.0, 46.0, 50.0]:
        v = rbox(1.6, 6.0, 0.7, 0.0, WALL + 1.5, 0.0, 0.0).rotate([90, 0, 90]).translate([-ENC_W / 2.0 - 0.5, vy, 15.0])
        cuts.append(v)
    for vy in [55.0, 58.5, 62.0, 65.5]:
        v = rbox(1.6, 4.2, 0.7, 0.0, WALL + 1.5, 0.0, 0.0).rotate([90, 0, 90]).translate([ENC_W / 2.0 - WALL - 0.5, vy, 12.8])
        cuts.append(v)

    # 7G. Ergonomic Side Grip Grooves
    cuts.extend(make_grip_grooves(7.2, 29.0))

    chassis = diff_all(chassis, cuts)
    return chassis


# ==============================================================================
# 5. PART 3: FRONT LID / BEZEL (03_front_lid.stl)
# ==============================================================================
def build_front_lid():
    """
    Front Lid (Z = 36.80 .. 42.00 outer shell, step-lip to 35.60):
      - Paint-pen-ready front graphics & typography (0.60 mm deep on bed Z=0!):
          * "LanSia IoT" (Eras Bold ITC) + ECG Heartbeat header above LCD
          * Care Heart + Pulse icon (left of LCD), IoT WiFi icon (right of LCD), 4x HUD brackets
          * PCB Circuit Trace divider, Speaker Sound Waves beside buzzer, "SOS" beside START!
      - 4x M2 metric-bolt force-fit LCD bosses (Ø1.85 mm pilot + 0.35 mm lead-in chamfer)
      - 5 Deep anti-tilt button guide collars
      - 4x LED light-pipe baffles (Ø1.85 mm ports + 5.5 mm internal separator shroud!)
      - 4x Reinforced sturdy PCB top clamping posts (replacing 5 thin fins!)
      - 2x Dedicated Active Z Hold-Down Columns locking SS12D10 & TP4056 cleanly in Z!
    """
    inner_w = ENC_W - 2 * WALL
    inner_l = ENC_L - 2 * WALL
    inner_r = max(1.0, ENC_R - WALL)

    shell = make_outer_envelope_section(Z_FRONT_SPLIT, Z_FRONT_OUT, bot_ch=0.0, top_ch=BEVEL_OUT)
    cavity = rbox(inner_w, inner_l, inner_r, Z_FRONT_SPLIT - 0.5, Z_LID_IN, 0.0, ENC_L / 2.0)
    lid = shell - cavity

    # Internal Perimeter Step-Lip (Z = 32.40 .. 35.80)
    lip_w = inner_w - 2 * TOL_FIT
    lip_l = inner_l - 2 * TOL_FIT
    lip_r = max(1.0, inner_r - TOL_FIT)
    lip_t = 1.30
    lip_o = rbox(lip_w, lip_l, lip_r, Z_FRONT_SPLIT - 1.20, Z_LID_IN + 0.1, 0.0, ENC_L / 2.0)
    lip_i = rbox(lip_w - 2 * lip_t, lip_l - 2 * lip_t, max(0.8, lip_r - lip_t),
                 Z_FRONT_SPLIT - 1.30, Z_LID_IN + 0.2, 0.0, ENC_L / 2.0)
    lip = lip_o - lip_i
    lip_notches = [cyl(bx, by, Z_FRONT_SPLIT - 1.5, Z_LID_IN + 0.3, M3_BOSS_OD + 1.4) for bx, by in M3_BOSS_POS]
    lip = diff_all(lip, lip_notches)

    # 4x M3 Corner Bosses inside Front Lid
    m3_bosses = []
    for bx, by in M3_BOSS_POS:
        m3_bosses.append(cyl(bx, by, Z_FRONT_SPLIT, Z_LID_IN + 0.3, M3_BOSS_OD))
        sx = 1 if bx > 0 else -1
        sy = 1 if by > ENC_L / 2 else -1
        xa, xb = (bx, bx + sx * 4.5) if sx > 0 else (bx + sx * 4.5, bx)
        m3_bosses.append(box(xa, xb, by - 1.6, by + 1.6, Z_FRONT_SPLIT, Z_LID_IN + 0.3))
        ya, yb = (by, by + sy * 4.5) if sy > 0 else (by + sy * 4.5, by)
        m3_bosses.append(box(bx - 1.6, bx + 1.6, ya, yb, Z_FRONT_SPLIT, Z_LID_IN + 0.3))

    # 4x LCD ST7789 M2 Metric Bolt Force-Fit Bosses
    lcd_boss_z0 = Z_LID_IN - LCD_STANDOFF_H  # 34.00 mm
    lcd_m2_pos = [
        (LCD_CENTER_X - LCD_M2_PX / 2.0, LCD_CENTER_Y - LCD_M2_PY / 2.0),
        (LCD_CENTER_X + LCD_M2_PX / 2.0, LCD_CENTER_Y - LCD_M2_PY / 2.0),
        (LCD_CENTER_X - LCD_M2_PX / 2.0, LCD_CENTER_Y + LCD_M2_PY / 2.0),
        (LCD_CENTER_X + LCD_M2_PX / 2.0, LCD_CENTER_Y + LCD_M2_PY / 2.0),
    ]
    lcd_bosses = [cyl(lx, ly, lcd_boss_z0, Z_LID_IN + 0.3, M2_BOSS_OD, M2_BOSS_OD) for lx, ly in lcd_m2_pos]

    # Deep Anti-Tilt Button Guide Collars (+ reinforced LEFT anti-rotation keyway housing for keyed buttons!)
    btn_collars = []
    for name, sp in BTN_SPECS.items():
        col_z0 = Z_LID_IN - BTN_COLLAR_H[name]
        cw = sp["w"] + 2 * TOL_BTN + 1.40
        ch = sp["h"] + 2 * TOL_BTN + 1.40
        cr = sp["r"] + TOL_BTN + 0.70
        btn_collars.append(rbox(cw, ch, cr, col_z0, Z_LID_IN + 0.2, sp["cx"], sp["cy"]))
        if sp.get("key_protr", 0.0) > 0.0:
            kp = sp["key_protr"]
            kw = sp["key_w"]
            # External housing enclosing hidden LEFT (-X) poka-yoke keyway slot (100% support-free!)
            kx0 = sp["cx"] - sp["w"] / 2.0 - kp - TOL_BTN - 1.30
            kx1 = sp["cx"] - sp["w"] / 2.0 + 0.50
            ky0 = sp["cy"] - kw / 2.0 - TOL_BTN - 1.30
            ky1 = sp["cy"] + kw / 2.0 + TOL_BTN + 1.30
            btn_collars.append(box(kx0, kx1, ky0, ky1, col_z0, Z_LID_IN + 0.2))

    # LED Light-Pipe Baffle Shrouds (drops 4.8 mm down from Z_LID_IN -> clear of PCB SMD!)
    led_port_x = {"LED5": -6.65, "LED4": -4.35, "LED3": 4.75, "LED2": 7.15}
    led_shrouds = [
        rbox(6.0, 3.6, 1.4, Z_LID_IN - 4.80, Z_LID_IN + 0.2, -5.50, 26.60),
        rbox(6.0, 3.6, 1.4, Z_LID_IN - 4.80, Z_LID_IN + 0.2, +5.95, 26.60),
    ]

    # 4 Sturdy L-Reinforced PCB Clamping Posts (outside LCD PCB X=±13.89 & clear of Step-Up/SS12D10!)
    clamp_z0 = Z_PCB_TOP + 0.15  # 25.15 mm
    clamp_posts = [
        box(-15.30, -14.30, 44.0, 49.0, clamp_z0, Z_LID_IN + 0.2),
        box(-16.40, -15.30, 44.0, 49.0, 28.0, Z_LID_IN + 0.2),
        box(-15.30, -14.30, 53.0, 57.5, clamp_z0, Z_LID_IN + 0.2),
        box(-16.40, -15.30, 53.0, 57.5, 28.0, Z_LID_IN + 0.2),
        box(14.30, 15.30, 44.0, 49.0, clamp_z0, Z_LID_IN + 0.2),
        box(15.30, 16.40, 44.0, 49.0, 28.0, Z_LID_IN + 0.2),
        box(14.30, 15.30, 53.0, 57.5, clamp_z0, Z_LID_IN + 0.2),
        box(15.30, 16.40, 53.0, 57.5, 28.0, Z_LID_IN + 0.2),
    ]

    # 3x Active Z Hold-Down Columns locking SS12D10, TP4056 (portrait), AND Vertical Mini Step-Up cleanly!
    hold_downs = [
        # 1. SS12D10 hold-down column (X=20.4..23.2 -> 1.4 mm clear of FPC antenna & 0.9 mm clear of Buzzer Grille!)
        rbox(2.8, 4.0, 0.8, 20.10, Z_LID_IN + 0.2, 21.8, SW_CY),
        box(20.4, 23.2, SW_CY - 2.6, SW_CY + 2.6, 32.0, Z_LID_IN + 0.2),
        # 2. TP4056 portrait hold-down column (X=-7.2, Y=73.4 -> north of LCD PCB Y<=71.6 & left of USB-C shell!)
        rbox(3.2, 2.6, 0.8, 15.40, Z_LID_IN + 0.2, -7.2, 73.4),
        rbox(4.6, 3.0, 1.0, 31.0, Z_LID_IN + 0.2, -7.2, 73.4),
        # 3. Vertical Mini Step-Up 5V top hold-down column (X=-22.1, Y=45.0 -> locks upright board cleanly!)
        rbox(3.2, 4.4, 0.9, 21.10, Z_LID_IN + 0.2, STEP_X_MIN + STEP_POCKET_X / 2.0, STEP_Y_MIN + STEP_POCKET_L / 2.0),
    ]

    lid = union_all([lid, lip] + m3_bosses + lcd_bosses + btn_collars + led_shrouds + clamp_posts + hold_downs)
    env_top = make_outer_envelope_section(14.0, Z_FRONT_OUT, bot_ch=0.0, top_ch=BEVEL_OUT)
    lid = lid ^ env_top

    # ALL SUBTRACTIVE CUTOUTS ON FRONT LID
    cuts = []

    # 4x M3 Counterbored Screw Holes (with 0.40 mm sacrificial Voron bridge for 100% SUPPORT-FREE PETG!)
    for bx, by in M3_BOSS_POS:
        cuts.append(cyl(bx, by, Z_FRONT_OUT - M3_CBORE_DEPTH, Z_FRONT_OUT + 0.5, M3_CBORE_D))
        cuts.append(cyl(bx, by, Z_FRONT_SPLIT - 0.5, Z_FRONT_OUT - M3_CBORE_DEPTH - BRIDGE_MEMBRANE, M3_CLEAR_D))

    # 4x M2 Metric Bolt Force-Fit Holes (Ø1.85 mm pilot + 0.35 mm lead-in chamfer, 2.90 mm deep -> fits M2x4 mm!)
    for lx, ly in lcd_m2_pos:
        cuts.append(cyl(lx, ly, lcd_boss_z0 - 0.2, Z_FRONT_OUT - 1.10, M2_BOLT_PILOT_D))
        cuts.append(cyl(lx, ly, lcd_boss_z0 - 0.05, lcd_boss_z0 + 0.40, M2_BOLT_PILOT_D + 0.70, M2_BOLT_PILOT_D))

    # LCD ST7789 24.0 x 24.0 mm Window + 45-deg Chamfered Bezel
    win_cy = LCD_CENTER_Y + LCD_WIN_OFFSET_Y  # 53.00 mm (window Y = 41.00 .. 65.00!)
    cuts.append(rbox(LCD_WIN_W, LCD_WIN_H, 1.0, Z_LID_IN - 0.5, Z_FRONT_OUT + 0.5, LCD_CENTER_X, win_cy))
    bezel_chamfer = m3d.Manifold.batch_hull([
        rbox(LCD_WIN_W, LCD_WIN_H, 1.0, Z_FRONT_OUT - 1.20, Z_FRONT_OUT - 1.18, LCD_CENTER_X, win_cy),
        rbox(LCD_WIN_W + 2.6, LCD_WIN_H + 2.6, 2.0, Z_FRONT_OUT + 0.10, Z_FRONT_OUT + 0.12, LCD_CENTER_X, win_cy),
    ])
    cuts.append(bezel_chamfer)

    # 5 Large Keyed Ergonomic Button Cutouts (+ hidden internal anti-rotation keyway slot for START!)
    for name, sp in BTN_SPECS.items():
        hw = sp["w"] + 2 * TOL_BTN
        hh = sp["h"] + 2 * TOL_BTN
        hr = sp["r"] + TOL_BTN
        cuts.append(rbox(hw, hh, hr, Z_LID_IN - BTN_COLLAR_H[name] - 0.5, Z_FRONT_OUT + 0.5, sp["cx"], sp["cy"]))
        btn_ch = m3d.Manifold.batch_hull([
            rbox(hw, hh, hr, Z_FRONT_OUT - 0.45, Z_FRONT_OUT - 0.43, sp["cx"], sp["cy"]),
            rbox(hw + 0.90, hh + 0.90, hr + 0.45, Z_FRONT_OUT + 0.05, Z_FRONT_OUT + 0.07, sp["cx"], sp["cy"]),
        ])
        cuts.append(btn_ch)
        if sp.get("key_protr", 0.0) > 0.0:
            kp = sp["key_protr"]
            kw = sp["key_w"]
            # Hidden poka-yoke keyway slot stops 1.20 mm below front face (Z = 36.80) -> invisible from front, 0% support!
            sx0 = sp["cx"] - sp["w"] / 2.0 - kp - TOL_BTN
            sx1 = sp["cx"] - sp["w"] / 2.0 + 0.80
            sy0 = sp["cy"] - kw / 2.0 - TOL_BTN
            sy1 = sp["cy"] + kw / 2.0 + TOL_BTN
            cuts.append(box(sx0, sx1, sy0, sy1, Z_LID_IN - BTN_COLLAR_H[name] - 0.5, Z_FRONT_OUT - 1.20))

    # Front-Facing Buzzer Acoustic Grille positioned right outside LCD PCB (X=+14.5..+19.5 -> 100% clear of LCD & SS12D10 column!)
    buz_x, buz_y = pcb_xy("BUZZER")
    for dy in [-3.2, -1.6, 0.0, 1.6, 3.2]:
        cuts.append(rbox(5.0, 0.95, 0.45, Z_LID_IN - 0.5, Z_FRONT_OUT + 0.5, 17.0, buz_y + dy))

    # 4x LED Light-Pipe Bores (Ø1.85 mm straight through 4.8mm shroud!)
    for led_name in ["LED5", "LED4", "LED3", "LED2"]:
        ox = led_port_x[led_name]
        oy = 26.60
        cuts.append(cyl(ox, oy, Z_LID_IN - 5.20, Z_FRONT_OUT + 0.4, 1.85, 1.85, seg=24))
        cuts.append(cyl(ox, oy, Z_FRONT_OUT - 0.40, Z_FRONT_OUT + 0.2, 1.85, 2.35, seg=24))

    # --- PAINT-PEN-READY FRONT BRANDING & UNIQUE MEDICAL-TECH ARTWORK (54 x 78.5 mm Ultra-Compact!) ---
    start_ptr = m3d.CrossSection([[[-12.3, 29.8], [-10.7, 31.4], [-13.9, 31.4]]])
    front_art_cs = [
        # 1. Sleek Top ECG Heartbeat Pulse between top M3 screws (Y = 75.3 mm)
        art.art_ecg_pulse(22.0, 2.4, stroke=0.85, cx=0.0, cy=75.3),
        # 2. Prominent Wordmark "LanSia IoT" RIGHT ABOVE LCD (Y = 70.6 mm -> clear of bezel & M3 cbore!)
        art.text_to_cross_section("LanSia IoT", art.FONT_ERAS_BOLD, 4.6, cx=0.0, cy=70.6, max_width_mm=30.5),
        # 3. 4x Futuristic HUD Corner Brackets framing LCD bezel (28.4 x 28.4 mm)
        art.art_corner_brackets(28.4, 28.4, arm=3.4, stroke=0.90, cx=0.0, cy=win_cy),
        # 4. Left of LCD: Iconic Care Heart + Pulse Emblem (X = -19.8, Y = 53.0)
        art.art_heart_pulse(8.0, stroke=0.90, cx=-19.8, cy=win_cy),
        # 5. Right of LCD: Crisp IoT WiFi/BLE Wireless Signal Waves (X = +19.8, Y = 53.0)
        art.art_wifi_signal(7.8, stroke=0.90, cx=+19.8, cy=win_cy),
        # 6. Bold "START" label + pointer directly above START button (balances buzzer grille on right!)
        art.text_to_cross_section("START", art.FONT_AGENCY_B, 4.2, cx=-12.3, cy=34.2, max_width_mm=14.5),
        start_ptr,
        # 7. Acoustic Sound Waves neatly below Buzzer Grille on right (X = +17.0, Y = 24.8 -> balances START btn!)
        art.art_sound_waves(6.4, stroke=0.85, cx=+17.0, cy=24.8),
    ]
    front_art_union = m3d.CrossSection.batch_boolean(front_art_cs, m3d.OpType.Add)
    cuts.append(extrude_cs(front_art_union, Z_FRONT_OUT - ENGRAVE_D, Z_FRONT_OUT + 0.25))

    lid = diff_all(lid, cuts)
    return lid


# ==============================================================================
# 6. PART 4: 5 ERGONOMIC ELDERLY BUTTONS + USB-C U1 DUST PLUG
# ==============================================================================
def make_tactile_symbol(sym, cx, cy, z_top, depth=0.60):
    z0 = z_top - depth
    z1 = z_top + 0.25
    if sym == "up":
        pts = [[cx, cy + 1.8], [cx - 1.9, cy - 1.2], [cx + 1.9, cy - 1.2]]
        return extrude_cs(m3d.CrossSection([pts]), z0, z1)
    elif sym == "down":
        pts = [[cx, cy - 1.8], [cx + 1.9, cy + 1.2], [cx - 1.9, cy + 1.2]]
        return extrude_cs(m3d.CrossSection([pts]), z0, z1)
    elif sym == "left":
        # Strict CCW winding for manifold3d.CrossSection!
        pts = [[cx - 1.8, cy], [cx + 1.3, cy - 1.8], [cx + 1.3, cy + 1.8]]
        return extrude_cs(m3d.CrossSection([pts]), z0, z1)
    elif sym == "dot":
        return cyl(cx, cy, z0, z1, 3.0, 3.4, seg=32)
    elif sym == "play":
        # Crisp right-pointing Start/Play triangle (▶) with strict CCW winding!
        pts = [[cx + 2.0, cy], [cx - 1.4, cy + 2.0], [cx - 1.4, cy - 2.0]]
        return extrude_cs(m3d.CrossSection([pts]), z0, z1)
    return None


def build_buttons_assembly():
    buttons = {}
    for name, sp in BTN_SPECS.items():
        cx, cy = sp["cx"], sp["cy"]
        w, h, r = sp["w"], sp["h"], sp["r"]
        sx, sy = SW_POS[name]
        sw_z = SW_TOP_Z[name]

        z_collar_bot = Z_LID_IN - BTN_COLLAR_H[name]
        z_flange_top = z_collar_bot - 0.15
        z_flange_bot = z_flange_top - BTN_FLANGE_H
        z_cap_top = Z_FRONT_OUT + sp["prot"]
        z_stem_bot = sw_z + BTN_PRELOAD_GAP

        shaft = beveled_rbox(w, h, r, z_flange_top, z_cap_top, cx, cy, bot_chamfer=0.0, top_chamfer=0.70, seg=36)

        fw = w + 2 * BTN_FLANGE_W
        fh = h + 2 * BTN_FLANGE_W
        fr = r + BTN_FLANGE_W
        flange_taper_h = 0.75
        flange = m3d.Manifold.batch_hull([
            rbox(w, h, r, z_flange_top - 0.02, z_flange_top, cx, cy, seg=36),
            rbox(fw, fh, fr, z_flange_top - flange_taper_h, z_flange_top - flange_taper_h + 0.02, cx, cy, seg=36),
        ])
        flange_base = rbox(fw, fh, fr, z_flange_bot, z_flange_top - flange_taper_h + 0.02, cx, cy, seg=36)

        stem_foot = cyl(sx, sy, z_stem_bot, z_flange_bot + 0.15, sp["stem_d"], sp["stem_d"] + 0.60, seg=32)
        stem_bridge = m3d.Manifold.batch_hull([
            rbox(fw - 1.0, fh - 1.0, max(1.0, fr - 0.5), z_flange_bot + 0.02, z_flange_bot + 0.45, cx, cy, seg=24),
            cyl(sx, sy, z_flange_bot - 0.35, z_flange_bot + 0.05, sp["stem_d"] + 0.80, sp["stem_d"] + 0.80, seg=24),
        ])

        parts_btn = [shaft, flange, flange_base, stem_bridge, stem_foot]

        # Hidden Asymmetric Anti-Rotation Keying Spline on LEFT (-X) side (45-deg self-supporting ramp -> 0% support!)
        if sp.get("key_protr", 0.0) > 0.0:
            kp = sp["key_protr"]
            kw = sp["key_w"]
            x_shaft_l = cx - w / 2.0
            x_tip = x_shaft_l - kp
            z_ramp_top = Z_FRONT_OUT - 1.60  # 0.40 mm below keyway ceiling (36.80)
            z_ramp_bot = z_ramp_top - kp     # Exact 45-deg self-supporting overhang when printed cap-down!
            key_ramp = m3d.Manifold.batch_hull([
                box(x_shaft_l - 0.05, x_shaft_l + 0.60, cy - kw / 2.0, cy + kw / 2.0, z_ramp_top - 0.04, z_ramp_top),
                box(x_tip, x_shaft_l + 0.60, cy - kw / 2.0, cy + kw / 2.0, z_ramp_bot, z_ramp_bot + 0.04),
            ])
            key_body = box(x_tip, x_shaft_l + 0.60, cy - kw / 2.0, cy + kw / 2.0, z_flange_bot, z_ramp_bot + 0.04)
            parts_btn.extend([key_ramp, key_body])

        btn = union_all(parts_btn)
        sym_cut = make_tactile_symbol(sp["sym"], cx, cy, z_cap_top, depth=0.60)
        if sym_cut is not None:
            btn = btn - sym_cut
        buttons[name] = btn

    return buttons


def build_usbc_dust_plug():
    u1_x, _ = pcb_xy("U1")
    u1_z_center = Z_PCB_TOP + 3.17 / 2.0
    cap_w = U1_BOOT_W - 2 * TOL_PLUG
    cap_h = U1_BOOT_H - 2 * TOL_PLUG
    cap_r = max(1.0, U1_BOOT_R - TOL_PLUG)
    cap = rbox(cap_w, cap_h, cap_r, 0.0, U1_BOOT_DEPTH - 0.15, 0.0, 0.0, seg=32)
    stem_w = U1_INNER_W - 2 * TOL_PLUG
    stem_h = U1_INNER_H - 2 * TOL_PLUG
    stem_r = max(0.8, U1_INNER_R - TOL_PLUG)
    stem = beveled_rbox(stem_w, stem_h, stem_r, U1_BOOT_DEPTH - 0.25, WALL + 0.05,
                        0.0, 0.0, bot_chamfer=0.0, top_chamfer=0.45, seg=32)
    pry_notch = box(-2.2, 2.2, -cap_h / 2.0 - 0.5, -cap_h / 2.0 + 0.9, -0.2, 0.75)
    plug_local = union_all([cap, stem]) - pry_notch
    mat = np.array([
        [1.0, 0.0, 0.0, u1_x],
        [0.0, 0.0, 1.0, 0.0],
        [0.0, 1.0, 0.0, u1_z_center],
    ], dtype=np.float64)
    return plug_local.transform(mat)


# ==============================================================================
# 7. PART 5A & 5B: DUAL INTERCHANGEABLE BELT ATTACHMENTS (UNIFIED M3 x 10 MM!)
# ==============================================================================
def build_belt_loop_bridge():
    """
    05a_belt_loop_bridge.stl — Upgraded v8 Closed Belt Loop / Bridge (3x M3 x 10 mm, 0% support!).
    - Screw heads sit at Z = -3.60 -> M3x10 stops cleanly at Z = +6.40 inside +7.00 boss (+0.60 mm clearance!)
    - Clean 3-point triangle: 2x upper (X=±7.5, Y=82.5) + 1x lower center (X=0, Y=10.8)
    - Paint-pen-ready vertical ECG heartbeat motif debossed 0.60 mm on outer flat bridge spine!
    """
    clip_w = CLIP_W
    # Outer spine at Z = -9.80, tunnel inner face at Z = -6.00 (3.80 mm thick indestructible bridge!)
    # Compactly scaled for CLIP_BOT_Y = 6.20 .. CLIP_TOP_Y = 72.30 (fits standard 42 mm belts!)
    profile_yz = [
        [75.6,  0.95],
        [75.6, -3.80],
        [74.4, -4.60],
        [69.0, -4.60],
        [64.8, -8.60],
        [63.2, -9.80],
        [15.4, -9.80],
        [13.8, -8.60],
        [ 9.6, -4.60],
        [ 4.1, -4.60],
        [ 2.9, -3.80],
        [ 2.9,  0.95],
        [ 9.5,  0.95],
        [ 9.5, -0.20],
        [12.8, -4.80],
        [14.6, -6.00],
        [64.0, -6.00],
        [65.8, -4.80],
        [69.0, -0.20],
        [69.0,  0.95],
    ]
    cs_yz = m3d.CrossSection([list(reversed(profile_yz))])
    assert cs_yz.area() > 100.0
    bridge = m3d.Manifold.extrude(cs_yz, clip_w)
    mat = np.array([
        [0.0, 0.0, 1.0, -clip_w / 2.0],
        [1.0, 0.0, 0.0,  0.0],
        [0.0, 1.0, 0.0,  0.0],
    ], dtype=np.float64)
    bridge = bridge.transform(mat)

    # 3x M3x10 holes (2 upper ±7.0, 1 lower center 0.0), head seated at Z = CLIP_SCREW_HEAD_Z (-4.00)!
    cuts = []
    for sx, sy in [(-CLIP_SCREW_X, CLIP_TOP_Y), (CLIP_SCREW_X, CLIP_TOP_Y), (0.0, CLIP_BOT_Y)]:
        cuts.append(cyl(sx, sy, -5.20, 1.20, M3_CLEAR_D))
        cuts.append(cyl(sx, sy, -5.40, CLIP_SCREW_HEAD_Z, 6.20))

    # Matching ECG Heartbeat + Tech Accent on outer bridge spine (Z = -9.80 .. -9.20, paint-pen-ready!)
    ecg_vert = art.art_ecg_pulse(34.0, 10.0, stroke=1.10, cx=0.0, cy=0.0).rotate(90.0).translate([0.0, 39.3])
    cuts.append(extrude_cs(ecg_vert, -10.05, -9.80 + ENGRAVE_D))

    return diff_all(bridge, cuts)


def build_belt_clip_spring():
    """
    05b_belt_clip_spring.stl — Slimmer Open Spring Belt Clip (2x M3 x 10 mm, 0% support!).
    """
    clip_w = CLIP_W
    profile_yz = [
        [75.6,  0.95],
        [75.6, -4.20],
        [75.1, -6.00],
        [73.9, -7.60],
        [71.9, -8.60],
        [68.9, -8.80],
        [44.5, -8.30],
        [27.5, -7.20],
        [21.0, -7.70],
        [17.3, -9.00],
        [16.3, -8.00],
        [17.0, -6.20],
        [23.0, -4.20],
        [26.7, -3.20],
        [30.3, -4.60],
        [44.5, -5.20],
        [67.5, -5.20],
        [69.3, -4.80],
        [70.3, -4.00],
        [69.0, -4.00],
        [69.0,  0.95],
    ]
    cs_yz = m3d.CrossSection([list(reversed(profile_yz))])
    assert cs_yz.area() > 50.0
    clip = m3d.Manifold.extrude(cs_yz, clip_w)
    mat = np.array([
        [0.0, 0.0, 1.0, -clip_w / 2.0],
        [1.0, 0.0, 0.0,  0.0],
        [0.0, 1.0, 0.0,  0.0],
    ], dtype=np.float64)
    clip = clip.transform(mat)

    cuts = []
    for sx in (-CLIP_SCREW_X, CLIP_SCREW_X):
        cuts.append(cyl(sx, CLIP_TOP_Y, CLIP_SCREW_HEAD_Z - 0.1, 1.20, M3_CLEAR_D))
        cuts.append(cyl(sx, CLIP_TOP_Y, -11.0, CLIP_SCREW_HEAD_Z, 6.20))
    return diff_all(clip, cuts)


# ==============================================================================
# 8. HARDWARE MOCKUPS FOR AUTOMATED ZERO-COLLISION VERIFICATION (INCL. ESP32-U + IPEX!)
# ==============================================================================
def build_hardware_mockups():
    hw = {}

    # 1. Main PCB FR4 + ESP32-WROOM-32U (18x19.2 mm + IPEX/U.FL plug!) + 17mm Male Headers + Switches
    pcb_fr4 = rbox(PCB_W, PCB_L, PCB_CORNER_R, Z_PCB_BOT, Z_PCB_TOP, 0.0, PCB_Y0 + PCB_L / 2.0)
    esp32u = box(PCB_X0 + 6.22, PCB_X0 + 24.22, PCB_Y0 + 37.03, PCB_Y0 + 56.23, Z_PCB_TOP, Z_PCB_TOP + 3.10)
    # Mated IPEX/U.FL coaxial plug at north edge of ESP32-U (~2.5 mm tall above can!)
    ipex_plug = box(PCB_X0 + 18.5, PCB_X0 + 23.0, PCB_Y0 + 55.5, PCB_Y0 + 59.0, Z_PCB_TOP + 3.10, Z_PCB_TOP + 5.60)
    buz_x, buz_y = pcb_xy("BUZZER")
    buzzer = box(buz_x - 4.35, buz_x + 4.35, buz_y - 4.35, buz_y + 4.35, Z_PCB_TOP, Z_PCB_TOP + 3.02)
    u1_x, _ = pcb_xy("U1")
    usbc = box(u1_x - 4.48, u1_x + 4.48, PCB_Y0 + 0.04, PCB_Y0 + 7.38, Z_PCB_TOP, Z_PCB_TOP + 3.17)
    switches = []
    for name in ["UP", "DOWN", "BACK", "OK"]:
        sx, sy = SW_POS[name]
        switches.append(box(sx - 3.3, sx + 3.3, sy - 3.0, sy + 3.0, Z_PCB_TOP, Z_PCB_TOP + 5.00))
    for name in ["START", "BOOT", "RESET"]:
        sx, sy = pcb_xy(name)
        switches.append(box(sx - 2.0, sx + 2.0, sy - 2.0, sy + 2.0, Z_PCB_TOP, Z_PCB_TOP + 1.95))
    u13_x, _ = pcb_xy("U13")
    u14_x, _ = pcb_xy("U14")
    u13_hdr = box(u13_x - 1.27, u13_x + 1.27, PCB_Y0 + 14.84, PCB_Y0 + 55.48, Z_PCB_BOT - 14.40, Z_PCB_TOP + 1.40)
    u14_hdr = box(u14_x - 1.27, u14_x + 1.27, PCB_Y0 + 14.84, PCB_Y0 + 55.48, Z_PCB_BOT - 14.40, Z_PCB_TOP + 1.40)
    bot_smd = box(PCB_X0 + 3.6, PCB_X0 + 26.8, PCB_Y0 + 2.1, PCB_Y0 + 51.0, Z_PCB_BOT - 2.11, Z_PCB_BOT)
    hw["PCB_Main_ESP32U"] = union_all([pcb_fr4, esp32u, ipex_plug, buzzer, usbc, u13_hdr, u14_hdr, bot_smd] + switches)

    # 2. Flexible FPC WiFi/BLE Antenna (39.4 x 10.8 x 0.4 mm stuck on inner right-upper wall Y=28.2..67.6!)
    hw["Flex_FPC_Ant"] = box(ENC_W / 2.0 - WALL - 0.55, ENC_W / 2.0 - WALL - 0.05, 28.2, 67.6, 21.4, 32.2)

    # 3. LCD ST7789 1.3" (GMT130-V1.0)
    lcd_z_front_pcb = Z_LID_IN - LCD_STANDOFF_H  # 34.00 mm
    lcd_pcb = box(LCD_CENTER_X - LCD_PCB_W / 2.0, LCD_CENTER_X + LCD_PCB_W / 2.0,
                  LCD_CENTER_Y - LCD_PCB_L / 2.0, LCD_CENTER_Y + LCD_PCB_L / 2.0,
                  lcd_z_front_pcb - LCD_PCB_T, lcd_z_front_pcb)
    win_cy = LCD_CENTER_Y + LCD_WIN_OFFSET_Y
    lcd_glass = box(LCD_CENTER_X - 13.08, LCD_CENTER_X + 13.08,
                    win_cy - 11.70 - 4.30, win_cy + 11.70 + 1.50,
                    lcd_z_front_pcb, lcd_z_front_pcb + LCD_GLASS_T)
    hw["LCD_ST7789"] = union_all([lcd_pcb, lcd_glass])

    # 4. LiPo Battery 55 x 40 x 5.0 mm + right-side PCM
    bat_cell = box(-BAT_CELL_W / 2.0, BAT_CELL_W / 2.0,
                   BAT_Y_MIN + TOL_BAT_XY, BAT_Y_MIN + TOL_BAT_XY + BAT_CELL_L,
                   2.10, 2.10 + BAT_CELL_T)
    bat_pcm = box(BAT_CELL_W / 2.0, BAT_CELL_W / 2.0 + 3.0,
                  BAT_Y_MIN + TOL_BAT_XY + 4.0, BAT_Y_MIN + TOL_BAT_XY + BAT_CELL_L - 4.0,
                  2.40, 6.40)
    hw["Battery_LiPo"] = union_all([bat_cell, bat_pcm])

    # 5. GY-BNO055 + flat JST-XH 4-pin (taped under bottom SMD of PCB as user confirmed! Z=15.5..21.2, Y=19..45.5!)
    bno_top_z = Z_PCB_BOT - 2.20  # Clears 2.11 mm bottom SMD components on PCB underside!
    bno_board = box(-BNO_W / 2.0, BNO_W / 2.0, 25.0, 25.0 + BNO_L,
                    bno_top_z - BNO_T, bno_top_z)
    bno_jst = box(-6.15, 6.15, 19.0, 25.0,
                  bno_top_z - 5.70, bno_top_z)
    hw["GY_BNO055"] = union_all([bno_board, bno_jst])

    # 6. TP4056 Type-C — PORTRAIT (X=-8.75..+8.75, Y=47.9..75.9, Z=9.65..15.15, USB-C at TOP WALL!)
    tp_body = box(TP_CX - TP_W / 2.0, TP_CX + TP_W / 2.0,
                  TP_Y_MIN + 0.4, TP_Y_MIN + 0.4 + TP_L,
                  Z_MID_TOP + TP_RIB_H + 0.05, Z_MID_TOP + TP_RIB_H + 0.05 + TP_H)
    tp_usb = box(TP_CX - 4.5, TP_CX + 4.5,
                 TP_Y_MAX - 6.5, TP_Y_MAX + 0.8,
                 TP_USBC_CZ - 1.6, TP_USBC_CZ + 1.6)
    hw["TP4056"] = union_all([tp_body, tp_usb])

    # 7. Mini Step-Up 5V — VERTICAL ON THIN EDGE IN LEFT CORRIDOR (X=-24.0..-20.2, Y=33.9..55.9, Z=9.65..20.65!)
    hw["Mini_StepUp"] = box(STEP_X_MIN + 0.4, STEP_X_MIN + 0.4 + STEP_T,
                            STEP_Y_MIN + 0.4, STEP_Y_MIN + 0.4 + STEP_L,
                            Z_MID_TOP + STEP_RIB_H + 0.05, Z_MID_TOP + STEP_RIB_H + 0.05 + STEP_H)

    # 8. SS12D10 Slide Switch
    sw_x_in = ENC_W / 2.0 - WALL - SW_BODY_D
    sw_body = box(sw_x_in, sw_x_in + SW_BODY_D,
                  SW_CY - SW_BODY_L / 2.0, SW_CY + SW_BODY_L / 2.0,
                  SW_CZ - SW_BODY_H / 2.0, SW_CZ + SW_BODY_H / 2.0)
    sw_lever = box(ENC_W / 2.0 - WALL, ENC_W / 2.0 + 1.5,
                   SW_CY - 1.5, SW_CY + 1.5,
                   SW_CZ - 1.4, SW_CZ + 1.4)
    hw["SS12D10"] = union_all([sw_body, sw_lever])

    return hw


# ==============================================================================
# 9. PRINT ORIENTATION, VERIFICATION & EXPORT
# ==============================================================================
def manifold_to_trimesh(m: m3d.Manifold) -> trimesh.Trimesh:
    mesh = m.to_mesh()
    verts = np.array(mesh.vert_properties[:, :3], dtype=np.float64)
    faces = np.array(mesh.tri_verts, dtype=np.int64)
    return trimesh.Trimesh(vertices=verts, faces=faces, process=False)


def drop_to_z0(m: m3d.Manifold) -> m3d.Manifold:
    bb = m.bounding_box()
    return m.translate([0.0, 0.0, -bb[2]])


def arrange_buttons_and_plug_for_print(buttons_dict, dust_plug):
    order = ["UP", "DOWN", "BACK", "OK", "START"]
    placed = []
    spacing_x = 16.0
    for idx, name in enumerate(order):
        b = buttons_dict[name]
        b_rot = b.rotate([180.0, 0.0, 0.0])
        bb = b_rot.bounding_box()
        cx = (bb[0] + bb[3]) / 2.0
        cy = (bb[1] + bb[4]) / 2.0
        placed.append(b_rot.translate([-cx + (idx - 2.5) * spacing_x, -cy, -bb[2]]))

    p_rot = dust_plug.rotate([90.0, 0.0, 0.0])
    bb = p_rot.bounding_box()
    cx = (bb[0] + bb[3]) / 2.0
    cy = (bb[1] + bb[4]) / 2.0
    placed.append(p_rot.translate([-cx + 2.5 * spacing_x + 2.0, -cy, -bb[2]]))
    return union_all(placed)


def orient_clip_on_side(clip: m3d.Manifold) -> m3d.Manifold:
    c_rot = clip.rotate([0.0, 90.0, 0.0])
    bb = c_rot.bounding_box()
    return c_rot.translate([-(bb[0] + bb[3]) / 2.0, -(bb[1] + bb[4]) / 2.0, -bb[2]])


def verify_manifold_and_export(name, m: m3d.Manifold, out_path):
    status = m.status()
    tm = manifold_to_trimesh(m)
    bb = m.bounding_box()
    dims = (bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2])
    edges = np.sort(tm.edges, axis=1)
    _, counts = np.unique(edges, axis=0, return_counts=True)
    non_manifold_edges = int(np.sum(counts != 2))

    ok = (
        status == m3d.Error.NoError
        and tm.is_watertight
        and tm.is_winding_consistent
        and tm.is_volume
        and non_manifold_edges == 0
        and m.volume() > 0
    )
    print(f"  [{ 'PASS' if ok else 'FAIL' }] {name:32s} | tris={len(tm.faces):6d} | "
          f"vol={m.volume():8.1f} mm3 | size={dims[0]:5.2f}x{dims[1]:5.2f}x{dims[2]:5.2f} mm | "
          f"watertight={tm.is_watertight} winding={tm.is_winding_consistent} nm_edges={non_manifold_edges}")
    if not ok:
        raise RuntimeError(f"Mesh verification FAILED for {name}!")
    tm.export(out_path, file_type="stl")
    return tm


def run_collision_audit(parts_asm, hw_mockups):
    print("\n=== AUTOMATED 3D ZERO-COLLISION VERIFICATION ===")
    collisions = []
    mutually_exclusive = {frozenset(("Belt_Bridge", "Belt_Spring"))}

    pnames = list(parts_asm.keys())
    for i in range(len(pnames)):
        for j in range(i + 1, len(pnames)):
            a, b = pnames[i], pnames[j]
            if frozenset((a, b)) in mutually_exclusive:
                continue
            inter = parts_asm[a] ^ parts_asm[b]
            vol = inter.volume()
            status = "PASS" if vol < 0.01 else "COLLISION!"
            if vol >= 0.01 or a in ("Rear_Cover", "Mid_Chassis", "Front_Lid"):
                print(f"  [{status:10s}] Part-vs-Part: {a:18s} <-> {b:18s} | overlap = {vol:8.4f} mm3")
            if vol >= 0.01:
                collisions.append((a, b, vol))

    for pname, pm in parts_asm.items():
        for hname, hm in hw_mockups.items():
            inter = pm ^ hm
            vol = inter.volume()
            status = "PASS" if vol < 0.01 else "COLLISION!"
            if vol >= 0.01 or pname in ("Mid_Chassis", "Front_Lid", "Rear_Cover", "USBC_DustPlug"):
                print(f"  [{status:10s}] Part-vs-HW  : {pname:18s} <-> {hname:18s} | overlap = {vol:8.4f} mm3")
            if vol >= 0.01:
                collisions.append((pname, hname, vol))

    hnames = list(hw_mockups.keys())
    for i in range(len(hnames)):
        for j in range(i + 1, len(hnames)):
            a, b = hnames[i], hnames[j]
            inter = hw_mockups[a] ^ hw_mockups[b]
            vol = inter.volume()
            if vol >= 0.01:
                print(f"  [COLLISION!] HW-vs-HW    : {a:18s} <-> {b:18s} | overlap = {vol:8.4f} mm3")
                collisions.append((a, b, vol))

    if not collisions:
        print("  >>> ZERO COLLISIONS DETECTED ACROSS ALL PARTS & ALL HARDWARE MODULES! <<<")
    else:
        print(f"  >>> WARNING: {len(collisions)} COLLISIONS DETECTED! <<<")
    return collisions


def main():
    print("=" * 82)
    print("LANSIA IOT ENCLOSURE — KONSEP C v5 ULTRA-COMPACT STACKED (54 x 78.5 x 38 mm)")
    print("=" * 82)
    print(f"CSV parsed: {len(COMPS)} components | Outer body: {ENC_W:.1f} x {ENC_L:.1f} ({ENC_L+LAN_PROTRUDE:.1f} w/ lanyard) x {Z_FRONT_OUT:.1f} mm")
    print(f"Clip M3x10 screw check: head@Z={CLIP_SCREW_HEAD_Z:.2f} -> tip@Z={CLIP_SCREW_HEAD_Z+10.0:.2f} vs hole_end@Z=6.60 (+{6.60-(CLIP_SCREW_HEAD_Z+10.0):.2f} mm safe!)")

    print("\nBuilding parametric solids + TrueType engravings + medical-tech vector artwork...")
    rear_cover_asm = build_rear_battery_cover()
    mid_chassis_asm = build_main_mid_chassis()
    front_lid_asm = build_front_lid()
    buttons_asm_dict = build_buttons_assembly()
    dust_plug_asm = build_usbc_dust_plug()
    belt_bridge_asm = build_belt_loop_bridge()
    belt_spring_asm = build_belt_clip_spring()
    hw_mockups = build_hardware_mockups()

    parts_asm = {
        "Rear_Cover": rear_cover_asm,
        "Mid_Chassis": mid_chassis_asm,
        "Front_Lid": front_lid_asm,
        "USBC_DustPlug": dust_plug_asm,
        "Belt_Bridge": belt_bridge_asm,
        "Belt_Spring": belt_spring_asm,
    }
    for bname, bm in buttons_asm_dict.items():
        parts_asm[f"Btn_{bname}"] = bm

    collisions = run_collision_audit(parts_asm, hw_mockups)

    # Print-oriented exports (all flat at Z = 0)
    rear_print = drop_to_z0(rear_cover_asm)
    mid_print = drop_to_z0(mid_chassis_asm)
    front_print = drop_to_z0(front_lid_asm.rotate([180.0, 0.0, 0.0]))
    buttons_plug_print = arrange_buttons_and_plug_for_print(buttons_asm_dict, dust_plug_asm)
    bridge_print = orient_clip_on_side(belt_bridge_asm)
    spring_print = orient_clip_on_side(belt_spring_asm)
    full_asm = union_all([rear_cover_asm, mid_chassis_asm, front_lid_asm, dust_plug_asm, belt_bridge_asm]
                         + list(buttons_asm_dict.values()))

    print("\n=== AUTOMATED MANIFOLD / WATERTIGHT VERIFICATION & STL EXPORT ===")
    exports = [
        ("01_rear_battery_cover.stl", rear_print),
        ("02_main_mid_chassis.stl", mid_print),
        ("03_front_lid.stl", front_print),
        ("04_buttons_and_plug_set.stl", buttons_plug_print),
        ("05a_belt_loop_bridge.stl", bridge_print),
        ("05b_belt_clip_spring.stl", spring_print),
        ("06_full_assembly_preview.stl", full_asm),
    ]
    for fname, solid in exports:
        verify_manifold_and_export(fname, solid, os.path.join(OUT_DIR, fname))

    if collisions:
        sys.exit(2)
    print("\nALL v3 FINAL CHECKS PASSED SUCCESSFULLY!")


if __name__ == "__main__":
    main()
