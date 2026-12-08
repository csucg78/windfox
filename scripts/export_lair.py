import os
import math
import bpy
import bmesh

OUT_PATH = "/Users/miles/.gemini/antigravity/scratch/windfox/public/models/airwolf_lair.glb"

KEEP_OBJECTS = {
    # Hero geology
    "Lair_Cavern_Interior_Shell",
    "Lair_Exterior_Mesa_Cliff",
    "Lair_Mesa_Chimney_Rim",
    "Lair_Cavern_Talus_Scree",
    "Lair_Chimney_Sunbeam_Volume",
    "Lair_V6_Exterior_Arch_Butte",
    # Cavern perimeter wall rocks & arch boulders
    "Lair_V2_Photoscanned_WallRock_01",
    "Lair_V2_Photoscanned_WallRock_02",
    "Lair_V2_Photoscanned_WallRock_03",
    "Lair_V2_Photoscanned_WallRock_04",
    "Lair_V2_Photoscanned_WallRock_05",
    "Lair_V2_Photoscanned_WallRock_06",
    "Lair_V2_Photoscanned_WallRock_07",
    "Lair_V2_Photoscanned_WallRock_08",
    "Lair_V2_Photoscanned_WallRock_09",
    "Lair_V2_Photoscanned_WallRock_10",
    "Lair_V2_Photoscanned_WallRock_11",
    "Lair_V8_Arch_BaseBoulder_L",
    "Lair_V8_Arch_BaseBoulder_R",
    # Cavern staging props
    "Lair_V2_Flood_Tripod_01_HeroRight",
    "Lair_V2_Flood_Tripod_02_FrontLeft",
    "Lair_V2_Flood_Tripod_03_RearRight",
    "Lair_V2_Flood_Tripod_04_RearLeft",
    "Lair_V2_Flood_Floor_01_LeftEdge",
    "Lair_V2_Flood_Floor_02_RightEdge",
    "Lair_Avionics_Workbench",
    "Lair_Bench_Oscilloscope_Screen",
    "Lair_Fuel_Drum_01",
    "Lair_Fuel_Hand_Pump",
    "Lair_V2_Jerrycan_01",
    "Lair_V2_Jerrycan_02",
    "Lair_V2_Aviation_Maintenance_Stand",
    "Lair_Wooden_Pallets",
    "Lair_Military_Crate_01",
    "Lair_Military_Crate_02",
    "Lair_Military_Crate_03",
    "Lair_Military_Crate_04",
    "Lair_Military_Crate_05",
    "Lair_V2_Tool_Cart",
    "Lair_V2_Portable_Welding_Cart",
    "Lair_V2_Military_Compressor",
    "Lair_V2_Ammo_Box_01",
    "Lair_V2_Ammo_Box_02",
    "Lair_V2_Ammo_Box_03",
    "Lair_V2_Ammo_Box_04",
    "Lair_V2_Ammo_Box_05",
    "Lair_V6_Aviation_Wheel_Chocks",
}

GEOLOGY_UV_TARGETS = {
    "Lair_Cavern_Interior_Shell",
    "Lair_Exterior_Mesa_Cliff",
    "Lair_Mesa_Chimney_Rim",
    "Lair_Cavern_Talus_Scree",
    "Lair_V6_Exterior_Arch_Butte",
    "Lair_Cavern_Floor_Disc",
}


