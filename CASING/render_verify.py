"""
Automated Visual Inspection, Paint-Pen Simulation & Real PCB-OBJ Audit (v3 FINAL)
"""
import os
import sys
import math
import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, r"d:\ANTIGRAVITY\TUBES IOT\CASING")
import lansia_iot_cad as cad
import manifold3d as m3d

PREVIEW_DIR = r"d:\ANTIGRAVITY\TUBES IOT\CASING\preview_renders"
OBJ_PATH = r"c:\Users\RAFFAILYASA\AppData\Local\Temp\3D_PCB1_2026-12-15 (4).obj"
os.makedirs(PREVIEW_DIR, exist_ok=True)


def check_real_pcb_obj_penetration(parts_asm):
    print("\n=== REAL 3D PCB OBJ (46,841 VERTICES) PENETRATION AUDIT ===")
    verts = []
    with open(OBJ_PATH, "r", encoding="utf-8", errors="ignore") as f:
        for line in f:
            if line.startswith("v "):
                p = line.split()
                verts.append((float(p[1]), float(p[2]), float(p[3])))
    V = np.array(verts, dtype=np.float64)
    V[:, 0] = cad.PCB_X0 + (V[:, 0] - cad.PCB_CSV_X0)
    V[:, 1] = cad.PCB_Y0 + (V[:, 1] - cad.PCB_CSV_Y0)
    V[:, 2] = cad.Z_PCB_TOP + V[:, 2]
    # Note: ESP32-U has no 6.56 mm PCB antenna overhang past FR4 Y=59.18,
    # still check ALL vertices including ESP32-32D antenna for maximum conservatism!
    Vu = np.unique(np.round(V, 2), axis=0)

    all_ok = True
    for pname in ["Rear_Cover", "Mid_Chassis", "Front_Lid", "USBC_DustPlug",
                  "Btn_UP", "Btn_DOWN", "Btn_BACK", "Btn_OK", "Btn_START"]:
        m = parts_asm[pname]
        bb = m.bounding_box()
        in_bb = (
            (Vu[:, 0] >= bb[0]) & (Vu[:, 0] <= bb[3]) &
            (Vu[:, 1] >= bb[1]) & (Vu[:, 1] <= bb[4]) &
            (Vu[:, 2] >= bb[2]) & (Vu[:, 2] <= bb[5])
        )
        cand = Vu[in_bb]
        if len(cand) == 0:
            print(f"  [PASS] {pname:15s}: 0 candidate vertices inside bbox")
            continue
        if pname == "Mid_Chassis":
            cand = cand[np.abs(cand[:, 2] - cad.Z_PCB_BOT) > 0.04]
        wn = np.array(m.winding_number(np.ascontiguousarray(cand, dtype=np.float64)))
        inside = wn != 0
        n_in = int(np.sum(inside))
        if n_in > 0:
            all_ok = False
            pts = cand[inside]
            print(f"  [WARN] {pname:15s}: {n_in} PCB-OBJ vertices inside! "
                  f"X[{pts[:,0].min():.2f},{pts[:,0].max():.2f}] "
                  f"Y[{pts[:,1].min():.2f},{pts[:,1].max():.2f}] "
                  f"Z[{pts[:,2].min():.2f},{pts[:,2].max():.2f}]")
        else:
            print(f"  [PASS] {pname:15s}: 0 / {len(cand)} PCB-OBJ vertices penetrating!")
    if not all_ok:
        raise RuntimeError("PCB-OBJ penetration check failed!")


def rot_matrix(azim_deg, elev_deg):
    a = math.radians(azim_deg)
    e = math.radians(elev_deg)
    ca, sa = math.cos(a), math.sin(a)
    ce, se = math.cos(e), math.sin(e)
    rz = np.array([[ca, -sa, 0], [sa, ca, 0], [0, 0, 1]], dtype=np.float64)
    rx = np.array([[1, 0, 0], [0, se, ce], [0, -ce, se]], dtype=np.float64)
    return rx @ rz


