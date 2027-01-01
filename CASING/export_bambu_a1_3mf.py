"""
Bambu Lab A1 (256 x 256 mm) + Black PETG Multi-Object 3MF Plate Generator
Creates 100% Core-3MF-Spec-Compliant .3mf files that open cleanly in Bambu Studio / OrcaSlicer
with zero version warnings, exact millimeter scale, and named selectable objects!

Outputs (output_bambu_a1_petg/):
  1. LanSia_IoT_Bambu_A1_All_Parts_PETG.3mf   (All 11 named parts on 1 A1 256x256 plate)
  2. LanSia_IoT_Bambu_A1_Plate1_MidChassis_SUPPORT.3mf (Mid-Chassis centered — Tree Support ON)
  3. LanSia_IoT_Bambu_A1_Plate2_NoSupport_PETG.3mf     (All 10 other parts — Support OFF!)
"""

import os
import sys
import zipfile
import xml.etree.ElementTree as ET
import numpy as np
import trimesh
from PIL import Image, ImageDraw

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)
import lansia_iot_cad as cad

BAMBU_DIR = os.path.join(BASE_DIR, "output_bambu_a1_petg")
PREVIEW_DIR = os.path.join(BASE_DIR, "preview_renders")
os.makedirs(BAMBU_DIR, exist_ok=True)
os.makedirs(PREVIEW_DIR, exist_ok=True)

BED_W = 256.0
BED_D = 256.0


def place_on_bed(m, target_cx, target_cy, rot_z_deg=0.0):
    """Center a print-oriented Manifold at (target_cx, target_cy) with Zmin = 0.000."""
    if abs(rot_z_deg) > 1e-3:
        m = m.rotate([0.0, 0.0, rot_z_deg])
    bb = m.bounding_box()
    cx = (bb[0] + bb[3]) / 2.0
    cy = (bb[1] + bb[4]) / 2.0
    return m.translate([target_cx - cx, target_cy - cy, -bb[2]])


