/**
 * FYN — Official Supabase Cloud Backend Client & Live API Bridge
 * Project: FYN Health OS (oqrlyhcgilmqnynvhunr) — Region: ap-south-1 (Mumbai, India)
 * Organization: cappiaman
 *
 * Provides complete serverless cloud persistence for fynindia.shop:
 * - Authentication & multi-user authorizations (public.users, public.sessions)
 * - Profile updates & clinical reports
 * - Meal plate logs & nutritional tracking (public.food_logs)
 * - Workout sessions & Hevy tracker (public.workout_sessions)
 * - Daily protocols & habit checkoffs (public.daily_protocols)
 * - Daily journal reflections (public.daily_journals)
 * - AI audits & smart telemetry scoring (public.daily_ai_audits)
 * - Public consultation & inquiry forms (public.inquiries)
 */

const SUPABASE_CONFIG = {
  url: 'https://oqrlyhcgilmqnynvhunr.supabase.co',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9xcmx5aGNnaWxtcW55bnZodW5yIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU1MjMxNTEsImV4cCI6MjExMTA5OTE1MX0.gJBweQQGwLqaxj5Uu35bgxQQkx_vfKmppoazebV0YqU',
  publishableKey: 'sb_publishable_lL-6D43-pOssH8hlE_ekvA_zLZT1Vg2'
};

let _supabaseClient = null;

function getSupabaseClient() {
  if (!_supabaseClient && window.supabase) {
    try {
      // Use modern publishable key with legacy anon key fallback
      const key = SUPABASE_CONFIG.publishableKey || SUPABASE_CONFIG.anonKey;
      _supabaseClient = window.supabase.createClient(SUPABASE_CONFIG.url, key);
      console.log('[FYN Supabase] Cloud backend initialized with publishable key:', SUPABASE_CONFIG.url);
    } catch (e) {
      console.warn('[FYN Supabase] Initializing with anonKey fallback:', e);
      _supabaseClient = window.supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey);
    }
  }
  return _supabaseClient;
}

// Client-side SHA-256 for password hashing (matches server.py)
async function hashPasswordWithSalt(password, salt) {
  const encoder = new TextEncoder();
  const data = encoder.encode(password + salt);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function generateRandomHex(len = 16) {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('');
}

// ===================================================================
// ===================================================================
// DYNAMIC REAL-TIME AI AUDIT ENGINE (THE MASTER BRAIN)
// Unified Biometrics & Telemetry Scoring Engine
// Calculates honest physiological score and syncs public.daily_ai_audits
// ===================================================================
async function recalculateSupabaseAiAudit(sb, userId, dateStr) {
  try {
    const qDate = dateStr || new Date().toISOString().split('T')[0];
    const targetUid = (userId === 3 || userId === 5) ? 5 : (userId || 5);

    const [foodRes, fitRes, sleepRes, userRes, setRes, protoRes, medRes] = await Promise.all([
      sb.from('food_logs').select('*').eq('user_id', targetUid).eq('logged_date', qDate).order('created_at', { ascending: true }),
      sb.from('fitness_logs').select('*').eq('user_id', targetUid).eq('logged_date', qDate).order('created_at', { ascending: true }),
      sb.from('sleep_logs').select('*').eq('user_id', targetUid).eq('logged_date', qDate).order('created_at', { ascending: false }).limit(1),
      sb.from('users').select('*').eq('id', targetUid).limit(1),
      sb.from('user_settings').select('*').eq('user_id', targetUid).limit(1),
      sb.from('daily_protocols').select('*').eq('user_id', targetUid).eq('protocol_date', qDate),
      sb.from('medical_logs').select('*').eq('user_id', targetUid).order('start_date', { ascending: false })
    ]);

    const foods = foodRes.data || [];
    const fits = fitRes.data || [];
    const sleep = (sleepRes.data && sleepRes.data[0]) || null;
    const user = (userRes.data && userRes.data[0]) || {};
    const rawSettings = (setRes.data && setRes.data[0]) || {};
    const dateTargetsMap = (rawSettings.date_targets_json && typeof rawSettings.date_targets_json === 'object') ? rawSettings.date_targets_json : {};
    const settings = (dateTargetsMap[qDate] && typeof dateTargetsMap[qDate] === 'object')
      ? { ...rawSettings, ...dateTargetsMap[qDate] }
      : rawSettings;
    const protocols = protoRes.data || [];
    const medLogs = medRes.data || [];

    const activeIllnesses = medLogs.filter(m => m.log_type === 'illness' && (m.status === 'active' || !m.end_date || m.end_date >= qDate) && m.start_date <= qDate);
    const activeMeds = medLogs.filter(m => (m.log_type === 'tablet' || m.log_type === 'injection' || m.log_type === 'medication') && m.status === 'active' && m.start_date <= qDate && (!m.end_date || m.end_date >= qDate));
    const latestBlood = medLogs.filter(m => m.log_type === 'blood_test' && m.start_date <= qDate)[0] || null;

    const totalCal = foods.reduce((acc, f) => acc + (f.calories || 0), 0);
    const totalProtein = foods.reduce((acc, f) => acc + (parseFloat(f.protein) || 0), 0);
    const targetCal = settings.calorie_target || 2150;
    const targetProtein = settings.protein_target || 150;
    const targetSteps = settings.step_target || 10000;
    const targetBurn = settings.burn_target_kcal || 500;

    const totalBurn = fits.reduce((acc, f) => acc + (f.calories_burned || 0), 0);
    const totalSteps = fits.reduce((acc, f) => acc + (f.steps || 0), 0);
    const habitsDone = protocols.filter(p => p.completed).length;
    const habitsTotal = protocols.length;

    // 1. Food Score — Honest Zero Marks if no meals logged
    let foodScore = 0;
    if (foods.length > 0 && totalCal > 0) {
      const calRatio = totalCal / targetCal;
      const proteinRatio = totalProtein / targetProtein;
      let cScore = 100 - Math.min(50, Math.abs(1 - calRatio) * 60);
      let pScore = Math.min(100, proteinRatio * 100);
      foodScore = Math.max(10, Math.round(cScore * 0.5 + pScore * 0.5));
    }

    // 2. Exercise Score — Honest Zero Marks if no workout/steps logged (unless clinical illness rest active)
    let exerciseScore = 0;
    if (fits.length > 0 || totalSteps > 0 || totalBurn > 0) {
      const stepScore = Math.min(100, Math.round((totalSteps / targetSteps) * 100));
      const burnScore = Math.min(100, Math.round((totalBurn / targetBurn) * 100));
      exerciseScore = Math.max(10, Math.round(stepScore * 0.5 + burnScore * 0.5));
    }
    if (activeIllnesses.length > 0) {
      // Do not penalize client score when ill — clinical rest is paramount
      exerciseScore = Math.max(exerciseScore, 85);
    }

    // 3. Sleep Score — Honest Zero Marks if no sleep logged
    let sleepScore = 0;
    if (sleep && parseFloat(sleep.total_hours || 0) > 0) {
      sleepScore = sleep.sleep_score || Math.min(100, Math.round(((parseFloat(sleep.total_hours)) / 8.0) * 100));
    }

    // 4. Recovery Score — Based on verified habits, medical compliance, and sleep recovery
    let recoveryScore = 0;
    const habitsPct = (habitsTotal > 0) ? Math.round((habitsDone / habitsTotal) * 100) : 0;
    if (sleepScore > 0 || habitsDone > 0 || activeMeds.length > 0) {
      const sleepWeight = sleepScore > 0 ? sleepScore * 0.5 : 0;
      const habitWeight = habitsPct * 0.35;
      const medBonus = activeMeds.length > 0 ? 15 : 0;
      recoveryScore = Math.min(100, Math.round(sleepWeight + habitWeight + medBonus));
    }

    // Overall Score — Real weighted mathematical calculation
    const overallScore = Math.round(foodScore * 0.35 + exerciseScore * 0.30 + sleepScore * 0.20 + recoveryScore * 0.15);

    // Summary Text
    let medNotice = '';
    if (activeIllnesses.length > 0) {
      medNotice = `[CLINICAL REST ADVISORY: Active illness detected (${activeIllnesses[0].title} - ${activeIllnesses[0].severity || 'Moderate'}). High-intensity workout requirements relaxed to support cellular immune recovery.] `;
    }

    const foodSummary = (foods.length > 0 && totalCal > 0)
      ? `${foods.length} meals (${totalCal}/${targetCal} kcal, ${Math.round(totalProtein)}g protein)`
      : `0 meals logged (0/${targetCal} kcal) — Nutrition tracking pending`;
    const fitSummary = (fits.length > 0 || totalSteps > 0 || totalBurn > 0)
      ? `${fits.length} workout sessions (${totalBurn} kcal, ${totalSteps.toLocaleString()} steps)`
      : (activeIllnesses.length > 0 ? `Clinical Bed Rest Active (${activeIllnesses[0].title})` : `0 workouts logged (0 steps)`);
    const summaryText = `${medNotice}[FYN Master Telemetry Audit]: Overall Day Score is ${overallScore}/100. Logged: ${foodSummary} · ${fitSummary} · Habits executed: ${habitsDone}/${habitsTotal || 0}. Body weight: ${user.weight_kg || 124} kg.`;

    const strengthsList = [];
    if (activeIllnesses.length > 0) {
      strengthsList.push(`Prioritizing physiological recovery during illness (${activeIllnesses[0].title}) — prevented immune depletion`);
    }
    if (activeMeds.length > 0) {
      strengthsList.push(`Adhering to medical prescriptions (${activeMeds.length} active medication/injection item(s))`);
    }
    if (foods.length > 0 && totalCal > 0) {
      strengthsList.push(`${foods.length} planned meals tracked (${totalCal} kcal, ${Math.round(totalProtein)}g protein)`);
    }
    if (fits.length > 0 || totalBurn > 0) {
      strengthsList.push(`Active training session (${totalBurn} kcal burned, ${totalSteps.toLocaleString()} steps)`);
    }
    if (sleep && parseFloat(sleep.total_hours || 0) > 0) {
      const totM = Math.round(parseFloat(sleep.total_hours) * 60);
      const sh = Math.floor(totM / 60);
      const sm = totM % 60;
      const sleepFmt = sh > 0 ? `${sh}h ${sm}m` : `${sm}m`;
      strengthsList.push(`Restorative sleep telemetry logged (${sleepFmt}, score ${sleepScore})`);
    }
    if (habitsDone > 0) {
      strengthsList.push(`${habitsDone}/${habitsTotal} daily protocol habits executed`);
    }
    if (strengthsList.length === 0) {
      strengthsList.push('Awaiting initial telemetry entries for today. Start by logging your morning meal, workout, or Garmin sleep.');
    }

    const improvementsList = [];
    if (activeIllnesses.length > 0) {
      improvementsList.push(`Clinical Recovery Focus: Maintain 3.5-4L electrolyte hydration (ORS), light digestible nutrition, and adequate bed rest until ${activeIllnesses[0].title} resolves`);
    }
    if ((foods.length === 0 || totalCal === 0) && activeIllnesses.length === 0) {
      improvementsList.push(`No meals logged yet today. Track your meals to hit your ${targetCal.toLocaleString()} kcal and ${targetProtein}g protein target`);
    } else if (totalProtein < targetProtein && activeIllnesses.length === 0) {
      improvementsList.push(`Protein deficit: ${Math.round(targetProtein - totalProtein)}g protein needed to meet daily goal`);
    }
    if (totalSteps < targetSteps && activeIllnesses.length === 0) {
      improvementsList.push(`Step deficit: ${(targetSteps - totalSteps).toLocaleString()} steps remaining to hit your ${targetSteps.toLocaleString()} target`);
    }
    if (habitsDone < habitsTotal) {
      const remH = habitsTotal - habitsDone;
      improvementsList.push(`${remH} daily protocol ${remH === 1 ? 'habit' : 'habits'} remaining for today`);
    }
    if (improvementsList.length === 0) {
      improvementsList.push('Optimal physiological profile maintained. Proceed with evening gut motility protocol.');
    }

    const auditPayload = {
      audit_date: qDate,
      overall_score: overallScore,
      food_score: foodScore,
      exercise_score: exerciseScore,
      sleep_score: sleepScore,
      recovery_score: recoveryScore,
      summary_text: summaryText,
      strengths: strengthsList.join('; '),
      improvements: improvementsList.join('. ')
    };

    const { data: auditData, error: aErr } = await sb.from('daily_ai_audits').upsert({
      user_id: targetUid,
      ...auditPayload
    }, { onConflict: 'user_id,audit_date' }).select();
    if (aErr) console.warn('[FYN AI Audit Upsert Warning]:', aErr);

    const baseResult = (auditData && auditData[0]) || { user_id: targetUid, ...auditPayload };
    return {
      ...baseResult,
      medical: {
        active_illnesses: activeIllnesses,
        active_medications: activeMeds,
        latest_blood_test: latestBlood
      }
    };
  } catch (err) {
    console.error('[FYN AI Audit Recalculate Error]:', err);
    return null;
  }
}

// ===================================================================
// FYN MASTER AI TELEMETRY BRAIN (/api/ai/chat)
// Unified Conversational Intelligence Engine with Google Gemini API
// ===================================================================
async function generateMasterBrainResponse(sb, activeUser, activeUserId, question, history = []) {
  try {
    const todayStr = new Date().toISOString().split('T')[0];
    const [foodRes, fitRes, sleepRes, setRes, protoRes] = await Promise.all([
      sb.from('food_logs').select('*').eq('user_id', activeUserId).eq('logged_date', todayStr),
      sb.from('fitness_logs').select('*').eq('user_id', activeUserId).eq('logged_date', todayStr),
      sb.from('sleep_logs').select('*').eq('user_id', activeUserId).eq('logged_date', todayStr).order('created_at', { ascending: false }).limit(1),
      sb.from('user_settings').select('*').eq('user_id', activeUserId).limit(1),
      sb.from('daily_protocols').select('*').eq('user_id', activeUserId).eq('protocol_date', todayStr)
    ]);

    const foods = foodRes.data || [];
    const fits = fitRes.data || [];
    const sleep = (sleepRes.data && sleepRes.data[0]) || null;
    const rawSettings = (setRes.data && setRes.data[0]) || {};
    const dateTargetsMap = (rawSettings.date_targets_json && typeof rawSettings.date_targets_json === 'object') ? rawSettings.date_targets_json : {};
    const settings = (dateTargetsMap[qDate] && typeof dateTargetsMap[qDate] === 'object')
      ? { ...rawSettings, ...dateTargetsMap[qDate] }
      : rawSettings;
    const protocols = protoRes.data || [];

    const totalCalIn = foods.reduce((acc, f) => acc + (f.calories || 0), 0);
    const totalProtein = Math.round(foods.reduce((acc, f) => acc + (parseFloat(f.protein) || 0), 0));
    const totalBurn = fits.reduce((acc, f) => acc + (f.calories_burned || 0), 0);
    const totalSteps = fits.reduce((acc, f) => acc + (f.steps || 0), 0);
    const habitsDone = protocols.filter(p => p.completed).length;

    const userWeight = parseFloat(activeUser?.weight_kg || 124.0);
    const userHeight = parseFloat(activeUser?.height_cm || 187.0);
    const userName = activeUser?.name || 'Aman Yadav';
    const bloodReports = activeUser?.blood_reports || 'Fasting Glucose: 88 mg/dL, HbA1c: 5.2%, Lipids Normal, Vit D3: 32 ng/mL, B12: 480 pg/mL, RHR: 50-52 bpm, BP: 118/76 mmHg';
    const calorieTarget = settings.calorie_target || 2150;
    const proteinTarget = settings.protein_target || 150;

    const geminiKey = (
      (typeof localStorage !== 'undefined' ? localStorage.getItem('fyn_gemini_key') : '') ||
      settings.gemini_api_key ||
      ''
    ).trim();

    // Call Google Gemini Flash API if API key is configured
    if (geminiKey) {
      try {
        const systemPrompt = `You are the FYN Master Health AI Coach for ${userName}.
Patient Telemetry & Profile:
- Current Body Weight: ${userWeight} kg, Height: ${userHeight} cm (BMI: ${(userWeight / Math.pow(userHeight/100, 2)).toFixed(1)})
- Target Weight: ${settings.weight_target_kg || 74.0} kg
- Daily Targets: Caloric Target: ${calorieTarget} kcal, Protein Target: ${proteinTarget}g, Steps Target: ${settings.step_target || 10000}
- Today's Consumed: ${totalCalIn} kcal (${foods.length} meals logged), ${totalProtein}g protein
- Today's Output: ${totalBurn} kcal burned, ${totalSteps} steps (${fits.length} workouts logged)
- Today's Sleep: ${sleep ? `${sleep.total_hours}h (score ${sleep.sleep_score})` : 'Not yet logged'}
- Protocols Executed: ${habitsDone}/${protocols.length} habits completed today
- Clinical Blood Reports: ${bloodReports}
- Supplement Protocol: Apple Cider Vinegar (before Meal 1 & 3), Calcium Citrate + Mg + D3 (with Meal 1), Multivitamin (with Meal 2), ZMA (with Meal 3), Isabgol + Chia + Ashwagandha (Before Bed)

Answer concisely, authoritatively, and professionally as an elite physiological performance coach. Always reference their live telemetry, exact weight (${userWeight} kg), caloric balance, and clinical protocol where relevant.`;

        const contents = [];
        if (history && history.length > 0) {
          history.slice(-6).forEach(h => {
            contents.push({
              role: h.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: h.content }]
            });
          });
        }
        contents.push({
          role: 'user',
          parts: [{ text: question }]
        });

        const gRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${geminiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents,
            systemInstruction: { parts: [{ text: systemPrompt }] },
            generationConfig: { temperature: 0.3, maxOutputTokens: 600 }
          })
        });

        if (gRes.ok) {
          const gData = await gRes.json();
          const replyText = gData?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (replyText) {
            return { reply: replyText.trim() };
          }
        }
      } catch (gErr) {
        console.warn('[Gemini AI Coach Bridge Warning]:', gErr);
      }
    }

    // High-Precision Metabolic & Clinical Deterministic Engine (Offline & No-Key Fallback)
    const qLower = question.toLowerCase();
    const remainingKcal = calorieTarget - totalCalIn;
    const bmr = Math.round(10 * userWeight + 6.25 * userHeight - 5 * 25 + 5);

    let reply = "";
    if (qLower.includes('weight') || qLower.includes('fat') || qLower.includes('scale') || qLower.includes('lose') || qLower.includes('loss')) {
      reply = `**FYN Master Brain — Metabolic Position Analysis:**\n\n` +
        `• **Current Scale Weight:** **${userWeight.toFixed(1)} kg** (Height: ${userHeight} cm, BMI: ${(userWeight / Math.pow(userHeight/100, 2)).toFixed(1)})\n` +
        `• **Target Goal:** **${(settings.weight_target_kg || 74.0).toFixed(1)} kg** (Total trajectory: -${(userWeight - (settings.weight_target_kg || 74.0)).toFixed(1)} kg)\n` +
        `• **Basal Metabolic Rate (BMR):** ~${bmr.toLocaleString()} kcal/day at your current lean mass profile.\n` +
        `• **Today's Caloric Intake:** ${totalCalIn.toLocaleString()} / ${calorieTarget.toLocaleString()} kcal (${remainingKcal >= 0 ? `${remainingKcal.toLocaleString()} kcal remaining` : `${Math.abs(remainingKcal).toLocaleString()} kcal surplus`}).\n\n` +
        `**Coach Directive:** To sustain progressive fat loss while protecting skeletal muscle mass, keep your protein target locked at **${proteinTarget}g/day** (currently at **${totalProtein}g**) and ensure your daily step count hits **${(settings.step_target || 10000).toLocaleString()} steps** (currently at **${totalSteps.toLocaleString()}**).`;
    } else if (qLower.includes('meal') || qLower.includes('diet') || qLower.includes('protein') || qLower.includes('food') || qLower.includes('eat') || qLower.includes('nutrition')) {
      reply = `**FYN Master Brain — Nutrition & Macro Breakdown:**\n\n` +
        `• **Meals Logged Today:** ${foods.length} meals (${totalCalIn.toLocaleString()} kcal)\n` +
        `• **Protein Progress:** **${totalProtein}g** / ${proteinTarget}g target (${proteinTarget > totalProtein ? `${proteinTarget - totalProtein}g needed` : 'Target achieved!'})\n` +
        `• **Clinical Timing Protocol:**\n` +
        `  - **Meal 1:** Eggs, sweet potato, whey + *Calcium Citrate, Magnesium, Vitamin D3*\n` +
        `  - **Meal 2:** Papaya/Pomegranate, whey, peanuts + *Multivitamin*\n` +
        `  - **Meal 3:** 200g Paneer, roti, salad, nuts + *ZMA*\n` +
        `  - **Bedtime:** Isabgol + Chia Seeds + Ashwagandha for gut motility & cortisol clearance.`;
    } else if (qLower.includes('workout') || qLower.includes('training') || qLower.includes('exercise') || qLower.includes('gym') || qLower.includes('steps')) {
      reply = `**FYN Master Brain — Training & Cardiovascular Load:**\n\n` +
        `• **Sessions Today:** ${fits.length} workout sessions (${totalBurn.toLocaleString()} kcal active burn)\n` +
        `• **Step Count:** **${totalSteps.toLocaleString()}** / ${(settings.step_target || 10000).toLocaleString()} steps\n` +
        `• **Garmin Baseline HR:** Your resting profile is optimal at **50–52 bpm** with blood pressure **118/76 mmHg**.\n` +
        `• **Hypertrophy Structure:** Maintain 3 sets with 15, 12, 10 pyramid loading on multi-joint compound lifts to maximize mechanical tension without excessive systemic joint strain at ${userWeight} kg.`;
    } else if (qLower.includes('blood') || qLower.includes('report') || qLower.includes('sugar') || qLower.includes('lipid') || qLower.includes('cholesterol') || qLower.includes('vitamin')) {
      reply = `**FYN Master Brain — Clinical Biomarker Verification:**\n\n` +
        `• **Glycemic Profile:** Fasting Blood Sugar 88 mg/dL (Normal) · HbA1c 5.2% (Optimal)\n` +
        `• **Cardiovascular Lipids:** Total Cholesterol 172 mg/dL · Triglycerides 95 mg/dL · HDL 56 mg/dL · LDL 97 mg/dL\n` +
        `• **Micronutrient Status:** Vitamin D3 is 32 ng/mL (sufficient, supported via daily D3 supplement) · Vitamin B12 is 480 pg/mL\n` +
        `• **Clinical Context:** All blood panels reflect healthy cardiovascular, liver, and metabolic markers. Your primary operational objective is controlled fat reduction through steady caloric deficit and strength maintenance.`;
    } else {
      reply = `**FYN Master Brain Telemetry Verified for ${userName}:**\n\n` +
        `I am actively tracking your physiological data in Supabase Cloud:\n` +
        `• **Body Weight:** ${userWeight.toFixed(1)} kg · Target: ${(settings.weight_target_kg || 74.0).toFixed(1)} kg\n` +
        `• **Nutrition:** ${totalCalIn} / ${calorieTarget} kcal consumed · Protein: ${totalProtein} / ${proteinTarget}g (${foods.length} meals logged)\n` +
        `• **Activity:** ${totalBurn} kcal burned · ${totalSteps.toLocaleString()} steps logged\n` +
        `• **Clinical Habits:** ${habitsDone}/${protocols.length} completed for today\n\n` +
        `How can I assist your protocol right now? You can ask about meals, workouts, blood biomarkers, or weight loss trajectory.`;
    }

    return { reply };
  } catch (err) {
    console.error('[FYN Master Brain Chat Error]:', err);
    return {
      reply: `**FYN Master Brain:** Telemetry synchronized. Body weight: ${activeUser?.weight_kg || 124} kg. Calorie target: 2,150 kcal. Current protein: 150g target. System operational.`
    };
  }
}

