"""
HAFNIR — Sovereign by Design.
Blender 5.2 headless architectural 3D scene builder & EEVEE plate renderer.

Builds the exact HAFNIR Brand Kit V2 Gate geometry:
  - Module m = 4 units (scaled cleanly to meters: 1 unit = 0.08m)
  - Pillar: 5m x 21m (width 20u, height 84u)
  - Chamfer: 3m x 3m at 45 deg (top-left on left pillar, bottom-right on right pillar)
  - Gap: 2m each side of the beam
  - Floating beam: 6m x 3m at 45 deg ends, Sovereign Emerald #00B879 glass

Renders both 16:9 (1920x1080) and 9:16 (1080x1920) architectural plates into public/plates/.
Usage:
  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --python build_hafnir_scenes.py -- --mode all
"""

import os
import sys
import math
import argparse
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
    hex_str = hex_str.lstrip("#")
    r, g, b = [int(hex_str[i:i+2], 16) / 255.0 for i in (0, 2, 4)]
    def srgb_to_lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (srgb_to_lin(r), srgb_to_lin(g), srgb_to_lin(b), 1.0)


def configure_eevee(scene, width: int, height: int, fps: int = 30, samples: int = 24):
    # Blender 5.x uses BLENDER_EEVEE (fallback safe)
    engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    if "BLENDER_EEVEE" in engines:
        scene.render.engine = "BLENDER_EEVEE"
    elif "BLENDER_EEVEE_NEXT" in engines:
        scene.render.engine = "BLENDER_EEVEE_NEXT"
    else:
        scene.render.engine = "CYCLES"

    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.fps = fps
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"

    if hasattr(scene, "eevee"):
        eevee = scene.eevee
        if hasattr(eevee, "taa_render_samples"):
            eevee.taa_render_samples = samples
        if hasattr(eevee, "use_raytracing"):
            eevee.use_raytracing = True
        if hasattr(eevee, "use_shadows"):
            eevee.use_shadows = True

    scene.view_settings.view_transform = "AgX" if "AgX" in [
        i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items
    ] else "Filmic"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = 0.35


def make_world(bg_hex="#050908", strength=0.6):
    world = bpy.data.worlds.new("HafnirWorld")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = hex_to_linear(bg_hex)
    bg.inputs["Strength"].default_value = strength
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    # Very subtle volumetric haze (restrained, architectural)
    vol = nt.nodes.new("ShaderNodeVolumeScatter")
    vol.inputs["Color"].default_value = hex_to_linear("#0B2A1F")
    vol.inputs["Density"].default_value = 0.012
    vol.inputs["Anisotropy"].default_value = 0.55
    nt.links.new(vol.outputs["Volume"], out.inputs["Volume"])


def make_obsidian_material(name="Mat_Obsidian", metallic=0.72, roughness=0.18):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#0D1512")
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.82
        bsdf.inputs["Coat Roughness"].default_value = 0.08
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.78

    # Ultra-subtle brushed architectural polish (no blotchy speckle)
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 120.0
    noise.inputs["Detail"].default_value = 2.0
    noise.inputs["Roughness"].default_value = 0.4
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.3
    ramp.color_ramp.elements[0].color = (max(0.08, roughness - 0.025), max(0.08, roughness - 0.025), max(0.08, roughness - 0.025), 1.0)
    ramp.color_ramp.elements[1].position = 0.75
    ramp.color_ramp.elements[1].color = (roughness + 0.03, roughness + 0.03, roughness + 0.03, 1.0)
    nt.links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Roughness"])
    return mat


