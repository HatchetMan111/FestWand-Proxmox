"""Bildverarbeitung: EXIF-Orientierung, Metadaten entfernen, Full + Thumbnail."""

from __future__ import annotations

import io
import warnings
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

from . import config

try:  # optional: HEIC/HEIF von iPhones
    from pillow_heif import register_heif_opener

    register_heif_opener()
    HEIF_SUPPORTED = True
except Exception:  # pragma: no cover - nur wenn Paket fehlt
    HEIF_SUPPORTED = False

Image.MAX_IMAGE_PIXELS = config.MAX_IMAGE_PIXELS

FULL_MAX_SIDE = 2560
THUMB_MAX_SIDE = 720
FULL_QUALITY = 86
THUMB_QUALITY = 80
PAPER = (247, 241, 231)


class InvalidImage(ValueError):
    """Datei ist kein lesbares Bild."""


class ImageTooLarge(ValueError):
    """Bild überschreitet die erlaubten Pixelmaße."""


def _to_rgb(img: Image.Image) -> Image.Image:
    if img.mode == "RGB":
        return img
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        bg = Image.new("RGB", rgba.size, PAPER)
        bg.paste(rgba, mask=rgba.getchannel("A"))
        return bg
    return img.convert("RGB")


def process_photo(data: bytes, event_id: int, file_id: str) -> tuple[int, int]:
    """Verarbeitet ein Foto und speichert Full + Thumb als JPEG.

    Rückgabe: (Breite, Höhe) des gespeicherten Full-Bildes.
    """
    out_dir = config.uploads_dir() / str(event_id)
    out_dir.mkdir(parents=True, exist_ok=True)
    full_path: Path = out_dir / f"{file_id}_full.jpg"
    thumb_path: Path = out_dir / f"{file_id}_thumb.jpg"

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", Image.DecompressionBombWarning)
            src = Image.open(io.BytesIO(data))
        with src:
            # Pillow warnt bei > MAX_IMAGE_PIXELS nur (Fehler erst bei 2×) –
            # deshalb das Limit hier explizit und vor dem Dekodieren prüfen.
            if src.width * src.height > config.MAX_IMAGE_PIXELS:
                raise ImageTooLarge(
                    f"Bild hat zu viele Pixel (max. {config.MAX_IMAGE_PIXELS // 1_000_000} MP)."
                )
            icc_profile = src.info.get("icc_profile")
            if src.mode not in ("RGB", "RGBA", "LA", "P", "PA"):
                icc_profile = None
            src.load()
            img = ImageOps.exif_transpose(src)
            img = _to_rgb(img)
            width, height = img.size

            def save_jpeg(image: Image.Image, path: Path, quality: int) -> None:
                kwargs: dict[str, object] = {
                    "format": "JPEG",
                    "quality": quality,
                    "optimize": True,
                    "progressive": True,
                }
                if icc_profile:
                    kwargs["icc_profile"] = icc_profile
                image.save(path, **kwargs)

            full = img.copy()
            full.thumbnail((FULL_MAX_SIDE, FULL_MAX_SIDE), Image.Resampling.LANCZOS)
            save_jpeg(full, full_path, FULL_QUALITY)

            thumb = img.copy()
            thumb.thumbnail((THUMB_MAX_SIDE, THUMB_MAX_SIDE), Image.Resampling.LANCZOS)
            save_jpeg(thumb, thumb_path, THUMB_QUALITY)
            return width, height
    except ImageTooLarge:
        for p in (full_path, thumb_path):
            p.unlink(missing_ok=True)
        raise
    except Image.DecompressionBombError as exc:
        for p in (full_path, thumb_path):
            p.unlink(missing_ok=True)
        raise ImageTooLarge("Bild hat zu viele Pixel.") from exc
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError) as exc:
        for p in (full_path, thumb_path):
            p.unlink(missing_ok=True)
        raise InvalidImage("Datei ist kein gültiges Bild.") from exc


def remove_photo_files(event_id: int, file_id: str) -> None:
    out_dir = config.uploads_dir() / str(event_id)
    for suffix in ("_full.jpg", "_thumb.jpg"):
        (out_dir / f"{file_id}{suffix}").unlink(missing_ok=True)


def full_path(event_id: int, file_id: str) -> Path:
    return config.uploads_dir() / str(event_id) / f"{file_id}_full.jpg"


def thumb_path(event_id: int, file_id: str) -> Path:
    return config.uploads_dir() / str(event_id) / f"{file_id}_thumb.jpg"