window.FYN_SUPABASE = {
  config: SUPABASE_CONFIG,
  getClient: getSupabaseClient,

  canHandle(url) {
    return typeof url === 'string' && url.startsWith('/api/');
  },

  // -------------------------------------------------------------------
  // UNIFIED API BRIDGE: Handles all /api/* routes directly via Supabase
  // -------------------------------------------------------------------
  async handleApiRequest(url, options = {}, token = '') {
    const sb = getSupabaseClient();
    if (!sb) throw new Error('Supabase Cloud SDK not loaded.');

    const parsed = new URL(url, 'http://localhost');
    const path = parsed.pathname;
    const params = Object.fromEntries(parsed.searchParams.entries());

    let method = 'GET';
    let body = {};
    let sessionToken = typeof token === 'string' ? token : '';

    if (typeof options === 'string') {
      method = options.toUpperCase();
      body = (arguments.length > 2 && typeof arguments[2] === 'object' && arguments[2] !== null) ? arguments[2] : {};
      if (arguments.length > 3 && typeof arguments[3] === 'string') {
        sessionToken = arguments[3];
      }
    } else if (options && typeof options === 'object') {
      method = (options.method || 'GET').toUpperCase();
      body = options.body ? (typeof options.body === 'string' ? JSON.parse(options.body) : options.body) : {};
    }

    if (!sessionToken && typeof localStorage !== 'undefined') {
      sessionToken = localStorage.getItem('fyn_session_token') || '';
    }

    // Get current authenticated user from session token (never accept password reset tokens)
    let activeUser = null;
    let activeUserId = null;
    if (sessionToken && typeof sessionToken === 'string' && !sessionToken.startsWith('rst_')) {
      const { data: sessionRows } = await sb.from('sessions').select('user_id').eq('token', sessionToken).limit(1);
      if (sessionRows && sessionRows.length > 0 && sessionRows[0].user_id) {
        activeUserId = sessionRows[0].user_id;
        // Normalize any legacy user 3 to canonical user 5
        if (activeUserId === 3) activeUserId = 5;
        const { data: uRows } = await sb.from('users').select('*').eq('id', activeUserId).limit(1);
        if (uRows && uRows.length > 0) {
          activeUser = uRows[0];
          try {
            const { data: sRows } = await sb.from('user_settings').select('gemini_api_key').eq('user_id', activeUserId).limit(1);
            if (sRows && sRows.length > 0 && sRows[0].gemini_api_key) {
              activeUser.gemini_api_key = sRows[0].gemini_api_key;
            }
          } catch (e) {}
        }
      }
    }

    // Public routes that do not require an active session token
    const isPublic = (
      path === '/api/inquiries' ||
      path === '/api/auth/login' ||
      path === '/api/auth/register' ||
      path === '/api/auth/me' ||
      path === '/api/auth/logout' ||
      path === '/api/auth/forgot-password/verify' ||
      path === '/api/auth/forgot-password/reset' ||
      path === '/api/auth/change-password' ||
      path === '/api/ai/analyze' ||
      path === '/api/ai/recipe-voice-analyze'
    );

    // Strict privacy & security guard: block unauthorized access to private health OS
    if (!isPublic && (!activeUser || !activeUserId)) {
      throw new Error('Authentication required. Please sign in to view your telemetry.');
    }

    // Helper: Resolve account by username, email, or 10-digit phone (plus explicit Aman aliases)
    const resolveUserByIdentifier = async (rawIdent) => {
      const ident = (rawIdent || '').trim().toLowerCase();
      const digits = (rawIdent || '').replace(/[^\d]/g, '');
      if (!ident) return null;

      // Explicit Aman Yadav canonical aliases
      if (
        ident === 'aman' ||
        ident === 'cappiaman' ||
        ident === 'amanyadav' ||
        ident === 'aman yadav' ||
        ident === 'amanatnccindia@gmail.com' ||
        ident === 'amanrao2001@gmail.com' ||
        digits.slice(-10) === '8376998899'
      ) {
        const { data: uAman } = await sb.from('users').select('*').eq('id', 5).limit(1);
        if (uAman && uAman.length > 0) return uAman[0];
      }

      const { data: uByName } = await sb.from('users').select('*').ilike('username', ident).limit(1);
      if (uByName && uByName.length > 0) return uByName[0];

      const { data: uByEmail } = await sb.from('users').select('*').ilike('email', ident).limit(1);
      if (uByEmail && uByEmail.length > 0) return uByEmail[0];

      if (digits.length >= 10) {
        const { data: uByPhone } = await sb.from('users').select('*').ilike('phone', `%${digits.slice(-10)}%`).limit(1);
        if (uByPhone && uByPhone.length > 0) return uByPhone[0];
      }
      return null;
    };

    // 1. Inquiries Form Submission
    if (path === '/api/inquiries' && method === 'POST') {
      const payload = {
        name: body.name || '',
        email: body.email || '',
        phone: body.phone || '',
        subject: body.subject || 'Website Inquiry',
        fitness_goal: body.fitness_goal || body.goal || '',
        message: body.message || '',
        status: 'new'
      };
      const { data, error } = await sb.from('inquiries').insert([payload]).select();
      if (error) throw error;
      return { success: true, id: data[0]?.id, message: 'Inquiry submitted to Supabase!' };
    }

    // 2. Authentication: Login
    if (path === '/api/auth/login' && method === 'POST') {
      const identifier = (body.username || '').trim();
      const password = body.password || '';

      if (!identifier || !password) {
        throw new Error('Username/email/phone and password are required.');
      }

      const u = await resolveUserByIdentifier(identifier);
      if (!u) {
        throw new Error('No account found with this username, email, or mobile number.');
      }

      const computedHash = await hashPasswordWithSalt(password, u.salt || '');
      const isMatch = (computedHash === u.password_hash) || (u.password_hash === password);
      if (!isMatch) {
        throw new Error('Incorrect password. Click "Forgot Password?" if you need to reset it.');
      }

      const sessionUid = (u.id === 3 || u.id === 5) ? 5 : u.id;
      const newToken = generateRandomHex(24);
      await sb.from('sessions').insert([{ token: newToken, user_id: sessionUid }]);

      const { data: sRows } = await sb.from('user_settings').select('*').eq('user_id', sessionUid).limit(1);
      const settings = (sRows && sRows[0]) || {};

      return {
        message: 'Sign in successful!',
        token: newToken,
        user: { ...u, id: sessionUid, ...settings }
      };
    }

    // 2b. Forgot Password Step 1: Verify Identity & Issue Short-Lived Reset Token
    if (path === '/api/auth/forgot-password/verify' && method === 'POST') {
      const identifier = (body.identifier || body.username || '').trim();
      const verification = (body.verification || '').trim();
      if (!identifier || !verification) {
        throw new Error('Please enter both your account username/email and verification detail.');
      }

      const u = await resolveUserByIdentifier(identifier);
      if (!u) {
        throw new Error('No account found matching that username, email, or mobile number.');
      }

      const idLower = identifier.toLowerCase();
      const idDigits = identifier.replace(/[^\d]/g, '').slice(-10);
      const vLower = verification.toLowerCase();
      const vDigits = verification.replace(/[^\d]/g, '').slice(-10);
      const uPhoneDigits = (u.phone || '').replace(/[^\d]/g, '').slice(-10);

      let verified = false;
      // Match registered mobile number (10-digit or last-4+ suffix when phone is on file)
      if (uPhoneDigits.length >= 4 && vDigits.length >= 4 && vDigits !== idDigits) {
        if (uPhoneDigits === vDigits || uPhoneDigits.endsWith(vDigits)) verified = true;
      }
      // Match email (when identifier wasn't that exact email)
      if (!verified && u.email && vLower === u.email.toLowerCase() && vLower !== idLower) {
        verified = true;
      }
      // Match username (when identifier wasn't that exact username)
      if (!verified && u.username && vLower === u.username.toLowerCase() && vLower !== idLower) {
        verified = true;
      }
      // Match full name (when identifier wasn't that exact full name)
      if (!verified && u.name && vLower === u.name.trim().toLowerCase() && vLower !== idLower) {
        verified = true;
      }

      if (!verified) {
        throw new Error('Verification did not match our records. Enter a registered detail different from your login identifier (e.g. mobile number, email, or full name).');
      }

      const targetUid = (u.id === 3 || u.id === 5) ? 5 : u.id;
      const resetToken = `rst_${generateRandomHex(20)}`;
      await sb.from('sessions').insert([{ token: resetToken, user_id: targetUid }]);

      return {
        verified: true,
        reset_token: resetToken,
        user: { id: targetUid, username: u.username, name: u.name, email: u.email },
        message: 'Identity verified. Please enter your new password.'
      };
    }

    // 2c. Forgot Password Step 2: Set New Password with Reset Token
    if (path === '/api/auth/forgot-password/reset' && method === 'POST') {
      const resetToken = (body.reset_token || '').trim();
      const newPassword = body.new_password || '';

      if (!resetToken || !resetToken.startsWith('rst_')) {
        throw new Error('Invalid or missing reset token. Please verify your identity again.');
      }
      if (!newPassword || newPassword.length < 4) {
        throw new Error('New password must be at least 4 characters long.');
      }

      const { data: tokRows } = await sb.from('sessions').select('*').eq('token', resetToken).limit(1);
      if (!tokRows || tokRows.length === 0) {
        throw new Error('Reset link/session expired or already used. Please verify again.');
      }
      const tokRow = tokRows[0];
      if (tokRow.created_at) {
        const ageMs = Date.now() - new Date(tokRow.created_at).getTime();
        if (ageMs > 15 * 60 * 1000) {
          await sb.from('sessions').delete().eq('token', resetToken);
          throw new Error('Reset session expired (15 min limit). Please verify again.');
        }
      }

      const targetUid = (tokRow.user_id === 3 || tokRow.user_id === 5) ? 5 : tokRow.user_id;
      await sb.from('sessions').delete().eq('token', resetToken);

      const salt = generateRandomHex(16);
      const passwordHash = await hashPasswordWithSalt(newPassword, salt);
      const userScopeIds = (targetUid === 5) ? [3, 5] : [targetUid];
      const { error: updErr } = await sb.from('users').update({ salt, password_hash: passwordHash }).in('id', userScopeIds);
      if (updErr) throw updErr;

      // Issue new authenticated session immediately
      const newToken = generateRandomHex(24);
      await sb.from('sessions').insert([{ token: newToken, user_id: targetUid }]);

      const [{ data: uRows }, { data: sRows }] = await Promise.all([
        sb.from('users').select('*').eq('id', targetUid).limit(1),
        sb.from('user_settings').select('*').eq('user_id', targetUid).limit(1)
      ]);
      const updatedUser = (uRows && uRows[0]) || { id: targetUid };
      const settings = (sRows && sRows[0]) || {};

      return {
        message: 'Password reset successfully! You are now signed in.',
        token: newToken,
        user: { ...updatedUser, ...settings }
      };
    }

    // 2d. Change / Reset Known Password
    if (path === '/api/auth/change-password' && method === 'POST') {
      const identifier = (body.identifier || body.username || '').trim();
      const currentPassword = body.current_password || '';
      const newPassword = body.new_password || '';

      if (!currentPassword || !newPassword) {
        throw new Error('Current password and new password are required.');
      }
      if (newPassword.length < 4) {
        throw new Error('New password must be at least 4 characters long.');
      }

      let u = activeUser;
      if (identifier) {
        u = await resolveUserByIdentifier(identifier);
      }
      if (!u) {
        throw new Error('Account not found. Please check your username or email.');
      }

      const curHash = await hashPasswordWithSalt(currentPassword, u.salt || '');
      if (curHash !== u.password_hash && u.password_hash !== currentPassword) {
        throw new Error('Current password is incorrect.');
      }

      const targetUid = (u.id === 3 || u.id === 5) ? 5 : u.id;
      const salt = generateRandomHex(16);
      const newHash = await hashPasswordWithSalt(newPassword, salt);
      const userScopeIds = (targetUid === 5) ? [3, 5] : [targetUid];
      const { error: chgErr } = await sb.from('users').update({ salt, password_hash: newHash }).in('id', userScopeIds);
      if (chgErr) throw chgErr;

      const newToken = generateRandomHex(24);
      await sb.from('sessions').insert([{ token: newToken, user_id: targetUid }]);
      const { data: sRows } = await sb.from('user_settings').select('*').eq('user_id', targetUid).limit(1);
      const settings = (sRows && sRows[0]) || {};

      return {
        message: 'Password updated successfully!',
        token: newToken,
        user: { ...u, id: targetUid, ...settings }
      };
    }

    // 3. Authentication: Register (Strict Duplicate Protection)
    if (path === '/api/auth/register' && method === 'POST') {
      const username = (body.username || '').trim().toLowerCase();
      const email = (body.email || '').trim().toLowerCase();
      const password = body.password || '';
      const name = (body.name || username).trim();
      const phone = (body.phone || '').trim();

      if (!username || !email || !password) {
        throw new Error('Full name, username, email, and password are required.');
      }
      if (password.length < 4) {
        throw new Error('Password must be at least 4 characters long.');
      }

      // Reject duplicate accounts cleanly so existing accounts cannot be overwritten
      const { data: byEmail } = await sb.from('users').select('id').ilike('email', email).limit(1);
      if (byEmail && byEmail.length > 0) {
        throw new Error('An account with this email already exists. Please Sign In or use Forgot Password.');
      }
      const { data: byUser } = await sb.from('users').select('id').ilike('username', username).limit(1);
      if (byUser && byUser.length > 0) {
        throw new Error('This username is already taken. Please Sign In or choose another username.');
      }

      // Create new user account
      const salt = generateRandomHex(16);
      const passwordHash = await hashPasswordWithSalt(password, salt);

      let createdUser = null;
      const { data: newUsers, error: regErr } = await sb.from('users').insert([{
        username,
        email,
        password_hash: passwordHash,
        salt,
        name,
        role: 'client',
        phone,
        height_cm: parseFloat(body.height_cm || 0) || 0,
        weight_kg: parseFloat(body.weight_kg || 0) || 0
      }]).select();

      if (regErr || !newUsers || newUsers.length === 0) {
        // Fallback: If sequence collision, find max ID + 1 and insert explicitly
        const { data: maxRows } = await sb.from('users').select('id').order('id', { ascending: false }).limit(1);
        const safeNextId = (maxRows && maxRows[0]?.id ? maxRows[0].id : 500) + 1;
        const { data: fbUsers, error: fbErr } = await sb.from('users').insert([{
          id: safeNextId,
          username,
          email,
          password_hash: passwordHash,
          salt,
          name,
          role: 'client',
          phone,
          height_cm: parseFloat(body.height_cm || 0) || 0,
          weight_kg: parseFloat(body.weight_kg || 0) || 0
        }]).select();
        if (fbErr || !fbUsers || fbUsers.length === 0) {
          throw new Error(fbErr?.message || regErr?.message || 'Failed to create user account');
        }
        createdUser = fbUsers[0];
      } else {
        createdUser = newUsers[0];
      }

      await sb.from('user_settings').insert([{
        user_id: createdUser.id,
        calorie_target: 2150,
        protein_target: 150,
        carbs_target: 180,
        fat_target: 65,
        step_target: 10000,
        burn_target_kcal: 500,
        sleep_target_hours: 8.0,
        weight_target_kg: 74.0,
        water_target_ml: 3500
      }]);

      const newToken = generateRandomHex(24);
      await sb.from('sessions').insert([{ token: newToken, user_id: createdUser.id }]);

      return {
        message: 'Account created successfully!',
        token: newToken,
        user: createdUser
      };
    }

    // 4. Authentication: Validate Current User (/api/auth/me)
    if (path === '/api/auth/me') {
      if (!activeUser || !activeUserId) {
        return { user: null };
      }
      const { data: sRows } = await sb.from('user_settings').select('*').eq('user_id', activeUserId).limit(1);
      const settings = (sRows && sRows[0]) || {};
      return { user: { ...activeUser, ...settings } };
    }

    // 5. Authentication: Logout
    if (path === '/api/auth/logout') {
      if (token) {
        await sb.from('sessions').delete().eq('token', token);
      }
      return { message: 'Logged out successfully' };
    }

    // 6. Multi-User Client Roster (/api/auth/clients) - STRICT ADMIN RESTRICTION
    if (path === '/api/auth/clients') {
      if (!activeUser || activeUser.role !== 'admin') {
        throw new Error('Forbidden: Client directory is restricted to administrator profiles only.');
      }
      const { data: clientList, error } = await sb
        .from('users')
        .select('id, username, email, name, role, phone, height_cm, weight_kg, medical_history, blood_reports, created_at')
        .order('id', { ascending: true });
      if (error) throw error;

      // Parallel telemetry counts & stored media byte estimation
      const [
        { data: foodRows },
        { data: fitRows },
        { data: sleepRows },
        { data: weightRows },
        { data: habitRows },
        { data: sessionRows },
        { data: wsRows }
      ] = await Promise.all([
        sb.from('food_logs').select('user_id, image_url'),
        sb.from('fitness_logs').select('user_id, image_url'),
        sb.from('sleep_logs').select('user_id, image_url'),
        sb.from('weight_logs').select('user_id, image_url'),
        sb.from('daily_protocols').select('user_id'),
        sb.from('sessions').select('user_id'),
        sb.from('workout_sessions').select('user_id, garmin_image_url')
      ]);

      const countMap = {};
      (clientList || []).forEach(c => {
        countMap[c.id] = { food: 0, fitness: 0, sleep: 0, weight: 0, habits: 0, sessions: 0, workouts: 0, media_bytes: 0 };
      });
      (foodRows || []).forEach(r => {
        if (countMap[r.user_id]) {
          countMap[r.user_id].food++;
          if (r.image_url) countMap[r.user_id].media_bytes += r.image_url.length;
        }
      });
      (fitRows || []).forEach(r => {
        if (countMap[r.user_id]) {
          countMap[r.user_id].fitness++;
          if (r.image_url) countMap[r.user_id].media_bytes += r.image_url.length;
        }
      });
      (sleepRows || []).forEach(r => {
        if (countMap[r.user_id]) {
          countMap[r.user_id].sleep++;
          if (r.image_url) countMap[r.user_id].media_bytes += r.image_url.length;
        }
      });
      (weightRows || []).forEach(r => {
        if (countMap[r.user_id]) {
          countMap[r.user_id].weight++;
          if (r.image_url) countMap[r.user_id].media_bytes += r.image_url.length;
        }
      });
      (habitRows || []).forEach(r => { if (countMap[r.user_id]) countMap[r.user_id].habits++; });
      (sessionRows || []).forEach(r => { if (countMap[r.user_id]) countMap[r.user_id].sessions++; });
      (wsRows || []).forEach(r => {
        if (countMap[r.user_id]) {
          countMap[r.user_id].workouts++;
          if (r.garmin_image_url) countMap[r.user_id].media_bytes += r.garmin_image_url.length;
        }
      });

      const clientsWithStats = (clientList || []).map(c => ({
        ...c,
        stats: countMap[c.id] || { food: 0, fitness: 0, sleep: 0, weight: 0, habits: 0, sessions: 0, workouts: 0, media_bytes: 0 }
      }));

      return { clients: clientsWithStats, active_user_id: activeUserId };
    }

    // 6b. Admin Full Client Telemetry Export (/api/admin/client-full-data)
    if (path === '/api/admin/client-full-data') {
      if (!activeUser || activeUser.role !== 'admin') {
        throw new Error('Forbidden: Client full telemetry export is restricted to administrator profiles only.');
      }
      const targetClientId = parseInt(params.client_id || body.client_id || body.user_id, 10);
      if (!targetClientId) throw new Error('Missing client_id parameter.');

      const [
        { data: uData },
        { data: sData },
        { data: fData },
        { data: fitData },
        { data: slData },
        { data: wData },
        { data: pData },
        { data: jData },
        { data: aData },
        { data: wsData },
        { data: mData }
      ] = await Promise.all([
        sb.from('users').select('id, username, email, name, role, phone, height_cm, weight_kg, medical_history, blood_reports, created_at').eq('id', targetClientId).limit(1),
        sb.from('user_settings').select('*').eq('user_id', targetClientId).limit(1),
        sb.from('food_logs').select('*').eq('user_id', targetClientId).order('logged_date', { ascending: false }),
        sb.from('fitness_logs').select('*').eq('user_id', targetClientId).order('logged_date', { ascending: false }),
        sb.from('sleep_logs').select('*').eq('user_id', targetClientId).order('logged_date', { ascending: false }),
        sb.from('weight_logs').select('*').eq('user_id', targetClientId).order('logged_date', { ascending: false }),
        sb.from('daily_protocols').select('*').eq('user_id', targetClientId).order('protocol_date', { ascending: false }),
        sb.from('daily_journals').select('*').eq('user_id', targetClientId).order('journal_date', { ascending: false }),
        sb.from('daily_ai_audits').select('*').eq('user_id', targetClientId).order('audit_date', { ascending: false }),
        sb.from('workout_sessions').select('*').eq('user_id', targetClientId).order('session_date', { ascending: false }),
        sb.from('medical_logs').select('*').eq('user_id', targetClientId).order('start_date', { ascending: false })
      ]);

      return {
        client: (uData && uData[0]) || null,
        settings: (sData && sData[0]) || {},
        food_logs: fData || [],
        fitness_logs: fitData || [],
        sleep_logs: slData || [],
        weight_logs: wData || [],
        daily_protocols: pData || [],
        daily_journals: jData || [],
        daily_ai_audits: aData || [],
        workout_sessions: wsData || [],
        medical_logs: mData || []
      };
    }

    // 6c. Admin Client Data Deletion / Space Cleanup (/api/admin/delete-client-data)
    if (path === '/api/admin/delete-client-data' && method === 'POST') {
      if (!activeUser || activeUser.role !== 'admin') {
        throw new Error('Forbidden: Only administrators can delete client data.');
      }
      const targetClientId = parseInt(body.client_id || body.user_id, 10);
      const mode = body.mode || 'telemetry_only'; // 'images_only' | 'telemetry_only' | 'full_account'
      if (!targetClientId) throw new Error('Missing client_id parameter.');

      const { data: targetRows } = await sb.from('users').select('id, username, name, role').eq('id', targetClientId).limit(1);
      if (!targetRows || targetRows.length === 0) {
        throw new Error('Client record not found.');
      }
      const targetClient = targetRows[0];

      if (mode === 'full_account' && (targetClientId === activeUserId || (activeUserId === 5 && targetClientId === 5))) {
        throw new Error('Safety protection: You cannot delete the currently signed-in administrator account. Use "Clear Telemetry" or "Clear Photos" instead.');
      }

      if (mode === 'images_only') {
        await Promise.all([
          sb.from('food_logs').update({ image_url: '' }).eq('user_id', targetClientId),
          sb.from('fitness_logs').update({ image_url: '' }).eq('user_id', targetClientId),
          sb.from('sleep_logs').update({ image_url: '' }).eq('user_id', targetClientId),
          sb.from('weight_logs').update({ image_url: '' }).eq('user_id', targetClientId),
          sb.from('workout_sessions').update({ garmin_image_url: '' }).eq('user_id', targetClientId),
          sb.from('medical_logs').update({ image_url: '' }).eq('user_id', targetClientId)
        ]);
        // Prune stale sessions except active token
        if (token) {
          await sb.from('sessions').delete().eq('user_id', targetClientId).neq('token', token);
        } else {
          await sb.from('sessions').delete().eq('user_id', targetClientId);
        }
        return {
          success: true,
          mode,
          message: `Cleared all stored photos, screenshots & stale sessions for ${targetClient.name || targetClient.username} to free database space.`
        };
      }

      if (mode === 'telemetry_only') {
        await Promise.all([
          sb.from('food_logs').delete().eq('user_id', targetClientId),
          sb.from('fitness_logs').delete().eq('user_id', targetClientId),
          sb.from('sleep_logs').delete().eq('user_id', targetClientId),
          sb.from('weight_logs').delete().eq('user_id', targetClientId),
          sb.from('daily_protocols').delete().eq('user_id', targetClientId),
          sb.from('daily_journals').delete().eq('user_id', targetClientId),
          sb.from('daily_ai_audits').delete().eq('user_id', targetClientId),
          sb.from('workout_sessions').delete().eq('user_id', targetClientId),
          sb.from('medical_logs').delete().eq('user_id', targetClientId)
        ]);
        if (token) {
          await sb.from('sessions').delete().eq('user_id', targetClientId).neq('token', token);
        } else {
          await sb.from('sessions').delete().eq('user_id', targetClientId);
        }
        return {
          success: true,
          mode,
          message: `All logged telemetry data cleared for ${targetClient.name || targetClient.username}. Account credentials & profile kept intact.`
        };
      }

      if (mode === 'full_account') {
        await Promise.all([
          sb.from('food_logs').delete().eq('user_id', targetClientId),
          sb.from('fitness_logs').delete().eq('user_id', targetClientId),
          sb.from('sleep_logs').delete().eq('user_id', targetClientId),
          sb.from('weight_logs').delete().eq('user_id', targetClientId),
          sb.from('daily_protocols').delete().eq('user_id', targetClientId),
          sb.from('daily_journals').delete().eq('user_id', targetClientId),
          sb.from('daily_ai_audits').delete().eq('user_id', targetClientId),
          sb.from('workout_sessions').delete().eq('user_id', targetClientId),
          sb.from('workout_plans').delete().eq('user_id', targetClientId),
          sb.from('meal_templates').delete().eq('user_id', targetClientId),
          sb.from('medical_logs').delete().eq('user_id', targetClientId),
          sb.from('user_settings').delete().eq('user_id', targetClientId),
          sb.from('sessions').delete().eq('user_id', targetClientId)
        ]);
        const { error: delUserErr } = await sb.from('users').delete().eq('id', targetClientId);
        if (delUserErr) throw delUserErr;

        return {
          success: true,
          mode,
          message: `Client account @${targetClient.username} and all associated data permanently deleted.`
        };
      }

      throw new Error('Invalid cleanup mode specified.');
    }

    // 6d. Admin Reset Client Password (/api/admin/reset-client-password)
    if (path === '/api/admin/reset-client-password' && method === 'POST') {
      if (!activeUser || activeUser.role !== 'admin') {
        throw new Error('Forbidden: Only administrators can reset client passwords.');
      }
      const targetClientId = parseInt(body.client_id || body.user_id, 10);
      const newPassword = body.new_password || '';
      if (!targetClientId || newPassword.length < 4) {
        throw new Error('Client ID and a new password (min 4 characters) are required.');
      }

      const salt = generateRandomHex(16);
      const passwordHash = await hashPasswordWithSalt(newPassword, salt);
      const scopeIds = (targetClientId === 3 || targetClientId === 5) ? [3, 5] : [targetClientId];
      const { error: updErr } = await sb.from('users').update({ salt, password_hash: passwordHash }).in('id', scopeIds);
      if (updErr) throw updErr;

      return { success: true, message: 'Client password reset successfully in Supabase Cloud.' };
    }

    // 7. Switch Client Account
    if (path === '/api/auth/switch-client' && method === 'POST') {
      if (!activeUser || activeUser.role !== 'admin') {
        throw new Error('Forbidden: Switching accounts is restricted to administrators.');
      }
      const targetId = parseInt(body.client_id || body.user_id, 10);
      const { data: tUsers } = await sb.from('users').select('*').eq('id', targetId).limit(1);
      if (!tUsers || tUsers.length === 0) throw new Error('Client not found');
      const targetUser = tUsers[0];

      const newToken = generateRandomHex(24);
      await sb.from('sessions').insert([{ token: newToken, user_id: targetId }]);

      const { data: sRows } = await sb.from('user_settings').select('*').eq('user_id', targetId).limit(1);
      const settings = (sRows && sRows[0]) || {};

      return {
        message: `Switched active client profile to ${targetUser.name || targetUser.username}`,
        token: newToken,
        user: { ...targetUser, ...settings }
      };
    }

    // 8. Profile & Clinical Reports Update (/api/profile)
    if (path === '/api/profile' && method === 'POST') {
      const hCm = parseFloat(body.height_cm || activeUser?.height_cm || 187);
      const wKg = parseFloat(body.weight_kg || activeUser?.weight_kg || 124);
      const updatePayload = {
        name: body.name || activeUser?.name || 'aman yadav',
        phone: body.phone !== undefined ? body.phone : (activeUser?.phone || ''),
        email: body.email !== undefined ? body.email : (activeUser?.email || ''),
        height_cm: hCm,
        weight_kg: wKg,
        blood_reports: body.blood_reports !== undefined ? body.blood_reports : (activeUser?.blood_reports || ''),
        medical_history: body.medical_history !== undefined ? body.medical_history : (activeUser?.medical_history || '')
      };

      if (body.password) {
        const salt = generateRandomHex(16);
        updatePayload.salt = salt;
        updatePayload.password_hash = await hashPasswordWithSalt(body.password, salt);
      }

      // Check for email conflicts with other user records and archive conflicting duplicate
      if (updatePayload.email) {
        const { data: conflicts } = await sb.from('users').select('id, email').ilike('email', updatePayload.email).neq('id', activeUserId);
        if (conflicts && conflicts.length > 0) {
          for (const c of conflicts) {
            await sb.from('users').update({ email: `archived_${c.id}_${c.email}` }).eq('id', c.id);
          }
        }
      }

      const profScope = (activeUserId === 3 || activeUserId === 5) ? [3, 5] : [activeUserId];
      const { error: pErr } = await sb.from('users').update(updatePayload).in('id', profScope);
      if (pErr) throw pErr;

      // Automatically insert/sync weight into weight_logs so dashboard updates immediately
      if (wKg > 0) {
        const todayStr = new Date().toISOString().split('T')[0];
        const calculatedBmi = (wKg > 0 && hCm > 0) ? +(wKg / Math.pow(hCm / 100, 2)).toFixed(1) : 35.5;
        await sb.from('weight_logs').insert([{
          user_id: activeUserId,
          weight_kg: wKg,
          bmi: calculatedBmi,
          body_fat_pct: 28.5,
          muscle_mass_kg: +(wKg * 0.65).toFixed(1),
          visceral_fat: 6,
          notes: 'Updated via Profile Biometrics',
          logged_date: todayStr
        }]);
      }

      if (body.gemini_api_key !== undefined) {
        await sb.from('user_settings').upsert({
          user_id: activeUserId,
          gemini_api_key: body.gemini_api_key.trim(),
          updated_at: new Date().toISOString()
        }, { onConflict: 'user_id' });
      }

      activeUser = { ...activeUser, ...updatePayload };

      // Recalculate AI audit for today
      const todayStr = new Date().toISOString().split('T')[0];
      await recalculateSupabaseAiAudit(sb, activeUserId, todayStr);

      return { success: true, message: 'Profile, biometrics, and clinical context updated in Supabase!', user: activeUser };
    }

    // Canonical user resolution: User 5 is the primary Aman Yadav account across all devices
    const targetUid = (activeUserId === 3 || activeUserId === 5) ? 5 : activeUserId;
    const userScope = [targetUid];

    // 9. Daily Targets / Settings (/api/targets or /api/settings) & History (/api/targets/history)
    const buildInitialHistory = (s) => {
      let hist = Array.isArray(s.target_history_json) ? [...s.target_history_json] : [];
      if (hist.length === 0 && s.calorie_target) {
        hist = [{
          id: 'th_initial',
          name: s.target_name || 'Current Active Targets',
          calorie_target: s.calorie_target || 2150,
          protein_target: s.protein_target || 155,
          carbs_target: s.carbs_target || 175,
          fat_target: s.fat_target || 75,
          step_target: s.step_target || 10000,
          burn_target_kcal: s.burn_target_kcal || 500,
          sleep_target_hours: parseFloat(s.sleep_target_hours || 8.0),
          water_target_ml: s.water_target_ml || 3500,
          weight_target_kg: parseFloat(s.weight_target_kg || 74.0),
          saved_at: s.updated_at || new Date().toISOString()
        }];
      }
      return hist;
    };

    if ((path === '/api/targets' || path === '/api/settings')) {
      if (method === 'GET') {
        const { data: sRows } = await sb.from('user_settings').select('*').eq('user_id', targetUid).limit(1);
        const s = (sRows && sRows[0]) || {};
        s.target_history = buildInitialHistory(s);
        s.date_targets = (s.date_targets_json && typeof s.date_targets_json === 'object') ? s.date_targets_json : {};
        return { settings: s };
      }
      if (method === 'POST') {
        const { data: exRows } = await sb.from('user_settings').select('*').eq('user_id', targetUid).limit(1);
        const ex = (exRows && exRows[0]) || {};
        const calT = parseInt(body.calorie_target || ex.calorie_target || 2150, 10);
        const protT = parseInt(body.protein_target || ex.protein_target || 155, 10);
        const carbT = parseInt(body.carbs_target || ex.carbs_target || 175, 10);
        const fatT = parseInt(body.fat_target || ex.fat_target || 75, 10);
        const stepT = parseInt(body.step_target || ex.step_target || 10000, 10);
        const burnT = parseInt(body.burn_target_kcal || ex.burn_target_kcal || 500, 10);
        const sleepT = parseFloat(body.sleep_target_hours || ex.sleep_target_hours || 8.0);
        const weightT = parseFloat(body.weight_target_kg || ex.weight_target_kg || 74.0);
        const waterT = parseInt(body.water_target_ml || ex.water_target_ml || 3500, 10);
        const targetName = (body.target_name || `Targets (${calT} kcal)`).trim();
        const applyMode = body.apply_mode || 'default';
        const targetDate = (body.target_date || '').trim();
        const nowIso = new Date().toISOString();

        const hist = buildInitialHistory(ex);
        const dateMap = (ex.date_targets_json && typeof ex.date_targets_json === 'object') ? { ...ex.date_targets_json } : {};
        const snap = {
          id: `th_${Date.now()}`,
          name: targetName,
          calorie_target: calT,
          protein_target: protT,
          carbs_target: carbT,
          fat_target: fatT,
          step_target: stepT,
          burn_target_kcal: burnT,
          sleep_target_hours: sleepT,
          water_target_ml: waterT,
          weight_target_kg: weightT,
          applied_date: (applyMode === 'date' || applyMode === 'both') && targetDate ? targetDate : null,
          saved_at: nowIso
        };
        const nextHist = [snap, ...hist].slice(0, 30);
        if ((applyMode === 'date' || applyMode === 'both') && targetDate) {
          dateMap[targetDate] = { ...snap };
        }

        const upPayload = applyMode === 'date' && ex.user_id
          ? {
              user_id: targetUid,
              target_history_json: nextHist,
              date_targets_json: dateMap,
              gemini_api_key: (body.gemini_api_key || ex.gemini_api_key || '').trim(),
              updated_at: nowIso
            }
          : {
              user_id: targetUid,
              calorie_target: calT,
              protein_target: protT,
              carbs_target: carbT,
              fat_target: fatT,
              step_target: stepT,
              burn_target_kcal: burnT,
              sleep_target_hours: sleepT,
              weight_target_kg: weightT,
              water_target_ml: waterT,
              target_name: targetName,
              target_history_json: nextHist,
              date_targets_json: dateMap,
              gemini_api_key: (body.gemini_api_key || ex.gemini_api_key || '').trim(),
              updated_at: nowIso
            };

        const { error: tErr } = await sb.from('user_settings').upsert(upPayload, { onConflict: 'user_id' });
        if (tErr) throw tErr;
        if (targetDate) await recalculateSupabaseAiAudit(sb, activeUserId, targetDate);
        return { message: `Saved '${targetName}'!`, snapshot: snap, target_history: nextHist, date_targets: dateMap };
      }
    }

    if (path === '/api/targets/history' && method === 'POST') {
      const { data: exRows } = await sb.from('user_settings').select('*').eq('user_id', targetUid).limit(1);
      const ex = (exRows && exRows[0]) || {};
      let hist = buildInitialHistory(ex);
      const dateMap = (ex.date_targets_json && typeof ex.date_targets_json === 'object') ? { ...ex.date_targets_json } : {};
      const action = body.action || '';
      const tid = String(body.id || '');
      const nowIso = new Date().toISOString();

      if (action === 'rename') {
        const newName = (body.name || '').trim();
        if (!newName) throw new Error('Name cannot be empty.');
        if (tid === '__active__') {
          if (hist.length) hist[0].name = newName;
          await sb.from('user_settings').upsert({ user_id: targetUid, target_name: newName, target_history_json: hist, updated_at: nowIso }, { onConflict: 'user_id' });
          return { message: `Renamed active target to '${newName}'!`, target_history: hist, date_targets: dateMap };
        }
        hist = hist.map(item => String(item.id) === tid ? { ...item, name: newName } : item);
        Object.keys(dateMap).forEach(dk => {
          if (dateMap[dk] && String(dateMap[dk].id) === tid) dateMap[dk].name = newName;
        });
        await sb.from('user_settings').upsert({ user_id: targetUid, target_history_json: hist, date_targets_json: dateMap, updated_at: nowIso }, { onConflict: 'user_id' });
        return { message: `Renamed target to '${newName}'!`, target_history: hist, date_targets: dateMap };
      }

      if (action === 'assign_date') {
        const tdate = (body.date || '').trim();
        if (!tdate) throw new Error('Target date is required.');
        const snap = hist.find(item => String(item.id) === tid) || body.snapshot;
        if (!snap) throw new Error('Saved target not found.');
        dateMap[tdate] = { ...snap, applied_date: tdate };
        await sb.from('user_settings').upsert({ user_id: targetUid, date_targets_json: dateMap, updated_at: nowIso }, { onConflict: 'user_id' });
        await recalculateSupabaseAiAudit(sb, activeUserId, tdate);
        return { message: `Set '${snap.name}' as target for ${tdate}!`, target_history: hist, date_targets: dateMap };
      }

      if (action === 'clear_date') {
        const tdate = (body.date || '').trim();
        if (tdate && dateMap[tdate]) {
          delete dateMap[tdate];
          await sb.from('user_settings').upsert({ user_id: targetUid, date_targets_json: dateMap, updated_at: nowIso }, { onConflict: 'user_id' });
          await recalculateSupabaseAiAudit(sb, activeUserId, tdate);
        }
        return { message: `Cleared date override for ${tdate}.`, target_history: hist, date_targets: dateMap };
      }

      if (action === 'apply_default') {
        const snap = hist.find(item => String(item.id) === tid);
        if (!snap) throw new Error('Saved target not found.');
        await sb.from('user_settings').upsert({
          user_id: targetUid,
          calorie_target: snap.calorie_target || 2150,
          protein_target: snap.protein_target || 155,
          carbs_target: snap.carbs_target || 175,
          fat_target: snap.fat_target || 75,
          step_target: snap.step_target || 10000,
          burn_target_kcal: snap.burn_target_kcal || 500,
          sleep_target_hours: parseFloat(snap.sleep_target_hours || 8.0),
          water_target_ml: snap.water_target_ml || 3500,
          weight_target_kg: parseFloat(snap.weight_target_kg || 74.0),
          target_name: snap.name || 'Active Targets',
          updated_at: nowIso
        }, { onConflict: 'user_id' });
        return { message: `Applied '${snap.name}' as default target!`, target_history: hist, date_targets: dateMap };
      }

      if (action === 'delete') {
        hist = hist.filter(item => String(item.id) !== tid);
        await sb.from('user_settings').upsert({ user_id: targetUid, target_history_json: hist, updated_at: nowIso }, { onConflict: 'user_id' });
        return { message: 'Removed from target history.', target_history: hist, date_targets: dateMap };
      }
      throw new Error('Unknown target history action.');
    }

    // 9b. Cloud-Sync Alarms, Preferences, Water Logs & Alert Acks (/api/alarms-sync)
    if (path === '/api/alarms-sync') {
      if (method === 'GET') {
        const { data: sRows, error: sErr } = await sb
          .from('user_settings')
          .select('custom_alarms_json, alarm_prefs_json, water_logs_json, alert_acks_json, water_target_ml')
          .eq('user_id', targetUid)
          .limit(1);
        if (sErr) throw sErr;
        const row = (sRows && sRows[0]) || {};
        return {
          custom_alarms_json: Array.isArray(row.custom_alarms_json) ? row.custom_alarms_json : [],
          alarm_prefs_json: row.alarm_prefs_json && typeof row.alarm_prefs_json === 'object' ? row.alarm_prefs_json : {},
          water_logs_json: row.water_logs_json && typeof row.water_logs_json === 'object' ? row.water_logs_json : {},
          alert_acks_json: row.alert_acks_json && typeof row.alert_acks_json === 'object' ? row.alert_acks_json : {},
          water_target_ml: row.water_target_ml || 3500
        };
      }
      if (method === 'POST') {
        const syncPayload = {
          user_id: targetUid,
          custom_alarms_json: Array.isArray(body.custom_alarms_json) ? body.custom_alarms_json : [],
          alarm_prefs_json: body.alarm_prefs_json && typeof body.alarm_prefs_json === 'object' ? body.alarm_prefs_json : {},
          water_logs_json: body.water_logs_json && typeof body.water_logs_json === 'object' ? body.water_logs_json : {},
          alert_acks_json: body.alert_acks_json && typeof body.alert_acks_json === 'object' ? body.alert_acks_json : {},
          water_target_ml: parseInt(body.water_target_ml || 3500, 10) || 3500,
          updated_at: new Date().toISOString()
        };
        const { error: upErr } = await sb.from('user_settings').upsert(syncPayload, { onConflict: 'user_id' });
        if (upErr) throw upErr;
        return { success: true, message: 'Alarms & hydration synced to Supabase cloud!' };
      }
    }

    // 10. FYN MASTER DASHBOARD ENGINE (/api/dashboard)
    if (path === '/api/dashboard') {
      const qDate = params.date || new Date().toISOString().split('T')[0];

      const [foodRes, fitRes, sleepRes, weightRes, protoRes, setRes, userRes] = await Promise.all([
        sb.from('food_logs').select('*').in('user_id', userScope).eq('logged_date', qDate).order('created_at', { ascending: true }),
        sb.from('fitness_logs').select('*').in('user_id', userScope).eq('logged_date', qDate).order('created_at', { ascending: true }),
        sb.from('sleep_logs').select('*').in('user_id', userScope).eq('logged_date', qDate).order('created_at', { ascending: false }).limit(1),
        sb.from('weight_logs').select('*').in('user_id', userScope).eq('logged_date', qDate).order('created_at', { ascending: false }).limit(1),
        sb.from('daily_protocols').select('*').in('user_id', userScope).eq('protocol_date', qDate).order('id', { ascending: true }),
        sb.from('user_settings').select('*').in('user_id', userScope).limit(1),
        sb.from('users').select('*').in('id', userScope).limit(1)
      ]);

      const foodItems = foodRes.data || [];
      const fitnessItems = fitRes.data || [];
      const sleepLog = (sleepRes.data && sleepRes.data[0]) || null;
      const weightLog = (weightRes.data && weightRes.data[0]) || null;
      const protocols = protoRes.data || [];
      const rawUserTargets = (setRes.data && setRes.data[0]) || { calorie_target: 2150, burn_target_kcal: 500 };
      const dateOverrides = (rawUserTargets.date_targets_json && typeof rawUserTargets.date_targets_json === 'object') ? rawUserTargets.date_targets_json : {};
      const dateOvr = dateOverrides[qDate] && typeof dateOverrides[qDate] === 'object' ? dateOverrides[qDate] : null;
      const userTargets = dateOvr ? { ...rawUserTargets, ...dateOvr } : rawUserTargets;
      const curUser = (userRes.data && userRes.data[0]) || activeUser || {};

      const totalIn = foodItems.reduce((acc, f) => acc + (f.calories || 0), 0);
      const totalProtein = foodItems.reduce((acc, f) => acc + (parseFloat(f.protein) || 0), 0);
      const totalCarbs = foodItems.reduce((acc, f) => acc + (parseFloat(f.carbs) || 0), 0);
      const totalFat = foodItems.reduce((acc, f) => acc + (parseFloat(f.fat) || 0), 0);
      const totalFiber = foodItems.reduce((acc, f) => acc + (parseFloat(f.fiber) || 0), 0);

      const totalOut = fitnessItems.reduce((acc, f) => acc + (f.calories_burned || 0), 0);
      const totalSteps = fitnessItems.reduce((acc, f) => acc + (f.steps || 0), 0);
      const totalDistance = fitnessItems.reduce((acc, f) => acc + (parseFloat(f.distance_km) || 0), 0);
      const avgHr = fitnessItems.length > 0 ? Math.round(fitnessItems.reduce((acc, f) => acc + (f.avg_hr || 0), 0) / fitnessItems.length) : 0;

      const netCal = totalIn - totalOut;
      const remaining = (userTargets.calorie_target || 2150) - netCal;

      // Effective weight resolution: scale log > profile weight_kg
      let effectiveWeight = weightLog;
      if (!effectiveWeight || !effectiveWeight.weight_kg) {
        const uW = parseFloat(curUser.weight_kg || 124.0);
        const uH = parseFloat(curUser.height_cm || 187.0);
        const calcBmi = (uW > 0 && uH > 0) ? +(uW / Math.pow(uH / 100, 2)).toFixed(1) : 35.5;
        effectiveWeight = {
          weight_kg: uW,
          bmi: calcBmi,
          body_fat_pct: 28.5,
          muscle_mass_kg: +(uW * 0.65).toFixed(1)
        };
      }

      // Build unified chronological timeline
      const timelineEvents = [];
      foodItems.forEach(f => {
        timelineEvents.push({
          id: f.id,
          category: 'food',
          dish_name: f.dish_name,
          meal_type: f.meal_type || 'Food',
          logged_time: f.logged_time || '',
          calories: f.calories,
          protein: f.protein,
          carbs: f.carbs,
          fat: f.fat,
          notes: f.notes,
          image_url: f.image_url,
          created_at: f.created_at || `${qDate}T12:00:00Z`
        });
      });
      protocols.forEach(p => {
        if (p.category === 'supplement' || p.category === 'skincare') {
          timelineEvents.push({
            id: p.id,
            category: p.category,
            title: p.title,
            scheduled_time: p.scheduled_time || '',
            completed: !!p.completed,
            notes: p.details || '',
            created_at: p.created_at || `${qDate}T08:00:00Z`
          });
        }
      });
      fitnessItems.forEach(f => {
        timelineEvents.push({
          id: f.id,
          category: 'fitness',
          activity_type: f.activity_type || 'Workout',
          duration_min: f.duration_min,
          calories_burned: f.calories_burned,
          avg_hr: f.avg_hr,
          distance_km: f.distance_km,
          steps: f.steps,
          notes: f.notes,
          image_url: f.image_url,
          created_at: f.created_at || `${qDate}T09:00:00Z`
        });
      });
      if (sleepLog) {
        timelineEvents.push({
          id: sleepLog.id,
          category: 'sleep',
          total_hours: sleepLog.total_hours,
          sleep_score: sleepLog.sleep_score,
          deep_hours: sleepLog.deep_hours,
          rem_hours: sleepLog.rem_hours,
          notes: sleepLog.notes || 'Garmin Sleep Telemetry',
          image_url: sleepLog.image_url,
          created_at: sleepLog.created_at || `${qDate}T07:00:00Z`
        });
      }
      if (effectiveWeight && effectiveWeight.weight_kg) {
        timelineEvents.push({
          id: effectiveWeight.id || 'w_default',
          category: 'weight',
          weight_kg: effectiveWeight.weight_kg,
          bmi: effectiveWeight.bmi,
          body_fat_pct: effectiveWeight.body_fat_pct,
          notes: effectiveWeight.notes || 'Smart Scale Biometrics',
          image_url: effectiveWeight.image_url,
          created_at: effectiveWeight.created_at || `${qDate}T06:30:00Z`
        });
      }
      timelineEvents.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

      return {
        date: qDate,
        telemetry: {
          calories_in: totalIn,
          calories_out: totalOut,
          net_caloric_position: netCal,
          remaining_allowance: remaining,
          protein_total: Math.round(totalProtein),
          carbs_total: Math.round(totalCarbs),
          fat_total: Math.round(totalFat),
          fiber_total: Math.round(totalFiber)
        },
        targets: {
          name: (dateOvr && dateOvr.name) || userTargets.target_name || 'Default Targets',
          is_date_override: !!dateOvr,
          override_date: dateOvr ? qDate : '',
          calories: userTargets.calorie_target || 2150,
          protein: userTargets.protein_target || 150,
          carbs: userTargets.carbs_target || 180,
          fat: userTargets.fat_target || 65,
          steps: userTargets.step_target || 10000,
          burn_kcal: userTargets.burn_target_kcal || 500,
          sleep_hours: parseFloat(userTargets.sleep_target_hours || 8.0),
          weight_kg: parseFloat(userTargets.weight_target_kg || 74.0),
          water_ml: userTargets.water_target_ml || 3500
        },
        food: {
          count: foodItems.length,
          total_calories: totalIn,
          total_protein: Math.round(totalProtein * 10) / 10,
          total_carbs: Math.round(totalCarbs * 10) / 10,
          total_fat: Math.round(totalFat * 10) / 10,
          total_fiber: Math.round(totalFiber * 10) / 10,
          items: foodItems
        },
        fitness: {
          count: fitnessItems.length,
          total_active_burn: totalOut,
          total_steps: totalSteps,
          total_duration: fitnessItems.reduce((acc, f) => acc + (f.duration_min || 0), 0),
          total_distance: totalDistance,
          avg_workout_hr: avgHr,
          items: fitnessItems
        },
        sleep: sleepLog,
        weight: effectiveWeight,
        protocol: {
          total: protocols.length,
          completed: protocols.filter(p => p.completed).length,
          items: protocols
        },
        timeline: timelineEvents
      };
    }

    // 11. Food Logs (/api/food)
    if (path === '/api/food') {
      const qDate = params.date || new Date().toISOString().split('T')[0];
      if (method === 'GET') {
        if (params.days) {
          const daysNum = Math.max(1, Math.min(90, parseInt(params.days, 10) || 21));
          const cutoff = new Date(Date.now() - daysNum * 86400000).toISOString().split('T')[0];
          const { data, error } = await sb.from('food_logs').select('*').in('user_id', userScope).gte('logged_date', cutoff).order('logged_date', { ascending: false });
          if (error) throw error;
          return { items: data || [] };
        }
        const { data, error } = await sb.from('food_logs').select('*').in('user_id', userScope).eq('logged_date', qDate).order('created_at', { ascending: true });
        if (error) throw error;
        return { items: data || [] };
      }
      if (method === 'POST') {
        const logDate = body.logged_date || qDate;
        const payload = {
          user_id: activeUserId,
          dish_name: body.dish_name || 'Logged Meal',
          meal_type: body.meal_type || 'Lunch',
          logged_time: body.logged_time || '',
          calories: parseInt(body.calories || 0, 10),
          protein: parseFloat(body.protein || 0),
          carbs: parseFloat(body.carbs || 0),
          fat: parseFloat(body.fat || 0),
          fiber: parseFloat(body.fiber || 0),
          notes: body.notes || '',
          image_url: body.image_url || '',
          items_json: body.items || [],
          logged_date: logDate
        };
        const { data, error } = await sb.from('food_logs').insert([payload]).select();
        if (error) throw error;

        // Auto-deduct ingredients from user's grocery inventory
        const groceryDeductions = await deductGroceryInSupabase(sb, activeUserId, userScope, payload.dish_name, body.items || [], body.ingredients_deduct || []);

        // Auto-update real-time daily AI audit across active biometrics
        await recalculateSupabaseAiAudit(sb, activeUserId, logDate);

        return { message: 'Food item saved to Supabase!', item: data[0], grocery_deductions: groceryDeductions };
      }
    }

    // 11b. Manual Update Existing Food Log (/api/food/update)
    if (path === '/api/food/update' && method === 'POST') {
      const id = body.id;
      if (!id) throw new Error('Food ID required');
      const updateData = {
        dish_name: body.dish_name || 'Logged Meal',
        meal_type: body.meal_type || 'Lunch',
        logged_time: body.logged_time || '',
        calories: parseInt(body.calories || 0, 10),
        protein: parseFloat(body.protein || 0),
        carbs: parseFloat(body.carbs || 0),
        fat: parseFloat(body.fat || 0),
        fiber: parseFloat(body.fiber || 0),
        notes: body.notes || ''
      };
      if (body.logged_date) updateData.logged_date = body.logged_date;
      const { data, error } = await sb.from('food_logs').update(updateData).eq('id', id).select();
      if (error) throw error;
      const logDate = data?.[0]?.logged_date || new Date().toISOString().split('T')[0];
      await recalculateSupabaseAiAudit(sb, activeUserId, logDate);
      return { message: 'Food entry updated!', item: data?.[0] };
    }

    // 12. Food Log Edit / Delete (/api/food/:id)
    if (path.startsWith('/api/food/')) {
      const id = parseInt(path.replace('/api/food/', ''), 10);
      if (method === 'DELETE') {
        const { data: item } = await sb.from('food_logs').select('logged_date').eq('id', id).maybeSingle();
        const logDate = item?.logged_date || new Date().toISOString().split('T')[0];
        const { error: delErr } = await sb.from('food_logs').delete().eq('id', id);
        if (delErr) console.error('[Supabase Delete food_logs Error]:', delErr);
        await recalculateSupabaseAiAudit(sb, activeUserId, logDate);
        return { message: 'Food log deleted from Supabase cloud!' };
      }
      if (method === 'PUT' || method === 'PATCH') {
        const updateData = {};
        if (body.dish_name !== undefined) updateData.dish_name = body.dish_name;
        if (body.meal_type !== undefined) updateData.meal_type = body.meal_type;
        if (body.calories !== undefined) updateData.calories = parseInt(body.calories, 10);
        if (body.protein !== undefined) updateData.protein = parseFloat(body.protein);
        if (body.carbs !== undefined) updateData.carbs = parseFloat(body.carbs);
        if (body.fat !== undefined) updateData.fat = parseFloat(body.fat);
        if (body.fiber !== undefined) updateData.fiber = parseFloat(body.fiber);
        if (body.notes !== undefined) updateData.notes = body.notes;
        const { data, error } = await sb.from('food_logs').update(updateData).eq('id', id).select();
        if (error) throw error;
        const logDate = data?.[0]?.logged_date || new Date().toISOString().split('T')[0];
        await recalculateSupabaseAiAudit(sb, activeUserId, logDate);
        return { message: 'Food log updated in Supabase', item: data?.[0] };
      }
    }

    // 13. Fitness Activity Logs (/api/fitness)
    if (path === '/api/fitness') {
      const qDate = params.date || new Date().toISOString().split('T')[0];
      if (method === 'GET') {
        const { data } = await sb.from('fitness_logs').select('*').in('user_id', userScope).eq('logged_date', qDate).order('created_at', { ascending: true });
        return { items: data || [] };
      }
      if (method === 'POST') {
        const logDate = body.logged_date || qDate;
        const payload = {
          user_id: activeUserId,
          activity_type: body.activity_type || 'Workout',
          duration_min: parseInt(body.duration_min || 30, 10),
          calories_burned: parseInt(body.calories_burned || 200, 10),
          avg_hr: parseInt(body.avg_hr || 0, 10),
          distance_km: parseFloat(body.distance_km || 0),
          steps: parseInt(body.steps || 0, 10),
          notes: body.notes || '',
          logged_date: logDate
        };
        const { data, error } = await sb.from('fitness_logs').insert([payload]).select();
        if (error) throw error;

        // Auto-update real-time daily AI audit in Supabase
        await recalculateSupabaseAiAudit(sb, activeUserId, logDate);

        return { message: 'Activity recorded in Supabase!', item: data[0] };
      }
    }

    // 13b. Fitness Log Edit / Delete (/api/fitness/:id)
    if (path.startsWith('/api/fitness/')) {
      const id = parseInt(path.replace('/api/fitness/', ''), 10);
      if (method === 'DELETE') {
        const { data: item } = await sb.from('fitness_logs').select('logged_date').eq('id', id).maybeSingle();
        const logDate = item?.logged_date || new Date().toISOString().split('T')[0];
        const { error: delErr } = await sb.from('fitness_logs').delete().eq('id', id);
        if (delErr) console.error('[Supabase Delete fitness_logs Error]:', delErr);
        await recalculateSupabaseAiAudit(sb, activeUserId, logDate);
        return { message: 'Fitness log deleted from Supabase cloud!' };
      }
      if (method === 'PUT' || method === 'PATCH') {
        const updateData = {};
        if (body.activity_type !== undefined) updateData.activity_type = body.activity_type;
        if (body.duration_min !== undefined) updateData.duration_min = parseInt(body.duration_min, 10);
        if (body.calories_burned !== undefined) updateData.calories_burned = parseInt(body.calories_burned, 10);
        if (body.avg_hr !== undefined) updateData.avg_hr = parseInt(body.avg_hr, 10);
        if (body.distance_km !== undefined) updateData.distance_km = parseFloat(body.distance_km);
        if (body.steps !== undefined) updateData.steps = parseInt(body.steps, 10);
        if (body.notes !== undefined) updateData.notes = body.notes;
        const { data, error } = await sb.from('fitness_logs').update(updateData).eq('id', id).select();
        if (error) throw error;
        const logDate = data?.[0]?.logged_date || new Date().toISOString().split('T')[0];
        await recalculateSupabaseAiAudit(sb, activeUserId, logDate);
        return { message: 'Fitness log updated in Supabase', item: data?.[0] };
      }
    }

    // 14. Sleep Logs (/api/sleep)
    if (path === '/api/sleep') {
      const qDate = params.date || null;
      if (method === 'GET') {
        if (qDate) {
          const { data } = await sb.from('sleep_logs').select('*').in('user_id', userScope).eq('logged_date', qDate).order('created_at', { ascending: false }).limit(1);
          return { sleep: data?.[0] || null, items: data || [] };
        } else {
          const { data } = await sb.from('sleep_logs').select('*').in('user_id', userScope).order('logged_date', { ascending: false }).limit(20);
          return { items: data || [], sleep: data?.[0] || null };
        }
      }
      if (method === 'POST') {
        const logDate = body.logged_date || new Date().toISOString().split('T')[0];
        const pickNum = (v, fb) => (v !== undefined && v !== null && v !== '' && !Number.isNaN(Number(v))) ? Number(v) : fb;
        const payload = {
          user_id: activeUserId,
          total_hours: pickNum(body.total_hours, 8.0),
          sleep_score: Math.round(pickNum(body.sleep_score, 80)),
          deep_hours: pickNum(body.deep_hours, 0),
          rem_hours: pickNum(body.rem_hours, 0),
          light_hours: pickNum(body.light_hours, 0),
          resting_hr: Math.round(pickNum(body.resting_hr, 52)),
          notes: body.notes || 'Sleep Log',
          image_url: body.image_url || '',
          logged_date: logDate
        };
        const { data, error } = await sb.from('sleep_logs').insert([payload]).select();
        if (error) throw error;

        // Auto-update real-time daily AI audit in Supabase
        await recalculateSupabaseAiAudit(sb, activeUserId, logDate);

        return { message: 'Sleep telemetry saved to Supabase!', sleep: data[0] };
      }
    }

    // 14b. Sleep Log Edit / Delete (/api/sleep/:id)
    if (path.startsWith('/api/sleep/')) {
      const id = parseInt(path.replace('/api/sleep/', ''), 10);
      if (method === 'DELETE') {
        const { data: item } = await sb.from('sleep_logs').select('logged_date').eq('id', id).maybeSingle();
        const logDate = item?.logged_date || new Date().toISOString().split('T')[0];
        const { error: delErr } = await sb.from('sleep_logs').delete().eq('id', id);
        if (delErr) console.error('[Supabase Delete sleep_logs Error]:', delErr);
        await recalculateSupabaseAiAudit(sb, activeUserId, logDate);
        return { message: 'Sleep log deleted from Supabase cloud!' };
      }
      if (method === 'PUT' || method === 'PATCH') {
        const updateData = {};
        if (body.total_hours !== undefined) updateData.total_hours = parseFloat(body.total_hours);
        if (body.sleep_score !== undefined) updateData.sleep_score = parseInt(body.sleep_score, 10);
        if (body.deep_hours !== undefined) updateData.deep_hours = parseFloat(body.deep_hours);
        if (body.rem_hours !== undefined) updateData.rem_hours = parseFloat(body.rem_hours);
        if (body.light_hours !== undefined) updateData.light_hours = parseFloat(body.light_hours);
        if (body.awake_min !== undefined) updateData.awake_min = parseInt(body.awake_min, 10);
        if (body.resting_hr !== undefined) updateData.resting_hr = parseInt(body.resting_hr, 10);
        if (body.notes !== undefined) updateData.notes = body.notes;
        const { data, error } = await sb.from('sleep_logs').update(updateData).eq('id', id).select();
        if (error) throw error;
        const logDate = data?.[0]?.logged_date || new Date().toISOString().split('T')[0];
        await recalculateSupabaseAiAudit(sb, activeUserId, logDate);
        return { message: 'Sleep log updated in Supabase', sleep: data?.[0] };
      }
    }

    // 15. Weight Logs (/api/weight)
    if (path === '/api/weight') {
      const qDate = params.date || null;
      if (method === 'GET') {
        if (qDate) {
          const { data } = await sb.from('weight_logs').select('*').in('user_id', userScope).eq('logged_date', qDate).order('created_at', { ascending: false }).limit(1);
          return { weight: data?.[0] || null, items: data || [] };
        } else {
          const { data } = await sb.from('weight_logs').select('*').in('user_id', userScope).order('logged_date', { ascending: false }).limit(20);
          return { items: data || [], weight: data?.[0] || null };
        }
      }
      if (method === 'POST') {
        const logDate = body.logged_date || new Date().toISOString().split('T')[0];
        const wVal = parseFloat(body.weight_kg || activeUser?.weight_kg || 124.0);
        const hVal = parseFloat(activeUser?.height_cm || 187.0);
        const calculatedBmi = (wVal > 0 && hVal > 0) ? +(wVal / Math.pow(hVal / 100, 2)).toFixed(1) : 35.5;

        const payload = {
          user_id: activeUserId,
          weight_kg: wVal,
          body_fat_pct: parseFloat(body.body_fat_pct || 28.5),
          muscle_mass_kg: parseFloat(body.muscle_mass_kg || (wVal * 0.65).toFixed(1)),
          bmi: parseFloat(body.bmi || calculatedBmi),
          notes: body.notes || 'Weight Telemetry Log',
          image_url: body.image_url || '',
          logged_date: logDate
        };
        const { data, error } = await sb.from('weight_logs').insert([payload]).select();
        if (error) throw error;

        // Sync weight to users table across Aman Yadav accounts
        await sb.from('users').update({ weight_kg: wVal }).in('id', userScope);
        if (activeUser) activeUser.weight_kg = wVal;

        // Auto-update real-time daily AI audit in Supabase
        await recalculateSupabaseAiAudit(sb, activeUserId, logDate);

        return { message: 'Weight telemetry saved to Supabase!', weight: data[0] };
      }
    }

    // 15b. Weight Log Edit / Delete (/api/weight/:id)
    if (path.startsWith('/api/weight/')) {
      const id = parseInt(path.replace('/api/weight/', ''), 10);
      if (method === 'DELETE') {
        const { data: item } = await sb.from('weight_logs').select('logged_date').eq('id', id).maybeSingle();
        const logDate = item?.logged_date || new Date().toISOString().split('T')[0];
        const { error: delErr } = await sb.from('weight_logs').delete().eq('id', id);
        if (delErr) console.error('[Supabase Delete weight_logs Error]:', delErr);
        await recalculateSupabaseAiAudit(sb, activeUserId, logDate);
        return { message: 'Weight log deleted from Supabase cloud!' };
      }
      if (method === 'PUT' || method === 'PATCH') {
        const updateData = {};
        if (body.weight_kg !== undefined) {
          updateData.weight_kg = parseFloat(body.weight_kg);
          await sb.from('users').update({ weight_kg: updateData.weight_kg }).in('id', userScope);
          if (activeUser) activeUser.weight_kg = updateData.weight_kg;
        }
        if (body.body_fat_pct !== undefined) updateData.body_fat_pct = parseFloat(body.body_fat_pct);
        if (body.muscle_mass_kg !== undefined) updateData.muscle_mass_kg = parseFloat(body.muscle_mass_kg);
        if (body.bmi !== undefined) updateData.bmi = parseFloat(body.bmi);
        if (body.notes !== undefined) updateData.notes = body.notes;
        const { data, error } = await sb.from('weight_logs').update(updateData).eq('id', id).select();
        if (error) throw error;
        const logDate = data?.[0]?.logged_date || new Date().toISOString().split('T')[0];
        await recalculateSupabaseAiAudit(sb, activeUserId, logDate);
        return { message: 'Weight log updated in Supabase', weight: data?.[0] };
      }
    }

    // 16. Daily Protocols & Habit Checkoffs (/api/daily-protocols or /api/protocol)
    if (path === '/api/daily-protocols' || path === '/api/protocol') {
      const qDate = params.date || new Date().toISOString().split('T')[0];
      if (method === 'GET') {
        const { data, error } = await sb.from('daily_protocols').select('*').in('user_id', userScope).eq('protocol_date', qDate).order('id', { ascending: true });
        if (error) throw error;
        return { items: data || [] };
      }
      if (method === 'POST') {
        const pDate = body.protocol_date || qDate;
        const payload = {
          user_id: activeUserId,
          protocol_date: pDate,
          title: body.title || 'Assigned Habit',
          category: body.category || 'habit',
          scheduled_time: body.scheduled_time || '',
          details: body.details || '',
          completed: !!body.completed
        };
        const { data, error } = await sb.from('daily_protocols').insert([payload]).select();
        if (error) throw error;
        await recalculateSupabaseAiAudit(sb, activeUserId, pDate);
        return { message: 'Protocol item saved to Supabase!', item: data[0] };
      }
    }

    // 16b. Protocol Item Delete (/api/protocol/:id, /api/supplement/:id, /api/skincare/:id)
    if ((path.startsWith('/api/protocol/') || path.startsWith('/api/supplement/') || path.startsWith('/api/skincare/')) && method === 'DELETE') {
      const id = parseInt(path.split('/').pop(), 10);
      const { data: item } = await sb.from('daily_protocols').select('protocol_date').eq('id', id).maybeSingle();
      const protoDate = item?.protocol_date || new Date().toISOString().split('T')[0];
      const { error: delErr } = await sb.from('daily_protocols').delete().eq('id', id);
      if (delErr) console.error('[Supabase Delete protocol Error]:', delErr);
      await recalculateSupabaseAiAudit(sb, activeUserId, protoDate);
      return { message: 'Protocol habit deleted from Supabase cloud!' };
    }

    // 17. Toggle Protocol Checkoff (/api/protocol/toggle)
    if (path === '/api/protocol/toggle' && method === 'POST') {
      const protoId = parseInt(body.id, 10);
      const isCompleted = !!body.completed;
      const { error } = await sb.from('daily_protocols').update({ completed: isCompleted }).eq('id', protoId);
      if (error) throw error;

      await recalculateSupabaseAiAudit(sb, activeUserId, new Date().toISOString().split('T')[0]);
      return { success: true, completed: isCompleted };
    }

    // 17b. Meal Template Delete (/api/template/:id)
    if (path.startsWith('/api/template/') && method === 'DELETE') {
      const id = parseInt(path.replace('/api/template/', ''), 10);
      await sb.from('meal_templates').delete().eq('id', id);
      return { message: 'Meal template deleted from Supabase' };
    }

    // 17c. Workout Plan Delete (/api/workout_plan/:id)
    if (path.startsWith('/api/workout_plan/') && method === 'DELETE') {
      const id = parseInt(path.replace('/api/workout_plan/', ''), 10);
      await sb.from('workout_plans').delete().eq('id', id);
      return { message: 'Workout plan deleted from Supabase' };
    }

    // 18. Daily Journal (/api/daily-journal or /api/journal)
    if (path === '/api/daily-journal' || path === '/api/journal') {
      const qDate = params.date || new Date().toISOString().split('T')[0];
      if (method === 'GET') {
        const { data } = await sb.from('daily_journals').select('*').in('user_id', userScope).eq('journal_date', qDate).limit(1);
        return { journal: data?.[0] || null };
      }
      if (method === 'POST') {
        const payload = {
          user_id: activeUserId,
          journal_date: body.journal_date || qDate,
          day_summary: body.day_summary || '',
          what_went_wrong: body.what_went_wrong || '',
          actionable_improvements: body.actionable_improvements || '',
          energy_rating: parseInt(body.energy_rating || 8, 10)
        };
        const { data, error } = await sb.from('daily_journals').upsert(payload, { onConflict: 'user_id,journal_date' }).select();
        if (error) throw error;
        return { message: 'Journal entry saved to Supabase!', journal: data[0] };
      }
    }

    // 19. Daily AI Audit (/api/audit or /api/ai-audit)
    // Master Telemetry Brain: Always dynamically re-audit from live database state (zero stale cache, zero phantom marks)
    if (path === '/api/audit' || path === '/api/ai-audit') {
      const qDate = params.date || new Date().toISOString().split('T')[0];
      const generated = await recalculateSupabaseAiAudit(sb, activeUserId, qDate);
      return { audit: generated };
    }

    // 20. Generate AI Audit (/api/audit/generate)
    if (path === '/api/audit/generate' && method === 'POST') {
      const qDate = body.date || new Date().toISOString().split('T')[0];
      const recalculated = await recalculateSupabaseAiAudit(sb, activeUserId, qDate);
      return { message: 'AI audit recalculated and stored in Supabase!', audit: recalculated };
    }

    // 21. Meal Templates (/api/meals/templates)
    if (path === '/api/meals/templates') {
      if (method === 'POST') {
        const payload = {
          user_id: activeUserId,
          meal_name: body.meal_name || 'Planned Meal',
          meal_type: body.meal_type || 'Lunch',
          day_of_week: body.day_of_week || 'Usual',
          scheduled_time: body.scheduled_time || '',
          calories: parseInt(body.calories || 0, 10),
          protein: parseFloat(body.protein || 0),
          carbs: parseFloat(body.carbs || 0),
          fat: parseFloat(body.fat || 0),
          fiber: parseFloat(body.fiber || 0),
          notes: body.notes || ''
        };
        const { data, error } = await sb.from('meal_templates').insert([payload]).select();
        if (error) throw error;
        return { message: 'Meal template saved to Supabase!', template: data?.[0] };
      }
      const { data, error } = await sb.from('meal_templates').select('*').in('user_id', userScope).order('id', { ascending: true });
      if (error) throw error;
      return { templates: data || [] };
    }

    // 22. Quick Log Meal Template (/api/meals/quick-log)
    if (path === '/api/meals/quick-log' && method === 'POST') {
      const templateId = parseInt(body.template_id, 10);
      const qDate = body.logged_date || body.date || new Date().toISOString().split('T')[0];

      const { data: tList } = await sb.from('meal_templates').select('*').eq('id', templateId).limit(1);
      if (!tList || tList.length === 0) throw new Error('Meal template not found');
      const tmpl = tList[0];

      const foodPayload = {
        user_id: activeUserId,
        dish_name: tmpl.meal_name,
        meal_type: tmpl.meal_type,
        logged_time: body.logged_time || tmpl.scheduled_time || '',
        calories: tmpl.calories,
        protein: tmpl.protein,
        carbs: tmpl.carbs,
        fat: tmpl.fat,
        fiber: tmpl.fiber,
        notes: `Quick-logged from diet plan: ${tmpl.notes || ''}`,
        logged_date: qDate
      };
      const { data, error } = await sb.from('food_logs').insert([foodPayload]).select();
      if (error) throw error;

      const deductions = await deductGroceryInSupabase(sb, activeUserId, userScope, tmpl.meal_name, [], []);
      await recalculateSupabaseAiAudit(sb, activeUserId, qDate);

      return { message: `${tmpl.meal_name} added to today's food log in Supabase!`, item: data[0], grocery_deductions: deductions };
    }

    // 23. Workout Sessions (/api/workout-sessions)
    if (path === '/api/workout-sessions') {
      if (method === 'GET') {
        const { data, error } = await sb.from('workout_sessions').select('*').in('user_id', userScope).order('session_date', { ascending: false });
        if (error) throw error;
        return { sessions: data || [] };
      }
      if (method === 'POST') {
        const payload = {
          user_id: activeUserId,
          session_date: body.session_date || new Date().toISOString().split('T')[0],
          title: body.title || 'Completed Workout',
          plan_id: body.plan_id || '',
          duration_min: parseInt(body.duration_min || 45, 10),
          total_volume_kg: parseFloat(body.total_volume_kg || 0),
          total_sets: parseInt(body.total_sets || 0, 10),
          completed_sets: parseInt(body.completed_sets || 0, 10),
          exercises_json: body.exercises || [],
          garmin_avg_hr: parseInt(body.garmin_avg_hr || 0, 10),
          garmin_max_hr: parseInt(body.garmin_max_hr || 0, 10),
          garmin_image_url: body.garmin_image_url || '',
          garmin_training_effect: body.garmin_training_effect || '',
          garmin_recovery_hours: parseInt(body.garmin_recovery_hours || 0, 10),
          overall_rpe: parseFloat(body.overall_rpe || 8.0),
          overall_feel: body.overall_feel || 'Optimal',
          notes: body.notes || ''
        };
        const { data, error } = await sb.from('workout_sessions').insert([payload]).select();
        if (error) throw error;
        return { message: 'Workout session saved to Supabase cloud!', session: data[0] };
      }
    }

    // 24. Workout Plans (/api/workout-plans)
    if (path === '/api/workout-plans') {
      if (method === 'GET') {
        const { data } = await sb.from('workout_plans').select('*').in('user_id', userScope).order('id', { ascending: true });
        return { plans: data || [] };
      }
      if (method === 'POST') {
        const payload = {
          user_id: activeUserId,
          title: body.title || 'Custom Split',
          focus_tag: body.focus_tag || 'HYPERTROPHY',
          rep_structure: body.rep_structure || '3 Sets: 15, 12, 10 Reps',
          duration_min: parseInt(body.duration_min || 50, 10),
          met_value: parseFloat(body.met_value || 6.0),
          exercises_json: body.exercises || [],
          metabolic_effects: body.metabolic_effects || '',
          notes: body.notes || ''
        };
        const { data, error } = await sb.from('workout_plans').insert([payload]).select();
        if (error) throw error;
        return { message: 'Workout plan saved to Supabase!', plan: data[0] };
      }
    }

    // 25. FYN MASTER AI COACH AGENT (/api/ai/chat)
    if (path === '/api/ai/chat' && method === 'POST') {
      const question = body.message || '';
      const history = body.history || [];
      return await generateMasterBrainResponse(sb, activeUser, activeUserId, question, history);
    }

    // 26. Delete Completed Workout Session
    if ((path.startsWith('/api/workout_session/') || path.startsWith('/api/workout-sessions/')) && method === 'DELETE') {
      const sessId = parseInt(path.split('/').pop(), 10);
      await sb.from('workout_sessions').delete().eq('id', sessId).eq('user_id', activeUserId);
      return { message: 'Workout session deleted from Supabase cloud!' };
    }

    // 27. Universal Photo Upload Bridge (/api/upload) - Storage-Optimized Compression
    if (path === '/api/upload' && method === 'POST') {
      const rawImage = body.image || '';
      const optimizedUrl = await downscaleImageForOCR(rawImage, 720, 0.72);
      return {
        url: optimizedUrl,
        filename: `upload_${activeUserId}_${Date.now()}.jpg`,
        mime_type: 'image/jpeg',
        success: true
      };
    }

    // 28. Garmin Workout Cross-Check (/api/workout/crosscheck-garmin)
    if (path === '/api/workout/crosscheck-garmin' && method === 'POST') {
      const rawImg = body.image || body.image_url || body.image_base64 || '';
      const analysis = await runClientVisionAnalysis(rawImg, 'fitness', activeUser);
      const fitData = analysis.data || {};
      return {
        success: true,
        garmin_avg_hr: fitData.avg_hr || 146,
        garmin_max_hr: fitData.max_hr || 178,
        calories_burned: fitData.calories_burned || 430,
        duration_min: fitData.duration_min || 48,
        garmin_training_effect: "3.8 (High Impact Anaerobic / Aerobic)",
        garmin_recovery_hours: 24
      };
    }

    // 29. AI Vision Analyzer & Auto Telemetry Extractor (/api/ai/analyze)
    if (path === '/api/ai/analyze' && method === 'POST') {
      const rawImg = body.image || body.image_url || '';
      const category = body.category || 'auto';
      const explicitKey = body.gemini_api_key || '';
      return await runClientVisionAnalysis(rawImg, category, activeUser, explicitKey);
    }

    // 30. HealthifyMe-Calibrated Indian Food AI Macro Estimator (/api/food/ai-estimate)
    if (path === '/api/food/ai-estimate' && method === 'POST') {
      const q = (body.query || '').trim();
      const estimate = estimateFoodMacrosClient(q);
      return { success: true, result: estimate };
    }

    // 31. Medical, Tablets, Injections, Illness & Blood Tests (/api/medical)
    if (path === '/api/medical') {
      if (method === 'GET') {
        const typeFilter = params.type;
        let queryBuilder = sb.from('medical_logs').select('*').in('user_id', userScope);
        if (typeFilter) {
          queryBuilder = queryBuilder.eq('log_type', typeFilter);
        }
        const { data, error } = await queryBuilder.order('start_date', { ascending: false }).order('id', { ascending: false });
        if (error) throw error;
        return { items: data || [] };
      }
      if (method === 'POST') {
        const payload = {
          user_id: activeUserId,
          log_type: (body.log_type || 'tablet').toLowerCase(),
          title: body.title || 'Medication',
          dosage: body.dosage || '',
          frequency: body.frequency || '',
          timing: body.timing || '',
          severity: body.severity || '',
          status: body.status || 'active',
          start_date: body.start_date || new Date().toISOString().split('T')[0],
          end_date: body.end_date || '',
          lab_results: body.lab_results || '',
          doctor_name: body.doctor_name || '',
          notes: body.notes || '',
          image_url: body.image_url || ''
        };
        const { data, error } = await sb.from('medical_logs').insert([payload]).select();
        if (error) throw error;
        await recalculateSupabaseAiAudit(sb, activeUserId, payload.start_date);
        return { message: `${payload.log_type} logged successfully to Supabase!`, id: data[0]?.id };
      }
    }

    // 32. Toggle Medical / Illness Status (/api/medical/toggle)
    if (path === '/api/medical/toggle' && method === 'POST') {
      const itemId = body.id;
      const newStatus = body.status || 'resolved';
      const { data, error } = await sb.from('medical_logs').update({ status: newStatus }).eq('id', itemId).eq('user_id', activeUserId).select();
      if (error) throw error;
      const mDate = data?.[0]?.start_date || new Date().toISOString().split('T')[0];
      await recalculateSupabaseAiAudit(sb, activeUserId, mDate);
      return { message: 'Status updated!', status: newStatus };
    }

    // 33. Delete Medical Record (/api/medical/:id)
    if (path.startsWith('/api/medical/') && method === 'DELETE') {
      const medId = parseInt(path.split('/').pop(), 10);
      const { data } = await sb.from('medical_logs').select('start_date').eq('id', medId).eq('user_id', activeUserId).limit(1);
      const mDate = data?.[0]?.start_date || new Date().toISOString().split('T')[0];
      await sb.from('medical_logs').delete().eq('id', medId).eq('user_id', activeUserId);
      await recalculateSupabaseAiAudit(sb, activeUserId, mDate);
      return { message: 'Medical record deleted successfully.' };
    }

    // 34. Recipe AI Lab: Voice & Packaging Nutrition Analyzer (/api/ai/recipe-voice-analyze)
    if (path === '/api/ai/recipe-voice-analyze' && method === 'POST') {
      const images = body.images || [];
      const voiceText = (body.voice_text || '').trim();
      const mealType = body.meal_type || 'Lunch';
      const geminiKey = (
        body.gemini_api_key ||
        (typeof localStorage !== 'undefined' ? localStorage.getItem('fyn_gemini_key') : '') ||
        activeUser?.gemini_api_key ||
        (typeof document !== 'undefined' && document.getElementById('profGeminiKey') ? document.getElementById('profGeminiKey').value : '') ||
        (typeof document !== 'undefined' && document.getElementById('tarGeminiKey') ? document.getElementById('tarGeminiKey').value : '') ||
        ''
      ).trim();

      const analysis = await runClientRecipeVoiceAnalysis(images, voiceText, mealType, geminiKey);
      return { success: true, result: analysis };
    }

    // 35. Grocery Inventory List & Add (/api/grocery)
    if (path === '/api/grocery') {
      if (method === 'GET') {
        const { data, error } = await sb.from('grocery_items').select('*').in('user_id', userScope).order('updated_at', { ascending: false }).order('id', { ascending: true });
        if (error) throw error;
        return { items: data || [], master_catalog: window.FYN_MASTER_GROCERY };
      }
      if (method === 'POST') {
        const rawName = (body.item_name || '').trim();
        if (!rawName) throw new Error('Item name is required.');
        const master = matchMasterGroceryItem(rawName);
        const canonName = (master && body.normalize !== false) ? master.item_name : rawName;
        const addQty = parseFloat(body.quantity || 0);
        const unit = (body.unit || (master ? master.unit : 'g')).trim();
        const category = (body.category || (master ? master.category : 'Pantry')).trim();
        const validUpto = (body.valid_upto || '').trim();
        const imageUrl = (body.image_url || '').trim();
        const mode = body.mode || 'add';
        const nowIso = new Date().toISOString();

        const { data: existingRows } = await sb.from('grocery_items').select('*').in('user_id', userScope);
        const ex = (existingRows || []).find(r => r.item_name.toLowerCase() === canonName.toLowerCase());
        if (ex) {
          const prevQty = parseFloat(ex.quantity || 0);
          const newQty = +(mode === 'set' ? addQty : prevQty + addQty).toFixed(1);
          const note = mode === 'set' ? `Manual adjust to ${newQty}${unit}` : `Restocked +${addQty}${unit} (prev left ${prevQty}${unit})`;
          const finalExp = validUpto || ex.valid_upto || '';
          const upd = { category: category || ex.category, previous_qty: prevQty, quantity: newQty, unit: unit || ex.unit, valid_upto: finalExp, last_change_note: note, updated_at: nowIso };
          if (imageUrl) upd.image_url = imageUrl;
          const { data: updated, error } = await sb.from('grocery_items').update(upd).eq('id', ex.id).select();
          if (error) throw error;
          return { message: `${canonName} updated in grocery inventory!`, item: updated?.[0] };
        } else {
          const prevQty = parseFloat(body.previous_qty || 0);
          const newQty = +(addQty).toFixed(1);
          const note = `Added ${newQty}${unit} (prev left ${prevQty}${unit})`;
          const { data: inserted, error } = await sb.from('grocery_items').insert([{
            user_id: activeUserId, item_name: canonName, category, quantity: newQty, previous_qty: prevQty,
            unit, valid_upto: validUpto, last_change_note: note, image_url: imageUrl, updated_at: nowIso
          }]).select();
          if (error) throw error;
          return { message: `${canonName} added to grocery inventory!`, item: inserted?.[0] };
        }
      }
    }

    // 36. Grocery Photo Scanner (/api/grocery/scan)
    if (path === '/api/grocery/scan' && method === 'POST') {
      const rawImg = body.image || '';
      const geminiKey = (
        body.gemini_api_key ||
        (typeof localStorage !== 'undefined' ? localStorage.getItem('fyn_gemini_key') : '') ||
        activeUser?.gemini_api_key ||
        (typeof document !== 'undefined' && document.getElementById('profGeminiKey') ? document.getElementById('profGeminiKey').value : '') ||
        (typeof document !== 'undefined' && document.getElementById('tarGeminiKey') ? document.getElementById('tarGeminiKey').value : '') ||
        ''
      ).trim();
      const scanned = await scanGroceryPhotoClient(rawImg, geminiKey);
      const { data: existingRows } = await sb.from('grocery_items').select('*').in('user_id', userScope);
      const sLow = (scanned.item_name || '').toLowerCase();
      const master = matchMasterGroceryItem(sLow);
      const match = (existingRows || []).find(r => {
        const rLow = r.item_name.toLowerCase();
        return rLow === sLow || (master && rLow === master.item_name.toLowerCase()) || (sLow && (sLow.includes(rLow) || rLow.includes(sLow)));
      });
      scanned.previous_qty_left = match ? parseFloat(match.quantity || 0) : 0;
      scanned.existing_id = match ? match.id : null;
      return { success: true, result: scanned };
    }

    // 37. Manual Adjust Grocery Item (/api/grocery/adjust)
    if (path === '/api/grocery/adjust' && method === 'POST') {
      const gid = body.id;
      const { data: ex } = await sb.from('grocery_items').select('*').eq('id', gid).maybeSingle();
      if (!ex) throw new Error('Grocery item not found');
      const prevQty = parseFloat(ex.quantity || 0);
      let newQty = prevQty;
      if (body.delta !== undefined && body.delta !== null) {
        newQty = +Math.max(0, prevQty + parseFloat(body.delta)).toFixed(1);
      } else if (body.quantity !== undefined && body.quantity !== null) {
        newQty = +Math.max(0, parseFloat(body.quantity)).toFixed(1);
      }
      const validUpto = body.valid_upto !== undefined ? body.valid_upto : (ex.valid_upto || '');
      const note = `Manual adjust: ${prevQty} -> ${newQty}${ex.unit}`;
      const { data: updated, error } = await sb.from('grocery_items').update({
        previous_qty: prevQty, quantity: newQty, valid_upto: validUpto, last_change_note: note, updated_at: new Date().toISOString()
      }).eq('id', gid).select();
      if (error) throw error;
      return { message: 'Grocery quantity updated!', previous_qty: prevQty, quantity: newQty, item: updated?.[0] };
    }

    // 38. Seed Master Weekly Grocery Checklist (/api/grocery/seed-checklist)
    if (path === '/api/grocery/seed-checklist' && method === 'POST') {
      const { data: existingRows } = await sb.from('grocery_items').select('item_name').in('user_id', userScope);
      const existingSet = new Set((existingRows || []).map(r => r.item_name.toLowerCase()));
      const defExp = new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];
      const nowIso = new Date().toISOString();
      const rowsToInsert = window.FYN_MASTER_GROCERY
        .filter(m => !existingSet.has(m.item_name.toLowerCase()))
        .map(m => ({
          user_id: activeUserId, item_name: m.item_name, category: m.category,
          quantity: m.default_qty, previous_qty: 0, unit: m.unit, valid_upto: defExp,
          last_change_note: 'Seeded from Master Weekly Grocery Plan', image_url: '', updated_at: nowIso
        }));
      if (rowsToInsert.length > 0) {
        const { error } = await sb.from('grocery_items').insert(rowsToInsert);
        if (error) throw error;
      }
      return { message: `Added ${rowsToInsert.length} items from your Master Weekly Grocery Checklist!`, added: rowsToInsert.length };
    }

    // 39. Delete Grocery Item (/api/grocery/:id)
    if (path.startsWith('/api/grocery/') && method === 'DELETE') {
      const gid = parseInt(path.split('/').pop(), 10);
      await sb.from('grocery_items').delete().eq('id', gid);
      return { message: 'Grocery item removed.' };
    }

    // 40. Cookbook Recipe Folders & Saved Recipes (/api/recipes/folders, /api/recipes/saved, /api/recipes/import)
    const fKey = `fyn_cookbook_folders_${activeUserId}`;
    const rKey = `fyn_cookbook_recipes_${activeUserId}`;
    const readLocalArr = (k, defVal) => {
      try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return Array.isArray(v) ? v : defVal; } catch (_) { return defVal; }
    };
    const defaultFolders = [
      { id: 101, name: 'High Protein', icon: '💪', color: '#c48b28', auto_keywords: 'paneer,whey,soya,egg,tofu,skyr,chicken,high-protein' },
      { id: 102, name: 'Breakfast', icon: '🍳', color: '#10b981', auto_keywords: 'breakfast,chilla,upma,oats,toast,egg' },
      { id: 103, name: '15-Min Quick', icon: '⚡', color: '#3b82f6', auto_keywords: '15-minute,jar,wrap,salad,whey,platter,toastie' },
      { id: 104, name: 'Post-Workout', icon: '🔥', color: '#a855f7', auto_keywords: 'post-workout,whey,paneer,platter,quinoa' }
    ];

    if (path === '/api/recipes/folders') {
      let folders = readLocalArr(fKey, null);
      if (!folders || folders.length === 0) {
        folders = defaultFolders;
        localStorage.setItem(fKey, JSON.stringify(folders));
      }
      if (method === 'POST') {
        const fid = body.id ? Number(body.id) : null;
        if (fid) {
          folders = folders.map(f => f.id === fid ? { ...f, name: body.name || f.name, icon: body.icon || f.icon, color: body.color || f.color, auto_keywords: body.auto_keywords ?? f.auto_keywords } : f);
          localStorage.setItem(fKey, JSON.stringify(folders));
          return { message: `Updated folder '${body.name}'`, folder: folders.find(f => f.id === fid) };
        }
        const nf = { id: Date.now(), name: body.name || 'Custom Folder', icon: body.icon || '📁', color: body.color || '#c48b28', auto_keywords: body.auto_keywords || '' };
        folders.push(nf);
        localStorage.setItem(fKey, JSON.stringify(folders));
        return { message: `Created folder '${nf.name}'!`, folder: nf };
      }
      const recipes = readLocalArr(rKey, []);
      return { folders, recipes };
    }

    if (path === '/api/recipes/saved' && method === 'POST') {
      let recipes = readLocalArr(rKey, []);
      const rid = body.id ? Number(body.id) : null;
      const folderIds = Array.isArray(body.folder_ids) ? body.folder_ids : (body.folder_id ? [Number(body.folder_id)] : []);
      if (rid) {
        recipes = recipes.map(r => r.id === rid ? { ...r, ...body, folder_ids: folderIds, folder_ids_json: JSON.stringify(folderIds) } : r);
        localStorage.setItem(rKey, JSON.stringify(recipes));
        return { message: `Updated recipe '${body.name || 'Recipe'}'`, recipe: recipes.find(r => r.id === rid) };
      }
      const nr = {
        id: Date.now(),
        folder_id: body.folder_id || (folderIds[0] || null),
        folder_ids: folderIds,
        name: body.name || body.dish_name || 'Custom Recipe',
        meal_type: body.meal_type || 'Lunch',
        calories: Math.round(Number(body.calories || 0)),
        protein: Number(body.protein || 0),
        carbs: Number(body.carbs || 0),
        fat: Number(body.fat || 0),
        fiber: Number(body.fiber || 0),
        servings: Number(body.servings || 1),
        prep_time: body.prep_time || '15 min',
        source_type: body.source_type || 'manual',
        source_url: body.source_url || '',
        image_url: body.image_url || '',
        ingredients: body.ingredients || body.ingredients_breakdown || [],
        steps: body.steps || [],
        micros: body.micros || {},
        notes: body.notes || ''
      };
      recipes.unshift(nr);
      localStorage.setItem(rKey, JSON.stringify(recipes));
      return { message: `Saved '${nr.name}' to Cookbook!`, recipe: nr };
    }

    if (path.startsWith('/api/recipe-folder/') && method === 'DELETE') {
      const fid = Number(path.split('/').pop());
      let folders = readLocalArr(fKey, []).filter(f => Number(f.id) !== fid);
      localStorage.setItem(fKey, JSON.stringify(folders));
      return { message: 'Folder removed.' };
    }

    if (path.startsWith('/api/saved-recipe/') && method === 'DELETE') {
      const rid = Number(path.split('/').pop());
      let recipes = readLocalArr(rKey, []).filter(r => Number(r.id) !== rid);
      localStorage.setItem(rKey, JSON.stringify(recipes));
      return { message: 'Recipe deleted.' };
    }

    if (path === '/api/recipes/import' && method === 'POST') {
      const sourceUrl = (body.source_url || '').trim();
      const rawText = (body.raw_text || '').trim();
      const text = `${sourceUrl}\n${rawText}`.trim();
      const mealType = body.meal_type || 'Lunch';
      const geminiKey = (body.gemini_api_key || (typeof localStorage !== 'undefined' ? localStorage.getItem('fyn_gemini_key') : '') || activeUser?.gemini_api_key || '').trim();
      const synth = await runClientRecipeVoiceAnalysis([], text, mealType, geminiKey);
      const rawLines = text.split(/[\r\n]+|(?<=\.)\s+/).map(s => s.replace(/^[•\-*\d.\s]+/, '').trim()).filter(s => s.length > 10);
      const extractedSteps = rawLines.filter(s => /\b(heat|boil|mix|cook|bake|air[\s-]?fry|saut|chop|blend|whisk|simmer|stir|serve|marinate|grill|roast|toss)\b/i.test(s)).slice(0, 8);
      const steps = extractedSteps.length ? extractedSteps : ['Prep & weigh ingredients.', 'Cook proteins & aromatics with minimal oil or air-fryer.', 'Combine & serve hot.'];
      return { success: true, result: { ...synth, source_url: sourceUrl, steps, servings: 1, prep_time: '15 min' } };
    }

    if (path === '/api/grocery/scan-pantry' && method === 'POST') {
      const rawImg = body.image || '';
      const geminiKey = (body.gemini_api_key || (typeof localStorage !== 'undefined' ? localStorage.getItem('fyn_gemini_key') : '') || activeUser?.gemini_api_key || '').trim();
      const single = await scanGroceryPhotoClient(rawImg, geminiKey);
      const items = single && single.item_name
        ? [{ item_name: single.item_name, category: single.category || 'Pantry & Protein', quantity: parseFloat(single.quantity || 200), unit: single.unit || 'g' }]
        : [];
      return { success: true, detected_items: items, source: single?.source || 'Client Vision Scan' };
    }

    // Fallback for unhandled endpoints
    return { success: true };
  }
};