def write_3mf(named_manifolds, out_path):
    """
    Write a strictly compliant 3MF Core Specification 1.2.3 archive containing
    multiple separate named objects with exact mm coordinates & Z=0 placement.
    """
    content_types = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n'
        '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n'
        '  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n'
        '</Types>\n'
    )
    rels = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n'
        '  <Relationship Target="/3D/3dmodel.model" Id="rel0" '
        'Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n'
        '</Relationships>\n'
    )

    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<model unit="millimeter" xml:lang="en-US" '
        'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
        '  <metadata name="Title">LanSia IoT Wearable Enclosure — Bambu Lab A1 PETG</metadata>',
        '  <metadata name="Application">LanSia IoT Parametric CAD (manifold3d)</metadata>',
        '  <resources>',
    ]

    build_items = []
    for idx, (obj_name, mf) in enumerate(named_manifolds, start=1):
        mesh = mf.to_mesh()
        verts = np.asarray(mesh.vert_properties[:, :3], dtype=np.float64)
        tris = np.asarray(mesh.tri_verts, dtype=np.int64)
        bb = mf.bounding_box()
        assert bb[0] >= 10.0 and bb[3] <= BED_W - 10.0, f"{obj_name} X out of A1 bed safe zone: {bb[0]}..{bb[3]}"
        assert bb[1] >= 18.0 and bb[4] <= BED_D - 10.0, f"{obj_name} Y out of A1 bed safe zone: {bb[1]}..{bb[4]}"
        assert abs(bb[2]) < 1e-3, f"{obj_name} not resting on Z=0: Zmin={bb[2]}"

        lines.append(f'    <object id="{idx}" name="{obj_name}" type="model">')
        lines.append('      <mesh>')
        lines.append('        <vertices>')
        for v in verts:
            lines.append(f'          <vertex x="{v[0]:.4f}" y="{v[1]:.4f}" z="{v[2]:.4f}"/>')
        lines.append('        </vertices>')
        lines.append('        <triangles>')
        for t in tris:
            lines.append(f'          <triangle v1="{t[0]}" v2="{t[1]}" v3="{t[2]}"/>')
        lines.append('        </triangles>')
        lines.append('      </mesh>')
        lines.append('    </object>')
        build_items.append(f'    <item objectid="{idx}"/>')

    lines.append('  </resources>')
    lines.append('  <build>')
    lines.extend(build_items)
    lines.append('  </build>')
    lines.append('</model>')
    model_xml = "\n".join(lines) + "\n"

    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("3D/3dmodel.model", model_xml)

    # Verify by independently parsing the generated .3mf archive (zero lxml dependency!)
    ns = {"m": "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"}
    with zipfile.ZipFile(out_path, "r") as zf:
        names = set(zf.namelist())
        assert {"[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model"}.issubset(names), f"Missing 3MF entries: {names}"
        ET.fromstring(zf.read("[Content_Types].xml"))
        ET.fromstring(zf.read("_rels/.rels"))
        root = ET.fromstring(zf.read("3D/3dmodel.model"))

    assert root.attrib.get("unit") == "millimeter", f"Invalid unit: {root.attrib.get('unit')}"
    objs = root.findall("m:resources/m:object", ns)
    items = root.findall("m:build/m:item", ns)
    assert len(objs) == len(named_manifolds), f"Object count mismatch: {len(objs)} vs {len(named_manifolds)}"
    assert len(items) == len(named_manifolds), f"Build item count mismatch: {len(items)} vs {len(named_manifolds)}"

    total_tris = 0
    all_wt = True
    total_nm = 0
    item_ids = {it.attrib["objectid"] for it in items}
    for obj in objs:
        oid = obj.attrib["id"]
        oname = obj.attrib["name"]
        assert oid in item_ids, f"Object {oname} (id={oid}) missing from <build>"
        verts_el = obj.findall("m:mesh/m:vertices/m:vertex", ns)
        tris_el = obj.findall("m:mesh/m:triangles/m:triangle", ns)
        v = np.array([[float(e.attrib["x"]), float(e.attrib["y"]), float(e.attrib["z"])] for e in verts_el], dtype=np.float64)
        f = np.array([[int(e.attrib["v1"]), int(e.attrib["v2"]), int(e.attrib["v3"])] for e in tris_el], dtype=np.int64)
        tm = trimesh.Trimesh(vertices=v, faces=f, process=False)
        edges = tm.edges_sorted
        _, counts = np.unique(edges, axis=0, return_counts=True)
        nm = int(np.sum(counts != 2))
        bmin, bmax = tm.bounds
        assert bmin[0] >= 10.0 and bmax[0] <= BED_W - 10.0, f"{oname} X out of A1 safe zone: {bmin[0]}..{bmax[0]}"
        assert bmin[1] >= 18.0 and bmax[1] <= BED_D - 10.0, f"{oname} Y out of A1 safe zone: {bmin[1]}..{bmax[1]}"
        assert abs(bmin[2]) < 1e-3, f"{oname} Zmin != 0: {bmin[2]}"
        assert tm.is_watertight and tm.is_winding_consistent and nm == 0, (
            f"{oname} mesh check failed: wt={tm.is_watertight}, wind={tm.is_winding_consistent}, nm={nm}"
        )
        total_tris += len(f)
        total_nm += nm
        all_wt = all_wt and tm.is_watertight

    size_kb = os.path.getsize(out_path) / 1024.0
    print(f"  [PASS] {os.path.basename(out_path):48s} | {size_kb:6.1f} KB | objects={len(objs):2d} | tris={total_tris:6d} | wt={all_wt} | nm={total_nm}")


