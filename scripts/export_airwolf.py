"""
Modular headless Blender export pipeline for the Airwolf / WindFox GLB model.

Usage:
    blender -b path/to/airwolf.blend -P scripts/export_airwolf.py
    blender -b path/to/airwolf_v2.blend -P scripts/export_airwolf.py -- \
        --config scripts/airwolf_export_config.json \
        --out public/models/windfox.glb \
        --skip-bake \
        --keep-animations

All model-specific recipes (material bake sizes, solid PBR specs, subsurf caps,
window cutout, rotor pivots, NLA keyframes, and contract checks) live in
`scripts/airwolf_export_config.json` so updating or replacing the Blender model
does not require rewriting this script.
"""

import argparse
import json
import os
import sys

import bmesh
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_CONFIG_PATH = os.path.join(SCRIPT_DIR, "airwolf_export_config.json")


def parse_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []

    parser = argparse.ArgumentParser(description="Export Airwolf .blend to glTF/GLB.")
    parser.add_argument(
        "--config",
        default=DEFAULT_CONFIG_PATH,
        help="Path to export config JSON (default: scripts/airwolf_export_config.json)",
    )
    parser.add_argument(
        "--out",
        default=None,
        help="Override output .glb path (default: config outputPath)",
    )
    parser.add_argument(
        "--skip-bake",
        action="store_true",
        help="Skip Cycles procedural material baking (fast geometry iteration)",
    )
    parser.add_argument(
        "--skip-cutout",
        action="store_true",
        help="Skip boolean cockpit window cutout & interior shell liner generation",
    )
    parser.add_argument(
        "--skip-pivots",
        action="store_true",
        help="Skip tail-rotor vertex split and forced rotor origin relocation",
    )
    parser.add_argument(
        "--keep-animations",
        action="store_true",
        help="Keep NLA animation tracks authored in the .blend instead of baking from config",
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="Fail export if configured animated objects or required contract nodes are missing",
    )
    parser.add_argument(
        "--validate-only",
        action="store_true",
        help="Inspect the scene against the contract without modifying or exporting",
    )
    return parser.parse_args(argv)


def load_config(path):
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def deselect_all():
    bpy.ops.object.select_all(action="DESELECT")


def set_active(obj):
    deselect_all()
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def delete_object(obj):
    if obj and obj.name in bpy.data.objects:
        bpy.data.objects.remove(obj, do_unlink=True)


def cleanup_scene(cfg):
    cleanup = cfg.get("cleanup", {})
    for col_name in cleanup.get("removeCollections", []):
        col = bpy.data.collections.get(col_name)
        if col:
            for obj in list(col.objects):
                delete_object(obj)
            bpy.data.collections.remove(col)

    for obj_name in cleanup.get("removeObjects", []):
        obj = bpy.data.objects.get(obj_name)
        if obj:
            delete_object(obj)


def clear_all_drivers_and_actions(cfg):
    for obj in bpy.data.objects:
        if obj.animation_data:
            for fc in list(obj.animation_data.drivers):
                obj.animation_data.drivers.remove(fc)
            for tr in list(obj.animation_data.nla_tracks):
                obj.animation_data.nla_tracks.remove(tr)
            obj.animation_data.action = None

    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)

    cleanup = cfg.get("cleanup", {})
    for ctrl_name in cleanup.get("removeStateControls", []):
        ctrl = bpy.data.objects.get(ctrl_name)
        if ctrl:
            delete_object(ctrl)


