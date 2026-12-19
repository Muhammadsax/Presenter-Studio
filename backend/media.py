import io
import os
import re
import shutil
import subprocess
import textwrap
import threading
import uuid
from pathlib import Path

import arabic_reshaper
import pymupdf
from bidi.algorithm import get_display
from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.enum.text import PP_ALIGN
from werkzeug.datastructures import FileStorage

from .db import CACHE_DIR, UPLOADS_DIR, ensure_dirs

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg"}
VIDEO_EXTS = {".mp4", ".webm", ".mov", ".m4v", ".mkv"}
PDF_EXTS = {".pdf"}
PPTX_EXTS = {".pptx"}

_render_lock = threading.Lock()


def detect_item_type(filename: str) -> str | None:
    ext = Path(filename).suffix.lower()
    if ext in IMAGE_EXTS:
        return "image"
    if ext in VIDEO_EXTS:
        return "video"
    if ext in PDF_EXTS:
        return "pdf"
    if ext in PPTX_EXTS:
        return "pptx"
    return None


def save_uploaded_file(file_storage: FileStorage) -> tuple[str, str, int]:
    """
    Save uploaded file into UPLOADS_DIR.
    Returns (stored_filename, item_type, page_count).
    """
    ensure_dirs()
    original_name = file_storage.filename or "file"
    ext = Path(original_name).suffix.lower()
    item_type = detect_item_type(original_name)
    if not item_type:
        raise ValueError(f"Unsupported file extension: {ext}")

    stored_name = f"{uuid.uuid4().hex}{ext}"
    dest_path = UPLOADS_DIR / stored_name
    file_storage.save(str(dest_path))

    page_count = 1
    if item_type == "pdf":
        try:
            with pymupdf.open(str(dest_path)) as doc:
                page_count = max(1, doc.page_count)
        except Exception as exc:
            dest_path.unlink(missing_ok=True)
            raise ValueError(f"Invalid PDF file: {exc}") from exc
    elif item_type == "pptx":
        try:
            prs = Presentation(str(dest_path))
            page_count = max(1, len(prs.slides))
        except Exception as exc:
            dest_path.unlink(missing_ok=True)
            raise ValueError(f"Invalid PPTX file: {exc}") from exc

    return stored_name, item_type, page_count


def render_pdf_page(item_id: int, stored_filename: str, page: int, max_width: int = 2048) -> Path:
    """Render a 1-based PDF page to a cached PNG and return its path."""
    ensure_dirs()
    item_cache = CACHE_DIR / str(item_id)
    item_cache.mkdir(parents=True, exist_ok=True)
    out_path = item_cache / f"page_{page}.png"
    if out_path.exists():
        return out_path

    src_path = UPLOADS_DIR / stored_filename
    if not src_path.exists():
        raise FileNotFoundError(f"PDF file missing: {stored_filename}")

    with _render_lock:
        if out_path.exists():
            return out_path
        with pymupdf.open(str(src_path)) as doc:
            idx = max(0, min(page - 1, doc.page_count - 1))
            pdf_page = doc.load_page(idx)
            rect = pdf_page.rect
            scale = 2.0
            if rect.width > 0 and rect.width * scale > max_width:
                scale = max_width / rect.width
            pix = pdf_page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False)
            tmp_path = item_cache / f"page_{page}.{uuid.uuid4().hex}.tmp.png"
            pix.save(str(tmp_path))
            os.replace(str(tmp_path), str(out_path))
    return out_path


_ARABIC_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]")


def _has_arabic(text: str) -> bool:
    return bool(_ARABIC_RE.search(text))


def _shape_text(text: str) -> str:
    if not text or not _has_arabic(text):
        return text
    try:
        return get_display(arabic_reshaper.reshape(text))
    except Exception:
        return text


def _load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        ["C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/tahomabd.ttf"]
        if bold
        else ["C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/tahoma.ttf"]
    )
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                pass
    return ImageFont.load_default()


def _rgb_from_fill(fill, default=None):
    try:
        if fill.type is not None and fill.fore_color and fill.fore_color.rgb:
            rgb = fill.fore_color.rgb
            return (rgb[0], rgb[1], rgb[2])
    except Exception:
        pass
    return default