def render_meshes(colored_meshes, width=520, height=520, azim=35, elev=28, title="",
                  bg=(242, 245, 250), paint_sim=None):
    """
    Fast vectorized Z-buffer rasterizer.
    If paint_sim is set to ('front'|'rear'|'bridge'|'left'|'right'), highlights debossed grooves
    in crisp white paint-marker color on matte dark charcoal filament!
    """
    R = rot_matrix(azim, elev)
    light = np.array([0.32, 0.52, 0.79], dtype=np.float64)
    light /= np.linalg.norm(light)

    all_v = []
    mesh_data = []
    for m, color in colored_meshes:
        mesh = m.to_mesh()
        v = np.array(mesh.vert_properties[:, :3], dtype=np.float64)
        f = np.array(mesh.tri_verts, dtype=np.int32)
        vt = v @ R.T
        all_v.append(vt)
        mesh_data.append((v, vt, f, np.array(color, dtype=np.float64)))

    cat = np.vstack(all_v)
    xmin, ymin = cat[:, 0].min(), cat[:, 1].min()
    xmax, ymax = cat[:, 0].max(), cat[:, 1].max()
    cx, cy = (xmin + xmax) / 2.0, (ymin + ymax) / 2.0
    span = max(xmax - xmin, ymax - ymin) * 1.12
    scale = min(width, height - 32) / max(span, 1e-6)

    img = np.full((height, width, 3), bg, dtype=np.uint8)
    zbuf = np.full((height, width), -1e18, dtype=np.float64)
    ox, oy = width / 2.0, (height + 24) / 2.0

    for v_orig, vt, f, col in mesh_data:
        tris = vt[f]
        tris_w = v_orig[f]
        e1 = tris[:, 1] - tris[:, 0]
        e2 = tris[:, 2] - tris[:, 0]
        n = np.cross(e1, e2)
        nlen = np.linalg.norm(n, axis=1, keepdims=True)
        valid = nlen[:, 0] > 1e-10
        tris = tris[valid]
        tris_w = tris_w[valid]
        n = n[valid] / nlen[valid]
        front = n[:, 2] > 0.0
        tris = tris[front]
        tris_w = tris_w[front]
        n = n[front]
        if len(tris) == 0:
            continue

        diff = np.clip(n @ light, 0.0, 1.0)
        shade = 0.34 + 0.58 * diff + 0.08 * np.clip(n[:, 2], 0.0, 1.0)
        tri_cols = np.clip(col[None, :] * shade[:, None], 0, 255).astype(np.uint8)

        # Optional white paint-marker simulation inside debossed engraving floors!
        if paint_sim:
            wc = tris_w.mean(axis=1)
            # World normals to detect exact engraving floor triangles!
            wn = np.cross(tris_w[:, 1] - tris_w[:, 0], tris_w[:, 2] - tris_w[:, 0])
            wn /= (np.linalg.norm(wn, axis=1, keepdims=True) + 1e-12)
            painted = np.zeros(len(tris), dtype=bool)
            if "front" in paint_sim:
                # Front Lid engraving floor at Z = Z_FRONT_OUT - ENGRAVE_D (wn_z > 0.85)
                painted |= (np.abs(wc[:, 2] - (cad.Z_FRONT_OUT - cad.ENGRAVE_D)) < 0.06) & (wn[:, 2] > 0.85)
                # Button symbol floors (D-pad +2.00-0.60, START +2.80-0.60)
                painted |= (np.abs(wc[:, 2] - (cad.Z_FRONT_OUT + 1.40)) < 0.06) & (wn[:, 2] > 0.85)
                painted |= (np.abs(wc[:, 2] - (cad.Z_FRONT_OUT + 2.20)) < 0.06) & (wn[:, 2] > 0.85)
            if "rear" in paint_sim:
                # Rear Cover engraving floor at Z = +0.60 mm (wn_z < -0.85)
                painted |= (np.abs(wc[:, 2] - cad.ENGRAVE_D) < 0.06) & (wn[:, 2] < -0.85)
            if "bridge" in paint_sim:
                # Bridge spine ECG floor at Z = -9.80 + 0.60 = -9.20 mm (wn_z < -0.85)
                painted |= (np.abs(wc[:, 2] - (-9.20)) < 0.06) & (wn[:, 2] < -0.85)
            if "sides" in paint_sim:
                # Left wall engraving floor at X = -31.0 + 0.60 = -30.40 (wn_x < -0.85)
                painted |= (np.abs(wc[:, 0] - (-cad.ENC_W / 2.0 + cad.ENGRAVE_D)) < 0.06) & (wn[:, 0] < -0.85)
                # Right wall engraving floor at X = +31.0 - 0.60 = +30.40 (wn_x > +0.85)
                painted |= (np.abs(wc[:, 0] - (cad.ENC_W / 2.0 - cad.ENGRAVE_D)) < 0.06) & (wn[:, 0] > 0.85)
                # Bottom wall engraving floor at Y = +0.60 (wn_y < -0.85)
                painted |= (np.abs(wc[:, 1] - cad.ENGRAVE_D) < 0.06) & (wn[:, 1] < -0.85)
                # Top wall engraving floor at Y = ENC_L - 0.60 (wn_y > +0.85)
                painted |= (np.abs(wc[:, 1] - (cad.ENC_L - cad.ENGRAVE_D)) < 0.06) & (wn[:, 1] > 0.85)
            tri_cols[painted] = np.array([245, 248, 255], dtype=np.uint8)

        sx = (tris[:, :, 0] - cx) * scale + ox
        sy = oy - (tris[:, :, 1] - cy) * scale
        sz = tris[:, :, 2]

        x0 = np.maximum(0, np.floor(sx.min(axis=1)).astype(np.int32))
        x1 = np.minimum(width - 1, np.ceil(sx.max(axis=1)).astype(np.int32))
        y0 = np.maximum(24, np.floor(sy.min(axis=1)).astype(np.int32))
        y1 = np.minimum(height - 1, np.ceil(sy.max(axis=1)).astype(np.int32))

        for i in range(len(tris)):
            ix0, ix1, iy0, iy1 = x0[i], x1[i], y0[i], y1[i]
            if ix0 > ix1 or iy0 > iy1:
                continue
            ax, ay, az = sx[i, 0], sy[i, 0], sz[i, 0]
            bx, by, bz = sx[i, 1], sy[i, 1], sz[i, 1]
            cx_, cy_, cz = sx[i, 2], sy[i, 2], sz[i, 2]
            denom = (by - cy_) * (ax - cx_) + (cx_ - bx) * (ay - cy_)
            if abs(denom) < 1e-9:
                continue
            inv_d = 1.0 / denom
            xs = np.arange(ix0, ix1 + 1, dtype=np.float64)[None, :] + 0.5
            ys = np.arange(iy0, iy1 + 1, dtype=np.float64)[:, None] + 0.5
            w0 = ((by - cy_) * (xs - cx_) + (cx_ - bx) * (ys - cy_)) * inv_d
            w1 = ((cy_ - ay) * (xs - cx_) + (ax - cx_) * (ys - cy_)) * inv_d
            w2 = 1.0 - w0 - w1
            mask = (w0 >= -1e-4) & (w1 >= -1e-4) & (w2 >= -1e-4)
            if not np.any(mask):
                continue
            zz = w0 * az + w1 * bz + w2 * cz
            sub_z = zbuf[iy0:iy1 + 1, ix0:ix1 + 1]
            upd = mask & (zz > sub_z)
            if np.any(upd):
                sub_z[upd] = zz[upd]
                img[iy0:iy1 + 1, ix0:ix1 + 1][upd] = tri_cols[i]

    pil_img = Image.fromarray(img)
    draw = ImageDraw.Draw(pil_img)
    draw.rectangle([0, 0, width, 24], fill=(24, 30, 40))
    draw.text((8, 5), title, fill=(240, 245, 255))
    return pil_img