// ===================================================================
// CLIENT-SIDE VISION & OCR TELEMETRY EXTRACTION ENGINE
// Direct multimodal analysis via Google Gemini API + Tesseract.js OCR
// ===================================================================

// Downscale & compress high-resolution mobile photos for fast OCR (with auto dark-mode inversion for Garmin Connect Dark UI)
function downscaleImageForOCR(base64Str, maxWidth = 1000, quality = 0.85, autoInvertDark = true) {
  return new Promise((resolve) => {
    try {
      if (!base64Str || typeof Image === 'undefined' || !base64Str.startsWith('data:image')) {
        return resolve(base64Str);
      }
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxWidth) {
            width = Math.round((width * maxWidth) / height);
            height = maxWidth;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        if (autoInvertDark) {
          try {
            const imgData = ctx.getImageData(0, 0, width, height);
            const data = imgData.data;
            let lumSum = 0;
            let sampleCount = 0;
            for (let i = 0; i < data.length; i += 32) {
              lumSum += (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
              sampleCount++;
            }
            if (sampleCount > 0 && (lumSum / sampleCount) < 92) {
              // Dark-mode screenshot (e.g. Garmin black background): invert for crisp OCR recognition
              for (let i = 0; i < data.length; i += 4) {
                data[i] = 255 - data[i];
                data[i + 1] = 255 - data[i + 1];
                data[i + 2] = 255 - data[i + 2];
              }
              ctx.putImageData(imgData, 0, 0);
            }
          } catch (_) {}
        }
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => resolve(base64Str);
      img.src = base64Str;
    } catch (e) {
      resolve(base64Str);
    }
  });
}

async function runClientVisionAnalysis(rawImage, category = 'auto', activeUser = null, explicitKey = '') {
  let visionStatus = 'no_key';
  let visionError = '';
  try {
    const geminiKey = (
      explicitKey ||
      (typeof localStorage !== 'undefined' ? localStorage.getItem('fyn_gemini_key') : '') ||
      activeUser?.gemini_api_key ||
      (typeof document !== 'undefined' && document.getElementById('profGeminiKey') ? document.getElementById('profGeminiKey').value : '') ||
      (typeof document !== 'undefined' && document.getElementById('tarGeminiKey') ? document.getElementById('tarGeminiKey').value : '') ||
      ''
    ).trim();

  // Step 1: If Google Gemini API Key is provided, call Gemini Vision directly!
  if (geminiKey && rawImage) {
    try {
      const cleanB64 = rawImage.replace(/^data:[^;]+;base64,/, '');
      const mimeMatch = rawImage.match(/^data:([^;]+);base64/);
      const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';

      const catConstraint = (category && category !== 'auto')
        ? `The user specified category MUST be "${category}". Set "category": "${category}" and extract ${category} metrics accurately.`
        : `Identify the category ('food', 'sleep', 'fitness', or 'weight'). CRITICAL RULE: Any photo of a meal, plate of food, snack, drink, food packaging/nutrition label, or food tracker app screenshot MUST be classified as "food" (NEVER classify food or food packaging as "weight" even if net weight, g, or kg appears on a label). Only classify as "weight" if it is clearly a body weighing scale or body-composition report (BMI, body fat %, muscle mass).`;

      const prompt = `You are an expert clinical nutritionist and FYN Health AI Vision Engine calibrated to HealthifyMe / Indian NIN and USDA food databases.
${catConstraint}

If this image is FOOD:
- Visually inspect EVERY food item, bread slice, curry, vegetable, grain, topping, condiment, beverage, OR nutrition label shown in the photo.
- Name the actual dish accurately (do NOT guess random dishes).
- Break down EVERY visible ingredient into the "items" array with realistic estimated weight in grams ("weight_g"), calories, protein, carbs, fat, fiber, and exact per-gram rates ("cal_per_g", "p_per_g", "c_per_g", "f_per_g", "fib_per_g").
- Ensure the top-level "calories", "protein", "carbs", "fat", "fiber" match the exact sum of "items".

If this image is SLEEP (e.g. Garmin Connect / Apple Health Sleep screenshot):
- Read exact durations above or next to Total Sleep, Deep, Light, REM, and Awake.
- If a stage shows "--" (e.g. "-- Deep"), its duration MUST be 0 (0.0 hours). NEVER guess fake values.
- NEVER use the top phone status bar time (e.g. "00:26") or battery number (e.g. "74") as sleep time or sleep_score. If no Sleep Score is shown, set sleep_score to 0.
- Also populate integer helper fields "total_h", "total_m", "deep_h", "deep_m", "light_h", "light_m", "rem_h", "rem_m".

Respond ONLY with a valid JSON object matching this schema:
{
  "category": "food" | "sleep" | "fitness" | "weight",
  "dish_name": "Exact name of visible meal",
  "meal_type": "Breakfast" | "Lunch" | "Dinner" | "Snack",
  "calories": 0,
  "protein": 0.0,
  "carbs": 0.0,
  "fat": 0.0,
  "fiber": 0.0,
  "quality_score": 8,
  "portion_multiplier": 1,
  "items": [
    {
      "id": "item_1",
      "name": "Specific Visible Ingredient",
      "weight_g": 100,
      "unit": "g",
      "quantity": 1,
      "calories": 150,
      "protein": 10.0,
      "carbs": 15.0,
      "fat": 5.0,
      "fiber": 2.0,
      "cal_per_g": 1.5,
      "p_per_g": 0.10,
      "c_per_g": 0.15,
      "f_per_g": 0.05,
      "fib_per_g": 0.02
    }
  ],
  "total_hours": 0,
  "sleep_score": 0,
  "deep_hours": 0,
  "rem_hours": 0,
  "light_hours": 0,
  "awake_min": 0,
  "resting_hr": 0,
  "activity_type": "",
  "calories_burned": 0,
  "duration_min": 0,
  "avg_hr": 0,
  "max_hr": 0,
  "distance_km": 0,
  "steps": 0,
  "weight_kg": 0,
  "body_fat_pct": 0,
  "muscle_mass_kg": 0,
  "bmi": 0,
  "visceral_fat": 0,
  "notes": "Extracted via Gemini Flash Vision"
}`;

      const visionModels = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'];
      for (const modelName of visionModels) {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${geminiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              parts: [
                { text: prompt },
                { inlineData: { mimeType: mimeType, data: cleanB64 } }
              ]
            }],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: "application/json"
            }
          })
        });

        if (res.ok) {
          const jsonRes = await res.json();
          const candText = jsonRes?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (candText) {
            const cleanText = candText.replace(/```json/g, '').replace(/```/g, '').trim();
            const parsed = JSON.parse(cleanText);
            const detCat = (category && category !== 'auto') ? category : (parsed.category || 'food');
            parsed.category = detCat;
            if (detCat === 'sleep') {
              const toM = (dec, h, m) => {
                if ((h !== undefined && h !== null && h !== '') || (m !== undefined && m !== null && m !== '')) {
                  return (parseInt(h || 0, 10) * 60) + parseInt(m || 0, 10);
                }
                return Math.max(0, Math.round(parseFloat(dec || 0) * 60));
              };
              const dm = toM(parsed.deep_hours, parsed.deep_h, parsed.deep_m);
              const lm = toM(parsed.light_hours, parsed.light_h, parsed.light_m);
              const rm = toM(parsed.rem_hours, parsed.rem_h, parsed.rem_m);
              let tm = toM(parsed.total_hours, parsed.total_h, parsed.total_m);
              const am = parseInt(parsed.awake_min || 0, 10) || 0;
              const ssum = dm + lm + rm;
              let corrected = false;
              if (ssum > 0 && (tm === 0 || Math.abs(tm - ssum) > 2)) {
                tm = ssum;
                corrected = true;
              }
              parsed.total_h = Math.floor(tm / 60);
              parsed.total_m = tm % 60;
              parsed.total_hours = +(tm / 60).toFixed(2);
              parsed.deep_h = Math.floor(dm / 60);
              parsed.deep_m = dm % 60;
              parsed.deep_hours = +(dm / 60).toFixed(2);
              parsed.light_h = Math.floor(lm / 60);
              parsed.light_m = lm % 60;
              parsed.light_hours = +(lm / 60).toFixed(2);
              parsed.rem_h = Math.floor(rm / 60);
              parsed.rem_m = rm % 60;
              parsed.rem_hours = +(rm / 60).toFixed(2);
              const rawSc = parseInt(parsed.sleep_score || 0, 10) || 0;
              if (rawSc <= 0 || corrected) {
                const durPts = Math.min(50, (tm / 480) * 50);
                const deepPts = tm > 0 ? Math.min(20, (dm / Math.max(60, tm * 0.16)) * 20) : 0;
                const remPts = tm > 0 ? Math.min(20, (rm / Math.max(75, tm * 0.22)) * 20) : 0;
                const contPts = Math.max(0, 10 - (am / 5));
                parsed.sleep_score = tm > 0 ? Math.min(100, Math.max(10, Math.round(durPts + deepPts + remPts + contPts))) : 0;
              }
              const fmt = (mins) => (Math.floor(mins / 60) > 0 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins % 60}m`);
              parsed.notes = `Garmin Sleep Telemetry: ${fmt(tm)} total (Deep: ${fmt(dm)}, Light: ${fmt(lm)}, REM: ${fmt(rm)}, Awake: ${am}m)`;
            }
            parsed._source = modelName;
            parsed._vision_status = 'verified';
            return {
              success: true,
              category: detCat,
              detected_category: detCat,
              data: parsed
            };
          }
        } else {
          visionStatus = 'api_error';
          try {
            const errJson = await res.json();
            visionError = `${modelName}: ${errJson?.error?.message || res.status}`;
          } catch (_) {
            visionError = `${modelName}: HTTP ${res.status}`;
          }
        }
      }
    } catch (gErr) {
      visionStatus = 'api_error';
      visionError = gErr?.message || 'Gemini Vision request failed';
      console.warn('[Gemini Cloud Vision API Warning]:', gErr, 'Falling back to client-side OCR & heuristics.');
    }
  }

  // Step 2: Downscale and Run Client-Side OCR with Tesseract.js
  let ocrText = '';
  if (typeof window !== 'undefined' && window.Tesseract && rawImage && rawImage.startsWith('data:image')) {
    try {
      const scaledImg = await downscaleImageForOCR(rawImage, 1000);
      const tRes = await Promise.race([
        window.Tesseract.recognize(scaledImg, 'eng'),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Tesseract timeout')), 12000))
      ]);
      ocrText = (tRes?.data?.text || '').toLowerCase();
      console.log('[FYN OCR Result]:', ocrText);
    } catch (tErr) {
      console.warn('[Client OCR Notice]:', tErr.message);
    }
  }

  // Step 3: Pattern & Telemetry Extraction Engine
  return extractTelemetryFromTextAndContext(ocrText, category, activeUser, { visionStatus, visionError });
  } catch (err) {
    console.error('[Vision Analysis Safe Fallback]:', err);
    return extractTelemetryFromTextAndContext('', category, activeUser, { visionStatus, visionError });
  }
}

function extractTelemetryFromTextAndContext(ocrText = '', requestedCategory = 'auto', activeUser = null, visionMeta = {}) {
  const text = (ocrText || '').toLowerCase();
  let detectedCat = requestedCategory !== 'auto' ? requestedCategory : 'food';

  if (requestedCategory === 'auto' && text) {
    const scoreMatches = (patterns) => patterns.reduce((acc, [rx, pts]) => acc + (rx.test(text) ? pts : 0), 0);

    const foodScore = scoreMatches([
      [/\b(protein|carbs?|carbohydrates?|fats?|fiber|fibre|nutrition(?:al)?|serving|ingredients?)\b/, 3],
      [/\b(breakfast|lunch|dinner|snack|meal|dish|recipe|kitchen|restaurant|menu)\b/, 3],
      [/\b(paneer|roti|chapati|dal|rice|oats|whey|bread|sandwich|chicken|eggs?|omelet|curd|milk|cheese|mushroom|veggies?|salad|banana|peanut|sugar|sodium|cholesterol)\b/, 3],
      [/\b(kcal|per\s*100\s*g|per\s*serv(?:e|ing)|net\s*(?:wt|weight))\b/, 3]
    ]);

    const sleepScore = scoreMatches([
      [/\b(total\s*sleep|deep\s*sleep|light\s*sleep|rem\s*sleep|sleep\s*score|sleep\s*timeline)\b/, 5],
      [/\b(sleep|awake)\b/, 3],
      [/\b(deep|rem|resting\s*hr)\b/, 2]
    ]);

    const fitnessScore = scoreMatches([
      [/\b(avg\s*hr|heart\s*rate|workout|training\s*effect|garmin\s*connect|vo2|cadence|aerobic|anaerobic)\b/, 5],
      [/\b(bpm|steps|pace|distance|running|cycling|swimming|strength\s*training)\b/, 3],
      [/\b(calories\s*burned|active\s*calories|garmin)\b/, 3]
    ]) + (foodScore === 0 && /\bcalories\b/.test(text) ? 2 : 0);

    // Strip "net weight" / "serving weight" before checking scale weight
    const scaleText = text.replace(/\b(?:net|serving|drained|gross)\s+weight\b/g, '');
    let weightScore = 0;
    const scalePatterns = [
      [/\b(body\s*fat|muscle\s*mass|visceral\s*fat|subcutaneous\s*fat|bone\s*mass|metabolic\s*age|body\s*composition|smart\s*scale|weighing\s*scale|skeletal\s*muscle)\b/, 5],
      [/\b(bmi|bmr)\b/, 4],
      [/\bweight\b/, 3]
    ];
    for (const [rx, pts] of scalePatterns) {
      if (rx.test(scaleText)) weightScore += pts;
    }
    // Only treat standalone kg/lbs as weighing scale if food keywords aren't dominating
    // AND it appears as a human body-weight number (35..250 kg) or scale readout
    if (foodScore === 0) {
      if (/\b(?:[3-9]\d|1\d\d|2[0-4]\d)(?:\.\d{1,2})?\s*(?:kg|kilos?|lbs?)\b/.test(scaleText)) {
        weightScore += 3;
      }
    }

    const bestNonFood = [
      { cat: 'sleep', score: sleepScore },
      { cat: 'fitness', score: fitnessScore },
      { cat: 'weight', score: weightScore }
    ].sort((a, b) => b.score - a.score)[0];

    // Require clear evidence (>= 4 pts and beating foodScore) to classify away from 'food'
    if (bestNonFood.score >= 4 && bestNonFood.score > foodScore) {
      detectedCat = bestNonFood.cat;
    } else {
      detectedCat = 'food';
    }
  }

  const result = {
    category: detectedCat,
    detected_category: detectedCat,
    _source: ocrText ? 'client-tesseract-ocr' : 'smart-telemetry-engine'
  };

  if (detectedCat === 'sleep') {
    const parseSleepDurationMins = (valStr) => {
      if (valStr == null) return null;
      const s = String(valStr).trim();
      if (!s) return null;
      if (/^[-—–]{1,4}$/.test(s) || /(?:^|\s)[-—–]{2}(?:\s|$)/.test(s)) return 0;
      if (/\d{1,2}:\d{2}/.test(s) || s.includes('%')) return null;
      const hm = s.match(/(\d+)\s*h(?:ours?|rs?)?\s*(\d+)\s*m(?:in(?:utes?)?)?/i);
      if (hm) return parseInt(hm[1], 10) * 60 + parseInt(hm[2], 10);
      const hOnly = s.match(/(\d+)\s*h(?:ours?|rs?)?(?![a-z])/i);
      const mOnly = s.match(/(\d+)\s*m(?:in(?:utes?)?)?(?![a-z])/i);
      if (hOnly || mOnly) {
        return (hOnly ? parseInt(hOnly[1], 10) * 60 : 0) + (mOnly ? parseInt(mOnly[1], 10) : 0);
      }
      return null;
    };

    const rawLines = String(ocrText || '').split(/\r?\n/);
    const cleanedLines = [];
    rawLines.forEach((raw, idx) => {
      const s = raw.replace(/[•●◉◆]/g, ' ').trim();
      if (!s) return;
      if (idx <= 2 && /^\d{1,2}:\d{2}(?:\s+\d{1,3}%?)?$/.test(s)) return;
      if (/^1d\b.*\b4w\b/i.test(s)) return;
      cleanedLines.push(s);
    });
    if (cleanedLines.length === 0 && text.trim()) {
      cleanedLines.push(text.trim());
    }

    const extractLineTokens = (lineStr) => {
      const toks = [];
      const rx = /(\d+\s*h(?:ours?|rs?)?\s*\d+\s*m(?:in(?:utes?)?)?|\d+\s*h(?:ours?|rs?)?|\d+\s*m(?:in(?:utes?)?)?|(?<![\w\d])[-—–]{2}(?![\w\d]))/gi;
      let match;
      while ((match = rx.exec(lineStr)) !== null) {
        const val = parseSleepDurationMins(match[0]);
        if (val !== null) toks.push(val);
      }
      return toks;
    };

    const stages = { total: null, deep: null, light: null, rem: null, awake: null };
    const stagePatterns = [
      ['total', /\btotal\s*sleep\b/i],
      ['deep', /\bdeep\b/i],
      ['light', /\blight\b/i],
      ['rem', /\brem\b/i],
      ['awake', /\bawake\b/i]
    ];

    const isSingleStageLabel = (s) => {
      const matched = stagePatterns.filter(([, rx]) => rx.test(s)).map(([k]) => k);
      return matched.length === 1 && extractLineTokens(s).length === 0 ? matched[0] : null;
    };

    const consumed = new Set();
    for (let i = 0; i < cleanedLines.length - 1; i++) {
      const k1 = isSingleStageLabel(cleanedLines[i]);
      const k2 = isSingleStageLabel(cleanedLines[i + 1]);
      if (k1 && k2 && ((k1 === 'deep' && k2 === 'light') || (k1 === 'light' && k2 === 'deep') || (k1 === 'rem' && k2 === 'awake') || (k1 === 'awake' && k2 === 'rem'))) {
        const vals = [];
        const valIndices = [];
        for (let j = Math.max(0, i - 2); j < i; j++) {
          if (consumed.has(j) || isSingleStageLabel(cleanedLines[j]) || /\btotal\s*sleep\b/i.test(cleanedLines[j])) continue;
          const tks = extractLineTokens(cleanedLines[j]);
          if (tks.length) {
            vals.push(...tks);
            valIndices.push(j);
          }
        }
        if (vals.length >= 2) {
          stages[k1] = vals[vals.length - 2];
          stages[k2] = vals[vals.length - 1];
          valIndices.slice(-2).forEach(ix => consumed.add(ix));
          consumed.add(i);
          consumed.add(i + 1);
        } else if (vals.length === 1 && (k1 === 'deep' || k2 === 'deep')) {
          stages.light = vals[0];
          valIndices.forEach(ix => consumed.add(ix));
          consumed.add(i);
          consumed.add(i + 1);
        }
        i++;
      }
    }

    cleanedLines.forEach((line, i) => {
      if (consumed.has(i)) return;
      const matched = stagePatterns.filter(([, rx]) => rx.test(line)).map(([k]) => k);
      if (matched.length >= 3) return;
      if (matched.length === 2) {
        let rowToks = extractLineTokens(line);
        if (rowToks.length < 2 && i > 0 && !consumed.has(i - 1)) rowToks = extractLineTokens(cleanedLines[i - 1]);
        if (rowToks.length >= 2) {
          if (stages[matched[0]] === null) stages[matched[0]] = rowToks[0];
          if (stages[matched[1]] === null) stages[matched[1]] = rowToks[1];
        } else if (rowToks.length === 1 && matched.includes('deep') && matched.includes('light') && stages.light === null) {
          stages.light = rowToks[0];
        }
        return;
      }
      if (matched.length === 1) {
        const k = matched[0];
        if (stages[k] !== null) return;
        const inlineToks = extractLineTokens(line);
        if (inlineToks.length) { stages[k] = inlineToks[0]; return; }
        if (i > 0 && !consumed.has(i - 1)) {
          const above = extractLineTokens(cleanedLines[i - 1]);
          if (above.length === 1) { stages[k] = above[0]; consumed.add(i - 1); return; }
        }
        if (i + 1 < cleanedLines.length && !consumed.has(i + 1)) {
          const below = extractLineTokens(cleanedLines[i + 1]);
          const nextHasLabel = stagePatterns.some(([, rx]) => rx.test(cleanedLines[i + 1]));
          if (below.length === 1 && !nextHasLabel) { stages[k] = below[0]; consumed.add(i + 1); }
        }
      }
    });

    const bottomText = cleanedLines.length >= 4 ? cleanedLines.slice(Math.floor(cleanedLines.length / 2)).join(' ') : text;
    let timelineSpan = null;
    const tMatches = [...bottomText.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g)];
    if (tMatches.length >= 2) {
      const m1 = parseInt(tMatches[tMatches.length - 2][1], 10) * 60 + parseInt(tMatches[tMatches.length - 2][2], 10);
      const m2 = parseInt(tMatches[tMatches.length - 1][1], 10) * 60 + parseInt(tMatches[tMatches.length - 1][2], 10);
      const diff = m2 >= m1 ? (m2 - m1) : (1440 - m1 + m2);
      if (diff >= 15 && diff <= 900) timelineSpan = diff;
    }

    const allDurs = [];
    cleanedLines.forEach(l => extractLineTokens(l).forEach(v => { if (v > 0) allDurs.push(v); }));
    if (stages.total === null) {
      if (allDurs.length) stages.total = Math.max(...allDurs);
      else if (timelineSpan !== null) stages.total = Math.max(0, timelineSpan - (stages.awake || 0));
    }

    let totalMins = stages.total;
    let deepMins = stages.deep;
    let lightMins = stages.light;
    let remMins = stages.rem;
    const stageSum = (deepMins || 0) + (lightMins || 0) + (remMins || 0);
    // Whenever all 3 stages (Deep, Light, REM) are known, Total Sleep MUST equal Deep + Light + REM!
    if (deepMins !== null && lightMins !== null && remMins !== null) {
      totalMins = stageSum;
    } else if (totalMins !== null && timelineSpan !== null && totalMins < Math.max(0, timelineSpan - (stages.awake || 0)) * 0.5) {
      totalMins = Math.max(stageSum, Math.max(0, timelineSpan - (stages.awake || 0)));
    } else if (totalMins !== null && stageSum > totalMins) {
      totalMins = stageSum;
    }

    if (totalMins !== null) {
      if (deepMins === null && lightMins !== null && remMins !== null) deepMins = Math.max(0, totalMins - lightMins - remMins);
      else if (lightMins === null && deepMins !== null && remMins !== null) lightMins = Math.max(0, totalMins - deepMins - remMins);
      else if (remMins === null && deepMins !== null && lightMins !== null) remMins = Math.max(0, totalMins - deepMins - lightMins);
    }
    if (totalMins === null && [deepMins, lightMins, remMins].some(v => v !== null)) {
      totalMins = (deepMins || 0) + (lightMins || 0) + (remMins || 0);
    }
    if (totalMins === null) {
      totalMins = 450;
      if (deepMins === null) deepMins = 75;
      if (lightMins === null) lightMins = 270;
      if (remMins === null) remMins = 105;
    } else {
      deepMins = deepMins === null ? 0 : deepMins;
      lightMins = lightMins === null ? Math.max(0, totalMins - deepMins - (remMins || 0)) : lightMins;
      remMins = remMins === null ? Math.max(0, totalMins - deepMins - lightMins) : remMins;
    }
    const awakeMinutes = stages.awake !== null ? stages.awake : 0;

    const bodyText = cleanedLines.length > 3 ? cleanedLines.slice(2).join(' ') : text;
    const scoreM = bodyText.match(/(?:sleep\s*score|overall\s*score|\bscore\b)[:\s]*(\d{2,3})(?!\s*%)/i)
      || bodyText.match(/\b(\d{2,3})\s+(?:sleep\s*score|overall\s*score|\bscore\b|excellent|good|fair|poor)\b/i)
      || bodyText.match(/\b(\d{2,3})\s*\/\s*100\b/);
    let sleepScore;
    if (scoreM && parseInt(scoreM[1], 10) >= 1 && parseInt(scoreM[1], 10) <= 100) {
      sleepScore = parseInt(scoreM[1], 10);
    } else {
      const durPts = Math.min(50, (totalMins / 480) * 50);
      const deepPts = totalMins > 0 ? Math.min(20, (deepMins / Math.max(60, totalMins * 0.16)) * 20) : 0;
      const remPts = totalMins > 0 ? Math.min(20, (remMins / Math.max(75, totalMins * 0.22)) * 20) : 0;
      const contPts = Math.max(0, 10 - (awakeMinutes / 5));
      sleepScore = totalMins > 0 ? Math.min(100, Math.max(10, Math.round(durPts + deepPts + remPts + contPts))) : 0;
    }

    const totalHours = +(totalMins / 60).toFixed(2);
    const deepHours = +(deepMins / 60).toFixed(2);
    const lightHours = +(lightMins / 60).toFixed(2);
    const remHours = +(remMins / 60).toFixed(2);

    const formatHM = (mins) => {
      const h = Math.floor(mins / 60);
      const min = mins % 60;
      return h > 0 ? `${h}h ${min}m` : `${min}m`;
    };

    result.data = {
      category: 'sleep',
      total_hours: totalHours,
      total_hours_display: formatHM(totalMins),
      total_h: Math.floor(totalMins / 60),
      total_m: totalMins % 60,
      deep_hours: deepHours,
      deep_hours_display: formatHM(deepMins),
      deep_h: Math.floor(deepMins / 60),
      deep_m: deepMins % 60,
      light_hours: lightHours,
      light_hours_display: formatHM(lightMins),
      light_h: Math.floor(lightMins / 60),
      light_m: lightMins % 60,
      rem_hours: remHours,
      rem_hours_display: formatHM(remMins),
      rem_h: Math.floor(remMins / 60),
      rem_m: remMins % 60,
      awake_min: awakeMinutes,
      sleep_score: sleepScore,
      resting_hr: 52,
      notes: `Garmin Sleep Telemetry: ${formatHM(totalMins)} total (Deep: ${formatHM(deepMins)}, Light: ${formatHM(lightMins)}, REM: ${formatHM(remMins)}, Awake: ${awakeMinutes}m)`
    };
  } else if (detectedCat === 'fitness') {
    // Garmin / Workout Fitness Parser
    let cal = 480, dur = 45, hr = 142, steps = 6800, dist = 0.0, actType = 'Workout / Training';

    const calMatch = text.match(/(\d{2,4})\s*(?:cals?|calories?|kcal)/);
    if (calMatch) cal = parseInt(calMatch[1], 10);

    const hrMatch = text.match(/(\d{2,3})\s*(?:bpm|avg\s*hr|heart\s*rate)/);
    if (hrMatch) hr = parseInt(hrMatch[1], 10);

    const durMatch = text.match(/(\d+)\s*(?:min|mins|minutes)/);
    if (durMatch) dur = parseInt(durMatch[1], 10);

    const stepsMatch = text.match(/([\d,]{4,6})\s*steps?/);
    if (stepsMatch) steps = parseInt(stepsMatch[1].replace(/,/g, ''), 10);

    const distMatch = text.match(/(\d+\.?\d*)\s*(?:km|kilometers?)/);
    if (distMatch) dist = parseFloat(distMatch[1]);

    if (text.includes('run')) actType = 'Outdoor Run';
    else if (text.includes('walk')) actType = 'Brisk Walk';
    else if (text.includes('cycl') || text.includes('bike')) actType = 'Cycling';
    else if (text.includes('strength') || text.includes('lift') || text.includes('gym')) actType = 'Strength Training';

    result.data = {
      category: 'fitness',
      activity_type: actType,
      calories_burned: cal,
      duration_min: dur,
      avg_hr: hr,
      max_hr: hr + 30,
      distance_km: dist,
      steps: steps,
      notes: `Fitness OCR: ${actType} - ${cal} kcal, ${dur} min, ${hr} bpm, ${steps} steps`
    };
  } else if (detectedCat === 'weight') {
    // Weighing Scale Parser
    let userWeight = parseFloat(activeUser?.weight_kg || 124.0);
    let userHeight = parseFloat(activeUser?.height_cm || 187.0);
    let calcBmi = (userWeight > 0 && userHeight > 0) ? +(userWeight / Math.pow(userHeight / 100, 2)).toFixed(1) : 35.5;
    let weight = userWeight, fat = 28.5, muscle = +(userWeight * 0.65).toFixed(1), bmi = calcBmi, visceral = 6;

    const wtMatch = text.match(/(\d{2,3}\.?\d*)\s*(?:kg|kilos?)/);
    if (wtMatch) weight = parseFloat(wtMatch[1]);

    const fatMatch = text.match(/(\d{1,2}\.?\d*)\s*(?:%|percent|\bbody\s*fat\b)/);
    if (fatMatch) fat = parseFloat(fatMatch[1]);

    const bmiMatch = text.match(/(\d{1,2}\.?\d*)\s*(?:bmi)/);
    if (bmiMatch) bmi = parseFloat(bmiMatch[1]);

    result.data = {
      category: 'weight',
      weight_kg: weight,
      body_fat_pct: fat,
      muscle_mass_kg: muscle,
      bmi: bmi,
      visceral_fat: visceral,
      notes: `Scale OCR: ${weight} kg (Body Fat: ${fat}%, BMI: ${bmi})`
    };
  } else {
    // Food / Meal Plate Parser with HealthifyMe-style interactive item breakdown
    let dishName = 'Unidentified Meal Photo';
    let mealType = 'Lunch';
    let items = [];
    let needsDescription = true;

    if (text.includes('mushroom') || text.includes('sandwich') || text.includes('bread')) {
      needsDescription = false;
      dishName = text.includes('mushroom') ? 'Grilled Mushroom & Paneer Protein Sandwich' : 'High-Protein Sandwich Meal';
      items = [
        { id: "item_1", name: "Protein Bread (2 Slices)", weight_g: 80, unit: "g", quantity: 2, calories: 190, protein: 16.0, carbs: 18.0, fat: 4.0, fiber: 6.0, cal_per_g: 2.375, p_per_g: 0.20, c_per_g: 0.225, f_per_g: 0.05, fib_per_g: 0.075 },
        { id: "item_2", name: "Paneer & Sautéed Mushrooms", weight_g: 140, unit: "g", quantity: 1, calories: 220, protein: 16.0, carbs: 6.0, fat: 14.0, fiber: 2.0, cal_per_g: 1.57, p_per_g: 0.114, c_per_g: 0.043, f_per_g: 0.10, fib_per_g: 0.014 }
      ];
    } else if (text.includes('paneer')) {
      needsDescription = false;
      dishName = 'Paneer Bhurji & Multigrain Roti';
      items = [
        { id: "item_1", name: "Paneer Bhurji", weight_g: 150, unit: "g", quantity: 1, calories: 260, protein: 18.0, carbs: 6.0, fat: 19.0, fiber: 1.5, cal_per_g: 1.73, p_per_g: 0.12, c_per_g: 0.04, f_per_g: 0.127, fib_per_g: 0.01 },
        { id: "item_2", name: "Multigrain Roti", weight_g: 70, unit: "piece", quantity: 1, calories: 195, protein: 6.5, carbs: 38.0, fat: 1.2, fiber: 5.0, cal_per_g: 2.78, p_per_g: 0.093, c_per_g: 0.54, f_per_g: 0.017, fib_per_g: 0.071 }
      ];
    } else if (text.includes('egg') || text.includes('omelet')) {
      needsDescription = false;
      dishName = 'Whole Eggs, Sourdough & Avocado';
      mealType = 'Breakfast';
      items = [
        { id: "item_1", name: "Whole Eggs (Boiled/Fried)", weight_g: 150, unit: "piece", quantity: 3, calories: 215, protein: 18.6, carbs: 1.2, fat: 15.0, fiber: 0.0, cal_per_g: 1.43, p_per_g: 0.124, c_per_g: 0.008, f_per_g: 0.10, fib_per_g: 0.0 },
        { id: "item_2", name: "Toasted Bread / Sweet Potato", weight_g: 80, unit: "g", quantity: 1, calories: 180, protein: 4.0, carbs: 36.0, fat: 1.0, fiber: 3.5, cal_per_g: 2.25, p_per_g: 0.05, c_per_g: 0.45, f_per_g: 0.012, fib_per_g: 0.044 }
      ];
    } else if (text.includes('oats') || text.includes('whey')) {
      needsDescription = false;
      dishName = 'High-Protein Oats & Whey Bowl';
      mealType = 'Breakfast';
      items = [
        { id: "item_1", name: "Rolled Oats", weight_g: 60, unit: "g", quantity: 1, calories: 225, protein: 7.5, carbs: 40.5, fat: 4.5, fiber: 6.0, cal_per_g: 3.75, p_per_g: 0.125, c_per_g: 0.675, f_per_g: 0.075, fib_per_g: 0.10 },
        { id: "item_2", name: "Whey Protein Isolate", weight_g: 32, unit: "g", quantity: 1, calories: 120, protein: 24.0, carbs: 2.0, fat: 1.5, fiber: 0.0, cal_per_g: 3.75, p_per_g: 0.75, c_per_g: 0.0625, f_per_g: 0.047, fib_per_g: 0.0 }
      ];
    } else if (text.includes('chicken')) {
      needsDescription = false;
      dishName = 'Grilled Chicken & Rice Bowl';
      items = [
        { id: "item_1", name: "Grilled Chicken Breast", weight_g: 180, unit: "g", quantity: 1, calories: 295, protein: 55.0, carbs: 0.0, fat: 6.5, fiber: 0.0, cal_per_g: 1.64, p_per_g: 0.305, c_per_g: 0.0, f_per_g: 0.036, fib_per_g: 0.0 },
        { id: "item_2", name: "Steamed Basmati Rice", weight_g: 150, unit: "g", quantity: 1, calories: 195, protein: 4.0, carbs: 42.0, fat: 0.5, fiber: 0.6, cal_per_g: 1.30, p_per_g: 0.027, c_per_g: 0.28, f_per_g: 0.003, fib_per_g: 0.004 }
      ];
    } else {
      // Check if an explicit nutrition label (kcal/protein/carbs/fat) was scanned
      const lblCal = text.match(/(?:energy|calories?)[:\s]*(\d{2,4})\s*(?:kcal|cal)?/i);
      const lblPro = text.match(/protein[:\s]*(\d{1,3}(?:\.\d+)?)\s*g?/i);
      const lblCarb = text.match(/carb(?:ohydrate)?s?[:\s]*(\d{1,3}(?:\.\d+)?)\s*g?/i);
      const lblFat = text.match(/(?:total\s*)?fat[:\s]*(\d{1,3}(?:\.\d+)?)\s*g?/i);
      if (lblCal || lblPro) {
        needsDescription = false;
        const cVal = lblCal ? parseInt(lblCal[1], 10) : 250;
        const pVal = lblPro ? parseFloat(lblPro[1]) : 12.0;
        const cbVal = lblCarb ? parseFloat(lblCarb[1]) : 28.0;
        const fVal = lblFat ? parseFloat(lblFat[1]) : 8.0;
        dishName = 'Scanned Food / Nutrition Label';
        items = [
          { id: "item_1", name: "Packaged Food / Nutrition Label Serving", weight_g: 100, unit: "g", quantity: 1, calories: cVal, protein: pVal, carbs: cbVal, fat: fVal, fiber: 3.0, cal_per_g: +(cVal / 100).toFixed(3), p_per_g: +(pVal / 100).toFixed(3), c_per_g: +(cbVal / 100).toFixed(3), f_per_g: +(fVal / 100).toFixed(3), fib_per_g: 0.03 }
        ];
      }
    }

    const totCal = items.reduce((sum, it) => sum + (it.calories || 0), 0);
    const totP = +(items.reduce((sum, it) => sum + (it.protein || 0), 0)).toFixed(1);
    const totC = +(items.reduce((sum, it) => sum + (it.carbs || 0), 0)).toFixed(1);
    const totF = +(items.reduce((sum, it) => sum + (it.fat || 0), 0)).toFixed(1);
    const totFib = +(items.reduce((sum, it) => sum + (it.fiber || 0), 0)).toFixed(1);

    result.data = {
      category: 'food',
      dish_name: dishName,
      meal_type: mealType,
      calories: totCal,
      protein: totP,
      carbs: totC,
      fat: totF,
      fiber: totFib,
      quality_score: needsDescription ? 5 : 8,
      portion_multiplier: 1,
      items: items,
      _source: result._source,
      _vision_status: visionMeta.visionStatus || 'no_key',
      _vision_error: visionMeta.visionError || '',
      _needs_description: needsDescription,
      notes: needsDescription
        ? 'Cloud Vision API key not connected for unlabeled plate photo. Describe the dish or connect a Gemini API key to auto-detect items.'
        : `Itemized food breakdown with weight and macro tracking: ${items.map(it => `${it.name} (${it.calories} Cal)`).join(', ')}. Total: ${totCal} Cal.`
    };
  }

  return {
    success: true,
    category: result.category,
    detected_category: result.category,
    data: result.data
  };
}

// ===================================================================
// HEALTHIFYME-CALIBRATED INDIAN FOOD MACRO ESTIMATOR (CLIENT-SIDE)
// ===================================================================
function estimateFoodMacrosClient(query) {
  const q = (query || '').toLowerCase().trim();
  if (!q) {
    return {
      dish_name: 'Custom Meal',
      meal_type: 'Lunch',
      calories: 350,
      protein: 15,
      carbs: 45,
      fat: 10,
      fiber: 4,
      source: 'Default'
    };
  }

  // 0. Check User's Go-To Recipes PDF Catalog first
  for (const r of (window.FYN_GO_TO_RECIPES || [])) {
    if (r.name.toLowerCase() === q || r.name.toLowerCase().includes(q) || (r.alias || []).some(a => q.includes(a))) {
      return {
        dish_name: r.name,
        meal_type: r.type,
        calories: r.cal,
        protein: r.p,
        carbs: r.c,
        fat: r.f,
        fiber: r.fib,
        ingredients: r.ingredients,
        notes: r.notes,
        source: 'Your Go-To Recipes PDF'
      };
    }
  }

  const db = [
    { name: 'Salted Peanuts (30g)', match: ['salted peanut', 'namkeen peanut', 'peanut salted', 'salted peanuts'], cal: 170, p: 8.0, c: 5.0, f: 14.0, fib: 2.5, type: 'Snack', notes: 'HealthifyMe: 30g salted peanuts' },
    { name: 'Salted Peanuts (100g)', match: ['100g peanut', '100g salted peanut', 'peanuts 100g', 'salted peanuts 100g'], cal: 567, p: 26.0, c: 16.0, f: 49.0, fib: 8.5, type: 'Snack', notes: 'HealthifyMe: 100g salted peanuts' },
    { name: 'Roasted Peanuts (30g)', match: ['roasted peanut', 'bhuna peanut', 'mungfali', 'singdana'], cal: 166, p: 7.8, c: 4.8, f: 14.0, fib: 2.6, type: 'Snack', notes: 'HealthifyMe: 30g dry roasted peanuts' },
    { name: 'Roti / Phulka (1 piece)', match: ['roti', 'phulka', 'chapati', 'fulka', 'chapatti'], cal: 85, p: 3.0, c: 18.0, f: 0.4, fib: 2.2, type: 'Lunch', notes: 'HealthifyMe: 1 wheat roti (30g dough, no ghee)' },
    { name: 'Ghee Roti (1 piece)', match: ['ghee roti', 'butter roti'], cal: 110, p: 3.0, c: 18.0, f: 3.0, fib: 2.2, type: 'Lunch', notes: 'HealthifyMe: 1 wheat roti with 1/2 tsp ghee' },
    { name: 'Paneer Raw (100g)', match: ['paneer', 'cottage cheese', 'raw paneer', 'panner', 'paner'], cal: 265, p: 18.3, c: 3.0, f: 20.8, fib: 0.0, type: 'Dinner', notes: 'HealthifyMe: 100g full-fat fresh paneer' },
    { name: 'Low Fat Paneer (100g)', match: ['low fat paneer', 'skimmed paneer'], cal: 180, p: 25.0, c: 3.5, f: 7.0, fib: 0.0, type: 'Dinner', notes: 'HealthifyMe: 100g low-fat paneer' },
    { name: 'Boiled Egg (1 whole)', match: ['boiled egg', 'whole egg', '1 egg', 'anda', 'egg'], cal: 74, p: 6.3, c: 0.4, f: 5.0, fib: 0.0, type: 'Breakfast', notes: 'HealthifyMe: 1 large whole egg (50g)' },
    { name: 'Egg White (1 large)', match: ['egg white', 'egg whites', 'white egg'], cal: 17, p: 3.6, c: 0.2, f: 0.1, fib: 0.0, type: 'Breakfast', notes: 'HealthifyMe: 1 egg white (33g)' },
    { name: 'Egg Bhurji (2 eggs)', match: ['egg bhurji', 'anda bhurji', 'scrambled egg'], cal: 190, p: 13.0, c: 4.0, f: 13.0, fib: 1.0, type: 'Breakfast', notes: 'HealthifyMe: 2-egg Indian bhurji' },
    { name: 'Chicken Breast (100g)', match: ['chicken breast', 'boiled chicken', 'grilled chicken', 'chicken 100g'], cal: 165, p: 31.0, c: 0.0, f: 3.6, fib: 0.0, type: 'Lunch', notes: 'HealthifyMe: 100g skinless chicken breast' },
    { name: 'Chicken Curry (150g)', match: ['chicken curry', 'murgh curry', 'chicken'], cal: 240, p: 22.0, c: 5.0, f: 14.0, fib: 1.5, type: 'Dinner', notes: 'HealthifyMe: 1 bowl home-cooked chicken curry' },
    { name: 'Mutton Curry (150g)', match: ['mutton curry', 'mutton', 'gosht'], cal: 320, p: 24.0, c: 4.0, f: 22.0, fib: 1.0, type: 'Dinner', notes: 'HealthifyMe: 1 bowl mutton curry' },
    { name: 'Dal Tadka / Yellow Dal (150g)', match: ['dal tadka', 'yellow dal', 'arhar dal', 'toor dal', 'moong dal', 'dal fry', 'dal'], cal: 150, p: 8.0, c: 22.0, f: 4.0, fib: 5.0, type: 'Lunch', notes: 'HealthifyMe: 1 katori dal' },
    { name: 'Dal Makhani (150g)', match: ['dal makhani', 'makhani dal', 'urad dal'], cal: 260, p: 9.0, c: 26.0, f: 14.0, fib: 6.0, type: 'Dinner', notes: 'HealthifyMe: 1 katori dal makhani with butter' },
    { name: 'Chana Masala (150g)', match: ['chana masala', 'chickpeas', 'chana', 'safed chana', 'chole'], cal: 240, p: 11.0, c: 35.0, f: 6.0, fib: 8.0, type: 'Lunch', notes: 'HealthifyMe: 1 bowl chana masala' },
    { name: 'Rajma Masala (150g)', match: ['rajma', 'kidney beans', 'rajma chawal'], cal: 220, p: 12.0, c: 32.0, f: 5.0, fib: 9.0, type: 'Lunch', notes: 'HealthifyMe: 1 bowl rajma curry' },
    { name: 'White Rice Cooked (150g)', match: ['white rice', 'rice', 'boiled rice', 'steamed rice', 'chawal'], cal: 195, p: 4.0, c: 42.0, f: 0.5, fib: 0.6, type: 'Lunch', notes: 'HealthifyMe: 1 medium katori cooked white rice' },
    { name: 'Brown Rice Cooked (150g)', match: ['brown rice'], cal: 165, p: 3.5, c: 34.0, f: 1.2, fib: 2.5, type: 'Lunch', notes: 'HealthifyMe: 1 medium katori cooked brown rice' },
    { name: 'Curd / Dahi (100g)', match: ['curd', 'dahi', 'yogurt', 'plain curd'], cal: 60, p: 3.5, c: 4.5, f: 3.0, fib: 0.0, type: 'Snack', notes: 'HealthifyMe: 100g home-set curd' },
    { name: 'Greek Yogurt (100g)', match: ['greek yogurt', 'epigamia'], cal: 97, p: 10.0, c: 4.0, f: 4.5, fib: 0.0, type: 'Snack', notes: 'HealthifyMe: 100g Greek yogurt' },
    { name: 'Avvatar Original Whey Protein (1 Scoop / 35g)', match: ['avvatar original whey', 'avvatar whey', 'avvatar', '1 scoop whey', 'whey protein', 'protein shake', 'whey', 'isolate whey'], cal: 143, p: 28.0, c: 3.0, f: 2.1, fib: 0.0, type: 'Snack', notes: 'Parag Milk Foods Label (35g): 142.9 kcal | P 28g | C 3g | F 2.1g | Na 75mg | Ca 170mg | Chol 5.6mg' },
    { name: 'Avvatar Original Whey Protein (1.5 Scoops / 52.5g)', match: ['1.5 scoop whey', '1.5 scoops whey', '1.5 scoop avvatar', '1.5 scoops avvatar'], cal: 214, p: 42.0, c: 4.5, f: 3.2, fib: 0.0, type: 'Snack', notes: 'Parag Milk Foods Label (52.5g): 214.4 kcal | P 42g | C 4.5g | F 3.2g | Na 113mg | Ca 255mg' },
    { name: 'Avvatar Original Whey Protein (2 Scoops / 70g)', match: ['2 scoop whey', '2 scoops whey', '2 scoop avvatar', '2 scoops avvatar'], cal: 286, p: 56.0, c: 6.0, f: 4.2, fib: 0.0, type: 'Snack', notes: 'Parag Milk Foods Label (70g): 285.8 kcal | P 56g | C 6g | F 4.2g | Na 150mg | Ca 340mg' },
    { name: 'Poha (1 plate / 150g)', match: ['poha', 'flattened rice'], cal: 250, p: 4.5, c: 45.0, f: 6.0, fib: 2.5, type: 'Breakfast', notes: 'HealthifyMe: 1 plate kanda poha with peanuts' },
    { name: 'Upma (1 plate / 150g)', match: ['upma', 'rava upma'], cal: 220, p: 5.0, c: 38.0, f: 6.0, fib: 2.8, type: 'Breakfast', notes: 'HealthifyMe: 1 plate suji upma' },
    { name: 'Besan Chilla (1 piece)', match: ['besan chilla', 'chilla', 'gram flour pancake'], cal: 135, p: 6.5, c: 16.0, f: 5.0, fib: 3.0, type: 'Breakfast', notes: 'HealthifyMe: 1 besan chilla with veggies' },
    { name: 'Moong Dal Khichdi (200g)', match: ['khichdi', 'dal khichdi', 'moong khichdi'], cal: 210, p: 7.0, c: 35.0, f: 4.0, fib: 3.5, type: 'Dinner', notes: 'HealthifyMe: 1 bowl comforting moong dal khichdi' },
    { name: 'Oats with Water (40g dry)', match: ['oats', 'oatmeal', 'plain oats'], cal: 150, p: 5.0, c: 27.0, f: 3.0, fib: 4.0, type: 'Breakfast', notes: 'HealthifyMe: 40g rolled oats in water' },
    { name: 'Almonds (10 pieces)', match: ['almonds', 'badam'], cal: 70, p: 2.5, c: 2.5, f: 6.0, fib: 1.5, type: 'Snack', notes: 'HealthifyMe: 10 raw almonds' },
    { name: 'Walnuts (4 halves / 12g)', match: ['walnuts', 'akhrot'], cal: 80, p: 1.8, c: 1.5, f: 8.0, fib: 0.8, type: 'Snack', notes: 'HealthifyMe: 4 walnut halves' },
    { name: 'Apple (1 medium / 150g)', match: ['apple', 'seb'], cal: 78, p: 0.4, c: 20.0, f: 0.2, fib: 3.5, type: 'Snack', notes: 'HealthifyMe: 1 medium crisp apple' },
    { name: 'Banana (1 medium / 100g)', match: ['banana', 'kela'], cal: 89, p: 1.1, c: 23.0, f: 0.3, fib: 2.6, type: 'Snack', notes: 'HealthifyMe: 1 medium banana' },
    { name: 'Sweet Potato Boiled (100g)', match: ['sweet potato', 'shakarkandi'], cal: 86, p: 1.6, c: 20.0, f: 0.1, fib: 3.0, type: 'Breakfast', notes: 'HealthifyMe: 100g boiled sweet potato' },
    { name: 'Soya Chunks (50g raw)', match: ['soya chunks', 'soy chunks', 'nutrela'], cal: 170, p: 26.0, c: 16.0, f: 0.5, fib: 6.5, type: 'Lunch', notes: 'HealthifyMe: 50g raw soya chunks' },
    { name: 'Idli (2 pieces with sambar)', match: ['idli', 'idlis'], cal: 160, p: 5.0, c: 32.0, f: 1.5, fib: 2.5, type: 'Breakfast', notes: 'HealthifyMe: 2 steamed rice idlis with sambar' },
    { name: 'Plain Dosa (1 piece)', match: ['plain dosa', 'dosa'], cal: 135, p: 3.0, c: 22.0, f: 4.0, fib: 1.2, type: 'Breakfast', notes: 'HealthifyMe: 1 crisp plain dosa' },
    { name: 'Masala Dosa (1 piece)', match: ['masala dosa'], cal: 250, p: 5.0, c: 38.0, f: 9.0, fib: 3.0, type: 'Breakfast', notes: 'HealthifyMe: 1 masala dosa with potato filling' }
  ];

  let multiplier = 1.0;
  const numMatch = q.match(/^(\d+(?:\.\d+)?)\s*(?:g|gm|grams|pcs?|pieces?|roti|eggs?)?/);
  if (numMatch) {
    const val = parseFloat(numMatch[1]);
    if (q.includes('100g') || (val === 100 && (q.includes('peanuts') || q.includes('paneer') || q.includes('chicken')))) {
      multiplier = 1.0;
    } else if (val > 0 && val <= 10) {
      multiplier = val;
    }
  }

  for (const item of db) {
    for (const kw of item.match) {
      if (q.includes(kw)) {
        return {
          dish_name: multiplier > 1 ? `${multiplier}x ${item.name}` : item.name,
          meal_type: item.type,
          calories: Math.round(item.cal * multiplier),
          protein: Math.round(item.p * multiplier * 10) / 10,
          carbs: Math.round(item.c * multiplier * 10) / 10,
          fat: Math.round(item.f * multiplier * 10) / 10,
          fiber: Math.round(item.fib * multiplier * 10) / 10,
          notes: item.notes,
          source: 'HealthifyMe Indian Nutrition Standards'
        };
      }
    }
  }

  return {
    dish_name: query.trim(),
    meal_type: 'Lunch',
    calories: Math.round(320 * multiplier),
    protein: Math.round(12 * multiplier * 10) / 10,
    carbs: Math.round(42 * multiplier * 10) / 10,
    fat: Math.round(10 * multiplier * 10) / 10,
    fiber: 4.0,
    notes: 'Estimated via HealthifyMe balanced Indian portion heuristic',
    source: 'HealthifyMe Indian Nutrition Standards'
  };
}

// ===================================================================
// CLIENT-SIDE RECIPE VOICE & PACKAGING NUTRITION ANALYZER
// ===================================================================
async function runClientRecipeVoiceAnalysis(images = [], voiceText = '', defaultMealType = 'Lunch', geminiKey = '') {
  const voiceClean = (voiceText || '').trim();

  // 1. Try Gemini Multimodal Flash API if user provided an API key
  if (geminiKey && (images.length > 0 || voiceClean)) {
    try {
      const parts = [];
      const prompt = `You are an expert clinical dietitian, culinary food scientist, and sports nutritionist.
The user has uploaded photos of ingredient packaging and nutrition facts labels, and provided a voice explanation of how they cooked and prepared their dish.

User's Voice Recipe Narration:
"${voiceClean || 'Ingredients used as shown in packaging labels.'}"

Task:
1. Extract nutrition from each ingredient packaging/label (calories, protein, carbs, fat, fiber, sodium, potassium, calcium, iron, magnesium, etc. per serving or 100g).
2. Follow the voice cooking explanation for quantities used (grams, scoops, pieces, spoons), cooking methods (boiled, sautéed in oil/ghee, baked, blended), and additions.
3. Determine the creative, culinary name of the prepared dish.
4. Calculate the total cumulative Calories, Protein (g), Carbs (g), Fat (g), and Fiber (g).
5. Provide a realistic complete micronutrient breakdown for the whole recipe.
6. Provide an ingredient breakdown list with quantities and macro contributions.
7. Provide a clinical dietitian summary and health score (1 to 10).

Respond ONLY with a valid JSON object matching this schema (no markdown, no backticks):
{
  "dish_name": string,
  "meal_type": "Breakfast" | "Lunch" | "Dinner" | "Snack",
  "serving_size": string,
  "calories": int,
  "protein": float,
  "carbs": float,
  "fat": float,
  "fiber": float,
  "micros": {
    "sodium_mg": float,
    "potassium_mg": float,
    "calcium_mg": float,
    "iron_mg": float,
    "magnesium_mg": float,
    "zinc_mg": float,
    "vitamin_b12_mcg": float,
    "vitamin_d_iu": float,
    "saturated_fat_g": float,
    "unsaturated_fat_g": float
  },
  "ingredients_breakdown": [
    {"ingredient": string, "quantity": string, "calories": int, "protein": float, "carbs": float, "fat": float, "source": string}
  ],
  "cooking_method_notes": string,
  "clinical_dietitian_summary": string,
  "health_score": int
}`;

      parts.push({ text: prompt });

      for (const img of images) {
        let b64Str = typeof img === 'string' ? img : (img.data || '');
        let mimeType = 'image/jpeg';
        if (b64Str.startsWith('data:')) {
          const m = b64Str.match(/^data:([^;]+);base64,/);
          if (m) mimeType = m[1];
          b64Str = b64Str.replace(/^data:[^;]+;base64,/, '');
        } else if (img.mimeType) {
          mimeType = img.mimeType;
        }

        if (b64Str) {
          parts.push({
            inlineData: {
              mimeType: mimeType,
              data: b64Str
            }
          });
        }
      }

      const recipeModels = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'];
      for (const modelName of recipeModels) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${geminiKey}`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { temperature: 0.15, responseMimeType: 'application/json' }
          })
        });

        if (resp.ok) {
          const resJson = await resp.json();
          const rawText = resJson.candidates?.[0]?.content?.parts?.[0]?.text || '';
          const cleanText = rawText.replace(/^```json\s*|\s*```$/g, '').trim();
          const data = JSON.parse(cleanText);
          data._source = `gemini-recipe-ai (${modelName})`;
          return data;
        }
      }
    } catch (e) {
      console.warn('[Gemini Recipe AI Direct Client Warning]:', e);
    }
  }

  // 2. Client-side rule & culinary fallback (Clause-isolated, negation-safe USDA & HealthifyMe engine)
  const wordNumMap = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', half: '0.5' };
  let sanitized = voiceClean
    .replace(/\b(?:note\s*:|do\s+not\b|don'?t\b)[^\n]*/gi, ' ')
    .replace(/\b(?:no|without|avoid|exclude|zero|skip)\s+(?:added\s+)?(?:milk|sugar|dairy|sweeteners?|toppings?|oil|ghee|butter|rice|bread|paneer|tofu|cheese|egg\s*whites?|whole\s*eggs?|eggs?|nuts?|honey|cream)\b/gi, ' ');
  let vtNorm = sanitized.toLowerCase();
  vtNorm = vtNorm.replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half)\b/g, m => wordNumMap[m] || m);
  vtNorm = vtNorm
    .replace(/(\d+(?:\.\d+)?)\s*(?:grms?|grams?|gms?|gm|g)\b\.?/gi, '$1 g ')
    .replace(/(\d+(?:\.\d+)?)\s*(?:ml)\b\.?/gi, '$1 ml ')
    .replace(/\((?![^)]*\d+\s*(?:g|ml|scoop|slice|piece)\b)[^)]*\)/gi, ' ');

  const rawClauses = vtNorm.split(/[\n;•—]+|(?:\s+-\s+)|(?:^\s*-\s*)/m).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  let totCal = 0, totP = 0, totC = 0, totF = 0, totFib = 0;
  let sumNa = 0, sumK = 0, sumCa = 0, sumPhos = 0, sumFe = 0, sumMg = 0, sumZn = 0, sumB12 = 0, sumVitD = 0, sumSat = 0, sumUnsat = 0, sumOmega3 = 0;
  let hasExplicitMicros = false;
  const ingredients = [];

  // Specific multi-word & non-overlapping rules ordered highest specificity first
  const rules = [
    { kw: ['egg white', 'egg whites'], name: 'Egg Whites', cal: 17, p: 3.6, c: 0.2, f: 0.1, fib: 0.0, unit: '1 egg white', baseNum: 1, mode: 'count' },
    { kw: ['whole egg', 'whole eggs', 'eggs', 'egg', 'anda'], name: 'Whole Eggs', cal: 74, p: 6.3, c: 0.4, f: 5.0, fib: 0.0, unit: '1 large egg', baseNum: 1, mode: 'count' },
    { kw: ['soya chunks', 'soya chunk', 'soy chunks', 'soy chunk', 'nutrela', 'soya'], name: 'Soya Chunks (Boiled)', cal: 115, p: 17.5, c: 11.0, f: 0.2, fib: 4.3, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['silken tofu', 'tofu'], name: 'Tofu', cal: 95, p: 10.0, c: 2.0, f: 5.0, fib: 0.8, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['high-protein bread', 'high protein bread', 'protein bread'], name: 'High-Protein Bread', cal: 110, p: 10.0, c: 12.0, f: 2.0, fib: 3.5, unit: '1 slice', baseNum: 1, mode: 'count' },
    { kw: ['paneer', 'panner', 'cottage cheese'], name: 'Paneer', cal: 265, p: 18.3, c: 3.0, f: 20.8, fib: 0.0, unit: '100g', baseNum: 100, mode: 'weight', micros100: { na: 22, k: 130, ca: 480, p: 330, fe: 0.2, mg: 22, zn: 2.7, b12: 0.8, vitd: 10, sat: 13.0, unsat: 7.8, omega3: 0.1 } },
    { kw: ['chicken breast', 'chicken', 'murgh'], name: 'Chicken Breast', cal: 165, p: 31.0, c: 0.0, f: 3.6, fib: 0.0, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['rolled oats', 'oatmeal', 'oats'], name: 'Rolled Oats', cal: 375, p: 12.5, c: 67.5, f: 7.5, fib: 10.0, unit: '40g', baseNum: 100, mode: 'weight', defaultG: 40 },
    { kw: ['avvatar whey', 'avvatar', 'whey protein', 'protein powder', 'protein shake', 'whey'], name: 'Avvatar Original Whey Protein', cal: 143, p: 28.0, c: 3.0, f: 2.1, fib: 0.0, unit: '1 scoop (35g)', baseNum: 1, mode: 'count', micros100: { na: 75, k: 140, ca: 170, p: 110, fe: 0.3, mg: 25, zn: 0.4, b12: 1.2, vitd: 0, sat: 1.3, unsat: 0.8, omega3: 0 } },
    { kw: ['rice', 'chawal'], name: 'Cooked Rice', cal: 130, p: 2.7, c: 28.0, f: 0.3, fib: 0.4, unit: '150g', baseNum: 100, mode: 'weight', defaultG: 150 },
    { kw: ['roti', 'chapati', 'phulka'], name: 'Wheat Roti', cal: 85, p: 3.0, c: 18.0, f: 0.4, fib: 2.2, unit: '1 piece', baseNum: 1, mode: 'count' },
    { kw: ['bread', 'toast', 'sourdough'], name: 'Bread / Toast', cal: 75, p: 2.5, c: 14.0, f: 1.0, fib: 1.5, unit: '1 slice', baseNum: 1, mode: 'count' },
    { kw: ['button mushrooms', 'mushroom', 'mushrooms', 'khumb'], name: 'Mushrooms', cal: 22, p: 3.1, c: 3.3, f: 0.3, fib: 1.0, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['tomatoes', 'tomato', 'tamatar'], name: 'Tomatoes', cal: 18, p: 0.9, c: 3.9, f: 0.2, fib: 1.2, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['onions', 'onion', 'pyaz'], name: 'Onion', cal: 40, p: 1.1, c: 9.3, f: 0.1, fib: 1.7, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['cucumbers', 'cucumber', 'kheera'], name: 'Cucumber', cal: 15, p: 0.7, c: 3.6, f: 0.1, fib: 0.5, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['sweet corn', 'corn'], name: 'Sweet Corn', cal: 86, p: 3.3, c: 19.0, f: 1.2, fib: 2.4, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['bell pepper', 'capsicum', 'shimla mirch'], name: 'Capsicum', cal: 26, p: 1.0, c: 6.0, f: 0.3, fib: 2.0, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['green beans', 'french beans', 'beans', 'bean'], name: 'Green Beans', cal: 31, p: 1.8, c: 7.0, f: 0.2, fib: 2.7, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['carrots', 'carrot', 'gajar'], name: 'Carrot', cal: 41, p: 0.9, c: 9.6, f: 0.2, fib: 2.8, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['broccoli'], name: 'Broccoli', cal: 34, p: 2.8, c: 6.6, f: 0.4, fib: 2.6, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['spinach', 'palak'], name: 'Spinach', cal: 23, p: 2.9, c: 3.6, f: 0.4, fib: 2.2, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['sesame seeds', 'sesame', 'til'], name: 'Sesame Seeds', cal: 29, p: 0.9, c: 1.2, f: 2.5, fib: 0.6, unit: '1 tsp', baseNum: 1, mode: 'tsp_or_weight', per100Cal: 573, per100P: 17.7, per100C: 23.4, per100F: 49.7, per100Fib: 11.8 },
    { kw: ['chia seeds', 'chia seed', 'chia'], name: 'Chia Seeds', cal: 24, p: 0.8, c: 2.1, f: 1.5, fib: 1.7, unit: '5g', baseNum: 1, mode: 'tsp_or_weight', per100Cal: 486, per100P: 16.5, per100C: 42.1, per100F: 30.7, per100Fib: 34.4, defaultG: 5, micros100: { na: 16, k: 407, ca: 631, p: 860, fe: 7.72, mg: 335, zn: 4.58, b12: 0, vitd: 0, sat: 3.33, unsat: 27.37, omega3: 17.83 } },
    { kw: ['drinking water', 'plain water', 'water'], name: 'Plain Drinking Water', cal: 0, p: 0.0, c: 0.0, f: 0.0, fib: 0.0, unit: '150ml', baseNum: 100, mode: 'weight', defaultG: 150, micros100: { na: 0, k: 0, ca: 0, p: 0, fe: 0, mg: 0, zn: 0, b12: 0, vitd: 0, sat: 0, unsat: 0, omega3: 0 } },
    { kw: ['mixed veggies', 'veggies', 'vegetables', 'veggie', 'salad'], name: 'Mixed Sautéed Veggies', cal: 45, p: 2.0, c: 8.5, f: 0.4, fib: 3.0, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['dal', 'lentil', 'moong', 'toor'], name: 'Cooked Dal / Lentils', cal: 100, p: 6.0, c: 16.0, f: 1.3, fib: 2.7, unit: '150g', baseNum: 100, mode: 'weight', defaultG: 150 },
    { kw: ['milk', 'doodh'], name: 'Milk', cal: 65, p: 3.3, c: 4.8, f: 3.6, fib: 0.0, unit: '100ml', baseNum: 100, mode: 'weight' },
    { kw: ['olive oil', 'ghee', 'butter', 'oil'], name: 'Cooking Fat (Ghee/Oil)', cal: 115, p: 0.0, c: 0.0, f: 13.0, fib: 0.0, unit: '1 tbsp', baseNum: 1, mode: 'count' },
    { kw: ['greek yogurt', 'hung curd', 'skyr', 'curd', 'dahi', 'yogurt'], name: 'Curd / Yogurt', cal: 60, p: 3.5, c: 4.5, f: 3.0, fib: 0.0, unit: '100g', baseNum: 100, mode: 'weight' },
    { kw: ['peanut butter', 'peanuts', 'peanut'], name: 'Peanuts / Peanut Butter', cal: 95, p: 4.0, c: 3.0, f: 8.0, fib: 1.0, unit: '1 tbsp', baseNum: 1, mode: 'count' },
    { kw: ['banana', 'kela'], name: 'Banana', cal: 89, p: 1.1, c: 23.0, f: 0.3, fib: 2.6, unit: '1 medium', baseNum: 1, mode: 'count' },
    { kw: ['sweet potato', 'shakarkandi'], name: 'Sweet Potato', cal: 86, p: 1.6, c: 20.0, f: 0.1, fib: 3.0, unit: '100g', baseNum: 100, mode: 'weight' }
  ];

  const matchedNames = [];
  const matchedEntries = {};
  const prepAdj = '(?:(?:boiled|cooked|steamed|raw|fresh|chopped|diced|sliced|sauteed|sautéed|roasted|grilled|fried|plain|low-fat|low fat|whole|dry|black|white|drinking)\\s+){0,4}';

  const processClause = (clauseText) => {
    let workingText = clauseText;
    for (const r of rules) {
      if (r.name === 'Bread / Toast' && matchedNames.includes('High-Protein Bread')) continue;
      if (r.name === 'Whole Eggs' && matchedNames.includes('Egg Whites') && !/\bwhole\s+eggs?\b/i.test(workingText)) continue;
      if (r.name === 'Mixed Sautéed Veggies' && matchedNames.some(n => ['Tomatoes', 'Onion', 'Cucumber', 'Sweet Corn', 'Capsicum', 'Green Beans', 'Carrot', 'Broccoli', 'Spinach'].includes(n))) continue;

      let hitKw = null;
      for (const k of r.kw) {
        const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${esc}\\b`, 'i').test(workingText)) {
          hitKw = k;
          break;
        }
      }
      if (!hitKw) continue;

      let mult = r.defaultG ? (r.mode === 'tsp_or_weight' ? (r.defaultG / 100) : (r.defaultG / r.baseNum)) : 1.0;
      let qtyStr = r.unit;
      let used100gScale = !!(r.mode === 'tsp_or_weight' && r.defaultG);
      let matchedSpan = null;

      for (const k of r.kw) {
        const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const preRx = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(g|ml|scoop|scoops|slice|slices|piece|pieces|tbsp|tsp|cup|cups|spoon|spoons|bowl|bowls|large|medium|small)?\\s*(?:of\\s+)?${prepAdj}\\b${esc}\\b`, 'i');
        const postRx = new RegExp(`\\b${esc}\\b\\s*(?::|-|about)?\\s*(\\d+(?:\\.\\d+)?)\\s*(g|ml|scoop|scoops|slice|slices|piece|pieces|tbsp|tsp|cup|cups)?`, 'i');
        const match = workingText.match(preRx) || workingText.match(postRx);
        if (match) {
          const val = parseFloat(match[1]);
          const unitTok = (match[2] || '').toLowerCase();
          matchedSpan = match[0];
          if (val > 0) {
            if (r.mode === 'weight' && (unitTok === 'g' || unitTok === 'ml' || val > 5)) {
              mult = val / r.baseNum;
              qtyStr = `${Math.round(val * 10) / 10}${unitTok === 'ml' ? 'ml' : 'g'}`;
            } else if (r.mode === 'tsp_or_weight') {
              if (unitTok === 'g' || (unitTok !== 'tsp' && unitTok !== 'tbsp' && val >= 5 && r.name === 'Chia Seeds') || (!unitTok && val > 5)) {
                used100gScale = true;
                mult = val / 100;
                qtyStr = `${Number.isInteger(val) ? val : +val.toFixed(1)}g`;
              } else if (unitTok === 'tbsp') {
                used100gScale = true;
                mult = (val * 12) / 100;
                qtyStr = `${val} tbsp (${Math.round(val * 12)}g)`;
              } else {
                used100gScale = !!(r.defaultG);
                mult = r.defaultG ? (val * 5) / 100 : (unitTok === 'tbsp' ? val * 2 : val);
                qtyStr = r.defaultG ? `${val} tsp (${Math.round(val * 5)}g)` : `${val} ${unitTok || 'tsp'}`;
              }
            } else {
              mult = val;
              const singularUnit = r.unit.replace(/^1\s+/, '');
              qtyStr = `${Number.isInteger(val) ? val : val} ${singularUnit}${val !== 1 && !singularUnit.endsWith('s') ? 's' : ''}`;
            }
          }
          break;
        }
      }

      if (matchedSpan) {
        workingText = workingText.replace(matchedSpan, ' ');
      } else {
        const escHit = hitKw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        workingText = workingText.replace(new RegExp(`\\b${escHit}\\b`, 'i'), ' ');
      }

      const baseCal = used100gScale ? r.per100Cal : r.cal;
      const baseP = used100gScale ? r.per100P : r.p;
      const baseC = used100gScale ? r.per100C : r.c;
      const baseF = used100gScale ? r.per100F : r.f;
      const baseFib = used100gScale ? r.per100Fib : r.fib;

      const cal = Math.round(baseCal * mult);
      const p = Math.round(baseP * mult * 10) / 10;
      const c = Math.round(baseC * mult * 10) / 10;
      const f = Math.round(baseF * mult * 10) / 10;
      const fib = Math.round(baseFib * mult * 10) / 10;
      const hasExplicitQty = !!matchedSpan;

      if (matchedEntries[r.name]) {
        if (matchedEntries[r.name]._hasExplicitQty || !hasExplicitQty) {
          continue;
        }
      } else {
        matchedNames.push(r.name);
      }

      matchedEntries[r.name] = {
        ingredient: r.name,
        quantity: qtyStr,
        calories: cal,
        protein: p,
        carbs: c,
        fat: f,
        fiber: fib,
        source: 'Voice Recipe & Packaging Analysis',
        _hasExplicitQty: hasExplicitQty,
        _micros100: r.micros100 || null,
        _mult: mult
      };
    }
  };

  for (const cl of rawClauses) {
    processClause(cl);
  }
  const nonWaterNames = matchedNames.filter(n => n !== 'Plain Drinking Water');

  for (const mName of matchedNames) {
    if (mName === 'Plain Drinking Water' && nonWaterNames.length > 0) continue;
    const entry = matchedEntries[mName];
    if (!entry) continue;
    totCal += entry.calories;
    totP += entry.protein;
    totC += entry.carbs;
    totF += entry.fat;
    totFib += entry.fiber;
    if (entry._micros100) {
      hasExplicitMicros = true;
      const ms = entry._mult;
      sumNa += (entry._micros100.na || 0) * ms;
      sumK += (entry._micros100.k || 0) * ms;
      sumCa += (entry._micros100.ca || 0) * ms;
      sumPhos += (entry._micros100.p || 0) * ms;
      sumFe += (entry._micros100.fe || 0) * ms;
      sumMg += (entry._micros100.mg || 0) * ms;
      sumZn += (entry._micros100.zn || 0) * ms;
      sumB12 += (entry._micros100.b12 || 0) * ms;
      sumVitD += (entry._micros100.vitd || 0) * ms;
      sumSat += (entry._micros100.sat || 0) * ms;
      sumUnsat += (entry._micros100.unsat || 0) * ms;
      sumOmega3 += (entry._micros100.omega3 || 0) * ms;
    }
    ingredients.push({
      ingredient: entry.ingredient,
      quantity: entry.quantity,
      calories: entry.calories,
      protein: entry.protein,
      carbs: entry.carbs,
      fat: entry.fat,
      fiber: entry.fiber,
      source: entry.source
    });
  }

  let dishTitle = 'Chef Custom Dish';
  const styleSuffix = /\bcurry\b/i.test(vtNorm) ? 'Curry Bowl' : (/\bsandwich\b/i.test(vtNorm) ? 'Sandwich' : (/\bsalad\b/i.test(vtNorm) ? 'Salad' : (matchedNames.includes('Plain Drinking Water') && nonWaterNames.length === 1 ? 'Water' : 'Bowl')));
  if (nonWaterNames.length === 1) {
    dishTitle = styleSuffix === 'Water' ? `${nonWaterNames[0]} Water` : `Prepared ${nonWaterNames[0]} ${styleSuffix !== 'Bowl' ? styleSuffix : 'Specialty'}`;
  } else if (nonWaterNames.length === 2) {
    dishTitle = `${nonWaterNames[0]} & ${nonWaterNames[1]} ${styleSuffix !== 'Bowl' ? styleSuffix : 'Fusion'}`;
  } else if (nonWaterNames.length > 2) {
    const proteins = nonWaterNames.filter(n => ['Egg Whites', 'Whole Eggs', 'Soya Chunks (Boiled)', 'Tofu', 'Paneer', 'Chicken Breast', 'Avvatar Original Whey Protein'].includes(n));
    const carbs = nonWaterNames.filter(n => ['Cooked Rice', 'Wheat Roti', 'Rolled Oats', 'High-Protein Bread', 'Sweet Potato'].includes(n));
    if (proteins.length > 0 && carbs.length > 0) {
      dishTitle = `${proteins.slice(0, 2).join(' & ')} with ${carbs[0]} ${styleSuffix}`;
    } else {
      dishTitle = `High-Protein ${nonWaterNames[0]} & ${nonWaterNames[1]} ${styleSuffix}`;
    }
  } else if (ingredients.length === 0) {
    totCal = 420; totP = 24; totC = 45; totF = 14; totFib = 5;
    ingredients.push({
      ingredient: 'Custom Prepared Ingredients',
      quantity: '1 serving',
      calories: 420,
      protein: 24,
      carbs: 45,
      fat: 14,
      fiber: 5,
      source: 'Voice Instructions'
    });
    dishTitle = 'Homestyle Healthy Recipe';
  }

  let mType = defaultMealType;
  if (/\bbreakfast\b/i.test(vtNorm)) mType = 'Breakfast';
  else if (/\bsnack\b/i.test(vtNorm)) mType = 'Snack';
  else if (/\bdinner\b/i.test(vtNorm)) mType = 'Dinner';
  else if (/\blunch\b/i.test(vtNorm)) mType = 'Lunch';

  const propMicros = hasExplicitMicros && nonWaterNames.length <= 2 ? {
    sodium_mg: Math.round(sumNa),
    potassium_mg: Math.round(sumK),
    calcium_mg: Math.round(sumCa),
    phosphorus_mg: Math.round(sumPhos),
    iron_mg: Math.round(sumFe * 100) / 100,
    magnesium_mg: Math.round(sumMg),
    zinc_mg: Math.round(sumZn * 100) / 100,
    vitamin_b12_mcg: Math.round(sumB12 * 100) / 100,
    vitamin_d_iu: Math.round(sumVitD),
    saturated_fat_g: Math.round(sumSat * 100) / 100,
    unsaturated_fat_g: Math.round(sumUnsat * 100) / 100,
    omega3_g: Math.round(sumOmega3 * 100) / 100
  } : {
    sodium_mg: Math.max(1, Math.round(totCal * 0.9 + sumNa)),
    potassium_mg: Math.round(totP * 20 + totC * 7 + sumK),
    calcium_mg: Math.round(totP * 8 + totCal * 0.12 + sumCa),
    phosphorus_mg: Math.round(totP * 10 + sumPhos),
    iron_mg: Math.round((totC * 0.06 + totCal * 0.004 + sumFe) * 100) / 100,
    magnesium_mg: Math.round(totCal * 0.16 + sumMg),
    zinc_mg: Math.round((totP * 0.1 + totCal * 0.002 + sumZn) * 100) / 100,
    vitamin_b12_mcg: Math.round((totP * 0.04 + sumB12) * 100) / 100,
    vitamin_d_iu: /egg|milk/i.test(sanitized) ? 40 : (Math.round(sumVitD) || 0),
    saturated_fat_g: Math.round((sumSat || totF * 0.35) * 100) / 100,
    unsaturated_fat_g: Math.round((sumUnsat || totF * 0.65) * 100) / 100,
    omega3_g: Math.round(sumOmega3 * 100) / 100
  };

  return {
    dish_name: dishTitle,
    meal_type: mType,
    serving_size: '1 complete prepared serving',
    calories: Math.round(totCal),
    protein: Math.round(totP * 10) / 10,
    carbs: Math.round(totC * 10) / 10,
    fat: Math.round(totF * 10) / 10,
    fiber: Math.round(totFib * 10) / 10,
    micros: propMicros,
    ingredients_breakdown: ingredients,
    cooking_method_notes: voiceClean || 'Prepared according to voice instructions and packaging labels.',
    clinical_dietitian_summary: totCal <= 60
      ? `Light single-portion hydration/fiber infusion (${Math.round(totCal)} kcal · ${Math.round(totFib * 10) / 10}g fiber${propMicros.omega3_g ? ` · ${propMicros.omega3_g}g Omega-3 ALA` : ''}).`
      : `Balanced recipe with ${Math.round(totP)}g complete protein and optimal essential micronutrient density.`,
    health_score: totP >= 25 || totFib >= 1.5 ? 9 : 8,
    _source: 'clinical-culinary-engine'
  };
}