def _render_pptx_via_libreoffice(src_path: Path, item_cache: Path) -> Path | None:
    soffice = shutil.which("soffice")
    if not soffice:
        return None
    converted_pdf = item_cache / f"{src_path.stem}.pdf"
    if converted_pdf.exists():
        return converted_pdf
    try:
        subprocess.run(
            [soffice, "--headless", "--convert-to", "pdf", "--outdir", str(item_cache), str(src_path)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=45,
        )
        if converted_pdf.exists():
            return converted_pdf
    except Exception:
        pass
    return None


def render_pptx_page(item_id: int, stored_filename: str, page: int, target_width: int = 1920) -> Path:
    """Render a 1-based PPTX slide to a cached PNG (LibreOffice if available, else Pillow fallback)."""
    ensure_dirs()
    item_cache = CACHE_DIR / str(item_id)
    item_cache.mkdir(parents=True, exist_ok=True)
    out_path = item_cache / f"page_{page}.png"
    if out_path.exists():
        return out_path

    src_path = UPLOADS_DIR / stored_filename
    if not src_path.exists():
        raise FileNotFoundError(f"PPTX file missing: {stored_filename}")

    with _render_lock:
        if out_path.exists():
            return out_path

        # 1. Try high-fidelity LibreOffice conversion if installed
        pdf_path = _render_pptx_via_libreoffice(src_path, item_cache)
        if pdf_path and pdf_path.exists():
            with pymupdf.open(str(pdf_path)) as doc:
                idx = max(0, min(page - 1, doc.page_count - 1))
                pdf_page = doc.load_page(idx)
                scale = target_width / max(1.0, pdf_page.rect.width)
                pix = pdf_page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False)
                tmp_path = item_cache / f"page_{page}.{uuid.uuid4().hex}.tmp.png"
                pix.save(str(tmp_path))
                os.replace(str(tmp_path), str(out_path))
            return out_path

        # 2. Pure-Python standalone renderer (python-pptx + Pillow)
        prs = Presentation(str(src_path))
        slide_w_emu = int(prs.slide_width or 12192000)
        slide_h_emu = int(prs.slide_height or 6858000)
        scale = target_width / max(1, slide_w_emu)
        img_w = target_width
        img_h = max(360, int(slide_h_emu * scale))

        idx = max(0, min(page - 1, len(prs.slides) - 1))
        slide = prs.slides[idx]

        bg_color = _rgb_from_fill(slide.background.fill, default=(15, 23, 42))
        canvas = Image.new("RGB", (img_w, img_h), bg_color)
        draw = ImageDraw.Draw(canvas)

        for shape in slide.shapes:
            sx = int((shape.left or 0) * scale)
            sy = int((shape.top or 0) * scale)
            sw = max(1, int((shape.width or 0) * scale))
            sh = max(1, int((shape.height or 0) * scale))

            # Draw picture shapes
            if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
                try:
                    pic = Image.open(io.BytesIO(shape.image.blob)).convert("RGBA")
                    pic = pic.resize((sw, sh), Image.Resampling.LANCZOS)
                    canvas.paste(pic, (sx, sy), pic)
                    continue
                except Exception:
                    pass

            # Draw shape background fill if present
            if hasattr(shape, "fill"):
                fill_rgb = _rgb_from_fill(shape.fill, default=None)
                if fill_rgb is not None:
                    draw.rectangle([sx, sy, sx + sw, sy + sh], fill=fill_rgb)

            # Draw text frame
            if getattr(shape, "has_text_frame", False):
                cur_y = sy + 12
                max_y = sy + sh - 8
                for para in shape.text_frame.paragraphs:
                    text = para.text.strip()
                    if not text:
                        cur_y += 18
                        continue

                    font_pt = 24
                    is_bold = False
                    text_rgb = (248, 250, 252) if sum(bg_color) < 380 else (15, 23, 42)
                    try:
                        if para.font.size:
                            font_pt = int(para.font.size.pt)
                        if para.font.bold:
                            is_bold = True
                        if para.font.color and para.font.color.rgb:
                            c = para.font.color.rgb
                            text_rgb = (c[0], c[1], c[2])
                        elif para.runs:
                            r0 = para.runs[0]
                            if r0.font.size:
                                font_pt = int(r0.font.size.pt)
                            if r0.font.bold:
                                is_bold = True
                            if r0.font.color and r0.font.color.rgb:
                                c = r0.font.color.rgb
                                text_rgb = (c[0], c[1], c[2])
                    except Exception:
                        pass

                    px_size = max(18, min(110, int(font_pt * (target_width / 960.0))))
                    font = _load_font(px_size, bold=is_bold)
                    approx_chars = max(12, int(sw / max(8, px_size * 0.52)))
                    wrapped = textwrap.wrap(text, width=approx_chars) or [text]
                    is_rtl = _has_arabic(text)
                    para_align = getattr(para, "alignment", None)

                    for line in wrapped:
                        if cur_y > max_y:
                            break
                        shaped_line = _shape_text(line)
                        draw_x = sx + 16
                        try:
                            bbox = draw.textbbox((0, 0), shaped_line, font=font)
                            line_w = bbox[2] - bbox[0]
                            if para_align == PP_ALIGN.CENTER:
                                draw_x = sx + max(16, (sw - line_w) // 2)
                            elif para_align == PP_ALIGN.RIGHT or (para_align is None and is_rtl):
                                draw_x = sx + max(16, sw - line_w - 16)
                        except Exception:
                            pass
                        draw.text((draw_x, cur_y), shaped_line, font=font, fill=text_rgb)
                        cur_y += int(px_size * 1.32)
                    cur_y += int(px_size * 0.25)

        tmp_path = item_cache / f"page_{page}.{uuid.uuid4().hex}.tmp.png"
        canvas.save(str(tmp_path), format="PNG")
        os.replace(str(tmp_path), str(out_path))
    return out_path


def prewarm_item_pages(item_id: int, stored_filename: str, item_type: str, page_count: int, start_page: int = 1, max_pages: int | None = None) -> None:
    """Pre-render PDF/PPTX pages in a background thread so slide flipping is instant."""
    if item_type not in ("pdf", "pptx") or page_count <= 1:
        return

    def _worker():
        end_page = page_count if max_pages is None else min(page_count, start_page + max_pages - 1)
        for p in range(max(1, start_page), end_page + 1):
            try:
                if item_type == "pdf":
                    render_pdf_page(item_id, stored_filename, p)
                else:
                    render_pptx_page(item_id, stored_filename, p)
            except Exception:
                pass

    threading.Thread(target=_worker, daemon=True).start()


def cleanup_item_files(item_id: int, file_path: str | None) -> None:
    """Remove uploaded file and rendered PDF/PPTX cache for an item."""
    if file_path:
        target = UPLOADS_DIR / file_path
        try:
            target.unlink(missing_ok=True)
        except OSError:
            pass
    cache_dir = CACHE_DIR / str(item_id)
    if cache_dir.exists():
        shutil.rmtree(cache_dir, ignore_errors=True)
