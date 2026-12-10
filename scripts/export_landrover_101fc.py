import os
import bpy
import bmesh
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_PATH = os.path.normpath(os.path.join(SCRIPT_DIR, "..", "public", "models", "landrover_101fc.glb"))

# Micro-interior, hidden engine, and sub-centimeter rivet meshes not needed for an enemy vehicle
DROP_OBJECTS = {
    "Body_And_Cab_Coachwork_Rivets_Camo",
    "Bulkhead_Shunt_Box_PRC1888_Face",
    "Cab_24V_FFR_Dual_Ammeter_Panel",
    "Cab_Gauge_Cover_Glass",
    "Cab_Instrument_Cluster_Dials",
    "Cab_SteeringWheel_Horn_Button",
    "Cab_SteeringWheel_SpiralWrapRim",
    "Cab_SteeringWheel_Spokes_And_Hub",
    "Clansman_Radio_Faceplate_1",
    "Clansman_Radio_Faceplate_2",
    "Doghouse_Instruction_And_MOD_Plaques",
    "Engine_Rover_35L_V8_Alloy_TopEnd",
    "Interior_24V_Ceiling_And_Dome_Lamps",
    "Interior_Brass_Keys_And_Loom",
    "Interior_Controls_Heater_And_MeshCage",
    "Interior_Cream_Headliner_Panels",
    "Interior_Doghouse_Quilted_Blankets",
    "Interior_Fluid_Reservoirs_And_WasherBottle",
    "Interior_Marine_Plywood_Floor_And_Bench",
    "Interior_Russet_Leather_Gaiter",
    "Interior_Switch_And_Transfer_RedAccents",
    "Stencil_InnerCabDoor_Dimensions",
}

# Heavy high-poly meshes to decimate for real-time browser performance
DECIMATE_RATIOS = {
    "Wheel_FL_Tyre_900x16": 0.14,
    "Wheel_FR_Tyre_900x16": 0.14,
    "Wheel_RL_Tyre_900x16": 0.14,
    "Wheel_RR_Tyre_900x16": 0.14,
    "Roof_Spare_Tyre_900x16": 0.14,
    "Wheel_FL_Wheel_Step_Ring": 0.22,
    "Wheel_FR_Wheel_Step_Ring": 0.22,
    "Brow_LED_Spotlight_Reflectors": 0.25,
}

WHEEL_GROUPS = {
    "Wheel_FL": [
        "Wheel_FL_Salisbury_Hub_And_Nuts",
        "Wheel_FL_Steel_Rim",
        "Wheel_FL_Tyre_900x16",
        "Wheel_FL_Wheel_Step_Ring",
    ],
    "Wheel_FR": [
        "Wheel_FR_Salisbury_Hub_And_Nuts",
        "Wheel_FR_Steel_Rim",
        "Wheel_FR_Tyre_900x16",
        "Wheel_FR_Wheel_Step_Ring",
    ],
    "Wheel_RL": [
        "Wheel_RL_Salisbury_Hub_And_Nuts",
        "Wheel_RL_Steel_Rim",
        "Wheel_RL_Tyre_900x16",
    ],
    "Wheel_RR": [
        "Wheel_RR_Salisbury_Hub_And_Nuts",
        "Wheel_RR_Steel_Rim",
        "Wheel_RR_Tyre_900x16",
    ],
}

DECAL_OBJECTS = {
    "Badge_Land_Rover_Oval",
    "Badge_Rear_Land_Rover_Oval",
    "Decal_Bridge_Disc_2_6",
    "Decal_Desert_Rats_Jerboa",
    "Decal_Union_Jack",
    "Plate_Front_PYD443P",
    "Plate_Rear_24V_Socket",
    "Plate_Rear_PYD443P",
    "Stencil_OpGranby_Palm_CabDoor",
    "Stencil_RearDoor_MastLock",
}

