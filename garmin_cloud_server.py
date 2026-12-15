#!/usr/bin/env python3
"""
FYN Cloud Garmin Sync Microservice (Render Free Web Service — $0/mo)
Exposes CORS-enabled /api/garmin/* endpoints for fynindia.shop & iPhone PWA.
"""

import http.server
import json
import os
import socketserver
from urllib.parse import urlparse, parse_qs

import garmin_bridge


class GarminCloudHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Max-Age", "86400")

    def send_json(self, data, status=200):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._send_cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def _session_token(self):
        auth = self.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            return auth.replace("Bearer ", "", 1).strip()
        return ""

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        if path in ("/", "/healthz"):
            return self.send_json({
                "ok": True,
                "service": "fyn-garmin-cloud-sync",
                "garminconnect_installed": garmin_bridge.garmin_available(),
            })

        if path == "/api/garmin/status":
            tok = self._session_token()
            uid = garmin_bridge.resolve_uid_for_session(tok)
            verify = query.get("verify", [""])[0] == "1"
            return self.send_json(garmin_bridge.garmin_status(uid, session_token=tok, verify=verify))

        return self.send_json({"error": "Not found"}, status=404)

    def do_POST(self):
        path = urlparse(self.path).path
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            body = json.loads(raw.decode("utf-8"))
        except Exception:
            body = {}

        tok = self._session_token()
        uid = garmin_bridge.resolve_uid_for_session(tok)

        if path == "/api/garmin/connect":
            mfa_code = (body.get("mfa_code") or "").strip()
            email = (body.get("email") or "").strip()
            password = body.get("password") or ""
            is_cn = bool(body.get("is_cn", False))
            try:
                if mfa_code:
                    res = garmin_bridge.garmin_submit_mfa(uid, mfa_code, session_token=tok)
                elif email and password:
                    res = garmin_bridge.garmin_connect_start(uid, email, password, is_cn=is_cn, session_token=tok)
                else:
                    return self.send_json({"error": "Garmin email & password (or MFA code) required."}, status=400)
                return self.send_json(res)
            except Exception as exc:
                return self.send_json({"error": f"Garmin Connect login failed: {exc}"}, status=400)

        if path == "/api/garmin/disconnect":
            return self.send_json(garmin_bridge.garmin_disconnect(uid, session_token=tok))

        if path == "/api/garmin/sync":
            base_date = str(body.get("date") or "")[:10] or None
            if not base_date:
                from datetime import date
                base_date = date.today().isoformat()
            days = body.get("days") or 2
            try:
                res = garmin_bridge.sync_garmin_days(uid, base_date, num_days=days, session_token=tok)
                return self.send_json(res)
            except Exception as exc:
                msg = str(exc)
                status = 401 if "not connected" in msg.lower() else 502
                return self.send_json({"error": msg, "needs_connect": status == 401}, status=status)

        if path == "/api/garmin/upload-workout":
            from datetime import date
            title = str(body.get("title") or "FYN Strength Session").strip()
            exercises = body.get("exercises") or []
            schedule_date = str(body.get("schedule_date") or date.today().isoformat())[:10] if body.get("schedule", True) else None
            description = str(body.get("description") or "Synced from FYN Health & Performance OS").strip()
            if not exercises:
                return self.send_json({"error": "At least 1 exercise is required to send to Garmin."}, status=400)
            try:
                res = garmin_bridge.upload_strength_workout(
                    uid, title=title, exercises=exercises,
                    schedule_date=schedule_date, description=description, session_token=tok
                )
                return self.send_json(res)
            except Exception as exc:
                msg = str(exc)
                status = 401 if "not connected" in msg.lower() else 502
                return self.send_json({"error": msg, "needs_connect": status == 401}, status=status)

        return self.send_json({"error": "Endpoint not found"}, status=404)


class ThreadedCloudServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "10000"))
    server = ThreadedCloudServer(("0.0.0.0", port), GarminCloudHandler)
    print(f"FYN Garmin Cloud Sync running on 0.0.0.0:{port}")
    server.serve_forever()
