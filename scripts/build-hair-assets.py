#!/usr/bin/env python3
"""
Build photorealistic transparent hair extension assets (back + front layers)
from green-screen studio wig images, normalized to a canonical head frame.

Canonical canvas: 720 x 1080
Canonical face anchor:
  cx = 360
  hairline_y = 216 (landmark 10)
  eye_y = 300
  chin_y = 426 (landmark 152)
  face_w = 198
"""

import json
import os
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW_DIR = os.path.join(ROOT, "tests", "raw_assets")
OUT_DIR = os.path.join(ROOT, "public", "assets", "hair")
DIAG_DIR = os.path.join(ROOT, "tests", "diagnostics")

CANVAS_W = 720
CANVAS_H = 1080
CANONICAL = {
    "width": CANVAS_W,
    "height": CANVAS_H,
    "cx": 360.0,
    "hairlineY": 216.0,
    "eyeY": 300.0,
    "chinY": 426.0,
    "faceW": 198.0,
}

SPECS = {
    "mash": {
        "src": "hair_mash_raw.jpg",
        "raw_cx": 430.0,
        "raw_hairline_y": 432.0,
        "raw_face_w": 376.0,
        "crown_scale_y": 1.06,
        "lower_scale_y": 1.00,
        "has_bangs": True,
        "remove_floating_brow": True,
        "taper_bottom_y": (356, 404),
    },
    "center": {
        "src": "hair_center_raw.jpg",
        "raw_cx": 431.0,
        "raw_hairline_y": 386.0,
        "raw_face_w": 408.0,
        "crown_scale_y": 1.18,
        "lower_scale_y": 1.02,
        "has_bangs": False,
        "remove_floating_brow": False,
        "taper_bottom_y": (355, 398),
    },
    "spiky": {
        "src": "hair_spiky_raw.jpg",
        "raw_cx": 432.0,
        "raw_hairline_y": 408.0,
        "raw_face_w": 418.0,
        "crown_scale_y": 1.02,
        "lower_scale_y": 0.98,
        "has_bangs": True,
        "remove_floating_brow": False,
        "taper_bottom_y": (350, 395),
    },
    "wolf": {
        "src": "hair_wolf_raw.jpg",
        "raw_cx": 430.0,
        "raw_hairline_y": 392.0,
        "raw_face_w": 392.0,
        "crown_scale_y": 0.96,
        "lower_scale_y": 1.04,
        "has_bangs": True,
        "remove_floating_brow": False,
    },
    "ear": {
        "src": "hair_ear_raw.jpg",
        "raw_cx": 431.0,
        "raw_hairline_y": 272.0,
        "raw_face_w": 324.0,
        "crown_scale_y": 1.15,
        "lower_scale_y": 0.78,
        "has_bangs": False,
        "remove_floating_brow": False,
    },
    "shoulder": {
        "src": "hair_shoulder_raw.jpg",
        "raw_cx": 430.5,
        "raw_hairline_y": 284.0,
        "raw_face_w": 326.0,
        "crown_scale_y": 1.12,
        "lower_scale_y": 0.80,
        "has_bangs": False,
        "remove_floating_brow": False,
    },
    "long": {
        "src": "hair_long_raw.jpg",
        "raw_cx": 415.5,
        "raw_hairline_y": 190.0,
        "raw_face_w": 222.0,
        "crown_scale_y": 1.15,
        "lower_scale_y": 0.90,
        "has_bangs": False,
        "remove_floating_brow": False,
    },
}


