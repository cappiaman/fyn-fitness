-- Optional 1-Time Supabase SQL: Run in Supabase SQL Editor (https://supabase.com/dashboard/project/oqrlyhcgilmqnynvhunr/sql)
-- Enables 24/7 direct iPhone Apple Shortcuts & Health Auto Export webhook pushes straight into FYN Cloud without any local server.

CREATE OR REPLACE FUNCTION public.fyn_apple_health_sync(
  p_token text,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_user_id bigint;
  v_date text;
  v_steps integer;
  v_kcal integer;
  v_rhr integer;
  v_weight numeric;
  v_sleep_h numeric;
  v_deep_h numeric;
  v_rem_h numeric;
  v_light_h numeric;
  v_score integer;
BEGIN
  SELECT user_id INTO v_user_id FROM public.sessions WHERE token = p_token LIMIT 1;
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('error', 'Unauthorized or expired sync token.');
  END IF;

  v_date := COALESCE(NULLIF(left(p_payload->>'date', 10), ''), to_char(CURRENT_DATE, 'YYYY-MM-DD'));
  v_steps := COALESCE(NULLIF(p_payload->>'steps', '')::integer, 0);
  v_kcal := COALESCE(NULLIF(p_payload->>'active_kcal', '')::integer, 0);
  v_rhr := COALESCE(NULLIF(p_payload->>'resting_hr', '')::integer, 0);
  v_weight := COALESCE(NULLIF(p_payload->>'weight_kg', '')::numeric, 0);
  v_sleep_h := COALESCE(NULLIF(p_payload->>'total_sleep_hours', '')::numeric, 0);
  v_deep_h := COALESCE(NULLIF(p_payload->>'deep_hours', '')::numeric, 0);
  v_rem_h := COALESCE(NULLIF(p_payload->>'rem_hours', '')::numeric, 0);
  v_light_h := COALESCE(NULLIF(p_payload->>'light_hours', '')::numeric, 0);

  IF v_sleep_h > 0 THEN
    v_score := COALESCE(NULLIF(p_payload->>'sleep_score', '')::integer, LEAST(98, GREATEST(55, ROUND((LEAST(v_sleep_h, 8.0) / 8.0) * 65 + LEAST(20, (v_deep_h + v_rem_h) * 6) + 12)::integer)));
    IF EXISTS (SELECT 1 FROM public.sleep_logs WHERE user_id = v_user_id AND logged_date = v_date AND notes ILIKE 'Apple Health%') THEN
      UPDATE public.sleep_logs
      SET total_hours = v_sleep_h, sleep_score = v_score, deep_hours = v_deep_h, rem_hours = v_rem_h, light_hours = v_light_h, resting_hr = v_rhr,
          notes = format('Apple Health Sync: %sh total (Deep %sh, REM %sh, Light %sh)', v_sleep_h, v_deep_h, v_rem_h, v_light_h)
      WHERE user_id = v_user_id AND logged_date = v_date AND notes ILIKE 'Apple Health%';
    ELSE
      INSERT INTO public.sleep_logs (user_id, total_hours, sleep_score, deep_hours, rem_hours, light_hours, resting_hr, notes, logged_date)
      VALUES (v_user_id, v_sleep_h, v_score, v_deep_h, v_rem_h, v_light_h, v_rhr,
              format('Apple Health Sync: %sh total (Deep %sh, REM %sh, Light %sh)', v_sleep_h, v_deep_h, v_rem_h, v_light_h), v_date);
    END IF;
  END IF;

  IF v_steps > 0 OR v_kcal > 0 THEN
    IF EXISTS (SELECT 1 FROM public.fitness_logs WHERE user_id = v_user_id AND logged_date = v_date AND activity_type = 'Apple Health Daily Activity') THEN
      UPDATE public.fitness_logs
      SET steps = v_steps, calories_burned = v_kcal, avg_hr = v_rhr, duration_min = GREATEST(15, v_steps / 110),
          notes = format('Apple Health Daily Sync: %s steps • %s active kcal', v_steps, v_kcal)
      WHERE user_id = v_user_id AND logged_date = v_date AND activity_type = 'Apple Health Daily Activity';
    ELSE
      INSERT INTO public.fitness_logs (user_id, activity_type, duration_min, calories_burned, avg_hr, distance_km, steps, notes, logged_date)
      VALUES (v_user_id, 'Apple Health Daily Activity', GREATEST(15, v_steps / 110), v_kcal, v_rhr, 0, v_steps,
              format('Apple Health Daily Sync: %s steps • %s active kcal', v_steps, v_kcal), v_date);
    END IF;
  END IF;

  IF v_weight > 20 THEN
    IF EXISTS (SELECT 1 FROM public.weight_logs WHERE user_id = v_user_id AND logged_date = v_date AND notes ILIKE 'Apple Health%') THEN
      UPDATE public.weight_logs SET weight_kg = v_weight WHERE user_id = v_user_id AND logged_date = v_date AND notes ILIKE 'Apple Health%';
    ELSE
      INSERT INTO public.weight_logs (user_id, weight_kg, notes, logged_date)
      VALUES (v_user_id, v_weight, 'Apple Health Scale Sync', v_date);
    END IF;
  END IF;

  RETURN jsonb_build_object('success', true, 'date', v_date, 'synced_sleep', v_sleep_h > 0, 'synced_steps', v_steps, 'synced_kcal', v_kcal);
END;
$$;