def neutralize_missing_textures(cfg):
    tex_cfg = cfg.get("missingTextures", {})
    white_fallbacks = set(tex_cfg.get("whiteAlbedoFallbacks", []))
    roughness_fallbacks = tex_cfg.get("roughnessFallbacks", {})
    disconnect_normals = tex_cfg.get("disconnectAllNormals", True)
    disconnect_alpha_mats = set(tex_cfg.get("disconnectAlphaMaterials", []))

    for mat in bpy.data.materials:
        if not mat.node_tree:
            continue
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)

        for node in list(nt.nodes):
            if node.type != "TEX_IMAGE" or not node.image:
                continue
            img = node.image
            img_name = img.name

            if img_name in white_fallbacks:
                rgb = nt.nodes.new("ShaderNodeRGB")
                rgb.outputs[0].default_value = (1.0, 1.0, 1.0, 1.0)
                for link in list(nt.links):
                    if link.from_node == node:
                        to_sock = link.to_socket
                        nt.links.remove(link)
                        nt.links.new(rgb.outputs[0], to_sock)

            elif img_name in roughness_fallbacks:
                val = nt.nodes.new("ShaderNodeValue")
                val.outputs[0].default_value = float(roughness_fallbacks[img_name])
                for link in list(nt.links):
                    if link.from_node == node:
                        to_sock = link.to_socket
                        nt.links.remove(link)
                        nt.links.new(val.outputs[0], to_sock)

            elif not img.packed_file and img.filepath:
                abs_path = bpy.path.abspath(img.filepath)
                if not os.path.exists(abs_path):
                    print(f"[warn] Unpacked missing texture on {mat.name}: {img_name} ({abs_path})")

        if bsdf:
            if disconnect_normals and bsdf.inputs["Normal"].is_linked:
                for link in list(bsdf.inputs["Normal"].links):
                    nt.links.remove(link)
            if mat.name in disconnect_alpha_mats and bsdf.inputs["Alpha"].is_linked:
                for link in list(bsdf.inputs["Alpha"].links):
                    nt.links.remove(link)


def apply_modifiers(cfg):
    mod_cfg = cfg.get("modifiers", {})
    if not mod_cfg.get("applyAll", True):
        return
    primary_l2 = set(mod_cfg.get("subsurfLevel2Objects", []))
    default_level = int(mod_cfg.get("defaultSubsurfLevel", 1))

    for obj in list(bpy.data.objects):
        if obj.type != "MESH" or not obj.modifiers:
            continue
        set_active(obj)
        if obj.data.users > 1:
            obj.data = obj.data.copy()
        for mod in list(obj.modifiers):
            if mod.type == "SUBSURF":
                mod.levels = 2 if obj.name in primary_l2 else default_level
                mod.render_levels = mod.levels
            try:
                bpy.ops.object.modifier_apply(modifier=mod.name)
            except Exception as exc:
                print(f"[warn] modifier_apply failed on {obj.name}.{mod.name}: {exc}")


def cut_cockpit_windows_and_add_liner(cfg):
    cut_cfg = cfg.get("cockpitCutout", {})
    if not cut_cfg.get("enabled", True):
        return

    hull = bpy.data.objects.get(cut_cfg.get("hullObject", "Airwolf_Fuselage_Hull"))
    glaze = bpy.data.objects.get(cut_cfg.get("canopyGlazingObject", "Airwolf_Canopy_Glazing"))
    inst_glaze = bpy.data.objects.get(
        cut_cfg.get("instrumentGlazingObject", "Airwolf_Instrument_Glazing")
    )
    if not hull or not glaze:
        print("[warn] Missing hull or canopy glazing; skipping window cutout")
        return

    del_mat = bpy.data.materials.new("MAT_CUTTER_DELETE")
    cutter = glaze.copy()
    cutter.data = glaze.data.copy()
    bpy.context.scene.collection.objects.link(cutter)

    bm_c = bmesh.new()
    bm_c.from_mesh(cutter.data)
    if inst_glaze:
        bm_c.from_mesh(inst_glaze.data)
    bm_c.to_mesh(cutter.data)
    bm_c.free()

    cutter.data.materials.clear()
    cutter.data.materials.append(del_mat)
    hull.data.materials.append(del_mat)
    del_idx = len(hull.data.materials) - 1

    set_active(cutter)
    sol = cutter.modifiers.new("Sol", "SOLIDIFY")
    sol.thickness = float(cut_cfg.get("cutterSolidifyThickness", 0.24))
    sol.offset = 0.0
    bpy.ops.object.modifier_apply(modifier=sol.name)

    set_active(hull)
    bm_mod = hull.modifiers.new("CutWindows", "BOOLEAN")
    bm_mod.operation = "DIFFERENCE"
    bm_mod.solver = "EXACT"
    bm_mod.object = cutter
    bpy.ops.object.modifier_apply(modifier=bm_mod.name)
    delete_object(cutter)

    bm = bmesh.new()
    bm.from_mesh(hull.data)
    del_faces = [f for f in bm.faces if f.material_index == del_idx]
    print(f"[cutout] Removing {len(del_faces)} cutter cap faces from {len(bm.faces)} hull faces")
    bmesh.ops.delete(bm, geom=del_faces, context="FACES")
    bm.to_mesh(hull.data)
    bm.free()
    hull.data.materials.pop(index=del_idx)
    bpy.data.materials.remove(del_mat)

    liner_name = cut_cfg.get("linerObjectName", "Airwolf_Cockpit_Shell_Liner")
    liner_max_y = float(cut_cfg.get("linerMaxY", -2.3))
    liner_inset = float(cut_cfg.get("linerInset", 0.018))
    liner_mat_name = cut_cfg.get("linerMaterial", "MAT_Airwolf_Cockpit_Interior")

    liner = hull.copy()
    liner.data = hull.data.copy()
    liner.name = liner_name
    for col in hull.users_collection:
        col.objects.link(liner)

    bm_l = bmesh.new()
    bm_l.from_mesh(liner.data)
    keep_del = [f for f in bm_l.faces if f.calc_center_median().y > liner_max_y]
    bmesh.ops.delete(bm_l, geom=keep_del, context="FACES")
    bm_l.normal_update()
    for v in bm_l.verts:
        v.co -= v.normal * liner_inset
    bmesh.ops.reverse_faces(bm_l, faces=bm_l.faces)
    bm_l.to_mesh(liner.data)
    bm_l.free()

    liner.data.materials.clear()
    interior_mat = bpy.data.materials.get(liner_mat_name)
    if interior_mat:
        liner.data.materials.append(interior_mat)
    print(f"[liner] Created {liner_name} with {len(liner.data.polygons)} faces")


