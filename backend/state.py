import json
import queue
import threading
from copy import deepcopy


class LiveStateManager:
    """Thread-safe state store and SSE broadcaster for Presenter <-> Output sync."""

    def __init__(self, initial_settings: dict[str, str] | None = None) -> None:
        self._lock = threading.Lock()
        self._subscribers: list[queue.Queue[str]] = []
        settings = initial_settings or {}
        self._state: dict = {
            "mode": "standby",  # 'live' | 'blackout' | 'standby' | 'freeze'
            "live_item": None,
            "live_page": 1,
            "transition": settings.get("transition", "fade"),
            "aspect_fit": settings.get("aspect_fit", "contain"),
            "standby_title": settings.get("standby_title", "مرحباً بكم | Welcome"),
            "standby_subtitle": settings.get(
                "standby_subtitle", "سيبدأ العرض قريباً — Presentation starting soon"
            ),
            "video_command": {"action": "none", "time": 0.0, "seq": 0},
            "video_status": {"playing": False, "current_time": 0.0, "duration": 0.0, "muted": False},
            "revision": 1,
        }

    def get_snapshot(self) -> dict:
        with self._lock:
            return deepcopy(self._state)

    def _broadcast_locked(self, event_name: str = "state") -> None:
        self._state["revision"] += 1
        payload = f"event: {event_name}\ndata: {json.dumps(self._state, ensure_ascii=False)}\n\n"
        dead: list[queue.Queue[str]] = []
        for q in self._subscribers:
            try:
                q.put_nowait(payload)
            except queue.Full:
                dead.append(q)
        for q in dead:
            if q in self._subscribers:
                self._subscribers.remove(q)

    def subscribe(self) -> tuple[queue.Queue[str], dict]:
        q: queue.Queue[str] = queue.Queue(maxsize=64)
        with self._lock:
            self._subscribers.append(q)
            snapshot = deepcopy(self._state)
        return q, snapshot

    def unsubscribe(self, q: queue.Queue[str]) -> None:
        with self._lock:
            if q in self._subscribers:
                self._subscribers.remove(q)

    def push_live(self, item: dict, page: int = 1) -> dict:
        with self._lock:
            clamped_page = max(1, min(page, item.get("page_count", 1)))
            self._state["live_item"] = item
            self._state["live_page"] = clamped_page
            self._state["mode"] = "live"
            self._state["video_command"] = {"action": "reset", "time": 0.0, "seq": self._state["video_command"]["seq"] + 1}
            self._state["video_status"] = {"playing": False, "current_time": 0.0, "duration": 0.0, "muted": False}
            self._broadcast_locked()
            return deepcopy(self._state)

    def set_live_page(self, page: int) -> dict:
        with self._lock:
            item = self._state.get("live_item")
            if item:
                self._state["live_page"] = max(1, min(page, item.get("page_count", 1)))
                if self._state["mode"] != "freeze":
                    self._state["mode"] = "live"
                self._broadcast_locked()
            return deepcopy(self._state)

    def refresh_item_if_live(self, item: dict) -> dict:
        with self._lock:
            current = self._state.get("live_item")
            if current and current["id"] == item["id"]:
                self._state["live_item"] = item
                self._broadcast_locked()
            return deepcopy(self._state)

    def clear_item_if_live(self, item_id: int) -> dict:
        with self._lock:
            current = self._state.get("live_item")
            if current and current["id"] == item_id:
                self._state["live_item"] = None
                self._state["live_page"] = 1
                self._state["mode"] = "standby"
                self._broadcast_locked()
            return deepcopy(self._state)

    def set_mode(self, mode: str) -> dict:
        if mode not in ("live", "blackout", "standby", "freeze"):
            raise ValueError(f"Unsupported mode: {mode}")
        with self._lock:
            if mode == "live" and self._state["live_item"] is None:
                self._state["mode"] = "standby"
            else:
                self._state["mode"] = mode
            self._broadcast_locked()
            return deepcopy(self._state)

    def send_video_command(self, action: str, time_val: float = 0.0) -> dict:
        if action not in ("play", "pause", "seek", "mute", "unmute", "restart"):
            raise ValueError(f"Unsupported video action: {action}")
        with self._lock:
            seq = self._state["video_command"]["seq"] + 1
            self._state["video_command"] = {
                "action": action,
                "time": float(time_val),
                "seq": seq,
            }
            self._broadcast_locked("video")
            return deepcopy(self._state)

    def update_video_status(self, status: dict) -> dict:
        with self._lock:
            self._state["video_status"] = {
                "playing": bool(status.get("playing", False)),
                "current_time": float(status.get("current_time", 0.0)),
                "duration": float(status.get("duration", 0.0)),
                "muted": bool(status.get("muted", False)),
            }
            self._broadcast_locked("video_status")
            return deepcopy(self._state)

    def apply_settings(self, settings: dict[str, str]) -> dict:
        with self._lock:
            if "transition" in settings:
                self._state["transition"] = settings["transition"]
            if "aspect_fit" in settings:
                self._state["aspect_fit"] = settings["aspect_fit"]
            if "standby_title" in settings:
                self._state["standby_title"] = settings["standby_title"]
            if "standby_subtitle" in settings:
                self._state["standby_subtitle"] = settings["standby_subtitle"]
            self._broadcast_locked()
            return deepcopy(self._state)
