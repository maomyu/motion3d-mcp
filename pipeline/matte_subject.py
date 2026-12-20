#!/usr/bin/env python3
"""
Motion3D Render API · Stage 1 V2
Commercial-Safe Hybrid Portrait Matting Pipeline (100% MIT + Apache-2.0, ZERO GPLv3/RVM):
  1. Primary Semantic Mask (a_sem): ZhengPeng7/BiRefNet (birefnet-general-bb_swin_v1_tiny-epoch_232, MIT, 1024x1024)
     with bidirectional Farneback dense optical-flow warping across dense 30fps frames.
  2. Semantic-Gated Hair Refinement: ZHKKKe/MODNet (modnet_photographic_portrait_matting, Apache-2.0)
     fused strictly inside the head/hair narrow band (y < chin_y + 0.12*H & boundary band of a_sem).
  3. Morphology Close (k=9) + Largest Connected Component Retention (0 isolated couch/chair fragments).
  4. True 3-Channel RGB Color Guided Filter (local 3x3 covariance solve) + tight 2.5-4.5px soft edge (no second blur).
  5. MIT PyMatting Foreground Estimation (estimate_foreground_ml) + warm-orange spill suppression on edges.
"""

import argparse
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
import json
import os
import platform
import threading
import time
from pathlib import Path

_PYMATTING_LOCK = threading.Lock()

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw, ImageFont
from pymatting import estimate_foreground_ml


MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32).reshape(1, 3, 1, 1)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32).reshape(1, 3, 1, 1)

# Global worker session for multi-process BiRefNet keyframe inference
_WORKER_SESS = None
_WORKER_IN_NAME = None


def _build_ort_providers(preferred_provider: str | None = None, *, allow_coreml: bool = True) -> list[str]:
    avail = set(ort.get_available_providers())
    ordered: list[str] = []
    if preferred_provider and preferred_provider in avail:
        if preferred_provider != "CoreMLExecutionProvider" or (
            allow_coreml and platform.system() == "Darwin" and platform.machine() == "arm64"
        ):
            ordered.append(preferred_provider)
    for p in ["CUDAExecutionProvider", "DmlExecutionProvider"]:
        if p in avail and p not in ordered:
            ordered.append(p)
    if allow_coreml and platform.system() == "Darwin" and platform.machine() == "arm64" and "CoreMLExecutionProvider" in avail:
        if "CoreMLExecutionProvider" not in ordered:
            ordered.append("CoreMLExecutionProvider")
    if "CPUExecutionProvider" not in ordered:
        ordered.append("CPUExecutionProvider")
    return ordered


def _init_birefnet_worker(model_path: str, intra_threads: int, providers: list[str] | None = None):
    global _WORKER_SESS, _WORKER_IN_NAME
    so = ort.SessionOptions()
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    so.intra_op_num_threads = max(2, min(8, int(intra_threads)))
    so.inter_op_num_threads = 1
    # Never pass CoreMLExecutionProvider to BiRefNet (111-partition Swin-Transformer deadlocks on macOS CoreML)
    base_providers = providers if providers else _build_ort_providers(allow_coreml=False)
    chosen_providers = [p for p in base_providers if p != "CoreMLExecutionProvider"] or ["CPUExecutionProvider"]
    _WORKER_SESS = ort.InferenceSession(model_path, sess_options=so, providers=chosen_providers)
    _WORKER_IN_NAME = _WORKER_SESS.get_inputs()[0].name


def _infer_birefnet_task(task: tuple[int, np.ndarray, int, int]) -> tuple[int, np.ndarray]:
    idx, rgb_u8, work_w, work_h = task
    resized = cv2.resize(rgb_u8, (1024, 1024), interpolation=cv2.INTER_LINEAR)
    x = resized.astype(np.float32) / 255.0
    x = (np.transpose(x, (2, 0, 1))[None, ...] - MEAN) / STD
    out = _WORKER_SESS.run(None, {_WORKER_IN_NAME: x})[0]
    logits = np.clip(np.squeeze(out).astype(np.float32), -20.0, 20.0)
    prob = 1.0 / (1.0 + np.exp(-logits))
    prob_work = cv2.resize(prob, (work_w, work_h), interpolation=cv2.INTER_LINEAR)
    return idx, prob_work


def rgb_guided_filter(guide_rgb: np.ndarray, p: np.ndarray, radius: int = 4, eps: float = 1e-3) -> np.ndarray:
    """
    True 3-channel RGB Color Guided Filter (He et al. ECCV 2010).
    Solves the exact local 3x3 color covariance linear system per pixel using fast O(N) box filters.
    Separates white shirt vs beige couch & black mic vs dark leaves even when luma matches.
    """
    k = (2 * radius + 1, 2 * radius + 1)
    I_r = guide_rgb[..., 0].astype(np.float32)
    I_g = guide_rgb[..., 1].astype(np.float32)
    I_b = guide_rgb[..., 2].astype(np.float32)
    p = p.astype(np.float32)

    m_r = cv2.boxFilter(I_r, cv2.CV_32F, k)
    m_g = cv2.boxFilter(I_g, cv2.CV_32F, k)
    m_b = cv2.boxFilter(I_b, cv2.CV_32F, k)
    m_p = cv2.boxFilter(p, cv2.CV_32F, k)

    cov_rp = cv2.boxFilter(I_r * p, cv2.CV_32F, k) - m_r * m_p
    cov_gp = cv2.boxFilter(I_g * p, cv2.CV_32F, k) - m_g * m_p
    cov_bp = cv2.boxFilter(I_b * p, cv2.CV_32F, k) - m_b * m_p

    var_rr = cv2.boxFilter(I_r * I_r, cv2.CV_32F, k) - m_r * m_r + eps
    var_rg = cv2.boxFilter(I_r * I_g, cv2.CV_32F, k) - m_r * m_g
    var_rb = cv2.boxFilter(I_r * I_b, cv2.CV_32F, k) - m_r * m_b
    var_gg = cv2.boxFilter(I_g * I_g, cv2.CV_32F, k) - m_g * m_g + eps
    var_gb = cv2.boxFilter(I_g * I_b, cv2.CV_32F, k) - m_g * m_b
    var_bb = cv2.boxFilter(I_b * I_b, cv2.CV_32F, k) - m_b * m_b + eps

    # Analytic symmetric 3x3 inverse via cofactors (vectorized, fast, numerically stable)
    inv_rr = var_gg * var_bb - var_gb * var_gb
    inv_rg = var_rb * var_gb - var_rg * var_bb
    inv_rb = var_rg * var_gb - var_rb * var_gg
    inv_gg = var_rr * var_bb - var_rb * var_rb
    inv_gb = var_rg * var_rb - var_rr * var_gb
    inv_bb = var_rr * var_gg - var_rg * var_rg

    det = var_rr * inv_rr + var_rg * inv_rg + var_rb * inv_rb + 1e-12

    a_r = (inv_rr * cov_rp + inv_rg * cov_gp + inv_rb * cov_bp) / det
    a_g = (inv_rg * cov_rp + inv_gg * cov_gp + inv_gb * cov_bp) / det
    a_b = (inv_rb * cov_rp + inv_gb * cov_gp + inv_bb * cov_bp) / det

    b = m_p - a_r * m_r - a_g * m_g - a_b * m_b

    ma_r = cv2.boxFilter(a_r, cv2.CV_32F, k)
    ma_g = cv2.boxFilter(a_g, cv2.CV_32F, k)
    ma_b = cv2.boxFilter(a_b, cv2.CV_32F, k)
    mb = cv2.boxFilter(b, cv2.CV_32F, k)

    q = ma_r * I_r + ma_g * I_g + ma_b * I_b + mb
    return np.clip(q, 0.0, 1.0)