def set_active(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def prune_unwanted_objects():
    for obj in list(bpy.data.objects):
        if obj.name not in KEEP_OBJECTS or obj.type != "MESH":
            bpy.data.objects.remove(obj, do_unlink=True)

    # Clear linked helicopter / studio collections & libraries
    for col in list(bpy.data.collections):
        if len(col.objects) == 0 and len(col.children) == 0:
            bpy.data.collections.remove(col)

    print(f"[prune] Remaining mesh objects: {len(bpy.data.objects)}")


def create_cavern_floor_disc():
    # Flat 48-segment disc (radius = 58m at Z = -0.32) with MAT_Lair_Desert_Floor
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, radius=58.0, segments=48)
    for v in bm.verts:
        v.co.z = -0.32
    mesh = bpy.data.meshes.new("Lair_Cavern_Floor_Disc_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    floor_obj = bpy.data.objects.new("Lair_Cavern_Floor_Disc", mesh)
    bpy.context.scene.collection.objects.link(floor_obj)

    floor_mat = bpy.data.materials.get("MAT_Lair_Desert_Floor")
    if floor_mat:
        floor_obj.data.materials.append(floor_mat)
    return floor_obj


def decimate_heavy_meshes():
    # Group objects by shared mesh so instanced props/boulders stay instanced on one decimated mesh
    mesh_groups = {}
    for obj in bpy.data.objects:
        if obj.type != "MESH" or not obj.data:
            continue
        mesh_groups.setdefault(obj.data, []).append(obj)

    for mesh, users in list(mesh_groups.items()):
        vert_count = len(mesh.vertices)
        # Keep hero cavern shell (6.6k) & exterior cliff (2.5k) at full sculpted fidelity
        if vert_count <= 8500:
            continue

        sample_name = users[0].name
        target_verts = 960 if "WallRock" in sample_name or "Boulder" in sample_name else 1200
        ratio = min(1.0, target_verts / float(vert_count))

        single_mesh = mesh.copy()
        tmp_obj = bpy.data.objects.new("_decimate_tmp", single_mesh)
        bpy.context.scene.collection.objects.link(tmp_obj)
        set_active(tmp_obj)

        dec = tmp_obj.modifiers.new("DecimateExport", "DECIMATE")
        dec.ratio = ratio
        dec.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=dec.name)

        for u in users:
            u.data = single_mesh

        bpy.data.objects.remove(tmp_obj, do_unlink=True)
        if mesh.users == 0:
            bpy.data.meshes.remove(mesh)
        print(f"[decimate] {sample_name} ({len(users)}x): {vert_count} -> {len(single_mesh.vertices)} verts")


def generate_box_uvs():
    scale = 0.08
    for name in GEOLOGY_UV_TARGETS:
        obj = bpy.data.objects.get(name)
        if not obj or obj.type != "MESH":
            continue
        mesh = obj.data
        if len(mesh.uv_layers) > 0:
            continue

        bm = bmesh.new()
        bm.from_mesh(mesh)
        bm.normal_update()
        uv_layer = bm.loops.layers.uv.new("UVMap")

        for face in bm.faces:
            nx = abs(face.normal.x)
            ny = abs(face.normal.y)
            nz = abs(face.normal.z)
            for loop in face.loops:
                co = loop.vert.co
                if nz >= nx and nz >= ny:
                    u, v = co.x * scale, co.y * scale
                elif nx >= ny and nx >= nz:
                    u, v = co.y * scale, co.z * scale
                else:
                    u, v = co.x * scale, co.z * scale
                loop[uv_layer].uv = (u, v)

        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
        print(f"[uv] Generated triplanar box UVs for {name}")


def resize_and_pack_image(img, max_dim):
    if not img:
        return None
    if not img.packed_file and img.filepath:
        abspath = bpy.path.abspath(img.filepath)
        if os.path.exists(abspath):
            img.filepath = abspath
            img.reload()
    if img.size[0] == 0 or img.size[1] == 0:
        try:
            img.reload()
        except Exception:
            return None
    w, h = img.size[0], img.size[1]
    if w > 0 and h > 0:
        if w > max_dim or h > max_dim:
            scale = max_dim / float(max(w, h))
            nw = max(64, int(round(w * scale)))
            nh = max(64, int(round(h * scale)))
            img.scale(nw, nh)
        if not img.packed_file:
            img.pack()
        return img
    return None


def find_diffuse_image_in_material(mat):
    if not mat.node_tree:
        return None
    best = None
    for node in mat.node_tree.nodes:
        if node.type != "TEX_IMAGE" or not node.image:
            continue
        name_l = (node.image.name + " " + node.image.filepath).lower()
        if any(k in name_l for k in ("diff", "albedo", "color", "base")):
            return node.image
        if best is None and not any(k in name_l for k in ("nor", "rough", "disp", "arm", "bump")):
            best = node.image
    return best


def rebuild_material_diffuse(mat, image, roughness=0.78, metallic=0.05, tint=None):
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    if image:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        if tint:
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            mix.inputs[7].default_value = (*tint, 1.0)
            nt.links.new(tex.outputs["Color"], mix.inputs[6])
            nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
        else:
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])