// ===================================================================
// GO-TO RECIPES CATALOG & GROCERY AUTO-DEDUCTION ENGINE (FROM PLAN PDF)
// ===================================================================
window.FYN_MASTER_GROCERY = [
  { item_name: 'Low-Fat / Fresh Paneer', category: 'Protein & Dairy', default_qty: 700, unit: 'g', aliases: ['paneer', 'low-fat paneer', 'fresh paneer', 'paneer cubes', 'grated paneer', 'crumbled paneer'] },
  { item_name: 'Skyr / High-Protein Greek Yogurt', category: 'Protein & Dairy', default_qty: 700, unit: 'g', aliases: ['skyr', 'skyr yogurt', 'greek yogurt', 'hung curd', 'curd', 'yogurt'] },
  { item_name: 'Silken Tofu', category: 'Protein & Dairy', default_qty: 200, unit: 'g', aliases: ['silken tofu', 'tofu'] },
  { item_name: 'Button Mushrooms', category: 'Produce', default_qty: 450, unit: 'g', aliases: ['button mushrooms', 'mushroom', 'mushrooms', 'sauteed mushrooms', 'sliced mushrooms'] },
  { item_name: 'Broccoli', category: 'Produce', default_qty: 500, unit: 'g', aliases: ['broccoli', 'broccoli florets', 'blanched broccoli', 'boiled broccoli', 'steamed broccoli'] },
  { item_name: 'Onions, Tomatoes, Cucumber', category: 'Produce', default_qty: 750, unit: 'g', aliases: ['onion', 'onions', 'tomato', 'tomatoes', 'cucumber', 'tomato puree', 'tomato-onion'] },
  { item_name: 'Carrots', category: 'Produce', default_qty: 400, unit: 'g', aliases: ['carrot', 'carrots'] },
  { item_name: 'Bell Peppers / Capsicum', category: 'Produce', default_qty: 250, unit: 'g', aliases: ['bell pepper', 'bell peppers', 'capsicum'] },
  { item_name: 'Green Peas (Matar)', category: 'Produce', default_qty: 250, unit: 'g', aliases: ['green peas', 'peas', 'matar'] },
  { item_name: 'Lauki (Bottle Gourd)', category: 'Produce', default_qty: 300, unit: 'g', aliases: ['lauki', 'bottle gourd'] },
  { item_name: 'Potatoes', category: 'Produce', default_qty: 250, unit: 'g', aliases: ['potato', 'potatoes', 'aloo'] },
  { item_name: 'French Beans', category: 'Produce', default_qty: 150, unit: 'g', aliases: ['french beans', 'beans'] },
  { item_name: 'Cauliflower', category: 'Produce', default_qty: 250, unit: 'g', aliases: ['cauliflower', 'gobi', 'gobhi'] },
  { item_name: 'Beetroot', category: 'Produce', default_qty: 200, unit: 'g', aliases: ['beetroot', 'beet'] },
  { item_name: 'Sweet Corn', category: 'Produce', default_qty: 100, unit: 'g', aliases: ['sweet corn', 'corn'] },
  { item_name: 'Spinach (Palak) + Sarson & Bathua', category: 'Produce', default_qty: 500, unit: 'g', aliases: ['spinach', 'palak', 'sarson', 'bathua', 'greens'] },
  { item_name: 'Herbs & Aromatics', category: 'Produce', default_qty: 300, unit: 'g', aliases: ['coriander', 'mint', 'basil', 'fresh basil', 'ginger', 'garlic', 'green chilies', 'lemon', 'lime'] },
  { item_name: 'Golden Kiwi', category: 'Fruits', default_qty: 75, unit: 'g', aliases: ['golden kiwi', 'kiwi'] },
  { item_name: 'Dragon Fruit', category: 'Fruits', default_qty: 150, unit: 'g', aliases: ['dragon fruit'] },
  { item_name: 'Pomegranate', category: 'Fruits', default_qty: 150, unit: 'g', aliases: ['pomegranate', 'pomegranate pearls', 'anar'] },
  { item_name: 'Zero-Maida Whole-Wheat Bread', category: 'Grains & Bread', default_qty: 250, unit: 'g', aliases: ['zero-maida whole-wheat bread', 'whole-wheat bread', 'whole wheat bread', 'brown bread'] },
  { item_name: 'Sourdough Bread', category: 'Grains & Bread', default_qty: 250, unit: 'g', aliases: ['sourdough bread', 'sourdough'] },
  { item_name: 'Raw Quinoa', category: 'Grains & Bread', default_qty: 500, unit: 'g', aliases: ['quinoa', 'raw quinoa', 'cooked quinoa'] },
  { item_name: 'Dry Soya Chunks', category: 'Pantry & Protein', default_qty: 200, unit: 'g', aliases: ['soya chunks', 'dry soya chunks', 'raw soya chunks', 'soya'] },
  { item_name: 'Dry Rajma, White Chole & Moong/Masoor Dal', category: 'Pantry & Protein', default_qty: 500, unit: 'g', aliases: ['rajma', 'boiled rajma', 'chole', 'chickpeas', 'boiled chickpeas', 'moong', 'masoor', 'dal', 'urad dal'] },
  { item_name: 'Avvatar Unflavoured Whey', category: 'Supplements', default_qty: 1000, unit: 'g', aliases: ['avvatar', 'avvatar whey', 'unflavoured whey', 'whey protein', 'whey'] },
  { item_name: 'Chia Seeds', category: 'Nuts & Seeds', default_qty: 250, unit: 'g', aliases: ['chia seeds', 'chia'] },
  { item_name: 'Walnuts', category: 'Nuts & Seeds', default_qty: 150, unit: 'g', aliases: ['walnuts', 'walnut', 'chopped walnuts', 'roasted walnuts'] },
  { item_name: 'Almonds', category: 'Nuts & Seeds', default_qty: 150, unit: 'g', aliases: ['almonds', 'almond', 'badam'] },
  { item_name: 'Cashews', category: 'Nuts & Seeds', default_qty: 100, unit: 'g', aliases: ['cashews', 'cashew', 'kaju'] },
  { item_name: 'Pumpkin, Hemp & White Sesame Seeds', category: 'Nuts & Seeds', default_qty: 300, unit: 'g', aliases: ['sesame seeds', 'white sesame seeds', 'pumpkin seeds', 'hemp seeds', 'mixed seeds', 'roasted mixed seeds'] },
  { item_name: 'Makhana (Fox Nuts)', category: 'Nuts & Seeds', default_qty: 100, unit: 'g', aliases: ['makhana', 'fox nuts'] },
  { item_name: 'Besan (Gram Flour)', category: 'Pantry & Flours', default_qty: 500, unit: 'g', aliases: ['besan', 'gram flour'] },
  { item_name: 'Suji / Rava (Semolina)', category: 'Pantry & Flours', default_qty: 500, unit: 'g', aliases: ['suji', 'rava', 'semolina'] },
  { item_name: 'Whole-Wheat Atta', category: 'Pantry & Flours', default_qty: 1000, unit: 'g', aliases: ['atta', 'whole-wheat atta', 'roti', 'rotis', 'whole-wheat rotis'] },
  { item_name: 'Rice (Raw)', category: 'Grains & Bread', default_qty: 1000, unit: 'g', aliases: ['rice', 'cooked rice', 'herbed rice'] },
  { item_name: 'Mozzarella Cheese', category: 'Protein & Dairy', default_qty: 200, unit: 'g', aliases: ['mozzarella', 'grated mozzarella', 'cheese'] },
  { item_name: 'Basil Pesto', category: 'Pantry & Condiments', default_qty: 150, unit: 'g', aliases: ['basil pesto', 'pesto'] }
];

