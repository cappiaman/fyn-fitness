#!/usr/bin/env python3
"""
Shared Garmin Connect Bridge for FYN Health OS
- Works identically on localhost (server.py) and Render Free cloud microservice (garmin_cloud_server.py)
- Persists Garmin OAuth tokens both locally and in Supabase (public.garmin_sessions via authenticated RPC)
  so ephemeral cloud containers survive restarts/sleeps without requiring re-login.
"""

import json
import os
import shutil
import threading
import urllib.error
import urllib.request
from datetime import datetime, timedelta

try:
    from garminconnect import Garmin as _GarminClient
    _GARMIN_AVAILABLE = True
except Exception:
    _GarminClient = None
    _GARMIN_AVAILABLE = False

SUPABASE_URL = os.environ.get("SUPABASE_URL", "https://oqrlyhcgilmqnynvhunr.supabase.co").rstrip("/")
SUPABASE_ANON_KEY = os.environ.get(
    "SUPABASE_ANON_KEY",
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9xcmx5aGNnaWxtcW55bnZodW5yIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU1MjMxNTEsImV4cCI6MjExMTA5OTE1MX0.gJBweQQGwLqaxj5Uu35bgxQQkx_vfKmppoazebV0YqU",
)

_DEFAULT_TOKEN_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".fyn_garmin_tokens")
GARMIN_TOKEN_BASE = os.environ.get("GARMIN_TOKEN_BASE", _DEFAULT_TOKEN_DIR)
try:
    os.makedirs(GARMIN_TOKEN_BASE, exist_ok=True)
except Exception:
    GARMIN_TOKEN_BASE = "/tmp/.fyn_garmin_tokens"
    os.makedirs(GARMIN_TOKEN_BASE, exist_ok=True)

_GARMIN_MFA_WAITERS = {}
_GARMIN_MFA_LOCK = threading.Lock()


def garmin_available():
    return _GARMIN_AVAILABLE


def canonical_uid(user_id):
    try:
        uid = int(user_id or 5)
    except Exception:
        uid = 5
    return 5 if uid in (3, 5) else uid


def _token_dir(user_id):
    return os.path.join(GARMIN_TOKEN_BASE, f"user_{canonical_uid(user_id)}")


def has_local_tokens(user_id):
    d = _token_dir(user_id)
    p1 = os.path.join(d, "oauth1_token.json")
    p2 = os.path.join(d, "oauth2_token.json")
    if not (os.path.isfile(p1) and os.path.isfile(p2)):
        return False
    try:
        if os.path.getsize(p1) < 10 or os.path.getsize(p2) < 10:
            return False
        with open(p1, "r", encoding="utf-8") as f1:
            json.load(f1)
        with open(p2, "r", encoding="utf-8") as f2:
            json.load(f2)
        return True
    except Exception:
        return False


def _supabase_rpc(fn_name, payload, timeout=8):
    url = f"{SUPABASE_URL}/rest/v1/rpc/{fn_name}"
    headers = {
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": f"Bearer {SUPABASE_ANON_KEY}",
        "Content-Type": "application/json",
    }
    req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else {}


def _sync_tokens_to_supabase(user_id, session_token, display_name="", full_name=""):
    if not session_token or not has_local_tokens(user_id):
        return False
    d = _token_dir(user_id)
    try:
        with open(os.path.join(d, "oauth1_token.json"), "r", encoding="utf-8") as f1:
            oauth1_json = f1.read()
        with open(os.path.join(d, "oauth2_token.json"), "r", encoding="utf-8") as f2:
            oauth2_json = f2.read()
        res = _supabase_rpc("fyn_garmin_save_session", {
            "p_token": str(session_token).strip(),
            "p_oauth1": oauth1_json,
            "p_oauth2": oauth2_json,
            "p_display_name": display_name or "",
            "p_full_name": full_name or "",
        })
        return bool(isinstance(res, dict) and res.get("ok"))
    except Exception as exc:
        print(f"[Garmin Cloud Token Save Warning]: {exc}")
        return False


def _restore_tokens_from_supabase(user_id, session_token):
    if not session_token:
        return None
    try:
        res = _supabase_rpc("fyn_garmin_get_session", {"p_token": str(session_token).strip()})
        if not isinstance(res, dict) or not res.get("connected"):
            return None
        uid = canonical_uid(res.get("user_id") or user_id)
        d = _token_dir(uid)
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "oauth1_token.json"), "w", encoding="utf-8") as f1:
            f1.write(str(res.get("oauth1_json") or ""))
        with open(os.path.join(d, "oauth2_token.json"), "w", encoding="utf-8") as f2:
            f2.write(str(res.get("oauth2_json") or ""))
        return {
            "user_id": uid,
            "display_name": res.get("display_name") or "",
            "full_name": res.get("full_name") or "",
        }
    except Exception as exc:
        print(f"[Garmin Cloud Token Restore Warning]: {exc}")
        return None


def resolve_uid_for_session(session_token, default_uid=5):
    if not session_token:
        return canonical_uid(default_uid)
    try:
        url = f"{SUPABASE_URL}/rest/v1/sessions?select=user_id&token=eq.{urllib.request.quote(str(session_token).strip())}&limit=1"
        headers = {
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": f"Bearer {SUPABASE_ANON_KEY}",
        }
        req = urllib.request.Request(url, headers=headers, method="GET")
        with urllib.request.urlopen(req, timeout=6) as resp:
            rows = json.loads(resp.read().decode("utf-8") or "[]")
            if rows and rows[0].get("user_id"):
                return canonical_uid(rows[0]["user_id"])
    except Exception:
        pass
    return canonical_uid(default_uid)


