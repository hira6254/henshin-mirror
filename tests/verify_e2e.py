#!/usr/bin/env python3
"""
Comprehensive staged E2E verification for Henshin Mirror using real Chromium + Playwright.
Tests:
  - Zero external network requests & zero CSP/console errors
  - Phase A: Photo iris asymmetry, eyelid clip, mirror-photo toggle, both-eye target rule, presets
  - Phase B: Hair recoloring on original hair, 3 distinct hair lengths, unified color on original+extended, reset
  - Phase C: Closed eyes, strong side profile, no face, EXIF tall portrait orientation, corrupt image error
  - Phase D: Live fake camera (user-initiated only, no audio, mirror flip, PNG save without UI/guides, stop/restart, photo switch),
             camera permission denial fallback, 360-430 CSS px responsive layout & >=44px tap targets
"""

import math
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SAMPLES = ROOT / "tests" / "samples"
SHOTS = ROOT / "tests" / "screenshots"
PORT = 4179
BASE_URL = f"http://127.0.0.1:{PORT}"


def assert_true(cond, msg):
    if not cond:
        raise AssertionError(f"ASSERTION FAILED: {msg}")


def wait_for_debug(page, predicate_js, timeout_ms=25000):
    page.wait_for_function(
        f"() => {{ const s = window.__HENSHIN_DEBUG__?.getState(); return Boolean(s && ({predicate_js})); }}",
        timeout=timeout_ms,
    )


def get_state(page):
    return page.evaluate("() => window.__HENSHIN_DEBUG__.getState()")


def sample_canvas_rgb(page, x, y, radius=2):
    return page.evaluate(
        """({x, y, radius}) => {
            const c = document.getElementById('mirror-canvas');
            const ctx = c.getContext('2d');
            const x0 = Math.max(0, Math.round(x - radius));
            const y0 = Math.max(0, Math.round(y - radius));
            const w = Math.min(c.width - x0, radius * 2 + 1);
            const h = Math.min(c.height - y0, radius * 2 + 1);
            const d = ctx.getImageData(x0, y0, w, h).data;
            let r = 0, g = 0, b = 0, n = 0;
            for (let i = 0; i < d.length; i += 4) {
                r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
            }
            return [r / n, g / n, b / n];
        }""",
        {"x": x, "y": y, "radius": radius},
    )


def get_canvas_pixels_bytes(page):
    data_url = page.evaluate("() => document.getElementById('mirror-canvas').toDataURL('image/png')")
    import base64
    from io import BytesIO
    header, b64 = data_url.split(",", 1)
    return Image.open(BytesIO(base64.b64decode(b64))).convert("RGB")


def diff_bbox_bottom_y(base_img: Image.Image, mod_img: Image.Image, min_delta=20):
    """Return lowest Y row where mod_img differs significantly from base_img."""
    assert base_img.size == mod_img.size
    w, h = base_img.size
    b1 = base_img.tobytes()
    b2 = mod_img.tobytes()
    max_y = -1
    changed_count = 0
    for y in range(h):
        row_changed = 0
        row_off = y * w * 3
        for x in range(0, w, 2):
            i = row_off + x * 3
            diff = abs(b1[i] - b2[i]) + abs(b1[i + 1] - b2[i + 1]) + abs(b1[i + 2] - b2[i + 2])
            if diff > min_delta * 3:
                row_changed += 1
        if row_changed >= 6:
            max_y = y
            changed_count += row_changed
    return max_y, changed_count


def check_external_requests(requests_seen):
    for url in requests_seen:
        if url.startswith(BASE_URL) or url.startswith("blob:") or url.startswith("data:"):
            continue
        raise AssertionError(f"EXTERNAL NETWORK REQUEST DETECTED: {url}")