def separate_tail_rotor_and_set_pivots(cfg):
    pivots_cfg = cfg.get("pivots", {})
    tr_cfg = pivots_cfg.get("tailRotorSplit", {})

    if tr_cfg.get("enabled", True):
        src_name = tr_cfg.get("sourceObject", "Airwolf_Tail_Rotor_and_Skid")
        tr_skid = bpy.data.objects.get(src_name)
        if tr_skid:
            rotor_name = tr_cfg.get("rotorObjectName", "Airwolf_Tail_Rotor_Blades")
            skid_name = tr_cfg.get("skidObjectName", "Airwolf_Tail_Skid")
            split_x = float(tr_cfg.get("splitWorldX", 0.03))
            tr_origin = Vector(tr_cfg.get("rotorOrigin", [0.24, 6.18, 2.22]))

            tail_rotor = tr_skid.copy()
            tail_rotor.data = tr_skid.data.copy()
            tail_rotor.name = rotor_name
            for col in tr_skid.users_collection:
                col.objects.link(tail_rotor)

            bm_rot = bmesh.new()
            bm_rot.from_mesh(tail_rotor.data)
            del_rot = [v for v in bm_rot.verts if (tail_rotor.matrix_world @ v.co).x <= split_x]
            bmesh.ops.delete(bm_rot, geom=del_rot, context="VERTS")
            bm_rot.to_mesh(tail_rotor.data)
            bm_rot.free()

            tr_skid.name = skid_name
            bm_skid = bmesh.new()
            bm_skid.from_mesh(tr_skid.data)
            del_skid = [v for v in bm_skid.verts if (tr_skid.matrix_world @ v.co).x > split_x]
            bmesh.ops.delete(bm_skid, geom=del_skid, context="VERTS")
            bm_skid.to_mesh(tr_skid.data)
            bm_skid.free()

            for v in tail_rotor.data.vertices:
                v.co -= tr_origin
            tail_rotor.data.update()
            tail_rotor.location = tr_origin
            print(f"[pivot] Split {src_name} -> {rotor_name} + {skid_name}")

    for obj_name, origin_vals in pivots_cfg.get("recenterObjects", {}).items():
        obj = bpy.data.objects.get(obj_name)
        if not obj or obj.type != "MESH":
            continue
        # If the updated .blend already set a non-zero pivot, respect it unless origin matches zero
        if obj.location.length > 1e-4:
            print(f"[pivot] Keeping existing non-zero pivot on {obj_name}: {tuple(obj.location)}")
            continue
        origin = Vector(origin_vals)
        for v in obj.data.vertices:
            v.co -= origin
        obj.data.update()
        obj.location = origin
        print(f"[pivot] Set {obj_name} origin to {tuple(origin)}")


def rebuild_solid_materials(cfg):
    solid_specs = cfg.get("solidMaterials", {})
    for mat_name, spec in solid_specs.items():
        mat = bpy.data.materials.get(mat_name)
        if not mat or not mat.node_tree:
            continue
        nt = mat.node_tree
        nt.nodes.clear()

        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.inputs["Base Color"].default_value = tuple(spec["color"])
        bsdf.inputs["Metallic"].default_value = float(spec["metallic"])
        bsdf.inputs["Roughness"].default_value = float(spec["roughness"])
        if "alpha" in spec:
            bsdf.inputs["Alpha"].default_value = float(spec["alpha"])
            if hasattr(mat, "blend_method"):
                mat.blend_method = "BLEND"
        if "emission" in spec:
            bsdf.inputs["Emission Color"].default_value = (*spec["emission"], 1.0)
            bsdf.inputs["Emission Strength"].default_value = float(spec["emission_strength"])

        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])