# Clean glTF-compatible PBR replacements for procedural & non-Principled materials
SOLID_MAT_SPECS = {
    "MAT_101FC_Chassis_MattBlack": {"color": (0.016, 0.017, 0.018, 1.0), "metallic": 0.15, "roughness": 0.72},
    "MAT_101FC_EPDM_Seal_Rubber": {"color": (0.020, 0.020, 0.021, 1.0), "metallic": 0.0, "roughness": 0.84},
    "MAT_101FC_Galvanized_Step": {"color": (0.34, 0.36, 0.37, 1.0), "metallic": 0.68, "roughness": 0.46},
    "MAT_101FC_Interior_BronzeGreen": {"color": (0.027, 0.043, 0.021, 1.0), "metallic": 0.05, "roughness": 0.48},
    "MAT_101FC_Interior_EauDeNil": {"color": (0.22, 0.34, 0.27, 1.0), "metallic": 0.0, "roughness": 0.65},
    "MAT_101FC_NATO_DarkOlive": {"color": (0.021, 0.035, 0.016, 1.0), "metallic": 0.05, "roughness": 0.82},
    "MAT_101FC_Rim_NATO_Olive": {"color": (0.026, 0.042, 0.020, 1.0), "metallic": 0.10, "roughness": 0.58},
    "MAT_101FC_Water_Jerrycan_Black": {"color": (0.018, 0.019, 0.021, 1.0), "metallic": 0.0, "roughness": 0.55},
    "MAT_101FC_Tyre_Rubber": {"color": (0.026, 0.025, 0.024, 1.0), "metallic": 0.0, "roughness": 0.86},
    "MAT_101FC_Vinyl_Seats_PBR": {"color": (0.045, 0.045, 0.048, 1.0), "metallic": 0.0, "roughness": 0.55},
    "MAT_101FC_Khaki_Canvas_PBR": {"color": (0.26, 0.23, 0.15, 1.0), "metallic": 0.0, "roughness": 0.88},
    "MAT_101FC_Ash_Tool_Shaft_PBR": {"color": (0.38, 0.28, 0.17, 1.0), "metallic": 0.0, "roughness": 0.65},
    "MAT_101FC_Chrome_Mirror": {"color": (0.90, 0.92, 0.94, 1.0), "metallic": 0.96, "roughness": 0.06},
    "MAT_101FC_Lucas_SilverDish": {"color": (0.94, 0.95, 0.96, 1.0), "metallic": 0.72, "roughness": 0.16},
    "MAT_101FC_Halogen_Bulb": {"color": (1.0, 0.94, 0.80, 1.0), "metallic": 0.1, "roughness": 0.15, "emission": (1.0, 0.92, 0.75), "emission_strength": 1.2},
    "MAT_101FC_Winch_Hook_Red": {"color": (0.58, 0.026, 0.018, 1.0), "metallic": 0.1, "roughness": 0.45},
    "MAT_101FC_Clear_Windscreen": {"color": (0.14, 0.19, 0.20, 1.0), "metallic": 0.15, "roughness": 0.08, "alpha": 0.35},
    "MAT_101FC_Radio_TintedGlass": {"color": (0.04, 0.06, 0.07, 1.0), "metallic": 0.15, "roughness": 0.08, "alpha": 0.65},
    "MAT_101FC_Clear_LED_Lens": {"color": (0.85, 0.92, 0.98, 1.0), "metallic": 0.1, "roughness": 0.12, "alpha": 0.55},
    "MAT_101FC_Lucas_FlutedLens": {"color": (0.95, 0.96, 0.94, 1.0), "metallic": 0.1, "roughness": 0.18, "alpha": 0.45},
    "MAT_101FC_Lucas_Sidelight": {"color": (0.93, 0.94, 0.90, 1.0), "metallic": 0.05, "roughness": 0.22, "alpha": 0.65},
    "MAT_101FC_Indicator_Amber_L": {"color": (0.92, 0.32, 0.02, 1.0), "metallic": 0.05, "roughness": 0.22, "alpha": 0.85},
    "MAT_101FC_Indicator_Amber_R": {"color": (0.92, 0.32, 0.02, 1.0), "metallic": 0.05, "roughness": 0.22, "alpha": 0.85},
    "MAT_101FC_Tail_Red": {"color": (0.76, 0.02, 0.016, 1.0), "metallic": 0.05, "roughness": 0.22, "emission": (0.65, 0.02, 0.01), "emission_strength": 0.5},
}

