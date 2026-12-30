#!/usr/bin/env python3
"""Generate 6 seamlessly tileable architectural PBR WebP texture sets.

Each set produces 3 compact 256x256 WebP maps under public/assets/textures/<set>/:
  - albedo.webp : sRGB neutral-white-centered architectural detail modulation
  - normal.webp : Linear tangent-space OpenGL normal map
  - orm.webp    : Linear packed glTF ORM (R=Ambient Occlusion, G=Roughness, B=Metalness)

Sets:
  1. plaster : Painted stucco / adobe facades & interior walls
  2. masonry : Dressed stone / basalt / terracotta masonry courses
  3. paving  : Staggered cobblestone & flagstone streets / plazas / bridges
  4. wood    : Planked & carved timber grain
  5. metal   : Hammered wrought iron, bronze, verdigris, and gold
  6. fabric  : Woven carpet & textile cross-weave
"""
from __future__ import annotations

import math
from pathlib import Path
from PIL import Image

SIZE = 256
OUT_ROOT = Path(__file__).resolve().parent.parent / 'public' / 'assets' / 'textures'


def _hash2(ix: int, iy: int, period: int, seed: int) -> float:
    x = ix % period
    y = iy % period
    n = math.sin((x + seed * 17.3) * 127.1 + (y + seed * 31.7) * 311.7) * 43758.5453123
    return n - math.floor(n)


def _value_noise(u: float, v: float, period: int, seed: int) -> float:
    px = u * period
    py = v * period
    ix = math.floor(px)
    iy = math.floor(py)
    fx = px - ix
    fy = py - iy
    sx = fx * fx * (3.0 - 2.0 * fx)
    sy = fy * fy * (3.0 - 2.0 * fy)
    a = _hash2(ix, iy, period, seed)
    b = _hash2(ix + 1, iy, period, seed)
    c = _hash2(ix, iy + 1, period, seed)
    d = _hash2(ix + 1, iy + 1, period, seed)
    return (a + (b - a) * sx) * (1.0 - sy) + (c + (d - c) * sx) * sy


def _fbm(u: float, v: float, base_period: int, octaves: int, seed: int) -> float:
    total = 0.0
    amp = 0.5
    norm = 0.0
    period = base_period
    for o in range(octaves):
        total += amp * _value_noise(u, v, period, seed + o * 13)
        norm += amp
        amp *= 0.5
        period *= 2
    return total / norm


def _clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def _u8(x: float) -> int:
    return int(round(_clamp01(x) * 255.0))


def _linear_to_srgb(c: float) -> float:
    c = _clamp01(c)
    return 12.92 * c if c <= 0.0031308 else 1.055 * (c ** (1.0 / 2.4)) - 0.055


def _srgb_to_linear(c: float) -> float:
    c = _clamp01(c)
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def _height_to_normal(heights: list[list[float]], strength: float) -> Image.Image:
    img = Image.new('RGB', (SIZE, SIZE))
    px = img.load()
    for y in range(SIZE):
        ym = (y - 1) % SIZE
        yp = (y + 1) % SIZE
        for x in range(SIZE):
            xm = (x - 1) % SIZE
            xp = (x + 1) % SIZE
            # Sobel gradient on wrapping heightfield
            dx = (
                (heights[ym][xp] + 2.0 * heights[y][xp] + heights[yp][xp])
                - (heights[ym][xm] + 2.0 * heights[y][xm] + heights[yp][xm])
            ) * strength
            dy = (
                (heights[yp][xm] + 2.0 * heights[yp][x] + heights[yp][xp])
                - (heights[ym][xm] + 2.0 * heights[ym][x] + heights[ym][xp])
            ) * strength
            # PIL image y increases downward while Three.js flipY=true maps +V upward,
            # so upright OpenGL tangent-space normals require ny = +dy.
            nx = -dx
            ny = dy
            nz = 1.0
            inv_len = 1.0 / math.sqrt(nx * nx + ny * ny + nz * nz)
            px[x, y] = (
                _u8(nx * inv_len * 0.5 + 0.5),
                _u8(ny * inv_len * 0.5 + 0.5),
                _u8(nz * inv_len * 0.5 + 0.5),
            )
    return img


