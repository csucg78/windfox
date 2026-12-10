import os
import sys
import bpy
import bmesh
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_PATH = os.path.normpath(os.path.join(SCRIPT_DIR, "..", "public", "models", "windfox.glb"))

BAKE_MAT_SIZES = {
    "MAT_Airwolf_Hull_TwoTone": 1024,
    "MAT_Airwolf_Sponson_TwoTone": 512,
    "MAT_Airwolf_Cheek_Intake": 512,
    "MAT_Airwolf_Endplate_TwoTone": 512,
    "MAT_Airwolf_ExhaustBeak_TwoTone": 512,
    "MAT_Airwolf_WeaponCap_TwoTone": 512,
    "MAT_Airwolf_Main_Rotor_Blades": 512,
    "MAT_Airwolf_Tail_Rotor": 256,
    "MAT_Airwolf_Exhaust_Inconel": 512,
    "MAT_Airwolf_Cannon_Steel": 512,
}

PRIMARY_SUBSURF_L2 = {
    "Airwolf_Fuselage_Hull",
    "Airwolf_Sponsons",
    "Airwolf_Cheek_Jet_Intakes",
    "Airwolf_Aft_Turboshaft_Cowling",
    "Airwolf_Forward_Mast_and_Base_Cowling",
    "Airwolf_Rear_Turbojet_Exhaust_Beaks",
    "Airwolf_Horizontal_Stabilizer",
    "Airwolf_Vertical_Fin",
    "Airwolf_Ventral_Fin",
}

SOLID_MAT_SPECS = {
    "MAT_Airwolf_Phantom_Gray_Skin": {"color": (0.03, 0.039, 0.046, 1.0), "metallic": 0.45, "roughness": 0.24},
    "MAT_Airwolf_Dorsal_Cowling_Skin": {"color": (0.03, 0.039, 0.046, 1.0), "metallic": 0.45, "roughness": 0.24},
    "MAT_Airwolf_Pearl_White_Skin": {"color": (0.81, 0.82, 0.835, 1.0), "metallic": 0.35, "roughness": 0.24},
    "MAT_Airwolf_FuelCap_Crimson": {"color": (0.58, 0.032, 0.035, 1.0), "metallic": 0.42, "roughness": 0.22},
    "MAT_Airwolf_Gear_Strut_Alloy": {"color": (0.64, 0.66, 0.69, 1.0), "metallic": 0.90, "roughness": 0.28},
    "MAT_Airwolf_Rotor_Hub_Alloy": {"color": (0.50, 0.52, 0.55, 1.0), "metallic": 0.84, "roughness": 0.28},
    "MAT_Airwolf_ADF_Pod": {"color": (0.14, 0.15, 0.17, 1.0), "metallic": 0.82, "roughness": 0.28},
    "MAT_Airwolf_Tire_Rubber": {"color": (0.024, 0.025, 0.028, 1.0), "metallic": 0.0, "roughness": 0.76},
    "MAT_Airwolf_Canopy_Glass": {"color": (0.04, 0.07, 0.09, 1.0), "metallic": 0.20, "roughness": 0.08, "alpha": 0.55},
    "MAT_Airwolf_Instrument_Glass": {"color": (0.04, 0.07, 0.09, 1.0), "metallic": 0.20, "roughness": 0.08, "alpha": 0.55},
    "MAT_Airwolf_Cockpit_Interior": {"color": (0.075, 0.082, 0.095, 1.0), "metallic": 0.10, "roughness": 0.65},
    "MAT_Airwolf_EPDM_Rubber_Gasket": {"color": (0.018, 0.020, 0.024, 1.0), "metallic": 0.05, "roughness": 0.72},
    "MAT_Airwolf_NavLight_Red": {"color": (0.85, 0.04, 0.04, 1.0), "metallic": 0.05, "roughness": 0.12, "emission": (1.0, 0.08, 0.06), "emission_strength": 2.4},
    "MAT_Airwolf_NavLight_Green": {"color": (0.04, 0.85, 0.18, 1.0), "metallic": 0.05, "roughness": 0.12, "emission": (0.08, 1.0, 0.25), "emission_strength": 2.4},
}


