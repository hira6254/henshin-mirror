#!/usr/bin/env python3
"""
Create additional test samples (EXIF-rotated portrait JPEG, PNG, and YUV4MPEG2 fake camera stream)
under tests/samples/ without using any real family photos.
"""

import os
import struct
from PIL import Image, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SAMPLES_DIR = os.path.join(ROOT, "tests", "samples")


def rgb_to_y4m_frame(im: Image.Image) -> bytes:
    """Convert an RGB PIL Image to raw YUV420p (I420) bytes."""
    w, h = im.size
    assert w % 2 == 0 and h % 2 == 0
    rgb = im.convert("RGB").tobytes()
    y_plane = bytearray(w * h)
    u_plane = bytearray((w // 2) * (h // 2))
    v_plane = bytearray((w // 2) * (h // 2))

    # Standard BT.601 limited/full-range YUV conversion
    for y in range(h):
        row_off = y * w
        for x in range(w):
            idx = (row_off + x) * 3
            r = rgb[idx]
            g = rgb[idx + 1]
            b = rgb[idx + 2]
            yv = int(0.257 * r + 0.504 * g + 0.098 * b + 16)
            y_plane[row_off + x] = max(16, min(235, yv))
            if (y & 1) == 0 and (x & 1) == 0:
                uv_idx = (y >> 1) * (w >> 1) + (x >> 1)
                uv = int(-0.148 * r - 0.291 * g + 0.439 * b + 128)
                vv = int(0.439 * r - 0.368 * g - 0.071 * b + 128)
                u_plane[uv_idx] = max(16, min(240, uv))
                v_plane[uv_idx] = max(16, min(240, vv))

    return bytes(y_plane) + bytes(u_plane) + bytes(v_plane)


def fit_cover(im: Image.Image, target_w: int, target_h: int) -> Image.Image:
    return ImageOps.fit(im.convert("RGB"), (target_w, target_h), method=Image.Resampling.LANCZOS, centering=(0.5, 0.35))


def make_exif_portrait_jpeg(src_path: str, out_path: str):
    """
    Create a 540x960 tall portrait image stored physically as 960x540 (rotated 90 CCW)
    with EXIF Orientation=6 (meaning display rotated 90 CW -> upright 540x960).
    """
    im = Image.open(src_path).convert("RGB")
    portrait = fit_cover(im, 540, 960)
    # Rotate pixels 90 degrees CCW so stored pixel buffer is 960x540 landscape,
    # and Orientation=6 tells EXIF-aware decoders to rotate 90 CW back to 540x960 upright.
    stored = portrait.transpose(Image.Transpose.ROTATE_90)
    exif = Image.Exif()
    exif[274] = 6  # Orientation tag = 6 (Rotate 90 CW)
    stored.save(out_path, format="JPEG", quality=92, exif=exif.tobytes())
    print("Created EXIF tall portrait JPEG:", out_path, "stored=", stored.size, "exif_orientation=6")


def make_webp_copy(src_path: str, out_path: str):
    im = Image.open(src_path).convert("RGB")
    im = im.resize((720, 960), Image.Resampling.LANCZOS)
    im.save(out_path, format="WEBP", quality=90)
    print("Created WebP sample:", out_path)


def make_invalid_image(out_path: str):
    with open(out_path, "wb") as f:
        f.write(b"NOT_A_VALID_IMAGE_CORRUPT_HEADER_1234567890")
    print("Created corrupt sample:", out_path)


def make_fake_camera_y4m(out_path: str):
    """
    Create a 640x480 @ 5fps YUV4MPEG2 stream:
      - 22 frames (4.4s): front asymmetric open-eyes portrait (gentle 1px shift)
      -  6 frames (1.2s): closed eyes (blink test)
      -  6 frames (1.2s): empty room (face-lost test)
    """
    w, h, fps = 640, 480, 5
    front = Image.open(os.path.join(SAMPLES_DIR, "sample_front_asym.jpg")).convert("RGB")
    closed = Image.open(os.path.join(SAMPLES_DIR, "sample_closed_eyes.jpg")).convert("RGB")
    room = Image.open(os.path.join(SAMPLES_DIR, "sample_no_face.jpg")).convert("RGB")

    # Frame gently with headroom for hair extensions
    def frame_pad(im, dx=0):
        # Fit height to 480 with soft wall color padding on sides so full face+shoulders+crown visible
        aspect = im.width / im.height
        new_h = h
        new_w = int(round(new_h * aspect))
        resized = im.resize((new_w, new_h), Image.Resampling.LANCZOS)
        # Sample edge background tone for natural side extension
        bg = resized.getpixel((4, 4))
        canvas = Image.new("RGB", (w, h), bg)
        paste_x = (w - new_w) // 2 + dx
        canvas.paste(resized, (paste_x, 0))
        return canvas

    open_0 = rgb_to_y4m_frame(frame_pad(front, 0))
    open_1 = rgb_to_y4m_frame(frame_pad(front, 2))
    closed_f = rgb_to_y4m_frame(frame_pad(closed, 0))
    room_f = rgb_to_y4m_frame(fit_cover(room, w, h))

    with open(out_path, "wb") as f:
        header = f"YUV4MPEG2 W{w} H{h} F{fps}:1 Ip A1:1 C420jpeg\n".encode("ascii")
        f.write(header)
        for i in range(22):
            f.write(b"FRAME\n")
            f.write(open_0 if i % 2 == 0 else open_1)
        for _ in range(6):
            f.write(b"FRAME\n")
            f.write(closed_f)
        for _ in range(6):
            f.write(b"FRAME\n")
            f.write(room_f)

    size_mb = os.path.getsize(out_path) / (1024 * 1024)
    print(f"Created fake camera Y4M: {out_path} ({size_mb:.2f} MB, 34 frames @ {fps}fps)")


def main():
    os.makedirs(SAMPLES_DIR, exist_ok=True)
    # Also save PNG version of sample_no_face and sample_front_asym
    Image.open(os.path.join(SAMPLES_DIR, "sample_no_face.jpg")).convert("RGB").save(
        os.path.join(SAMPLES_DIR, "sample_no_face.png"), format="PNG"
    )
    Image.open(os.path.join(SAMPLES_DIR, "sample_front_asym.jpg")).convert("RGB").save(
        os.path.join(SAMPLES_DIR, "sample_front_asym.png"), format="PNG"
    )
    make_exif_portrait_jpeg(
        os.path.join(SAMPLES_DIR, "sample_front_asym.jpg"),
        os.path.join(SAMPLES_DIR, "sample_portrait_tall.jpg"),
    )
    make_webp_copy(
        os.path.join(SAMPLES_DIR, "sample_short_hair.jpg"),
        os.path.join(SAMPLES_DIR, "sample_short_hair.webp"),
    )
    make_invalid_image(os.path.join(SAMPLES_DIR, "sample_corrupt.jpg"))
    make_fake_camera_y4m(os.path.join(SAMPLES_DIR, "fake_camera.y4m"))


if __name__ == "__main__":
    main()