def _build_set(name: str, sample_fn, normal_strength: float) -> None:
    albedo = Image.new('RGB', (SIZE, SIZE))
    orm = Image.new('RGB', (SIZE, SIZE))
    a_px = albedo.load()
    o_px = orm.load()
    heights = [[0.0] * SIZE for _ in range(SIZE)]
    samples = [[None] * SIZE for _ in range(SIZE)]
    max_rough = 0.0
    max_metal = 0.0

    for y in range(SIZE):
        v = y / SIZE
        for x in range(SIZE):
            u = x / SIZE
            sample = sample_fn(u, v)
            samples[y][x] = sample
            heights[y][x] = sample[3]
            if sample[5] > max_rough:
                max_rough = sample[5]
            if sample[6] > max_metal:
                max_metal = sample[6]

    rough_scale = 1.0 / max_rough if max_rough > 0.0 else 1.0
    metal_scale = 1.0 / max_metal if max_metal > 0.0 else 1.0

    for y in range(SIZE):
        for x in range(SIZE):
            r, g, b, _h, ao, rough, metal = samples[y][x]
            a_px[x, y] = (
                _u8(_linear_to_srgb(r)),
                _u8(_linear_to_srgb(g)),
                _u8(_linear_to_srgb(b)),
            )
            o_px[x, y] = (
                _u8(ao),
                _u8(rough * rough_scale),
                _u8(metal * metal_scale),
            )

    normal = _height_to_normal(heights, normal_strength)
    out_dir = OUT_ROOT / name
    out_dir.mkdir(parents=True, exist_ok=True)
    albedo.save(out_dir / 'albedo.webp', format='WEBP', quality=84, method=6)
    normal.save(out_dir / 'normal.webp', format='WEBP', quality=86, method=6)
    orm.save(out_dir / 'orm.webp', format='WEBP', quality=84, method=6)


def _plaster(u: float, v: float):
    macro = _fbm(u, v, 4, 4, 101)
    trowel = _fbm(u + 0.17 * math.sin(v * math.tau * 2.0), v, 8, 3, 211)
    grain = _fbm(u, v, 32, 2, 307)
    h = 0.55 * trowel + 0.30 * macro + 0.15 * grain
    lum = 0.955 + 0.045 * (macro * 0.6 + trowel * 0.4) - 0.015 * (1.0 - grain)
    warm = 0.008 * (macro - 0.5)
    ao = 0.86 + 0.14 * h
    rough = 0.90 + 0.10 * (1.0 - trowel * 0.5)
    return lum + warm, lum, lum - warm * 0.7, h, ao, rough, 0.0


def _masonry(u: float, v: float):
    rows = 8
    cols = 4
    ry = v * rows
    row = math.floor(ry)
    fy = ry - row
    stagger = 0.5 if (row % 2 == 1) else 0.0
    rx = u * cols + stagger
    col = math.floor(rx)
    fx = rx - col

    mortar_y = 0.085
    mortar_x = 0.045
    jy = min(fy, 1.0 - fy)
    jx = min(fx, 1.0 - fx)
    edge_y = _clamp01((jy - mortar_y * 0.5) / (mortar_y * 0.7))
    edge_x = _clamp01((jx - mortar_x * 0.5) / (mortar_x * 0.7))
    brick_mask = edge_x * edge_y

    block_tint = _hash2(col, row, cols * rows, 409)
    stone_tex = _fbm(u, v, 16, 3, 503)
    micro = _fbm(u, v, 32, 2, 601)

    h = brick_mask * (0.55 + 0.25 * stone_tex + 0.12 * micro + 0.08 * block_tint) + (1.0 - brick_mask) * (0.12 * micro)
    lum = brick_mask * (0.958 + 0.028 * block_tint + 0.014 * stone_tex) + (1.0 - brick_mask) * (0.865 + 0.035 * micro)
    ao = 0.52 + 0.48 * brick_mask * (0.88 + 0.12 * stone_tex)
    rough = 1.00 - 0.16 * brick_mask * (0.6 + 0.4 * stone_tex)
    return lum, lum * 0.996, lum * 0.990, h, ao, rough, 0.0


def _paving(u: float, v: float):
    rows = 6
    cols = 6
    ry = v * rows
    row = math.floor(ry)
    fy = ry - row
    stagger = 0.5 if (row % 2 == 1) else 0.0
    rx = u * cols + stagger
    col = math.floor(rx)
    fx = rx - col

    dx = abs(fx - 0.5) * 2.0
    dy = abs(fy - 0.5) * 2.0
    # Rounded flagstone / cobble pillow profile
    dist = math.pow(dx ** 4 + dy ** 4, 0.25)
    stone_mask = _clamp01((0.92 - dist) / 0.14)

    cell_var = _hash2(col, row, 12, 709)
    surface = _fbm(u, v, 12, 3, 809)
    grit = _fbm(u, v, 32, 2, 907)

    pillow = math.sqrt(max(0.0, 1.0 - min(1.0, dist * 0.95) ** 2))
    h = stone_mask * (0.48 + 0.28 * pillow + 0.16 * surface + 0.08 * grit) + (1.0 - stone_mask) * (0.1 * grit)
    lum = stone_mask * (0.962 + 0.026 * cell_var + 0.012 * surface) + (1.0 - stone_mask) * (0.875 + 0.03 * grit)
    ao = 0.46 + 0.54 * stone_mask * (0.85 + 0.15 * pillow)
    rough = 1.00 - 0.20 * stone_mask * (0.55 + 0.45 * pillow)
    return lum * 1.004, lum, lum * 0.992, h, ao, rough, 0.0