def deselect_all():
    bpy.ops.object.select_all(action="DESELECT")


def set_active(obj):
    deselect_all()
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def delete_object(obj):
    if obj and obj.name in bpy.data.objects:
        bpy.data.objects.remove(obj, do_unlink=True)


def cleanup_scene():
    studio_col = bpy.data.collections.get("04_Airwolf_Studio_Lighting")
    if studio_col:
        for obj in list(studio_col.objects):
            delete_object(obj)
        bpy.data.collections.remove(studio_col)

    empty_plated = bpy.data.objects.get("Airwolf_Plated_Aft_Windows")
    if empty_plated:
        delete_object(empty_plated)


def clear_all_drivers_and_actions():
    for obj in bpy.data.objects:
        if obj.animation_data:
            for fc in list(obj.animation_data.drivers):
                obj.animation_data.drivers.remove(fc)
            for tr in list(obj.animation_data.nla_tracks):
                obj.animation_data.nla_tracks.remove(tr)
            obj.animation_data.action = None

    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)

    ctrl = bpy.data.objects.get("Airwolf_State_Control")
    if ctrl:
        delete_object(ctrl)


def neutralize_missing_textures():
    for mat in bpy.data.materials:
        if not mat.node_tree:
            continue
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)

        for node in list(nt.nodes):
            if node.type != "TEX_IMAGE" or not node.image:
                continue
            img_name = node.image.name

            if img_name in ("Airwolf_Skin_AlbedoAO_Detail_2K.png", "Airwolf_FuelCap_Detail_1K.png"):
                rgb = nt.nodes.new("ShaderNodeRGB")
                rgb.outputs[0].default_value = (1.0, 1.0, 1.0, 1.0)
                for link in list(nt.links):
                    if link.from_node == node:
                        to_sock = link.to_socket
                        nt.links.remove(link)
                        nt.links.new(rgb.outputs[0], to_sock)

            elif img_name in ("Airwolf_Skin_Weathered_Roughness_2K.png", "Airwolf_Brushed_Alloy_Roughness_1K.png"):
                val = nt.nodes.new("ShaderNodeValue")
                val.outputs[0].default_value = 0.22 if "Skin" in img_name else 0.28
                for link in list(nt.links):
                    if link.from_node == node:
                        to_sock = link.to_socket
                        nt.links.remove(link)
                        nt.links.new(val.outputs[0], to_sock)

        if bsdf:
            if bsdf.inputs["Normal"].is_linked:
                for link in list(bsdf.inputs["Normal"].links):
                    nt.links.remove(link)
            if mat.name == "MAT_Airwolf_Hull_TwoTone" and bsdf.inputs["Alpha"].is_linked:
                for link in list(bsdf.inputs["Alpha"].links):
                    nt.links.remove(link)


def apply_modifiers():
    for obj in list(bpy.data.objects):
        if obj.type != "MESH" or not obj.modifiers:
            continue
        set_active(obj)
        if obj.data.users > 1:
            obj.data = obj.data.copy()
        for mod in list(obj.modifiers):
            if mod.type == "SUBSURF":
                mod.levels = 2 if obj.name in PRIMARY_SUBSURF_L2 else 1
                mod.render_levels = mod.levels
            try:
                bpy.ops.object.modifier_apply(modifier=mod.name)
            except Exception as exc:
                print(f"[warn] modifier_apply failed on {obj.name}.{mod.name}: {exc}")


