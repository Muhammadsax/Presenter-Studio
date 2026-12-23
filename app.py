import argparse
import socket
import sys
import threading
import time

from flask import Flask
from werkzeug.serving import make_server

from backend import db
from backend.routes import create_blueprint
from backend.state import LiveStateManager
from backend.window_ctrl import WindowController


def create_app(window_ctrl: WindowController | None = None) -> Flask:
    app = Flask(
        __name__,
        template_folder=str(db.BUNDLE_DIR / "templates"),
        static_folder=str(db.BUNDLE_DIR / "static"),
    )
    app.config["MAX_CONTENT_LENGTH"] = 512 * 1024 * 1024  # 512 MB
    app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 0

    db.init_db()
    settings = db.get_settings()
    app.config["STATE"] = LiveStateManager(settings)
    app.config["WINDOW_CTRL"] = window_ctrl

    app.register_blueprint(create_blueprint())
    return app


def find_free_port(preferred: int = 5055) -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if s.connect_ex(("127.0.0.1", preferred)) != 0:
            return preferred
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def start_server(app: Flask, host: str, port: int):
    server = make_server(host, port, app, threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server


def main() -> None:
    parser = argparse.ArgumentParser(description="StageDeck — Presentation Controller")
    parser.add_argument("--headless", action="store_true", help="Run Flask server only without PyWebView desktop windows")
    parser.add_argument("--port", type=int, default=0, help="Port to bind the local Flask server")
    args = parser.parse_args()

    port = args.port if args.port > 0 else find_free_port(5055)
    window_ctrl = None if args.headless else WindowController()
    flask_app = create_app(window_ctrl=window_ctrl)
    server = start_server(flask_app, "127.0.0.1", port)

    base_url = f"http://127.0.0.1:{port}"
    if args.headless:
        print(f"StageDeck running in headless mode:")
        print(f"  Control Studio : {base_url}/control")
        print(f"  Live Output    : {base_url}/output")
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            server.shutdown()
        return

    import webview

    screens = webview.screens or []
    has_second_screen = len(screens) > 1
    initial_screen_idx = 1 if has_second_screen else 0
    primary_screen = screens[0] if screens else None
    external_screen = screens[1] if has_second_screen else primary_screen

    control_win = webview.create_window(
        "StageDeck — استوديو العرض التقديمي",
        f"{base_url}/control",
        screen=primary_screen,
        width=1380,
        height=860,
        min_size=(960, 640),
        background_color="#090D18",
    )

    if has_second_screen:
        sec = screens[1]
        out_x = int(getattr(sec, "x", 100))
        out_y = int(getattr(sec, "y", 100))
        out_w = int(getattr(sec, "width", 1280))
        out_h = int(getattr(sec, "height", 720))
    else:
        out_x, out_y, out_w, out_h = 120, 120, 960, 540

    output_win = webview.create_window(
        "StageDeck — شاشة العرض (Live Output)",
        f"{base_url}/output",
        screen=external_screen,
        x=out_x,
        y=out_y,
        width=out_w,
        height=out_h,
        min_size=(480, 320),
        fullscreen=has_second_screen,
        hidden=not has_second_screen,
        background_color="#000000",
    )

    window_ctrl.register_windows(
        control_win,
        output_win,
        initial_screen_idx=initial_screen_idx,
        initial_visible=has_second_screen,
        initial_fullscreen=has_second_screen,
    )

    def on_control_closing():
        window_ctrl.shutting_down = True
        try:
            output_win.destroy()
        except Exception:
            pass
        return True

    def on_output_closing():
        if window_ctrl.shutting_down:
            return True
        window_ctrl.set_output_visibility(False)
        return False

    control_win.events.closing += on_control_closing
    output_win.events.closing += on_output_closing

    def on_ready():
        if has_second_screen:
            time.sleep(0.3)
            window_ctrl.ensure_control_on_primary()
            window_ctrl.move_output_to_screen(1, fullscreen=True)
        window_ctrl.start_display_watcher()

    icon_file = db.BUNDLE_DIR / "static" / "img" / "app_icon.ico"
    icon_arg = str(icon_file) if icon_file.exists() else None

    try:
        webview.start(on_ready, debug=False, icon=icon_arg)
    finally:
        window_ctrl.shutting_down = True
        server.shutdown()


if __name__ == "__main__":
    main()