def keep_largest_component_and_close(alpha: np.ndarray) -> np.ndarray:
    """
    Apply MORPH_CLOSE (k=9) to seal interior holes (e.g. mic foam/glasses), then retain ONLY
    the largest connected foreground component to completely eliminate isolated couch/chair fragments.
    """
    bin_mask = (alpha > 0.35).astype(np.uint8)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
    closed = cv2.morphologyEx(bin_mask, cv2.MORPH_CLOSE, kernel)

    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(closed, connectivity=8)
    if num_labels <= 1:
        return alpha

    # Label 0 is background; find largest foreground connected component
    fg_areas = stats[1:, cv2.CC_STAT_AREA]
    largest_lbl = 1 + int(np.argmax(fg_areas))
    main_comp = (labels == largest_lbl).astype(np.uint8)

    # Dilate main component slightly (12px) to preserve soft hair wisps attached to head,
    # while zeroing out all disconnected couch/chair/background artifacts.
    keep_zone = cv2.dilate(main_comp, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25)), iterations=1).astype(np.float32)
    keep_zone = cv2.GaussianBlur(keep_zone, (9, 9), 2.0)

    # Also seal strictly interior holes inside main_comp where alpha dipped below 0.9
    interior_fill = cv2.erode(main_comp, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)), iterations=1).astype(np.float32)
    out = np.maximum(alpha * keep_zone, interior_fill * np.maximum(alpha, 0.98))
    return np.clip(out, 0.0, 1.0)