def ensure_unique_bake_materials(bake_sizes):
    mesh_targets = []
    seen_mats = set()
    for obj in bpy.data.objects:
        if obj.type != "MESH" or not obj.data.materials:
            continue
        for idx, mat in enumerate(obj.data.materials):
            if not mat:
                continue
            base_name = mat.name
            if base_name in bake_sizes:
                if base_name in seen_mats:
                    mat_copy = mat.copy()
                    mat_copy.name = f"{base_name}_{obj.name}"
                    obj.data.materials[idx] = mat_copy
                    mesh_targets.append((obj, idx, mat_copy, base_name))
                else:
                    seen_mats.add(base_name)
                    mesh_targets.append((obj, idx, mat, base_name))
    return mesh_targets


def bake_procedural_materials(cfg):
    bake_cfg = cfg.get("bakeMaterials", {})
    if not bake_cfg.get("enabled", True):
        return
    bake_sizes = bake_cfg.get("sizes", {})
    pbr_overrides = bake_cfg.get("pbrOverrides", {})
    default_pbr = bake_cfg.get("defaultPbr", {"metallic": 0.45, "roughness": 0.24})

    targets = ensure_unique_bake_materials(bake_sizes)
    if not targets:
        print("[bake] No matching procedural materials found; skipping bake")
        return

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 1
    scene.cycles.use_denoising = False

    for obj, mat_idx, mat, base_name in targets:
        res = int(bake_sizes[base_name])
        print(f"[bake] {obj.name} -> {mat.name} ({res}x{res})")

        set_active(obj)
        uv = obj.data.uv_layers.new(name="BakeUV")
        obj.data.uv_layers.active = uv
        uv.active_render = True

        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.02)
        bpy.ops.object.mode_set(mode="OBJECT")

        nt = mat.node_tree
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if not out or not bsdf:
            continue

        emit = nt.nodes.new("ShaderNodeEmission")
        emit.inputs["Strength"].default_value = 1.0
        bc_sock = bsdf.inputs["Base Color"]
        if bc_sock.is_linked:
            nt.links.new(bc_sock.links[0].from_socket, emit.inputs["Color"])
        else:
            emit.inputs["Color"].default_value = bc_sock.default_value

        for link in list(out.inputs["Surface"].links):
            nt.links.remove(link)
        nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])

        img = bpy.data.images.new(f"Baked_{mat.name}", width=res, height=res, alpha=False)
        tex_node = nt.nodes.new("ShaderNodeTexImage")
        tex_node.image = img
        for n in nt.nodes:
            n.select = False
        tex_node.select = True
        nt.nodes.active = tex_node

        obj.active_material_index = mat_idx
        bpy.ops.object.bake(type="EMIT", margin=4, use_clear=True)
        img.pack()

        for old_uv in list(obj.data.uv_layers):
            if old_uv.name != "BakeUV":
                obj.data.uv_layers.remove(old_uv)

        pbr = pbr_overrides.get(base_name, default_pbr)
        metallic = float(pbr.get("metallic", 0.45))
        roughness = float(pbr.get("roughness", 0.24))

        nt.nodes.clear()
        new_out = nt.nodes.new("ShaderNodeOutputMaterial")
        new_bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        new_bsdf.inputs["Metallic"].default_value = metallic
        new_bsdf.inputs["Roughness"].default_value = roughness

        new_tex = nt.nodes.new("ShaderNodeTexImage")
        new_tex.image = img
        nt.links.new(new_tex.outputs["Color"], new_bsdf.inputs["Base Color"])
        nt.links.new(new_bsdf.outputs["BSDF"], new_out.inputs["Surface"])