def rebuild_materials():
    # Clean geology materials with 1024px diffuse textures + warm sandstone harmonization
    geo_specs = {
        "MAT_Lair_Cavern_Rock": (0.86, 0.02, (0.95, 0.84, 0.78)),
        "MAT_Lair_Mesa_Sandstone": (0.88, 0.02, (1.0, 0.86, 0.72)),
        "MAT_Lair_Desert_Floor": (0.90, 0.02, (1.0, 0.88, 0.76)),
    }

    solid_specs = {
        "MAT_Lair_Bench_CRT": {
            "color": (0.04, 0.2, 0.1),
            "roughness": 0.25,
            "metallic": 0.1,
            "emission": (0.2, 1.0, 0.55),
            "emission_strength": 2.5,
        },
        "MAT_Lair_V3_Halogen_Filament": {
            "color": (1.0, 0.86, 0.6),
            "roughness": 0.2,
            "metallic": 0.0,
            "emission": (1.0, 0.84, 0.55),
            "emission_strength": 3.0,
        },
        "MAT_Lair_Dust_Sunbeams": {
            "color": (1.0, 0.78, 0.44),
            "roughness": 0.9,
            "metallic": 0.0,
            "alpha": 0.12,
        },
    }

    used_mats = set()
    for obj in bpy.data.objects:
        if obj.type == "MESH":
            for m in obj.data.materials:
                if m:
                    used_mats.add(m)

    for mat in list(bpy.data.materials):
        if mat not in used_mats:
            bpy.data.materials.remove(mat)
            continue
        if not mat.use_nodes:
            mat.use_nodes = True

        if mat.name in geo_specs:
            rough, metal, tint = geo_specs[mat.name]
            img = resize_and_pack_image(find_diffuse_image_in_material(mat), 1024)
            rebuild_material_diffuse(mat, img, rough, metal, tint)
        elif mat.name in solid_specs or mat.name.startswith("flood_lights_glass"):
            spec = solid_specs.get(
                mat.name,
                {
                    "color": (1.0, 0.84, 0.55),
                    "roughness": 0.15,
                    "metallic": 0.0,
                    "emission": (1.0, 0.84, 0.55),
                    "emission_strength": 2.4,
                },
            )
            nt = mat.node_tree
            nt.nodes.clear()
            out = nt.nodes.new("ShaderNodeOutputMaterial")
            bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
            bsdf.inputs["Base Color"].default_value = (*spec["color"], 1.0)
            bsdf.inputs["Roughness"].default_value = spec["roughness"]
            bsdf.inputs["Metallic"].default_value = spec["metallic"]
            if "alpha" in spec:
                bsdf.inputs["Alpha"].default_value = spec["alpha"]
                if hasattr(mat, "blend_method"):
                    mat.blend_method = "BLEND"
            if "emission" in spec:
                bsdf.inputs["Emission Color"].default_value = (*spec["emission"], 1.0)
                bsdf.inputs["Emission Strength"].default_value = spec["emission_strength"]
            nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
        else:
            diff_img = find_diffuse_image_in_material(mat)
            if diff_img:
                resized = resize_and_pack_image(diff_img, 512)
                rebuild_material_diffuse(mat, resized, roughness=0.68, metallic=0.12)

    # Purge orphaned high-res normal/roughness/displacement images
    used_imgs = set()
    for mat in bpy.data.materials:
        if mat.node_tree:
            for node in mat.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.image:
                    used_imgs.add(node.image)
    for img in list(bpy.data.images):
        if img not in used_imgs:
            bpy.data.images.remove(img)


def main():
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    prune_unwanted_objects()
    create_cavern_floor_disc()
    decimate_heavy_meshes()
    generate_box_uvs()
    rebuild_materials()

    bpy.ops.outliner.orphans_purge(do_recursive=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_PATH,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_image_format="JPEG",
        export_image_quality=80,
    )
    size_mb = os.path.getsize(OUT_PATH) / (1024 * 1024)
    print(f"[done] Exported {OUT_PATH} ({size_mb:.2f} MB)")


if __name__ == "__main__":
    main()