def load_garmin_client(user_id, session_token=None):
    if not _GARMIN_AVAILABLE:
        raise RuntimeError("garminconnect package is not installed on this server.")
    uid = canonical_uid(user_id)
    restored_meta = None
    if not has_local_tokens(uid) and session_token:
        restored_meta = _restore_tokens_from_supabase(uid, session_token)
    d = _token_dir(uid)
    if not has_local_tokens(uid):
        raise RuntimeError("Garmin Connect is not connected yet.")
    api = _GarminClient()
    try:
        api.login(d)
    except Exception as login_err:
        # Try direct garth.load(d) if oauth2 token is still valid (avoids extra profile/settings calls)
        try:
            api = _GarminClient()
            api.garth.load(d)
            if not getattr(api.garth.oauth2_token, "expired", True):
                if restored_meta and not getattr(api, "full_name", ""):
                    api.full_name = restored_meta.get("full_name") or ""
                    api.display_name = restored_meta.get("display_name") or ""
                return api
        except Exception:
            pass
        # Bad/expired local token on Render /tmp: clear & retry from Supabase once, else require reconnect
        for fn in ("oauth1_token.json", "oauth2_token.json"):
            try:
                os.remove(os.path.join(d, fn))
            except Exception:
                pass
        if session_token:
            restored_meta = _restore_tokens_from_supabase(uid, session_token)
            if has_local_tokens(uid):
                try:
                    api = _GarminClient()
                    api.login(d)
                except Exception as retry_err:
                    try:
                        api = _GarminClient()
                        api.garth.load(d)
                        if not getattr(api.garth.oauth2_token, "expired", True):
                            if restored_meta and not getattr(api, "full_name", ""):
                                api.full_name = restored_meta.get("full_name") or ""
                                api.display_name = restored_meta.get("display_name") or ""
                            return api
                    except Exception:
                        pass
                    raise RuntimeError(f"Garmin Connect is not connected / session expired ({retry_err}). Please reconnect Garmin.")
            else:
                raise RuntimeError(f"Garmin Connect is not connected / session expired ({login_err}). Please reconnect Garmin.")
        else:
            raise RuntimeError(f"Garmin Connect is not connected / session expired ({login_err}). Please reconnect Garmin.")
    if restored_meta and not getattr(api, "full_name", ""):
        api.full_name = restored_meta.get("full_name") or ""
        api.display_name = restored_meta.get("display_name") or ""
    if session_token:
        _sync_tokens_to_supabase(uid, session_token, getattr(api, "display_name", "") or "", getattr(api, "full_name", "") or "")
    return api


def garmin_status(user_id, session_token=None, verify=False):
    uid = canonical_uid(user_id)
    connected = has_local_tokens(uid)
    display_name = ""
    full_name = ""
    if not connected and session_token:
        restored = _restore_tokens_from_supabase(uid, session_token)
        if restored:
            connected = True
            display_name = restored.get("display_name") or ""
            full_name = restored.get("full_name") or ""
    if connected and _GARMIN_AVAILABLE and verify:
        try:
            api = load_garmin_client(uid, session_token=session_token)
            display_name = api.display_name or display_name
            full_name = api.full_name or full_name
        except Exception:
            connected = False
    with _GARMIN_MFA_LOCK:
        pending_mfa = uid in _GARMIN_MFA_WAITERS and not _GARMIN_MFA_WAITERS[uid]["done"].is_set()
    return {
        "garminconnect_installed": _GARMIN_AVAILABLE,
        "connected": connected,
        "pending_mfa": pending_mfa,
        "display_name": display_name,
        "full_name": full_name,
    }


def garmin_connect_start(user_id, email, password, is_cn=False, session_token=None):
    if not _GARMIN_AVAILABLE:
        raise RuntimeError("garminconnect package is not installed.")
    uid = canonical_uid(user_id)
    state = {
        "mfa_prompted": threading.Event(),
        "mfa_ready": threading.Event(),
        "done": threading.Event(),
        "mfa_code": None,
        "error": None,
        "result": None,
    }

    def prompt_mfa_cb():
        state["mfa_prompted"].set()
        if not state["mfa_ready"].wait(timeout=300):
            raise RuntimeError("Garmin MFA confirmation timed out.")
        return str(state["mfa_code"] or "").strip()

    def worker():
        try:
            api = _GarminClient(email, password, is_cn=is_cn)
            api.garth.login(email, password, prompt_mfa=prompt_mfa_cb)
            tdir = _token_dir(uid)
            os.makedirs(tdir, exist_ok=True)
            api.garth.dump(tdir)
            api.display_name = api.garth.profile.get("displayName") or ""
            api.full_name = api.garth.profile.get("fullName") or ""
            if session_token:
                _sync_tokens_to_supabase(uid, session_token, api.display_name, api.full_name or email)
            state["result"] = {
                "connected": True,
                "display_name": api.display_name,
                "full_name": api.full_name or email,
            }
        except Exception as exc:
            state["error"] = str(exc)
        finally:
            state["done"].set()

    with _GARMIN_MFA_LOCK:
        _GARMIN_MFA_WAITERS[uid] = state

    threading.Thread(target=worker, daemon=True).start()

    while not state["done"].is_set() and not state["mfa_prompted"].is_set():
        state["done"].wait(timeout=0.1)

    if state["mfa_prompted"].is_set() and not state["done"].is_set():
        return {"mfa_required": True, "message": "Garmin Connect sent a 2FA/MFA code to your email or authenticator. Enter it below."}

    with _GARMIN_MFA_LOCK:
        _GARMIN_MFA_WAITERS.pop(uid, None)
    if state["error"]:
        raise RuntimeError(state["error"])
    return state["result"] or {"connected": True}