def add_nla_anim(obj_name, track_name, keyframes, frame_end, strict=False):
    obj = bpy.data.objects.get(obj_name)
    if not obj:
        msg = f"Missing animated object for {track_name}: {obj_name}"
        if strict:
            raise RuntimeError(msg)
        print(f"[warn] {msg}")
        return False

    if not obj.animation_data:
        obj.animation_data_create()

    act = bpy.data.actions.new(name=f"{obj_name}_{track_name}")
    obj.animation_data.action = act

    for kf in keyframes:
        frame = int(kf["frame"])
        if "loc" in kf:
            obj.location = Vector(kf["loc"])
            obj.keyframe_insert(data_path="location", frame=frame)
        if "rot" in kf:
            obj.rotation_euler = tuple(kf["rot"])
            obj.keyframe_insert(data_path="rotation_euler", frame=frame)
        if "scale" in kf:
            obj.scale = Vector(kf["scale"])
            obj.keyframe_insert(data_path="scale", frame=frame)

    track = obj.animation_data.nla_tracks.new()
    track.name = track_name
    strip = track.strips.new(track_name, 0, act)
    strip.action_frame_start = 0
    strip.action_frame_end = frame_end
    obj.animation_data.action = None
    return True


def bake_nla_animations(cfg, strict=False):
    anim_cfg = cfg.get("animations", {})
    bpy.context.scene.render.fps = int(anim_cfg.get("fps", 30))
    frame_end = int(anim_cfg.get("frameEnd", 30))

    tracks = anim_cfg.get("tracks", {})
    for track_name, obj_map in tracks.items():
        bound = 0
        for obj_name, keyframes in obj_map.items():
            if add_nla_anim(obj_name, track_name, keyframes, frame_end, strict=strict):
                bound += 1
        print(f"[anim] Baked NLA track '{track_name}' on {bound}/{len(obj_map)} objects")


def validate_scene_contract(cfg, strict=False):
    contract = cfg.get("contract", {})
    required_objs = contract.get("requiredObjects", [])
    required_tracks = contract.get("requiredTracks", [])
    socket_prefix = contract.get("socketPrefix", "Socket_")

    missing_objs = [name for name in required_objs if not bpy.data.objects.get(name)]
    existing_tracks = set()
    sockets = []
    mesh_count = 0
    poly_count = 0

    for obj in bpy.data.objects:
        if obj.name.startswith(socket_prefix):
            sockets.append(obj.name)
        if obj.type == "MESH":
            mesh_count += 1
            poly_count += len(obj.data.polygons)
        if obj.animation_data:
            for tr in obj.animation_data.nla_tracks:
                existing_tracks.add(tr.name)

    missing_tracks = [t for t in required_tracks if t not in existing_tracks]

    print(
        f"[validate] Meshes: {mesh_count} | Polygons: {poly_count} | "
        f"NLA tracks: {sorted(existing_tracks)} | Sockets: {len(sockets)}"
    )
    if sockets:
        print(f"[validate] Discovered Blender sockets: {sorted(sockets)}")
    if missing_objs:
        print(f"[warn] Missing required contract objects: {missing_objs}")
    if missing_tracks:
        print(f"[warn] Missing required NLA animation tracks: {missing_tracks}")

    if strict and (missing_objs or missing_tracks):
        raise RuntimeError(
            f"Airwolf export contract failed (missing objects={missing_objs}, tracks={missing_tracks})"
        )


def main():
    args = parse_args()
    cfg_path = os.path.abspath(args.config)
    cfg = load_config(cfg_path)
    cfg_dir = os.path.dirname(cfg_path)

    out_path = (
        os.path.abspath(args.out)
        if args.out
        else os.path.normpath(os.path.join(cfg_dir, cfg.get("outputPath", "../public/models/windfox.glb")))
    )

    if args.validate_only:
        validate_scene_contract(cfg, strict=args.strict)
        return

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    cleanup_scene(cfg)

    if not args.keep_animations and cfg.get("animations", {}).get("clearExistingDriversAndActions", True):
        clear_all_drivers_and_actions(cfg)

    neutralize_missing_textures(cfg)
    apply_modifiers(cfg)

    if not args.skip_cutout:
        cut_cockpit_windows_and_add_liner(cfg)

    if not args.skip_pivots:
        separate_tail_rotor_and_set_pivots(cfg)

    rebuild_solid_materials(cfg)

    if not args.skip_bake:
        bake_procedural_materials(cfg)

    if not args.keep_animations:
        bake_nla_animations(cfg, strict=args.strict)

    validate_scene_contract(cfg, strict=args.strict)

    bpy.context.scene.frame_set(0)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_nla_strips_merged_animation_name="",
        export_materials="EXPORT",
        export_image_format="AUTO",
    )
    print(f"[done] Exported {out_path}")


if __name__ == "__main__":
    main()