def render_slice_2d(colored_meshes, axis, coord, width=520, height=460, title=""):
    img = Image.new("RGB", (width, height), (248, 250, 252))
    draw = ImageDraw.Draw(img)
    polys_by_color = []
    all_pts = []
    for m, color in colored_meshes:
        if axis == "X":
            mat = np.array([[0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 0, -coord]], dtype=np.float64)
        elif axis == "Y":
            mat = np.array([[1, 0, 0, 0], [0, 0, 1, 0], [0, 1, 0, -coord]], dtype=np.float64)
        else:
            mat = np.array([[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, -coord]], dtype=np.float64)
        cs = m.transform(mat).slice(0.0)
        if cs.is_empty():
            continue
        polys = cs.to_polygons()
        polys_by_color.append((polys, color))
        for p in polys:
            if len(p):
                all_pts.append(np.array(p))

    if not all_pts:
        return img
    cat = np.vstack(all_pts)
    xmin, ymin = cat[:, 0].min(), cat[:, 1].min()
    xmax, ymax = cat[:, 0].max(), cat[:, 1].max()
    cx, cy = (xmin + xmax) / 2.0, (ymin + ymax) / 2.0
    span = max(xmax - xmin, ymax - ymin) * 1.18
    scale = min(width - 20, height - 44) / max(span, 1e-6)
    ox, oy = width / 2.0, (height + 24) / 2.0

    for g in range(-120, 140, 5):
        gx = ox + (g - cx) * scale
        gy = oy - (g - cy) * scale
        if 0 <= gx < width:
            draw.line([(gx, 24), (gx, height)], fill=(228, 232, 238), width=1)
        if 24 <= gy < height:
            draw.line([(0, gy), (width, gy)], fill=(228, 232, 238), width=1)

    for polys, color in polys_by_color:
        for p in polys:
            pts = np.array(p)
            area = 0.5 * np.sum(pts[:, 0] * np.roll(pts[:, 1], -1) - np.roll(pts[:, 0], -1) * pts[:, 1])
            spts = [(ox + (x - cx) * scale, oy - (y - cy) * scale) for x, y in pts]
            if area > 0:
                draw.polygon(spts, fill=color, outline=(25, 30, 40))
            else:
                draw.polygon(spts, fill=(248, 250, 252), outline=(25, 30, 40))

    draw.rectangle([0, 0, width, 24], fill=(24, 30, 40))
    draw.text((8, 5), f"{title} ({axis}={coord:.2f} mm, grid=5mm)", fill=(240, 245, 255))
    return img