DECAL_ALPHA_MATS = {
    "MAT_Badge_Bridge_2_6",
    "MAT_Badge_DesertRats",
    "MAT_Badge_LandRover",
    "MAT_Badge_UnionJack",
    "MAT_Plate_PYD443P",
    "MAT_Plate_24V_Yellow",
    "MAT_Stencil_GranbyPalm",
    "MAT_Stencil_MastLock",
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


def unparent_and_prune():
    # Detach all meshes from armature while keeping world transforms
    for obj in list(bpy.data.objects):
        if obj.type == "MESH" and obj.parent:
            mat_world = obj.matrix_world.copy()
            obj.parent = None
            obj.matrix_world = mat_world

    # Remove non-meshes (rig, lights, cameras, empties) and dropped interior/rivet meshes
    for obj in list(bpy.data.objects):
        if obj.type != "MESH" or obj.name in DROP_OBJECTS:
            delete_object(obj)

    print(f"[prune] Remaining mesh objects: {len(bpy.data.objects)}")


def apply_modifiers_and_decimate():
    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            continue
        if obj.data.users > 1:
            obj.data = obj.data.copy()
        set_active(obj)
        for mod in list(obj.modifiers):
            try:
                bpy.ops.object.modifier_apply(modifier=mod.name)
            except Exception as exc:
                print(f"[warn] modifier_apply failed on {obj.name}.{mod.name}: {exc}")

        if obj.name in DECIMATE_RATIOS:
            before = len(obj.data.polygons)
            dec = obj.modifiers.new("Decimate_Game", "DECIMATE")
            dec.decimate_type = "COLLAPSE"
            dec.ratio = DECIMATE_RATIOS[obj.name]
            bpy.ops.object.modifier_apply(modifier=dec.name)
            after = len(obj.data.polygons)
            print(f"[decimate] {obj.name}: {before} -> {after} polys")


def join_objects(objs, target_name):
    valid = [o for o in objs if o and o.name in bpy.data.objects]
    if not valid:
        return None
    deselect_all()
    for o in valid:
        o.select_set(True)
    bpy.context.view_layer.objects.active = valid[0]
    if len(valid) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = target_name
    return joined


def bake_gulfwar_camo():
    camo_mat = bpy.data.materials.get("MAT_101FC_GulfWar_Camo")
    if not camo_mat:
        print("[warn] MAT_101FC_GulfWar_Camo not found; skipping bake")
        return

    # Find all meshes using MAT_101FC_GulfWar_Camo
    camo_objs = [
        o for o in bpy.data.objects
        if o.type == "MESH" and camo_mat.name in [m.name for m in o.data.materials if m]
    ]
    if not camo_objs:
        return

    joined = join_objects(camo_objs, "LandRover_101FC_Camo_Temp")
    # Apply transforms so world space matches local space
    set_active(joined)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Separate by material so only MAT_101FC_GulfWar_Camo faces are baked into the 1024x1024 atlas
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.separate(type="MATERIAL")
    bpy.ops.object.mode_set(mode="OBJECT")

    camo_only = None
    for o in bpy.context.selected_objects:
        mats = [m.name for m in o.data.materials if m]
        if mats == [camo_mat.name]:
            camo_only = o
            o.name = "LandRover_101FC_Camo_Shell"
        else:
            o.name = "LandRover_101FC_Camo_InteriorFaces"

    if not camo_only:
        print("[warn] Could not isolate MAT_101FC_GulfWar_Camo mesh")
        return

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 4
    scene.cycles.use_denoising = False

    set_active(camo_only)
    uv = camo_only.data.uv_layers.new(name="BakeUV")
    camo_only.data.uv_layers.active = uv
    uv.active_render = True

    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.015)
    bpy.ops.object.mode_set(mode="OBJECT")

    nt = camo_mat.node_tree
    out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)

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

    res = 1024
    print(f"[bake] Baking MAT_101FC_GulfWar_Camo ({res}x{res})...")
    img = bpy.data.images.new("Baked_101FC_GulfWar_Camo", width=res, height=res, alpha=False)
    tex_node = nt.nodes.new("ShaderNodeTexImage")
    tex_node.image = img
    for n in nt.nodes:
        n.select = False
    tex_node.select = True
    nt.nodes.active = tex_node

    bpy.ops.object.bake(type="EMIT", margin=4, use_clear=True)
    img.pack()

    # Keep BakeUV as sole UV layer on camo_only
    for old_uv in list(camo_only.data.uv_layers):
        if old_uv.name != "BakeUV":
            camo_only.data.uv_layers.remove(old_uv)

    # Rebuild clean glTF PBR material using baked camo texture
    nt.nodes.clear()
    new_out = nt.nodes.new("ShaderNodeOutputMaterial")
    new_bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    new_bsdf.inputs["Metallic"].default_value = 0.05
    new_bsdf.inputs["Roughness"].default_value = 0.82
    new_tex = nt.nodes.new("ShaderNodeTexImage")
    new_tex.image = img
    nt.links.new(new_tex.outputs["Color"], new_bsdf.inputs["Base Color"])
    nt.links.new(new_bsdf.outputs["BSDF"], new_out.inputs["Surface"])


