"""Packs bake_terrain output into the lossless WebP files the game loads, plus an optional preview.

Usage: python3 pack_terrain.py out.raw ../assets [preview.png]
  height.webp  R,G = 16-bit height   B = sky visibility
  masks.webp   R = water flow        G = sediment
"""
import sys
import numpy as np
from PIL import Image

N = 2048
raw = np.fromfile(sys.argv[1], np.uint8).reshape(N, N, 5)
out = sys.argv[2]
Image.fromarray(raw[..., :3].copy()).save(f"{out}/height.webp", lossless=True, quality=100, method=5)
masks = np.zeros((N, N, 3), np.uint8)
masks[..., 0], masks[..., 1] = raw[..., 3], raw[..., 4]
Image.fromarray(masks).resize((1024, 1024), Image.BOX).save(f"{out}/masks.webp", lossless=True, quality=100, method=5)

if len(sys.argv) > 3:
    h = (raw[..., 0].astype(np.float32) * 256 + raw[..., 1]) / 65535 * 2800 - 500
    gy, gx = np.gradient(h, 40.0)
    shade = np.clip((0.55 * -gx + 0.45 * -gy + 0.7) / np.sqrt(1 + gx**2 + gy**2), 0, 1)
    rgb = np.stack([shade * c for c in (235, 235, 235)], -1)
    rgb[h < 0] = np.stack([20 + 0 * h, 60 + h / 8, 90 + h / 8], -1)[h < 0]
    Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).save(sys.argv[3])