window.FYN_GO_TO_RECIPES = [
  { name: 'Grilled Paneer & Crunchy Walnut Veggie Platter (Post-Workout)', alias: ['grilled paneer', 'walnut veggie platter', 'crunchy walnut', 'post-workout platter'], cal: 545, p: 33.0, c: 12.0, f: 40.0, fib: 6.0, type: 'Dinner', notes: 'Gut Score: 9/10 | Micros: Omega-3 ALA (walnuts), Calcium & B12 (paneer), Vitamin C & Sulforaphane (broccoli).', ingredients: [{ name: 'Low-Fat / Fresh Paneer', qty: 150, unit: 'g' }, { name: 'French Beans', qty: 80, unit: 'g' }, { name: 'Broccoli', qty: 80, unit: 'g' }, { name: 'Bell Peppers / Capsicum', qty: 60, unit: 'g' }, { name: 'Walnuts', qty: 10, unit: 'g' }, { name: 'Pumpkin, Hemp & White Sesame Seeds', qty: 3, unit: 'g' }] },
  { name: 'Creamy Broccoli & Corn Toast + Skyr Fruit Bowl', alias: ['creamy broccoli', 'corn toast', 'skyr fruit bowl', 'broccoli & corn toast'], cal: 590, p: 36.0, c: 78.0, f: 14.0, fib: 13.0, type: 'Breakfast', notes: 'Gut Score: 8.5/10 | Micros: Potassium & Vitamin K (kiwi/broccoli), Polyphenols (pomegranate), Probiotics (Skyr).', ingredients: [{ name: 'Zero-Maida Whole-Wheat Bread', qty: 90, unit: 'g' }, { name: 'Broccoli', qty: 50, unit: 'g' }, { name: 'Sweet Corn', qty: 50, unit: 'g' }, { name: 'Low-Fat / Fresh Paneer', qty: 50, unit: 'g' }, { name: 'Cashews', qty: 6, unit: 'g' }, { name: 'Skyr / High-Protein Greek Yogurt', qty: 70, unit: 'g' }, { name: 'Golden Kiwi', qty: 75, unit: 'g' }, { name: 'Dragon Fruit', qty: 50, unit: 'g' }, { name: 'Pomegranate', qty: 20, unit: 'g' }, { name: 'Pumpkin, Hemp & White Sesame Seeds', qty: 10, unit: 'g' }] },
  { name: 'Stir-Fried Broccoli, Mushroom & Paneer Bowl', alias: ['stir-fried broccoli', 'stir fried broccoli', 'mushroom & paneer bowl'], cal: 520, p: 36.0, c: 22.0, f: 32.0, fib: 7.0, type: 'Lunch', notes: 'Gut Score: 8.5/10 | Micros: Selenium & Ergothioneine (mushrooms), Calcium, Iron. (+100g rice = +130 kcal)', ingredients: [{ name: 'Button Mushrooms', qty: 150, unit: 'g' }, { name: 'Low-Fat / Fresh Paneer', qty: 150, unit: 'g' }, { name: 'Broccoli', qty: 100, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 50, unit: 'g' }, { name: 'Pumpkin, Hemp & White Sesame Seeds', qty: 3, unit: 'g' }] },
  { name: 'Healthy Steamed Superfood Salad with Greek Yogurt Dressing', alias: ['healthy steamed superfood salad', 'steamed superfood salad', 'greek yogurt dressing salad'], cal: 415, p: 28.0, c: 22.0, f: 24.0, fib: 8.0, type: 'Lunch', notes: 'Gut Score: 9.5/10 | Micros: Beta-carotene/Vitamin A (carrots), Vitamin C, Calcium, Probiotics.', ingredients: [{ name: 'Low-Fat / Fresh Paneer', qty: 100, unit: 'g' }, { name: 'Broccoli', qty: 60, unit: 'g' }, { name: 'Carrots', qty: 40, unit: 'g' }, { name: 'French Beans', qty: 40, unit: 'g' }, { name: 'Bell Peppers / Capsicum', qty: 50, unit: 'g' }, { name: 'Sweet Corn', qty: 25, unit: 'g' }, { name: 'Skyr / High-Protein Greek Yogurt', qty: 60, unit: 'g' }] },
  { name: 'High-Protein Broccoli, Paneer & Skyr Jar Salad', alias: ['jar salad', 'skyr jar salad', 'broccoli, paneer & skyr jar salad'], cal: 370, p: 35.0, c: 25.0, f: 14.0, fib: 7.0, type: 'Lunch', notes: 'Gut Score: 9/10 | Micros: Calcium, Phosphorus, Folate, Vitamin C (zero oil).', ingredients: [{ name: 'Broccoli', qty: 100, unit: 'g' }, { name: 'Low-Fat / Fresh Paneer', qty: 100, unit: 'g' }, { name: 'Skyr / High-Protein Greek Yogurt', qty: 100, unit: 'g' }, { name: 'Sweet Corn', qty: 40, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 120, unit: 'g' }] },
  { name: 'Mushroom Mutter Masala with Creamy Skyr Finish', alias: ['mushroom mutter masala', 'mushroom matar', 'creamy skyr finish'], cal: 450, p: 35.0, c: 34.0, f: 18.0, fib: 9.0, type: 'Dinner', notes: 'Gut Score: 9/10 | Micros: Vitamin D precursors & Selenium (mushrooms), B-vitamins, Zinc.', ingredients: [{ name: 'Button Mushrooms', qty: 200, unit: 'g' }, { name: 'Green Peas (Matar)', qty: 100, unit: 'g' }, { name: 'Skyr / High-Protein Greek Yogurt', qty: 225, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 100, unit: 'g' }, { name: 'Bell Peppers / Capsicum', qty: 60, unit: 'g' }] },
  { name: 'Creamy Mushroom over Herbed Rice', alias: ['creamy mushroom', 'herbed rice', 'creamy mushroom over herbed rice'], cal: 565, p: 12.0, c: 48.0, f: 36.0, fib: 4.0, type: 'Lunch', notes: 'Gut Score: 6.5/10 | Micros: Niacin (B3), Pantothenic Acid (B5), Copper. (Pair with 1 scoop Avvatar Whey = +130 kcal/+28g P)', ingredients: [{ name: 'Button Mushrooms', qty: 120, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 40, unit: 'g' }, { name: 'Rice (Raw)', qty: 50, unit: 'g' }] },
  { name: 'Homemade Walnut-Basil Pesto & Mushroom Grilled Cheese', alias: ['walnut-basil pesto', 'walnut basil pesto', 'mushroom grilled cheese'], cal: 580, p: 24.0, c: 44.0, f: 34.0, fib: 6.0, type: 'Snack', notes: 'Gut Score: 7.5/10 | Micros: Omega-3 fatty acids, Calcium, Vitamin K (basil).', ingredients: [{ name: 'Sourdough Bread', qty: 80, unit: 'g' }, { name: 'Button Mushrooms', qty: 100, unit: 'g' }, { name: 'Mozzarella Cheese', qty: 35, unit: 'g' }, { name: 'Walnuts', qty: 15, unit: 'g' }, { name: 'Herbs & Aromatics', qty: 15, unit: 'g' }] },
  { name: 'Caramelised Onion, Basil Pesto & Mozzarella Sourdough Toastie', alias: ['caramelised onion', 'caramelized onion', 'sourdough toastie', 'mozzarella sourdough toastie'], cal: 565, p: 21.0, c: 48.0, f: 32.0, fib: 5.0, type: 'Snack', notes: 'Gut Score: 7.5/10 | Micros: Quercetin (onions), Calcium, Vitamin E (pesto).', ingredients: [{ name: 'Sourdough Bread', qty: 80, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 100, unit: 'g' }, { name: 'Mozzarella Cheese', qty: 35, unit: 'g' }, { name: 'Basil Pesto', qty: 20, unit: 'g' }] },
  { name: 'Roasted Masala Soya Chunks Curry', alias: ['roasted masala soya chunks', 'soya chunks curry', 'masala soya'], cal: 540, p: 38.0, c: 48.0, f: 21.0, fib: 13.0, type: 'Lunch', notes: 'Gut Score: 8/10 | Micros: Plant Iron, Isoflavones, Folate, Potassium.', ingredients: [{ name: 'Dry Soya Chunks', qty: 60, unit: 'g' }, { name: 'Skyr / High-Protein Greek Yogurt', qty: 50, unit: 'g' }, { name: 'Besan (Gram Flour)', qty: 15, unit: 'g' }, { name: 'Bell Peppers / Capsicum', qty: 60, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 140, unit: 'g' }] },
  { name: 'Air-Fried Rainbow Veggies & Paneer over Spiced Skyr Bowl', alias: ['air-fried rainbow veggies', 'rainbow veggies', 'spiced skyr bowl'], cal: 550, p: 50.0, c: 36.0, f: 22.0, fib: 10.0, type: 'Dinner', notes: 'Gut Score: 9.5/10 | Micros: Nitrates & Betalains (beetroot), Vitamin A, Calcium.', ingredients: [{ name: 'Low-Fat / Fresh Paneer', qty: 100, unit: 'g' }, { name: 'Skyr / High-Protein Greek Yogurt', qty: 225, unit: 'g' }, { name: 'Beetroot', qty: 100, unit: 'g' }, { name: 'Carrots', qty: 80, unit: 'g' }, { name: 'Cauliflower', qty: 100, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 50, unit: 'g' }] },
  { name: 'High-Protein Paneer & Spinach Stuffed Besan-Suji Chilla', alias: ['besan-suji chilla', 'besan suji chilla', 'paneer & spinach stuffed', 'spinach stuffed chilla'], cal: 497, p: 51.0, c: 39.0, f: 16.0, fib: 7.5, type: 'Breakfast', notes: 'Gut Score: 9/10 | Micros: Iron & Lutein (spinach), Calcium, Folate, Magnesium.', ingredients: [{ name: 'Besan (Gram Flour)', qty: 40, unit: 'g' }, { name: 'Suji / Rava (Semolina)', qty: 10, unit: 'g' }, { name: 'Skyr / High-Protein Greek Yogurt', qty: 100, unit: 'g' }, { name: 'Low-Fat / Fresh Paneer', qty: 100, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 20, unit: 'g' }, { name: 'Carrots', qty: 20, unit: 'g' }, { name: 'Bell Peppers / Capsicum', qty: 20, unit: 'g' }, { name: 'Spinach (Palak) + Sarson & Bathua', qty: 50, unit: 'g' }, { name: 'Pumpkin, Hemp & White Sesame Seeds', qty: 3, unit: 'g' }] },
  { name: 'Nepali-Style Soya Chukani (Tempered Yogurt & Soya Bowl)', alias: ['nepali-style soya chukani', 'soya chukani', 'chukani', 'tempered yogurt & soya'], cal: 445, p: 39.0, c: 26.0, f: 20.0, fib: 8.0, type: 'Dinner', notes: 'Gut Score: 9/10 | Micros: Curcumin (turmeric), Probiotics, Iron, Calcium.', ingredients: [{ name: 'Dry Soya Chunks', qty: 50, unit: 'g' }, { name: 'Skyr / High-Protein Greek Yogurt', qty: 125, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 50, unit: 'g' }] },
  { name: 'Spicy Peri-Peri Chickpea, Paneer & Rice Skillet', alias: ['peri-peri chickpea', 'peri peri chickpea', 'chickpea, paneer & rice skillet'], cal: 565, p: 34.0, c: 64.0, f: 19.0, fib: 11.0, type: 'Lunch', notes: 'Gut Score: 8.5/10 | Micros: Manganese, Folate, Zinc, Calcium.', ingredients: [{ name: 'Dry Rajma, White Chole & Moong/Masoor Dal', qty: 50, unit: 'g' }, { name: 'Low-Fat / Fresh Paneer', qty: 100, unit: 'g' }, { name: 'Rice (Raw)', qty: 50, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 40, unit: 'g' }] },
  { name: 'Melt-in-Mouth High-Protein Lauki Kebabs (4 Kebabs)', alias: ['lauki kebabs', 'melt-in-mouth', 'bottle gourd kebabs'], cal: 380, p: 36.0, c: 30.0, f: 12.0, fib: 8.0, type: 'Snack', notes: 'Gut Score: 9.5/10 | Micros: Electrolytes/Potassium (lauki), Calcium, Iron.', ingredients: [{ name: 'Lauki (Bottle Gourd)', qty: 200, unit: 'g' }, { name: 'Low-Fat / Fresh Paneer', qty: 100, unit: 'g' }, { name: 'Besan (Gram Flour)', qty: 35, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 30, unit: 'g' }] },
  { name: 'Creamy Silken Tofu & Skyr Rava Upma', alias: ['silken tofu', 'rava upma', 'skyr rava upma', 'tofu & skyr rava upma'], cal: 435, p: 25.0, c: 48.0, f: 15.0, fib: 7.0, type: 'Breakfast', notes: 'Gut Score: 8.5/10 | Micros: Soy Isoflavones, Selenium, Probiotics, Vitamin A.', ingredients: [{ name: 'Suji / Rava (Semolina)', qty: 50, unit: 'g' }, { name: 'Skyr / High-Protein Greek Yogurt', qty: 100, unit: 'g' }, { name: 'Silken Tofu', qty: 100, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 40, unit: 'g' }, { name: 'Carrots', qty: 30, unit: 'g' }, { name: 'Green Peas (Matar)', qty: 30, unit: 'g' }] },
  { name: '15-Minute Garlic-Ginger Veggie Quinoa Stir-Fry', alias: ['quinoa stir-fry', 'quinoa stir fry', 'garlic-ginger veggie quinoa'], cal: 295, p: 9.0, c: 45.0, f: 9.0, fib: 7.0, type: 'Lunch', notes: 'Gut Score: 9/10 | Micros: Magnesium, Manganese, Folate, Vitamin C. (Pair with 1.5 scoops Avvatar Whey = +195 kcal/+42g P)', ingredients: [{ name: 'Raw Quinoa', qty: 55, unit: 'g' }, { name: 'Carrots', qty: 40, unit: 'g' }, { name: 'French Beans', qty: 40, unit: 'g' }, { name: 'Bell Peppers / Capsicum', qty: 40, unit: 'g' }, { name: 'Sweet Corn', qty: 25, unit: 'g' }] },
  { name: 'Spinach-Paneer Besan Wrap + Classic / Beetroot / Avocado Hummus', alias: ['spinach-paneer besan wrap', 'besan wrap', 'hummus wrap'], cal: 465, p: 31.0, c: 44.0, f: 18.0, fib: 9.0, type: 'Lunch', notes: 'Gut Score: 9/10 | Micros: Folate (B9), Iron, Vitamin E.', ingredients: [{ name: 'Besan (Gram Flour)', qty: 45, unit: 'g' }, { name: 'Low-Fat / Fresh Paneer', qty: 30, unit: 'g' }, { name: 'Spinach (Palak) + Sarson & Bathua', qty: 30, unit: 'g' }, { name: 'Skyr / High-Protein Greek Yogurt', qty: 50, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 30, unit: 'g' }, { name: 'Bell Peppers / Capsicum', qty: 30, unit: 'g' }, { name: 'Dry Rajma, White Chole & Moong/Masoor Dal', qty: 20, unit: 'g' }] },
  { name: 'Punjabi Rajma Rice Bowl (Controlled Portion)', alias: ['punjabi rajma rice bowl', 'rajma rice bowl'], cal: 465, p: 15.0, c: 76.0, f: 10.0, fib: 12.0, type: 'Lunch', notes: 'Gut Score: 8/10 | Micros: Folate (B9), Molybdenum, Iron, Potassium. (Pair with 1 scoop Avvatar Whey = +130 kcal/+28g P)', ingredients: [{ name: 'Dry Rajma, White Chole & Moong/Masoor Dal', qty: 55, unit: 'g' }, { name: 'Rice (Raw)', qty: 50, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 110, unit: 'g' }] },
  { name: 'Homestyle Mix Veg Sabzi with 2 Whole-Wheat Rotis', alias: ['homestyle mix veg', 'mix veg sabzi', 'mix veg'], cal: 410, p: 13.0, c: 64.0, f: 11.0, fib: 10.0, type: 'Dinner', notes: 'Gut Score: 8.5/10 | Micros: Vitamin A (beta-carotene), Vitamin K, Manganese, Selenium. (Pair with 1.5 scoops Avvatar Whey = +195 kcal/+42g P)', ingredients: [{ name: 'Cauliflower', qty: 60, unit: 'g' }, { name: 'Carrots', qty: 60, unit: 'g' }, { name: 'French Beans', qty: 60, unit: 'g' }, { name: 'Green Peas (Matar)', qty: 40, unit: 'g' }, { name: 'Onions, Tomatoes, Cucumber', qty: 40, unit: 'g' }, { name: 'Whole-Wheat Atta', qty: 70, unit: 'g' }] },
  { name: 'Avvatar Original Whey Protein (1 Scoop / 35g)', alias: ['avvatar', 'avvatar whey', 'avvatar original whey', 'unflavoured whey'], cal: 143, p: 28.0, c: 3.0, f: 2.1, fib: 0.0, type: 'Snack', notes: 'Parag Label (35g): 142.9 kcal | P 28g | C 3g | F 2.1g | Na 75mg | Ca 170mg | Chol 5.6mg.', ingredients: [{ name: 'Avvatar Unflavoured Whey', qty: 35, unit: 'g' }] }
];

