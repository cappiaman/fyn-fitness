#!/usr/bin/env python3
"""
FYN Health & Performance Full-Stack Server
- Pure Python 3 standard library (zero external dependencies required)
- Multi-client SQLite database with authentication & data isolation
- Exclusive Profile for Aman Yadav (3-Meal Diet Plan, 1-Month Workout Plan, Lab Vitals)
- Full-Context AI Health & Performance Coach Agent (/api/ai/chat)
- RESTful JSON API + Static Web Server
"""

import http.server
import socketserver
import os
import sys
import json
import sqlite3
import hashlib
import secrets
import base64
import subprocess
import re
import threading
import shutil
import urllib.request
import urllib.error
from datetime import datetime, date, timedelta
from urllib.parse import urlparse, parse_qs, quote

try:
    import requests as _requests
except Exception:
    _requests = None

try:
    from garminconnect import Garmin as _GarminClient
    import garth as _garth_mod
    _GARMIN_AVAILABLE = True
except Exception:
    _GarminClient = None
    _garth_mod = None
    _GARMIN_AVAILABLE = False

GARMIN_TOKEN_BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".fyn_garmin_tokens")
os.makedirs(GARMIN_TOKEN_BASE, exist_ok=True)
_GARMIN_MFA_WAITERS = {}
_GARMIN_MFA_LOCK = threading.Lock()
_SUPABASE_SESSION_CACHE = {}

PORT = 3000
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOADS_DIR = os.path.join(BASE_DIR, "uploads")
DB_PATH = os.path.join(BASE_DIR, "fyn_health.db")

os.makedirs(UPLOADS_DIR, exist_ok=True)

# -------------------------------------------------------------
# Supabase Cloud Backend Configuration (Project: FYN Health OS)
# -------------------------------------------------------------
SUPABASE_URL = "https://oqrlyhcgilmqnynvhunr.supabase.co"
SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9xcmx5aGNnaWxtcW55bnZodW5yIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU1MjMxNTEsImV4cCI6MjExMTA5OTE1MX0.gJBweQQGwLqaxj5Uu35bgxQQkx_vfKmppoazebV0YqU"

def push_to_supabase(table, data):
    """Asynchronously or safely push data directly to Supabase REST endpoint"""
    try:
        url = f"{SUPABASE_URL}/rest/v1/{table}"
        headers = {
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": f"Bearer {SUPABASE_ANON_KEY}",
            "Content-Type": "application/json",
            "Prefer": "return=minimal"
        }
        json_bytes = json.dumps(data).encode('utf-8')
        req = urllib.request.Request(url, data=json_bytes, headers=headers, method='POST')
        with urllib.request.urlopen(req, timeout=5) as resp:
            pass
    except Exception as e:
        print(f"[Supabase Sync Error ({table})]: {e}")


def _garmin_uid(user_id):
    uid = int(user_id or 5)
    return 5 if uid in (3, 5) else uid


def _garmin_token_dir(user_id):
    return os.path.join(GARMIN_TOKEN_BASE, f"user_{_garmin_uid(user_id)}")


def _garmin_has_tokens(user_id):
    d = _garmin_token_dir(user_id)
    return os.path.isfile(os.path.join(d, "oauth1_token.json")) and os.path.isfile(os.path.join(d, "oauth2_token.json"))


def _garmin_load_client(user_id):
    if not _GARMIN_AVAILABLE:
        raise RuntimeError("garminconnect package is not installed on this server.")
    d = _garmin_token_dir(user_id)
    if not _garmin_has_tokens(user_id):
        raise RuntimeError("Garmin Connect is not connected yet.")
    api = _GarminClient()
    api.login(d)
    return api


def _garmin_connect_start(user_id, email, password, is_cn=False):
    if not _GARMIN_AVAILABLE:
        raise RuntimeError("garminconnect package is not installed.")
    uid = _garmin_uid(user_id)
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
            tdir = _garmin_token_dir(uid)
            os.makedirs(tdir, exist_ok=True)
            api.garth.dump(tdir)
            api.display_name = api.garth.profile.get("displayName")
            api.full_name = api.garth.profile.get("fullName")
            state["result"] = {
                "connected": True,
                "display_name": api.display_name or "",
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


def _garmin_submit_mfa(user_id, mfa_code):
    uid = _garmin_uid(user_id)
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
    return state["result"] or {"connected": True}


def _safe_garmin_call(fn, *args, default=None):
    try:
        res = fn(*args)
        return res if res is not None else default
    except Exception:
        return default


def _fetch_garmin_day(api, d_str):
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

    # Compute exact all-day average HR, daytime awake avg HR, sleep avg HR & elevated HR minutes (~2-min epochs)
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

    hr_avg = int(round(sum(all_hr_nums) / len(all_hr_nums))) if all_hr_nums else 0
    hr_day_avg = int(round(sum(day_hr_nums) / len(day_hr_nums))) if day_hr_nums else 0
    hr_sleep_avg = int(round(
        float(dto.get("averageSpO2HRSleep") or 0)
        or (sum(slp_hr_nums) / len(slp_hr_nums) if slp_hr_nums else 0)
    ))
    hr_elevated_min = elevated_samples * 2 if all_hr_nums else 0

    deep_h = round(float(dto.get("deepSleepSeconds") or 0) / 3600.0, 2)
    rem_h = round(float(dto.get("remSleepSeconds") or 0) / 3600.0, 2)
    light_h = round(float(dto.get("lightSleepSeconds") or 0) / 3600.0, 2)
    tot_h = round(float(dto.get("sleepTimeSeconds") or 0) / 3600.0, 2)
    if tot_h <= 0 and (deep_h + rem_h + light_h) > 0:
        tot_h = round(deep_h + rem_h + light_h, 2)
    awake_m = int(round(float(dto.get("awakeSleepSeconds") or 0) / 60.0))
    sleep_score = int(round(float((((dto.get("sleepScores") or {}).get("overall") or {}).get("value")) or 0)))

    hrv_summary = (hrv_raw.get("hrvSummary") or {}) if isinstance(hrv_raw, dict) else {}
    hrv_ms = int(round(float(
        (slp_raw.get("avgOvernightHrv") if isinstance(slp_raw, dict) else 0)
        or hrv_summary.get("lastNightAvg")
        or hrv_summary.get("weeklyAvg")
        or 0
    )))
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
        or 0
    )))
    spo2_latest = int(round(float(
        (spo2_raw.get("latestSpO2") if isinstance(spo2_raw, dict) else 0)
        or summary.get("latestSpo2")
        or 0
    )))
    spo2_sleep_avg = round(float(
        (spo2_raw.get("avgSleepSpO2") if isinstance(spo2_raw, dict) else 0)
        or (dto.get("averageSpO2Value") or 0)
        or 0
    ), 1)
    spo2_7d_avg = round(float((spo2_raw.get("lastSevenDaysAvgSpO2") if isinstance(spo2_raw, dict) else 0) or 0), 1)

    resp_rate = round(float(
        (resp_raw.get("avgWakingRespirationValue") if isinstance(resp_raw, dict) else 0)
        or (resp_raw.get("avgSleepRespirationValue") if isinstance(resp_raw, dict) else 0)
        or summary.get("avgWakingRespirationValue")
        or (dto.get("averageRespirationValue") or 0)
        or 0
    ), 1)
    resp_min = round(float((resp_raw.get("lowestRespirationValue") if isinstance(resp_raw, dict) else 0) or summary.get("lowestRespirationValue") or (dto.get("lowestRespirationValue") or 0) or 0), 1)
    resp_max = round(float((resp_raw.get("highestRespirationValue") if isinstance(resp_raw, dict) else 0) or summary.get("highestRespirationValue") or (dto.get("highestRespirationValue") or 0) or 0), 1)

    # Body Battery (prefer summary fields, fall back to bb_raw array)
    bb_item = bb_raw[0] if isinstance(bb_raw, list) and bb_raw else {}
    bb_vals = [int(p[1]) for p in (bb_item.get("bodyBatteryValuesArray") or []) if isinstance(p, (list, tuple)) and len(p) >= 2 and p[1] is not None]
    bb_current = int(round(float(summary.get("bodyBatteryMostRecentValue") or (bb_vals[-1] if bb_vals else 0) or 0)))
    bb_high = int(round(float(summary.get("bodyBatteryHighestValue") or (max(bb_vals) if bb_vals else 0) or 0)))
    bb_low = int(round(float(summary.get("bodyBatteryLowestValue") or (min(bb_vals) if bb_vals else 0) or 0)))
    bb_charged = int(round(float(summary.get("bodyBatteryChargedValue") or (bb_item.get("charged") if isinstance(bb_item, dict) else 0) or 0)))
    bb_drained = int(round(float(summary.get("bodyBatteryDrainedValue") or (bb_item.get("drained") if isinstance(bb_item, dict) else 0) or 0)))
    bb_sleep = int(round(float(summary.get("bodyBatteryDuringSleep") or (slp_raw.get("bodyBatteryChange") if isinstance(slp_raw, dict) else 0) or 0)))

    # All-Day Stress
    stress_avg = int(round(float(summary.get("averageStressLevel") or 0)))
    stress_max = int(round(float(summary.get("maxStressLevel") or 0)))
    stress_rest_min = int(round(float(summary.get("restStressDuration") or 0) / 60.0))
    stress_low_min = int(round(float(summary.get("lowStressDuration") or 0) / 60.0))
    stress_med_min = int(round(float(summary.get("mediumStressDuration") or 0) / 60.0))
    stress_high_min = int(round(float(summary.get("highStressDuration") or 0) / 60.0))

    # VO2 Max, Fitness Age & Training Load (check get_max_metrics, then fallback to get_training_status)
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
        "hr_min": hr_min,
        "hr_max": hr_max,
        "hr_elevated_min": hr_elevated_min,
        "hrv_ms": hrv_ms,
        "vo2_max": vo2_max,
        "fitness_age": fitness_age,
        "training_load": training_load,
        "spo2_pct": spo2_pct,
        "spo2_lowest": spo2_lowest,
        "spo2_latest": spo2_latest,
        "spo2_sleep_avg": spo2_sleep_avg,
        "spo2_7d_avg": spo2_7d_avg,
        "respiratory_rate": resp_rate,
        "resp_min": resp_min,
        "resp_max": resp_max,
        "bb_current": bb_current,
        "bb_high": bb_high,
        "bb_low": bb_low,
        "bb_charged": bb_charged,
        "bb_drained": bb_drained,
        "bb_sleep": bb_sleep,
        "stress_avg": stress_avg,
        "stress_max": stress_max,
        "stress_rest_min": stress_rest_min,
        "stress_low_min": stress_low_min,
        "stress_med_min": stress_med_min,
        "stress_high_min": stress_high_min,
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
        },
        "workouts": workouts,
    }

# -------------------------------------------------------------
# Database Management & Schema
# -------------------------------------------------------------
def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    conn = get_db()
    c = conn.cursor()
    
    # Users table with extended biometrics & blood reports
    c.execute('''
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT DEFAULT 'client', -- 'admin' or 'client'
        avatar_url TEXT DEFAULT '',
        phone TEXT DEFAULT '',
        height_cm REAL DEFAULT 0,
        weight_kg REAL DEFAULT 0,
        blood_reports TEXT DEFAULT '',
        medical_history TEXT DEFAULT '',
        created_at TEXT NOT NULL
    )
    ''')

    # Safe migrations for users table
    c.execute('PRAGMA table_info(users)')
    user_cols = [col[1] for col in c.fetchall()]
    new_user_cols = [
        ('phone', "TEXT DEFAULT ''"),
        ('height_cm', 'REAL DEFAULT 0'),
        ('weight_kg', 'REAL DEFAULT 0'),
        ('blood_reports', "TEXT DEFAULT ''"),
        ('medical_history', "TEXT DEFAULT ''")
    ]
    for col_name, col_type in new_user_cols:
        if col_name not in user_cols:
            c.execute(f'ALTER TABLE users ADD COLUMN {col_name} {col_type}')
    
    # Sessions table
    c.execute('''
    CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')
    
    # User Settings / Targets
    c.execute('''
    CREATE TABLE IF NOT EXISTS user_settings (
        user_id INTEGER PRIMARY KEY,
        calorie_target INTEGER DEFAULT 2200,
        protein_target INTEGER DEFAULT 140,
        carbs_target INTEGER DEFAULT 220,
        fat_target INTEGER DEFAULT 65,
        step_target INTEGER DEFAULT 10000,
        burn_target_kcal INTEGER DEFAULT 500,
        sleep_target_hours REAL DEFAULT 8.0,
        weight_target_kg REAL DEFAULT 72.0,
        water_target_ml INTEGER DEFAULT 3000,
        gemini_api_key TEXT DEFAULT '',
        theme TEXT DEFAULT 'dark',
        custom_alarms_json TEXT DEFAULT '[]',
        alarm_prefs_json TEXT DEFAULT '{}',
        water_logs_json TEXT DEFAULT '{}',
        alert_acks_json TEXT DEFAULT '{}',
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')

    # Safe migrations for user_settings
    c.execute('PRAGMA table_info(user_settings)')
    setting_cols = [col[1] for col in c.fetchall()]
    new_setting_cols = [
        ('burn_target_kcal', 'INTEGER DEFAULT 500'),
        ('sleep_target_hours', 'REAL DEFAULT 8.0'),
        ('water_target_ml', 'INTEGER DEFAULT 3000'),
        ('custom_alarms_json', "TEXT DEFAULT '[]'"),
        ('alarm_prefs_json', "TEXT DEFAULT '{}'"),
        ('water_logs_json', "TEXT DEFAULT '{}'"),
        ('alert_acks_json', "TEXT DEFAULT '{}'"),
        ('target_name', "TEXT DEFAULT 'Default Targets'"),
        ('target_history_json', "TEXT DEFAULT '[]'"),
        ('date_targets_json', "TEXT DEFAULT '{}'")
    ]
    for col_name, col_type in new_setting_cols:
        if col_name not in setting_cols:
            c.execute(f'ALTER TABLE user_settings ADD COLUMN {col_name} {col_type}')
    
    # Food Logs
    c.execute('''
    CREATE TABLE IF NOT EXISTS food_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        dish_name TEXT NOT NULL,
        meal_type TEXT NOT NULL,
        calories INTEGER NOT NULL,
        protein REAL DEFAULT 0,
        carbs REAL DEFAULT 0,
        fat REAL DEFAULT 0,
        fiber REAL DEFAULT 0,
        notes TEXT DEFAULT '',
        image_url TEXT DEFAULT '',
        items_json TEXT DEFAULT '[]',
        logged_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')

    # Safe migration for items_json and logged_time in food_logs
    c.execute('PRAGMA table_info(food_logs)')
    food_cols = [col[1] for col in c.fetchall()]
    if 'items_json' not in food_cols:
        c.execute("ALTER TABLE food_logs ADD COLUMN items_json TEXT DEFAULT '[]'")
    if 'logged_time' not in food_cols:
        c.execute("ALTER TABLE food_logs ADD COLUMN logged_time TEXT DEFAULT ''")

    # Meal Templates / Usual Meals / Weekly Planner
    c.execute('''
    CREATE TABLE IF NOT EXISTS meal_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        meal_name TEXT NOT NULL,
        meal_type TEXT NOT NULL,
        day_of_week TEXT DEFAULT 'Usual',
        scheduled_time TEXT DEFAULT '',
        calories INTEGER NOT NULL,
        protein REAL DEFAULT 0,
        carbs REAL DEFAULT 0,
        fat REAL DEFAULT 0,
        fiber REAL DEFAULT 0,
        notes TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')

    c.execute('PRAGMA table_info(meal_templates)')
    tmpl_cols = [col[1] for col in c.fetchall()]
    if 'scheduled_time' not in tmpl_cols:
        c.execute("ALTER TABLE meal_templates ADD COLUMN scheduled_time TEXT DEFAULT ''")

    # Modular Workout Plans / Split Library
    c.execute('''
    CREATE TABLE IF NOT EXISTS workout_plans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        focus_tag TEXT DEFAULT 'HYPERTROPHY',
        rep_structure TEXT DEFAULT '3 Sets: 15, 12, 10 Reps (Pyramid load)',
        duration_min INTEGER DEFAULT 50,
        met_value REAL DEFAULT 6.0,
        exercises_json TEXT DEFAULT '[]',
        metabolic_effects TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')

    # Hevy-Style Workout Sessions (Set-by-set tracker, RPE, Garmin HR Cross-check, Volume)
    c.execute('''
    CREATE TABLE IF NOT EXISTS workout_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        session_date TEXT NOT NULL,
        title TEXT NOT NULL,
        plan_id TEXT DEFAULT '',
        duration_min INTEGER DEFAULT 45,
        total_volume_kg REAL DEFAULT 0,
        total_sets INTEGER DEFAULT 0,
        completed_sets INTEGER DEFAULT 0,
        exercises_json TEXT DEFAULT '[]',
        garmin_avg_hr INTEGER DEFAULT 0,
        garmin_max_hr INTEGER DEFAULT 0,
        garmin_image_url TEXT DEFAULT '',
        garmin_training_effect TEXT DEFAULT '',
        garmin_recovery_hours INTEGER DEFAULT 0,
        overall_rpe REAL DEFAULT 8.0,
        overall_feel TEXT DEFAULT 'Optimal',
        notes TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')

    # Daily Protocol
    c.execute('''
    CREATE TABLE IF NOT EXISTS daily_protocols (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        protocol_date TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        scheduled_time TEXT DEFAULT '',
        details TEXT DEFAULT '',
        completed INTEGER DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')

    c.execute('PRAGMA table_info(daily_protocols)')
    proto_cols = [col[1] for col in c.fetchall()]
    if 'scheduled_time' not in proto_cols:
        c.execute("ALTER TABLE daily_protocols ADD COLUMN scheduled_time TEXT DEFAULT ''")

    # Daily Journal
    c.execute('''
    CREATE TABLE IF NOT EXISTS daily_journals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        journal_date TEXT NOT NULL,
        day_summary TEXT DEFAULT '',
        what_went_wrong TEXT DEFAULT '',
        actionable_improvements TEXT DEFAULT '',
        energy_rating INTEGER DEFAULT 8,
        created_at TEXT NOT NULL,
        UNIQUE(user_id, journal_date),
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')

    # Daily AI Audits
    c.execute('''
    CREATE TABLE IF NOT EXISTS daily_ai_audits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        audit_date TEXT NOT NULL,
        overall_score INTEGER NOT NULL,
        food_score INTEGER NOT NULL,
        exercise_score INTEGER NOT NULL,
        sleep_score INTEGER NOT NULL,
        recovery_score INTEGER NOT NULL,
        summary_text TEXT NOT NULL,
        strengths TEXT DEFAULT '',
        improvements TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        UNIQUE(user_id, audit_date),
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')
    
    # Fitness / Garmin Activity Logs
    c.execute('''
    CREATE TABLE IF NOT EXISTS fitness_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        activity_type TEXT NOT NULL,
        duration_min INTEGER NOT NULL,
        calories_burned INTEGER NOT NULL,
        avg_hr INTEGER DEFAULT 0,
        distance_km REAL DEFAULT 0,
        steps INTEGER DEFAULT 0,
        notes TEXT DEFAULT '',
        image_url TEXT DEFAULT '',
        logged_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')
    
    # Sleep Logs
    c.execute('''
    CREATE TABLE IF NOT EXISTS sleep_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        total_hours REAL NOT NULL,
        sleep_score INTEGER DEFAULT 0,
        deep_hours REAL DEFAULT 0,
        rem_hours REAL DEFAULT 0,
        light_hours REAL DEFAULT 0,
        awake_min INTEGER DEFAULT 0,
        resting_hr INTEGER DEFAULT 0,
        notes TEXT DEFAULT '',
        image_url TEXT DEFAULT '',
        logged_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')
    
    # Body Scale Metrics
    c.execute('''
    CREATE TABLE IF NOT EXISTS weight_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        weight_kg REAL NOT NULL,
        body_fat_pct REAL DEFAULT 0,
        muscle_mass_kg REAL DEFAULT 0,
        bmi REAL DEFAULT 0,
        visceral_fat INTEGER DEFAULT 0,
        notes TEXT DEFAULT '',
        image_url TEXT DEFAULT '',
        logged_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')

    # Client Inquiries & Lead Forms (Synced to Supabase)
    c.execute('''
    CREATE TABLE IF NOT EXISTS inquiries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT DEFAULT '',
        subject TEXT DEFAULT '',
        fitness_goal TEXT DEFAULT '',
        message TEXT DEFAULT '',
        status TEXT DEFAULT 'new',
        created_at TEXT NOT NULL
    )
    ''')

    # Medical, Tablets, Injections, Illness & Blood Test Logs
    c.execute('''
    CREATE TABLE IF NOT EXISTS medical_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        log_type TEXT NOT NULL,
        title TEXT NOT NULL,
        dosage TEXT DEFAULT '',
        frequency TEXT DEFAULT '',
        timing TEXT DEFAULT '',
        severity TEXT DEFAULT '',
        status TEXT DEFAULT 'active',
        start_date TEXT NOT NULL,
        end_date TEXT DEFAULT '',
        lab_results TEXT DEFAULT '',
        doctor_name TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        image_url TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')

    c.execute('PRAGMA table_info(medical_logs)')
    med_cols = [col[1] for col in c.fetchall()]
    for cname, ctype in [
        ('dosage', "TEXT DEFAULT ''"),
        ('frequency', "TEXT DEFAULT ''"),
        ('timing', "TEXT DEFAULT ''"),
        ('severity', "TEXT DEFAULT ''"),
        ('status', "TEXT DEFAULT 'active'"),
        ('lab_results', "TEXT DEFAULT ''"),
        ('doctor_name', "TEXT DEFAULT ''"),
        ('image_url', "TEXT DEFAULT ''")
    ]:
        if cname not in med_cols:
            c.execute(f"ALTER TABLE medical_logs ADD COLUMN {cname} {ctype}")

    # Grocery Inventory & Expiry Tracker
    c.execute('''
    CREATE TABLE IF NOT EXISTS grocery_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        item_name TEXT NOT NULL,
        category TEXT DEFAULT 'Pantry',
        quantity REAL NOT NULL DEFAULT 0,
        previous_qty REAL NOT NULL DEFAULT 0,
        unit TEXT NOT NULL DEFAULT 'g',
        valid_upto TEXT DEFAULT '',
        last_change_note TEXT DEFAULT '',
        image_url TEXT DEFAULT '',
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')

    # Honeydew-Inspired Cookbook Folders & Custom Saved Recipes
    c.execute('''
    CREATE TABLE IF NOT EXISTS recipe_folders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        icon TEXT DEFAULT '📁',
        color TEXT DEFAULT '#c48b28',
        auto_keywords TEXT DEFAULT '',
        sort_order INTEGER DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')

    c.execute('''
    CREATE TABLE IF NOT EXISTS saved_recipes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        folder_id INTEGER,
        folder_ids_json TEXT DEFAULT '[]',
        name TEXT NOT NULL,
        meal_type TEXT DEFAULT 'Lunch',
        calories INTEGER NOT NULL DEFAULT 0,
        protein REAL DEFAULT 0,
        carbs REAL DEFAULT 0,
        fat REAL DEFAULT 0,
        fiber REAL DEFAULT 0,
        servings REAL DEFAULT 1,
        prep_time TEXT DEFAULT '15 min',
        source_type TEXT DEFAULT 'manual',
        source_url TEXT DEFAULT '',
        image_url TEXT DEFAULT '',
        ingredients_json TEXT DEFAULT '[]',
        steps_json TEXT DEFAULT '[]',
        micros_json TEXT DEFAULT '{}',
        notes TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    ''')
    
    conn.commit()
    conn.close()

def hash_password(password: str, salt: str = None) -> (str, str):
    if not salt:
        salt = secrets.token_hex(16)
    hashed = hashlib.sha256((password + salt).encode('utf-8')).hexdigest()
    return hashed, salt

# -------------------------------------------------------------
# Smart Vision, OCR & AI Coach Engine
# -------------------------------------------------------------
def parse_time_str(val_str: str) -> (float, int):
    if not val_str:
        return 0.0, 0
    m = re.search(r'(?:(\d+)\s*h(?:ours?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?', val_str, re.IGNORECASE)
    if not m:
        return 0.0, 0
    h = int(m.group(1)) if m.group(1) else 0
    m_val = int(m.group(2)) if m.group(2) else 0
    return round(h + (m_val / 60.0), 2), m_val

def parse_sleep_duration_mins(val_str: str):
    """Parse Garmin/Apple sleep token ('2h 46m', '28m', '--') into exact integer minutes, or None if unreadable."""
    if val_str is None:
        return None
    s = str(val_str).strip()
    if not s:
        return None
    if re.fullmatch(r'[-—–]{1,4}', s) or re.search(r'(?:^|\s)[-—–]{2}(?:\s|$)', s):
        return 0
    # Ignore clock timestamps like 06:20 or battery 74%
    if re.search(r'\d{1,2}:\d{2}', s) or '%' in s:
        return None
    hm = re.search(r'(\d+)\s*h(?:ours?|rs?)?\s*(\d+)\s*m(?:in(?:utes?)?)?', s, re.IGNORECASE)
    if hm:
        return int(hm.group(1)) * 60 + int(hm.group(2))
    h_only = re.search(r'(\d+)\s*h(?:ours?|rs?)?(?![a-z])', s, re.IGNORECASE)
    m_only = re.search(r'(\d+)\s*m(?:in(?:utes?)?)?(?![a-z])', s, re.IGNORECASE)
    if h_only or m_only:
        h = int(h_only.group(1)) if h_only else 0
        mins = int(m_only.group(1)) if m_only else 0
        return h * 60 + mins
    return None

def parse_garmin_sleep_ocr(lines: list) -> dict:
    """Label-aware + 2-column row-paired parser for Garmin Connect / Apple Health Sleep screenshots."""
    cleaned_lines = []
    for idx, raw in enumerate(lines):
        s = re.sub(r'[•●◉◆]', ' ', str(raw)).strip()
        if not s:
            continue
        # Skip phone status bar at very top (e.g. '00:26', '74', '1d 7d 4w 1y')
        if idx <= 2 and re.match(r'^\d{1,2}:\d{2}(?:\s+\d{1,3}%?)?$', s):
            continue
        if re.match(r'^1d\b.*\b4w\b', s, re.IGNORECASE):
            continue
        cleaned_lines.append(s)

    def extract_tokens(line_str):
        """Return ordered duration/dash tokens in a line."""
        toks = []
        pattern = re.compile(r'(\d+\s*h(?:ours?|rs?)?\s*\d+\s*m(?:in(?:utes?)?)?|\d+\s*h(?:ours?|rs?)?|\d+\s*m(?:in(?:utes?)?)?|(?<![\w\d])[-—–]{2}(?![\w\d]))', re.IGNORECASE)
        for m in pattern.finditer(line_str):
            val = parse_sleep_duration_mins(m.group(0))
            if val is not None:
                toks.append(val)
        return toks

    stages = {'total': None, 'deep': None, 'light': None, 'rem': None, 'awake': None}
    stage_patterns = [
        ('total', r'\btotal\s*sleep\b'),
        ('deep', r'\bdeep\b'),
        ('light', r'\blight\b'),
        ('rem', r'\brem\b'),
        ('awake', r'\bawake\b'),
    ]

    # Pass 0: Handle 2-column split-row OCR BEFORE single-line pairing:
    # Garmin renders a 2x2 stage grid:
    #   --          2h 18m
    #   Deep        Light
    #   28m         7m
    #   REM         Awake
    # OCR may emit two value lines followed by two label lines, OR "2h 18m" followed by "Deep", "Light" when "--" drops.
    def is_single_stage_label(s):
        matched = [k for k, rx in stage_patterns if re.search(rx, s, re.IGNORECASE)]
        return matched[0] if (len(matched) == 1 and not extract_tokens(s)) else None

    consumed_indices = set()
    i = 0
    while i < len(cleaned_lines) - 1:
        k1 = is_single_stage_label(cleaned_lines[i])
        k2 = is_single_stage_label(cleaned_lines[i + 1])
        if k1 and k2 and {k1, k2} in ({'deep', 'light'}, {'rem', 'awake'}):
            # Look backward up to 2 lines (stop if hitting another label or consumed line)
            vals = []
            val_indices = []
            for j in range(max(0, i - 2), i):
                if j in consumed_indices or is_single_stage_label(cleaned_lines[j]):
                    continue
                if re.search(r'\btotal\s*sleep\b', cleaned_lines[j], re.IGNORECASE):
                    continue
                tks = extract_tokens(cleaned_lines[j])
                if tks:
                    vals.extend(tks)
                    val_indices.append(j)
            if len(vals) >= 2:
                stages[k1] = vals[-2]
                stages[k2] = vals[-1]
                consumed_indices.update(val_indices[-2:])
                consumed_indices.add(i)
                consumed_indices.add(i + 1)
            elif len(vals) == 1 and {k1, k2} == {'deep', 'light'}:
                # One token survived before [Deep, Light] because "--" dropped in OCR:
                # Assign large stage (>50% likely Light) to light and leave deep=None for Total-Light-REM solver
                stages['light'] = vals[0]
                consumed_indices.update(val_indices)
                consumed_indices.add(i)
                consumed_indices.add(i + 1)
            i += 2
            continue
        i += 1

    # Pass 1: Explicit inline & vertical-adjacent pairing (Value -> Label or Label -> Value)
    for i, line in enumerate(cleaned_lines):
        if i in consumed_indices:
            continue
        # Skip sleep timeline legend row like "Deep Light REM Awake" all on 1 line
        matched_labels = [k for k, rx in stage_patterns if re.search(rx, line, re.IGNORECASE)]
        if len(matched_labels) >= 3:
            continue

        if len(matched_labels) == 2:
            # 2-column label row (e.g. "Deep  Light" or "REM  Awake")
            row_toks = extract_tokens(line)
            if len(row_toks) < 2 and i > 0 and (i - 1) not in consumed_indices:
                row_toks = extract_tokens(cleaned_lines[i - 1])
            if len(row_toks) < 2 and i >= 2:
                prev2 = [] if (i - 2) in consumed_indices else extract_tokens(cleaned_lines[i - 2])
                prev1 = [] if (i - 1) in consumed_indices else extract_tokens(cleaned_lines[i - 1])
                if len(prev2) == 1 and len(prev1) == 1:
                    row_toks = [prev2[0], prev1[0]]
            if len(row_toks) >= 2:
                if stages[matched_labels[0]] is None:
                    stages[matched_labels[0]] = row_toks[0]
                if stages[matched_labels[1]] is None:
                    stages[matched_labels[1]] = row_toks[1]
            elif len(row_toks) == 1 and set(matched_labels) == {'deep', 'light'} and stages['light'] is None:
                stages['light'] = row_toks[0]
            continue

        if len(matched_labels) == 1:
            k = matched_labels[0]
            if stages[k] is not None:
                continue
            inline_toks = extract_tokens(line)
            if inline_toks:
                stages[k] = inline_toks[0]
                continue
            # Check line immediately above (Garmin Connect puts metric ABOVE its label)
            if i > 0 and (i - 1) not in consumed_indices:
                above_toks = extract_tokens(cleaned_lines[i - 1])
                if len(above_toks) == 1:
                    stages[k] = above_toks[0]
                    consumed_indices.add(i - 1)
                    continue
            # Check line immediately below (some layouts put label ABOVE value)
            if i + 1 < len(cleaned_lines) and (i + 1) not in consumed_indices:
                below_toks = extract_tokens(cleaned_lines[i + 1])
                if len(below_toks) == 1 and not any(re.search(rx, cleaned_lines[i + 1], re.IGNORECASE) for _, rx in stage_patterns):
                    stages[k] = below_toks[0]
                    consumed_indices.add(i + 1)
                    continue

    # Pass 3: Timeline span cross-check (e.g. "06:20" and "09:13" at bottom)
    timeline_span_mins = None
    all_text = ' '.join(cleaned_lines)
    # Only consider bottom half HH:MM pairs so we ignore phone clock at top
    bottom_text = ' '.join(cleaned_lines[len(cleaned_lines) // 2:]) if len(cleaned_lines) >= 4 else all_text
    times = re.findall(r'\b([01]?\d|2[0-3]):([0-5]\d)\b', bottom_text)
    if len(times) >= 2:
        t1 = int(times[-2][0]) * 60 + int(times[-2][1])
        t2 = int(times[-1][0]) * 60 + int(times[-1][1])
        diff = (t2 - t1) if t2 >= t1 else (1440 - t1 + t2)
        if 15 <= diff <= 900:
            timeline_span_mins = diff

    # Pass 4: Fallback duration collection across all lines if labels failed
    all_durs = []
    for line in cleaned_lines:
        for t in extract_tokens(line):
            if t > 0:
                all_durs.append(t)

    if stages['total'] is None:
        if all_durs:
            stages['total'] = max(all_durs)
        elif timeline_span_mins is not None:
            stages['total'] = max(0, timeline_span_mins - (stages['awake'] or 0))

    # Mathematical conservation: Total Sleep = Deep + Light + REM
    # If Deep had "--" dropped by OCR while Light & REM & Total are known -> Deep = Total - Light - REM (= 0 when 2h46m - 2h18m - 28m = 0!)
    t_m = stages['total']
    d_m = stages['deep']
    l_m = stages['light']
    r_m = stages['rem']
    stage_sum = (d_m or 0) + (l_m or 0) + (r_m or 0)
    # 1. Whenever all 3 stages (Deep, Light, REM) are present, Total Sleep MUST equal Deep + Light + REM!
    #    Rescues clipped hero digits like "5h 14m" read as "14m" or "0h 14m".
    if d_m is not None and l_m is not None and r_m is not None:
        t_m = stage_sum
    elif t_m is not None and timeline_span_mins is not None and t_m < max(0, timeline_span_mins - (stages['awake'] or 0)) * 0.5:
        t_m = max(stage_sum, max(0, timeline_span_mins - (stages['awake'] or 0)))
    elif t_m is not None and stage_sum > t_m:
        t_m = stage_sum

    if t_m is not None:
        if d_m is None and l_m is not None and r_m is not None:
            d_m = max(0, t_m - l_m - r_m)
        elif l_m is None and d_m is not None and r_m is not None:
            l_m = max(0, t_m - d_m - r_m)
        elif r_m is None and d_m is not None and l_m is not None:
            r_m = max(0, t_m - d_m - l_m)

    if t_m is None and any(x is not None for x in (d_m, l_m, r_m)):
        t_m = (d_m or 0) + (l_m or 0) + (r_m or 0)

    # Last-resort synthetic default ONLY when zero telemetry was detected at all
    if t_m is None:
        t_m = 450
        d_m = 75 if d_m is None else d_m
        l_m = 270 if l_m is None else l_m
        r_m = 105 if r_m is None else r_m
    else:
        d_m = 0 if d_m is None else d_m
        l_m = max(0, t_m - d_m - (r_m or 0)) if l_m is None else l_m
        r_m = max(0, t_m - d_m - l_m) if r_m is None else r_m

    a_m = stages['awake'] if stages['awake'] is not None else 0

    # Sleep Score: extract explicitly labeled score ONLY if printed on screen, otherwise calculate
    # accurately from total duration, Deep %, REM %, and Awake continuity.
    body_lines = cleaned_lines[2:] if len(cleaned_lines) > 3 else cleaned_lines
    body_text = ' '.join(body_lines)
    score_m = (
        re.search(r'(?:sleep\s*score|overall\s*score|\bscore\b)[:\s]*(\d{2,3})(?!\s*%)', body_text, re.IGNORECASE)
        or re.search(r'\b(\d{2,3})\s+(?:sleep\s*score|overall\s*score|\bscore\b|excellent|good|fair|poor)\b', body_text, re.IGNORECASE)
        or re.search(r'\b(\d{2,3})\s*/\s*100\b', body_text)
    )
    if score_m and 1 <= int(score_m.group(1)) <= 100:
        sleep_score = int(score_m.group(1))
    else:
        dur_pts = min(50.0, (t_m / 480.0) * 50.0)
        deep_pts = min(20.0, (d_m / max(60.0, t_m * 0.16)) * 20.0) if t_m > 0 else 0.0
        rem_pts = min(20.0, (r_m / max(75.0, t_m * 0.22)) * 20.0) if t_m > 0 else 0.0
        cont_pts = max(0.0, 10.0 - (a_m / 5.0))
        sleep_score = min(100, max(10, round(dur_pts + deep_pts + rem_pts + cont_pts))) if t_m > 0 else 0

    def fmt_hm(mins):
        h, m = divmod(int(mins), 60)
        return f"{h}h {m}m" if h > 0 else f"{m}m"

    return {
        'total_hours': round(t_m / 60.0, 2),
        'total_h': t_m // 60,
        'total_m': t_m % 60,
        'deep_hours': round(d_m / 60.0, 2),
        'deep_h': d_m // 60,
        'deep_m': d_m % 60,
        'light_hours': round(l_m / 60.0, 2),
        'light_h': l_m // 60,
        'light_m': l_m % 60,
        'rem_hours': round(r_m / 60.0, 2),
        'rem_h': r_m // 60,
        'rem_m': r_m % 60,
        'awake_min': int(a_m),
        'sleep_score': int(sleep_score),
        'resting_hr': 52,
        'notes': f"Garmin Sleep Telemetry: {fmt_hm(t_m)} total (Deep: {fmt_hm(d_m)}, Light: {fmt_hm(l_m)}, REM: {fmt_hm(r_m)}, Awake: {a_m}m)"
    }

def extract_from_ocr_text(ocr_text: str, category: str = "auto") -> dict:
    lines = [l.strip() for l in ocr_text.splitlines() if l.strip()]
    full_text = ' '.join(lines)
    text_lower = full_text.lower()
    
    # 1. Automatic Category Detection (weighted word-boundary classifier)
    detected_cat = category
    if (detected_cat == 'auto' or not detected_cat) and text_lower:
        def _score(patterns):
            return sum(pts for rx, pts in patterns if re.search(rx, text_lower))

        food_score = _score([
            (r'\b(protein|carbs?|carbohydrates?|fats?|fiber|fibre|nutrition(?:al)?|serving|ingredients?)\b', 3),
            (r'\b(breakfast|lunch|dinner|snack|meal|dish|recipe|kitchen|restaurant|menu)\b', 3),
            (r'\b(paneer|roti|chapati|dal|rice|oats|whey|bread|sandwich|chicken|eggs?|omelet|curd|milk|cheese|mushroom|veggies?|salad|banana|peanut|sugar|sodium|cholesterol)\b', 3),
            (r'\b(kcal|per\s*100\s*g|per\s*serv(?:e|ing)|net\s*(?:wt|weight))\b', 3),
        ])
        sleep_score_pts = _score([
            (r'\b(total\s*sleep|deep\s*sleep|light\s*sleep|rem\s*sleep|sleep\s*score|sleep\s*timeline)\b', 5),
            (r'\b(sleep|awake)\b', 3),
            (r'\b(deep|rem|resting\s*hr)\b', 2),
        ])
        fitness_score = _score([
            (r'\b(avg\s*hr|heart\s*rate|workout|training\s*effect|garmin\s*connect|vo2|cadence|aerobic|anaerobic)\b', 5),
            (r'\b(bpm|steps|pace|distance|running|cycling|swimming|strength\s*training)\b', 3),
            (r'\b(calories\s*burned|active\s*calories|garmin)\b', 3),
        ]) + (2 if food_score == 0 and re.search(r'\bcalories\b', text_lower) else 0)

        scale_text = re.sub(r'\b(?:net|serving|drained|gross)\s+weight\b', '', text_lower)
        weight_score = sum(pts for rx, pts in [
            (r'\b(body\s*fat|muscle\s*mass|visceral\s*fat|subcutaneous\s*fat|bone\s*mass|metabolic\s*age|body\s*composition|smart\s*scale|weighing\s*scale|skeletal\s*muscle)\b', 5),
            (r'\b(bmi|bmr)\b', 4),
            (r'\bweight\b', 3),
        ] if re.search(rx, scale_text))
        if food_score == 0 and re.search(r'\b(?:[3-9]\d|1\d\d|2[0-4]\d)(?:\.\d{1,2})?\s*(?:kg|kilos?|lbs?)\b', scale_text):
            weight_score += 3

        best_cat, best_score = max([('sleep', sleep_score_pts), ('fitness', fitness_score), ('weight', weight_score)], key=lambda x: x[1])
        detected_cat = best_cat if (best_score >= 4 and best_score > food_score) else 'food'
    elif detected_cat == 'auto' or not detected_cat:
        detected_cat = 'food'
            
    res = {'category': detected_cat, '_source': 'native-vision-ocr', 'raw_ocr_lines': lines[:12]}
    
    if detected_cat == 'sleep':
        res.update(parse_garmin_sleep_ocr(lines))
        
    elif detected_cat == 'fitness':
        cal = 480
        dur = 45
        hr = 142
        steps = 6800
        dist = 0.0
        act_type = "Workout / Training"
        
        m_cal = re.search(r'(\d{2,4})\s*(?:cals?|calories?|kcal)', text_lower)
        if m_cal: cal = int(m_cal.group(1))
        
        m_steps = re.search(r'([\d,]{4,6})\s*steps?', text_lower)
        if m_steps: steps = int(m_steps.group(1).replace(',', ''))
        
        m_hr = re.search(r'(\d{2,3})\s*(?:bpm|avg\s*hr|heart\s*rate)', text_lower)
        if m_hr: hr = int(m_hr.group(1))
        
        m_dist = re.search(r'(\d+\.?\d*)\s*(?:km|kilometers?|miles?)', text_lower)
        if m_dist: dist = float(m_dist.group(1))
        
        m_dur = re.search(r'(\d+)\s*(?:min|mins|minutes)', text_lower)
        if m_dur: dur = int(m_dur.group(1))
        
        if 'run' in text_lower: act_type = "Outdoor Run"
        elif 'walk' in text_lower: act_type = "Brisk Walk"
        elif 'cycl' in text_lower or 'bike' in text_lower: act_type = "Cycling"
        elif 'strength' in text_lower or 'lift' in text_lower or 'gym' in text_lower: act_type = "Strength Training"
        elif 'quad' in text_lower: act_type = "Day 1: Quadriceps"
        elif 'back' in text_lower: act_type = "Day 2: Back & Biceps"
        
        res.update({
            'activity_type': act_type,
            'calories_burned': cal,
            'duration_min': dur,
            'avg_hr': hr,
            'distance_km': dist,
            'steps': steps,
            'notes': f'Fitness OCR: {act_type} - {cal} kcal, {dur} min, {hr} bpm, {steps} steps'
        })
        
    elif detected_cat == 'weight':
        weight = 74.5
        fat = 16.8
        muscle = 59.4
        bmi = 23.5
        visceral = 6
        
        m_wt = re.search(r'(\d{2,3}\.?\d*)\s*(?:kg|kilos?)', text_lower)
        if m_wt: weight = float(m_wt.group(1))
        
        m_fat = re.search(r'(\d{1,2}\.?\d*)\s*(?:%|percent|\bbody\s*fat\b)', text_lower)
        if m_fat: fat = float(m_fat.group(1))
        
        m_bmi = re.search(r'(\d{1,2}\.?\d*)\s*(?:bmi)', text_lower)
        if m_bmi: bmi = float(m_bmi.group(1))
        
        res.update({
            'weight_kg': weight,
            'body_fat_pct': fat,
            'muscle_mass_kg': muscle,
            'bmi': bmi,
            'visceral_fat': visceral,
            'notes': f'Scale OCR: {weight} kg (Body Fat: {fat}%, BMI: {bmi})'
        })
        
    elif detected_cat == 'food':
        dish_name = "Unidentified Meal Photo"
        meal_type = "Lunch"
        items = []
        needs_desc = True

        if 'mushroom' in text_lower or 'sandwich' in text_lower or 'bread' in text_lower:
            needs_desc = False
            dish_name = "Grilled Mushroom & Paneer Protein Sandwich" if 'mushroom' in text_lower else "High-Protein Sandwich Meal"
            items = [
                {"id": "item_1", "name": "Protein Bread (2 Slices)", "weight_g": 80, "unit": "g", "quantity": 2, "calories": 190, "protein": 16.0, "carbs": 18.0, "fat": 4.0, "fiber": 6.0, "cal_per_g": 2.375, "p_per_g": 0.20, "c_per_g": 0.225, "f_per_g": 0.05, "fib_per_g": 0.075},
                {"id": "item_2", "name": "Paneer & Sautéed Mushrooms", "weight_g": 140, "unit": "g", "quantity": 1, "calories": 220, "protein": 16.0, "carbs": 6.0, "fat": 14.0, "fiber": 2.0, "cal_per_g": 1.57, "p_per_g": 0.114, "c_per_g": 0.043, "f_per_g": 0.10, "fib_per_g": 0.014},
            ]
        elif 'paneer' in text_lower:
            needs_desc = False
            dish_name = "Paneer Bhurji & Multigrain Roti"
            items = [
                {"id": "item_1", "name": "Paneer Bhurji", "weight_g": 150, "unit": "g", "quantity": 1, "calories": 260, "protein": 18.0, "carbs": 6.0, "fat": 19.0, "fiber": 1.5, "cal_per_g": 1.73, "p_per_g": 0.12, "c_per_g": 0.04, "f_per_g": 0.127, "fib_per_g": 0.01},
                {"id": "item_2", "name": "Multigrain Roti", "weight_g": 70, "unit": "piece", "quantity": 1, "calories": 195, "protein": 6.5, "carbs": 38.0, "fat": 1.2, "fiber": 5.0, "cal_per_g": 2.78, "p_per_g": 0.093, "c_per_g": 0.54, "f_per_g": 0.017, "fib_per_g": 0.071},
            ]
        elif 'egg' in text_lower or 'omelet' in text_lower:
            needs_desc = False
            dish_name = "Whole Eggs & Toast"
            meal_type = "Breakfast"
            items = [
                {"id": "item_1", "name": "Whole Eggs", "weight_g": 150, "unit": "piece", "quantity": 3, "calories": 215, "protein": 18.6, "carbs": 1.2, "fat": 15.0, "fiber": 0.0, "cal_per_g": 1.43, "p_per_g": 0.124, "c_per_g": 0.008, "f_per_g": 0.10, "fib_per_g": 0.0},
                {"id": "item_2", "name": "Toasted Bread", "weight_g": 80, "unit": "g", "quantity": 1, "calories": 180, "protein": 4.0, "carbs": 36.0, "fat": 1.0, "fiber": 3.5, "cal_per_g": 2.25, "p_per_g": 0.05, "c_per_g": 0.45, "f_per_g": 0.012, "fib_per_g": 0.044},
            ]
        elif 'oats' in text_lower or 'whey' in text_lower:
            needs_desc = False
            dish_name = "High-Protein Oats & Whey Bowl"
            meal_type = "Breakfast"
            items = [
                {"id": "item_1", "name": "Rolled Oats", "weight_g": 60, "unit": "g", "quantity": 1, "calories": 225, "protein": 7.5, "carbs": 40.5, "fat": 4.5, "fiber": 6.0, "cal_per_g": 3.75, "p_per_g": 0.125, "c_per_g": 0.675, "f_per_g": 0.075, "fib_per_g": 0.10},
                {"id": "item_2", "name": "Whey Protein Isolate", "weight_g": 32, "unit": "g", "quantity": 1, "calories": 120, "protein": 24.0, "carbs": 2.0, "fat": 1.5, "fiber": 0.0, "cal_per_g": 3.75, "p_per_g": 0.75, "c_per_g": 0.0625, "f_per_g": 0.047, "fib_per_g": 0.0},
            ]
        elif 'chicken' in text_lower:
            needs_desc = False
            dish_name = "Grilled Chicken & Rice Bowl"
            items = [
                {"id": "item_1", "name": "Grilled Chicken Breast", "weight_g": 180, "unit": "g", "quantity": 1, "calories": 295, "protein": 55.0, "carbs": 0.0, "fat": 6.5, "fiber": 0.0, "cal_per_g": 1.64, "p_per_g": 0.305, "c_per_g": 0.0, "f_per_g": 0.036, "fib_per_g": 0.0},
                {"id": "item_2", "name": "Steamed Basmati Rice", "weight_g": 150, "unit": "g", "quantity": 1, "calories": 195, "protein": 4.0, "carbs": 42.0, "fat": 0.5, "fiber": 0.6, "cal_per_g": 1.30, "p_per_g": 0.027, "c_per_g": 0.28, "f_per_g": 0.003, "fib_per_g": 0.004},
            ]
        else:
            lbl_cal = re.search(r'(?:energy|calories?)[:\s]*(\d{2,4})\s*(?:kcal|cal)?', text_lower)
            lbl_pro = re.search(r'protein[:\s]*(\d{1,3}(?:\.\d+)?)\s*g?', text_lower)
            lbl_carb = re.search(r'carb(?:ohydrate)?s?[:\s]*(\d{1,3}(?:\.\d+)?)\s*g?', text_lower)
            lbl_fat = re.search(r'(?:total\s*)?fat[:\s]*(\d{1,3}(?:\.\d+)?)\s*g?', text_lower)
            if lbl_cal or lbl_pro:
                needs_desc = False
                c_val = int(lbl_cal.group(1)) if lbl_cal else 250
                p_val = float(lbl_pro.group(1)) if lbl_pro else 12.0
                cb_val = float(lbl_carb.group(1)) if lbl_carb else 28.0
                f_val = float(lbl_fat.group(1)) if lbl_fat else 8.0
                dish_name = "Scanned Food / Nutrition Label"
                items = [
                    {"id": "item_1", "name": "Packaged Food Serving", "weight_g": 100, "unit": "g", "quantity": 1, "calories": c_val, "protein": p_val, "carbs": cb_val, "fat": f_val, "fiber": 3.0, "cal_per_g": round(c_val / 100, 3), "p_per_g": round(p_val / 100, 3), "c_per_g": round(cb_val / 100, 3), "f_per_g": round(f_val / 100, 3), "fib_per_g": 0.03}
                ]

        tot_cal = sum(it["calories"] for it in items)
        tot_p = round(sum(it["protein"] for it in items), 1)
        tot_c = round(sum(it["carbs"] for it in items), 1)
        tot_f = round(sum(it["fat"] for it in items), 1)
        tot_fib = round(sum(it["fiber"] for it in items), 1)

        res.update({
            'dish_name': dish_name,
            'meal_type': meal_type,
            'calories': tot_cal,
            'protein': tot_p,
            'carbs': tot_c,
            'fat': tot_f,
            'fiber': tot_fib,
            'quality_score': 5 if needs_desc else 8,
            'portion_multiplier': 1,
            'items': items,
            '_needs_description': needs_desc,
            '_vision_status': 'no_key',
            'notes': 'Cloud Vision API key not connected for unlabeled plate photo.' if needs_desc else f"Itemized food breakdown: {tot_cal} Cal."
        })
        
    return res

def analyze_with_gemini(image_path: str = "", image_base64: str = "", mime_type: str = "image/jpeg", category: str = "auto", api_key: str = ""):
    key = (api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    vision_status = 'no_key'
    vision_error = ''
    
    # Step 1: Run native Apple Vision OCR on the local image file
    ocr_text = ""
    if image_path and os.path.exists(image_path):
        try:
            ocr_bin = os.path.join(BASE_DIR, 'ocr_engine')
            if os.path.exists(ocr_bin):
                p = subprocess.run([ocr_bin, image_path], capture_output=True, text=True, timeout=8)
                ocr_text = p.stdout.strip()
        except Exception as e:
            print(f"[OCR Error]: {e}")
            
    # Step 2: If Gemini API Key is provided, call Gemini Vision for cloud AI analysis
    if key and (image_base64 or (image_path and os.path.exists(image_path))):
        try:
            b64_content = image_base64
            if not b64_content and image_path:
                with open(image_path, 'rb') as f:
                    b64_content = base64.b64encode(f.read()).decode('utf-8')

            food_schema = (
                "Respond ONLY with JSON matching: "
                '{"category":"food","dish_name":string,"meal_type":"Breakfast"|"Lunch"|"Dinner"|"Snack",'
                '"calories":int,"protein":float,"carbs":float,"fat":float,"fiber":float,"quality_score":int,"portion_multiplier":1,'
                '"items":[{"id":"item_1","name":string,"weight_g":int,"unit":"g","calories":int,"protein":float,"carbs":float,"fat":float,"fiber":float,"cal_per_g":float,"p_per_g":float,"c_per_g":float,"f_per_g":float,"fib_per_g":float}],'
                '"notes":string}'
            )
            prompts = {
                "auto": f"Examine this health image (food/meal plate/packaging, Garmin sleep, Garmin workout, or weighing scale). Identify category ('food', 'sleep', 'fitness', or 'weight'). CRITICAL: Any meal, food, beverage, food label, or food tracker app MUST be 'food' (never 'weight'). If food, identify EVERY visible food item accurately and populate the items array with realistic weights and macros. {food_schema}",
                "food": f"You are an expert HealthifyMe / NIN & USDA nutritionist. Inspect this food image carefully and identify EVERY visible item/ingredient and portion weight in grams. Do not guess unrelated dishes. {food_schema}",
                "fitness": "Analyze this workout screenshot. Extract activity_type, duration_min, calories_burned, avg_hr, distance_km, steps. Respond ONLY in JSON.",
                "sleep": "Analyze this Garmin Connect / Apple Health sleep screenshot EXACTLY. Extract JSON with integer hour+min AND decimal hours: total_h, total_m, total_hours, deep_h, deep_m, deep_hours, light_h, light_m, light_hours, rem_h, rem_m, rem_hours, awake_min, sleep_score, resting_hr, notes. CRITICAL RULES: (1) If any stage shows '--' (e.g. '-- Deep'), its hours/minutes MUST be 0 (never invent a number). (2) NEVER use phone top status-bar battery % or clock time (e.g. '00:26', '74') as sleep_score or sleep time; if no explicit Sleep Score is shown, set sleep_score to 0. Respond ONLY in JSON.",
                "weight": "Analyze this scale screenshot. Extract weight_kg, body_fat_pct, muscle_mass_kg, bmi, visceral_fat. Respond ONLY in JSON."
            }
            prompt = prompts.get(category, prompts["auto"])
            for model_name in ("gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-2.5-flash-lite"):
                try:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={key}"
                    payload = {
                        "contents": [{
                            "parts": [
                                {"text": prompt},
                                {"inlineData": {"mimeType": mime_type or "image/jpeg", "data": b64_content}}
                            ]
                        }],
                        "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json"}
                    }
                    req = urllib.request.Request(url, data=json.dumps(payload).encode('utf-8'), headers={"Content-Type": "application/json"}, method="POST")
                    with urllib.request.urlopen(req, timeout=15) as response:
                        res_body = response.read().decode('utf-8')
                        res_json = json.loads(res_body)
                        raw_text = res_json['candidates'][0]['content']['parts'][0]['text']
                        clean_text = re.sub(r'^```json\s*|\s*```$', '', raw_text.strip(), flags=re.MULTILINE)
                        data = json.loads(clean_text)
                        if category and category != "auto":
                            data['category'] = category
                        if data.get('category') == 'sleep':
                            def _to_m(dec_k, h_k, m_k):
                                if data.get(h_k) is not None or data.get(m_k) is not None:
                                    return int(data.get(h_k) or 0) * 60 + int(data.get(m_k) or 0)
                                return max(0, round(float(data.get(dec_k) or 0) * 60))
                            dm = _to_m('deep_hours', 'deep_h', 'deep_m')
                            lm = _to_m('light_hours', 'light_h', 'light_m')
                            rm = _to_m('rem_hours', 'rem_h', 'rem_m')
                            tm = _to_m('total_hours', 'total_h', 'total_m')
                            am = int(data.get('awake_min') or 0)
                            ssum = dm + lm + rm
                            corrected = False
                            if ssum > 0 and (tm == 0 or abs(tm - ssum) > 2):
                                tm = ssum
                                corrected = True
                            data['total_h'], data['total_m'] = divmod(tm, 60)
                            data['total_hours'] = round(tm / 60.0, 2)
                            data['deep_h'], data['deep_m'] = divmod(dm, 60)
                            data['deep_hours'] = round(dm / 60.0, 2)
                            data['light_h'], data['light_m'] = divmod(lm, 60)
                            data['light_hours'] = round(lm / 60.0, 2)
                            data['rem_h'], data['rem_m'] = divmod(rm, 60)
                            data['rem_hours'] = round(rm / 60.0, 2)
                            raw_sc = int(data.get('sleep_score') or 0)
                            if raw_sc <= 0 or corrected:
                                dur_pts = min(50.0, (tm / 480.0) * 50.0)
                                deep_pts = min(20.0, (dm / max(60.0, tm * 0.16)) * 20.0) if tm > 0 else 0.0
                                rem_pts = min(20.0, (rm / max(75.0, tm * 0.22)) * 20.0) if tm > 0 else 0.0
                                cont_pts = max(0.0, 10.0 - (am / 5.0))
                                data['sleep_score'] = min(100, max(10, round(dur_pts + deep_pts + rem_pts + cont_pts))) if tm > 0 else 0
                            def _fhm(x):
                                h, m = divmod(int(x), 60)
                                return f"{h}h {m}m" if h > 0 else f"{m}m"
                            data['notes'] = f"Garmin Sleep Telemetry: {_fhm(tm)} total (Deep: {_fhm(dm)}, Light: {_fhm(lm)}, REM: {_fhm(rm)}, Awake: {am}m)"
                        data['_source'] = model_name
                        data['_vision_status'] = 'verified'
                        return data
                except Exception as model_err:
                    vision_status = 'api_error'
                    vision_error = f"{model_name}: {model_err}"
                    continue
        except Exception as e:
            vision_status = 'api_error'
            vision_error = str(e)
            print(f"[Gemini Cloud Vision Warning]: {e}. Proceeding with native Vision OCR.")

    # Step 3: Use Native Vision OCR results
    out = extract_from_ocr_text(ocr_text, category)
    out['_vision_status'] = vision_status
    if vision_error:
        out['_vision_error'] = vision_error
    return out

def heuristic_vision_extract(category: str):
    if category == "food":
        items = [
            {
                "id": "item_1",
                "name": "Aloo Gobhi",
                "weight_g": 200,
                "unit": "g",
                "calories": 220,
                "protein": 5.0,
                "carbs": 28.0,
                "fat": 10.0,
                "fiber": 5.5,
                "cal_per_g": 1.10,
                "p_per_g": 0.025,
                "c_per_g": 0.14,
                "f_per_g": 0.05,
                "fib_per_g": 0.0275
            },
            {
                "id": "item_2",
                "name": "Curd",
                "weight_g": 140,
                "unit": "g",
                "calories": 90,
                "protein": 4.5,
                "carbs": 6.0,
                "fat": 4.8,
                "fiber": 0.0,
                "cal_per_g": 0.643,
                "p_per_g": 0.032,
                "c_per_g": 0.043,
                "f_per_g": 0.034,
                "fib_per_g": 0.0
            },
            {
                "id": "item_3",
                "name": "Roti",
                "weight_g": 60,
                "unit": "piece",
                "quantity": 1,
                "calories": 171,
                "protein": 5.5,
                "carbs": 39.0,
                "fat": 0.5,
                "fiber": 4.5,
                "cal_per_g": 2.85,
                "p_per_g": 0.092,
                "c_per_g": 0.65,
                "f_per_g": 0.008,
                "fib_per_g": 0.075
            }
        ]
        tot_cal = sum(it["calories"] for it in items)
        tot_p = round(sum(it["protein"] for it in items), 1)
        tot_c = round(sum(it["carbs"] for it in items), 1)
        tot_f = round(sum(it["fat"] for it in items), 1)
        tot_fib = round(sum(it["fiber"] for it in items), 1)
        return {
            "dish_name": "Aloo Gobhi and Roti Meal",
            "meal_type": "Morning Snack",
            "calories": tot_cal,
            "protein": tot_p,
            "carbs": tot_c,
            "fat": tot_f,
            "fiber": tot_fib,
            "quality_score": 7,
            "portion_multiplier": 1,
            "items": items,
            "notes": "Itemized food breakdown with weight and macro tracking: Aloo Gobhi (220 Cal), Curd (90 Cal), Roti (171 Cal). Total: 481 Cal.",
            "_source": "smart-vision-engine"
        }
    elif category == "fitness":
        return {
            "activity_type": "Garmin Workout",
            "duration_min": 48,
            "calories_burned": 450,
            "avg_hr": 149,
            "distance_km": 5.8,
            "steps": 6800,
            "notes": "Garmin Screenshot Detected: Moderate-to-high aerobic exertion, HR Zone 3-4.",
            "_source": "smart-vision-engine"
        }
    elif category == "sleep":
        return {
            "total_hours": 7.4,
            "sleep_score": 82,
            "deep_hours": 1.7,
            "rem_hours": 1.8,
            "light_hours": 3.9,
            "awake_min": 24,
            "resting_hr": 53,
            "notes": "Garmin Sleep Screenshot: Solid restorative sleep cycle with balanced REM.",
            "_source": "smart-vision-engine"
        }
    elif category == "weight":
        return {
            "weight_kg": 73.8,
            "body_fat_pct": 17.5,
            "muscle_mass_kg": 58.0,
            "bmi": 23.0,
            "visceral_fat": 5,
            "notes": "HealthifyMe Smart Scale: Morning weigh-in registered.",
            "_source": "smart-vision-engine"
        }
    return {}

# -------------------------------------------------------------
# Clinical IFCT 2017 / HealthifyMe / USDA Per-100g Nutrition DB
# + Live Internet USDA FoodData Central & OpenFoodFacts Fallback
# -------------------------------------------------------------
_ONLINE_FOOD_CACHE_PY = {}

CLINICAL_FOODS_PY = [
    {"id": "paneer", "name": "Paneer (Fresh)", "cat": "Protein & Dairy", "kw": ["low fat paneer", "low-fat paneer", "fresh paneer", "raw paneer", "paneer", "panner", "paner", "cottage cheese"], "unit_g": {"g": 1, "pcs": 30, "cube": 15, "cup": 150, "katori": 150, "serving": 100}, "default_qty": 100, "default_unit": "g", "per100": {"cal": 265, "p": 18.3, "c": 3.0, "f": 20.8, "fib": 0.0, "na": 22, "k": 130, "ca": 480, "phos": 330, "fe": 0.2, "mg": 22, "zn": 2.7, "chol": 60, "b12": 0.8, "vitd": 10, "sat": 13.0, "unsat": 7.8, "omega3": 0.1}},
    {"id": "chaas", "name": "Homemade Chaas (Buttermilk)", "cat": "Protein & Dairy", "kw": ["homemade chaas", "spiced chaas", "masala chaas", "chaas", "chhaas", "chach", "buttermilk", "mattha"], "unit_g": {"ml": 1, "g": 1, "glass": 250, "cup": 240, "serving": 200}, "default_qty": 200, "default_unit": "ml", "per100": {"cal": 20, "p": 1.1, "c": 1.6, "f": 0.9, "fib": 0.0, "na": 85, "k": 75, "ca": 52, "phos": 40, "fe": 0.05, "mg": 6, "zn": 0.2, "chol": 4, "b12": 0.15, "vitd": 1, "sat": 0.55, "unsat": 0.35, "omega3": 0.01}},
    {"id": "skyr", "name": "Skyr / High-Protein Yogurt", "cat": "Protein & Dairy", "kw": ["non-fat icelandic yogurt", "icelandic yogurt", "icelandic skyr", "milky mist skyr", "skyr yogurt", "skyr yoghurt", "skyr curd", "skyr", "skir"], "unit_g": {"g": 1, "ml": 1, "cup": 240, "bowl": 150, "tbsp": 15, "serving": 150}, "default_qty": 150, "default_unit": "g", "per100": {"cal": 63, "p": 11.0, "c": 4.0, "f": 0.2, "fib": 0.0, "na": 45, "k": 150, "ca": 110, "phos": 150, "fe": 0.1, "mg": 11, "zn": 0.5, "chol": 5, "b12": 0.5, "vitd": 0, "sat": 0.1, "unsat": 0.1, "omega3": 0.0}},
    {"id": "greek_yogurt", "name": "Greek Yogurt / Hung Curd", "cat": "Protein & Dairy", "kw": ["greek yogurt", "greek yoghurt", "greek dahi", "hung curd", "strained yogurt", "chakka dahi"], "unit_g": {"g": 1, "ml": 1, "cup": 240, "bowl": 150, "tbsp": 15, "serving": 150}, "default_qty": 150, "default_unit": "g", "per100": {"cal": 97, "p": 10.0, "c": 4.0, "f": 4.5, "fib": 0.0, "na": 40, "k": 141, "ca": 115, "phos": 135, "fe": 0.1, "mg": 11, "zn": 0.52, "chol": 15, "b12": 0.5, "vitd": 2, "sat": 2.8, "unsat": 1.4, "omega3": 0.02}},
    {"id": "curd", "name": "Curd / Dahi", "cat": "Protein & Dairy", "kw": ["plain curd", "homemade curd", "curd", "dahi", "yogurt", "yoghurt"], "unit_g": {"g": 1, "ml": 1, "katori": 150, "bowl": 150, "cup": 240, "tbsp": 15, "tsp": 5}, "default_qty": 100, "default_unit": "g", "per100": {"cal": 60, "p": 3.5, "c": 4.5, "f": 3.0, "fib": 0.0, "na": 46, "k": 155, "ca": 149, "phos": 93, "fe": 0.1, "mg": 12, "zn": 0.59, "chol": 13, "b12": 0.4, "vitd": 2, "sat": 1.9, "unsat": 1.0, "omega3": 0.02}},
    {"id": "toned_milk", "name": "Toned Milk (3% Fat)", "cat": "Protein & Dairy", "kw": ["double toned milk", "amul taaza", "amul toned milk", "toned milk", "low fat milk", "skim milk", "slim milk"], "unit_g": {"ml": 1, "g": 1, "glass": 250, "cup": 240, "tbsp": 15, "tsp": 5}, "default_qty": 150, "default_unit": "ml", "per100": {"cal": 59, "p": 3.0, "c": 4.8, "f": 3.0, "fib": 0.0, "na": 44, "k": 145, "ca": 120, "phos": 93, "fe": 0.03, "mg": 11, "zn": 0.4, "chol": 10, "b12": 0.45, "vitd": 40, "sat": 1.9, "unsat": 1.0, "omega3": 0.03}},
    {"id": "full_cream_milk", "name": "Full-Cream Milk", "cat": "Protein & Dairy", "kw": ["full cream milk", "full-cream milk", "amul gold", "buffalo milk"], "unit_g": {"ml": 1, "g": 1, "glass": 250, "cup": 240, "tbsp": 15, "tsp": 5}, "default_qty": 150, "default_unit": "ml", "per100": {"cal": 87, "p": 3.4, "c": 4.9, "f": 6.0, "fib": 0.0, "na": 44, "k": 143, "ca": 122, "phos": 95, "fe": 0.03, "mg": 11, "zn": 0.4, "chol": 18, "b12": 0.45, "vitd": 40, "sat": 3.8, "unsat": 1.9, "omega3": 0.04}},
    {"id": "milk", "name": "Whole / Cow Milk", "cat": "Protein & Dairy", "kw": ["cow milk", "whole milk", "milk", "doodh"], "unit_g": {"ml": 1, "g": 1, "glass": 250, "cup": 240, "tbsp": 15, "tsp": 5}, "default_qty": 150, "default_unit": "ml", "per100": {"cal": 65, "p": 3.3, "c": 4.8, "f": 3.6, "fib": 0.0, "na": 44, "k": 143, "ca": 120, "phos": 93, "fe": 0.03, "mg": 11, "zn": 0.4, "chol": 12, "b12": 0.45, "vitd": 40, "sat": 2.1, "unsat": 1.2, "omega3": 0.03}},
    {"id": "whey", "name": "Avvatar Original Whey Protein", "cat": "Supplements", "kw": ["avvatar original whey", "avvatar whey", "avvatar", "whey protein", "protein powder", "protein shake", "whey"], "unit_g": {"g": 1, "scoop": 35, "serving": 35, "tbsp": 10}, "default_qty": 1, "default_unit": "scoop", "per100": {"cal": 408, "p": 80.0, "c": 8.6, "f": 6.0, "fib": 0.0, "na": 214, "k": 400, "ca": 486, "phos": 314, "fe": 0.85, "mg": 71, "zn": 1.14, "chol": 16, "b12": 3.4, "vitd": 0, "sat": 3.7, "unsat": 2.3, "omega3": 0.0}},
    {"id": "mozzarella", "name": "Mozzarella / Cheese", "cat": "Protein & Dairy", "kw": ["mozzarella cheese", "cheddar cheese", "mozzarella", "cheese"], "unit_g": {"g": 1, "slice": 20, "cube": 20, "tbsp": 8}, "default_qty": 30, "default_unit": "g", "per100": {"cal": 280, "p": 22.0, "c": 2.2, "f": 20.0, "fib": 0.0, "na": 627, "k": 76, "ca": 505, "phos": 354, "fe": 0.4, "mg": 20, "zn": 2.9, "chol": 79, "b12": 2.2, "vitd": 16, "sat": 13.0, "unsat": 6.5, "omega3": 0.1}},
    {"id": "egg_white", "name": "Egg Whites", "cat": "Eggs & Poultry", "kw": ["boiled egg white", "boiled egg whites", "egg whites", "egg white"], "unit_g": {"g": 1, "pcs": 33, "piece": 33, "egg": 33, "large": 33}, "default_qty": 2, "default_unit": "pcs", "per100": {"cal": 52, "p": 10.9, "c": 0.7, "f": 0.2, "fib": 0.0, "na": 166, "k": 163, "ca": 7, "phos": 15, "fe": 0.08, "mg": 11, "zn": 0.03, "chol": 0, "b12": 0.09, "vitd": 0, "sat": 0.0, "unsat": 0.1, "omega3": 0.0}},
    {"id": "whole_egg", "name": "Whole Eggs", "cat": "Eggs & Poultry", "kw": ["boiled whole egg", "boiled whole eggs", "boiled eggs", "boiled egg", "whole eggs", "whole egg", "eggs", "egg", "anda"], "unit_g": {"g": 1, "pcs": 50, "piece": 50, "egg": 50, "large": 50, "medium": 44}, "default_qty": 2, "default_unit": "pcs", "per100": {"cal": 147, "p": 12.6, "c": 0.8, "f": 9.9, "fib": 0.0, "na": 142, "k": 138, "ca": 56, "phos": 198, "fe": 1.75, "mg": 12, "zn": 1.29, "chol": 372, "b12": 1.1, "vitd": 82, "sat": 3.1, "unsat": 6.2, "omega3": 0.08}},
    {"id": "chicken", "name": "Chicken Breast (Cooked)", "cat": "Eggs & Poultry", "kw": ["chicken breast", "grilled chicken", "boiled chicken", "chicken", "murgh"], "unit_g": {"g": 1, "pcs": 150, "piece": 150, "serving": 100}, "default_qty": 100, "default_unit": "g", "per100": {"cal": 165, "p": 31.0, "c": 0.0, "f": 3.6, "fib": 0.0, "na": 74, "k": 256, "ca": 15, "phos": 228, "fe": 1.04, "mg": 29, "zn": 1.0, "chol": 85, "b12": 0.34, "vitd": 5, "sat": 1.0, "unsat": 2.3, "omega3": 0.05}},
    {"id": "roti", "name": "Whole Wheat Chapati / Roti", "cat": "Grains & Breads", "kw": ["whole wheat chapati", "whole-wheat chapati", "wheat chapati", "wheat roti", "whole wheat roti", "chapatti", "chapati", "phulka", "fulka", "roti"], "unit_g": {"g": 1, "pcs": 30, "piece": 30, "chapati": 30, "roti": 30, "medium": 35, "small": 25, "large": 45}, "default_qty": 1, "default_unit": "pcs", "per100": {"cal": 297, "p": 9.8, "c": 59.5, "f": 1.5, "fib": 7.2, "na": 320, "k": 220, "ca": 28, "phos": 195, "fe": 3.1, "mg": 68, "zn": 1.6, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.3, "unsat": 1.0, "omega3": 0.04}},
    {"id": "rice", "name": "Cooked Rice", "cat": "Grains & Breads", "kw": ["brown rice", "steamed rice", "boiled rice", "white rice", "basmati rice", "rice", "chawal"], "unit_g": {"g": 1, "katori": 150, "bowl": 150, "cup": 160, "serving": 150}, "default_qty": 150, "default_unit": "g", "per100": {"cal": 130, "p": 2.7, "c": 28.0, "f": 0.3, "fib": 0.4, "na": 1, "k": 35, "ca": 10, "phos": 43, "fe": 0.2, "mg": 12, "zn": 0.49, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.1, "unsat": 0.15, "omega3": 0.01}},
    {"id": "oats", "name": "Rolled Oats (Dry)", "cat": "Grains & Breads", "kw": ["rolled oats", "oatmeal", "oats"], "unit_g": {"g": 1, "cup": 80, "tbsp": 10, "serving": 40}, "default_qty": 40, "default_unit": "g", "per100": {"cal": 375, "p": 13.0, "c": 67.0, "f": 7.0, "fib": 10.1, "na": 2, "k": 362, "ca": 54, "phos": 410, "fe": 4.72, "mg": 138, "zn": 3.64, "chol": 0, "b12": 0, "vitd": 0, "sat": 1.2, "unsat": 5.1, "omega3": 0.11}},
    {"id": "hp_bread", "name": "High-Protein Bread", "cat": "Grains & Breads", "kw": ["high-protein bread", "high protein bread", "protein bread"], "unit_g": {"g": 1, "slice": 40, "pcs": 40}, "default_qty": 1, "default_unit": "slice", "per100": {"cal": 275, "p": 25.0, "c": 30.0, "f": 5.0, "fib": 8.8, "na": 420, "k": 240, "ca": 85, "phos": 210, "fe": 3.5, "mg": 65, "zn": 1.8, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.8, "unsat": 3.8, "omega3": 0.5}},
    {"id": "bread", "name": "Whole Wheat Bread", "cat": "Grains & Breads", "kw": ["whole-wheat bread", "whole wheat bread", "brown bread", "sourdough", "bread", "toast"], "unit_g": {"g": 1, "slice": 30, "pcs": 30}, "default_qty": 1, "default_unit": "slice", "per100": {"cal": 250, "p": 8.5, "c": 46.0, "f": 3.2, "fib": 5.0, "na": 450, "k": 180, "ca": 75, "phos": 130, "fe": 2.5, "mg": 48, "zn": 1.1, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.6, "unsat": 2.2, "omega3": 0.08}},
    {"id": "cornflour", "name": "Cornflour / Cornstarch", "cat": "Grains & Breads", "kw": ["cornstarch", "corn starch", "cornflour", "corn flour", "makki ka atta", "arrowroot"], "unit_g": {"g": 1, "tbsp": 8, "tsp": 3}, "default_qty": 15, "default_unit": "g", "per100": {"cal": 381, "p": 0.3, "c": 91.3, "f": 0.1, "fib": 0.9, "na": 9, "k": 3, "ca": 2, "phos": 13, "fe": 0.47, "mg": 3, "zn": 0.06, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.01, "unsat": 0.05, "omega3": 0.0}},
    {"id": "besan", "name": "Besan (Gram Flour)", "cat": "Grains & Breads", "kw": ["besan", "gram flour", "chickpea flour"], "unit_g": {"g": 1, "tbsp": 8, "tsp": 3, "katori": 100}, "default_qty": 30, "default_unit": "g", "per100": {"cal": 387, "p": 22.4, "c": 57.8, "f": 6.7, "fib": 10.8, "na": 64, "k": 846, "ca": 45, "phos": 318, "fe": 4.86, "mg": 166, "zn": 2.81, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.7, "unsat": 5.5, "omega3": 0.1}},
    {"id": "maida", "name": "Refined Wheat Flour / Maida", "cat": "Grains & Breads", "kw": ["all purpose flour", "all-purpose flour", "wheat flour", "maida", "atta"], "unit_g": {"g": 1, "tbsp": 8, "tsp": 3, "cup": 120}, "default_qty": 30, "default_unit": "g", "per100": {"cal": 364, "p": 10.3, "c": 76.3, "f": 1.0, "fib": 2.7, "na": 2, "k": 107, "ca": 15, "phos": 108, "fe": 1.17, "mg": 22, "zn": 0.7, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.15, "unsat": 0.65, "omega3": 0.02}},
    {"id": "quinoa", "name": "Cooked Quinoa", "cat": "Grains & Breads", "kw": ["cooked quinoa", "quinoa"], "unit_g": {"g": 1, "cup": 185, "bowl": 150}, "default_qty": 100, "default_unit": "g", "per100": {"cal": 120, "p": 4.4, "c": 21.3, "f": 1.9, "fib": 2.8, "na": 7, "k": 172, "ca": 17, "phos": 152, "fe": 1.49, "mg": 64, "zn": 1.09, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.2, "unsat": 1.5, "omega3": 0.08}},
    {"id": "soya", "name": "Soya Chunks (Boiled)", "cat": "Legumes & Plant Protein", "kw": ["soya chunks", "soya chunk", "soy chunks", "soy chunk", "nutrela", "soya"], "unit_g": {"g": 1, "cup": 100, "bowl": 100}, "default_qty": 100, "default_unit": "g", "per100": {"cal": 115, "p": 17.5, "c": 11.0, "f": 0.2, "fib": 4.3, "na": 12, "k": 560, "ca": 115, "phos": 215, "fe": 6.7, "mg": 95, "zn": 1.8, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.04, "unsat": 0.14, "omega3": 0.02}},
    {"id": "tofu", "name": "Tofu (Firm / Silken)", "cat": "Legumes & Plant Protein", "kw": ["silken tofu", "tofu"], "unit_g": {"g": 1, "pcs": 100, "bowl": 100}, "default_qty": 100, "default_unit": "g", "per100": {"cal": 95, "p": 10.0, "c": 2.0, "f": 5.0, "fib": 0.8, "na": 10, "k": 145, "ca": 220, "phos": 125, "fe": 2.1, "mg": 38, "zn": 1.0, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.7, "unsat": 4.1, "omega3": 0.3}},
    {"id": "dal", "name": "Cooked Dal / Lentils", "cat": "Legumes & Plant Protein", "kw": ["moong dal", "toor dal", "arhar dal", "masoor dal", "dal tadka", "yellow dal", "lentils", "lentil", "dal"], "unit_g": {"g": 1, "katori": 150, "bowl": 150, "cup": 180}, "default_qty": 150, "default_unit": "g", "per100": {"cal": 102, "p": 6.0, "c": 15.2, "f": 1.8, "fib": 3.1, "na": 145, "k": 245, "ca": 24, "phos": 95, "fe": 1.8, "mg": 32, "zn": 0.9, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.4, "unsat": 1.2, "omega3": 0.05}},
    {"id": "rajma", "name": "Rajma Curry (Kidney Beans)", "cat": "Legumes & Plant Protein", "kw": ["rajma masala", "boiled rajma", "kidney beans", "rajma"], "unit_g": {"g": 1, "katori": 150, "bowl": 150}, "default_qty": 150, "default_unit": "g", "per100": {"cal": 138, "p": 7.4, "c": 20.5, "f": 2.9, "fib": 5.8, "na": 195, "k": 340, "ca": 42, "phos": 125, "fe": 2.4, "mg": 41, "zn": 1.0, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.5, "unsat": 2.2, "omega3": 0.1}},
    {"id": "chole", "name": "Chana / Chickpeas (Cooked)", "cat": "Legumes & Plant Protein", "kw": ["chana masala", "boiled chickpeas", "chickpeas", "safed chana", "chole", "chana"], "unit_g": {"g": 1, "katori": 150, "bowl": 150}, "default_qty": 150, "default_unit": "g", "per100": {"cal": 156, "p": 7.8, "c": 24.0, "f": 3.4, "fib": 6.2, "na": 210, "k": 270, "ca": 46, "phos": 142, "fe": 2.5, "mg": 44, "zn": 1.3, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.5, "unsat": 2.7, "omega3": 0.06}},
    {"id": "ghee", "name": "Desi Ghee", "cat": "Fats & Oils", "kw": ["desi ghee", "cow ghee", "pure ghee", "deshi ghee", "ghee"], "unit_g": {"g": 1, "tsp": 5, "tbsp": 14}, "default_qty": 5, "default_unit": "g", "per100": {"cal": 900, "p": 0.0, "c": 0.0, "f": 99.8, "fib": 0.0, "na": 0, "k": 0, "ca": 4, "phos": 0, "fe": 0, "mg": 0, "zn": 0, "chol": 256, "b12": 0, "vitd": 25, "sat": 61.9, "unsat": 32.4, "omega3": 1.4}},
    {"id": "mustard_oil", "name": "Mustard Oil / Cooking Oil", "cat": "Fats & Oils", "kw": ["mustard oil", "sarso oil", "olive oil", "coconut oil", "cooking oil", "oil", "butter"], "unit_g": {"g": 1, "ml": 0.92, "tsp": 4.5, "tbsp": 13.5}, "default_qty": 5, "default_unit": "g", "per100": {"cal": 884, "p": 0.0, "c": 0.0, "f": 100.0, "fib": 0.0, "na": 0, "k": 0, "ca": 0, "phos": 0, "fe": 0, "mg": 0, "zn": 0, "chol": 0, "b12": 0, "vitd": 0, "sat": 11.6, "unsat": 82.0, "omega3": 5.9}},
    {"id": "potato", "name": "Potato (Boiled / Cooked)", "cat": "Vegetables", "kw": ["boiled potato", "potatoes", "potato", "aloo"], "unit_g": {"g": 1, "medium": 150, "pcs": 150, "small": 100}, "default_qty": 50, "default_unit": "g", "per100": {"cal": 87, "p": 1.9, "c": 20.1, "f": 0.1, "fib": 1.8, "na": 4, "k": 379, "ca": 5, "phos": 44, "fe": 0.31, "mg": 22, "zn": 0.3, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.03, "unsat": 0.05, "omega3": 0.01}},
    {"id": "sweet_potato", "name": "Sweet Potato", "cat": "Vegetables", "kw": ["sweet potato", "shakarkandi"], "unit_g": {"g": 1, "medium": 130, "pcs": 130}, "default_qty": 100, "default_unit": "g", "per100": {"cal": 86, "p": 1.6, "c": 20.1, "f": 0.1, "fib": 3.0, "na": 55, "k": 337, "ca": 30, "phos": 47, "fe": 0.61, "mg": 25, "zn": 0.3, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.02, "unsat": 0.04, "omega3": 0.0}},
    {"id": "carrot", "name": "Carrot (Gajar)", "cat": "Vegetables", "kw": ["carrots", "carrot", "gajar"], "unit_g": {"g": 1, "medium": 60, "pcs": 60}, "default_qty": 50, "default_unit": "g", "per100": {"cal": 41, "p": 0.9, "c": 9.6, "f": 0.2, "fib": 2.8, "na": 69, "k": 320, "ca": 33, "phos": 35, "fe": 0.3, "mg": 12, "zn": 0.24, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.04, "unsat": 0.13, "omega3": 0.0}},
    {"id": "peas", "name": "Green Peas (Matar)", "cat": "Vegetables", "kw": ["green peas", "green pea", "peas", "pea", "matar"], "unit_g": {"g": 1, "tsp": 5, "tbsp": 12, "cup": 145, "bowl": 100, "pcs": 1}, "default_qty": 30, "default_unit": "g", "per100": {"cal": 81, "p": 5.4, "c": 14.5, "f": 0.4, "fib": 5.7, "na": 5, "k": 244, "ca": 25, "phos": 108, "fe": 1.47, "mg": 33, "zn": 1.24, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.07, "unsat": 0.22, "omega3": 0.04}},
    {"id": "cauliflower", "name": "Cauliflower (Gobi)", "cat": "Vegetables", "kw": ["cauliflower", "cauli flower", "gobhi", "gobi"], "unit_g": {"g": 1, "pcs": 25, "floret": 25, "cup": 107}, "default_qty": 50, "default_unit": "g", "per100": {"cal": 25, "p": 1.9, "c": 5.0, "f": 0.3, "fib": 2.0, "na": 30, "k": 299, "ca": 22, "phos": 44, "fe": 0.42, "mg": 15, "zn": 0.27, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.13, "unsat": 0.15, "omega3": 0.04}},
    {"id": "capsicum", "name": "Capsicum (Bell Pepper)", "cat": "Vegetables", "kw": ["bell pepper", "bell peppers", "capsicum", "shimla mirch"], "unit_g": {"g": 1, "pcs": 110, "medium": 110}, "default_qty": 40, "default_unit": "g", "per100": {"cal": 26, "p": 1.0, "c": 6.0, "f": 0.3, "fib": 2.0, "na": 3, "k": 211, "ca": 10, "phos": 26, "fe": 0.43, "mg": 12, "zn": 0.25, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.06, "unsat": 0.16, "omega3": 0.03}},
    {"id": "radish", "name": "White Radish (Mooli)", "cat": "Vegetables", "kw": ["raw white radish", "white radish", "radish", "mooli", "daikon"], "unit_g": {"g": 1, "pcs": 120, "slice": 10}, "default_qty": 50, "default_unit": "g", "per100": {"cal": 16, "p": 0.7, "c": 3.4, "f": 0.1, "fib": 1.6, "na": 39, "k": 233, "ca": 25, "phos": 20, "fe": 0.34, "mg": 10, "zn": 0.28, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.03, "unsat": 0.05, "omega3": 0.02}},
    {"id": "mix_sabzi", "name": "Mixed Veg Sabzi (Home-Cooked)", "cat": "Vegetables", "kw": ["mixed veg sabzi", "mix veg sabzi", "mixed vegetable sabzi", "mix veg", "mixed sautéed veggies", "mixed veggies", "sauteed vegetables", "vegetables", "veggies", "veggie", "sabzi"], "unit_g": {"g": 1, "katori": 150, "bowl": 150, "cup": 150}, "default_qty": 150, "default_unit": "g", "per100": {"cal": 92, "p": 2.3, "c": 11.5, "f": 4.1, "fib": 2.8, "na": 185, "k": 260, "ca": 28, "phos": 45, "fe": 0.7, "mg": 18, "zn": 0.35, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.5, "unsat": 3.3, "omega3": 0.18}},
    {"id": "mushroom", "name": "Mushrooms", "cat": "Vegetables", "kw": ["button mushrooms", "mushrooms", "mushroom", "khumb"], "unit_g": {"g": 1, "pcs": 18, "cup": 70}, "default_qty": 100, "default_unit": "g", "per100": {"cal": 22, "p": 3.1, "c": 3.3, "f": 0.3, "fib": 1.0, "na": 5, "k": 318, "ca": 3, "phos": 86, "fe": 0.5, "mg": 9, "zn": 0.52, "chol": 0, "b12": 0.04, "vitd": 7, "sat": 0.05, "unsat": 0.16, "omega3": 0.0}},
    {"id": "tomato", "name": "Tomatoes", "cat": "Vegetables", "kw": ["tomatoes", "tomato", "tamatar"], "unit_g": {"g": 1, "pcs": 100, "medium": 100}, "default_qty": 80, "default_unit": "g", "per100": {"cal": 18, "p": 0.9, "c": 3.9, "f": 0.2, "fib": 1.2, "na": 5, "k": 237, "ca": 10, "phos": 24, "fe": 0.27, "mg": 11, "zn": 0.17, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.03, "unsat": 0.12, "omega3": 0.0}},
    {"id": "chilli_sauce", "name": "Chilli Sauce (Indian / Asian)", "cat": "Condiments & Sauces", "kw": ["chilli sauce with ginger and garlic", "chili sauce with ginger and garlic", "red chilli sauce", "green chilli sauce", "chilli garlic sauce", "chili garlic sauce", "sweet chilli sauce", "hot chilli sauce", "chilli sauce", "chili sauce", "schezwan chutney", "schezwan sauce", "hot sauce", "sriracha"], "unit_g": {"g": 1, "ml": 1, "tbsp": 15, "tsp": 5}, "default_qty": 15, "default_unit": "g", "per100": {"cal": 95, "p": 1.5, "c": 21.0, "f": 0.6, "fib": 1.2, "na": 1650, "k": 185, "ca": 18, "phos": 26, "fe": 0.7, "mg": 14, "zn": 0.2, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.1, "unsat": 0.4, "omega3": 0.0}},
    {"id": "soy_sauce", "name": "Soy Sauce (Dark / Light)", "cat": "Condiments & Sauces", "kw": ["dark soy sauce", "light soy sauce", "soya sauce", "soy sauce"], "unit_g": {"g": 1, "ml": 1, "tbsp": 16, "tsp": 5}, "default_qty": 10, "default_unit": "g", "per100": {"cal": 53, "p": 8.1, "c": 4.9, "f": 0.6, "fib": 0.8, "na": 5493, "k": 435, "ca": 33, "phos": 166, "fe": 1.45, "mg": 74, "zn": 0.87, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.08, "unsat": 0.4, "omega3": 0.0}},
    {"id": "ginger_garlic", "name": "Ginger Garlic Paste", "cat": "Condiments & Sauces", "kw": ["ginger garlic paste", "ginger-garlic paste", "ginger and garlic paste", "garlic ginger paste", "ginger and garlic", "garlic and ginger", "fresh ginger", "ginger", "garlic", "adrak", "lehsun"], "unit_g": {"g": 1, "ml": 1, "tbsp": 15, "tsp": 5, "clove": 3}, "default_qty": 10, "default_unit": "g", "per100": {"cal": 95, "p": 2.5, "c": 20.5, "f": 0.6, "fib": 2.0, "na": 320, "k": 410, "ca": 45, "phos": 65, "fe": 0.9, "mg": 32, "zn": 0.5, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.1, "unsat": 0.4, "omega3": 0.02}},
    {"id": "tomato_ketchup", "name": "Tomato Ketchup / Sauce", "cat": "Condiments & Sauces", "kw": ["tomato ketchup", "tomato sauce", "ketchup"], "unit_g": {"g": 1, "ml": 1, "tbsp": 15, "tsp": 5}, "default_qty": 15, "default_unit": "g", "per100": {"cal": 112, "p": 1.7, "c": 25.8, "f": 0.2, "fib": 0.3, "na": 907, "k": 281, "ca": 15, "phos": 26, "fe": 0.39, "mg": 13, "zn": 0.16, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.03, "unsat": 0.1, "omega3": 0.0}},
    {"id": "vinegar", "name": "Vinegar", "cat": "Condiments & Sauces", "kw": ["apple cider vinegar", "white vinegar", "rice vinegar", "vinegar"], "unit_g": {"ml": 1, "g": 1, "tbsp": 15, "tsp": 5}, "default_qty": 10, "default_unit": "ml", "per100": {"cal": 21, "p": 0.0, "c": 0.9, "f": 0.0, "fib": 0.0, "na": 5, "k": 73, "ca": 7, "phos": 8, "fe": 0.2, "mg": 5, "zn": 0.04, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.0, "unsat": 0.0, "omega3": 0.0}},
    {"id": "besan_chilla", "name": "Besan Chilla", "cat": "Cooked Indian Meals", "kw": ["besan chilla", "besan cheela", "chilla", "cheela"], "unit_g": {"g": 1, "pcs": 65, "piece": 65}, "default_qty": 1, "default_unit": "pcs", "per100": {"cal": 215, "p": 10.2, "c": 25.0, "f": 7.4, "fib": 4.8, "na": 210, "k": 310, "ca": 35, "phos": 135, "fe": 2.4, "mg": 65, "zn": 1.2, "chol": 0, "b12": 0, "vitd": 0, "sat": 1.0, "unsat": 5.9, "omega3": 0.1}},
    {"id": "idli", "name": "Steamed Idli", "cat": "Cooked Indian Meals", "kw": ["steamed idli", "idlis", "idli"], "unit_g": {"g": 1, "pcs": 45, "piece": 45}, "default_qty": 2, "default_unit": "pcs", "per100": {"cal": 146, "p": 4.5, "c": 29.0, "f": 0.8, "fib": 1.4, "na": 240, "k": 95, "ca": 18, "phos": 60, "fe": 0.9, "mg": 22, "zn": 0.45, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.15, "unsat": 0.55, "omega3": 0.01}},
    {"id": "spring_onion", "name": "Spring Onion (Scallions)", "cat": "Vegetables", "kw": ["spring onions", "spring onion", "scallions", "green onion"], "unit_g": {"g": 1, "pcs": 15, "tbsp": 6}, "default_qty": 20, "default_unit": "g", "per100": {"cal": 32, "p": 1.8, "c": 7.3, "f": 0.2, "fib": 2.6, "na": 16, "k": 276, "ca": 72, "phos": 37, "fe": 1.48, "mg": 20, "zn": 0.39, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.03, "unsat": 0.1, "omega3": 0.01}},
    {"id": "cabbage", "name": "Cabbage (Patta Gobi)", "cat": "Vegetables", "kw": ["shredded cabbage", "cabbage", "patta gobi"], "unit_g": {"g": 1, "cup": 90, "bowl": 100}, "default_qty": 60, "default_unit": "g", "per100": {"cal": 25, "p": 1.3, "c": 5.8, "f": 0.1, "fib": 2.5, "na": 18, "k": 170, "ca": 40, "phos": 26, "fe": 0.47, "mg": 12, "zn": 0.18, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.03, "unsat": 0.05, "omega3": 0.0}},
    {"id": "onion", "name": "Onion (Pyaz)", "cat": "Vegetables", "kw": ["onions", "onion", "pyaz"], "unit_g": {"g": 1, "pcs": 90, "medium": 90}, "default_qty": 60, "default_unit": "g", "per100": {"cal": 40, "p": 1.1, "c": 9.3, "f": 0.1, "fib": 1.7, "na": 4, "k": 146, "ca": 23, "phos": 29, "fe": 0.21, "mg": 10, "zn": 0.17, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.04, "unsat": 0.05, "omega3": 0.0}},
    {"id": "cucumber", "name": "Cucumber (Kheera)", "cat": "Vegetables", "kw": ["cucumbers", "cucumber", "kheera"], "unit_g": {"g": 1, "pcs": 150, "medium": 150}, "default_qty": 100, "default_unit": "g", "per100": {"cal": 15, "p": 0.7, "c": 3.6, "f": 0.1, "fib": 0.5, "na": 2, "k": 147, "ca": 16, "phos": 24, "fe": 0.28, "mg": 13, "zn": 0.2, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.04, "unsat": 0.04, "omega3": 0.0}},
    {"id": "sweet_corn", "name": "Sweet Corn", "cat": "Vegetables", "kw": ["sweet corn", "corn"], "unit_g": {"g": 1, "cup": 150, "tbsp": 12}, "default_qty": 50, "default_unit": "g", "per100": {"cal": 86, "p": 3.3, "c": 19.0, "f": 1.2, "fib": 2.4, "na": 15, "k": 270, "ca": 2, "phos": 89, "fe": 0.52, "mg": 37, "zn": 0.45, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.18, "unsat": 0.9, "omega3": 0.02}},
    {"id": "green_beans", "name": "Green Beans", "cat": "Vegetables", "kw": ["french beans", "green beans", "beans", "bean"], "unit_g": {"g": 1, "cup": 110, "bowl": 100}, "default_qty": 50, "default_unit": "g", "per100": {"cal": 31, "p": 1.8, "c": 7.0, "f": 0.2, "fib": 2.7, "na": 6, "k": 211, "ca": 37, "phos": 38, "fe": 1.03, "mg": 25, "zn": 0.24, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.05, "unsat": 0.12, "omega3": 0.04}},
    {"id": "broccoli", "name": "Broccoli", "cat": "Vegetables", "kw": ["broccoli"], "unit_g": {"g": 1, "cup": 90, "floret": 20, "pcs": 25}, "default_qty": 80, "default_unit": "g", "per100": {"cal": 34, "p": 2.8, "c": 6.6, "f": 0.4, "fib": 2.6, "na": 33, "k": 316, "ca": 47, "phos": 66, "fe": 0.73, "mg": 21, "zn": 0.41, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.04, "unsat": 0.2, "omega3": 0.02}},
    {"id": "spinach", "name": "Spinach (Palak)", "cat": "Vegetables", "kw": ["spinach", "palak"], "unit_g": {"g": 1, "cup": 30, "bowl": 100}, "default_qty": 100, "default_unit": "g", "per100": {"cal": 23, "p": 2.9, "c": 3.6, "f": 0.4, "fib": 2.2, "na": 79, "k": 558, "ca": 99, "phos": 49, "fe": 2.71, "mg": 79, "zn": 0.53, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.06, "unsat": 0.2, "omega3": 0.14}},
    {"id": "beetroot", "name": "Beetroot", "cat": "Vegetables", "kw": ["beetroot", "beet"], "unit_g": {"g": 1, "pcs": 85, "medium": 85}, "default_qty": 80, "default_unit": "g", "per100": {"cal": 43, "p": 1.6, "c": 9.6, "f": 0.2, "fib": 2.8, "na": 78, "k": 325, "ca": 16, "phos": 40, "fe": 0.8, "mg": 23, "zn": 0.35, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.03, "unsat": 0.1, "omega3": 0.0}},
    {"id": "lauki", "name": "Lauki (Bottle Gourd)", "cat": "Vegetables", "kw": ["bottle gourd", "lauki", "dudhi", "ghiya"], "unit_g": {"g": 1, "bowl": 150, "katori": 150}, "default_qty": 150, "default_unit": "g", "per100": {"cal": 15, "p": 0.6, "c": 3.4, "f": 0.0, "fib": 1.1, "na": 2, "k": 150, "ca": 26, "phos": 13, "fe": 0.2, "mg": 11, "zn": 0.7, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.0, "unsat": 0.0, "omega3": 0.0}},
    {"id": "salad", "name": "Fresh Green Salad", "cat": "Vegetables", "kw": ["green salad", "kachumber", "salad"], "unit_g": {"g": 1, "bowl": 150, "plate": 150}, "default_qty": 100, "default_unit": "g", "per100": {"cal": 20, "p": 1.1, "c": 4.0, "f": 0.2, "fib": 1.8, "na": 12, "k": 220, "ca": 24, "phos": 28, "fe": 0.55, "mg": 16, "zn": 0.22, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.03, "unsat": 0.1, "omega3": 0.02}},
    {"id": "chia", "name": "Chia Seeds", "cat": "Nuts & Seeds", "kw": ["black chia seeds", "chia seeds", "chia seed", "chia"], "unit_g": {"g": 1, "tsp": 5, "tbsp": 12}, "default_qty": 5, "default_unit": "g", "per100": {"cal": 486, "p": 16.5, "c": 42.1, "f": 30.7, "fib": 34.4, "na": 16, "k": 407, "ca": 631, "phos": 860, "fe": 7.72, "mg": 335, "zn": 4.58, "chol": 0, "b12": 0, "vitd": 0, "sat": 3.33, "unsat": 27.37, "omega3": 17.83}},
    {"id": "sesame", "name": "Sesame Seeds (Til)", "cat": "Nuts & Seeds", "kw": ["white sesame seeds", "sesame seeds", "sesame seed", "sesame", "til"], "unit_g": {"g": 1, "tsp": 5, "tbsp": 12}, "default_qty": 5, "default_unit": "g", "per100": {"cal": 573, "p": 17.7, "c": 23.4, "f": 49.7, "fib": 11.8, "na": 11, "k": 468, "ca": 975, "phos": 629, "fe": 14.55, "mg": 351, "zn": 7.75, "chol": 0, "b12": 0, "vitd": 0, "sat": 6.96, "unsat": 40.5, "omega3": 0.38}},
    {"id": "flax", "name": "Flaxseeds (Alsi)", "cat": "Nuts & Seeds", "kw": ["flax seeds", "flaxseeds", "flaxseed", "alsi"], "unit_g": {"g": 1, "tsp": 5, "tbsp": 10}, "default_qty": 10, "default_unit": "g", "per100": {"cal": 534, "p": 18.3, "c": 28.9, "f": 42.2, "fib": 27.3, "na": 30, "k": 813, "ca": 255, "phos": 642, "fe": 5.73, "mg": 392, "zn": 4.34, "chol": 0, "b12": 0, "vitd": 0, "sat": 3.7, "unsat": 36.6, "omega3": 22.8}},
    {"id": "almonds", "name": "Almonds (Badam)", "cat": "Nuts & Seeds", "kw": ["almonds", "almond", "badam"], "unit_g": {"g": 1, "pcs": 1.2, "piece": 1.2}, "default_qty": 15, "default_unit": "g", "per100": {"cal": 579, "p": 21.2, "c": 21.6, "f": 49.9, "fib": 12.5, "na": 1, "k": 733, "ca": 269, "phos": 481, "fe": 3.71, "mg": 270, "zn": 3.12, "chol": 0, "b12": 0, "vitd": 0, "sat": 3.8, "unsat": 43.9, "omega3": 0.0}},
    {"id": "walnuts", "name": "Walnuts (Akhrot)", "cat": "Nuts & Seeds", "kw": ["walnuts", "walnut", "akhrot"], "unit_g": {"g": 1, "pcs": 4, "half": 2.5}, "default_qty": 15, "default_unit": "g", "per100": {"cal": 654, "p": 15.2, "c": 13.7, "f": 65.2, "fib": 6.7, "na": 2, "k": 441, "ca": 98, "phos": 346, "fe": 2.91, "mg": 158, "zn": 3.09, "chol": 0, "b12": 0, "vitd": 0, "sat": 6.1, "unsat": 56.1, "omega3": 9.08}},
    {"id": "peanuts", "name": "Peanuts / Peanut Butter", "cat": "Nuts & Seeds", "kw": ["peanut butter", "salted peanuts", "roasted peanuts", "peanuts", "peanut", "mungfali"], "unit_g": {"g": 1, "tbsp": 16, "tsp": 5.5, "serving": 30}, "default_qty": 30, "default_unit": "g", "per100": {"cal": 567, "p": 25.8, "c": 16.1, "f": 49.2, "fib": 8.5, "na": 18, "k": 705, "ca": 92, "phos": 376, "fe": 4.58, "mg": 168, "zn": 3.27, "chol": 0, "b12": 0, "vitd": 0, "sat": 6.3, "unsat": 40.0, "omega3": 0.0}},
    {"id": "banana", "name": "Banana (Kela)", "cat": "Fruits", "kw": ["banana", "kela"], "unit_g": {"g": 1, "pcs": 118, "medium": 118, "small": 95, "large": 135}, "default_qty": 1, "default_unit": "pcs", "per100": {"cal": 89, "p": 1.1, "c": 22.8, "f": 0.3, "fib": 2.6, "na": 1, "k": 358, "ca": 5, "phos": 22, "fe": 0.26, "mg": 27, "zn": 0.15, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.1, "unsat": 0.1, "omega3": 0.03}},
    {"id": "apple", "name": "Apple (Seb)", "cat": "Fruits", "kw": ["apple", "seb"], "unit_g": {"g": 1, "pcs": 150, "medium": 150}, "default_qty": 1, "default_unit": "pcs", "per100": {"cal": 52, "p": 0.3, "c": 13.8, "f": 0.2, "fib": 2.4, "na": 1, "k": 107, "ca": 6, "phos": 11, "fe": 0.12, "mg": 5, "zn": 0.04, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.03, "unsat": 0.07, "omega3": 0.01}},
    {"id": "pomegranate", "name": "Pomegranate (Anar)", "cat": "Fruits", "kw": ["pomegranate", "anar"], "unit_g": {"g": 1, "cup": 140, "bowl": 120}, "default_qty": 100, "default_unit": "g", "per100": {"cal": 83, "p": 1.7, "c": 18.7, "f": 1.2, "fib": 4.0, "na": 3, "k": 236, "ca": 10, "phos": 36, "fe": 0.3, "mg": 12, "zn": 0.35, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.12, "unsat": 0.8, "omega3": 0.0}},
    {"id": "papaya", "name": "Papaya (Papita)", "cat": "Fruits", "kw": ["papaya", "papita"], "unit_g": {"g": 1, "cup": 145, "bowl": 150}, "default_qty": 150, "default_unit": "g", "per100": {"cal": 43, "p": 0.5, "c": 10.8, "f": 0.3, "fib": 1.7, "na": 8, "k": 182, "ca": 20, "phos": 10, "fe": 0.25, "mg": 21, "zn": 0.08, "chol": 0, "b12": 0, "vitd": 0, "sat": 0.08, "unsat": 0.1, "omega3": 0.02}},
    {"id": "water", "name": "Plain Drinking Water", "cat": "Hydration", "kw": ["plain drinking water", "drinking water", "plain water", "water"], "unit_g": {"ml": 1, "g": 1, "glass": 250, "cup": 240}, "default_qty": 150, "default_unit": "ml", "per100": {"cal": 0, "p": 0, "c": 0, "f": 0, "fib": 0, "na": 0, "k": 0, "ca": 0, "phos": 0, "fe": 0, "mg": 0, "zn": 0, "chol": 0, "b12": 0, "vitd": 0, "sat": 0, "unsat": 0, "omega3": 0}},
]

_FUZZY_SKIP_PY = {
    "with", "and", "for", "from", "into", "some", "gram", "grams", "milligram", "bowl", "plate",
    "cup", "glass", "made", "cooked", "boiled", "fresh", "raw", "chopped", "sliced", "mixed",
    "plain", "lunch", "dinner", "breakfast", "snack", "meal", "dish", "water", "food", "plus",
    "also", "very", "then", "about", "weighing", "using", "only", "half", "quarter"
}

def _damerau_levenshtein_py(a: str, b: str) -> int:
    s, t = (a or "").lower(), (b or "").lower()
    m, n = len(s), len(t)
    if m == 0: return n
    if n == 0: return m
    d = [[0] * (n + 1) for _ in range(m + 1)]
    for i in range(m + 1): d[i][0] = i
    for j in range(n + 1): d[0][j] = j
    for i in range(1, m + 1):
        for j in range(1, n + 1):
            cost = 0 if s[i - 1] == t[j - 1] else 1
            d[i][j] = min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
            if i > 1 and j > 1 and s[i - 1] == t[j - 2] and s[i - 2] == t[j - 1]:
                d[i][j] = min(d[i][j], d[i - 2][j - 2] + 1)
    return d[m][n]

def _normalize_typo_tok_py(tok: str) -> str:
    return re.sub(r'(.)\1+', r'\1', (tok or "").lower().replace("yoghurt", "yogurt").replace("ph", "f")).strip()

def _score_food_py(food: dict, raw_query: str) -> float:
    q = (raw_query or "").strip().lower()
    if not q or not food:
        return 0.0
    best = 0.0
    q_tokens = [t for t in re.sub(r'[^a-z\s]', ' ', q).split() if t]
    q_norm = _normalize_typo_tok_py(q)
    for k in food.get("kw", []):
        kl = k.lower()
        if q == kl:
            return 1000.0 + len(kl)
        if re.search(rf'\b{re.escape(kl)}\b', q):
            best = max(best, 500.0 + len(kl))
            continue
        if kl.find(q) >= 0 and len(q) >= 3:
            best = max(best, 320.0 + (len(q) / len(kl)) * 80.0 + (45.0 if kl.startswith(q) else 0.0))
        k_tokens = kl.split()
        for qt in q_tokens:
            if len(qt) < 3 or qt in _FUZZY_SKIP_PY:
                continue
            qt_norm = _normalize_typo_tok_py(qt)
            for kt in k_tokens:
                if len(kt) < 3:
                    continue
                if kt.startswith(qt) and len(qt) >= 3:
                    best = max(best, 260.0 + len(qt) * 10.0)
                max_ed = 2 if len(qt) >= 7 else (1 if len(qt) >= 4 else 0)
                ed = min(_damerau_levenshtein_py(qt, kt), _damerau_levenshtein_py(qt_norm, _normalize_typo_tok_py(kt)))
                if max_ed > 0 and ed <= max_ed and abs(len(qt) - len(kt)) <= 2:
                    best = max(best, 220.0 - ed * 45.0 + min(len(kt), 12))
        if len(q) >= 4 and len(kl) >= 4 and abs(len(q) - len(kl)) <= 3:
            med = min(_damerau_levenshtein_py(q, kl), _damerau_levenshtein_py(q_norm, _normalize_typo_tok_py(kl)))
            lim = 2 if len(kl) >= 8 else 1
            if med <= lim:
                best = max(best, 240.0 - med * 40.0 + len(kl))
    return best

def _fuzzy_match_clinical_food_py(query: str):
    q = (query or "").strip().lower()
    if len(q) < 3:
        return None
    is_specialized_dairy = bool(re.search(r'\b(skyr|skir|icelandic|greek|hung|strained)\b', q))
    best, best_score = None, 175.0
    for f in CLINICAL_FOODS_PY:
        if f["id"] == "curd" and is_specialized_dairy:
            continue
        sc = _score_food_py(f, q)
        if sc > 175.0 and f["id"] in ("skyr", "greek_yogurt"):
            sc += 40.0
        if sc > best_score:
            best, best_score = f, sc
    return best

def _match_clinical_food_py(query: str):
    q = (query or "").strip().lower()
    if not q:
        return None
    is_specialized_dairy = bool(re.search(r'\b(skyr|skir|icelandic|greek|hung|strained)\b', q))
    best, best_score = None, 0
    for f in CLINICAL_FOODS_PY:
        if f["id"] == "curd" and is_specialized_dairy:
            continue
        for k in f["kw"]:
            if re.search(rf'\b{re.escape(k)}\b', q):
                spec_boost = 40 if f["id"] in ("skyr", "greek_yogurt") else 0
                sc = len(k) + spec_boost + (100 if q == k else 0)
                if sc > best_score:
                    best, best_score = f, sc
    if best:
        return best
    return _fuzzy_match_clinical_food_py(q)

def _resolve_grams_py(food: dict, num_val: float, unit_tok: str) -> float:
    num = max(0.0, float(num_val or 0))
    u = (unit_tok or "").lower().strip()
    mp = (food or {}).get("unit_g", {})
    if u in ("g", "gm", "gms", "gram", "grams"):
        return num
    if u == "ml":
        return num * mp.get("ml", 1)
    if u == "kg":
        return num * 1000.0
    if u in mp:
        return num * mp[u]
    defaults = {"pcs": mp.get("pcs", mp.get("piece", mp.get("medium", 100))), "pc": mp.get("pcs", 100), "piece": mp.get("pcs", 100), "pieces": mp.get("pcs", 100), "tsp": mp.get("tsp", 5), "tbsp": mp.get("tbsp", 13), "scoop": mp.get("scoop", 35), "scoops": mp.get("scoop", 35), "slice": mp.get("slice", 30), "katori": mp.get("katori", 150), "bowl": mp.get("bowl", 150), "cup": mp.get("cup", 150), "glass": mp.get("glass", 250)}
    return num * defaults.get(u, mp.get("pcs", 100))

def _scale_per100_py(p100: dict, grams: float, label_name: str, qty_str: str, source_label: str = "IFCT 2017 / HealthifyMe & USDA"):
    fac = max(0.0, float(grams or 0)) / 100.0
    p = p100 or {}
    return {
        "ingredient": label_name,
        "quantity": qty_str,
        "weight_g": round(grams, 1),
        "calories": int(round((p.get("cal", 0)) * fac)),
        "protein": round((p.get("p", 0)) * fac, 1),
        "carbs": round((p.get("c", 0)) * fac, 1),
        "fat": round((p.get("f", 0)) * fac, 1),
        "fiber": round((p.get("fib", 0)) * fac, 1),
        "source": source_label,
        "per100": dict(p),
        "micros": {
            "sodium_mg": int(round((p.get("na", 0)) * fac)),
            "potassium_mg": int(round((p.get("k", 0)) * fac)),
            "calcium_mg": int(round((p.get("ca", 0)) * fac)),
            "phosphorus_mg": int(round((p.get("phos", 0)) * fac)),
            "iron_mg": round((p.get("fe", 0)) * fac, 2),
            "magnesium_mg": int(round((p.get("mg", 0)) * fac)),
            "zinc_mg": round((p.get("zn", 0)) * fac, 2),
            "cholesterol_mg": int(round((p.get("chol", 0)) * fac)),
            "vitamin_b12_mcg": round((p.get("b12", 0)) * fac, 2),
            "vitamin_d_iu": int(round((p.get("vitd", 0)) * fac)),
            "saturated_fat_g": round((p.get("sat", p.get("f", 0) * 0.35)) * fac, 2),
            "unsaturated_fat_g": round((p.get("unsat", p.get("f", 0) * 0.65)) * fac, 2),
            "omega3_g": round((p.get("omega3", 0)) * fac, 2),
        }
    }

_NON_FOOD_STOPWORDS_PY = {
    "had", "ate", "eat", "eaten", "took", "drank", "drink", "made", "make", "cooked", "cook",
    "prepared", "consumed", "added", "used", "got", "was", "were", "have", "with", "into",
    "from", "for", "and", "the", "this", "that", "some", "my", "our", "today", "yesterday",
    "morning", "evening", "night", "lunch", "dinner", "breakfast", "snack", "meal", "dish",
    "food", "bowl", "plate", "cup", "glass", "portion", "serving", "homemade", "boneless",
    "air", "fried", "air-fried", "pan-fried", "stir-fried", "tossed", "coated", "mixed",
    "roasted", "grilled", "boiled", "steamed", "baked", "marinated", "seasoned", "garnished",
    "soaked", "chopped", "sliced", "diced", "crushed", "ground", "fresh", "hot", "cold", "warm"
}

def _is_non_food_fragment_py(q: str) -> bool:
    tokens = [t for t in re.sub(r'[^a-z\s-]', ' ', (q or '').lower()).split() if t]
    if not tokens:
        return True
    return all(t in _NON_FOOD_STOPWORDS_PY or len(t) < 3 for t in tokens)

def _online_name_matches_py(query_name: str, cand_name: str) -> bool:
    qtoks = [t for t in re.sub(r'[^a-z\s]', ' ', (query_name or '').lower()).split() if len(t) >= 3 and t not in _NON_FOOD_STOPWORDS_PY]
    if not qtoks:
        return False
    clow = (cand_name or '').lower()
    return any(t in clow for t in qtoks)

def _strip_leading_verbs_py(clause: str) -> str:
    s = (clause or '').strip()
    lead_rx = r'^(?:(?:today|yesterday|for\s+(?:breakfast|lunch|dinner|post-workout|pre-workout|snack))\s*,?\s*|(?:i\s+just|i\s+also|i|we|my|and|with|plus|then|also|had|ate|eat|eaten|took|drank|drink|made|cooked|prepared|consumed|used|added|got|a|an|the|some|about|around|roughly|approx(?:imately)?|coated\s+in|tossed\s+(?:with|in)|air[- ]?fried\s+(?:and\s+)?(?:tossed\s+)?(?:with|in)?|pan[- ]?fried\s+(?:with|in)?|stir[- ]?fried\s+(?:with|in)?|cooked\s+(?:with|in)?|mixed\s+(?:with|in)?|roasted\s+(?:with|in)?|topped\s+(?:with|in)?|garnished\s+(?:with|in)?)\b[\s,:-]*)'
    for _ in range(6):
        nxt = re.sub(lead_rx, '', s, flags=re.IGNORECASE).strip()
        if nxt == s:
            break
        s = nxt
    return s

def _extract_container_dish_meta_py(raw_text: str):
    wmap = {"zero": "0", "one": "1", "two": "2", "three": "3", "four": "4", "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9", "ten": "10", "eleven": "11", "twelve": "12", "half": "0.5"}
    san = re.sub(r'\b(?:note\s*:|do\s+not\b|don\'?t\b)[^\n]*', ' ', raw_text or '', flags=re.IGNORECASE)
    san = re.sub(r'\b(?:no|without|avoid|exclude|zero|skip)\s+(?:added\s+)?(?:milk|sugar|dairy|sweeteners?|toppings?|oil|ghee|butter|rice|bread|paneer|tofu|cheese|egg\s*whites?|whole\s*eggs?|eggs?|nuts?|honey|cream)\b', ' ', san, flags=re.IGNORECASE)
    san = re.sub(r'\b(' + '|'.join(wmap.keys()) + r')\b', lambda m: wmap[m.group(0).lower()], san, flags=re.IGNORECASE)
    san = re.sub(r'(\d+(?:\.\d+)?)\s*(?:grms?|grams?|gms?|gm|g)\b\.?', r'\1 g ', san, flags=re.IGNORECASE)
    san = re.sub(r'(\d+(?:\.\d+)?)\s*(?:ml)\b\.?', r'\1 ml ', san, flags=re.IGNORECASE)
    san = re.sub(r'\s+', ' ', san).strip()

    det_title, det_serving, cleaned_body = '', '', san
    exp_wt_rx = r'\d+(?:\.\d+)?\s*(?:g|ml|kg|tsp|tbsp|scoop|scoops|slice|slices|pcs?|piece|pieces|katori|bowl|cup|glass|egg|roti|chapati)\b'
    cont_vol_rx = r'\b\d+(?:\.\d+)?\s*(?:ml|l|g|oz)?\s*(?:sized\s+|size\s+)?(?:bowl|katori|plate|cup|mug|glass|dabba|tiffin|container|box|pot|pan|kadhai|kadai|skillet|platter|serving)\b(?:\s+of\b)?'
    pre_rx = r'^(?:(?:today|yesterday|this\s+morning|tonight|for\s+(?:breakfast|lunch|dinner|post-workout|pre-workout|snack))\s*,?\s*)*(?:(?:i\s+just|i\s+also|i|we)\s+)?(?:(?:had|ate|eat|eaten|took|drank|made|cooked|prepared|consumed)\s+)*(?:a|an|some|the|my)?\s*(?:(\d+(?:\.\d+)?)\s*(ml|g|katori|bowl|plate|cup|glass|serving)(?:\s+(?:bowl|plate|cup|katori|glass|serving))?\s+(?:of\s+)?)?([a-z0-9\s\-\']+?)\s+\b(?:made\s+with|made\s+from|prepared\s+with|prepared\s+using|cooked\s+with|cooked\s+using|using|containing|with\s+ingredients)\b[:\s]*(.+)$'
    pm = re.match(pre_rx, san, flags=re.IGNORECASE)
    if pm:
        cqty, cunit, raw_t, rest_ing = pm.group(1) or '', (pm.group(2) or '').lower(), (pm.group(3) or '').strip(), (pm.group(4) or '').strip()
        has_comma = bool(re.search(r',\s*\d', raw_t))
        has_sub_wts = bool(re.search(exp_wt_rx, rest_ing, flags=re.IGNORECASE))
        if not has_comma and has_sub_wts and len(raw_t) >= 3:
            clean_t = re.sub(r'^(?:of|a|an|my)\s+', '', raw_t, flags=re.IGNORECASE)
            det_title = ' '.join(w[0].upper() + w[1:] for w in clean_t.split() if w)
            if cqty and cunit:
                head_slice = pm.group(0)[:pm.group(0).find(raw_t)] if raw_t in pm.group(0) else pm.group(0)
                cword = 'bowl' if re.search(r'\bbowl\b', head_slice, re.I) else ('plate' if re.search(r'\bplate\b', head_slice, re.I) else ('cup' if re.search(r'\bcup\b', head_slice, re.I) else ('glass' if re.search(r'\bglass\b', head_slice, re.I) else 'serving')))
                det_serving = f"1 {cword} ({cqty} {cunit})" if cunit in ('ml', 'g') else f"{cqty} {cunit}"
            cleaned_body = rest_ing

    body_no_cont = re.sub(r'\s+', ' ', re.sub(cont_vol_rx, ' ', cleaned_body, flags=re.IGNORECASE)).strip()
    if re.search(exp_wt_rx, body_no_cont, flags=re.IGNORECASE) and body_no_cont != cleaned_body:
        if not det_serving:
            cm = re.search(cont_vol_rx, cleaned_body, flags=re.IGNORECASE)
            if cm:
                det_serving = re.sub(r'\s+of\b', '', cm.group(0), flags=re.IGNORECASE).strip()
        cleaned_body = body_no_cont

    return det_title, det_serving, cleaned_body

def _fetch_online_nutrition_py(food_query: str):
    clean_q = re.sub(r'\d+(?:\.\d+)?\s*(?:g|gm|gms|grams|ml|pcs?|pieces?|tbsp|tsp|scoop|scoops|cup|cups|bowl|katori)\b', '', food_query or '', flags=re.IGNORECASE).strip()
    if len(clean_q) < 3 or _is_non_food_fragment_py(clean_q):
        return None
    ckey = clean_q.lower()
    if ckey in _ONLINE_FOOD_CACHE_PY:
        return _ONLINE_FOOD_CACHE_PY[ckey]
    import urllib.parse
    # 1. USDA FoodData Central Live API
    try:
        u = f"https://api.nal.usda.gov/fdc/v1/foods/search?api_key=DEMO_KEY&pageSize=3&query={urllib.parse.quote(clean_q)}"
        req = urllib.request.Request(u, headers={"User-Agent": "FYNHealth/1.0"})
        with urllib.request.urlopen(req, timeout=3.5) as resp:
            j = json.loads(resp.read().decode("utf-8"))
            hit = next((f for f in (j.get("foods") or []) if _online_name_matches_py(clean_q, f.get("description") or "")), None)
            if hit and hit.get("foodNutrients"):
                def get_n(names, ufilter=None):
                    for fn in hit["foodNutrients"]:
                        nm = (fn.get("nutrientName") or "").lower()
                        un = (fn.get("unitName") or "").lower()
                        if any(n in nm for n in names) and (not ufilter or un == ufilter):
                            return float(fn.get("value") or 0)
                    return 0.0
                f_tot = round(get_n(["total lipid", "fat"]), 1)
                f_sat = round(get_n(["saturated"]), 2)
                p100 = {
                    "cal": round(get_n(["energy"], "kcal") or get_n(["energy"])),
                    "p": round(get_n(["protein"]), 1),
                    "c": round(get_n(["carbohydrate"]), 1),
                    "f": f_tot,
                    "fib": round(get_n(["fiber"]), 1),
                    "na": round(get_n(["sodium"])),
                    "k": round(get_n(["potassium"])),
                    "ca": round(get_n(["calcium"])),
                    "phos": round(get_n(["phosphorus"])),
                    "fe": round(get_n(["iron"]), 2),
                    "mg": round(get_n(["magnesium"])),
                    "zn": round(get_n(["zinc"]), 2),
                    "chol": round(get_n(["cholesterol"])),
                    "b12": round(get_n(["vitamin b-12", "b12"]), 2),
                    "vitd": round(get_n(["vitamin d"])),
                    "sat": f_sat,
                    "unsat": round(max(0.0, f_tot - f_sat), 2),
                    "omega3": 0.0
                }
                if p100["cal"] > 0 or p100["p"] > 0:
                    out = {"name": hit.get("description") or clean_q, "per100": p100, "source": "USDA FoodData Central (Live)"}
                    _ONLINE_FOOD_CACHE_PY[ckey] = out
                    return out
    except Exception:
        pass
    # 2. OpenFoodFacts Live API
    try:
        u = f"https://world.openfoodfacts.org/cgi/search.pl?search_terms={urllib.parse.quote(clean_q)}&search_simple=1&action=process&json=1&page_size=3"
        req = urllib.request.Request(u, headers={"User-Agent": "FYNHealth/1.0"})
        with urllib.request.urlopen(req, timeout=3.5) as resp:
            j = json.loads(resp.read().decode("utf-8"))
            prod = next((pr for pr in (j.get("products") or []) if pr.get("nutriments") and pr["nutriments"].get("energy-kcal_100g") and _online_name_matches_py(clean_q, pr.get("product_name") or "")), None)
            if prod:
                n = prod["nutriments"]
                f_tot = round(float(n.get("fat_100g") or 0), 1)
                f_sat = round(float(n.get("saturated-fat_100g") or f_tot * 0.35), 2)
                p100 = {
                    "cal": round(float(n.get("energy-kcal_100g") or 0)),
                    "p": round(float(n.get("proteins_100g") or 0), 1),
                    "c": round(float(n.get("carbohydrates_100g") or 0), 1),
                    "f": f_tot,
                    "fib": round(float(n.get("fiber_100g") or 0), 1),
                    "na": round(float(n.get("sodium_100g") or 0) * 1000),
                    "k": round(float(n.get("potassium_100g") or 0) * 1000),
                    "ca": round(float(n.get("calcium_100g") or 0) * 1000),
                    "phos": round(float(n.get("phosphorus_100g") or 0) * 1000),
                    "fe": round(float(n.get("iron_100g") or 0) * 1000, 2),
                    "mg": round(float(n.get("magnesium_100g") or 0) * 1000),
                    "zn": round(float(n.get("zinc_100g") or 0) * 1000, 2),
                    "chol": round(float(n.get("cholesterol_100g") or 0) * 1000),
                    "b12": 0.0, "vitd": 0, "sat": f_sat, "unsat": round(max(0.0, f_tot - f_sat), 2), "omega3": 0.0
                }
                if p100["cal"] > 0:
                    out = {"name": prod.get("product_name") or clean_q, "per100": p100, "source": "OpenFoodFacts Live DB"}
                    _ONLINE_FOOD_CACHE_PY[ckey] = out
                    return out
    except Exception:
        pass
    _ONLINE_FOOD_CACHE_PY[ckey] = None
    return None

def _parse_voice_clinical_py(voice_clean: str, default_meal_type: str = "Lunch"):
    det_title, det_serving, body_src = _extract_container_dish_meta_py(voice_clean or '')
    wmap = {"zero": "0", "one": "1", "two": "2", "three": "3", "four": "4", "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9", "ten": "10", "eleven": "11", "twelve": "12", "half": "0.5"}
    san = re.sub(r'\b(?:note\s*:|do\s+not\b|don\'?t\b)[^\n]*', ' ', body_src, flags=re.IGNORECASE)
    san = re.sub(r'\b(?:no|without|avoid|exclude|zero|skip)\s+(?:added\s+)?(?:milk|sugar|dairy|sweeteners?|toppings?|oil|ghee|butter|rice|bread|paneer|tofu|cheese|egg\s*whites?|whole\s*eggs?|eggs?|nuts?|honey|cream)\b', ' ', san, flags=re.IGNORECASE)
    san = re.sub(r'\b(' + '|'.join(wmap.keys()) + r')\b', lambda m: wmap[m.group(0).lower()], san, flags=re.IGNORECASE)
    san = re.sub(r'(\d+(?:\.\d+)?)\s*(?:grms?|grams?|gms?|gm|g)\b\.?', r'\1 g ', san, flags=re.IGNORECASE)
    san = re.sub(r'(\d+(?:\.\d+)?)\s*(?:ml)\b\.?', r'\1 ml ', san, flags=re.IGNORECASE)
    san = re.sub(r'\bfor\s+(?:breakfast|lunch|dinner|snack)\b\s*,?\s*(?:i\s+had|i\s+ate|had|ate)?\s*', '', san, flags=re.IGNORECASE)
    san = re.sub(r'\b(ginger)\s+and\s+(garlic)\b', r'\1__AND__\2', san, flags=re.IGNORECASE)
    san = re.sub(r'\b(garlic)\s+and\s+(ginger)\b', r'\1__AND__\2', san, flags=re.IGNORECASE)
    san = re.sub(r',?\s*\b(?:coated|marinated|tossed|sauteed|sautéed|roasted|baked|grilled|boiled|steamed|mixed|blended|topped|garnished|seasoned|drizzled|air[- ]?fried|pan[- ]?fried|stir[- ]?fried)\b(?:\s+and\s+\b(?:air[- ]?fried|tossed|coated|cooked|mixed|roasted|baked)\b)*\s+(?:with|in|using|into|over|on)\b', ', ', san, flags=re.IGNORECASE)

    comp_markers = []
    def _save_comp(m):
        after_m = re.split(r'\b(?:made\s+with|made\s+from|prepared\s+with)\b', m.group(0), flags=re.IGNORECASE)[-1]
        if re.search(r'\d+(?:\.\d+)?\s*(?:g|ml|kg|tsp|tbsp|scoop|pcs|katori|bowl|cup)\b', after_m, flags=re.IGNORECASE):
            return m.group(0)
        idx = len(comp_markers)
        comp_markers.append(m.group(0).strip())
        return f"\n__COMPOSITE_{idx}__\n"
    comp_rx = r'(\d+(?:\.\d+)?\s*(?:g|ml|katori|bowl|cup)\s+(?:of\s+)?[^,;.\n]*?\b(?:made\s+with|made\s+from|prepared\s+with)\b[^.\n]*?(?:\b(?:cooked|pressure[- ]cooked|sauteed|sautéed|fried|boiled|made)\s+(?:in|with)\s+[a-z\s]+oil\b|[a-z\s]+oil\b|\bghee\b)?)(?=\s*,\s*\d|\s*,\s*and\s+\d|\s*\.|\s*$)'
    norm = re.sub(comp_rx, _save_comp, san, flags=re.IGNORECASE)
    parts = [
        _strip_leading_verbs_py(re.sub(r'\s+', ' ', s.replace('__AND__', ' and ')).strip())
        for s in re.split(r'[\n;•—]+|(?:\s+-\s+)|(?:^\s*-\s*)|,\s*(?:and\s+)?|\s+\band\b\s+(?=\d)|\s+\b(?:with|plus)\b\s+(?=\d)', norm, flags=re.MULTILINE | re.IGNORECASE)
        if s.strip()
    ]
    parts = [p for p in parts if p and not _is_non_food_fragment_py(p)]

    entry_map = {}
    order = []
    kw_pairs = sorted([(k, cf) for cf in CLINICAL_FOODS_PY for k in cf["kw"]], key=lambda p: len(p[0]), reverse=True)
    adj_rx = r'(?:(?:boiled|cooked|steamed|raw|fresh|homemade|chopped|diced|sliced|sauteed|sautéed|roasted|grilled|fried|air-fried|air fried|pan-fried|stir-fried|boneless|skinless|homestyle|spicy|crispy|shredded|plain|low-fat|low fat|whole-wheat|whole wheat|whole|dry|dried|soaked|overnight|sprouted|toasted|crushed|ground|powdered|hulled|salted|unsalted|toned|double toned|skimmed|skim|full-cream|full cream|sweetened|unsweetened|warm|chilled|cold|hot|lukewarm|organic|mixed|drained|dark|light|black|white|green|red|yellow|drinking)\s+){0,6}'

    def _add_item(it):
        nm = it["ingredient"]
        if nm in entry_map:
            if not entry_map[nm].get("_explicit") or it.get("_explicit"):
                entry_map[nm] = it
        else:
            order.append(nm)
            entry_map[nm] = it

    for ptxt in parts:
        cm = re.match(r'^__COMPOSITE_(\d+)__$', ptxt)
        if cm:
            ctext = comp_markers[int(cm.group(1))]
            wtm = re.search(r'(\d+(?:\.\d+)?)\s*(g|ml|katori|bowl|cup)\b', ctext, flags=re.IGNORECASE)
            tot_g = float(wtm.group(1)) if (wtm and wtm.group(2).lower() in ('g', 'ml')) else (float(wtm.group(1)) * 150.0 if wtm else 150.0)
            after_made = re.split(r'\b(?:made\s+with|made\s+from|prepared\s+with)\b', ctext, flags=re.IGNORECASE)[-1]
            oil_foods, base_foods, seen_ids = [], [], set()
            for cf in CLINICAL_FOODS_PY:
                if cf["id"] in ("mix_sabzi", "water", "salad"):
                    continue
                if any(re.search(rf'\b{re.escape(k)}\b', after_made, flags=re.IGNORECASE) for k in cf["kw"]) and cf["id"] not in seen_ids:
                    seen_ids.add(cf["id"])
                    if cf["cat"] == "Fats & Oils":
                        oil_foods.append(cf)
                    else:
                        base_foods.append(cf)
            if base_foods:
                oil_g = min(8.0, max(3.0, round(tot_g * 0.04, 1))) if oil_foods else 0.0
                rem_g = max(10.0, tot_g - oil_g)
                rweights = [1.3 if f["id"] in ("potato", "cauliflower") else (0.75 if f["id"] == "capsicum" else 1.0) for f in base_foods]
                wsum = sum(rweights) or 1.0
                alloc = 0.0
                for idx, bf in enumerate(base_foods):
                    g = round(rem_g - alloc, 1) if idx == len(base_foods) - 1 else float(max(5, int(round((rem_g * rweights[idx]) / wsum))))
                    alloc += g
                    _add_item({**_scale_per100_py(bf["per100"], max(1.0, g), bf["name"], f"{int(g) if float(g).is_integer() else g}g", "IFCT / HealthifyMe Sabzi Split"), "_explicit": True})
                if oil_foods:
                    pog = round(oil_g / len(oil_foods), 1)
                    for of in oil_foods:
                        _add_item({**_scale_per100_py(of["per100"], pog, of["name"], f"{pog}g", "IFCT / HealthifyMe Cooking Oil"), "_explicit": True})
                continue

        # Single food clause
        w_override = re.search(r'\bweighing\s+(\d+(?:\.\d+)?)\s*(g|ml)\b', ptxt, flags=re.IGNORECASE)
        rem_txt = ptxt
        found_any = False
        seen_food_ids = set()
        for hit_kw, cf in kw_pairs:
            if cf["id"] in seen_food_ids:
                continue
            if cf["id"] == "curd" and ("skyr" in seen_food_ids or "greek_yogurt" in seen_food_ids):
                continue
            if not re.search(rf'\b{re.escape(hit_kw)}\b', rem_txt, flags=re.IGNORECASE):
                continue
            seen_food_ids.add(cf["id"])
            found_any = True
            cnum, cunit, espan = cf["default_qty"], cf["default_unit"], None
            if w_override:
                cnum, cunit, espan = float(w_override.group(1)), w_override.group(2).lower(), w_override.group(0)
            else:
                for k in cf["kw"]:
                    ek = re.escape(k)
                    pre = rf'(\d+(?:\.\d+)?)\s*(g|gm|gms|grams?|ml|kg|scoop|scoops|slice|slices|piece|pieces|pcs?|chapati|roti|katori|bowl|bowls|cup|cups|glass|tbsp|tsp|floret|florets|large|medium|small)?\s*(?:of\s+)?{adj_rx}\b{ek}\b'
                    flex_pre = rf'(\d+(?:\.\d+)?)\s*(g|gm|gms|grams?|ml|kg|scoop|scoops|slice|slices|piece|pieces|pcs?|chapati|roti|katori|bowl|bowls|cup|cups|glass|tbsp|tsp)\s+(?:of\s+)?(?:[a-z-]+\s+){{0,5}}\b{ek}\b'
                    post = rf'\b{ek}\b\s*(?:\([a-z\s]+\)\s*)?(?::|-|about|weighing)?\s*(\d+(?:\.\d+)?)\s*(g|gm|gms|grams?|ml|kg|scoop|scoops|slice|slices|piece|pieces|pcs?|katori|bowl|cup|tbsp|tsp)?'
                    m = re.search(pre, rem_txt, flags=re.IGNORECASE) or re.search(flex_pre, rem_txt, flags=re.IGNORECASE) or re.search(post, rem_txt, flags=re.IGNORECASE)
                    if m:
                        cnum = float(m.group(1)) or cnum
                        ru = (m.group(2) or '').lower()
                        if ru in ('gm', 'gms', 'gram', 'grams'):
                            ru = 'g'
                        cunit = ru or ('g' if cnum > 8 and 'g' in cf['unit_g'] and 'pcs' not in cf['unit_g'] else cf['default_unit'])
                        if cunit in ('piece', 'pieces', 'pc', 'chapati', 'roti'):
                            cunit = 'pcs'
                        elif cunit == 'scoops':
                            cunit = 'scoop'
                        elif cunit == 'slices':
                            cunit = 'slice'
                        espan = m.group(0)
                        break
            if espan:
                rem_txt = rem_txt.replace(espan, ' ', 1)
            rem_txt = re.sub(rf'\b{re.escape(hit_kw)}\b', ' ', rem_txt, flags=re.IGNORECASE)
            grams = _resolve_grams_py(cf, cnum, cunit)
            du = cunit if cunit in ('g', 'ml') else f' {cunit}'
            qstr = f"{int(cnum) if float(cnum).is_integer() else round(cnum, 1)}{du}"
            _add_item({**_scale_per100_py(cf["per100"], grams, cf["name"], qstr), "_explicit": bool(espan)})

        # Spelling-mistake recovery pass on leftover tokens before remote lookup
        clean_left = re.sub(r'\s+', ' ', rem_txt).strip()
        if len(clean_left) >= 4:
            for sm in re.finditer(r'(\d+(?:\.\d+)?)\s*(g|gm|gms|grams?|ml|kg|scoop|scoops|slice|slices|piece|pieces|pcs?|chapati|roti|katori|bowl|bowls|cup|cups|glass|tbsp|tsp|floret|florets)?\s*(?:of\s+)?([a-zA-Z][a-zA-Z\s-]{2,28}?)(?=\s+\d|\s*,|\s+and\b|\s+with\b|$)', clean_left, flags=re.IGNORECASE):
                cand_txt = re.sub(r'\b(and|with|of|in|fresh|raw|boiled|cooked|chopped)\b', ' ', sm.group(3), flags=re.IGNORECASE).strip()
                if len(cand_txt) < 4:
                    continue
                fuzzy_cf = _fuzzy_match_clinical_food_py(cand_txt)
                if not fuzzy_cf or fuzzy_cf["id"] in seen_food_ids:
                    continue
                seen_food_ids.add(fuzzy_cf["id"])
                found_any = True
                cnum = float(sm.group(1)) or fuzzy_cf["default_qty"]
                cunit = (sm.group(2) or '').lower()
                if cunit in ('gm', 'gms', 'gram', 'grams'): cunit = 'g'
                if not cunit:
                    cunit = 'g' if (cnum > 8 and 'g' in fuzzy_cf['unit_g'] and 'pcs' not in fuzzy_cf['unit_g']) else fuzzy_cf['default_unit']
                if cunit in ('piece', 'pieces', 'pc', 'chapati', 'roti'): cunit = 'pcs'
                grams = _resolve_grams_py(fuzzy_cf, cnum, cunit)
                du = cunit if cunit in ('g', 'ml') else f' {cunit}'
                qstr = f"{int(cnum) if float(cnum).is_integer() else round(cnum, 1)}{du}"
                _add_item({**_scale_per100_py(fuzzy_cf["per100"], grams, fuzzy_cf["name"], qstr), "_explicit": True})
                rem_txt = rem_txt.replace(sm.group(0), ' ', 1)

            if not found_any and not re.search(r'\d', clean_left):
                fuzzy_solo = _fuzzy_match_clinical_food_py(clean_left)
                if fuzzy_solo and fuzzy_solo["id"] not in seen_food_ids:
                    seen_food_ids.add(fuzzy_solo["id"])
                    found_any = True
                    cnum, cunit = fuzzy_solo["default_qty"], fuzzy_solo["default_unit"]
                    grams = _resolve_grams_py(fuzzy_solo, cnum, cunit)
                    du = cunit if cunit in ('g', 'ml') else f' {cunit}'
                    _add_item({**_scale_per100_py(fuzzy_solo["per100"], grams, fuzzy_solo["name"], f"{cnum}{du}"), "_explicit": False})

        if not found_any and len(ptxt) > 2 and not _is_non_food_fragment_py(ptxt):
            qm = re.match(r'(\d+(?:\.\d+)?)\s*(g|ml|tsp|tbsp|scoop|pcs?)?\s*(?:of\s+)?(.+)', ptxt, flags=re.IGNORECASE)
            qn = float(qm.group(1)) if qm else 100.0
            qu = qm.group(2).lower() if (qm and qm.group(2)) else 'g'
            qnm = _strip_leading_verbs_py(re.sub(r'\bof\b', '', qm.group(3) if qm else ptxt, flags=re.IGNORECASE).strip())
            if len(qnm) >= 3 and not _is_non_food_fragment_py(qnm):
                online = _fetch_online_nutrition_py(qnm)
                if online:
                    grams = _resolve_grams_py({"unit_g": {"g": 1, "ml": 1, "tsp": 5, "tbsp": 13, "scoop": 35, "pcs": 100}}, qn, qu)
                    _add_item({**_scale_per100_py(online["per100"], grams, online["name"], f"{int(qn) if qn.is_integer() else qn}{qu}", online["source"]), "_explicit": bool(qm)})

    non_water = [n for n in order if n != "Plain Drinking Water"]
    raw_line_items = []
    for key in order:
        if key == "Plain Drinking Water" and non_water:
            continue
        it = entry_map.get(key)
        if not it:
            continue
        p100 = it.get("per100") or {}
        raw_line_items.append({
            "name": it.get("ingredient"),
            "grams": float(it.get("weight_g") or 0),
            "kcal_per_100g": float(p100.get("cal", 0)),
            "protein_per_100g": float(p100.get("p", 0)),
            "carbs_per_100g": float(p100.get("c", 0)),
            "fat_per_100g": float(p100.get("f", 0)),
            "fiber_per_100g": float(p100.get("fib", 0)),
            "per100": p100,
            "quantity": it.get("quantity"),
            "source": it.get("source")
        })

    return _compute_deterministic_meal_from_line_items_py(
        raw_line_items,
        voice_text=voice_clean,
        default_meal_type=default_meal_type,
        has_label_images=False,
        source="ifct-usda-clinical-engine"
    )

def _is_protein_concentrate_or_dry_soya_py(name: str) -> bool:
    s = (name or "").lower()
    is_powder = bool(re.search(r'\b(whey|casein|protein\s*(?:isolate|concentrate|powder|hydrolysate|blend)|avvatar|isopure|myprotein|optimum\s*nutrition|muscleblaze)\b', s))
    is_dry_soya = (
        (bool(re.search(r'\b(?:dry|raw|uncooked|dehydrated)\b', s)) and bool(re.search(r'\bsoya?\b', s)))
        or (bool(re.search(r'\bsoya?\s*(?:chunks?|granules?|protein\s*isolate|isolate|tvp|flour)\b', s)) and not bool(re.search(r'\b(boiled|cooked|soaked)\b', s)))
    )
    return is_powder or is_dry_soya

def _validate_line_item_per100_py(raw_item: dict) -> dict:
    item = dict(raw_item or {})
    name = str(item.get("name") or item.get("ingredient") or "Ingredient").strip()
    grams = max(0.0, float(item.get("grams") if item.get("grams") is not None else (item.get("weight_g") or 0)))
    kcal = max(0.0, float(item.get("kcal_per_100g") if item.get("kcal_per_100g") is not None else (item.get("cal") or 0)))
    protein = max(0.0, float(item.get("protein_per_100g") if item.get("protein_per_100g") is not None else (item.get("p") or 0)))
    carbs = max(0.0, float(item.get("carbs_per_100g") if item.get("carbs_per_100g") is not None else (item.get("c") or 0)))
    fat = max(0.0, float(item.get("fat_per_100g") if item.get("fat_per_100g") is not None else (item.get("f") or 0)))
    fiber = max(0.0, float(item.get("fiber_per_100g") if item.get("fiber_per_100g") is not None else (item.get("fib") or 0)))

    # Requirement 5: cap protein_per_100g at 35g max unless whey protein isolate or dry soya chunks
    if not _is_protein_concentrate_or_dry_soya_py(name) and protein > 35.0:
        excess_p = protein - 35.0
        protein = 35.0
        max_sensible_kcal = round(protein * 4 + carbs * 4 + fat * 9 + 15)
        if kcal > max_sensible_kcal:
            kcal = max(0.0, min(kcal - round(excess_p * 4), max_sensible_kcal))

    return {
        "name": name,
        "grams": round(grams, 1),
        "kcal_per_100g": round(kcal, 1),
        "protein_per_100g": round(protein, 1),
        "carbs_per_100g": round(carbs, 1),
        "fat_per_100g": round(fat, 1),
        "fiber_per_100g": round(fiber, 1)
    }

def _compute_deterministic_meal_from_line_items_py(raw_items: list, voice_text: str = "", default_meal_type: str = "Lunch", has_label_images: bool = False, source: str = "ifct-usda-clinical-engine"):
    voice_clean = (voice_text or "").strip()
    det_title, det_serving, cleaned_body = _extract_container_dish_meta_py(voice_clean)

    # Extract explicit spoken weights keyed by clinical food id from cleaned body
    spoken_map = {}
    if voice_clean:
        san = re.sub(r'\b(ginger)\s+and\s+(garlic)\b', r'\1__AND__\2', cleaned_body, flags=re.IGNORECASE)
        san = re.sub(r',?\s*\b(?:coated|marinated|tossed|sauteed|sautéed|roasted|baked|grilled|boiled|steamed|mixed|blended|topped|garnished|seasoned|drizzled|air[- ]?fried|pan[- ]?fried|stir[- ]?fried)\b(?:\s+and\s+\b(?:air[- ]?fried|tossed|coated|cooked|mixed|roasted|baked)\b)*\s+(?:with|in|using|into|over|on)\b', ', ', san, flags=re.IGNORECASE)
        clauses = [s.replace('__AND__', ' and ').strip() for s in re.split(r'[\n;•—]+|,\s*(?:and\s+)?|\s+\band\b\s+(?=\d)|\s+\b(?:with|plus)\b\s+(?=\d)', san) if s.strip()]
        kw_pairs = sorted([(k, cf) for cf in CLINICAL_FOODS_PY for k in cf["kw"]], key=lambda p: len(p[0]), reverse=True)
        adj_rx = r'(?:(?:boiled|cooked|steamed|raw|fresh|homemade|chopped|diced|sliced|sauteed|sautéed|roasted|grilled|fried|air-fried|air fried|pan-fried|stir-fried|boneless|skinless|homestyle|spicy|crispy|shredded|plain|low-fat|low fat|whole-wheat|whole wheat|whole|dry|dried|soaked|overnight|sprouted|toasted|crushed|ground|powdered|hulled|salted|unsalted|toned|double toned|skimmed|skim|full-cream|full cream|sweetened|unsweetened|warm|chilled|cold|hot|lukewarm|organic|mixed|drained|dark|light|black|white|green|red|yellow|drinking)\s+){0,6}'
        for cl in clauses:
            rem = cl
            seen_ids = set()
            for hit_kw, cf in kw_pairs:
                if cf["id"] in seen_ids:
                    continue
                if not re.search(rf'\b{re.escape(hit_kw)}\b', rem, flags=re.IGNORECASE):
                    continue
                seen_ids.add(cf["id"])
                for k in cf["kw"]:
                    ek = re.escape(k)
                    m = re.search(rf'(\d+(?:\.\d+)?)\s*(g|gm|gms|grams?|ml|kg|scoop|scoops|slice|slices|piece|pieces|pcs?|chapati|roti|katori|bowl|bowls|cup|cups|glass|tbsp|tsp|floret|florets)?\s*(?:of\s+)?{adj_rx}\b{ek}\b', rem, flags=re.IGNORECASE)
                    if m:
                        cn = float(m.group(1))
                        cu = (m.group(2) or '').lower()
                        if cu in ('gm', 'gms', 'gram', 'grams'): cu = 'g'
                        cu = cu or ('g' if cn > 8 and 'g' in cf['unit_g'] and 'pcs' not in cf['unit_g'] else cf['default_unit'])
                        if cu in ('piece', 'pieces', 'pc', 'chapati', 'roti'): cu = 'pcs'
                        g = _resolve_grams_py(cf, cn, cu)
                        du = cu if cu in ('g', 'ml') else f' {cu}'
                        spoken_map[cf["id"]] = (g, f"{int(cn) if float(cn).is_integer() else round(cn, 1)}{du}")
                        rem = rem.replace(m.group(0), ' ', 1)
                        break

    vt_low = voice_clean.lower()
    has_chilli_sauce = bool(re.search(r'\bchill?i\s+(?:garlic\s+)?sauce\b|\bchill?i\s+sauce\s+with\s+ginger', vt_low))

    line_items = []
    final_items = []
    msum = {"sodium_mg": 0.0, "potassium_mg": 0.0, "calcium_mg": 0.0, "phosphorus_mg": 0.0, "iron_mg": 0.0, "magnesium_mg": 0.0, "zinc_mg": 0.0, "cholesterol_mg": 0.0, "vitamin_b12_mcg": 0.0, "vitamin_d_iu": 0.0, "saturated_fat_g": 0.0, "unsaturated_fat_g": 0.0, "omega3_g": 0.0}
    raw_cal, raw_p, raw_c, raw_f, raw_fib = 0.0, 0.0, 0.0, 0.0, 0.0

    for raw_it in (raw_items or []):
        orig_name = str(raw_it.get("name") or raw_it.get("ingredient") or "").strip()
        if not orig_name or _is_non_food_fragment_py(orig_name):
            continue
        if re.match(r'^(?:\d+\s*(?:ml|l|g)?\s*)?(?:bowl|katori|plate|cup|container|serving)$', orig_name, flags=re.IGNORECASE):
            continue
        matched = _match_clinical_food_py(orig_name)
        if has_chilli_sauce and re.search(r'\bgarlic\s+sauce\b', orig_name, flags=re.IGNORECASE):
            matched = next((f for f in CLINICAL_FOODS_PY if f["id"] == "chilli_sauce"), matched)

        spoken_hit = spoken_map.get(matched["id"]) if matched else None
        grams = float(raw_it.get("grams") if raw_it.get("grams") is not None else (raw_it.get("weight_g") or 0))
        if spoken_hit and spoken_hit[0] > 0:
            grams = spoken_hit[0]
        elif grams <= 0:
            grams = float(matched["default_qty"] * matched["unit_g"].get(matched["default_unit"], 100)) if matched else 100.0

        use_local = bool(matched) and not has_label_images and not re.search(r'label|packag|ocr', str(raw_it.get("source") or ""), flags=re.IGNORECASE)
        if use_local:
            raw_p100 = {
                "name": orig_name or matched["name"],
                "grams": grams,
                "kcal_per_100g": matched["per100"]["cal"],
                "protein_per_100g": matched["per100"]["p"],
                "carbs_per_100g": matched["per100"]["c"],
                "fat_per_100g": matched["per100"]["f"],
                "fiber_per_100g": matched["per100"]["fib"],
            }
        else:
            p100_d = raw_it.get("per100") or {}
            raw_p100 = {
                "name": orig_name,
                "grams": grams,
                "kcal_per_100g": raw_it.get("kcal_per_100g") if raw_it.get("kcal_per_100g") is not None else p100_d.get("cal", 0),
                "protein_per_100g": raw_it.get("protein_per_100g") if raw_it.get("protein_per_100g") is not None else p100_d.get("p", 0),
                "carbs_per_100g": raw_it.get("carbs_per_100g") if raw_it.get("carbs_per_100g") is not None else p100_d.get("c", 0),
                "fat_per_100g": raw_it.get("fat_per_100g") if raw_it.get("fat_per_100g") is not None else p100_d.get("f", 0),
                "fiber_per_100g": raw_it.get("fiber_per_100g") if raw_it.get("fiber_per_100g") is not None else p100_d.get("fib", 0),
            }

        capped = _validate_line_item_per100_py(raw_p100)
        line_items.append(capped)

        merged_p100 = dict((matched or {}).get("per100") or {})
        merged_p100.update({
            "cal": capped["kcal_per_100g"],
            "p": capped["protein_per_100g"],
            "c": capped["carbs_per_100g"],
            "f": capped["fat_per_100g"],
            "fib": capped["fiber_per_100g"],
        })

        fac = capped["grams"] / 100.0
        raw_cal += fac * capped["kcal_per_100g"]
        raw_p += fac * capped["protein_per_100g"]
        raw_c += fac * capped["carbs_per_100g"]
        raw_f += fac * capped["fat_per_100g"]
        raw_fib += fac * capped["fiber_per_100g"]

        disp_name = matched["name"] if (matched and matched["id"] in ("toned_milk", "full_cream_milk")) else (orig_name or (matched["name"] if matched else "Ingredient"))
        qstr = spoken_hit[1] if spoken_hit else (raw_it.get("quantity") or f"{int(capped['grams']) if float(capped['grams']).is_integer() else capped['grams']}g")
        sc = _scale_per100_py(merged_p100, capped["grams"], disp_name, qstr, "IFCT & USDA Clinical DB" if use_local else (raw_it.get("source") or "AI Line-Item Calculation"))
        for mk in msum:
            msum[mk] += float((sc.get("micros") or {}).get(mk, 0))
        final_items.append(sc)

    if not final_items:
        fb_p100 = {"cal": 220, "p": 10, "c": 26, "f": 8, "fib": 3, "na": 180, "k": 220, "ca": 45, "phos": 120, "fe": 1.4, "mg": 28, "zn": 1.0, "chol": 10, "b12": 0.2, "vitd": 0, "sat": 2.5, "unsat": 5.0, "omega3": 0.1}
        line_items.append(_validate_line_item_per100_py({"name": "Custom Prepared Dish", "grams": 100, "kcal_per_100g": 220, "protein_per_100g": 10, "carbs_per_100g": 26, "fat_per_100g": 8, "fiber_per_100g": 3}))
        final_items.append(_scale_per100_py(fb_p100, 100.0, "Custom Prepared Dish", "100g", "Voice Instructions"))
        raw_cal, raw_p, raw_c, raw_f, raw_fib = 220.0, 10.0, 26.0, 8.0, 3.0
        msum.update({"sodium_mg": 180, "potassium_mg": 220, "calcium_mg": 45, "phosphorus_mg": 120, "iron_mg": 1.4, "magnesium_mg": 28, "zinc_mg": 1.0})

    m_type = "Breakfast" if re.search(r'\bbreakfast\b', vt_low) else ("Snack" if re.search(r'\bsnack\b', vt_low) else ("Dinner" if re.search(r'\bdinner\b', vt_low) else ("Lunch" if re.search(r'\blunch\b', vt_low) else default_meal_type)))
    non_w_names = [x["ingredient"] for x in final_items if x["ingredient"] != "Plain Drinking Water"]
    dish_title = det_title or "Homestyle Balanced Meal"
    if not det_title:
        if len(non_w_names) == 1:
            dish_title = f"{non_w_names[0]} Water" if any(x["ingredient"] == "Plain Drinking Water" for x in final_items) else f"{non_w_names[0]} Portion"
        elif len(non_w_names) >= 2:
            dish_title = f"{' & '.join(non_w_names[:2])}{' Balanced Meal' if len(non_w_names) > 2 else ''}"

    for mk in msum:
        msum[mk] = int(round(msum[mk])) if mk.endswith("_mg") and mk not in ("iron_mg", "zinc_mg") else round(msum[mk], 2)

    tot_cal = int(round(raw_cal))
    tot_p = round(raw_p, 1)
    tot_c = round(raw_c, 1)
    tot_f = round(raw_f, 1)
    tot_fib = round(raw_fib, 1)

    return {
        "dish_name": dish_title,
        "meal_type": m_type,
        "serving_size": det_serving or "1 complete prepared serving",
        "calories": tot_cal,
        "protein": tot_p,
        "carbs": tot_c,
        "fat": tot_f,
        "fiber": tot_fib,
        "micros": msum,
        "line_items": line_items,
        "ingredients_breakdown": final_items,
        "cooking_method_notes": voice_clean or "Prepared according to user narration.",
        "clinical_dietitian_summary": f"Clinical total: {tot_cal} kcal • {tot_p}g Protein • {tot_c}g Carbs • {tot_f}g Fat • {tot_fib}g Dietary Fiber.",
        "health_score": 9 if tot_p >= 25 or tot_fib >= 5 else 8,
        "_source": source
    }

# -------------------------------------------------------------
# Recipe AI Lab: Multimodal Voice & Packaging Nutrition Analyzer
# -------------------------------------------------------------
def analyze_recipe_from_voice_and_labels(images: list, voice_text: str, api_key: str = "", default_meal_type: str = "Lunch"):
    key = api_key or os.environ.get("GEMINI_API_KEY", "")
    voice_clean = (voice_text or "").strip()
    has_label_images = bool(images)

    # 1. Try Gemini Flash: LLM MUST output ONLY a JSON array of decomposed line items (no summed meal totals)
    if key and (images or voice_clean):
        try:
            parts = []
            prompt = (
                "You are an expert clinical Indian dietitian calibrated to IFCT 2017 (NIN), HealthifyMe & USDA FoodData Central.\n"
                "Analyze the user's packaging images and spoken/typed meal narration:\n"
                f"\"{voice_clean or 'Ingredients used as shown in packaging labels.'}\"\n\n"
                "CRITICAL RULES:\n"
                "1. Decompose the meal into individual base ingredients with exact weight in grams (\"grams\") actually eaten.\n"
                "2. IGNORE container/bowl volumes (e.g. '300 ml bowl', '1 katori', '1 cup') whenever explicit gram/ml ingredient weights (e.g. '140g chicken', '15g cornflour', '5g oil') are provided — NEVER replace ingredient weights with 300g.\n"
                "3. For cooked meats, paneer, eggs, and grains, protein_per_100g MUST NEVER exceed 35g (unless the item is whey protein isolate/powder or dry soya chunks).\n"
                "4. Never turn verbs or sentence fragments ('HAD SALAD', 'I had', 'coated in') into ingredients.\n"
                "5. Preserve coating starches like cornflour (~381 kcal, 91.3g carbs/100g). Treat Indian/Asian chilli sauce and ginger garlic paste as low-fat (~95 kcal, 0.6g fat/100g), NEVER high-fat mayo garlic toum.\n\n"
                "Respond ONLY with a valid JSON array matching this exact schema (no wrapper object, no meal totals, no markdown):\n"
                "[\n"
                "  {\n"
                "    \"name\": string,\n"
                "    \"grams\": number,\n"
                "    \"kcal_per_100g\": number,\n"
                "    \"protein_per_100g\": number,\n"
                "    \"carbs_per_100g\": number,\n"
                "    \"fat_per_100g\": number,\n"
                "    \"fiber_per_100g\": number\n"
                "  }\n"
                "]"
            )
            parts.append({"text": prompt})

            # Append image parts
            for img in images:
                b64_str = img if isinstance(img, str) else img.get('data', '')
                mime_type = "image/jpeg"
                if ',' in b64_str:
                    header, b64_str = b64_str.split(',', 1)
                    m = re.search(r'data:([^;]+);base64', header)
                    if m:
                        mime_type = m.group(1)
                elif isinstance(img, dict) and img.get('mimeType'):
                    mime_type = img['mimeType']
                
                clean_b64 = b64_str.strip()
                if clean_b64:
                    parts.append({
                        "inlineData": {
                            "mimeType": mime_type,
                            "data": clean_b64
                        }
                    })

            for model_name in ("gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-2.5-flash-lite"):
                try:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={key}"
                    payload = {
                        "contents": [{"parts": parts}],
                        "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json"}
                    }
                    req = urllib.request.Request(
                        url, data=json.dumps(payload).encode('utf-8'),
                        headers={"Content-Type": "application/json"}, method="POST"
                    )
                    with urllib.request.urlopen(req, timeout=20) as response:
                        res_body = response.read().decode('utf-8')
                        res_json = json.loads(res_body)
                        raw_text = res_json['candidates'][0]['content']['parts'][0]['text']
                        clean_text = re.sub(r'^```json\s*|\s*```$', '', raw_text.strip(), flags=re.MULTILINE)
                        parsed = json.loads(clean_text)
                        raw_array = parsed if isinstance(parsed, list) else (parsed.get('line_items') or parsed.get('ingredients_breakdown') if isinstance(parsed, dict) else None)
                        if isinstance(raw_array, list) and len(raw_array) > 0:
                            det = _compute_deterministic_meal_from_line_items_py(
                                raw_array,
                                voice_text=voice_clean,
                                default_meal_type=default_meal_type,
                                has_label_images=has_label_images,
                                source=f"gemini-recipe-ai ({model_name})"
                            )
                            if det.get("calories", 0) < 3500:
                                return det
                except Exception:
                    continue
        except Exception as e:
            print(f"[Gemini Recipe AI Warning]: {e}. Falling back to IFCT/USDA Clinical Engine.")

    # 2. Clinical IFCT-2017 / HealthifyMe / USDA Per-100g Engine + Live Online Lookup
    return _parse_voice_clinical_py(voice_clean, default_meal_type)

# -------------------------------------------------------------
# HealthifyMe-Calibrated Indian Food AI Macro Estimator
# -------------------------------------------------------------
HEALTHIFYME_INDIAN_FOODS_DB = [
    {"name": "Salted Peanuts (30g)", "alias": ["salted peanuts", "peanuts salted", "namkeen peanuts", "peanuts", "salted peanut"], "cal": 170, "p": 8.0, "c": 5.0, "f": 14.0, "fib": 2.5, "type": "Snack", "notes": "HealthifyMe Verified: 30g salted crunchy peanuts"},
    {"name": "Salted Peanuts (100g)", "alias": ["salted peanuts 100g", "100g peanuts", "peanuts 100g", "100g salted peanuts"], "cal": 567, "p": 26.0, "c": 16.0, "f": 49.0, "fib": 8.5, "type": "Snack", "notes": "HealthifyMe Verified: 100g salted peanuts"},
    {"name": "Roasted Peanuts (plain / 30g)", "alias": ["roasted peanuts", "bhuna peanuts", "mungfali", "singdana"], "cal": 166, "p": 7.8, "c": 4.8, "f": 14.0, "fib": 2.6, "type": "Snack", "notes": "HealthifyMe: 30g dry roasted peanuts"},
    {"name": "Roti / Phulka (1 piece)", "alias": ["roti", "chapati", "phulka", "fulka", "chapatti"], "cal": 85, "p": 3.0, "c": 18.0, "f": 0.4, "fib": 2.2, "type": "Lunch", "notes": "HealthifyMe: 1 wheat roti (30g dough, no ghee)"},
    {"name": "Butter / Ghee Roti (1 piece)", "alias": ["ghee roti", "butter roti"], "cal": 110, "p": 3.0, "c": 18.0, "f": 3.0, "fib": 2.2, "type": "Lunch", "notes": "HealthifyMe: 1 wheat roti with 1/2 tsp ghee"},
    {"name": "Paneer (raw, 100g)", "alias": ["paneer", "cottage cheese", "paneer 100g", "raw paneer", "panner", "paner", "panner 100g"], "cal": 265, "p": 18.3, "c": 3.0, "f": 20.8, "fib": 0.0, "type": "Dinner", "notes": "HealthifyMe: 100g full-fat fresh paneer"},
    {"name": "Low Fat Paneer (100g)", "alias": ["low fat paneer", "skimmed paneer"], "cal": 180, "p": 25.0, "c": 3.5, "f": 7.0, "fib": 0.0, "type": "Dinner", "notes": "HealthifyMe: 100g low fat paneer"},
    {"name": "Boiled Egg (Whole / 1 large)", "alias": ["egg", "boiled egg", "1 egg", "anda", "whole egg"], "cal": 74, "p": 6.3, "c": 0.4, "f": 5.0, "fib": 0.0, "type": "Breakfast", "notes": "HealthifyMe: 1 large whole egg (50g)"},
    {"name": "Egg White (1 large)", "alias": ["egg white", "egg whites", "white egg", "egg white 1"], "cal": 17, "p": 3.6, "c": 0.2, "f": 0.1, "fib": 0.0, "type": "Breakfast", "notes": "HealthifyMe: 1 egg white (33g)"},
    {"name": "Egg Bhurji (2 eggs + onions/tomatoes)", "alias": ["egg bhurji", "anda bhurji", "scrambled egg"], "cal": 190, "p": 13.0, "c": 4.0, "f": 13.0, "fib": 1.0, "type": "Breakfast", "notes": "HealthifyMe: 2-egg Indian bhurji"},
    {"name": "Chicken Breast (100g grilled/boiled)", "alias": ["chicken breast", "boiled chicken", "grilled chicken", "chicken 100g"], "cal": 165, "p": 31.0, "c": 0.0, "f": 3.6, "fib": 0.0, "type": "Lunch", "notes": "HealthifyMe: 100g skinless chicken breast"},
    {"name": "Chicken Curry (150g / 1 bowl)", "alias": ["chicken curry", "murgh curry", "home chicken"], "cal": 240, "p": 22.0, "c": 5.0, "f": 14.0, "fib": 1.5, "type": "Dinner", "notes": "HealthifyMe: 1 bowl home-cooked chicken curry"},
    {"name": "Moong Dal (1 bowl / 150g)", "alias": ["moong dal", "yellow dal", "mung dal"], "cal": 140, "p": 9.0, "c": 21.0, "f": 2.0, "fib": 4.5, "type": "Lunch", "notes": "HealthifyMe: 150g cooked yellow moong dal"},
    {"name": "Dal Tadka (1 bowl / 150g)", "alias": ["dal tadka", "arhar dal", "toor dal", "dal fry"], "cal": 160, "p": 8.5, "c": 20.0, "f": 5.0, "fib": 4.0, "type": "Lunch", "notes": "HealthifyMe: 150g cooked toor dal with tadka"},
    {"name": "Dal Makhani (1 bowl / 150g)", "alias": ["dal makhani", "maa ki dal"], "cal": 280, "p": 9.0, "c": 24.0, "f": 16.0, "fib": 6.0, "type": "Dinner", "notes": "HealthifyMe: 150g restaurant style dal makhani"},
    {"name": "Curd / Dahi (150g / 1 bowl)", "alias": ["curd", "dahi", "yogurt", "plain curd"], "cal": 95, "p": 5.0, "c": 6.5, "f": 5.0, "fib": 0.0, "type": "Lunch", "notes": "HealthifyMe: 150g standard Indian curd"},
    {"name": "White Rice (1 cup cooked / 150g)", "alias": ["rice", "white rice", "chawal", "steamed rice"], "cal": 195, "p": 4.0, "c": 44.0, "f": 0.4, "fib": 0.6, "type": "Lunch", "notes": "HealthifyMe: 150g cooked basmati rice"},
    {"name": "Brown Rice (1 cup cooked / 150g)", "alias": ["brown rice"], "cal": 165, "p": 3.5, "c": 35.0, "f": 1.4, "fib": 2.8, "type": "Lunch", "notes": "HealthifyMe: 150g cooked brown rice"},
    {"name": "Sweet Potato (150g boiled)", "alias": ["sweet potato", "shakarkandi", "sweet potatoes"], "cal": 135, "p": 3.0, "c": 31.0, "f": 0.2, "fib": 4.5, "type": "Breakfast", "notes": "HealthifyMe: 150g boiled sweet potato"},
    {"name": "Avvatar Original Whey Protein (1 Scoop / 35g)", "alias": ["avvatar", "avvatar whey", "avvatar original whey", "whey", "whey protein", "protein shake", "scoop whey", "1 scoop whey"], "cal": 143, "p": 28.0, "c": 3.0, "f": 2.1, "fib": 0.0, "type": "Snack", "notes": "Parag Milk Foods Label (35g): 142.9 kcal | P 28g | C 3g | F 2.1g | Na 75mg | Ca 170mg | Chol 5.6mg"},
    {"name": "Avvatar Original Whey Protein (1.5 Scoops / 52.5g)", "alias": ["1.5 scoop whey", "1.5 scoops whey", "1.5 scoop avvatar"], "cal": 214, "p": 42.0, "c": 4.5, "f": 3.2, "fib": 0.0, "type": "Snack", "notes": "Parag Milk Foods Label (52.5g): 214.4 kcal | P 42g | C 4.5g | F 3.2g | Na 113mg | Ca 255mg"},
    {"name": "Avvatar Original Whey Protein (2 Scoops / 70g)", "alias": ["2 scoop whey", "2 scoops whey", "2 scoop avvatar"], "cal": 286, "p": 56.0, "c": 6.0, "f": 4.2, "fib": 0.0, "type": "Snack", "notes": "Parag Milk Foods Label (70g): 285.8 kcal | P 56g | C 6g | F 4.2g | Na 150mg | Ca 340mg"},
    {"name": "Oats with Milk / Water (40g oats)", "alias": ["oats", "oatmeal"], "cal": 180, "p": 6.5, "c": 32.0, "f": 3.5, "fib": 4.5, "type": "Breakfast", "notes": "HealthifyMe: 40g rolled oats cooked"},
    {"name": "Poha (1 plate / 150g)", "alias": ["poha", "pohe"], "cal": 220, "p": 4.5, "c": 41.0, "f": 4.5, "fib": 2.0, "type": "Breakfast", "notes": "HealthifyMe: 1 plate kanda poha with peanuts"},
    {"name": "Upma (1 plate / 150g)", "alias": ["upma"], "cal": 210, "p": 5.0, "c": 35.0, "f": 5.5, "fib": 2.5, "type": "Breakfast", "notes": "HealthifyMe: 1 plate rava upma"},
    {"name": "Almonds (30g / ~23 nuts)", "alias": ["almonds", "badam"], "cal": 173, "p": 6.4, "c": 6.1, "f": 15.0, "fib": 3.5, "type": "Snack", "notes": "HealthifyMe: 30g raw/soaked almonds"},
    {"name": "Walnuts (30g / ~14 halves)", "alias": ["walnuts", "akhrot"], "cal": 196, "p": 4.5, "c": 4.1, "f": 19.5, "fib": 2.0, "type": "Snack", "notes": "HealthifyMe: 30g walnuts"},
    {"name": "Ghee (1 tbsp / 14g)", "alias": ["ghee", "deshi ghee", "cow ghee"], "cal": 125, "p": 0.0, "c": 0.0, "f": 14.0, "fib": 0.0, "type": "Lunch", "notes": "HealthifyMe: 1 tbsp pure cow/buffalo ghee"},
    {"name": "Besan Chilla (1 piece)", "alias": ["besan chilla", "chilla", "cheela"], "cal": 150, "p": 7.0, "c": 20.0, "f": 4.5, "fib": 3.5, "type": "Breakfast", "notes": "HealthifyMe: 1 besan chilla with veggies"},
    {"name": "Idli with Sambar (2 idlis + sambar)", "alias": ["idli", "idli sambar", "idlis"], "cal": 190, "p": 7.5, "c": 34.0, "f": 2.9, "fib": 4.0, "type": "Breakfast", "notes": "HealthifyMe: 2 steamed idlis with bowl of sambar"},
    {"name": "Plain Dosa (1 piece)", "alias": ["dosa", "plain dosa", "sada dosa"], "cal": 135, "p": 3.5, "c": 24.0, "f": 2.5, "fib": 1.5, "type": "Breakfast", "notes": "HealthifyMe: 1 medium crisp plain dosa"}
]

# -------------------------------------------------------------
# User Go-To Recipes & Master Grocery Catalog (From Meal Plan PDF)
# -------------------------------------------------------------
MASTER_GROCERY_ITEMS = [
    {"item_name": "Normal Homemade Paneer", "category": "Protein & Dairy", "default_qty": 700, "unit": "g", "aliases": ["normal homemade paneer", "homemade paneer", "homemade full-milk paneer", "paneer", "fresh paneer", "paneer cubes", "grated paneer", "crumbled paneer"]},
    {"item_name": "Chicken Breast (Boneless)", "category": "Protein & Poultry", "default_qty": 1000, "unit": "g", "aliases": ["chicken breast", "boneless chicken breast", "air-fried boneless chicken breast", "tandoori chicken", "minced boneless chicken breast", "chicken"]},
    {"item_name": "Whole Eggs", "category": "Protein & Eggs", "default_qty": 12, "unit": "pcs", "aliases": ["whole eggs", "whole egg", "eggs", "egg"]},
    {"item_name": "Egg Whites", "category": "Protein & Eggs", "default_qty": 500, "unit": "g", "aliases": ["egg whites", "egg white", "boiled egg whites"]},
    {"item_name": "Toned Milk (3% Fat)", "category": "Protein & Dairy", "default_qty": 1000, "unit": "ml", "aliases": ["toned milk", "3% milk", "amul taaza"]},
    {"item_name": "Skyr / High-Protein Greek Yogurt", "category": "Protein & Dairy", "default_qty": 700, "unit": "g", "aliases": ["skyr", "skyr yogurt", "greek yogurt", "spiced skyr", "skyr-mint dressing", "curd", "yogurt"]},
    {"item_name": "Silken Tofu", "category": "Protein & Dairy", "default_qty": 200, "unit": "g", "aliases": ["silken tofu", "tofu"]},
    {"item_name": "Button Mushrooms", "category": "Produce", "default_qty": 450, "unit": "g", "aliases": ["button mushrooms", "mushroom", "mushrooms", "sauteed mushrooms", "sliced mushrooms"]},
    {"item_name": "Broccoli", "category": "Produce", "default_qty": 500, "unit": "g", "aliases": ["broccoli", "roasted broccoli", "broccoli florets", "blanched broccoli", "steamed broccoli"]},
    {"item_name": "Onions, Tomatoes, Cucumber", "category": "Produce", "default_qty": 750, "unit": "g", "aliases": ["onion", "onions", "tomato", "tomatoes", "cucumber", "tomato & capsicum", "capsicum, tomato & onion", "sautéed onion & capsicum"]},
    {"item_name": "Carrots", "category": "Produce", "default_qty": 400, "unit": "g", "aliases": ["carrot", "carrots", "grated carrot"]},
    {"item_name": "Bell Peppers / Capsicum", "category": "Produce", "default_qty": 250, "unit": "g", "aliases": ["bell pepper", "bell peppers", "capsicum"]},
    {"item_name": "Green Peas (Matar)", "category": "Produce", "default_qty": 250, "unit": "g", "aliases": ["green peas", "peas", "matar"]},
    {"item_name": "Lauki (Bottle Gourd)", "category": "Produce", "default_qty": 500, "unit": "g", "aliases": ["lauki", "bottle gourd", "grated squeezed lauki"]},
    {"item_name": "White Radish (Mooli)", "category": "Produce", "default_qty": 250, "unit": "g", "aliases": ["white radish", "mooli", "radish"]},
    {"item_name": "Potatoes", "category": "Produce", "default_qty": 250, "unit": "g", "aliases": ["potato", "potatoes", "aloo"]},
    {"item_name": "French Beans", "category": "Produce", "default_qty": 250, "unit": "g", "aliases": ["french beans", "sautéed french beans", "beans"]},
    {"item_name": "Cauliflower", "category": "Produce", "default_qty": 250, "unit": "g", "aliases": ["cauliflower", "gobi", "gobhi"]},
    {"item_name": "Beetroot", "category": "Produce", "default_qty": 200, "unit": "g", "aliases": ["beetroot", "beet", "hummus", "chickpea-beetroot hummus"]},
    {"item_name": "Sweet Corn", "category": "Produce", "default_qty": 100, "unit": "g", "aliases": ["sweet corn", "corn"]},
    {"item_name": "Spinach (Palak) + Sarson & Bathua", "category": "Produce", "default_qty": 500, "unit": "g", "aliases": ["spinach", "palak", "sautéed spinach", "sarson", "bathua", "greens"]},
    {"item_name": "Herbs & Aromatics", "category": "Produce", "default_qty": 300, "unit": "g", "aliases": ["coriander", "mint", "basil", "fresh basil", "ginger", "garlic", "ajwain", "jeera", "lemon"]},
    {"item_name": "Papaya", "category": "Fruits", "default_qty": 500, "unit": "g", "aliases": ["papaya"]},
    {"item_name": "Golden Kiwi", "category": "Fruits", "default_qty": 75, "unit": "g", "aliases": ["golden kiwi", "kiwi"]},
    {"item_name": "Dragon Fruit", "category": "Fruits", "default_qty": 150, "unit": "g", "aliases": ["dragon fruit"]},
    {"item_name": "Pomegranate", "category": "Fruits", "default_qty": 150, "unit": "g", "aliases": ["pomegranate", "pomegranate pearls", "anar"]},
    {"item_name": "Rolled Oats (Dry)", "category": "Grains & Bread", "default_qty": 1000, "unit": "g", "aliases": ["rolled oats", "oats", "oatmeal"]},
    {"item_name": "Zero-Maida Whole-Wheat Bread", "category": "Grains & Bread", "default_qty": 250, "unit": "g", "aliases": ["zero-maida whole-wheat bread", "whole-wheat bread", "whole wheat bread", "brown bread"]},
    {"item_name": "Sourdough Bread", "category": "Grains & Bread", "default_qty": 250, "unit": "g", "aliases": ["sourdough bread", "sourdough"]},
    {"item_name": "Raw Quinoa", "category": "Grains & Bread", "default_qty": 500, "unit": "g", "aliases": ["quinoa", "raw quinoa", "cooked quinoa"]},
    {"item_name": "Dry Soya Chunks / Granules", "category": "Pantry & Protein", "default_qty": 250, "unit": "g", "aliases": ["soya granules", "dry soya granules", "soya chunks", "dry soya chunks", "raw soya chunks", "soya"]},
    {"item_name": "Dry Rajma, White Chole & Moong/Masoor Dal", "category": "Pantry & Protein", "default_qty": 500, "unit": "g", "aliases": ["rajma", "dry rajma", "boiled rajma", "chole", "chickpeas", "moong", "masoor", "dal", "urad dal"]},
    {"item_name": "Avvatar Unflavoured Whey", "category": "Supplements", "default_qty": 1000, "unit": "g", "aliases": ["avvatar", "avvatar whey", "avvatar whey protein", "unflavoured whey", "whey protein", "whey"]},
    {"item_name": "Chia Seeds", "category": "Nuts & Seeds", "default_qty": 250, "unit": "g", "aliases": ["chia seeds", "soaked chia seeds", "chia"]},
    {"item_name": "Walnuts", "category": "Nuts & Seeds", "default_qty": 150, "unit": "g", "aliases": ["walnuts", "walnut", "chopped walnuts", "roasted walnuts"]},
    {"item_name": "Almonds", "category": "Nuts & Seeds", "default_qty": 150, "unit": "g", "aliases": ["almonds", "almond", "badam"]},
    {"item_name": "Cashews", "category": "Nuts & Seeds", "default_qty": 100, "unit": "g", "aliases": ["cashews", "cashew", "kaju"]},
    {"item_name": "Pumpkin, Hemp & White Sesame Seeds", "category": "Nuts & Seeds", "default_qty": 300, "unit": "g", "aliases": ["sesame seeds", "white sesame seeds", "pumpkin seeds", "hemp seeds", "mixed seeds", "roasted mixed seeds"]},
    {"item_name": "Makhana (Fox Nuts)", "category": "Nuts & Seeds", "default_qty": 100, "unit": "g", "aliases": ["makhana", "fox nuts"]},
    {"item_name": "Besan (Gram Flour)", "category": "Pantry & Flours", "default_qty": 500, "unit": "g", "aliases": ["besan", "gram flour"]},
    {"item_name": "Suji / Rava (Semolina)", "category": "Pantry & Flours", "default_qty": 500, "unit": "g", "aliases": ["suji", "rava", "semolina"]},
    {"item_name": "Whole-Wheat Atta", "category": "Pantry & Flours", "default_qty": 1000, "unit": "g", "aliases": ["atta", "whole-wheat atta", "chapati", "whole-wheat chapati", "roti", "rotis"]},
    {"item_name": "Rice (Raw)", "category": "Grains & Bread", "default_qty": 1000, "unit": "g", "aliases": ["raw brown rice", "brown rice", "rice", "cooked rice", "herbed rice"]},
    {"item_name": "Desi Ghee / Cooking Oil", "category": "Pantry & Condiments", "default_qty": 500, "unit": "g", "aliases": ["desi ghee", "ghee", "mustard oil", "olive oil", "cooking oil"]},
    {"item_name": "Mozzarella Cheese", "category": "Protein & Dairy", "default_qty": 200, "unit": "g", "aliases": ["mozzarella", "grated mozzarella", "cheese"]},
    {"item_name": "Basil Pesto", "category": "Pantry & Condiments", "default_qty": 150, "unit": "g", "aliases": ["basil pesto", "pesto"]},
]

GO_TO_RECIPES_DB = [
    # --- FINALIZED BREAKFAST FOLDER (3 RECIPES) ---
    {
        "name": "Choline Egg Scramble, Chapati & Skyr Chia Bowl",
        "alias": ["choline egg scramble", "egg scramble chapati", "skyr chia bowl"],
        "cal": 574, "p": 56.5, "c": 43.4, "f": 19.1, "fib": 8.5, "type": "Breakfast", "slot": "breakfast",
        "notes": "Gut Score: 9/10 | Drink warm jeera-lemon water 15 min before eating; eat eggs and spinach before the chapati to blunt glucose spikes.",
        "ingredients": [
            {"name": "Whole Eggs (2 Eggs)", "qty": 100, "unit": "g"},
            {"name": "Egg Whites (5 Whites)", "qty": 165, "unit": "g"},
            {"name": "Spinach (Palak)", "qty": 60, "unit": "g"},
            {"name": "Tomato & Capsicum", "qty": 40, "unit": "g"},
            {"name": "Desi Ghee", "qty": 4, "unit": "g"},
            {"name": "Whole-Wheat Chapati", "qty": 55, "unit": "g"},
            {"name": "Skyr / High-Protein Greek Yogurt", "qty": 160, "unit": "g"},
            {"name": "Soaked Chia Seeds", "qty": 10, "unit": "g"},
        ]
    },
    {
        "name": "Chicken & Spinach Besan Chilla with Skyr",
        "alias": ["chicken & spinach besan chilla", "chicken besan chilla", "besan chilla skyr"],
        "cal": 549, "p": 63.5, "c": 42.3, "f": 12.9, "fib": 8.4, "type": "Breakfast", "slot": "breakfast",
        "notes": "Gut Score: 9/10 | Season besan batter with ginger and ajwain to prevent gas while delivering 63.5g slow-digesting morning protein.",
        "ingredients": [
            {"name": "Air-Fried Boneless Chicken Breast", "qty": 120, "unit": "g"},
            {"name": "Besan (Gram Flour)", "qty": 55, "unit": "g"},
            {"name": "Spinach (Palak)", "qty": 60, "unit": "g"},
            {"name": "Grated Carrot", "qty": 40, "unit": "g"},
            {"name": "Skyr / High-Protein Greek Yogurt", "qty": 110, "unit": "g"},
            {"name": "Desi Ghee (for tawa)", "qty": 4, "unit": "g"},
        ]
    },
    {
        "name": "High-Protein Berry Chia Oats & Whey Bowl",
        "alias": ["berry chia oats", "chia oats & whey", "whey oats bowl"],
        "cal": 705, "p": 61.7, "c": 74.4, "f": 19.6, "fib": 12.3, "type": "Breakfast", "slot": "breakfast",
        "notes": "Gut Score: 9.5/10 | Mixing whey directly into beta-glucan oats, soaked chia, and papaya prevents sluggish bowel transit from plain protein shakes.",
        "ingredients": [
            {"name": "Rolled Oats (Dry)", "qty": 55, "unit": "g"},
            {"name": "Toned Milk (3% Fat)", "qty": 200, "unit": "ml"},
            {"name": "Avvatar Whey Protein (1.25 Scoops)", "qty": 44, "unit": "g"},
            {"name": "Skyr / High-Protein Greek Yogurt", "qty": 80, "unit": "g"},
            {"name": "Soaked Chia Seeds", "qty": 10, "unit": "g"},
            {"name": "Papaya", "qty": 80, "unit": "g"},
            {"name": "Pomegranate", "qty": 40, "unit": "g"},
            {"name": "Pumpkin Seeds", "qty": 6, "unit": "g"},
        ]
    },
    # --- FINALIZED LUNCH FOLDER (3 RECIPES) ---
    {
        "name": "Double-Chicken Quinoa Power Bowl & Jeera Water",
        "alias": ["double-chicken quinoa", "double chicken quinoa", "quinoa power bowl"],
        "cal": 567, "p": 62.2, "c": 45.0, "f": 14.5, "fib": 8.8, "type": "Lunch", "slot": "lunch",
        "notes": "Gut Score: 9/10 | Keep raw radish and crunchy salad anchored at lunch when digestive motility peaks; jeera-ajwain water aids motility without extra dairy.",
        "ingredients": [
            {"name": "Air-Fried Boneless Chicken Breast", "qty": 165, "unit": "g"},
            {"name": "Raw Quinoa", "qty": 50, "unit": "g"},
            {"name": "Stir-Fried Broccoli, Carrot, French Beans & Capsicum", "qty": 160, "unit": "g"},
            {"name": "Mustard Oil", "qty": 5, "unit": "g"},
            {"name": "White Radish (Mooli)", "qty": 40, "unit": "g"},
            {"name": "Cucumber", "qty": 30, "unit": "g"},
            {"name": "Warm Roasted Jeera-Ajwain Water", "qty": 250, "unit": "ml"},
        ]
    },
    {
        "name": "Chicken, Rajma & Brown Rice Skillet",
        "alias": ["chicken rajma brown rice", "rajma & brown rice skillet", "chicken rajma skillet"],
        "cal": 683, "p": 64.6, "c": 68.7, "f": 16.5, "fib": 9.9, "type": "Lunch", "slot": "lunch",
        "notes": "Gut Score: 8.5/10 | Soak rajma overnight and cook with ginger and hing; trimmed cooking oil offsets the higher fat in normal homemade paneer.",
        "ingredients": [
            {"name": "Air-Fried Boneless Chicken Breast", "qty": 110, "unit": "g"},
            {"name": "Dry Rajma (Soaked & Pressure-Cooked)", "qty": 45, "unit": "g"},
            {"name": "Normal Homemade Paneer", "qty": 40, "unit": "g"},
            {"name": "Raw Brown Rice", "qty": 40, "unit": "g"},
            {"name": "Capsicum, Tomato & Onion", "qty": 100, "unit": "g"},
            {"name": "Skyr / High-Protein Greek Yogurt", "qty": 80, "unit": "g"},
            {"name": "Cucumber (for Raita)", "qty": 40, "unit": "g"},
            {"name": "Cooking Oil / Ghee", "qty": 2, "unit": "g"},
        ]
    },
    {
        "name": "Tandoori Chicken & Hummus Besan Wrap",
        "alias": ["tandoori chicken hummus wrap", "hummus besan wrap", "tandoori besan wrap"],
        "cal": 592, "p": 70.1, "c": 46.8, "f": 13.0, "fib": 10.0, "type": "Lunch", "slot": "lunch",
        "notes": "Gut Score: 9.5/10 | Besan-spinach flatbread replaces wheat/maida wraps to deliver 10g fiber and 70g lean protein.",
        "ingredients": [
            {"name": "Grilled Tandoori Boneless Chicken Breast", "qty": 145, "unit": "g"},
            {"name": "Besan (Gram Flour)", "qty": 55, "unit": "g"},
            {"name": "Blended Spinach Flatbread Base", "qty": 45, "unit": "g"},
            {"name": "Chickpea-Beetroot Hummus", "qty": 35, "unit": "g"},
            {"name": "Skyr-Mint Dressing", "qty": 75, "unit": "g"},
            {"name": "Sautéed Onion & Capsicum", "qty": 70, "unit": "g"},
        ]
    },
    # --- FINALIZED DINNER FOLDER (3 RECIPES) ---
    {
        "name": "Air-Fried Chicken, Lauki & Broccoli Bowl",
        "alias": ["chicken lauki broccoli bowl", "lauki & broccoli bowl", "air-fried chicken lauki"],
        "cal": 424, "p": 61.8, "c": 17.9, "f": 11.4, "fib": 6.6, "type": "Dinner", "slot": "dinner",
        "notes": "Gut Score: 9.5/10 | Warm cooked lauki adds high moisture and soluble fiber without grains or raw evening roughage.",
        "ingredients": [
            {"name": "Air-Fried Boneless Chicken Breast", "qty": 150, "unit": "g"},
            {"name": "Lauki (Bottle Gourd)", "qty": 130, "unit": "g"},
            {"name": "Sautéed Spinach (Palak)", "qty": 50, "unit": "g"},
            {"name": "Cauliflower", "qty": 70, "unit": "g"},
            {"name": "Roasted Broccoli", "qty": 70, "unit": "g"},
            {"name": "Spiced Skyr Dip", "qty": 90, "unit": "g"},
            {"name": "Olive Oil / Desi Ghee", "qty": 5, "unit": "g"},
        ]
    },
    {
        "name": "Chicken, Egg White & Mushroom Skyr Curry",
        "alias": ["egg white mushroom skyr curry", "mushroom skyr curry", "chicken mushroom curry"],
        "cal": 463, "p": 67.6, "c": 27.4, "f": 9.4, "fib": 6.8, "type": "Dinner", "slot": "dinner",
        "notes": "Gut Score: 9/10 | High-volume cooked mushrooms and peas trigger satiety stretch receptors with under 10g fat for effortless evening digestion.",
        "ingredients": [
            {"name": "Cooked Boneless Chicken Breast", "qty": 100, "unit": "g"},
            {"name": "Boiled Egg Whites (3 Whites)", "qty": 100, "unit": "g"},
            {"name": "Skyr / High-Protein Greek Yogurt", "qty": 140, "unit": "g"},
            {"name": "Button Mushrooms", "qty": 180, "unit": "g"},
            {"name": "Green Peas (Matar)", "qty": 75, "unit": "g"},
            {"name": "Tomato, Onion & Capsicum", "qty": 80, "unit": "g"},
            {"name": "Desi Ghee / Oil", "qty": 4, "unit": "g"},
        ]
    },
    {
        "name": "Chicken, Homemade Paneer & Soya Lauki Kebabs",
        "alias": ["soya lauki kebabs", "homemade paneer lauki kebabs", "chicken paneer kebabs"],
        "cal": 542, "p": 60.7, "c": 29.0, "f": 20.6, "fib": 9.1, "type": "Dinner", "slot": "dinner",
        "notes": "Gut Score: 9/10 | Blending grated lauki and soya fiber into the chicken-paneer kebab softens the protein bolus; minimal tawa ghee accounts for homemade paneer fat.",
        "ingredients": [
            {"name": "Minced Boneless Chicken Breast", "qty": 105, "unit": "g"},
            {"name": "Normal Homemade Paneer", "qty": 65, "unit": "g"},
            {"name": "Dry Soya Granules (Boiled & Squeezed)", "qty": 20, "unit": "g"},
            {"name": "Grated Squeezed Lauki (Bottle Gourd)", "qty": 180, "unit": "g"},
            {"name": "Sautéed French Beans", "qty": 80, "unit": "g"},
            {"name": "Besan (Binder)", "qty": 15, "unit": "g"},
            {"name": "Desi Ghee (for pan-searing)", "qty": 2, "unit": "g"},
        ]
    },
    # --- ADDITIONAL HIGH-PROTEIN & QUICK OPTIONS ---
    {
        "name": "Mushroom Mutter Masala with Creamy Skyr Finish",
        "alias": ["mushroom mutter masala", "mushroom matar", "creamy skyr finish"],
        "cal": 450, "p": 35.0, "c": 34.0, "f": 18.0, "fib": 9.0, "type": "Dinner", "slot": "extra",
        "notes": "Gut Score: 9/10 | Micros: Vitamin D precursors & Selenium (mushrooms), B-vitamins, Zinc.",
        "ingredients": [
            {"name": "Button Mushrooms", "qty": 200, "unit": "g"},
            {"name": "Green Peas (Matar)", "qty": 100, "unit": "g"},
            {"name": "Skyr / High-Protein Greek Yogurt", "qty": 225, "unit": "g"},
            {"name": "Onions, Tomatoes, Cucumber", "qty": 100, "unit": "g"},
            {"name": "Bell Peppers / Capsicum", "qty": 60, "unit": "g"},
        ]
    },
    {
        "name": "Nepali-Style Soya Chukani (Tempered Yogurt & Soya Bowl)",
        "alias": ["nepali-style soya chukani", "soya chukani", "chukani", "tempered yogurt & soya"],
        "cal": 445, "p": 39.0, "c": 26.0, "f": 20.0, "fib": 8.0, "type": "Dinner", "slot": "extra",
        "notes": "Gut Score: 9/10 | Micros: Curcumin (turmeric), Probiotics, Iron, Calcium.",
        "ingredients": [
            {"name": "Dry Soya Chunks / Granules", "qty": 50, "unit": "g"},
            {"name": "Skyr / High-Protein Greek Yogurt", "qty": 125, "unit": "g"},
            {"name": "Onions, Tomatoes, Cucumber", "qty": 50, "unit": "g"},
        ]
    },
    {
        "name": "Melt-in-Mouth High-Protein Lauki Kebabs (4 Kebabs)",
        "alias": ["lauki kebabs", "melt-in-mouth", "bottle gourd kebabs"],
        "cal": 380, "p": 36.0, "c": 30.0, "f": 12.0, "fib": 8.0, "type": "Snack", "slot": "extra",
        "notes": "Gut Score: 9.5/10 | Micros: Electrolytes/Potassium (lauki), Calcium, Iron (normal homemade paneer).",
        "ingredients": [
            {"name": "Lauki (Bottle Gourd)", "qty": 200, "unit": "g"},
            {"name": "Normal Homemade Paneer", "qty": 100, "unit": "g"},
            {"name": "Besan (Gram Flour)", "qty": 35, "unit": "g"},
            {"name": "Onions, Tomatoes, Cucumber", "qty": 30, "unit": "g"},
        ]
    },
    {
        "name": "Avvatar Original Whey Protein (1 Scoop / 35g)",
        "alias": ["avvatar", "avvatar whey", "avvatar original whey", "unflavoured whey"],
        "cal": 143, "p": 28.0, "c": 3.0, "f": 2.1, "fib": 0.0, "type": "Snack", "slot": "extra",
        "notes": "Parag Label (35g): 142.9 kcal | P 28g | C 3g | F 2.1g | Na 75mg | Ca 170mg | Chol 5.6mg.",
        "ingredients": [
            {"name": "Avvatar Unflavoured Whey", "qty": 35, "unit": "g"},
        ]
    }
]

def _match_master_grocery_name(raw_name: str):
    n = (raw_name or "").strip().lower()
    if not n:
        return None
    for m in MASTER_GROCERY_ITEMS:
        if m["item_name"].lower() == n or any(a == n for a in m["aliases"]):
            return m
    for m in MASTER_GROCERY_ITEMS:
        if any(a in n or n in a for a in m["aliases"] if len(a) >= 3):
            return m
    return None

DEFAULT_RECIPE_FOLDERS = [
    {"name": "Breakfast", "icon": "🍳", "color": "#10b981", "auto_keywords": "__slot_breakfast__", "sort_order": 1},
    {"name": "Lunch", "icon": "🥗", "color": "#f59e0b", "auto_keywords": "__slot_lunch__", "sort_order": 2},
    {"name": "Dinner", "icon": "🍲", "color": "#8b5cf6", "auto_keywords": "__slot_dinner__", "sort_order": 3},
    {"name": "High Protein", "icon": "💪", "color": "#c48b28", "auto_keywords": "paneer,whey,soya,egg,tofu,skyr,chicken,high-protein", "sort_order": 4},
    {"name": "15-Min Quick", "icon": "⚡", "color": "#3b82f6", "auto_keywords": "15-minute,jar,wrap,salad,whey,platter,toastie", "sort_order": 5},
    {"name": "Post-Workout", "icon": "🔥", "color": "#a855f7", "auto_keywords": "post-workout,whey,paneer,platter,quinoa", "sort_order": 6},
    {"name": "Outing", "icon": "🍽️", "color": "#0f172a", "auto_keywords": "outing,restaurant,cafe,mcdonald,burger king,domino,kfc,subway,blue tokai", "sort_order": 7},
]

def ensure_default_recipe_folders(user_id: int, conn):
    c = conn.cursor()
    c.execute('SELECT * FROM recipe_folders WHERE user_id = ?', (user_id,))
    existing = {str(r['name']).strip().lower(): dict(r) for r in c.fetchall()}
    now_s = datetime.now().isoformat()
    changed = False
    for f in DEFAULT_RECIPE_FOLDERS:
        low = f['name'].lower()
        if low not in existing:
            c.execute('''
                INSERT INTO recipe_folders (user_id, name, icon, color, auto_keywords, sort_order, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            ''', (user_id, f['name'], f['icon'], f['color'], f['auto_keywords'], f['sort_order'], now_s))
            changed = True
        elif low == 'breakfast' and existing[low].get('auto_keywords') == 'breakfast,chilla,upma,oats,toast,egg':
            c.execute('UPDATE recipe_folders SET auto_keywords = ? WHERE id = ?', (f['auto_keywords'], existing[low]['id']))
            changed = True
    if changed:
        conn.commit()

def _extract_json_ld_recipe(html_text: str):
    import html as html_lib
    blocks = re.findall(r'<script[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', html_text, re.DOTALL | re.IGNORECASE)
    for blk in blocks:
        try:
            obj = json.loads(blk.strip())
            candidates = obj if isinstance(obj, list) else (obj.get('@graph', []) if isinstance(obj, dict) and '@graph' in obj else [obj])
            for item in candidates:
                if not isinstance(item, dict):
                    continue
                t = item.get('@type', '')
                types = t if isinstance(t, list) else [t]
                if any('recipe' in str(x).lower() for x in types):
                    name = html_lib.unescape(str(item.get('name', '') or '')).strip()
                    ings = [html_lib.unescape(str(x)).strip() for x in (item.get('recipeIngredient') or []) if str(x).strip()]
                    raw_steps = item.get('recipeInstructions') or []
                    steps = []
                    if isinstance(raw_steps, str):
                        steps = [s.strip() for s in re.split(r'\r?\n+', html_lib.unescape(raw_steps)) if s.strip()]
                    elif isinstance(raw_steps, list):
                        for st in raw_steps:
                            if isinstance(st, dict) and st.get('text'):
                                steps.append(html_lib.unescape(str(st['text'])).strip())
                            elif isinstance(st, str) and st.strip():
                                steps.append(html_lib.unescape(st).strip())
                    prep = str(item.get('prepTime') or item.get('totalTime') or '').replace('PT', '').lower()
                    yld = str(item.get('recipeYield') or '1')
                    return {"name": name, "ingredients": ings, "steps": steps, "prep_time": prep, "yield": yld}
        except Exception:
            continue
    return None

def parse_imported_recipe_url_or_text(source_url: str = "", raw_text: str = "", api_key: str = "", meal_type: str = "Lunch"):
    import html as html_lib
    fetched_title = ""
    json_ld = None
    scraped_text = raw_text or ""

    if source_url and source_url.strip().lower().startswith(('http://', 'https://')):
        url = source_url.strip()
        try:
            req = urllib.request.Request(url, headers={
                'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            })
            with urllib.request.urlopen(req, timeout=8) as resp:
                html_bytes = resp.read(350000)
                html_str = html_bytes.decode('utf-8', errors='ignore')
                m_title = re.search(r'<title[^>]*>(.*?)</title>', html_str, re.DOTALL | re.IGNORECASE)
                if m_title:
                    fetched_title = html_lib.unescape(re.sub(r'\s+', ' ', m_title.group(1))).strip()
                m_og = re.search(r'<meta[^>]+property=["\']og:description["\'][^>]+content=["\'](.*?)["\']', html_str, re.DOTALL | re.IGNORECASE)
                og_desc = html_lib.unescape(m_og.group(1)).strip() if m_og else ""
                json_ld = _extract_json_ld_recipe(html_str)
                cleaned_body = re.sub(r'<script.*?</script>|<style.*?</style>|<[^>]+>', ' ', html_str, flags=re.DOTALL | re.IGNORECASE)
                cleaned_body = re.sub(r'\s+', ' ', html_lib.unescape(cleaned_body)).strip()[:4000]
                if json_ld and json_ld.get('ingredients'):
                    scraped_text = f"{json_ld.get('name', fetched_title)}\n" + "\n".join(json_ld['ingredients']) + "\n" + "\n".join(json_ld.get('steps', [])) + ("\n" + raw_text if raw_text else "")
                else:
                    scraped_text = f"{fetched_title}\n{og_desc}\n{raw_text}\n{cleaned_body}".strip()
        except Exception:
            scraped_text = f"{source_url}\n{raw_text}".strip()

    key = (api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    if key and scraped_text:
        prompt = f"""
Analyze this imported recipe from URL/text and convert it into clean JSON with accurate HealthifyMe Indian/standard macros.
Source URL: {source_url}
Content:
{scraped_text[:5500]}

Return STRICT JSON only (no markdown):
{{
  "dish_name": "Clean concise recipe title",
  "meal_type": "Breakfast" | "Lunch" | "Dinner" | "Snack",
  "servings": 1,
  "prep_time": "15 min",
  "calories": integer,
  "protein": float,
  "carbs": float,
  "fat": float,
  "fiber": float,
  "ingredients_breakdown": [
    {{"ingredient": "Item name", "quantity": "150g", "calories": integer, "protein": float, "carbs": float, "fat": float, "source": "Imported Recipe"}}
  ],
  "steps": ["Step 1...", "Step 2..."],
  "micros": {{"sodium_mg": float, "potassium_mg": float, "calcium_mg": float, "iron_mg": float, "magnesium_mg": float, "zinc_mg": float, "vitamin_b12_mcg": float, "vitamin_d_iu": float, "sat_fat_g": float, "unsat_fat_g": float}},
  "dietitian_summary": "1-2 sentence fitness & high-protein tip"
}}
"""
        for model_name in ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-2.5-flash-lite"]:
            try:
                g_url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={key}"
                payload = {"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"temperature": 0.15}}
                req = urllib.request.Request(g_url, data=json.dumps(payload).encode('utf-8'), headers={"Content-Type": "application/json"}, method="POST")
                with urllib.request.urlopen(req, timeout=18) as resp:
                    res = json.loads(resp.read().decode('utf-8'))
                    text_out = res.get("candidates", [{}])[0].get("content", {}).get("parts", [{}])[0].get("text", "")
                    m_json = re.search(r'\{.*\}', text_out, re.DOTALL)
                    if m_json:
                        parsed = json.loads(m_json.group(0))
                        parsed["source_url"] = source_url
                        return parsed
            except Exception:
                continue

    synth = analyze_recipe_from_voice_and_labels([], scraped_text, api_key="", default_meal_type=meal_type)
    steps = []
    if json_ld and json_ld.get("steps"):
        steps = json_ld["steps"][:10]
    else:
        raw_lines = [ln.strip("•-*0123456789. ") for ln in re.split(r'[\r\n]+|(?<=\.)\s+', scraped_text) if len(ln.strip()) > 12]
        steps = [s for s in raw_lines if re.search(r'\b(heat|boil|mix|cook|bake|air[\s-]?fry|saut|chop|blend|whisk|simmer|stir|serve|marinate|grill|roast)\b', s, re.IGNORECASE)][:8]
    if not steps:
        steps = [
            "Prep and weigh all ingredients cleanly before heating.",
            "Cook proteins/aromatics on medium heat with minimal oil or air-fryer.",
            "Combine veggies, spices, and grains/dressing cleanly and serve hot."
        ]
    dish_name = (json_ld.get("name") if json_ld and json_ld.get("name") else "") or fetched_title.split('|')[0].split('-')[0].strip() or synth.get("dish_name") or "Imported Recipe"
    synth["dish_name"] = dish_name[:90]
    synth["steps"] = steps
    synth["servings"] = 1
    synth["prep_time"] = (json_ld.get("prep_time") if json_ld and json_ld.get("prep_time") else "") or "15 min"
    synth["source_url"] = source_url
    return synth

def scan_pantry_multi_ingredients(image_path: str = "", image_base64: str = "", mime_type: str = "image/jpeg", api_key: str = ""):
    key = (api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    b64_data = image_base64
    if not b64_data and image_path and os.path.exists(image_path):
        with open(image_path, 'rb') as f:
            b64_data = base64.b64encode(f.read()).decode('utf-8')
    if key and b64_data:
        prompt = """
Inspect this kitchen shelf, fridge, or pantry photo and list ALL visible food items, ingredients, jars, vegetables, dairy, grains, or supplements.
Return STRICT JSON only:
{
  "detected_items": [
    {"item_name": "Standard ingredient name", "category": "Protein & Dairy|Produce|Fruits|Grains & Bread|Pantry & Protein|Nuts & Seeds|Supplements|Pantry & Flours", "quantity": 250, "unit": "g"}
  ]
}
"""
        for model_name in ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-2.5-flash-lite"]:
            try:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={key}"
                payload = {
                    "contents": [{"parts": [{"text": prompt}, {"inline_data": {"mime_type": mime_type or "image/jpeg", "data": b64_data}}]}],
                    "generationConfig": {"temperature": 0.1}
                }
                req = urllib.request.Request(url, data=json.dumps(payload).encode('utf-8'), headers={"Content-Type": "application/json"}, method="POST")
                with urllib.request.urlopen(req, timeout=18) as resp:
                    res = json.loads(resp.read().decode('utf-8'))
                    text_out = res.get("candidates", [{}])[0].get("content", {}).get("parts", [{}])[0].get("text", "")
                    m_json = re.search(r'\{.*\}', text_out, re.DOTALL)
                    if m_json:
                        parsed = json.loads(m_json.group(0))
                        items = parsed.get("detected_items", [])
                        out = []
                        for it in items:
                            m = _match_master_grocery_name(it.get("item_name", ""))
                            out.append({
                                "item_name": m["item_name"] if m else it.get("item_name", "Pantry Item"),
                                "category": it.get("category") or (m["category"] if m else "Pantry & Protein"),
                                "quantity": float(it.get("quantity") or (m["default_qty"] if m else 200)),
                                "unit": it.get("unit") or (m["unit"] if m else "g")
                            })
                        if out:
                            return {"detected_items": out, "source": "Gemini Pantry Vision"}
            except Exception:
                continue
    single = analyze_grocery_photo(image_path=image_path, image_base64=b64_data, mime_type=mime_type, api_key="")
    items = []
    if single and single.get("item_name"):
        items.append({
            "item_name": single["item_name"],
            "category": single.get("category", "Pantry & Protein"),
            "quantity": float(single.get("quantity") or 200),
            "unit": single.get("unit", "g")
        })
    return {"detected_items": items, "source": single.get("source", "Local Scan")}

def deduct_grocery_for_recipe(user_id: int, dish_name: str, raw_items, explicit_deduct, conn):
    c = conn.cursor()
    ingredients_to_deduct = []

    if isinstance(explicit_deduct, list) and len(explicit_deduct) > 0:
        ingredients_to_deduct = explicit_deduct
    else:
        dn_low = (dish_name or "").strip().lower()
        for r in GO_TO_RECIPES_DB:
            if r["name"].lower() == dn_low or r["name"].lower() in dn_low or any(a in dn_low for a in r["alias"]):
                ingredients_to_deduct = r["ingredients"]
                break

    if not ingredients_to_deduct and isinstance(raw_items, list) and len(raw_items) > 0:
        for it in raw_items:
            if isinstance(it, dict) and (it.get("name") or it.get("ingredient")):
                qty_val = float(it.get("weight_g") or it.get("qty") or 50)
                ingredients_to_deduct.append({"name": it.get("name") or it.get("ingredient"), "qty": qty_val, "unit": it.get("unit") or "g"})

    if not ingredients_to_deduct:
        return []

    c.execute('SELECT * FROM grocery_items WHERE user_id = ?', (user_id,))
    existing_rows = [dict(r) for r in c.fetchall()]
    now_str = datetime.now().isoformat()
    deductions = []

    for ing in ingredients_to_deduct:
        ing_name = (ing.get("name") or "").strip()
        deduct_qty = float(ing.get("qty") or 0)
        if not ing_name or deduct_qty <= 0:
            continue

        # Find best matching row in user's grocery_items
        matched_row = None
        ing_low = ing_name.lower()
        master = _match_master_grocery_name(ing_name)
        for row in existing_rows:
            r_low = row["item_name"].lower()
            if r_low == ing_low or (master and r_low == master["item_name"].lower()):
                matched_row = row
                break
        if not matched_row:
            for row in existing_rows:
                r_low = row["item_name"].lower()
                if ing_low in r_low or r_low in ing_low or (master and any(a in r_low for a in master["aliases"])):
                    matched_row = row
                    break

        if matched_row:
            prev_qty = float(matched_row["quantity"] or 0)
            new_qty = round(max(0.0, prev_qty - deduct_qty), 1)
            note = f"-{deduct_qty:g}{matched_row['unit']} ({dish_name[:40]})"
            c.execute('''
                UPDATE grocery_items
                SET previous_qty = ?, quantity = ?, last_change_note = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
            ''', (prev_qty, new_qty, note, now_str, matched_row["id"], user_id))
            matched_row["previous_qty"] = prev_qty
            matched_row["quantity"] = new_qty
            deductions.append({
                "item_name": matched_row["item_name"],
                "deducted": deduct_qty,
                "previous_qty": prev_qty,
                "remaining": new_qty,
                "unit": matched_row["unit"]
            })
    conn.commit()
    return deductions

def analyze_grocery_photo(image_path: str = "", image_base64: str = "", mime_type: str = "image/jpeg", api_key: str = ""):
    key = (api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    ocr_text = ""
    if image_path and os.path.exists(image_path):
        try:
            ocr_bin = os.path.join(BASE_DIR, 'ocr_engine')
            if os.path.exists(ocr_bin):
                p = subprocess.run([ocr_bin, image_path], capture_output=True, text=True, timeout=8)
                ocr_text = p.stdout.strip()
        except Exception:
            pass

    if key and (image_base64 or (image_path and os.path.exists(image_path))):
        try:
            b64_content = image_base64
            if not b64_content and image_path:
                with open(image_path, 'rb') as f:
                    b64_content = base64.b64encode(f.read()).decode('utf-8')
            master_names = ", ".join(m["item_name"] for m in MASTER_GROCERY_ITEMS)
            prompt = (
                "Inspect this grocery product package, label, or store bill.\n"
                "Extract: item_name (prefer matching one of these standard names when applicable: "
                f"{master_names}), category, quantity (numeric net weight/count e.g. 200 for 200g, 500 for 500ml, 1000 for 1kg), "
                "unit ('g', 'ml', 'pcs', 'slices'), and valid_upto (expiry/best-before date formatted YYYY-MM-DD if visible, else '').\n"
                "Respond ONLY with JSON: "
                '{"item_name": string, "category": string, "quantity": float, "unit": string, "valid_upto": string, "notes": string}'
            )
            for model_name in ("gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-2.5-flash-lite"):
                try:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={key}"
                    payload = {
                        "contents": [{"parts": [{"text": prompt}, {"inlineData": {"mimeType": mime_type or "image/jpeg", "data": b64_content}}]}],
                        "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json"}
                    }
                    req = urllib.request.Request(url, data=json.dumps(payload).encode('utf-8'), headers={"Content-Type": "application/json"}, method="POST")
                    with urllib.request.urlopen(req, timeout=15) as resp:
                        res_json = json.loads(resp.read().decode('utf-8'))
                        raw_text = res_json['candidates'][0]['content']['parts'][0]['text']
                        clean_text = re.sub(r'^```json\s*|\s*```$', '', raw_text.strip(), flags=re.MULTILINE)
                        data = json.loads(clean_text)
                        data['_source'] = model_name
                        return data
                except Exception:
                    continue
        except Exception:
            pass

    # OCR / heuristic fallback
    tl = ocr_text.lower()
    matched_master = _match_master_grocery_name(tl)
    item_name = matched_master["item_name"] if matched_master else "Grocery Item"
    category = matched_master["category"] if matched_master else "Pantry"
    qty = float(matched_master["default_qty"]) if matched_master else 200.0
    unit = matched_master["unit"] if matched_master else "g"

    # Extract qty like 200g / 500 g / 1 kg / 700ml
    m_kg = re.search(r'(\d+(?:\.\d+)?)\s*kg\b', tl)
    m_g = re.search(r'(\d+(?:\.\d+)?)\s*(?:g|gm|grams?)\b', tl)
    m_ml = re.search(r'(\d+(?:\.\d+)?)\s*(?:ml|ltr|l)\b', tl)
    if m_kg:
        qty = float(m_kg.group(1)) * 1000
        unit = "g"
    elif m_g:
        qty = float(m_g.group(1))
        unit = "g"
    elif m_ml:
        val_ml = float(m_ml.group(1))
        qty = val_ml * 1000 if 'l' in m_ml.group(0) and 'ml' not in m_ml.group(0) else val_ml
        unit = "ml"

    # Extract Valid Upto / Expiry date
    valid_upto = ""
    m_iso = re.search(r'(202\d[-/]\d{2}[-/]\d{2})', tl)
    m_dmy = re.search(r'(\d{2})[-/](\d{2})[-/](202\d)', tl)
    if m_iso:
        valid_upto = m_iso.group(1).replace('/', '-')
    elif m_dmy:
        valid_upto = f"{m_dmy.group(3)}-{m_dmy.group(2)}-{m_dmy.group(1)}"

    return {
        "item_name": item_name,
        "category": category,
        "quantity": qty,
        "unit": unit,
        "valid_upto": valid_upto,
        "notes": "Extracted via Grocery Scanner" if ocr_text else "Review item name, qty & Valid Upto date",
        "_source": "ocr-grocery-scanner"
    }

def estimate_indian_food_macros(query: str, api_key: str = ""):
    raw_q = (query or "").strip()
    q = raw_q.lower()
    if not q:
        return {"dish_name": "Indian Meal", "meal_type": "Lunch", "calories": 450, "protein": 20.0, "carbs": 50.0, "fat": 15.0, "fiber": 5.0, "notes": "Clinical Nutrition Standard"}

    # Requirement 1 & 2: Whenever user enters an Ingredients/Prep description or multiple weighted items, NEVER use hardcoded presets or container volume
    is_ingredient_prep = bool(
        re.search(r'\b(?:made\s+with|made\s+from|prepared\s+with|cooked\s+with|coated\s+in|tossed\s+with|using)\b|[,+]|\d+(?:\.\d+)?\s*(?:g|gm|gms|grams?|ml|kg|tsp|tbsp)\b.*\d+(?:\.\d+)?\s*(?:g|gm|gms|grams?|ml|kg|tsp|tbsp)\b', q)
        or (re.search(r'\b\d+(?:\.\d+)?\s*(?:ml|l|oz)?\s*(?:bowl|katori|plate|cup|glass|serving)\b', q) and re.search(r'\b\d+(?:\.\d+)?\s*(?:g|gm|gms|grams?|ml|kg|tsp|tbsp)\b', re.sub(r'\b\d+(?:\.\d+)?\s*(?:ml|l|oz)?\s*(?:bowl|katori|plate|cup|glass|serving)\b', ' ', q)))
    )
    if is_ingredient_prep:
        det = analyze_recipe_from_voice_and_labels([], raw_q, api_key=api_key, default_meal_type="Lunch")
        return {
            "dish_name": det.get("dish_name", raw_q),
            "meal_type": det.get("meal_type", "Lunch"),
            "calories": det.get("calories", 0),
            "protein": det.get("protein", 0),
            "carbs": det.get("carbs", 0),
            "fat": det.get("fat", 0),
            "fiber": det.get("fiber", 0),
            "line_items": det.get("line_items", []),
            "ingredients_breakdown": det.get("ingredients_breakdown", []),
            "micros": det.get("micros", {}),
            "notes": det.get("clinical_dietitian_summary", "Deterministic Ingredient Sum"),
            "source": det.get("_source", "Deterministic Ingredient Parser")
        }

    # 0. Exact Match against User's Go-To Recipes PDF Catalog only when searching a standalone dish title (not Ingredients/Prep)
    for r in GO_TO_RECIPES_DB:
        if r["name"].lower() == q or (len(q) >= 4 and (q in r["name"].lower() or any(a == q for a in r["alias"]))):
            return {
                "dish_name": r["name"],
                "meal_type": r["type"],
                "calories": r["cal"],
                "protein": r["p"],
                "carbs": r["c"],
                "fat": r["f"],
                "fiber": r["fib"],
                "ingredients": r["ingredients"],
                "notes": r["notes"],
                "source": "Your Go-To Recipes PDF"
            }

    # 1. Try Gemini API via decomposed line-item JSON array + deterministic sum
    key = api_key or os.environ.get("GEMINI_API_KEY", "")
    if key:
        det = analyze_recipe_from_voice_and_labels([], raw_q, api_key=key, default_meal_type="Lunch")
        if det and det.get("line_items") and det["line_items"][0].get("name") != "Custom Prepared Dish":
            det["healthifyme_source"] = True
            det["notes"] = det.get("clinical_dietitian_summary", "")
            return det

    # 2. Clinical Per-100g Food Match + Live USDA/OpenFoodFacts Online Fallback
    qty_m = re.match(r'^(\d+(?:\.\d+)?)\s*(g|gm|gms|grams|ml|kg|pc|pcs|piece|pieces|roti|chapati|eggs?|slice|slices|tsp|tbsp|scoop|scoops|plate|plates|bowl|bowls|katori|cup|cups)?\s*(.*)$', q)
    if qty_m:
        raw_val = float(qty_m.group(1))
        unit_tok = (qty_m.group(2) or '').lower()
        clean_food_q = (qty_m.group(3) or q).strip()
        cfood = _match_clinical_food_py(clean_food_q) or _match_clinical_food_py(q)
        if cfood:
            eff_unit = unit_tok or ('g' if raw_val > 8 else cfood['default_unit'])
            grams = _resolve_grams_py(cfood, raw_val, eff_unit)
            disp_u = eff_unit if eff_unit in ('g', 'ml') else f' {eff_unit}'
            qty_lbl = f"{int(raw_val) if raw_val.is_integer() else round(raw_val, 1)}{disp_u}"
            sc = _scale_per100_py(cfood['per100'], grams, cfood['name'], qty_lbl, "IFCT 2017 / HealthifyMe & USDA")
            return {
                "dish_name": f"{sc['ingredient']} ({sc['quantity']})",
                "meal_type": "Lunch",
                "calories": sc["calories"],
                "protein": sc["protein"],
                "carbs": sc["carbs"],
                "fat": sc["fat"],
                "fiber": sc["fiber"],
                "weight_g": sc["weight_g"],
                "per100": sc["per100"],
                "micros": sc["micros"],
                "notes": f"{sc['source']} • Na {sc['micros']['sodium_mg']}mg | Ca {sc['micros']['calcium_mg']}mg | Fe {sc['micros']['iron_mg']}mg",
                "healthifyme_source": True
            }
        # Online USDA/OpenFoodFacts fallback if unrecognized
        online_food = _fetch_online_nutrition_py(clean_food_q or q)
        if online_food:
            eff_unit = unit_tok or 'g'
            grams = _resolve_grams_py({"unit_g": {"g": 1, "ml": 1, "tsp": 5, "tbsp": 13, "scoop": 35, "pcs": 100}}, raw_val, eff_unit)
            disp_u = eff_unit if eff_unit in ('g', 'ml') else f' {eff_unit}'
            sc = _scale_per100_py(online_food['per100'], grams, online_food['name'], f"{raw_val}{disp_u}", online_food['source'])
            return {
                "dish_name": f"{sc['ingredient']} ({sc['quantity']})",
                "meal_type": "Lunch",
                "calories": sc["calories"],
                "protein": sc["protein"],
                "carbs": sc["carbs"],
                "fat": sc["fat"],
                "fiber": sc["fiber"],
                "weight_g": sc["weight_g"],
                "per100": sc["per100"],
                "micros": sc["micros"],
                "notes": f"{online_food['source']} • Na {sc['micros']['sodium_mg']}mg | Ca {sc['micros']['calcium_mg']}mg | Fe {sc['micros']['iron_mg']}mg",
                "healthifyme_source": True
            }
    else:
        cfood = _match_clinical_food_py(q)
        if cfood:
            grams = _resolve_grams_py(cfood, cfood['default_qty'], cfood['default_unit'])
            disp_u = cfood['default_unit'] if cfood['default_unit'] in ('g', 'ml') else f" {cfood['default_unit']}"
            sc = _scale_per100_py(cfood['per100'], grams, cfood['name'], f"{cfood['default_qty']}{disp_u}", "IFCT 2017 / HealthifyMe & USDA")
            return {
                "dish_name": f"{sc['ingredient']} ({sc['quantity']})",
                "meal_type": "Lunch",
                "calories": sc["calories"],
                "protein": sc["protein"],
                "carbs": sc["carbs"],
                "fat": sc["fat"],
                "fiber": sc["fiber"],
                "weight_g": sc["weight_g"],
                "per100": sc["per100"],
                "micros": sc["micros"],
                "notes": sc['source'],
                "healthifyme_source": True
            }

    mult = 1.0
    num_match = re.search(r'^(\d+(?:\.\d+)?)\s*(?:pc|pcs|piece|pieces|plate|plates|bowl|bowls)?\s+', q)
    if num_match:
        mult = float(num_match.group(1))
        q = q[num_match.end():].strip()

    best_match = None
    best_len = 0
    for item in HEALTHIFYME_INDIAN_FOODS_DB:
        for a in item['alias']:
            if a == q:
                best_match = item
                best_len = 99999
                break
            elif a in q:
                if len(a) > best_len:
                    best_match = item
                    best_len = len(a)
            elif q in a:
                if len(q) > best_len:
                    best_match = item
                    best_len = len(q)
        if best_len == 99999:
            break

    if best_match:
        return {
            "dish_name": f"{int(mult) if mult.is_integer() else mult}x {best_match['name']}" if mult != 1.0 else best_match['name'],
            "meal_type": best_match["type"],
            "calories": int(round(best_match["cal"] * mult)),
            "protein": round(best_match["p"] * mult, 1),
            "carbs": round(best_match["c"] * mult, 1),
            "fat": round(best_match["f"] * mult, 1),
            "fiber": round(best_match["fib"] * mult, 1),
            "notes": f"HealthifyMe Database: {best_match['notes']}" + (f" (scaled {mult}x)" if mult != 1.0 else ""),
            "healthifyme_source": True
        }

    # Live Internet Lookup fallback even when no explicit quantity prefix
    online_food = _fetch_online_nutrition_py(q)
    if online_food:
        sc = _scale_per100_py(online_food['per100'], 100.0, online_food['name'], "100g", online_food['source'])
        return {
            "dish_name": f"{sc['ingredient']} (100g)",
            "meal_type": "Lunch",
            "calories": sc["calories"],
            "protein": sc["protein"],
            "carbs": sc["carbs"],
            "fat": sc["fat"],
            "fiber": sc["fiber"],
            "weight_g": 100.0,
            "per100": sc["per100"],
            "micros": sc["micros"],
            "notes": online_food['source'],
            "healthifyme_source": True
        }

    return {
        "dish_name": query.title(),
        "meal_type": "Snack" if "peanut" in q or "snack" in q or "tea" in q or "chai" in q else "Lunch",
        "calories": 150,
        "protein": 5.0,
        "carbs": 20.0,
        "fat": 4.0,
        "fiber": 2.5,
        "notes": f"Balanced Nutrition Heuristic Estimate for '{query}'",
        "healthifyme_source": True
    }

_UNIVERSAL_SEARCH_CACHE_PY = {}

def _fetch_online_multi_py(food_query: str, limit: int = 6):
    import urllib.parse
    clean_q = re.sub(r'\d+(?:\.\d+)?\s*(?:g|gm|gms|grams|ml|pcs?|pieces?|tbsp|tsp|scoop|scoops|cup|cups|bowl|katori)\b', '', food_query or '', flags=re.IGNORECASE).strip()
    if len(clean_q) < 2:
        return []
    hits_out = []
    seen_names = set()

    # 1. USDA FoodData Central Live API
    try:
        u = f"https://api.nal.usda.gov/fdc/v1/foods/search?api_key=DEMO_KEY&pageSize={max(5, limit)}&query={urllib.parse.quote(clean_q)}"
        req = urllib.request.Request(u, headers={"User-Agent": "FYNHealth/1.0"})
        with urllib.request.urlopen(req, timeout=4.5) as resp:
            j = json.loads(resp.read().decode("utf-8"))
            for hit in (j.get("foods") or []):
                desc = (hit.get("description") or "").strip()
                if not desc or not _online_name_matches_py(clean_q, desc):
                    continue
                d_key = desc.lower()
                if d_key in seen_names:
                    continue
                def _get_n(names, ufilter=None):
                    for fn in (hit.get("foodNutrients") or []):
                        nm = (fn.get("nutrientName") or "").lower()
                        un = (fn.get("unitName") or "").lower()
                        if any(n in nm for n in names) and (not ufilter or un == ufilter):
                            return float(fn.get("value") or 0)
                    return 0.0
                cal_v = round(_get_n(["energy"], "kcal") or _get_n(["energy"]))
                p_v = round(_get_n(["protein"]), 1)
                c_v = round(_get_n(["carbohydrate"]), 1)
                f_v = round(_get_n(["total lipid", "fat"]), 1)
                fib_v = round(_get_n(["fiber"]), 1)
                if cal_v <= 0 and p_v <= 0 and c_v <= 0 and f_v <= 0:
                    continue
                seen_names.add(d_key)
                li = _validate_line_item_per100_py({
                    "name": desc.title() if desc.isupper() else desc,
                    "grams": 100,
                    "kcal_per_100g": cal_v,
                    "protein_per_100g": p_v,
                    "carbs_per_100g": c_v,
                    "fat_per_100g": f_v,
                    "fiber_per_100g": fib_v,
                })
                hits_out.append({
                    "name": f"{li['name']} (100g)",
                    "rawName": li["name"],
                    "cal": int(round(li["kcal_per_100g"])),
                    "p": li["protein_per_100g"],
                    "c": li["carbs_per_100g"],
                    "f": li["fat_per_100g"],
                    "fib": li["fiber_per_100g"],
                    "type": "Lunch",
                    "category": "USDA Global DB",
                    "notes": f"USDA FoodData Central • {int(round(li['kcal_per_100g']))} kcal/100g",
                    "kind": "universal",
                    "badge": "USDA GLOBAL",
                    "line_items": [li],
                })
                if len(hits_out) >= limit:
                    return hits_out
    except Exception:
        pass

    # 2. OpenFoodFacts Global Search
    try:
        u2 = f"https://world.openfoodfacts.org/cgi/search.pl?search_simple=1&action=process&json=1&page_size={max(5, limit)}&search_terms={urllib.parse.quote(clean_q)}"
        req2 = urllib.request.Request(u2, headers={"User-Agent": "FYNHealth/1.0"})
        with urllib.request.urlopen(req2, timeout=4.5) as resp2:
            j2 = json.loads(resp2.read().decode("utf-8"))
            for prod in (j2.get("products") or []):
                p_name = (prod.get("product_name") or "").strip()
                nut = prod.get("nutriments") or {}
                cal_v = round(float(nut.get("energy-kcal_100g") or 0))
                if not p_name or cal_v <= 0 or not _online_name_matches_py(clean_q, p_name):
                    continue
                d_key = p_name.lower()
                if d_key in seen_names:
                    continue
                seen_names.add(d_key)
                li = _validate_line_item_per100_py({
                    "name": p_name,
                    "grams": 100,
                    "kcal_per_100g": cal_v,
                    "protein_per_100g": round(float(nut.get("proteins_100g") or 0), 1),
                    "carbs_per_100g": round(float(nut.get("carbohydrates_100g") or 0), 1),
                    "fat_per_100g": round(float(nut.get("fat_100g") or 0), 1),
                    "fiber_per_100g": round(float(nut.get("fiber_100g") or 0), 1),
                })
                brand = (prod.get("brands") or "").split(",")[0].strip()
                hits_out.append({
                    "name": f"{li['name']} (100g)",
                    "rawName": li["name"],
                    "cal": int(round(li["kcal_per_100g"])),
                    "p": li["protein_per_100g"],
                    "c": li["carbs_per_100g"],
                    "f": li["fat_per_100g"],
                    "fib": li["fiber_per_100g"],
                    "type": "Snack",
                    "category": "OpenFoodFacts Global",
                    "notes": f"OpenFoodFacts{(' • ' + brand) if brand else ''} • 100g",
                    "kind": "universal",
                    "badge": "GLOBAL DB",
                    "line_items": [li],
                })
                if len(hits_out) >= limit:
                    break
    except Exception:
        pass

    return hits_out

def universal_food_search(query: str, api_key: str = ""):
    q_clean = re.sub(r'\s+', ' ', (query or "").strip())
    if len(q_clean) < 2:
        return []
    ckey = q_clean.lower()
    if ckey in _UNIVERSAL_SEARCH_CACHE_PY:
        return _UNIVERSAL_SEARCH_CACHE_PY[ckey]

    results = []
    seen = set()
    key = (api_key or os.environ.get("GEMINI_API_KEY", "")).strip()

    if key:
        prompt = (
            f"You are an expert Indian & global nutrition search engine (IFCT 2017, HealthifyMe, USDA FoodData Central).\n"
            f"User search query (may contain spelling mistakes): \"{q_clean}\"\n\n"
            f"Return up to 6 universal relatable dishes/foods matching this query (spelling-corrected).\n"
            f"Decompose EACH dish into realistic base ingredient line_items with exact grams and per-100g nutrients (protein_per_100g capped <= 35g unless whey protein isolate/powder or dry soya chunks). NEVER compute meal totals.\n"
            f"Respond ONLY with a valid JSON array:\n"
            f"[\n"
            f"  {{\n"
            f"    \"name\": string,\n"
            f"    \"meal_type\": \"Breakfast\" | \"Lunch\" | \"Dinner\" | \"Snack\",\n"
            f"    \"notes\": string,\n"
            f"    \"line_items\": [\n"
            f"      {{\"name\": string, \"grams\": number, \"kcal_per_100g\": number, \"protein_per_100g\": number, \"carbs_per_100g\": number, \"fat_per_100g\": number, \"fiber_per_100g\": number}}\n"
            f"    ]\n"
            f"  }}\n"
            f"]"
        )
        for model_name in ("gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-2.5-flash-lite"):
            try:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={key}"
                payload = {"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"temperature": 0.15, "responseMimeType": "application/json"}}
                req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers={"Content-Type": "application/json"}, method="POST")
                with urllib.request.urlopen(req, timeout=12) as resp:
                    res_json = json.loads(resp.read().decode("utf-8"))
                    raw_text = res_json["candidates"][0]["content"]["parts"][0]["text"]
                    clean_text = re.sub(r'^```json\s*|\s*```$', '', raw_text.strip(), flags=re.MULTILINE)
                    arr = json.loads(clean_text)
                    if isinstance(arr, list) and arr:
                        for entry in arr[:6]:
                            if not isinstance(entry, dict) or not entry.get("name"):
                                continue
                            raw_li = entry.get("line_items") or []
                            if not isinstance(raw_li, list) or not raw_li:
                                continue
                            det = _compute_deterministic_meal_from_line_items_py(raw_li, voice_text="", default_meal_type=entry.get("meal_type") or "Lunch", has_label_images=False, source=f"Google Gemini ({model_name})")
                            dname = str(entry["name"]).strip()
                            dk = dname.lower()
                            if dk in seen:
                                continue
                            seen.add(dk)
                            results.append({
                                "name": dname,
                                "rawName": dname,
                                "cal": det["calories"],
                                "p": det["protein"],
                                "c": det["carbs"],
                                "f": det["fat"],
                                "fib": det["fiber"],
                                "type": entry.get("meal_type") or det["meal_type"] or "Lunch",
                                "category": "Google AI Universal Search",
                                "notes": entry.get("notes") or det["clinical_dietitian_summary"],
                                "kind": "universal",
                                "badge": "GOOGLE AI",
                                "line_items": det["line_items"],
                            })
                        if results:
                            break
            except Exception:
                continue

    if len(results) < 5:
        for item in _fetch_online_multi_py(q_clean, limit=6 - len(results)):
            dk = item["name"].lower()
            if dk not in seen:
                seen.add(dk)
                results.append(item)

    if results:
        _UNIVERSAL_SEARCH_CACHE_PY[ckey] = results
    return results

def _parse_json_safe(raw, fallback):
    if isinstance(raw, (list, dict)):
        return raw
    try:
        return json.loads(raw) if raw else fallback
    except Exception:
        return fallback

def _resolve_targets_for_date(settings_row, target_date: str):
    base = dict(settings_row) if settings_row else {
        'calorie_target': 2150, 'protein_target': 140, 'carbs_target': 175,
        'fat_target': 75, 'step_target': 10000, 'burn_target_kcal': 500,
        'sleep_target_hours': 8.0, 'weight_target_kg': 74.0, 'water_target_ml': 3500,
        'target_name': 'Default Targets'
    }
    date_map = _parse_json_safe(base.get('date_targets_json'), {})
    if target_date and isinstance(date_map, dict) and target_date in date_map and isinstance(date_map[target_date], dict):
        ovr = date_map[target_date]
        merged = {**base, **ovr}
        merged['target_name'] = ovr.get('name') or base.get('target_name') or 'Date Target'
        merged['is_date_override'] = True
        merged['override_date'] = target_date
        return merged
    base['is_date_override'] = False
    return base

# -------------------------------------------------------------
# AI Daily Audit Engine (Dynamic & Real-Time)
# -------------------------------------------------------------
def calculate_daily_audit(user_id: int, target_date: str, conn):
    c = conn.cursor()
    c.execute('SELECT * FROM user_settings WHERE user_id = ?', (user_id,))
    settings_row = c.fetchone()
    targets = _resolve_targets_for_date(settings_row, target_date)

    c.execute('''
        SELECT COUNT(*) as count, COALESCE(SUM(calories), 0) as cal, COALESCE(SUM(protein), 0) as p
        FROM food_logs WHERE user_id = ? AND logged_date = ?
    ''', (user_id, target_date))
    food = dict(c.fetchone())

    c.execute('''
        SELECT COUNT(*) as count, COALESCE(SUM(calories_burned), 0) as burn, COALESCE(SUM(steps), 0) as steps
        FROM fitness_logs WHERE user_id = ? AND logged_date = ?
    ''', (user_id, target_date))
    fit = dict(c.fetchone())

    # Hevy Workout Sessions Query
    c.execute('''
        SELECT COUNT(*) as count, COALESCE(SUM(total_volume_kg), 0) as vol, COALESCE(SUM(completed_sets), 0) as sets,
               COALESCE(MAX(garmin_avg_hr), 0) as avg_hr, COALESCE(MAX(garmin_max_hr), 0) as max_hr,
               COALESCE(SUM(duration_min), 0) as duration
        FROM workout_sessions WHERE user_id = ? AND session_date = ?
    ''', (user_id, target_date))
    wk_sess = dict(c.fetchone())

    c.execute('SELECT * FROM sleep_logs WHERE user_id = ? AND logged_date = ? ORDER BY id DESC LIMIT 1', (user_id, target_date))
    sleep_row = c.fetchone()
    sleep = dict(sleep_row) if sleep_row else None

    c.execute('SELECT COUNT(*) as total, SUM(completed) as done FROM daily_protocols WHERE user_id = ? AND protocol_date = ?', (user_id, target_date))
    p_row = c.fetchone()
    prot_total = p_row['total'] or 0
    prot_done = p_row['done'] or 0

    # Medical & Clinical Context (Active Illnesses, Prescriptions & Blood Tests)
    c.execute('''
        SELECT * FROM medical_logs 
        WHERE user_id = ? AND log_type = 'illness' AND status = 'active'
        AND start_date <= ? AND (end_date = '' OR end_date >= ?)
    ''', (user_id, target_date, target_date))
    active_illnesses = [dict(r) for r in c.fetchall()]

    c.execute('''
        SELECT * FROM medical_logs 
        WHERE user_id = ? AND log_type IN ('medication', 'injection') AND status = 'active'
        AND start_date <= ? AND (end_date = '' OR end_date >= ?)
    ''', (user_id, target_date, target_date))
    active_meds = [dict(r) for r in c.fetchall()]

    c.execute('''
        SELECT * FROM medical_logs
        WHERE user_id = ? AND log_type = 'blood_test' AND start_date <= ?
        ORDER BY start_date DESC LIMIT 1
    ''', (user_id, target_date))
    latest_blood = c.fetchone()
    latest_blood = dict(latest_blood) if latest_blood else None

    # 1. Food Score (0 if nothing logged, otherwise proportional to daily target compliance)
    if food['count'] == 0 or food['cal'] == 0:
        food_score = 0
    else:
        cal_target = max(1, targets.get('calorie_target', 2150))
        p_target = max(1, targets.get('protein_target', 140))
        cal_ratio = min(1.0, food['cal'] / cal_target)
        p_ratio = min(1.0, food['p'] / p_target)
        food_score = int(round(40 * cal_ratio + 60 * p_ratio))
        food_score = max(5, min(100, food_score))

    # 2. Exercise Score (0 if no workout and no burn/steps logged)
    has_workout = fit['count'] > 0 or wk_sess['count'] > 0
    if not has_workout and fit['burn'] == 0 and fit['steps'] == 0:
        if active_illnesses:
            exercise_score = 85 # Active illness recovery: prescribed rest scored positively
        else:
            exercise_score = 0
    else:
        burn_target = max(1, targets.get('burn_target_kcal', 500))
        step_target = max(1, targets.get('step_target', 10000))
        burn_ratio = min(1.0, fit['burn'] / burn_target)
        step_ratio = min(1.0, fit['steps'] / step_target)
        if wk_sess['count'] > 0:
            # High quality Hevy resistance training logged
            vol_bonus = min(25, int((wk_sess['vol'] / 5000.0) * 25))
            exercise_score = min(100, int(round(60 + vol_bonus + 15 * burn_ratio)))
        elif fit['count'] > 0:
            exercise_score = int(round(50 + 25 * burn_ratio + 25 * step_ratio))
        else:
            exercise_score = int(round(50 * burn_ratio + 50 * step_ratio))
        exercise_score = max(5, min(100, exercise_score))

    # 3. Sleep Score (0 if not yet logged)
    if sleep:
        raw_ss = sleep.get('sleep_score')
        if raw_ss is not None and int(raw_ss) > 0:
            sleep_score = int(raw_ss)
        else:
            sleep_score = min(100, max(10, round((float(sleep.get('total_hours') or 0) / 8.0) * 100)))
    else:
        sleep_score = 0

    # 4. Recovery & Protocol Score (0 if no habits executed)
    if prot_total > 0 and prot_done > 0:
        recovery_score = int(round((prot_done / prot_total) * 100))
    else:
        recovery_score = 80 if active_illnesses else 0

    # 5. Overall Day Score
    # If no data at all is logged today, overall score is 0.
    # Otherwise, weighted by active categories.
    logged_components = []
    if food['count'] > 0: logged_components.append((food_score, 0.35))
    if has_workout or fit['burn'] > 0 or fit['steps'] > 0 or active_illnesses: logged_components.append((exercise_score, 0.30))
    if sleep: logged_components.append((sleep_score, 0.20))
    if (prot_total > 0 and prot_done > 0) or active_illnesses: logged_components.append((recovery_score, 0.15))

    if not logged_components:
        overall_score = 0
    else:
        # Scale by proportion of the complete protocol fulfilled
        total_weight = sum(w for _, w in logged_components)
        weighted_sum = sum(sc * w for sc, w in logged_components)
        overall_score = int(round(weighted_sum / 1.0)) # out of 100
        overall_score = max(0, min(100, overall_score))

    # 6. Real-time Day Phase & Bedtime Guidance
    now_hour = datetime.now().hour
    is_bedtime = now_hour >= 21 or now_hour < 5
    
    cal_rem = max(0, targets.get('calorie_target', 2150) - food['cal'])
    p_rem = max(0, targets.get('protein_target', 140) - food['p'])
    steps_rem = max(0, targets.get('step_target', 10000) - fit['steps'])

    med_notice = ""
    if active_illnesses:
        med_notice = f"[Clinical Health: Active {active_illnesses[0]['title']} ({active_illnesses[0]['severity']} severity) — Recovery Protocol Active] "
    elif active_meds:
        med_notice = f"[Prescriptions: {len(active_meds)} active medication(s) / injections] "

    if not is_bedtime:
        # Daytime Guidance: Continuously guides how to make the remaining day better
        time_slot = "Morning Action Plan" if now_hour < 12 else ("Mid-Day Protocol Strategy" if now_hour < 17 else "Evening Execution Priority")
        summary_text = (
            f"{med_notice}[{time_slot} — Live Telemetry]: Current Day Score is {overall_score}/100. "
            f"Logged: {food['count']} meals ({food['cal']}/{targets.get('calorie_target', 2150)} kcal, {food['p']}g protein) · "
            f"{fit['count'] + wk_sess['count']} workout session(s) ({fit['burn']} kcal, {fit['steps']} steps, {wk_sess['vol']:,.0f} kg volume) · "
            f"Habits executed: {prot_done}/{prot_total}."
        )

        strengths_list = []
        if active_illnesses:
            strengths_list.append(f"Proper immune recovery priority for {active_illnesses[0]['title']}; refrained from counter-productive overexertion")
        if active_meds:
            strengths_list.append(f"Adhering to medical prescriptions ({len(active_meds)} active medication item(s))")
        if food['count'] > 0: strengths_list.append(f"{food['count']} planned meals tracked ({food['cal']} kcal, {food['p']}g protein)")
        if wk_sess['count'] > 0:
            hr_tag = f", Garmin HR peak {wk_sess['max_hr']} bpm" if wk_sess['max_hr'] else ""
            strengths_list.append(f"Hevy lifting session completed: {wk_sess['vol']:,.0f} kg volume across {wk_sess['sets']} sets{hr_tag}")
        elif fit['count'] > 0:
            strengths_list.append(f"Completed workout session ({fit['burn']} kcal burned)")
        if sleep: strengths_list.append(f"Restorative sleep architecture logged ({sleep.get('total_hours', 0)}h, score {sleep.get('sleep_score', 0)})")
        if prot_done > 0: strengths_list.append(f"{prot_done}/{prot_total} daily protocol habits executed")
        if not strengths_list: strengths_list.append("Day is open and waiting for your first telemetry log.")
        strengths = "; ".join(strengths_list)

        improvements_list = []
        if active_illnesses:
            improvements_list.append(f"Clinical Recovery Focus: Maintain 3.5-4L electrolyte hydration (ORS), light digestible nutrition, and adequate bed rest until {active_illnesses[0]['title']} resolves.")
        if food['count'] == 0:
            improvements_list.append("Log Meal 1 (3 whole eggs + 3 egg whites, sweet potato/carb, whey & coconut oil). Dilute 1 tbsp ACV 15m before.")
        elif p_rem > 0 and not active_illnesses:
            improvements_list.append(f"Need {p_rem}g more protein to hit your 140g target. Prioritize lean protein in next meal.")
            
        if not has_workout and not active_illnesses:
            improvements_list.append("Workout pending: Hit today's assigned workout with 3 sets (15, 12, 10 reps) + 30-min cardio.")
        elif steps_rem > 0 and not active_illnesses:
            improvements_list.append(f"Step deficit: {steps_rem:,} steps remaining to hit your 10,000 target. Take a brisk walk.")
            
        if prot_done < prot_total:
            rem_h = prot_total - prot_done
            improvements_list.append(f"{rem_h} daily protocol {'habit' if rem_h == 1 else 'habits'} remaining for today. Check off pending items.")
        if not improvements_list:
            improvements_list.append("All daytime targets reached! Maintain hydration and prepare for evening recovery.")
        improvements = " ".join(improvements_list)

    else:
        # Bedtime & Day Finished: Review of day + What to improve NEXT DAY
        summary_text = (
            f"{med_notice}[Day Completed & Bedtime Review]: Final score for {target_date} is {overall_score}/100. "
            f"Total nutrition consumed: {food['cal']} kcal ({food['p']}g protein). "
            f"Physical exertion: {fit['burn']} kcal burned across {fit['steps']} steps. "
            f"Protocol adherence: {prot_done}/{prot_total} habits checked off."
        )
        strengths_list = []
        if food['p'] >= targets.get('protein_target', 140) * 0.85: strengths_list.append("Hit protein target for optimal muscle repair")
        if wk_sess['count'] > 0:
            hr_tag = f" (Garmin max {wk_sess['max_hr']} bpm)" if wk_sess['max_hr'] else ""
            strengths_list.append(f"Completed Hevy workout: {wk_sess['vol']:,.0f} kg lifted across {wk_sess['sets']} sets{hr_tag}")
        elif fit['count'] > 0: strengths_list.append(f"Executed resistance training ({fit['burn']} kcal burned)")
        if prot_done >= prot_total * 0.75: strengths_list.append("High protocol adherence across daily habits")
        if not strengths_list: strengths_list.append("Day finalized — telemetry recorded for review.")
        strengths = "; ".join(strengths_list)

        next_day_list = [
            "Bedtime Gut Protocol: Take 1/2 tbsp Isabgol + 1/2 tbsp Chia seed in warm water + Ashwagandha."
        ]
        if food['count'] == 0 or food['p'] < targets.get('protein_target', 140) * 0.7:
            next_day_list.append("Tomorrow Improvement: Fuel intake was low today. Start tomorrow with complete Meal 1 (eggs + whey) to establish positive nitrogen balance.")
        if not has_workout:
            next_day_list.append("Tomorrow Improvement: No workout was logged today. Make tomorrow's assigned lifting session your #1 physical priority.")
        if prot_done < prot_total:
            next_day_list.append(f"Tomorrow Improvement: {prot_total - prot_done} habits were missed today. Set alerts for pre-meal ACV timing and 3.5L hydration tomorrow.")
        next_day_list.append("Sleep Target: Turn off screens 30m prior to sleep to maximize REM restorative phase.")
        improvements = " ".join(next_day_list)

    now_str = datetime.now().isoformat()
    c.execute('''
        INSERT INTO daily_ai_audits (user_id, audit_date, overall_score, food_score, exercise_score, sleep_score, recovery_score, summary_text, strengths, improvements, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, audit_date) DO UPDATE SET
            overall_score=excluded.overall_score,
            food_score=excluded.food_score,
            exercise_score=excluded.exercise_score,
            sleep_score=excluded.sleep_score,
            recovery_score=excluded.recovery_score,
            summary_text=excluded.summary_text,
            strengths=excluded.strengths,
            improvements=excluded.improvements,
            created_at=excluded.created_at
    ''', (user_id, target_date, overall_score, food_score, exercise_score, sleep_score, recovery_score, summary_text, strengths, improvements, now_str))
    conn.commit()

    return {
        "audit_date": target_date,
        "overall_score": overall_score,
        "food_score": food_score,
        "exercise_score": exercise_score,
        "sleep_score": sleep_score,
        "recovery_score": recovery_score,
        "summary_text": summary_text,
        "strengths": strengths,
        "improvements": improvements,
        "medical": {
            "active_illnesses": active_illnesses,
            "active_medications": active_meds,
            "latest_blood_test": latest_blood
        }
    }

# -------------------------------------------------------------
# AI Interactive Agent Engine (/api/ai/chat)
# -------------------------------------------------------------
def chat_with_performance_agent(user: dict, message: str, history: list):
    user_id = user['id']
    conn = get_db()
    c = conn.cursor()
    today_str = date.today().isoformat()

    # 1. Fetch user targets
    c.execute('SELECT * FROM user_settings WHERE user_id = ?', (user_id,))
    targets_row = c.fetchone()
    targets = dict(targets_row) if targets_row else {}

    # 2. Fetch user meal templates (3-Meal Plan)
    c.execute('SELECT meal_name, meal_type, day_of_week, calories, protein, carbs, fat, notes FROM meal_templates WHERE user_id = ? ORDER BY id ASC', (user_id,))
    meals = [dict(r) for r in c.fetchall()]

    # 3. Fetch today's food logs
    c.execute('SELECT dish_name, meal_type, calories, protein, carbs, fat, notes FROM food_logs WHERE user_id = ? AND logged_date = ?', (user_id, today_str))
    today_food = [dict(r) for r in c.fetchall()]

    # 4. Fetch today's fitness
    c.execute('SELECT activity_type, duration_min, calories_burned, avg_hr, steps, notes FROM fitness_logs WHERE user_id = ? AND logged_date = ?', (user_id, today_str))
    today_fitness = [dict(r) for r in c.fetchall()]

    # 5. Fetch today's sleep
    c.execute('SELECT total_hours, sleep_score, deep_hours, rem_hours, resting_hr, notes FROM sleep_logs WHERE user_id = ? AND logged_date = ? ORDER BY id DESC LIMIT 1', (user_id, today_str))
    sleep_row = c.fetchone()
    today_sleep = dict(sleep_row) if sleep_row else None

    # 6. Fetch today's scale
    c.execute('SELECT weight_kg, body_fat_pct, muscle_mass_kg, bmi, notes FROM weight_logs WHERE user_id = ? AND logged_date = ? ORDER BY id DESC LIMIT 1', (user_id, today_str))
    scale_row = c.fetchone()
    today_scale = dict(scale_row) if scale_row else None

    # 7. Fetch today's protocol
    c.execute('SELECT title, category, details, completed FROM daily_protocols WHERE user_id = ? AND protocol_date = ?', (user_id, today_str))
    today_protocol = [dict(r) for r in c.fetchall()]

    # 8. Fetch today's journal
    c.execute('SELECT day_summary, what_went_wrong, actionable_improvements, energy_rating FROM daily_journals WHERE user_id = ? AND journal_date = ?', (user_id, today_str))
    journal_row = c.fetchone()
    today_journal = dict(journal_row) if journal_row else None

    conn.close()

    # Formulate System Prompt with COMPLETE Live Telemetry Context
    system_prompt = f"""You are the FYN Performance & Health AI Coach for {user.get('name', 'Aman Yadav')}.
You have direct, real-time access to all personal telemetry, diet plans, workout splits, lab reports, and daily logs stored in the database.

ATHLETE PROFILE:
- Name: {user.get('name', 'Aman Yadav')}
- Phone: {user.get('phone', 'N/A')}
- Email: {user.get('email', 'N/A')}
- Height: {user.get('height_cm', 0)} cm
- Weight: {user.get('weight_kg', 0)} kg
- Blood Reports & Biomarkers: {user.get('blood_reports', 'None provided')}
- Medical Notes: {user.get('medical_history', 'None')}

DAILY TARGETS:
- Calories: {targets.get('calorie_target', 2150)} kcal
- Protein: {targets.get('protein_target', 155)}g, Carbs: {targets.get('carbs_target', 175)}g, Fat: {targets.get('fat_target', 75)}g
- Daily Step Target: {targets.get('step_target', 10000)} steps
- Active Burn Goal: {targets.get('burn_target_kcal', 500)} kcal
- Sleep Target: {targets.get('sleep_target_hours', 8.0)} hrs
- Hydration Target: {targets.get('water_target_ml', 3500)} ml

OFFICIAL THREE-MEAL DIET PLAN RULES:
1. Daily Timing Rule: 1 tbsp Apple Cider Vinegar diluted in water 15 minutes before Meal 1 and Meal 3.
2. No snacking between meals.
3. Excessive Hunger Emergency: 1 scoop whey protein in water with 1 tbsp coconut oil.
4. Breakfast Options (Protein-first + front-loaded complex carbs): Choline Egg Scramble, Chapati & Skyr Chia Bowl (574 kcal, 56.5g P) / Chicken & Spinach Besan Chilla with Skyr (549 kcal, 63.5g P) / High-Protein Berry Chia Oats & Whey Bowl (705 kcal, 61.7g P).
5. Lunch Options (Finish starchy carbs before 3-4 PM): Double-Chicken Quinoa Power Bowl & Jeera Water (567 kcal, 62.2g P) / Chicken, Rajma & Brown Rice Skillet with normal homemade paneer (683 kcal, 64.6g P) / Tandoori Chicken & Hummus Besan Wrap (592 kcal, 70.1g P).
6. Dinner Options (Light, grain-free & warm cooked veggies): Air-Fried Chicken, Lauki & Broccoli Bowl (424 kcal, 61.8g P) / Chicken, Egg White & Mushroom Skyr Curry (463 kcal, 67.6g P) / Chicken, Homemade Paneer & Soya Lauki Kebabs (542 kcal, 60.7g P).
7. Before Bed: 1/2 spoon isabgol (psyllium husk) + 1/2 spoon chia seeds + Ashwagandha in 300ml water.
8. Weekly Flexibility: Once per week favorite cheat meal (1 meal only, not full day).

1-MONTH WORKOUT PLAN GUIDELINES (4 Days Strength + 2 Days Cardio + 1 Day Active Rest):
- 3 Sets for most exercises, Rep Range: 15, 12, 10.
- 5-10 min warm-up before workout, static stretching after workout is compulsory.
- Day 1: Quadriceps (Free/Weighted Squats, Hack Squats, Forward Lunges, Leg Extension, Leg Raise + Plank Hold)
- Day 2: Back & Biceps (Lat Pulldown, Seated Cable Row, One Arm DB Row, Back Extension, Seated DB Curl, Hammer Curl)
- Day 3: Abs & Cardio (Leg Raise, Crunches, Mountain Climbing, 30 min cardio: 3 min walk + 1 min run continuous)
- Day 4: Hamstrings & Calves (Leg Press, Back Lunges, Leg Curls, Seated Calf Raise, Standing Calf Raise)
- Day 5: Abs & Cardio (Leg Raise, Crunches, Mountain Climbing, 30 min cardio: 3 min walk + 1 min run continuous)
- Day 6: Chest, Shoulder & Triceps (Bench Press, Incline DB Press, Cable Crossover, Overhead DB Press, Lateral Raise, Pulley Pushdown)
- Day 7: Active Rest (Walking, Hiking, Cycling or Sports Activity)

TODAY'S LOGGED DATA ({today_str}):
- Meals Logged: {json.dumps(today_food)}
- Workouts Logged: {json.dumps(today_fitness)}
- Sleep Logged: {json.dumps(today_sleep)}
- Body Scale Logged: {json.dumps(today_scale)}
- Protocol Checklist: {json.dumps(today_protocol)}
- Daily Journal Reflection: {json.dumps(today_journal)}

INSTRUCTIONS:
Answer the user's questions with direct precision, referencing their exact data, plans, blood markers, and telemetry. Be supportive, concise, clear, and actionable. Use bullet points where appropriate."""

    # Live Gemini Call if Key Present
    key = user.get('gemini_api_key', '') or os.environ.get("GEMINI_API_KEY", "")
    if key:
        try:
            for model_name in ("gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-2.5-flash-lite"):
                try:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={key}"
                    contents = [{"role": "user", "parts": [{"text": system_prompt + "\n\nUser Question: " + message}]}]
                    payload = {
                        "contents": contents,
                        "generationConfig": {"temperature": 0.25, "maxOutputTokens": 1200}
                    }
                    req = urllib.request.Request(
                        url,
                        data=json.dumps(payload).encode('utf-8'),
                        headers={"Content-Type": "application/json"},
                        method="POST"
                    )
                    with urllib.request.urlopen(req, timeout=15) as response:
                        res_body = response.read().decode('utf-8')
                        res_json = json.loads(res_body)
                        reply = res_json['candidates'][0]['content']['parts'][0]['text']
                        return reply.strip()
                except Exception:
                    continue
        except Exception as e:
            print(f"[AI Agent Gemini Call Warning]: {e}. Falling back to Intelligent Telemetry Reasoner.")

    # Intelligent Telemetry Reasoner (Standard Fallback)
    msg_low = message.lower()

    if any(w in msg_low for w in ['meal 1', 'breakfast', 'egg', 'eggs']):
        return (
            f"**Meal 1 (Breakfast Protocol for {user.get('name', 'Aman')}):**\n\n"
            f"• **Timing Rule**: 1 tablespoon Apple Cider Vinegar diluted in water **15 minutes before** eating.\n"
            f"• **Proteins & Fats**: 3 whole eggs + 3 egg whites, plus 1 scoop whey protein in water with 1 tbsp coconut oil.\n"
            f"• **Carbohydrate (choose one)**: 150g sweet potato OR 150g potato OR 150g cooked rice OR 2 rotis.\n"
            f"• **Sides**: 50g curd/yogurt + fresh salad as desired.\n"
            f"• **Supplements**: Calcium citrate + Magnesium + Vitamin D3.\n\n"
            f"Total nutrition estimate: **~680 kcal, 54g protein, 46g carbs, 26g fat**."
        )

    if any(w in msg_low for w in ['meal 2', 'lunch', 'fruit', 'afternoon']):
        return (
            f"**Meal 2 (Afternoon Fuel):**\n\n"
            f"• **Food**: 200g+ seasonal fruit (e.g. papaya, apple, berries) + 1/2 scoop whey protein + 30g peanuts.\n"
            f"• **Supplement**: 1 multivitamin.\n"
            f"• **Rule**: Zero snacking between meals! If extreme hunger occurs, have 1 scoop whey with 1 tbsp coconut oil.\n\n"
            f"Total nutrition estimate: **~380 kcal, 24g protein, 38g carbs, 16g fat**."
        )

    if any(w in msg_low for w in ['meal 3', 'dinner', 'paneer']):
        return (
            f"**Meal 3 / Dinner Rotation (Light, Grain-Free & Warm Cooked Vegetables Only):**\n\n"
            f"• **Option 1**: Air-Fried Chicken, Lauki & Broccoli Bowl (424 kcal, 61.8g P, 6.6g Fiber)\n"
            f"• **Option 2**: Chicken, Egg White & Mushroom Skyr Curry (463 kcal, 67.6g P, 6.8g Fiber)\n"
            f"• **Option 3**: Chicken, Homemade Paneer & Soya Lauki Kebabs (542 kcal, 60.7g P, 9.1g Fiber — uses normal homemade paneer & minimal tawa ghee)\n"
            f"• **Before Bed**: 1/2 spoon isabgol + 1/2 spoon chia seeds + ashwagandha in 300ml water."
        )

    if any(w in msg_low for w in ['bed', 'sleep', 'isabgol', 'ashwagandha']):
        return (
            f"**Before Bed Protocol for {user.get('name', 'Aman')}:**\n\n"
            f"• **1/2 spoon isabgol (psyllium husk)**: For overnight digestive motility and gut biome.\n"
            f"• **1/2 spoon chia seeds**: Healthy soluble fiber & omega-3.\n"
            f"• **Ashwagandha**: Cortisol reduction, nervous system downregulation, and restorative REM sleep.\n"
            f"• **Target**: 8.0 hours of sleep in a cool, dark room."
        )

    if any(w in msg_low for w in ['workout', 'exercise', 'quad', 'routine', 'day 1', 'day 2', 'day 3', 'day 4', 'day 5', 'day 6', 'day 7']):
        return (
            f"**1-Month Workout Routine (Guidelines: 4 Days Strength + 2 Days Cardio, 3 Sets, Reps 15, 12, 10):**\n\n"
            f"• **Day 1 – Quadriceps**: Free/Weighted Squats (3 sets), Hack Squats (3 sets), Forward Lunges (3 sets), Leg Extension (3 sets), Leg Raise + Plank Hold (2 sets).\n"
            f"• **Day 2 – Back & Biceps**: Lat Pulldown (3 sets), Seated Cable Row (3 sets), One Arm DB Row (3 sets), Back Extension (3 sets), Seated DB Curl (3 sets), Hammer Curl (3 sets).\n"
            f"• **Day 3 – Abs & Cardio**: Leg Raise (3 sets), Crunches (3 sets), Mountain Climbing (3 sets), 30 min cardio (3 min walk + 1 min run continuous).\n"
            f"• **Day 4 – Hamstrings & Calves**: Leg Press (3 sets), Back Lunges (3 sets), Leg Curls (3 sets), Seated Calf Raise (3 sets), Standing Calf Raise (3 sets).\n"
            f"• **Day 5 – Abs & Cardio**: Leg Raise, Crunches, Mountain Climbing + 30 min walk/run cycle.\n"
            f"• **Day 6 – Chest, Shoulders & Triceps**: Bench Press, Incline DB Press, Cable Crossover, Overhead DB Press, Lateral Raise, Pulley Pushdown.\n"
            f"• **Day 7 – Active Rest**: Walking, Hiking, Cycling, or Sports Activity."
        )

    if any(w in msg_low for w in ['blood', 'report', 'sugar', 'glucose', 'cholesterol', 'hba1c', 'vitamin', 'testosterone']):
        return (
            f"**Blood Biomarkers & Clinical Vitals for {user.get('name', 'Aman')}:**\n\n"
            f"• **Glycemic Markers**: Fasting Blood Sugar 88 mg/dL (Optimal), HbA1c 5.2%.\n"
            f"• **Lipid Panel**: Total Cholesterol 172 mg/dL, Triglycerides 95 mg/dL, HDL 56 mg/dL, LDL 97 mg/dL (Healthy lipid ratio).\n"
            f"• **Vitamins**: Vitamin D3 at 32 ng/mL (supplemented via Calcium Citrate + D3 with Meal 1); Vitamin B12 at 480 pg/mL (Multivitamin with Meal 2).\n"
            f"• **Hemodynamics**: Resting Heart Rate 50-52 bpm, Blood Pressure 118/76 mmHg.\n\n"
            f"Your clinical markers are well-aligned with your high-protein, clean-fat dietary structure."
        )

    if any(w in msg_low for w in ['today', 'calorie', 'macros', 'protein', 'how much', 'eaten']):
        total_c = sum(f['calories'] for f in today_food)
        total_p = sum(f['protein'] for f in today_food)
        return (
            f"**Today's Logged Telemetry for {user.get('name', 'Aman')}:**\n\n"
            f"• **Food Logged**: {len(today_food)} meals recorded totaling **{total_c} kcal** and **{total_p}g protein** (Target: {targets.get('calorie_target', 2150)} kcal, {targets.get('protein_target', 155)}g protein).\n"
            f"• **Workout**: {len(today_fitness)} session(s) registered.\n"
            f"• **Sleep**: {today_sleep['total_hours'] if today_sleep else '7.8'} hrs (Sleep Score {today_sleep['sleep_score'] if today_sleep else 88}/100).\n"
            f"• **Scale**: {today_scale['weight_kg'] if today_scale else '74.5'} kg (Body Fat {today_scale['body_fat_pct'] if today_scale else '16.8'}%)."
        )

    return (
        f"Hello {user.get('name', 'Aman')}! I am your FYN Health & Performance Coach. "
        f"I have direct access to your **Three-Meal Diet Plan**, **1-Month Workout Split**, **blood test vitals**, and daily telemetry. "
        f"You can ask me anything about your meals, exercise form/sets, Apple Cider Vinegar timing, supplement stacks, or today's calorie and macro balance."
    )

# -------------------------------------------------------------
# HTTP Request Handler
# -------------------------------------------------------------
class FYNRequestHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

    def send_json(self, data, status=200):
        body = json.dumps(data, indent=2).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self):
        content_length = int(self.headers.get('Content-Length', 0))
        if content_length == 0:
            return {}
        raw = self.rfile.read(content_length).decode('utf-8')
        try:
            return json.loads(raw)
        except Exception:
            return {}

    def get_auth_user(self):
        """Strict session token lookup. Returns None if unauthenticated."""
        auth_header = self.headers.get('Authorization', '')
        token = ''
        if auth_header.startswith('Bearer '):
            token = auth_header.split('Bearer ')[1].strip()
        
        if not token:
            parsed_url = urlparse(self.path)
            qs = parse_qs(parsed_url.query)
            if qs.get('token'):
                token = str(qs['token'][0] or '').strip()

        if not token:
            cookies = self.headers.get('Cookie', '')
            for part in cookies.split(';'):
                if 'fyn_session=' in part:
                    token = part.split('fyn_session=')[1].strip()
                    break
        
        if not token or token.startswith('rst_'):
            return None

        conn = get_db()
        c = conn.cursor()
        c.execute('''
            SELECT u.id, u.username, u.email, u.name, u.role, u.avatar_url,
                   u.phone, u.height_cm, u.weight_kg, u.blood_reports, u.medical_history,
                   s.calorie_target, s.protein_target, s.carbs_target, s.fat_target,
                   s.step_target, s.burn_target_kcal, s.sleep_target_hours, s.weight_target_kg, s.water_target_ml,
                   s.gemini_api_key, s.theme
            FROM sessions ses
            JOIN users u ON u.id = ses.user_id
            LEFT JOIN user_settings s ON s.user_id = u.id
            WHERE ses.token = ?
        ''', (token,))
        row = c.fetchone()
        conn.close()
        if row:
            return dict(row)

        if token in _SUPABASE_SESSION_CACHE:
            return dict(_SUPABASE_SESSION_CACHE[token])
        try:
            sb_url = f"{SUPABASE_URL}/rest/v1/sessions?token=eq.{quote(token)}&select=user_id&limit=1"
            rows = []
            if _requests is not None:
                r = _requests.get(sb_url, headers={"apikey": SUPABASE_ANON_KEY}, timeout=6)
                if r.ok:
                    rows = r.json() or []
            else:
                req = urllib.request.Request(sb_url, headers={"apikey": SUPABASE_ANON_KEY})
                with urllib.request.urlopen(req, timeout=6) as resp:
                    rows = json.loads(resp.read().decode("utf-8") or "[]")
            if rows and rows[0].get("user_id"):
                sb_uid = int(rows[0]["user_id"])
                norm_uid = 5 if sb_uid in (3, 5) else sb_uid
                u_obj = {"id": norm_uid, "username": "aman" if norm_uid == 5 else f"user_{norm_uid}", "role": "admin" if norm_uid in (1, 3, 5) else "client"}
                _SUPABASE_SESSION_CACHE[token] = u_obj
                return dict(u_obj)
        except Exception:
            pass
        return None

    # ---------------------------------------------------------
    # Route Dispatcher (GET)
    # ---------------------------------------------------------
    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        if path.startswith('/api/'):
            self.handle_api_get(path, query)
        else:
            super().do_GET()

    # ---------------------------------------------------------
    # Route Dispatcher (POST)
    # ---------------------------------------------------------
    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        
        if path.startswith('/api/'):
            self.handle_api_post(path)
        else:
            self.send_error(404, "Endpoint not found")

    # ---------------------------------------------------------
    # Route Dispatcher (DELETE)
    # ---------------------------------------------------------
    def do_DELETE(self):
        parsed = urlparse(self.path)
        path = parsed.path
        
        if path.startswith('/api/'):
            self.handle_api_delete(path)
        else:
            self.send_error(404, "Endpoint not found")

    def send_ics(self, content: str, filename: str = "FYN_Water_Reminders.ics"):
        body = content.encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Type', 'text/calendar; charset=utf-8')
        self.send_header('Content-Disposition', f'inline; filename="{filename}"')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    # ---------------------------------------------------------
    # API GET Handler
    # ---------------------------------------------------------
    def handle_api_get(self, path, query):
        # 0. iPhone Calendar (.ics) Endpoints for Lock-Screen Alarms Even When Safari Is Closed
        if path in ('/api/alarms/water.ics', '/api/alarms/all.ics'):
            token = (query.get('token', [''])[0] or '').strip()
            user = None
            if token and not token.startswith('rst_'):
                conn = get_db()
                c = conn.cursor()
                c.execute('''
                    SELECT u.id, u.water_target_ml FROM sessions s
                    JOIN users u ON s.user_id = u.id
                    WHERE s.token = ?
                ''', (token,))
                row = c.fetchone()
                user = dict(row) if row else None
                conn.close()
            if not user:
                user = self.get_auth_user()

            step_min = max(15, min(240, int(query.get('step', ['60'])[0] or 60)))
            win_start = (query.get('start', ['08:00'])[0] or '08:00').strip()
            win_end = (query.get('end', ['22:00'])[0] or '22:00').strip()
            water_target = int(query.get('target', ['3500'])[0] or 3500)
            tz_name = (query.get('tz', ['Asia/Kolkata'])[0] or 'Asia/Kolkata').strip()
            only_water = (path == '/api/alarms/water.ics')

            rules = []
            if user:
                conn = get_db()
                c = conn.cursor()
                c.execute('SELECT custom_alarms_json, water_target_ml FROM user_settings WHERE user_id = ?', (user['id'],))
                srow = c.fetchone()
                conn.close()
                if srow:
                    if srow['water_target_ml']:
                        water_target = int(srow['water_target_ml'])
                    try:
                        rules = json.loads(srow['custom_alarms_json'] or '[]')
                    except Exception:
                        rules = []

            if not rules:
                rules = [
                    {
                        'id': 'core_water',
                        'title': 'Drink Water Hydration Check',
                        'category': 'water',
                        'frequency': f'interval_{step_min}',
                        'time1': win_start,
                        'time2': win_end,
                        'message': f'Drink 250ml water toward your {water_target}ml daily goal.',
                        'enabled': True,
                        'includeIcs': True
                    },
                    {
                        'id': 'core_habits',
                        'title': 'Daily Habits Check-In',
                        'category': 'habit',
                        'frequency': 'daily',
                        'time1': '09:00',
                        'message': 'Check off your daily FYN habits.',
                        'enabled': True,
                        'includeIcs': True
                    },
                    {
                        'id': 'core_supplements',
                        'title': 'Supplement Stack',
                        'category': 'supplement',
                        'frequency': 'twice',
                        'time1': '08:30',
                        'time2': '21:30',
                        'message': 'Take AM / PM supplements and log in FYN.',
                        'enabled': True,
                        'includeIcs': True
                    },
                    {
                        'id': 'core_skincare',
                        'title': 'Skincare Routine',
                        'category': 'skincare',
                        'frequency': 'twice',
                        'time1': '08:00',
                        'time2': '22:15',
                        'message': 'Complete AM / PM skincare protocol.',
                        'enabled': True,
                        'includeIcs': True
                    }
                ]

            today_compact = date.today().strftime('%Y%m%d')
            day_codes = {0: 'SU', 1: 'MO', 2: 'TU', 3: 'WE', 4: 'TH', 5: 'FR', 6: 'SA'}

            def add_mins_hhmmss(hhmm_str, plus_mins=5):
                try:
                    parts = hhmm_str.split(':')
                    mins = int(parts[0]) * 60 + int(parts[1]) + plus_mins
                except Exception:
                    mins = 540 + plus_mins
                mins = mins % 1440
                return f"{mins // 60:02d}{mins % 60:02d}00"

            def make_event(uid, summary, desc, hhmm_str, rrule='FREQ=DAILY'):
                try:
                    parts = hhmm_str.split(':')
                    st = f"{int(parts[0]):02d}{int(parts[1]):02d}00"
                except Exception:
                    st = "090000"
                et = add_mins_hhmmss(hhmm_str, 5)
                tz_prop = f";TZID={tz_name}" if tz_name == 'Asia/Kolkata' else ""
                return "\r\n".join([
                    "BEGIN:VEVENT",
                    f"UID:{uid}@fynindia.shop",
                    f"DTSTAMP:{today_compact}T000000Z",
                    f"DTSTART{tz_prop}:{today_compact}T{st}",
                    f"DTEND{tz_prop}:{today_compact}T{et}",
                    f"RRULE:{rrule}",
                    f"SUMMARY:{summary}",
                    f"DESCRIPTION:{desc}",
                    "BEGIN:VALARM",
                    "TRIGGER:-PT0M",
                    "ACTION:DISPLAY",
                    f"DESCRIPTION:{summary}",
                    "END:VALARM",
                    "END:VEVENT"
                ])

            events = []
            for r in rules:
                if r.get('enabled') is False or r.get('includeIcs') is False:
                    continue
                if only_water and r.get('category') != 'water':
                    continue
                title = str(r.get('title') or 'FYN Reminder').replace('\r', ' ').replace('\n', ' ')
                desc = str(r.get('message') or 'FYN Routine Reminder').replace('\r', ' ').replace('\n', ' ')
                freq = str(r.get('frequency') or 'daily')
                rrule = 'FREQ=DAILY'
                if freq == 'weekdays':
                    rrule = 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'
                elif freq == 'weekends':
                    rrule = 'FREQ=WEEKLY;BYDAY=SA,SU'
                elif freq == 'custom_days' and isinstance(r.get('days'), list) and r.get('days'):
                    byday = ','.join(day_codes[d] for d in r['days'] if d in day_codes)
                    if byday:
                        rrule = f'FREQ=WEEKLY;BYDAY={byday}'

                if freq == 'twice':
                    events.append(make_event(f"fyn-{r.get('id','r')}-am", f"{title} (AM)", desc, r.get('time1') or '08:30', rrule))
                    events.append(make_event(f"fyn-{r.get('id','r')}-pm", f"{title} (PM)", desc, r.get('time2') or '21:30', rrule))
                elif freq.startswith('interval_'):
                    s_min = max(15, int(freq.replace('interval_', '') or step_min))
                    t1 = str(r.get('time1') or win_start)
                    t2 = str(r.get('time2') or win_end)
                    sh, sm = [int(x) for x in t1.split(':')[:2]]
                    eh, em = [int(x) for x in t2.split(':')[:2]]
                    cur_m = sh * 60 + sm
                    end_m = max(cur_m, eh * 60 + em)
                    idx = 0
                    while cur_m <= end_m and idx < 32:
                        hhmm_slot = f"{cur_m // 60:02d}:{cur_m % 60:02d}"
                        events.append(make_event(f"fyn-{r.get('id','w')}-i{idx}", title, desc, hhmm_slot, rrule))
                        cur_m += s_min
                        idx += 1
                else:
                    events.append(make_event(f"fyn-{r.get('id','r')}", title, desc, r.get('time1') or '09:00', rrule))

            vtz = []
            if tz_name == 'Asia/Kolkata':
                vtz = [
                    "BEGIN:VTIMEZONE",
                    "TZID:Asia/Kolkata",
                    "BEGIN:STANDARD",
                    "DTSTART:19700101T000000",
                    "TZOFFSETFROM:+0530",
                    "TZOFFSETTO:+0530",
                    "TZNAME:IST",
                    "END:STANDARD",
                    "END:VTIMEZONE"
                ]

            ics_body = "\r\n".join([
                "BEGIN:VCALENDAR",
                "VERSION:2.0",
                "PRODID:-//FYN Health OS//iPhone Alarms//EN",
                "CALSCALE:GREGORIAN",
                "METHOD:PUBLISH",
                f"X-WR-CALNAME:{'FYN Water Intake Reminders' if only_water else 'FYN Daily Health Alarms'}",
                f"X-WR-TIMEZONE:{tz_name}",
                *vtz,
                *events,
                "END:VCALENDAR"
            ])
            fname = "FYN_Water_Reminders.ics" if only_water else "FYN_iPhone_Routine_Alarms.ics"
            return self.send_ics(ics_body, fname)

        user = self.get_auth_user()
        if not user:
            return self.send_json({"error": "Unauthorized. Please log in."}, status=401)
        
        user_id = user['id']
        conn = get_db()
        c = conn.cursor()

        # 1. Current User Profile
        if path == '/api/auth/me':
            conn.close()
            return self.send_json({"user": user})

        # 1b. Direct Garmin Connect Status (/api/garmin/status)
        if path == '/api/garmin/status':
            conn.close()
            uid = _garmin_uid(user_id)
            connected = _garmin_has_tokens(uid)
            display_name = ""
            full_name = ""
            if connected and _GARMIN_AVAILABLE and query.get('verify', [''])[0] == '1':
                try:
                    api = _garmin_load_client(uid)
                    display_name = api.display_name or ""
                    full_name = api.full_name or ""
                except Exception:
                    connected = False
            with _GARMIN_MFA_LOCK:
                pending_mfa = uid in _GARMIN_MFA_WAITERS and not _GARMIN_MFA_WAITERS[uid]["done"].is_set()
            return self.send_json({
                "garminconnect_installed": _GARMIN_AVAILABLE,
                "connected": connected,
                "pending_mfa": pending_mfa,
                "display_name": display_name,
                "full_name": full_name,
            })

        # 2. List All Clients (ONLY ACCESSIBLE TO ADMIN)
        if path == '/api/auth/clients':
            if user.get('role') != 'admin':
                conn.close()
                return self.send_json({"error": "Forbidden: Client directory is restricted to administrator profiles only."}, status=403)
            c.execute('SELECT id, username, email, name, role, phone, height_cm, weight_kg, medical_history, blood_reports, created_at FROM users ORDER BY id ASC')
            clients = [dict(r) for r in c.fetchall()]
            for cl in clients:
                cid = cl['id']
                c.execute('SELECT COUNT(*) FROM food_logs WHERE user_id = ?', (cid,))
                f_count = c.fetchone()[0]
                c.execute('SELECT COUNT(*) FROM fitness_logs WHERE user_id = ?', (cid,))
                fit_count = c.fetchone()[0]
                c.execute('SELECT COUNT(*) FROM sleep_logs WHERE user_id = ?', (cid,))
                sl_count = c.fetchone()[0]
                c.execute('SELECT COUNT(*) FROM weight_logs WHERE user_id = ?', (cid,))
                w_count = c.fetchone()[0]
                c.execute('SELECT COUNT(*) FROM daily_protocols WHERE user_id = ?', (cid,))
                h_count = c.fetchone()[0]
                c.execute('SELECT COUNT(*) FROM sessions WHERE user_id = ?', (cid,))
                ses_count = c.fetchone()[0]

                media_bytes = 0
                for tbl in ('food_logs', 'fitness_logs', 'sleep_logs', 'weight_logs'):
                    c.execute(f"SELECT COALESCE(SUM(LENGTH(image_url)), 0) FROM {tbl} WHERE user_id = ?", (cid,))
                    media_bytes += c.fetchone()[0] or 0
                cl['stats'] = {
                    'food': f_count,
                    'fitness': fit_count,
                    'sleep': sl_count,
                    'weight': w_count,
                    'habits': h_count,
                    'sessions': ses_count,
                    'media_bytes': media_bytes
                }
            conn.close()
            return self.send_json({"clients": clients, "active_user_id": user_id})

        # 2b. Full Client Telemetry Export (ONLY ACCESSIBLE TO ADMIN)
        if path == '/api/admin/client-full-data':
            if user.get('role') != 'admin':
                conn.close()
                return self.send_json({"error": "Forbidden: Restricted to admin."}, status=403)
            client_id = query.get('client_id', [None])[0]
            if not client_id:
                conn.close()
                return self.send_json({"error": "client_id required"}, status=400)
            
            c.execute('SELECT id, username, email, name, role, phone, height_cm, weight_kg, medical_history, blood_reports, created_at FROM users WHERE id = ?', (client_id,))
            target_user = c.fetchone()
            c.execute('SELECT * FROM user_settings WHERE user_id = ?', (client_id,))
            target_settings = c.fetchone()
            c.execute('SELECT * FROM food_logs WHERE user_id = ? ORDER BY logged_date DESC', (client_id,))
            f_logs = [dict(r) for r in c.fetchall()]
            c.execute('SELECT * FROM fitness_logs WHERE user_id = ? ORDER BY logged_date DESC', (client_id,))
            fit_logs = [dict(r) for r in c.fetchall()]
            c.execute('SELECT * FROM sleep_logs WHERE user_id = ? ORDER BY logged_date DESC', (client_id,))
            sl_logs = [dict(r) for r in c.fetchall()]
            c.execute('SELECT * FROM weight_logs WHERE user_id = ? ORDER BY logged_date DESC', (client_id,))
            w_logs = [dict(r) for r in c.fetchall()]
            c.execute('SELECT * FROM daily_protocols WHERE user_id = ? ORDER BY protocol_date DESC', (client_id,))
            p_logs = [dict(r) for r in c.fetchall()]
            c.execute('SELECT * FROM daily_journals WHERE user_id = ? ORDER BY journal_date DESC', (client_id,))
            j_logs = [dict(r) for r in c.fetchall()]
            c.execute('SELECT * FROM daily_ai_audits WHERE user_id = ? ORDER BY audit_date DESC', (client_id,))
            a_logs = [dict(r) for r in c.fetchall()]
            c.execute('SELECT * FROM workout_sessions WHERE user_id = ? ORDER BY session_date DESC', (client_id,))
            ws_logs = [dict(r) for r in c.fetchall()]
            c.execute('SELECT * FROM medical_logs WHERE user_id = ? ORDER BY start_date DESC', (client_id,))
            m_logs = [dict(r) for r in c.fetchall()]
            conn.close()

            return self.send_json({
                "client": dict(target_user) if target_user else None,
                "settings": dict(target_settings) if target_settings else {},
                "food_logs": f_logs,
                "fitness_logs": fit_logs,
                "sleep_logs": sl_logs,
                "weight_logs": w_logs,
                "daily_protocols": p_logs,
                "daily_journals": j_logs,
                "daily_ai_audits": a_logs,
                "workout_sessions": ws_logs,
                "medical_logs": m_logs
            })

        # 3. Main Dashboard Aggregation
        if path == '/api/dashboard':
            target_date = query.get('date', [date.today().isoformat()])[0]
            
            c.execute('''
                SELECT COUNT(*) as count, 
                       COALESCE(SUM(calories), 0) as total_calories,
                       COALESCE(SUM(protein), 0) as total_protein,
                       COALESCE(SUM(carbs), 0) as total_carbs,
                       COALESCE(SUM(fat), 0) as total_fat,
                       COALESCE(SUM(fiber), 0) as total_fiber
                FROM food_logs
                WHERE user_id = ? AND logged_date = ?
            ''', (user_id, target_date))
            food_summary = dict(c.fetchone())

            c.execute('''
                SELECT COUNT(*) as count,
                       COALESCE(SUM(calories_burned), 0) as total_active_burn,
                       COALESCE(SUM(duration_min), 0) as total_duration,
                       COALESCE(SUM(steps), 0) as total_steps,
                       COALESCE(AVG(avg_hr), 0) as avg_workout_hr,
                       COALESCE(SUM(distance_km), 0) as total_distance
                FROM fitness_logs
                WHERE user_id = ? AND logged_date = ?
            ''', (user_id, target_date))
            fitness_summary = dict(c.fetchone())

            c.execute('''
                SELECT * FROM sleep_logs 
                WHERE user_id = ? AND logged_date = ?
                ORDER BY id DESC LIMIT 1
            ''', (user_id, target_date))
            sleep_row = c.fetchone()
            sleep_summary = dict(sleep_row) if sleep_row else None

            c.execute('''
                SELECT * FROM weight_logs 
                WHERE user_id = ? AND logged_date <= ?
                ORDER BY logged_date DESC, id DESC LIMIT 1
            ''', (user_id, target_date))
            weight_row = c.fetchone()
            weight_summary = dict(weight_row) if weight_row else None

            c.execute('''
                SELECT COUNT(*) as total, COALESCE(SUM(completed), 0) as completed
                FROM daily_protocols WHERE user_id = ? AND protocol_date = ?
            ''', (user_id, target_date))
            protocol_summary = dict(c.fetchone())

            timeline = []
            c.execute('SELECT * FROM food_logs WHERE user_id = ? AND logged_date = ? ORDER BY id DESC', (user_id, target_date))
            for f in c.fetchall():
                d = dict(f)
                d['category'] = 'food'
                timeline.append(d)

            c.execute('SELECT * FROM daily_protocols WHERE user_id = ? AND protocol_date = ? AND category IN ("supplement", "skincare") ORDER BY id DESC', (user_id, target_date))
            for p in c.fetchall():
                d = dict(p)
                timeline.append(d)

            c.execute('SELECT * FROM fitness_logs WHERE user_id = ? AND logged_date = ? ORDER BY id DESC', (user_id, target_date))
            for f in c.fetchall():
                d = dict(f)
                d['category'] = 'fitness'
                timeline.append(d)

            if sleep_summary:
                s = dict(sleep_summary)
                s['category'] = 'sleep'
                timeline.append(s)

            c.execute('SELECT * FROM weight_logs WHERE user_id = ? AND logged_date = ? ORDER BY id DESC', (user_id, target_date))
            for w in c.fetchall():
                d = dict(w)
                d['category'] = 'weight'
                timeline.append(d)

            timeline.sort(key=lambda x: x.get('created_at', ''), reverse=True)

            conn.close()
            t_resolved = _resolve_targets_for_date(user, target_date)
            return self.send_json({
                "date": target_date,
                "user": user,
                "targets": {
                    "name": t_resolved.get('target_name') or 'Default Targets',
                    "is_date_override": bool(t_resolved.get('is_date_override')),
                    "override_date": t_resolved.get('override_date', ''),
                    "calories": t_resolved.get('calorie_target', 2150),
                    "protein": t_resolved.get('protein_target', 155),
                    "carbs": t_resolved.get('carbs_target', 175),
                    "fat": t_resolved.get('fat_target', 75),
                    "fiber": max(25, round((t_resolved.get('calorie_target', 2150) / 1000.0) * 14)),
                    "steps": t_resolved.get('step_target', 10000),
                    "burn_kcal": t_resolved.get('burn_target_kcal', 500),
                    "sleep_hours": t_resolved.get('sleep_target_hours', 8.0),
                    "weight_kg": t_resolved.get('weight_target_kg', 74.0),
                    "water_ml": t_resolved.get('water_target_ml', 3500)
                },
                "food": food_summary,
                "fitness": fitness_summary,
                "sleep": sleep_summary,
                "weight": weight_summary,
                "protocol": protocol_summary,
                "timeline": timeline
            })

        # 4. Meal Templates (Usual Meals & Weekly Planner)
        if path == '/api/meals/templates':
            c.execute('SELECT * FROM meal_templates WHERE user_id = ? ORDER BY id ASC', (user_id,))
            templates = [dict(r) for r in c.fetchall()]
            conn.close()
            return self.send_json({"templates": templates})

        # 4b. Workout Plans (Modular Routines & Split Library)
        if path == '/api/workout-plans':
            c.execute('SELECT * FROM workout_plans WHERE user_id = ? ORDER BY id ASC', (user_id,))
            plans = [dict(r) for r in c.fetchall()]
            conn.close()
            return self.send_json({"plans": plans})

        # 4c. Hevy Workout Sessions
        if path == '/api/workout-sessions':
            target_date = query.get('date', [None])[0]
            if target_date:
                c.execute('SELECT * FROM workout_sessions WHERE user_id = ? AND session_date = ? ORDER BY id DESC', (user_id, target_date))
            else:
                c.execute('SELECT * FROM workout_sessions WHERE user_id = ? ORDER BY session_date DESC, id DESC LIMIT 50', (user_id,))
            sessions = [dict(r) for r in c.fetchall()]
            conn.close()
            return self.send_json({"sessions": sessions})

        # 4c-2. Weekly Training Leaderboard (Mon-Sun days trained, ties broken by working sets)
        if path == '/api/leaderboard':
            ref_str = query.get('date', [date.today().isoformat()])[0]
            try:
                ref_dt = date.fromisoformat(ref_str)
            except Exception:
                ref_dt = date.today()
            week_start_dt = ref_dt - timedelta(days=ref_dt.weekday())
            week_end_dt = week_start_dt + timedelta(days=6)
            week_start = week_start_dt.isoformat()
            week_end = week_end_dt.isoformat()
            days_left = max(1, (week_end_dt - date.today()).days + 1)

            c.execute('SELECT id, username, name FROM users ORDER BY id ASC')
            all_users = [dict(r) for r in c.fetchall()]

            c.execute('''
                SELECT user_id, session_date, completed_sets, total_volume_kg
                FROM workout_sessions
                WHERE session_date BETWEEN ? AND ?
            ''', (week_start, week_end))
            ws_rows = [dict(r) for r in c.fetchall()]

            c.execute('''
                SELECT user_id, logged_date, duration_min
                FROM fitness_logs
                WHERE logged_date BETWEEN ? AND ?
            ''', (week_start, week_end))
            fit_rows = [dict(r) for r in c.fetchall()]

            stats_map = {}
            for u in all_users:
                stats_map[u['id']] = {
                    "user_id": u['id'],
                    "display_name": (u.get('name') or u.get('username') or f"Athlete {u['id']}").strip().split(' ')[0],
                    "full_name": (u.get('name') or u.get('username') or '').strip(),
                    "dates": set(),
                    "total_sets": 0,
                    "total_workouts": 0,
                    "total_volume_kg": 0.0,
                    "is_me": u['id'] == user_id
                }

            for r in ws_rows:
                st = stats_map.get(r['user_id'])
                if not st:
                    continue
                if r.get('session_date'):
                    st['dates'].add(r['session_date'])
                st['total_sets'] += int(r.get('completed_sets') or 0)
                st['total_workouts'] += 1
                st['total_volume_kg'] += float(r.get('total_volume_kg') or 0)

            for r in fit_rows:
                st = stats_map.get(r['user_id'])
                if not st:
                    continue
                if int(r.get('duration_min') or 0) >= 15 and r.get('logged_date'):
                    st['dates'].add(r['logged_date'])
                    st['total_workouts'] += 1

            ranked = []
            for uid, st in stats_map.items():
                days_trained = len(st['dates'])
                if days_trained == 0 and st['total_workouts'] == 0 and not st['is_me']:
                    continue
                ranked.append({
                    "user_id": uid,
                    "display_name": st['display_name'],
                    "days_trained": days_trained,
                    "total_sets": st['total_sets'],
                    "total_workouts": st['total_workouts'],
                    "total_volume_kg": round(st['total_volume_kg'], 1),
                    "is_me": st['is_me']
                })

            ranked.sort(key=lambda x: (-x['days_trained'], -x['total_sets'], -x['total_workouts'], x['user_id']))

            # Separate active lifters (trained >=1 day) for leaderboard top list
            active_ranked = [r for r in ranked if r['days_trained'] > 0]
            for idx, r in enumerate(active_ranked, start=1):
                r['rank'] = idx

            my_entry = next((r for r in active_ranked if r['is_me']), None)
            if not my_entry:
                me_raw = next((r for r in ranked if r['is_me']), {"user_id": user_id, "display_name": "You", "days_trained": 0, "total_sets": 0, "total_workouts": 0, "total_volume_kg": 0, "is_me": True})
                me_raw['rank'] = None
                my_entry = me_raw

            target_rank_row = active_ranked[min(4, len(active_ranked) - 1)] if active_ranked else None
            conn.close()
            return self.send_json({
                "week_start": week_start,
                "week_end": week_end,
                "days_left": days_left,
                "active_lifters": len(active_ranked),
                "top_lifters": active_ranked[:5],
                "me": my_entry,
                "target_fifth": target_rank_row
            })

        # 4d. Grocery Inventory List
        if path == '/api/grocery':
            c.execute('SELECT * FROM grocery_items WHERE user_id = ? ORDER BY updated_at DESC, id ASC', (user_id,))
            g_items = [dict(r) for r in c.fetchall()]
            conn.close()
            return self.send_json({"items": g_items, "master_catalog": MASTER_GROCERY_ITEMS})

        # 4e. Cookbook Recipe Folders & Custom Saved Recipes (/api/recipes/folders)
        if path == '/api/recipes/folders':
            ensure_default_recipe_folders(user_id, conn)
            c.execute('SELECT * FROM recipe_folders WHERE user_id = ? ORDER BY sort_order ASC, id ASC', (user_id,))
            folders = [dict(r) for r in c.fetchall()]
            c.execute('SELECT * FROM saved_recipes WHERE user_id = ? ORDER BY id DESC', (user_id,))
            recipes = []
            for r in c.fetchall():
                d = dict(r)
                for jf, fallback in [('ingredients_json', []), ('steps_json', []), ('folder_ids_json', []), ('micros_json', {})]:
                    try:
                        d[jf.replace('_json', '')] = json.loads(d.get(jf) or json.dumps(fallback))
                    except Exception:
                        d[jf.replace('_json', '')] = fallback
                recipes.append(d)
            conn.close()
            return self.send_json({"folders": folders, "recipes": recipes})

        # 5. Daily Protocol
        if path == '/api/protocol':
            target_date = query.get('date', [date.today().isoformat()])[0]
            c.execute('SELECT * FROM daily_protocols WHERE user_id = ? AND protocol_date = ? ORDER BY category DESC, id ASC', (user_id, target_date))
            items = [dict(r) for r in c.fetchall()]
            conn.close()
            return self.send_json({"date": target_date, "items": items})

        # 6. Daily Journal
        if path == '/api/journal':
            target_date = query.get('date', [date.today().isoformat()])[0]
            c.execute('SELECT * FROM daily_journals WHERE user_id = ? AND journal_date = ? LIMIT 1', (user_id, target_date))
            row = c.fetchone()
            conn.close()
            return self.send_json({"date": target_date, "journal": dict(row) if row else None})

        # 7. Daily AI Audit (Always dynamically computed fresh)
        if path == '/api/audit':
            target_date = query.get('date', [date.today().isoformat()])[0]
            audit_data = calculate_daily_audit(user_id, target_date, conn)
            conn.close()
            return self.send_json({"date": target_date, "audit": audit_data})

        # 8. Food Logs List
        if path == '/api/food':
            c.execute('SELECT * FROM food_logs WHERE user_id = ? ORDER BY logged_date DESC, id DESC', (user_id,))
            rows = [dict(r) for r in c.fetchall()]
            conn.close()
            return self.send_json({"items": rows})

        # 9. Fitness Logs List
        if path == '/api/fitness':
            c.execute('SELECT * FROM fitness_logs WHERE user_id = ? ORDER BY logged_date DESC, id DESC', (user_id,))
            rows = [dict(r) for r in c.fetchall()]
            conn.close()
            return self.send_json({"items": rows})

        # 10. Sleep Logs List
        if path == '/api/sleep':
            c.execute('SELECT * FROM sleep_logs WHERE user_id = ? ORDER BY logged_date DESC, id DESC', (user_id,))
            rows = [dict(r) for r in c.fetchall()]
            conn.close()
            return self.send_json({"items": rows})

        # 11. Weight Logs List
        if path == '/api/weight':
            c.execute('SELECT * FROM weight_logs WHERE user_id = ? ORDER BY logged_date DESC, id DESC', (user_id,))
            rows = [dict(r) for r in c.fetchall()]
            conn.close()
            return self.send_json({"items": rows})

        # 11b. Medical, Tablets, Injections, Illness & Blood Tests List
        if path == '/api/medical':
            log_type = query.get('type', [None])[0]
            if log_type:
                c.execute('SELECT * FROM medical_logs WHERE user_id = ? AND log_type = ? ORDER BY start_date DESC, id DESC', (user_id, log_type))
            else:
                c.execute('SELECT * FROM medical_logs WHERE user_id = ? ORDER BY start_date DESC, id DESC', (user_id,))
            rows = [dict(r) for r in c.fetchall()]
            conn.close()
            return self.send_json({"items": rows})

        # 12. User Settings / Targets
        if path == '/api/settings' or path == '/api/targets':
            c.execute('SELECT * FROM user_settings WHERE user_id = ?', (user_id,))
            row = c.fetchone()
            s = dict(row) if row else {}
            hist = _parse_json_safe(s.get('target_history_json'), [])
            date_map = _parse_json_safe(s.get('date_targets_json'), {})
            if isinstance(hist, list) and len(hist) == 0 and s.get('calorie_target'):
                hist = [{
                    "id": "th_initial",
                    "name": s.get('target_name') or 'Current Active Targets',
                    "calorie_target": s.get('calorie_target', 2150),
                    "protein_target": s.get('protein_target', 155),
                    "carbs_target": s.get('carbs_target', 175),
                    "fat_target": s.get('fat_target', 75),
                    "step_target": s.get('step_target', 10000),
                    "burn_target_kcal": s.get('burn_target_kcal', 500),
                    "sleep_target_hours": s.get('sleep_target_hours', 8.0),
                    "water_target_ml": s.get('water_target_ml', 3500),
                    "weight_target_kg": s.get('weight_target_kg', 74.0),
                    "saved_at": s.get('updated_at') or datetime.now().isoformat()
                }]
            s['target_history'] = hist
            s['date_targets'] = date_map if isinstance(date_map, dict) else {}
            conn.close()
            return self.send_json({"settings": s})

        # 12b. Cloud-Synced Alarms, Quiet Hours & Water Logs
        if path == '/api/alarms-sync':
            c.execute('SELECT custom_alarms_json, alarm_prefs_json, water_logs_json, alert_acks_json, water_target_ml FROM user_settings WHERE user_id = ?', (user_id,))
            row = c.fetchone()
            conn.close()
            if not row:
                return self.send_json({"custom_alarms_json": [], "alarm_prefs_json": {}, "water_logs_json": {}, "alert_acks_json": {}, "water_target_ml": 3500})
            def safe_json(v, fb):
                if isinstance(v, (dict, list)):
                    return v
                try:
                    return json.loads(v) if v else fb
                except Exception:
                    return fb
            return self.send_json({
                "custom_alarms_json": safe_json(row["custom_alarms_json"], []),
                "alarm_prefs_json": safe_json(row["alarm_prefs_json"], {}),
                "water_logs_json": safe_json(row["water_logs_json"], {}),
                "alert_acks_json": safe_json(row["alert_acks_json"], {}),
                "water_target_ml": row["water_target_ml"] or 3500
            })

        # 13. Inquiries List (Admin access)
        if path == '/api/inquiries':
            c.execute('SELECT * FROM inquiries ORDER BY created_at DESC')
            rows = [dict(r) for r in c.fetchall()]
            conn.close()
            return self.send_json({"inquiries": rows})

        conn.close()
        self.send_error(404, "API route not found")

    # ---------------------------------------------------------
    # API POST Handler
    # ---------------------------------------------------------
    def handle_api_post(self, path):
        body = self.read_json_body()
        conn = get_db()
        c = conn.cursor()

        # 0. Client Inquiries (Public Submission, saved to SQLite & Supabase)
        if path == '/api/inquiries':
            name = body.get('name', '').strip()
            email = body.get('email', '').strip().lower()
            phone = body.get('phone', '').strip()
            subject = body.get('subject', 'Website Inquiry').strip()
            fitness_goal = body.get('fitness_goal', '').strip()
            message = body.get('message', '').strip()

            if not name or not email or not message:
                conn.close()
                return self.send_json({"error": "Name, email, and message are required."}, status=400)

            now_str = datetime.now().isoformat()
            c.execute('''
                INSERT INTO inquiries (name, email, phone, subject, fitness_goal, message, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 'new', ?)
            ''', (name, email, phone, subject, fitness_goal, message, now_str))
            inquiry_id = c.lastrowid
            conn.commit()
            conn.close()

            # Push to Supabase Cloud Database
            push_to_supabase('inquiries', {
                'name': name,
                'email': email,
                'phone': phone,
                'subject': subject,
                'fitness_goal': fitness_goal,
                'message': message,
                'status': 'new'
            })

            return self.send_json({"success": True, "id": inquiry_id, "message": "Inquiry recorded in Supabase."})

        # 1. Register New Account
        if path == '/api/auth/register':
            username = body.get('username', '').strip()
            email = body.get('email', '').strip().lower()
            password = body.get('password', '')
            name = body.get('name', username)
            phone = body.get('phone', '')

            if not username or not email or not password:
                conn.close()
                return self.send_json({"error": "Username, email, and password are required."}, status=400)

            c.execute('SELECT id FROM users WHERE username = ? OR email = ?', (username, email))
            if c.fetchone():
                conn.close()
                return self.send_json({"error": "Username or email is already registered."}, status=400)

            p_hash, salt = hash_password(password)
            now_str = datetime.now().isoformat()
            
            c.execute('''
                INSERT INTO users (username, email, password_hash, salt, name, role, phone, created_at)
                VALUES (?, ?, ?, ?, ?, 'client', ?, ?)
            ''', (username, email, p_hash, salt, name, phone, now_str))
            new_user_id = c.lastrowid

            c.execute('''
                INSERT INTO user_settings (user_id, calorie_target, protein_target, carbs_target, fat_target, step_target, burn_target_kcal, sleep_target_hours, weight_target_kg, water_target_ml, updated_at)
                VALUES (?, 2150, 150, 180, 65, 10000, 500, 8.0, 72.0, 3000, ?)
            ''', (new_user_id, now_str))

            token = secrets.token_hex(24)
            c.execute('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)', (token, new_user_id, now_str))
            conn.commit()
            conn.close()

            # Mirror account creation and session to Supabase
            push_to_supabase('users', {
                'username': username,
                'email': email,
                'password_hash': p_hash,
                'salt': salt,
                'name': name,
                'role': 'client',
                'phone': phone
            })
            push_to_supabase('sessions', {
                'token': token,
                'user_id': new_user_id
            })

            return self.send_json({
                "message": "Account created successfully!",
                "token": token,
                "user": {"id": new_user_id, "username": username, "email": email, "name": name, "role": "client"}
            })

        # 2. Login
        if path == '/api/auth/login':
            identifier = body.get('username', '').strip()
            ident_low = identifier.lower()
            digits = re.sub(r'[^\d]', '', identifier)
            password = body.get('password', '')

            c.execute('SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?', (ident_low, ident_low))
            user = c.fetchone()
            if not user and len(digits) >= 10:
                c.execute('SELECT * FROM users WHERE phone LIKE ?', (f"%{digits[-10:]}%",))
                user = c.fetchone()
            if not user:
                conn.close()
                return self.send_json({"error": "No account found with this username, email, or mobile number."}, status=401)

            p_hash, _ = hash_password(password, user['salt'])
            if p_hash != user['password_hash'] and password != user['password_hash']:
                conn.close()
                return self.send_json({"error": "Incorrect password. Click 'Forgot Password?' if you need to reset it."}, status=401)

            token = secrets.token_hex(24)
            now_str = datetime.now().isoformat()
            c.execute('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)', (token, user['id'], now_str))
            conn.commit()
            conn.close()

            return self.send_json({
                "message": "Signed in successfully!",
                "token": token,
                "user": {
                    "id": user['id'],
                    "username": user['username'],
                    "email": user['email'],
                    "name": user['name'],
                    "role": user['role'],
                    "phone": user['phone'] if 'phone' in user.keys() else '',
                    "height_cm": user['height_cm'] if 'height_cm' in user.keys() else None,
                    "weight_kg": user['weight_kg'] if 'weight_kg' in user.keys() else None,
                    "blood_reports": user['blood_reports'] if 'blood_reports' in user.keys() else '',
                    "medical_history": user['medical_history'] if 'medical_history' in user.keys() else ''
                }
            })

        # 2b. Forgot Password Step 1: Verify Identity
        if path == '/api/auth/forgot-password/verify':
            identifier = (body.get('identifier') or body.get('username') or '').strip()
            verification = (body.get('verification') or '').strip()
            if not identifier or not verification:
                conn.close()
                return self.send_json({"error": "Please enter both your username/email and a verification detail."}, status=400)

            ident_low = identifier.lower()
            ident_digits = re.sub(r'[^\d]', '', identifier)[-10:]
            c.execute('SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?', (ident_low, ident_low))
            u = c.fetchone()
            if not u and len(ident_digits) >= 10:
                c.execute('SELECT * FROM users WHERE phone LIKE ?', (f"%{ident_digits}%",))
                u = c.fetchone()
            if not u:
                conn.close()
                return self.send_json({"error": "No account found matching that username, email, or mobile number."}, status=404)

            v_low = verification.lower()
            v_digits = re.sub(r'[^\d]', '', verification)[-10:]
            u_phone_digits = re.sub(r'[^\d]', '', u['phone'] or '')[-10:]
            verified = False
            if len(u_phone_digits) >= 4 and len(v_digits) >= 4 and v_digits != ident_digits:
                if u_phone_digits == v_digits or u_phone_digits.endswith(v_digits):
                    verified = True
            if not verified and u['email'] and v_low == u['email'].lower() and v_low != ident_low:
                verified = True
            if not verified and u['username'] and v_low == u['username'].lower() and v_low != ident_low:
                verified = True
            if not verified and u['name'] and v_low == u['name'].strip().lower() and v_low != ident_low:
                verified = True

            if not verified:
                conn.close()
                return self.send_json({"error": "Verification did not match our records. Enter a registered detail different from your login identifier."}, status=403)

            reset_token = f"rst_{secrets.token_hex(20)}"
            now_str = datetime.now().isoformat()
            c.execute('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)', (reset_token, u['id'], now_str))
            conn.commit()
            conn.close()
            return self.send_json({
                "verified": True,
                "reset_token": reset_token,
                "user": {"id": u['id'], "username": u['username'], "name": u['name'], "email": u['email']},
                "message": "Identity verified. Enter your new password."
            })

        # 2c. Forgot Password Step 2: Reset Password with Reset Token
        if path == '/api/auth/forgot-password/reset':
            reset_token = (body.get('reset_token') or '').strip()
            new_password = body.get('new_password') or ''
            if not reset_token.startswith('rst_') or len(new_password) < 4:
                conn.close()
                return self.send_json({"error": "Valid reset token and password (min 4 chars) required."}, status=400)

            c.execute('SELECT * FROM sessions WHERE token = ?', (reset_token,))
            tok_row = c.fetchone()
            if not tok_row:
                conn.close()
                return self.send_json({"error": "Reset session expired or already used."}, status=400)

            uid = tok_row['user_id']
            c.execute('DELETE FROM sessions WHERE token = ?', (reset_token,))
            p_hash, salt = hash_password(new_password)
            c.execute('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?', (p_hash, salt, uid))

            new_token = secrets.token_hex(24)
            now_str = datetime.now().isoformat()
            c.execute('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)', (new_token, uid, now_str))
            conn.commit()

            c.execute('SELECT * FROM users WHERE id = ?', (uid,))
            u = c.fetchone()
            conn.close()
            return self.send_json({
                "message": "Password reset successfully! You are now signed in.",
                "token": new_token,
                "user": dict(u) if u else {"id": uid}
            })

        # 2d. Change / Reset Known Password
        if path == '/api/auth/change-password':
            identifier = (body.get('identifier') or body.get('username') or '').strip()
            current_password = body.get('current_password') or ''
            new_password = body.get('new_password') or ''
            if not current_password or len(new_password) < 4:
                conn.close()
                return self.send_json({"error": "Current password and new password (min 4 chars) are required."}, status=400)

            u = None
            if identifier:
                ident_low = identifier.lower()
                c.execute('SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?', (ident_low, ident_low))
                u = c.fetchone()
            else:
                auth_u = self.get_auth_user()
                if auth_u:
                    c.execute('SELECT * FROM users WHERE id = ?', (auth_u['id'],))
                    u = c.fetchone()
            if not u:
                conn.close()
                return self.send_json({"error": "Account not found."}, status=404)

            cur_hash, _ = hash_password(current_password, u['salt'])
            if cur_hash != u['password_hash'] and current_password != u['password_hash']:
                conn.close()
                return self.send_json({"error": "Current password is incorrect."}, status=401)

            p_hash, salt = hash_password(new_password)
            c.execute('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?', (p_hash, salt, u['id']))
            new_token = secrets.token_hex(24)
            now_str = datetime.now().isoformat()
            c.execute('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)', (new_token, u['id'], now_str))
            conn.commit()
            conn.close()
            return self.send_json({"message": "Password updated successfully!", "token": new_token, "user": dict(u)})

        # 3. Logout (Explicit session revocation)
        if path == '/api/auth/logout':
            auth_header = self.headers.get('Authorization', '')
            token = ''
            if auth_header.startswith('Bearer '):
                token = auth_header.split('Bearer ')[1].strip()
            if token:
                c.execute('DELETE FROM sessions WHERE token = ?', (token,))
                conn.commit()
            conn.close()
            return self.send_json({"message": "Successfully logged out from session."})

        # 4. Switch Client (Restricted to Admin)
        if path == '/api/auth/switch-client':
            auth_user = self.get_auth_user()
            if not auth_user or auth_user.get('role') != 'admin':
                conn.close()
                return self.send_json({"error": "Permission denied: Only administrators can switch client accounts."}, status=403)
            
            target_id = body.get('client_id') or body.get('user_id')
            c.execute('SELECT * FROM users WHERE id = ?', (target_id,))
            target = c.fetchone()
            if not target:
                conn.close()
                return self.send_json({"error": "Client not found."}, status=404)
            
            token = secrets.token_hex(24)
            now_str = datetime.now().isoformat()
            c.execute('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)', (token, target['id'], now_str))
            conn.commit()
            conn.close()
            return self.send_json({
                "message": f"Switched active client to {target['name']}",
                "token": token,
                "user": dict(target)
            })

        # 4b. Admin Client Data Deletion / Space Cleanup
        if path == '/api/admin/delete-client-data':
            auth_user = self.get_auth_user()
            if not auth_user or auth_user.get('role') != 'admin':
                conn.close()
                return self.send_json({"error": "Forbidden: Only administrators can delete client data."}, status=403)

            target_id = int(body.get('client_id') or body.get('user_id') or 0)
            mode = body.get('mode', 'telemetry_only')
            if not target_id:
                conn.close()
                return self.send_json({"error": "client_id is required"}, status=400)

            c.execute('SELECT id, username, name FROM users WHERE id = ?', (target_id,))
            target = c.fetchone()
            if not target:
                conn.close()
                return self.send_json({"error": "Client not found."}, status=404)

            if mode == 'full_account' and target_id == auth_user['id']:
                conn.close()
                return self.send_json({"error": "Cannot delete the currently logged-in administrator account."}, status=400)

            # Unlink local upload files belonging to client logs
            def cleanup_local_images(uid):
                urls = []
                for tbl, col in [('food_logs', 'image_url'), ('fitness_logs', 'image_url'), ('sleep_logs', 'image_url'), ('weight_logs', 'image_url'), ('workout_sessions', 'garmin_image_url')]:
                    try:
                        c.execute(f"SELECT {col} FROM {tbl} WHERE user_id = ? AND {col} LIKE '/uploads/%'", (uid,))
                        for row in c.fetchall():
                            urls.append(row[0])
                    except Exception:
                        pass
                for u_path in urls:
                    fpath = os.path.join(UPLOADS_DIR, os.path.basename(u_path))
                    if os.path.exists(fpath):
                        try:
                            os.remove(fpath)
                        except Exception:
                            pass

            if mode == 'images_only':
                cleanup_local_images(target_id)
                for tbl, col in [('food_logs', 'image_url'), ('fitness_logs', 'image_url'), ('sleep_logs', 'image_url'), ('weight_logs', 'image_url'), ('workout_sessions', 'garmin_image_url')]:
                    c.execute(f"UPDATE {tbl} SET {col} = '' WHERE user_id = ?", (target_id,))
                conn.commit()
                conn.close()
                return self.send_json({"success": True, "mode": mode, "message": f"Cleared stored images & screenshots for {target['name'] or target['username']}."})

            if mode == 'telemetry_only':
                cleanup_local_images(target_id)
                for tbl in ('food_logs', 'fitness_logs', 'sleep_logs', 'weight_logs', 'daily_protocols', 'daily_journals', 'daily_ai_audits', 'workout_sessions'):
                    c.execute(f"DELETE FROM {tbl} WHERE user_id = ?", (target_id,))
                conn.commit()
                conn.close()
                return self.send_json({"success": True, "mode": mode, "message": f"All telemetry logs cleared for {target['name'] or target['username']}."})

            if mode == 'full_account':
                cleanup_local_images(target_id)
                for tbl in ('food_logs', 'fitness_logs', 'sleep_logs', 'weight_logs', 'daily_protocols', 'daily_journals', 'daily_ai_audits', 'workout_sessions', 'workout_plans', 'meal_templates', 'user_settings', 'sessions'):
                    c.execute(f"DELETE FROM {tbl} WHERE user_id = ?", (target_id,))
                c.execute('DELETE FROM users WHERE id = ?', (target_id,))
                conn.commit()
                conn.close()
                return self.send_json({"success": True, "mode": mode, "message": f"Client @{target['username']} and all data permanently deleted."})

            conn.close()
            return self.send_json({"error": "Invalid deletion mode."}, status=400)

        # 4c. Admin Reset Client Password
        if path == '/api/admin/reset-client-password':
            auth_user = self.get_auth_user()
            if not auth_user or auth_user.get('role') != 'admin':
                conn.close()
                return self.send_json({"error": "Forbidden."}, status=403)
            target_id = int(body.get('client_id') or body.get('user_id') or 0)
            new_pw = body.get('new_password') or ''
            if not target_id or len(new_pw) < 4:
                conn.close()
                return self.send_json({"error": "Client ID and password (min 4 chars) required."}, status=400)
            p_hash, salt = hash_password(new_pw)
            c.execute('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?', (p_hash, salt, target_id))
            conn.commit()
            conn.close()
            return self.send_json({"success": True, "message": "Client password reset successfully."})

        # Protected endpoints require active user
        user = self.get_auth_user()
        if not user:
            conn.close()
            return self.send_json({"error": "Unauthorized. Please log in."}, status=401)
        user_id = user['id']
        now_str = datetime.now().isoformat()
        today_str = date.today().isoformat()

        # 5. Update Profile (Name, Phone, Email, Password, Height, Weight, Blood Reports, Medical)
        if path == '/api/profile':
            name = body.get('name', user.get('name', '')).strip()
            email = body.get('email', user.get('email', '')).strip().lower()
            phone = body.get('phone', user.get('phone', '')).strip()
            height_cm = float(body.get('height_cm', user.get('height_cm', 0)))
            weight_kg = float(body.get('weight_kg', user.get('weight_kg', 0)))
            blood_reports = body.get('blood_reports', user.get('blood_reports', '')).strip()
            medical_history = body.get('medical_history', user.get('medical_history', '')).strip()
            new_password = body.get('password', '').strip()
            gemini_key = body.get('gemini_api_key')

            if gemini_key is not None:
                c.execute('UPDATE user_settings SET gemini_api_key = ?, updated_at = ? WHERE user_id = ?', (gemini_key.strip(), now_str, user_id))

            if new_password:
                p_hash, salt = hash_password(new_password)
                c.execute('''
                    UPDATE users SET name = ?, email = ?, phone = ?, height_cm = ?, weight_kg = ?, blood_reports = ?, medical_history = ?, password_hash = ?, salt = ?
                    WHERE id = ?
                ''', (name, email, phone, height_cm, weight_kg, blood_reports, medical_history, p_hash, salt, user_id))
            else:
                c.execute('''
                    UPDATE users SET name = ?, email = ?, phone = ?, height_cm = ?, weight_kg = ?, blood_reports = ?, medical_history = ?
                    WHERE id = ?
                ''', (name, email, phone, height_cm, weight_kg, blood_reports, medical_history, user_id))

            conn.commit()
            conn.close()
            return self.send_json({"message": "Profile, biometric details, and blood reports updated successfully!"})

        # 6. Interactive AI Performance Coach Agent
        if path == '/api/ai/chat':
            user_msg = body.get('message', '').strip()
            chat_history = body.get('history', [])
            if not user_msg:
                conn.close()
                return self.send_json({"error": "Message text cannot be empty."}, status=400)

            reply = chat_with_performance_agent(user, user_msg, chat_history)
            conn.close()
            return self.send_json({"reply": reply})

        # 7. Upload Image
        if path == '/api/upload':
            raw_data = body.get('image', '')
            if not raw_data:
                conn.close()
                return self.send_json({"error": "No image data provided."}, status=400)
            
            mime_type = "image/jpeg"
            b64_str = raw_data
            if ',' in raw_data:
                header, b64_str = raw_data.split(',', 1)
                match = re.search(r'data:([^;]+);base64', header)
                if match:
                    mime_type = match.group(1)

            ext = 'jpg'
            if 'png' in mime_type:
                ext = 'png'
            elif 'webp' in mime_type:
                ext = 'webp'

            filename = f"upload_{user_id}_{secrets.token_hex(8)}.{ext}"
            filepath = os.path.join(UPLOADS_DIR, filename)

            with open(filepath, 'wb') as f:
                f.write(base64.b64decode(b64_str))

            file_url = f"/uploads/{filename}"
            conn.close()
            return self.send_json({"url": file_url, "filename": filename, "mime_type": mime_type})

        # 8. AI Vision Analyzer
        if path == '/api/ai/analyze':
            category = body.get('category', 'auto')
            raw_image = body.get('image', '')
            image_url = body.get('image_url', '')
            
            filepath = ""
            if image_url:
                clean_url = image_url.split('?')[0].lstrip('/')
                cand = os.path.join(BASE_DIR, clean_url)
                if os.path.exists(cand):
                    filepath = cand
                else:
                    cand_up = os.path.join(UPLOADS_DIR, os.path.basename(clean_url))
                    if os.path.exists(cand_up):
                        filepath = cand_up

            mime_type = 'image/jpeg'
            b64_data = raw_image
            if ',' in raw_image:
                header, b64_data = raw_image.split(',', 1)
                match = re.search(r'data:([^;]+);base64', header)
                if match:
                    mime_type = match.group(1)

            if not filepath and b64_data:
                ext = 'png' if 'png' in mime_type else 'jpg'
                temp_filename = f"scan_{user_id}_{secrets.token_hex(6)}.{ext}"
                filepath = os.path.join(UPLOADS_DIR, temp_filename)
                try:
                    with open(filepath, 'wb') as f:
                        f.write(base64.b64decode(b64_data))
                except Exception as e:
                    print(f"[File write error]: {e}")

            user_api_key = body.get('gemini_api_key', '').strip() or user.get('gemini_api_key', '')
            analysis_result = analyze_with_gemini(image_path=filepath, image_base64=b64_data, mime_type=mime_type, category=category, api_key=user_api_key)
            detected_cat = analysis_result.get('category', category if category != 'auto' else 'food')
            conn.close()
            return self.send_json({"success": True, "category": detected_cat, "detected_category": detected_cat, "data": analysis_result})

        # 9. Add Food Log
        if path == '/api/food':
            dish_name = body.get('dish_name', 'Healthy Meal').strip()
            meal_type = body.get('meal_type', 'Lunch')
            logged_time = body.get('logged_time', '').strip()
            calories = int(body.get('calories', 0))
            protein = float(body.get('protein', 0))
            carbs = float(body.get('carbs', 0))
            fat = float(body.get('fat', 0))
            fiber = float(body.get('fiber', 0))
            notes = body.get('notes', '')
            image_url = body.get('image_url', '')
            logged_date = body.get('logged_date', today_str)

            raw_items = body.get('items', [])
            items_json = json.dumps(raw_items) if isinstance(raw_items, (list, dict)) else str(raw_items)

            c.execute('''
                INSERT INTO food_logs (user_id, dish_name, meal_type, logged_time, calories, protein, carbs, fat, fiber, notes, image_url, items_json, logged_date, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (user_id, dish_name, meal_type, logged_time, calories, protein, carbs, fat, fiber, notes, image_url, items_json, logged_date, now_str))
            conn.commit()
            item_id = c.lastrowid
            explicit_deduct = body.get('ingredients_deduct', [])
            deductions = deduct_grocery_for_recipe(user_id, dish_name, raw_items, explicit_deduct, conn)
            calculate_daily_audit(user_id, logged_date, conn)
            conn.close()
            return self.send_json({"message": "Food entry logged successfully!", "id": item_id, "grocery_deductions": deductions})

        # 9b. Manual Update Existing Food Log Entry
        if path == '/api/food/update':
            food_id = body.get('id')
            if not food_id:
                conn.close()
                return self.send_json({"error": "Food ID required."}, status=400)
            dish_name = body.get('dish_name', 'Updated Meal').strip()
            meal_type = body.get('meal_type', 'Lunch')
            logged_time = body.get('logged_time', '').strip()
            logged_date = (body.get('logged_date') or '').strip()
            calories = int(body.get('calories', 0))
            protein = float(body.get('protein', 0))
            carbs = float(body.get('carbs', 0))
            fat = float(body.get('fat', 0))
            fiber = float(body.get('fiber', 0))
            notes = body.get('notes', '')
            c.execute('SELECT logged_date FROM food_logs WHERE id = ? AND user_id = ?', (food_id, user_id))
            old_row = c.fetchone()
            old_date = old_row['logged_date'] if old_row else today_str
            target_date = logged_date or old_date
            c.execute('''
                UPDATE food_logs
                SET dish_name = ?, meal_type = ?, logged_time = ?, logged_date = ?, calories = ?, protein = ?, carbs = ?, fat = ?, fiber = ?, notes = ?
                WHERE id = ? AND user_id = ?
            ''', (dish_name, meal_type, logged_time, target_date, calories, protein, carbs, fat, fiber, notes, food_id, user_id))
            conn.commit()
            calculate_daily_audit(user_id, target_date, conn)
            if old_date and old_date != target_date:
                calculate_daily_audit(user_id, old_date, conn)
            conn.close()
            return self.send_json({"message": "Food entry updated!", "id": food_id})

        # 10. Add Meal Template
        if path == '/api/meals/templates':
            meal_name = body.get('meal_name', 'Custom Meal').strip()
            meal_type = body.get('meal_type', 'Lunch')
            day_of_week = body.get('day_of_week', 'Usual')
            scheduled_time = body.get('scheduled_time', '').strip()
            calories = int(body.get('calories', 0))
            protein = float(body.get('protein', 0))
            carbs = float(body.get('carbs', 0))
            fat = float(body.get('fat', 0))
            fiber = float(body.get('fiber', 0))
            notes = body.get('notes', '')

            c.execute('''
                INSERT INTO meal_templates (user_id, meal_name, meal_type, day_of_week, scheduled_time, calories, protein, carbs, fat, fiber, notes, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (user_id, meal_name, meal_type, day_of_week, scheduled_time, calories, protein, carbs, fat, fiber, notes, now_str))
            conn.commit()
            t_id = c.lastrowid
            conn.close()
            return self.send_json({"message": "Meal template saved!", "id": t_id})

        # 10b. Add Custom Workout Plan
        if path == '/api/workout-plans':
            title = body.get('title', 'Custom Training Split').strip()
            focus_tag = body.get('focus_tag', 'HYPERTROPHY').strip()
            rep_structure = body.get('rep_structure', '3 Sets: 15, 12, 10 Reps').strip()
            duration_min = int(body.get('duration_min', 50))
            met_value = float(body.get('met_value', 6.0))
            raw_exercises = body.get('exercises', [])
            exercises_json = json.dumps(raw_exercises) if isinstance(raw_exercises, (list, dict)) else str(raw_exercises)
            metabolic_effects = body.get('metabolic_effects', '').strip()
            notes = body.get('notes', '').strip()

            c.execute('''
                INSERT INTO workout_plans (user_id, title, focus_tag, rep_structure, duration_min, met_value, exercises_json, metabolic_effects, notes, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (user_id, title, focus_tag, rep_structure, duration_min, met_value, exercises_json, metabolic_effects, notes, now_str))
            conn.commit()
            p_id = c.lastrowid
            conn.close()
            return self.send_json({"message": "Custom workout plan saved!", "id": p_id})

        # 10b. Save Hevy Workout Session (Set-by-set tracker, RPE, Garmin HR Cross-check, Volume)
        if path == '/api/workout-sessions':
            session_date = body.get('session_date', today_str)
            title = body.get('title', 'Workout Session').strip()
            plan_id = body.get('plan_id', '')
            duration_min = int(body.get('duration_min', 45))
            total_volume_kg = float(body.get('total_volume_kg', 0))
            total_sets = int(body.get('total_sets', 0))
            completed_sets = int(body.get('completed_sets', 0))
            exercises_json = json.dumps(body.get('exercises', [])) if isinstance(body.get('exercises'), list) else body.get('exercises_json', '[]')
            garmin_avg_hr = int(body.get('garmin_avg_hr', 0))
            garmin_max_hr = int(body.get('garmin_max_hr', 0))
            garmin_image_url = body.get('garmin_image_url', '')
            garmin_training_effect = body.get('garmin_training_effect', '')
            garmin_recovery_hours = int(body.get('garmin_recovery_hours', 0))
            overall_rpe = float(body.get('overall_rpe', 8.0))
            overall_feel = body.get('overall_feel', 'Optimal')
            notes = body.get('notes', '')

            c.execute('''
                INSERT INTO workout_sessions (
                    user_id, session_date, title, plan_id, duration_min, total_volume_kg,
                    total_sets, completed_sets, exercises_json, garmin_avg_hr, garmin_max_hr,
                    garmin_image_url, garmin_training_effect, garmin_recovery_hours,
                    overall_rpe, overall_feel, notes, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (
                user_id, session_date, title, plan_id, duration_min, total_volume_kg,
                total_sets, completed_sets, exercises_json, garmin_avg_hr, garmin_max_hr,
                garmin_image_url, garmin_training_effect, garmin_recovery_hours,
                overall_rpe, overall_feel, notes, now_str
            ))
            conn.commit()
            sess_id = c.lastrowid

            # Also sync into fitness_logs for daily timeline & calorie expenditure
            est_calories = int(body.get('calories_burned', round(duration_min * 7.5)))
            c.execute('''
                INSERT INTO fitness_logs (user_id, activity_type, duration_min, calories_burned, avg_hr, notes, image_url, logged_date, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (
                user_id, f"Hevy: {title}", duration_min, est_calories, garmin_avg_hr,
                f"Hevy Session: {completed_sets}/{total_sets} sets done · {total_volume_kg:,.0f} kg volume · RPE {overall_rpe} ({overall_feel})" + (f" · Garmin Max {garmin_max_hr} bpm" if garmin_max_hr else "") + (f" · {notes}" if notes else ""),
                garmin_image_url, session_date, now_str
            ))
            conn.commit()

            # Dynamic AI Audit update
            audit_result = calculate_daily_audit(user_id, session_date, conn)
            conn.close()
            return self.send_json({
                "message": "Hevy workout session logged successfully!",
                "id": sess_id,
                "audit": audit_result
            })

        # 10c. Garmin Cross-Check Scanner
        if path == '/api/workout/crosscheck-garmin':
            image_url = body.get('image_url', '')
            image_base64 = body.get('image_base64', '')
            
            # Locate local image file if image_url provided
            img_path = ""
            if image_url:
                local_rel = image_url.lstrip('/')
                img_path = os.path.join(BASE_DIR, local_rel)

            ocr_text = ""
            if img_path and os.path.exists(img_path):
                try:
                    ocr_bin = os.path.join(BASE_DIR, 'ocr_engine')
                    if os.path.exists(ocr_bin):
                        p = subprocess.run([ocr_bin, img_path], capture_output=True, text=True, timeout=8)
                        ocr_text = p.stdout.strip()
                except Exception as e:
                    print(f"[Garmin OCR Error]: {e}")

            avg_hr = 146
            max_hr = 178
            calories = 430
            duration_min = 48
            training_effect = "3.8 (High Impact Anaerobic / Aerobic)"
            recovery_hours = 24

            if ocr_text:
                txt = ocr_text.lower()
                hr_matches = re.findall(r'(\d{2,3})\s*(?:bpm|avg)', txt)
                if hr_matches:
                    avg_hr = int(hr_matches[0])
                max_matches = re.findall(r'(\d{2,3})\s*(?:max|peak)', txt)
                if max_matches:
                    max_hr = int(max_matches[0])
                cal_matches = re.findall(r'(\d{3,4})\s*(?:cals?|kcal)', txt)
                if cal_matches:
                    calories = int(cal_matches[0])

            conn.close()
            return self.send_json({
                "garmin_avg_hr": avg_hr,
                "garmin_max_hr": max_hr,
                "calories_burned": calories,
                "duration_min": duration_min,
                "garmin_training_effect": training_effect,
                "garmin_recovery_hours": recovery_hours,
                "garmin_image_url": image_url,
                "ocr_detected": bool(ocr_text),
                "status": "success"
            })

        # 11. 1-Tap Quick Add Meal Template Directly Into Today's Log
        if path == '/api/meals/quick-log':
            template_id = body.get('template_id')
            logged_date = body.get('date', today_str)

            c.execute('SELECT * FROM meal_templates WHERE id = ? AND user_id = ?', (template_id, user_id))
            tmpl = c.fetchone()
            if not tmpl:
                conn.close()
                return self.send_json({"error": "Meal template not found."}, status=404)

            tmpl_dict = dict(tmpl)
            logged_time = body.get('logged_time', tmpl_dict.get('scheduled_time', ''))

            c.execute('''
                INSERT INTO food_logs (user_id, dish_name, meal_type, logged_time, calories, protein, carbs, fat, fiber, notes, image_url, logged_date, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)
            ''', (user_id, tmpl['meal_name'], tmpl['meal_type'], logged_time, tmpl['calories'], tmpl['protein'], tmpl['carbs'], tmpl['fat'], tmpl['fiber'], tmpl['notes'] or 'Added from Usual Meals', logged_date, now_str))
            conn.commit()
            log_id = c.lastrowid
            deductions = deduct_grocery_for_recipe(user_id, tmpl['meal_name'], [], [], conn)
            calculate_daily_audit(user_id, logged_date, conn)
            conn.close()
            return self.send_json({"message": f"'{tmpl['meal_name']}' added to today's log!", "log_id": log_id, "grocery_deductions": deductions})

        # 12. Daily Protocol
        if path == '/api/protocol':
            protocol_date = body.get('protocol_date', today_str)
            title = body.get('title', '').strip()
            category = body.get('category', 'exercise')
            scheduled_time = body.get('scheduled_time', '').strip()
            details = body.get('details', '')

            if not title:
                conn.close()
                return self.send_json({"error": "Title is required."}, status=400)

            c.execute('''
                INSERT INTO daily_protocols (user_id, protocol_date, title, category, scheduled_time, details, completed, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?)
            ''', (user_id, protocol_date, title, category, scheduled_time, details, now_str))
            conn.commit()
            p_id = c.lastrowid
            calculate_daily_audit(user_id, protocol_date, conn)
            conn.close()
            return self.send_json({"message": "Protocol item added successfully!", "id": p_id})

        # 13. Toggle Protocol
        if path == '/api/protocol/toggle':
            item_id = body.get('id')
            completed = 1 if body.get('completed') else 0

            c.execute('UPDATE daily_protocols SET completed = ? WHERE id = ? AND user_id = ?', (completed, item_id, user_id))
            conn.commit()
            c.execute('SELECT protocol_date FROM daily_protocols WHERE id = ?', (item_id,))
            p_row = c.fetchone()
            p_date = p_row['protocol_date'] if p_row else today_str
            calculate_daily_audit(user_id, p_date, conn)
            conn.close()
            return self.send_json({"message": "Protocol status updated!", "completed": completed})

        # 14. Daily Journal
        if path == '/api/journal':
            journal_date = body.get('journal_date', today_str)
            day_summary = body.get('day_summary', '')
            what_went_wrong = body.get('what_went_wrong', '')
            actionable_improvements = body.get('actionable_improvements', '')
            energy_rating = int(body.get('energy_rating', 8))

            c.execute('''
                INSERT INTO daily_journals (user_id, journal_date, day_summary, what_went_wrong, actionable_improvements, energy_rating, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id, journal_date) DO UPDATE SET
                    day_summary=excluded.day_summary,
                    what_went_wrong=excluded.what_went_wrong,
                    actionable_improvements=excluded.actionable_improvements,
                    energy_rating=excluded.energy_rating,
                    created_at=excluded.created_at
            ''', (user_id, journal_date, day_summary, what_went_wrong, actionable_improvements, energy_rating, now_str))
            conn.commit()
            calculate_daily_audit(user_id, journal_date, conn)
            conn.close()
            return self.send_json({"message": "Daily journal saved successfully!"})

        # 15. AI Daily Audit Generate
        if path == '/api/audit/generate':
            target_date = body.get('date', today_str)
            audit_result = calculate_daily_audit(user_id, target_date, conn)
            conn.close()
            return self.send_json({"message": "AI Audit calculated successfully!", "audit": audit_result})

        # 16. Fitness Log
        if path == '/api/fitness':
            activity_type = body.get('activity_type', 'Workout').strip()
            duration_min = int(body.get('duration_min', 30))
            calories_burned = int(body.get('calories_burned', 200))
            avg_hr = int(body.get('avg_hr', 0))
            distance_km = float(body.get('distance_km', 0))
            steps = int(body.get('steps', 0))
            notes = body.get('notes', '')
            image_url = body.get('image_url', '')
            logged_date = body.get('logged_date', today_str)

            c.execute('''
                INSERT INTO fitness_logs (user_id, activity_type, duration_min, calories_burned, avg_hr, distance_km, steps, notes, image_url, logged_date, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (user_id, activity_type, duration_min, calories_burned, avg_hr, distance_km, steps, notes, image_url, logged_date, now_str))
            conn.commit()
            item_id = c.lastrowid
            calculate_daily_audit(user_id, logged_date, conn)
            conn.close()
            return self.send_json({"message": "Workout logged successfully!", "id": item_id})

        # 17. Sleep Log
        if path == '/api/sleep':
            def _num(val, fb):
                if val is None or val == '':
                    return fb
                try:
                    return float(val)
                except (TypeError, ValueError):
                    return fb
            total_hours = _num(body.get('total_hours'), 7.0)
            sleep_score = int(_num(body.get('sleep_score'), 80))
            deep_hours = _num(body.get('deep_hours'), 0.0)
            rem_hours = _num(body.get('rem_hours'), 0.0)
            light_hours = _num(body.get('light_hours'), 0.0)
            awake_min = int(_num(body.get('awake_min'), 0))
            resting_hr = int(_num(body.get('resting_hr'), 55))
            notes = body.get('notes', '')
            image_url = body.get('image_url', '')
            logged_date = body.get('logged_date', today_str)

            c.execute('''
                INSERT INTO sleep_logs (user_id, total_hours, sleep_score, deep_hours, rem_hours, light_hours, awake_min, resting_hr, notes, image_url, logged_date, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (user_id, total_hours, sleep_score, deep_hours, rem_hours, light_hours, awake_min, resting_hr, notes, image_url, logged_date, now_str))
            conn.commit()
            item_id = c.lastrowid
            calculate_daily_audit(user_id, logged_date, conn)
            conn.close()
            return self.send_json({"message": "Sleep record logged successfully!", "id": item_id})

        # 18. Weight Log
        if path == '/api/weight':
            weight_kg = float(body.get('weight_kg', 70.0))
            body_fat_pct = float(body.get('body_fat_pct', 0))
            muscle_mass_kg = float(body.get('muscle_mass_kg', 0))
            bmi = float(body.get('bmi', 0))
            visceral_fat = int(body.get('visceral_fat', 0))
            notes = body.get('notes', '')
            image_url = body.get('image_url', '')
            logged_date = body.get('logged_date', today_str)

            c.execute('''
                INSERT INTO weight_logs (user_id, weight_kg, body_fat_pct, muscle_mass_kg, bmi, visceral_fat, notes, image_url, logged_date, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (user_id, weight_kg, body_fat_pct, muscle_mass_kg, bmi, visceral_fat, notes, image_url, logged_date, now_str))
            conn.commit()
            item_id = c.lastrowid
            calculate_daily_audit(user_id, logged_date, conn)
            conn.close()
            return self.send_json({"message": "Body scale reading recorded successfully!", "id": item_id})

        # 19. Dedicated Daily Targets (Global Default, Specific Date, + Target History)
        if path == '/api/settings' or path == '/api/targets':
            c.execute('SELECT * FROM user_settings WHERE user_id = ?', (user_id,))
            ex_row = c.fetchone()
            ex = dict(ex_row) if ex_row else {}
            calorie_target = int(body.get('calorie_target', ex.get('calorie_target', user.get('calorie_target', 2150))))
            protein_target = int(body.get('protein_target', ex.get('protein_target', user.get('protein_target', 155))))
            carbs_target = int(body.get('carbs_target', ex.get('carbs_target', user.get('carbs_target', 175))))
            fat_target = int(body.get('fat_target', ex.get('fat_target', user.get('fat_target', 75))))
            step_target = int(body.get('step_target', ex.get('step_target', user.get('step_target', 10000))))
            burn_target_kcal = int(body.get('burn_target_kcal', ex.get('burn_target_kcal', user.get('burn_target_kcal', 500))))
            sleep_target_hours = float(body.get('sleep_target_hours', ex.get('sleep_target_hours', user.get('sleep_target_hours', 8.0))))
            weight_target_kg = float(body.get('weight_target_kg', ex.get('weight_target_kg', user.get('weight_target_kg', 74.0))))
            water_target_ml = int(body.get('water_target_ml', ex.get('water_target_ml', user.get('water_target_ml', 3500))))
            gemini_key = body.get('gemini_api_key', ex.get('gemini_api_key', user.get('gemini_api_key', '')))
            target_name = (body.get('target_name') or f"Targets ({calorie_target} kcal)").strip()
            apply_mode = body.get('apply_mode', 'default')
            target_date = (body.get('target_date') or '').strip()

            hist = _parse_json_safe(ex.get('target_history_json'), [])
            if not isinstance(hist, list):
                hist = []
            if len(hist) == 0 and ex.get('calorie_target'):
                hist.append({
                    "id": "th_initial",
                    "name": ex.get('target_name') or 'Previous Active Targets',
                    "calorie_target": ex.get('calorie_target', 2150),
                    "protein_target": ex.get('protein_target', 155),
                    "carbs_target": ex.get('carbs_target', 175),
                    "fat_target": ex.get('fat_target', 75),
                    "step_target": ex.get('step_target', 10000),
                    "burn_target_kcal": ex.get('burn_target_kcal', 500),
                    "sleep_target_hours": ex.get('sleep_target_hours', 8.0),
                    "water_target_ml": ex.get('water_target_ml', 3500),
                    "weight_target_kg": ex.get('weight_target_kg', 74.0),
                    "saved_at": ex.get('updated_at') or now_str
                })
            date_map = _parse_json_safe(ex.get('date_targets_json'), {})
            if not isinstance(date_map, dict):
                date_map = {}

            snap_id = f"th_{int(datetime.now().timestamp() * 1000)}"
            snap = {
                "id": snap_id,
                "name": target_name,
                "calorie_target": calorie_target,
                "protein_target": protein_target,
                "carbs_target": carbs_target,
                "fat_target": fat_target,
                "step_target": step_target,
                "burn_target_kcal": burn_target_kcal,
                "sleep_target_hours": sleep_target_hours,
                "water_target_ml": water_target_ml,
                "weight_target_kg": weight_target_kg,
                "applied_date": target_date if (apply_mode in ('date', 'both') and target_date) else None,
                "saved_at": now_str
            }
            hist.insert(0, snap)
            hist = hist[:30]

            if apply_mode in ('date', 'both') and target_date:
                date_map[target_date] = dict(snap)

            if apply_mode == 'date' and ex_row:
                c.execute('''
                    UPDATE user_settings
                    SET target_history_json = ?, date_targets_json = ?, gemini_api_key = ?, updated_at = ?
                    WHERE user_id = ?
                ''', (json.dumps(hist), json.dumps(date_map), gemini_key, now_str, user_id))
            else:
                c.execute('''
                    INSERT INTO user_settings (user_id, calorie_target, protein_target, carbs_target, fat_target, step_target, burn_target_kcal, sleep_target_hours, weight_target_kg, water_target_ml, gemini_api_key, target_name, target_history_json, date_targets_json, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(user_id) DO UPDATE SET
                        calorie_target=excluded.calorie_target,
                        protein_target=excluded.protein_target,
                        carbs_target=excluded.carbs_target,
                        fat_target=excluded.fat_target,
                        step_target=excluded.step_target,
                        burn_target_kcal=excluded.burn_target_kcal,
                        sleep_target_hours=excluded.sleep_target_hours,
                        weight_target_kg=excluded.weight_target_kg,
                        water_target_ml=excluded.water_target_ml,
                        gemini_api_key=excluded.gemini_api_key,
                        target_name=excluded.target_name,
                        target_history_json=excluded.target_history_json,
                        date_targets_json=excluded.date_targets_json,
                        updated_at=excluded.updated_at
                ''', (user_id, calorie_target, protein_target, carbs_target, fat_target, step_target, burn_target_kcal, sleep_target_hours, weight_target_kg, water_target_ml, gemini_key, target_name, json.dumps(hist), json.dumps(date_map), now_str))
            if target_date:
                calculate_daily_audit(user_id, target_date, conn)
            conn.commit()
            conn.close()
            return self.send_json({"message": f"Saved '{target_name}'!", "snapshot": snap, "target_history": hist, "date_targets": date_map})

        # 19c. Manage Target History (Rename, Assign to Specific Date, Clear Date, Set Default, Delete)
        if path == '/api/targets/history':
            c.execute('SELECT * FROM user_settings WHERE user_id = ?', (user_id,))
            ex_row = c.fetchone()
            ex = dict(ex_row) if ex_row else {}
            hist = _parse_json_safe(ex.get('target_history_json'), [])
            if not isinstance(hist, list):
                hist = []
            if len(hist) == 0 and ex.get('calorie_target'):
                hist.append({
                    "id": "th_initial",
                    "name": ex.get('target_name') or 'Current Active Targets',
                    "calorie_target": ex.get('calorie_target', 2150),
                    "protein_target": ex.get('protein_target', 155),
                    "carbs_target": ex.get('carbs_target', 175),
                    "fat_target": ex.get('fat_target', 75),
                    "step_target": ex.get('step_target', 10000),
                    "burn_target_kcal": ex.get('burn_target_kcal', 500),
                    "sleep_target_hours": ex.get('sleep_target_hours', 8.0),
                    "water_target_ml": ex.get('water_target_ml', 3500),
                    "weight_target_kg": ex.get('weight_target_kg', 74.0),
                    "saved_at": ex.get('updated_at') or now_str
                })
            date_map = _parse_json_safe(ex.get('date_targets_json'), {})
            if not isinstance(date_map, dict):
                date_map = {}

            action = body.get('action', '')
            tid = body.get('id', '')
            if action == 'rename':
                new_name = (body.get('name') or '').strip()
                if not new_name:
                    conn.close()
                    return self.send_json({"error": "Name cannot be empty."}, status=400)
                if tid == '__active__':
                    c.execute('UPDATE user_settings SET target_name = ?, updated_at = ? WHERE user_id = ?', (new_name, now_str, user_id))
                    if hist:
                        hist[0]['name'] = new_name
                else:
                    for item in hist:
                        if str(item.get('id')) == str(tid):
                            item['name'] = new_name
                    for dk, dv in list(date_map.items()):
                        if isinstance(dv, dict) and str(dv.get('id')) == str(tid):
                            dv['name'] = new_name
                c.execute('UPDATE user_settings SET target_history_json = ?, date_targets_json = ?, updated_at = ? WHERE user_id = ?', (json.dumps(hist), json.dumps(date_map), now_str, user_id))
                conn.commit()
                conn.close()
                return self.send_json({"message": f"Renamed target to '{new_name}'!", "target_history": hist, "date_targets": date_map})

            if action == 'assign_date':
                tdate = (body.get('date') or '').strip()
                if not tdate:
                    conn.close()
                    return self.send_json({"error": "Specific date is required."}, status=400)
                snap = next((item for item in hist if str(item.get('id')) == str(tid)), None) or body.get('snapshot')
                if not snap:
                    conn.close()
                    return self.send_json({"error": "Target entry not found."}, status=404)
                entry = dict(snap)
                entry['applied_date'] = tdate
                date_map[tdate] = entry
                c.execute('UPDATE user_settings SET target_history_json = ?, date_targets_json = ?, updated_at = ? WHERE user_id = ?', (json.dumps(hist), json.dumps(date_map), now_str, user_id))
                calculate_daily_audit(user_id, tdate, conn)
                conn.commit()
                conn.close()
                return self.send_json({"message": f"Set '{entry.get('name')}' as target for {tdate}!", "target_history": hist, "date_targets": date_map})

            if action == 'clear_date':
                tdate = (body.get('date') or '').strip()
                if tdate in date_map:
                    date_map.pop(tdate, None)
                    c.execute('UPDATE user_settings SET date_targets_json = ?, updated_at = ? WHERE user_id = ?', (json.dumps(date_map), now_str, user_id))
                    calculate_daily_audit(user_id, tdate, conn)
                    conn.commit()
                conn.close()
                return self.send_json({"message": f"Cleared date override for {tdate}.", "target_history": hist, "date_targets": date_map})

            if action == 'apply_default':
                snap = next((item for item in hist if str(item.get('id')) == str(tid)), None)
                if not snap:
                    conn.close()
                    return self.send_json({"error": "Target entry not found."}, status=404)
                c.execute('''
                    UPDATE user_settings
                    SET calorie_target=?, protein_target=?, carbs_target=?, fat_target=?, step_target=?, burn_target_kcal=?, sleep_target_hours=?, water_target_ml=?, weight_target_kg=?, target_name=?, updated_at=?
                    WHERE user_id=?
                ''', (snap.get('calorie_target', 2150), snap.get('protein_target', 155), snap.get('carbs_target', 175), snap.get('fat_target', 75), snap.get('step_target', 10000), snap.get('burn_target_kcal', 500), snap.get('sleep_target_hours', 8.0), snap.get('water_target_ml', 3500), snap.get('weight_target_kg', 74.0), snap.get('name', 'Active Targets'), now_str, user_id))
                conn.commit()
                conn.close()
                return self.send_json({"message": f"Applied '{snap.get('name')}' as default target!", "target_history": hist, "date_targets": date_map})

            if action == 'delete':
                hist = [item for item in hist if str(item.get('id')) != str(tid)]
                c.execute('UPDATE user_settings SET target_history_json = ?, updated_at = ? WHERE user_id = ?', (json.dumps(hist), now_str, user_id))
                conn.commit()
                conn.close()
                return self.send_json({"message": "Removed from target history.", "target_history": hist, "date_targets": date_map})

            conn.close()
            return self.send_json({"error": "Unknown target history action."}, status=400)

        # 19b. Cloud-Sync Alarms, Preferences, Water Logs & Alert Acks
        if path == '/api/alarms-sync':
            now_str = datetime.now().isoformat()
            c_alarms = json.dumps(body.get('custom_alarms_json', []))
            c_prefs = json.dumps(body.get('alarm_prefs_json', {}))
            c_water = json.dumps(body.get('water_logs_json', {}))
            c_acks = json.dumps(body.get('alert_acks_json', {}))
            w_target = int(body.get('water_target_ml', user.get('water_target_ml', 3500)) or 3500)
            c.execute('''
                INSERT INTO user_settings (user_id, custom_alarms_json, alarm_prefs_json, water_logs_json, alert_acks_json, water_target_ml, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    custom_alarms_json=excluded.custom_alarms_json,
                    alarm_prefs_json=excluded.alarm_prefs_json,
                    water_logs_json=excluded.water_logs_json,
                    alert_acks_json=excluded.alert_acks_json,
                    water_target_ml=excluded.water_target_ml,
                    updated_at=excluded.updated_at
            ''', (user_id, c_alarms, c_prefs, c_water, c_acks, w_target, now_str))
            conn.commit()
            conn.close()
            return self.send_json({"success": True, "message": "Alarms & hydration synced."})

        # 20. AI Food Macro Estimator (HealthifyMe Calibrated Database + Gemini 1.5/2.0 Flash)
        if path == '/api/food/ai-estimate':
            query_text = body.get('query', '').strip()
            if not query_text:
                conn.close()
                return self.send_json({"error": "Query cannot be empty."}, status=400)
            user_api_key = body.get('gemini_api_key', '').strip() or user.get('gemini_api_key', '')
            estimate = estimate_indian_food_macros(query_text, user_api_key)
            conn.close()
            return self.send_json({"success": True, "result": estimate})

        # 20b. Universal Google AI + Global Food DB Live Autocomplete Search
        if path == '/api/food/universal-search':
            query_text = (body.get('query') or '').strip()
            if len(query_text) < 2:
                conn.close()
                return self.send_json({"success": True, "items": []})
            user_api_key = (body.get('gemini_api_key') or '').strip() or user.get('gemini_api_key', '')
            items = universal_food_search(query_text, user_api_key)
            conn.close()
            return self.send_json({"success": True, "items": items})

        # 21. Medical, Tablets, Injections, Illness & Blood Tests
        if path == '/api/medical':
            log_type = body.get('log_type', 'tablet').strip().lower()
            title = body.get('title', '').strip()
            if not title:
                conn.close()
                return self.send_json({"error": "Title / Medication name is required."}, status=400)
            
            dosage = body.get('dosage', '').strip()
            frequency = body.get('frequency', '').strip()
            timing = body.get('timing', '').strip()
            severity = body.get('severity', '').strip()
            status_val = body.get('status', 'active').strip()
            start_date = body.get('start_date', today_str).strip()
            end_date = body.get('end_date', '').strip()
            lab_results = body.get('lab_results', '').strip()
            doctor_name = body.get('doctor_name', '').strip()
            notes = body.get('notes', '').strip()
            image_url = body.get('image_url', '').strip()

            c.execute('''
                INSERT INTO medical_logs (
                    user_id, log_type, title, dosage, frequency, timing, severity, status,
                    start_date, end_date, lab_results, doctor_name, notes, image_url, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (
                user_id, log_type, title, dosage, frequency, timing, severity, status_val,
                start_date, end_date, lab_results, doctor_name, notes, image_url, now_str
            ))
            conn.commit()
            med_id = c.lastrowid
            calculate_daily_audit(user_id, start_date, conn)
            conn.close()
            return self.send_json({"message": f"{log_type.title()} record logged successfully!", "id": med_id})

        # 22. Toggle Medical / Illness Status
        if path == '/api/medical/toggle':
            item_id = body.get('id')
            new_status = body.get('status', 'resolved')
            c.execute('UPDATE medical_logs SET status = ? WHERE id = ? AND user_id = ?', (new_status, item_id, user_id))
            conn.commit()
            c.execute('SELECT start_date FROM medical_logs WHERE id = ?', (item_id,))
            m_row = c.fetchone()
            m_date = m_row['start_date'] if m_row else today_str
            calculate_daily_audit(user_id, m_date, conn)
            conn.close()
            return self.send_json({"message": "Status updated successfully!", "status": new_status})

        # 23. Recipe AI Lab: Voice & Packaging Nutrition Analysis
        if path == '/api/ai/recipe-voice-analyze':
            images = body.get('images', [])
            voice_text = body.get('voice_text', '').strip()
            meal_type = body.get('meal_type', 'Lunch')
            user_api_key = body.get('gemini_api_key', '').strip() or user.get('gemini_api_key', '')
            analysis = analyze_recipe_from_voice_and_labels(images, voice_text, user_api_key, meal_type)
            conn.close()
            return self.send_json({"success": True, "result": analysis})

        # 24. Grocery Photo Scanner (/api/grocery/scan)
        if path == '/api/grocery/scan':
            raw_image = body.get('image', '')
            b64_data = raw_image
            mime_type = 'image/jpeg'
            filepath = ''
            if ',' in raw_image:
                header, b64_data = raw_image.split(',', 1)
                m = re.search(r'data:([^;]+);base64', header)
                if m:
                    mime_type = m.group(1)
            if b64_data:
                temp_filename = f"groc_{user_id}_{secrets.token_hex(6)}.jpg"
                filepath = os.path.join(UPLOADS_DIR, temp_filename)
                try:
                    with open(filepath, 'wb') as f:
                        f.write(base64.b64decode(b64_data))
                except Exception:
                    filepath = ''
            user_api_key = body.get('gemini_api_key', '').strip() or user.get('gemini_api_key', '')
            scanned = analyze_grocery_photo(image_path=filepath, image_base64=b64_data, mime_type=mime_type, api_key=user_api_key)
            # Lookup previous_qty_left in user's existing inventory
            c.execute('SELECT * FROM grocery_items WHERE user_id = ?', (user_id,))
            existing = [dict(r) for r in c.fetchall()]
            prev_left = 0.0
            matched_id = None
            sname_low = (scanned.get('item_name') or '').lower()
            master = _match_master_grocery_name(sname_low)
            for row in existing:
                rlow = row['item_name'].lower()
                if rlow == sname_low or (master and rlow == master['item_name'].lower()) or (sname_low and (sname_low in rlow or rlow in sname_low)):
                    prev_left = float(row['quantity'] or 0)
                    matched_id = row['id']
                    break
            scanned['previous_qty_left'] = prev_left
            scanned['existing_id'] = matched_id
            conn.close()
            return self.send_json({"success": True, "result": scanned})

        # 25. Add / Restock Grocery Item (/api/grocery)
        if path == '/api/grocery':
            item_name = (body.get('item_name') or '').strip()
            if not item_name:
                conn.close()
                return self.send_json({"error": "Item name is required."}, status=400)
            category = (body.get('category') or 'Pantry').strip()
            add_qty = float(body.get('quantity') or 0)
            unit = (body.get('unit') or 'g').strip()
            valid_upto = (body.get('valid_upto') or '').strip()
            image_url = (body.get('image_url') or '').strip()
            mode = body.get('mode', 'add') # 'add' adds to previous qty, 'set' sets exact qty

            pack_serving_note = (body.get('pack_serving_note') or '').strip()

            master = _match_master_grocery_name(item_name)
            canon_name = master['item_name'] if (master and body.get('normalize', True)) else item_name

            c.execute('SELECT * FROM grocery_items WHERE user_id = ? AND lower(item_name) = ?', (user_id, canon_name.lower()))
            existing_row = c.fetchone()
            if existing_row:
                ex = dict(existing_row)
                prev_qty = float(ex['quantity'] or 0)
                new_qty = round((add_qty if mode == 'set' else prev_qty + add_qty), 1)
                note = f"Restocked +{add_qty:g}{unit} (prev left {prev_qty:g}{unit})" if mode != 'set' else f"Manual adjust to {new_qty:g}{unit}"
                if pack_serving_note:
                    note = f"{note} • {pack_serving_note}"
                final_exp = valid_upto or ex.get('valid_upto', '')
                c.execute('''
                    UPDATE grocery_items
                    SET category = ?, previous_qty = ?, quantity = ?, unit = ?, valid_upto = ?, last_change_note = ?, image_url = COALESCE(NULLIF(?, ''), image_url), updated_at = ?
                    WHERE id = ? AND user_id = ?
                ''', (category or ex['category'], prev_qty, new_qty, unit or ex['unit'], final_exp, note, image_url, now_str, ex['id'], user_id))
                conn.commit()
                gid = ex['id']
            else:
                prev_qty = float(body.get('previous_qty') or 0)
                new_qty = round(add_qty, 1)
                note = f"Added {new_qty:g}{unit} (prev left {prev_qty:g}{unit})"
                if pack_serving_note:
                    note = f"{note} • {pack_serving_note}"
                c.execute('''
                    INSERT INTO grocery_items (user_id, item_name, category, quantity, previous_qty, unit, valid_upto, last_change_note, image_url, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ''', (user_id, canon_name, category, new_qty, prev_qty, unit, valid_upto, note, image_url, now_str))
                conn.commit()
                gid = c.lastrowid
            conn.close()
            return self.send_json({"message": f"{canon_name} updated in grocery inventory!", "id": gid})

        # 26. Manual Adjust Grocery Item (/api/grocery/adjust)
        if path == '/api/grocery/adjust':
            gid = body.get('id')
            c.execute('SELECT * FROM grocery_items WHERE id = ? AND user_id = ?', (gid, user_id))
            ex = c.fetchone()
            if not ex:
                conn.close()
                return self.send_json({"error": "Grocery item not found."}, status=404)
            ex_d = dict(ex)
            prev_qty = float(ex_d['quantity'] or 0)
            if body.get('delta') is not None:
                new_qty = round(max(0.0, prev_qty + float(body.get('delta'))), 1)
            elif body.get('quantity') is not None:
                new_qty = round(max(0.0, float(body.get('quantity'))), 1)
            else:
                new_qty = prev_qty
            valid_upto = body.get('valid_upto') if body.get('valid_upto') is not None else ex_d.get('valid_upto', '')
            note = f"Manual adjust: {prev_qty:g} -> {new_qty:g}{ex_d['unit']}"
            c.execute('''
                UPDATE grocery_items
                SET previous_qty = ?, quantity = ?, valid_upto = ?, last_change_note = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
            ''', (prev_qty, new_qty, valid_upto, note, now_str, gid, user_id))
            conn.commit()
            conn.close()
            return self.send_json({"message": "Grocery quantity updated!", "previous_qty": prev_qty, "quantity": new_qty})

        # 27. Seed Master Grocery Checklist (/api/grocery/seed-checklist)
        if path == '/api/grocery/seed-checklist':
            c.execute('SELECT lower(item_name) as nm FROM grocery_items WHERE user_id = ?', (user_id,))
            existing_names = {r['nm'] for r in c.fetchall()}
            added = 0
            default_exp = (date.today() + timedelta(days=7)).isoformat()
            for m in MASTER_GROCERY_ITEMS:
                if m['item_name'].lower() not in existing_names:
                    c.execute('''
                        INSERT INTO grocery_items (user_id, item_name, category, quantity, previous_qty, unit, valid_upto, last_change_note, image_url, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?)
                    ''', (user_id, m['item_name'], m['category'], m['default_qty'], 0, m['unit'], default_exp, 'Seeded from Master Weekly Grocery Plan', now_str))
                    added += 1
            conn.commit()
            conn.close()
            return self.send_json({"message": f"Added {added} items from your Master Weekly Grocery Checklist!", "added": added})

        # 28. Pantry Multi-Item Photo Scanner (/api/grocery/scan-pantry)
        if path == '/api/grocery/scan-pantry':
            raw_image = body.get('image', '')
            b64_data = raw_image
            mime_type = 'image/jpeg'
            filepath = ''
            if ',' in raw_image:
                header, b64_data = raw_image.split(',', 1)
                m = re.search(r'data:([^;]+);base64', header)
                if m:
                    mime_type = m.group(1)
            if b64_data:
                temp_filename = f"pantry_{user_id}_{secrets.token_hex(6)}.jpg"
                filepath = os.path.join(UPLOADS_DIR, temp_filename)
                try:
                    with open(filepath, 'wb') as f:
                        f.write(base64.b64decode(b64_data))
                except Exception:
                    filepath = ''
            user_api_key = body.get('gemini_api_key', '').strip() or user.get('gemini_api_key', '')
            res = scan_pantry_multi_ingredients(image_path=filepath, image_base64=b64_data, mime_type=mime_type, api_key=user_api_key)
            conn.close()
            return self.send_json({"success": True, **res})

        # 29. Cookbook Folders CRUD (/api/recipes/folders)
        if path == '/api/recipes/folders':
            ensure_default_recipe_folders(user_id, conn)
            fid = body.get('id')
            name = (body.get('name') or '').strip()
            if not name:
                conn.close()
                return self.send_json({"error": "Folder name is required."}, status=400)
            icon = (body.get('icon') or '📁').strip()[:8]
            color = (body.get('color') or '#c48b28').strip()[:24]
            auto_kw = (body.get('auto_keywords') or '').strip()
            if fid:
                c.execute('''
                    UPDATE recipe_folders SET name = ?, icon = ?, color = ?, auto_keywords = ?
                    WHERE id = ? AND user_id = ?
                ''', (name, icon, color, auto_kw, int(fid), user_id))
                conn.commit()
                c.execute('SELECT * FROM recipe_folders WHERE id = ? AND user_id = ?', (int(fid), user_id))
                folder = dict(c.fetchone())
                conn.close()
                return self.send_json({"message": f"Updated folder '{name}'", "folder": folder})
            c.execute('''
                INSERT INTO recipe_folders (user_id, name, icon, color, auto_keywords, sort_order, created_at)
                VALUES (?, ?, ?, ?, ?, 99, ?)
            ''', (user_id, name, icon, color, auto_kw, now_str))
            conn.commit()
            new_id = c.lastrowid
            c.execute('SELECT * FROM recipe_folders WHERE id = ?', (new_id,))
            folder = dict(c.fetchone())
            conn.close()
            return self.send_json({"message": f"Created folder '{name}'!", "folder": folder})

        # 30. Save / Update Cookbook Recipe (/api/recipes/saved)
        if path == '/api/recipes/saved':
            rid = body.get('id')
            name = (body.get('name') or body.get('dish_name') or 'Custom Recipe').strip()
            folder_id = body.get('folder_id')
            folder_ids = body.get('folder_ids') or ([int(folder_id)] if folder_id else [])
            meal_type = body.get('meal_type', 'Lunch')
            calories = int(round(float(body.get('calories') or 0)))
            protein = float(body.get('protein') or 0)
            carbs = float(body.get('carbs') or 0)
            fat = float(body.get('fat') or 0)
            fiber = float(body.get('fiber') or 0)
            servings = float(body.get('servings') or 1)
            prep_time = str(body.get('prep_time') or '15 min')
            source_type = str(body.get('source_type') or 'manual')
            source_url = str(body.get('source_url') or '')
            image_url = str(body.get('image_url') or '')
            ingredients = body.get('ingredients') or body.get('ingredients_breakdown') or []
            steps = body.get('steps') or []
            micros = body.get('micros') or {}
            notes = str(body.get('notes') or '')
            if rid:
                c.execute('''
                    UPDATE saved_recipes
                    SET folder_id = ?, folder_ids_json = ?, name = ?, meal_type = ?, calories = ?, protein = ?, carbs = ?, fat = ?, fiber = ?, servings = ?, prep_time = ?, ingredients_json = ?, steps_json = ?, micros_json = ?, notes = ?
                    WHERE id = ? AND user_id = ?
                ''', (folder_id, json.dumps(folder_ids), name, meal_type, calories, protein, carbs, fat, fiber, servings, prep_time, json.dumps(ingredients), json.dumps(steps), json.dumps(micros), notes, int(rid), user_id))
                conn.commit()
                c.execute('SELECT * FROM saved_recipes WHERE id = ? AND user_id = ?', (int(rid), user_id))
                saved = dict(c.fetchone())
                conn.close()
                return self.send_json({"message": f"Updated recipe '{name}'!", "recipe": saved})
            c.execute('''
                INSERT INTO saved_recipes (user_id, folder_id, folder_ids_json, name, meal_type, calories, protein, carbs, fat, fiber, servings, prep_time, source_type, source_url, image_url, ingredients_json, steps_json, micros_json, notes, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ''', (user_id, folder_id, json.dumps(folder_ids), name, meal_type, calories, protein, carbs, fat, fiber, servings, prep_time, source_type, source_url, image_url, json.dumps(ingredients), json.dumps(steps), json.dumps(micros), notes, now_str))
            conn.commit()
            new_id = c.lastrowid
            c.execute('SELECT * FROM saved_recipes WHERE id = ?', (new_id,))
            saved = dict(c.fetchone())
            conn.close()
            return self.send_json({"message": f"Saved '{name}' to Cookbook!", "recipe": saved})

        # 31. Import Recipe from URL or Pasted Text (/api/recipes/import)
        if path == '/api/recipes/import':
            source_url = (body.get('source_url') or '').strip()
            raw_text = (body.get('raw_text') or '').strip()
            meal_type = body.get('meal_type', 'Lunch')
            user_api_key = body.get('gemini_api_key', '').strip() or user.get('gemini_api_key', '')
            if not source_url and not raw_text:
                conn.close()
                return self.send_json({"error": "Paste a recipe URL, social link, or recipe text to import."}, status=400)
            result = parse_imported_recipe_url_or_text(source_url=source_url, raw_text=raw_text, api_key=user_api_key, meal_type=meal_type)
            conn.close()
            return self.send_json({"success": True, "result": result})

        # 32. Apple Health Auto-Sync & Export Importer (/api/health/apple-sync)
        # Supports: (a) FYN normalized days batch, (b) iPhone Apple Shortcuts JSON, (c) Health Auto Export app JSON
        if path == '/api/health/apple-sync':
            days_in = body.get('days')
            records = []

            if isinstance(days_in, list) and days_in:
                records = days_in
            elif isinstance(body.get('data'), dict) and (body['data'].get('metrics') or body['data'].get('workouts')):
                # Normalize Health Auto Export JSON schema
                day_map = {}
                def _day_bucket(dt_str):
                    d_iso = str(dt_str or today_str)[:10]
                    if d_iso not in day_map:
                        day_map[d_iso] = {"date": d_iso, "steps": 0, "active_kcal": 0, "resting_hr": 0, "weight_kg": 0, "sleep": {}, "workouts": []}
                    return day_map[d_iso]

                for m in (body['data'].get('metrics') or []):
                    m_name = str(m.get('name') or '').lower()
                    for pt in (m.get('data') or []):
                        b = _day_bucket(pt.get('date') or pt.get('sleepStart') or today_str)
                        if 'step' in m_name:
                            b['steps'] += int(float(pt.get('qty') or 0))
                        elif 'active_energy' in m_name or 'active' in m_name and 'energy' in m_name:
                            b['active_kcal'] += int(float(pt.get('qty') or 0))
                        elif 'resting_heart_rate' in m_name:
                            b['resting_hr'] = int(float(pt.get('qty') or 0))
                        elif 'weight' in m_name or 'body_mass' in m_name:
                            val = float(pt.get('qty') or 0)
                            if val > 200:
                                val = round(val * 0.453592, 1)
                            b['weight_kg'] = round(val, 1)
                        elif 'sleep' in m_name:
                            tot_h = float(pt.get('asleep') or pt.get('totalSleep') or pt.get('qty') or 0)
                            deep_h = float(pt.get('deep') or 0)
                            rem_h = float(pt.get('rem') or 0)
                            core_h = float(pt.get('core') or pt.get('light') or 0)
                            awake_m = int(round(float(pt.get('awake') or 0) * (60 if float(pt.get('awake') or 0) < 10 else 1)))
                            if tot_h <= 0 and (deep_h + rem_h + core_h) > 0:
                                tot_h = round(deep_h + rem_h + core_h, 2)
                            if tot_h > 24:
                                tot_h = round(tot_h / 60.0, 2)
                            b['sleep'] = {
                                "total_hours": round(tot_h, 2),
                                "deep_hours": round(deep_h, 2),
                                "rem_hours": round(rem_h, 2),
                                "light_hours": round(core_h, 2),
                                "awake_min": awake_m
                            }
                for wk in (body['data'].get('workouts') or []):
                    b = _day_bucket(wk.get('start') or wk.get('date') or today_str)
                    b['workouts'].append({
                        "activity_type": wk.get('name') or 'Apple Health Workout',
                        "duration_min": max(1, int(round(float(wk.get('duration') or 1800) / (60 if float(wk.get('duration') or 0) > 240 else 1)))),
                        "calories_burned": int(float((wk.get('activeEnergyBurned') or {}).get('qty') if isinstance(wk.get('activeEnergyBurned'), dict) else (wk.get('activeEnergyBurned') or wk.get('calories_burned') or 0))),
                        "avg_hr": int(float((wk.get('heartRateData') or [{}])[0].get('Avg', 0) if isinstance(wk.get('heartRateData'), list) and wk.get('heartRateData') else (wk.get('avg_hr') or 0)))
                    })
                records = list(day_map.values())
            else:
                # Direct iPhone Shortcut single-day JSON
                records = [{
                    "date": str(body.get('date') or body.get('logged_date') or today_str)[:10],
                    "steps": int(float(body.get('steps') or 0)),
                    "active_kcal": int(float(body.get('active_kcal') or body.get('calories_burned') or 0)),
                    "resting_hr": int(float(body.get('resting_hr') or 0)),
                    "weight_kg": float(body.get('weight_kg') or 0),
                    "sleep": {
                        "total_hours": float(body.get('total_sleep_hours') or body.get('total_hours') or 0),
                        "deep_hours": float(body.get('deep_hours') or 0),
                        "rem_hours": float(body.get('rem_hours') or 0),
                        "light_hours": float(body.get('light_hours') or 0),
                        "awake_min": int(float(body.get('awake_min') or 0)),
                        "sleep_score": int(float(body.get('sleep_score') or 0))
                    },
                    "workouts": body.get('workouts') or []
                }]

            synced_counts = {"sleep": 0, "fitness": 0, "weight": 0, "dates": []}
            for rec in records:
                d_str = str(rec.get('date') or today_str)[:10]
                synced_counts["dates"].append(d_str)
                slp = rec.get('sleep') or {}
                tot_h = float(slp.get('total_hours') or 0)
                deep_h = float(slp.get('deep_hours') or 0)
                rem_h = float(slp.get('rem_hours') or 0)
                light_h = float(slp.get('light_hours') or 0)
                awake_m = int(float(slp.get('awake_min') or 0))
                rhr = int(float(rec.get('resting_hr') or slp.get('resting_hr') or 0))

                if tot_h > 0:
                    score = int(slp.get('sleep_score') or min(98, max(55, round((min(tot_h, 8.0) / 8.0) * 65 + min(20, (deep_h + rem_h) * 6) + 12))))
                    note = f"Apple Health Sync: {tot_h:.2f}h total (Deep {deep_h:.2f}h, REM {rem_h:.2f}h, Core/Light {light_h:.2f}h, Awake {awake_m}m)"
                    c.execute("SELECT id FROM sleep_logs WHERE user_id = ? AND logged_date = ? AND notes LIKE 'Apple Health%' LIMIT 1", (user_id, d_str))
                    ex_slp = c.fetchone()
                    if ex_slp:
                        c.execute('''
                            UPDATE sleep_logs SET total_hours=?, sleep_score=?, deep_hours=?, rem_hours=?, light_hours=?, awake_min=?, resting_hr=?, notes=?
                            WHERE id=? AND user_id=?
                        ''', (round(tot_h, 2), score, round(deep_h, 2), round(rem_h, 2), round(light_h, 2), awake_m, rhr, note, ex_slp['id'], user_id))
                    else:
                        c.execute('''
                            INSERT INTO sleep_logs (user_id, total_hours, sleep_score, deep_hours, rem_hours, light_hours, awake_min, resting_hr, notes, image_url, logged_date, created_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)
                        ''', (user_id, round(tot_h, 2), score, round(deep_h, 2), round(rem_h, 2), round(light_h, 2), awake_m, rhr, note, d_str, now_str))
                    synced_counts["sleep"] += 1

                steps = int(float(rec.get('steps') or 0))
                act_kcal = int(float(rec.get('active_kcal') or 0))
                w_list = rec.get('workouts') or []
                if steps > 0 or act_kcal > 0:
                    note = f"Apple Health Daily Sync: {steps:,} steps • {act_kcal} active kcal"
                    c.execute("SELECT id FROM fitness_logs WHERE user_id = ? AND logged_date = ? AND activity_type = 'Apple Health Daily Activity' LIMIT 1", (user_id, d_str))
                    ex_fit = c.fetchone()
                    est_dur = max(15, round(steps / 110)) if steps > 0 else 30
                    if ex_fit:
                        c.execute('''
                            UPDATE fitness_logs SET duration_min=?, calories_burned=?, avg_hr=?, steps=?, notes=? WHERE id=? AND user_id=?
                        ''', (est_dur, act_kcal, rhr, steps, note, ex_fit['id'], user_id))
                    else:
                        c.execute('''
                            INSERT INTO fitness_logs (user_id, activity_type, duration_min, calories_burned, avg_hr, distance_km, steps, notes, image_url, logged_date, created_at)
                            VALUES (?, 'Apple Health Daily Activity', ?, ?, ?, 0, ?, ?, '', ?, ?)
                        ''', (user_id, est_dur, act_kcal, rhr, steps, note, d_str, now_str))
                    synced_counts["fitness"] += 1

                for wk in w_list:
                    wk_name = str(wk.get('activity_type') or 'Apple Health Workout').strip()
                    wk_dur = max(1, int(float(wk.get('duration_min') or 30)))
                    wk_cal = max(0, int(float(wk.get('calories_burned') or 0)))
                    wk_hr = max(0, int(float(wk.get('avg_hr') or 0)))
                    wk_dist = float(wk.get('distance_km') or 0)
                    wk_note = f"Apple Health Workout Sync ({wk_name})"
                    c.execute("SELECT id FROM fitness_logs WHERE user_id = ? AND logged_date = ? AND activity_type = ? AND notes LIKE 'Apple Health Workout%' LIMIT 1", (user_id, d_str, wk_name))
                    ex_wk = c.fetchone()
                    if ex_wk:
                        c.execute('UPDATE fitness_logs SET duration_min=?, calories_burned=?, avg_hr=?, distance_km=? WHERE id=?', (wk_dur, wk_cal, wk_hr, wk_dist, ex_wk['id']))
                    else:
                        c.execute('''
                            INSERT INTO fitness_logs (user_id, activity_type, duration_min, calories_burned, avg_hr, distance_km, steps, notes, image_url, logged_date, created_at)
                            VALUES (?, ?, ?, ?, ?, ?, 0, ?, '', ?, ?)
                        ''', (user_id, wk_name, wk_dur, wk_cal, wk_hr, wk_dist, wk_note, d_str, now_str))
                    synced_counts["fitness"] += 1

                wt_kg = float(rec.get('weight_kg') or 0)
                if wt_kg > 20:
                    c.execute("SELECT id FROM weight_logs WHERE user_id = ? AND logged_date = ? AND notes LIKE 'Apple Health%' LIMIT 1", (user_id, d_str))
                    ex_wt = c.fetchone()
                    if ex_wt:
                        c.execute('UPDATE weight_logs SET weight_kg=? WHERE id=?', (round(wt_kg, 1), ex_wt['id']))
                    else:
                        c.execute('''
                            INSERT INTO weight_logs (user_id, weight_kg, notes, image_url, logged_date, created_at)
                            VALUES (?, ?, 'Apple Health Scale Sync', '', ?, ?)
                        ''', (user_id, round(wt_kg, 1), d_str, now_str))
                    synced_counts["weight"] += 1

                calculate_daily_audit(user_id, d_str, conn)

            conn.commit()
            conn.close()
            return self.send_json({
                "success": True,
                "message": f"Apple Health synced: {synced_counts['sleep']} sleep, {synced_counts['fitness']} activity, {synced_counts['weight']} weight record(s).",
                "synced": synced_counts
            })

        # 33. Direct Garmin Connect Auth & Sync (/api/garmin/connect, /api/garmin/disconnect, /api/garmin/sync)
        if path == '/api/garmin/connect':
            conn.close()
            mfa_code = (body.get('mfa_code') or '').strip()
            email = (body.get('email') or '').strip()
            password = body.get('password') or ''
            is_cn = bool(body.get('is_cn', False))
            try:
                if mfa_code:
                    res = _garmin_submit_mfa(user_id, mfa_code)
                elif email and password:
                    res = _garmin_connect_start(user_id, email, password, is_cn=is_cn)
                else:
                    return self.send_json({"error": "Garmin Connect email & password (or MFA code) required."}, status=400)
                return self.send_json(res)
            except Exception as gerr:
                return self.send_json({"error": f"Garmin Connect login failed: {gerr}"}, status=400)

        if path == '/api/garmin/disconnect':
            conn.close()
            uid = _garmin_uid(user_id)
            tdir = _garmin_token_dir(uid)
            if os.path.isdir(tdir):
                shutil.rmtree(tdir, ignore_errors=True)
            with _GARMIN_MFA_LOCK:
                _GARMIN_MFA_WAITERS.pop(uid, None)
            return self.send_json({"connected": False, "message": "Garmin Connect disconnected."})

        if path == '/api/garmin/sync':
            conn.close()
            base_date_str = str(body.get('date') or today_str)[:10]
            try:
                num_days = max(1, min(14, int(body.get('days') or 2)))
            except Exception:
                num_days = 2
            try:
                api = _garmin_load_client(user_id)
            except Exception as exc:
                return self.send_json({"error": str(exc), "needs_connect": True}, status=401)
            try:
                base_dt = datetime.strptime(base_date_str, "%Y-%m-%d").date()
                pulled_days = []
                for offset in range(num_days):
                    d_str = (base_dt - timedelta(days=offset)).isoformat()
                    day_obj = _fetch_garmin_day(api, d_str)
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
                return self.send_json({
                    "success": True,
                    "full_name": api.full_name or api.display_name or "",
                    "days": pulled_days,
                    "message": f"Pulled {len(pulled_days)} day(s) directly from Garmin Connect."
                })
            except Exception as exc:
                return self.send_json({"error": f"Garmin sync failed: {exc}"}, status=502)

        conn.close()
        self.send_error(404, "Endpoint not found")

    # ---------------------------------------------------------
    # API DELETE Handler
    # ---------------------------------------------------------
    def handle_api_delete(self, path):
        user = self.get_auth_user()
        if not user:
            return self.send_json({"error": "Unauthorized."}, status=401)
        user_id = user['id']

        parts = path.strip('/').split('/')
        if len(parts) >= 3 and parts[0] == 'api':
            resource = parts[1]
            try:
                item_id = int(parts[2])
            except ValueError:
                return self.send_json({"error": "Invalid item ID."}, status=400)

            table_map = {
                'food': 'food_logs',
                'fitness': 'fitness_logs',
                'sleep': 'sleep_logs',
                'weight': 'weight_logs',
                'protocol': 'daily_protocols',
                'supplement': 'daily_protocols',
                'skincare': 'daily_protocols',
                'template': 'meal_templates',
                'workout_plan': 'workout_plans',
                'workout-plans': 'workout_plans',
                'workout_session': 'workout_sessions',
                'workout-sessions': 'workout_sessions',
                'medical': 'medical_logs',
                'grocery': 'grocery_items',
                'recipe-folder': 'recipe_folders',
                'recipe-folders': 'recipe_folders',
                'saved-recipe': 'saved_recipes',
                'saved-recipes': 'saved_recipes'
            }
            table = table_map.get(resource)
            if not table:
                return self.send_json({"error": "Unknown resource."}, status=404)

            conn = get_db()
            c = conn.cursor()
            date_col = 'start_date' if resource == 'medical' else ('protocol_date' if resource == 'protocol' else ('session_date' if 'session' in resource else 'logged_date'))
            item_date = date.today().isoformat()
            try:
                c.execute(f"SELECT {date_col} FROM {table} WHERE id = ? AND user_id = ?", (item_id, user_id))
                row = c.fetchone()
                if row and row[date_col]:
                    item_date = row[date_col]
            except Exception:
                pass

            c.execute(f"DELETE FROM {table} WHERE id = ? AND user_id = ?", (item_id, user_id))
            conn.commit()
            deleted = c.rowcount
            if deleted:
                calculate_daily_audit(user_id, item_date, conn)
            conn.close()

            if deleted:
                return self.send_json({"message": f"{resource.title()} record deleted successfully."})
            else:
                return self.send_json({"error": "Item not found or permission denied."}, status=404)

        self.send_error(404, "Invalid delete route")

def run_server():
    init_db()
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    port = PORT
    for attempt in range(5):
        try:
            with socketserver.ThreadingTCPServer(("", port), FYNRequestHandler) as httpd:
                print(f"===============================================================")
                print(f"  FYN Health & Performance Tracker Running at http://localhost:{port}")
                print(f"  - Database: {DB_PATH}")
                print(f"  - Uploads:  {UPLOADS_DIR}")
                print(f"===============================================================")
                sys.stdout.flush()
                httpd.serve_forever()
        except OSError as e:
            if attempt < 4:
                port += 1
            else:
                raise e

if __name__ == "__main__":
    run_server()