def cut_cockpit_windows_and_add_liner():
    hull = bpy.data.objects.get("Airwolf_Fuselage_Hull")
    glaze = bpy.data.objects.get("Airwolf_Canopy_Glazing")
    inst_glaze = bpy.data.objects.get("Airwolf_Instrument_Glazing")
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
    sol.thickness = 0.24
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

    # Create inward-facing dark interior cockpit shell liner (Y <= -2.3)
    liner = hull.copy()
    liner.data = hull.data.copy()
    liner.name = "Airwolf_Cockpit_Shell_Liner"
    for col in hull.users_collection:
        col.objects.link(liner)

    bm_l = bmesh.new()
    bm_l.from_mesh(liner.data)
    keep_del = [f for f in bm_l.faces if f.calc_center_median().y > -2.3]
    bmesh.ops.delete(bm_l, geom=keep_del, context="FACES")
    bm_l.normal_update()
    for v in bm_l.verts:
        v.co -= v.normal * 0.018
    bmesh.ops.reverse_faces(bm_l, faces=bm_l.faces)
    bm_l.to_mesh(liner.data)
    bm_l.free()

    liner.data.materials.clear()
    interior_mat = bpy.data.materials.get("MAT_Airwolf_Cockpit_Interior")
    if interior_mat:
        liner.data.materials.append(interior_mat)
    print(f"[liner] Created Airwolf_Cockpit_Shell_Liner with {len(liner.data.polygons)} faces")


def separate_tail_rotor_and_set_pivots():
    tr_skid = bpy.data.objects.get("Airwolf_Tail_Rotor_and_Skid")
    if tr_skid:
        tail_rotor = tr_skid.copy()
        tail_rotor.data = tr_skid.data.copy()
        tail_rotor.name = "Airwolf_Tail_Rotor_Blades"
        for col in tr_skid.users_collection:
            col.objects.link(tail_rotor)

        # Keep verts with world x > 0.03 in tail_rotor
        bm_rot = bmesh.new()
        bm_rot.from_mesh(tail_rotor.data)
        del_rot = [v for v in bm_rot.verts if (tail_rotor.matrix_world @ v.co).x <= 0.03]
        bmesh.ops.delete(bm_rot, geom=del_rot, context="VERTS")
        bm_rot.to_mesh(tail_rotor.data)
        bm_rot.free()

        # Keep verts with world x <= 0.03 in tail_skid
        tr_skid.name = "Airwolf_Tail_Skid"
        bm_skid = bmesh.new()
        bm_skid.from_mesh(tr_skid.data)
        del_skid = [v for v in bm_skid.verts if (tr_skid.matrix_world @ v.co).x > 0.03]
        bmesh.ops.delete(bm_skid, geom=del_skid, context="VERTS")
        bm_skid.to_mesh(tr_skid.data)
        bm_skid.free()

        # Set tail rotor pivot to hub center
        tr_origin = Vector((0.24, 6.18, 2.22))
        for v in tail_rotor.data.vertices:
            v.co -= tr_origin
        tail_rotor.data.update()
        tail_rotor.location = tr_origin

    main_blades = bpy.data.objects.get("Airwolf_Main_Rotor_Blades")
    if main_blades:
        mr_origin = Vector((0.0, -2.18, 3.444))
        for v in main_blades.data.vertices:
            v.co -= mr_origin
        main_blades.data.update()
        main_blades.location = mr_origin


def rebuild_solid_materials():
    for mat_name, spec in SOLID_MAT_SPECS.items():
        mat = bpy.data.materials.get(mat_name)
        if not mat:
            continue
        nt = mat.node_tree
        nt.nodes.clear()

        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.inputs["Base Color"].default_value = spec["color"]
        bsdf.inputs["Metallic"].default_value = spec["metallic"]
        bsdf.inputs["Roughness"].default_value = spec["roughness"]
        if "alpha" in spec:
            bsdf.inputs["Alpha"].default_value = spec["alpha"]
            if hasattr(mat, "blend_method"):
                mat.blend_method = "BLEND"
        if "emission" in spec:
            bsdf.inputs["Emission Color"].default_value = (*spec["emission"], 1.0)
            bsdf.inputs["Emission Strength"].default_value = spec["emission_strength"]

        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])


