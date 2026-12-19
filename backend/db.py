import os
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

if getattr(sys, "frozen", False):
    BASE_DIR = Path(sys.executable).resolve().parent
    BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", BASE_DIR))
else:
    BASE_DIR = Path(__file__).resolve().parent.parent
    BUNDLE_DIR = BASE_DIR

DATA_DIR = BASE_DIR / "data"
UPLOADS_DIR = DATA_DIR / "uploads"
CACHE_DIR = DATA_DIR / "cache"
DB_PATH = DATA_DIR / "presentations.db"


def ensure_dirs() -> None:
    """Ensure required data directories exist."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)


def get_connection() -> sqlite3.Connection:
    """Open a SQLite connection with row_factory and foreign keys enabled."""
    ensure_dirs()
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def init_db() -> None:
    """Initialize SQLite schema and default seed data if empty."""
    conn = get_connection()
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS presentations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                presentation_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                item_type TEXT NOT NULL CHECK(item_type IN ('image', 'video', 'pdf', 'pptx', 'text', 'web')),
                file_path TEXT,
                page_count INTEGER NOT NULL DEFAULT 1,
                content_text TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (presentation_id) REFERENCES presentations(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """
        )

        # Migrate existing items table if created before 'pptx' or 'web' was added to CHECK constraint
        tbl_sql = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='items'"
        ).fetchone()
        if tbl_sql and ("'pptx'" not in (tbl_sql[0] or "") or "'web'" not in (tbl_sql[0] or "")):
            conn.executescript(
                """
                PRAGMA foreign_keys = OFF;
                ALTER TABLE items RENAME TO items_old;
                CREATE TABLE items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    presentation_id INTEGER NOT NULL,
                    title TEXT NOT NULL,
                    item_type TEXT NOT NULL CHECK(item_type IN ('image', 'video', 'pdf', 'pptx', 'text', 'web')),
                    file_path TEXT,
                    page_count INTEGER NOT NULL DEFAULT 1,
                    content_text TEXT NOT NULL DEFAULT '',
                    notes TEXT NOT NULL DEFAULT '',
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (presentation_id) REFERENCES presentations(id) ON DELETE CASCADE
                );
                INSERT INTO items SELECT * FROM items_old;
                DROP TABLE items_old;
                PRAGMA foreign_keys = ON;
                """
            )

        defaults = {
            "language": "ar",
            "transition": "fade",
            "standby_title": "مرحباً بكم | Welcome",
            "standby_subtitle": "سيبدأ العرض قريباً — Presentation starting soon",
            "aspect_fit": "contain",
        }
        for key, val in defaults.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                (key, val),
            )

        count = conn.execute("SELECT COUNT(*) FROM presentations").fetchone()[0]
        if count == 0:
            now = _utc_now()
            cur = conn.execute(
                "INSERT INTO presentations (title, description, created_at, updated_at) VALUES (?, ?, ?, ?)",
                (
                    "العرض التقديمي الأول / First Presentation",
                    "قائمة عرض افتراضية — يمكنك تعديلها أو إضافة ملفاتك الخاصة",
                    now,
                    now,
                ),
            )
            pres_id = cur.lastrowid
            sample_slide = (
                '{"heading":"مرحباً بك في استوديو العرض",'
                '"body":"يمكنك التنقل بين العناصر ومعاينتها هنا على شاشة اللابتوب\\n'
                'دون أن تظهر على شاشة العرض الخارجية إلا عند الضغط على «بث للشاشة».",'
                '"bg_color":"#0f172a","text_color":"#f8fafc","align":"center","font_scale":"lg"}'
            )
            conn.execute(
                """
                INSERT INTO items (presentation_id, title, item_type, file_path, page_count, content_text, notes, sort_order, created_at)
                VALUES (?, ?, 'text', NULL, 1, ?, ?, 0, ?)
                """,
                (
                    pres_id,
                    "شريحة ترحيبية / Welcome Slide",
                    sample_slide,
                    "ملاحظة للمقدم: هذه الملاحظات تظهر لك فقط ولا تظهر على الشاشة الخارجية.",
                    now,
                ),
            )
        conn.commit()
    finally:
        conn.close()