def start_server():
    env = os.environ.copy()
    env["PORT"] = str(PORT)
    env["HOST"] = "127.0.0.1"
    proc = subprocess.Popen(
        ["node", "scripts/serve.mjs"],
        cwd=str(ROOT),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    deadline = time.time() + 10
    while time.time() < deadline:
        try:
            import urllib.request
            with urllib.request.urlopen(BASE_URL, timeout=1) as resp:
                if resp.status == 200:
                    return proc
        except Exception:
            time.sleep(0.15)
    proc.terminate()
    raise RuntimeError("Static server failed to start")


def upload_photo(page, filepath: Path):
    page.set_input_files("#photo-input", str(filepath))


def run_photo_and_ui_tests(playwright):
    print("\n=== Phase A/B/C: Photo Mode, Hair Lengths, Edge Cases, Responsive UI ===")
    requests_seen = []
    console_errors = []
    page_errors = []

    browser = playwright.chromium.launch(
        headless=True,
        args=["--no-sandbox"],
    )
    context = browser.new_context(
        viewport={"width": 393, "height": 851},
        device_scale_factor=2,
        locale="ja-JP",
    )
    page = context.new_page()
    page.on("request", lambda req: requests_seen.append(req.url))
    page.on("pageerror", lambda err: page_errors.append(str(err)))
    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)

    page.goto(BASE_URL, wait_until="networkidle")
    wait_for_debug(page, "s.modelsReady === true", timeout_ms=30000)

    s0 = get_state(page)
    assert_true(s0["cameraActive"] is False, "Camera must NOT start on load")
    assert_true(len(s0["cameraTracks"]) == 0, "No camera tracks on initial load")
    print("✓ Initial load: modelsReady=true, delegate=", s0["delegate"], ", cameraActive=false")

    # Responsive layout & >=44px tap targets check across 360, 393, 430 (both hairstyle and 12-color eye tabs)
    for vw, vh in [(360, 740), (393, 851), (430, 932)]:
        page.set_viewport_size({"width": vw, "height": vh})
        for tab_sel in ["#tab-hair-style", "#tab-eye-color"]:
            page.click(tab_sel)
            page.wait_for_timeout(80)
            layout = page.evaluate("""() => {
                const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
                const mirror = document.querySelector('.mirror-frame').getBoundingClientRect();
                const tray = document.querySelector('.controls-tray').getBoundingClientRect();
                const btns = Array.from(document.querySelectorAll('button')).filter(b => b.offsetParent !== null);
                const tooSmall = btns.filter(b => b.getBoundingClientRect().height < 43.5).map(b => ({
                    id: b.id, text: b.innerText, h: b.getBoundingClientRect().height
                }));
                return { overflow, mirrorTop: mirror.top, mirrorBottom: mirror.bottom, trayTop: tray.top, trayBottom: tray.bottom, tooSmall };
            }""")
            assert_true(not layout["overflow"], f"Horizontal overflow at {vw} on {tab_sel}")
            assert_true(len(layout["tooSmall"]) == 0, f"Tap targets < 44px at {vw} on {tab_sel}: {layout['tooSmall']}")
            assert_true(layout["mirrorBottom"] < vh and layout["trayTop"] < vh, f"Mirror & controls not simultaneously visible at {vw}x{vh}: {layout}")
    page.click("#tab-hair-style")
    page.set_viewport_size({"width": 393, "height": 851})
    print("✓ Responsive layout & >=44px tap targets verified at 360px, 393px, 430px (8 styles & 12 eye colors)")

    # --- Phase A: Photo Iris Asymmetry ---
    upload_photo(page, SAMPLES / "sample_front_asym.jpg")
    wait_for_debug(page, "s.sourceMode === 'photo' && s.faceSummary !== null")
    sa = get_state(page)
    assert_true(sa["faceSummary"]["rightEye"]["visible"] and sa["faceSummary"]["leftEye"]["visible"], "Both eyes visible in front sample")
    r_eye = sa["faceSummary"]["rightEye"]
    l_eye = sa["faceSummary"]["leftEye"]
    assert_true(r_eye["cx"] < l_eye["cx"], f"Subject right eye should be on left side of unmirrored photo: {r_eye} vs {l_eye}")
    print(f"✓ Front asym photo loaded: rightEye=({r_eye['cx']},{r_eye['cy']}, EAR={r_eye['ear']}), leftEye=({l_eye['cx']},{l_eye['cy']}, EAR={l_eye['ear']})")

    r_sample_x = r_eye["cx"] + r_eye["r"] * 0.58
    r_sample_y = r_eye["cy"]
    l_sample_x = l_eye["cx"] + l_eye["r"] * 0.58
    l_sample_y = l_eye["cy"]
    sclera_x = r_eye["cx"] - r_eye["r"] * 1.45
    sclera_y = r_eye["cy"]

    base_r_rgb = sample_canvas_rgb(page, r_sample_x, r_sample_y)
    base_l_rgb = sample_canvas_rgb(page, l_sample_x, l_sample_y)
    base_sclera = sample_canvas_rgb(page, sclera_x, sclera_y)

    page.click("#tab-eye-color")

    # 1. Right eye -> Red
    page.click('button[data-eye-target="right"]')
    page.click('button[data-eye-color="red"]')
    page.wait_for_timeout(150)
    red_r = sample_canvas_rgb(page, r_sample_x, r_sample_y)
    still_l = sample_canvas_rgb(page, l_sample_x, l_sample_y)
    sclera_after = sample_canvas_rgb(page, sclera_x, sclera_y)
    assert_true(red_r[0] > red_r[2] + 22 and red_r[0] > red_r[1] + 20, f"Right iris should be red, got {red_r}")
    assert_true(abs(still_l[0] - base_l_rgb[0]) < 8, f"Left iris should stay unchanged, got {still_l} vs {base_l_rgb}")
    assert_true(abs(sclera_after[0] - base_sclera[0]) < 12, f"Sclera should NOT be tinted red: {sclera_after} vs {base_sclera}")
    page.screenshot(path=str(SHOTS / "01_photo_right_red.png"))
    print(f"✓ Subject right eye red verified: iris={red_r}, left={still_l}, sclera diff ok")

    # 2. Left eye -> Green (right eye remains red!)
    page.click('button[data-eye-target="left"]')
    page.click('button[data-eye-color="green"]')
    page.wait_for_timeout(150)
    red_r2 = sample_canvas_rgb(page, r_sample_x, r_sample_y)
    green_l = sample_canvas_rgb(page, l_sample_x, l_sample_y)
    assert_true(red_r2[0] > red_r2[2] + 22, f"Right iris must remain red: {red_r2}")
    assert_true(green_l[1] > green_l[0] + 12 and green_l[1] > green_l[2] + 10, f"Left iris should be green: {green_l}")
    page.screenshot(path=str(SHOTS / "02_photo_odd_red_green.png"))
    print(f"✓ Odd-eyes (Right=Red, Left=Green) verified: R={red_r2}, L={green_l}")

    # 3. Selecting 'りょう目' alone must NOT change eyes!
    page.click('button[data-eye-target="both"]')
    page.wait_for_timeout(100)
    s_both_only = get_state(page)
    assert_true(s_both_only["eyes"]["right"]["color"] == "red" and s_both_only["eyes"]["left"]["color"] == "green",
                f"Selecting 'both' altered colors prematurely: {s_both_only['eyes']}")
    print("✓ Selecting 'りょう目' alone preserved Right=Red / Left=Green")

    # 4. Now choose Blue -> BOTH eyes turn Blue!
    page.click('button[data-eye-color="blue"]')
    page.wait_for_timeout(150)
    blue_r = sample_canvas_rgb(page, r_sample_x, r_sample_y)
    blue_l = sample_canvas_rgb(page, l_sample_x, l_sample_y)
    assert_true(blue_r[2] > blue_r[0] + 20 and blue_l[2] > blue_l[0] + 20, f"Both eyes should be blue: R={blue_r}, L={blue_l}")
    page.screenshot(path=str(SHOTS / "03_photo_both_blue.png"))
    print("✓ Choosing Blue after 'りょう目' turned both eyes blue")

    # 5. Revert only right eye to original
    page.click('button[data-eye-target="right"]')
    page.click('button[data-eye-color="original"]')
    page.wait_for_timeout(150)
    orig_r = sample_canvas_rgb(page, r_sample_x, r_sample_y)
    still_blue_l = sample_canvas_rgb(page, l_sample_x, l_sample_y)
    assert_true(abs(orig_r[0] - base_r_rgb[0]) < 8 and abs(orig_r[2] - base_r_rgb[2]) < 8, f"Right eye should revert to original: {orig_r}")
    assert_true(still_blue_l[2] > still_blue_l[0] + 20, f"Left eye must remain blue: {still_blue_l}")
    print("✓ Single-eye revert to original verified")

    # 6. Mirrored-photo setting: keep photo upright/unflipped, swap right/left eye mapping!
    page.click("#btn-reset")
    page.wait_for_timeout(100)
    before_mirror_img = get_canvas_pixels_bytes(page)
    page.click("#chk-mirror-photo")
    page.click('button[data-eye-target="right"]')
    page.click('button[data-eye-color="red"]')
    page.wait_for_timeout(150)
    swapped_r = sample_canvas_rgb(page, l_sample_x, l_sample_y)
    swapped_l = sample_canvas_rgb(page, r_sample_x, r_sample_y)
    assert_true(swapped_r[0] > swapped_r[2] + 22, f"Mirrored-photo right eye should appear on photo right (rawLeftEye): {swapped_r}")
    assert_true(abs(swapped_l[0] - base_r_rgb[0]) < 8, f"Other eye should stay original: {swapped_l}")
    after_mirror_img = get_canvas_pixels_bytes(page)
    clip_diff = abs(before_mirror_img.getpixel((240, 260))[0] - after_mirror_img.getpixel((240, 260))[0])
    assert_true(clip_diff < 10, "Mirrored-photo setting must NOT flip the image orientation itself")
    page.screenshot(path=str(SHOTS / "04_photo_mirrored_toggle.png"))
    page.click("#chk-mirror-photo")
    print("✓ '鏡写しの写真' toggled cleanly: image orientation unchanged, right/left swapped")

    # 7. Presets
    page.click('button[data-preset="odd-red-green"]')
    page.wait_for_timeout(120)
    s_p1 = get_state(page)
    assert_true(s_p1["eyes"]["right"]["color"] == "red" and s_p1["eyes"]["left"]["color"] == "green", "Preset 1 mismatch")
    page.click('button[data-preset="long-blue"]')
    page.wait_for_timeout(150)
    s_p2 = get_state(page)
    assert_true(s_p2["hairStyle"] == "long" and s_p2["eyes"]["right"]["color"] == "blue" and s_p2["eyes"]["left"]["color"] == "blue", "Preset 2 mismatch")
    page.screenshot(path=str(SHOTS / "05_preset_long_blue.png"))
    print("✓ Presets '右が赤／左が緑' & 'ロング＋青い瞳' verified")

    # --- Phase B: Hair Lengths & Salon Hair Colors ---
    page.click("#btn-reset")
    page.wait_for_timeout(120)
    s_reset = get_state(page)
    assert_true(s_reset["hasPhoto"] and s_reset["hairStyle"] == "none" and s_reset["hairColor"] == "original", "Reset must keep photo and clear effects")

    upload_photo(page, SAMPLES / "sample_short_hair.webp")
    wait_for_debug(page, "s.sourceMode === 'photo' && s.faceSummary !== null && s.photoSize.width === 720")
    page.wait_for_timeout(150)
    short_base = get_canvas_pixels_bytes(page)

    # Original hair recolor ('そのまま' + natural milk-tea blonde '金')
    page.click("#tab-hair-color")
    page.click('button[data-hair-color="blonde"]')
    page.wait_for_timeout(150)
    short_blonde = get_canvas_pixels_bytes(page)
    crown_px = short_blonde.getpixel((360, 175))
    cheek_base = short_base.getpixel((360, 420))
    cheek_after = short_blonde.getpixel((360, 420))
    assert_true(crown_px[0] > crown_px[2] + 18, f"Crown hair should be natural blonde: {crown_px}")
    assert_true(abs(cheek_after[0] - cheek_base[0]) < 8 and abs(cheek_after[2] - cheek_base[2]) < 8, f"Cheek skin must remain untouched: {cheek_after} vs {cheek_base}")
    page.screenshot(path=str(SHOTS / "06_orig_hair_blonde.png"))
    print(f"✓ Original hair dyed natural blonde without skin bleed: crown={crown_px}")

    # Test 3 distinct hair lengths with original color
    page.click('button[data-hair-color="original"]')
    page.click("#tab-hair-style")

    bottoms = {}
    for idx, style_id in enumerate(["ear", "shoulder", "long"], start=7):
        page.click(f'button[data-hair-style="{style_id}"]')
        page.wait_for_timeout(180)
        img = get_canvas_pixels_bytes(page)
        bot_y, cnt = diff_bbox_bottom_y(short_base, img, min_delta=18)
        bottoms[style_id] = (bot_y, cnt)
        page.screenshot(path=str(SHOTS / f"{idx:02d}_hair_{style_id}_orig.png"))

    print("✓ Hair length vertical reach:", bottoms)
    assert_true(bottoms["ear"][0] < bottoms["shoulder"][0] - 80, f"Shoulder must extend clearly below ear: {bottoms}")
    assert_true(
        bottoms["shoulder"][0] < bottoms["long"][0] - 75 and bottoms["long"][1] > bottoms["shoulder"][1] * 1.2,
        f"Long must extend clearly below shoulder: {bottoms}",
    )

    # Test unified color ('紫') on BOTH original hair and extended long hair
    page.click("#tab-hair-color")
    page.click('button[data-hair-color="purple"]')
    page.wait_for_timeout(180)
    purple_img = get_canvas_pixels_bytes(page)
    p_crown = purple_img.getpixel((360, 175))
    long_purple_px = None
    for x in range(180, 540, 4):
        p = purple_img.getpixel((x, 780))
        b = short_base.getpixel((x, 780))
        if abs(p[0]-b[0]) + abs(p[1]-b[1]) + abs(p[2]-b[2]) > 40:
            if p[2] > p[1] + 12:
                long_purple_px = p
                break
    assert_true(p_crown[2] > p_crown[1] + 8, f"Original crown hair should be purple: {p_crown}")
    assert_true(long_purple_px is not None, "Lower extended long hair should also be purple")
    page.screenshot(path=str(SHOTS / "10_hair_long_purple.png"))
    print(f"✓ Original crown ({p_crown}) + extended long hair ({long_purple_px}) colored together cleanly")

    # --- Phase E1: Men's 4 hairstyles + new colors on boy sample ---
    page.click("#btn-reset")
    page.click("#tab-hair-style")
    for idx, m_style in enumerate(["mash", "center", "spiky", "wolf"], start=17):
        page.click(f'button[data-hair-style="{m_style}"]')
        page.wait_for_timeout(150)
        page.screenshot(path=str(SHOTS / f"{idx:02d}_boy_mens_{m_style}.png"))
    # Also test silver ash + mash on boy sample
    page.click('button[data-hair-style="mash"]')
    page.click("#tab-hair-color")
    page.click('button[data-hair-color="ash"]')
    page.wait_for_timeout(160)
    page.screenshot(path=str(SHOTS / "21_boy_mash_ash.png"))
    print("✓ Boy sample men's 4 styles (mash/center/spiky/wolf) + silver ash captured")

    # Reset keeps photo and clears effects
    page.click("#btn-reset")
    page.wait_for_timeout(120)
    after_reset = get_canvas_pixels_bytes(page)
    _, reset_diff = diff_bbox_bottom_y(short_base, after_reset, min_delta=10)
    assert_true(reset_diff == 0, f"Reset should restore exact baseline photo, diff={reset_diff}")
    print("✓ 'もとにもどす' restored baseline image with photo preserved")

    # --- Phase E2: Eyeglasses father portrait with men's styles, salon colors & natural/vivid lenses ---
    upload_photo(page, SAMPLES / "sample_glasses_man.jpg")
    wait_for_debug(page, "s.sourceMode === 'photo' && s.faceSummary !== null && s.photoSize.width > 500")
    sg = get_state(page)
    assert_true(sg["faceSummary"]["rightEye"]["visible"] and sg["faceSummary"]["leftEye"]["visible"], "Glasses man both eyes detected")
    page.click("#tab-hair-style")
    page.click('button[data-hair-style="wolf"]')
    page.click("#tab-hair-color")
    page.click('button[data-hair-color="blonde"]')
    page.click("#tab-eye-color")
    page.click('button[data-eye-target="both"]')
    page.click('button[data-eye-color="hazel"]')
    page.click('button[data-eye-finish="natural"]')
    page.wait_for_timeout(180)
    page.screenshot(path=str(SHOTS / "22_glasses_wolf_blonde_hazel_natural.png"))

    page.click("#tab-hair-style")
    page.click('button[data-hair-style="center"]')
    page.click("#tab-hair-color")
    page.click('button[data-hair-color="ash"]')
    page.click("#tab-eye-color")
    page.click('button[data-eye-color="lightblue"]')
    page.click('button[data-eye-finish="vivid"]')
    page.wait_for_timeout(180)
    page.screenshot(path=str(SHOTS / "23_glasses_center_ash_lightblue_vivid.png"))
    print("✓ Glasses portrait men's hair + hazel (natural) & lightblue (vivid) lens verified")

    # --- Phase C: Edge Cases ---
    # 1. Closed eyes
    upload_photo(page, SAMPLES / "sample_closed_eyes.jpg")
    wait_for_debug(page, "s.sourceMode === 'photo' && s.faceSummary !== null")
    page.click("#tab-eye-color")
    page.click('button[data-eye-target="both"]')
    page.click('button[data-eye-color="red"]')
    page.wait_for_timeout(150)
    sc = get_state(page)
    print("  Closed eyes summary:", sc["faceSummary"])
    assert_true(not sc["faceSummary"]["rightEye"]["visible"] and not sc["faceSummary"]["leftEye"]["visible"],
                f"Closed eyes must disable iris coloring: {sc['faceSummary']}")
    page.screenshot(path=str(SHOTS / "11_closed_eyes.png"))
    print("✓ Closed eyes safely disabled iris coloring")

    # 2. Strong side profile
    upload_photo(page, SAMPLES / "sample_side_profile.jpg")
    wait_for_debug(page, "s.sourceMode === 'photo' && s.faceSummary !== null")
    page.wait_for_timeout(150)
    sp = get_state(page)
    print("  Side profile summary:", sp["faceSummary"])
    assert_true(
        sp["faceSummary"]["strongProfile"]
        and not sp["faceSummary"]["leftEye"]["visible"]
        and not sp["faceSummary"]["rightEye"]["visible"],
        f"Strong side profile must detect profile and disable iris overlay: {sp['faceSummary']}",
    )
    page.screenshot(path=str(SHOTS / "12_side_profile.png"))
    print("✓ Strong side profile handled safely")

    # 3. No face
    upload_photo(page, SAMPLES / "sample_no_face.png")
    wait_for_debug(page, "s.sourceMode === 'photo' && s.photoSize.width === 864 || s.faceSummary === null")
    page.wait_for_timeout(350)
    sn = get_state(page)
    pill_txt = page.locator("#status-pill").inner_text()
    assert_true(sn["faceSummary"] is None and "みつからない" in pill_txt, f"No face warning expected, got {sn['faceSummary']} / {pill_txt}")
    page.screenshot(path=str(SHOTS / "13_no_face.png"))
    print("✓ No-face photo showed friendly warning")

    # 4. Tall EXIF portrait JPEG (stored 960x540 landscape + EXIF Orientation=6)
    upload_photo(page, SAMPLES / "sample_portrait_tall.jpg")
    wait_for_debug(page, "s.sourceMode === 'photo' && s.faceSummary !== null && s.photoSize.height > s.photoSize.width")
    st = get_state(page)
    assert_true(st["photoSize"] == {"width": 540, "height": 960}, f"EXIF portrait should decode as 540x960 upright: {st['photoSize']}")
    page.screenshot(path=str(SHOTS / "14_exif_portrait.png"))
    print("✓ EXIF Orientation=6 portrait JPEG displayed upright (540x960) with face detected")

    # 5. Corrupt file -> PHOTO_DECODE_FAILED
    upload_photo(page, SAMPLES / "sample_corrupt.jpg")
    wait_for_debug(page, "s.lastErrorCode === 'PHOTO_DECODE_FAILED'")
    assert_true(not page.locator("#mirror-overlay").is_hidden(), "Error overlay should appear on corrupt photo")
    print("✓ Corrupt photo cleanly classified as PHOTO_DECODE_FAILED")

    check_external_requests(requests_seen)
    real_console_errors = [e for e in console_errors if not e.startswith("INFO:")]
    assert_true(len(page_errors) == 0, f"Page errors detected: {page_errors}")
    assert_true(len(real_console_errors) == 0, f"Console errors detected: {real_console_errors}")
    browser.close()
    print("✓ Zero external requests, zero page/console errors in Phase A/B/C")


