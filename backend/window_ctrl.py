import subprocess
import sys
import threading
import time


class WindowController:
    """Manages PyWebView Control and Output windows safely across threads."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.control_window = None
        self.output_window = None
        self.is_fullscreen = False
        self.is_output_visible = True
        self.active_screen_index = 0
        self.shutting_down = False
        self._watcher_started = False

    def register_windows(
        self,
        control_window,
        output_window,
        initial_screen_idx: int = 0,
        initial_visible: bool = True,
        initial_fullscreen: bool = False,
    ) -> None:
        with self._lock:
            self.control_window = control_window
            self.output_window = output_window
            self.active_screen_index = initial_screen_idx
            self.is_output_visible = initial_visible
            self.is_fullscreen = initial_fullscreen

    def get_screens(self) -> list[dict]:
        try:
            import webview

            screens = webview.screens or []
            result = []
            for idx, scr in enumerate(screens):
                result.append(
                    {
                        "index": idx,
                        "x": int(getattr(scr, "x", 0)),
                        "y": int(getattr(scr, "y", 0)),
                        "width": int(getattr(scr, "width", 1920)),
                        "height": int(getattr(scr, "height", 1080)),
                        "name": f"Screen {idx + 1}",
                        "is_primary": idx == 0,
                    }
                )
            return result
        except Exception:
            return [
                {
                    "index": 0,
                    "x": 0,
                    "y": 0,
                    "width": 1920,
                    "height": 1080,
                    "name": "Screen 1",
                    "is_primary": True,
                }
            ]

    def get_status(self) -> dict:
        with self._lock:
            return {
                "has_desktop_windows": self.output_window is not None,
                "is_fullscreen": self.is_fullscreen,
                "is_output_visible": self.is_output_visible,
                "active_screen_index": self.active_screen_index,
                "screens": self.get_screens(),
            }

    def ensure_control_on_primary(self) -> None:
        """Keep the Control Studio window on the primary laptop screen."""
        screens = self.get_screens()
        if len(screens) < 2:
            return
        primary = screens[0]
        with self._lock:
            cwin = self.control_window
            if cwin is None:
                return
            try:
                cx = int(getattr(cwin, "x", primary["x"]))
                cy = int(getattr(cwin, "y", primary["y"]))
                in_primary = (
                    primary["x"] - 50 <= cx < primary["x"] + primary["width"]
                    and primary["y"] - 50 <= cy < primary["y"] + primary["height"]
                )
                if not in_primary:
                    cwin.move(primary["x"] + 30, primary["y"] + 30)
            except Exception:
                pass

    def move_output_to_screen(self, screen_index: int, fullscreen: bool = False) -> dict:
        screens = self.get_screens()
        if not screens:
            return self.get_status()
        idx = max(0, min(screen_index, len(screens) - 1))
        target = screens[idx]

        with self._lock:
            win = self.output_window
            if win is None:
                return self.get_status()

            was_fs = self.is_fullscreen
            try:
                if not self.is_output_visible:
                    win.show()
                    self.is_output_visible = True
                if was_fs:
                    win.toggle_fullscreen()
                    self.is_fullscreen = False
                    time.sleep(0.08)

                if fullscreen:
                    win.move(target["x"], target["y"])
                    win.resize(target["width"], target["height"])
                    time.sleep(0.1)
                    win.toggle_fullscreen()
                    self.is_fullscreen = True
                else:
                    w = min(1280, max(800, target["width"] - 120))
                    h = min(720, max(500, target["height"] - 120))
                    win.resize(w, h)
                    win.move(target["x"] + 60, target["y"] + 60)
                self.active_screen_index = idx
            except Exception:
                pass
        return self.get_status()

    def toggle_output_fullscreen(self) -> dict:
        with self._lock:
            win = self.output_window
            if win is None:
                return self.get_status()
            try:
                if not self.is_output_visible:
                    win.show()
                    self.is_output_visible = True
                win.toggle_fullscreen()
                self.is_fullscreen = not self.is_fullscreen
            except Exception:
                pass
        return self.get_status()

    def set_output_visibility(self, visible: bool) -> dict:
        with self._lock:
            win = self.output_window
            if win is None:
                return self.get_status()
            try:
                if visible:
                    win.show()
                    self.is_output_visible = True
                else:
                    if self.is_fullscreen:
                        win.toggle_fullscreen()
                        self.is_fullscreen = False
                    win.hide()
                    self.is_output_visible = False
            except Exception:
                pass
        return self.get_status()

    def start_display_watcher(self) -> None:
        """Watch for external display connect/disconnect and route Output window automatically."""
        with self._lock:
            if self._watcher_started:
                return
            self._watcher_started = True

        def _watch():
            last_count = len(self.get_screens())
            while not self.shutting_down:
                time.sleep(1.5)
                if self.shutting_down:
                    break
                screens = self.get_screens()
                count = len(screens)
                if count != last_count:
                    if count > 1 and last_count <= 1:
                        # External display connected: keep Control on primary, send Output fullscreen to external
                        self.ensure_control_on_primary()
                        self.move_output_to_screen(1, fullscreen=True)
                    elif count == 1 and last_count > 1:
                        # External display disconnected: hide Output so it doesn't cover Control on laptop
                        if self.active_screen_index >= 1:
                            self.set_output_visibility(False)
                            with self._lock:
                                self.active_screen_index = 0
                    last_count = count

        threading.Thread(target=_watch, daemon=True).start()

    def extend_displays(self) -> dict:
        """Ask Windows to switch from Duplicate to Extend mode, then route Output to external screen."""
        if sys.platform == "win32":
            try:
                subprocess.Popen(["displayswitch.exe", "/extend"])
                time.sleep(1.5)
            except Exception:
                pass
        screens = self.get_screens()
        if len(screens) > 1:
            self.ensure_control_on_primary()
            return self.move_output_to_screen(1, fullscreen=True)
        return self.get_status()