def rebuild_materials():
    # Solid / glass / lens PBR materials
    for mat_name, spec in SOLID_MAT_SPECS.items():
        mat = bpy.data.materials.get(mat_name)
        if not mat:
            continue
        mat.use_nodes = True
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

    # Exterior decals/plates/stencils: convert MIX_SHADER+BSDF_TRANSPARENT to Principled Alpha
    for mat_name in DECAL_ALPHA_MATS:
        mat = bpy.data.materials.get(mat_name)
        if not mat or not mat.node_tree:
            continue
        nt = mat.node_tree
        tex = next((n for n in nt.nodes if n.type == "TEX_IMAGE" and n.image), None)
        if not tex:
            continue
        img = tex.image
        bsdf_old = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        metallic = bsdf_old.inputs["Metallic"].default_value if bsdf_old else 0.0
        roughness = bsdf_old.inputs["Roughness"].default_value if bsdf_old else 0.6

        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness

        new_tex = nt.nodes.new("ShaderNodeTexImage")
        new_tex.image = img
        nt.links.new(new_tex.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(new_tex.outputs["Alpha"], bsdf.inputs["Alpha"])
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
        if hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"


def assemble_hierarchy():
    # 1. Join each wheel into a single object with its origin at the wheel hub center
    wheel_obj_names = set()
    for wheel_name, parts in WHEEL_GROUPS.items():
        part_objs = [bpy.data.objects.get(p) for p in parts if bpy.data.objects.get(p)]
        if not part_objs:
            continue
        w_obj = join_objects(part_objs, wheel_name)
        set_active(w_obj)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

        # Compute bounding-box center for accurate spin/steer pivot
        pts = [Vector(c) for c in w_obj.bound_box]
        center = sum(pts, Vector()) / 8.0
        for v in w_obj.data.vertices:
            v.co -= center
        w_obj.data.update()
        w_obj.location = center

        # Light decimate on joined wheel while preserving material seams
        dec = w_obj.modifiers.new("Decimate_Wheel", "DECIMATE")
        dec.decimate_type = "COLLAPSE"
        dec.ratio = 0.45
        dec.delimit = {"MATERIAL"}
        bpy.ops.object.modifier_apply(modifier=dec.name)

        wheel_obj_names.add(w_obj.name)
        print(f"[wheel] {wheel_name}: pivot={tuple(round(c, 3) for c in center)}, polys={len(w_obj.data.polygons)}")

    # 2. Join exterior decals into LandRover_101FC_Decals (preserving their UV maps)
    decal_objs = [bpy.data.objects.get(n) for n in DECAL_OBJECTS if bpy.data.objects.get(n)]
    decal_group = join_objects(decal_objs, "LandRover_101FC_Decals")
    if decal_group:
        set_active(decal_group)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # 3. Join remaining non-wheel, non-decal, non-camo-shell body/chassis/glass meshes
    reserved = wheel_obj_names | {"LandRover_101FC_Decals", "LandRover_101FC_Camo_Shell"}
    body_parts = [o for o in bpy.data.objects if o.type == "MESH" and o.name not in reserved]
    body_obj = join_objects(body_parts, "LandRover_101FC_Chassis_And_Trim")
    if body_obj:
        set_active(body_obj)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        dec = body_obj.modifiers.new("Decimate_Trim", "DECIMATE")
        dec.decimate_type = "COLLAPSE"
        dec.ratio = 0.35
        dec.delimit = {"MATERIAL"}
        bpy.ops.object.modifier_apply(modifier=dec.name)

    # Purge unused orphan data blocks (materials/images from dropped interior meshes)
    bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)


def report_stats():
    total_polys = 0
    total_tris = 0
    for o in bpy.data.objects:
        if o.type == "MESH":
            p = len(o.data.polygons)
            t = sum(max(1, len(poly.vertices) - 2) for poly in o.data.polygons)
            total_polys += p
            total_tris += t
            print(f"[mesh] {o.name}: {p} polys ({t} tris), mats={len(o.data.materials)}")
    print(f"[stats] Total: {total_polys} polys, {total_tris} tris, {len(bpy.data.materials)} materials, {len(bpy.data.images)} images")


def main():
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    unparent_and_prune()
    apply_modifiers_and_decimate()
    bake_gulfwar_camo()
    rebuild_materials()
    assemble_hierarchy()
    report_stats()

    bpy.ops.export_scene.gltf(
        filepath=OUT_PATH,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_animations=False,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_draco_mesh_compression_enable=False,
    )
    size_kb = os.path.getsize(OUT_PATH) / 1024.0
    print(f"[done] Exported {OUT_PATH} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