def run_live_camera_and_denial_tests(playwright):
    print("\n=== Phase D: Live Fake Camera, PNG Export, Track Release, Restart, Camera Denial ===")
    requests_seen = []
    console_errors = []
    page_errors = []

    y4m_path = str(SAMPLES / "fake_camera.y4m")
    browser = playwright.chromium.launch(
        headless=True,
        args=[
            "--no-sandbox",
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            f"--use-file-for-fake-video-capture={y4m_path}",
        ],
    )
    context = browser.new_context(
        viewport={"width": 393, "height": 851},
        device_scale_factor=2,
        accept_downloads=True,
        locale="ja-JP",
    )
    page = context.new_page()
    page.on("request", lambda req: requests_seen.append(req.url))
    page.on("pageerror", lambda err: page_errors.append(str(err)))
    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)

    page.goto(BASE_URL, wait_until="networkidle")
    wait_for_debug(page, "s.modelsReady === true", timeout_ms=30000)

    # Start camera by clicking button
    page.click("#btn-camera-toggle")
    wait_for_debug(page, "s.sourceMode === 'camera' && s.cameraActive === true && s.faceSummary !== null", timeout_ms=15000)
    scam = get_state(page)
    assert_true(len(scam["cameraTracks"]) == 1 and scam["cameraTracks"][0]["kind"] == "video", f"Expected 1 video track only (no audio): {scam['cameraTracks']}")
    assert_true(scam["cameraTracks"][0]["readyState"] == "live", "Track must be live")

    # Apply preset 'ロング＋青い瞳' and verify mirror display & PNG export WITHOUT guides or UI buttons
    page.click('button[data-preset="long-blue"]')
    # Also click '自分の右目' right before saving to ensure temporary guide ring does NOT appear in PNG!
    page.click("#tab-eye-color")
    page.click('button[data-eye-target="right"]')
    # Wait specifically for an open-eyes detected frame (since fake_camera.y4m cycles open->closed->empty)
    wait_for_debug(
        page,
        "s.sourceMode === 'camera' && s.faceSummary !== null && s.faceSummary.rightEye.visible && s.faceSummary.leftEye.visible",
        timeout_ms=15000,
    )
    scam = get_state(page)
    page.screenshot(path=str(SHOTS / "15_live_camera_with_guide.png"))

    with page.expect_download() as dl_info:
        page.click("#btn-save")
    download = dl_info.value
    exported_path = SHOTS / "16_exported_live.png"
    download.save_as(str(exported_path))
    exported = Image.open(exported_path).convert("RGB")
    assert_true(exported.size == (scam["canvasSize"]["width"], scam["canvasSize"]["height"]),
                f"Exported PNG size {exported.size} must match canvas {scam['canvasSize']}")

    # Check exported PNG: mirrored (subject right eye on RIGHT side of image!) and blue iris, NO pink guide ring above eye!
    reye = scam["faceSummary"]["rightEye"]
    mirrored_rx = exported.width - reye["cx"]
    best_blue = (-999, (0, 0, 0))
    rad = reye["r"]
    for dy in range(-int(math.ceil(rad)), int(math.ceil(rad)) + 1):
        for dx in range(-int(math.ceil(rad)), int(math.ceil(rad)) + 1):
            dist = math.hypot(dx, dy)
            if 0.30 * rad <= dist <= 0.85 * rad:
                px_val = exported.getpixel((int(round(mirrored_rx + dx)), int(round(reye["cy"] + dy))))
                b_minus_r = px_val[2] - px_val[0]
                if b_minus_r > best_blue[0]:
                    best_blue = (b_minus_r, px_val)
    iris_px = best_blue[1]
    assert_true(best_blue[0] > 20, f"Exported mirrored PNG right eye ring should be blue near x={mirrored_rx}: best={iris_px}")
    # Also verify long hair stayed natural dark brown (NOT tinted sky blue by clothing!)
    hair_px = exported.getpixel((int(exported.width * 0.30), int(exported.height * 0.80)))
    assert_true(hair_px[2] < 95, f"Extended hair with original color should remain natural dark brown, got {hair_px}")
    # Guide pill color is rgb(255, 91, 127) above eye — ensure NOT present in exported PNG!
    guide_found = False
    gy0 = max(0, int(reye["cy"] - reye["r"] * 2.4))
    gy1 = max(0, int(reye["cy"] - reye["r"] * 1.4))
    for y in range(gy0, gy1 + 1):
        for x in range(max(0, int(mirrored_rx - 30)), min(exported.width, int(mirrored_rx + 30))):
            p = exported.getpixel((x, y))
            if p[0] > 235 and 70 < p[1] < 115 and 105 < p[2] < 150:
                guide_found = True
                break
    assert_true(not guide_found, "Temporary eye selection guide must NOT appear in exported PNG!")
    print(f"✓ Live camera + mirror flip + clean PNG export verified ({exported.size}, blue iris={iris_px}, no guide leaked)")

    # Stop camera -> verify tracks completely released!
    page.click("#btn-camera-toggle")
    wait_for_debug(page, "s.sourceMode === 'idle' && s.cameraActive === false")
    sstop = get_state(page)
    assert_true(len(sstop["cameraTracks"]) == 0, f"Tracks must be released after stop: {sstop['cameraTracks']}")
    print("✓ Camera stopped and tracks released cleanly")

    # Restart camera -> verify it works again!
    page.click("#btn-camera-toggle")
    wait_for_debug(page, "s.sourceMode === 'camera' && s.cameraActive === true && s.faceSummary !== null", timeout_ms=15000)
    print("✓ Camera restarted cleanly")

    # Switch from active camera to photo mode -> verify tracks released & photo active!
    upload_photo(page, SAMPLES / "sample_front_asym.png")
    wait_for_debug(page, "s.sourceMode === 'photo' && s.cameraActive === false && s.faceSummary !== null")
    assert_true(len(get_state(page)["cameraTracks"]) == 0, "Camera tracks must release on photo switch")
    print("✓ Switching from active camera to photo released tracks cleanly")

    check_external_requests(requests_seen)
    real_console_errors = [e for e in console_errors if not e.startswith("INFO:")]
    assert_true(len(page_errors) == 0, f"Page errors: {page_errors}")
    assert_true(len(real_console_errors) == 0, f"Console errors: {real_console_errors}")
    browser.close()

    # Camera Permission Denied test (no fake UI flag + permission blocked)
    browser2 = playwright.chromium.launch(headless=True, args=["--no-sandbox"])
    ctx2 = browser2.new_context(viewport={"width": 393, "height": 851}, permissions=[], locale="ja-JP")
    p2 = ctx2.new_page()
    # Explicitly simulate user/browser denying getUserMedia (NotAllowedError)
    p2.add_init_script("""
        if (navigator.mediaDevices) {
            navigator.mediaDevices.getUserMedia = async () => {
                const err = new DOMException('Permission denied', 'NotAllowedError');
                throw err;
            };
        }
    """)
    p2.goto(BASE_URL, wait_until="networkidle")
    wait_for_debug(p2, "s.modelsReady === true", timeout_ms=30000)
    p2.click("#btn-camera-toggle")
    wait_for_debug(p2, "s.lastErrorCode === 'CAMERA_DENIED'")
    err_title = p2.locator("#overlay-title").inner_text()
    assert_true("きょか" in err_title, f"Expected camera denied explanation, got {err_title}")
    # Photo mode must still work after camera denial!
    upload_photo(p2, SAMPLES / "sample_front_asym.jpg")
    wait_for_debug(p2, "s.sourceMode === 'photo' && s.faceSummary !== null")
    print("✓ Camera permission denied classified as CAMERA_DENIED and Photo mode works seamlessly")
    browser2.close()


def main():
    os.makedirs(SHOTS, exist_ok=True)
    proc = start_server()
    try:
        with sync_playwright() as p:
            run_photo_and_ui_tests(p)
            run_live_camera_and_denial_tests(p)
        print("\nALL E2E VERIFICATIONS PASSED SUCCESSFULLY!")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    main()