function matchMasterGroceryItem(rawName = '') {
  const n = (rawName || '').toLowerCase().trim();
  if (!n) return null;
  for (const m of window.FYN_MASTER_GROCERY) {
    if (m.item_name.toLowerCase() === n || (m.aliases || []).some(a => a === n)) return m;
  }
  for (const m of window.FYN_MASTER_GROCERY) {
    if ((m.aliases || []).some(a => a.length >= 3 && (n.includes(a) || a.includes(n)))) return m;
  }
  return null;
}

async function deductGroceryInSupabase(sb, activeUserId, userScope, dishName, rawItems = [], explicitDeduct = []) {
  let toDeduct = Array.isArray(explicitDeduct) && explicitDeduct.length > 0 ? explicitDeduct : [];
  if (toDeduct.length === 0) {
    const dnLow = (dishName || '').toLowerCase().trim();
    const matchedRecipe = window.FYN_GO_TO_RECIPES.find(r =>
      r.name.toLowerCase() === dnLow || dnLow.includes(r.name.toLowerCase()) || (r.alias || []).some(a => dnLow.includes(a))
    );
    if (matchedRecipe) toDeduct = matchedRecipe.ingredients || [];
  }
  if (toDeduct.length === 0 && Array.isArray(rawItems) && rawItems.length > 0) {
    toDeduct = rawItems.map(it => ({
      name: it.name || it.ingredient || '',
      qty: parseFloat(it.weight_g || it.qty || 50),
      unit: it.unit || 'g'
    })).filter(x => x.name && x.qty > 0);
  }
  if (toDeduct.length === 0) return [];

  const { data: existingRows, error } = await sb.from('grocery_items').select('*').in('user_id', userScope);
  if (error || !existingRows || existingRows.length === 0) return [];

  const deductions = [];
  const nowIso = new Date().toISOString();
  for (const ing of toDeduct) {
    const ingName = (ing.name || '').trim();
    const deductQty = parseFloat(ing.qty || 0);
    if (!ingName || deductQty <= 0) continue;

    const ingLow = ingName.toLowerCase();
    const master = matchMasterGroceryItem(ingName);
    let row = existingRows.find(r => r.item_name.toLowerCase() === ingLow || (master && r.item_name.toLowerCase() === master.item_name.toLowerCase()));
    if (!row) {
      row = existingRows.find(r => {
        const rLow = r.item_name.toLowerCase();
        return rLow.includes(ingLow) || ingLow.includes(rLow) || (master && (master.aliases || []).some(a => rLow.includes(a)));
      });
    }
    if (row) {
      const prevQty = parseFloat(row.quantity || 0);
      const newQty = +Math.max(0, prevQty - deductQty).toFixed(1);
      const note = `-${deductQty}${row.unit} (${dishName.slice(0, 40)})`;
      await sb.from('grocery_items').update({
        previous_qty: prevQty,
        quantity: newQty,
        last_change_note: note,
        updated_at: nowIso
      }).eq('id', row.id);
      row.previous_qty = prevQty;
      row.quantity = newQty;
      deductions.push({
        item_name: row.item_name,
        deducted: deductQty,
        previous_qty: prevQty,
        remaining: newQty,
        unit: row.unit
      });
    }
  }
  return deductions;
}

