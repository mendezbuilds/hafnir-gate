"""
HAFNIR V2 — Additional Blender 5.2 EEVEE 3D Liquid-Glass Hero Assets
1. Translucent chamfered obsidian & emerald 3D Token Artifact (Scene 3 — Launchpad)
2. Monumental liquid-glass & brushed metal Campaign Trophy (Scene 7 — Winner Reveal)

Renders both 16:9 (1920x1080) and 9:16 (1080x1920) into public/plates/.
"""

import os
import math
import bpy
import bmesh
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
VIDEO_ROOT = os.path.dirname(SCRIPT_DIR)
PLATES_DIR = os.path.join(VIDEO_ROOT, "public", "plates")
os.makedirs(PLATES_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def hex_to_linear(hex_str: str):
    h = hex_str.lstrip("#")
    r, g, b = [int(h[i:i+2], 16) / 255.0 for i in (0, 2, 4)]
    def s(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (s(r), s(g), s(b), 1.0)


def setup_render(scene, w, h, samples=28):
    engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    scene.render.engine = "BLENDER_EEVEE" if "BLENDER_EEVEE" in engines else "CYCLES"
    scene.render.resolution_x = w
    scene.render.resolution_y = h
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.film_transparent = True
    if hasattr(scene, "eevee"):
        if hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = samples
        if hasattr(scene.eevee, "use_raytracing"):
            scene.eevee.use_raytracing = True
    scene.view_settings.view_transform = "AgX" if "AgX" in [
        i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items
    ] else "Filmic"
    scene.view_settings.exposure = 0.25


def make_dark_glass_mat(name="DarkGlass"):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#162822")
    bsdf.inputs["Metallic"].default_value = 0.45
    bsdf.inputs["Roughness"].default_value = 0.08
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = 0.62
    if "IOR" in bsdf.inputs:
        bsdf.inputs["IOR"].default_value = 1.52
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.03
    return mat


def make_metal_mat(name="BrushedMetal", hex_col="#B9D0C6"):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_linear(hex_col)
    bsdf.inputs["Metallic"].default_value = 0.96
    bsdf.inputs["Roughness"].default_value = 0.16
    return mat


def make_emerald_core_mat(name="EmeraldCore", strength=2.6):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#00B879")
    bsdf.inputs["Roughness"].default_value = 0.06
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = hex_to_linear("#00A86B")
        bsdf.inputs["Emission Strength"].default_value = strength
    return mat


def add_area(name, loc, rot_deg, col, energy, sx, sy):
    d = bpy.data.lights.new(name, type="AREA")
    d.color = hex_to_linear(col)[:3]
    d.energy = energy
    d.shape = "RECTANGLE"
    d.size = sx
    d.size_y = sy
    o = bpy.data.objects.new(name, d)
    o.location = loc
    o.rotation_euler = tuple(math.radians(a) for a in rot_deg)
    bpy.context.collection.objects.link(o)


def aim(cam, pt):
    direction = Vector(pt) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def build_extruded_poly(name, pts_2d, depth, loc=(0, 0, 0), mat=None, bevel=0.05):
    bm = bmesh.new()
    verts = [bm.verts.new((x, -depth / 2, z)) for x, z in pts_2d]
    bm.faces.new(verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    res = bmesh.ops.extrude_face_region(bm, geom=bm.faces[:])
    ev = [g for g in res["geom"] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=ev, vec=(0, depth, 0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=3, affect="EDGES", clamp_overlap=True)
    m = bpy.data.meshes.new(name)
    bm.to_mesh(m)
    bm.free()
    o = bpy.data.objects.new(name, m)
    o.location = loc
    if mat:
        o.data.materials.append(mat)
    bpy.context.collection.objects.link(o)
    return o


def render_glass_token(out_name="token_glass.png"):
    clear_scene()
    sc = bpy.context.scene
    setup_render(sc, 1024, 1024, samples=28)

    glass = make_dark_glass_mat()
    rim = make_metal_mat("TokenRim", "#A8C6B9")
    core = make_emerald_core_mat(strength=2.8)

    # Outer faceted octagonal glass medallion
    bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=1.55, depth=0.38, location=(0, 0, 0), rotation=(math.radians(90), math.radians(22.5), 0))
    disc = bpy.context.active_object
    bpy.ops.object.modifier_add(type="BEVEL")
    disc.modifiers["Bevel"].width = 0.08
    disc.modifiers["Bevel"].segments = 3
    disc.data.materials.append(glass)

    # Metallic chamfered inner ring
    bpy.ops.mesh.primitive_torus_add(major_radius=1.18, minor_radius=0.045, major_segments=8, minor_segments=12, location=(0, -0.18, 0), rotation=(math.radians(90), math.radians(22.5), 0))
    ring = bpy.context.active_object
    ring.data.materials.append(rim)

    # Miniature HAFNIR Gate emblem extruded inside token
    s = 0.022
    def tr(x, ys):
        return ((x - 50) * s, (50 - ys) * s)
    build_extruded_poly("TokL", [tr(10, 20), tr(22, 8), tr(30, 8), tr(30, 92), tr(10, 92)], 0.56, mat=rim, bevel=0.015)
    build_extruded_poly("TokR", [tr(90, 80), tr(78, 92), tr(70, 92), tr(70, 8), tr(90, 8)], 0.56, mat=rim, bevel=0.015)
    build_extruded_poly("TokB", [tr(38, 56), tr(50, 44), tr(62, 44), tr(50, 56)], 0.64, mat=core, bevel=0.01)

    # Slight heroic 3/4 rotation
    for obj in bpy.context.collection.objects:
        if obj.type == "MESH":
            obj.rotation_euler.z += math.radians(-22)
            obj.rotation_euler.x += math.radians(10)

    # Studio rim lighting
    add_area("KeyL", (-4.2, -3.6, 3.2), (62, 0, -45), "#D9F7EA", 420, 3.5, 5.0)
    add_area("RimR", (4.4, 2.2, 2.4), (72, 0, 130), "#00B879", 360, 3.0, 4.5)
    add_area("TopSpec", (0, -1.8, 5.0), (22, 0, 0), "#B9F5DE", 220, 4.0, 2.0)

    cam_d = bpy.data.cameras.new("Cam")
    cam_d.lens = 58
    cam = bpy.data.objects.new("Cam", cam_d)
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.location = (0, -6.2, 0.35)
    aim(cam, (0, 0, 0))

    blend_path = os.path.join(SCRIPT_DIR, "hafnir_token_glass.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    sc.render.filepath = os.path.join(PLATES_DIR, out_name)
    bpy.ops.render.render(write_still=True)


def render_glass_trophy(out_name="trophy_glass.png"):
    clear_scene()
    sc = bpy.context.scene
    setup_render(sc, 1024, 1280, samples=32)

    glass = make_dark_glass_mat("TrophyGlass")
    metal = make_metal_mat("TrophySilver", "#DCE9E3")
    core = make_emerald_core_mat("TrophyEmerald", strength=3.0)

    # Stepped architectural obsidian plinth base
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, -1.75), scale=(2.3, 1.4, 0.42))
    b1 = bpy.context.active_object
    bpy.ops.object.modifier_add(type="BEVEL")
    b1.modifiers["Bevel"].width = 0.04
    b1.modifiers["Bevel"].segments = 2
    b1.data.materials.append(glass)

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, -1.42), scale=(1.75, 1.05, 0.24))
    b2 = bpy.context.active_object
    bpy.ops.object.modifier_add(type="BEVEL")
    b2.modifiers["Bevel"].width = 0.03
    b2.modifiers["Bevel"].segments = 2
    b2.data.materials.append(metal)

    # Twin tapered monumental glass pillars forming the HAFNIR Gate Trophy
    build_extruded_poly("TrophL", [(-1.02, -1.30), (-0.42, -1.30), (-0.38, 1.85), (-0.58, 1.85), (-1.02, 1.38)], 0.36, mat=glass, bevel=0.035)
    build_extruded_poly("TrophR", [(1.02, -0.82), (1.02, 1.85), (0.42, 1.85), (0.38, -1.30), (0.58, -1.30)], 0.36, mat=glass, bevel=0.035)

    # Floating glowing emerald prism core suspended between the pillars
    build_extruded_poly("TrophBeam", [(-0.44, 0.16), (-0.02, 0.58), (0.44, 0.58), (0.02, 0.16)], 0.28, mat=core, bevel=0.015)

    # Thin metallic vertical edge accent rails
    bpy.ops.mesh.primitive_cube_add(size=1, location=(-0.39, 0, 0.28), scale=(0.035, 0.39, 3.12))
    r1 = bpy.context.active_object
    r1.data.materials.append(metal)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.39, 0, 0.28), scale=(0.035, 0.39, 3.12))
    r2 = bpy.context.active_object
    r2.data.materials.append(metal)

    # Crisp studio lighting
    add_area("KeyL", (-4.8, -4.2, 3.5), (64, 0, -42), "#E2FAF0", 520, 3.8, 6.0)
    add_area("RimR", (4.8, 2.4, 2.6), (72, 0, 128), "#00B879", 460, 3.2, 5.5)
    add_area("BackGlow", (0, 3.2, 0.5), (90, 0, 180), "#008E5B", 380, 4.0, 5.0)
    add_area("TopRim", (0, -1.2, 5.5), (15, 0, 0), "#B9F5DE", 280, 4.0, 2.2)

    cam_d = bpy.data.cameras.new("Cam")
    cam_d.lens = 52
    cam = bpy.data.objects.new("Cam", cam_d)
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.location = (1.6, -7.2, 0.45)
    aim(cam, (0, 0, 0.05))

    blend_path = os.path.join(SCRIPT_DIR, "hafnir_trophy_glass.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    sc.render.filepath = os.path.join(PLATES_DIR, out_name)
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    render_glass_token()
    render_glass_trophy()
    print("V2 Blender 3D glass assets complete!")