def render_a1_plate_diagram(all_items, out_png):
    """Render a crisp 256x256 mm Bambu Lab A1 Textured PEI build plate layout map."""
    scale = 3.2  # 819 x 819 px plate
    pad_l, pad_t, pad_b, pad_r = 44, 52, 48, 30
    pw, ph = int(BED_W * scale), int(BED_D * scale)
    W, H = pw + pad_l + pad_r, ph + pad_t + pad_b
    img = Image.new("RGB", (W, H), (24, 28, 34))
    draw = ImageDraw.Draw(img)

    # Plate surface (Bambu Textured PEI Gold-Dark texture look)
    draw.rectangle([pad_l, pad_t, pad_l + pw, pad_t + ph], fill=(38, 42, 48), outline=(215, 175, 75), width=3)

    # 20mm grid
    for g in range(0, 257, 20):
        gx = pad_l + int(g * scale)
        gy = pad_t + ph - int(g * scale)
        draw.line([(gx, pad_t), (gx, pad_t + ph)], fill=(54, 60, 68), width=1)
        draw.line([(pad_l, gy), (pad_l + pw, gy)], fill=(54, 60, 68), width=1)

    # Bambu A1 front purge line zone (Y = 0 .. 16 mm)
    y_purge = pad_t + ph - int(16 * scale)
    draw.rectangle([pad_l + 2, y_purge, pad_l + pw - 2, pad_t + ph - 2], fill=(65, 48, 38))
    draw.text((pad_l + 12, y_purge + 16), "Bambu Lab A1 Purge / Calibration Zone (kept 100% clear)", fill=(235, 190, 120))

    # Draw each object footprint & support badge
    for name, mf in all_items:
        bb = mf.bounding_box()
        x0 = pad_l + int(bb[0] * scale)
        x1 = pad_l + int(bb[3] * scale)
        y1 = pad_t + ph - int(bb[1] * scale)
        y0 = pad_t + ph - int(bb[4] * scale)

        if "mid_chassis" in name:
            fill, outl, badge = (185, 92, 42), (255, 170, 95), "TREE SUPPORT"
        elif "btn_" in name:
            fill, outl, badge = (45, 120, 195), (130, 200, 255), "BRIM 5mm"
        elif "belt_" in name:
            fill, outl, badge = (95, 130, 90), (170, 230, 160), "0% SUP / 100% INF"
        else:
            fill, outl, badge = (70, 105, 140), (165, 210, 255), "0% SUPPORT"

        draw.rectangle([x0, y0, x1, y1], fill=fill, outline=outl, width=2)
        cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
        short = name.replace("01_", "").replace("02_", "").replace("03_", "").replace("04_", "").replace("05a_", "").replace("05b_", "")
        if x1 - x0 > 90 and y1 - y0 > 60:
            draw.text((x0 + 8, cy - 16), name, fill=(255, 255, 255))
            draw.text((x0 + 8, cy + 2), f"{bb[3]-bb[0]:.1f}x{bb[4]-bb[1]:.1f}x{bb[5]:.1f}mm", fill=(230, 240, 255))
            draw.text((x0 + 8, cy + 18), f"[{badge}]", fill=(255, 240, 150))
        elif x1 - x0 > 90:
            draw.text((x0 + 6, y0 - 14), f"{name}  ({bb[3]-bb[0]:.1f}x{bb[4]-bb[1]:.1f}x{bb[5]:.1f}mm)", fill=(235, 245, 255))
            draw.text((x0 + 8, cy - 5), f"[{badge}]", fill=(255, 248, 175))
        else:
            draw.text((x0 - 4, y0 - 16), short, fill=(235, 242, 255))

    draw.rectangle([0, 0, W, 38], fill=(18, 22, 28))
    draw.text((16, 11), "BAMBU LAB A1 (256x256 mm) - PETG PLATE LAYOUT | ONLY Mid-Chassis Needs Tree Support!", fill=(245, 250, 255))
    draw.text((pad_l, H - 30), "Textured PEI Plate (80 C) | Black PETG (250 C) | 0.20mm | Arachne | 5 of 6 Parts 100% Support-Free!", fill=(200, 215, 230))
    img.save(out_png)
    print(f"  Saved plate diagram: {out_png}")