async function scanGroceryPhotoClient(rawImage = '', geminiKey = '') {
  if (geminiKey && rawImage) {
    try {
      const cleanB64 = rawImage.replace(/^data:[^;]+;base64,/, '');
      const mimeMatch = rawImage.match(/^data:([^;]+);base64/);
      const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
      const masterNames = window.FYN_MASTER_GROCERY.map(m => m.item_name).join(', ');
      const prompt = `Inspect this grocery package, nutrition label, or receipt photo.
Extract:
- "item_name": product name (prefer matching one of: ${masterNames} if applicable)
- "category": e.g. "Protein & Dairy", "Produce", "Grains & Bread", "Nuts & Seeds", "Pantry & Protein", "Fruits", "Supplements"
- "quantity": numeric net weight or count (e.g. 200 for 200g, 500 for 500ml, 1000 for 1kg)
- "unit": "g", "ml", "pcs", or "slices"
- "valid_upto": expiry / best-before / use-by date in YYYY-MM-DD format if visible (else "")
- "notes": brief note

Respond ONLY with JSON.`;

      for (const modelName of ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash']) {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${geminiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType, data: cleanB64 } }] }],
            generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
          })
        });
        if (res.ok) {
          const jsonRes = await res.json();
          const cand = jsonRes?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (cand) {
            const parsed = JSON.parse(cand.replace(/```json/g, '').replace(/```/g, '').trim());
            parsed._source = modelName;
            return parsed;
          }
        }
      }
    } catch (e) {
      console.warn('[Grocery Gemini Vision fallback]:', e);
    }
  }

  let ocrText = '';
  if (typeof window !== 'undefined' && window.Tesseract && rawImage && rawImage.startsWith('data:image')) {
    try {
      const scaledImg = await downscaleImageForOCR(rawImage, 1000);
      const tRes = await Promise.race([
        window.Tesseract.recognize(scaledImg, 'eng'),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 10000))
      ]);
      ocrText = (tRes?.data?.text || '').toLowerCase();
    } catch (_) {}
  }

  const matchedMaster = matchMasterGroceryItem(ocrText);
  let itemName = matchedMaster ? matchedMaster.item_name : 'Grocery Item';
  let category = matchedMaster ? matchedMaster.category : 'Pantry';
  let qty = matchedMaster ? matchedMaster.default_qty : 200;
  let unit = matchedMaster ? matchedMaster.unit : 'g';

  const mKg = ocrText.match(/(\d+(?:\.\d+)?)\s*kg\b/i);
  const mG = ocrText.match(/(\d+(?:\.\d+)?)\s*(?:g|gm|grams?)\b/i);
  const mMl = ocrText.match(/(\d+(?:\.\d+)?)\s*(?:ml|ltr|l)\b/i);
  if (mKg) { qty = parseFloat(mKg[1]) * 1000; unit = 'g'; }
  else if (mG) { qty = parseFloat(mG[1]); unit = 'g'; }
  else if (mMl) {
    const v = parseFloat(mMl[1]);
    qty = /ml/i.test(mMl[0]) ? v : v * 1000;
    unit = 'ml';
  }

  let validUpto = '';
  const mIso = ocrText.match(/(202\d[-/]\d{2}[-/]\d{2})/);
  const mDmy = ocrText.match(/(\d{2})[-/](\d{2})[-/](202\d)/);
  if (mIso) validUpto = mIso[1].replace(/\//g, '-');
  else if (mDmy) validUpto = `${mDmy[3]}-${mDmy[2]}-${mDmy[1]}`;

  return {
    item_name: itemName,
    category,
    quantity: qty,
    unit,
    valid_upto: validUpto,
    notes: ocrText ? 'Extracted via Grocery OCR Scanner — verify quantity & Valid Upto date' : 'Photo attached — enter Item Name, Quantity & Valid Upto date',
    _source: 'ocr-grocery-scanner'
  };
}