def chroma_key_and_despill(im: Image.Image) -> Image.Image:
    im = im.convert("RGB")
    w, h = im.size
    src = im.tobytes()
    out = bytearray(w * h * 4)

    low_excess = 10.0
    high_excess = 128.0
    span = high_excess - low_excess

    for i in range(0, len(src), 3):
        r = src[i]
        g = src[i + 1]
        b = src[i + 2]
        m = r if r > b else b
        excess = g - m

        if excess <= low_excess:
            a = 255
        elif excess >= high_excess:
            a = 0
        else:
            t = (high_excess - excess) / span
            t = t * t * (3.0 - 2.0 * t)
            a = int(round(t * 255.0))

        if excess > 12:
            lum = int(round(0.46 * r + 0.54 * b))
            if a < 180 and lum > 175:
                lum = 155 + (lum - 175) // 3
        else:
            g_clean = g if g <= m else ((r + b + m) // 3)
            lum = int(round(0.299 * r + 0.587 * g_clean + 0.114 * b))

        lum = max(12, min(236, lum))
        j = (i // 3) * 4
        out[j] = lum
        out[j + 1] = lum
        out[j + 2] = lum
        out[j + 3] = a

    return Image.frombytes("RGBA", (w, h), bytes(out))


def remove_floating_brow_islands(rgba: Image.Image, raw_cx: float, raw_face_w: float, raw_hairline_y: float) -> Image.Image:
    """
    In hair_mash_raw, faint isolated brow arcs sit inside the green cavity below see-through bangs.
    Scan vertically inside central face cavity; any disconnected non-transparent cluster below
    a transparent green gap in the brow band gets erased cleanly.
    """
    w, h = rgba.size
    buf = bytearray(rgba.tobytes())
    x_min = max(0, int(raw_cx - raw_face_w * 0.34))
    x_max = min(w - 1, int(raw_cx + raw_face_w * 0.34))
    y_scan_top = max(0, int(raw_hairline_y + raw_face_w * 0.16))
    y_scan_bot = min(h - 1, int(raw_hairline_y + raw_face_w * 0.44))

    for x in range(x_min, x_max + 1):
        seen_gap = False
        gap_run = 0
        for y in range(y_scan_top, y_scan_bot + 1):
            a = buf[(y * w + x) * 4 + 3]
            if a < 40:
                gap_run += 1
                if gap_run >= 6:
                    seen_gap = True
            else:
                if seen_gap:
                    buf[(y * w + x) * 4 + 3] = 0
                else:
                    gap_run = 0
    return Image.frombytes("RGBA", (w, h), bytes(buf))


def clean_inner_cap_lining(rgba, raw_rgb, spec):
    raw_cx = spec["raw_cx"]
    raw_hairline_y = spec["raw_hairline_y"]
    raw_face_w = spec["raw_face_w"]
    has_bangs = spec.get("has_bangs", False)

    w, h = rgba.size
    hole_mask = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(hole_mask)

    rx = raw_face_w * 0.44
    ry = raw_face_w * 0.60
    cy = raw_hairline_y + raw_face_w * (0.82 if has_bangs else 0.68)
    draw.ellipse((raw_cx - rx, cy - ry, raw_cx + rx, cy + ry), fill=255)
    neck_rx = raw_face_w * 0.34
    draw.rectangle((raw_cx - neck_rx, cy + ry * 0.35, raw_cx + neck_rx, h), fill=255)
    hole_mask = hole_mask.filter(ImageFilter.GaussianBlur(radius=16))

    r_rgba = bytearray(rgba.tobytes())
    r_hole = hole_mask.tobytes()
    r_orig = raw_rgb.tobytes()

    bangs_fade_top = cy - ry * (0.20 if has_bangs else 0.45)
    bangs_fade_bot = cy + ry * (0.18 if has_bangs else 0.05)

    for idx in range(w * h):
        hval = r_hole[idx]
        if hval > 0:
            j = idx * 4
            orig_i = idx * 3
            rr, gg, bb = r_orig[orig_i], r_orig[orig_i + 1], r_orig[orig_i + 2]
            is_wig_cap = rr - gg > 10 and rr - bb > 12 and rr < 95
            erase = hval / 255.0
            if is_wig_cap:
                erase = min(1.0, erase * 1.9)
            else:
                y = idx // w
                if y <= bangs_fade_top:
                    erase *= (0.05 if has_bangs else 0.25)
                elif y < bangs_fade_bot:
                    frac = (y - bangs_fade_top) / (bangs_fade_bot - bangs_fade_top)
                    base = 0.05 if has_bangs else 0.25
                    erase *= base + (1.0 - base) * frac
            r_rgba[j + 3] = int(round(r_rgba[j + 3] * (1.0 - erase)))

    return Image.frombytes("RGBA", (w, h), bytes(r_rgba))


def normalize_to_canonical(rgba: Image.Image, spec: dict) -> Image.Image:
    scale_x = CANONICAL["faceW"] / spec["raw_face_w"]
    split_y = int(round(spec["raw_hairline_y"] + spec["raw_face_w"] * 0.22))

    top_crop = rgba.crop((0, 0, rgba.width, split_y))
    top_w = int(round(top_crop.width * scale_x))
    top_h = int(round(top_crop.height * scale_x * spec["crown_scale_y"]))
    top_resized = top_crop.resize((top_w, top_h), Image.Resampling.LANCZOS)

    bot_crop = rgba.crop((0, split_y, rgba.width, rgba.height))
    bot_w = int(round(bot_crop.width * scale_x))
    bot_h = int(round(bot_crop.height * scale_x * spec["lower_scale_y"]))
    bot_resized = bot_crop.resize((bot_w, bot_h), Image.Resampling.LANCZOS)

    dx = int(round(CANONICAL["cx"] - spec["raw_cx"] * scale_x))
    hairline_offset_raw = split_y - spec["raw_hairline_y"]
    seam_y = int(round(CANONICAL["hairlineY"] + hairline_offset_raw * scale_x * spec["crown_scale_y"]))
    top_y = seam_y - top_h

    canvas = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    canvas.paste(top_resized, (dx, top_y), top_resized)
    canvas.paste(bot_resized, (dx, seam_y), bot_resized)
    return canvas


def build_back_and_front(canonical_rgba: Image.Image, has_bangs: bool) -> tuple[Image.Image, Image.Image]:
    cx = CANONICAL["cx"]
    hairline_y = CANONICAL["hairlineY"]
    eye_y = CANONICAL["eyeY"]
    chin_y = CANONICAL["chinY"]
    face_w = CANONICAL["faceW"]

    back = canonical_rgba.copy()

    front_allow = Image.new("L", (CANVAS_W, CANVAS_H), 0)
    fdraw = ImageDraw.Draw(front_allow)
    if has_bangs:
        # Keep top crown, forehead bangs (down to just above eyes), and outer temple wisps
        fdraw.ellipse(
            (cx - face_w * 0.92, hairline_y - face_w * 0.78, cx + face_w * 0.92, chin_y + face_w * 0.25),
            fill=245,
        )
    else:
        fdraw.ellipse(
            (cx - face_w * 0.85, hairline_y - face_w * 0.62, cx + face_w * 0.85, chin_y + face_w * 0.25),
            fill=200,
        )
    front_allow = front_allow.filter(ImageFilter.GaussianBlur(radius=24))

    protect = Image.new("L", (CANVAS_W, CANVAS_H), 0)
    pdraw = ImageDraw.Draw(protect)
    if has_bangs:
        # Protect eyes, glasses, nose, cheeks, mouth (from eye_y - 16 downward)
        pdraw.ellipse(
            (cx - face_w * 0.45, eye_y - 18, cx + face_w * 0.45, chin_y + face_w * 0.65),
            fill=255,
        )
    else:
        pdraw.ellipse(
            (cx - face_w * 0.50, hairline_y - 12, cx + face_w * 0.50, chin_y + face_w * 0.60),
            fill=255,
        )
    protect = protect.filter(ImageFilter.GaussianBlur(radius=18 if has_bangs else 26))

    allow_b = front_allow.tobytes()
    prot_b = protect.tobytes()
    src_b = canonical_rgba.tobytes()
    front_b = bytearray(len(src_b))

    for i in range(CANVAS_W * CANVAS_H):
        keep = allow_b[i] * (255 - prot_b[i]) // 255
        j = i * 4
        front_b[j] = src_b[j]
        front_b[j + 1] = src_b[j + 1]
        front_b[j + 2] = src_b[j + 2]
        front_b[j + 3] = (src_b[j + 3] * keep) // 255

    front = Image.frombytes("RGBA", (CANVAS_W, CANVAS_H), bytes(front_b))
    return back, front


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(DIAG_DIR, exist_ok=True)

    meta = {"canonical": CANONICAL, "styles": {}}
    previews = []

    for kind, spec in SPECS.items():
        raw_path = os.path.join(RAW_DIR, spec["src"])
        raw_rgb = Image.open(raw_path).convert("RGB")
        keyed = chroma_key_and_despill(raw_rgb)
        if spec.get("remove_floating_brow"):
            keyed = remove_floating_brow_islands(keyed, spec["raw_cx"], spec["raw_face_w"], spec["raw_hairline_y"])
        cleaned = clean_inner_cap_lining(keyed, raw_rgb, spec)
        canonical = normalize_to_canonical(cleaned, spec)
        if spec.get("taper_bottom_y"):
            y0, y1 = spec["taper_bottom_y"]
            cb = bytearray(canonical.tobytes())
            for y in range(y0, CANVAS_H):
                factor = 0.0 if y >= y1 else max(0.0, (y1 - y) / (y1 - y0))
                row_off = y * CANVAS_W * 4
                for x in range(CANVAS_W):
                    cb[row_off + x * 4 + 3] = int(round(cb[row_off + x * 4 + 3] * factor))
            canonical = Image.frombytes("RGBA", (CANVAS_W, CANVAS_H), bytes(cb))
        back, front = build_back_and_front(canonical, spec.get("has_bangs", False))

        back_path = os.path.join(OUT_DIR, f"{kind}-back.png")
        front_path = os.path.join(OUT_DIR, f"{kind}-front.png")
        back.save(back_path, optimize=True)
        front.save(front_path, optimize=True)

        bpx = back.tobytes()
        min_y, max_y = CANVAS_H, 0
        for y in range(CANVAS_H):
            row_start = y * CANVAS_W * 4
            for x in range(0, CANVAS_W, 2):
                if bpx[row_start + x * 4 + 3] > 30:
                    if y < min_y:
                        min_y = y
                    if y > max_y:
                        max_y = y
                    break

        meta["styles"][kind] = {
            "back": f"./assets/hair/{kind}-back.png",
            "front": f"./assets/hair/{kind}-front.png",
            "hairTopY": min_y,
            "hairBottomY": max_y,
        }
        print(f"[{kind}] crownY={min_y}, bottomY={max_y}")

        diag = Image.new("RGB", (CANVAS_W, CANVAS_H), (225, 228, 234))
        d_draw = ImageDraw.Draw(diag)
        for yy in range(0, CANVAS_H, 32):
            for xx in range(0, CANVAS_W, 32):
                if ((xx // 32) + (yy // 32)) % 2 == 0:
                    d_draw.rectangle((xx, yy, xx + 31, yy + 31), fill=(242, 244, 248))
        d_draw.ellipse(
            (
                CANONICAL["cx"] - CANONICAL["faceW"] * 0.5,
                CANONICAL["hairlineY"],
                CANONICAL["cx"] + CANONICAL["faceW"] * 0.5,
                CANONICAL["chinY"],
            ),
            outline=(70, 140, 230),
            width=3,
        )
        # Eye line guide
        d_draw.line((CANONICAL["cx"] - 60, CANONICAL["eyeY"], CANONICAL["cx"] + 60, CANONICAL["eyeY"]), fill=(220, 70, 90), width=2)
        diag.paste(back, (0, 0), back)
        diag.paste(front, (0, 0), front)
        previews.append(diag.resize((300, 450), Image.Resampling.LANCZOS))

    cols = 4
    rows = 2
    sheet = Image.new("RGB", (300 * cols, 450 * rows), (255, 255, 255))
    for i, p in enumerate(previews):
        r = i // cols
        c = i % cols
        sheet.paste(p, (c * 300, r * 450))
    sheet_path = os.path.join(DIAG_DIR, "hair_assets_preview.png")
    sheet.save(sheet_path)
    with open(os.path.join(DIAG_DIR, "hair_assets_meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)


if __name__ == "__main__":
    main()
