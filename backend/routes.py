import json
from pathlib import Path
from urllib.parse import urlparse

from flask import Blueprint, Response, current_app, jsonify, render_template, request, send_file

from . import db, media


def create_blueprint() -> Blueprint:
    bp = Blueprint("main", __name__)

    @bp.route("/")
    @bp.route("/control")
    def control_page():
        return render_template("control.html")

    @bp.route("/output")
    def output_page():
        return render_template("output.html")

    # ---- Settings ----
    @bp.route("/api/settings", methods=["GET"])
    def api_get_settings():
        return jsonify(db.get_settings())

    @bp.route("/api/settings", methods=["PUT", "PATCH"])
    def api_update_settings():
        data = request.get_json(silent=True) or {}
        allowed = {"language", "transition", "standby_title", "standby_subtitle", "aspect_fit"}
        updates = {k: str(v) for k, v in data.items() if k in allowed}
        saved = db.update_settings(updates)
        current_app.config["STATE"].apply_settings(saved)
        return jsonify(saved)

    # ---- Presentations ----
    @bp.route("/api/presentations", methods=["GET"])
    def api_list_presentations():
        return jsonify(db.list_presentations())

    @bp.route("/api/presentations", methods=["POST"])
    def api_create_presentation():
        data = request.get_json(silent=True) or {}
        title = (data.get("title") or "").strip()
        if not title:
            return jsonify({"error": "Title is required"}), 400
        description = data.get("description") or ""
        return jsonify(db.create_presentation(title, description)), 201

    @bp.route("/api/presentations/<int:pres_id>", methods=["PUT", "PATCH"])
    def api_update_presentation(pres_id: int):
        data = request.get_json(silent=True) or {}
        title = (data.get("title") or "").strip()
        if not title:
            return jsonify({"error": "Title is required"}), 400
        updated = db.update_presentation(pres_id, title, data.get("description") or "")
        if not updated:
            return jsonify({"error": "Presentation not found"}), 404
        return jsonify(updated)

    @bp.route("/api/presentations/<int:pres_id>", methods=["DELETE"])
    def api_delete_presentation(pres_id: int):
        items_info = db.delete_presentation(pres_id)
        state = current_app.config["STATE"]
        for item_id, file_path in items_info:
            state.clear_item_if_live(item_id)
            media.cleanup_item_files(item_id, file_path)
        return jsonify({"ok": True})

    # ---- Items ----
    @bp.route("/api/presentations/<int:pres_id>/items", methods=["GET"])
    def api_list_items(pres_id: int):
        return jsonify(db.list_items(pres_id))

    @bp.route("/api/presentations/<int:pres_id>/items/upload", methods=["POST"])
    def api_upload_items(pres_id: int):
        files = request.files.getlist("files")
        if not files:
            single = request.files.get("file")
            if single:
                files = [single]
        if not files:
            return jsonify({"error": "No files uploaded"}), 400

        created = []
        errors = []
        for f in files:
            if not f or not f.filename:
                continue
            try:
                stored_name, item_type, page_count = media.save_uploaded_file(f)
                title = Path(f.filename).stem
                item = db.create_item(
                    presentation_id=pres_id,
                    title=title,
                    item_type=item_type,
                    file_path=stored_name,
                    page_count=page_count,
                )
                if item_type == "pdf":
                    try:
                        media.render_pdf_page(item["id"], stored_name, 1)
                    except Exception:
                        pass
                    media.prewarm_item_pages(item["id"], stored_name, "pdf", page_count, start_page=2)
                elif item_type == "pptx":
                    try:
                        media.render_pptx_page(item["id"], stored_name, 1)
                    except Exception:
                        pass
                    media.prewarm_item_pages(item["id"], stored_name, "pptx", page_count, start_page=2)
                created.append(item)
            except Exception as exc:
                errors.append({"filename": f.filename, "error": str(exc)})

        if not created and errors:
            return jsonify({"error": errors[0]["error"], "errors": errors}), 400
        return jsonify({"items": created, "errors": errors}), 201

    @bp.route("/api/presentations/<int:pres_id>/items/text", methods=["POST"])
    def api_create_text_item(pres_id: int):
        data = request.get_json(silent=True) or {}
        title = (data.get("title") or "").strip() or "New Slide"
        slide_payload = {
            "heading": data.get("heading", ""),
            "body": data.get("body", ""),
            "bg_color": data.get("bg_color", "#090D18"),
            "text_color": data.get("text_color", "#F1F3FF"),
            "align": data.get("align", "center"),
            "font_scale": data.get("font_scale", "lg"),
        }
        item = db.create_item(
            presentation_id=pres_id,
            title=title,
            item_type="text",
            file_path=None,
            page_count=1,
            content_text=json.dumps(slide_payload, ensure_ascii=False),
            notes=data.get("notes", ""),
        )
        return jsonify(item), 201

    def _normalize_web_url(raw_url: str) -> tuple[str, str]:
        url = (raw_url or "").strip()
        if not url:
            raise ValueError("URL is required")
        lower = url.lower()
        if lower.startswith(("javascript:", "data:", "vbscript:", "file:", "mailto:")):
            raise ValueError("Invalid website URL")
        if "://" not in url:
            url = f"https://{url}"
        parsed = urlparse(url)
        host = parsed.hostname or ""
        if parsed.scheme not in ("http", "https") or not host or ("." not in host and host != "localhost"):
            raise ValueError("Invalid website URL")
        return url, parsed.netloc

    @bp.route("/api/presentations/<int:pres_id>/items/web", methods=["POST"])
    def api_create_web_item(pres_id: int):
        data = request.get_json(silent=True) or {}
        try:
            url, host = _normalize_web_url(data.get("url", ""))
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        title = (data.get("title") or "").strip() or host
        web_payload = {"url": url}
        item = db.create_item(
            presentation_id=pres_id,
            title=title,
            item_type="web",
            file_path=None,
            page_count=1,
            content_text=json.dumps(web_payload, ensure_ascii=False),
            notes=data.get("notes", ""),
        )
        return jsonify(item), 201

    @bp.route("/api/items/<int:item_id>", methods=["PUT", "PATCH"])
    def api_update_item(item_id: int):
        data = request.get_json(silent=True) or {}
        existing = db.get_item(item_id)
        if not existing:
            return jsonify({"error": "Item not found"}), 404

        content_text = None
        if existing["item_type"] == "text" and any(
            k in data for k in ("heading", "body", "bg_color", "text_color", "align", "font_scale")
        ):
            try:
                cur = json.loads(existing["content_text"] or "{}")
            except json.JSONDecodeError:
                cur = {}
            for k in ("heading", "body", "bg_color", "text_color", "align", "font_scale"):
                if k in data:
                    cur[k] = data[k]
            content_text = json.dumps(cur, ensure_ascii=False)
        elif existing["item_type"] == "web" and "url" in data:
            try:
                url, _ = _normalize_web_url(data.get("url", ""))
            except ValueError as exc:
                return jsonify({"error": str(exc)}), 400
            content_text = json.dumps({"url": url}, ensure_ascii=False)

        updated = db.update_item(
            item_id=item_id,
            title=data.get("title"),
            content_text=content_text,
            notes=data.get("notes"),
        )
        if updated:
            current_app.config["STATE"].refresh_item_if_live(updated)
        return jsonify(updated)

    @bp.route("/api/items/<int:item_id>", methods=["DELETE"])
    def api_delete_item(item_id: int):
        removed = db.delete_item(item_id)
        if not removed:
            return jsonify({"error": "Item not found"}), 404
        current_app.config["STATE"].clear_item_if_live(item_id)
        media.cleanup_item_files(item_id, removed.get("file_path"))
        return jsonify({"ok": True})

    @bp.route("/api/presentations/<int:pres_id>/items/reorder", methods=["POST"])
    def api_reorder_items(pres_id: int):
        data = request.get_json(silent=True) or {}
        ordered_ids = data.get("ordered_ids") or []
        if not isinstance(ordered_ids, list):
            return jsonify({"error": "ordered_ids must be a list"}), 400
        items = db.reorder_items(pres_id, [int(x) for x in ordered_ids])
        return jsonify(items)

    # ---- Media Serving ----
    @bp.route("/media/item/<int:item_id>")
    def serve_item_media(item_id: int):
        item = db.get_item(item_id)
        if not item or not item.get("file_path"):
            return jsonify({"error": "Media not found"}), 404

        if item["item_type"] in ("pdf", "pptx"):
            page = request.args.get("page", default=1, type=int)
            page_count = item.get("page_count", 1)
            page = max(1, min(page, page_count))
            if item["item_type"] == "pdf":
                img_path = media.render_pdf_page(item_id, item["file_path"], page)
            else:
                img_path = media.render_pptx_page(item_id, item["file_path"], page)
            if page < page_count:
                media.prewarm_item_pages(item_id, item["file_path"], item["item_type"], page_count, start_page=page + 1, max_pages=3)
            return send_file(str(img_path), mimetype="image/png", conditional=True, max_age=3600)

        file_path = db.UPLOADS_DIR / item["file_path"]
        if not file_path.exists():
            return jsonify({"error": "File missing on disk"}), 404
        return send_file(str(file_path), conditional=True)

    # ---- Live State & Output Controls ----
    @bp.route("/api/live/state", methods=["GET"])
    def api_live_state():
        return jsonify(current_app.config["STATE"].get_snapshot())

    @bp.route("/api/live/push", methods=["POST"])
    def api_live_push():
        data = request.get_json(silent=True) or {}
        item_id = data.get("item_id")
        page = int(data.get("page", 1))
        if not item_id:
            return jsonify({"error": "item_id is required"}), 400
        item = db.get_item(int(item_id))
        if not item:
            return jsonify({"error": "Item not found"}), 404
        snapshot = current_app.config["STATE"].push_live(item, page=page)
        return jsonify(snapshot)

    @bp.route("/api/live/page", methods=["POST"])
    def api_live_page():
        data = request.get_json(silent=True) or {}
        page = int(data.get("page", 1))
        return jsonify(current_app.config["STATE"].set_live_page(page))

    @bp.route("/api/live/mode", methods=["POST"])
    def api_live_mode():
        data = request.get_json(silent=True) or {}
        mode = data.get("mode", "")
        try:
            snapshot = current_app.config["STATE"].set_mode(mode)
            return jsonify(snapshot)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @bp.route("/api/live/video", methods=["POST"])
    def api_live_video():
        data = request.get_json(silent=True) or {}
        action = data.get("action", "")
        time_val = float(data.get("time", 0.0))
        try:
            snapshot = current_app.config["STATE"].send_video_command(action, time_val)
            return jsonify(snapshot)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @bp.route("/api/live/video_status", methods=["POST"])
    def api_live_video_status():
        data = request.get_json(silent=True) or {}
        snapshot = current_app.config["STATE"].update_video_status(data)
        return jsonify({"ok": True, "revision": snapshot["revision"]})

    @bp.route("/api/stream")
    def api_stream():
        state = current_app.config["STATE"]

        def event_stream():
            q, snapshot = state.subscribe()
            try:
                yield f"event: state\ndata: {json.dumps(snapshot, ensure_ascii=False)}\n\n"
                while True:
                    try:
                        msg = q.get(timeout=20)
                        yield msg
                    except Exception:
                        yield ": keepalive\n\n"
            finally:
                state.unsubscribe(q)

        return Response(
            event_stream(),
            mimetype="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "X-Accel-Buffering": "no",
                "Connection": "keep-alive",
            },
        )

    # ---- Desktop Displays / Window Controls ----
    @bp.route("/api/displays", methods=["GET"])
    def api_displays():
        ctrl = current_app.config.get("WINDOW_CTRL")
        if not ctrl:
            return jsonify({"has_desktop_windows": False, "screens": []})
        return jsonify(ctrl.get_status())

    @bp.route("/api/displays/move", methods=["POST"])
    def api_displays_move():
        ctrl = current_app.config.get("WINDOW_CTRL")
        if not ctrl:
            return jsonify({"error": "Not running in desktop window mode"}), 400
        data = request.get_json(silent=True) or {}
        screen_index = int(data.get("screen_index", 0))
        fullscreen = bool(data.get("fullscreen", False))
        return jsonify(ctrl.move_output_to_screen(screen_index, fullscreen=fullscreen))

    @bp.route("/api/displays/fullscreen", methods=["POST"])
    def api_displays_fullscreen():
        ctrl = current_app.config.get("WINDOW_CTRL")
        if not ctrl:
            return jsonify({"error": "Not running in desktop window mode"}), 400
        return jsonify(ctrl.toggle_output_fullscreen())

    @bp.route("/api/displays/extend", methods=["POST"])
    def api_displays_extend():
        ctrl = current_app.config.get("WINDOW_CTRL")
        if not ctrl:
            return jsonify({"error": "Not running in desktop window mode"}), 400
        return jsonify(ctrl.extend_displays())

    @bp.route("/api/displays/visibility", methods=["POST"])
    def api_displays_visibility():
        ctrl = current_app.config.get("WINDOW_CTRL")
        if not ctrl:
            return jsonify({"error": "Not running in desktop window mode"}), 400
        data = request.get_json(silent=True) or {}
        visible = bool(data.get("visible", True))
        return jsonify(ctrl.set_output_visibility(visible))

    return bp