def _wood(u: float, v: float):
    planks = 6
    py = v * planks
    plank_id = math.floor(py)
    fy = py - plank_id
    seam = _clamp01((min(fy, 1.0 - fy) - 0.018) / 0.035)
    plank_var = _hash2(plank_id, 0, planks, 1013)

    # Anisotropic wood grain along u
    warp = _fbm(u, v * 2.0, 4, 3, 1103) * 0.35
    rings = 0.5 + 0.5 * math.sin((v * 18.0 + warp * 5.0 + plank_var * 3.1) * math.tau)
    fibers = _fbm(u * 1.0, v * 4.0, 8, 3, 1217)
    fine = _fbm(u, v * 8.0, 16, 2, 1301)

    h = seam * (0.52 + 0.24 * rings + 0.16 * fibers + 0.08 * fine) + (1.0 - seam) * 0.08
    lum = seam * (0.945 + 0.030 * plank_var + 0.020 * rings + 0.010 * fibers) + (1.0 - seam) * 0.82
    ao = 0.50 + 0.50 * seam * (0.88 + 0.12 * rings)
    rough = 1.00 - 0.18 * seam * (0.4 + 0.6 * rings)
    return lum * 1.008, lum * 0.997, lum * 0.982, h, ao, rough, 0.0


def _metal(u: float, v: float):
    hammer = _fbm(u, v, 8, 4, 1409)
    brush = _fbm(u * 2.0, v * 0.5, 16, 3, 1511)
    patina = _fbm(u, v, 4, 3, 1601)
    h = 0.50 * hammer + 0.35 * brush + 0.15 * patina
    lum = 0.945 + 0.040 * hammer + 0.015 * brush - 0.018 * (1.0 - patina)
    ao = 0.78 + 0.22 * h
    rough = 0.76 + 0.18 * (1.0 - patina * 0.7) + 0.06 * (1.0 - brush)
    metal = 0.82 + 0.18 * patina
    return lum, lum, lum * 1.004, h, ao, rough, metal


def _fabric(u: float, v: float):
    warp = 0.5 + 0.5 * math.sin(u * 64.0 * math.tau)
    weft = 0.5 + 0.5 * math.sin(v * 64.0 * math.tau)
    checker = ((math.floor(u * 64.0) + math.floor(v * 64.0)) % 2)
    weave = warp * 0.7 + weft * 0.3 if checker == 0 else weft * 0.7 + warp * 0.3
    soft = _fbm(u, v, 8, 3, 1709)
    h = 0.65 * weave + 0.35 * soft
    lum = 0.940 + 0.040 * weave + 0.020 * soft
    ao = 0.72 + 0.28 * weave
    rough = 0.90 + 0.10 * (1.0 - soft * 0.5)
    return lum, lum, lum, h, ao, rough, 0.0


def main() -> None:
    sets = [
        ('plaster', _plaster, 1.4),
        ('masonry', _masonry, 3.2),
        ('paving', _paving, 3.6),
        ('wood', _wood, 2.4),
        ('metal', _metal, 1.8),
        ('fabric', _fabric, 2.0),
    ]
    total_bytes = 0
    for name, fn, strength in sets:
        _build_set(name, fn, strength)
        out_dir = OUT_ROOT / name
        set_bytes = sum(p.stat().st_size for p in out_dir.glob('*.webp'))
        total_bytes += set_bytes
        alb_img = Image.open(out_dir / 'albedo.webp').convert('RGB')
        orm_img = Image.open(out_dir / 'orm.webp').convert('RGB')
        alb_px = list(alb_img.get_flattened_data())
        orm_px = list(orm_img.get_flattened_data())
        lin_y = sum(
            0.2126 * _srgb_to_linear(r / 255.0)
            + 0.7152 * _srgb_to_linear(g / 255.0)
            + 0.0722 * _srgb_to_linear(b / 255.0)
            for r, g, b in alb_px
        ) / len(alb_px)
        rough_mean = sum(g / 255.0 for _r, g, _b in orm_px) / len(orm_px)
        rough_max = max(g / 255.0 for _r, g, _b in orm_px)
        metal_mean = sum(b / 255.0 for _r, _g, b in orm_px) / len(orm_px)
        metal_max = max(b / 255.0 for _r, _g, b in orm_px)
        print(
            f'{name:8s}: {set_bytes:6,d} B | albY={lin_y:.4f} | '
            f'rough={rough_mean:.4f} (max={rough_max:.3f}) | '
            f'metal={metal_mean:.4f} (max={metal_max:.3f})'
        )
    print(f'TOTAL   : {total_bytes:,} bytes across {len(sets)} sets ({len(sets) * 3} WebP files)')


if __name__ == '__main__':
    main()