def garmin_submit_mfa(user_id, mfa_code, session_token=None):
    uid = canonical_uid(user_id)
    with _GARMIN_MFA_LOCK:
        state = _GARMIN_MFA_WAITERS.get(uid)
    if not state or state["done"].is_set():
        raise RuntimeError("No active Garmin MFA prompt found. Please enter your Garmin email & password again.")
    state["mfa_code"] = str(mfa_code or "").strip()
    state["mfa_ready"].set()
    state["done"].wait(timeout=45)
    with _GARMIN_MFA_LOCK:
        _GARMIN_MFA_WAITERS.pop(uid, None)
    if state["error"]:
        raise RuntimeError(state["error"])
    res = state["result"] or {"connected": True}
    if session_token:
        _sync_tokens_to_supabase(uid, session_token, res.get("display_name", ""), res.get("full_name", ""))
    return res


def garmin_disconnect(user_id, session_token=None):
    uid = canonical_uid(user_id)
    tdir = _token_dir(uid)
    if os.path.isdir(tdir):
        shutil.rmtree(tdir, ignore_errors=True)
    with _GARMIN_MFA_LOCK:
        _GARMIN_MFA_WAITERS.pop(uid, None)
    if session_token:
        try:
            _supabase_rpc("fyn_garmin_delete_session", {"p_token": str(session_token).strip()})
        except Exception:
            pass
    return {"connected": False, "message": "Garmin Connect disconnected."}


def _safe_garmin_call(fn, *args, default=None):
    try:
        res = fn(*args)
        return res if res is not None else default
    except Exception:
        return default