def main():
    print("=" * 80)
    print("GENERATING BAMBU LAB A1 (256x256 mm) + BLACK PETG 3MF PACKAGES")
    print("=" * 80)

    # Build print-oriented solids directly from PETG-tuned lansia_iot_cad.py
    rear = cad.drop_to_z0(cad.build_rear_battery_cover())
    mid = cad.drop_to_z0(cad.build_main_mid_chassis())
    front = cad.drop_to_z0(cad.build_front_lid().rotate([180.0, 0.0, 0.0]))
    btns_asm = cad.build_buttons_assembly()
    plug_asm = cad.build_usbc_dust_plug()
    bridge = cad.orient_clip_on_side(cad.build_belt_loop_bridge())
    spring = cad.orient_clip_on_side(cad.build_belt_clip_spring())

    # Orient individual buttons (cap face down on Z=0) & Dust Plug (outer face down on Z=0)
    btns_print = {k: cad.drop_to_z0(v.rotate([180.0, 0.0, 0.0])) for k, v in btns_asm.items()}
    plug_print = cad.drop_to_z0(plug_asm.rotate([90.0, 0.0, 0.0]))

    # --- LAYOUT 1: ALL 11 NAMED PARTS ON 1 SINGLE BAMBU LAB A1 PLATE (256 x 256 mm) ---
    all_plate = [
        ("01_rear_battery_cover", place_on_bed(rear,   52.0, 168.0)),
        ("02_main_mid_chassis",   place_on_bed(mid,   128.0, 170.0)),
        ("03_front_lid",          place_on_bed(front, 204.0, 168.0)),
        ("04_btn_UP",             place_on_bed(btns_print["UP"],    34.0, 74.0)),
        ("04_btn_DOWN",           place_on_bed(btns_print["DOWN"],  54.0, 74.0)),
        ("04_btn_BACK",           place_on_bed(btns_print["BACK"],  74.0, 74.0)),
        ("04_btn_OK",             place_on_bed(btns_print["OK"],    94.0, 74.0)),
        ("04_btn_START",          place_on_bed(btns_print["START"],114.0, 74.0)),
        ("04_dust_plug_U1",       place_on_bed(plug_print,         136.0, 74.0)),
        # Rotate clips 90 deg in Z so their long dimension runs nicely along X in lower-right quadrant!
        ("05a_belt_loop_bridge",  place_on_bed(bridge, 198.0, 86.0, rot_z_deg=90.0)),
        ("05b_belt_clip_spring",  place_on_bed(spring, 198.0, 60.0, rot_z_deg=90.0)),
    ]

    # --- LAYOUT 2 (Recommended Easy Split): PLATE 1 = Mid-Chassis Only (Tree Support ON) ---
    plate1_support = [
        ("02_main_mid_chassis", place_on_bed(mid, 128.0, 128.0)),
    ]

    # --- LAYOUT 3 (Recommended Easy Split): PLATE 2 = All 10 Support-Free Parts (Support OFF!) ---
    plate2_nosupport = [
        ("01_rear_battery_cover", place_on_bed(rear,   82.0, 168.0)),
        ("03_front_lid",          place_on_bed(front, 174.0, 168.0)),
        ("04_btn_UP",             place_on_bed(btns_print["UP"],    42.0, 74.0)),
        ("04_btn_DOWN",           place_on_bed(btns_print["DOWN"],  62.0, 74.0)),
        ("04_btn_BACK",           place_on_bed(btns_print["BACK"],  82.0, 74.0)),
        ("04_btn_OK",             place_on_bed(btns_print["OK"],   102.0, 74.0)),
        ("04_btn_START",          place_on_bed(btns_print["START"],122.0, 74.0)),
        ("04_dust_plug_U1",       place_on_bed(plug_print,         144.0, 74.0)),
        ("05a_belt_loop_bridge",  place_on_bed(bridge, 200.0, 86.0, rot_z_deg=90.0)),
        ("05b_belt_clip_spring",  place_on_bed(spring, 200.0, 60.0, rot_z_deg=90.0)),
    ]

    # --- LAYOUT 4: BUTTONS ONLY (5 separate named buttons centered on A1 bed, Support OFF, Brim 5 mm!) ---
    buttons_only_plate = [
        ("04_btn_UP",    place_on_bed(btns_print["UP"],     88.0, 128.0)),
        ("04_btn_DOWN",  place_on_bed(btns_print["DOWN"],  108.0, 128.0)),
        ("04_btn_BACK",  place_on_bed(btns_print["BACK"],  128.0, 128.0)),
        ("04_btn_OK",    place_on_bed(btns_print["OK"],    148.0, 128.0)),
        ("04_btn_START", place_on_bed(btns_print["START"], 168.0, 128.0)),
    ]

    # Verify zero overlap between objects on each plate!
    for pname, plist in [("All_Parts", all_plate), ("Plate2_NoSupport", plate2_nosupport), ("Buttons_Only", buttons_only_plate)]:
        for i in range(len(plist)):
            for j in range(i + 1, len(plist)):
                a, b = plist[i], plist[j]
                bba, bbb = a[1].bounding_box(), b[1].bounding_box()
                # Check 2D bbox clearance in X/Y
                dx = max(0.0, max(bba[0] - bbb[3], bbb[0] - bba[3]))
                dy = max(0.0, max(bba[1] - bbb[4], bbb[1] - bba[4]))
                gap = max(dx, dy)
                assert gap >= 8.0, f"Parts too close on {pname}: {a[0]} <-> {b[0]} gap={gap:.2f} mm!"

    write_3mf(all_plate,          os.path.join(BAMBU_DIR, "LanSia_IoT_Bambu_A1_All_Parts_PETG.3mf"))
    write_3mf(plate1_support,     os.path.join(BAMBU_DIR, "LanSia_IoT_Bambu_A1_Plate1_MidChassis_SUPPORT.3mf"))
    write_3mf(plate2_nosupport,   os.path.join(BAMBU_DIR, "LanSia_IoT_Bambu_A1_Plate2_NoSupport_PETG.3mf"))
    write_3mf(buttons_only_plate, os.path.join(BAMBU_DIR, "LanSia_IoT_Bambu_A1_Buttons_Only_PETG.3mf"))

    render_a1_plate_diagram(all_plate, os.path.join(PREVIEW_DIR, "view_05_bambu_a1_plate.png"))
    print("\nALL BAMBU LAB A1 PETG 3MF PACKAGES VERIFIED & EXPORTED!")


if __name__ == "__main__":
    main()