def ensure_unique_bake_materials():
    # Give each mesh using a BAKE_MAT_SIZES material its own material instance so UVs don't collide.
    mesh_targets = []
    seen_mats = set()
    for obj in bpy.data.objects:
        if obj.type != "MESH" or not obj.data.materials:
            continue
        for idx, mat in enumerate(obj.data.materials):
            if not mat:
                continue
            base_name = mat.name
            if base_name in BAKE_MAT_SIZES:
                if base_name in seen_mats:
                    mat_copy = mat.copy()
                    mat_copy.name = f"{base_name}_{obj.name}"
                    obj.data.materials[idx] = mat_copy
                    mesh_targets.append((obj, idx, mat_copy, base_name))
                else:
                    seen_mats.add(base_name)
                    mesh_targets.append((obj, idx, mat, base_name))
    return mesh_targets


def bake_procedural_materials():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 1
    scene.cycles.use_denoising = False

    targets = ensure_unique_bake_materials()

    for obj, mat_idx, mat, base_name in targets:
        res = BAKE_MAT_SIZES[base_name]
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

        # Wire Base Color source into Emission shader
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

        # Only keep target material active on object for bake
        obj.active_material_index = mat_idx
        bpy.ops.object.bake(type="EMIT", margin=4, use_clear=True)
        img.pack()

        # Remove old UV layers so BakeUV is the sole UV map
        for old_uv in list(obj.data.uv_layers):
            if old_uv.name != "BakeUV":
                obj.data.uv_layers.remove(old_uv)

        # Rebuild clean PBR material for glTF
        if base_name in ("MAT_Airwolf_Exhaust_Inconel", "MAT_Airwolf_Cannon_Steel"):
            metallic, roughness = 0.88, 0.28
        elif base_name in ("MAT_Airwolf_Main_Rotor_Blades", "MAT_Airwolf_Tail_Rotor"):
            metallic, roughness = 0.25, 0.32
        else:
            metallic, roughness = 0.45, 0.24

        nt.nodes.clear()
        new_out = nt.nodes.new("ShaderNodeOutputMaterial")
        new_bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        new_bsdf.inputs["Metallic"].default_value = metallic
        new_bsdf.inputs["Roughness"].default_value = roughness

        new_tex = nt.nodes.new("ShaderNodeTexImage")
        new_tex.image = img
        nt.links.new(new_tex.outputs["Color"], new_bsdf.inputs["Base Color"])
        nt.links.new(new_bsdf.outputs["BSDF"], new_out.inputs["Surface"])


def add_nla_anim(obj_name, track_name, keyframes):
    obj = bpy.data.objects.get(obj_name)
    if not obj:
        raise RuntimeError(f"Missing animated object: {obj_name}")

    if not obj.animation_data:
        obj.animation_data_create()

    act = bpy.data.actions.new(name=f"{obj_name}_{track_name}")
    obj.animation_data.action = act

    for frame, props in keyframes:
        if "loc" in props:
            obj.location = Vector(props["loc"])
            obj.keyframe_insert(data_path="location", frame=frame)
        if "rot" in props:
            obj.rotation_euler = props["rot"]
            obj.keyframe_insert(data_path="rotation_euler", frame=frame)
        if "scale" in props:
            obj.scale = Vector(props["scale"])
            obj.keyframe_insert(data_path="scale", frame=frame)

    track = obj.animation_data.nla_tracks.new()
    track.name = track_name
    strip = track.strips.new(track_name, 0, act)
    strip.action_frame_start = 0
    strip.action_frame_end = 30
    obj.animation_data.action = None