def _parse_gmt_ms(val):
    if isinstance(val, (int, float)):
        return float(val)
    if not val:
        return 0.0
    try:
        s = str(val).replace("Z", "").split(".")[0]
        from datetime import timezone
        return datetime.strptime(s, "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc).timestamp() * 1000.0
    except Exception:
        return 0.0


def _downsample_xy(points, max_pts=48):
    if not points:
        return []
    if len(points) <= max_pts:
        return points
    step = (len(points) - 1) / float(max_pts - 1)
    out = [points[int(round(i * step))] for i in range(max_pts - 1)]
    out.append(points[-1])
    return out


def _build_sleep_chart(slp_raw, sleep_start_ms, sleep_end_ms, sleep_levels):
    if not isinstance(slp_raw, dict) or sleep_end_ms <= sleep_start_ms:
        return None
    span = float(sleep_end_ms - sleep_start_ms)

    def to_pct(ts_ms):
        return round(max(0.0, min(100.0, ((ts_ms - sleep_start_ms) / span) * 100.0)), 1)

    levels = []
    for lv in (sleep_levels or []):
        if not isinstance(lv, dict):
            continue
        s_ms = _parse_gmt_ms(lv.get("startGMT"))
        e_ms = _parse_gmt_ms(lv.get("endGMT"))
        if e_ms > s_ms:
            st = int(round(float(lv.get("activityLevel") if lv.get("activityLevel") is not None else 1)))
            levels.append([to_pct(s_ms), to_pct(e_ms), st])

    def extract_series(raw_list, ts_key, val_key, min_v=0.0, round_digits=1):
        pts = []
        for item in (raw_list or []):
            if not isinstance(item, dict):
                continue
            v = item.get(val_key)
            if v is None:
                continue
            try:
                fv = float(v)
            except Exception:
                continue
            if fv <= min_v:
                continue
            t = _parse_gmt_ms(item.get(ts_key))
            if t <= 0:
                continue
            nv = int(round(fv)) if round_digits == 0 else round(fv, round_digits)
            pts.append([to_pct(t), nv])
        return _downsample_xy(pts, 46)

    movement = extract_series(slp_raw.get("sleepMovement"), "startGMT", "activityLevel", min_v=-0.1, round_digits=2)
    hr = extract_series(slp_raw.get("sleepHeartRate"), "startGMT", "value", min_v=25, round_digits=0)
    bb = extract_series(slp_raw.get("sleepBodyBattery"), "startGMT", "value", min_v=-1, round_digits=0)
    spo2 = extract_series(slp_raw.get("wellnessEpochSPO2DataDTOList"), "epochTimestamp", "spo2Reading", min_v=40, round_digits=0)
    resp = extract_series(slp_raw.get("wellnessEpochRespirationDataDTOList"), "startTimeGMT", "respirationValue", min_v=2, round_digits=1)

    if not levels and not hr and not bb and not spo2 and not resp and not movement:
        return None
    return {
        "levels": levels,
        "movement": movement,
        "hr": hr,
        "bb": bb,
        "spo2": spo2,
        "resp": resp,
    }


def _fmt_local_clock(ts_ms):
    try:
        v = float(ts_ms or 0)
        if v <= 0:
            return ""
        # Garmin local timestamps represent wall-clock ms since epoch
        dt = datetime.utcfromtimestamp(v / 1000.0)
        return dt.strftime("%I:%M %p").lstrip("0")
    except Exception:
        return ""


def fetch_garmin_day(api, d_str):
    summary = _safe_garmin_call(api.get_stats, d_str, default={}) or {}
    hr_raw = _safe_garmin_call(api.get_heart_rates, d_str, default={}) or {}
    slp_raw = _safe_garmin_call(api.get_sleep_data, d_str, default={}) or {}
    hrv_raw = _safe_garmin_call(api.get_hrv_data, d_str, default={}) or {}
    spo2_raw = _safe_garmin_call(api.get_spo2_data, d_str, default={}) or {}
    resp_raw = _safe_garmin_call(api.get_respiration_data, d_str, default={}) or {}
    bb_raw = _safe_garmin_call(api.get_body_battery, d_str, d_str, default=[]) or []
    max_raw = _safe_garmin_call(api.get_max_metrics, d_str, default=[])
    ts_raw = _safe_garmin_call(api.get_training_status, d_str, default={}) or {}
    hyd_raw = _safe_garmin_call(api.get_hydration_data, d_str, default={}) or {}
    bp_raw = _safe_garmin_call(api.get_blood_pressure, d_str, d_str, default={}) or {}
    body_raw = _safe_garmin_call(api.get_body_composition, d_str, d_str, default={}) or {}
    acts_raw = _safe_garmin_call(api.get_activities_by_date, d_str, d_str, default=[]) or []

    steps = int(summary.get("totalSteps") or 0)
    active_kcal = int(round(float(summary.get("activeKilocalories") or 0)))
    basal_kcal = int(round(float(summary.get("bmrKilocalories") or 0)))
    garmin_total_kcal = int(round(float(summary.get("totalKilocalories") or (active_kcal + basal_kcal) or 0)))
    distance_km = round(float(summary.get("totalDistanceMeters") or 0) / 1000.0, 2)
    flights_climbed = int(round(float(summary.get("floorsAscended") or 0)))
    intensity_min = int(round(float(summary.get("moderateIntensityMinutes") or 0) + float(summary.get("vigorousIntensityMinutes") or 0)))
    active_min = int(round((float(summary.get("activeSeconds") or 0) + float(summary.get("highlyActiveSeconds") or 0)) / 60.0))
    sedentary_min = int(round(float(summary.get("sedentarySeconds") or 0) / 60.0))
    exercise_min = intensity_min if intensity_min > 0 else active_min

    dto = slp_raw.get("dailySleepDTO") if isinstance(slp_raw, dict) else {}
    dto = dto or {}
    sleep_start_ms = float(dto.get("sleepStartTimestampGMT") or 0)
    sleep_end_ms = float(dto.get("sleepEndTimestampGMT") or 0)
    sleep_start_local = _fmt_local_clock(dto.get("sleepStartTimestampLocal"))
    sleep_end_local = _fmt_local_clock(dto.get("sleepEndTimestampLocal"))

    resting_hr = int(round(float(
        summary.get("restingHeartRate")
        or (hr_raw.get("restingHeartRate") if isinstance(hr_raw, dict) else 0)
        or (slp_raw.get("restingHeartRate") if isinstance(slp_raw, dict) else 0)
        or 0
    )))
    rhr_7d_avg = int(round(float(
        summary.get("lastSevenDaysAvgRestingHeartRate")
        or (hr_raw.get("lastSevenDaysAvgRestingHeartRate") if isinstance(hr_raw, dict) else 0)
        or 0
    )))
    hr_min = int(round(float(
        summary.get("minAvgHeartRate")
        or summary.get("minHeartRate")
        or (hr_raw.get("minHeartRate") if isinstance(hr_raw, dict) else 0)
        or 0
    )))
    hr_max = int(round(float(
        summary.get("maxAvgHeartRate")
        or summary.get("maxHeartRate")
        or (hr_raw.get("maxHeartRate") if isinstance(hr_raw, dict) else 0)
        or 0
    )))

    hr_vals_raw = (hr_raw.get("heartRateValues") or []) if isinstance(hr_raw, dict) else []
    all_hr_nums = []
    day_hr_nums = []
    slp_hr_nums = []
    elevated_samples = 0
    for pair in hr_vals_raw:
        if not isinstance(pair, (list, tuple)) or len(pair) < 2 or pair[1] is None:
            continue
        try:
            bpm = int(pair[1])
            ts = float(pair[0] or 0)
        except Exception:
            continue
        if bpm <= 25 or bpm >= 240:
            continue
        all_hr_nums.append(bpm)
        if bpm >= 100:
            elevated_samples += 1
        if sleep_start_ms > 0 and sleep_end_ms > sleep_start_ms and sleep_start_ms <= ts <= sleep_end_ms:
            slp_hr_nums.append(bpm)
        else:
            day_hr_nums.append(bpm)

    # Sleep Heart Rate channel directly from sleep payload (more accurate than 24h epoch slice)
    sleep_hr_raw = [int(x.get("value")) for x in (slp_raw.get("sleepHeartRate") or []) if isinstance(x, dict) and x.get("value") and int(x.get("value")) > 25]
    sleep_hr_vals = sleep_hr_raw or slp_hr_nums

    hr_avg = int(round(sum(all_hr_nums) / len(all_hr_nums))) if all_hr_nums else 0
    hr_day_avg = int(round(sum(day_hr_nums) / len(day_hr_nums))) if day_hr_nums else 0
    hr_sleep_avg = int(round(
        (sum(sleep_hr_vals) / len(sleep_hr_vals) if sleep_hr_vals else 0)
        or float(dto.get("averageSpO2HRSleep") or 0)
    ))
    sleep_hr_min = min(sleep_hr_vals) if sleep_hr_vals else 0
    sleep_hr_max = max(sleep_hr_vals) if sleep_hr_vals else 0
    hr_elevated_min = elevated_samples * 2 if all_hr_nums else 0

    # Sleep Architecture & Movement Channels
    deep_h = round(float(dto.get("deepSleepSeconds") or 0) / 3600.0, 2)
    rem_h = round(float(dto.get("remSleepSeconds") or 0) / 3600.0, 2)
    light_h = round(float(dto.get("lightSleepSeconds") or 0) / 3600.0, 2)
    tot_h = round(float(dto.get("sleepTimeSeconds") or 0) / 3600.0, 2)
    if tot_h <= 0 and (deep_h + rem_h + light_h) > 0:
        tot_h = round(deep_h + rem_h + light_h, 2)
    nap_min = int(round(float(dto.get("napTimeSeconds") or 0) / 60.0))
    awake_m = int(round(float(dto.get("awakeSleepSeconds") or 0) / 60.0))
    sleep_score = int(round(float((((dto.get("sleepScores") or {}).get("overall") or {}).get("value")) or 0)))

    slp_mov_vals = [float(x.get("activityLevel")) for x in (slp_raw.get("sleepMovement") or []) if isinstance(x, dict) and x.get("activityLevel") is not None]
    sleep_movement_avg = round(sum(slp_mov_vals) / len(slp_mov_vals), 2) if slp_mov_vals else 0.0
    sleep_stillness_pct = int(round(100.0 * sum(1 for v in slp_mov_vals if v < 1.5) / len(slp_mov_vals))) if slp_mov_vals else 0
    sleep_levels = slp_raw.get("sleepLevels") or []
    sleep_restless_moments = sum(1 for lv in sleep_levels if isinstance(lv, dict) and float(lv.get("activityLevel") or 0) >= 3.0)

    # Sleep Stress Channel
    slp_stress_vals = [int(x.get("value")) for x in (slp_raw.get("sleepStress") or []) if isinstance(x, dict) and x.get("value") is not None and int(x.get("value")) >= 0]
    sleep_stress_avg = int(round(sum(slp_stress_vals) / len(slp_stress_vals))) if slp_stress_vals else 0
    sleep_stress_max = max(slp_stress_vals) if slp_stress_vals else 0

    # Sleep Body Battery Start -> End
    slp_bb_vals = [int(x.get("value")) for x in (slp_raw.get("sleepBodyBattery") or []) if isinstance(x, dict) and x.get("value") is not None and int(x.get("value")) >= 0]
    sleep_bb_start = slp_bb_vals[0] if slp_bb_vals else 0
    sleep_bb_end = slp_bb_vals[-1] if slp_bb_vals else 0

    hrv_summary = (hrv_raw.get("hrvSummary") or {}) if isinstance(hrv_raw, dict) else {}
    hrv_ms = int(round(float(
        (slp_raw.get("avgOvernightHrv") if isinstance(slp_raw, dict) else 0)
        or hrv_summary.get("lastNightAvg")
        or hrv_summary.get("weeklyAvg")
        or 0
    )))

    # Pulse Ox (Overall & Sleep Epochs)
    slp_spo2_vals = [int(x.get("spo2Reading")) for x in (slp_raw.get("wellnessEpochSPO2DataDTOList") or []) if isinstance(x, dict) and (x.get("spo2Reading") or 0) > 40]
    spo2_below_90_min = sum(1 for v in slp_spo2_vals if v < 90)
    spo2_pct = round(float(
        (spo2_raw.get("averageSpO2") if isinstance(spo2_raw, dict) else 0)
        or summary.get("averageSpo2")
        or (dto.get("averageSpO2Value") or 0)
        or 0
    ), 1)
    spo2_lowest = int(round(float(
        (spo2_raw.get("lowestSpO2") if isinstance(spo2_raw, dict) else 0)
        or summary.get("lowestSpo2")
        or (dto.get("lowestSpO2Value") or 0)
        or (min(slp_spo2_vals) if slp_spo2_vals else 0)
        or 0
    )))
    spo2_sleep_max = int(round(float(dto.get("highestSpO2Value") or (max(slp_spo2_vals) if slp_spo2_vals else 0) or 0)))
    spo2_latest = int(round(float(
        (spo2_raw.get("latestSpO2") if isinstance(spo2_raw, dict) else 0)
        or summary.get("latestSpo2")
        or 0
    )))
    spo2_sleep_avg = round(float(
        (spo2_raw.get("avgSleepSpO2") if isinstance(spo2_raw, dict) else 0)
        or (dto.get("averageSpO2Value") or 0)
        or (sum(slp_spo2_vals) / len(slp_spo2_vals) if slp_spo2_vals else 0)
        or 0
    ), 1)
    spo2_7d_avg = round(float((spo2_raw.get("lastSevenDaysAvgSpO2") if isinstance(spo2_raw, dict) else 0) or 0), 1)

    # Respiration (Awake & Overnight Sleep)
    resp_sleep_avg = round(float((resp_raw.get("avgSleepRespirationValue") if isinstance(resp_raw, dict) else 0) or (dto.get("averageRespirationValue") or 0) or 0), 1)
    resp_sleep_min = round(float((dto.get("lowestRespirationValue") or 0) or 0), 1)
    resp_sleep_max = round(float((dto.get("highestRespirationValue") or 0) or 0), 1)
    resp_rate = round(float(
        (resp_raw.get("avgWakingRespirationValue") if isinstance(resp_raw, dict) else 0)
        or resp_sleep_avg
        or summary.get("avgWakingRespirationValue")
        or 0
    ), 1)
    resp_min = round(float((resp_raw.get("lowestRespirationValue") if isinstance(resp_raw, dict) else 0) or summary.get("lowestRespirationValue") or resp_sleep_min or 0), 1)
    resp_max = round(float((resp_raw.get("highestRespirationValue") if isinstance(resp_raw, dict) else 0) or summary.get("highestRespirationValue") or resp_sleep_max or 0), 1)

    # Body Battery (All-Day & Sleep Gain)
    bb_item = bb_raw[0] if isinstance(bb_raw, list) and bb_raw else {}
    bb_vals = [int(p[1]) for p in (bb_item.get("bodyBatteryValuesArray") or []) if isinstance(p, (list, tuple)) and len(p) >= 2 and p[1] is not None]
    bb_current = int(round(float(summary.get("bodyBatteryMostRecentValue") or (bb_vals[-1] if bb_vals else 0) or 0)))
    bb_high = int(round(float(summary.get("bodyBatteryHighestValue") or (max(bb_vals) if bb_vals else 0) or 0)))
    bb_low = int(round(float(summary.get("bodyBatteryLowestValue") or (min(bb_vals) if bb_vals else 0) or 0)))
    bb_charged = int(round(float(summary.get("bodyBatteryChargedValue") or (bb_item.get("charged") if isinstance(bb_item, dict) else 0) or 0)))
    bb_drained = int(round(float(summary.get("bodyBatteryDrainedValue") or (bb_item.get("drained") if isinstance(bb_item, dict) else 0) or 0)))
    bb_sleep = int(round(float(
        summary.get("bodyBatteryDuringSleep")
        or (slp_raw.get("bodyBatteryChange") if isinstance(slp_raw, dict) else 0)
        or (sleep_bb_end - sleep_bb_start if sleep_bb_end > sleep_bb_start else 0)
        or 0
    )))

    # All-Day Stress
    stress_avg = int(round(float(summary.get("averageStressLevel") or 0)))
    stress_max = int(round(float(summary.get("maxStressLevel") or 0)))
    stress_rest_min = int(round(float(summary.get("restStressDuration") or 0) / 60.0))
    stress_low_min = int(round(float(summary.get("lowStressDuration") or 0) / 60.0))
    stress_med_min = int(round(float(summary.get("mediumStressDuration") or 0) / 60.0))
    stress_high_min = int(round(float(summary.get("highStressDuration") or 0) / 60.0))

    # VO2 Max, Fitness Age & Weekly Load
    vo2_max = 0.0
    fitness_age = 0
    training_load = 0
    max_item = max_raw[0] if isinstance(max_raw, list) and max_raw else (max_raw if isinstance(max_raw, dict) else {})
    if isinstance(max_item, dict):
        gen = max_item.get("generic") or {}
        vo2_max = round(float(gen.get("vo2MaxPreciseValue") or gen.get("vo2MaxValue") or 0), 1)
        fitness_age = int(round(float(gen.get("fitnessAge") or 0)))
    if isinstance(ts_raw, dict):
        ts_vo2 = (ts_raw.get("mostRecentVO2Max") or {}).get("generic") or {}
        if vo2_max <= 0:
            vo2_max = round(float(ts_vo2.get("vo2MaxPreciseValue") or ts_vo2.get("vo2MaxValue") or 0), 1)
        if fitness_age <= 0:
            fitness_age = int(round(float(ts_vo2.get("fitnessAge") or 0)))
        lt_map = ((ts_raw.get("mostRecentTrainingStatus") or {}).get("latestTrainingStatusData") or {})
        if isinstance(lt_map, dict):
            for _dev, dev_obj in lt_map.items():
                if isinstance(dev_obj, dict) and dev_obj.get("weeklyTrainingLoad"):
                    training_load = int(round(float(dev_obj.get("weeklyTrainingLoad") or 0)))
                    break

    hydration_ml = int(round(float((hyd_raw.get("valueInML") if isinstance(hyd_raw, dict) else 0) or 0)))

    bp_systolic = 0
    bp_diastolic = 0
    if isinstance(bp_raw, dict):
        bp_list = bp_raw.get("measurementSummaries") or bp_raw.get("measurements") or []
        if isinstance(bp_list, list) and bp_list:
            last_bp = bp_list[-1] if isinstance(bp_list[-1], dict) else {}
            bp_systolic = int(round(float(last_bp.get("systolic") or last_bp.get("high") or 0)))
            bp_diastolic = int(round(float(last_bp.get("diastolic") or last_bp.get("low") or 0)))

    tot_avg = (body_raw.get("totalAverage") or {}) if isinstance(body_raw, dict) else {}
    wt_g = float(tot_avg.get("weight") or 0)
    weight_kg = round(wt_g / 1000.0, 1) if wt_g > 300 else round(wt_g, 1)
    body_fat_pct = round(float(tot_avg.get("bodyFat") or 0), 1)
    mm_g = float(tot_avg.get("muscleMass") or 0)
    lean_mass_kg = round(mm_g / 1000.0, 1) if mm_g > 300 else round(mm_g, 1)

    workouts = []
    for act in (acts_raw if isinstance(acts_raw, list) else []):
        if not isinstance(act, dict):
            continue
        workouts.append({
            "activity_type": str(act.get("activityName") or (act.get("activityType") or {}).get("typeKey") or "Garmin Workout").replace("_", " ").title(),
            "duration_min": max(1, int(round(float(act.get("duration") or 1800) / 60.0))),
            "calories_burned": int(round(float(act.get("calories") or 0))),
            "avg_hr": int(round(float(act.get("averageHR") or 0))),
            "distance_km": round(float(act.get("distance") or 0) / 1000.0, 2),
        })

    return {
        "date": d_str,
        "steps": steps,
        "active_kcal": active_kcal,
        "basal_kcal": basal_kcal,
        "garmin_total_kcal": garmin_total_kcal,
        "distance_km": distance_km,
        "flights_climbed": flights_climbed,
        "exercise_min": exercise_min,
        "active_min": active_min,
        "sedentary_min": sedentary_min,
        "resting_hr": resting_hr,
        "rhr_7d_avg": rhr_7d_avg,
        "hr_avg": hr_avg,
        "hr_day_avg": hr_day_avg,
        "hr_sleep_avg": hr_sleep_avg,
        "sleep_hr_min": sleep_hr_min,
        "sleep_hr_max": sleep_hr_max,
        "hr_min": hr_min,
        "hr_max": hr_max,
        "hr_elevated_min": hr_elevated_min,
        "hrv_ms": hrv_ms,
        "vo2_max": vo2_max,
        "fitness_age": fitness_age,
        "training_load": training_load,
        "spo2_pct": spo2_pct,
        "spo2_lowest": spo2_lowest,
        "spo2_sleep_max": spo2_sleep_max,
        "spo2_latest": spo2_latest,
        "spo2_sleep_avg": spo2_sleep_avg,
        "spo2_below_90_min": spo2_below_90_min,
        "spo2_7d_avg": spo2_7d_avg,
        "respiratory_rate": resp_rate,
        "resp_min": resp_min,
        "resp_max": resp_max,
        "resp_sleep_avg": resp_sleep_avg,
        "resp_sleep_min": resp_sleep_min,
        "resp_sleep_max": resp_sleep_max,
        "bb_current": bb_current,
        "bb_high": bb_high,
        "bb_low": bb_low,
        "bb_charged": bb_charged,
        "bb_drained": bb_drained,
        "bb_sleep": bb_sleep,
        "sleep_bb_start": sleep_bb_start,
        "sleep_bb_end": sleep_bb_end,
        "stress_avg": stress_avg,
        "stress_max": stress_max,
        "stress_rest_min": stress_rest_min,
        "stress_low_min": stress_low_min,
        "stress_med_min": stress_med_min,
        "stress_high_min": stress_high_min,
        "sleep_stress_avg": sleep_stress_avg,
        "sleep_stress_max": sleep_stress_max,
        "sleep_movement_avg": sleep_movement_avg,
        "sleep_stillness_pct": sleep_stillness_pct,
        "sleep_restless_moments": sleep_restless_moments,
        "sleep_start": sleep_start_local,
        "sleep_end": sleep_end_local,
        "nap_min": nap_min,
        "hydration_ml": hydration_ml,
        "bp_systolic": bp_systolic,
        "bp_diastolic": bp_diastolic,
        "weight_kg": weight_kg if weight_kg > 20 else 0,
        "body_fat_pct": body_fat_pct if body_fat_pct > 2 else 0,
        "lean_mass_kg": lean_mass_kg if lean_mass_kg > 15 else 0,
        "sleep": {
            "total_hours": tot_h,
            "deep_hours": deep_h,
            "rem_hours": rem_h,
            "light_hours": light_h,
            "awake_min": awake_m,
            "sleep_score": sleep_score,
            "sleep_chart": _build_sleep_chart(slp_raw, sleep_start_ms, sleep_end_ms, sleep_levels),
        },
        "workouts": workouts,
    }


def sync_garmin_days(user_id, base_date_str, num_days=2, session_token=None):
    api = load_garmin_client(user_id, session_token=session_token)
    base_dt = datetime.strptime(str(base_date_str)[:10], "%Y-%m-%d").date()
    n = max(1, min(14, int(num_days or 2)))
    pulled_days = []
    for offset in range(n):
        d_str = (base_dt - timedelta(days=offset)).isoformat()
        day_obj = fetch_garmin_day(api, d_str)
        has_any = (
            day_obj["steps"] > 0
            or day_obj["active_kcal"] > 0
            or day_obj["sleep"]["total_hours"] > 0
            or day_obj["weight_kg"] > 20
            or day_obj["hrv_ms"] > 0
            or day_obj["hr_avg"] > 0
            or day_obj["spo2_pct"] > 0
            or day_obj["stress_avg"] > 0
            or len(day_obj["workouts"]) > 0
        )
        if has_any:
            pulled_days.append(day_obj)
    try:
        uid = canonical_uid(user_id)
        api.garth.dump(_token_dir(uid))
        if session_token:
            _sync_tokens_to_supabase(uid, session_token, getattr(api, "display_name", "") or "", getattr(api, "full_name", "") or "")
    except Exception:
        pass
    return {
        "success": True,
        "full_name": getattr(api, "full_name", "") or getattr(api, "display_name", "") or "",
        "days": pulled_days,
        "message": f"Pulled {len(pulled_days)} day(s) directly from Garmin Connect.",
    }


def _map_garmin_strength_category(name: str) -> str:
    n = (name or "").lower()
    if any(k in n for k in ("bench", "chest press", "floor press")):
        return "BENCH_PRESS"
    if any(k in n for k in ("fly", "pec deck", "crossover")):
        return "FLYE"
    if any(k in n for k in ("dip",)):
        return "TRICEPS_EXTENSION"
    if any(k in n for k in ("push up", "pushup")):
        return "PUSH_UP"
    if any(k in n for k in ("pulldown", "pull-down", "pull up", "pullup", "chin up")):
        return "PULL_UP"
    if any(k in n for k in ("row",)):
        return "ROW"
    if any(k in n for k in ("shrug",)):
        return "SHRUG"
    if any(k in n for k in ("deadlift", "rdl", "good morning")):
        return "DEADLIFT"
    if any(k in n for k in ("hip thrust", "glute bridge")):
        return "HIP_RAISE"
    if any(k in n for k in ("lunge", "split squat", "step up")):
        return "LUNGE"
    if any(k in n for k in ("leg curl", "nordic")):
        return "LEG_CURL"
    if any(k in n for k in ("leg extension", "sissy")):
        return "SQUAT"
    if any(k in n for k in ("squat", "leg press")):
        return "SQUAT"
    if any(k in n for k in ("calf",)):
        return "CALF_RAISE"
    if any(k in n for k in ("shoulder press", "overhead press", "military", "arnold", "push press")):
        return "SHOULDER_PRESS"
    if any(k in n for k in ("lateral raise", "front raise", "y raise", "face pull", "reverse fly")):
        return "LATERAL_RAISE"
    if any(k in n for k in ("curl",)):
        return "CURL"
    if any(k in n for k in ("tricep", "skull", "pushdown", "kickback")):
        return "TRICEPS_EXTENSION"
    if any(k in n for k in ("plank", "pallof", "dead bug", "hollow")):
        return "PLANK"
    if any(k in n for k in ("crunch", "sit up", "leg raise", "knee raise", "twist", "rollout", "scissor")):
        return "CRUNCH"
    return "CORE"


def upload_strength_workout(user_id, title: str, exercises: list, schedule_date: str = None, description: str = "", session_token: str = None):
    if not garmin_available():
        raise RuntimeError("garminconnect library is not installed on this server.")
    api = load_garmin_client(user_id, session_token=session_token)
    if not api:
        raise RuntimeError("Garmin Connect is not connected yet. Connect your Garmin account first.")

    workout_steps = []
    step_order = 1
    child_id = 1

    # Warmup step (Lap button press when ready)
    workout_steps.append({
        "type": "ExecutableStepDTO",
        "stepOrder": step_order,
        "stepType": {"stepTypeId": 1, "stepTypeKey": "warmup", "displayOrder": 1},
        "childStepId": None,
        "description": "5-min mobility & dynamic warm-up",
        "endCondition": {"conditionTypeId": 1, "conditionTypeKey": "lap.button", "displayOrder": 1, "displayable": True},
        "endConditionValue": None,
        "targetType": {"workoutTargetTypeId": 1, "workoutTargetTypeKey": "no.target", "displayOrder": 1},
    })
    step_order += 1

    for ex in (exercises or []):
        if isinstance(ex, str):
            ex_name = ex.split("(")[0].strip()
            sets, reps, rest_sec, weight_kg = 3, 12, 75, None
        else:
            ex_name = str(ex.get("name") or "Exercise").strip()
            sets = max(1, min(10, int(ex.get("sets") or 3)))
            reps = max(1, min(100, int(ex.get("reps") or 12)))
            rest_sec = max(15, min(300, int(ex.get("rest_sec") or 75)))
            w_val = ex.get("weight_kg")
            weight_kg = float(w_val) if w_val not in (None, "", 0, "0") else None

        cat = _map_garmin_strength_category(ex_name)
        ex_step = {
            "type": "ExecutableStepDTO",
            "stepOrder": step_order + 1,
            "stepType": {"stepTypeId": 3, "stepTypeKey": "interval", "displayOrder": 3},
            "childStepId": child_id,
            "description": ex_name[:120],
            "endCondition": {"conditionTypeId": 10, "conditionTypeKey": "reps", "displayOrder": 10, "displayable": True},
            "endConditionValue": float(reps),
            "targetType": {"workoutTargetTypeId": 1, "workoutTargetTypeKey": "no.target", "displayOrder": 1},
            "category": cat,
            "exerciseName": "",
        }
        if weight_kg is not None and weight_kg > 0:
            ex_step["weightValue"] = weight_kg
            ex_step["weightUnit"] = {"unitId": 2, "unitKey": "kilogram", "factor": 1000.0}

        rest_step = {
            "type": "ExecutableStepDTO",
            "stepOrder": step_order + 2,
            "stepType": {"stepTypeId": 4, "stepTypeKey": "recovery", "displayOrder": 4},
            "childStepId": child_id,
            "description": "Rest",
            "endCondition": {"conditionTypeId": 2, "conditionTypeKey": "time", "displayOrder": 2, "displayable": True},
            "endConditionValue": float(rest_sec),
            "targetType": {"workoutTargetTypeId": 1, "workoutTargetTypeKey": "no.target", "displayOrder": 1},
        }

        workout_steps.append({
            "type": "RepeatGroupDTO",
            "stepOrder": step_order,
            "stepType": {"stepTypeId": 6, "stepTypeKey": "repeat", "displayOrder": 6},
            "numberOfIterations": sets,
            "endCondition": {"conditionTypeId": 7, "conditionTypeKey": "iterations", "displayOrder": 7, "displayable": False},
            "endConditionValue": float(sets),
            "smartRepeat": False,
            "skipLastRestStep": True,
            "workoutSteps": [ex_step, rest_step],
        })
        step_order += 3
        child_id += 1

    payload = {
        "workoutName": (title or "FYN Strength Session")[:80],
        "description": (description or "Synced from FYN Health & Performance OS")[:250],
        "sportType": {"sportTypeId": 5, "sportTypeKey": "strength_training", "displayOrder": 3},
        "workoutSegments": [
            {
                "segmentOrder": 1,
                "sportType": {"sportTypeId": 5, "sportTypeKey": "strength_training", "displayOrder": 3},
                "workoutSteps": workout_steps,
            }
        ],
    }

    try:
        created = api.connectapi("/workout-service/workout", method="POST", json=payload)
    except Exception as exc:
        resp = api.garth.post("connectapi", "/workout-service/workout", json=payload, api=True)
        status_code = getattr(resp, "status_code", 0)
        raw_txt = getattr(resp, "text", "") or ""
        if status_code in (401, 403):
            raise RuntimeError("Garmin Connect session expired — please click Disconnect and reconnect Garmin Connect.")
        if status_code >= 400:
            raise RuntimeError(f"Garmin returned HTTP {status_code}: {raw_txt[:200] or str(exc)}")
        created = json.loads(raw_txt) if raw_txt.strip() else {}
    workout_id = created.get("workoutId") if isinstance(created, dict) else None

    scheduled = False
    if workout_id and schedule_date:
        try:
            api.connectapi(f"/workout-service/schedule/{workout_id}", method="POST", json={"date": str(schedule_date)[:10]})
            scheduled = True
        except Exception:
            scheduled = False

    return {
        "success": True,
        "workoutId": workout_id,
        "workoutName": payload["workoutName"],
        "scheduled": scheduled,
        "scheduleDate": schedule_date if scheduled else None,
        "garminUrl": f"https://connect.garmin.com/modern/workout/{workout_id}" if workout_id else "https://connect.garmin.com/app/workouts",
        "message": f"Sent '{payload['workoutName']}' to Garmin Connect" + (f" & scheduled for {schedule_date}" if scheduled else "") + "!",
    }