def list_presentations() -> list[dict]:
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT p.*, COUNT(i.id) AS item_count
            FROM presentations p
            LEFT JOIN items i ON i.presentation_id = p.id
            GROUP BY p.id
            ORDER BY p.updated_at DESC, p.id DESC
            """
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def create_presentation(title: str, description: str = "") -> dict:
    now = _utc_now()
    conn = get_connection()
    try:
        cur = conn.execute(
            "INSERT INTO presentations (title, description, created_at, updated_at) VALUES (?, ?, ?, ?)",
            (title.strip(), description.strip(), now, now),
        )
        conn.commit()
        row = conn.execute(
            "SELECT *, 0 AS item_count FROM presentations WHERE id = ?",
            (cur.lastrowid,),
        ).fetchone()
        return dict(row)
    finally:
        conn.close()


def update_presentation(pres_id: int, title: str, description: str = "") -> dict | None:
    now = _utc_now()
    conn = get_connection()
    try:
        conn.execute(
            "UPDATE presentations SET title = ?, description = ?, updated_at = ? WHERE id = ?",
            (title.strip(), description.strip(), now, pres_id),
        )
        conn.commit()
        row = conn.execute(
            """
            SELECT p.*, COUNT(i.id) AS item_count
            FROM presentations p
            LEFT JOIN items i ON i.presentation_id = p.id
            WHERE p.id = ?
            GROUP BY p.id
            """,
            (pres_id,),
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def delete_presentation(pres_id: int) -> list[tuple[int, str | None]]:
    """Delete a presentation and return (item_id, file_path) pairs for disk cleanup."""
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT id, file_path FROM items WHERE presentation_id = ?",
            (pres_id,),
        ).fetchall()
        items_info = [(r["id"], r["file_path"]) for r in rows]
        conn.execute("DELETE FROM presentations WHERE id = ?", (pres_id,))
        conn.commit()
        return items_info
    finally:
        conn.close()


def list_items(presentation_id: int) -> list[dict]:
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT * FROM items
            WHERE presentation_id = ?
            ORDER BY sort_order ASC, id ASC
            """,
            (presentation_id,),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def get_item(item_id: int) -> dict | None:
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def create_item(
    presentation_id: int,
    title: str,
    item_type: str,
    file_path: str | None = None,
    page_count: int = 1,
    content_text: str = "",
    notes: str = "",
) -> dict:
    now = _utc_now()
    conn = get_connection()
    try:
        max_order = conn.execute(
            "SELECT COALESCE(MAX(sort_order), -1) FROM items WHERE presentation_id = ?",
            (presentation_id,),
        ).fetchone()[0]
        cur = conn.execute(
            """
            INSERT INTO items (presentation_id, title, item_type, file_path, page_count, content_text, notes, sort_order, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                presentation_id,
                title.strip(),
                item_type,
                file_path,
                page_count,
                content_text,
                notes,
                max_order + 1,
                now,
            ),
        )
        conn.execute(
            "UPDATE presentations SET updated_at = ? WHERE id = ?",
            (now, presentation_id),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM items WHERE id = ?", (cur.lastrowid,)).fetchone()
        return dict(row)
    finally:
        conn.close()


def update_item(
    item_id: int,
    title: str | None = None,
    content_text: str | None = None,
    notes: str | None = None,
) -> dict | None:
    conn = get_connection()
    try:
        existing = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
        if not existing:
            return None
        new_title = title.strip() if title is not None else existing["title"]
        new_content = content_text if content_text is not None else existing["content_text"]
        new_notes = notes if notes is not None else existing["notes"]
        now = _utc_now()
        conn.execute(
            "UPDATE items SET title = ?, content_text = ?, notes = ? WHERE id = ?",
            (new_title, new_content, new_notes, item_id),
        )
        conn.execute(
            "UPDATE presentations SET updated_at = ? WHERE id = ?",
            (now, existing["presentation_id"]),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
        return dict(row)
    finally:
        conn.close()


def delete_item(item_id: int) -> dict | None:
    conn = get_connection()
    try:
        existing = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
        if not existing:
            return None
        conn.execute("DELETE FROM items WHERE id = ?", (item_id,))
        conn.execute(
            "UPDATE presentations SET updated_at = ? WHERE id = ?",
            (_utc_now(), existing["presentation_id"]),
        )
        conn.commit()
        return dict(existing)
    finally:
        conn.close()


def reorder_items(presentation_id: int, ordered_ids: list[int]) -> list[dict]:
    conn = get_connection()
    try:
        for idx, item_id in enumerate(ordered_ids):
            conn.execute(
                "UPDATE items SET sort_order = ? WHERE id = ? AND presentation_id = ?",
                (idx, item_id, presentation_id),
            )
        conn.execute(
            "UPDATE presentations SET updated_at = ? WHERE id = ?",
            (_utc_now(), presentation_id),
        )
        conn.commit()
        return list_items(presentation_id)
    finally:
        conn.close()


def get_settings() -> dict[str, str]:
    conn = get_connection()
    try:
        rows = conn.execute("SELECT key, value FROM settings").fetchall()
        return {r["key"]: r["value"] for r in rows}
    finally:
        conn.close()


def update_settings(updates: dict[str, str]) -> dict[str, str]:
    conn = get_connection()
    try:
        for k, v in updates.items():
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (k, str(v)),
            )
        conn.commit()
        return get_settings()
    finally:
        conn.close()