def bake_nla_animations():
    bpy.context.scene.render.fps = 30

    # GearDeploy: frame 0 = retracted, frame 30 = extended
    add_nla_anim("Airwolf_Main_Gear_Strut_Port", "GearDeploy", [
        (0, {"loc": (1.44, -1.18, 0.67), "rot": (0.0, 1.58, 0.0)}),
        (30, {"loc": (1.44, -0.46, 0.65), "rot": (0.0, 0.0, 0.0)}),
    ])
    add_nla_anim("Airwolf_Main_Gear_Strut_Stbd", "GearDeploy", [
        (0, {"loc": (-1.44, -1.18, 0.67), "rot": (0.0, -1.58, 0.0)}),
        (30, {"loc": (-1.44, -0.46, 0.65), "rot": (0.0, 0.0, 0.0)}),
    ])
    add_nla_anim("Airwolf_Nose_Gear_Door_Port", "GearDeploy", [
        (0, {"loc": (0.145, -5.1, 0.45), "rot": (0.0, 1.56, 0.0)}),
        (30, {"loc": (0.145, -5.1, 0.39), "rot": (0.0, 0.0, 0.0)}),
    ])
    add_nla_anim("Airwolf_Nose_Gear_Door_Stbd", "GearDeploy", [
        (0, {"loc": (-0.145, -5.1, 0.45), "rot": (0.0, -1.56, 0.0)}),
        (30, {"loc": (-0.145, -5.1, 0.39), "rot": (0.0, 0.0, 0.0)}),
    ])
    add_nla_anim("Airwolf_Nose_Gear_Strut", "GearDeploy", [
        (0, {"loc": (0.0, -4.96, 0.46), "rot": (-1.72, 0.0, 0.0)}),
        (30, {"loc": (0.0, -4.96, 0.46), "rot": (0.0, 0.0, 0.0)}),
    ])

    # WeaponsDeploy: frame 0 = stowed, frame 30 = deployed
    add_nla_anim("Airwolf_Sponson_Weapon_Rig_Port", "WeaponsDeploy", [
        (0, {"loc": (1.76, -0.82, 0.72)}),
        (30, {"loc": (2.22, -0.82, 0.72)}),
    ])
    add_nla_anim("Airwolf_Sponson_Weapon_Rig_Stbd", "WeaponsDeploy", [
        (0, {"loc": (-1.76, -0.82, 0.72)}),
        (30, {"loc": (-2.22, -0.82, 0.72)}),
    ])
    add_nla_anim("Airwolf_Sponson_Cannon_Barrels_Port", "WeaponsDeploy", [
        (0, {"loc": (0.0, 0.50, -0.04)}),
        (30, {"loc": (0.0, 0.0, 0.0)}),
    ])
    add_nla_anim("Airwolf_Sponson_Cannon_Barrels_Stbd", "WeaponsDeploy", [
        (0, {"loc": (0.0, 0.50, -0.04)}),
        (30, {"loc": (0.0, 0.0, 0.0)}),
    ])
    add_nla_anim("Airwolf_Sponson_Sight_Ring_Port", "WeaponsDeploy", [
        (0, {"loc": (0.0, 0.0, -0.24), "scale": (0.001, 0.001, 0.001)}),
        (30, {"loc": (0.0, 0.0, 0.0), "scale": (1.0, 1.0, 1.0)}),
    ])
    add_nla_anim("Airwolf_Sponson_Sight_Ring_Stbd", "WeaponsDeploy", [
        (0, {"loc": (0.0, 0.0, -0.24), "scale": (0.001, 0.001, 0.001)}),
        (30, {"loc": (0.0, 0.0, 0.0), "scale": (1.0, 1.0, 1.0)}),
    ])
    add_nla_anim("Airwolf_Ventral_ADF_Pod", "WeaponsDeploy", [
        (0, {"loc": (0.0, 0.0, 0.62)}),
        (30, {"loc": (0.0, 0.0, 0.19)}),
    ])


def main():
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    cleanup_scene()
    clear_all_drivers_and_actions()
    neutralize_missing_textures()
    apply_modifiers()
    cut_cockpit_windows_and_add_liner()
    separate_tail_rotor_and_set_pivots()
    rebuild_solid_materials()
    bake_procedural_materials()
    bake_nla_animations()

    bpy.context.scene.frame_set(0)
    bpy.ops.export_scene.gltf(
        filepath=OUT_PATH,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_nla_strips_merged_animation_name="",
        export_materials="EXPORT",
        export_image_format="AUTO",
    )
    print(f"[done] Exported {OUT_PATH}")


if __name__ == "__main__":
    main()