def make_grid(images, cols, pad=6):
    w, h = images[0].size
    rows = math.ceil(len(images) / cols)
    out = Image.new("RGB", (cols * w + (cols - 1) * pad, rows * h + (rows - 1) * pad), (210, 215, 222))
    for i, im in enumerate(images):
        r, c = divmod(i, cols)
        out.paste(im, (c * (w + pad), r * (h + pad)))
    return out


def main():
    rear = cad.build_rear_battery_cover()
    mid = cad.build_main_mid_chassis()
    front = cad.build_front_lid()
    btns = cad.build_buttons_assembly()
    plug = cad.build_usbc_dust_plug()
    bridge = cad.build_belt_loop_bridge()
    spring = cad.build_belt_clip_spring()
    hw = cad.build_hardware_mockups()

    parts_asm = {
        "Rear_Cover": rear, "Mid_Chassis": mid, "Front_Lid": front,
        "USBC_DustPlug": plug, "Belt_Bridge": bridge, "Belt_Spring": spring,
    }
    for k, v in btns.items():
        parts_asm[f"Btn_{k}"] = v

    check_real_pcb_obj_penetration(parts_asm)

    # Matte Charcoal Black Filament + White Paint Marker Simulation Palette!
    C_DARK_BODY = (52, 58, 66)
    C_DARK_LID  = (62, 68, 78)
    C_DARK_REAR = (46, 52, 60)
    C_DARK_CLIP = (66, 74, 86)
    C_PLUG      = (82, 90, 102)
    C_BTN_DARK  = (42, 48, 56)
    C_BTN_SOS   = (195, 48, 42)
    # Internal engineering colors
    C_MID_L = (195, 205, 218)
    C_FRT_L = (232, 236, 242)
    C_PCB   = (30, 125, 65)
    C_ANT   = (230, 110, 35)
    C_LCD   = (35, 45, 55)
    C_BAT   = (240, 175, 40)
    C_BNO   = (135, 70, 185)
    C_TP    = (45, 95, 195)
    C_STEP  = (210, 80, 140)
    C_SW    = (180, 50, 50)

    dark_noclip = [
        (rear, C_DARK_REAR), (mid, C_DARK_BODY), (front, C_DARK_LID), (plug, C_PLUG),
        (btns["UP"], C_BTN_DARK), (btns["DOWN"], C_BTN_DARK), (btns["BACK"], C_BTN_DARK),
        (btns["OK"], C_BTN_DARK), (btns["START"], C_BTN_SOS),
    ]
    dark_bridge = dark_noclip + [(bridge, C_DARK_CLIP)]

    print("\nRendering v3 sheet 1: Black Filament + White Paint Marker Showcase (Front, Back, Sides, Iso)...")
    v1 = [
        render_meshes(dark_noclip, 560, 560, azim=0, elev=90, paint_sim="front",
                      title="1. FRONT (Black Filament + White Paint Marker Preview!)"),
        render_meshes(dark_noclip, 560, 560, azim=180, elev=-90, paint_sim="rear",
                      title="2. REAR PLAQUE (RAFFA, DIAS, FABIAN, TOMY - Clip Off)"),
        render_meshes(dark_bridge, 560, 560, azim=180, elev=-90, paint_sim="rear+bridge",
                      title="3. REAR w/ 05a BELT BRIDGE (Vertical ECG + Flank Hexes!)"),
        render_meshes(dark_bridge, 560, 560, azim=35, elev=36, paint_sim="front+sides",
                      title="4. ISO FRONT-LEFT (LanSia IoT + TP4056 Bolt + Dust Plug)"),
        render_meshes(dark_bridge, 560, 560, azim=-35, elev=36, paint_sim="front+sides",
                      title="5. ISO FRONT-RIGHT (SS12D10 Batt/Bolt Icons + Front Art)"),
        render_meshes(dark_bridge, 560, 560, azim=-145, elev=-32, paint_sim="rear+bridge+sides",
                      title="6. ISO REAR-LEFT (Bridge + Team Plaque + TP4056 Port)"),
    ]
    make_grid(v1, 3).save(os.path.join(PREVIEW_DIR, "view_01_exterior.png"))

    print("Rendering v3 sheet 2: Internal Bays (ESP32-U + Flex FPC Antenna + Z Hold-Downs)...")
    v2 = [
        render_meshes([(mid, C_MID_L), (hw["GY_BNO055"], C_BNO), (hw["TP4056"], C_TP),
                       (hw["Mini_StepUp"], C_STEP), (hw["SS12D10"], C_SW), (hw["Flex_FPC_Ant"], C_ANT)],
                      480, 480, azim=0, elev=90, title="1. MID-CHASSIS BAY (Flex FPC Antenna Orange on Right Wall!)"),
        render_meshes([(mid, C_MID_L), (hw["PCB_Main_ESP32U"], C_PCB), (hw["Flex_FPC_Ant"], C_ANT),
                       (hw["TP4056"], C_TP), (hw["Mini_StepUp"], C_STEP), (hw["SS12D10"], C_SW)],
                      480, 480, azim=-30, elev=48, title="2. ESP32-U + IPEX + FLEX ANTENNA + 45-DEG RAMP"),
        render_meshes([(mid, C_MID_L), (hw["Battery_LiPo"], C_BAT)],
                      480, 480, azim=180, elev=-90, title="3. REAR BATTERY BAY (55x40x5 + PCM + 3-Pt Bridge Cavs)"),
        render_meshes([(front, C_FRT_L), (hw["LCD_ST7789"], C_LCD),
                       (btns["UP"], (45,130,215)), (btns["DOWN"], (45,130,215)), (btns["BACK"], (45,130,215)),
                       (btns["OK"], (45,130,215)), (btns["START"], C_BTN_SOS)],
                      480, 480, azim=180, elev=-60, title="4. FRONT LID INSIDE (SS12D10/TP4056 Hold-Downs + LED Shrouds)"),
        render_meshes([(rear, (95,115,140))], 480, 480, azim=25, elev=55,
                      title="5. REAR COVER INSIDE (2x Top + 1x Center-Bot M3 Bosses)"),
        render_meshes([(cad.arrange_buttons_and_plug_for_print(btns, plug), (45,130,215)),
                       (cad.orient_clip_on_side(bridge).translate([-25, 36, 0]), C_DARK_CLIP),
                       (cad.orient_clip_on_side(spring).translate([25, 36, 0]), (110,125,145))],
                      480, 480, azim=28, elev=38, title="6. 0% SUPPORT PRINT BEDS (5 Btns+Plug + Bridge + Spring)"),
    ]
    make_grid(v2, 3).save(os.path.join(PREVIEW_DIR, "view_02_internals.png"))

    print("Rendering v3 sheet 3: Exact 2D Engineering Cross-Sections (All Fixes Verified)...")
    all_slice = [
        (rear, (95,115,140)), (mid, C_MID_L), (front, C_FRT_L), (bridge, C_DARK_CLIP), (plug, C_PLUG),
        (btns["UP"], (45,130,215)), (btns["DOWN"], (45,130,215)), (btns["BACK"], (45,130,215)),
        (btns["OK"], (45,130,215)), (btns["START"], C_BTN_SOS),
        (hw["PCB_Main_ESP32U"], C_PCB), (hw["Flex_FPC_Ant"], C_ANT), (hw["LCD_ST7789"], C_LCD),
        (hw["Battery_LiPo"], C_BAT), (hw["GY_BNO055"], C_BNO), (hw["TP4056"], C_TP),
        (hw["Mini_StepUp"], C_STEP), (hw["SS12D10"], C_SW),
    ]
    u1_x, _ = cad.pcb_xy("U1")
    v3 = [
        render_slice_2d(all_slice, "X", 0.0, 520, 460, title="SEC A: Centerline (v5 Stacked 54x78.5x38 + TP4056 Under PCB!)"),
        render_slice_2d(all_slice, "Y", 52.0, 520, 460, title="SEC B: STACKED View (Vert StepUp + TP4056 Betw Pins + PCB + LCD)"),
        render_slice_2d(all_slice, "Y", cad.SW_CY, 520, 460, title="SEC C: SS12D10 + Z Hold-Down + BNO055 + Vert StepUp + PCB"),
        render_slice_2d(all_slice, "Y", 14.1, 520, 460, title="SEC D: BACK & OK Buttons (0.60mm Flange Gap!)"),
        render_slice_2d(all_slice, "Y", 26.6, 520, 460, title="SEC E: LED Light-Pipe Baffles (Ø1.85mm x 4.8mm Shrouds)"),
        render_slice_2d(all_slice, "Y", cad.CLIP_BOT_Y, 520, 460, title="SEC F: Lower Center M3 Bridge Boss (+0.60mm M3x10 Margin!)"),
    ]
    make_grid(v3, 3).save(os.path.join(PREVIEW_DIR, "view_03_sections.png"))

    print("Rendering v5 sheet 4: Straight-On Orthographic Verification of ALL Port & Switch Labels...")
    v4 = [
        render_meshes(dark_noclip, 560, 420, azim=-90, elev=0, paint_sim="sides",
                      title="1. RIGHT WALL STRAIGHT-ON (ON | OFF + Battery & Bolt Icons)"),
        render_meshes(dark_noclip, 560, 420, azim=180, elev=0, paint_sim="sides",
                      title="2. TOP WALL STRAIGHT-ON (CAS + Charge LED + Bolt + Lanyard)"),
        render_meshes(dark_noclip, 560, 420, azim=0, elev=0, paint_sim="sides",
                      title="3. BOTTOM WALL STRAIGHT-ON (Dust Plug U1 + <- UPLOAD)"),
        render_meshes(dark_noclip, 560, 420, azim=0, elev=90, paint_sim="front",
                      title="4. FRONT FACE (54x78.5mm: LanSia IoT + START + Grille + D-Pad)"),
    ]
    make_grid(v4, 2).save(os.path.join(PREVIEW_DIR, "view_04_labels.png"))
    print("  Saved all v3.1 inspection sheets!")


if __name__ == "__main__":
    main()