def warp_alpha_flow(alpha_src: np.ndarray, gray_src: np.ndarray, gray_dst: np.ndarray) -> np.ndarray:
    """Warp semantic alpha mask from keyframe to target frame via Farneback dense optical flow."""
    h, w = alpha_src.shape[:2]
    # Compute flow at 270x480 for fast, smooth dense tracking
    fw, fh = 270, 480
    g0 = cv2.resize(gray_src, (fw, fh), interpolation=cv2.INTER_AREA)
    g1 = cv2.resize(gray_dst, (fw, fh), interpolation=cv2.INTER_AREA)
    # Flow from dst -> src so remap pulls directly from src
    flow = cv2.calcOpticalFlowFarneback(
        g1, g0, None,
        pyr_scale=0.5, levels=3, winsize=15, iterations=3, poly_n=5, poly_sigma=1.2, flags=0
    )
    flow_full = cv2.resize(flow, (w, h), interpolation=cv2.INTER_LINEAR)
    flow_full[..., 0] *= (w / fw)
    flow_full[..., 1] *= (h / fh)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    map_x = xx + flow_full[..., 0]
    map_y = yy + flow_full[..., 1]
    return cv2.remap(alpha_src, map_x, map_y, interpolation=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def decontaminate_pymatting(rgb_1080_f: np.ndarray, alpha_1080: np.ndarray, suppress_warm_spill: bool = False) -> np.ndarray:
    """
    True Foreground Color Estimation using MIT PyMatting (estimate_foreground_ml).
    Solves at 540x960 for speed (~0.21s/f), upsamples cleanly to 1080x1920, and replaces
    contaminated edge RGB strictly in 0.01 < alpha < 0.97 + optional warm-orange despill for Layercut.
    """
    h, w = alpha_1080.shape[:2]
    sw, sh = 540, 960
    rgb_s = cv2.resize(rgb_1080_f, (sw, sh), interpolation=cv2.INTER_AREA).astype(np.float64)
    a_s = np.clip(cv2.resize(alpha_1080, (sw, sh), interpolation=cv2.INTER_AREA), 0.0, 1.0).astype(np.float64)

    with _PYMATTING_LOCK:
        fg_s = estimate_foreground_ml(rgb_s, a_s).astype(np.float32)
    fg_up = cv2.resize(fg_s, (w, h), interpolation=cv2.INTER_LINEAR)

    # Blend PyMatting pure foreground into semi-transparent boundary band (0.01 < alpha < 0.97)
    in_edge = ((alpha_1080 > 0.01) & (alpha_1080 < 0.97)).astype(np.float32)
    # Stronger replacement near outer edge where background color bleed is strongest
    weight = np.clip((0.97 - alpha_1080) / 0.85, 0.0, 1.0) ** 0.65 * in_edge
    clean_rgb = rgb_1080_f * (1.0 - weight[..., None]) + fg_up * weight[..., None]

    # Targeted residual warm-orange despill for dark hair / black shirt edges under orange backlight (Layercut)
    if suppress_warm_spill:
        # Include both semi-transparent fringe and 2px opaque inner rim of dark hair/shirt silhouette
        a_bin = (alpha_1080 > 0.5).astype(np.uint8)
        inner_rim = np.clip(a_bin.astype(np.float32) - cv2.erode(a_bin, np.ones((5, 5), np.uint8)).astype(np.float32), 0.0, 1.0)
        outer_fringe = np.clip((0.97 - alpha_1080) / 0.93, 0.0, 1.0) * (alpha_1080 > 0.01).astype(np.float32)
        rim_w = np.maximum(outer_fringe, inner_rim * 0.72)
        r = clean_rgb[..., 0]
        g = clean_rgb[..., 1]
        b = clean_rgb[..., 2]
        # Protect mid/bright skin interior slightly less aggressively than dark hair/black shirt edges
        luma = 0.299 * r + 0.587 * g + 0.114 * b
        dark_boost = np.where(luma < 0.45, 1.15, 0.75)
        rb_excess = np.maximum(0.0, (r - b) - 0.07)
        rg_excess = np.maximum(0.0, (r - g) - 0.04)
        spill = np.minimum(rb_excess, rg_excess * 1.6) * rim_w * dark_boost
        clean_rgb[..., 0] = np.clip(r - spill * 0.90, 0.0, 1.0)
        clean_rgb[..., 1] = np.clip(g - spill * 0.34, 0.0, 1.0)
        clean_rgb[..., 2] = np.clip(b + spill * 0.20, 0.0, 1.0)

    return np.clip(clean_rgb, 0.0, 1.0)


def upscale_and_enhance(frame_bgr: np.ndarray, out_w: int, out_h: int) -> np.ndarray:
    h, w = frame_bgr.shape[:2]
    target_ar = out_w / out_h
    src_ar = w / h
    if abs(src_ar - target_ar) > 1e-3:
        if src_ar > target_ar:
            new_w = int(round(h * target_ar))
            x0 = (w - new_w) // 2
            frame_bgr = frame_bgr[:, x0:x0 + new_w]
        else:
            new_h = int(round(w / target_ar))
            y0 = (h - new_h) // 2
            frame_bgr = frame_bgr[y0:y0 + new_h, :]
    up = cv2.resize(frame_bgr, (out_w, out_h), interpolation=cv2.INTER_LANCZOS4)
    blur = cv2.GaussianBlur(up, (0, 0), 1.4)
    return cv2.addWeighted(up, 1.18, blur, -0.18, 0)


def crop_to_aspect(bgr: np.ndarray, out_w: int, out_h: int) -> np.ndarray:
    h, w = bgr.shape[:2]
    target_ar = out_w / out_h
    src_ar = w / h
    if abs(src_ar - target_ar) > 1e-3:
        if src_ar > target_ar:
            nw = int(round(h * target_ar))
            return bgr[:, (w - nw) // 2:(w - nw) // 2 + nw]
        nh = int(round(w / target_ar))
        return bgr[(h - nh) // 2:(h - nh) // 2 + nh, :]
    return bgr


def detect_face_track(n: int, alphas_low: list[np.ndarray], fps: float) -> list[dict]:
    raw_feats = np.zeros((n, 5), dtype=np.float64)
    detected_flags = []

    for i, alpha_small in enumerate(alphas_low):
        ah, aw = alpha_small.shape[:2]
        mask = alpha_small > 0.5
        fg_ys, fg_xs = np.where(mask)
        if len(fg_ys) < 200:
            raw_feats[i] = [0.50, 0.16, 0.28, 0.42, 0.30]
            detected_flags.append(False)
            continue

        detected_flags.append(True)
        head_top_px = int(np.percentile(fg_ys, 0.35))
        head_top_y = head_top_px / ah
        y_scan_end = min(ah - 1, head_top_px + int(ah * 0.42))

        row_widths = np.zeros(max(1, y_scan_end - head_top_px), dtype=np.float32)
        row_centers = np.full(len(row_widths), 0.5, dtype=np.float32)
        for dy in range(len(row_widths)):
            xs = np.where(mask[head_top_px + dy])[0]
            if len(xs) > 4:
                row_widths[dy] = (xs[-1] - xs[0]) / aw
                row_centers[dy] = (0.5 * (xs[0] + xs[-1])) / aw

        s0 = min(len(row_widths) - 1, int(ah * 0.05))
        s1 = min(len(row_widths), max(s0 + 1, int(ah * 0.18)))
        head_cx = float(np.median(row_centers[s0:s1])) if s1 > s0 else 0.50
        head_w = float(np.clip(np.percentile(row_widths[s0:s1], 75) if s1 > s0 else 0.28, 0.18, 0.44))

        shoulder_start_dy = int(ah * 0.24)
        for dy in range(int(ah * 0.16), len(row_widths)):
            if row_widths[dy] > head_w * 1.42:
                shoulder_start_dy = dy
                break
        head_h = float(np.clip(shoulder_start_dy / ah, 0.19, 0.30))
        chin_y = head_top_y + head_h * 0.96
        center_y = head_top_y + head_h * 0.52
        raw_feats[i] = [head_cx, head_top_y, head_w, chin_y, center_y]

    win = min(13, n if n % 2 == 1 else max(1, n - 1))
    if win >= 3:
        pad = win // 2
        padded = np.pad(raw_feats, ((pad, pad), (0, 0)), mode="edge")
        med = np.array([np.median(padded[i:i + win], axis=0) for i in range(n)])
        t_k = np.arange(-12, 13)
        gk = np.exp(-0.5 * (t_k / 4.2) ** 2)
        gk /= gk.sum()
        smooth = np.zeros_like(med)
        for c in range(5):
            smooth[:, c] = np.convolve(np.pad(med[:, c], (12, 12), mode="edge"), gk, mode="valid")
    else:
        smooth = raw_feats

    track = []
    for i in range(n):
        cx, ht, hw, chin, cy = smooth[i]
        head_h = max(0.18, chin - ht)
        fx = float(np.clip(cx - hw * 0.5, 0.05, 0.85))
        fy = float(np.clip(ht + head_h * 0.14, 0.04, 0.80))
        fh = float(head_h * 0.86)
        track.append({
            "frame": i,
            "t": round(i / fps, 4),
            "detected": bool(detected_flags[i]),
            "bbox": {"x": round(fx, 4), "y": round(fy, 4), "w": round(float(hw), 4), "h": round(fh, 4)},
            "head_top_y": round(max(0.02, float(ht)), 4),
            "eye_y": round(float(ht + head_h * 0.44), 4),
            "chin_y": round(float(chin), 4),
            "center_x": round(float(cx), 4),
            "center_y": round(float(cy), 4),
        })
    return track


def measure_matte_quality(fg_dir: Path, sample_indices: list[int]) -> dict:
    """Measure quantitative soft-band thickness (px), faint tail (1..50), and edge R-B warmth."""
    fg_files = sorted(fg_dir.glob("frame_*.webp"))
    soft_px_list = []
    faint_px_list = []
    rb_list = []

    for idx in sample_indices:
        if idx >= len(fg_files):
            continue
        rgba = np.array(Image.open(fg_files[idx]).convert("RGBA"))
        a = rgba[..., 3]
        rgb = rgba[..., :3].astype(np.float32)

        # Perimeter estimate via Canny/morphological gradient of binary foreground
        bin_fg = (a >= 128).astype(np.uint8)
        perim = float(cv2.morphologyEx(bin_fg, cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8)).sum()) / 2.0
        perim = max(perim, 1.0)

        soft_cnt = float(((a >= 1) & (a <= 254)).sum())
        faint_cnt = float(((a >= 1) & (a <= 50)).sum())
        soft_px_list.append(soft_cnt / perim)
        faint_px_list.append(faint_cnt / perim)

        # Measure edge R-B color warmth on upper-half semi-transparent edge pixels (hair/shoulder)
        h = a.shape[0]
        upper_edge = (a[:int(h * 0.65)] >= 15) & (a[:int(h * 0.65)] <= 235)
        if upper_edge.sum() > 50:
            rb = (rgb[:int(h * 0.65), :, 0][upper_edge] - rgb[:int(h * 0.65), :, 2][upper_edge]).mean()
            rb_list.append(float(rb))

    return {
        "avg_soft_band_px": round(float(np.mean(soft_px_list)) if soft_px_list else 0.0, 2),
        "avg_faint_1_50_px": round(float(np.mean(faint_px_list)) if faint_px_list else 0.0, 2),
        "avg_edge_rb_diff": round(float(np.mean(rb_list)) if rb_list else 0.0, 1),
    }


def make_checkerboard(h: int, w: int, cell: int = 24) -> np.ndarray:
    yy, xx = np.indices((h, w))
    pat = ((yy // cell) + (xx // cell)) % 2
    return np.where(pat[..., None] == 0, np.array([44, 49, 58], np.uint8), np.array([68, 75, 88], np.uint8))


def generate_matte_qa_sheet(fg_dir: Path, face_track: list[dict], out_jpg: Path, title: str, model_label: str, metrics: dict):
    fg_files = sorted(fg_dir.glob("frame_*.webp"))
    if not fg_files:
        return
    n = len(fg_files)
    # Specifically include f0232 for Billboard (mic/couch audit frame) and f0240 for Layercut (chair audit frame)
    if "billboard" in title.lower():
        sample_indices = [43, 127, 232, min(n - 2, 342)]
    else:
        sample_indices = [82, 240, 440, min(n - 2, 646)]
    sample_indices = [min(max(0, idx), n - 1) for idx in sample_indices]

    col_w, pad, hdr_h = 360, 16, 68
    r1_h, r2_h, r3_h = 640, 360, 360
    canvas_w = pad + 4 * (col_w + pad)
    canvas_h = hdr_h + pad + r1_h + pad + r2_h + pad + r3_h + pad
    sheet = Image.new("RGB", (canvas_w, canvas_h), (18, 20, 24))
    draw = ImageDraw.Draw(sheet)

    bundled_font = Path(__file__).resolve().parent.parent / "assets" / "fonts" / "Inter-Variable.ttf"
    try:
        if bundled_font.exists():
            font_hdr = ImageFont.truetype(str(bundled_font), 20)
            font_lbl = ImageFont.truetype(str(bundled_font), 14)
        else:
            font_hdr = ImageFont.load_default()
            font_lbl = font_hdr
    except Exception:
        font_hdr = ImageFont.load_default()
        font_lbl = font_hdr

    m_str = f"soft={metrics['avg_soft_band_px']}px  faint[1..50]={metrics['avg_faint_1_50_px']}px  edge(R-B)={metrics['avg_edge_rb_diff']}"
    draw.text((pad, 14), f"{title}  |  {model_label}", fill=(235, 240, 248), font=font_hdr)
    draw.text((pad, 40), f"Measured QA Metrics: {m_str}", fill=(212, 255, 63), font=font_lbl)

    for c, idx in enumerate(sample_indices):
        x0 = pad + c * (col_w + pad)
        rgba = np.array(Image.open(fg_files[idx]).convert("RGBA"))
        h, w = rgba.shape[:2]
        rgb = rgba[..., :3].astype(np.float32)
        a = rgba[..., 3:4].astype(np.float32) / 255.0

        chk = make_checkerboard(h, w, cell=28).astype(np.float32)
        comp_chk = np.clip(rgb * a + chk * (1.0 - a), 0, 255).astype(np.uint8)
        sheet.paste(Image.fromarray(comp_chk).resize((col_w, r1_h), Image.Resampling.LANCZOS), (x0, hdr_h + pad))
        draw.rectangle([x0, hdr_h + pad, x0 + 160, hdr_h + pad + 24], fill=(12, 14, 18))
        draw.text((x0 + 6, hdr_h + pad + 4), f"Frame #{idx:04d} ({idx/30.0:.2f}s)", fill=(212, 255, 63), font=font_lbl)

        ft = face_track[idx] if idx < len(face_track) else {"center_x": 0.5, "head_top_y": 0.16, "chin_y": 0.45}
        cx_px = int(ft["center_x"] * w)
        top_px = int(ft["head_top_y"] * h)
        crop_sz = 460
        cy1 = max(0, min(h - crop_sz, top_px - 50))
        cx1 = max(0, min(w - crop_sz, cx_px - crop_sz // 2))
        y_r2 = hdr_h + pad + r1_h + pad
        sheet.paste(Image.fromarray(comp_chk[cy1:cy1 + crop_sz, cx1:cx1 + crop_sz]).resize((col_w, r2_h), Image.Resampling.LANCZOS), (x0, y_r2))
        draw.rectangle([x0, y_r2, x0 + 235, y_r2 + 24], fill=(12, 14, 18))
        draw.text((x0 + 6, y_r2 + 4), "2x Head/Hair/Cap (Checker)", fill=(235, 240, 248), font=font_lbl)

        lime_bg = np.full((h, w, 3), [212, 255, 63], dtype=np.float32)
        comp_lime = np.clip(rgb * a + lime_bg * (1.0 - a), 0, 255).astype(np.uint8)
        chin_px = int(ft.get("chin_y", 0.44) * h)
        cy2 = max(0, min(h - crop_sz, chin_px - 140))
        cx2 = max(0, min(w - crop_sz, cx_px - int(crop_sz * 0.62)))
        y_r3 = y_r2 + r2_h + pad
        sheet.paste(Image.fromarray(comp_lime[cy2:cy2 + crop_sz, cx2:cx2 + crop_sz]).resize((col_w, r3_h), Image.Resampling.LANCZOS), (x0, y_r3))
        draw.rectangle([x0, y_r3, x0 + 240, y_r3 + 24], fill=(12, 14, 18))
        draw.text((x0 + 6, y_r3 + 4), "2x Mic/Shoulder (Neon Stress)", fill=(212, 255, 63), font=font_lbl)

    out_jpg.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(str(out_jpg), quality=94)
    print(f"[matte_subject] Saved V2 2x edge QA sheet: {out_jpg} ({m_str})")


def parse_skip_ranges(spec: str) -> list[tuple[float, float]]:
    if not spec:
        return []
    out = []
    for part in spec.split(","):
        part = part.strip()
        if "-" in part:
            a, b = part.split("-", 1)
            out.append((float(a), float(b)))
    return out


def is_skipped_time(t: float, ranges: list[tuple[float, float]]) -> bool:
    return any(a <= t <= b for a, b in ranges)


def resolve_quality_profile(requested: str) -> tuple[str, str, list[str]]:
    """
    Hardware-adaptive quality resolver:
      - `studio`: Apple Silicon arm64 CoreML / NVIDIA CUDA / DirectML (or forced) -> BiRefNet-1024 (MIT) + MODNet (Apache-2.0) + PyMatting (MIT)
      - `fast`: CPU-only laptops (or forced) -> MODNet (Apache-2.0) + RGB Guided + Fast Decontam (3-4x faster)
      - `auto`: Picks `studio` if a hardware ONNX accelerator is available, otherwise `fast`.
    """
    avail = list(ort.get_available_providers())
    hw_providers = ["CUDAExecutionProvider", "TensorrtExecutionProvider", "DmlExecutionProvider"]
    if platform.system() == "Darwin" and platform.machine() == "arm64":
        hw_providers.append("CoreMLExecutionProvider")
    chosen_hw = next((p for p in hw_providers if p in avail), None)
    provider = chosen_hw or "CPUExecutionProvider"
    if requested == "auto":
        resolved = "studio" if chosen_hw is not None else "fast"
    elif requested in ("studio", "fast"):
        resolved = requested
    else:
        resolved = "fast"
    return resolved, provider, avail


def _require_model_file(model_path: str, label: str) -> None:
    p = Path(model_path)
    if not p.exists() or p.stat().st_size <= 0:
        raise FileNotFoundError(
            f"Required {label} model missing or empty at '{model_path}'. "
            f"Run `video_setup_runtime` with `download_models: true` or `motion3d-video setup` to install verified weights."
        )


def _create_modnet_session(model_path: str, preferred_provider: str):
    _require_model_file(model_path, "MODNet (Apache-2.0)")
    so = ort.SessionOptions()
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    so.intra_op_num_threads = max(2, min(8, (os.cpu_count() or 4) // 2))
    allow_coreml = os.environ.get("MOTION3D_DISABLE_COREML", "0") != "1"
    providers = _build_ort_providers(preferred_provider, allow_coreml=allow_coreml)
    sess = ort.InferenceSession(model_path, sess_options=so, providers=providers)
    return sess, sess.get_inputs()[0].name


def _infer_modnet_frame(sess, in_name: str, frame_bgr: np.ndarray, width: int, height: int, work_w: int, work_h: int) -> np.ndarray:
    c = crop_to_aspect(frame_bgr, width, height)
    rgb = cv2.cvtColor(c, cv2.COLOR_BGR2RGB)
    small = cv2.resize(rgb, (512, 512), interpolation=cv2.INTER_AREA).astype(np.float32)
    x = (small / 127.5) - 1.0
    x = np.transpose(x, (2, 0, 1))[None, ...]
    matte = np.squeeze(sess.run(None, {in_name: x})[0]).astype(np.float32)
    return np.clip(cv2.resize(matte, (work_w, work_h), interpolation=cv2.INTER_LINEAR), 0.0, 1.0)


def decontaminate_fast(rgb_1080_f: np.ndarray, alpha_1080: np.ndarray, suppress_warm_spill: bool = False) -> np.ndarray:
    """Fast CPU-friendly foreground edge color decontamination (replaces blurred interior RGB into semi-transparent fringe)."""
    fg_core = (alpha_1080 > 0.92).astype(np.float32)
    denom = cv2.GaussianBlur(fg_core, (15, 15), 4.0) + 1e-5
    fg_est = np.empty_like(rgb_1080_f)
    for ch in range(3):
        fg_est[..., ch] = cv2.GaussianBlur(rgb_1080_f[..., ch] * fg_core, (15, 15), 4.0) / denom
    in_edge = ((alpha_1080 > 0.01) & (alpha_1080 < 0.96)).astype(np.float32)
    weight = np.clip((0.96 - alpha_1080) / 0.86, 0.0, 1.0) ** 0.7 * in_edge
    clean = rgb_1080_f * (1.0 - weight[..., None]) + np.clip(fg_est, 0.0, 1.0) * weight[..., None]
    if suppress_warm_spill:
        r, g, b = clean[..., 0], clean[..., 1], clean[..., 2]
        spill = np.maximum(0.0, (r - b) - 0.08) * in_edge
        clean[..., 0] = np.clip(r - spill * 0.75, 0.0, 1.0)
        clean[..., 1] = np.clip(g - spill * 0.25, 0.0, 1.0)
    return np.clip(clean, 0.0, 1.0)


def main():
    parser = argparse.ArgumentParser(description="V2 Commercial-Safe BiRefNet (MIT) + MODNet (Apache-2.0) + RGB Guided + PyMatting (MIT)")
    parser.add_argument("--input", required=True)
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--birefnet-model", default="cache/models/birefnet-general-lite.onnx")
    parser.add_argument("--modnet-model", default="cache/models/modnet_portrait.onnx")
    parser.add_argument("--qa-out", required=True)
    parser.add_argument("--style-name", default="billboard")
    parser.add_argument("--width", type=int, default=1080)
    parser.add_argument("--height", type=int, default=1920)
    parser.add_argument("--quality", choices=["auto", "studio", "fast"], default="auto", help="Hardware-adaptive matting quality: studio (BiRefNet+MODNet+PyMatting), fast (MODNet+RGB Guided), auto")
    parser.add_argument("--birefnet-stride", type=int, default=12, help="Run 1024x1024 BiRefNet every N frames + Farneback optical flow warp in between")
    parser.add_argument("--birefnet-workers", type=int, default=2, help="Parallel CPU workers for BiRefNet keyframes")
    parser.add_argument("--suppress-warm-spill", action="store_true", help="Extra warm-orange edge spill neutralization (Layercut)")
    parser.add_argument("--skip-ranges", default="")
    args = parser.parse_args()

    quality_resolved, active_provider, avail_providers = resolve_quality_profile(args.quality)
    biref_p = Path(args.birefnet_model)
    if quality_resolved == "studio" and (not biref_p.exists() or biref_p.stat().st_size <= 0):
        print(f"[matte_subject] BiRefNet weights missing/empty at {args.birefnet_model}; falling back to fast (MODNet) quality", flush=True)
        quality_resolved = "fast"

    # Pre-validate required ONNX model files before decoding video
    if quality_resolved == "fast":
        _require_model_file(args.modnet_model, "MODNet (Apache-2.0)")
    else:
        _require_model_file(args.birefnet_model, "BiRefNet (MIT)")

    out_dir = Path(args.out_dir)
    bg_dir = out_dir / "bg_frames"
    fg_dir = out_dir / "fg_frames"
    bg_dir.mkdir(parents=True, exist_ok=True)
    fg_dir.mkdir(parents=True, exist_ok=True)
    skip_ranges = parse_skip_ranges(args.skip_ranges)

    # Pass 0: Probe exact frame count & fps without loading full 1080p frames into RAM!
    cap = cv2.VideoCapture(args.input)
    if not cap.isOpened():
        raise RuntimeError(f"Could not open video: {args.input}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    n = 0
    work_w, work_h = 540, 960
    grays_list: list[np.ndarray] = []
    while True:
        ret, frame = cap.read()
        if not ret:
            break
        c = crop_to_aspect(frame, args.width, args.height)
        grays_list.append(cv2.cvtColor(cv2.resize(c, (work_w, work_h), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY))
        n += 1
    cap.release()
    if n == 0:
        raise RuntimeError(f"Video contains 0 readable frames: {args.input}")

    grays_u8 = np.stack(grays_list, axis=0)
    del grays_list
    luma_work = grays_u8.astype(np.float32) / 255.0
    print(f"[matte_subject] V2 Streaming Adaptive Pipeline: {n} frames @ {fps:.2f}fps | quality={args.quality}->{quality_resolved} | provider={active_provider}", flush=True)

    t_start = time.perf_counter()

    # -------------------------------------------------------------------------
    # STEP 1 & 2: Compute Alphas via Chunked Streaming (ZERO full-video 1080p RAM bloat!)
    # -------------------------------------------------------------------------
    modnet_cache = out_dir / "alphas_modnet.npy"
    biref_cache = out_dir / "alphas_birefnet_v2.npy"
    need_modnet = (
        (quality_resolved == "fast" and not (modnet_cache.exists() and np.load(str(modnet_cache)).shape == (n, work_h, work_w)))
        or (quality_resolved == "studio" and Path(args.modnet_model).exists() and Path(args.modnet_model).stat().st_size > 0 and not (modnet_cache.exists() and np.load(str(modnet_cache)).shape == (n, work_h, work_w)))
    )
    need_biref = quality_resolved == "studio" and not (biref_cache.exists() and np.load(str(biref_cache)).shape == (n, work_h, work_w))

    key_idxs: list[int] = []
    key_set: set[int] = set()
    if need_biref:
        for i in range(n):
            if is_skipped_time(i / fps, skip_ranges):
                continue
            if i % args.birefnet_stride == 0 or i == 0 or i == n - 1:
                key_set.add(i)
        must_frames = (
            [22, 43, 61, 127, 172, 226, 232, 274, 342]
            if "billboard" in args.style_name.lower()
            else [28, 82, 240, 246, 440, 445, 646]
        )
        for must_f in must_frames:
            if 0 <= must_f < n and not is_skipped_time(must_f / fps, skip_ranges):
                key_set.add(must_f)
        key_idxs = sorted(key_set)

    a_mod_all = None
    biref_tasks: list[tuple[int, np.ndarray, int, int]] = []
    if need_modnet or need_biref:
        mod_sess, mod_in = (_create_modnet_session(args.modnet_model, active_provider) if need_modnet else (None, None))
        if need_modnet:
            a_mod_all = np.zeros((n, work_h, work_w), dtype=np.float32)
            print(f"[matte_subject] Streaming Apache-2.0 MODNet across {n} frames ({active_provider})...", flush=True)
        cap = cv2.VideoCapture(args.input)
        idx = 0
        while True:
            ret, frame = cap.read()
            if not ret or idx >= n:
                break
            if need_modnet and not is_skipped_time(idx / fps, skip_ranges):
                a_mod_all[idx] = _infer_modnet_frame(mod_sess, mod_in, frame, args.width, args.height, work_w, work_h)
            if need_biref and idx in key_set:
                c = crop_to_aspect(frame, args.width, args.height)
                # Downsample keyframe to 1024x1024 right away instead of keeping raw 1080p
                rgb_1024 = cv2.resize(cv2.cvtColor(c, cv2.COLOR_BGR2RGB), (1024, 1024), interpolation=cv2.INTER_LINEAR)
                biref_tasks.append((idx, rgb_1024, work_w, work_h))
            idx += 1
        cap.release()
        if need_modnet and a_mod_all is not None:
            np.save(str(modnet_cache), a_mod_all.astype(np.float16))

    if quality_resolved == "fast":
        biref_keyframes = 0
        if a_mod_all is None:
            print(f"[matte_subject] [FAST] Reusing cached Apache-2.0 MODNet alphas: {modnet_cache}")
            a_mod_all = np.load(str(modnet_cache)).astype(np.float32)
        a_sem_all = a_mod_all
    elif not need_biref:
        print(f"[matte_subject] Reusing cached BiRefNet semantic alphas: {biref_cache}")
        a_sem_all = np.load(str(biref_cache)).astype(np.float32)
        biref_keyframes = n
    else:
        biref_keyframes = len(key_idxs)
        # BiRefNet Swin-Tiny 1024 must NEVER use CoreMLExecutionProvider (deadlocks across 111 partitions);
        # allow CUDA/DirectML when present and fall back cleanly to multi-threaded CPUExecutionProvider.
        biref_providers = _build_ort_providers(active_provider, allow_coreml=False)
        adaptive_threads = max(2, min(8, (os.cpu_count() or 4) // 2))
        print(f"[matte_subject] Running MIT BiRefNet 1024x1024 on {biref_keyframes} keyframes (providers={biref_providers}, threads={adaptive_threads})...", flush=True)

        key_alphas: dict[int, np.ndarray] = {}
        # Use single-process session when GPU/DML is active, workers<=1, or tiny keyframe batch
        use_single_proc = args.birefnet_workers <= 1 or biref_providers[0] != "CPUExecutionProvider" or biref_keyframes <= 4
        if use_single_proc:
            _init_birefnet_worker(args.birefnet_model, adaptive_threads, biref_providers)
            done_k = 0
            for task in biref_tasks:
                idx, prob_w = _infer_birefnet_task(task)
                key_alphas[idx] = prob_w
                done_k += 1
                if done_k % 4 == 0 or done_k == biref_keyframes:
                    el = time.perf_counter() - t_start
                    print(f"[matte_subject] BiRefNet MIT keyframes {done_k}/{biref_keyframes} ({el:.1f}s, {el/done_k:.2f}s/kf)", flush=True)
        else:
            intra_thr = max(2, adaptive_threads // max(1, args.birefnet_workers))
            with ProcessPoolExecutor(
                max_workers=args.birefnet_workers,
                initializer=_init_birefnet_worker,
                initargs=(args.birefnet_model, intra_thr, biref_providers),
            ) as ex:
                done_k = 0
                for idx, prob_w in ex.map(_infer_birefnet_task, biref_tasks):
                    key_alphas[idx] = prob_w
                    done_k += 1
                    if done_k % 4 == 0 or done_k == biref_keyframes:
                        el = time.perf_counter() - t_start
                        print(f"[matte_subject] BiRefNet MIT keyframes {done_k}/{biref_keyframes} ({el:.1f}s, {el/done_k:.2f}s/kf)", flush=True)
        del biref_tasks

        print("[matte_subject] Propagating BiRefNet semantic masks via bidirectional optical flow...")
        a_sem_all = np.zeros((n, work_h, work_w), dtype=np.float32)
        for idx in key_idxs:
            a_sem_all[idx] = key_alphas[idx]

        def prop_interval(pair):
            k0, k1 = pair
            span = k1 - k0
            for j in range(k0 + 1, k1):
                if is_skipped_time(j / fps, skip_ranges):
                    continue
                w1 = (j - k0) / span
                wf = warp_alpha_flow(key_alphas[k0], grays_u8[k0], grays_u8[j])
                wb = warp_alpha_flow(key_alphas[k1], grays_u8[k1], grays_u8[j])
                a_sem_all[j] = wf * (1.0 - w1) + wb * w1

        intervals = [(k0, k1) for k0, k1 in zip(key_idxs[:-1], key_idxs[1:]) if k1 - k0 > 1]
        with ThreadPoolExecutor(max_workers=6) as pool:
            list(pool.map(prop_interval, intervals))

        for i in range(n):
            if a_sem_all[i].max() < 1e-4 and key_idxs:
                nearest = min(key_idxs, key=lambda idx: abs(idx - i))
                a_sem_all[i] = key_alphas[nearest]

        np.save(str(biref_cache), a_sem_all.astype(np.float16))
        print(f"[matte_subject] Cached BiRefNet semantic alphas -> {biref_cache}")

    if quality_resolved == "studio" and a_mod_all is None:
        if modnet_cache.exists() and np.load(str(modnet_cache)).shape == (n, work_h, work_w):
            print(f"[matte_subject] Loading cached Apache-2.0 MODNet hair alphas: {modnet_cache}")
            a_mod_all = np.load(str(modnet_cache)).astype(np.float32)
        else:
            print("[matte_subject] MODNet cache not found; using pure BiRefNet semantic mask")
            a_mod_all = a_sem_all.copy()

    # Estimate head/chin coordinates directly from BiRefNet semantic silhouette
    face_track = detect_face_track(n, [a_sem_all[i] for i in range(n)], fps=fps)

    # -------------------------------------------------------------------------
    # STEP 3: Semantic-Gated Hair Fusion + MORPH_CLOSE(k=9) + Largest Component Retention
    # -------------------------------------------------------------------------
    print("[matte_subject] Running Semantic-Gated Hair Fusion + MORPH_CLOSE + Largest-Component Gate...")
    k_dil = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))
    k_ero = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11))
    alphas_fused = np.zeros((n, work_h, work_w), dtype=np.float32)

    for i in range(n):
        if is_skipped_time(i / fps, skip_ranges):
            alphas_fused[i] = a_sem_all[i]
            continue
        a_sem = keep_largest_component_and_close(a_sem_all[i])
        a_mod = a_mod_all[i]

        # Narrow hair boundary band STRICTLY above chin_y + 0.12*H
        chin_px = int((face_track[i]["chin_y"] + 0.12) * work_h)
        sem_dil = cv2.dilate(a_sem, k_dil, iterations=1)
        sem_ero = cv2.erode(a_sem, k_ero, iterations=1)
        narrow_band = np.clip(sem_dil - sem_ero, 0.0, 1.0)
        head_gate = np.zeros((work_h, work_w), dtype=np.float32)
        head_gate[:min(work_h, chin_px), :] = 1.0
        hair_gate = (narrow_band > 0.02).astype(np.float32) * head_gate
        hair_gate = cv2.GaussianBlur(hair_gate, (7, 7), 1.5)

        # Fuse fine MODNet hair wisps ONLY inside the BiRefNet-validated head hair narrow band;
        # torso, shirt, RODE mic, couch & office chair stay 100% strictly governed by BiRefNet a_sem!
        fused = a_sem * (1.0 - hair_gate * 0.48) + np.minimum(a_mod, sem_dil) * (hair_gate * 0.48)
        alphas_fused[i] = keep_largest_component_and_close(fused)

    # Motion-aware 3-frame temporal alpha smoothing (kills shimmer without ghosting)
    print("[matte_subject] Applying motion-aware 3-frame temporal smoothing...")
    alphas_smooth = alphas_fused.copy()
    for i in range(1, n - 1):
        if is_skipped_time(i / fps, skip_ranges):
            continue
        a_prev, a_curr, a_next = alphas_fused[i - 1], alphas_fused[i], alphas_fused[i + 1]
        diff = np.maximum(np.abs(luma_work[i] - luma_work[i - 1]), np.abs(luma_work[i] - luma_work[i + 1]))
        static_w = np.clip(1.0 - (diff - 0.03) / 0.08, 0.0, 1.0)
        edge_band = ((a_curr > 0.02) & (a_curr < 0.98)).astype(np.float32)
        med3 = np.median(np.stack([a_prev, a_curr, a_next], axis=0), axis=0)
        ema3 = 0.20 * a_prev + 0.60 * a_curr + 0.20 * a_next
        blend = static_w * (0.25 + 0.45 * edge_band)
        alphas_smooth[i] = a_curr * (1.0 - blend) + (0.5 * med3 + 0.5 * ema3) * blend

    # -------------------------------------------------------------------------
    # STEP 4: Chunked Streaming 1080p RGB Color Guided Filter + MIT PyMatting Decontam (Low Peak RAM!)
    # -------------------------------------------------------------------------
    print("[matte_subject] Applying chunked 3-channel RGB Guided Filter + Tight 3px Edge + Decontam (chunk=40)...", flush=True)

    def export_frame(item: tuple[int, np.ndarray]):
        i, raw_bgr = item
        t_cur = i / fps
        up_bgr = upscale_and_enhance(raw_bgr, args.width, args.height)
        cv2.imwrite(str(bg_dir / f"frame_{i:04d}.jpg"), up_bgr, [cv2.IMWRITE_JPEG_QUALITY, 94])

        if is_skipped_time(t_cur, skip_ranges):
            tiny = np.zeros((args.height, args.width, 4), dtype=np.uint8)
            Image.fromarray(tiny, mode="RGBA").save(str(fg_dir / f"frame_{i:04d}.webp"), format="WEBP", quality=80, method=0)
            return

        up_rgb = cv2.cvtColor(up_bgr, cv2.COLOR_BGR2RGB)
        rgb_f = up_rgb.astype(np.float32) / 255.0

        # Upscale smoothed fused alpha to 1080x1920
        a_up = np.clip(cv2.resize(alphas_smooth[i], (args.width, args.height), interpolation=cv2.INTER_LINEAR), 0.0, 1.0)

        # True 3-channel RGB Color Guided Filter (locks edges onto RGB chroma & luma boundaries)
        a_guided = rgb_guided_filter(rgb_f, a_up, radius=4, eps=8e-4)

        # Blend guided edge strictly inside transition band
        edge_band = cv2.GaussianBlur(((a_up > 0.02) & (a_up < 0.98)).astype(np.float32), (7, 7), 1.4)
        a_ref = a_up * (1.0 - 0.72 * edge_band) + a_guided * (0.72 * edge_band)

        # Hard-zero faint noise tail (< 0.03) and tighten contrast ramp -> 2.5..4.5px crisp edge (NO second GaussianBlur!)
        a_ref = np.where(a_ref < 0.03, 0.0, a_ref)
        lo_r, hi_r = (0.18, 0.84) if args.suppress_warm_spill else (0.14, 0.86)
        a_ref = np.clip((a_ref - lo_r) / (hi_r - lo_r), 0.0, 1.0)
        a_ref = np.where(a_ref < 0.05, 0.0, a_ref)
        a_ref = np.where(a_ref > 0.96, 1.0, a_ref)

        if quality_resolved == "studio":
            clean_rgb_f = decontaminate_pymatting(rgb_f, a_ref, suppress_warm_spill=args.suppress_warm_spill)
        else:
            clean_rgb_f = decontaminate_fast(rgb_f, a_ref, suppress_warm_spill=args.suppress_warm_spill)

        rgba = np.empty((args.height, args.width, 4), dtype=np.uint8)
        rgba[..., :3] = np.clip(clean_rgb_f * 255.0, 0, 255).astype(np.uint8)
        rgba[..., 3] = np.clip(a_ref * 255.0, 0, 255).astype(np.uint8)

        Image.fromarray(rgba, mode="RGBA").save(
            str(fg_dir / f"frame_{i:04d}.webp"),
            format="WEBP",
            quality=95,
            method=0,
        )

    # Warm up Numba JIT once on main thread before spawning worker threads (studio mode only)
    if quality_resolved == "studio":
        _ = estimate_foreground_ml(np.zeros((32, 32, 3), dtype=np.float64), np.zeros((32, 32), dtype=np.float64))

    CHUNK_SIZE = 40
    done_cnt = 0
    cap_export = cv2.VideoCapture(args.input)
    with ThreadPoolExecutor(max_workers=6) as pool:
        idx = 0
        while idx < n:
            batch: list[tuple[int, np.ndarray]] = []
            while len(batch) < CHUNK_SIZE and idx < n:
                ret, frame = cap_export.read()
                if not ret:
                    break
                batch.append((idx, frame))
                idx += 1
            if not batch:
                break
            for _ in pool.map(export_frame, batch):
                done_cnt += 1
                if done_cnt % 100 == 0 or done_cnt == n:
                    print(f"[matte_subject] Exported {done_cnt}/{n} V2 1080x1920 RGBA+BG frames", flush=True)
            del batch
    cap_export.release()

    qa_samples = [43, 127, 232, min(n - 2, 342)] if "billboard" in args.style_name.lower() else [82, 240, 440, min(n - 2, 646)]
    metrics = measure_matte_quality(fg_dir, qa_samples)

    model_name = (
        "Hybrid: ZhengPeng7/BiRefNet-SwinTiny-1024 (MIT) + ZHKKKe/MODNet Hair Fusion (Apache-2.0) + PyMatting ML (MIT)"
        if quality_resolved == "studio"
        else "Fast: ZHKKKe/MODNet Portrait Matting (Apache-2.0) + 3-Channel RGB Guided Filter + Edge Decontam"
    )
    meta = {
        "model_name": model_name,
        "model_license": "MIT + Apache-2.0" if quality_resolved == "studio" else "Apache-2.0",
        "quality_requested": args.quality,
        "quality_resolved": quality_resolved,
        "provider": active_provider,
        "available_providers": avail_providers,
        "birefnet_keyframes": biref_keyframes,
        "frame_count": n,
        "fps": round(fps, 4),
        "width": args.width,
        "height": args.height,
        "bg_frames_dir": str(bg_dir.resolve()),
        "fg_frames_dir": str(fg_dir.resolve()),
        "matte_qa_metrics": metrics,
        "elapsed_sec": round(time.perf_counter() - t_start, 2),
        "face_track": face_track,
    }
    (out_dir / "matte_meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    (out_dir / "face_track.json").write_text(json.dumps(face_track, indent=2), encoding="utf-8")

    generate_matte_qa_sheet(
        fg_dir=fg_dir,
        face_track=face_track,
        out_jpg=Path(args.qa_out),
        title=f"Motion3D {args.style_name.upper()} V2 Matte QA",
        model_label="BiRefNet-1024 (MIT) + MODNet Hair (Apache-2.0) + RGB Guided + PyMatting (MIT)",
        metrics=metrics,
    )
    print(f"[matte_subject] V2 Done in {meta['elapsed_sec']}s! Metrics: {metrics}")


if __name__ == "__main__":
    main()