def make_floor_material():
    mat = bpy.data.materials.new("Mat_ObsidianFloor")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#050908")
    bsdf.inputs["Metallic"].default_value = 0.25
    bsdf.inputs["Roughness"].default_value = 0.14
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.85
        bsdf.inputs["Coat Roughness"].default_value = 0.05

    # Faint architectural grid lines inlaid into floor
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (1.0, 1.0, 1.0)
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.offset = 0.0
    brick.inputs["Color1"].default_value = hex_to_linear("#050908")
    brick.inputs["Color2"].default_value = hex_to_linear("#060C0A")
    brick.inputs["Mortar"].default_value = hex_to_linear("#133025")
    brick.inputs["Scale"].default_value = 0.7
    brick.inputs["Mortar Size"].default_value = 0.006
    brick.inputs["Mortar Smooth"].default_value = 0.2
    brick.inputs["Brick Width"].default_value = 1.0
    brick.inputs["Row Height"].default_value = 1.0
    nt.links.new(tex_coord.outputs["Object"], mapping.inputs["Vector"])
    nt.links.new(mapping.outputs["Vector"], brick.inputs["Vector"])
    nt.links.new(brick.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def make_emerald_beam_material(emission_strength=2.2):
    mat = bpy.data.materials.new("Mat_EmeraldBeam")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#008C52")
    bsdf.inputs["Metallic"].default_value = 0.15
    bsdf.inputs["Roughness"].default_value = 0.10
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = hex_to_linear("#009E5C")
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.03
    return mat


def make_edge_silver_material():
    mat = bpy.data.materials.new("Mat_SilverChamfer")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#B9D3C8")
    bsdf.inputs["Metallic"].default_value = 0.94
    bsdf.inputs["Roughness"].default_value = 0.18
    return mat


def create_extruded_poly(name, pts_2d, depth, location=(0, 0, 0), material=None, bevel_width=0.04):
    """Creates a clean vertical polygon in XZ plane extruded along Y."""
    bm = bmesh.new()
    verts_front = [bm.verts.new((x, -depth / 2.0, z)) for (x, z) in pts_2d]
    bm.faces.new(verts_front)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    res = bmesh.ops.extrude_face_region(bm, geom=bm.faces[:])
    extruded_verts = [g for g in res["geom"] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=extruded_verts, vec=(0, depth, 0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    if bevel_width > 0:
        bmesh.ops.bevel(
            bm,
            geom=bm.edges[:],
            offset=bevel_width,
            segments=2,
            affect="EDGES",
            clamp_overlap=True,
        )

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    if material:
        obj.data.materials.append(material)
    bpy.context.collection.objects.link(obj)
    for poly in mesh.polygons:
        poly.use_smooth = False
    return obj


def build_gate_unit(prefix, y_pos, scale=0.08, depth=0.72, obsidian_mat=None, beam_mat=None, include_beam=True):
    """
    Exact HAFNIR V2 SVG coordinates (centered at x=50, bottom at z=0):
      Left pillar:  (10,80)-(22,92)-(30,92)-(30,8)-(10,8)
      Right pillar: (90,20)-(78,8)-(70,8)-(70,92)-(90,92)
      Beam:         (38,44)-(50,56)-(62,56)-(50,44)
    """
    def tr(x, y_svg):
        return ((x - 50.0) * scale, (92.0 - y_svg) * scale)

    left_pts = [tr(10, 20), tr(22, 8), tr(30, 8), tr(30, 92), tr(10, 92)]
    right_pts = [tr(90, 80), tr(78, 92), tr(70, 92), tr(70, 8), tr(90, 8)]
    beam_pts = [tr(38, 56), tr(50, 44), tr(62, 44), tr(50, 56)]

    left = create_extruded_poly(f"{prefix}_L", left_pts, depth, (0, y_pos, 0), obsidian_mat, bevel_width=0.03)
    right = create_extruded_poly(f"{prefix}_R", right_pts, depth, (0, y_pos, 0), obsidian_mat, bevel_width=0.03)
    beam = None
    if include_beam:
        beam = create_extruded_poly(f"{prefix}_Beam", beam_pts, depth * 0.62, (0, y_pos, 0), beam_mat, bevel_width=0.015)
    return left, right, beam


def add_area_light(name, location, rotation_euler, color_hex, energy, size_x, size_y=None):
    data = bpy.data.lights.new(name, type="AREA")
    data.color = hex_to_linear(color_hex)[:3]
    data.energy = energy
    data.shape = "RECTANGLE" if size_y else "SQUARE"
    data.size = size_x
    if size_y:
        data.size_y = size_y
    obj = bpy.data.objects.new(name, data)
    obj.location = location
    obj.rotation_euler = rotation_euler
    bpy.context.collection.objects.link(obj)
    return obj


def add_point_light(name, location, color_hex, energy, radius=0.4):
    data = bpy.data.lights.new(name, type="POINT")
    data.color = hex_to_linear(color_hex)[:3]
    data.energy = energy
    data.shadow_soft_size = radius
    obj = bpy.data.objects.new(name, data)
    obj.location = location
    bpy.context.collection.objects.link(obj)
    return obj


def aim_camera_at(cam_obj, target_pt):
    direction = Vector(target_pt) - cam_obj.location
    rot_quat = direction.to_track_quat("-Z", "Y")
    cam_obj.rotation_euler = rot_quat.to_euler()


def build_corridor_scene(aspect="16x9", frames=96, mode="video"):
    """Architectural receding HAFNIR Gate corridor with floating emerald beam."""
    clear_scene()
    scene = bpy.context.scene
    w, h = (1920, 1080) if aspect == "16x9" else (1080, 1920)
    configure_eevee(scene, w, h, fps=30, samples=20)
    make_world("#06120D", strength=0.75)

    obs = make_obsidian_material("Mat_CorridorObsidian", metallic=0.58, roughness=0.26)
    obs_near = make_obsidian_material("Mat_CorridorObsidianNear", metallic=0.66, roughness=0.20)
    floor_mat = make_floor_material()
    beam_mat = make_emerald_beam_material(emission_strength=2.2)

    # Wide reflective floor plane
    bpy.ops.mesh.primitive_plane_add(size=120, location=(0, 18, 0))
    floor = bpy.context.active_object
    floor.name = "ObsidianFloor"
    floor.data.materials.append(floor_mat)

    # Receding sequence of HAFNIR Gate monoliths along +Y
    for i in range(9):
        y = i * 4.4
        scale = 0.088
        mat = obs_near if i < 2 else obs
        build_gate_unit(
            f"Gate_{i}",
            y_pos=y,
            scale=scale,
            depth=0.68,
            obsidian_mat=mat,
            beam_mat=beam_mat,
            include_beam=(i == 4),  # One heroic floating emerald beam centered in the corridor
        )

    # Lighting: Restrained dark obsidian edge skims + soft Emerald haze (no hard specular hotspot ball)
    add_area_light("BeamGlow", (0, 17.0, 3.65), (math.radians(90), 0, 0), "#009E5E", energy=260, size_x=4.5, size_y=2.2)
    add_area_light("HorizonFill", (0, 32.0, 4.4), (math.radians(90), 0, 0), "#045C3A", energy=950, size_x=10.0, size_y=8.0)
    add_area_light("FrontKeyL", (-7.8, -5.0, 5.8), (math.radians(68), 0, math.radians(-42)), "#C8EFE0", energy=580, size_x=6.0, size_y=12.0)
    add_area_light("FrontKeyR", (8.2, -2.0, 5.2), (math.radians(72), 0, math.radians(48)), "#DDE7E2", energy=420, size_x=5.5, size_y=11.0)
    add_area_light("RimLeft", (-6.2, 9.0, 6.0), (math.radians(78), 0, math.radians(-68)), "#009E5E", energy=620, size_x=4.0, size_y=14.0)
    add_area_light("RimRight", (6.2, 13.0, 5.5), (math.radians(80), 0, math.radians(68)), "#009E5E", energy=520, size_x=4.0, size_y=14.0)
    add_area_light("TopSkim", (0, 11.0, 11.2), (0, 0, 0), "#0C4A33", energy=480, size_x=7.0, size_y=22.0)

    # Camera setup
    cam_data = bpy.data.cameras.new("MainCam")
    cam_data.lens = 28 if aspect == "16x9" else 24
    cam_data.dof.use_dof = False
    cam_obj = bpy.data.objects.new("MainCam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    scene.frame_start = 1
    scene.frame_end = frames

    if mode == "still":
        cam_obj.location = (0.0, -7.2, 3.25)
        aim_camera_at(cam_obj, (0.0, 17.5, 3.55))
        out_path = os.path.join(PLATES_DIR, f"corridor_hero_{aspect}.png")
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        print(f"Saved still: {out_path}")
        return

    # Save blend file for reuse
    blend_path = os.path.join(SCRIPT_DIR, f"hafnir_corridor_{aspect}.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    # Animate slow architectural forward glide
    for f in range(1, frames + 1):
        t = (f - 1) / max(1, frames - 1)
        # Smooth ease
        e = t * t * (3 - 2 * t)
        y_cam = -7.6 + e * 6.8
        x_cam = math.sin(t * math.pi) * 0.28
        z_cam = 3.15 + math.sin(t * math.pi * 0.5) * 0.32
        cam_obj.location = (x_cam, y_cam, z_cam)
        aim_camera_at(cam_obj, (0.0, 18.0, 3.55))
        cam_obj.keyframe_insert(data_path="location", frame=f)
        cam_obj.keyframe_insert(data_path="rotation_euler", frame=f)

    # Render PNG sequence inside temp dir then encode with ffmpeg externally
    seq_dir = os.path.join(SCRIPT_DIR, f"frames_corridor_{aspect}")
    os.makedirs(seq_dir, exist_ok=True)
    scene.render.filepath = os.path.join(seq_dir, "frame_")
    bpy.ops.render.render(animation=True)
    print(f"Rendered corridor frames to {seq_dir}")


def build_threshold_still(aspect="16x9"):
    """Monumental close-up HAFNIR Threshold Gate for Scene 8 / hero backdrop."""
    clear_scene()
    scene = bpy.context.scene
    w, h = (1920, 1080) if aspect == "16x9" else (1080, 1920)
    configure_eevee(scene, w, h, fps=30, samples=32)
    make_world("#06120D", strength=0.68)

    obs = make_obsidian_material("Mat_HeroObsidian", metallic=0.64, roughness=0.22)
    floor_mat = make_floor_material()
    beam_mat = make_emerald_beam_material(emission_strength=2.2)

    bpy.ops.mesh.primitive_plane_add(size=80, location=(0, 0, 0))
    floor = bpy.context.active_object
    floor.data.materials.append(floor_mat)

    build_gate_unit("HeroGate", y_pos=0.0, scale=0.095, depth=1.1, obsidian_mat=obs, beam_mat=beam_mat, include_beam=True)
    # Flanking distant pillars for architectural scale
    build_gate_unit("BgGate1", y_pos=6.5, scale=0.095, depth=0.65, obsidian_mat=obs, beam_mat=beam_mat, include_beam=False)
    build_gate_unit("BgGate2", y_pos=13.0, scale=0.095, depth=0.65, obsidian_mat=obs, beam_mat=beam_mat, include_beam=False)

    add_area_light("HeroBeamGlow", (0, 0.2, 3.95), (math.radians(90), 0, 0), "#009E5E", energy=220, size_x=4.2, size_y=2.2)
    add_area_light("HeroBackGlow", (0, 4.2, 4.2), (math.radians(90), 0, 0), "#046841", energy=820, size_x=8.0, size_y=7.0)
    add_area_light("HeroKeyL", (-7.4, -7.2, 5.6), (math.radians(66), 0, math.radians(-38)), "#D8F4E9", energy=620, size_x=5.5, size_y=11.0)
    add_area_light("HeroKeyR", (8.0, -6.5, 5.2), (math.radians(70), 0, math.radians(44)), "#B9D5CA", energy=420, size_x=5.0, size_y=10.0)
    add_area_light("HeroTop", (0, -3.5, 10.5), (math.radians(18), 0, 0), "#8AD5B6", energy=340, size_x=7.0, size_y=4.5)

    cam_data = bpy.data.cameras.new("HeroCam")
    cam_data.lens = 42 if aspect == "16x9" else 34
    cam_obj = bpy.data.objects.new("HeroCam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    cam_obj.location = (0.0, -13.5 if aspect == "16x9" else -15.5, 3.85)
    aim_camera_at(cam_obj, (0.0, 0.0, 3.95))

    blend_path = os.path.join(SCRIPT_DIR, f"hafnir_threshold_{aspect}.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    out_path = os.path.join(PLATES_DIR, f"threshold_hero_{aspect}.png")
    scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)
    print(f"Saved threshold hero: {out_path}")


def main():
    argv = sys.argv
    argv = argv[argv.index("--") + 1:] if "--" in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", default="all", choices=["all", "stills", "corridor16", "corridor9"])
    args = parser.parse_args(argv)

    if args.mode in ("all", "stills"):
        build_corridor_scene("16x9", mode="still")
        build_corridor_scene("9x16", mode="still")
        build_threshold_still("16x9")
        build_threshold_still("9x16")
    if args.mode in ("all", "corridor16"):
        build_corridor_scene("16x9", frames=90, mode="video")
    if args.mode in ("all", "corridor9"):
        build_corridor_scene("9x16", frames=90, mode="video")


if __name__ == "__main__":
    main()
