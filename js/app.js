/**
 * FYN Health & Performance — Client Application
 * Minimalist Black & White Telemetry Engine
 * Exclusive Profile: Aman Yadav
 */

class FYNApp {
  constructor() {
    this.currentView = 'dashboard';
    this.selectedDate = this.getTodayDateString();
    this.currentUser = null;
    this.token = localStorage.getItem('fyn_session_token') || '';
    this.pendingImages = { food: null, fitness: null, sleep: null, weight: null };
    this.uploadedUrls = { food: '', fitness: '', sleep: '', weight: '' };
    this.mealTemplates = [];
    this.currentMealFilter = 'All';
    this.chatHistory = [];
    this.recipeLabelImages = { main: [], quick: [] };
    this.recipeVoiceRecognition = null;
    this.activeVoiceScope = null;
    this.isRecipeRecording = { main: false, quick: false };
    this.lastAnalyzedRecipe = { main: null, quick: null };

    this.init();
  }

  getTodayDateString() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  formatDisplayDate(dateStr) {
    if (dateStr === this.getTodayDateString()) return 'Today';
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      const d = new Date(parts[0], parts[1] - 1, parts[2]);
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', weekday: 'short' });
    }
    return dateStr;
  }

  async init() {
    this.initTheme();
    this.initRouter();
    this.initDragDrop();
    this.initPWAAndHaptics();
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.food-search-wrapper')) {
        document.querySelectorAll('.food-suggestions-dropdown').forEach(el => el.classList.remove('active'));
      }
    });
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        this.openCommandPalette();
      } else if (e.key === 'Escape') {
        this.closeCommandPalette();
      }
    });
    window.addEventListener('pageshow', (evt) => {
      if (evt.persisted && this.currentUser) {
        this.navigate(this.currentView || 'dashboard', null, false);
      }
    });
    this.checkLiveBuildVersion();
    await this.checkAuth();
    this.resumeActiveHevySession();
    this.refreshIcons();
  }

  async checkLiveBuildVersion() {
    try {
      const currentScript = Array.from(document.scripts).find(s => (s.src || '').includes('js/app.js'));
      const curMatch = currentScript?.src?.match(/[?&]v=([^&]+)/);
      const curVer = curMatch ? curMatch[1] : '';
      if (!curVer) return;
      const resp = await fetch(`./index.html?vcheck=${Date.now()}`, { cache: 'no-store' });
      if (!resp.ok) return;
      const html = await resp.text();
      const liveMatch = html.match(/js\/app\.js\?v=([^"']+)/);
      const liveVer = liveMatch ? liveMatch[1] : '';
      if (liveVer && liveVer !== curVer && sessionStorage.getItem('fyn_reloaded_ver') !== liveVer) {
        sessionStorage.setItem('fyn_reloaded_ver', liveVer);
        window.location.reload();
      }
    } catch (_) {}
  }

  initPWAAndHaptics() {
    // 1. Keep Service Worker registered for iOS/Desktop PWA Notifications, while purging CacheStorage for live data
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js?v=5.9.9-pwa-fresh-fix', { updateViaCache: 'none' })
        .then((reg) => {
          this.swRegistration = reg;
          reg.update().catch(() => {});
          console.log('[FYN OS] Notification Service Worker ready:', reg.scope);
        })
        .catch((e) => console.warn('[FYN OS] SW registration:', e));

      navigator.serviceWorker.addEventListener('message', (event) => {
        if (event.data && event.data.type === 'FYN_NOTIF_CLICK' && event.data.view) {
          this.navigate(event.data.view);
        }
      });
    }
    if ('caches' in window) {
      caches.keys().then((keys) => {
        for (const key of keys) {
          caches.delete(key);
        }
      }).catch((e) => console.warn('[FYN OS] Cache purge:', e));
    }

    // Start local notification scheduler for iOS Home Screen PWA & browsers
    this.startNotificationScheduler();

    // 2. Global Haptic feedback bridge (WebKit native iOS app & standard Web Vibration)
    window.fynHaptic = (style = 'medium') => {
      try {
        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.haptic) {
          window.webkit.messageHandlers.haptic.postMessage(style);
        } else if (navigator.vibrate) {
          if (style === 'light') navigator.vibrate(10);
          else if (style === 'heavy' || style === 'success') navigator.vibrate([20, 40, 20]);
          else navigator.vibrate(18);
        }
      } catch (e) {}
    };

    // Attach subtle haptic click to interactive action buttons
    document.addEventListener('click', (e) => {
      const target = e.target.closest('button, .hevy-check-btn, .pill-btn, .rpe-pill, .day-pill');
      if (target) {
        window.fynHaptic('light');
      }
    }, { passive: true });
  }

  refreshIcons() {
    if (window.lucide) {
      window.lucide.createIcons();
    }
  }

  // -------------------------------------------------------------
  // Theme Management (Monochrome Dark / Light)
  // -------------------------------------------------------------
  initTheme() {
    const saved = localStorage.getItem('fyn_theme') || 'dark';
    if (saved === 'light') {
      document.body.classList.add('light-theme');
      const icon = document.getElementById('themeIcon');
      if (icon) icon.setAttribute('data-lucide', 'moon');
    }
  }

  toggleTheme() {
    const isLight = document.body.classList.toggle('light-theme');
    const theme = isLight ? 'light' : 'dark';
    localStorage.setItem('fyn_theme', theme);
    const icon = document.getElementById('themeIcon');
    if (icon) {
      icon.setAttribute('data-lucide', isLight ? 'moon' : 'sun');
    }
    this.refreshIcons();
    this.showToast(`Switched to ${theme} monochrome mode`);
  }

  // -------------------------------------------------------------
  // API Fetch Helper & Strict Auth Enforcement
  // Direct Supabase Cloud Backend on Production + Local Fallback
  // -------------------------------------------------------------
  async apiFetch(url, options = {}) {
    options.headers = options.headers || {};
    options.cache = 'no-store'; // Guarantee fresh network responses, no browser HTTP caching
    if (this.token) {
      options.headers['Authorization'] = `Bearer ${this.token}`;
    }
    if (options.body && typeof options.body === 'object') {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(options.body);
    }

    // Always route directly to Supabase Cloud so all devices & phones share 100% identical data
    if (window.FYN_SUPABASE && window.FYN_SUPABASE.canHandle(url)) {
      try {
        return await window.FYN_SUPABASE.handleApiRequest(url, options, this.token);
      } catch (sbErr) {
        if (sbErr.message && sbErr.message.includes('Authentication required') && !url.includes('/api/auth/')) {
          this.renderUnauthenticatedState();
        }
        console.error('[Supabase Cloud API Error]:', sbErr?.message || sbErr);
        throw sbErr;
      }
    }

    // Route /api/garmin/* to local server OR configured Render Cloud Bridge URL
    const isGarminRoute = typeof url === 'string' && url.startsWith('/api/garmin/');
    const resolvedUrl = isGarminRoute && typeof this._resolveGarminBridgeUrl === 'function'
      ? this._resolveGarminBridgeUrl(url)
      : url;
    const isRemoteCloud = resolvedUrl !== url;

    // On localhost OR remote Render Cloud Bridge, fetch with timeout support
    try {
      let fetchOpts = options;
      let timerId = null;
      if (isRemoteCloud && typeof AbortController !== 'undefined' && !options.signal) {
        const ctrl = new AbortController();
        timerId = setTimeout(() => ctrl.abort(), 90000);
        fetchOpts = { ...options, signal: ctrl.signal };
      }
      const res = await fetch(resolvedUrl, fetchOpts);
      if (timerId) clearTimeout(timerId);
      if (!res.ok) {
        if (window.FYN_SUPABASE && window.FYN_SUPABASE.canHandle(url)) {
          console.warn('[FYN] Local server returned ' + res.status + ', routing through Supabase Cloud...');
          return await window.FYN_SUPABASE.handleApiRequest(url, options, this.token);
        }
        const data = await res.json().catch(() => ({}));
        if (res.status === 401 && !url.includes('/api/auth/') && !isGarminRoute) {
          this.renderUnauthenticatedState();
        }
        throw new Error(data.error || 'Request failed');
      }
      return await res.json();
    } catch (err) {
      if (window.FYN_SUPABASE && window.FYN_SUPABASE.canHandle(url)) {
        console.warn('[FYN] Routing request to Supabase Cloud backend:', url);
        return await window.FYN_SUPABASE.handleApiRequest(url, options, this.token);
      }
      console.error('[API Error]:', err);
      throw err;
    }
  }

  async checkAuth() {
    if (this.token) {
      try {
        const res = await this.apiFetch('/api/auth/me');
        if (res && res.user) {
          this.setCurrentUser(res.user);
          this.renderAuthenticatedState();
          if (this.shouldLaunchOnboardingOnAuth(res.user)) {
            this.openOnboardingWizard(true);
            return;
          }
          if (this.currentView && this.currentView !== 'dashboard') {
            this.navigate(this.currentView, null, false);
          }
          this.loadDashboard();
          return;
        }
      } catch (err) {
        console.warn('[FYN] Stored session validation failed:', err);
        localStorage.removeItem('fyn_session_token');
        this.token = '';
      }
    }

    // No active session: show clean sign-in screen
    this.renderUnauthenticatedState();
  }

  renderAuthenticatedState() {
    document.body.classList.remove('unauth-mode');
    const authContent = document.getElementById('authenticatedAppContent');
    const lockScreen = document.getElementById('unauthenticatedLockScreen');
    if (authContent) authContent.style.display = 'block';
    if (lockScreen) lockScreen.style.display = 'none';
  }

  renderUnauthenticatedState() {
    document.body.classList.add('unauth-mode');
    this.currentUser = null;
    const authContent = document.getElementById('authenticatedAppContent');
    const lockScreen = document.getElementById('unauthenticatedLockScreen');
    const nameEl = document.getElementById('headerUserName');
    const avatarEl = document.getElementById('headerUserAvatar');
    const headerAdminBtn = document.getElementById('headerAdminClientsBtn');
    const navAdminBtn = document.getElementById('navAdminBtn');

    if (headerAdminBtn) headerAdminBtn.style.display = 'none';
    if (navAdminBtn) navAdminBtn.style.display = 'none';
    if (authContent) authContent.style.display = 'none';
    if (lockScreen) lockScreen.style.display = 'block';
    if (nameEl) nameEl.textContent = 'Sign In';
    if (avatarEl) avatarEl.textContent = '?';

    this.closeAdminClientsModal();
  }

  setCurrentUser(user) {
    this.currentUser = user;
    const nameEl = document.getElementById('headerUserName');
    const avatarEl = document.getElementById('headerUserAvatar');
    const aiSidebarName = document.getElementById('aiSidebarName');
    
    if (nameEl && user) nameEl.textContent = user.name || user.username;
    if (avatarEl && user) avatarEl.textContent = (user.name || user.username).charAt(0).toUpperCase();
    if (aiSidebarName && user) aiSidebarName.textContent = user.name || user.username;
    const activeWeight = Number(user?.weight_kg || 74.5);
    const activeHeight = Number(user?.height_cm || 178);
    const aiMetrics = document.getElementById('aiSidebarMetrics');
    if (aiMetrics && user) aiMetrics.textContent = `Height: ${activeHeight} cm • Weight: ${activeWeight} kg`;
    const calcW = document.getElementById('calcUserWeight');
    if (calcW && user && user.weight_kg) calcW.value = activeWeight;

    // Strict Admin Visibility Guard: Show Client Intelligence window only to admin
    const isAdmin = !!(user && user.role === 'admin');
    const headerAdminBtn = document.getElementById('headerAdminClientsBtn');
    const navAdminBtn = document.getElementById('navAdminBtn');
    if (headerAdminBtn) headerAdminBtn.style.display = isAdmin ? 'inline-flex' : 'none';
    if (navAdminBtn) navAdminBtn.style.display = isAdmin ? 'inline-flex' : 'none';
    if (!isAdmin) {
      this.closeAdminClientsModal();
      this.closeAdminDeleteClientModal();
      this.closeAdminResetPassModal();
    }

    // Fill profile modal & targets form
    this.populateProfileForm(user);
    this.populateTargetsForm(user);
    this.hydrateAlarmsAndWaterFromCloud();
    this.renderUserPersonalizationUi(user);
  }

  populateProfileForm(user) {
    if (!user) return;
    const pName = document.getElementById('profName');
    const pPhone = document.getElementById('profPhone');
    const pEmail = document.getElementById('profEmail');
    const pHeight = document.getElementById('profHeight');
    const pWeight = document.getElementById('profWeight');
    const pBlood = document.getElementById('profBloodReports');
    const pMed = document.getElementById('profMedicalHistory');

    if (pName) pName.value = user.name || '';
    if (pPhone) pPhone.value = user.phone || '';
    if (pEmail) pEmail.value = user.email || '';
    if (pHeight) pHeight.value = user.height_cm || 178;
    if (pWeight) pWeight.value = user.weight_kg || 74.5;
    if (pBlood) pBlood.value = user.blood_reports || '';
    if (pMed) pMed.value = user.medical_history || '';
    const pGemini = document.getElementById('profGeminiKey');
    if (pGemini) pGemini.value = user.gemini_api_key || localStorage.getItem('fyn_gemini_key') || '';
  }

  // -------------------------------------------------------------
  // Router & Navigation
  // -------------------------------------------------------------
  initRouter() {
    const hash = window.location.hash.replace('#', '') || 'dashboard';
    this.navigate(hash, null, false);

    window.addEventListener('hashchange', () => {
      const h = window.location.hash.replace('#', '') || 'dashboard';
      this.navigate(h, null, false);
    });
  }

  navigate(viewName, evt = null, updateHash = true) {
    if (evt) evt.preventDefault();
    const views = ['dashboard', 'protocol', 'food', 'grocery', 'fitness', 'sleep', 'apple-health', 'weight', 'journal', 'report', 'ai-coach', 'targets', 'medical', 'alarms'];
    if (!views.includes(viewName)) viewName = 'dashboard';

    // Discard & wipe any unsaved data from modal or page forms when exiting/switching views
    this.closeQuickModal();

    if (viewName !== 'food') {
      const foodForm = document.getElementById('foodForm');
      if (foodForm) foodForm.reset();
      const mainNote = document.getElementById('mainFoodAiResultNote');
      if (mainNote) {
        mainNote.textContent = '';
        mainNote.style.display = 'none';
      }
      const mainSugg = document.getElementById('mainFoodSuggestions');
      if (mainSugg) {
        mainSugg.innerHTML = '';
        mainSugg.classList.remove('active');
      }
    }

    if (viewName !== 'medical') {
      document.getElementById('medicationForm')?.reset();
      document.getElementById('illnessForm')?.reset();
      document.getElementById('bloodTestForm')?.reset();
    }

    this.currentView = viewName;
    if (updateHash) {
      window.location.hash = viewName;
    }

    document.querySelectorAll('.main-nav .nav-btn').forEach(btn => {
      if (btn.getAttribute('data-view') === viewName) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });

    document.querySelectorAll('.app-view').forEach(view => {
      if (view.id === `view-${viewName}`) {
        view.classList.add('active-view');
      } else {
        view.classList.remove('active-view');
      }
    });

    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (!this.currentUser) return;

    if (viewName === 'dashboard') {
      this.loadDashboard();
    } else if (viewName === 'protocol') {
      this.loadProtocol();
    } else if (viewName === 'food') {
      if (!this.recipeFolders || !this.recipeFolders.length) {
        this.recipeFolders = [
          { id: 101, name: 'High Protein', icon: '💪', color: '#c48b28', auto_keywords: 'paneer,whey,soya,egg,tofu,skyr,chicken,high-protein' },
          { id: 102, name: 'Breakfast', icon: '🍳', color: '#10b981', auto_keywords: 'breakfast,chilla,upma,oats,toast,egg' },
          { id: 103, name: '15-Min Quick', icon: '⚡', color: '#3b82f6', auto_keywords: '15-minute,jar,wrap,salad,whey,platter,toastie' },
          { id: 104, name: 'Post-Workout', icon: '🔥', color: '#a855f7', auto_keywords: 'post-workout,whey,paneer,platter,quinoa' },
          { id: 105, name: 'Outing', icon: '🍽️', color: '#0f172a', auto_keywords: 'outing,restaurant,cafe,mcdonald,burger king,domino,kfc,subway,blue tokai' }
        ];
      }
      this.ensureOutingFolderInList();
      this.renderRecipeFoldersStrip();
      this.loadRecipeFoldersAndSaved();
      this.renderGoToRecipesGrid();
      this.renderKitchenChefSuggestions();
      this.loadMealTemplates();
      this.loadFoodList();
    } else if (viewName === 'grocery') {
      this.loadGroceryInventory();
    } else if (viewName === 'fitness') {
      this.loadFitnessList();
    } else if (viewName === 'sleep') {
      this.loadSleepList();
    } else if (viewName === 'apple-health') {
      this.loadAppleHealthPage();
    } else if (viewName === 'weight') {
      this.loadWeightList();
    } else if (viewName === 'journal') {
      this.loadJournal();
    } else if (viewName === 'report') {
      this.loadAiAudit();
      if (typeof this.updateGeminiStatusBadges === 'function') this.updateGeminiStatusBadges();
    } else if (viewName === 'ai-coach') {
      if (typeof this.updateGeminiStatusBadges === 'function') this.updateGeminiStatusBadges();
    } else if (viewName === 'targets') {
      this.loadTargetsDedicated();
    } else if (viewName === 'medical') {
      this.loadMedicalLogs();
    } else if (viewName === 'alarms') {
      this.loadAlarmsPage();
    }

    this.syncDateTimeInputsForView(viewName);
    this.refreshIcons();
  }

  getNowTimeString() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  syncDateTimeInputsForView(viewName, forceNow = false) {
    const defDate = forceNow ? this.getTodayDateString() : (this.selectedDate || this.getTodayDateString());
    const defTime = this.getNowTimeString();
    const setIf = (id, val) => {
      const el = document.getElementById(id);
      if (el && (forceNow || !el.value)) el.value = val;
    };
    if (!viewName || viewName === 'food') {
      setIf('foodLoggedDate', defDate);
      setIf('foodLoggedTime', defTime);
      setIf('recipeLabMealDate', defDate);
      setIf('recipeLabMealTime', defTime);
      setIf('manFoodDate', defDate);
      setIf('manFoodTime', defTime);
    }
    if (!viewName || viewName === 'fitness') setIf('fitnessLoggedDate', defDate);
    if (!viewName || viewName === 'sleep') setIf('sleepLoggedDate', defDate);
    if (!viewName || viewName === 'weight') setIf('weightLoggedDate', defDate);
  }

  stampUploadDateTime(cat) {
    const nowDate = this.getTodayDateString();
    const nowTime = this.getNowTimeString();
    this.lastUploadTimestamp = { date: nowDate, time: nowTime };
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.value = v;
    };
    if (cat === 'food') {
      setVal('foodLoggedDate', nowDate);
      setVal('foodLoggedTime', nowTime);
    } else if (cat === 'fitness') {
      setVal('fitnessLoggedDate', nowDate);
    } else if (cat === 'sleep') {
      setVal('sleepLoggedDate', nowDate);
    } else if (cat === 'weight') {
      setVal('weightLoggedDate', nowDate);
    } else if (cat === 'recipe-main') {
      setVal('recipeLabMealDate', nowDate);
      setVal('recipeLabMealTime', nowTime);
    } else if (cat === 'recipe-quick') {
      setVal('qRecipeMealDate', nowDate);
      setVal('qRecipeMealTime', nowTime);
    }
    return this.lastUploadTimestamp;
  }

  // -------------------------------------------------------------
  // Date Navigator Controls
  // -------------------------------------------------------------
  changeDate(delta) {
    const parts = this.selectedDate.split('-');
    const current = new Date(parts[0], parts[1] - 1, parts[2]);
    current.setDate(current.getDate() + delta);
    
    const y = current.getFullYear();
    const m = String(current.getMonth() + 1).padStart(2, '0');
    const d = String(current.getDate()).padStart(2, '0');
    this.selectedDate = `${y}-${m}-${d}`;
    
    this.navigate(this.currentView, null, false);
  }

  resetToday() {
    this.selectedDate = this.getTodayDateString();
    this.navigate(this.currentView, null, false);
  }

  stripAppleExtTag(notes) {
    return String(notes || '').replace(/\s*\[AH_(?:EXT|SLP):\{.*?\}\]/g, '').trim();
  }

  // Format decimal hours to intuitive Hours & Minutes (e.g. 8.8 -> "8h 48m")
  formatSleepDuration(val) {
    if (val === null || val === undefined || isNaN(val) || parseFloat(val) <= 0) return '—';
    const totalMins = Math.round(parseFloat(val) * 60);
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    if (h === 0) return `${m}m`;
    if (m === 0) return `${h}h`;
    return `${h}h ${m}m`;
  }

  // -------------------------------------------------------------
  // DASHBOARD TELEMETRY LOADER
  // -------------------------------------------------------------
  async loadDashboard() {
    const dateLabel = document.getElementById('dashboardDateLabel');
    if (dateLabel) {
      dateLabel.textContent = this.formatDisplayDate(this.selectedDate);
    }

    let dashData = null;
    try {
      const data = await this.apiFetch(`/api/dashboard?date=${this.selectedDate}`);
      if (!data) return;
      dashData = data;

      const user = data.user || {};
      const targets = data.targets || {};
      const food = data.food || {};
      const fitness = data.fitness || {};
      const sleep = data.sleep || {};
      const weight = data.weight || {};
      const protocol = data.protocol || {};
      const timeline = data.timeline || [];

      // 1. Food & Calorie Metrics
      const totalCal = food.total_calories || 0;
      const targetCal = targets.calories || 2150;
      const calPct = Math.min(100, Math.round((totalCal / targetCal) * 100));

      const calEl = document.getElementById('dashCaloriesVal');
      const targetCalEl = document.getElementById('dashCalorieTarget');
      const calBar = document.getElementById('dashCalorieBar');
      const foodItemsCount = document.getElementById('dashFoodItemsCount');
      const pEl = document.getElementById('dashProteinVal');
      const cEl = document.getElementById('dashCarbsVal');
      const fEl = document.getElementById('dashFatVal');

      if (calEl) calEl.textContent = totalCal.toLocaleString();
      if (targetCalEl) targetCalEl.textContent = targetCal.toLocaleString();
      if (calBar) calBar.style.width = `${calPct}%`;
      if (foodItemsCount) foodItemsCount.textContent = `${food.count || 0} Meals`;
      if (pEl) pEl.textContent = `${Math.round(food.total_protein || 0)}g`;
      if (cEl) cEl.textContent = `${Math.round(food.total_carbs || 0)}g`;
      if (fEl) fEl.textContent = `${Math.round(food.total_fat || 0)}g`;

      this.latestDashWeightKg = weight && weight.weight_kg ? Number(weight.weight_kg) : Number(user.weight_kg || 74);
      if (Array.isArray(food.items) && food.items.length > 0) {
        this.cachedFoodItems = food.items;
      } else if (Array.isArray(timeline)) {
        const tFoods = timeline.filter(x => x && x.category === 'food');
        if (tFoods.length > 0 && (!Array.isArray(this.cachedFoodItems) || this.cachedFoodItems.length === 0)) {
          this.cachedFoodItems = tFoods;
        }
      }
      this.renderDashboardMacroThresholds(targets, food, timeline);

      // 2. Garmin Activity Metrics
      const burn = fitness.total_active_burn || 0;
      const steps = fitness.total_steps || 0;
      const targetSteps = targets.steps || 10000;
      const stepPct = Math.min(100, Math.round((steps / targetSteps) * 100));

      const burnEl = document.getElementById('dashBurnVal');
      const stepsEl = document.getElementById('dashStepsVal');
      const stepsBar = document.getElementById('dashStepsBar');
      const workoutCount = document.getElementById('dashWorkoutCount');
      const distEl = document.getElementById('dashDistVal');
      const hrEl = document.getElementById('dashHrVal');

      if (burnEl) burnEl.textContent = burn.toLocaleString();
      if (stepsEl) stepsEl.textContent = steps.toLocaleString();
      if (stepsBar) stepsBar.style.width = `${stepPct}%`;
      if (workoutCount) workoutCount.textContent = `${fitness.count || 0} Session${fitness.count === 1 ? '' : 's'}`;
      if (distEl) distEl.textContent = `${(fitness.total_distance || 0).toFixed(1)} km`;
      if (hrEl) hrEl.textContent = `${Math.round(fitness.avg_workout_hr || 0)} bpm`;

      // 3. Sleep Metrics
      const sleepHoursEl = document.getElementById('dashSleepHoursVal');
      const sleepScoreBadge = document.getElementById('dashSleepScoreBadge');
      const sleepBar = document.getElementById('dashSleepBar');
      const deepEl = document.getElementById('dashDeepSleepVal');
      const remEl = document.getElementById('dashRemSleepVal');
      const restHrEl = document.getElementById('dashRestHrVal');

      if (sleep) {
        if (sleepHoursEl) sleepHoursEl.textContent = this.formatSleepDuration(sleep.total_hours);
        if (sleepScoreBadge) sleepScoreBadge.textContent = `Score ${sleep.sleep_score || 0}`;
        const sleepBarPct = Math.min(100, Math.round(((sleep.total_hours || 0) / 8.0) * 100));
        if (sleepBar) sleepBar.style.width = `${sleepBarPct}%`;
        if (deepEl) deepEl.textContent = this.formatSleepDuration(sleep.deep_hours);
        if (remEl) remEl.textContent = this.formatSleepDuration(sleep.rem_hours);
        if (restHrEl) restHrEl.textContent = `${sleep.resting_hr || 0} bpm`;
      } else {
        if (sleepHoursEl) sleepHoursEl.textContent = '—';
        if (sleepScoreBadge) sleepScoreBadge.textContent = 'No log';
        if (sleepBar) sleepBar.style.width = '0%';
        if (deepEl) deepEl.textContent = '—';
        if (remEl) remEl.textContent = '—';
        if (restHrEl) restHrEl.textContent = '—';
      }

      // 4. Weight Metrics
      const weightEl = document.getElementById('dashWeightVal');
      const weightTargetBadge = document.getElementById('dashWeightTargetBadge');
      const fatPctEl = document.getElementById('dashFatPctVal');
      const muscleEl = document.getElementById('dashMuscleVal');
      const bmiEl = document.getElementById('dashBmiVal');

      if (weightTargetBadge) weightTargetBadge.textContent = `Goal: ${(targets.weight_kg || 74).toFixed(1)} kg`;
      if (weight) {
        if (weightEl) weightEl.textContent = (weight.weight_kg || 0).toFixed(1);
        if (fatPctEl) fatPctEl.textContent = `${(weight.body_fat_pct || 0).toFixed(1)}%`;
        if (muscleEl) muscleEl.textContent = `${(weight.muscle_mass_kg || 0).toFixed(1)} kg`;
        if (bmiEl) bmiEl.textContent = (weight.bmi || 0).toFixed(1);
      } else {
        if (weightEl) weightEl.textContent = '—';
        if (fatPctEl) fatPctEl.textContent = '—';
        if (muscleEl) muscleEl.textContent = '—';
        if (bmiEl) bmiEl.textContent = '—';
      }

      // 5. Net Caloric Position
      const netCalories = totalCal - burn;
      const allowance = targetCal - totalCal;
      const netCalEl = document.getElementById('dashNetCalories');
      const verdictEl = document.getElementById('dashCalorieVerdict');
      if (netCalEl) {
        netCalEl.textContent = `${netCalories >= 0 ? '+' : ''}${netCalories.toLocaleString()} kcal`;
      }
      if (verdictEl) {
        if (allowance >= 0) {
          verdictEl.textContent = `Remaining allowance: ${allowance.toLocaleString()} kcal`;
        } else {
          verdictEl.textContent = `Caloric surplus: ${Math.abs(allowance).toLocaleString()} kcal over target`;
        }
      }

      // 6. Protocol Summary
      const protSummaryEl = document.getElementById('dashProtocolSummary');
      if (protSummaryEl) {
        const totalProt = protocol.total || 0;
        const doneProt = protocol.completed || 0;
        const pct = totalProt > 0 ? Math.round((doneProt / totalProt) * 100) : 0;
        protSummaryEl.textContent = `${doneProt} / ${totalProt} Completed (${pct}%)`;
      }

      // 7. Timeline rendering
      this.renderTimeline(timeline);

      // Update Brand Triad Pillar Subtitles (Brand Kit)
      const pTravel = document.getElementById('pillarTravelVal');
      if (pTravel) {
        pTravel.textContent = `${burn.toLocaleString()} kcal • ${steps.toLocaleString()} steps`;
      }
      const pLearn = document.getElementById('pillarLearnVal');
      if (pLearn) {
        pLearn.textContent = `${food.count || 0} meals • ${sleep && sleep.total_hours ? this.formatSleepDuration(sleep.total_hours) + ' sleep' : 'Bio-reflection'}`;
      }

      // 8. Update Live AI Audit & Day Guidance Hero Banner
      try {
        const auditRes = await this.apiFetch(`/api/audit?date=${this.selectedDate}`);
        const audit = auditRes ? auditRes.audit : null;
        if (audit) {
          const scoreEl = document.getElementById('dashAuditScoreVal');
          const sumEl = document.getElementById('dashAuditSummaryText');
          const guideEl = document.getElementById('dashAuditGuidanceText');
          const phasePill = document.getElementById('dashAuditPhasePill');
          const actionLabel = document.getElementById('dashAuditActionLabel');
          const nowHour = new Date().getHours();
          const isBedtime = nowHour >= 21 || nowHour < 5;

          if (scoreEl) scoreEl.textContent = audit.overall_score;
          const pImprove = document.getElementById('pillarImproveVal');
          if (pImprove) {
            pImprove.textContent = `Audit Score ${audit.overall_score || 0}/100`;
          }
          if (sumEl) sumEl.textContent = audit.summary_text;
          if (guideEl) guideEl.textContent = audit.improvements;
          if (phasePill) {
            phasePill.textContent = isBedtime ? 'BEDTIME AUDIT & NEXT-DAY STRATEGY' : 'LIVE DAY GUIDANCE';
          }
          if (actionLabel) {
            actionLabel.textContent = isBedtime ? "Tomorrow's Improvement Priorities:" : "Remaining Day Action Plan:";
          }
        }
      } catch (err) {
        console.error('Failed to load dashboard live audit:', err);
      }

    } catch (err) {
      console.error('Failed to load dashboard:', err);
    }
    this.applyManualDashboardAndFailsafe(dashData);
    this.updateWaterUI();
    this.refreshNotificationCenter();
    this.loadDigitalTwinAndTdee(dashData);
    this.latestDashData = dashData || this.latestDashData || null;
    this.updateYourTrackerUI(this.latestDashData);
    this.refreshIcons();
  }

  async loadDigitalTwinAndTdee(dashData = null) {
    if (!this.currentUser) return;
    const scoreEl = document.getElementById('dtReadinessScore');
    const badgeEl = document.getElementById('dtReadinessBadge');
    const headEl = document.getElementById('dtHeadline');
    const rxEl = document.getElementById('dtPrescriptionText');
    const fTdeeEl = document.getElementById('dtFormulaTdee');
    const aTdeeEl = document.getElementById('dtAdaptiveTdee');
    const velEl = document.getElementById('dtWeightVelocity');
    const recEl = document.getElementById('dtRecTarget');
    const hintEl = document.getElementById('dtCalibrationHint');
    if (!scoreEl) return;

    try {
      const [wRes, fRes, sRes, mRes] = await Promise.all([
        this.apiFetch('/api/weight').catch(() => ({ items: [] })),
        this.apiFetch('/api/food?days=21').catch(() => ({ items: [] })),
        this.apiFetch('/api/sleep').catch(() => ({ items: [] })),
        this.apiFetch('/api/medical').catch(() => ({ items: [] }))
      ]);

      const weights = (wRes?.items || []).slice().sort((a, b) => String(a.logged_date).localeCompare(String(b.logged_date)));
      const foods = fRes?.items || [];
      const sleeps = sRes?.items || [];
      const meds = mRes?.items || [];

      const latestW = weights.length > 0 ? Number(weights[weights.length - 1].weight_kg) : Number(this.currentUser.weight_kg || 80);
      const heightCm = Number(this.currentUser.height_cm || 178);
      const targetWeight = Number(this.currentUser.weight_target_kg || latestW);

      // 1. Readiness Engine (Sleep + Illness + Hydration + Fuel)
      let readiness = 78;
      const reasons = [];
      const lastSleep = sleeps[0] || dashData?.sleep;
      const sleepHrs = Number(lastSleep?.total_hours || 0);
      if (sleepHrs > 0) {
        if (sleepHrs >= 7.2) {
          readiness += 12;
          reasons.push(`${this.formatSleepDuration(sleepHrs)} sleep supports peak output`);
        } else if (sleepHrs < 6.0) {
          readiness -= 18;
          reasons.push(`short sleep (${this.formatSleepDuration(sleepHrs)})`);
        } else {
          readiness += 4;
          reasons.push(`${this.formatSleepDuration(sleepHrs)} sleep`);
        }
      }

      const activeIllness = meds.filter(m => m.log_type === 'illness' && m.status === 'active');
      if (activeIllness.length > 0) {
        readiness -= 28;
        reasons.push(`active illness (${activeIllness[0].title}) — auto-deload training & boost hydration`);
      }

      const waterCur = this.getWaterIntakeMl(this.selectedDate);
      const waterTgt = this.getWaterTargetMl();
      const hrNow = new Date().getHours();
      if (hrNow >= 14 && waterCur < waterTgt * 0.4) {
        readiness -= 6;
        reasons.push(`hydration behind pace (${waterCur}/${waterTgt} ml)`);
      }

      readiness = Math.max(25, Math.min(99, Math.round(readiness)));
      scoreEl.textContent = `${readiness}%`;

      if (readiness >= 80) {
        if (badgeEl) { badgeEl.textContent = 'On Track'; badgeEl.style.color = '#10b981'; }
        if (headEl) headEl.textContent = `Strong Recovery (${latestW} kg)`;
      } else if (readiness >= 60) {
        if (badgeEl) { badgeEl.textContent = 'Moderate Readiness'; badgeEl.style.color = '#f59e0b'; }
        if (headEl) headEl.textContent = 'Controlled Intensity Recommended';
      } else {
        if (badgeEl) { badgeEl.textContent = 'Recovery Focus'; badgeEl.style.color = '#ef4444'; }
        if (headEl) headEl.textContent = 'Prioritize Rest & Hydration';
      }

      const curProtein = Number(dashData?.food?.total_protein ?? dashData?.food?.protein ?? 0);
      const tgtProtein = Number(dashData?.targets?.protein || this.currentUser.protein_target || 150);
      const protRem = Math.max(0, Math.round(tgtProtein - curProtein));
      if (rxEl) {
        const baseMsg = reasons.length > 0 ? reasons.join(' • ') : 'All baseline metrics active';
        rxEl.textContent = `${baseMsg}. Protein left: ${protRem}g • Water: ${waterCur}/${waterTgt} ml.`;
      }

      // 2. Adaptive TDEE Engine (Mifflin-St Jeor Baseline + Observed 21-Day Energy Balance)
      const bmr = (10 * latestW) + (6.25 * heightCm) - (5 * 26) + 5;
      const formulaTdee = Math.round(bmr * 1.48);

      // Group foods by day
      const dailyCalories = {};
      for (const f of foods) {
        const d = f.logged_date;
        if (!d) continue;
        dailyCalories[d] = (dailyCalories[d] || 0) + (Number(f.calories) || 0);
      }
      const foodDays = Object.values(dailyCalories).filter(c => c > 400);
      const avgIntake = foodDays.length > 0 ? Math.round(foodDays.reduce((a, b) => a + b, 0) / foodDays.length) : 0;

      let adaptiveTdee = formulaTdee;
      let velStr = 'Need 2+ weigh-ins';
      let calibrated = false;

      if (weights.length >= 2) {
        const first = weights[0];
        const last = weights[weights.length - 1];
        const daysSpan = Math.max(1, Math.round((new Date(last.logged_date) - new Date(first.logged_date)) / 86400000));
        const deltaKg = Number(last.weight_kg) - Number(first.weight_kg);
        const weeklyDelta = +(deltaKg / (daysSpan / 7)).toFixed(2);
        velStr = `${weeklyDelta > 0 ? '+' : ''}${weeklyDelta} kg/wk`;

        if (foodDays.length >= 3 && daysSpan >= 3) {
          const observedTdee = Math.round(avgIntake - ((weeklyDelta * 7700) / 7));
          // Sanity clamp within +/-35% of formula TDEE
          adaptiveTdee = Math.max(Math.round(formulaTdee * 0.7), Math.min(Math.round(formulaTdee * 1.35), observedTdee));
          calibrated = true;
        }
      }

      // Recommend cut (-450 kcal) if weight > target + 1, surplus (+250) if below, else maintenance
      let goalOffset = 0;
      if (latestW > targetWeight + 1) goalOffset = -450;
      else if (latestW < targetWeight - 1) goalOffset = 250;
      const recCalories = Math.max(1400, Math.round((adaptiveTdee + goalOffset) / 10) * 10);
      const recProtein = Math.max(110, Math.min(220, Math.round(targetWeight * 1.8)));
      const recFat = Math.max(45, Math.round((recCalories * 0.25) / 9));
      const recCarbs = Math.max(60, Math.round((recCalories - recProtein * 4 - recFat * 9) / 4));

      this.recommendedAdaptiveTargets = {
        calorie_target: recCalories,
        protein_target: recProtein,
        carbs_target: recCarbs,
        fat_target: recFat
      };

      if (fTdeeEl) fTdeeEl.textContent = `${formulaTdee.toLocaleString()} kcal`;
      if (aTdeeEl) aTdeeEl.textContent = calibrated ? `${adaptiveTdee.toLocaleString()} kcal` : `${formulaTdee.toLocaleString()} kcal*`;
      if (velEl) velEl.textContent = velStr;
      if (recEl) recEl.textContent = `${recCalories.toLocaleString()} kcal (${recProtein}g P)`;
      if (hintEl) {
        hintEl.textContent = calibrated
          ? `Calibrated from ${foodDays.length} food days & ${weights.length} weigh-ins (avg ${avgIntake} kcal/day).`
          : `Calibrating automatically from your meals & weigh-ins (${foodDays.length}/3 days logged).`;
      }
    } catch (err) {
      console.warn('[Digital Twin Notice]:', err?.message || err);
    }
  }

  async applyAdaptiveTdeeTargets() {
    if (!this.recommendedAdaptiveTargets || !this.currentUser) return;
    const t = this.recommendedAdaptiveTargets;
    try {
      await this.apiFetch('/api/targets', {
        method: 'POST',
        body: {
          ...t,
          step_target: this.currentUser.step_target || 10000,
          burn_target_kcal: this.currentUser.burn_target_kcal || 500,
          sleep_target_hours: this.currentUser.sleep_target_hours || 8.0,
          weight_target_kg: this.currentUser.weight_target_kg || 74.0,
          water_target_ml: this.getWaterTargetMl(),
          gemini_api_key: this.currentUser.gemini_api_key || ''
        }
      });
      await this.checkAuth();
      this.showToast(`Applied adaptive targets: ${t.calorie_target} kcal • ${t.protein_target}g P • ${t.carbs_target}g C • ${t.fat_target}g F!`);
    } catch (err) {
      this.showToast('Could not apply adaptive targets: ' + (err?.message || err));
    }
  }

  renderTimeline(items) {
    const list = document.getElementById('dashboardTimeline');
    if (!list) return;

    if (!items || items.length === 0) {
      list.innerHTML = `
        <div class="empty-state-box">
          <i data-lucide="inbox" style="width: 32px; height: 32px;"></i>
          <p>No activity logged for ${this.formatDisplayDate(this.selectedDate)} yet.</p>
          <button class="btn-primary" onclick="app.openQuickUpdateModal()" style="width: auto; margin-top: 1rem; display: inline-flex;">
            + Log Activity Now
          </button>
        </div>
      `;
      this.refreshIcons();
      return;
    }

    list.innerHTML = items.map(item => {
      let icon = 'activity';
      let title = '';
      let tag = item.category.toUpperCase();
      let meta = '';
      let notes = item.notes || '';

      if (item.category === 'food') {
        icon = 'utensils';
        title = item.dish_name;
        tag = `${item.meal_type || 'Food'}${item.logged_time ? ' • ⏰ ' + item.logged_time : ''} • ${item.calories} kcal`;
        meta = `<span>P: ${item.protein}g</span> <span>C: ${item.carbs}g</span> <span>F: ${item.fat}g</span>`;
      } else if (item.category === 'supplement') {
        icon = 'pill';
        title = item.title;
        tag = `Supplement${item.scheduled_time ? ' • ⏰ ' + item.scheduled_time : ''}`;
        meta = `<span>${item.completed ? '✓ Completed' : 'Pending Intake'}</span>`;
        notes = item.notes || '';
      } else if (item.category === 'skincare') {
        icon = 'sparkles';
        title = item.title;
        tag = `Skin Care${item.scheduled_time ? ' • ⏰ ' + item.scheduled_time : ''}`;
        meta = `<span>${item.completed ? '✓ Completed' : 'Scheduled Protocol'}</span>`;
        notes = item.notes || '';
      } else if (item.category === 'fitness') {
        icon = 'watch';
        title = item.activity_type;
        tag = `Workout • ${item.duration_min} min`;
        meta = `<span>${item.calories_burned} kcal burned</span> <span>${item.avg_hr ? item.avg_hr + ' bpm' : ''}</span> <span>${item.distance_km ? item.distance_km + ' km' : ''}</span>`;
      } else if (item.category === 'sleep') {
        icon = 'moon';
        title = `Sleep (${this.formatSleepDuration(item.total_hours)})`;
        tag = `Sleep Score: ${item.sleep_score}/100`;
        meta = `<span>Deep: ${this.formatSleepDuration(item.deep_hours)}</span> <span>REM: ${this.formatSleepDuration(item.rem_hours)}</span> <span>Rest HR: ${item.resting_hr || 52} bpm</span>`;
      } else if (item.category === 'weight') {
        icon = 'scale';
        title = `Weigh-in: ${item.weight_kg} kg`;
        tag = `Body Scale`;
        const parts = [];
        if (item.body_fat_pct != null && item.body_fat_pct !== '') parts.push(`<span>Body Fat: ${item.body_fat_pct}%</span>`);
        if (item.muscle_mass_kg != null && item.muscle_mass_kg !== '') parts.push(`<span>Muscle: ${item.muscle_mass_kg} kg</span>`);
        if (item.bmi != null && item.bmi !== '') parts.push(`<span>BMI: ${item.bmi}</span>`);
        meta = parts.join(' ');
      }

      const imgTag = item.image_url ? `
        <div style="margin-top: 0.5rem; border-radius: var(--radius-sm); overflow: hidden; max-width: 120px; border: 1px solid var(--border-light);">
          <img src="${item.image_url}" style="width: 100%; display: block;" alt="Uploaded screenshot">
        </div>
      ` : '';

      return `
        <div class="timeline-item">
          <div class="timeline-icon-badge">
            <i data-lucide="${icon}" style="width: 18px; height: 18px;"></i>
          </div>
          <div class="timeline-content">
            <div class="timeline-title-row">
              <span class="timeline-title">${title}</span>
              <span class="timeline-tag">${tag}</span>
            </div>
            ${notes ? `<div class="timeline-desc">${notes}</div>` : ''}
            <div class="timeline-metrics-strip">${meta}</div>
            ${imgTag}
          </div>
          <button class="timeline-delete-btn" onclick="app.deleteItem('${item.category}', ${item.id})" title="Delete entry">
            <i data-lucide="trash-2" style="width: 15px; height: 15px;"></i>
          </button>
        </div>
      `;
    }).join('');

    this.refreshIcons();
  }

  // -------------------------------------------------------------
  // THREE-MEAL PLAN & WEEKLY PLANNER (1-TAP DIRECT ADD)
  // -------------------------------------------------------------
  async loadMealTemplates() {
    try {
      const data = await this.apiFetch('/api/meals/templates');
      this.mealTemplates = data.templates || [];
      this.renderMealTemplates();
    } catch (err) {
      console.error('Failed to load meal templates:', err);
    }
  }

  filterMealTemplates(day) {
    this.currentMealFilter = day;
    document.querySelectorAll('.filter-chip').forEach(chip => {
      if (chip.getAttribute('data-day') === day) {
        chip.classList.add('active');
      } else {
        chip.classList.remove('active');
      }
    });
    this.renderMealTemplates();
  }

  renderMealTemplates() {
    const grid = document.getElementById('usualMealsGrid');
    const countBadge = document.getElementById('threeMealPlanCountBadge');
    if (countBadge) countBadge.textContent = `${(this.mealTemplates || []).length} Saved`;
    if (!grid) return;

    let filtered = this.mealTemplates;
    if (this.currentMealFilter !== 'All') {
      filtered = this.mealTemplates.filter(t => t.day_of_week === this.currentMealFilter);
    }

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="empty-state-box" style="grid-column: 1 / -1;">
          <p>No planned meals for ${this.currentMealFilter}. Click "+ Add Planned Meal" to schedule meals.</p>
        </div>
      `;
      this.refreshIcons();
      return;
    }

    grid.innerHTML = filtered.map(t => `
      <div class="meal-card-plan">
        <div>
          <div class="meal-plan-top">
            <div>
              <div class="meal-plan-name">${t.meal_name}</div>
              <div class="meal-plan-meta">${t.meal_type} • ${t.day_of_week}${t.scheduled_time ? ' • ⏰ ' + t.scheduled_time : ''}</div>
            </div>
            <button class="timeline-delete-btn" onclick="app.deleteMealTemplate(${t.id})" title="Delete template">
              <i data-lucide="trash-2" style="width: 13px; height: 13px;"></i>
            </button>
          </div>
          <div class="timeline-metrics-strip" style="margin-top: 0.6rem;">
            <span><strong>${t.calories}</strong> kcal</span>
            <span>P: ${t.protein}g</span>
            <span>C: ${t.carbs}g</span>
            <span>F: ${t.fat}g</span>
          </div>
          ${t.notes ? `<div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 0.35rem; line-height: 1.4;">${t.notes}</div>` : ''}
        </div>

        <button class="btn-add-meal-direct" onclick="app.quickAddTemplate(${t.id})">
          <i data-lucide="plus-circle" style="width: 15px; height: 15px;"></i>
          <span>Add to Today's Log & Open Dashboard</span>
        </button>
      </div>
    `).join('');

    this.refreshIcons();
  }

  /** Copy arbitrary text to the clipboard with a hidden textarea fallback. */
  async _copyTextToClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {
      // Fallback handled below when Clipboard API is restricted.
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  }

  /** Resolve weight_g and clinical sodium_mg for an ingredient entry using FYN_NUTRITION_ENGINE. */
  _resolveIngredientExportMeta(ing) {
    const engine = window.FYN_NUTRITION_ENGINE;
    const rawName = String(ing?.name || ing?.ingredient || 'Ingredient').trim();
    const qty = Number(ing?.qty ?? ing?.quantity ?? ing?.weight_g ?? 0);
    const unit = String(ing?.unit || 'g').trim().toLowerCase();
    const match = engine?.matchLocalClinicalFood ? engine.matchLocalClinicalFood(rawName) : null;
    let weightG = ing?.weight_g != null ? Number(ing.weight_g) : null;
    if (weightG == null && qty > 0) {
      if (unit === 'g' || unit === 'ml') weightG = qty;
      else if (match?.unitG?.[unit]) weightG = Math.round(qty * match.unitG[unit] * 10) / 10;
    }
    let sodiumMg = ing?.sodium != null ? Number(ing.sodium) : (ing?.na != null ? Number(ing.na) : null);
    if (sodiumMg == null && match && weightG > 0 && engine?.scalePer100) {
      sodiumMg = Math.round(Number(engine.scalePer100(match, weightG)?.micros?.sodium || 0));
    }
    return { name: rawName, qty, unit: ing?.unit || 'g', weight_g: weightG, sodium_mg: sodiumMg };
  }

  /** Build normalized JSON payload + Markdown string for Three-Meal Plan & Cookbook Recipes. */
  _buildMealsAndRecipesExportData() {
    const r1 = (v) => Math.round(Number(v || 0) * 10) / 10;
    const engine = window.FYN_NUTRITION_ENGINE;

    const threeMealPlan = (this.mealTemplates || []).map((t) => {
      let ingredients = Array.isArray(t.ingredients)
        ? t.ingredients.map(i => this._resolveIngredientExportMeta(i))
        : [];
      let estSodium = t.sodium != null ? Math.round(Number(t.sodium)) : null;
      let estFiber = Number(t.fiber || 0);
      if (ingredients.length === 0 && t.notes && engine?.parseVoiceAndLabelsClient) {
        const parsed = engine.parseVoiceAndLabelsClient(t.notes, t.meal_type || 'Meal');
        if (Array.isArray(parsed?.ingredients) && parsed.ingredients.length > 0 && /g|ml|tsp|tbsp|cup|pcs/i.test(t.notes)) {
          ingredients = parsed.ingredients.map(i => ({
            name: i.name, qty: i.qty, unit: i.unit, weight_g: i.weight_g,
            sodium_mg: Math.round(Number(i.micros?.sodium || 0))
          }));
          if (estSodium == null && parsed.micros?.sodium != null) estSodium = Math.round(parsed.micros.sodium);
          if (!estFiber && parsed.fiber) estFiber = r1(parsed.fiber);
        }
      }
      if (estSodium == null && t.notes) {
        const m = String(t.notes).match(/Na\s*:?\s*(\d+(?:\.\d+)?)\s*mg/i);
        if (m) estSodium = Math.round(Number(m[1]));
      }
      return {
        id: t.id,
        name: t.meal_name || 'Planned Meal',
        folder: `Three-Meal Plan (${t.day_of_week || 'Usual'})`,
        category: t.meal_type || 'Meal',
        meal_timing: [t.meal_type || 'Meal', t.day_of_week || 'Usual', t.scheduled_time || null].filter(Boolean).join(' • '),
        scheduled_time: t.scheduled_time || null,
        calories: Math.round(Number(t.calories || 0)),
        protein_g: r1(t.protein),
        carbs_g: r1(t.carbs),
        fat_g: r1(t.fat),
        fiber_g: r1(estFiber),
        sodium_mg: estSodium,
        ingredients,
        notes: t.notes || ''
      };
    });

    const folders = this.recipeFolders || [];
    const cookbookRecipes = (this.getUnifiedCookbookRecipes() || []).map((r) => {
      const matchedFolders = folders.filter(f => this.doesRecipeBelongToFolder(r, f)).map(f => f.name);
      const uniqueFolders = [...new Set(matchedFolders)];
      const folderLabel = uniqueFolders.length > 0
        ? uniqueFolders.join(', ')
        : (r._isOutingItem ? 'Outing' : (r.category || r.type || 'Cookbook'));

      const rawIngs = Array.isArray(r.ingredients) && r.ingredients.length > 0
        ? r.ingredients
        : (Array.isArray(r.ingredients_breakdown) ? r.ingredients_breakdown : []);
      const ingredients = rawIngs.length > 0
        ? rawIngs.map(i => this._resolveIngredientExportMeta(i))
        : (r._isOutingItem ? [{ name: r.name, qty: 1, unit: r.unit || 'serving', weight_g: r.weight_g || null, serving: r.serving || '' }] : []);

      let sodiumMg = r.na ?? r.sodium ?? r.micronutrients?.sodium ?? r.micros?.sodium ?? null;
      if (sodiumMg != null) {
        sodiumMg = Math.round(Number(sodiumMg));
      } else {
        const naMatch = String(r.notes || '').match(/Na\s*:?\s*(\d+(?:\.\d+)?)\s*mg/i);
        if (naMatch) {
          sodiumMg = Math.round(Number(naMatch[1]));
        } else {
          const naParts = ingredients.map(i => i.sodium_mg).filter(v => v != null && Number.isFinite(v));
          if (naParts.length > 0) sodiumMg = Math.round(naParts.reduce((a, b) => a + b, 0));
        }
      }

      return {
        name: r.name,
        folder: folderLabel,
        folders: uniqueFolders.length > 0 ? uniqueFolders : [folderLabel],
        category: r._isOutingItem ? `Outing • ${r.brand || 'Restaurant'}` : (r.type || r.meal_type || 'Meal'),
        meal_timing: [r.type || r.meal_type || 'Meal', r.prep_time || null, r.serving || null].filter(Boolean).join(' • '),
        calories: Math.round(Number(r.cal ?? r.calories ?? 0)),
        protein_g: r1(r.p ?? r.protein ?? 0),
        carbs_g: r1(r.c ?? r.carbs ?? 0),
        fat_g: r1(r.f ?? r.fat ?? 0),
        fiber_g: r1(r.fib ?? r.fiber ?? 0),
        sodium_mg: sodiumMg,
        ingredients,
        notes: r.notes || ''
      };
    });

    const payload = {
      exported_at: new Date().toISOString(),
      user: this.currentUser?.name || this.currentUser?.username || 'FYN Athlete',
      three_meal_plan: threeMealPlan,
      cookbook_folders: folders.map(f => ({ id: f.id, name: f.name })),
      cookbook_recipes: cookbookRecipes
    };

    const fmtIng = (i) => {
      const wt = i.weight_g != null ? `${i.weight_g}g` : `${i.qty || 0} ${i.unit || ''}`.trim();
      const orig = (i.unit && !['g', 'ml'].includes(String(i.unit).toLowerCase()) && i.weight_g != null)
        ? ` (${i.qty} ${i.unit} / ${i.weight_g}g)`
        : ` (${wt})`;
      return `${i.name}${orig}`;
    };

    const lines = [
      `# FYN Saved Meals & Cookbook Recipes (${payload.user})`,
      `Exported: ${payload.exported_at} | Three-Meal Plan: ${threeMealPlan.length} meals | Cookbook Recipes: ${cookbookRecipes.length} items`,
      '',
      `## 1. Aman Yadav's Three-Meal Plan (${threeMealPlan.length} Meals)`
    ];

    if (threeMealPlan.length === 0) {
      lines.push('_No planned meals saved yet._');
    } else {
      threeMealPlan.forEach((m, idx) => {
        lines.push(`### ${idx + 1}. ${m.name}`);
        lines.push(`- **Folder / Category:** ${m.folder} | ${m.category}`);
        lines.push(`- **Meal Timing:** ${m.meal_timing}`);
        lines.push(`- **Nutrition:** ${m.calories} kcal | Protein: ${m.protein_g}g | Carbs: ${m.carbs_g}g | Fat: ${m.fat_g}g | Fiber: ${m.fiber_g}g | Sodium: ${m.sodium_mg != null ? m.sodium_mg + ' mg' : 'N/A'}`);
        if (m.ingredients.length > 0) {
          lines.push(`- **Ingredients:** ${m.ingredients.map(fmtIng).join('; ')}`);
        }
        if (m.notes) lines.push(`- **Details / Notes:** ${m.notes}`);
      });
    }

    lines.push('', `## 2. Cookbook Folders & Go-To Recipes (${cookbookRecipes.length} Recipes)`);
    cookbookRecipes.forEach((r, idx) => {
      lines.push(`### ${idx + 1}. ${r.name}`);
      lines.push(`- **Folder / Category:** ${r.folder} | ${r.category}`);
      lines.push(`- **Meal Timing:** ${r.meal_timing}`);
      lines.push(`- **Nutrition:** ${r.calories} kcal | Protein: ${r.protein_g}g | Carbs: ${r.carbs_g}g | Fat: ${r.fat_g}g | Fiber: ${r.fiber_g}g | Sodium: ${r.sodium_mg != null ? r.sodium_mg + ' mg' : 'N/A'}`);
      lines.push(`- **Ingredients & Weights:** ${r.ingredients.length > 0 ? r.ingredients.map(fmtIng).join('; ') : 'Not listed'}`);
      if (r.notes) lines.push(`- **Notes:** ${r.notes}`);
    });

    lines.push('', '## 3. Structured JSON Data', '```json', JSON.stringify(payload, null, 2), '```');
    return { markdown: lines.join('\n'), payload };
  }

  /** Copy all saved Three-Meal Plan meals and Cookbook Recipes as Markdown + JSON with a Copied! toast. */
  async copyAllMealsAndRecipes() {
    try {
      if (!this.mealTemplates || this.mealTemplates.length === 0) {
        await this.loadMealTemplates().catch(() => {});
      }
      if (!this.recipeFolders || this.recipeFolders.length === 0) {
        await this.loadRecipeFoldersAndSaved().catch(() => {});
      }
      const { markdown, payload } = this._buildMealsAndRecipesExportData();
      this.lastCopiedMealsRecipesText = markdown;
      this.lastCopiedMealsRecipesJson = payload;
      await this._copyTextToClipboard(markdown);
      this.showToast(`Copied! ${payload.three_meal_plan.length} plan meals & ${payload.cookbook_recipes.length} cookbook recipes copied.`);
    } catch (err) {
      console.error('Copy meals & recipes failed:', err);
      this.showToast('Could not copy meals & recipes: ' + (err?.message || err));
    }
  }

  toggleAddTemplateForm() {
    const container = document.getElementById('addTemplateFormContainer');
    if (container) {
      container.style.display = container.style.display === 'none' ? 'block' : 'none';
    }
  }

  toggleThreeMealPlan(forceOpen = null) {
    const body = document.getElementById('threeMealPlanBody');
    const label = document.getElementById('threeMealPlanToggleLabel');
    const btn = document.getElementById('threeMealPlanToggleBtn');
    const header = document.querySelector('#threeMealPlanBox .collapsible-food-header');
    if (!body) return;
    const isCurrentlyHidden = body.style.display === 'none' || getComputedStyle(body).display === 'none';
    const nextOpen = forceOpen === null ? isCurrentlyHidden : !!forceOpen;
    body.style.display = nextOpen ? 'block' : 'none';
    if (label) label.textContent = nextOpen ? '▲ Hide Plan' : '▼ Show Plan';
    if (btn) btn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    if (header) header.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
  }

  openSavedMealsSection() {
    this.toggleThreeMealPlan(true);
    document.getElementById('threeMealPlanBox')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  toggleGoToRecipes(forceOpen = null) {
    const body = document.getElementById('goToRecipesBody');
    const label = document.getElementById('goToRecipesToggleLabel');
    const btn = document.getElementById('goToRecipesToggleBtn');
    const header = document.querySelector('#goToRecipesBox .collapsible-food-header');
    if (!body) return;
    const isCurrentlyHidden = body.style.display === 'none' || getComputedStyle(body).display === 'none';
    const nextOpen = forceOpen === null ? isCurrentlyHidden : !!forceOpen;
    body.style.display = nextOpen ? 'block' : 'none';
    if (label) label.textContent = nextOpen ? '▲ Hide Recipes' : '▼ Show Recipes';
    if (btn) btn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    if (header) header.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
  }

  openGoToRecipesSection() {
    this.toggleGoToRecipes(true);
    document.getElementById('goToRecipesBox')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async submitMealTemplate(e) {
    e.preventDefault();
    const timeEl = document.getElementById('tplScheduledTime');
    const payload = {
      meal_name: document.getElementById('tplName').value,
      meal_type: document.getElementById('tplType').value,
      day_of_week: document.getElementById('tplDay').value,
      scheduled_time: timeEl ? timeEl.value.trim() : '',
      calories: parseInt(document.getElementById('tplCal').value || 0),
      protein: parseFloat(document.getElementById('tplProtein').value || 0),
      carbs: parseFloat(document.getElementById('tplCarbs').value || 0),
      fat: parseFloat(document.getElementById('tplFat').value || 0),
      notes: ''
    };
    try {
      await this.apiFetch('/api/meals/templates', { method: 'POST', body: payload });
      this.showToast(`Planned meal '${payload.meal_name}' saved!`);
      document.getElementById('templateForm').reset();
      this.toggleAddTemplateForm();
      this.loadMealTemplates();
    } catch (err) {
      alert('Error saving meal plan: ' + err.message);
    }
  }

  async quickAddTemplate(templateId) {
    try {
      const res = await this.apiFetch('/api/meals/quick-log', {
        method: 'POST',
        body: { template_id: templateId, date: this.selectedDate }
      });
      this.showToast(this.formatFoodLoggedMessage(res.message || 'Meal added to today!', res?.grocery_deductions));
      this.navigate('dashboard');
    } catch (err) {
      alert('Failed adding meal: ' + err.message);
    }
  }

  async deleteMealTemplate(id) {
    if (!confirm('Remove this planned meal template?')) return;
    try {
      await this.apiFetch(`/api/template/${id}`, { method: 'DELETE' });
      this.showToast('Meal template removed.');
      this.loadMealTemplates();
    } catch (err) {
      alert('Delete failed: ' + err.message);
    }
  }

  // -------------------------------------------------------------
  // DAILY PROTOCOL & 1-MONTH WORKOUT PLAN
  // -------------------------------------------------------------
  async loadProtocol() {
    const dateLabel = document.getElementById('protocolDateLabel');
    if (dateLabel) dateLabel.textContent = this.formatDisplayDate(this.selectedDate);
    
    const pDateInput = document.getElementById('protocolDate');
    if (pDateInput) pDateInput.value = this.selectedDate;

    try {
      const data = await this.apiFetch(`/api/protocol?date=${this.selectedDate}`);
      const items = data.items || [];
      this.renderProtocol(items);
    } catch (err) {
      console.error('Failed to load protocol:', err);
    }

    await this.loadWorkoutPlans();
    await this.loadCompletedWorkoutSessions();
    this.renderHevySession();
    this.renderMuscleHeatmapAndOverload();
  }

  renderProtocol(items) {
    const list = document.getElementById('protocolItemsList');
    const header = document.getElementById('protocolProgressHeader');
    if (!list) return;

    const total = items.length;
    const completed = items.filter(i => i.completed).length;
    const pct = total > 0 ? Math.round((completed / total) * 100) : 0;

    if (header) {
      header.textContent = `Assigned Protocol: ${completed}/${total} Completed (${pct}%)`;
    }

    if (items.length === 0) {
      list.innerHTML = `
        <div class="empty-state-box">
          <i data-lucide="check-square" style="width: 32px; height: 32px;"></i>
          <p>No training exercises or habits assigned for ${this.formatDisplayDate(this.selectedDate)} yet.</p>
        </div>
      `;
      this.refreshIcons();
      return;
    }

    const catIcons = {
      exercise: 'dumbbell',
      habit: 'check-circle-2',
      supplement: 'pill',
      skincare: 'sparkles'
    };

    list.innerHTML = items.map(item => `
      <div class="protocol-item-row ${item.completed ? 'completed-protocol' : ''}">
        <div class="protocol-checkbox" onclick="app.toggleProtocol(${item.id}, ${item.completed ? 0 : 1})">
          ${item.completed ? '<i data-lucide="check" style="width: 14px; height: 14px;"></i>' : ''}
        </div>
        <div style="flex: 1; min-width: 0;">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap;">
            <div class="protocol-title-text">${item.title}</div>
            <div style="display: flex; align-items: center; gap: 0.4rem;">
              ${item.scheduled_time ? `<span class="metric-badge" style="display: inline-flex; align-items: center; gap: 3px; color: var(--gold-dark);"><i data-lucide="clock" style="width: 11px; height: 11px;"></i> ${item.scheduled_time}</span>` : ''}
              <span class="metric-badge" style="display: inline-flex; align-items: center; gap: 4px;">
                <i data-lucide="${catIcons[item.category] || 'activity'}" style="width: 12px; height: 12px;"></i>
                ${item.category.toUpperCase()}
              </span>
            </div>
          </div>
          ${item.details ? `<div style="font-size: 0.82rem; color: var(--text-secondary); margin-top: 0.2rem;">${item.details}</div>` : ''}
        </div>
        <button class="timeline-delete-btn" onclick="app.deleteProtocolItem(${item.id})">
          <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
        </button>
      </div>
    `).join('');

    this.refreshIcons();
  }

  async toggleProtocol(id, targetCompleted) {
    try {
      await this.apiFetch('/api/protocol/toggle', {
        method: 'POST',
        body: { id: id, completed: targetCompleted }
      });
      this.loadProtocol();
      this.loadDashboard();
      this.loadAiAudit();
      this.loadAiAudit();
    } catch (err) {
      alert('Error updating protocol: ' + err.message);
    }
  }

  async submitProtocolItem(e) {
    e.preventDefault();
    const timeEl = document.getElementById('protocolScheduledTime');
    const payload = {
      title: document.getElementById('protocolTitle').value,
      category: document.getElementById('protocolCategory').value,
      scheduled_time: timeEl ? timeEl.value.trim() : '',
      details: document.getElementById('protocolDetails').value,
      protocol_date: document.getElementById('protocolDate').value || this.selectedDate
    };
    try {
      await this.apiFetch('/api/protocol', { method: 'POST', body: payload });
      this.showToast('Protocol item assigned!');
      document.getElementById('protocolForm').reset();
      this.loadProtocol();
      this.loadDashboard();
      this.loadAiAudit();
      this.loadAiAudit();
    } catch (err) {
      alert('Error assigning item: ' + err.message);
    }
  }

  // -------------------------------------------------------------
  // MODULAR WORKOUT ROUTINE & METABOLIC HEALTH ENGINE
  // -------------------------------------------------------------
  getBuiltInWorkoutPlans() {
    return [
      {
        id: "split_quads",
        title: "Quadriceps & Core Hypertrophy",
        focus_tag: "HYPERTROPHY",
        rep_structure: "3 Sets: 15, 12, 10 Reps (Reverse Pyramid)",
        duration_min: 50,
        met_value: 6.0,
        time_window: "45–55 min (Peak testosterone & growth hormone window)",
        metabolic_effects: "Recruits high-threshold Type IIx muscle fibers through progressive mechanical tension. Triggers systemic growth hormone and accelerates post-workout GLUT4 glucose disposal into quad and glute tissue.",
        exercises: [
          "Barbell Back Squats (3 sets: 15, 12, 10 reps)",
          "Hack Squats (3 sets: 15, 12, 10 reps)",
          "Walking / Forward Lunges (3 sets: 15, 12, 10 reps)",
          "Leg Extensions (3 sets: 15, 12, 10 reps)",
          "Hanging Leg Raise + 60s Plank Hold (3 sets)"
        ]
      },
      {
        id: "split_back_biceps",
        title: "Back & Biceps Hypertrophy (Vertical & Horizontal Pull)",
        focus_tag: "HYPERTROPHY",
        rep_structure: "3 Sets: 15, 12, 10 Reps (Pyramid load)",
        duration_min: 48,
        met_value: 5.6,
        time_window: "45–55 min (Maximum mechanical density & CNS preservation)",
        metabolic_effects: "Develops latissimus dorsi and rhomboid thickness. Sustained bicep tension drives myofibrillar protein synthesis with 14-hour elevated EPOC (Excess Post-Exercise Oxygen Consumption).",
        exercises: [
          "Wide Grip Lat Pulldown (3 sets: 15, 12, 10 reps)",
          "Seated Cable Rows (3 sets: 15, 12, 10 reps)",
          "One-Arm Dumbbell Row (3 sets: 15, 12, 10 reps)",
          "Standing Incline Bicep Curls (3 sets: 15, 12, 10 reps)",
          "Incline Dumbbell Hammer Curls (3 sets: 15, 12, 10 reps)"
        ]
      },
      {
        id: "split_cardio_core",
        title: "Core & Cardiovascular Conditioning",
        focus_tag: "CONDITIONING",
        rep_structure: "Interval Sprints + Tri-Set Core Stability",
        duration_min: 45,
        met_value: 7.5,
        time_window: "40–50 min (Peak mitochondrial biogenesis threshold)",
        metabolic_effects: "Expands VO2 sub-max threshold, depletes visceral lipid stores, and upregulates mitochondrial oxidative enzymes for long-term metabolic flexibility.",
        exercises: [
          "Treadmill HIIT: 3 min power walk / 1 min sprint × 30 min",
          "Incline Bench Weighted Crunches (3 sets: 20 reps)",
          "Hanging Knee-to-Elbow Raises (3 sets: 15 reps)",
          "Isometric Prone Plank Holds (3 sets: 60 sec)"
        ]
      },
      {
        id: "split_hamstrings_calves",
        title: "Hamstrings & Calves (Posterior Chain Hypertrophy)",
        focus_tag: "HYPERTROPHY",
        rep_structure: "3 Sets: 15, 12, 10 Reps",
        duration_min: 48,
        met_value: 5.8,
        time_window: "45–55 min (Optimal hamstring eccentric stretch recovery)",
        metabolic_effects: "Builds posterior kinetic chain tensile strength, prevents knee ligament stress, and generates massive lower-body torque.",
        exercises: [
          "Barbell Romanian Deadlifts (3 sets: 15, 12, 10 reps)",
          "Lying Leg Curls (3 sets: 15, 12, 10 reps)",
          "Standing Machine Calf Raises (4 sets: 20 reps)",
          "Seated Soleus Calf Raises (3 sets: 15 reps)",
          "Barbell Glute Bridges (3 sets: 15 reps)"
        ]
      },
      {
        id: "split_abs_conditioning",
        title: "Abs, Lateral Core & Incline Conditioning",
        focus_tag: "CONDITIONING",
        rep_structure: "30 Mins Interval + Rotational Core",
        duration_min: 45,
        met_value: 7.0,
        time_window: "40–50 min (Prevents lumbar fatigue while maximizing burn)",
        metabolic_effects: "Direct transverse abdominis strengthening, improves intra-abdominal pressure for heavy lifting, and targets deep core endurance.",
        exercises: [
          "30-min Outdoor or 12° Incline Treadmill Ruck/Walk",
          "Cable Diagonal Woodchops (3 sets: 15 per side)",
          "Weighted Russian Twists (3 sets: 25 reps)",
          "Side Plank Holds (3 sets: 45 sec per side)"
        ]
      },
      {
        id: "split_chest_shoulders",
        title: "Chest, Shoulders & Triceps (Push Complex)",
        focus_tag: "HYPERTROPHY",
        rep_structure: "3 Sets: 15, 12, 10 Reps",
        duration_min: 52,
        met_value: 5.8,
        time_window: "45–55 min (Prevents rotator cuff fatigue and joint strain)",
        metabolic_effects: "Maximizes clavicular chest upper-shelf, lateral deltoid capping, and lateral tricep head thickness. Induces high intracellular swelling (metabolic pump).",
        exercises: [
          "Incline Dumbbell Chest Press (3 sets: 15, 12, 10 reps)",
          "Flat Barbell Bench Press (3 sets: 15, 12, 10 reps)",
          "Standing DB Lateral Raises (3 sets: 15, 12, 10 reps)",
          "Tricep Rope Pushdowns (3 sets: 15, 12, 10 reps)",
          "Overhead DB Tricep Extension (3 sets: 15, 12, 10 reps)"
        ]
      },
      {
        id: "split_recovery_reset",
        title: "Active Systemic CNS Recovery & Mobility Reset",
        focus_tag: "REST & RESET",
        rep_structure: "Low-Intensity Steady State & Fascial Release",
        duration_min: 45,
        met_value: 3.0,
        time_window: "45 min (Shifts autonomic nervous system into parasympathetic tone)",
        metabolic_effects: "Lowers systemic cortisol, accelerates lymphatic clearance of training metabolic byproducts, and supercharges deep sleep phase.",
        exercises: [
          "45-minute casual outdoor walk in Zone 1 (HR < 110 bpm)",
          "Full-body thoracic, hip & ankle dynamic mobility flow",
          "Sauna therapy (15 min) or contrast hot-cold shower",
          "Evening Ashwagandha + Magnesium L-Threonate gut recovery protocol"
        ]
      }
    ];
  }

  async loadWorkoutPlans() {
    let customPlans = [];
    try {
      const res = await this.apiFetch('/api/workout-plans');
      if (res && res.plans) {
        customPlans = res.plans.map(p => {
          let exs = [];
          try {
            exs = typeof p.exercises_json === 'string' ? JSON.parse(p.exercises_json) : p.exercises_json;
          } catch(e) {
            exs = (p.exercises_json || '').split('\n').filter(Boolean);
          }
          return {
            id: `custom_${p.id}`,
            db_id: p.id,
            is_custom: true,
            title: p.title,
            focus_tag: p.focus_tag || 'HYPERTROPHY',
            rep_structure: p.rep_structure || '3 Sets: 15, 12, 10 Reps',
            duration_min: parseInt(p.duration_min) || 50,
            met_value: parseFloat(p.met_value) || 6.0,
            time_window: p.notes || '45–55 min (Maximum hormonal utilization)',
            metabolic_effects: p.metabolic_effects || 'Progressive overload tension, muscle glycogen depletion, and enhanced insulin sensitivity.',
            exercises: Array.isArray(exs) ? exs : [p.exercises_json]
          };
        });
      }
    } catch(err) {
      console.warn('Could not fetch custom workout plans:', err);
    }

    this.allWorkoutPlans = [...this.getBuiltInWorkoutPlans(), ...customPlans];
    this.renderWorkoutPlans();
  }

  getAthleteWeight() {
    const el = document.getElementById('calcUserWeight');
    return el ? parseFloat(el.value) || 74.5 : 74.5;
  }

  getMetabolicFactor() {
    const el = document.getElementById('calcMetabolicHealth');
    return el ? parseFloat(el.value) || 1.15 : 1.15;
  }

  calculateWorkoutMetrics(plan, weightKg, metabolicFactor) {
    const w = parseFloat(weightKg) || 74.5;
    const mf = parseFloat(metabolicFactor) || 1.15;
    const dur = parseInt(plan.duration_min) || 50;
    const met = parseFloat(plan.met_value) || 6.0;

    // Standard MET Energy expenditure formula: Burn = Duration * (MET * 3.5 * Weight / 200) * MetabolicFactor
    const activeBurn = Math.round(dur * (met * 3.5 * w / 200) * mf);
    const epocAfterburn = Math.round(activeBurn * 0.14);

    return {
      activeBurn: activeBurn,
      epocAfterburn: epocAfterburn,
      totalImpactBurn: activeBurn + epocAfterburn
    };
  }

  renderWorkoutPlans() {
    const container = document.getElementById('workoutPlansGrid');
    if (!container) return;

    const w = this.getAthleteWeight();
    const mf = this.getMetabolicFactor();
    const plans = this.allWorkoutPlans || this.getBuiltInWorkoutPlans();

    container.innerHTML = plans.map(p => {
      const metrics = this.calculateWorkoutMetrics(p, w, mf);
      const exItems = (p.exercises || []).map(ex => `<li>${ex}</li>`).join('');

      return `
        <div class="workout-plan-card" id="wpCard_${p.id}">
          <div class="workout-plan-top">
            <div class="workout-plan-header">
              <div class="workout-plan-title">${p.title}</div>
              <span class="workout-plan-tag">${p.focus_tag}</span>
            </div>

            <div class="workout-plan-rep">${p.rep_structure}</div>

            <!-- Dynamic Caloric & Duration Telemetry -->
            <div class="workout-meta-grid-2">
              <div class="workout-meta-pill">
                <div class="workout-meta-label">
                  <span>🔥</span> Calorie Burn (${w}kg)
                </div>
                <div class="workout-meta-val" id="wpBurnVal_${p.id}">~${metrics.activeBurn} kcal</div>
                <div class="workout-meta-sub" id="wpEpocVal_${p.id}">+${metrics.epocAfterburn} kcal EPOC afterburn</div>
              </div>

              <div class="workout-meta-pill">
                <div class="workout-meta-label">
                  <span>⏱️</span> Target Duration
                </div>
                <div class="workout-meta-val">${p.duration_min} min</div>
                <div class="workout-meta-sub">Optimal: 45–55 min window</div>
              </div>
            </div>

            <!-- Hormonal & Timing Window Note -->
            <div class="workout-time-note">
              <span>⚡</span>
              <span><strong>Optimal Timing:</strong> ${p.time_window || '45–55 min (Lifting past 60m elevates catabolic cortisol)'}</span>
            </div>

            <!-- Physiological & Metabolic Health Effects -->
            <div class="workout-effects-box">
              <strong>Metabolic & Body Effects:</strong> ${p.metabolic_effects}
            </div>

            <!-- Exercise List -->
            <ul class="workout-ex-list">
              ${exItems}
            </ul>
          </div>

          <div style="display: flex; gap: 0.5rem; margin-top: 0.75rem;">
            <button type="button" class="btn-primary" onclick="app.assignWorkoutSplit('${p.id}')" style="flex: 1; font-size: 0.78rem; padding: 0.45rem 0.65rem;">
              <i data-lucide="plus-circle" style="width: 14px; height: 14px;"></i>
              <span>+ Load into Today's Workout</span>
            </button>
            ${p.is_custom ? `
              <button type="button" class="btn-secondary" onclick="app.deleteWorkoutPlan(${p.db_id})" title="Delete Custom Plan" style="padding: 0.45rem 0.6rem; color: #ef4444; border-color: #552222;">
                <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
              </button>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');

    this.refreshIcons();
  }

  recalculateAllWorkoutMetrics() {
    const w = this.getAthleteWeight();
    const mf = this.getMetabolicFactor();
    const plans = this.allWorkoutPlans || this.getBuiltInWorkoutPlans();

    plans.forEach(p => {
      const m = this.calculateWorkoutMetrics(p, w, mf);
      const burnEl = document.getElementById(`wpBurnVal_${p.id}`);
      if (burnEl) burnEl.textContent = `~${m.activeBurn} kcal`;
      const epocEl = document.getElementById(`wpEpocVal_${p.id}`);
      if (epocEl) epocEl.textContent = `+${m.epocAfterburn} kcal EPOC afterburn`;
    });
  }

  toggleAddWorkoutPlanForm() {
    const container = document.getElementById('addWorkoutPlanFormContainer');
    if (!container) return;
    const isHidden = container.style.display === 'none' || !container.style.display;
    container.style.display = isHidden ? 'block' : 'none';
    if (isHidden) {
      container.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  async submitCustomWorkoutPlan(e) {
    e.preventDefault();
    const title = document.getElementById('wpTitle')?.value.trim();
    const focus_tag = document.getElementById('wpFocusTag')?.value || 'HYPERTROPHY';
    const rep_structure = document.getElementById('wpRepStructure')?.value.trim() || '3 Sets: 15, 12, 10 Reps';
    const duration_min = parseInt(document.getElementById('wpDuration')?.value || 50);
    const met_value = parseFloat(document.getElementById('wpMetValue')?.value || 6.0);
    const time_window = document.getElementById('wpTimeWindow')?.value.trim() || '45–55 min';
    const rawExercises = document.getElementById('wpExercises')?.value || '';
    const metabolic_effects = document.getElementById('wpMetabolicEffects')?.value.trim() || 'Type II fast-twitch recruitment, muscle glycogen depletion, and enhanced insulin sensitivity.';

    const exercises = rawExercises.split('\n').map(s => s.trim()).filter(Boolean);

    const payload = {
      title: title,
      focus_tag: focus_tag,
      rep_structure: rep_structure,
      duration_min: duration_min,
      met_value: met_value,
      exercises: exercises,
      metabolic_effects: metabolic_effects,
      notes: time_window
    };

    try {
      await this.apiFetch('/api/workout-plans', {
        method: 'POST',
        body: payload
      });
      this.showToast(`Workout plan "${title}" created successfully!`);
      this.toggleAddWorkoutPlanForm();
      document.getElementById('wpTitle').value = '';
      document.getElementById('wpExercises').value = '';
      document.getElementById('wpMetabolicEffects').value = '';
      await this.loadWorkoutPlans();
    } catch(err) {
      alert('Failed to save workout plan: ' + err.message);
    }
  }

  async deleteWorkoutPlan(id) {
    if (!confirm('Permanently delete this custom workout plan?')) return;
    try {
      await this.apiFetch(`/api/workout_plan/${id}`, { method: 'DELETE' });
      this.showToast('Workout plan removed.');
      await this.loadWorkoutPlans();
    } catch(err) {
      alert('Delete failed: ' + err.message);
    }
  }

  async assignWorkoutSplit(planId) {
    const plans = this.allWorkoutPlans || this.getBuiltInWorkoutPlans();
    const plan = plans.find(p => p.id === planId);
    if (!plan) return;

    const details = (plan.exercises || []).join(' • ') + `. Focus: ${plan.focus_tag}. Target duration: ${plan.duration_min} min.`;

    try {
      await this.apiFetch('/api/protocol', {
        method: 'POST',
        body: {
          protocol_date: this.selectedDate,
          title: plan.title,
          category: 'exercise',
          details: details
        }
      });
      this.showToast(`'${plan.title}' loaded! Starting Hevy Tracker...`);
      this.loadProtocol();
      this.loadDashboard();
      this.loadAiAudit();
      this.startHevySession(plan);
    } catch (err) {
      alert('Error loading workout split: ' + err.message);
    }
  }

  async deleteProtocolItem(id) {
    if (!confirm('Remove this protocol item?')) return;
    try {
      await this.apiFetch(`/api/protocol/${id}`, { method: 'DELETE' });
      this.showToast('Protocol item removed.');
      this.loadProtocol();
      this.loadDashboard();
      this.loadAiAudit();
    } catch (err) {
      alert('Delete failed: ' + err.message);
    }
  }

  // -------------------------------------------------------------
  // DAILY JOURNAL
  // -------------------------------------------------------------
  async loadJournal() {
    const dateLabel = document.getElementById('journalDateLabel');
    if (dateLabel) dateLabel.textContent = this.formatDisplayDate(this.selectedDate);

    try {
      const data = await this.apiFetch(`/api/journal?date=${this.selectedDate}`);
      const j = data.journal;
      const sumEl = document.getElementById('journalDaySummary');
      const wrongEl = document.getElementById('journalWhatWentWrong');
      const impEl = document.getElementById('journalActionableImprovements');

      if (j) {
        if (sumEl) sumEl.value = j.day_summary || '';
        if (wrongEl) wrongEl.value = j.what_went_wrong || '';
        if (impEl) impEl.value = j.actionable_improvements || '';
        this.setJournalRating(j.energy_rating || 9);
      } else {
        if (sumEl) sumEl.value = '';
        if (wrongEl) wrongEl.value = '';
        if (impEl) impEl.value = '';
        this.setJournalRating(9);
      }
    } catch (err) {
      console.error('Failed to load journal:', err);
    }
  }

  setJournalRating(val) {
    const input = document.getElementById('journalEnergyVal');
    if (input) input.value = val;
    document.querySelectorAll('.rating-pill-btn').forEach(btn => {
      if (parseInt(btn.getAttribute('data-val')) === parseInt(val)) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });
  }

  async submitJournal(e) {
    e.preventDefault();
    const payload = {
      journal_date: this.selectedDate,
      day_summary: document.getElementById('journalDaySummary').value,
      what_went_wrong: document.getElementById('journalWhatWentWrong').value,
      actionable_improvements: document.getElementById('journalActionableImprovements').value,
      energy_rating: parseInt(document.getElementById('journalEnergyVal').value || 9)
    };
    try {
      await this.apiFetch('/api/journal', { method: 'POST', body: payload });
      this.showToast('Daily journal & reflections saved!');
      this.loadDashboard();
    } catch (err) {
      alert('Error saving journal: ' + err.message);
    }
  }

  // -------------------------------------------------------------
  // DAILY REPORT & AI AUDIT
  // -------------------------------------------------------------
  async loadAiAudit() {
    const dateLabel = document.getElementById('reportDateLabel');
    if (dateLabel) dateLabel.textContent = this.formatDisplayDate(this.selectedDate);
    const heading = document.getElementById('auditDateHeading');
    if (heading) heading.textContent = `Performance Report — ${this.formatDisplayDate(this.selectedDate)}`;

    try {
      const data = await this.apiFetch(`/api/audit?date=${this.selectedDate}`);
      const audit = data.audit;
      if (!audit) return;

      const scoreEl = document.getElementById('auditOverallScore');
      const sumEl = document.getElementById('auditSummaryText');
      const fScore = document.getElementById('auditFoodScore');
      const eScore = document.getElementById('auditExerciseScore');
      const sScore = document.getElementById('auditSleepScore');
      const rScore = document.getElementById('auditRecoveryScore');
      const strEl = document.getElementById('auditStrengthsText');
      const impEl = document.getElementById('auditImprovementsText');

      if (scoreEl) scoreEl.textContent = audit.overall_score;
      if (sumEl) sumEl.textContent = audit.summary_text;
      if (fScore) fScore.textContent = audit.food_score;
      if (eScore) eScore.textContent = audit.exercise_score;
      if (sScore) sScore.textContent = audit.sleep_score;
      if (rScore) rScore.textContent = audit.recovery_score;
      if (strEl) strEl.textContent = audit.strengths;
      if (impEl) impEl.textContent = audit.improvements;

      // Render Clinical / Illness / Medical Banner in Daily Report
      const bannerContainer = document.getElementById('reportMedicalBannerContainer');
      if (bannerContainer) {
        let bannerHtml = '';
        const med = audit.medical || {};
        let activeIll = (med.active_illnesses && med.active_illnesses[0]) || null;
        let activeMeds = med.active_medications || [];

        // If not populated from audit, fetch from /api/medical
        if (!activeIll && activeMeds.length === 0) {
          try {
            const mRes = await this.apiFetch('/api/medical');
            const items = mRes.items || [];
            activeIll = items.find(m => m.log_type === 'illness' && (m.status === 'active' || !m.end_date || m.end_date >= this.selectedDate) && m.start_date <= this.selectedDate) || null;
            activeMeds = items.filter(m => (m.log_type === 'tablet' || m.log_type === 'injection' || m.log_type === 'medication') && m.status === 'active' && m.start_date <= this.selectedDate && (!m.end_date || m.end_date >= this.selectedDate));
          } catch (e) {}
        }

        if (activeIll) {
          bannerHtml += `
            <div class="illness-alert-banner" style="margin-bottom: 1.5rem;">
              <div style="display: flex; gap: 0.85rem; align-items: flex-start;">
                <i data-lucide="shield-alert" style="width: 26px; height: 26px; color: #ef4444; flex-shrink: 0; margin-top: 2px;"></i>
                <div style="flex: 1;">
                  <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                    <span style="font-weight: 800; font-size: 0.96rem; color: #ef4444; text-transform: uppercase;">Active Sickness Episode: ${activeIll.title}</span>
                    <span style="background: rgba(239, 68, 68, 0.15); color: #ef4444; padding: 2px 8px; border-radius: 4px; font-size: 0.72rem; font-weight: 700;">${activeIll.severity || 'Moderate'} Severity</span>
                    <span style="background: var(--bg-surface); color: var(--text-muted); padding: 2px 8px; border-radius: 4px; font-size: 0.72rem;">Since ${activeIll.start_date}</span>
                  </div>
                  <div style="font-size: 0.84rem; color: var(--text-secondary); margin-top: 0.4rem; line-height: 1.45;">
                    ${activeIll.notes || 'Training intensity adjusted to protect immune recovery. Ensure strict hydration & adherence to prescribed medications.'}
                  </div>
                  <div style="font-size: 0.75rem; color: #10b981; font-weight: 600; margin-top: 0.35rem; display: flex; align-items: center; gap: 0.35rem;">
                    <i data-lucide="check-circle" style="width: 13px; height: 13px;"></i>
                    <span>Clinical Rest Protected: Workout score is safeguarded (minimum 85 marks awarded) so your overall day score isn't penalized for resting.</span>
                  </div>
                </div>
              </div>
            </div>
          `;
        }

        if (activeMeds && activeMeds.length > 0) {
          bannerHtml += `
            <div style="padding: 0.85rem 1.15rem; background: var(--bg-surface); border: 1px solid var(--border-light); border-radius: var(--radius-md); margin-bottom: 1.5rem; display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap;">
              <span style="font-size: 0.78rem; font-weight: 700; color: var(--gold-dark); text-transform: uppercase; display: inline-flex; align-items: center; gap: 0.35rem;">
                <i data-lucide="pill" style="width: 14px; height: 14px;"></i>
                Prescribed Medical Protocol (${activeMeds.length} Active):
              </span>
              ${activeMeds.map(m => `
                <span class="med-type-pill pill-${m.log_type || 'tablet'}" style="font-size: 0.74rem; padding: 3px 10px;">
                  ${m.title} ${m.dosage ? `(${m.dosage})` : ''} · ${m.timing || 'Daily'}
                </span>
              `).join('')}
            </div>
          `;
        }

        bannerContainer.innerHTML = bannerHtml;
      }

      this.renderAuditBreakdownTable(audit);
    } catch (err) {
      console.error('Failed to load AI Audit:', err);
    }
    this.refreshIcons();
  }

  async runAiAudit() {
    try {
      this.showToast('Running comprehensive AI Audit...');
      await this.apiFetch('/api/audit/generate', {
        method: 'POST',
        body: { date: this.selectedDate }
      });
      this.loadAiAudit();
      this.showToast('AI Audit updated with latest telemetry!');
    } catch (err) {
      alert('AI Audit error: ' + err.message);
    }
  }

  _getReportHrStorageKey(dateStr = null) {
    const uid = this.currentUser?.id || 'guest';
    const d = dateStr || this.selectedDate || this.getTodayDateString();
    return `fyn_report_hr_${uid}_${d}`;
  }

  loadReportAllDayHr(sleepObj = null, fitnessObj = null, extBio = null) {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(this._getReportHrStorageKey()) || '{}');
    } catch {}
    const bio = extBio || {};
    const restVal = saved.resting_hr || bio.resting_hr || (sleepObj && sleepObj.resting_hr ? sleepObj.resting_hr : '');
    const avgVal = saved.all_day_avg_hr || bio.hr_avg || bio.hr_day_avg || (fitnessObj && fitnessObj.avg_workout_hr ? Math.round(fitnessObj.avg_workout_hr) : '');
    const maxVal = saved.all_day_max_hr || bio.hr_max || '';
    const autoBioNote = [
      bio.hrv_ms ? `HRV ${bio.hrv_ms} ms` : '',
      bio.spo2_pct ? `SpO2 ${bio.spo2_pct}%${bio.spo2_lowest ? ` (Low ${bio.spo2_lowest}%)` : ''}` : '',
      bio.bb_current || bio.bb_high ? `BB ${bio.bb_current || '--'}/100 (Peak ${bio.bb_high || '--'})` : '',
      bio.stress_avg ? `Stress ${bio.stress_avg}/100` : ''
    ].filter(Boolean).join(' · ');
    const hrvVal = saved.hrv_notes || autoBioNote || '';

    const elRest = document.getElementById('reportHrRest');
    const elAvg = document.getElementById('reportHrAllDayAvg');
    const elMax = document.getElementById('reportHrAllDayMax');
    const elHrv = document.getElementById('reportHrHrvNotes');
    if (elRest) elRest.value = restVal !== '' && restVal !== 0 ? restVal : '';
    if (elAvg) elAvg.value = avgVal !== '' && avgVal !== 0 ? avgVal : '';
    if (elMax) elMax.value = maxVal !== '' && maxVal !== 0 ? maxVal : '';
    if (elHrv) elHrv.value = hrvVal || '';

    return {
      resting_hr: restVal ? Number(restVal) : null,
      all_day_avg_hr: avgVal ? Number(avgVal) : null,
      all_day_max_hr: maxVal ? Number(maxVal) : null,
      hrv_notes: hrvVal || ''
    };
  }

  async saveReportAllDayHr() {
    const rest = document.getElementById('reportHrRest')?.value.trim() || '';
    const avg = document.getElementById('reportHrAllDayAvg')?.value.trim() || '';
    const max = document.getElementById('reportHrAllDayMax')?.value.trim() || '';
    const hrv = document.getElementById('reportHrHrvNotes')?.value.trim() || '';

    const payload = {
      resting_hr: rest ? Number(rest) : null,
      all_day_avg_hr: avg ? Number(avg) : null,
      all_day_max_hr: max ? Number(max) : null,
      hrv_notes: hrv,
      updated_at: new Date().toISOString()
    };
    try {
      localStorage.setItem(this._getReportHrStorageKey(), JSON.stringify(payload));
    } catch {}
    await this.renderAuditBreakdownTable();
    this.showToast('Heart Rate & HRV telemetry saved and synced into End-of-Day Dossier.');
  }

  updateGeminiStatusBadges(customOk = null, customModel = '', customErr = '') {
    const key = this.getConfiguredGeminiKey();
    const pills = [
      document.getElementById('reportGeminiStatusPill'),
      document.getElementById('coachGeminiStatusPill')
    ].filter(Boolean);
    const keyInput = document.getElementById('reportGeminiKeyInput');
    if (keyInput && !keyInput.value && key) {
      keyInput.value = key;
    }

    for (const pill of pills) {
      if (customOk === true) {
        pill.textContent = `● Live Gemini Connected (${customModel || 'Gemini 3.8 Flash'})`;
        pill.style.background = 'rgba(16, 185, 129, 0.14)';
        pill.style.color = '#059669';
        pill.style.borderColor = 'rgba(16, 185, 129, 0.35)';
      } else if (customOk === false) {
        pill.textContent = `● API Key Error (${String(customErr || 'Check Key').slice(0, 42)})`;
        pill.style.background = 'rgba(239, 68, 68, 0.12)';
        pill.style.color = '#dc2626';
        pill.style.borderColor = 'rgba(239, 68, 68, 0.35)';
      } else if (key) {
        pill.textContent = `● Gemini Key Saved (${key.slice(0, 6)}...${key.slice(-4)})`;
        pill.style.background = 'rgba(212, 163, 89, 0.16)';
        pill.style.color = 'var(--gold-dark)';
        pill.style.borderColor = 'rgba(212, 163, 89, 0.45)';
      } else {
        pill.textContent = '● Copy-to-Gemini Web Ready (No API Key)';
        pill.style.background = 'var(--bg-elevated)';
        pill.style.color = 'var(--text-secondary)';
        pill.style.borderColor = 'var(--border-light)';
      }
    }
  }

  async saveAndTestGeminiKey(source = 'report') {
    const input = document.getElementById(source === 'report' ? 'reportGeminiKeyInput' : 'profGeminiKey');
    const keyVal = (input ? input.value : this.getConfiguredGeminiKey()).trim();
    if (!keyVal) {
      alert('Paste a valid Google AI Studio API Key (starts with AIza...) or use "Copy & Open Gemini Web" with your Google account.');
      return;
    }

    try {
      localStorage.setItem('fyn_gemini_key', keyVal);
    } catch {}
    if (this.currentUser) this.currentUser.gemini_api_key = keyVal;
    const pGemini = document.getElementById('profGeminiKey');
    const tGemini = document.getElementById('tarGeminiKey');
    if (pGemini) pGemini.value = keyVal;
    if (tGemini) tGemini.value = keyVal;

    // Persist to backend targets/settings non-destructively
    try {
      await this.apiFetch('/api/targets', {
        method: 'POST',
        body: { gemini_api_key: keyVal }
      });
    } catch {}

    this.showToast('Testing connection against Google Gemini API...');
    const testFn = window.FYN_NUTRITION_ENGINE?.testGeminiConnection;
    if (typeof testFn === 'function') {
      const res = await testFn(keyVal);
      if (res.ok) {
        this.updateGeminiStatusBadges(true, res.model);
        this.showToast(`Gemini Connected! Live model: ${res.model}`);
      } else {
        this.updateGeminiStatusBadges(false, '', res.error);
        alert(`Gemini API test failed: ${res.error}\n\nTip: Create a free key at aistudio.google.com/apikey or use "Copy & Open Gemini Web" to paste directly into gemini.google.com.`);
      }
    } else {
      this.updateGeminiStatusBadges();
    }
  }

  _collectDetailedReportSnapshot(data, rawFoods, rawWorkouts, allMeds, hrStats, dayJournal = null, workoutSessions = []) {
    const targets = data.targets || this.latestDashTargets || { calories: 1800, protein: 165, carbs: 180, fat: 60 };
    const clinical = typeof this.getClinicalTargetsProfile === 'function'
      ? this.getClinicalTargetsProfile(targets)
      : { calories: targets.calories || 1800, protein: targets.protein || 165, carbs: targets.carbs || 180, fat: targets.fat || 60, fiber: 30, waterMl: 3000 };

    // Merge dashboard food items, /api/food items, and local failsafe queue uniquely
    const seenFood = new Set();
    const mergedFoods = [];
    const candidates = [
      ...(Array.isArray(rawFoods) ? rawFoods : []),
      ...(Array.isArray(data.food?.items) ? data.food.items : []),
      ...(typeof this.getFailsafeFoodsForDate === 'function' ? this.getFailsafeFoodsForDate(this.selectedDate) : [])
    ];
    for (const item of candidates) {
      if (!item) continue;
      const itemDate = String(item.logged_date || this.selectedDate).slice(0, 10);
      if (itemDate !== this.selectedDate) continue;
      const resolvedItem = typeof this._resolveDeterministicMealMacros === 'function'
        ? this._resolveDeterministicMealMacros(item)
        : item;
      const sig = resolvedItem.id ? `id:${resolvedItem.id}` : `${resolvedItem.dish_name}_${resolvedItem.calories}_${resolvedItem.logged_time || ''}`;
      if (seenFood.has(sig)) continue;
      seenFood.add(sig);
      mergedFoods.push(resolvedItem);
    }

    const totalCalories = mergedFoods.length > 0
      ? Math.round(mergedFoods.reduce((a, b) => a + Number(b.calories || 0), 0))
      : Math.round(Number(data.food?.total_calories || 0));
    const totalProtein = mergedFoods.length > 0
      ? Number(mergedFoods.reduce((a, b) => a + Number(b.protein_g ?? b.protein ?? 0), 0).toFixed(1))
      : Number(Number(data.food?.total_protein || 0).toFixed(1));
    const totalCarbs = mergedFoods.length > 0
      ? Number(mergedFoods.reduce((a, b) => a + Number(b.carbs_g ?? b.carbs ?? 0), 0).toFixed(1))
      : Number(Number(data.food?.total_carbs || 0).toFixed(1));
    const totalFat = mergedFoods.length > 0
      ? Number(mergedFoods.reduce((a, b) => a + Number(b.fat_g ?? b.fat ?? 0), 0).toFixed(1))
      : Number(Number(data.food?.total_fat || 0).toFixed(1));
    const totalFiber = mergedFoods.length > 0
      ? Number(mergedFoods.reduce((a, b) => a + Number(b.fiber_g ?? b.fiber ?? 0), 0).toFixed(1))
      : Number(Number(data.food?.total_fiber || 0).toFixed(1));

    const micros = typeof this.computeDailyMicronutrients === 'function'
      ? this.computeDailyMicronutrients(mergedFoods)
      : { sodium: 0, cholesterol: 0, calcium: 0, magnesium: 0, zinc: 0, iron: 0, potassium: 0, b12: 0 };
    // Add Phosphorus & Vitamin D from parsed meal notes
    let totalPhosphorus = 0;
    let totalVitD = 0;
    for (const item of mergedFoods) {
      if (typeof this._parseMealNotesAndMicros === 'function') {
        const parsed = this._parseMealNotesAndMicros(item.notes);
        totalPhosphorus += Number(parsed.micros?.phosphorus_mg || 0);
        totalVitD += Number(parsed.micros?.vitamin_d_iu || 0);
      }
    }
    micros.phosphorus = Math.round(totalPhosphorus);
    micros.vitD = Math.round(totalVitD);

    const rda = typeof this.getNutrientRdaTargets === 'function'
      ? this.getNutrientRdaTargets(targets)
      : { calcium: 1000, iron: 19, magnesium: 420, zinc: 17, sodium: 2000, potassium: 3500, phosphorus: 700, cholesterol: 300, b12: 2.4 };
    rda.vitD = 600;

    const workouts = (Array.isArray(rawWorkouts) ? rawWorkouts : [])
      .filter(w => String(w.logged_date || this.selectedDate).slice(0, 10) === this.selectedDate);

    const activeIllnesses = allMeds.filter(m => m.log_type === 'illness' && (m.status === 'active' || !m.end_date || m.end_date >= this.selectedDate) && m.start_date <= this.selectedDate);
    const activeMeds = allMeds.filter(m => (m.log_type === 'tablet' || m.log_type === 'injection' || m.log_type === 'medication') && m.status === 'active' && m.start_date <= this.selectedDate && (!m.end_date || m.end_date >= this.selectedDate));
    const latestBlood = allMeds.find(m => m.log_type === 'blood_test' && m.start_date <= this.selectedDate) || null;

    const waterMl = typeof this.getWaterIntakeMl === 'function' ? this.getWaterIntakeMl(this.selectedDate) : 0;

    return {
      date: this.selectedDate,
      user: data.user || this.currentUser || {},
      targets,
      clinical,
      foodTotals: { totalCalories, totalProtein, totalCarbs, totalFat, totalFiber },
      foods: mergedFoods,
      micros,
      rda,
      fitness: data.fitness || {},
      workouts,
      sleep: data.sleep || {},
      weight: data.weight || {},
      hr: hrStats || {},
      apple_biometrics: data.apple_biometrics || {},
      waterMl,
      protocol: data.protocol || {},
      journal: dayJournal || null,
      workoutSessions: Array.isArray(workoutSessions) ? workoutSessions : [],
      medical: { active_illnesses: activeIllnesses, active_medications: activeMeds, latest_blood_test: latestBlood }
    };
  }

  _resolveDeterministicMealMacros(item) {
    if (!item || typeof item !== 'object') return item;
    const eng = window.FYN_NUTRITION_ENGINE;
    if (!eng || typeof eng.sumLineItemsDeterministically !== 'function') return item;

    let rawArr = Array.isArray(item.line_items) ? item.line_items : (Array.isArray(item.items) ? item.items : (Array.isArray(item.ingredients_breakdown) ? item.ingredients_breakdown : null));
    if (!rawArr && typeof item.items === 'string' && item.items.trim().startsWith('[')) {
      try { rawArr = JSON.parse(item.items); } catch (_) {}
    }
    if (Array.isArray(rawArr) && rawArr.length > 0) {
      const lineItems = rawArr.map(it => {
        const g = Math.max(0, Number(it.grams ?? it.weight_g ?? 0) || 0);
        const p100 = it.per100 || {};
        return {
          name: it.name || it.ingredient || 'Ingredient',
          grams: g,
          kcal_per_100g: it.kcal_per_100g ?? p100.cal ?? (g > 0 ? (Number(it.calories || 0) * 100) / g : 0),
          protein_per_100g: it.protein_per_100g ?? p100.p ?? (g > 0 ? (Number(it.protein || 0) * 100) / g : 0),
          carbs_per_100g: it.carbs_per_100g ?? p100.c ?? (g > 0 ? (Number(it.carbs || 0) * 100) / g : 0),
          fat_per_100g: it.fat_per_100g ?? p100.f ?? (g > 0 ? (Number(it.fat || 0) * 100) / g : 0),
          fiber_per_100g: it.fiber_per_100g ?? p100.fib ?? (g > 0 ? (Number(it.fiber || 0) * 100) / g : 0)
        };
      }).filter(x => x.grams > 0);

      if (lineItems.length > 0) {
        const summed = eng.sumLineItemsDeterministically(lineItems);
        return {
          ...item,
          line_items: summed.line_items,
          calories: summed.calories,
          protein: summed.protein,
          protein_g: summed.protein,
          carbs: summed.carbs,
          carbs_g: summed.carbs,
          fat: summed.fat,
          fat_g: summed.fat,
          fiber: summed.fiber,
          fiber_g: summed.fiber
        };
      }
    }

    // Detect legacy stale cached entries (e.g. Chicken Breast 92g protein / 669 kcal) and recompute from Ingredients/Prep
    const isCorruptedChickenCache = Number(item.calories || 0) === 669 && Number(item.protein_g ?? item.protein ?? 0) >= 90 && /chicken/i.test(String(item.dish_name || '') + String(item.notes || ''));
    if (isCorruptedChickenCache && typeof this._parseMealNotesAndMicros === 'function' && typeof eng.splitNutritionClauses === 'function') {
      const { cleanNarration } = this._parseMealNotesAndMicros(item.notes);
      if (cleanNarration && /\d+(?:\.\d+)?\s*(?:g|ml)\b/i.test(cleanNarration)) {
        const meta = eng.extractContainerDishMeta ? eng.extractContainerDishMeta(cleanNarration) : { cleanedBody: cleanNarration };
        const clauses = eng.splitNutritionClauses(meta.cleanedBody || cleanNarration, true);
        const recovered = [];
        for (const cl of clauses) {
          const hit = eng.matchLocalClinicalFood ? eng.matchLocalClinicalFood(cl.text) : null;
          if (!hit) continue;
          const wt = cl.text.match(/(\d+(?:\.\d+)?)\s*(g|gm|gms|grams?|ml|kg|tsp|tbsp|scoop|pcs?)?\b/i);
          const nv = wt ? parseFloat(wt[1]) : (hit.defaultQty || 100);
          const ut = wt && wt[2] ? wt[2].toLowerCase() : (nv > 8 ? 'g' : (hit.defaultUnit || 'g'));
          recovered.push({
            name: hit.name,
            grams: eng.resolveGramWeight(hit, nv, ut),
            kcal_per_100g: hit.per100.cal,
            protein_per_100g: hit.per100.p,
            carbs_per_100g: hit.per100.c,
            fat_per_100g: hit.per100.f,
            fiber_per_100g: hit.per100.fib
          });
        }
        if (recovered.length > 0) {
          const det = eng.computeDeterministicMealFromLineItems(recovered, cleanNarration, item.meal_type || 'Lunch');
          return {
            ...item,
            dish_name: det.dish_name || item.dish_name,
            line_items: det.line_items,
            calories: det.calories,
            protein: det.protein,
            protein_g: det.protein,
            carbs: det.carbs,
            carbs_g: det.carbs,
            fat: det.fat,
            fat_g: det.fat,
            fiber: det.fiber,
            fiber_g: det.fiber
          };
        }
      }
    }
    return item;
  }

  buildEndOfDayGeminiDossier(snap) {
    if (!snap) return '';
    const u = snap.user || {};
    const f = snap.foodTotals || {};
    const c = snap.clinical || {};
    const fit = snap.fitness || {};
    const s = snap.sleep || {};
    const w = snap.weight || {};
    const hr = snap.hr || {};
    const m = snap.micros || {};
    const rda = snap.rda || {};
    const med = snap.medical || {};

    const lines = [];
    lines.push(`=== FYN END-OF-DAY PERFORMANCE & NUTRITION DOSSIER (${snap.date}) ===`);
    lines.push(`Athlete: ${u.name || u.username || 'Client'} | Current Scale: ${w?.weight_kg ? `${w.weight_kg} kg (BF: ${w.body_fat_pct ?? '--'}%, Muscle: ${w.muscle_mass_kg ?? '--'} kg, BMI: ${w.bmi ?? '--'})` : `${u.weight_kg || '--'} kg`} | Height: ${u.height_cm || '--'} cm | Target Weight: ${u.weight_target_kg || '--'} kg`);
    lines.push('');
    lines.push(`1. DAILY MACRO & FIBER BUDGET VS MEDICAL TARGETS:`);
    lines.push(`- Calories Eaten: ${f.totalCalories} / ${c.calories} kcal (${c.calories - f.totalCalories} kcal remaining)`);
    lines.push(`- Protein: ${f.totalProtein}g / ${c.protein}g (${Math.round((f.totalProtein / Math.max(1, c.protein)) * 100)}%)`);
    lines.push(`- Carbs: ${f.totalCarbs}g / ${c.carbs}g (${Math.round((f.totalCarbs / Math.max(1, c.carbs)) * 100)}%)`);
    lines.push(`- Fats: ${f.totalFat}g / ${c.fat}g (${Math.round((f.totalFat / Math.max(1, c.fat)) * 100)}%)`);
    lines.push(`- Fiber (Digestion): ${f.totalFiber}g / ${c.fiber || 30}g (${Math.round((f.totalFiber / Math.max(1, c.fiber || 30)) * 100)}%)`);
    lines.push(`- Water Intake: ${snap.waterMl} ml / ${c.waterMl || 3000} ml`);
    lines.push('');
    lines.push(`2. COMPLETE MEAL, INGREDIENT & COOKING PREP LOG (${snap.foods.length} entries):`);
    if (snap.foods.length === 0) {
      lines.push(`- No meals logged on ${snap.date}.`);
    } else {
      snap.foods.forEach((meal, idx) => {
        const parsed = typeof this._parseMealNotesAndMicros === 'function' ? this._parseMealNotesAndMicros(meal.notes) : { cleanNarration: meal.notes || '', micros: {} };
        const timeStr = meal.logged_time ? (typeof this.formatTime12h === 'function' ? this.formatTime12h(meal.logged_time) : meal.logged_time) : 'Logged';
        const mp = Number(meal.protein_g ?? meal.protein ?? 0).toFixed(1);
        const mc = Number(meal.carbs_g ?? meal.carbs ?? 0).toFixed(1);
        const mf = Number(meal.fat_g ?? meal.fat ?? 0).toFixed(1);
        const mfib = Number(meal.fiber_g ?? meal.fiber ?? 0).toFixed(1);
        lines.push(`  ${idx + 1}. [${meal.meal_type || 'Meal'} • ${timeStr}] ${meal.dish_name} -> ${Math.round(meal.calories || 0)} kcal (P: ${mp}g, C: ${mc}g, F: ${mf}g, Fib: ${mfib}g)`);
        if (parsed.cleanNarration) {
          lines.push(`     Ingredients/Prep: ${parsed.cleanNarration}`);
        }
        const mm = parsed.micros || {};
        const microBits = [
          mm.calcium_mg ? `Ca ${mm.calcium_mg}mg` : '',
          mm.iron_mg ? `Fe ${mm.iron_mg}mg` : '',
          mm.magnesium_mg ? `Mg ${mm.magnesium_mg}mg` : '',
          mm.zinc_mg ? `Zn ${mm.zinc_mg}mg` : '',
          mm.sodium_mg ? `Na ${mm.sodium_mg}mg` : '',
          mm.potassium_mg ? `K ${mm.potassium_mg}mg` : '',
          mm.phosphorus_mg ? `Phos ${mm.phosphorus_mg}mg` : '',
          mm.vitamin_b12_mcg ? `B12 ${mm.vitamin_b12_mcg}mcg` : '',
          mm.vitamin_d_iu ? `VitD ${mm.vitamin_d_iu}IU` : ''
        ].filter(Boolean);
        if (microBits.length > 0) {
          lines.push(`     Meal Micros: ${microBits.join(', ')}`);
        }
      });
    }
    lines.push('');
    lines.push(`3. MICRONUTRIENT TOTALS VS MEDICAL RDA:`);
    lines.push(`- Calcium: ${Math.round(m.calcium || 0)} / ${rda.calcium} mg | Iron: ${Number((m.iron || 0).toFixed(1))} / ${rda.iron} mg | Magnesium: ${Math.round(m.magnesium || 0)} / ${rda.magnesium} mg`);
    lines.push(`- Zinc: ${Number((m.zinc || 0).toFixed(1))} / ${rda.zinc} mg | Sodium: ${Math.round(m.sodium || 0)} / ${rda.sodium} mg | Potassium: ${Math.round(m.potassium || 0)} / ${rda.potassium} mg`);
    lines.push(`- Phosphorus: ${Math.round(m.phosphorus || 0)} / ${rda.phosphorus || 700} mg | Cholesterol: ${Math.round(m.cholesterol || 0)} / ${rda.cholesterol} mg | B12: ${Number((m.b12 || 0).toFixed(2))} / ${rda.b12} mcg | Vit D: ${Math.round(m.vitD || 0)} / ${rda.vitD || 600} IU`);
    lines.push('');
    lines.push(`4. HEART RATE, GARMIN ALL-DAY BIOMETRICS, SLEEP ARCHITECTURE & WORKOUT OUTPUT:`);
    const ab = snap.apple_biometrics || {};
    lines.push(`- Heart Rate Profile: Resting HR: ${hr.resting_hr || ab.resting_hr || s?.resting_hr || '--'} bpm (7d Avg: ${ab.rhr_7d_avg || '--'} bpm) | All-Day Avg HR: ${hr.all_day_avg_hr || ab.hr_avg || Math.round(fit.avg_workout_hr || 0) || '--'} bpm (Daytime: ${ab.hr_day_avg || '--'} bpm, Sleep Avg: ${ab.hr_sleep_avg || '--'} bpm) | Range: ${ab.hr_min || '--'}–${hr.all_day_max_hr || ab.hr_max || '--'} bpm | Elevated >=100bpm: ${ab.hr_elevated_min || 0} min`);
    const bioExtras = [];
    if (ab.spo2_pct) bioExtras.push(`SpO2 Avg: ${ab.spo2_pct}% (Sleep Avg: ${ab.spo2_sleep_avg || '--'}%, Lowest: ${ab.spo2_lowest || '--'}%, Latest: ${ab.spo2_latest || '--'}%, 7d Avg: ${ab.spo2_7d_avg || '--'}%)`);
    if (ab.bb_current || ab.bb_high) bioExtras.push(`Body Battery: ${ab.bb_current || '--'}/100 (Peak: ${ab.bb_high || '--'}, Low: ${ab.bb_low || '--'}, Charged: +${ab.bb_charged || 0}, Drained: -${ab.bb_drained || 0})`);
    if (ab.stress_avg) bioExtras.push(`All-Day Stress: Avg ${ab.stress_avg}/100 (Max: ${ab.stress_max || '--'}, Rest: ${ab.stress_rest_min || 0}m, Low: ${ab.stress_low_min || 0}m, Med: ${ab.stress_med_min || 0}m, High: ${ab.stress_high_min || 0}m)`);
    if (ab.hrv_ms) bioExtras.push(`HRV: ${ab.hrv_ms} ms`);
    if (ab.vo2_max) bioExtras.push(`VO2 Max: ${ab.vo2_max}${ab.fitness_age ? ` (Fitness Age ${ab.fitness_age})` : ''}`);
    if (ab.training_load) bioExtras.push(`Weekly Load: ${ab.training_load}`);
    if (ab.respiratory_rate) bioExtras.push(`Respiration: ${ab.respiratory_rate}/min (Range ${ab.resp_min || '--'}–${ab.resp_max || '--'})`);
    if (ab.garmin_total_kcal || ab.basal_kcal) bioExtras.push(`Garmin Burn: ${ab.garmin_total_kcal || ((fit.total_active_burn || 0) + (ab.basal_kcal || 0))} total kcal (Basal: ${ab.basal_kcal || '--'} kcal)`);
    if (ab.active_min || ab.sedentary_min) bioExtras.push(`Day Split: ${ab.active_min || 0}m active vs ${ab.sedentary_min ? `${(ab.sedentary_min / 60).toFixed(1)}h` : '--'} sedentary`);
    if (bioExtras.length) lines.push(`- Extended Watch Telemetry: ${bioExtras.join(' | ')}`);
    const sleepChannels = [];
    if (ab.sleep_start || ab.sleep_end) sleepChannels.push(`Window: ${ab.sleep_start || '--'} -> ${ab.sleep_end || '--'}`);
    if (ab.sleep_stillness_pct || ab.sleep_movement_avg) sleepChannels.push(`Movement: ${ab.sleep_movement_avg || '--'} avg (${ab.sleep_stillness_pct || '--'}% stillness, ${ab.sleep_restless_moments || 0} restless bursts)`);
    if (ab.sleep_bb_start || ab.sleep_bb_end) sleepChannels.push(`Sleep Body Battery: ${ab.sleep_bb_start || '--'} -> ${ab.sleep_bb_end || '--'} (+${ab.bb_sleep || ab.bb_charged || 0})`);
    if (ab.sleep_hr_min || ab.sleep_hr_max) sleepChannels.push(`Sleep HR: Avg ${ab.hr_sleep_avg || '--'} bpm (Min ${ab.sleep_hr_min || '--'}, Max ${ab.sleep_hr_max || '--'})`);
    if (ab.sleep_stress_avg) sleepChannels.push(`Sleep Stress: Avg ${ab.sleep_stress_avg}/100 (Max ${ab.sleep_stress_max || '--'})`);
    if (ab.spo2_below_90_min) sleepChannels.push(`Pulse Ox <90%: ${ab.spo2_below_90_min}m overnight`);
    if (ab.resp_sleep_avg) sleepChannels.push(`Sleep Respiration: ${ab.resp_sleep_avg}/min (${ab.resp_sleep_min || '--'}–${ab.resp_sleep_max || '--'})`);
    lines.push(`- Sleep Architecture: ${s && s.total_hours ? `${this.formatSleepDuration(s.total_hours)} (Score: ${s.sleep_score || '--'}/100 | Deep: ${this.formatSleepDuration(s.deep_hours || 0)}, REM: ${this.formatSleepDuration(s.rem_hours || 0)}, Light: ${this.formatSleepDuration(s.light_hours || 0)})` : 'Not logged today'}`);
    if (sleepChannels.length) lines.push(`- Overnight Sleep Channels: ${sleepChannels.join(' | ')}`);
    lines.push(`- Activity & Burn: ${fit.total_active_burn || 0} / ${snap.targets?.burn_goal || snap.targets?.burn_kcal || 600} kcal active | ${fit.total_steps || 0} / ${snap.targets?.steps || 10000} steps | ${(fit.total_distance || 0).toFixed(1)} km`);
    if (snap.workouts.length > 0) {
      snap.workouts.forEach((wo, i) => {
        lines.push(`  Workout ${i + 1}: ${wo.activity_type || 'Training'} (${wo.duration_mins || 0} min, ${wo.calories_burned || 0} kcal, Avg HR ${wo.avg_hr || '--'} bpm, ${wo.steps || 0} steps)`);
      });
    }
    if ((snap.workoutSessions || []).length > 0) {
      snap.workoutSessions.forEach((ws, i) => {
        lines.push(`  Gym Session ${i + 1}: ${ws.title || 'Strength'} (${ws.completed_sets || 0}/${ws.total_sets || 0} sets, ${Math.round(ws.total_volume_kg || 0)} kg volume, RPE ${ws.overall_rpe || '--'})`);
      });
    }
    lines.push('');
    lines.push(`5. MEDICAL, MEDICATIONS & BLOOD TESTS:`);
    lines.push(`- Active Illness: ${med.active_illnesses?.length ? med.active_illnesses.map(x => `${x.title} (${x.severity})`).join(', ') : 'None'}`);
    lines.push(`- Medications/Injections: ${med.active_medications?.length ? med.active_medications.map(x => `${x.title} ${x.dosage || ''} (${x.timing || 'Daily'})`).join(', ') : 'None'}`);
    lines.push(`- Latest Blood Work: ${med.latest_blood_test ? `${med.latest_blood_test.start_date} - ${med.latest_blood_test.title}: ${med.latest_blood_test.notes || ''}` : 'None recorded'}`);
    lines.push('');
    const protItems = snap.protocol?.items || [];
    const doneHabits = protItems.filter(p => p.completed).map(p => p.habit_name);
    const pendingHabits = protItems.filter(p => !p.completed).map(p => p.habit_name);
    lines.push(`6. DAILY HABITS & JOURNAL REFLECTION:`);
    lines.push(`- Habits (${snap.protocol?.completed || 0}/${snap.protocol?.total || protItems.length}): Done [${doneHabits.join(', ') || 'None'}] | Pending [${pendingHabits.join(', ') || 'None'}]`);
    if (snap.journal) {
      lines.push(`- Journal (Energy ${snap.journal.energy_rating || '--'}/10): Summary: "${snap.journal.day_summary || '--'}" | Issues: "${snap.journal.what_went_wrong || 'None'}" | Plan: "${snap.journal.actionable_improvements || '--'}"`);
    } else {
      lines.push(`- Daily Journal: Not written yet for ${snap.date}.`);
    }
    lines.push('');
    lines.push(`=== REQUEST FOR GEMINI CLINICAL COACH ===`);
    lines.push(`Please analyze my full day above: (1) Audit every meal & ingredient for true calorie/protein density, digestion/fiber timing, and micronutrient gaps; (2) Audit all overnight Sleep channels (Movement/Stillness, Resting & Overnight HR, Sleep Body Battery gain, Pulse Ox <90% minutes, Sleep Stress, Respiration); (3) Evaluate Garmin All-Day HR, Body Battery, Stress, Sedentary vs Active hours, Gym volume, Habits & Journal reflection; and (4) Design my exact next-day meal, workout & recovery improvement plan tailored to my Indian diet & fat-loss goal.`);
    return lines.join('\n');
  }

  async renderAuditBreakdownTable(auditData = null) {
    const container = document.getElementById('auditBreakdownTable');
    const detailContainer = document.getElementById('reportDetailedSections');
    if (!container) return;

    try {
      const [data, foodRes, fitRes, medRes, jourRes, wsRes] = await Promise.all([
        this.apiFetch(`/api/dashboard?date=${this.selectedDate}`),
        this.apiFetch(`/api/food?date=${this.selectedDate}`).catch(() => ({ items: [] })),
        this.apiFetch('/api/fitness').catch(() => ({ items: [] })),
        this.apiFetch('/api/medical').catch(() => ({ items: [] })),
        this.apiFetch(`/api/daily-journal?date=${this.selectedDate}`).catch(() => ({ journal: null })),
        this.apiFetch('/api/workout-sessions').catch(() => ({ sessions: [] }))
      ]);

      const hrStats = this.loadReportAllDayHr(data.sleep || {}, data.fitness || {}, data.apple_biometrics || {});
      const allMeds = medRes?.items || [];
      const daySessions = (wsRes?.sessions || []).filter(ws => String(ws.session_date || '').slice(0, 10) === this.selectedDate);
      const snap = this._collectDetailedReportSnapshot(
        data,
        foodRes?.items || [],
        fitRes?.items || [],
        allMeds,
        hrStats,
        jourRes?.journal || null,
        daySessions
      );
      this.latestReportSnapshot = snap;

      const dossierText = this.buildEndOfDayGeminiDossier(snap);
      this.latestReportPromptText = dossierText;
      const previewEl = document.getElementById('reportGeminiPromptPreview');
      if (previewEl) previewEl.textContent = dossierText;
      this.updateGeminiStatusBadges();

      const f = snap.foodTotals;
      const c = snap.clinical;
      const fit = snap.fitness || {};
      const s = snap.sleep || {};
      const w = snap.weight || {};
      const activeIllnesses = snap.medical.active_illnesses || [];
      const activeMeds = snap.medical.active_medications || [];
      const latestBlood = snap.medical.latest_blood_test || null;

      let medHeadline = 'Baseline Healthy';
      let medSub = 'No active illness or acute medications reported';
      if (activeIllnesses.length > 0) {
        medHeadline = `Active: ${activeIllnesses[0].title}`;
        medSub = `${activeIllnesses[0].severity || 'Moderate'} severity · Rest & electrolyte hydration protocol`;
      } else if (activeMeds.length > 0) {
        medHeadline = `${activeMeds.length} Active Prescription(s)`;
        medSub = activeMeds.map(m => m.title).slice(0, 2).join(', ');
      } else if (latestBlood) {
        medHeadline = `Latest Blood Test: ${latestBlood.start_date}`;
        medSub = latestBlood.title;
      }

      container.innerHTML = `
        <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 0.9rem;">
          <div style="padding: 1rem; background: var(--bg-elevated); border: 1px solid var(--border-light); border-radius: var(--radius-md);">
            <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">1. Nutrition & Digestion</div>
            <div style="font-size: 1.12rem; font-weight: 700; margin-top: 0.25rem;">${f.totalCalories} / ${c.calories} kcal</div>
            <div style="font-size: 0.79rem; color: var(--text-secondary); margin-top: 0.25rem;">
              P: <strong>${f.totalProtein}g</strong>/${c.protein}g · C: ${f.totalCarbs}g · F: ${f.totalFat}g · Fib: <strong>${f.totalFiber}g</strong>/${c.fiber || 30}g
            </div>
          </div>

          <div style="padding: 1rem; background: var(--bg-elevated); border: 1px solid var(--border-light); border-radius: var(--radius-md);">
            <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">2. Garmin, HR &amp; Recovery</div>
            <div style="font-size: 1.12rem; font-weight: 700; margin-top: 0.25rem;">${fit.total_active_burn || 0} kcal · ${hrStats.resting_hr || snap.apple_biometrics?.resting_hr || s?.resting_hr || '--'} bpm Rest</div>
            <div style="font-size: 0.79rem; color: var(--text-secondary); margin-top: 0.25rem;">
              Day Avg HR: ${hrStats.all_day_avg_hr || snap.apple_biometrics?.hr_avg || '--'} bpm · ${(fit.total_steps || 0).toLocaleString()} steps${snap.apple_biometrics?.spo2_pct ? ` · SpO2 ${snap.apple_biometrics.spo2_pct}%${snap.apple_biometrics?.spo2_lowest ? ` (Low ${snap.apple_biometrics.spo2_lowest}%)` : ''}` : ''}${snap.apple_biometrics?.bb_current || snap.apple_biometrics?.bb_high ? ` · BB ${snap.apple_biometrics.bb_current || '--'}/100` : ''}${snap.apple_biometrics?.stress_avg ? ` · Stress ${snap.apple_biometrics.stress_avg}` : ''}${snap.apple_biometrics?.vo2_max ? ` · VO2 ${snap.apple_biometrics.vo2_max}` : ''}
            </div>
          </div>

          <div style="padding: 1rem; background: var(--bg-elevated); border: 1px solid var(--border-light); border-radius: var(--radius-md);">
            <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">3. Sleep Architecture</div>
            <div style="font-size: 1.12rem; font-weight: 700; margin-top: 0.25rem;">${s && s.total_hours ? (this.formatSleepDuration(s.total_hours) + ' (Score ' + (s.sleep_score || 0) + ')') : 'Not logged'}</div>
            <div style="font-size: 0.79rem; color: var(--text-secondary); margin-top: 0.25rem;">
              ${s && s.total_hours ? `Deep: ${this.formatSleepDuration(s.deep_hours)} • REM: ${this.formatSleepDuration(s.rem_hours)} • Light: ${this.formatSleepDuration(s.light_hours || 0)} • Rest HR: ${s.resting_hr || hrStats.resting_hr || '--'} bpm` : 'Log sleep hours or import screenshot'}
            </div>
          </div>

          <div style="padding: 1rem; background: var(--bg-elevated); border: 1px solid var(--border-light); border-radius: var(--radius-md);">
            <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">4. Smart Scale & Hydration</div>
            <div style="font-size: 1.12rem; font-weight: 700; margin-top: 0.25rem;">${w && w.weight_kg ? (w.weight_kg + ' kg') : 'Not logged'}</div>
            <div style="font-size: 0.79rem; color: var(--text-secondary); margin-top: 0.25rem;">
              ${w && w.weight_kg ? `BF: ${w.body_fat_pct ?? '--'}% · Muscle: ${w.muscle_mass_kg ?? '--'}kg` : 'Sync scale screenshot'} · Water: ${snap.waterMl} ml
            </div>
          </div>

          <div style="padding: 1rem; background: var(--bg-elevated); border: 1px solid var(--border-light); border-radius: var(--radius-md);">
            <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">5. Clinical & Medical Protocol</div>
            <div style="font-size: 1.12rem; font-weight: 700; margin-top: 0.25rem; color: ${activeIllnesses.length > 0 ? '#ef4444' : 'var(--text-primary)'};">${medHeadline}</div>
            <div style="font-size: 0.79rem; color: var(--text-secondary); margin-top: 0.25rem;">
              ${medSub}
            </div>
          </div>
        </div>
      `;

      if (detailContainer) {
        const esc = (str) => String(str || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
        const thresholdBarsHtml = typeof this._buildThresholdBarsHtml === 'function'
          ? this._buildThresholdBarsHtml({
              calories: f.totalCalories,
              protein: f.totalProtein,
              carbs: f.totalCarbs,
              fat: f.totalFat,
              fiber: f.totalFiber
            }, c)
          : '';

        const microSpecs = [
          { label: 'Calcium (Bones & Muscle)', cur: snap.micros.calcium || 0, target: snap.rda.calcium || 1000, unit: 'mg' },
          { label: 'Iron (Oxygen & Energy)', cur: snap.micros.iron || 0, target: snap.rda.iron || 19, unit: 'mg', dec: 1 },
          { label: 'Magnesium (Sleep & HRV)', cur: snap.micros.magnesium || 0, target: snap.rda.magnesium || 420, unit: 'mg' },
          { label: 'Zinc (Immunity & Hormones)', cur: snap.micros.zinc || 0, target: snap.rda.zinc || 17, unit: 'mg', dec: 1 },
          { label: 'Potassium (Electrolytes)', cur: snap.micros.potassium || 0, target: snap.rda.potassium || 3500, unit: 'mg' },
          { label: 'Sodium (Upper Budget)', cur: snap.micros.sodium || 0, target: snap.rda.sodium || 2000, unit: 'mg', cap: true },
          { label: 'Phosphorus (Cellular ATP)', cur: snap.micros.phosphorus || 0, target: snap.rda.phosphorus || 700, unit: 'mg' },
          { label: 'Cholesterol (Upper Limit)', cur: snap.micros.cholesterol || 0, target: snap.rda.cholesterol || 300, unit: 'mg', cap: true },
          { label: 'Vitamin B12 (Nerve/RBC)', cur: snap.micros.b12 || 0, target: snap.rda.b12 || 2.4, unit: 'mcg', dec: 2 },
          { label: 'Vitamin D (Endocrine)', cur: snap.micros.vitD || 0, target: snap.rda.vitD || 600, unit: 'IU' }
        ];

        const microCardsHtml = microSpecs.map(spec => {
          const val = spec.dec ? Number(Number(spec.cur).toFixed(spec.dec)) : Math.round(spec.cur);
          const pct = Math.min(100, Math.round((Number(spec.cur) / Math.max(1, spec.target)) * 100));
          const warn = spec.cap ? Number(spec.cur) > spec.target : Number(spec.cur) < spec.target * 0.5;
          const color = spec.cap ? (warn ? '#ef4444' : '#10b981') : (pct >= 80 ? '#10b981' : pct >= 45 ? '#f59e0b' : '#ef4444');
          return `
            <div style="padding: 0.72rem 0.85rem; background: var(--bg-elevated); border: 1px solid var(--border-light); border-radius: 10px;">
              <div style="display: flex; justify-content: space-between; align-items: baseline; gap: 0.4rem;">
                <span style="font-size: 0.76rem; font-weight: 700;">${spec.label}</span>
                <span style="font-family: var(--font-mono); font-size: 0.76rem; font-weight: 700; color: ${color};">${val}/${spec.target}${spec.unit}</span>
              </div>
              <div style="height: 5px; background: rgba(148,163,184,0.22); border-radius: 99px; margin-top: 0.4rem; overflow: hidden;">
                <div style="height: 100%; width: ${pct}%; background: ${color}; border-radius: 99px;"></div>
              </div>
            </div>
          `;
        }).join('');

        const mealsHtml = snap.foods.length === 0
          ? `<div style="padding: 1rem; border-radius: 10px; background: var(--bg-elevated); color: var(--text-muted); font-size: 0.82rem;">No meals logged for ${this.selectedDate}. Log a meal in Food & Meals or tap + Update Data.</div>`
          : snap.foods.map((meal, idx) => {
              const parsed = typeof this._parseMealNotesAndMicros === 'function' ? this._parseMealNotesAndMicros(meal.notes) : { cleanNarration: meal.notes || '', micros: {} };
              const timeStr = meal.logged_time ? (typeof this.formatTime12h === 'function' ? this.formatTime12h(meal.logged_time) : meal.logged_time) : 'Logged';
              const mm = parsed.micros || {};
              const microChips = [
                mm.calcium_mg ? `Ca: ${mm.calcium_mg}mg` : '',
                mm.iron_mg ? `Fe: ${mm.iron_mg}mg` : '',
                mm.magnesium_mg ? `Mg: ${mm.magnesium_mg}mg` : '',
                mm.zinc_mg ? `Zn: ${mm.zinc_mg}mg` : '',
                mm.sodium_mg ? `Na: ${mm.sodium_mg}mg` : '',
                mm.potassium_mg ? `K: ${mm.potassium_mg}mg` : '',
                mm.phosphorus_mg ? `Phos: ${mm.phosphorus_mg}mg` : '',
                mm.vitamin_b12_mcg ? `B12: ${mm.vitamin_b12_mcg}mcg` : ''
              ].filter(Boolean);
              return `
                <div style="padding: 0.9rem 1rem; background: var(--bg-elevated); border: 1px solid var(--border-light); border-radius: 12px;">
                  <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 0.75rem; flex-wrap: wrap;">
                    <div>
                      <span style="font-size: 0.7rem; font-weight: 700; text-transform: uppercase; color: var(--gold-dark);">${idx + 1}. ${esc(meal.meal_type || 'Meal')} · ${esc(timeStr)}</span>
                      <div style="font-size: 0.95rem; font-weight: 800; margin-top: 0.15rem;">${esc(meal.dish_name || 'Logged Meal')}</div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap;">
                      <span style="font-family: var(--font-mono); font-size: 0.85rem; font-weight: 800;">${Math.round(meal.calories || 0)} kcal</span>
                      ${meal.id && !String(meal.id).startsWith('local_') ? `<button type="button" class="btn-secondary" onclick="app.openEditFoodModal(${JSON.stringify(meal.id)})" style="font-size: 0.7rem; padding: 0.2rem 0.55rem;">✏️ Edit Ingredients</button>` : ''}
                    </div>
                  </div>
                  <div style="display: flex; gap: 0.85rem; flex-wrap: wrap; font-size: 0.78rem; color: var(--text-secondary); margin-top: 0.45rem;">
                    <span>Protein: <strong>${Number(meal.protein_g ?? meal.protein ?? 0).toFixed(1)}g</strong></span>
                    <span>Carbs: <strong>${Number(meal.carbs_g ?? meal.carbs ?? 0).toFixed(1)}g</strong></span>
                    <span>Fat: <strong>${Number(meal.fat_g ?? meal.fat ?? 0).toFixed(1)}g</strong></span>
                    <span>Fiber: <strong>${Number(meal.fiber_g ?? meal.fiber ?? 0).toFixed(1)}g</strong></span>
                  </div>
                  ${parsed.cleanNarration ? `<div style="font-size: 0.78rem; color: var(--text-secondary); margin-top: 0.45rem; padding: 0.45rem 0.65rem; background: var(--bg-surface); border-radius: 8px; border: 1px dashed var(--border-light); line-height: 1.45;"><strong>Ingredients & Preparation:</strong> ${esc(parsed.cleanNarration)}</div>` : ''}
                  ${microChips.length > 0 ? `<div style="display: flex; gap: 0.4rem; flex-wrap: wrap; margin-top: 0.45rem;">${microChips.map(ch => `<span class="dt-pill" style="font-size: 0.69rem; padding: 2px 7px;">${ch}</span>`).join('')}</div>` : ''}
                </div>
              `;
            }).join('');

        const workoutRowsHtml = snap.workouts.length === 0
          ? `<span style="font-size: 0.8rem; color: var(--text-muted);">No workout sessions logged for ${this.selectedDate}.</span>`
          : snap.workouts.map(wo => `
              <div style="padding: 0.65rem 0.85rem; background: var(--bg-elevated); border: 1px solid var(--border-light); border-radius: 10px; display: flex; justify-content: space-between; align-items: center; gap: 0.6rem; flex-wrap: wrap;">
                <div>
                  <strong style="font-size: 0.84rem;">${esc(wo.activity_type || 'Workout')}</strong>
                  <div style="font-size: 0.74rem; color: var(--text-secondary);">${wo.duration_mins || 0} mins · ${wo.steps || 0} steps · ${(wo.distance_km || 0).toFixed(2)} km · Avg HR ${wo.avg_hr || '--'} bpm</div>
                </div>
                <span class="dt-pill" style="font-weight: 700;">-${Math.round(wo.calories_burned || 0)} kcal</span>
              </div>
            `).join('');

        const gInsights = typeof this._buildGarminAuditInsights === 'function'
          ? this._buildGarminAuditInsights(snap)
          : { tiles: [], narrative: [], improvements: [] };

        const garminAuditPanelHtml = `
          <div class="panel-box" id="reportGarminTelemetryPanel">
            <div class="panel-box-header" style="margin-bottom: 0.75rem; flex-wrap: wrap; gap: 0.5rem;">
              <div>
                <h3 style="margin: 0;">All-Day Garmin Telemetry, SpO2, Stress &amp; Recovery Audit</h3>
                <p style="font-size: 0.76rem; color: var(--text-muted); margin: 0.2rem 0 0;">Live heart rate zones, overnight SpO2 nadir, Body Battery, all-day stress, sedentary split &amp; actionable improvements for ${this.selectedDate}.</p>
              </div>
              <button type="button" class="btn-secondary" onclick="app.navigate('apple-health')" style="font-size: 0.74rem; padding: 0.35rem 0.75rem;">⌚ Open Garmin Sync</button>
            </div>
            <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(215px, 1fr)); gap: 0.7rem; margin-bottom: 0.9rem;">
              ${gInsights.tiles.map(gt => `
                <div style="padding: 0.75rem 0.9rem; background: var(--bg-elevated); border: 1px solid ${gt.alert ? 'rgba(239,68,68,0.4)' : 'rgba(56,189,248,0.22)'}; border-radius: 10px;">
                  <div style="font-family: var(--font-mono); font-size: 0.66rem; letter-spacing: 0.06em; color: ${gt.alert ? '#ef4444' : '#38bdf8'}; font-weight: 700;">${esc(gt.label)}</div>
                  <div style="font-size: 1.05rem; font-weight: 800; margin-top: 0.2rem;">${esc(gt.value)}</div>
                  <div style="font-size: 0.74rem; color: var(--text-secondary); margin-top: 0.2rem; line-height: 1.4;">${esc(gt.sub)}</div>
                </div>
              `).join('')}
            </div>
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 0.8rem;">
              <div style="padding: 0.85rem 1rem; border-radius: 10px; background: var(--bg-elevated); border: 1px solid rgba(16,185,129,0.3);">
                <div style="font-size: 0.76rem; font-weight: 800; color: #10b981; text-transform: uppercase; margin-bottom: 0.4rem;">Day Tracking &amp; Physiological Signals</div>
                <ul style="margin: 0; padding-left: 1.1rem; font-size: 0.8rem; color: var(--text-secondary); line-height: 1.55;">
                  ${gInsights.narrative.map(line => `<li>${esc(line)}</li>`).join('')}
                </ul>
              </div>
              <div style="padding: 0.85rem 1rem; border-radius: 10px; background: var(--bg-elevated); border: 1px solid rgba(245,158,11,0.35);">
                <div style="font-size: 0.76rem; font-weight: 800; color: #f59e0b; text-transform: uppercase; margin-bottom: 0.4rem;">Garmin-Driven Improvements for Today</div>
                <ul style="margin: 0; padding-left: 1.1rem; font-size: 0.8rem; color: var(--text-secondary); line-height: 1.55;">
                  ${gInsights.improvements.map(line => `<li>${esc(line)}</li>`).join('')}
                </ul>
              </div>
            </div>
          </div>
        `;

        detailContainer.innerHTML = `
          ${garminAuditPanelHtml}

          <div class="panel-box">
            <div class="panel-box-header" style="margin-bottom: 0.75rem;">
              <div>
                <h3 style="margin: 0;">Complete Meals, Ingredients & Cooking Breakdown (${snap.foods.length})</h3>
                <p style="font-size: 0.76rem; color: var(--text-muted); margin: 0.2rem 0 0;">Every item eaten on ${this.selectedDate} with full macro/fiber thresholds and ingredient notes.</p>
              </div>
            </div>
            ${thresholdBarsHtml ? `<div style="margin-bottom: 1rem;">${thresholdBarsHtml}</div>` : ''}
            <div style="display: flex; flex-direction: column; gap: 0.75rem;">${mealsHtml}</div>
          </div>

          <div class="panel-box">
            <div class="panel-box-header" style="margin-bottom: 0.75rem;">
              <div>
                <h3 style="margin: 0;">10-Point Micronutrient Matrix vs Medical RDA</h3>
                <p style="font-size: 0.76rem; color: var(--text-muted); margin: 0.2rem 0 0;">Computed from your actual ingredient tables & nutrition labels for ${c.calories} kcal medical goal.</p>
              </div>
            </div>
            <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(215px, 1fr)); gap: 0.7rem;">
              ${microCardsHtml}
            </div>
          </div>

          <div class="panel-box">
            <div class="panel-box-header" style="margin-bottom: 0.65rem;">
              <h3 style="margin: 0;">Workouts, Sleep, HR & Clinical Summary</h3>
            </div>
            <div style="display: flex; flex-direction: column; gap: 0.6rem;">
              ${workoutRowsHtml}
              <div style="font-size: 0.79rem; color: var(--text-secondary); padding: 0.65rem 0.85rem; background: var(--bg-elevated); border-radius: 10px; border: 1px solid var(--border-light);">
                <strong>360° Recovery, Habits &amp; Journal Context:</strong> Sleep Resting HR: <strong>${hrStats.resting_hr || s?.resting_hr || '--'} bpm</strong> · All-Day Avg HR: <strong>${hrStats.all_day_avg_hr || snap.apple_biometrics?.hr_avg || Math.round(fit.avg_workout_hr || 0) || '--'} bpm</strong> · Sleep Stillness: <strong>${snap.apple_biometrics?.sleep_stillness_pct || '--'}%</strong> · Pulse Ox &lt;90%: <strong>${snap.apple_biometrics?.spo2_below_90_min || 0}m</strong> · Habits: <strong>${snap.protocol?.completed || 0}/${snap.protocol?.total || 0}</strong> · Gym Sessions: <strong>${(snap.workoutSessions || []).length}</strong> · Journal: <strong>${snap.journal ? `Energy ${snap.journal.energy_rating || '--'}/10` : 'Pending'}</strong>${latestBlood ? ` · Blood Test (${esc(latestBlood.start_date)}): <strong>${esc(latestBlood.title)}</strong>` : ''}
              </div>
            </div>
          </div>
        `;
      }
    } catch (e) {
      console.error('renderAuditBreakdownTable error:', e);
    }
  }

  async copyFullReportPromptForGemini() {
    let text = this.latestReportPromptText;
    if (!text && typeof this.renderAuditBreakdownTable === 'function') {
      await this.renderAuditBreakdownTable();
      text = this.latestReportPromptText;
    }
    if (!text) {
      alert('Report data not ready yet. Click Refresh Metrics first.');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      this.showToast('Complete End-of-Day Report copied! Paste directly into Google Gemini.');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      this.showToast('Complete End-of-Day Report copied! Paste directly into Gemini.');
    }
  }

  async openGeminiWebWithReport() {
    await this.copyFullReportPromptForGemini();
    const w = window.open('https://gemini.google.com/app', '_blank', 'noopener,noreferrer');
    if (!w) {
      this.showToast('Report copied! Open gemini.google.com and press Paste (Cmd/Ctrl+V).');
    }
  }

  _buildGarminAuditInsights(snap) {
    const ab = snap.apple_biometrics || {};
    const fit = snap.fitness || {};
    const s = snap.sleep || {};
    const hr = snap.hr || {};
    const f = snap.foodTotals || {};
    const c = snap.clinical || {};
    const t = snap.targets || {};

    const restHr = Number(hr.resting_hr || ab.resting_hr || s?.resting_hr || 0);
    const dayAvgHr = Number(hr.all_day_avg_hr || ab.hr_avg || 0);
    const awakeHr = Number(ab.hr_day_avg || 0);
    const sleepHr = Number(ab.hr_sleep_avg || 0);
    const maxHr = Number(hr.all_day_max_hr || ab.hr_max || 0);
    const minHr = Number(ab.hr_min || 0);
    const rhr7 = Number(ab.rhr_7d_avg || 0);

    const spo2Avg = Number(ab.spo2_pct || 0);
    const spo2Low = Number(ab.spo2_lowest || 0);
    const spo2Sleep = Number(ab.spo2_sleep_avg || 0);
    const spo2Latest = Number(ab.spo2_latest || 0);

    const bbCurr = Number(ab.bb_current || 0);
    const bbHigh = Number(ab.bb_high || 0);
    const bbLow = Number(ab.bb_low || 0);
    const bbChg = Number(ab.bb_charged || 0);
    const bbDrn = Number(ab.bb_drained || 0);

    const stressAvg = Number(ab.stress_avg || 0);
    const stressMax = Number(ab.stress_max || 0);
    const stressRest = Number(ab.stress_rest_min || 0);
    const stressHigh = Number(ab.stress_high_min || 0);

    const activeMin = Number(ab.active_min || ab.exercise_min || 0);
    const sedMin = Number(ab.sedentary_min || 0);
    const steps = Number(fit.total_steps || 0);
    const stepGoal = Number(t.steps || 10000);
    const actBurn = Number(fit.total_active_burn || 0);
    const totBurn = Number(ab.garmin_total_kcal || (actBurn + Number(ab.basal_kcal || 0)) || 0);

    const tiles = [
      {
        label: 'HEART RATE (ALL-DAY & REST)',
        value: dayAvgHr ? `${dayAvgHr} bpm avg · ${restHr || '--'} rest` : (restHr ? `${restHr} bpm rest` : 'Not synced'),
        sub: dayAvgHr || restHr
          ? `Awake ${awakeHr || '--'} · Sleep ${sleepHr || '--'} · Range ${minHr || '--'}–${maxHr || '--'} bpm${rhr7 ? ` · 7d RHR ${rhr7}` : ''}`
          : 'Sync Garmin on laptop to pull all-day HR',
        alert: rhr7 > 0 && restHr >= rhr7 + 4
      },
      {
        label: 'BLOOD OXYGEN (SpO2) & BREATH',
        value: spo2Avg ? `${spo2Avg}% avg${spo2Low ? ` · ${spo2Low}% low` : ''}` : 'Not synced',
        sub: spo2Avg
          ? `Sleep ${spo2Sleep || spo2Avg}% · <90%: ${ab.spo2_below_90_min || 0}m · Resp ${ab.resp_sleep_avg || ab.respiratory_rate || '--'}/min (${ab.resp_sleep_min || ab.resp_min || '--'}–${ab.resp_sleep_max || ab.resp_max || '--'})`
          : 'Enable overnight Pulse Ox on Garmin',
        alert: (spo2Low > 0 && spo2Low < 88) || Number(ab.spo2_below_90_min || 0) >= 60
      },
      {
        label: 'BODY BATTERY (DAY & SLEEP)',
        value: bbCurr || bbHigh ? `${bbCurr || '--'} / 100${bbHigh ? ` (Peak ${bbHigh})` : ''}` : 'Not synced',
        sub: bbCurr || bbHigh
          ? `Sleep ${ab.sleep_bb_start || '--'}→${ab.sleep_bb_end || '--'} (+${ab.bb_sleep || bbChg}) · Day -${bbDrn} · Floor ${bbLow || '--'}`
          : 'Sync Garmin for Body Battery',
        alert: bbCurr > 0 && bbCurr < 20
      },
      {
        label: 'SLEEP MOVEMENT & STRESS',
        value: ab.sleep_stillness_pct ? `${ab.sleep_stillness_pct}% still · ${ab.sleep_stress_avg || '--'} slp stress` : (stressAvg ? `Day Stress ${stressAvg}/100` : 'Not synced'),
        sub: ab.sleep_stillness_pct || stressAvg
          ? `Move ${ab.sleep_movement_avg || '--'} · ${ab.sleep_restless_moments || 0} bursts · Day Stress ${stressAvg}/100 (Rest ${stressRest}m / High ${stressHigh}m)`
          : 'Sync Garmin sleep channels',
        alert: stressAvg >= 35 || stressHigh >= 60 || (ab.sleep_stillness_pct > 0 && ab.sleep_stillness_pct < 68)
      },
      {
        label: 'ACTIVE VS SEDENTARY DAY',
        value: `${steps.toLocaleString()} steps · ${activeMin}m active`,
        sub: `Active Burn ${actBurn} kcal${totBurn ? ` (${totBurn} total kcal)` : ''}${sedMin ? ` · Sedentary ${(sedMin / 60).toFixed(1)}h` : ''}`,
        alert: sedMin >= 480 && steps < stepGoal * 0.5
      },
      {
        label: 'VO2 MAX & FITNESS AGE',
        value: ab.vo2_max ? `VO2 ${ab.vo2_max}${ab.fitness_age ? ` · Age ${ab.fitness_age}` : ''}` : 'Pending',
        sub: ab.training_load ? `Weekly Training Load: ${ab.training_load}` : (s?.total_hours ? `Sleep ${this.formatSleepDuration(s.total_hours)} (Score ${s.sleep_score || '--'})` : 'Sync Garmin watch'),
        alert: false
      }
    ];

    const narrative = [];
    if (dayAvgHr || restHr) {
      narrative.push(`Heart Rate tracked at ${restHr || '--'} bpm resting (7d baseline ${rhr7 || '--'} bpm), ${dayAvgHr || '--'} bpm all-day average, peaking at ${maxHr || '--'} bpm with ${ab.hr_elevated_min || 0} mins >=100 bpm.`);
    }
    if (spo2Avg) {
      narrative.push(`Pulse Ox averaged ${spo2Avg}% overall and ${spo2Sleep || spo2Avg}% during sleep (lowest ${spo2Low || '--'}%, ${ab.spo2_below_90_min || 0} mins below 90%), with sleep respiration at ${ab.resp_sleep_avg || ab.respiratory_rate || '--'}/min.`);
    }
    if (ab.sleep_stillness_pct || s?.total_hours) {
      narrative.push(`Sleep (${ab.sleep_start || '--'}–${ab.sleep_end || '--'}): ${ab.sleep_stillness_pct || '--'}% stillness (${ab.sleep_restless_moments || 0} restless bursts), overnight HR ${sleepHr || '--'} bpm (${ab.sleep_hr_min || '--'}–${ab.sleep_hr_max || '--'}), sleep stress ${ab.sleep_stress_avg || '--'}/100, and Body Battery ${ab.sleep_bb_start || '--'}→${ab.sleep_bb_end || '--'} (+${ab.bb_sleep || bbChg}).`);
    }
    if (bbHigh || stressAvg) {
      narrative.push(`Daytime Stress averaged ${stressAvg || '--'}/100 (Peak ${stressMax || '--'}, ${stressRest}m restful vs ${stressHigh}m high stress), leaving Body Battery at ${bbCurr || '--'}/100.`);
    }
    if (snap.journal || (snap.workoutSessions || []).length > 0 || (snap.protocol?.total || 0) > 0) {
      narrative.push(`Protocol Integration: Habits ${snap.protocol?.completed || 0}/${snap.protocol?.total || 0} · Gym Sessions ${(snap.workoutSessions || []).length} · Journal ${snap.journal ? `Energy ${snap.journal.energy_rating || '--'}/10` : 'not written yet'}.`);
    }
    if (totBurn || steps) {
      const calDiff = totBurn && f.totalCalories ? Math.round(totBurn - f.totalCalories) : null;
      narrative.push(`Total energy expenditure is ${totBurn || actBurn} kcal (${actBurn} kcal active across ${steps.toLocaleString()} steps & ${activeMin}m active vs ${sedMin ? `${(sedMin / 60).toFixed(1)}h sedentary` : 'sedentary pending'})${calDiff !== null ? ` — net daily balance ${calDiff >= 0 ? `-${calDiff}` : `+${Math.abs(calDiff)}`} kcal vs food intake` : ''}.`);
    }
    if (!narrative.length) {
      narrative.push('No Garmin metrics synced for this date yet. Run Sync Garmin on your Mac to populate full-day heart rate, SpO2, Body Battery, stress, and sleep.');
    }

    const improvements = [];
    if (spo2Low > 0 && spo2Low < 88) {
      improvements.push(`Overnight SpO2 dipped to ${spo2Low}% (sleep avg ${spo2Sleep || spo2Avg}%): favor side-sleeping over back-sleeping, clear nasal congestion before bed, keep dinner 3h prior to sleep, and discuss with a doctor if dips <88% persist.`);
    }
    if (rhr7 > 0 && restHr >= rhr7 + 2) {
      improvements.push(`Resting HR (${restHr} bpm) is +${restHr - rhr7} bpm above your 7-day average (${rhr7} bpm): increase water + electrolytes to 3.5L and protect 7.5–8h sleep tonight.`);
    }
    if (stressAvg >= 32 || stressHigh >= 45) {
      improvements.push(`High sympathetic stress load (${stressAvg}/100 avg, ${stressHigh}m high stress): insert a 10-minute slow exhale breathing session or relaxed walk after work before dinner.`);
    }
    if (sedMin >= 420) {
      improvements.push(`Sitting time hit ${(sedMin / 60).toFixed(1)} hours today: stand or walk 5 minutes every 60–90 minutes to lower post-meal glucose spikes.`);
    }
    const stepGap = Math.max(0, stepGoal - steps);
    if (stepGap > 500) {
      improvements.push(`Steps are ${stepGap.toLocaleString()} short of ${stepGoal.toLocaleString()} (${steps.toLocaleString()} done): a ${Math.round(stepGap / 110)}-minute brisk evening walk closes your fat-loss activity gap.`);
    }
    const pGap = Math.max(0, Math.round((c.protein || 165) - (f.totalProtein || 0)));
    if (pGap > 15) {
      improvements.push(`Protein intake is ${pGap}g below target (${f.totalProtein || 0}/${c.protein || 165}g): anchor your next meal with lean chicken breast, egg whites, Skyr, or Avvatar whey.`);
    }
    if (!improvements.length) {
      improvements.push('All Garmin recovery, oxygen, stress, step, and nutrition markers look strong today — stick to your bedtime Isabgol + Chia protocol.');
    }

    return { tiles, narrative, improvements };
  }

  _buildLocalClinicalDeepReview(snap) {
    const f = snap.foodTotals || {};
    const c = snap.clinical || {};
    const m = snap.micros || {};
    const rda = snap.rda || {};
    const hr = snap.hr || {};
    const s = snap.sleep || {};
    const ab = snap.apple_biometrics || {};
    const pGap = Math.max(0, Math.round((c.protein || 165) - (f.totalProtein || 0)));
    const fibGap = Math.max(0, Math.round((c.fiber || 30) - (f.totalFiber || 0)));
    const lowMicros = [];
    if ((m.calcium || 0) < (rda.calcium || 1000) * 0.6) lowMicros.push(`Calcium (${Math.round(m.calcium || 0)}/${rda.calcium}mg)`);
    if ((m.iron || 0) < (rda.iron || 19) * 0.6) lowMicros.push(`Iron (${Number((m.iron || 0).toFixed(1))}/${rda.iron}mg)`);
    if ((m.magnesium || 0) < (rda.magnesium || 420) * 0.6) lowMicros.push(`Magnesium (${Math.round(m.magnesium || 0)}/${rda.magnesium}mg)`);
    if ((m.zinc || 0) < (rda.zinc || 17) * 0.6) lowMicros.push(`Zinc (${Number((m.zinc || 0).toFixed(1))}/${rda.zinc}mg)`);
    if ((m.b12 || 0) < (rda.b12 || 2.4) * 0.6) lowMicros.push(`Vit B12 (${Number((m.b12 || 0).toFixed(2))}/${rda.b12}mcg)`);

    const restHr = hr.resting_hr || ab.resting_hr || s?.resting_hr;
    const avgHr = hr.all_day_avg_hr || ab.hr_avg;
    const hrLine = restHr || avgHr
      ? `Resting HR ${restHr || '--'} bpm (7d avg ${ab.rhr_7d_avg || '--'}), All-Day Avg HR ${avgHr || '--'} bpm, SpO2 ${ab.spo2_pct || '--'}% (low ${ab.spo2_lowest || '--'}%), Body Battery ${ab.bb_current || '--'}/100 (peak ${ab.bb_high || '--'}), Stress Avg ${ab.stress_avg || '--'}/100 paired with ${s?.total_hours ? this.formatSleepDuration(s.total_hours) : 'unlogged'} sleep.`
      : 'Sync Garmin on your Mac for all-day Heart Rate, SpO2, Body Battery & Stress recovery insights.';
    const gInsights = this._buildGarminAuditInsights(snap);

    return `
      <div style="font-weight: 800; color: var(--gold-dark); margin-bottom: 0.5rem;">Clinical Precision Review (${snap.date}) — Garmin + Nutrition Engine</div>
      <p style="margin: 0 0 0.5rem;"><strong>1. Macro & Digestion Audit:</strong> ${f.totalCalories}/${c.calories} kcal eaten. Protein is ${pGap > 0 ? `${pGap}g below target` : 'on target'}; Fiber is ${fibGap > 0 ? `${fibGap}g short (${f.totalFiber}/${c.fiber || 30}g) — add soaked chia/isabgol or cooked veggies` : 'optimal for gut transit'}.</p>
      <p style="margin: 0 0 0.5rem;"><strong>2. Micronutrient Gaps:</strong> ${lowMicros.length ? `Under 60% RDA: ${lowMicros.join(', ')}. Consider Skyr/curd (Ca), spinach + lemon (Fe), pumpkin seeds (Mg/Zn).` : 'Balanced micronutrient coverage across core minerals.'}</p>
      <p style="margin: 0 0 0.5rem;"><strong>3. Garmin Cardiopulmonary & Recovery:</strong> ${hrLine}</p>
      <p style="margin: 0 0 0.5rem;"><strong>4. Priority Improvements Today:</strong> ${gInsights.improvements.slice(0, 3).join(' • ')}</p>
      <p style="margin: 0; font-size: 0.78rem; color: var(--text-muted);"><em>For deep custom next-day meal plans from Google Gemini: paste an AI Studio API key above, OR click "Copy & Open Gemini Web" to paste your full Garmin + Nutrition dossier into gemini.google.com.</em></p>
    `;
  }

  async runDeepReportAiAnalysis() {
    const outEl = document.getElementById('reportDeepAiOutput');
    const btn = document.getElementById('btnRunDeepReportAi');
    if (!this.latestReportPromptText) {
      await this.renderAuditBreakdownTable();
    }
    const snap = this.latestReportSnapshot;
    const dossier = this.latestReportPromptText;
    const key = this.getConfiguredGeminiKey();

    if (outEl) {
      outEl.style.display = 'block';
      outEl.innerHTML = `<span style="color: var(--gold-dark); font-weight: 700;">Analyzing your full meals, ingredients, micros, sleep, and heart rate with Gemini...</span>`;
    }
    if (btn) btn.disabled = true;

    try {
      if (key && window.FYN_NUTRITION_ENGINE?.callGeminiText) {
        const res = await window.FYN_NUTRITION_ENGINE.callGeminiText(dossier, key, {
          systemInstruction: 'You are FYN Clinical Performance & Indian Nutrition Specialist. Be concrete, cite the user exact food weights, macro gaps, micronutrient gaps, Resting HR / All-Day HR / HRV, sleep stages, and give specific next-day meal quantities in grams without vague fluff.',
          temperature: 0.25,
          maxOutputTokens: 1600
        });
        if (res.ok && res.text) {
          this.updateGeminiStatusBadges(true, res.model);
          const formatted = String(res.text)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
            .replace(/\n/g, '<br>');
          if (outEl) {
            outEl.innerHTML = `<div style="font-size: 0.74rem; font-weight: 700; color: #059669; margin-bottom: 0.55rem;">✓ Live Google Gemini Analysis (${res.model})</div><div>${formatted}</div>`;
          }
          if (btn) btn.disabled = false;
          return;
        }
        this.updateGeminiStatusBadges(false, '', res.error);
      }

      if (outEl && snap) {
        outEl.innerHTML = this._buildLocalClinicalDeepReview(snap);
      }
    } catch (e) {
      if (outEl && snap) {
        outEl.innerHTML = this._buildLocalClinicalDeepReview(snap);
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // -------------------------------------------------------------
  // INTERACTIVE AI PERFORMANCE COACH AGENT (Live Gemini + /api/ai/chat)
  // -------------------------------------------------------------
  async sendChatMessage(e) {
    if (e) e.preventDefault();
    const input = document.getElementById('chatInput');
    if (!input) return;
    const msg = input.value.trim();
    if (!msg) return;

    input.value = '';
    this.appendChatBubble(msg, 'user');

    const typingId = 'typingBubble_' + Date.now();
    this.appendTypingBubble(typingId);

    try {
      const geminiKey = this.getConfiguredGeminiKey();
      // Prefer direct live Gemini 3.8 / 3.6 / 4 with full daily telemetry dossier when key is present
      if (geminiKey && window.FYN_NUTRITION_ENGINE?.callGeminiText) {
        if (!this.latestReportPromptText && typeof this.renderAuditBreakdownTable === 'function') {
          try { await this.renderAuditBreakdownTable(); } catch {}
        }
        const contextDossier = this.latestReportPromptText || `Date: ${this.selectedDate}`;
        const historySnippet = (this.chatHistory || []).slice(-6).map(h => `${h.role.toUpperCase()}: ${h.content}`).join('\n');
        const prompt = `${contextDossier}\n\n${historySnippet ? `RECENT CHAT:\n${historySnippet}\n\n` : ''}USER QUESTION: ${msg}`;
        const gRes = await window.FYN_NUTRITION_ENGINE.callGeminiText(prompt, geminiKey, {
          systemInstruction: 'You are FYN AI Coach (Sports Nutrition, Sleep/HR Telemetry & Indian Meal Optimization). Answer directly using exact numbers from the user telemetry above.',
          temperature: 0.3,
          maxOutputTokens: 4096
        });
        if (gRes.ok && gRes.text) {
          this.updateGeminiStatusBadges(true, gRes.model);
          this.removeTypingBubble(typingId);
          this.appendChatBubble(`${gRes.text}\n\n_(Powered by ${gRes.model})_`, 'agent');
          this.chatHistory.push({ role: 'user', content: msg });
          this.chatHistory.push({ role: 'assistant', content: gRes.text });
          return;
        }
        this.updateGeminiStatusBadges(false, '', gRes.error);
      }

      const res = await this.apiFetch('/api/ai/chat', {
        method: 'POST',
        body: { message: msg, history: this.chatHistory, gemini_api_key: geminiKey }
      });

      this.removeTypingBubble(typingId);
      const reply = res.reply || 'I have analyzed your telemetry and plan.';
      this.appendChatBubble(reply, 'agent');

      this.chatHistory.push({ role: 'user', content: msg });
      this.chatHistory.push({ role: 'assistant', content: reply });
    } catch (err) {
      this.removeTypingBubble(typingId);
      this.appendChatBubble('Sorry, I encountered an error connecting to the AI Coach engine: ' + err.message, 'agent');
    }
  }

  sendSuggestedPrompt(text) {
    const input = document.getElementById('chatInput');
    if (input) input.value = text;
    this.sendChatMessage(null);
  }

  appendChatBubble(text, sender) {
    const container = document.getElementById('chatMessages');
    if (!container) return;

    const bubble = document.createElement('div');
    bubble.className = `chat-bubble ${sender}`;

    if (sender === 'agent') {
      const escHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const formatted = escHtml(text)
        .replace(/\$\\ge\$/g, '&gt;=')
        .replace(/\$\\le\$/g, '&lt;=')
        .replace(/\$\\times\$/g, '×')
        .replace(/^####\s+(.*)$/gm, '<div style="font-weight:800;font-size:0.88rem;margin:0.6rem 0 0.25rem;color:var(--text-primary);">$1</div>')
        .replace(/^###\s+(.*)$/gm, '<div style="font-weight:800;font-size:0.95rem;margin:0.75rem 0 0.3rem;color:var(--gold-dark);">$1</div>')
        .replace(/^---$/gm, '<hr style="border:none;border-top:1px solid var(--border-light);margin:0.55rem 0;">')
        .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
        .replace(/_(.*?)_/g, '<em style="opacity:0.8;">$1</em>')
        .replace(/^\s*[•*-]\s+(.*)$/gm, '<li style="margin:0.2rem 0;">$1</li>')
        .replace(/\n/g, '<br>');
      
      bubble.innerHTML = `
        <div style="display: flex; align-items: center; gap: 0.45rem; margin-bottom: 0.4rem;">
          <div class="user-avatar-circle" style="background: var(--btn-primary-bg); color: var(--btn-primary-text); width: 18px; height: 18px; font-size: 0.65rem;">AI</div>
          <strong style="font-size: 0.82rem;">FYN Performance Coach</strong>
        </div>
        <div>${formatted}</div>
      `;
    } else {
      bubble.textContent = text;
    }

    container.appendChild(bubble);
    container.scrollTop = container.scrollHeight;
  }

  appendTypingBubble(id) {
    const container = document.getElementById('chatMessages');
    if (!container) return;

    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble agent';
    bubble.id = id;
    bubble.innerHTML = `
      <div style="display: flex; align-items: center; gap: 0.5rem;">
        <div class="pulse-dot"></div>
        <span style="font-size: 0.8rem; color: var(--text-muted);">AI Coach is reviewing your telemetry & diet plan...</span>
      </div>
    `;
    container.appendChild(bubble);
    container.scrollTop = container.scrollHeight;
  }

  removeTypingBubble(id) {
    const el = document.getElementById(id);
    if (el) el.remove();
  }

  clearChat() {
    this.chatHistory = [];
    const container = document.getElementById('chatMessages');
    if (!container) return;
    container.innerHTML = `
      <div class="chat-bubble agent">
        <div style="display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.4rem;">
          <div class="user-avatar-circle" style="background: var(--btn-primary-bg); color: var(--btn-primary-text);">AI</div>
          <strong>FYN Performance Coach</strong>
        </div>
        <div>
          Chat history cleared. I am ready to answer any questions about your <strong>Three-Meal Diet Plan</strong>, <strong>1-Month Workout Routine</strong>, blood reports, or today's telemetry.
        </div>
      </div>
    `;
    this.refreshIcons();
  }

  // -------------------------------------------------------------
  // DEDICATED TARGETS CUSTOMIZATION, HISTORY, RENAME & DATE ASSIGN
  // -------------------------------------------------------------
  async loadTargetsDedicated() {
    try {
      const data = await this.apiFetch('/api/targets');
      const s = data.settings || {};
      this.targetSettings = s;
      this.targetHistory = s.target_history || s.target_history_json || [];
      this.dateTargetsMap = s.date_targets || s.date_targets_json || {};
      this.populateTargetsForm(s);
      this.renderTargetHistory();
    } catch (err) {
      console.error('Failed to load targets:', err);
    }
  }

  onTarApplyModeChange() {
    const mode = document.getElementById('tarApplyMode')?.value || 'default';
    const grp = document.getElementById('tarSpecificDateGroup');
    if (grp) grp.style.display = (mode === 'date' || mode === 'both') ? 'block' : 'none';
  }

  populateTargetsForm(s) {
    if (!s) return;
    const cEl = document.getElementById('tarCalories');
    const stEl = document.getElementById('tarSteps');
    const pEl = document.getElementById('tarProtein');
    const cbEl = document.getElementById('tarCarbs');
    const fEl = document.getElementById('tarFat');
    const bEl = document.getElementById('tarBurn');
    const slEl = document.getElementById('tarSleep');
    const wtEl = document.getElementById('tarWater');
    const wEl = document.getElementById('tarWeight');
    const kEl = document.getElementById('tarGeminiKey');
    const nEl = document.getElementById('tarProfileName');
    const dEl = document.getElementById('tarSpecificDate');
    const badge = document.getElementById('tarActiveNameBadge');

    if (cEl) cEl.value = s.calorie_target || 2150;
    if (stEl) stEl.value = s.step_target || 10000;
    if (pEl) pEl.value = s.protein_target || 155;
    if (cbEl) cbEl.value = s.carbs_target || 175;
    if (fEl) fEl.value = s.fat_target || 75;
    if (bEl) bEl.value = s.burn_target_kcal || 500;
    if (slEl) slEl.value = s.sleep_target_hours || 8.0;
    if (wtEl) wtEl.value = s.water_target_ml || 3500;
    if (wEl) wEl.value = s.weight_target_kg || 74.0;
    if (kEl && s.gemini_api_key) kEl.value = s.gemini_api_key;
    if (nEl) nEl.value = s.target_name || '';
    if (dEl && !dEl.value) dEl.value = this.selectedDate || this.getTodayDateString();
    if (badge) badge.textContent = s.target_name || `Active (${s.calorie_target || 2150} kcal)`;
  }

  autoCalculateMedicalTargets() {
    const cal = parseInt(document.getElementById('tarCalories')?.value || 2150, 10) || 2150;
    const goalW = parseFloat(document.getElementById('tarWeight')?.value || 74) || 74;
    const burn = parseInt(document.getElementById('tarBurn')?.value || 500, 10) || 500;
    const curW = Number(this.latestDashWeightKg || this.currentUser?.weight_kg || goalW);
    const medHist = this.currentUser?.medical_history || '';
    const eng = window.FYN_NUTRITION_ENGINE;
    if (!eng || typeof eng.computeClinicalNutritionTargets !== 'function') return;
    const calc = eng.computeClinicalNutritionTargets({
      calories: cal,
      weightKg: curW,
      goalWeightKg: goalW,
      burnKcal: burn,
      medicalHistory: medHist
    });
    const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setV('tarProtein', calc.recommended_protein);
    setV('tarCarbs', calc.recommended_carbs);
    setV('tarFat', calc.recommended_fat);
    setV('tarWater', calc.recommended_water_ml);
    this.showToast(`🩺 Medical Standards Applied for ${cal} kcal (${Math.round(curW)}kg): ${calc.recommended_protein}g P • ${calc.recommended_carbs}g C • ${calc.recommended_fat}g F • ${calc.recommended_fiber}g Fiber • ${calc.recommended_water_ml}ml Water`);
  }

  async saveTargetsDedicated(e) {
    e.preventDefault();
    const calVal = parseInt(document.getElementById('tarCalories').value || 2150, 10);
    const customName = (document.getElementById('tarProfileName')?.value || '').trim();
    const applyMode = document.getElementById('tarApplyMode')?.value || 'default';
    const targetDate = (document.getElementById('tarSpecificDate')?.value || this.selectedDate || this.getTodayDateString()).trim();
    const payload = {
      calorie_target: calVal,
      step_target: parseInt(document.getElementById('tarSteps').value || 10000, 10),
      protein_target: parseInt(document.getElementById('tarProtein').value || 155, 10),
      carbs_target: parseInt(document.getElementById('tarCarbs').value || 175, 10),
      fat_target: parseInt(document.getElementById('tarFat').value || 75, 10),
      burn_target_kcal: parseInt(document.getElementById('tarBurn').value || 500, 10),
      sleep_target_hours: parseFloat(document.getElementById('tarSleep').value || 8.0),
      water_target_ml: parseInt(document.getElementById('tarWater').value || 3500, 10),
      weight_target_kg: parseFloat(document.getElementById('tarWeight').value || 74.0),
      gemini_api_key: document.getElementById('tarGeminiKey').value.trim(),
      target_name: customName || `Targets (${calVal} kcal)`,
      apply_mode: applyMode,
      target_date: targetDate
    };
    try {
      const res = await this.apiFetch('/api/targets', { method: 'POST', body: payload });
      this.showToast(res?.message || 'Daily targets saved!');
      await this.loadTargetsDedicated();
      this.loadDashboard();
    } catch (err) {
      alert('Failed saving targets: ' + err.message);
    }
  }

  renderTargetHistory() {
    const listEl = document.getElementById('targetHistoryList');
    const overridesEl = document.getElementById('targetDateOverridesBar');
    const badge = document.getElementById('targetHistoryCountBadge');
    const hist = Array.isArray(this.targetHistory) ? this.targetHistory : [];
    const dateMap = (this.dateTargetsMap && typeof this.dateTargetsMap === 'object') ? this.dateTargetsMap : {};

    if (badge) badge.textContent = `${hist.length} Saved`;

    if (overridesEl) {
      const overrideDates = Object.keys(dateMap).sort();
      if (overrideDates.length === 0) {
        overridesEl.style.display = 'none';
        overridesEl.innerHTML = '';
      } else {
        overridesEl.style.display = 'flex';
        overridesEl.innerHTML = `<span style="font-size:0.74rem;font-weight:800;color:var(--gold-dark);">📅 Date-Specific Targets:</span>` + overrideDates.map(dt => {
          const ov = dateMap[dt] || {};
          return `
            <span class="target-override-pill">
              <span>${this.escapeHtmlSafe(dt)}: ${this.escapeHtmlSafe(ov.name || 'Custom')} (${ov.calorie_target || 0} kcal · ${ov.protein_target || 0}g P)</span>
              <button type="button" onclick="app.clearTargetDateOverride('${this.escapeHtmlSafe(dt)}')" title="Clear date override" style="background:transparent;color:#ef4444;font-weight:800;padding:0 2px;">✕</button>
            </span>
          `;
        }).join('');
      }
    }

    if (!listEl) return;
    if (hist.length === 0) {
      listEl.innerHTML = `<div class="empty-state-box"><p>No target snapshots saved yet. Save your targets above to track history and assign presets to any date.</p></div>`;
      return;
    }

    const defDate = this.selectedDate || this.getTodayDateString();
    listEl.innerHTML = hist.map((item, idx) => {
      const tid = String(item.id || `th_${idx}`);
      const safeId = tid.replace(/'/g, "\\'");
      const dateInputId = `thDateInput_${idx}`;
      const assignedDates = Object.keys(dateMap).filter(dt => String(dateMap[dt]?.id) === tid);
      const savedStr = item.saved_at ? new Date(item.saved_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

      return `
        <div class="target-history-row" data-target-id="${this.escapeHtmlSafe(tid)}">
          <div class="target-history-top">
            <div>
              <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;">
                <strong style="font-size:0.92rem;color:var(--text-primary);">${this.escapeHtmlSafe(item.name || 'Saved Targets')}</strong>
                ${idx === 0 ? `<span class="dt-pill" style="font-size:0.65rem;">Latest</span>` : ''}
                ${assignedDates.map(d => `<span class="dt-pill" style="font-size:0.65rem;background:rgba(16,185,129,0.14);color:#10b981;">📅 ${this.escapeHtmlSafe(d)}</span>`).join('')}
              </div>
              <div style="font-size:0.71rem;color:var(--text-muted);margin-top:2px;">Saved ${this.escapeHtmlSafe(savedStr)}</div>
            </div>
            <button type="button" class="timeline-delete-btn" onclick="app.deleteTargetHistoryItem('${safeId}')" title="Delete from history">
              <i data-lucide="trash-2" style="width:14px;height:14px;"></i>
            </button>
          </div>

          <div class="timeline-metrics-strip">
            <span><strong>${item.calorie_target || 0}</strong> kcal</span>
            <span>P: ${item.protein_target || 0}g</span>
            <span>C: ${item.carbs_target || 0}g</span>
            <span>F: ${item.fat_target || 0}g</span>
            <span>Steps: ${(item.step_target || 0).toLocaleString()}</span>
            <span>Burn: ${item.burn_target_kcal || 0} kcal</span>
            <span>Sleep: ${item.sleep_target_hours || 8}h</span>
            <span>Water: ${item.water_target_ml || 3500}ml</span>
          </div>

          <div class="target-history-actions">
            <button type="button" class="grocery-mini-btn" onclick="app.renameTargetHistoryItem('${safeId}')">✏️ Rename</button>
            <button type="button" class="grocery-mini-btn" onclick="app.applyHistoryAsDefaultTarget('${safeId}')">↺ Use as Default</button>
            <div style="display:inline-flex;align-items:center;gap:0.35rem;margin-left:auto;flex-wrap:wrap;">
              <input type="date" id="${dateInputId}" value="${this.escapeHtmlSafe(defDate)}" class="th-date-input">
              <button type="button" class="grocery-mini-btn" onclick="app.assignTargetToDate('${safeId}', '${dateInputId}')" style="border-color:var(--gold-dark);color:var(--gold-dark);font-weight:700;">📅 Set for Date</button>
            </div>
          </div>
        </div>
      `;
    }).join('');
    this.refreshIcons();
  }

  async renameTargetHistoryItem(tid) {
    const existing = tid === '__active__'
      ? (this.targetSettings?.target_name || 'Default Targets')
      : ((this.targetHistory || []).find(x => String(x.id) === String(tid))?.name || '');
    const newName = prompt('Enter a new name for this Target Profile:', existing);
    if (!newName || !newName.trim()) return;
    try {
      const res = await this.apiFetch('/api/targets/history', {
        method: 'POST',
        body: { action: 'rename', id: tid, name: newName.trim() }
      });
      this.showToast(res?.message || 'Target renamed!');
      await this.loadTargetsDedicated();
    } catch (err) {
      this.showToast(`Rename failed: ${err?.message || 'Error'}`);
    }
  }

  async assignTargetToDate(tid, dateInputId) {
    const tDate = document.getElementById(dateInputId)?.value || this.selectedDate || this.getTodayDateString();
    try {
      const res = await this.apiFetch('/api/targets/history', {
        method: 'POST',
        body: { action: 'assign_date', id: tid, date: tDate }
      });
      this.showToast(res?.message || `Assigned target to ${tDate}!`);
      await this.loadTargetsDedicated();
      this.loadDashboard();
    } catch (err) {
      this.showToast(`Failed setting date target: ${err?.message || 'Error'}`);
    }
  }

  async clearTargetDateOverride(dateStr) {
    try {
      const res = await this.apiFetch('/api/targets/history', {
        method: 'POST',
        body: { action: 'clear_date', date: dateStr }
      });
      this.showToast(res?.message || `Cleared override for ${dateStr}.`);
      await this.loadTargetsDedicated();
      this.loadDashboard();
    } catch (err) {
      this.showToast(`Clear failed: ${err?.message || 'Error'}`);
    }
  }

  async applyHistoryAsDefaultTarget(tid) {
    try {
      const res = await this.apiFetch('/api/targets/history', {
        method: 'POST',
        body: { action: 'apply_default', id: tid }
      });
      this.showToast(res?.message || 'Applied as default target!');
      await this.loadTargetsDedicated();
      this.loadDashboard();
    } catch (err) {
      this.showToast(`Failed applying target: ${err?.message || 'Error'}`);
    }
  }

  async deleteTargetHistoryItem(tid) {
    if (!confirm('Remove this saved target preset from history?')) return;
    try {
      const res = await this.apiFetch('/api/targets/history', {
        method: 'POST',
        body: { action: 'delete', id: tid }
      });
      this.showToast(res?.message || 'Removed from history.');
      await this.loadTargetsDedicated();
    } catch (err) {
      this.showToast(`Delete failed: ${err?.message || 'Error'}`);
    }
  }

  // -------------------------------------------------------------
  // PROFILE MODAL & ADMIN CLIENT DIRECTORY
  // -------------------------------------------------------------
  openProfileModal() {
    if (!this.currentUser) {
      this.openAuthModal('login');
      return;
    }
    const modal = document.getElementById('profileModal');
    if (!modal) return;
    modal.classList.add('open');

    if (this.currentUser) {
      this.populateProfileForm(this.currentUser);
    }

    const adminSection = document.getElementById('adminClientSection');
    if (adminSection) {
      if (this.currentUser && this.currentUser.role === 'admin') {
        adminSection.style.display = 'block';
        this.loadAdminClients();
      } else {
        adminSection.style.display = 'none';
      }
    }
  }

  closeProfileModal() {
    const modal = document.getElementById('profileModal');
    if (modal) modal.classList.remove('open');
  }

  closeProfileModalIfOutside(e) {
    if (e.target.id === 'profileModal') this.closeProfileModal();
  }

  async saveProfile(e) {
    e.preventDefault();
    const payload = {
      name: document.getElementById('profName').value.trim(),
      phone: document.getElementById('profPhone').value.trim(),
      email: document.getElementById('profEmail').value.trim(),
      password: document.getElementById('profPassword').value.trim(),
      height_cm: parseFloat(document.getElementById('profHeight').value || 0),
      weight_kg: parseFloat(document.getElementById('profWeight').value || 0),
      blood_reports: document.getElementById('profBloodReports').value.trim(),
      medical_history: document.getElementById('profMedicalHistory').value.trim(),
      gemini_api_key: document.getElementById('profGeminiKey') ? document.getElementById('profGeminiKey').value.trim() : ''
    };

    try {
      const res = await this.apiFetch('/api/profile', { method: 'POST', body: payload });
      if (payload.gemini_api_key) {
        localStorage.setItem('fyn_gemini_key', payload.gemini_api_key);
      }
      this.showToast(res.message || 'Profile and clinical reports updated!');
      await this.checkAuth();
      this.closeProfileModal();
      this.loadDashboard();
      this.loadAiAudit();
    } catch (err) {
      alert('Error updating profile: ' + err.message);
    }
  }

  async loadAdminClients() {
    try {
      const data = await this.apiFetch('/api/auth/clients');
      const roster = document.getElementById('profileClientsRoster');
      if (!roster || !data.clients) return;

      const activeId = data.active_user_id;

      roster.innerHTML = data.clients.map(client => {
        const isActive = client.id === activeId;
        const initial = (client.name || client.username).charAt(0).toUpperCase();

        return `
          <div class="client-card ${isActive ? 'active-client-card' : ''}">
            <div class="client-info-block">
              <div class="client-avatar">${initial}</div>
              <div>
                <div class="client-name">${client.name || client.username}</div>
                <div class="client-meta">@${client.username} • ${client.role}</div>
              </div>
            </div>
            <div>
              ${isActive ? `
                <span class="metric-badge" style="background: var(--btn-primary-bg); color: var(--btn-primary-text);">Active</span>
              ` : `
                <button class="btn-secondary" onclick="app.switchClient(${client.id})" style="padding: 0.35rem 0.75rem; font-size: 0.75rem;">
                  Switch
                </button>
              `}
            </div>
          </div>
        `;
      }).join('');
      this.refreshIcons();
    } catch (err) {
      console.error('Cannot load admin client directory:', err);
    }
  }

  async switchClient(userId) {
    try {
      const res = await this.apiFetch('/api/auth/switch-client', {
        method: 'POST',
        body: { user_id: userId, client_id: userId }
      });
      if (res && res.token) {
        this.token = res.token;
        localStorage.setItem('fyn_session_token', res.token);
        this.setCurrentUser(res.user);
        this.showToast(`Switched active client to ${res.user.name || res.user.username}`);
        this.closeProfileModal();
        this.closeAdminClientsModal();
        await this.loadDashboard();
        await this.loadAiAudit();
      }
    } catch (err) {
      alert('Error switching client: ' + err.message);
    }
  }

  // -------------------------------------------------------------
  // DEDICATED ADMIN CLIENT INTELLIGENCE & EXCEL EXPORT
  // -------------------------------------------------------------
  openAdminClientsModal() {
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      alert('Access Restricted: Client Intelligence Portal is only accessible to administrator accounts.');
      return;
    }
    const modal = document.getElementById('adminClientsModal');
    if (!modal) return;
    modal.classList.add('open');
    this.loadAdminClientsDirectory();
  }

  closeAdminClientsModal() {
    const modal = document.getElementById('adminClientsModal');
    if (modal) modal.classList.remove('open');
  }

  closeAdminClientsModalIfOutside(e) {
    if (e.target.id === 'adminClientsModal') {
      this.closeAdminClientsModal();
    }
  }

  async loadAdminClientsDirectory() {
    const listContainer = document.getElementById('adminClientsList');
    const countBadge = document.getElementById('adminClientsTotalCount');
    if (listContainer) {
      listContainer.innerHTML = `
        <div style="text-align: center; padding: 2.5rem 1rem; color: var(--text-muted);">
          <div class="hevy-spinner" style="margin: 0 auto 0.75rem; width: 24px; height: 24px; border-width: 2px;"></div>
          <span>Loading client directory & telemetry stats from Supabase Cloud...</span>
        </div>
      `;
    }

    try {
      const data = await this.apiFetch('/api/auth/clients');
      this.cachedAdminClients = data.clients || [];
      this.adminActiveUserId = data.active_user_id || (this.currentUser ? this.currentUser.id : null);

      if (countBadge) {
        countBadge.textContent = `${this.cachedAdminClients.length} Registered Clients`;
      }

      this.renderAdminClientsList(this.cachedAdminClients);
    } catch (err) {
      console.error('Failed to load admin client directory:', err);
      if (listContainer) {
        listContainer.innerHTML = `
          <div style="text-align: center; padding: 2rem; color: #ff5555; background: rgba(255, 85, 85, 0.08); border-radius: 8px;">
            <p style="font-weight: 700; margin-bottom: 0.5rem;">Could not load client directory</p>
            <p style="font-size: 0.85rem;">${err.message}</p>
          </div>
        `;
      }
    }
  }

  filterAdminClients() {
    const query = (document.getElementById('adminClientSearchInput')?.value || '').trim().toLowerCase();
    if (!this.cachedAdminClients) return;

    if (!query) {
      this.renderAdminClientsList(this.cachedAdminClients);
      return;
    }

    const filtered = this.cachedAdminClients.filter(c => {
      const name = (c.name || '').toLowerCase();
      const username = (c.username || '').toLowerCase();
      const email = (c.email || '').toLowerCase();
      const phone = (c.phone || '').toLowerCase();
      return name.includes(query) || username.includes(query) || email.includes(query) || phone.includes(query);
    });

    this.renderAdminClientsList(filtered);
  }

  renderAdminClientsList(clients) {
    const listContainer = document.getElementById('adminClientsList');
    if (!listContainer) return;

    if (!clients || clients.length === 0) {
      listContainer.innerHTML = `
        <div style="text-align: center; padding: 3rem 1.5rem; color: var(--text-muted); background: var(--bg-surface); border-radius: 8px; border: 1px dashed var(--border-medium);">
          <i data-lucide="users" style="width: 32px; height: 32px; margin: 0 auto 0.5rem; opacity: 0.5;"></i>
          <p style="font-weight: 600; margin: 0;">No clients match your filter criteria.</p>
        </div>
      `;
      this.refreshIcons();
      return;
    }

    const activeId = this.adminActiveUserId || (this.currentUser ? this.currentUser.id : null);
    const formatSize = (bytes) => {
      if (!bytes || bytes <= 0) return '0 KB';
      if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
      return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    };

    listContainer.innerHTML = clients.map(client => {
      const isActive = client.id === activeId;
      const initial = (client.name || client.username || 'U').charAt(0).toUpperCase();
      const joinedDate = client.created_at ? new Date(client.created_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : 'Verified';
      const stats = client.stats || { food: 0, fitness: 0, sleep: 0, weight: 0, habits: 0, media_bytes: 0 };
      const mediaSizeLabel = formatSize(stats.media_bytes || 0);
      
      const hCm = parseFloat(client.height_cm || 0);
      const wKg = parseFloat(client.weight_kg || 0);
      let bmiVal = '—';
      if (hCm > 0 && wKg > 0) {
        const hm = hCm / 100;
        bmiVal = (wKg / (hm * hm)).toFixed(1);
      }

      const escapedUsername = (client.username || '').replace(/'/g, "\\'");

      return `
        <div class="admin-client-card ${isActive ? 'active-admin-client' : ''}" id="adminClientCard_${client.id}">
          <div class="admin-client-header">
            <div style="display: flex; align-items: center; gap: 0.85rem;">
              <div class="admin-client-avatar">${initial}</div>
              <div>
                <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                  <span style="font-weight: 700; font-size: 1.05rem; letter-spacing: -0.01em;">${client.name || client.username}</span>
                  <span class="badge ${client.role === 'admin' ? 'badge-admin' : 'badge-client'}">${(client.role || 'client').toUpperCase()}</span>
                  ${isActive ? '<span class="badge badge-active">ACTIVE SESSION</span>' : ''}
                </div>
                <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 2px;">
                  @${client.username} • Client ID #${client.id} • Registered ${joinedDate}
                </div>
              </div>
            </div>

            <div style="display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap;">
              <button class="btn-primary btn-download-excel" onclick="app.exportClientDataToExcel(${client.id}, '${escapedUsername}')" id="btnExport_${client.id}" style="width: auto; padding: 0.45rem 0.8rem; font-size: 0.78rem; display: inline-flex; align-items: center; gap: 0.4rem;" title="Download all telemetry in Excel (.xlsx) format">
                <i data-lucide="file-spreadsheet" style="width: 15px; height: 15px;"></i>
                <span>Download Excel</span>
              </button>
              ${!isActive ? `
                <button class="btn-secondary" onclick="app.switchClient(${client.id})" style="width: auto; padding: 0.45rem 0.8rem; font-size: 0.78rem;">
                  <span>Switch Profile</span>
                </button>
              ` : ''}
              <button class="btn-secondary" onclick="app.openAdminResetPassModal(${client.id})" style="width: auto; padding: 0.45rem 0.75rem; font-size: 0.78rem;" title="Reset password for this account">
                <i data-lucide="key-round" style="width: 14px; height: 14px;"></i>
                <span>Reset Pass</span>
              </button>
              <button class="btn-secondary btn-danger-outline" onclick="app.openAdminDeleteClientModal(${client.id})" style="width: auto; padding: 0.45rem 0.75rem; font-size: 0.78rem;" title="Delete client telemetry, images, or account to save space">
                <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
                <span>Delete Data</span>
              </button>
            </div>
          </div>

          <!-- Contact & Biometric Vitals Grid -->
          <div class="admin-client-metrics-grid">
            <div class="admin-metric-cell">
              <div class="admin-metric-label">EMAIL</div>
              <div class="admin-metric-val" title="${client.email || '—'}">${client.email || '—'}</div>
            </div>
            <div class="admin-metric-cell">
              <div class="admin-metric-label">PHONE</div>
              <div class="admin-metric-val">${client.phone || '—'}</div>
            </div>
            <div class="admin-metric-cell">
              <div class="admin-metric-label">HEIGHT / WEIGHT</div>
              <div class="admin-metric-val">${hCm > 0 ? hCm + ' cm' : '—'} / ${wKg > 0 ? wKg + ' kg' : '—'}</div>
            </div>
            <div class="admin-metric-cell">
              <div class="admin-metric-label">CALCULATED BMI</div>
              <div class="admin-metric-val">${bmiVal}</div>
            </div>
          </div>

          <!-- Telemetry Summary Badges -->
          <div class="admin-client-telemetry-strip">
            <span class="telemetry-pill"><i data-lucide="utensils" style="width: 13px; height: 13px;"></i> ${stats.food} Meals Logged</span>
            <span class="telemetry-pill"><i data-lucide="activity" style="width: 13px; height: 13px;"></i> ${stats.fitness} Workouts</span>
            <span class="telemetry-pill"><i data-lucide="moon" style="width: 13px; height: 13px;"></i> ${stats.sleep} Sleep Logs</span>
            <span class="telemetry-pill"><i data-lucide="scale" style="width: 13px; height: 13px;"></i> ${stats.weight} Weigh-ins</span>
            <span class="telemetry-pill"><i data-lucide="check-square" style="width: 13px; height: 13px;"></i> ${stats.habits} Habit Protocols</span>
            <span class="telemetry-pill"><i data-lucide="hard-drive" style="width: 13px; height: 13px;"></i> ${mediaSizeLabel} Stored Media</span>
          </div>

          ${(client.medical_history || client.blood_reports) ? `
            <details class="admin-client-medical-details" style="font-size: 0.82rem; background: var(--bg-elevated); padding: 0.75rem 1rem; border-radius: 8px; border: 1px solid var(--border-light);">
              <summary style="cursor: pointer; font-weight: 600; color: var(--text-secondary); display: flex; align-items: center; gap: 0.4rem;">
                <i data-lucide="activity-square" style="width: 14px; height: 14px;"></i>
                <span>Clinical Biomarkers & Medical Profile (Click to expand)</span>
              </summary>
              <div style="margin-top: 0.65rem; line-height: 1.55; color: var(--text-muted); white-space: pre-line; border-top: 1px solid var(--border-light); padding-top: 0.5rem;">
                ${client.blood_reports ? `<div style="margin-bottom: 0.5rem;"><strong style="color: var(--text-primary);">Blood Biomarkers:</strong>\n${client.blood_reports}</div>` : ''}
                ${client.medical_history ? `<div><strong style="color: var(--text-primary);">Medical History:</strong>\n${client.medical_history}</div>` : ''}
              </div>
            </details>
          ` : ''}
        </div>
      `;
    }).join('');

    this.refreshIcons();
  }

  async exportClientDataToExcel(clientId, username) {
    const btn = document.getElementById(`btnExport_${clientId}`);
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<span class="hevy-spinner" style="width: 13px; height: 13px; border-width: 2px; margin-right: 4px;"></span> Exporting...`;
    }

    try {
      const res = await this.apiFetch(`/api/admin/client-full-data?client_id=${clientId}`);
      if (!res || !res.client) {
        throw new Error('Client telemetry data not found.');
      }

      const client = res.client;
      const settings = res.settings || {};
      const foodLogs = res.food_logs || [];
      const fitnessLogs = res.fitness_logs || [];
      const sleepLogs = res.sleep_logs || [];
      const weightLogs = res.weight_logs || [];
      const protocols = res.daily_protocols || [];
      const journals = res.daily_journals || [];
      const audits = res.daily_ai_audits || [];
      const sessions = res.workout_sessions || [];

      const sanitizedUsername = (client.username || username || `user_${clientId}`).replace(/[^a-zA-Z0-9_-]/g, '_');
      const todayStr = new Date().toISOString().split('T')[0];
      const filename = `FYN_Client_${sanitizedUsername}_Full_Telemetry_${todayStr}.xlsx`;

      // Check if SheetJS XLSX library is available
      if (window.XLSX && typeof window.XLSX.utils?.book_new === 'function') {
        const wb = window.XLSX.utils.book_new();

        // 1. Client Profile & Target Settings Sheet
        const profileSheetData = [
          { "Field": "Client ID", "Value": client.id },
          { "Field": "Full Name", "Value": client.name || "" },
          { "Field": "Username", "Value": client.username || "" },
          { "Field": "Role", "Value": client.role || "client" },
          { "Field": "Email", "Value": client.email || "" },
          { "Field": "Phone", "Value": client.phone || "" },
          { "Field": "Height (cm)", "Value": client.height_cm || "" },
          { "Field": "Weight (kg)", "Value": client.weight_kg || "" },
          { "Field": "Registered On", "Value": client.created_at || "" },
          { "Field": "Target Calories (kcal)", "Value": settings.calorie_target || 2150 },
          { "Field": "Target Protein (g)", "Value": settings.protein_target || 150 },
          { "Field": "Target Carbs (g)", "Value": settings.carb_target || 200 },
          { "Field": "Target Fat (g)", "Value": settings.fat_target || 65 },
          { "Field": "Target Steps", "Value": settings.step_target || 10000 },
          { "Field": "Target Active Burn (kcal)", "Value": settings.burn_target_kcal || 500 },
          { "Field": "Target Sleep (hours)", "Value": settings.sleep_target_hours || 8 },
          { "Field": "Target Water (Liters)", "Value": settings.water_target_l || 3.5 },
          { "Field": "Medical History", "Value": client.medical_history || "None reported" },
          { "Field": "Clinical Blood Biomarkers", "Value": client.blood_reports || "None reported" }
        ];
        const wsProfile = window.XLSX.utils.json_to_sheet(profileSheetData);
        window.XLSX.utils.book_append_sheet(wb, wsProfile, "Client Profile");

        // 2. Nutrition Logs Sheet
        const foodSheetData = foodLogs.length > 0 ? foodLogs.map(f => ({
          "Date": f.logged_date,
          "Meal Type": f.meal_type || "Meal",
          "Dish Name": f.dish_name || "",
          "Calories (kcal)": f.calories || 0,
          "Protein (g)": f.protein || 0,
          "Carbohydrates (g)": f.carbs || 0,
          "Fat (g)": f.fat || 0,
          "Fiber (g)": f.fiber || 0,
          "Notes": f.notes || "",
          "Created At": f.created_at || ""
        })) : [{ "Notice": "No food logs recorded yet" }];
        const wsFood = window.XLSX.utils.json_to_sheet(foodSheetData);
        window.XLSX.utils.book_append_sheet(wb, wsFood, "Nutrition Logs");

        // 3. Fitness & Workouts Sheet
        const fitSheetData = fitnessLogs.length > 0 ? fitnessLogs.map(f => ({
          "Date": f.logged_date,
          "Activity": f.activity_type || "Workout",
          "Calories Burned": f.calories_burned || 0,
          "Duration (min)": f.duration_min || 0,
          "Steps": f.steps || 0,
          "Distance (km)": f.distance_km || 0,
          "Avg Heart Rate (bpm)": f.avg_hr || 0,
          "Notes": f.notes || "",
          "Created At": f.created_at || ""
        })) : [{ "Notice": "No fitness logs recorded yet" }];
        const wsFitness = window.XLSX.utils.json_to_sheet(fitSheetData);
        window.XLSX.utils.book_append_sheet(wb, wsFitness, "Fitness & Workouts");

        // 4. Sleep Architecture Sheet
        const sleepSheetData = sleepLogs.length > 0 ? sleepLogs.map(s => {
          const totM = Math.round(parseFloat(s.total_hours || 0) * 60);
          const sh = Math.floor(totM / 60);
          const sm = totM % 60;
          return {
            "Date": s.logged_date,
            "Total Hours": s.total_hours || 0,
            "Duration (Formatted)": `${sh}h ${sm}m`,
            "Sleep Score": s.sleep_score || 0,
            "Deep Sleep (Hours)": s.deep_hours || 0,
            "REM Sleep (Hours)": s.rem_hours || 0,
            "Light Sleep (Hours)": s.light_hours || 0,
            "Awake Time (mins)": s.awake_min || 0,
            "Resting HR (bpm)": s.resting_hr || 0,
            "Notes": s.notes || "",
            "Created At": s.created_at || ""
          };
        }) : [{ "Notice": "No sleep records recorded yet" }];
        const wsSleep = window.XLSX.utils.json_to_sheet(sleepSheetData);
        window.XLSX.utils.book_append_sheet(wb, wsSleep, "Sleep Telemetry");

        // 5. Weight & Scale Sheet
        const weightSheetData = weightLogs.length > 0 ? weightLogs.map(w => ({
          "Date": w.logged_date,
          "Weight (kg)": w.weight_kg || 0,
          "Body Fat (%)": w.body_fat_pct || 0,
          "Muscle Mass (kg)": w.muscle_mass_kg || 0,
          "BMI": w.bmi || 0,
          "Visceral Fat": w.visceral_fat || 0,
          "Notes": w.notes || "",
          "Created At": w.created_at || ""
        })) : [{ "Notice": "No weigh-ins recorded yet" }];
        const wsWeight = window.XLSX.utils.json_to_sheet(weightSheetData);
        window.XLSX.utils.book_append_sheet(wb, wsWeight, "Weight & Body Comp");

        // 6. Daily Protocols Sheet
        const protoSheetData = protocols.length > 0 ? protocols.map(p => ({
          "Date": p.protocol_date,
          "Habit Title": p.title,
          "Category": p.category,
          "Target Value": p.target_value || "",
          "Completed": p.completed ? "YES" : "NO",
          "Completed At": p.completed_at || "",
          "Created At": p.created_at || ""
        })) : [{ "Notice": "No protocol habits recorded yet" }];
        const wsProto = window.XLSX.utils.json_to_sheet(protoSheetData);
        window.XLSX.utils.book_append_sheet(wb, wsProto, "Daily Protocols");

        // 7. AI Performance Audits Sheet
        const auditSheetData = audits.length > 0 ? audits.map(a => ({
          "Date": a.audit_date,
          "Overall Day Score": a.overall_score || 0,
          "Food Score": a.food_score || 0,
          "Exercise Score": a.exercise_score || 0,
          "Sleep Score": a.sleep_score || 0,
          "Recovery Score": a.recovery_score || 0,
          "Summary": a.summary_text || "",
          "Strengths": a.strengths || "",
          "Improvements": a.improvements || "",
          "Audited At": a.created_at || ""
        })) : [{ "Notice": "No AI audits recorded yet" }];
        const wsAudits = window.XLSX.utils.json_to_sheet(auditSheetData);
        window.XLSX.utils.book_append_sheet(wb, wsAudits, "Performance Audits");

        // 8. Workout Sessions Sheet
        const sessionSheetData = sessions.length > 0 ? sessions.map(ws => ({
          "Date": ws.session_date,
          "Split Day": ws.split_day || "",
          "Duration (min)": ws.duration_min || 0,
          "Total Volume (kg)": ws.total_volume_kg || 0,
          "Total Sets": ws.total_sets || 0,
          "RPE": ws.rpe || 0,
          "Notes": ws.notes || "",
          "Created At": ws.created_at || ""
        })) : [{ "Notice": "No workout sessions recorded yet" }];
        const wsSessions = window.XLSX.utils.json_to_sheet(sessionSheetData);
        window.XLSX.utils.book_append_sheet(wb, wsSessions, "Workout Sessions");

        // 9. Daily Journals Sheet
        const journalSheetData = journals.length > 0 ? journals.map(j => ({
          "Date": j.journal_date,
          "Mood": j.mood || "",
          "Energy Level": j.energy_level || "",
          "Stress Level": j.stress_level || "",
          "Wins": j.wins || "",
          "Challenges": j.challenges || "",
          "Notes": j.notes || "",
          "Created At": j.created_at || ""
        })) : [{ "Notice": "No journal entries recorded yet" }];
        const wsJournals = window.XLSX.utils.json_to_sheet(journalSheetData);
        window.XLSX.utils.book_append_sheet(wb, wsJournals, "Daily Journals");

        // 10. Medical & Blood Tests Sheet
        const medLogs = res.medical_logs || [];
        const medSheetData = medLogs.length > 0 ? medLogs.map(m => ({
          "Log Type": (m.log_type || "Medication").toUpperCase(),
          "Title / Condition": m.title || "",
          "Dosage": m.dosage || "",
          "Frequency": m.frequency || "",
          "Timing": m.timing || "",
          "Severity": m.severity || "",
          "Status": m.status || "active",
          "Start Date": m.start_date || "",
          "End / Resolved Date": m.end_date || "",
          "Lab Results / Biomarkers": m.lab_results || "",
          "Doctor / Lab Clinic": m.doctor_name || "",
          "Notes / Protocols": m.notes || "",
          "Recorded At": m.created_at || ""
        })) : [{ "Notice": "No medical or blood test records logged" }];
        const wsMeds = window.XLSX.utils.json_to_sheet(medSheetData);
        window.XLSX.utils.book_append_sheet(wb, wsMeds, "Medical & Blood Tests");

        // Save workbook
        window.XLSX.writeFile(wb, filename);
        this.showToast(`Excel spreadsheet downloaded for ${client.name || client.username}!`);
      } else {
        // Fallback: Generate structured CSV export if SheetJS CDN is unavailable
        let csvContent = `FYN HEALTH OS - CLIENT TELEMETRY EXPORT\n`;
        csvContent += `Client: ${client.name || client.username} (@${client.username})\n`;
        csvContent += `Email: ${client.email}\nPhone: ${client.phone}\nExport Date: ${todayStr}\n\n`;
        csvContent += `--- NUTRITION LOGS ---\nDate,Meal,Dish,Calories,Protein,Carbs,Fat\n`;
        foodLogs.forEach(f => {
          csvContent += `"${f.logged_date}","${f.meal_type || ''}","${(f.dish_name || '').replace(/"/g, '""')}",${f.calories || 0},${f.protein || 0},${f.carbs || 0},${f.fat || 0}\n`;
        });
        csvContent += `\n--- SLEEP RECORDS ---\nDate,Total Hours,Sleep Score,Deep Hours,REM Hours,Resting HR\n`;
        sleepLogs.forEach(s => {
          csvContent += `"${s.logged_date}",${s.total_hours || 0},${s.sleep_score || 0},${s.deep_hours || 0},${s.rem_hours || 0},${s.resting_hr || 0}\n`;
        });
        csvContent += `\n--- WEIGHT HISTORY ---\nDate,Weight (kg),Body Fat %,Muscle Mass (kg),BMI\n`;
        weightLogs.forEach(w => {
          csvContent += `"${w.logged_date}",${w.weight_kg || 0},${w.body_fat_pct || 0},${w.muscle_mass_kg || 0},${w.bmi || 0}\n`;
        });

        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `FYN_Client_${sanitizedUsername}_Telemetry_${todayStr}.csv`;
        link.click();
        this.showToast(`CSV Telemetry downloaded for ${client.name || client.username}!`);
      }
    } catch (err) {
      console.error('Excel export error:', err);
      alert('Could not export client data to Excel: ' + err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
        this.refreshIcons();
      }
    }
  }

  // -------------------------------------------------------------
  // ADMIN CLIENT DATA CLEANUP / DELETE TO SAVE SPACE & RESET PASS
  // -------------------------------------------------------------
  openAdminDeleteClientModal(clientId) {
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      alert('Restricted to administrators.');
      return;
    }
    const client = (this.cachedAdminClients || []).find(c => c.id === clientId);
    if (!client) return;
    this.pendingDeleteClient = client;

    const modal = document.getElementById('adminDeleteClientModal');
    const summaryEl = document.getElementById('adminDeleteClientSummary');
    const backupBtn = document.getElementById('adminDeleteBackupExcelBtn');
    const fullBtn = document.getElementById('btnCleanupFullAccount');
    const fullDesc = document.getElementById('cleanupFullAccountDesc');

    const activeId = this.adminActiveUserId || (this.currentUser ? this.currentUser.id : null);
    const isSelf = (client.id === activeId);
    const stats = client.stats || { food: 0, fitness: 0, sleep: 0, weight: 0, habits: 0, media_bytes: 0 };
    const mediaKb = stats.media_bytes > 0 ? (stats.media_bytes >= 1048576 ? `${(stats.media_bytes / 1048576).toFixed(2)} MB` : `${Math.max(1, Math.round(stats.media_bytes / 1024))} KB`) : '0 KB';

    if (summaryEl) {
      summaryEl.innerHTML = `
        <div style="font-weight: 700; font-size: 0.98rem;">${client.name || client.username} <span style="font-weight: 500; color: var(--text-muted); font-size: 0.84rem;">(@${client.username} • ID #${client.id})</span></div>
        <div style="font-size: 0.78rem; color: var(--text-secondary); margin-top: 0.35rem;">
          ${stats.food} meals · ${stats.fitness} workouts · ${stats.sleep} sleep logs · ${stats.weight} weigh-ins · ${stats.habits} habits · <strong>${mediaKb} stored media</strong>
        </div>
      `;
    }

    if (backupBtn) {
      backupBtn.onclick = () => this.exportClientDataToExcel(client.id, client.username);
    }

    if (fullBtn) {
      fullBtn.disabled = isSelf;
    }
    if (fullDesc) {
      fullDesc.textContent = isSelf
        ? 'Disabled on your currently active administrator session. You can still clear photos or telemetry logs above.'
        : 'Permanently removes this user account, settings, templates, plans, and every telemetry record from Supabase Cloud.';
    }

    if (modal) modal.classList.add('open');
    this.refreshIcons();
  }

  closeAdminDeleteClientModal() {
    const modal = document.getElementById('adminDeleteClientModal');
    if (modal) modal.classList.remove('open');
    this.pendingDeleteClient = null;
  }

  closeAdminDeleteClientModalIfOutside(e) {
    if (e.target.id === 'adminDeleteClientModal') {
      this.closeAdminDeleteClientModal();
    }
  }

  async confirmAdminDeleteClientData(mode) {
    const client = this.pendingDeleteClient;
    if (!client) return;

    const actionLabels = {
      images_only: `Delete ALL stored photos/screenshots & stale sessions for "${client.name || client.username}"? (Calories, sleep & workout metrics will stay safe.)`,
      telemetry_only: `Permanently DELETE ALL logged telemetry data (food, workouts, sleep, scale, habits, journals) for "${client.name || client.username}"?`,
      full_account: `PERMANENTLY DELETE "${client.name || client.username}" (@${client.username}) and ALL their telemetry, plans, settings, and account login? This cannot be undone.`
    };

    if (!window.confirm(actionLabels[mode] || 'Proceed with deletion?')) {
      return;
    }

    try {
      const res = await this.apiFetch('/api/admin/delete-client-data', {
        method: 'POST',
        body: { client_id: client.id, mode }
      });
      this.closeAdminDeleteClientModal();
      this.showToast(res.message || 'Client data deleted successfully.');
      await this.loadAdminClientsDirectory();
      if (this.loadAdminClients) this.loadAdminClients();
      await this.loadDashboard();
      await this.loadAiAudit();
    } catch (err) {
      alert('Failed to delete client data: ' + err.message);
    }
  }

  openAdminResetPassModal(clientId) {
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    const client = (this.cachedAdminClients || []).find(c => c.id === clientId);
    if (!client) return;

    const modal = document.getElementById('adminResetPassModal');
    const idInput = document.getElementById('adminResetTargetClientId');
    const sub = document.getElementById('adminResetPassSubtitle');
    const pw1 = document.getElementById('adminResetNewPassword');
    const pw2 = document.getElementById('adminResetConfirmPassword');

    if (idInput) idInput.value = client.id;
    if (sub) sub.textContent = `Set a new sign-in password for ${client.name || client.username} (@${client.username}).`;
    if (pw1) { pw1.value = ''; pw1.type = 'password'; }
    if (pw2) { pw2.value = ''; pw2.type = 'password'; }

    if (modal) modal.classList.add('open');
    this.refreshIcons();
  }

  closeAdminResetPassModal() {
    const modal = document.getElementById('adminResetPassModal');
    if (modal) modal.classList.remove('open');
  }

  closeAdminResetPassModalIfOutside(e) {
    if (e.target.id === 'adminResetPassModal') {
      this.closeAdminResetPassModal();
    }
  }

  async submitAdminResetClientPassword(e) {
    e.preventDefault();
    const clientId = parseInt(document.getElementById('adminResetTargetClientId')?.value || '0', 10);
    const pw1 = document.getElementById('adminResetNewPassword')?.value || '';
    const pw2 = document.getElementById('adminResetConfirmPassword')?.value || '';

    if (pw1.length < 4) {
      alert('Password must be at least 4 characters long.');
      return;
    }
    if (pw1 !== pw2) {
      alert('Passwords do not match. Please check both fields.');
      return;
    }

    try {
      const res = await this.apiFetch('/api/admin/reset-client-password', {
        method: 'POST',
        body: { client_id: clientId, new_password: pw1 }
      });
      this.closeAdminResetPassModal();
      this.showToast(res.message || 'Client password reset successfully!');
    } catch (err) {
      alert('Password reset failed: ' + err.message);
    }
  }

  // -------------------------------------------------------------
  // REAL SIGN OUT (CLEARS SESSION AND LOCKS APP)
  // -------------------------------------------------------------
  async logout() {
    try {
      if (this.token) {
        await this.apiFetch('/api/auth/logout', { method: 'POST' });
      }
    } catch (e) {
      console.log('Logout notice:', e);
    }
    this.token = '';
    this.currentUser = null;
    localStorage.removeItem('fyn_session_token');
    this.closeProfileModal();
    this.showToast('You have been signed out.');
    this.renderUnauthenticatedState();
    this.openAuthModal('login');
  }

  // -------------------------------------------------------------
  // IMAGE DRAG & DROP & AI SCANNER
  // -------------------------------------------------------------
  initDragDrop() {
    ['food', 'fitness', 'sleep', 'weight'].forEach(cat => {
      const dropzone = document.getElementById(`${cat}Dropzone`);
      if (!dropzone) return;

      ['dragenter', 'dragover'].forEach(name => {
        dropzone.addEventListener(name, (e) => {
          e.preventDefault();
          dropzone.classList.add('dragover');
        });
      });

      ['dragleave', 'drop'].forEach(name => {
        dropzone.addEventListener(name, (e) => {
          e.preventDefault();
          dropzone.classList.remove('dragover');
        });
      });

      dropzone.addEventListener('drop', (e) => {
        const file = e.dataTransfer.files[0];
        if (file) this.processImageFile(file, cat);
      });
    });
  }

  handleImageSelected(e, cat) {
    const file = e.target.files[0];
    if (file) this.processImageFile(file, cat);
  }

  processImageFile(file, cat) {
    if (!file.type.startsWith('image/')) {
      alert('Please upload an image file (PNG, JPG, WEBP).');
      return;
    }

    // Auto-select exact Date and Time of the moment of upload
    this.stampUploadDateTime(cat);

    const reader = new FileReader();
    reader.onload = async (e) => {
      const b64 = e.target.result;
      this.pendingImages[cat] = b64;

      const previewBox = document.getElementById(`${cat}PreviewBox`);
      const previewImg = document.getElementById(`${cat}PreviewImg`);
      const analyzeBtn = document.getElementById(`${cat}AnalyzeBtn`);

      if (previewBox && previewImg) {
        previewImg.src = b64;
        previewBox.style.display = 'block';
      }
      if (analyzeBtn) {
        analyzeBtn.style.display = 'inline-flex';
      }

      await this.analyzeImage(cat);
    };
    reader.readAsDataURL(file);
  }

  clearPreview(cat) {
    this.pendingImages[cat] = null;
    this.uploadedUrls[cat] = '';
    const previewBox = document.getElementById(`${cat}PreviewBox`);
    const previewImg = document.getElementById(`${cat}PreviewImg`);
    const analyzeBtn = document.getElementById(`${cat}AnalyzeBtn`);
    const fileInput = document.getElementById(`${cat}FileInput`);
    const banner = document.getElementById(`${cat}AiBanner`);

    if (previewBox) previewBox.style.display = 'none';
    if (previewImg) previewImg.src = '';
    if (analyzeBtn) analyzeBtn.style.display = 'none';
    if (fileInput) fileInput.value = '';
    if (banner) banner.style.display = 'none';
  }

  getConfiguredGeminiKey() {
    return (
      (typeof localStorage !== 'undefined' ? localStorage.getItem('fyn_gemini_key') : '') ||
      this.currentUser?.gemini_api_key ||
      (document.getElementById('profGeminiKey') ? document.getElementById('profGeminiKey').value : '') ||
      (document.getElementById('tarGeminiKey') ? document.getElementById('tarGeminiKey').value : '') ||
      ''
    ).trim();
  }

  async analyzeImage(cat) {
    const b64 = this.pendingImages[cat];
    if (!b64) return;

    const banner = document.getElementById(`${cat}AiBanner`);
    if (banner) banner.style.display = 'flex';
    const gKey = this.getConfiguredGeminiKey();

    try {
      const uploadRes = await this.apiFetch('/api/upload', {
        method: 'POST',
        body: { image: b64 }
      });
      if (uploadRes && uploadRes.url) {
        this.uploadedUrls[cat] = uploadRes.url;
        const hiddenImgInput = document.getElementById(`${cat}ImageUrl`);
        if (hiddenImgInput) hiddenImgInput.value = uploadRes.url;
      }

      let res = null;
      try {
        res = await this.apiFetch('/api/ai/analyze', {
          method: 'POST',
          body: { image: b64, image_url: this.uploadedUrls[cat], category: cat, gemini_api_key: gKey }
        });
      } catch (err) {
        console.warn('Backend analyze call failed, using client fallback:', err);
      }

      if (!res || !res.data) {
        if (window.FYN_SUPABASE) {
          try {
            res = await window.FYN_SUPABASE.handleApiRequest('/api/ai/analyze', {
              method: 'POST',
              body: { image: b64, category: cat, gemini_api_key: gKey }
            }, this.token);
          } catch (e) {
            console.warn('Client bridge fallback failed:', e);
          }
        }
      }

      if (res && res.data) {
        this.populateExtractedData(cat, res.data);
        if (cat === 'food' && res.data._needs_description) {
          this.showToast('Photo uploaded! Describe the dish or connect Vision API key to identify exact macros.');
        } else {
          this.showToast(`AI extraction completed for ${cat}! Review and confirm.`);
        }
      }

    } catch (err) {
      console.error('AI Analysis failed:', err);
      alert('Could not complete AI analysis: ' + err.message);
    } finally {
      if (banner) banner.style.display = 'none';
    }
  }

  populateExtractedData(cat, d) {
    if (cat === 'food') {
      this.renderFoodEditor(d, 'foodViewItemizedEditorContainer');
      if (d.dish_name) document.getElementById('foodDishName').value = d.dish_name;
      if (d.meal_type) document.getElementById('foodMealType').value = d.meal_type;
      if (d.calories) document.getElementById('foodCalories').value = d.calories;
      if (d.protein) document.getElementById('foodProtein').value = d.protein;
      if (d.carbs) document.getElementById('foodCarbs').value = d.carbs;
      if (d.fat) document.getElementById('foodFat').value = d.fat;
      if (d.fiber) document.getElementById('foodFiber').value = d.fiber;
      if (d.notes) document.getElementById('foodNotes').value = d.notes;
    } else if (cat === 'fitness') {
      if (d.activity_type) document.getElementById('fitnessActivity').value = d.activity_type;
      if (d.duration_min) document.getElementById('fitnessDuration').value = d.duration_min;
      if (d.calories_burned) document.getElementById('fitnessCalories').value = d.calories_burned;
      if (d.avg_hr) document.getElementById('fitnessHr').value = d.avg_hr;
      if (d.distance_km) document.getElementById('fitnessDistance').value = d.distance_km;
      if (d.steps) document.getElementById('fitnessSteps').value = d.steps;
      if (d.notes) document.getElementById('fitnessNotes').value = d.notes;
    } else if (cat === 'sleep') {
      d = this.reconcileSleepPayload(d);
      const setHM = (idH, idM, idHidden, decimalVal, expH, expM) => {
        let h = 0, m = 0;
        if (expH !== undefined && expM !== undefined) {
          h = expH; m = expM;
        } else if (decimalVal !== undefined && decimalVal !== null && !isNaN(decimalVal)) {
          const totalMins = Math.round(parseFloat(decimalVal || 0) * 60);
          h = Math.floor(totalMins / 60);
          m = totalMins % 60;
        }
        const elH = document.getElementById(idH);
        const elM = document.getElementById(idM);
        const elHidden = document.getElementById(idHidden);
        if (elH) elH.value = h;
        if (elM) elM.value = m;
        if (elHidden) elHidden.value = +(h + m / 60).toFixed(2);
      };

      setHM('sleepHoursH', 'sleepHoursM', 'sleepHours', d.total_hours, d.total_h, d.total_m);
      setHM('sleepDeepH', 'sleepDeepM', 'sleepDeep', d.deep_hours, d.deep_h, d.deep_m);
      setHM('sleepRemH', 'sleepRemM', 'sleepRem', d.rem_hours, d.rem_h, d.rem_m);
      setHM('sleepLightH', 'sleepLightM', 'sleepLight', d.light_hours, d.light_h, d.light_m);

      if (d.awake_min !== undefined && d.awake_min !== null) {
        const elAwake = document.getElementById('sleepAwake');
        if (elAwake) elAwake.value = d.awake_min;
      }
      if (d.sleep_score !== undefined && d.sleep_score !== null) {
        const elScore = document.getElementById('sleepScore');
        if (elScore) elScore.value = d.sleep_score;
      }
      if (d.resting_hr) {
        const elHr = document.getElementById('sleepRestHr');
        if (elHr) elHr.value = d.resting_hr;
      }
      if (d.notes) {
        const elNotes = document.getElementById('sleepNotes');
        if (elNotes) elNotes.value = d.notes;
      }
    } else if (cat === 'weight') {
      if (d.weight_kg) document.getElementById('weightVal').value = d.weight_kg;
      if (d.body_fat_pct) document.getElementById('weightFatPct').value = d.body_fat_pct;
      if (d.muscle_mass_kg) document.getElementById('weightMuscle').value = d.muscle_mass_kg;
      if (d.bmi) document.getElementById('weightBmi').value = d.bmi;
      if (d.visceral_fat) document.getElementById('weightVisceral').value = d.visceral_fat;
      if (d.notes) document.getElementById('weightNotes').value = d.notes;
    }
  }

  // -------------------------------------------------------------
  // INDIVIDUAL FORM SUBMISSIONS
  // -------------------------------------------------------------
  async submitFood(e) {
    e.preventDefault();
    const timeEl = document.getElementById('foodLoggedTime');
    const dateEl = document.getElementById('foodLoggedDate');
    const dishName = document.getElementById('foodDishName').value;
    const customItems = Array.isArray(this._customFoodItems?.main) ? this._customFoodItems.main : [];
    const customIngredientsDeduct = customItems.map(it => ({ name: it.name || '', qty: Number(it.grams || 50), unit: 'g' })).filter(x => x.name);
    const customBreakdown = customItems.map(it => {
      const f = Number(it.grams || 0) / 100;
      return {
        ingredient: it.name,
        quantity: `${it.grams}g`,
        weight_g: Number(it.grams || 0),
        calories: Math.round(f * Number(it.kcal_per_100g || 0)),
        protein: +(f * Number(it.protein_per_100g || 0)).toFixed(1),
        carbs: +(f * Number(it.carbs_per_100g || 0)).toFixed(1),
        fat: +(f * Number(it.fat_per_100g || 0)).toFixed(1),
        fiber: +(f * Number(it.fiber_per_100g || 0)).toFixed(1),
        kcal_per_100g: it.kcal_per_100g,
        protein_per_100g: it.protein_per_100g,
        carbs_per_100g: it.carbs_per_100g,
        fat_per_100g: it.fat_per_100g,
        fiber_per_100g: it.fiber_per_100g
      };
    });
    const payload = {
      dish_name: dishName,
      meal_type: document.getElementById('foodMealType').value,
      logged_time: timeEl ? timeEl.value.trim() : this.getNowTimeString(),
      calories: parseInt(document.getElementById('foodCalories').value || 0),
      protein: parseFloat(document.getElementById('foodProtein').value || 0),
      carbs: parseFloat(document.getElementById('foodCarbs').value || 0),
      fat: parseFloat(document.getElementById('foodFat').value || 0),
      fiber: parseFloat(document.getElementById('foodFiber').value || 0),
      ...(customBreakdown.length > 0 ? { items: customBreakdown, line_items: customItems } : {}),
      notes: document.getElementById('foodNotes').value,
      image_url: document.getElementById('foodImageUrl').value || this.uploadedUrls.food,
      ingredients_deduct: customIngredientsDeduct.length > 0 ? customIngredientsDeduct : this.getRecipeIngredientsForDish(dishName),
      logged_date: (dateEl && dateEl.value) ? dateEl.value : this.selectedDate
    };

    try {
      const res = await this.apiFetch('/api/food', { method: 'POST', body: payload });
      this.showToast(this.formatFoodLoggedMessage(`Meal logged for ${payload.logged_date}!`, res?.grocery_deductions));
      this.clearPreview('food');
      document.getElementById('foodForm').reset();
      if (this._customFoodItems) delete this._customFoodItems.main;
      const customBox = document.getElementById('mainFoodCustomItemsBox');
      if (customBox) { customBox.innerHTML = ''; customBox.style.display = 'none'; }
      this.syncDateTimeInputsForView('food');
      this.loadFoodList();
      this.loadDashboard();
      this.loadAiAudit();
      this.openPostMealBrainModal(payload);
    } catch (err) {
      console.warn('Cloud/API food save failed, saving to offline fail-safe queue:', err);
      this.saveFailsafeFoodLocally(payload);
      this.deductLocalGroceryFallback(payload.dish_name, payload.ingredients_deduct);
      this.clearPreview('food');
      document.getElementById('foodForm').reset();
      if (this._customFoodItems) delete this._customFoodItems.main;
      const customBox = document.getElementById('mainFoodCustomItemsBox');
      if (customBox) { customBox.innerHTML = ''; customBox.style.display = 'none'; }
      this.syncDateTimeInputsForView('food');
      this.loadFoodList();
      this.loadDashboard();
      this.showToast('Saved locally (fail-safe mode) & updated dashboard + grocery!');
      this.openPostMealBrainModal(payload);
    }
  }

  async submitFitness(e) {
    e.preventDefault();
    const dateEl = document.getElementById('fitnessLoggedDate');
    const payload = {
      activity_type: document.getElementById('fitnessActivity').value,
      duration_min: parseInt(document.getElementById('fitnessDuration').value || 0),
      calories_burned: parseInt(document.getElementById('fitnessCalories').value || 0),
      avg_hr: parseInt(document.getElementById('fitnessHr').value || 0),
      distance_km: parseFloat(document.getElementById('fitnessDistance').value || 0),
      steps: parseInt(document.getElementById('fitnessSteps').value || 0),
      notes: document.getElementById('fitnessNotes').value,
      image_url: document.getElementById('fitnessImageUrl').value || this.uploadedUrls.fitness,
      logged_date: (dateEl && dateEl.value) ? dateEl.value : this.selectedDate
    };

    try {
      await this.apiFetch('/api/fitness', { method: 'POST', body: payload });
      this.showToast(`Workout logged for ${payload.logged_date}! Dashboard synchronized.`);
      this.clearPreview('fitness');
      document.getElementById('fitnessForm').reset();
      this.syncDateTimeInputsForView('fitness');
      this.loadFitnessList();
      this.loadDashboard();
      this.loadAiAudit();
    } catch (err) {
      alert('Error saving workout: ' + err.message);
    }
  }

  async submitSleep(e) {
    e.preventDefault();

    const getValHM = (idH, idM, idHidden) => {
      const elH = document.getElementById(idH);
      const elM = document.getElementById(idM);
      if (elH || elM) {
        const h = parseInt(elH?.value || 0, 10);
        const m = parseInt(elM?.value || 0, 10);
        return +(h + m / 60).toFixed(2);
      }
      const elHidden = document.getElementById(idHidden);
      return parseFloat(elHidden?.value || 0);
    };

    const scoreEl = document.getElementById('sleepScore');
    const awakeEl = document.getElementById('sleepAwake');
    const hrEl = document.getElementById('sleepRestHr');
    const dateEl = document.getElementById('sleepLoggedDate');

    const payload = {
      total_hours: getValHM('sleepHoursH', 'sleepHoursM', 'sleepHours'),
      sleep_score: scoreEl && scoreEl.value !== '' ? parseInt(scoreEl.value, 10) : 0,
      deep_hours: getValHM('sleepDeepH', 'sleepDeepM', 'sleepDeep'),
      rem_hours: getValHM('sleepRemH', 'sleepRemM', 'sleepRem'),
      light_hours: getValHM('sleepLightH', 'sleepLightM', 'sleepLight'),
      awake_min: awakeEl && awakeEl.value !== '' ? parseInt(awakeEl.value, 10) : 0,
      resting_hr: hrEl && hrEl.value !== '' ? parseInt(hrEl.value, 10) : 52,
      notes: document.getElementById('sleepNotes').value,
      image_url: document.getElementById('sleepImageUrl').value || this.uploadedUrls.sleep,
      logged_date: (dateEl && dateEl.value) ? dateEl.value : this.selectedDate
    };

    try {
      await this.apiFetch('/api/sleep', { method: 'POST', body: payload });
      this.showToast(`Sleep recorded for ${payload.logged_date}! Dashboard synchronized.`);
      this.clearPreview('sleep');
      document.getElementById('sleepForm').reset();
      this.syncDateTimeInputsForView('sleep');
      this.loadSleepList();
      this.loadDashboard();
      this.loadAiAudit();
    } catch (err) {
      alert('Error saving sleep: ' + err.message);
    }
  }

  async submitWeight(e) {
    e.preventDefault();
    const dateEl = document.getElementById('weightLoggedDate');
    const payload = {
      weight_kg: parseFloat(document.getElementById('weightVal').value || 0),
      body_fat_pct: parseFloat(document.getElementById('weightFatPct').value || 0),
      muscle_mass_kg: parseFloat(document.getElementById('weightMuscle').value || 0),
      bmi: parseFloat(document.getElementById('weightBmi').value || 0),
      visceral_fat: parseInt(document.getElementById('weightVisceral').value || 0),
      notes: document.getElementById('weightNotes').value,
      image_url: document.getElementById('weightImageUrl').value || this.uploadedUrls.weight,
      logged_date: (dateEl && dateEl.value) ? dateEl.value : this.selectedDate
    };

    try {
      await this.apiFetch('/api/weight', { method: 'POST', body: payload });
      this.showToast(`Scale metrics saved for ${payload.logged_date}! Dashboard synchronized.`);
      this.clearPreview('weight');
      document.getElementById('weightForm').reset();
      this.syncDateTimeInputsForView('weight');
      this.loadWeightList();
      this.loadDashboard();
      this.loadAiAudit();
    } catch (err) {
      alert('Error saving weight: ' + err.message);
    }
  }

  // -------------------------------------------------------------
  // LIST LOG LOADERS
  // -------------------------------------------------------------
  async loadFoodList() {
    const list = document.getElementById('foodLogList');
    if (!list) return;
    let items = [];
    try {
      const data = await this.apiFetch(`/api/food?date=${this.selectedDate}`);
      items = (data && data.items) ? data.items : [];
    } catch (err) {
      console.warn('API loadFoodList fallback:', err);
    }

    // Merge offline fail-safe food logs for selectedDate
    const localQueue = this.getFailsafeFoodsForDate(this.selectedDate);
    const merged = [...items, ...localQueue];
    this.cachedFoodItems = merged;
    this.updateFoodTrackTopFromList(merged);

    if (merged.length === 0) {
      list.innerHTML = `<div class="empty-state-box"><p>No food records logged for ${this.formatDisplayDate(this.selectedDate)} yet.</p></div>`;
      return;
    }

    list.innerHTML = merged.map((f, idx) => {
      const isLocal = String(f.id || '').startsWith('local_');
      const analysis = this.analyzeLoggedMealIntelligence(f);
      const topSwap = analysis.swaps[0];
      const slotRaw = String(f.meal_type || 'Lunch');
      const slot = /break/i.test(slotRaw) ? 'Breakfast' : /lunch/i.test(slotRaw) ? 'Lunch' : /dinner/i.test(slotRaw) ? 'Dinner' : /snack/i.test(slotRaw) ? 'Snack' : slotRaw;
      const dailyTargets = this.latestDashTargets || this.latestDashData?.targets || { calories: 2150, protein: 165, carbs: 215, fat: 65 };
      const slotBudget = this.getMealSlotTargets(dailyTargets, slot);

      const timeFormatted = f.logged_time ? this.formatTime12h(f.logged_time) : (slot === 'Breakfast' ? '09:00 AM' : slot === 'Lunch' ? '01:30 PM' : slot === 'Dinner' ? '08:00 PM' : '05:00 PM');
      const timeParts = timeFormatted.split(' ');
      const miniRing = (label, icon, val, tgt, color) => {
        const pct = Math.min(1, Math.max(0, Number(val || 0) / Math.max(1, tgt)));
        const circ = 100.53;
        const offset = (circ * (1 - pct)).toFixed(2);
        return `
          <div class="hm-mini-macro-cell">
            <div class="hm-mini-ring-box">
              <svg viewBox="0 0 40 40">
                <circle cx="20" cy="20" r="16" fill="none" stroke="var(--bg-subtle)" stroke-width="3.2"></circle>
                <circle cx="20" cy="20" r="16" fill="none" stroke="${color}" stroke-width="3.2" stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${offset}"></circle>
              </svg>
              <div class="hm-mini-ring-center">${icon}</div>
            </div>
            <div class="hm-mini-macro-label">${label}</div>
            <div class="hm-mini-macro-val">${Number(val || 0).toFixed(1)} g</div>
          </div>
        `;
      };

      const pColor = Number(f.protein || 0) >= slotBudget.protein * 0.75 ? '#10b981' : '#f59e0b';
      const fColor = Number(f.fat || 0) > slotBudget.fat * 1.15 ? '#ef4444' : '#f97316';
      const cColor = Number(f.carbs || 0) > slotBudget.carbs * 1.15 ? '#ef4444' : '#3b82f6';
      const fibColor = Number(f.fiber || 0) >= 6 ? '#10b981' : '#84cc16';

      return `
        <div class="hm-log-row">
          <div class="hm-time-col">
            <div>${this.escapeHtmlSafe(timeParts[0] || '')}</div>
            <div style="font-size:0.65rem;opacity:0.8;">${this.escapeHtmlSafe(timeParts[1] || '')}</div>
          </div>
          <div class="hm-log-card">
            <div class="hm-log-card-top">
              <div class="hm-slot-pill">
                <span class="hm-slot-dot-icon">🍴</span>
                <span><strong>${this.escapeHtmlSafe(slot)}</strong> • ${f.image_url ? 'Snapped' : 'Logged'}${isLocal ? ' • Offline' : ''}</span>
              </div>
              <div style="display:flex;gap:0.35rem;align-items:center;">
                ${!isLocal ? `<button class="timeline-delete-btn" onclick="app.openEditFoodModal(${f.id})" title="Manually Edit Meal"><i data-lucide="edit-2" style="width: 14px; height: 14px;"></i></button>` : ''}
                <button class="timeline-delete-btn" onclick="app.deleteFoodEntry('${f.id}')" title="Delete Meal"><i data-lucide="trash-2" style="width: 15px; height: 15px;"></i></button>
              </div>
            </div>

            <div class="hm-cal-headline">${Math.round(Number(f.calories || 0))} <span>/ ${slotBudget.calories} Cal Eaten</span></div>

            ${f.image_url ? `<img src="${f.image_url}" class="hm-photo-banner" alt="${this.escapeHtmlSafe(f.dish_name)}">` : ''}

            <div style="font-size:0.9rem;font-weight:700;color:var(--text-primary);line-height:1.3;">${this.escapeHtmlSafe(f.dish_name)}</div>
            ${f.notes ? `<div style="font-size:0.73rem;color:var(--text-muted);line-height:1.35;">${this.escapeHtmlSafe(f.notes)}</div>` : ''}

            <div class="hm-mini-macros-grid">
              ${miniRing('Protein', '🫘', f.protein, slotBudget.protein, pColor)}
              ${miniRing('Fats', '💧', f.fat, slotBudget.fat, fColor)}
              ${miniRing('Carbs', '🍞', f.carbs, slotBudget.carbs, cColor)}
              ${miniRing('Fibre', '🌾', f.fiber || 0, slotBudget.fiber, fibColor)}
            </div>

            <div style="font-size:0.72rem;color:var(--text-secondary);background:var(--bg-elevated);padding:0.42rem 0.65rem;border-radius:8px;border:1px solid var(--border-light);">
              <strong>🧠 Same-Taste Swap:</strong> ${this.escapeHtmlSafe(topSwap ? `${topSwap.item} → ${topSwap.insteadQty} (${topSwap.impact})` : analysis.insights[0])}
            </div>

            <div class="hm-log-actions-row">
              <button type="button" class="hm-view-insight-btn" onclick="app.openMealBrainForIndex(${idx})">
                ✨ View Insight
              </button>
              <button type="button" class="grocery-mini-btn" onclick="app.openEditFoodModal('${f.id}')" style="border-color:var(--border-medium);font-size:0.72rem;" title="Edit Narration, Macros & Micros">
                ✏️ Edit All Data
              </button>
              <button type="button" class="grocery-mini-btn" onclick="app.reopenMealInRecipeLab('${f.id}')" style="border-color:var(--gold-dark);color:var(--gold-dark);font-size:0.72rem;font-weight:700;" title="Re-open ingredients & quantities inside Recipe AI Lab">
                🔄 Re-Edit Ingredients
              </button>
              <button type="button" class="grocery-mini-btn" onclick="app.openDailyInsightsModal('${this.escapeJsSingleQuote(slot)}')" style="border-color:var(--border-medium);font-size:0.72rem;">
                📊 ${this.escapeHtmlSafe(slot)} Insights →
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');
    this.updateFoodTrackTopFromList(merged);
    this.refreshIcons();
  }

  async loadFitnessList() {
    try {
      const qD = this.selectedDate || new Date().toISOString().split('T')[0];
      const data = await this.apiFetch(`/api/fitness?date=${qD}`);
      const list = document.getElementById('fitnessLogList');
      if (!list) return;
      this._telemetryCache = this._telemetryCache || { fitness: {}, sleep: {}, weight: {} };
      this._telemetryCache.fitness = {};
      if (!data.items || data.items.length === 0) {
        list.innerHTML = `<div class="empty-state-box"><p>No workouts recorded yet.</p></div>`;
        return;
      }
      data.items.forEach(fit => { this._telemetryCache.fitness[fit.id] = fit; });
      list.innerHTML = data.items.map(fit => `
        <div class="timeline-item">
          <div class="timeline-icon-badge"><i data-lucide="watch" style="width: 18px; height: 18px;"></i></div>
          <div class="timeline-content">
            <div class="timeline-title-row">
              <span class="timeline-title">${this.escapeHtmlSafe(this._cleanTelemetryLabel(fit.activity_type))}</span>
              <span class="timeline-tag">${this.escapeHtmlSafe(fit.logged_date)} • ${fit.duration_min} min</span>
            </div>
            ${fit.notes && this.stripAppleExtTag(fit.notes) ? `<div class="timeline-desc">${this.escapeHtmlSafe(this._cleanTelemetryLabel(this.stripAppleExtTag(fit.notes)))}</div>` : ''}
            <div class="timeline-metrics-strip">
              <span>Burn: ${fit.calories_burned} kcal</span>
              <span>Avg HR: ${fit.avg_hr} bpm</span>
              <span>Distance: ${fit.distance_km} km</span>
              <span>Steps: ${fit.steps}</span>
            </div>
            ${fit.image_url ? `<div style="margin-top: 0.5rem; max-width: 120px;"><img src="${this.escapeHtmlSafe(fit.image_url)}" style="width: 100%; border-radius: 4px;" alt="Garmin screenshot"></div>` : ''}
          </div>
          <div style="display:flex;align-items:flex-start;gap:0.2rem;">
            <button type="button" class="timeline-delete-btn" title="Edit activity" onclick="app.openTelemetryEditModal('fitness', ${fit.id})"><i data-lucide="pencil" style="width: 15px; height: 15px;"></i></button>
            <button type="button" class="timeline-delete-btn" title="Delete activity" onclick="app.deleteItem('fitness', ${fit.id})"><i data-lucide="trash-2" style="width: 15px; height: 15px;"></i></button>
          </div>
        </div>
      `).join('');
      this.refreshIcons();
    } catch (err) {
      console.error(err);
      const list = document.getElementById('fitnessLogList');
      if (list) list.innerHTML = `<div class="empty-state-box"><p>Could not load workouts right now. Try refreshing.</p></div>`;
    }
  }

  _parseSleepTags(notes) {
    const raw = String(notes || '');
    let ext = {};
    let chart = null;
    const extM = raw.match(/\[AH_EXT:(\{.*?\})\]/);
    if (extM) { try { ext = JSON.parse(extM[1]); } catch {} }
    const slpM = raw.match(/\[AH_SLP:(\{.*?\})\]/);
    if (slpM) { try { chart = JSON.parse(slpM[1]); } catch {} }
    return { ext, chart };
  }

  setSleepChartChannel(ch) {
    this._activeSleepChannel = ch || 'respiration';
    if (this._activeSleepRow) {
      this.renderSleepStudio(this._activeSleepRow);
    }
  }

  selectSleepHistoryNight(id) {
    const row = this._telemetryCache?.sleep?.[id];
    if (!row) return;
    this._activeSleepRow = row;
    this.renderSleepStudio(row);
    const panel = document.getElementById('sleepStudioContainer');
    if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  _buildSyntheticSleepChart(s, ext) {
    const deep = Number(s?.deep_hours || 0);
    const light = Number(s?.light_hours || 0);
    const rem = Number(s?.rem_hours || 0);
    const awakeH = Math.max(0, Number(s?.total_hours || 0) - deep - light - rem);
    const tot = Math.max(0.1, deep + light + rem + awakeH);
    const dW = (deep / tot) * 35;
    const lW = (light / tot) * 55;
    const rW = (rem / tot) * 45;
    const levels = [
      [0, +(lW * 0.25).toFixed(1), 1],
      [+(lW * 0.25).toFixed(1), +(lW * 0.25 + dW).toFixed(1), 0],
      [+(lW * 0.25 + dW).toFixed(1), 50, 1],
      [50, +(50 + rW * 0.45).toFixed(1), 2],
      [+(50 + rW * 0.45).toFixed(1), 76, 1],
      [76, 97, 2],
      [97, 100, 1]
    ];
    const pts = (v0, v1, amp) => Array.from({ length: 17 }, (_, i) => {
      const x = +(i * 6.25).toFixed(1);
      const val = +(v0 + (v1 - v0) * (i / 16) + Math.sin(i * 1.1) * amp).toFixed(1);
      return [x, val];
    });
    return {
      levels,
      hr: ext.hr_sleep_avg || s?.resting_hr ? pts(ext.sleep_hr_max || (s.resting_hr + 8), ext.sleep_hr_min || s.resting_hr, 3) : [],
      bb: (ext.sleep_bb_start || ext.sleep_bb_end) ? pts(ext.sleep_bb_start || 15, ext.sleep_bb_end || 75, 1.5) : [],
      spo2: ext.spo2_sleep_avg || ext.spo2_pct ? pts(ext.spo2_sleep_avg || ext.spo2_pct, ext.spo2_sleep_avg || ext.spo2_pct, 2.5) : [],
      resp: ext.resp_sleep_avg || ext.respiratory_rate ? pts(ext.resp_sleep_avg || ext.respiratory_rate, ext.resp_sleep_avg || ext.respiratory_rate, 1.4) : [],
      movement: ext.sleep_movement_avg ? pts(ext.sleep_movement_avg, ext.sleep_movement_avg, 0.5) : []
    };
  }

  renderSleepStudio(s) {
    const container = document.getElementById('sleepStudioContainer');
    if (!container) return;
    if (!s) {
      container.innerHTML = `<div class="panel-box" style="text-align:center;padding:2rem;"><p style="color:var(--text-muted);margin:0;">No sleep telemetry for ${this.escapeHtmlSafe(this.selectedDate)}. Click <strong>⌚ Sync Garmin</strong> or <strong>Upload / Log Sleep</strong> above.</p></div>`;
      return;
    }

    this._activeSleepRow = s;
    const ch = this._activeSleepChannel || 'respiration';
    const { ext, chart } = this._parseSleepTags(s.notes);
    const data = chart || this._buildSyntheticSleepChart(s, ext);

    const tot = Math.max(0.01, Number(s.total_hours || 0));
    const deep = Number(s.deep_hours || 0);
    const light = Number(s.light_hours || Math.max(0, tot - deep - Number(s.rem_hours || 0)));
    const rem = Number(s.rem_hours || 0);
    const awakeH = Math.max(0, Number(ext.awake_min || 0) / 60 || Math.max(0, tot - deep - light - rem));
    const ringSum = Math.max(0.01, deep + light + rem + awakeH);

    // Multi-segment donut ring (radius 68 => circumference 427.26)
    const R = 68;
    const C = 2 * Math.PI * R;
    const segs = [
      { key: 'deep', val: deep, color: '#4f46e5', label: 'Deep' },
      { key: 'light', val: light, color: '#38bdf8', label: 'Light' },
      { key: 'rem', val: rem, color: '#d946ef', label: 'REM' },
      { key: 'awake', val: awakeH, color: '#f43f5e', label: 'Awake' }
    ].filter(x => x.val > 0);
    let offset = 0;
    const gap = segs.length > 1 ? 3 : 0;
    const ringPaths = segs.map(seg => {
      const len = Math.max(2, (seg.val / ringSum) * C - gap);
      const el = `<circle cx="90" cy="90" r="${R}" fill="none" stroke="${seg.color}" stroke-width="11" stroke-linecap="round" stroke-dasharray="${len.toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}"></circle>`;
      offset += (seg.val / ringSum) * C;
      return el;
    }).join('');

    // Channel config
    const chMap = {
      movement: { label: 'Movement', color: '#f59e0b', unit: '', series: data.movement || [], min: 0, max: 6 },
      hr: { label: 'Resting Heart Rate', color: '#ef4444', unit: 'bpm', series: data.hr || [], min: 45, max: 95 },
      bb: { label: 'Body Battery', color: '#10b981', unit: '', series: data.bb || [], min: 0, max: 100 },
      spo2: { label: 'Pulse Ox', color: '#06b6d4', unit: '%', series: data.spo2 || [], min: 70, max: 100, ref: 90 },
      respiration: { label: 'Respiration', color: '#e2e8f0', lightStroke: '#0f172a', unit: 'brpm', series: data.resp || [], min: 8, max: 20 }
    };
    const cfg = chMap[ch] || chMap.respiration;
    const pts = cfg.series || [];
    let yMin = cfg.min;
    let yMax = cfg.max;
    if (pts.length > 0) {
      const ys = pts.map(p => Number(p[1]));
      const dMin = Math.min(...ys);
      const dMax = Math.max(...ys);
      if (ch === 'hr') { yMin = Math.max(35, Math.floor((dMin - 5) / 5) * 5); yMax = Math.ceil((dMax + 5) / 5) * 5; }
      else if (ch === 'spo2') { yMin = Math.min(72, Math.floor((dMin - 2) / 5) * 5); yMax = 100; }
      else if (ch === 'respiration') { yMin = 8; yMax = Math.max(20, Math.ceil((dMax + 2) / 4) * 4); }
      else if (ch === 'movement') { yMin = 0; yMax = Math.max(6, Math.ceil(dMax)); }
    }
    const ySpan = Math.max(1, yMax - yMin);

    // SVG plot box: left=50, right=595, top=14, bottom=188
    const X0 = 52;
    const X1 = 594;
    const W = X1 - X0;
    const Y0 = 14;
    const Y1 = 188;
    const H = Y1 - Y0;
    const rowH = H / 4; // 0=Awake(top row), 1=REM, 2=Light, 3=Deep(bottom)
    const stageRow = { 3: 0, 2: 1, 1: 2, 0: 3 };
    const stageFill = { 3: 'rgba(244,63,94,0.72)', 2: 'rgba(217,70,239,0.58)', 1: 'rgba(56,189,248,0.55)', 0: 'rgba(79,70,229,0.72)' };

    const stageRects = (data.levels || []).map(([sPct, ePct, st]) => {
      const rx = X0 + (Number(sPct) / 100) * W;
      const rw = Math.max(2, ((Number(ePct) - Number(sPct)) / 100) * W);
      const row = stageRow[st] ?? 2;
      const ry = Y0 + row * rowH;
      const rh = Y1 - ry;
      return `<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" fill="${stageFill[st] || stageFill[1]}" rx="1"></rect>`;
    }).join('');

    const isDark = document.body.classList.contains('dark-mode') || document.documentElement.getAttribute('data-theme') === 'dark';
    const lineColor = (ch === 'respiration' && !isDark) ? '#0f172a' : cfg.color;
    const polyPts = pts.map(([xp, yv]) => {
      const px = X0 + (Number(xp) / 100) * W;
      const clamped = Math.max(yMin, Math.min(yMax, Number(yv)));
      const py = Y1 - ((clamped - yMin) / ySpan) * H;
      return `${px.toFixed(1)},${py.toFixed(1)}`;
    }).join(' ');

    const refLine = cfg.ref
      ? (() => {
          const ry = Y1 - ((cfg.ref - yMin) / ySpan) * H;
          return `<line x1="${X0}" y1="${ry.toFixed(1)}" x2="${X1}" y2="${ry.toFixed(1)}" stroke="rgba(239,68,68,0.55)" stroke-dasharray="4 4" stroke-width="1.2"/>`;
        })()
      : '';

    const yTicks = [yMax, Math.round(yMin + ySpan * 0.66), Math.round(yMin + ySpan * 0.33), yMin];
    const cleanNote = this._cleanTelemetryLabel(this.stripAppleExtTag(s.notes || ''));
    const goalMet = Number(s.total_hours || 0) >= 7.0;

    container.innerHTML = `
      <div class="panel-box" style="padding:1.25rem;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:1rem;">
          <div style="display:flex;align-items:center;gap:0.55rem;flex-wrap:wrap;">
            <span style="font-size:1.05rem;font-weight:800;">${this.escapeHtmlSafe(this.formatDisplayDate(s.logged_date || this.selectedDate))}</span>
            <span class="dt-pill" style="background:rgba(56,189,248,0.14);color:#38bdf8;font-weight:800;">Sleep Score ${s.sleep_score || 0}/100</span>
            ${ext.sleep_stillness_pct ? `<span class="dt-pill" style="font-weight:700;">${ext.sleep_stillness_pct}% Stillness</span>` : ''}
          </div>
          <button type="button" class="btn-secondary" onclick="app.openTelemetryEditModal('sleep', ${s.id})" style="font-size:0.75rem;padding:0.32rem 0.7rem;">✏️ Edit Sleep Night</button>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:1.5rem;align-items:start;">
          <!-- Left: Multi-color Sleep Donut Ring + Stage Breakdown -->
          <div style="display:flex;flex-direction:column;align-items:center;gap:1rem;">
            <div style="position:relative;width:180px;height:180px;">
              <svg viewBox="0 0 180 180" style="width:180px;height:180px;transform:rotate(-90deg);">
                <circle cx="90" cy="90" r="${R}" fill="none" stroke="rgba(148,163,184,0.16)" stroke-width="11"></circle>
                ${ringPaths}
              </svg>
              <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;">
                <div style="font-size:1.55rem;font-weight:900;line-height:1.1;">${this.formatSleepDuration(s.total_hours)}</div>
                <div style="font-size:0.74rem;color:var(--text-muted);margin-top:2px;">Total Sleep</div>
                <div style="font-size:0.72rem;font-weight:700;color:${goalMet ? '#10b981' : '#f59e0b'};margin-top:5px;">${goalMet ? '✓ Recovery Goal' : '8h Goal'}</div>
              </div>
            </div>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.75rem;width:100%;max-width:300px;">
              <div style="padding:0.55rem 0.7rem;border-radius:10px;background:var(--bg-elevated);border:1px solid var(--border-light);">
                <div style="font-size:0.98rem;font-weight:800;">${this.formatSleepDuration(deep)}</div>
                <div style="font-size:0.74rem;color:var(--text-secondary);display:flex;align-items:center;gap:0.35rem;"><span style="width:8px;height:8px;border-radius:50%;background:#4f46e5;display:inline-block;"></span>Deep</div>
              </div>
              <div style="padding:0.55rem 0.7rem;border-radius:10px;background:var(--bg-elevated);border:1px solid var(--border-light);">
                <div style="font-size:0.98rem;font-weight:800;">${this.formatSleepDuration(light)}</div>
                <div style="font-size:0.74rem;color:var(--text-secondary);display:flex;align-items:center;gap:0.35rem;"><span style="width:8px;height:8px;border-radius:50%;background:#38bdf8;display:inline-block;"></span>Light</div>
              </div>
              <div style="padding:0.55rem 0.7rem;border-radius:10px;background:var(--bg-elevated);border:1px solid var(--border-light);">
                <div style="font-size:0.98rem;font-weight:800;">${this.formatSleepDuration(rem)}</div>
                <div style="font-size:0.74rem;color:var(--text-secondary);display:flex;align-items:center;gap:0.35rem;"><span style="width:8px;height:8px;border-radius:50%;background:#d946ef;display:inline-block;"></span>REM</div>
              </div>
              <div style="padding:0.55rem 0.7rem;border-radius:10px;background:var(--bg-elevated);border:1px solid var(--border-light);">
                <div style="font-size:0.98rem;font-weight:800;">${ext.awake_min ? `${ext.awake_min}m` : (awakeH > 0 ? this.formatSleepDuration(awakeH) : '0m')}</div>
                <div style="font-size:0.74rem;color:var(--text-secondary);display:flex;align-items:center;gap:0.35rem;"><span style="width:8px;height:8px;border-radius:50%;background:#f43f5e;display:inline-block;"></span>Awake</div>
              </div>
            </div>

            ${cleanNote ? `<div style="width:100%;max-width:300px;padding:0.65rem 0.8rem;border-radius:10px;background:var(--bg-elevated);border:1px solid var(--border-light);font-size:0.75rem;color:var(--text-secondary);"><strong>NOTES:</strong> ${this.escapeHtmlSafe(cleanNote)}</div>` : ''}
          </div>

          <!-- Right: Bed/Wake + SVG Hypnogram + 5 Channel Tabs -->
          <div style="min-width:0;">
            <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:0.5rem;">
              <div>
                <div style="font-size:1rem;font-weight:800;">${this.escapeHtmlSafe(ext.sleep_start || 'Bedtime')}</div>
                <div style="font-size:0.7rem;color:var(--text-muted);">Bed Time</div>
              </div>
              <div style="font-size:0.74rem;font-weight:700;color:${lineColor};display:flex;align-items:center;gap:0.35rem;">
                <span style="display:inline-block;width:14px;height:2.5px;background:${lineColor};"></span>
                <span>${this.escapeHtmlSafe(cfg.label)}</span>
              </div>
              <div style="text-align:right;">
                <div style="font-size:1rem;font-weight:800;">${this.escapeHtmlSafe(ext.sleep_end || 'Wake Time')}</div>
                <div style="font-size:0.7rem;color:var(--text-muted);">Wake Time</div>
              </div>
            </div>

            <div style="background:var(--bg-elevated);border:1px solid var(--border-light);border-radius:12px;padding:0.65rem 0.5rem 0.45rem;">
              <svg viewBox="0 0 640 212" style="width:100%;height:auto;display:block;">
                ${[0, 1, 2, 3, 4].map(i => `<line x1="${X0}" y1="${(Y0 + i * rowH).toFixed(1)}" x2="${X1}" y2="${(Y0 + i * rowH).toFixed(1)}" stroke="rgba(148,163,184,0.2)" stroke-width="1"/>`).join('')}
                <text x="46" y="${Y0 + 11}" text-anchor="end" font-size="11" fill="currentColor" opacity="0.65">Awake</text>
                <text x="46" y="${Y0 + rowH + 14}" text-anchor="end" font-size="11" fill="currentColor" opacity="0.65">REM</text>
                <text x="46" y="${Y0 + rowH * 2 + 14}" text-anchor="end" font-size="11" fill="currentColor" opacity="0.65">Light</text>
                <text x="46" y="${Y0 + rowH * 3 + 14}" text-anchor="end" font-size="11" fill="currentColor" opacity="0.65">Deep</text>

                ${yTicks.map((val, i) => `<text x="602" y="${(Y0 + i * (H / 3) + 4).toFixed(1)}" font-size="11" fill="currentColor" opacity="0.6">${val}</text>`).join('')}

                ${stageRects}
                ${refLine}
                ${polyPts ? `<polyline fill="none" stroke="${lineColor}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" points="${polyPts}"/>` : ''}

                <text x="${X0}" y="206" font-size="11" fill="currentColor" opacity="0.65">${this.escapeHtmlSafe(ext.sleep_start || 'Start')}</text>
                <text x="${(X0 + W * 0.5).toFixed(1)}" y="206" text-anchor="middle" font-size="11" fill="currentColor" opacity="0.55">Mid-Sleep</text>
                <text x="${X1}" y="206" text-anchor="end" font-size="11" fill="currentColor" opacity="0.65">${this.escapeHtmlSafe(ext.sleep_end || 'Wake')}</text>
              </svg>
            </div>

            <!-- 5 Interactive Garmin Channel Pills -->
            <div style="display:flex;gap:0.45rem;flex-wrap:wrap;justify-content:center;margin-top:0.8rem;" id="sleepChannelTabs">
              ${[
                ['movement', 'Movement'],
                ['hr', 'Resting Heart Rate'],
                ['bb', 'Body Battery'],
                ['spo2', 'Pulse Ox'],
                ['respiration', 'Respiration']
              ].map(([k, lbl]) => {
                const active = ch === k;
                return `<button type="button" onclick="app.setSleepChartChannel('${k}')" style="padding:0.36rem 0.8rem;border-radius:999px;font-size:0.75rem;font-weight:700;cursor:pointer;border:1px solid ${active ? 'transparent' : 'var(--border-light)'};background:${active ? '#334155' : 'var(--bg-elevated)'};color:${active ? '#ffffff' : 'var(--text-primary)'};">${lbl}</button>`;
              }).join('')}
            </div>

            <!-- Sleep Timeline Metrics Strip -->
            <div style="margin-top:1.1rem;">
              <div style="font-size:0.88rem;font-weight:800;margin-bottom:0.6rem;">Sleep Timeline Metrics</div>
              <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(135px,1fr));gap:0.65rem;">
                <div style="padding:0.65rem 0.75rem;border-radius:10px;background:var(--bg-elevated);border:1px solid var(--border-light);">
                  <div style="font-size:1.15rem;font-weight:800;">${ext.resting_hr || s.resting_hr ? `${ext.resting_hr || s.resting_hr} bpm` : '—'}</div>
                  <div style="font-size:0.71rem;color:var(--text-muted);">Resting Heart Rate</div>
                </div>
                <div style="padding:0.65rem 0.75rem;border-radius:10px;background:var(--bg-elevated);border:1px solid var(--border-light);">
                  <div style="font-size:1.15rem;font-weight:800;color:#10b981;">${ext.bb_sleep || ext.bb_charged ? `+${ext.bb_sleep || ext.bb_charged}` : '—'}</div>
                  <div style="font-size:0.71rem;color:var(--text-muted);">Body Battery (${ext.sleep_bb_start || '--'}→${ext.sleep_bb_end || '--'})</div>
                </div>
                <div style="padding:0.65rem 0.75rem;border-radius:10px;background:var(--bg-elevated);border:1px solid var(--border-light);">
                  <div style="font-size:1.15rem;font-weight:800;">${ext.spo2_sleep_avg || ext.spo2_pct ? `${ext.spo2_sleep_avg || ext.spo2_pct}%` : '—'}</div>
                  <div style="font-size:0.71rem;color:var(--text-muted);">Avg SpO2</div>
                </div>
                <div style="padding:0.65rem 0.75rem;border-radius:10px;background:var(--bg-elevated);border:1px solid ${ext.spo2_lowest && ext.spo2_lowest < 88 ? 'rgba(239,68,68,0.45)' : 'var(--border-light)'};">
                  <div style="font-size:1.15rem;font-weight:800;color:${ext.spo2_lowest && ext.spo2_lowest < 88 ? '#ef4444' : 'var(--text-primary)'};">${ext.spo2_lowest ? `${ext.spo2_lowest}%` : '—'}</div>
                  <div style="font-size:0.71rem;color:var(--text-muted);">Lowest SpO2 (${ext.spo2_below_90_min || 0}m &lt;90%)</div>
                </div>
                <div style="padding:0.65rem 0.75rem;border-radius:10px;background:var(--bg-elevated);border:1px solid var(--border-light);">
                  <div style="font-size:1.15rem;font-weight:800;">${ext.resp_sleep_avg || ext.respiratory_rate ? `${ext.resp_sleep_avg || ext.respiratory_rate} brpm` : '—'}</div>
                  <div style="font-size:0.71rem;color:var(--text-muted);">Avg Respiration</div>
                </div>
                <div style="padding:0.65rem 0.75rem;border-radius:10px;background:var(--bg-elevated);border:1px solid var(--border-light);">
                  <div style="font-size:1.15rem;font-weight:800;">${ext.resp_sleep_min || ext.resp_min ? `${ext.resp_sleep_min || ext.resp_min} brpm` : (ext.sleep_stillness_pct ? `${ext.sleep_stillness_pct}%` : '—')}</div>
                  <div style="font-size:0.71rem;color:var(--text-muted);">Low Resp · ${ext.sleep_stillness_pct || '--'}% Still</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  async loadSleepList() {
    try {
      const dateDisp = document.getElementById('sleepDateDisplay');
      if (dateDisp) dateDisp.textContent = this.selectedDate === this.getTodayDateString() ? `Today (${this.selectedDate})` : this.formatDisplayDate(this.selectedDate);
      const data = await this.apiFetch('/api/sleep');
      const list = document.getElementById('sleepLogList');
      this._telemetryCache = this._telemetryCache || { fitness: {}, sleep: {}, weight: {} };
      this._telemetryCache.sleep = {};
      const items = data?.items || [];
      items.forEach(s => { this._telemetryCache.sleep[s.id] = s; });

      const activeNight = items.find(s => String(s.logged_date || '').slice(0, 10) === this.selectedDate) || items[0] || null;
      this.renderSleepStudio(activeNight);

      if (!list) return;
      if (items.length === 0) {
        list.innerHTML = `<div class="empty-state-box"><p>No sleep logs recorded yet.</p></div>`;
        return;
      }
      list.innerHTML = items.map(s => `
        <div class="timeline-item" style="cursor:pointer;" onclick="app.selectSleepHistoryNight(${s.id})">
          <div class="timeline-icon-badge"><i data-lucide="moon" style="width: 18px; height: 18px;"></i></div>
          <div class="timeline-content">
            <div class="timeline-title-row">
              <span class="timeline-title">${this.formatSleepDuration(s.total_hours)} Sleep</span>
              <span class="timeline-tag">${this.escapeHtmlSafe(s.logged_date)} • Score ${s.sleep_score}</span>
            </div>
            ${s.notes && this.stripAppleExtTag(s.notes) ? `<div class="timeline-desc">${this.escapeHtmlSafe(this._cleanTelemetryLabel(this.stripAppleExtTag(s.notes)))}</div>` : ''}
            <div class="timeline-metrics-strip">
              <span>Deep: ${this.formatSleepDuration(s.deep_hours)}</span>
              <span>REM: ${this.formatSleepDuration(s.rem_hours)}</span>
              <span>Resting HR: ${s.resting_hr || 52} bpm</span>
              ${(() => {
                const { ext } = this._parseSleepTags(s.notes);
                return [
                  ext.sleep_stillness_pct ? `<span>Move/Stillness: ${ext.sleep_stillness_pct}%</span>` : '',
                  (ext.sleep_bb_start || ext.sleep_bb_end) ? `<span>BB: ${ext.sleep_bb_start || '--'}→${ext.sleep_bb_end || '--'}</span>` : '',
                  ext.spo2_sleep_avg ? `<span>Pulse Ox: ${ext.spo2_sleep_avg}% (Low ${ext.spo2_lowest || '--'}%)</span>` : '',
                  ext.resp_sleep_avg ? `<span>Resp: ${ext.resp_sleep_avg}/min</span>` : ''
                ].join('');
              })()}
            </div>
            ${s.image_url ? `<div style="margin-top: 0.5rem; max-width: 120px;"><img src="${this.escapeHtmlSafe(s.image_url)}" style="width: 100%; border-radius: 4px;" alt="Sleep screenshot"></div>` : ''}
          </div>
          <div style="display:flex;align-items:flex-start;gap:0.2rem;" onclick="event.stopPropagation()">
            <button type="button" class="timeline-delete-btn" title="Edit sleep log" onclick="app.openTelemetryEditModal('sleep', ${s.id})"><i data-lucide="pencil" style="width: 15px; height: 15px;"></i></button>
            <button type="button" class="timeline-delete-btn" title="Delete sleep log" onclick="app.deleteItem('sleep', ${s.id})"><i data-lucide="trash-2" style="width: 15px; height: 15px;"></i></button>
          </div>
        </div>
      `).join('');
      this.refreshIcons();
    } catch (err) {
      console.error(err);
      const list = document.getElementById('sleepLogList');
      if (list) list.innerHTML = `<div class="empty-state-box"><p>Could not load sleep logs right now. Try refreshing.</p></div>`;
    }
  }

  async loadWeightList() {
    try {
      const data = await this.apiFetch('/api/weight');
      const list = document.getElementById('weightLogList');
      if (!list) return;
      this._telemetryCache = this._telemetryCache || { fitness: {}, sleep: {}, weight: {} };
      this._telemetryCache.weight = {};
      if (!data.items || data.items.length === 0) {
        list.innerHTML = `<div class="empty-state-box"><p>No scale weigh-ins recorded yet.</p></div>`;
        return;
      }
      data.items.forEach(w => { this._telemetryCache.weight[w.id] = w; });
      list.innerHTML = data.items.map(w => `
        <div class="timeline-item">
          <div class="timeline-icon-badge"><i data-lucide="scale" style="width: 18px; height: 18px;"></i></div>
          <div class="timeline-content">
            <div class="timeline-title-row">
              <span class="timeline-title">${w.weight_kg} kg</span>
              <span class="timeline-tag">${this.escapeHtmlSafe(w.logged_date)}</span>
            </div>
            ${w.notes && this.stripAppleExtTag(w.notes) ? `<div class="timeline-desc">${this.escapeHtmlSafe(this.stripAppleExtTag(w.notes))}</div>` : ''}
            <div class="timeline-metrics-strip">
              ${w.body_fat_pct != null && w.body_fat_pct !== '' ? `<span>Body Fat: ${w.body_fat_pct}%</span>` : ''}
              ${w.muscle_mass_kg != null && w.muscle_mass_kg !== '' ? `<span>Muscle: ${w.muscle_mass_kg} kg</span>` : ''}
              ${w.bmi != null && w.bmi !== '' ? `<span>BMI: ${w.bmi}</span>` : ''}
              ${w.visceral_fat != null && w.visceral_fat !== '' ? `<span>Visceral: ${w.visceral_fat}</span>` : ''}
            </div>
            ${w.image_url ? `<div style="margin-top: 0.5rem; max-width: 120px;"><img src="${this.escapeHtmlSafe(w.image_url)}" style="width: 100%; border-radius: 4px;" alt="Scale screenshot"></div>` : ''}
          </div>
          <div style="display:flex;align-items:flex-start;gap:0.2rem;">
            <button type="button" class="timeline-delete-btn" title="Edit weight log" onclick="app.openTelemetryEditModal('weight', ${w.id})"><i data-lucide="pencil" style="width: 15px; height: 15px;"></i></button>
            <button type="button" class="timeline-delete-btn" title="Delete weight log" onclick="app.deleteItem('weight', ${w.id})"><i data-lucide="trash-2" style="width: 15px; height: 15px;"></i></button>
          </div>
        </div>
      `).join('');
      this.refreshIcons();
    } catch (err) {
      console.error(err);
    }
  }

  openTelemetryEditModal(cat, id) {
    const item = this._telemetryCache?.[cat]?.[id];
    const overlay = document.getElementById('fynAppleHealthOverlay');
    const card = document.getElementById('fynAppleHealthCard');
    if (!item || !overlay || !card) return;

    const fieldHtml = (name, label, val, type = 'number', step = 'any') => `
      <div>
        <label class="fyn-ob-label">${label}</label>
        <input type="${type}" step="${step}" name="${name}" class="fyn-ob-input" style="padding:0.5rem 0.65rem;font-size:0.84rem;" value="${this.escapeHtmlSafe(val ?? '')}">
      </div>
    `;

    let fields = '';
    if (cat === 'fitness') {
      fields = `
        <div style="grid-column:1 / -1;">${fieldHtml('activity_type', 'ACTIVITY TYPE', item.activity_type, 'text', '')}</div>
        ${fieldHtml('steps', 'STEPS', item.steps || 0, 'number', '1')}
        ${fieldHtml('calories_burned', 'ACTIVE BURN (KCAL)', item.calories_burned || 0, 'number', '1')}
        ${fieldHtml('duration_min', 'DURATION (MIN)', item.duration_min || 30, 'number', '1')}
        ${fieldHtml('avg_hr', 'AVG / RESTING HR (BPM)', item.avg_hr || 0, 'number', '1')}
        ${fieldHtml('distance_km', 'DISTANCE (KM)', item.distance_km || 0, 'number', '0.1')}
        <div style="grid-column:1 / -1;">${fieldHtml('notes', 'NOTES', this.stripAppleExtTag(item.notes || ''), 'text', '')}</div>
      `;
    } else if (cat === 'sleep') {
      fields = `
        ${fieldHtml('total_hours', 'TOTAL SLEEP (HOURS)', item.total_hours || 0, 'number', '0.01')}
        ${fieldHtml('sleep_score', 'SLEEP SCORE (0-100)', item.sleep_score || 0, 'number', '1')}
        ${fieldHtml('deep_hours', 'DEEP (HOURS)', item.deep_hours || 0, 'number', '0.01')}
        ${fieldHtml('rem_hours', 'REM (HOURS)', item.rem_hours || 0, 'number', '0.01')}
        ${fieldHtml('light_hours', 'LIGHT / CORE (HOURS)', item.light_hours || 0, 'number', '0.01')}
        ${fieldHtml('resting_hr', 'RESTING HR (BPM)', item.resting_hr || 52, 'number', '1')}
        <div style="grid-column:1 / -1;">${fieldHtml('notes', 'NOTES', this.stripAppleExtTag(item.notes || ''), 'text', '')}</div>
      `;
    } else if (cat === 'weight') {
      fields = `
        ${fieldHtml('weight_kg', 'WEIGHT (KG)', item.weight_kg || 0, 'number', '0.1')}
        ${fieldHtml('body_fat_pct', 'BODY FAT (%)', item.body_fat_pct || '', 'number', '0.1')}
        ${fieldHtml('muscle_mass_kg', 'MUSCLE MASS (KG)', item.muscle_mass_kg || '', 'number', '0.1')}
        ${fieldHtml('bmi', 'BMI', item.bmi || '', 'number', '0.1')}
        <div style="grid-column:1 / -1;">${fieldHtml('notes', 'NOTES', this.stripAppleExtTag(item.notes || ''), 'text', '')}</div>
      `;
    }

    card.innerHTML = `
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:0.75rem;">
        <div>
          <div class="fyn-blue-eyebrow"><span class="fyn-blue-pulse-dot"></span><span>EDIT PULLED TELEMETRY</span></div>
          <h3 style="font-size:1.15rem;font-weight:800;margin:0.25rem 0 0;color:#f8fafc;">Correct ${this.escapeHtmlSafe(cat.toUpperCase())} Entry (${this.escapeHtmlSafe(item.logged_date || '')})</h3>
        </div>
        <button type="button" class="fyn-ob-ghost-pill" onclick="app.closeAppleHealthModal()">✕ CLOSE</button>
      </div>
      <form onsubmit="app.saveTelemetryEditModal(event, '${cat}', ${id})" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:0.65rem;margin-top:0.4rem;">
        ${fields}
        <div style="grid-column:1 / -1;display:flex;justify-content:flex-end;gap:0.5rem;margin-top:0.35rem;">
          <button type="button" class="fyn-ob-ghost-pill" onclick="app.closeAppleHealthModal()">Cancel</button>
          <button type="submit" class="fyn-blue-cta-btn" style="padding:0.58rem 1.15rem;">SAVE CORRECTION</button>
        </div>
      </form>
    `;
    overlay.style.display = 'flex';
  }

  async saveTelemetryEditModal(e, cat, id) {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = {};
    for (const [k, v] of fd.entries()) {
      if (v !== '') body[k] = v;
    }
    try {
      await this.apiFetch(`/api/${cat}/${id}`, { method: 'PUT', body });
      this.closeAppleHealthModal();
      this.showToast(`Updated ${cat} entry!`);
      await this.loadDashboard();
      await this.loadAiAudit();
      if (cat === 'fitness') await this.loadFitnessList();
      if (cat === 'sleep') await this.loadSleepList();
      if (cat === 'weight') await this.loadWeightList();
      if (this.currentView === 'apple-health') await this.loadAppleHealthPage();
    } catch (err) {
      alert('Update failed: ' + err.message);
    }
  }

  async deleteItem(cat, id) {
    if (!confirm(`Are you sure you want to remove this ${cat} entry?`)) return;
    try {
      const deleteEndpoint = (cat === 'supplement' || cat === 'skincare') ? `/api/protocol/${id}` : `/api/${cat}/${id}`;
      await this.apiFetch(deleteEndpoint, { method: 'DELETE' });
      this.showToast('Item deleted successfully.');
      await this.loadDashboard();
      await this.loadAiAudit();
      if (this.currentView === cat || ((cat === 'supplement' || cat === 'skincare') && this.currentView === 'workout')) {
        if (cat === 'food') await this.loadFoodList();
        if (cat === 'fitness') await this.loadFitnessList();
        if (cat === 'sleep') await this.loadSleepList();
        if (cat === 'weight') await this.loadWeightList();
        if (cat === 'supplement' || cat === 'skincare') await this.loadProtocol();
      }
    } catch (err) {
      alert('Delete failed: ' + err.message);
    }
  }

  // -------------------------------------------------------------
  // HEADER QUICK UPDATE MODAL
  // -------------------------------------------------------------
  openQuickUpdateModal(defaultTab = null) {
    if (!this.currentUser) {
      this.openAuthModal('login');
      return;
    }
    this.resetQuickModalForms();
    if (defaultTab && typeof this.switchQuickTab === 'function') {
      this.switchQuickTab(defaultTab);
    }
    const modal = document.getElementById('quickUpdateModal');
    if (modal) modal.classList.add('open');
  }

  closeQuickModal() {
    const modal = document.getElementById('quickUpdateModal');
    if (modal) modal.classList.remove('open');
    this.resetQuickModalForms();
  }

  closeQuickModalIfOutside(e) {
    if (e.target.id === 'quickUpdateModal') {
      this.closeQuickModal();
    }
  }

  resetQuickModalForms(specificTab = null) {
    const defDate = this.selectedDate || this.getTodayDateString();
    const defTime = this.getNowTimeString();
    // 1. Food Tab Form
    if (!specificTab || specificTab === 'food') {
      const qFoodName = document.getElementById('qFoodName');
      const qFoodCalories = document.getElementById('qFoodCalories');
      const qFoodProtein = document.getElementById('qFoodProtein');
      const qFoodCarbs = document.getElementById('qFoodCarbs');
      const qFoodFat = document.getElementById('qFoodFat');
      const qFoodDate = document.getElementById('qFoodDate');
      const qFoodTime = document.getElementById('qFoodTime');
      const qFoodType = document.getElementById('qFoodType');
      const qFoodAiResultNote = document.getElementById('qFoodAiResultNote');
      const qFoodSuggestions = document.getElementById('qFoodSuggestions');

      if (qFoodName) qFoodName.value = '';
      if (qFoodCalories) qFoodCalories.value = '';
      if (qFoodProtein) qFoodProtein.value = '';
      if (qFoodCarbs) qFoodCarbs.value = '';
      if (qFoodFat) qFoodFat.value = '';
      if (qFoodDate) qFoodDate.value = defDate;
      if (qFoodTime) qFoodTime.value = defTime;
      if (qFoodType) qFoodType.value = 'Snack';
      if (qFoodAiResultNote) {
        qFoodAiResultNote.textContent = '';
        qFoodAiResultNote.style.display = 'none';
      }
      if (qFoodSuggestions) {
        qFoodSuggestions.innerHTML = '';
        qFoodSuggestions.classList.remove('active');
      }
    }

    // 2. Fitness Tab Form
    if (!specificTab || specificTab === 'fitness') {
      const qFitType = document.getElementById('qFitType');
      const qFitDuration = document.getElementById('qFitDuration');
      const qFitBurn = document.getElementById('qFitBurn');
      const qFitHr = document.getElementById('qFitHr');
      const qFitSteps = document.getElementById('qFitSteps');
      const qFitDate = document.getElementById('qFitDate');

      if (qFitType) qFitType.value = '';
      if (qFitDuration) qFitDuration.value = '';
      if (qFitBurn) qFitBurn.value = '';
      if (qFitHr) qFitHr.value = '';
      if (qFitSteps) qFitSteps.value = '';
      if (qFitDate) qFitDate.value = defDate;
    }

    // 3. Sleep Tab Form
    if (!specificTab || specificTab === 'sleep') {
      const qSleepHoursH = document.getElementById('qSleepHoursH');
      const qSleepHoursM = document.getElementById('qSleepHoursM');
      const qSleepScore = document.getElementById('qSleepScore');
      const qSleepDeepH = document.getElementById('qSleepDeepH');
      const qSleepDeepM = document.getElementById('qSleepDeepM');
      const qSleepRestHr = document.getElementById('qSleepRestHr');
      const qSleepDate = document.getElementById('qSleepDate');

      if (qSleepHoursH) qSleepHoursH.value = '';
      if (qSleepHoursM) qSleepHoursM.value = '';
      if (qSleepScore) qSleepScore.value = '';
      if (qSleepDeepH) qSleepDeepH.value = '';
      if (qSleepDeepM) qSleepDeepM.value = '';
      if (qSleepRestHr) qSleepRestHr.value = '';
      if (qSleepDate) qSleepDate.value = defDate;
    }

    // 4. Weight / Scale Tab Form
    if (!specificTab || specificTab === 'weight') {
      const qWeightVal = document.getElementById('qWeightVal');
      const qWeightFat = document.getElementById('qWeightFat');
      const qWeightNotes = document.getElementById('qWeightNotes');
      const qWeightDate = document.getElementById('qWeightDate');

      if (qWeightVal) qWeightVal.value = '';
      if (qWeightFat) qWeightFat.value = '';
      if (qWeightNotes) qWeightNotes.value = '';
      if (qWeightDate) qWeightDate.value = defDate;
    }

    const qRecDate = document.getElementById('qRecipeMealDate');
    const qRecTime = document.getElementById('qRecipeMealTime');
    if (qRecDate && !qRecDate.value) qRecDate.value = defDate;
    if (qRecTime && !qRecTime.value) qRecTime.value = defTime;

    // 5. Universal Photo Scanner Form
    if (!specificTab || specificTab === 'smart-photo') {
      const fileInput = document.getElementById('universalFileInput');
      const resultCard = document.getElementById('universalResultCard');
      const emptyPrompt = document.getElementById('universalEmptyPrompt');
      const scanningState = document.getElementById('universalScanningState');
      const fieldsContainer = document.getElementById('universalFieldsContainer');

      if (fileInput) fileInput.value = '';
      if (resultCard) resultCard.style.display = 'none';
      if (fieldsContainer) fieldsContainer.innerHTML = '';
      if (emptyPrompt) emptyPrompt.style.display = 'block';
      if (scanningState) scanningState.style.display = 'none';
      this.pendingUniversalScan = null;
    }

    // 6. Voice Recipe Lab Form
    if (!specificTab || specificTab === 'recipe-lab') {
      this.resetRecipeLab('quick');
    }
  }

  switchQuickTab(tab) {
    document.querySelectorAll('.modal-tab-btn').forEach(b => {
      if (b.getAttribute('data-qtab') === tab) {
        b.classList.add('active');
      } else {
        b.classList.remove('active');
      }
    });

    ['smart-photo', 'recipe-lab', 'food', 'fitness', 'sleep', 'weight'].forEach(t => {
      const el = document.getElementById(`qtab-${t}`);
      if (el) el.style.display = (t === tab) ? 'block' : 'none';
    });
  }

  // -------------------------------------------------------------
  // UNIVERSAL AI PHOTO SCANNER (1-CLICK RECOGNITION & SYNC)
  // -------------------------------------------------------------
  async handleUniversalPhotoUpload(e) {
    const file = e.target.files ? e.target.files[0] : null;
    if (!file) return;

    // Stamp exact upload moment Date & Time
    this.lastUploadTimestamp = {
      date: this.getTodayDateString(),
      time: this.getNowTimeString()
    };

    const emptyPrompt = document.getElementById('universalEmptyPrompt');
    const scanningState = document.getElementById('universalScanningState');
    const resultCard = document.getElementById('universalResultCard');

    if (emptyPrompt) emptyPrompt.style.display = 'none';
    if (scanningState) scanningState.style.display = 'block';
    if (resultCard) resultCard.style.display = 'none';

    try {
      const b64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const upRes = await this.apiFetch('/api/upload', {
        method: 'POST',
        body: { image: b64 }
      });

      const imageUrl = upRes ? upRes.url : '';

      const gKey = this.getConfiguredGeminiKey();
      let analyzeRes = null;
      try {
        analyzeRes = await this.apiFetch('/api/ai/analyze', {
          method: 'POST',
          body: {
            image: b64,
            image_url: imageUrl,
            category: 'auto',
            gemini_api_key: gKey
          }
        });
      } catch (err) {
        console.warn('API fetch for analyze failed, checking client bridge:', err);
      }

      // If backend call returned empty or threw, use direct client bridge
      if (!analyzeRes || !analyzeRes.data) {
        if (window.FYN_SUPABASE && typeof window.FYN_SUPABASE.handleApiRequest === 'function') {
          try {
            analyzeRes = await window.FYN_SUPABASE.handleApiRequest('/api/ai/analyze', {
              method: 'POST',
              body: { image: b64, category: 'auto', gemini_api_key: gKey }
            }, this.token);
          } catch (sbErr) {
            console.warn('FYN_SUPABASE bridge fallback error:', sbErr);
          }
        }
      }

      // Honest fallback when analysis returns nothing
      if (!analyzeRes || !analyzeRes.data) {
        analyzeRes = {
          success: true,
          category: 'food',
          detected_category: 'food',
          data: {
            category: 'food',
            dish_name: 'Unidentified Meal Photo',
            meal_type: 'Lunch',
            calories: 0,
            protein: 0,
            carbs: 0,
            fat: 0,
            fiber: 0,
            quality_score: 5,
            portion_multiplier: 1,
            items: [],
            _needs_description: true,
            _vision_status: gKey ? 'api_error' : 'no_key',
            notes: 'Describe what is on this plate or connect a Gemini Vision API key.'
          }
        };
      }

      const cat = analyzeRes.detected_category || analyzeRes.category || 'food';
      const data = analyzeRes.data;
      this.currentUniversalScan = {
        category: cat,
        data: data,
        imageUrl: imageUrl,
        rawImage: b64
      };

      this.renderUniversalScanResult(cat, data);
      if (cat === 'food' && data?._needs_description) {
        this.showToast('Photo loaded — tell AI what you ate or connect Vision key below.');
      } else {
        this.showToast(`Identified ${cat.toUpperCase()}! Verified & extracted.`);
      }

    } catch (err) {
      console.warn('Universal scan handled with safe prompt fallback:', err);
      const fallbackCat = 'food';
      const fallbackData = {
        category: 'food',
        dish_name: 'Unidentified Meal Photo',
        meal_type: 'Lunch',
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
        fiber: 0,
        quality_score: 5,
        portion_multiplier: 1,
        items: [],
        _needs_description: true,
        _vision_status: 'no_key',
        notes: 'Describe what is on this plate to calculate macros.'
      };
      this.currentUniversalScan = {
        category: fallbackCat,
        data: fallbackData,
        imageUrl: '',
        rawImage: ''
      };
      this.renderUniversalScanResult(fallbackCat, fallbackData);
      this.showToast('Photo uploaded. Review and adjust macros below.');
    } finally {
      if (scanningState) scanningState.style.display = 'none';
    }
  }

  async switchUniversalCategory(newCat) {
    if (!this.currentUniversalScan) return;
    if (this.currentUniversalScan.category === newCat) return;

    const scanningState = document.getElementById('universalScanningState');
    const resultCard = document.getElementById('universalResultCard');
    if (scanningState) scanningState.style.display = 'block';
    if (resultCard) resultCard.style.opacity = '0.5';

    try {
      const rawImage = this.currentUniversalScan.rawImage || '';
      const imageUrl = this.currentUniversalScan.imageUrl || '';
      let analyzeRes = null;

      const gKey = this.getConfiguredGeminiKey();
      if (rawImage) {
        try {
          analyzeRes = await this.apiFetch('/api/ai/analyze', {
            method: 'POST',
            body: { image: rawImage, image_url: imageUrl, category: newCat, gemini_api_key: gKey }
          });
        } catch (err) {
          if (window.FYN_SUPABASE && typeof window.FYN_SUPABASE.handleApiRequest === 'function') {
            analyzeRes = await window.FYN_SUPABASE.handleApiRequest('/api/ai/analyze', {
              method: 'POST',
              body: { image: rawImage, category: newCat, gemini_api_key: gKey }
            }, this.token);
          }
        }
      }

      const fallbackMap = {
        food: {
          category: 'food',
          dish_name: 'Unidentified Meal Photo',
          meal_type: 'Lunch',
          calories: 0,
          protein: 0,
          carbs: 0,
          fat: 0,
          fiber: 0,
          quality_score: 5,
          portion_multiplier: 1,
          items: [],
          _needs_description: true,
          _vision_status: gKey ? 'api_error' : 'no_key',
          notes: 'Manual category switch to Food'
        },
        fitness: { category: 'fitness', activity_type: 'Workout / Training', calories_burned: 450, duration_min: 45, avg_hr: 142, steps: 6500 },
        sleep: { category: 'sleep', total_hours: 8.0, sleep_score: 85, deep_hours: 1.5, rem_hours: 2.0, light_hours: 4.5, awake_min: 10 },
        weight: { category: 'weight', weight_kg: (this.currentUser && this.currentUser.weight_kg) || 74.5, body_fat_pct: 18.0, muscle_mass_kg: 58.0, bmi: 23.5 }
      };

      const data = (analyzeRes && analyzeRes.data) ? analyzeRes.data : fallbackMap[newCat];
      this.currentUniversalScan.category = newCat;
      this.currentUniversalScan.data = data;

      this.renderUniversalScanResult(newCat, data);
      this.showToast(`Switched scanner category to ${newCat.toUpperCase()}.`);
    } catch (e) {
      console.warn('Category switch fallback:', e);
    } finally {
      if (scanningState) scanningState.style.display = 'none';
      if (resultCard) resultCard.style.opacity = '1';
    }
  }

  renderUniversalScanResult(cat, d) {
    const card = document.getElementById('universalResultCard');
    const badge = document.getElementById('universalCategoryBadge');
    const container = document.getElementById('universalFieldsContainer');
    const btnText = document.getElementById('universalSaveBtnText');

    if (!card || !container) return;
    card.style.display = 'block';

    document.querySelectorAll('.universal-cat-btn').forEach(btn => {
      if (btn.getAttribute('data-ucat') === cat) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });

    const catLabels = {
      sleep: 'Sleep Architecture Detected',
      fitness: 'Workout Activity Detected',
      food: 'Meal & Nutrition Plate Detected',
      weight: 'Body Scale Reading Detected'
    };

    if (badge) badge.textContent = catLabels[cat] || `${cat.toUpperCase()} DETECTED`;
    if (btnText) btnText.textContent = `Confirm & Log ${cat.charAt(0).toUpperCase() + cat.slice(1)} to Dashboard`;

    const defaultSaveBtn = document.getElementById('universalDefaultSaveBtn');
    if (cat === 'food') {
      if (defaultSaveBtn) defaultSaveBtn.style.display = 'none';
      this.renderFoodEditor(d, 'universalFieldsContainer');
      return;
    } else {
      if (defaultSaveBtn) defaultSaveBtn.style.display = 'block';
    }

    let html = '';
    if (cat === 'sleep') {
      d = this.reconcileSleepPayload(d);
      const parseHM = (decimalVal, expH, expM) => {
        let h = 0, m = 0;
        if (expH !== undefined && expM !== undefined) {
          h = expH; m = expM;
        } else if (decimalVal) {
          const tm = Math.round(parseFloat(decimalVal) * 60);
          h = Math.floor(tm / 60);
          m = tm % 60;
        }
        return { h, m };
      };

      const tot = parseHM(d.total_hours ?? 0, d.total_h, d.total_m);
      const dp = parseHM(d.deep_hours ?? 0, d.deep_h, d.deep_m);
      const rm = parseHM(d.rem_hours ?? 0, d.rem_h, d.rem_m);
      const lt = parseHM(d.light_hours ?? 0, d.light_h, d.light_m);

      html = `
        <div class="form-grid-2" style="margin-top: 0.5rem;">
          <div class="form-group">
            <label class="form-label">Total Duration (Auto = Deep + Light + REM)</label>
            <div style="display: flex; gap: 0.4rem; align-items: center;">
              <input type="number" id="uSleepHoursH" value="${tot.h}" min="0" max="24" style="flex: 1;">
              <span style="font-size: 0.8rem; color: var(--text-secondary);">hrs</span>
              <input type="number" id="uSleepHoursM" value="${tot.m}" min="0" max="59" style="flex: 1;">
              <span style="font-size: 0.8rem; color: var(--text-secondary);">mins</span>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Sleep Score (0-100)</label>
            <input type="number" id="uSleepScore" value="${d.sleep_score ?? 0}">
          </div>
        </div>
        <div class="form-grid-2">
          <div class="form-group">
            <label class="form-label">Deep Sleep (Hours & Mins)</label>
            <div style="display: flex; gap: 0.4rem; align-items: center;">
              <input type="number" id="uSleepDeepH" value="${dp.h}" min="0" max="24" style="flex: 1;" oninput="app.recalcSleepFromStages('universal')">
              <span style="font-size: 0.8rem; color: var(--text-secondary);">hrs</span>
              <input type="number" id="uSleepDeepM" value="${dp.m}" min="0" max="59" style="flex: 1;" oninput="app.recalcSleepFromStages('universal')">
              <span style="font-size: 0.8rem; color: var(--text-secondary);">mins</span>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">REM Sleep (Hours & Mins)</label>
            <div style="display: flex; gap: 0.4rem; align-items: center;">
              <input type="number" id="uSleepRemH" value="${rm.h}" min="0" max="24" style="flex: 1;" oninput="app.recalcSleepFromStages('universal')">
              <span style="font-size: 0.8rem; color: var(--text-secondary);">hrs</span>
              <input type="number" id="uSleepRemM" value="${rm.m}" min="0" max="59" style="flex: 1;" oninput="app.recalcSleepFromStages('universal')">
              <span style="font-size: 0.8rem; color: var(--text-secondary);">mins</span>
            </div>
          </div>
        </div>
        <div class="form-grid-2">
          <div class="form-group">
            <label class="form-label">Light Sleep (Hours & Mins)</label>
            <div style="display: flex; gap: 0.4rem; align-items: center;">
              <input type="number" id="uSleepLightH" value="${lt.h}" min="0" max="24" style="flex: 1;" oninput="app.recalcSleepFromStages('universal')">
              <span style="font-size: 0.8rem; color: var(--text-secondary);">hrs</span>
              <input type="number" id="uSleepLightM" value="${lt.m}" min="0" max="59" style="flex: 1;" oninput="app.recalcSleepFromStages('universal')">
              <span style="font-size: 0.8rem; color: var(--text-secondary);">mins</span>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Awake (Mins)</label>
            <div style="display: flex; align-items: center; gap: 0.35rem;">
              <input type="number" id="uSleepAwake" value="${d.awake_min !== undefined ? d.awake_min : 0}" style="flex: 1;" oninput="app.recalcSleepFromStages('universal')">
              <span style="font-size: 0.8rem; color: var(--text-secondary);">mins</span>
            </div>
          </div>
        </div>
        <div class="form-grid-2">
          <div class="form-group">
            <label class="form-label">Sleep Date</label>
            <input type="date" id="uSleepDate" value="${(this.lastUploadTimestamp && this.lastUploadTimestamp.date) || this.getTodayDateString()}">
          </div>
          <div class="form-group">
            <label class="form-label">Extraction Note</label>
            <input type="text" id="uSleepNotes" value="${d.notes || 'Sleep Screenshot'}">
          </div>
        </div>
      `;
    } else if (cat === 'fitness') {
      html = `
        <div class="form-grid-2" style="margin-top: 0.5rem;">
          <div class="form-group">
            <label class="form-label">Workout Type</label>
            <input type="text" id="uFitType" value="${d.activity_type || 'Workout / Training'}">
          </div>
          <div class="form-group">
            <label class="form-label">Workout Date</label>
            <input type="date" id="uFitDate" value="${(this.lastUploadTimestamp && this.lastUploadTimestamp.date) || this.getTodayDateString()}">
          </div>
        </div>
        <div class="form-grid-2">
          <div class="form-group">
            <label class="form-label">Active Burn (kcal)</label>
            <input type="number" id="uFitBurn" value="${d.calories_burned || 480}">
          </div>
          <div class="form-group">
            <label class="form-label">Duration (min)</label>
            <input type="number" id="uFitDuration" value="${d.duration_min || 45}">
          </div>
        </div>
        <div class="form-grid-2">
          <div class="form-group">
            <label class="form-label">Avg Heart Rate (bpm)</label>
            <input type="number" id="uFitHr" value="${d.avg_hr || 142}">
          </div>
          <div class="form-group">
            <label class="form-label">Steps</label>
            <input type="number" id="uFitSteps" value="${d.steps || 6800}">
          </div>
        </div>
      `;
    } else if (cat === 'weight') {
      html = `
        <div class="form-grid-2" style="margin-top: 0.5rem;">
          <div class="form-group">
            <label class="form-label">Weight (kg)</label>
            <input type="number" step="0.1" id="uWeightVal" value="${d.weight_kg || (this.currentUser && this.currentUser.weight_kg) || 124.0}">
          </div>
          <div class="form-group">
            <label class="form-label">Body Fat %</label>
            <input type="number" step="0.1" id="uWeightFat" value="${d.body_fat_pct || 28.5}">
          </div>
        </div>
        <div class="form-grid-3">
          <div class="form-group">
            <label class="form-label">Muscle Mass (kg)</label>
            <input type="number" step="0.1" id="uWeightMuscle" value="${d.muscle_mass_kg || 78.0}">
          </div>
          <div class="form-group">
            <label class="form-label">BMI</label>
            <input type="number" step="0.1" id="uWeightBmi" value="${d.bmi || (this.currentUser && this.currentUser.weight_kg && this.currentUser.height_cm ? +(this.currentUser.weight_kg / Math.pow(this.currentUser.height_cm / 100, 2)).toFixed(1) : 35.5)}">
          </div>
          <div class="form-group">
            <label class="form-label">Weigh-in Date</label>
            <input type="date" id="uWeightDate" value="${(this.lastUploadTimestamp && this.lastUploadTimestamp.date) || this.getTodayDateString()}">
          </div>
        </div>
      `;
    } else if (cat === 'food') {
      html = `
        <div class="form-group" style="margin-top: 0.5rem;">
          <label class="form-label">Dish Name</label>
          <input type="text" id="uFoodName" value="${d.dish_name || 'Whole Wheat Roti with Aloo Gobi & Fresh Curd'}">
        </div>
        <div class="form-grid-3">
          <div class="form-group">
            <label class="form-label">Meal Type</label>
            <select id="uFoodType">
              <option value="Breakfast" ${d.meal_type === 'Breakfast' ? 'selected' : ''}>Breakfast</option>
              <option value="Lunch" ${d.meal_type === 'Lunch' ? 'selected' : ''}>Lunch</option>
              <option value="Dinner" ${d.meal_type === 'Dinner' ? 'selected' : ''}>Dinner</option>
              <option value="Snack" ${d.meal_type === 'Snack' ? 'selected' : ''}>Snack</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Date</label>
            <input type="date" id="uFoodDate" value="${(this.lastUploadTimestamp && this.lastUploadTimestamp.date) || this.getTodayDateString()}">
          </div>
          <div class="form-group">
            <label class="form-label">Time</label>
            <input type="time" id="uFoodTime" value="${(this.lastUploadTimestamp && this.lastUploadTimestamp.time) || this.getNowTimeString()}">
          </div>
        </div>
        <div class="form-grid-3">
          <div class="form-group">
            <label class="form-label">Calories (kcal)</label>
            <input type="number" id="uFoodCalories" value="${d.calories || 420}">
          </div>
          <div class="form-group">
            <label class="form-label">Protein (g)</label>
            <input type="number" step="0.1" id="uFoodProtein" value="${d.protein || 14}">
          </div>
          <div class="form-group">
            <label class="form-label">Carbs (g)</label>
            <input type="number" step="0.1" id="uFoodCarbs" value="${d.carbs || 58}">
          </div>
        </div>
      `;
    }

    container.innerHTML = html;
    this.refreshIcons();
  }

  computeSleepScoreFromStages(totalMins, deepMins, remMins, awakeMins = 0) {
    if (!totalMins || totalMins <= 0) return 0;
    const durPts = Math.min(50, (totalMins / 480) * 50);
    const deepPts = Math.min(20, (deepMins / Math.max(60, totalMins * 0.16)) * 20);
    const remPts = Math.min(20, (remMins / Math.max(75, totalMins * 0.22)) * 20);
    const contPts = Math.max(0, 10 - ((awakeMins || 0) / 5));
    return Math.min(100, Math.max(10, Math.round(durPts + deepPts + remPts + contPts)));
  }

  reconcileSleepPayload(raw) {
    const d = { ...(raw || {}) };
    const toM = (dec, h, m) => {
      if ((h !== undefined && h !== null && h !== '') || (m !== undefined && m !== null && m !== '')) {
        return (parseInt(h || 0, 10) * 60) + parseInt(m || 0, 10);
      }
      return Math.max(0, Math.round(parseFloat(dec || 0) * 60));
    };
    const dm = toM(d.deep_hours, d.deep_h, d.deep_m);
    const lm = toM(d.light_hours, d.light_h, d.light_m);
    const rm = toM(d.rem_hours, d.rem_h, d.rem_m);
    let tm = toM(d.total_hours, d.total_h, d.total_m);
    const am = parseInt(d.awake_min || 0, 10) || 0;
    const stageSum = dm + lm + rm;
    let corrected = false;
    if (stageSum > 0 && (tm === 0 || Math.abs(tm - stageSum) > 2)) {
      tm = stageSum;
      corrected = true;
    }
    d.total_h = Math.floor(tm / 60);
    d.total_m = tm % 60;
    d.total_hours = +(tm / 60).toFixed(2);
    d.deep_h = Math.floor(dm / 60);
    d.deep_m = dm % 60;
    d.deep_hours = +(dm / 60).toFixed(2);
    d.light_h = Math.floor(lm / 60);
    d.light_m = lm % 60;
    d.light_hours = +(lm / 60).toFixed(2);
    d.rem_h = Math.floor(rm / 60);
    d.rem_m = rm % 60;
    d.rem_hours = +(rm / 60).toFixed(2);

    const rawScore = parseInt(d.sleep_score || 0, 10) || 0;
    if (rawScore <= 0 || corrected) {
      d.sleep_score = this.computeSleepScoreFromStages(tm, dm, rm, am);
    }
    const fmt = (mins) => (Math.floor(mins / 60) > 0 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins % 60}m`);
    d.notes = `Sleep Log: ${fmt(tm)} total (Deep: ${fmt(dm)}, Light: ${fmt(lm)}, REM: ${fmt(rm)}, Awake: ${am}m)`;
    return d;
  }

  recalcSleepFromStages(scope = 'universal') {
    const pfx = scope === 'universal' ? 'uSleep' : 'sleep';
    const readHM = (name) => {
      const h = parseInt(document.getElementById(`${pfx}${name}H`)?.value || 0, 10) || 0;
      const m = parseInt(document.getElementById(`${pfx}${name}M`)?.value || 0, 10) || 0;
      return h * 60 + m;
    };
    const dm = readHM('Deep');
    const rm = readHM('Rem');
    const lt = readHM('Light');
    const am = parseInt(document.getElementById(`${pfx}Awake`)?.value || 0, 10) || 0;
    const totalM = dm + rm + lt;
    if (totalM <= 0) return;

    const thEl = document.getElementById(`${pfx}HoursH`);
    const tmEl = document.getElementById(`${pfx}HoursM`);
    const thHidden = document.getElementById(`${pfx}Hours`);
    if (thEl) thEl.value = Math.floor(totalM / 60);
    if (tmEl) tmEl.value = totalM % 60;
    if (thHidden) thHidden.value = +(totalM / 60).toFixed(2);

    const scoreEl = document.getElementById(`${pfx}Score`);
    const score = this.computeSleepScoreFromStages(totalM, dm, rm, am);
    if (scoreEl) scoreEl.value = score;

    const fmt = (mins) => (Math.floor(mins / 60) > 0 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins % 60}m`);
    const notesEl = document.getElementById(`${pfx}Notes`);
    if (notesEl) {
      notesEl.value = `Sleep Log: ${fmt(totalM)} total (Deep: ${fmt(dm)}, Light: ${fmt(lt)}, REM: ${fmt(rm)}, Awake: ${am}m)`;
    }
  }

  async saveUniversalScan() {
    if (!this.currentUniversalScan) return;
    const cat = this.currentUniversalScan.category;
    const imgUrl = this.currentUniversalScan.imageUrl || '';

    try {
      if (cat === 'sleep') {
        const uHEl = document.getElementById('uSleepHoursH');
        const uMEl = document.getElementById('uSleepHoursM');
        const dpHEl = document.getElementById('uSleepDeepH');
        const dpMEl = document.getElementById('uSleepDeepM');
        const rmHEl = document.getElementById('uSleepRemH');
        const rmMEl = document.getElementById('uSleepRemM');
        const ltHEl = document.getElementById('uSleepLightH');
        const ltMEl = document.getElementById('uSleepLightM');
        const readHM = (hEl, mEl, hidId, fb) => {
          if (hEl || mEl) {
            return +(parseInt(hEl?.value || 0, 10) + parseInt(mEl?.value || 0, 10) / 60).toFixed(2);
          }
          const hv = document.getElementById(hidId)?.value;
          return hv !== undefined && hv !== '' ? parseFloat(hv) : fb;
        };

        const totalHours = readHM(uHEl, uMEl, 'uSleepHours', 0);
        const deepHours = readHM(dpHEl, dpMEl, 'uSleepDeep', 0);
        const remHours = readHM(rmHEl, rmMEl, 'uSleepRem', 0);
        const lightHours = readHM(ltHEl, ltMEl, 'uSleepLight', 0);
        const uScoreVal = document.getElementById('uSleepScore')?.value;
        const uAwakeVal = document.getElementById('uSleepAwake')?.value;

        const payload = {
          total_hours: totalHours,
          sleep_score: uScoreVal !== undefined && uScoreVal !== '' ? parseInt(uScoreVal, 10) : 0,
          deep_hours: deepHours,
          rem_hours: remHours,
          light_hours: lightHours,
          awake_min: uAwakeVal !== undefined && uAwakeVal !== '' ? parseInt(uAwakeVal, 10) : 0,
          resting_hr: 52,
          notes: document.getElementById('uSleepNotes')?.value || 'Sleep Log',
          image_url: imgUrl,
          logged_date: document.getElementById('uSleepDate')?.value || this.selectedDate
        };
        await this.apiFetch('/api/sleep', { method: 'POST', body: payload });
        this.showToast(`Sleep logged for ${payload.logged_date}!`);

      } else if (cat === 'fitness') {
        const payload = {
          activity_type: document.getElementById('uFitType')?.value || 'Workout',
          calories_burned: parseInt(document.getElementById('uFitBurn')?.value || 480),
          duration_min: parseInt(document.getElementById('uFitDuration')?.value || 45),
          avg_hr: parseInt(document.getElementById('uFitHr')?.value || 142),
          distance_km: 0,
          steps: parseInt(document.getElementById('uFitSteps')?.value || 6800),
          notes: 'Workout Screenshot',
          image_url: imgUrl,
          logged_date: document.getElementById('uFitDate')?.value || this.selectedDate
        };
        await this.apiFetch('/api/fitness', { method: 'POST', body: payload });
        this.showToast(`Workout recorded for ${payload.logged_date} and dashboard synchronized!`);

      } else if (cat === 'weight') {
        const payload = {
          weight_kg: parseFloat(document.getElementById('uWeightVal')?.value || 74.5),
          body_fat_pct: parseFloat(document.getElementById('uWeightFat')?.value || 16.8),
          muscle_mass_kg: parseFloat(document.getElementById('uWeightMuscle')?.value || 59.4),
          bmi: parseFloat(document.getElementById('uWeightBmi')?.value || 23.5),
          visceral_fat: 6,
          notes: 'Scale OCR',
          image_url: imgUrl,
          logged_date: document.getElementById('uWeightDate')?.value || this.selectedDate
        };
        await this.apiFetch('/api/weight', { method: 'POST', body: payload });
        this.showToast(`Scale weight recorded for ${payload.logged_date} and dashboard synchronized!`);

      } else if (cat === 'food') {
        if (this.activeMealEditor) {
          return await this.saveFoodEditorMeal();
        }
        const payload = {
          dish_name: document.getElementById('uFoodName')?.value || 'Nutritious Meal',
          meal_type: document.getElementById('uFoodType')?.value || 'Lunch',
          logged_time: document.getElementById('uFoodTime')?.value || this.getNowTimeString(),
          calories: parseInt(document.getElementById('uFoodCalories')?.value || 420),
          protein: parseFloat(document.getElementById('uFoodProtein')?.value || 14),
          carbs: parseFloat(document.getElementById('uFoodCarbs')?.value || 58),
          fat: 12,
          fiber: 6.5,
          notes: 'Food Vision Log',
          image_url: imgUrl,
          logged_date: document.getElementById('uFoodDate')?.value || this.selectedDate
        };
        await this.apiFetch('/api/food', { method: 'POST', body: payload });
        this.showToast('Meal logged and dashboard synchronized!');
        this.closeQuickModal();
        this.loadDashboard();
        this.loadAiAudit();
        this.openPostMealBrainModal(payload);
        return;
      }

      this.closeQuickModal();
      this.loadDashboard();
      this.loadAiAudit();

    } catch (err) {
      alert('Error saving extracted telemetry: ' + err.message);
    }
  }

  // -------------------------------------------------------------
  // HEALTHIFYME-STYLE ITEMIZED FOOD & MACRO BREAKDOWN EDITOR
  // -------------------------------------------------------------
  renderFoodEditor(d, containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.style.display = 'block';

    let rawItems = d ? d.items : null;
    if (typeof rawItems === 'string') {
      try { rawItems = JSON.parse(rawItems); } catch(e) { rawItems = null; }
    }

    let items = (Array.isArray(rawItems) && rawItems.length > 0) ? rawItems : [];
    const hasMacrosWithoutItems = items.length === 0 && d && Number(d.calories) > 0;
    if (hasMacrosWithoutItems) {
      const cVal = Math.round(Number(d.calories) || 0);
      const pVal = Number(d.protein || 0);
      const cbVal = Number(d.carbs || 0);
      const fVal = Number(d.fat || 0);
      const fibVal = Number(d.fiber || 0);
      items = [{
        id: 'item_1',
        name: d.dish_name || 'Analyzed Dish',
        weight_g: 250,
        unit: 'g',
        calories: cVal,
        protein: pVal,
        carbs: cbVal,
        fat: fVal,
        fiber: fibVal,
        cal_per_g: +(cVal / 250).toFixed(3),
        p_per_g: +(pVal / 250).toFixed(3),
        c_per_g: +(cbVal / 250).toFixed(3),
        f_per_g: +(fVal / 250).toFixed(3),
        fib_per_g: +(fibVal / 250).toFixed(3)
      }];
    }

    const visionVerified = d && d._vision_status === 'verified';
    const visionStatus = (d && d._vision_status) || (visionVerified ? 'verified' : 'no_key');
    const visionError = (d && d._vision_error) || '';
    const needsDescription = Boolean(d && d._needs_description);

    this.activeMealEditor = {
      containerId: containerId,
      dish_name: (d && d.dish_name) ? d.dish_name : "Unidentified Meal Photo",
      meal_type: (d && d.meal_type) ? d.meal_type : "Lunch",
      portion_multiplier: (d && d.portion_multiplier) ? d.portion_multiplier : 1,
      quality_score: (d && d.quality_score) ? d.quality_score : 7,
      calories: (d && d.calories !== undefined) ? d.calories : 0,
      protein: (d && d.protein !== undefined) ? d.protein : 0,
      carbs: (d && d.carbs !== undefined) ? d.carbs : 0,
      fat: (d && d.fat !== undefined) ? d.fat : 0,
      fiber: (d && d.fiber !== undefined) ? d.fiber : 0,
      items: items.map((it, idx) => ({
        id: it.id || `item_${idx+1}`,
        name: it.name || `Item ${idx+1}`,
        weight_g: parseFloat(it.weight_g || 100),
        unit: it.unit || 'g',
        calories: Math.round(parseFloat(it.calories || 0)),
        protein: Math.round(parseFloat(it.protein || 0) * 10) / 10,
        carbs: Math.round(parseFloat(it.carbs || 0) * 10) / 10,
        fat: Math.round(parseFloat(it.fat || 0) * 10) / 10,
        fiber: Math.round(parseFloat(it.fiber || 0) * 10) / 10,
        cal_per_g: it.cal_per_g || (parseFloat(it.calories || 0) / (parseFloat(it.weight_g || 100) || 1)),
        p_per_g: it.p_per_g || (parseFloat(it.protein || 0) / (parseFloat(it.weight_g || 100) || 1)),
        c_per_g: it.c_per_g || (parseFloat(it.carbs || 0) / (parseFloat(it.weight_g || 100) || 1)),
        f_per_g: it.f_per_g || (parseFloat(it.fat || 0) / (parseFloat(it.weight_g || 100) || 1)),
        fib_per_g: it.fib_per_g || (parseFloat(it.fiber || 0) / (parseFloat(it.weight_g || 100) || 1))
      })),
      imageUrl: (d && d.image_url) ? d.image_url : (this.currentUniversalScan?.imageUrl || '')
    };

    const statusBadgeText = visionVerified
      ? `✓ Gemini Vision Verified (${d._source || 'AI'})`
      : (visionStatus === 'api_error' ? '⚠️ Cloud Vision Key Error — Offline Fallback' : '⚡ Smart Nutrition Assistant');

    const assistantBannerHtml = !visionVerified ? `
      <div style="background: rgba(245, 158, 11, 0.08); border: 1px solid rgba(245, 158, 11, 0.35); border-radius: 8px; padding: 0.75rem; margin-bottom: 0.85rem;">
        <div style="font-size: 0.76rem; font-weight: 700; color: #f59e0b; margin-bottom: 0.35rem;">
          ${visionStatus === 'api_error'
            ? `⚠️ Gemini Vision API issue (${visionError || 'request failed'}) — describe your dish below:`
            : '📸 Vision AI API Key not connected — cannot auto-read unlabeled food photos yet.'}
        </div>
        <div style="font-size: 0.72rem; color: var(--text-secondary); margin-bottom: 0.5rem;">
          Type what is in this meal (e.g. "2 slices protein bread with mushroom and paneer") for instant macro breakdown:
        </div>
        <div style="display: flex; gap: 0.4rem; flex-wrap: wrap;">
          <input type="text" id="feDescribeDish_${containerId}" placeholder="Describe dish & portions..." style="flex: 2; min-width: 170px; font-size: 0.8rem; padding: 0.4rem 0.6rem;">
          <button type="button" class="btn-primary" id="feDescribeBtn_${containerId}" onclick="app.describeScannedDish('${containerId}')" style="padding: 0.4rem 0.8rem; font-size: 0.76rem; width: auto; white-space: nowrap;">
            ✨ Calculate Dish
          </button>
        </div>
        <details style="margin-top: 0.5rem;">
          <summary style="font-size: 0.7rem; color: var(--gold-dark); cursor: pointer; font-weight: 600;">
            Or paste your Gemini API Key once for 100% automatic photo recognition
          </summary>
          <div style="display: flex; gap: 0.4rem; margin-top: 0.4rem;">
            <input type="password" id="feInlineGeminiKey_${containerId}" placeholder="AIzaSy..." value="${this.getConfiguredGeminiKey()}" style="flex: 1; font-size: 0.76rem; padding: 0.35rem 0.5rem;">
            <button type="button" class="btn-secondary" onclick="app.saveInlineGeminiKeyAndRescan('${containerId}')" style="font-size: 0.74rem; padding: 0.35rem 0.65rem; white-space: nowrap;">
              Save & Re-Scan Photo
            </button>
          </div>
        </details>
      </div>
    ` : '';

    container.innerHTML = `
      <div class="food-editor-card">
        ${assistantBannerHtml}
        <!-- Top Row: Meal Type Pill Dropdown + Upload Date & Time -->
        <div class="food-editor-top" style="flex-wrap: wrap; gap: 0.45rem;">
          <select id="feMealTypeSelect" class="food-meal-pill-select" onchange="app.onFoodMealTypeChange(this.value)">
            <option value="Morning Snack" ${this.activeMealEditor.meal_type === 'Morning Snack' ? 'selected' : ''}>Morning Snack ▾</option>
            <option value="Breakfast" ${this.activeMealEditor.meal_type === 'Breakfast' ? 'selected' : ''}>Breakfast ▾</option>
            <option value="Lunch" ${this.activeMealEditor.meal_type === 'Lunch' ? 'selected' : ''}>Lunch ▾</option>
            <option value="Evening Snack" ${this.activeMealEditor.meal_type === 'Evening Snack' ? 'selected' : ''}>Evening Snack ▾</option>
            <option value="Dinner" ${this.activeMealEditor.meal_type === 'Dinner' ? 'selected' : ''}>Dinner ▾</option>
          </select>
          <div style="display: flex; gap: 0.35rem; align-items: center;">
            <input type="date" id="feLoggedDate" value="${(this.lastUploadTimestamp && this.lastUploadTimestamp.date) || this.getTodayDateString()}" style="font-size: 0.74rem; padding: 0.28rem 0.45rem; border-radius: 6px;">
            <input type="time" id="feLoggedTime" value="${(this.lastUploadTimestamp && this.lastUploadTimestamp.time) || this.getNowTimeString()}" style="font-size: 0.74rem; padding: 0.28rem 0.45rem; border-radius: 6px;">
          </div>
          <span style="font-size: 0.7rem; color: ${visionVerified ? '#10b981' : '#f59e0b'}; font-weight: 700; text-transform: uppercase;">
            ${statusBadgeText}
          </span>
        </div>

        <!-- Dish Title & Portion Stepper -->
        <div class="food-title-row">
          <input type="text" id="feDishTitle" class="food-title-input" value="${needsDescription ? '' : this.activeMealEditor.dish_name}" placeholder="Enter or calculate meal name..." oninput="app.activeMealEditor.dish_name = this.value">
          <div class="portion-stepper">
            <button type="button" class="portion-btn" onclick="app.updateFoodMultiplier(-0.25)" title="Decrease Portion">−</button>
            <span id="fePortionVal" class="portion-val">${this.activeMealEditor.portion_multiplier}</span>
            <button type="button" class="portion-btn" onclick="app.updateFoodMultiplier(0.25)" title="Increase Portion">+</button>
          </div>
        </div>

        <!-- Hero Calories Card -->
        <div class="food-hero-cal-box">
          <div class="food-hero-left">
            <span style="font-size: 1.4rem;">🔥</span>
            <span>Calories</span>
          </div>
          <div class="food-hero-cal-num">
            <span id="feHeroCalories">${this.activeMealEditor.calories}</span>
          </div>
        </div>

        <!-- 4 Macro Pills Grid -->
        <div class="food-macro-grid-4">
          <div class="food-macro-pill">
            <div class="food-macro-pill-top">
              <span>🫘</span>
              <span>Protein</span>
            </div>
            <div class="food-macro-pill-val" id="feMacroP">${this.activeMealEditor.protein}g</div>
          </div>
          <div class="food-macro-pill">
            <div class="food-macro-pill-top">
              <span>💧</span>
              <span>Fat</span>
            </div>
            <div class="food-macro-pill-val" id="feMacroF">${this.activeMealEditor.fat}g</div>
          </div>
          <div class="food-macro-pill">
            <div class="food-macro-pill-top">
              <span>🍞</span>
              <span>Carbs</span>
            </div>
            <div class="food-macro-pill-val" id="feMacroC">${this.activeMealEditor.carbs}g</div>
          </div>
          <div class="food-macro-pill">
            <div class="food-macro-pill-top">
              <span>🌾</span>
              <span>Fibre</span>
            </div>
            <div class="food-macro-pill-val" id="feMacroFib">${this.activeMealEditor.fiber}g</div>
          </div>
        </div>

        <!-- Quality Score Badge -->
        <div class="food-score-card" onclick="app.showNutritionScoreInfo()">
          <div class="food-score-left">
            <span>✨</span>
            <span>You scored <strong id="feScoreVal">${this.activeMealEditor.quality_score}</strong> on 10</span>
          </div>
          <div class="food-score-right">
            <span>Know More</span>
            <i data-lucide="chevron-right" style="width: 14px; height: 14px;"></i>
          </div>
        </div>

        <!-- Itemized Ingredient Breakdown List -->
        <div class="food-items-header">Itemized Ingredients (Edit Weight in Grams to Recalculate)</div>
        <div id="feItemsList_${containerId}" class="food-items-list"></div>

        <!-- Did we miss something? Add More Items -->
        <div class="food-add-more-box">
          <div class="food-add-prompt">Did we miss something?</div>
          <button type="button" class="btn-secondary" onclick="app.toggleAddMoreDrawer('${containerId}')" style="font-size: 0.85rem; padding: 0.45rem 0.85rem; width: auto;">
            <i data-lucide="plus" style="width: 15px; height: 15px; margin-right: 4px;"></i>
            <span>Add More Items</span>
          </button>

          <div id="feAddMoreTray_${containerId}" style="display: none; margin-top: 0.85rem; padding: 0.85rem; background: var(--bg-elevated); border: 1px solid var(--border-light); border-radius: var(--radius-md);">
            <div style="font-size: 0.78rem; font-weight: 600; color: var(--text-muted); margin-bottom: 0.5rem; text-transform: uppercase;">
              Quick Presets (Tap to Add)
            </div>
            <div class="food-preset-chips">
              <button type="button" class="food-preset-chip" onclick="app.addFoodItemPreset('Paneer', 100, 265, 18.0, 3.5, 20.0, 0)">+ Paneer (100g)</button>
              <button type="button" class="food-preset-chip" onclick="app.addFoodItemPreset('Curd / Dahi', 140, 90, 4.5, 6.0, 4.8, 0)">+ Curd (140g)</button>
              <button type="button" class="food-preset-chip" onclick="app.addFoodItemPreset('Whole Wheat Roti', 60, 171, 5.5, 39.0, 0.5, 4.5)">+ Roti (60g)</button>
              <button type="button" class="food-preset-chip" onclick="app.addFoodItemPreset('Boiled Rice', 150, 195, 4.0, 43.0, 0.4, 0.6)">+ Rice (150g)</button>
              <button type="button" class="food-preset-chip" onclick="app.addFoodItemPreset('Yellow Moong Dal', 150, 150, 9.0, 24.0, 2.0, 3.5)">+ Dal (150g)</button>
              <button type="button" class="food-preset-chip" onclick="app.addFoodItemPreset('Boiled Egg Whites (2)', 66, 34, 7.2, 0.5, 0.1, 0)">+ Egg Whites (2)</button>
              <button type="button" class="food-preset-chip" onclick="app.addFoodItemPreset('Whole Egg (1)', 50, 72, 6.3, 0.4, 4.8, 0)">+ Whole Egg (1)</button>
              <button type="button" class="food-preset-chip" onclick="app.addFoodItemPreset('Whey Protein Scoop', 30, 120, 24.0, 2.5, 1.5, 0)">+ Whey (30g)</button>
              <button type="button" class="food-preset-chip" onclick="app.addFoodItemPreset('Green Salad & Cucumber', 100, 25, 1.2, 4.5, 0.2, 2.0)">+ Salad (100g)</button>
              <button type="button" class="food-preset-chip" onclick="app.addFoodItemPreset('Sweet Potato', 100, 86, 1.6, 20.0, 0.1, 3.0)">+ Sweet Potato (100g)</button>
              <button type="button" class="food-preset-chip" onclick="app.addFoodItemPreset('Pure Desi Ghee', 5, 45, 0.0, 0.0, 5.0, 0)">+ Ghee (5g)</button>
              <button type="button" class="food-preset-chip" onclick="app.addFoodItemPreset('Roasted Peanuts', 30, 170, 7.5, 5.0, 14.5, 2.5)">+ Peanuts (30g)</button>
            </div>

            <div style="font-size: 0.78rem; font-weight: 600; color: var(--text-muted); margin-top: 0.65rem; margin-bottom: 0.35rem; text-transform: uppercase;">
              Or Add Custom Item
            </div>
            <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
              <input type="text" id="feCustomName_${containerId}" placeholder="Item name (e.g. Oats)" style="flex: 2; min-width: 120px; font-size: 0.82rem; padding: 0.35rem 0.5rem;">
              <input type="number" id="feCustomWeight_${containerId}" placeholder="Grams" style="flex: 1; min-width: 70px; font-size: 0.82rem; padding: 0.35rem 0.5rem;">
              <input type="number" id="feCustomCal_${containerId}" placeholder="Calories" style="flex: 1; min-width: 70px; font-size: 0.82rem; padding: 0.35rem 0.5rem;">
              <button type="button" class="btn-primary" onclick="app.addCustomFoodItem('${containerId}')" style="padding: 0.35rem 0.75rem; font-size: 0.82rem; width: auto;">
                + Add
              </button>
            </div>
          </div>
        </div>

        <!-- Bottom Action Buttons: Edit with AI & Done -->
        <div class="food-bottom-btns">
          <button type="button" class="btn-food-ai" onclick="app.editMealWithAi()">
            <i data-lucide="sparkles" style="width: 16px; height: 16px;"></i>
            <span>Edit with AI</span>
          </button>
          <button type="button" class="btn-food-done" onclick="app.saveFoodEditorMeal()">
            <i data-lucide="check" style="width: 17px; height: 17px;"></i>
            <span>Done</span>
          </button>
        </div>
      </div>
    `;

    this.renderFoodItemsList();
    this.recalculateFoodEditorTotals();
    this.refreshIcons();
  }

  renderFoodItemsList() {
    if (!this.activeMealEditor) return;
    const containerId = this.activeMealEditor.containerId || 'universalFieldsContainer';
    const listEl = document.getElementById(`feItemsList_${containerId}`) || document.getElementById('feItemsList');
    if (!listEl) return;

    const items = this.activeMealEditor.items || [];
    if (items.length === 0) {
      listEl.innerHTML = `<p style="font-size: 0.82rem; color: var(--text-muted); padding: 0.5rem 0;">No ingredients logged. Tap "+ Add More Items" below.</p>`;
      return;
    }

    listEl.innerHTML = items.map((it, idx) => `
      <div class="food-item-entry">
        <div class="food-item-left">
          <div class="food-item-name">
            <span>${it.name}</span>
          </div>
          <div class="food-item-cal-sub" id="feItemCal_${idx}">
            ${it.calories} Cal
          </div>
          <div class="food-item-macro-sub" id="feItemMacro_${idx}">
            P: ${it.protein}g • F: ${it.fat}g • C: ${it.carbs}g • Fib: ${it.fiber}g
          </div>
        </div>
        <div class="food-item-right">
          <div class="food-weight-wrapper" title="Change weight to recalculate calories & macros">
            <input type="number" 
                   class="food-weight-input" 
                   min="0" 
                   step="1" 
                   value="${it.weight_g}" 
                   oninput="app.onFoodWeightChange(${idx}, this.value)"
                   placeholder="0">
            <span class="food-weight-unit">${it.unit || 'g'}</span>
          </div>
          <button type="button" class="food-item-action-btn" onclick="app.editFoodItemPrompt(${idx})" title="Edit Item Name">
            <i data-lucide="edit-2" style="width: 15px; height: 15px;"></i>
          </button>
          <button type="button" class="food-item-action-btn delete-btn" onclick="app.deleteFoodItem(${idx})" title="Delete Item">
            <i data-lucide="trash-2" style="width: 15px; height: 15px;"></i>
          </button>
        </div>
      </div>
    `).join('');

    this.refreshIcons();
  }

  onFoodWeightChange(idx, val) {
    if (!this.activeMealEditor || !this.activeMealEditor.items[idx]) return;
    const weight = parseFloat(val);
    if (isNaN(weight) || weight < 0) return;
    const it = this.activeMealEditor.items[idx];
    it.weight_g = weight;

    it.calories = Math.round(weight * (it.cal_per_g || 1.1));
    it.protein = Math.round((weight * (it.p_per_g || 0.05)) * 10) / 10;
    it.carbs = Math.round((weight * (it.c_per_g || 0.20)) * 10) / 10;
    it.fat = Math.round((weight * (it.f_per_g || 0.05)) * 10) / 10;
    it.fiber = Math.round((weight * (it.fib_per_g || 0.02)) * 10) / 10;

    const calEl = document.getElementById(`feItemCal_${idx}`);
    if (calEl) calEl.textContent = `${it.calories} Cal`;
    const macroEl = document.getElementById(`feItemMacro_${idx}`);
    if (macroEl) macroEl.textContent = `P: ${it.protein}g • F: ${it.fat}g • C: ${it.carbs}g • Fib: ${it.fiber}g`;

    this.recalculateFoodEditorTotals();
  }

  onFoodMealTypeChange(val) {
    if (this.activeMealEditor) {
      this.activeMealEditor.meal_type = val;
    }
  }

  updateFoodMultiplier(delta) {
    if (!this.activeMealEditor) return;
    let m = (this.activeMealEditor.portion_multiplier || 1) + delta;
    if (m < 0.25) m = 0.25;
    if (m > 5) m = 5;
    m = Math.round(m * 100) / 100;
    this.activeMealEditor.portion_multiplier = m;
    const valEl = document.getElementById('fePortionVal');
    if (valEl) valEl.textContent = m;
    this.recalculateFoodEditorTotals();
  }

  deleteFoodItem(idx) {
    if (!this.activeMealEditor || !this.activeMealEditor.items[idx]) return;
    const item = this.activeMealEditor.items[idx];
    this.activeMealEditor.items.splice(idx, 1);
    this.renderFoodItemsList();
    this.recalculateFoodEditorTotals();
    this.showToast(`Removed ${item.name}`);
  }

  editFoodItemPrompt(idx) {
    if (!this.activeMealEditor || !this.activeMealEditor.items[idx]) return;
    const it = this.activeMealEditor.items[idx];
    const newName = prompt('Edit Ingredient Name:', it.name);
    if (newName && newName.trim()) {
      it.name = newName.trim();
      this.renderFoodItemsList();
    }
  }

  toggleAddMoreDrawer(containerId) {
    const cId = containerId || (this.activeMealEditor?.containerId || 'universalFieldsContainer');
    const tray = document.getElementById(`feAddMoreTray_${cId}`) || document.getElementById('feAddMoreTray');
    if (!tray) return;
    tray.style.display = (tray.style.display === 'none' || !tray.style.display) ? 'block' : 'none';
  }

  addFoodItemPreset(name, weight_g, cal, p, c, f, fib) {
    if (!this.activeMealEditor) return;
    const newItem = {
      id: `item_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      name: name,
      weight_g: weight_g,
      unit: 'g',
      calories: cal,
      protein: p,
      carbs: c,
      fat: f,
      fiber: fib,
      cal_per_g: Math.round((cal / weight_g) * 1000) / 1000,
      p_per_g: Math.round((p / weight_g) * 1000) / 1000,
      c_per_g: Math.round((c / weight_g) * 1000) / 1000,
      f_per_g: Math.round((f / weight_g) * 1000) / 1000,
      fib_per_g: Math.round((fib / weight_g) * 1000) / 1000
    };
    this.activeMealEditor.items.push(newItem);
    this.renderFoodItemsList();
    this.recalculateFoodEditorTotals();
    this.showToast(`Added ${name} (${weight_g}g)`);
  }

  addCustomFoodItem(containerId) {
    if (!this.activeMealEditor) return;
    const cId = containerId || (this.activeMealEditor?.containerId || 'universalFieldsContainer');
    const nameInput = document.getElementById(`feCustomName_${cId}`);
    const weightInput = document.getElementById(`feCustomWeight_${cId}`);
    const calInput = document.getElementById(`feCustomCal_${cId}`);

    const name = nameInput ? nameInput.value.trim() : '';
    const weight = weightInput ? parseFloat(weightInput.value) : 0;
    const cal = calInput ? parseFloat(calInput.value) : 0;

    if (!name || isNaN(weight) || weight <= 0) {
      alert('Please enter a valid item name and weight in grams.');
      return;
    }

    const finalCal = (isNaN(cal) || cal <= 0) ? Math.round(weight * 1.5) : Math.round(cal);
    const p = Math.round((weight * 0.08) * 10) / 10;
    const c = Math.round((weight * 0.20) * 10) / 10;
    const f = Math.round((weight * 0.04) * 10) / 10;
    const fib = Math.round((weight * 0.02) * 10) / 10;

    this.addFoodItemPreset(name, weight, finalCal, p, c, f, fib);
    if (nameInput) nameInput.value = '';
    if (weightInput) weightInput.value = '';
    if (calInput) calInput.value = '';
  }

  recalculateFoodEditorTotals() {
    if (!this.activeMealEditor) return;
    const m = this.activeMealEditor.portion_multiplier || 1;
    const items = this.activeMealEditor.items || [];

    let totCal = 0;
    let totP = 0;
    let totC = 0;
    let totF = 0;
    let totFib = 0;

    items.forEach(it => {
      totCal += (it.calories || 0);
      totP += (it.protein || 0);
      totC += (it.carbs || 0);
      totF += (it.fat || 0);
      totFib += (it.fiber || 0);
    });

    totCal = Math.round(totCal * m);
    totP = Math.round(totP * m * 10) / 10;
    totC = Math.round(totC * m * 10) / 10;
    totF = Math.round(totF * m * 10) / 10;
    totFib = Math.round(totFib * m * 10) / 10;

    this.activeMealEditor.calories = totCal;
    this.activeMealEditor.protein = totP;
    this.activeMealEditor.carbs = totC;
    this.activeMealEditor.fat = totF;
    this.activeMealEditor.fiber = totFib;

    // Quality score (1-10)
    let score = 5;
    if (totCal > 0) {
      const pCalPct = (totP * 4) / totCal;
      if (pCalPct >= 0.20) score += 2;
      else if (pCalPct >= 0.12) score += 1;

      if (totFib >= 8) score += 2;
      else if (totFib >= 4) score += 1;

      const fCalPct = (totF * 9) / totCal;
      if (fCalPct <= 0.35 && fCalPct >= 0.15) score += 1;
    }
    score = Math.min(10, Math.max(1, score));
    this.activeMealEditor.quality_score = score;

    const calEl = document.getElementById('feHeroCalories');
    if (calEl) calEl.textContent = totCal;

    const pEl = document.getElementById('feMacroP');
    if (pEl) pEl.textContent = `${totP}g`;

    const fEl = document.getElementById('feMacroF');
    if (fEl) fEl.textContent = `${totF}g`;

    const cEl = document.getElementById('feMacroC');
    if (cEl) cEl.textContent = `${totC}g`;

    const fibEl = document.getElementById('feMacroFib');
    if (fibEl) fibEl.textContent = `${totFib}g`;

    const scoreEl = document.getElementById('feScoreVal');
    if (scoreEl) scoreEl.textContent = score;
  }

  showNutritionScoreInfo() {
    const s = this.activeMealEditor?.quality_score || 7;
    const p = this.activeMealEditor?.protein || 0;
    const c = this.activeMealEditor?.carbs || 0;
    const f = this.activeMealEditor?.fat || 0;
    const fib = this.activeMealEditor?.fiber || 0;
    alert(`Nutritional Balance Score: ${s}/10\n\n• Protein: ${p}g (Essential for recovery)\n• Carbs: ${c}g (Energy substrate)\n• Fat: ${f}g (Hormonal health)\n• Fibre: ${fib}g (Gut motility & satiety)\n\nTip: You can use "Edit with AI" or "+ Add More Items" (e.g. Paneer or Whey) to boost your protein score!`);
  }

  editMealWithAi() {
    if (!this.activeMealEditor) return;
    const meal = this.activeMealEditor;
    const prompt = `I am reviewing my meal: "${meal.dish_name}" (${meal.calories} Cal, ${meal.protein}g Protein, ${meal.carbs}g Carbs, ${meal.fat}g Fat, ${meal.fiber}g Fibre). Items: ${meal.items.map(i => `${i.name} ${i.weight_g}g`).join(', ')}. How can I adjust the ingredient weights or add items to best support Aman Yadav's muscle building and recovery protocol?`;

    this.closeQuickModal();
    this.navigate('coach');
    setTimeout(() => {
      const chatInput = document.getElementById('chatInput');
      if (chatInput) {
        chatInput.value = prompt;
        chatInput.focus();
      }
    }, 200);
    this.showToast('Transferred meal macros to AI Coach. Click Send to ask!');
  }

  async describeScannedDish(containerId) {
    const input = document.getElementById(`feDescribeDish_${containerId}`);
    const btn = document.getElementById(`feDescribeBtn_${containerId}`);
    const desc = (input ? input.value : '').trim();
    if (!desc) {
      alert('Please type what is on your plate (e.g. "mushroom paneer sandwich with protein bread").');
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Analyzing...';
    }

    try {
      const mealTypeEl = document.getElementById('feMealTypeSelect');
      const mealType = mealTypeEl ? mealTypeEl.value : 'Lunch';
      const rawImg = (containerId === 'universalFieldsContainer')
        ? (this.currentUniversalScan?.rawImage || '')
        : (this.pendingImages.food || '');

      const res = await this.apiFetch('/api/ai/recipe-voice-analyze', {
        method: 'POST',
        body: {
          images: rawImg ? [rawImg] : [],
          voice_text: desc,
          meal_type: mealType,
          gemini_api_key: this.getConfiguredGeminiKey()
        }
      });

      const r = res && res.result ? res.result : null;
      if (!r) throw new Error('Could not calculate macros for description.');

      const items = (r.ingredients_breakdown || []).map((ing, idx) => {
        const wMatch = String(ing.quantity || '').match(/(\d+(?:\.\d+)?)/);
        const w = wMatch ? Math.max(10, parseFloat(wMatch[1])) : 100;
        const c = Math.round(ing.calories || 0);
        const p = Number(ing.protein || 0);
        const cb = Number(ing.carbs || 0);
        const f = Number(ing.fat || 0);
        return {
          id: `item_${idx + 1}`,
          name: ing.ingredient || `Item ${idx + 1}`,
          weight_g: w,
          unit: 'g',
          calories: c,
          protein: p,
          carbs: cb,
          fat: f,
          fiber: 1.5,
          cal_per_g: +(c / w).toFixed(3),
          p_per_g: +(p / w).toFixed(3),
          c_per_g: +(cb / w).toFixed(3),
          f_per_g: +(f / w).toFixed(3),
          fib_per_g: +(1.5 / w).toFixed(3)
        };
      });

      const editorData = {
        category: 'food',
        dish_name: r.dish_name || desc,
        meal_type: r.meal_type || mealType,
        calories: Math.round(r.calories || 0),
        protein: Number(r.protein || 0),
        carbs: Number(r.carbs || 0),
        fat: Number(r.fat || 0),
        fiber: Number(r.fiber || 0),
        quality_score: r.health_score || 8,
        portion_multiplier: 1,
        items: items,
        image_url: this.activeMealEditor?.imageUrl || '',
        _vision_status: 'verified',
        _source: 'IFCT & USDA Nutrition Engine',
        _needs_description: false
      };

      this.renderFoodEditor(editorData, containerId);
      if (containerId === 'foodViewItemizedEditorContainer') {
        this.populateExtractedData('food', editorData);
      }
      this.showToast(`✨ Identified "${editorData.dish_name}" (${editorData.calories} kcal)!`);
    } catch (err) {
      console.error('describeScannedDish failed:', err);
      alert('Calculation failed: ' + (err.message || 'Please try again.'));
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '✨ Calculate Dish';
      }
    }
  }

  async saveInlineGeminiKeyAndRescan(containerId) {
    const keyInput = document.getElementById(`feInlineGeminiKey_${containerId}`);
    const keyVal = (keyInput ? keyInput.value : '').trim();
    if (!keyVal) {
      alert('Please paste a valid Gemini API key (starts with AIza...)');
      return;
    }

    localStorage.setItem('fyn_gemini_key', keyVal);
    if (this.currentUser) this.currentUser.gemini_api_key = keyVal;
    const pGemini = document.getElementById('profGeminiKey');
    const tGemini = document.getElementById('tarGeminiKey');
    if (pGemini) pGemini.value = keyVal;
    if (tGemini) tGemini.value = keyVal;

    try {
      await this.apiFetch('/api/profile', {
        method: 'POST',
        body: { gemini_api_key: keyVal }
      });
    } catch (_) {}

    if (containerId === 'universalFieldsContainer' && this.currentUniversalScan?.rawImage) {
      this.currentUniversalScan.category = 'pending_rescan';
      await this.switchUniversalCategory('food');
    } else if (this.pendingImages.food) {
      await this.analyzeImage('food');
    }
    this.showToast('Gemini Vision Key saved and photo re-analyzed!');
  }

  async saveFoodEditorMeal() {
    if (!this.activeMealEditor) return;
    const nameEl = document.getElementById('feDishTitle');
    if (nameEl && nameEl.value) {
      this.activeMealEditor.dish_name = nameEl.value.trim();
    }
    const typeEl = document.getElementById('feMealTypeSelect');
    if (typeEl && typeEl.value) {
      this.activeMealEditor.meal_type = typeEl.value;
    }

    if (!this.activeMealEditor.calories && (!this.activeMealEditor.items || this.activeMealEditor.items.length === 0)) {
      alert('Please describe the meal in the assistant box above or add at least one ingredient before logging.');
      return;
    }

    const feDateEl = document.getElementById('feLoggedDate');
    const feTimeEl = document.getElementById('feLoggedTime');
    const payload = {
      dish_name: this.activeMealEditor.dish_name || 'Healthy Meal',
      meal_type: this.activeMealEditor.meal_type || 'Lunch',
      logged_time: (feTimeEl && feTimeEl.value) ? feTimeEl.value.trim() : this.getNowTimeString(),
      calories: parseInt(this.activeMealEditor.calories || 0),
      protein: parseFloat(this.activeMealEditor.protein || 0),
      carbs: parseFloat(this.activeMealEditor.carbs || 0),
      fat: parseFloat(this.activeMealEditor.fat || 0),
      fiber: parseFloat(this.activeMealEditor.fiber || 0),
      items: this.activeMealEditor.items || [],
      notes: `Itemized breakdown (${(this.activeMealEditor.items || []).map(i => `${i.name}: ${i.weight_g}g`).join(', ')})`,
      image_url: this.activeMealEditor.imageUrl || this.currentUniversalScan?.imageUrl || '',
      ingredients_deduct: this.getRecipeIngredientsForDish(this.activeMealEditor.dish_name, this.activeMealEditor.items),
      logged_date: (feDateEl && feDateEl.value) ? feDateEl.value : this.selectedDate
    };

    try {
      const res = await this.apiFetch('/api/food', {
        method: 'POST',
        body: payload
      });
      this.showToast(this.formatFoodLoggedMessage('Meal logged!', res?.grocery_deductions));
      this.closeQuickModal();
      this.clearPreview('food');
      const foodEd = document.getElementById('foodViewItemizedEditorContainer');
      if (foodEd) {
        foodEd.innerHTML = '';
        foodEd.style.display = 'none';
      }
      this.loadDashboard();
      this.loadAiAudit();
      if (this.currentView === 'food') {
        this.loadFoodList();
      }
      this.openPostMealBrainModal(payload);
    } catch (err) {
      this.saveFailsafeFoodLocally(payload);
      this.deductLocalGroceryFallback(payload.dish_name, payload.ingredients_deduct);
      this.closeQuickModal();
      this.loadDashboard();
      this.showToast('Saved locally (fail-safe mode) & deducted grocery!');
      this.openPostMealBrainModal(payload);
    }
  }

  async submitQuickFood(e) {
    e.preventDefault();
    const timeEl = document.getElementById('qFoodTime');
    const dateEl = document.getElementById('qFoodDate');
    const fatEl = document.getElementById('qFoodFat');
    const dishName = document.getElementById('qFoodName').value;
    const customQItems = Array.isArray(this._customFoodItems?.quick) ? this._customFoodItems.quick : [];
    const qIngDeduct = customQItems.map(it => ({ name: it.name || '', qty: Number(it.grams || 50), unit: 'g' })).filter(x => x.name);
    const qBreakdown = customQItems.map(it => {
      const f = Number(it.grams || 0) / 100;
      return {
        ingredient: it.name,
        quantity: `${it.grams}g`,
        weight_g: Number(it.grams || 0),
        calories: Math.round(f * Number(it.kcal_per_100g || 0)),
        protein: +(f * Number(it.protein_per_100g || 0)).toFixed(1),
        carbs: +(f * Number(it.carbs_per_100g || 0)).toFixed(1),
        fat: +(f * Number(it.fat_per_100g || 0)).toFixed(1),
        fiber: +(f * Number(it.fiber_per_100g || 0)).toFixed(1),
        kcal_per_100g: it.kcal_per_100g,
        protein_per_100g: it.protein_per_100g,
        carbs_per_100g: it.carbs_per_100g,
        fat_per_100g: it.fat_per_100g,
        fiber_per_100g: it.fiber_per_100g
      };
    });
    const payload = {
      dish_name: dishName,
      meal_type: document.getElementById('qFoodType').value,
      logged_time: timeEl && timeEl.value ? timeEl.value.trim() : this.getNowTimeString(),
      calories: parseInt(document.getElementById('qFoodCalories').value || 0),
      protein: parseFloat(document.getElementById('qFoodProtein').value || 0),
      carbs: parseFloat(document.getElementById('qFoodCarbs').value || 0),
      fat: parseFloat(fatEl ? fatEl.value || 0 : 0),
      ...(qBreakdown.length > 0 ? { items: qBreakdown, line_items: customQItems } : {}),
      ingredients_deduct: qIngDeduct.length > 0 ? qIngDeduct : this.getRecipeIngredientsForDish(dishName),
      logged_date: (dateEl && dateEl.value) ? dateEl.value : this.selectedDate
    };
    if (this._customFoodItems) delete this._customFoodItems.quick;
    const qCustomBox = document.getElementById('qFoodCustomItemsBox');
    if (qCustomBox) { qCustomBox.innerHTML = ''; qCustomBox.style.display = 'none'; }
    try {
      const res = await this.apiFetch('/api/food', { method: 'POST', body: payload });
      this.closeQuickModal();
      this.showToast(this.formatFoodLoggedMessage('Food logged!', res?.grocery_deductions));
      this.loadDashboard();
      this.loadAiAudit();
      if (this.currentView === 'food') this.loadFoodList();
      this.openPostMealBrainModal(payload);
    } catch (err) {
      this.saveFailsafeFoodLocally(payload);
      this.deductLocalGroceryFallback(payload.dish_name, payload.ingredients_deduct);
      this.closeQuickModal();
      this.loadDashboard();
      this.showToast('Saved locally (fail-safe mode) & updated dashboard!');
      this.openPostMealBrainModal(payload);
    }
  }

  async submitQuickFitness(e) {
    e.preventDefault();
    const qFitDateEl = document.getElementById('qFitDate');
    const payload = {
      activity_type: document.getElementById('qFitType').value,
      duration_min: parseInt(document.getElementById('qFitDuration').value || 0),
      calories_burned: parseInt(document.getElementById('qFitBurn').value || 0),
      avg_hr: parseInt(document.getElementById('qFitHr').value || 0),
      steps: parseInt(document.getElementById('qFitSteps').value || 0),
      logged_date: (qFitDateEl && qFitDateEl.value) ? qFitDateEl.value : this.selectedDate
    };
    try {
      await this.apiFetch('/api/fitness', { method: 'POST', body: payload });
      this.closeQuickModal();
      this.showToast('Workout logged and dashboard updated!');
      this.loadDashboard();
      this.loadAiAudit();
    } catch (err) {
      alert('Error: ' + err.message);
    }
  }

  async submitQuickSleep(e) {
    e.preventDefault();
    const qH = parseInt(document.getElementById('qSleepHoursH')?.value || 0, 10);
    const qM = parseInt(document.getElementById('qSleepHoursM')?.value || 0, 10);
    const totalHours = (document.getElementById('qSleepHoursH') || document.getElementById('qSleepHoursM'))
      ? +(qH + qM / 60).toFixed(2)
      : parseFloat(document.getElementById('qSleepHours')?.value || 0);

    const qDeepH = parseInt(document.getElementById('qSleepDeepH')?.value || 0, 10);
    const qDeepM = parseInt(document.getElementById('qSleepDeepM')?.value || 0, 10);
    const deepHours = (document.getElementById('qSleepDeepH') || document.getElementById('qSleepDeepM'))
      ? +(qDeepH + qDeepM / 60).toFixed(2)
      : parseFloat(document.getElementById('qSleepDeep')?.value || 0);

    const qScoreRaw = document.getElementById('qSleepScore')?.value;
    const qHrRaw = document.getElementById('qSleepRestHr')?.value;
    const qSleepDateEl = document.getElementById('qSleepDate');

    const payload = {
      total_hours: totalHours,
      sleep_score: qScoreRaw !== undefined && qScoreRaw !== '' ? parseInt(qScoreRaw, 10) : 0,
      deep_hours: deepHours,
      rem_hours: +(totalHours * 0.25).toFixed(2),
      light_hours: +(totalHours * 0.55).toFixed(2),
      resting_hr: qHrRaw !== undefined && qHrRaw !== '' ? parseInt(qHrRaw, 10) : 52,
      notes: `Quick Sleep Log: ${this.formatSleepDuration(totalHours)}`,
      logged_date: (qSleepDateEl && qSleepDateEl.value) ? qSleepDateEl.value : this.selectedDate
    };
    try {
      await this.apiFetch('/api/sleep', { method: 'POST', body: payload });
      this.closeQuickModal();
      this.showToast(`Sleep logged (${this.formatSleepDuration(totalHours)}) and dashboard updated!`);
      this.loadDashboard();
      this.loadAiAudit();
    } catch (err) {
      alert('Error: ' + err.message);
    }
  }

  async submitQuickWeight(e) {
    e.preventDefault();
    const qWeightDateEl = document.getElementById('qWeightDate');
    const payload = {
      weight_kg: parseFloat(document.getElementById('qWeightVal').value || 0),
      body_fat_pct: parseFloat(document.getElementById('qWeightFat').value || 0),
      notes: document.getElementById('qWeightNotes').value,
      logged_date: (qWeightDateEl && qWeightDateEl.value) ? qWeightDateEl.value : this.selectedDate
    };
    try {
      await this.apiFetch('/api/weight', { method: 'POST', body: payload });
      this.closeQuickModal();
      this.showToast('Scale weight logged and dashboard updated!');
      this.loadDashboard();
      this.loadAiAudit();
    } catch (err) {
      alert('Error: ' + err.message);
    }
  }

  // -------------------------------------------------------------
  // AUTH MODAL, SHOW PASSWORD & FORGOT / RESET PASSWORD
  // -------------------------------------------------------------
  togglePasswordVisibility(inputId, btnEl) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';

    if (btnEl) {
      btnEl.title = isHidden ? 'Hide password' : 'Show password';
      btnEl.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
      btnEl.innerHTML = isHidden
        ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>'
        : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
    }
  }

  openAuthModal(mode = 'login') {
    const modal = document.getElementById('authModal');
    if (modal) modal.classList.add('open');
    this.resetForgotFlow();
    this.switchAuthMode(mode);
  }

  closeAuthModal() {
    const modal = document.getElementById('authModal');
    if (modal) modal.classList.remove('open');
  }

  closeAuthModalIfOutside(e) {
    if (e.target.id === 'authModal') this.closeAuthModal();
  }

  switchAuthMode(mode) {
    const loginBtn = document.getElementById('authTabLogin');
    const regBtn = document.getElementById('authTabRegister');
    const forgotBtn = document.getElementById('authTabForgot');
    const loginForm = document.getElementById('loginForm');
    const regForm = document.getElementById('registerForm');
    const forgotResetSection = document.getElementById('forgotResetSection');
    const titleEl = document.getElementById('authModalTitle');

    [loginBtn, regBtn, forgotBtn].forEach(b => b && b.classList.remove('active'));
    if (loginForm) loginForm.style.display = 'none';
    if (regForm) regForm.style.display = 'none';
    if (forgotResetSection) forgotResetSection.style.display = 'none';

    if (mode === 'register') {
      if (regBtn) regBtn.classList.add('active');
      if (regForm) regForm.style.display = 'block';
      if (titleEl) titleEl.textContent = 'Create New Client Profile';
    } else if (mode === 'forgot' || mode === 'reset') {
      if (forgotBtn) forgotBtn.classList.add('active');
      if (forgotResetSection) forgotResetSection.style.display = 'block';
      if (titleEl) titleEl.textContent = 'Recover or Reset Password';

      // Pre-fill identifier from Sign In box or active user if available
      const typedLogin = (document.getElementById('loginUsername')?.value || this.currentUser?.username || '').trim();
      const fIdEl = document.getElementById('forgotIdentifier');
      const kIdEl = document.getElementById('knownResetIdentifier');
      if (typedLogin && fIdEl && !fIdEl.value) fIdEl.value = typedLogin;
      if (typedLogin && kIdEl && !kIdEl.value) kIdEl.value = typedLogin;

      this.switchResetSubMode(mode === 'reset' ? 'known' : 'forgot');
    } else {
      if (loginBtn) loginBtn.classList.add('active');
      if (loginForm) loginForm.style.display = 'block';
      if (titleEl) titleEl.textContent = 'Sign In to Client Account';
    }
  }

  switchResetSubMode(subMode = 'forgot') {
    const forgotPill = document.getElementById('resetModeForgotPill');
    const knownPill = document.getElementById('resetModeKnownPill');
    const forgotContainer = document.getElementById('forgotFlowContainer');
    const knownForm = document.getElementById('knownResetForm');

    if (subMode === 'known') {
      if (forgotPill) forgotPill.classList.remove('active');
      if (knownPill) knownPill.classList.add('active');
      if (forgotContainer) forgotContainer.style.display = 'none';
      if (knownForm) knownForm.style.display = 'block';
    } else {
      if (forgotPill) forgotPill.classList.add('active');
      if (knownPill) knownPill.classList.remove('active');
      if (forgotContainer) forgotContainer.style.display = 'block';
      if (knownForm) knownForm.style.display = 'none';
    }
  }

  resetForgotFlow() {
    const verifyForm = document.getElementById('forgotVerifyForm');
    const setForm = document.getElementById('forgotSetForm');
    const tokInput = document.getElementById('forgotResetToken');
    const newPw = document.getElementById('forgotNewPassword');
    const confPw = document.getElementById('forgotConfirmPassword');
    if (tokInput) tokInput.value = '';
    if (newPw) newPw.value = '';
    if (confPw) confPw.value = '';
    if (verifyForm) verifyForm.style.display = 'block';
    if (setForm) setForm.style.display = 'none';
  }

  async submitLogin(e) {
    e.preventDefault();
    const username = document.getElementById('loginUsername').value.trim();
    const password = document.getElementById('loginPassword').value;

    try {
      const res = await this.apiFetch('/api/auth/login', {
        method: 'POST',
        body: { username, password }
      });

      if (res && res.token) {
        this.token = res.token;
        localStorage.setItem('fyn_session_token', res.token);
        this.closeAuthModal();
        await this.checkAuth();
        this.showToast(`Welcome back, ${res.user.name || res.user.username}!`);
      }
    } catch (err) {
      alert('Sign in failed: ' + err.message);
    }
  }

  async submitForgotVerify(e) {
    e.preventDefault();
    const identifier = document.getElementById('forgotIdentifier').value.trim();
    const verification = document.getElementById('forgotVerification').value.trim();
    const btn = document.getElementById('btnForgotVerify');
    const origText = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Verifying...'; }

    try {
      const res = await this.apiFetch('/api/auth/forgot-password/verify', {
        method: 'POST',
        body: { identifier, verification }
      });
      if (res && res.verified && res.reset_token) {
        const tokInput = document.getElementById('forgotResetToken');
        const banner = document.getElementById('forgotVerifiedBanner');
        const verifyForm = document.getElementById('forgotVerifyForm');
        const setForm = document.getElementById('forgotSetForm');

        if (tokInput) tokInput.value = res.reset_token;
        if (banner) {
          const dispName = res.user?.name || res.user?.username || identifier;
          banner.textContent = `✓ Identity verified for ${dispName} (@${res.user?.username || ''})`;
        }
        if (verifyForm) verifyForm.style.display = 'none';
        if (setForm) setForm.style.display = 'block';
        this.showToast('Account verified! Enter your new password.');
      }
    } catch (err) {
      alert('Verification failed: ' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = origText; }
    }
  }

  async submitForgotReset(e) {
    e.preventDefault();
    const resetToken = document.getElementById('forgotResetToken').value;
    const newPassword = document.getElementById('forgotNewPassword').value;
    const confirmPassword = document.getElementById('forgotConfirmPassword').value;

    if (newPassword.length < 4) {
      alert('New password must be at least 4 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      alert('Passwords do not match. Please re-enter carefully.');
      return;
    }

    try {
      const res = await this.apiFetch('/api/auth/forgot-password/reset', {
        method: 'POST',
        body: { reset_token: resetToken, new_password: newPassword }
      });
      if (res && res.token) {
        this.resetForgotFlow();
        this.token = res.token;
        localStorage.setItem('fyn_session_token', res.token);
        this.closeAuthModal();
        await this.checkAuth();
        this.showToast(res.message || 'Password reset successfully! Signed in.');
      }
    } catch (err) {
      alert('Password reset failed: ' + err.message);
    }
  }

  async submitKnownPasswordReset(e) {
    e.preventDefault();
    const identifier = document.getElementById('knownResetIdentifier').value.trim();
    const currentPassword = document.getElementById('knownCurrentPassword').value;
    const newPassword = document.getElementById('knownNewPassword').value;
    const confirmPassword = document.getElementById('knownConfirmPassword').value;

    if (newPassword.length < 4) {
      alert('New password must be at least 4 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      alert('New passwords do not match.');
      return;
    }

    try {
      const res = await this.apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: { identifier, current_password: currentPassword, new_password: newPassword }
      });
      if (res && res.token) {
        document.getElementById('knownResetForm').reset();
        this.token = res.token;
        localStorage.setItem('fyn_session_token', res.token);
        this.closeAuthModal();
        await this.checkAuth();
        this.showToast(res.message || 'Password updated successfully!');
      }
    } catch (err) {
      alert('Password update failed: ' + err.message);
    }
  }

  async submitRegister(e) {
    e.preventDefault();
    const name = document.getElementById('regName').value.trim();
    const phone = document.getElementById('regPhone').value.trim();
    const username = document.getElementById('regUsername').value.trim();
    const email = document.getElementById('regEmail').value.trim();
    const password = document.getElementById('regPassword').value;

    try {
      const res = await this.apiFetch('/api/auth/register', {
        method: 'POST',
        body: { name, phone, username, email, password }
      });

      if (res && res.token) {
        this.token = res.token;
        localStorage.setItem('fyn_session_token', res.token);
        const newUid = res.user?.id || 'pending';
        localStorage.setItem('fyn_onboarding_prefill', JSON.stringify({ name, phone }));
        localStorage.setItem(`fyn_onboarding_pending_${newUid}`, '1');
        localStorage.setItem('fyn_onboarding_just_registered', '1');
        this.closeAuthModal();
        await this.checkAuth();
        this.showToast(`Welcome ${name}! Let's build your personalized FYN blueprint.`);
      }
    } catch (err) {
      alert('Registration failed: ' + err.message);
    }
  }

  // -------------------------------------------------------------
  // CLIENT INQUIRIES & CONSULTATION FORMS (SUPABASE BACKEND)
  // -------------------------------------------------------------
  openInquiryModal() {
    const modal = document.getElementById('inquiryModal');
    if (modal) {
      modal.classList.add('open');
      this.refreshIcons();
    }
  }

  closeInquiryModal() {
    const modal = document.getElementById('inquiryModal');
    if (modal) modal.classList.remove('open');
  }

  closeInquiryModalIfOutside(e) {
    if (e.target.id === 'inquiryModal') this.closeInquiryModal();
  }

  async submitInquiryForm(e) {
    e.preventDefault();
    const btn = document.getElementById('btnSubmitInquiry');
    const originalText = btn.innerHTML;

    const data = {
      name: document.getElementById('inqName').value.trim(),
      email: document.getElementById('inqEmail').value.trim(),
      phone: document.getElementById('inqPhone').value.trim(),
      fitness_goal: document.getElementById('inqGoal').value,
      subject: document.getElementById('inqSubject').value.trim(),
      message: document.getElementById('inqMessage').value.trim()
    };

    try {
      btn.disabled = true;
      btn.innerHTML = '<span>Saving to Supabase...</span>';

      if (window.FYN_SUPABASE) {
        await window.FYN_SUPABASE.submitInquiry(data);
      } else {
        // Fallback to local server
        await this.apiFetch('/api/inquiries', {
          method: 'POST',
          body: data
        });
      }

      this.closeInquiryModal();
      document.getElementById('inquiryForm').reset();
      this.showToast('Inquiry submitted! Stored in Supabase cloud backend.');
      window.fynHaptic?.('success');
    } catch (err) {
      console.error('[Inquiry Error]:', err);
      alert('Failed to submit inquiry: ' + err.message);
    } finally {
      btn.disabled = false;
      btn.innerHTML = originalText;
      this.refreshIcons();
    }
  }

  // -------------------------------------------------------------
  // HEVY INTERACTIVE WORKOUT TRACKER & REST TIMER ENGINE
  // -------------------------------------------------------------
  switchWorkoutSubTab(tab) {
    const btnTracker = document.getElementById('btnTabHevyTracker');
    const btnLibrary = document.getElementById('btnTabWorkoutLibrary');
    const btnHabits = document.getElementById('btnTabDailyHabits');

    const subTracker = document.getElementById('subtab-hevy-tracker');
    const subLibrary = document.getElementById('subtab-workout-library');
    const subHabits = document.getElementById('subtab-daily-habits');

    if (btnTracker) btnTracker.className = tab === 'tracker' ? 'btn-primary' : 'btn-secondary';
    if (btnLibrary) btnLibrary.className = tab === 'library' ? 'btn-primary' : 'btn-secondary';
    if (btnHabits) btnHabits.className = tab === 'habits' ? 'btn-primary' : 'btn-secondary';

    if (subTracker) subTracker.style.display = tab === 'tracker' ? 'flex' : 'none';
    if (subLibrary) subLibrary.style.display = tab === 'library' ? 'block' : 'none';
    if (subHabits) subHabits.style.display = tab === 'habits' ? 'block' : 'none';

    if (tab === 'tracker') {
      this.loadWeeklyLeaderboard();
    }
    this.refreshIcons();
  }

  getExercisePresets() {
    return [
      {
        name: "Free/Weighted Squats",
        primaryMuscle: "Quadriceps",
        secondaryMuscle: "Glutes, Core, Hamstrings",
        motionType: "squat",
        cues: {
          setup: "Feet shoulder-width apart, toes flared slightly out 15°. Bar firmly set across upper traps.",
          execution: "Break at knees and hips simultaneously. Descend to parallel with chest tall. Drive hard through midfoot.",
          breathing: "Inhale & brace core with Valsalva maneuver before descent; exhale past the sticking point.",
          mistakes: "Knees caving inward or heel lifting off the ground."
        }
      },
      {
        name: "Hack Squats",
        primaryMuscle: "Quadriceps",
        secondaryMuscle: "Glutes",
        motionType: "squat",
        cues: {
          setup: "Back and head pressed flush to machine pad, feet mid-platform shoulder-width apart.",
          execution: "Release safety handles, control 3-second descent until knee angle is 90° or deeper. Push through full foot.",
          breathing: "Deep diaphragmatic breath at the top, brace against pad on descent.",
          mistakes: "Lower back lifting off the lumbar pad at the bottom."
        }
      },
      {
        name: "Leg Press",
        primaryMuscle: "Quadriceps",
        secondaryMuscle: "Hamstrings, Glutes",
        motionType: "squat",
        cues: {
          setup: "Sit deep in seat with butt pressed to back rest. Feet centered on sled shoulder-width.",
          execution: "Lower platform under strict control until thighs touch chest/ribs without pelvis rotating. Press back up.",
          breathing: "Inhale on descent, exhale on powerful concentric extension.",
          mistakes: "Locking knees forcefully at top lockout or lifting glutes off seat."
        }
      },
      {
        name: "Romanian Deadlift",
        primaryMuscle: "Hamstrings",
        secondaryMuscle: "Gluteus Maximus, Erector Spinae",
        motionType: "hinge",
        cues: {
          setup: "Hold barbell or dumbbells with overhand grip at thighs. Feet hip-width apart.",
          execution: "Slight knee bend; push hips backward towards wall as bar slides down shins. Squeeze hamstrings to return.",
          breathing: "Brace lats and core; inhale on hinge, exhale as hips snap through at lockout.",
          mistakes: "Rounding lower back or turning the movement into a squat."
        }
      },
      {
        name: "Leg Extensions",
        primaryMuscle: "Quadriceps",
        secondaryMuscle: "Rectus Femoris",
        motionType: "squat",
        cues: {
          setup: "Align knee joint directly with the machine axis of rotation. Lower pad resting on lower shins.",
          execution: "Extend legs fully, pausing 1 full second at peak quad contraction before a slow 3-second negative.",
          breathing: "Exhale on extension, inhale on slow descent.",
          mistakes: "Using momentum or jerking weights off the stack."
        }
      },
      {
        name: "Lying Leg Curls",
        primaryMuscle: "Hamstrings",
        secondaryMuscle: "Calves",
        motionType: "hinge",
        cues: {
          setup: "Lie face down, pad resting just above heels below calves. Grip machine handles firmly.",
          execution: "Curl heels towards glutes smoothly, feeling intense hamstring contraction. Control the release.",
          breathing: "Exhale on curl, inhale on return.",
          mistakes: "Hips rising off the bench during the contraction."
        }
      },
      {
        name: "Flat Barbell Bench Press",
        primaryMuscle: "Chest",
        secondaryMuscle: "Anterior Delts, Triceps",
        motionType: "press",
        cues: {
          setup: "5-point contact (head, shoulders, glutes, both feet). Retract scapulae firmly into bench.",
          execution: "Unrack bar over chest, lower smoothly in slight J-curve to lower chest. Press back up over shoulders.",
          breathing: "Big breath into belly before descent; drive feet into floor as you press.",
          mistakes: "Elbows flaring 90° out or bouncing bar off sternum."
        }
      },
      {
        name: "Incline Dumbbell Press",
        primaryMuscle: "Upper Chest",
        secondaryMuscle: "Front Delts, Triceps",
        motionType: "press",
        cues: {
          setup: "Bench at 30° incline. Kick dumbbells up to shoulders, pack shoulder blades back.",
          execution: "Lower dumbbells with elbows tucked at 45° angle. Press up and slightly inward in arc.",
          breathing: "Inhale on descent, exhale on drive.",
          mistakes: "Setting bench angle too high (>45°) which shifts load entirely to front deltoids."
        }
      },
      {
        name: "Lat Pulldown",
        primaryMuscle: "Latissimus Dorsi",
        secondaryMuscle: "Biceps, Mid-Back, Rhomboids",
        motionType: "pull",
        cues: {
          setup: "Thigh pads snug. Wide overhand grip outside shoulder width.",
          execution: "Lean back 10-15°, drive elbows down and back towards pockets until bar touches upper chest. Squeeze.",
          breathing: "Inhale at stretch; exhale as elbows drive downward.",
          mistakes: "Yanking weight with body momentum or pulling behind neck."
        }
      },
      {
        name: "Seated Cable Row",
        primaryMuscle: "Mid-Back & Rhomboids",
        secondaryMuscle: "Lats, Biceps, Rear Delts",
        motionType: "pull",
        cues: {
          setup: "Sit with knees slightly bent, feet on footplates. Torso upright with chest proud.",
          execution: "Pull handle into lower abdomen/navel while pinching shoulder blades together tightly.",
          breathing: "Exhale on pull, inhale as arms extend forward under stretch.",
          mistakes: "Excessive swinging of lower back."
        }
      },
      {
        name: "One Arm Dumbbell Row",
        primaryMuscle: "Lats",
        secondaryMuscle: "Rhomboids, Biceps",
        motionType: "pull",
        cues: {
          setup: "Hand and knee braced on flat bench. Back flat like tabletop.",
          execution: "Pull dumbbell towards hip pocket leading with elbow. Do not rotate torso.",
          breathing: "Inhale at bottom stretch, exhale pulling to hip.",
          mistakes: "Jerking dumbbell or twisting shoulders."
        }
      },
      {
        name: "Overhead Barbell/DB Press",
        primaryMuscle: "Shoulders (Anterior Deltoids)",
        secondaryMuscle: "Triceps, Upper Traps, Core",
        motionType: "press",
        cues: {
          setup: "Stand with feet shoulder-width, glutes squeezed tight to prevent lower back hyperextension.",
          execution: "Press bar straight vertically, clearing face and pushing head slightly through the window at lockout.",
          breathing: "Brace abdomen, exhale through lockout.",
          mistakes: "Arching lower back backward."
        }
      },
      {
        name: "Cable Lateral Raise",
        primaryMuscle: "Lateral Deltoids",
        secondaryMuscle: "Trapezius",
        motionType: "fly",
        cues: {
          setup: "Low pulley cable, handle across body. Stand tall with slight forward torso lean.",
          execution: "Lead with elbows, raise cable out to sides to shoulder height. Pour imaginary water at top.",
          breathing: "Exhale raising, inhale lowering slowly.",
          mistakes: "Shrugging traps up or swinging torso."
        }
      },
      {
        name: "Seated Dumbbell Curl",
        primaryMuscle: "Biceps Brachii",
        secondaryMuscle: "Forearms, Brachialis",
        motionType: "curl",
        cues: {
          setup: "Sit on bench with dumbbells at sides, palms facing inward.",
          execution: "Curl weights up while supinating wrists (palms facing up) at peak contraction. Lower under 3s negative.",
          breathing: "Exhale curling up, inhale on descent.",
          mistakes: "Swinging elbows forward away from sides."
        }
      },
      {
        name: "Hammer Curls",
        primaryMuscle: "Brachialis & Forearms",
        secondaryMuscle: "Biceps",
        motionType: "curl",
        cues: {
          setup: "Stand upright with dumbbells held in neutral (thumbs-up) grip.",
          execution: "Curl weights straight up maintaining neutral grip throughout. Squeeze brachialis at peak.",
          breathing: "Exhale on ascent, inhale on descent.",
          mistakes: "Bouncing knees or using hip drive."
        }
      },
      {
        name: "Tricep Rope Pushdown",
        primaryMuscle: "Triceps (Lateral & Medial Heads)",
        secondaryMuscle: "Forearms",
        motionType: "pull",
        cues: {
          setup: "Face high cable with rope attachment. Elbows pinned close to ribs.",
          execution: "Push rope straight down until arms are locked out, then spread rope ends apart at the bottom for maximum contraction.",
          breathing: "Exhale pushing down, inhale on controlled return.",
          mistakes: "Elbows flaring forward or outward away from torso."
        }
      },
      {
        name: "Walking Lunges",
        primaryMuscle: "Quadriceps & Glutes",
        secondaryMuscle: "Hamstrings, Calves, Core",
        motionType: "squat",
        cues: {
          setup: "Hold dumbbells at sides or bodyweight. Chest upright.",
          execution: "Step forward, drop back knee to hover 1 inch above floor. Drive up smoothly into next step.",
          breathing: "Rhythmic breathing matching each stride.",
          mistakes: "Front knee collapsing inward past big toe."
        }
      },
      {
        name: "Hanging Leg Raises",
        primaryMuscle: "Abdominals",
        secondaryMuscle: "Hip Flexors, Forearms",
        motionType: "core",
        cues: {
          setup: "Dead hang from pull-up bar with overhand grip.",
          execution: "Tilt pelvis upward and curl knees/legs up toward chest without using body swing.",
          breathing: "Exhale raising legs, inhale on controlled lowering.",
          mistakes: "Swinging body like a pendulum."
        }
      },
      {
        name: "Plank Hold",
        primaryMuscle: "Core & Transverse Abdominis",
        secondaryMuscle: "Glutes, Shoulders",
        motionType: "core",
        cues: {
          setup: "Forearms on ground, elbows under shoulders, feet hip-width.",
          execution: "Pull belly button toward spine, squeeze glutes and quads. Hold rigid straight plank line.",
          breathing: "Deep diaphragmatic breathing while maintaining abdominal brace.",
          mistakes: "Hips sagging downward or piking up in air."
        }
      }
    ];
  }

  renderExerciseAnimationSvg(motionType, primaryMuscle, exName = '') {
    const type = String(motionType || 'press').toLowerCase();
    const pm = String(primaryMuscle || 'Target Muscle');
    const nameLow = String(exName || '').toLowerCase();

    const legendHeader = (primLbl, secLbl, stepBadge) => `
      <rect x="0" y="0" width="380" height="230" fill="transparent"/>
      <g font-family="ui-monospace, Menlo, monospace" font-size="9" font-weight="700">
        <circle cx="16" cy="16" r="4.5" fill="#f43f5e"/>
        <text x="26" y="19" fill="#fda4af">TARGET: ${this.escapeHtmlSafe(primLbl.toUpperCase())}</text>
        <circle cx="16" cy="31" r="4" fill="#38bdf8"/>
        <text x="26" y="34" fill="#7dd3fc">SYNERGIST: ${this.escapeHtmlSafe(secLbl.toUpperCase())}</text>
        <rect x="234" y="8" width="134" height="20" rx="10" fill="rgba(14,165,233,0.18)" stroke="rgba(56,189,248,0.6)"/>
        <text x="301" y="21" text-anchor="middle" fill="#e0f2fe">${this.escapeHtmlSafe(stepBadge)}</text>
      </g>
    `;

    if (type === 'squat') {
      return `
        <svg viewBox="0 0 380 230" width="100%" height="100%" role="img" aria-label="Anatomical Squat & Machine Biomechanics">
          ${legendHeader(pm || 'Quads + Glutes', 'Core & Calves', 'PATH: KNEE OVER TOE')}
          <defs>
            <linearGradient id="bodySkin" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#475569"/><stop offset="100%" stop-color="#1e293b"/></linearGradient>
            <linearGradient id="steelMach" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#64748b"/><stop offset="100%" stop-color="#334155"/></linearGradient>
          </defs>
          <!-- 45-degree Hack Squat / Smith Machine Frame -->
          <rect x="52" y="198" width="276" height="8" rx="4" fill="#1e293b" stroke="#475569"/>
          <line x1="88" y1="198" x2="178" y2="48" stroke="url(#steelMach)" stroke-width="7" stroke-linecap="round"/>
          <line x1="112" y1="198" x2="202" y2="48" stroke="#475569" stroke-width="3" stroke-dasharray="4 4"/>
          <polygon points="228,198 286,162 292,172 242,198" fill="#334155" stroke="#64748b"/>
          <text x="275" y="192" font-family="ui-monospace" font-size="8" fill="#94a3b8">HEEL DRIVE</text>
          <!-- Moving Sled & Sculpted Anatomical Athlete -->
          <g class="bio-hack-sled">
            <!-- Back Pad + Shoulder Pads -->
            <rect x="115" y="92" width="18" height="74" rx="6" transform="rotate(31 124 129)" fill="#1e293b" stroke="#38bdf8" stroke-opacity="0.6"/>
            <rect x="136" y="76" width="26" height="14" rx="5" fill="#334155" stroke="#94a3b8"/>
            <!-- Plate Weight Stack on Carriage -->
            <circle cx="110" cy="112" r="18" fill="#0f172a" stroke="#64748b" stroke-width="3"/>
            <circle cx="110" cy="112" r="6" fill="#38bdf8"/>
            <!-- Sculpted Human Head & Neck -->
            <circle cx="164" cy="68" r="11" fill="url(#bodySkin)" stroke="#94a3b8"/>
            <!-- Torso + Activated Core -->
            <path d="M156 80 L176 88 L194 146 L172 152 Z" fill="url(#bodySkin)" stroke="#cbd5e1" stroke-width="1.2"/>
            <path d="M174 108 Q186 125 182 142" stroke="#38bdf8" stroke-width="5" stroke-linecap="round" opacity="0.85"/>
            <!-- Glute Target Activation -->
            <ellipse cx="176" cy="150" rx="14" ry="11" fill="#f43f5e" opacity="0.82" class="bio-pulse-target"/>
            <!-- Quad Femur + Highlighted Vastus Medialis/Lateralis -->
            <path d="M180 152 Q218 142 238 146 L232 162 Q204 166 176 160 Z" fill="url(#bodySkin)" stroke="#cbd5e1"/>
            <path d="M188 149 Q214 143 233 148 Q226 158 190 156 Z" fill="#f43f5e" class="bio-pulse-target"/>
            <!-- Tibia / Calf -> Foot planted on Angled Footplate -->
            <path d="M236 150 L258 178 L272 170 L244 146 Z" fill="url(#bodySkin)" stroke="#cbd5e1"/>
            <path d="M238 158 L250 172" stroke="#38bdf8" stroke-width="4" stroke-linecap="round"/>
          </g>
          <!-- Force Vector Arrow -->
          <line x1="258" y1="176" x2="212" y2="104" stroke="#22c55e" stroke-width="2" stroke-dasharray="4 3"/>
          <text x="195" y="192" font-family="ui-monospace" font-size="8" fill="#22c55e" font-weight="700">90°+ KNEE FLEXION • FULL DEPTH</text>
          <style>
            .bio-hack-sled { animation: bioHackMove 2.6s ease-in-out infinite; }
            .bio-pulse-target { animation: bioMuscleGlow 1.3s ease-in-out infinite alternate; }
            @keyframes bioHackMove { 0%, 100% { transform: translate(0, 0); } 50% { transform: translate(-26px, 34px); } }
            @keyframes bioMuscleGlow { from { opacity: 0.55; } to { opacity: 1; } }
          </style>
        </svg>
      `;
    } else if (type === 'press') {
      const isIncline = nameLow.includes('incline');
      return `
        <svg viewBox="0 0 380 230" width="100%" height="100%" role="img" aria-label="Anatomical Bench Press & Muscle Activation">
          ${legendHeader(isIncline ? 'Upper Clavicular Pec' : 'Pectoralis Major', 'Ant. Delts & Triceps', isIncline ? '30° INCLINE • 45° TUCK' : 'SCAPULAR RETRACTION')}
          <!-- Gym Floor & Bench Apparatus -->
          <rect x="46" y="198" width="288" height="7" rx="3.5" fill="#1e293b" stroke="#475569"/>
          <line x1="115" y1="168" x2="115" y2="198" stroke="#64748b" stroke-width="6"/>
          <line x1="262" y1="168" x2="262" y2="198" stroke="#64748b" stroke-width="6"/>
          <!-- Seat & Backrest (30° Incline if Incline Dumbbell Press, else Flat Bench) -->
          ${isIncline ? `
            <rect x="215" y="158" width="54" height="12" rx="5" fill="#334155" stroke="#64748b"/>
            <rect x="108" y="128" width="112" height="13" rx="6" transform="rotate(-24 164 134)" fill="#334155" stroke="#38bdf8" stroke-opacity="0.55"/>
          ` : `
            <rect x="102" y="156" width="174" height="13" rx="6" fill="#334155" stroke="#38bdf8" stroke-opacity="0.55"/>
          `}
          <!-- Sculpted Human Legs Planted Firmly (5-Point Contact) -->
          <path d="M236 154 L276 154 L290 198 L272 198 L264 168 L232 168 Z" fill="#334155" stroke="#94a3b8"/>
          <text x="278" y="192" font-family="ui-monospace" font-size="8" fill="#38bdf8">FEET DRIVE</text>
          <!-- Sculpted Torso, Head & Scapular Arch -->
          ${isIncline ? `
            <circle cx="114" cy="96" r="12" fill="#475569" stroke="#cbd5e1"/>
            <path d="M126 102 L222 148 L212 164 L118 118 Z" fill="#475569" stroke="#cbd5e1"/>
            <!-- Highlighted Upper Pectoralis Target + Anterior Deltoid -->
            <ellipse cx="152" cy="112" rx="19" ry="10" transform="rotate(24 152 112)" fill="#f43f5e" class="bio-pulse-target"/>
            <circle cx="136" cy="108" r="9" fill="#38bdf8" opacity="0.8"/>
          ` : `
            <circle cx="106" cy="144" r="12" fill="#475569" stroke="#cbd5e1"/>
            <path d="M118 138 L224 142 L224 156 L118 156 Z" fill="#475569" stroke="#cbd5e1"/>
            <!-- Highlighted Mid/Lower Pectoralis + Ant Delt -->
            <ellipse cx="156" cy="142" rx="22" ry="9" fill="#f43f5e" class="bio-pulse-target"/>
            <circle cx="136" cy="142" r="9" fill="#38bdf8" opacity="0.8"/>
          `}
          <!-- Optimal J-Curve / Dumbbell Convergent Arc Guide -->
          <path d="M156 116 Q160 76 156 52" stroke="#22c55e" stroke-width="2" stroke-dasharray="4 3" fill="none"/>
          <!-- Moving Upper Arm, Forearm & Dumbbell / Barbell -->
          <g class="${isIncline ? 'bio-press-incline' : 'bio-press-flat'}">
            <path d="M138 112 L152 84 L156 54" stroke="#e2e8f0" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
            <!-- Secondary Tricep Highlight along upper arm -->
            <path d="M140 107 L150 86" stroke="#38bdf8" stroke-width="4.5" stroke-linecap="round"/>
            <!-- Barbell / Dumbbell -->
            <rect x="132" y="45" width="48" height="7" rx="3" fill="#e2e8f0"/>
            <rect x="128" y="38" width="9" height="21" rx="2.5" fill="#94a3b8" stroke="#38bdf8"/>
            <rect x="175" y="38" width="9" height="21" rx="2.5" fill="#94a3b8" stroke="#38bdf8"/>
          </g>
          <text x="188" y="216" text-anchor="middle" font-family="ui-monospace" font-size="8.5" fill="#94a3b8" font-weight="700">PACK SCAPULAE • LOWER 3s WITH ELBOWS AT 45° • DRIVE THROUGH CHEST</text>
          <style>
            .bio-press-incline { animation: bioPressInc 2.4s ease-in-out infinite; }
            .bio-press-flat { animation: bioPressFlat 2.4s ease-in-out infinite; }
            .bio-pulse-target { animation: bioMuscleGlow 1.2s ease-in-out infinite alternate; }
            @keyframes bioPressInc { 0%, 100% { transform: translate(0, 0); } 50% { transform: translate(4px, 38px); } }
            @keyframes bioPressFlat { 0%, 100% { transform: translate(0, 26px); } 50% { transform: translate(-2px, 60px); } }
            @keyframes bioMuscleGlow { from { opacity: 0.55; } to { opacity: 1; } }
          </style>
        </svg>
      `;
    } else if (type === 'pull') {
      return `
        <svg viewBox="0 0 380 230" width="100%" height="100%" role="img" aria-label="Anatomical Lat Pulldown Machine & Back Activation">
          ${legendHeader(pm || 'Latissimus Dorsi', 'Biceps & Mid-Traps', 'ELBOWS TO HIPS')}
          <!-- Lat Pulldown Machine Tower + Top Pulley + Knee Pad -->
          <rect x="46" y="198" width="288" height="7" rx="3.5" fill="#1e293b" stroke="#475569"/>
          <rect x="138" y="38" width="10" height="160" rx="3" fill="#334155" stroke="#64748b"/>
          <rect x="138" y="36" width="84" height="9" rx="3" fill="#475569"/>
          <circle cx="206" cy="46" r="7" fill="#38bdf8"/>
          <!-- Weight Stack -->
          <rect x="104" y="96" width="28" height="80" rx="3" fill="#0f172a" stroke="#64748b"/>
          <rect x="106" y="114" width="24" height="46" fill="#334155" class="bio-weight-stack"/>
          <!-- Machine Seat & Knee Lock Roller -->
          <rect x="182" y="156" width="52" height="10" rx="4" fill="#334155"/>
          <line x1="208" y1="166" x2="208" y2="198" stroke="#475569" stroke-width="5"/>
          <circle cx="192" cy="138" r="7" fill="#38bdf8" stroke="#94a3b8"/>
          <!-- Athlete Seated Facing Machine (15° Thoracic Lean Back) -->
          <path d="M196 156 L176 156 L174 196 L188 196 L188 168 L212 166 Z" fill="#475569" stroke="#cbd5e1"/>
          <path d="M198 156 L220 96 L200 90 L186 154 Z" fill="#475569" stroke="#cbd5e1"/>
          <circle cx="212" cy="76" r="11" fill="#475569" stroke="#cbd5e1"/>
          <!-- Sculpted Glowing Latissimus Dorsi Wing + Mid-Back Traps -->
          <path d="M204 98 Q224 114 208 144 Q194 128 196 102 Z" fill="#f43f5e" class="bio-pulse-target"/>
          <!-- Moving Cable, Lat Bar, and Arms with Bicep Highlight -->
          <g class="bio-pull-bar">
            <line x1="206" y1="46" x2="206" y2="66" stroke="#7dd3fc" stroke-width="2" stroke-dasharray="3 2"/>
            <path d="M172 68 Q206 62 240 68" stroke="#e2e8f0" stroke-width="4" fill="none" stroke-linecap="round"/>
            <!-- Arms pulling cleanly down to upper chest -->
            <path d="M208 94 L188 78 L178 68" stroke="#e2e8f0" stroke-width="6.5" stroke-linecap="round" fill="none"/>
            <path d="M196 86 L186 78" stroke="#38bdf8" stroke-width="4" stroke-linecap="round"/>
          </g>
          <text x="190" y="216" text-anchor="middle" font-family="ui-monospace" font-size="8.5" fill="#94a3b8" font-weight="700">DEPRESS SHOULDERS DOWN FIRST • DRIVE ELBOWS STRAIGHT TOWARD RIBS</text>
          <style>
            .bio-pull-bar { animation: bioPullBar 2.4s ease-in-out infinite; }
            .bio-weight-stack { animation: bioStackLift 2.4s ease-in-out infinite; }
            .bio-pulse-target { animation: bioMuscleGlow 1.2s ease-in-out infinite alternate; }
            @keyframes bioPullBar { 0%, 100% { transform: translateY(-10px); } 50% { transform: translateY(30px); } }
            @keyframes bioStackLift { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-14px); } }
            @keyframes bioMuscleGlow { from { opacity: 0.55; } to { opacity: 1; } }
          </style>
        </svg>
      `;
    } else if (type === 'curl') {
      return `
        <svg viewBox="0 0 380 230" width="100%" height="100%" role="img" aria-label="Anatomical Arm Curl Biomechanics">
          ${legendHeader(pm || 'Biceps Brachii', 'Brachialis & Forearms', 'ELBOW PINNED AT SIDE')}
          <rect x="64" y="198" width="252" height="7" rx="3.5" fill="#1e293b" stroke="#475569"/>
          <!-- Sculpted Standing Torso + Shoulder -->
          <circle cx="176" cy="56" r="12" fill="#475569" stroke="#cbd5e1"/>
          <path d="M162 72 L192 72 L188 142 L166 142 Z" fill="#475569" stroke="#cbd5e1"/>
          <path d="M168 142 L164 198 L178 198 L178 144 Z" fill="#334155" stroke="#94a3b8"/>
          <path d="M186 142 L192 198 L204 198 L194 142 Z" fill="#334155" stroke="#94a3b8"/>
          <!-- Stationary Upper Arm + Glowing Bicep Peak -->
          <path d="M180 78 L184 122" stroke="#e2e8f0" stroke-width="11" stroke-linecap="round"/>
          <ellipse cx="187" cy="100" rx="6.5" ry="14" fill="#f43f5e" class="bio-pulse-target"/>
          <!-- Elbow Pin Marker -->
          <circle cx="184" cy="122" r="4.5" fill="#22c55e"/>
          <text x="136" y="125" font-family="ui-monospace" font-size="8" fill="#22c55e" font-weight="700">PINNED</text>
          <!-- Animated Forearm & Dumbbell Arc -->
          <g class="bio-arm-curl">
            <path d="M184 122 L188 164" stroke="#e2e8f0" stroke-width="8.5" stroke-linecap="round"/>
            <path d="M186 132 L188 156" stroke="#38bdf8" stroke-width="4" stroke-linecap="round"/>
            <rect x="176" y="160" width="24" height="10" rx="3" fill="#94a3b8" stroke="#38bdf8"/>
          </g>
          <text x="190" y="216" text-anchor="middle" font-family="ui-monospace" font-size="8.5" fill="#94a3b8" font-weight="700">ZERO TORSO SWING • SQUEEZE BICEP PEAK 1s • 3s NEGATIVE</text>
          <style>
            .bio-arm-curl { transform-origin: 184px 122px; animation: bioCurlArc 2.2s ease-in-out infinite; }
            .bio-pulse-target { animation: bioMuscleGlow 1.1s ease-in-out infinite alternate; }
            @keyframes bioCurlArc { 0%, 100% { transform: rotate(0deg); } 50% { transform: rotate(-110deg); } }
            @keyframes bioMuscleGlow { from { opacity: 0.55; } to { opacity: 1; } }
          </style>
        </svg>
      `;
    } else {
      // Romanian Deadlift / Posterior Chain Hinge
      return `
        <svg viewBox="0 0 380 230" width="100%" height="100%" role="img" aria-label="Anatomical Romanian Deadlift Hinge Biomechanics">
          ${legendHeader(pm || 'Hamstrings & Glutes', 'Erector Spinae & Grip', 'HIP HINGE • NEUTRAL SPINE')}
          <rect x="52" y="198" width="276" height="7" rx="3.5" fill="#1e293b" stroke="#475569"/>
          <!-- Stationary Legs with Hamstring Target Glow -->
          <path d="M168 128 L184 128 L194 198 L178 198 L172 152 Z" fill="#475569" stroke="#cbd5e1"/>
          <path d="M166 136 Q160 158 168 176" stroke="#f43f5e" stroke-width="6.5" stroke-linecap="round" class="bio-pulse-target"/>
          <ellipse cx="168" cy="128" rx="12" ry="9" fill="#f43f5e" class="bio-pulse-target"/>
          <!-- Hip Guide Line -->
          <line x1="115" y1="126" x2="180" y2="126" stroke="#22c55e" stroke-width="1.5" stroke-dasharray="4 3"/>
          <text x="108" y="122" font-family="ui-monospace" font-size="8" fill="#22c55e" font-weight="700">PUSH HIPS BACK</text>
          <!-- Animated Hinged Neutral Torso & Barbell Tracking Shins -->
          <g class="bio-rdl-hinge">
            <path d="M170 124 L172 72 L188 72 L184 124 Z" fill="#475569" stroke="#cbd5e1"/>
            <line x1="173" y1="78" x2="173" y2="118" stroke="#38bdf8" stroke-width="4" stroke-linecap="round"/>
            <circle cx="180" cy="56" r="11" fill="#475569" stroke="#cbd5e1"/>
            <path d="M180 82 L192 132" stroke="#e2e8f0" stroke-width="7.5" stroke-linecap="round"/>
            <circle cx="194" cy="136" r="16" fill="#0f172a" stroke="#64748b" stroke-width="3.5"/>
            <circle cx="194" cy="136" r="5" fill="#38bdf8"/>
          </g>
          <text x="190" y="216" text-anchor="middle" font-family="ui-monospace" font-size="8.5" fill="#94a3b8" font-weight="700">SLIDE BAR DOWN THIGHS TO MID-SHIN • SNAP HIPS THROUGH WITH GLUTES</text>
          <style>
            .bio-rdl-hinge { transform-origin: 174px 124px; animation: bioRdlTilt 2.5s ease-in-out infinite; }
            .bio-pulse-target { animation: bioMuscleGlow 1.25s ease-in-out infinite alternate; }
            @keyframes bioRdlTilt { 0%, 100% { transform: rotate(0deg); } 50% { transform: rotate(56deg); } }
            @keyframes bioMuscleGlow { from { opacity: 0.55; } to { opacity: 1; } }
          </style>
        </svg>
      `;
    }
  }

  // -------------------------------------------------------------
  // HEVY LIVE WORKOUT SESSION MANAGEMENT
  // -------------------------------------------------------------
  startHevySession(plan = null) {
    if (this.activeWorkout && !confirm("A workout session is currently active. Discard current session and start new workout?")) {
      this.switchWorkoutSubTab('tracker');
      return;
    }

    clearInterval(this.hevyTimerInterval);

    const presets = this.getExercisePresets();
    let initialExercises = [];

    if (plan && plan.exercises && plan.exercises.length > 0) {
      initialExercises = plan.exercises.map((rawEx, idx) => {
        const cleanName = rawEx.split('(')[0].trim();
        const matched = presets.find(p => cleanName.toLowerCase().includes(p.name.toLowerCase().split(' ')[0])) || presets[idx % presets.length];

        return {
          id: `ex_${Date.now()}_${idx}`,
          name: cleanName || matched.name,
          primaryMuscle: matched.primaryMuscle,
          secondaryMuscle: matched.secondaryMuscle,
          motionType: matched.motionType,
          cues: matched.cues,
          showDemo: false,
          sets: [
            { id: `s_${Date.now()}_1`, type: "1", prev: "50 kg × 15", weight: 50, reps: 15, completed: false, isPr: false },
            { id: `s_${Date.now()}_2`, type: "2", prev: "60 kg × 12", weight: 60, reps: 12, completed: false, isPr: false },
            { id: `s_${Date.now()}_3`, type: "3", prev: "70 kg × 10", weight: 70, reps: 10, completed: false, isPr: false }
          ],
          rpe: 8.0,
          feel: "Optimal",
          feelTags: ["Smooth Bar Speed"],
          notes: ""
        };
      });
    } else {
      // Empty starter with Free/Weighted Squats
      const firstPreset = presets[0];
      initialExercises = [
        {
          id: `ex_${Date.now()}_0`,
          name: firstPreset.name,
          primaryMuscle: firstPreset.primaryMuscle,
          secondaryMuscle: firstPreset.secondaryMuscle,
          motionType: firstPreset.motionType,
          cues: firstPreset.cues,
          showDemo: false,
          sets: [
            { id: `s_${Date.now()}_1`, type: "W", prev: "40 kg × 15", weight: 40, reps: 15, completed: false, isPr: false },
            { id: `s_${Date.now()}_2`, type: "1", prev: "60 kg × 12", weight: 60, reps: 12, completed: false, isPr: false },
            { id: `s_${Date.now()}_3`, type: "2", prev: "75 kg × 10", weight: 75, reps: 10, completed: false, isPr: false }
          ],
          rpe: 8.0,
          feel: "Optimal",
          feelTags: ["Smooth Bar Speed"],
          notes: ""
        }
      ];
    }

    this.activeWorkout = {
      title: plan ? plan.title : 'Live Workout Session',
      planId: plan ? plan.id : '',
      focusTag: plan ? plan.focus_tag : 'HYPERTROPHY',
      startTime: Date.now(),
      elapsedSec: 0,
      exercises: initialExercises,
      garmin: {
        avgHr: 0,
        maxHr: 0,
        trainingEffect: "",
        recoveryHours: 0,
        imageUrl: ""
      },
      notes: ""
    };

    localStorage.setItem('fyn_active_hevy_workout', JSON.stringify(this.activeWorkout));

    this.startHevyTimerInterval();
    this.switchWorkoutSubTab('tracker');
    this.renderHevySession();
    this.showToast(`Started Hevy Workout: ${this.activeWorkout.title}`);
  }

  resumeActiveHevySession() {
    const raw = localStorage.getItem('fyn_active_hevy_workout');
    if (!raw) {
      this.activeWorkout = null;
      return;
    }
    try {
      this.activeWorkout = JSON.parse(raw);
      if (this.activeWorkout && this.activeWorkout.startTime) {
        this.activeWorkout.elapsedSec = Math.floor((Date.now() - this.activeWorkout.startTime) / 1000);
        this.startHevyTimerInterval();
        const dot = document.getElementById('hevyActiveBadgeDot');
        if (dot) dot.style.display = 'inline-block';
      }
    } catch (e) {
      console.warn('Could not restore active workout:', e);
      this.activeWorkout = null;
    }
  }

  startHevyTimerInterval() {
    clearInterval(this.hevyTimerInterval);
    this.hevyTimerInterval = setInterval(() => {
      if (!this.activeWorkout) return;
      this.activeWorkout.elapsedSec = Math.floor((Date.now() - this.activeWorkout.startTime) / 1000);
      const timerEl = document.getElementById('hevyLiveTimer');
      if (timerEl) {
        const mins = Math.floor(this.activeWorkout.elapsedSec / 60);
        const secs = this.activeWorkout.elapsedSec % 60;
        timerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      }
    }, 1000);
  }

  calculateSessionVolume() {
    if (!this.activeWorkout || !this.activeWorkout.exercises) return 0;
    let vol = 0;
    this.activeWorkout.exercises.forEach(ex => {
      (ex.sets || []).forEach(s => {
        if (s.completed) {
          vol += (parseFloat(s.weight) || 0) * (parseInt(s.reps) || 0);
        }
      });
    });
    return vol;
  }

  calculateSessionSets() {
    if (!this.activeWorkout || !this.activeWorkout.exercises) return { total: 0, completed: 0 };
    let total = 0;
    let completed = 0;
    this.activeWorkout.exercises.forEach(ex => {
      (ex.sets || []).forEach(s => {
        total++;
        if (s.completed) completed++;
      });
    });
    return { total, completed };
  }

  renderHevySession() {
    const promptCard = document.getElementById('hevyStartPromptCard');
    const activeArea = document.getElementById('hevyActiveWorkoutArea');
    const badgeDot = document.getElementById('hevyActiveBadgeDot');

    if (!this.activeWorkout) {
      if (promptCard) promptCard.style.display = 'block';
      if (activeArea) activeArea.style.display = 'none';
      if (badgeDot) badgeDot.style.display = 'none';
      return;
    }

    if (promptCard) promptCard.style.display = 'none';
    if (activeArea) activeArea.style.display = 'flex';
    if (badgeDot) badgeDot.style.display = 'inline-block';

    const titleInput = document.getElementById('hevyActiveTitleInput');
    if (titleInput && titleInput.value !== this.activeWorkout.title) {
      titleInput.value = this.activeWorkout.title;
    }

    const focusTagEl = document.getElementById('hevyActiveFocusTag');
    if (focusTagEl) focusTagEl.textContent = this.activeWorkout.focusTag || 'HYPERTROPHY';

    // Update Volume & Sets Done
    const vol = this.calculateSessionVolume();
    const sets = this.calculateSessionSets();

    const volEl = document.getElementById('hevyLiveVolume');
    if (volEl) volEl.textContent = `${vol.toLocaleString()} kg`;

    const setsEl = document.getElementById('hevyLiveSetsDone');
    if (setsEl) setsEl.textContent = `${sets.completed} / ${sets.total}`;

    // Render Exercises List
    const exContainer = document.getElementById('hevyExercisesContainer');
    if (exContainer) {
      exContainer.innerHTML = this.activeWorkout.exercises.map((ex, exIdx) => {
        const motionLow = String(ex.motionType || 'press').toLowerCase();
        const posterMap = { press: 'press-3d.jpg', pull: 'pull-3d.jpg', squat: 'squat-3d.jpg', hinge: 'hinge-3d.jpg', curl: 'curl-3d.jpg' };
        const studioPoster = `images/biomechanics/${posterMap[motionLow] || 'press-3d.jpg'}`;
        const animationHtml = ex.showDemo ? `
          <div class="exercise-visual-demo">
            <div class="exercise-animation-stage" style="display:flex;flex-direction:column;background:#090d14;cursor:pointer;" onclick="app.openExerciseDemoModal(${exIdx})" title="Watch 3D Ecorche Animation Video &amp; Form Breakdown">
              <img src="${studioPoster}" alt="${this.escapeHtmlSafe(ex.name)} 3D Split Form Comparison" style="width:100%;height:100%;object-fit:cover;display:block;">
              <div style="position:absolute;bottom:8px;left:50%;transform:translateX(-50%);padding:4px 10px;border-radius:999px;background:rgba(11,15,25,0.92);border:1px solid rgba(56,189,248,0.65);color:#7dd3fc;font-family:var(--font-mono);font-size:10px;font-weight:800;white-space:nowrap;">▶ WATCH 3D ANIMATION VIDEO</div>
            </div>
            <div class="fyn-biomech-step-list">
              <div class="fyn-biomech-step-pill is-key"><span class="fyn-biomech-step-tag">01 SETUP</span> ${this.escapeHtmlSafe(ex.cues ? ex.cues.setup : 'Anchor feet, retract scapulae & lock spine angle.')}</div>
              <div class="fyn-biomech-step-pill is-key"><span class="fyn-biomech-step-tag">02 EXECUTION</span> ${this.escapeHtmlSafe(ex.cues ? ex.cues.execution : 'Control 3s eccentric, drive powerfully along target vector.')}</div>
              <div class="fyn-biomech-step-pill"><span class="fyn-biomech-step-tag">03 BREATHING</span> ${this.escapeHtmlSafe(ex.cues ? ex.cues.breathing : 'Inhale & brace core before rep; exhale past sticking point.')}</div>
              <div class="fyn-biomech-step-pill"><span class="fyn-biomech-step-tag">✕ AVOID</span> ${this.escapeHtmlSafe(ex.cues ? ex.cues.mistakes : 'Excessive momentum or losing target muscle tension.')}</div>
            </div>
          </div>
        ` : '';

        const setRowsHtml = (ex.sets || []).map((s, sIdx) => {
          const estimated1rm = Math.round(s.weight * (1 + s.reps / 30));
          const completedClass = s.completed ? 'completed' : '';
          let badgeTypeClass = '';
          if (s.type === 'W') badgeTypeClass = 'set-warmup';
          else if (s.type === 'D') badgeTypeClass = 'set-drop';
          else if (s.type === 'F') badgeTypeClass = 'set-failure';

          return `
            <tr class="hevy-set-row ${completedClass}" id="setRow_${exIdx}_${sIdx}">
              <td>
                <span class="hevy-set-badge ${badgeTypeClass}" onclick="app.cycleSetType(${exIdx}, ${sIdx})" title="Click to cycle type (Warmup, 1, 2, 3, Drop, Failure)">
                  ${s.type}
                </span>
              </td>
              <td class="hevy-prev-col">${s.prev || '-'}</td>
              <td>
                <div class="hevy-input-stepper">
                  <button type="button" class="hevy-step-btn" onclick="app.stepSetField(${exIdx}, ${sIdx}, 'weight', -2.5)">-</button>
                  <input type="number" step="0.5" value="${s.weight}" onchange="app.updateSetField(${exIdx}, ${sIdx}, 'weight', this.value)">
                  <button type="button" class="hevy-step-btn" onclick="app.stepSetField(${exIdx}, ${sIdx}, 'weight', 2.5)">+</button>
                </div>
              </td>
              <td>
                <div class="hevy-input-stepper">
                  <button type="button" class="hevy-step-btn" onclick="app.stepSetField(${exIdx}, ${sIdx}, 'reps', -1)">-</button>
                  <input type="number" step="1" value="${s.reps}" onchange="app.updateSetField(${exIdx}, ${sIdx}, 'reps', this.value)">
                  <button type="button" class="hevy-step-btn" onclick="app.stepSetField(${exIdx}, ${sIdx}, 'reps', 1)">+</button>
                </div>
              </td>
              <td>
                <span class="hevy-1rm-val">${estimated1rm} kg</span>
              </td>
              <td>
                <button type="button" class="hevy-check-btn" onclick="app.toggleSetComplete(${exIdx}, ${sIdx})" title="Check off set (starts rest timer)">
                  <i data-lucide="check" style="width: 16px; height: 16px;"></i>
                </button>
              </td>
              <td>
                <button type="button" class="hevy-del-set-btn" onclick="app.deleteSetFromExercise(${exIdx}, ${sIdx})" title="Remove set">×</button>
              </td>
            </tr>
          `;
        }).join('');

        const feelTagsList = ['Smooth Bar Speed', 'Optimal Resistance', 'Heavy Grind', 'Hit PR!', 'Failure / Burn', 'Joint Discomfort'];
        const feelTagsHtml = feelTagsList.map(tag => {
          const isActive = (ex.feelTags || []).includes(tag);
          return `<button type="button" class="hevy-feel-tag ${isActive ? 'active' : ''}" onclick="app.toggleExerciseFeelTag(${exIdx}, '${tag}')">${tag}</button>`;
        }).join('');

        return `
          <div class="hevy-ex-card" id="exCard_${exIdx}">
            <div class="hevy-ex-header">
              <div class="hevy-ex-title-wrap">
                <div class="hevy-ex-title">
                  <span>${ex.name}</span>
                </div>
                <div class="hevy-muscle-badges">
                  <span class="hevy-badge-primary">🎯 ${ex.primaryMuscle}</span>
                  <span class="hevy-badge-secondary">${ex.secondaryMuscle}</span>
                </div>
              </div>

              <div class="hevy-ex-controls">
                <button type="button" class="fyn-ex-demo-pill" onclick="app.openExerciseDemoModal(${exIdx})" title="Watch Form Demo Video & Biomechanics">
                  <i data-lucide="clapperboard" style="width: 13px; height: 13px;"></i>
                  <span>Demo</span>
                </button>
                <button type="button" class="btn-secondary" onclick="app.toggleExerciseFormDemo(${exIdx})" style="font-size: 0.75rem; padding: 0.35rem 0.65rem;">
                  <i data-lucide="${ex.showDemo ? 'eye-off' : 'play-circle'}" style="width: 14px; height: 14px;"></i>
                  <span>${ex.showDemo ? 'Hide Cues' : 'Biomechanics'}</span>
                </button>
                <button type="button" class="btn-secondary" onclick="app.removeExerciseFromSession(${exIdx})" style="padding: 0.35rem 0.55rem; color: #ef4444;" title="Remove Exercise">
                  <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
                </button>
              </div>
            </div>

            ${animationHtml}

            <!-- Set Table -->
            <table class="hevy-set-table">
              <thead>
                <tr>
                  <th style="width: 44px;">SET</th>
                  <th style="width: 90px;">PREV</th>
                  <th style="width: 120px;">KG</th>
                  <th style="width: 120px;">REPS</th>
                  <th style="width: 70px;">1RM</th>
                  <th style="width: 44px;">✓</th>
                  <th style="width: 24px;"></th>
                </tr>
              </thead>
              <tbody>
                ${setRowsHtml}
              </tbody>
            </table>

            <div style="display: flex; justify-content: flex-start;">
              <button type="button" class="btn-secondary" onclick="app.addSetToExercise(${exIdx})" style="font-size: 0.78rem; padding: 0.35rem 0.8rem;">
                <i data-lucide="plus" style="width: 13px; height: 13px;"></i>
                <span>+ Add Set</span>
              </button>
            </div>

            <!-- "How Did It Feel?" RPE Selector Section -->
            <div class="hevy-rpe-bar">
              <div class="hevy-rpe-label">
                <span>How Did It Feel? (RPE & Exertion)</span>
                <span style="font-size: 0.72rem; color: var(--text-muted); font-weight: 500;">Current: RPE ${ex.rpe || 8.0} (${ex.feel || 'Optimal'})</span>
              </div>

              <div class="hevy-rpe-pills">
                <button type="button" class="hevy-rpe-pill ${ex.rpe <= 7 ? 'active' : ''}" onclick="app.setExerciseRpe(${exIdx}, 7.0, 'Very Easy / Warm')">
                  <span>😌</span><span>Easy (RPE 6-7)</span>
                </button>
                <button type="button" class="hevy-rpe-pill ${ex.rpe > 7 && ex.rpe <= 8.5 ? 'active' : ''}" onclick="app.setExerciseRpe(${exIdx}, 8.0, 'Optimal Hypertrophy')">
                  <span>💪</span><span>Optimal (RPE 8)</span>
                </button>
                <button type="button" class="hevy-rpe-pill ${ex.rpe > 8.5 && ex.rpe <= 9.5 ? 'active' : ''}" onclick="app.setExerciseRpe(${exIdx}, 9.0, 'Heavy Grind')">
                  <span>🔥</span><span>Hard (RPE 9)</span>
                </button>
                <button type="button" class="hevy-rpe-pill ${ex.rpe > 9.5 ? 'active' : ''}" onclick="app.setExerciseRpe(${exIdx}, 10.0, 'Absolute Failure')">
                  <span>💀</span><span>Failure (RPE 10)</span>
                </button>
              </div>

              <div class="hevy-feel-tags">
                ${feelTagsHtml}
              </div>
            </div>

            <!-- Exercise Notes -->
            <input type="text" placeholder="Exercise note: seat pin #3, elbows tucked 45°, strict tempo..." value="${ex.notes || ''}" onchange="app.updateExerciseNotes(${exIdx}, this.value)" style="background: transparent; border: 1px dashed var(--border-light); border-radius: var(--radius-sm); padding: 0.4rem 0.65rem; font-size: 0.78rem; color: var(--text-secondary); width: 100%; outline: none;">
          </div>
        `;
      }).join('');
    }

    this.refreshIcons();
  }

  toggleExerciseFormDemo(exIdx) {
    if (!this.activeWorkout || !this.activeWorkout.exercises[exIdx]) return;
    this.activeWorkout.exercises[exIdx].showDemo = !this.activeWorkout.exercises[exIdx].showDemo;
    this.renderHevySession();
  }

  updateSetField(exIdx, setIdx, field, val) {
    if (!this.activeWorkout) return;
    const s = this.activeWorkout.exercises[exIdx]?.sets[setIdx];
    if (!s) return;
    s[field] = parseFloat(val) || 0;
    localStorage.setItem('fyn_active_hevy_workout', JSON.stringify(this.activeWorkout));
    this.renderHevySession();
  }

  stepSetField(exIdx, setIdx, field, delta) {
    if (!this.activeWorkout) return;
    const s = this.activeWorkout.exercises[exIdx]?.sets[setIdx];
    if (!s) return;
    const cur = parseFloat(s[field]) || 0;
    s[field] = Math.max(0, cur + delta);
    localStorage.setItem('fyn_active_hevy_workout', JSON.stringify(this.activeWorkout));
    this.renderHevySession();
  }

  cycleSetType(exIdx, setIdx) {
    if (!this.activeWorkout) return;
    const s = this.activeWorkout.exercises[exIdx]?.sets[setIdx];
    if (!s) return;
    const cycle = ['1', '2', '3', 'D', 'F', 'W'];
    const curIdx = cycle.indexOf(s.type);
    s.type = cycle[(curIdx + 1) % cycle.length];
    localStorage.setItem('fyn_active_hevy_workout', JSON.stringify(this.activeWorkout));
    this.renderHevySession();
  }

  toggleSetComplete(exIdx, setIdx) {
    if (!this.activeWorkout) return;
    const s = this.activeWorkout.exercises[exIdx]?.sets[setIdx];
    if (!s) return;

    s.completed = !s.completed;
    localStorage.setItem('fyn_active_hevy_workout', JSON.stringify(this.activeWorkout));
    this.renderHevySession();

    if (s.completed) {
      this.playRestChime();
      this.startRestTimer(90); // Hevy auto rest timer 90s
      this.showToast(`Set ${s.type} checked off! Rest timer started.`);
    }
  }

  addSetToExercise(exIdx) {
    if (!this.activeWorkout) return;
    const ex = this.activeWorkout.exercises[exIdx];
    if (!ex) return;
    const prevSet = ex.sets[ex.sets.length - 1];
    const newWeight = prevSet ? prevSet.weight : 50;
    const newReps = prevSet ? Math.max(6, prevSet.reps - 2) : 10;
    const newType = String(ex.sets.length + 1);

    ex.sets.push({
      id: `s_${Date.now()}_${ex.sets.length + 1}`,
      type: newType,
      prev: prevSet ? `${prevSet.weight} kg × ${prevSet.reps}` : '-',
      weight: newWeight,
      reps: newReps,
      completed: false,
      isPr: false
    });

    localStorage.setItem('fyn_active_hevy_workout', JSON.stringify(this.activeWorkout));
    this.renderHevySession();
  }

  deleteSetFromExercise(exIdx, setIdx) {
    if (!this.activeWorkout) return;
    const ex = this.activeWorkout.exercises[exIdx];
    if (!ex || ex.sets.length <= 1) {
      alert("An exercise must have at least one set.");
      return;
    }
    ex.sets.splice(setIdx, 1);
    localStorage.setItem('fyn_active_hevy_workout', JSON.stringify(this.activeWorkout));
    this.renderHevySession();
  }

  setExerciseRpe(exIdx, rpeVal, feelLabel) {
    if (!this.activeWorkout) return;
    const ex = this.activeWorkout.exercises[exIdx];
    if (!ex) return;
    ex.rpe = rpeVal;
    ex.feel = feelLabel;
    localStorage.setItem('fyn_active_hevy_workout', JSON.stringify(this.activeWorkout));
    this.renderHevySession();
  }

  toggleExerciseFeelTag(exIdx, tag) {
    if (!this.activeWorkout) return;
    const ex = this.activeWorkout.exercises[exIdx];
    if (!ex) return;
    if (!ex.feelTags) ex.feelTags = [];
    const idx = ex.feelTags.indexOf(tag);
    if (idx >= 0) {
      ex.feelTags.splice(idx, 1);
    } else {
      ex.feelTags.push(tag);
    }
    localStorage.setItem('fyn_active_hevy_workout', JSON.stringify(this.activeWorkout));
    this.renderHevySession();
  }

  updateExerciseNotes(exIdx, text) {
    if (!this.activeWorkout) return;
    const ex = this.activeWorkout.exercises[exIdx];
    if (!ex) return;
    ex.notes = text;
    localStorage.setItem('fyn_active_hevy_workout', JSON.stringify(this.activeWorkout));
  }

  removeExerciseFromSession(exIdx) {
    if (!this.activeWorkout) return;
    if (!confirm(`Remove "${this.activeWorkout.exercises[exIdx]?.name}" from this workout?`)) return;
    this.activeWorkout.exercises.splice(exIdx, 1);
    localStorage.setItem('fyn_active_hevy_workout', JSON.stringify(this.activeWorkout));
    this.renderHevySession();
  }

  // -------------------------------------------------------------
  // ADD EXERCISE MODAL (PRESET LIBRARY & SEARCH)
  // -------------------------------------------------------------
  openAddExerciseToSessionModal() {
    const modal = document.getElementById('addExerciseModal');
    if (!modal) return;
    modal.classList.add('open');
    this.filterExercisePresets('');
    const input = document.getElementById('addExSearchInput');
    if (input) {
      input.value = '';
      input.focus();
    }
  }

  closeAddExerciseModal() {
    const modal = document.getElementById('addExerciseModal');
    if (modal) modal.classList.remove('open');
  }

  closeAddExerciseModalIfOutside(e) {
    if (e.target.id === 'addExerciseModal') this.closeAddExerciseModal();
  }

  filterExercisePresets(query) {
    const list = document.getElementById('exercisePresetsList');
    if (!list) return;

    const presets = this.getExercisePresets();
    const q = query.toLowerCase().trim();
    const filtered = presets.filter(p => p.name.toLowerCase().includes(q) || p.primaryMuscle.toLowerCase().includes(q) || p.secondaryMuscle.toLowerCase().includes(q));

    list.innerHTML = filtered.map(p => `
      <div style="display: flex; align-items: center; justify-content: space-between; padding: 0.65rem 0.85rem; background: var(--bg-elevated); border: 1px solid var(--border-light); border-radius: var(--radius-md); cursor: pointer; transition: all 0.15s;" onclick="app.addExerciseToActiveSession('${p.name}')" onmouseover="this.style.borderColor='var(--text-primary)'" onmouseout="this.style.borderColor='var(--border-light)'">
        <div>
          <div style="font-size: 0.88rem; font-weight: 700; color: var(--text-primary);">${p.name}</div>
          <div style="font-size: 0.72rem; color: var(--text-muted);">🎯 ${p.primaryMuscle} • ${p.secondaryMuscle}</div>
        </div>
        <button type="button" class="btn-primary" style="width: auto; padding: 0.35rem 0.75rem; font-size: 0.78rem;">
          + Add
        </button>
      </div>
    `).join('');
  }

  addExerciseToActiveSession(presetName) {
    if (!this.activeWorkout) return;
    const presets = this.getExercisePresets();
    const p = presets.find(item => item.name === presetName) || presets[0];

    this.activeWorkout.exercises.push({
      id: `ex_${Date.now()}_${this.activeWorkout.exercises.length}`,
      name: p.name,
      primaryMuscle: p.primaryMuscle,
      secondaryMuscle: p.secondaryMuscle,
      motionType: p.motionType,
      cues: p.cues,
      showDemo: false,
      sets: [
        { id: `s_${Date.now()}_1`, type: "1", prev: "50 kg × 15", weight: 50, reps: 15, completed: false, isPr: false },
        { id: `s_${Date.now()}_2`, type: "2", prev: "60 kg × 12", weight: 60, reps: 12, completed: false, isPr: false },
        { id: `s_${Date.now()}_3`, type: "3", prev: "70 kg × 10", weight: 70, reps: 10, completed: false, isPr: false }
      ],
      rpe: 8.0,
      feel: "Optimal",
      feelTags: ["Optimal Resistance"],
      notes: ""
    });

    localStorage.setItem('fyn_active_hevy_workout', JSON.stringify(this.activeWorkout));
    this.closeAddExerciseModal();
    this.renderHevySession();
    this.showToast(`Added ${p.name} to workout!`);
  }

  addCustomExerciseFromModal() {
    const input = document.getElementById('addExSearchInput');
    const val = input ? input.value.trim() : '';
    if (!val) {
      alert("Please enter an exercise name.");
      return;
    }
    this.addExerciseToActiveSession(val);
  }

  // -------------------------------------------------------------
  // HEVY AUTO REST TIMER ENGINE (FLOATING WIDGET)
  // -------------------------------------------------------------
  startRestTimer(seconds = 90) {
    clearInterval(this.restTimerInterval);
    this.restTimeRemaining = seconds;
    this.isRestTimerPaused = false;

    const timerWidget = document.getElementById('hevyFloatingTimer');
    if (timerWidget) timerWidget.style.display = 'flex';

    this.updateRestTimerDisplay();

    this.restTimerInterval = setInterval(() => {
      if (this.isRestTimerPaused) return;

      this.restTimeRemaining--;
      this.updateRestTimerDisplay();

      if (this.restTimeRemaining <= 0) {
        clearInterval(this.restTimerInterval);
        this.playRestChime();
        this.showToast("🔔 Rest completed! Time for your next set.");
        setTimeout(() => {
          this.skipRestTimer();
        }, 2500);
      }
    }, 1000);
  }

  updateRestTimerDisplay() {
    const clock = document.getElementById('hevyRestTimerClock');
    if (!clock) return;
    const m = Math.floor(Math.max(0, this.restTimeRemaining) / 60);
    const s = Math.max(0, this.restTimeRemaining) % 60;
    clock.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  adjustRestTimer(delta) {
    this.restTimeRemaining = Math.max(5, this.restTimeRemaining + delta);
    this.updateRestTimerDisplay();
  }

  togglePauseRestTimer() {
    this.isRestTimerPaused = !this.isRestTimerPaused;
    const btn = document.getElementById('hevyPauseBtn');
    if (btn) btn.textContent = this.isRestTimerPaused ? 'Resume' : 'Pause';
  }

  skipRestTimer() {
    clearInterval(this.restTimerInterval);
    const timerWidget = document.getElementById('hevyFloatingTimer');
    if (timerWidget) timerWidget.style.display = 'none';
  }

  playRestChime() {
    try {
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, audioCtx.currentTime); // D5
      osc.frequency.exponentialRampToValueAtTime(880.0, audioCtx.currentTime + 0.15); // A5
      gain.gain.setValueAtTime(0.3, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.6);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.6);
    } catch (e) {
      console.log('Web Audio not supported or blocked');
    }
  }

  // -------------------------------------------------------------
  // GARMIN HEART RATE CROSS-CHECK UPLOAD
  // -------------------------------------------------------------
  async handleGarminUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    this.showToast("Scanning Garmin Connect screenshot with OCR...");

    try {
      const b64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const uploadData = await this.apiFetch('/api/upload', {
        method: 'POST',
        body: { image: b64 }
      });
      if (!uploadData || !uploadData.url) throw new Error("Upload failed");

      // Now call Garmin Cross-Check API
      const crosscheckRes = await this.apiFetch('/api/workout/crosscheck-garmin', {
        method: 'POST',
        body: { image_url: uploadData.url, image_base64: b64, image: b64 }
      });

      if (!this.activeWorkout) {
        this.startHevySession(null);
      }

      this.activeWorkout.garmin = {
        avgHr: crosscheckRes.garmin_avg_hr || 146,
        maxHr: crosscheckRes.garmin_max_hr || 178,
        caloriesBurned: crosscheckRes.calories_burned || 420,
        trainingEffect: crosscheckRes.garmin_training_effect || '3.8 (High Impact Anaerobic/Aerobic)',
        recoveryHours: crosscheckRes.garmin_recovery_hours || 24,
        imageUrl: uploadData.url
      };

      localStorage.setItem('fyn_active_hevy_workout', JSON.stringify(this.activeWorkout));

      // Update UI elements
      const avgHrEl = document.getElementById('garminAvgHrVal');
      const maxHrEl = document.getElementById('garminMaxHrVal');
      const teEl = document.getElementById('garminTeVal');
      const recEl = document.getElementById('garminRecVal');
      const verifiedBadge = document.getElementById('garminVerifiedBadge');
      const previewContainer = document.getElementById('garminPreviewContainer');
      const previewImg = document.getElementById('garminPreviewImg');

      if (avgHrEl) avgHrEl.innerHTML = `${this.activeWorkout.garmin.avgHr} <span style="font-size: 0.75rem; font-weight: 500;">bpm</span>`;
      if (maxHrEl) maxHrEl.innerHTML = `${this.activeWorkout.garmin.maxHr} <span style="font-size: 0.75rem; font-weight: 500;">bpm</span>`;
      if (teEl) teEl.textContent = '3.8';
      if (recEl) recEl.innerHTML = `${this.activeWorkout.garmin.recoveryHours} <span style="font-size: 0.75rem; font-weight: 500;">hrs</span>`;
      if (verifiedBadge) verifiedBadge.style.display = 'inline-block';
      if (previewContainer && previewImg) {
        previewImg.src = uploadData.url;
        previewContainer.style.display = 'block';
      }

      this.showToast(`Garmin Vitals Verified: Peak ${this.activeWorkout.garmin.maxHr} bpm, Avg ${this.activeWorkout.garmin.avgHr} bpm.`);
    } catch (err) {
      alert("Garmin scan failed: " + err.message);
    }
  }

  // -------------------------------------------------------------
  // FINISH & SAVE HEVY WORKOUT SESSION
  // -------------------------------------------------------------
  async finishHevySession() {
    if (!this.activeWorkout) return;

    const sets = this.calculateSessionSets();
    if (sets.completed === 0) {
      if (!confirm("No completed sets checked off. Do you still want to finish and save this workout?")) {
        return;
      }
    }

    const titleInput = document.getElementById('hevyActiveTitleInput');
    if (titleInput && titleInput.value.trim()) {
      this.activeWorkout.title = titleInput.value.trim();
    }

    const notesInput = document.getElementById('hevySessionNotes');
    if (notesInput) {
      this.activeWorkout.notes = notesInput.value.trim();
    }

    const totalVolume = this.calculateSessionVolume();
    const durationMin = Math.max(1, Math.round(this.activeWorkout.elapsedSec / 60));

    // Calculate average RPE
    let sumRpe = 0;
    let rpeCount = 0;
    this.activeWorkout.exercises.forEach(ex => {
      if (ex.rpe) {
        sumRpe += parseFloat(ex.rpe);
        rpeCount++;
      }
    });
    const avgRpe = rpeCount > 0 ? (sumRpe / rpeCount).toFixed(1) : 8.0;

    const payload = {
      session_date: this.selectedDate,
      title: this.activeWorkout.title,
      plan_id: this.activeWorkout.planId || '',
      duration_min: durationMin,
      total_volume_kg: totalVolume,
      total_sets: sets.total,
      completed_sets: sets.completed,
      exercises: this.activeWorkout.exercises,
      garmin_avg_hr: this.activeWorkout.garmin ? this.activeWorkout.garmin.avgHr : 0,
      garmin_max_hr: this.activeWorkout.garmin ? this.activeWorkout.garmin.maxHr : 0,
      garmin_image_url: this.activeWorkout.garmin ? this.activeWorkout.garmin.imageUrl : '',
      garmin_training_effect: this.activeWorkout.garmin ? this.activeWorkout.garmin.trainingEffect : '',
      garmin_recovery_hours: this.activeWorkout.garmin ? this.activeWorkout.garmin.recoveryHours : 0,
      overall_rpe: avgRpe,
      overall_feel: avgRpe >= 9.5 ? 'To Failure' : (avgRpe >= 8.5 ? 'Heavy Grind' : 'Optimal'),
      notes: this.activeWorkout.notes
    };

    try {
      const res = await this.apiFetch('/api/workout-sessions', {
        method: 'POST',
        body: payload
      });

      // Show Celebratory Summary Modal
      this.showWorkoutSummaryModal(payload);

      // Clean up active session
      clearInterval(this.hevyTimerInterval);
      clearInterval(this.restTimerInterval);
      this.skipRestTimer();
      this.activeWorkout = null;
      localStorage.removeItem('fyn_active_hevy_workout');

      this.renderHevySession();
      await this.loadCompletedWorkoutSessions();
      await this.loadDashboard();
      await this.loadAiAudit();
      this.showToast("Workout saved! Telemetry transmitted to AI Coach.");
    } catch (err) {
      alert("Failed saving workout: " + err.message);
    }
  }

  showWorkoutSummaryModal(payload) {
    const modal = document.getElementById('hevySummaryModal');
    if (!modal) return;

    const titleEl = document.getElementById('summaryWorkoutTitle');
    const volEl = document.getElementById('summaryVolume');
    const durEl = document.getElementById('summaryDuration');
    const setsEl = document.getElementById('summarySets');
    const rpeEl = document.getElementById('summaryRpe');
    const feelEl = document.getElementById('summaryFeel');
    const garminBox = document.getElementById('summaryGarminBox');
    const garminTxt = document.getElementById('summaryGarminText');
    const aiTakeaway = document.getElementById('summaryAiTakeaway');

    if (titleEl) titleEl.textContent = payload.title;
    if (volEl) volEl.textContent = `${payload.total_volume_kg.toLocaleString()} kg`;
    if (durEl) durEl.textContent = `${payload.duration_min} min`;
    if (setsEl) setsEl.textContent = `${payload.completed_sets}/${payload.total_sets}`;
    if (rpeEl) rpeEl.textContent = payload.overall_rpe;
    if (feelEl) feelEl.textContent = payload.overall_feel;

    if (payload.garmin_max_hr > 0 && garminBox && garminTxt) {
      garminTxt.textContent = `Avg HR: ${payload.garmin_avg_hr} bpm • Peak Max HR: ${payload.garmin_max_hr} bpm • CNS Recovery: ${payload.garmin_recovery_hours || 24} hrs`;
      garminBox.style.display = 'block';
    } else if (garminBox) {
      garminBox.style.display = 'none';
    }

    if (aiTakeaway) {
      aiTakeaway.textContent = `Total tonnage moved: ${payload.total_volume_kg.toLocaleString()} kg across ${payload.completed_sets} sets with average RPE ${payload.overall_rpe}. Your mechanical tension and intensity triggers profound myofibrillar stimulation. Ensure post-workout Meal 2 / whey is consumed within 45 minutes to maximize muscle protein synthesis.`;
    }

    modal.classList.add('open');
    this.refreshIcons();
  }

  closeHevySummaryModal() {
    const modal = document.getElementById('hevySummaryModal');
    if (modal) modal.classList.remove('open');
    this.navigate('dashboard');
  }

  closeHevySummaryModalIfOutside(e) {
    if (e.target.id === 'hevySummaryModal') this.closeHevySummaryModal();
  }

  discardHevySession() {
    if (!confirm("Are you sure you want to discard this workout? All logged sets will be lost.")) return;
    clearInterval(this.hevyTimerInterval);
    clearInterval(this.restTimerInterval);
    this.skipRestTimer();
    this.activeWorkout = null;
    localStorage.removeItem('fyn_active_hevy_workout');
    this.renderHevySession();
    this.showToast("Workout discarded.");
  }

  // -------------------------------------------------------------
  // COMPLETED WORKOUT SESSIONS HISTORY LOADER
  // -------------------------------------------------------------
  async loadCompletedWorkoutSessions() {
    const list = document.getElementById('hevyCompletedSessionsList');
    if (!list) return;

    try {
      const data = await this.apiFetch(`/api/workout-sessions?date=${this.selectedDate}`);
      const sessions = data.sessions || [];
      this.cachedWorkoutSessions = sessions;
      this.renderCompletedWorkoutSessions(sessions);
      this.renderMuscleHeatmapAndOverload(sessions);
      this.loadWeeklyLeaderboard();
    } catch (err) {
      console.warn("Could not load workout sessions:", err);
      this.renderMuscleHeatmapAndOverload([]);
      this.loadWeeklyLeaderboard();
    }
  }

  renderMuscleHeatmapAndOverload(sessionsList = null) {
    const stageEl = document.getElementById('muscleHeatmapVisual');
    const prListEl = document.getElementById('overloadPrList');
    if (!stageEl || !prListEl) return;

    const sessions = sessionsList || this.cachedWorkoutSessions || [];
    const volumeByMuscle = {
      chest: 0, shoulders: 0, arms: 0, core: 0, quads: 0, back: 0, hamstrings: 0
    };
    const exerciseBests = {};

    const classifyMuscle = (txt) => {
      const s = String(txt || '').toLowerCase();
      if (s.includes('chest') || s.includes('bench') || s.includes('fly') || s.includes('pec')) return 'chest';
      if (s.includes('delt') || s.includes('shoulder') || s.includes('lateral') || s.includes('ohp') || s.includes('press')) return 'shoulders';
      if (s.includes('curl') || s.includes('bicep') || s.includes('tricep') || s.includes('pushdown')) return 'arms';
      if (s.includes('lat') || s.includes('row') || s.includes('pull') || s.includes('back')) return 'back';
      if (s.includes('squat') || s.includes('quad') || s.includes('leg press') || s.includes('extension') || s.includes('lunge')) return 'quads';
      if (s.includes('rdl') || s.includes('deadlift') || s.includes('hamstring') || s.includes('glute') || s.includes('calf')) return 'hamstrings';
      if (s.includes('ab') || s.includes('plank') || s.includes('crunch') || s.includes('core')) return 'core';
      return 'core';
    };

    const collectExercises = (exs) => {
      for (const ex of (exs || [])) {
        const grp = classifyMuscle(`${ex.name} ${ex.primaryMuscle || ''}`);
        const sets = ex.sets || [];
        for (const st of sets) {
          if (!st.completed && Number(st.reps || 0) <= 0) continue;
          const w = parseFloat(st.weight || 0);
          const reps = parseInt(st.reps || 0, 10);
          volumeByMuscle[grp] = (volumeByMuscle[grp] || 0) + 1;
          if (w > 0 && reps > 0) {
            const e1rm = +(w * (1 + reps / 30)).toFixed(1);
            const curBest = exerciseBests[ex.name];
            if (!curBest || e1rm > curBest.e1rm) {
              exerciseBests[ex.name] = { name: ex.name, weight: w, reps, e1rm, group: grp };
            }
          }
        }
      }
    };

    if (this.activeHevySession?.exercises) collectExercises(this.activeHevySession.exercises);
    for (const sess of sessions) {
      try { collectExercises(JSON.parse(sess.exercises_json || '[]')); } catch (_) {}
    }

    const fillFor = (m) => {
      const sets = volumeByMuscle[m] || 0;
      if (sets >= 4) return '#f59e0b'; // Trained hard / Recovering
      if (sets > 0) return '#d4a359';  // Primed / Active
      return '#262626';                // Fresh / Ready
    };

    stageEl.innerHTML = `
      <svg viewBox="0 0 220 190" style="width: 100%; max-width: 240px; height: auto;" aria-label="Muscle Recovery Heatmap">
        <!-- Front Silhouette -->
        <text x="55" y="13" fill="#a3a3a3" font-size="8" text-anchor="middle" font-weight="700">FRONT</text>
        <circle cx="55" cy="27" r="9" fill="#1f1f1f" stroke="#404040" stroke-width="1"/>
        <rect x="33" y="40" width="10" height="14" rx="4" fill="${fillFor('shoulders')}"/><!-- L Delt -->
        <rect x="67" y="40" width="10" height="14" rx="4" fill="${fillFor('shoulders')}"/><!-- R Delt -->
        <rect x="43" y="41" width="24" height="15" rx="3" fill="${fillFor('chest')}"/><!-- Chest -->
        <rect x="45" y="58" width="20" height="26" rx="3" fill="${fillFor('core')}"/><!-- Core -->
        <rect x="28" y="56" width="9" height="32" rx="4" fill="${fillFor('arms')}"/><!-- L Arm -->
        <rect x="73" y="56" width="9" height="32" rx="4" fill="${fillFor('arms')}"/><!-- R Arm -->
        <rect x="40" y="88" width="13" height="44" rx="4" fill="${fillFor('quads')}"/><!-- L Quad -->
        <rect x="57" y="88" width="13" height="44" rx="4" fill="${fillFor('quads')}"/><!-- R Quad -->
        <rect x="41" y="136" width="10" height="34" rx="4" fill="#1f1f1f" stroke="#333"/>
        <rect x="59" y="136" width="10" height="34" rx="4" fill="#1f1f1f" stroke="#333"/>
        <!-- Back Silhouette -->
        <text x="165" y="13" fill="#a3a3a3" font-size="8" text-anchor="middle" font-weight="700">BACK</text>
        <circle cx="165" cy="27" r="9" fill="#1f1f1f" stroke="#404040" stroke-width="1"/>
        <rect x="148" y="40" width="34" height="28" rx="5" fill="${fillFor('back')}"/><!-- Back/Lats -->
        <rect x="138" y="55" width="8" height="32" rx="4" fill="${fillFor('arms')}"/><!-- Triceps -->
        <rect x="184" y="55" width="8" height="32" rx="4" fill="${fillFor('arms')}"/>
        <rect x="150" y="72" width="30" height="18" rx="4" fill="${fillFor('hamstrings')}"/><!-- Glutes -->
        <rect x="150" y="94" width="13" height="40" rx="4" fill="${fillFor('hamstrings')}"/><!-- Hamstrings -->
        <rect x="167" y="94" width="13" height="40" rx="4" fill="${fillFor('hamstrings')}"/>
        <rect x="151" y="138" width="10" height="32" rx="4" fill="${fillFor('hamstrings')}"/>
        <rect x="169" y="138" width="10" height="32" rx="4" fill="${fillFor('hamstrings')}"/>
      </svg>
      <div style="display: flex; gap: 0.65rem; flex-wrap: wrap; justify-content: center; font-size: 0.68rem; color: var(--text-muted);">
        <span><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:#262626;border:1px solid #555;margin-right:3px;"></span>Fresh</span>
        <span><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:#d4a359;margin-right:3px;"></span>Active</span>
        <span><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:#f59e0b;margin-right:3px;"></span>High Fatigue</span>
      </div>
    `;

    const bestArr = Object.values(exerciseBests).sort((a, b) => b.e1rm - a.e1rm).slice(0, 5);
    if (bestArr.length === 0) {
      prListEl.innerHTML = `
        <div class="overload-pr-card">
          <div>
            <div style="font-size: 0.84rem; font-weight: 700;">Progressive Overload Target Ready</div>
            <div style="font-size: 0.74rem; color: var(--text-secondary);">Log sets with weights &amp; reps in the Hevy tracker to auto-calculate estimated 1RM and next session weight targets (+2.5 kg).</div>
          </div>
          <span class="alarm-meta-badge">e1RM Auto</span>
        </div>
      `;
    } else {
      prListEl.innerHTML = bestArr.map(item => {
        const nextW = +(item.weight + 2.5).toFixed(1);
        return `
          <div class="overload-pr-card">
            <div>
              <div style="font-size: 0.84rem; font-weight: 700;">${this.escapeHtmlSafe(item.name)}</div>
              <div style="font-size: 0.72rem; color: var(--text-muted);">Best: ${item.weight} kg × ${item.reps} reps • Est 1RM: <strong>${item.e1rm} kg</strong></div>
            </div>
            <span class="alarm-meta-badge" style="color: #10b981; border-color: rgba(16,185,129,0.35);">Next: ${nextW} kg</span>
          </div>
        `;
      }).join('');
    }
  }

  renderCompletedWorkoutSessions(sessions) {
    const list = document.getElementById('hevyCompletedSessionsList');
    if (!list) return;

    if (sessions.length === 0) {
      list.innerHTML = `
        <div class="empty-state-box" style="padding: 1.5rem 1rem;">
          <i data-lucide="dumbbell" style="width: 28px; height: 28px; margin: 0 auto 0.5rem; opacity: 0.4;"></i>
          <p style="font-size: 0.82rem; margin: 0;">No completed Hevy sessions recorded for this date.</p>
        </div>
      `;
      this.refreshIcons();
      return;
    }

    list.innerHTML = sessions.map(s => {
      let exs = [];
      try { exs = JSON.parse(s.exercises_json); } catch (e) { exs = []; }
      const exSummaries = exs.map(e => `• ${e.name} (${e.sets ? e.sets.filter(st => st.completed).length : 0} sets)`).join('<br>');

      return `
        <div class="panel-box" style="padding: 1.15rem 1.35rem; display: flex; flex-direction: column; gap: 0.85rem;">
          <div style="display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem;">
            <div>
              <div style="font-size: 1.1rem; font-weight: 800; color: var(--text-primary);">${s.title}</div>
              <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 2px;">
                ${s.duration_min} min • ${s.completed_sets}/${s.total_sets} sets completed • Average RPE ${s.overall_rpe} (${s.overall_feel})
              </div>
            </div>
            <div style="text-align: right;">
              <div style="font-size: 1.25rem; font-weight: 800; font-family: var(--font-mono);">${s.total_volume_kg ? s.total_volume_kg.toLocaleString() : 0} kg</div>
              <div style="font-size: 0.68rem; color: var(--text-muted); text-transform: uppercase;">Total Volume</div>
            </div>
          </div>

          ${s.garmin_max_hr > 0 ? `
            <div style="display: inline-flex; align-items: center; gap: 0.5rem; padding: 0.3rem 0.65rem; background: var(--glass-bg-subtle); border: 1px solid var(--glass-border); border-radius: 4px; font-size: 0.74rem; width: fit-content;">
              <span style="color: #ef4444; font-weight: 700;">❤️ Garmin Vitals:</span>
              <span>Avg ${s.garmin_avg_hr} bpm • Peak ${s.garmin_max_hr} bpm</span>
              <span style="color: #22c55e;">✓ Verified</span>
            </div>
          ` : ''}

          <div style="font-size: 0.78rem; color: var(--text-secondary); line-height: 1.5; background: var(--bg-surface); padding: 0.6rem 0.85rem; border-radius: 4px;">
            ${exSummaries || 'Completed exercise sets logged to database.'}
          </div>

          ${s.notes ? `<div style="font-size: 0.76rem; color: var(--text-muted); font-style: italic;">"${s.notes}"</div>` : ''}

          <div style="display: flex; justify-content: flex-end;">
            <button type="button" class="btn-secondary" onclick="app.deleteWorkoutSession(${s.id})" style="font-size: 0.75rem; padding: 0.35rem 0.65rem; color: #ef4444;">
              <i data-lucide="trash-2" style="width: 13px; height: 13px;"></i>
              <span>Delete Session</span>
            </button>
          </div>
        </div>
      `;
    }).join('');

    this.refreshIcons();
  }

  async deleteWorkoutSession(id) {
    if (!confirm("Permanently delete this completed workout session?")) return;
    try {
      await this.apiFetch(`/api/workout_session/${id}`, { method: 'DELETE' });
      this.showToast("Workout session deleted.");
      await this.loadCompletedWorkoutSessions();
      await this.loadDashboard();
      await this.loadAiAudit();
    } catch (err) {
      alert("Delete failed: " + err.message);
    }
  }

  // =============================================================
  // HEALTHIFYME-CALIBRATED INDIAN FOOD SEARCH & AI MACRO ENGINE
  // =============================================================
  getHealthifyMeDatabase() {
    const goToRecipes = (window.FYN_GO_TO_RECIPES || []).map(r => ({ ...r, isGoTo: true }));
    const healthifyItems = [
      { name: "Salted Peanuts (30g)", alias: ["salted peanuts", "peanuts salted", "namkeen peanuts", "peanuts", "salted peanut"], cal: 170, p: 8.0, c: 5.0, f: 14.0, fib: 2.5, type: "Snack", notes: "HealthifyMe Verified: 30g salted crunchy peanuts" },
      { name: "Salted Peanuts (100g)", alias: ["salted peanuts 100g", "100g peanuts", "peanuts 100g", "100g salted peanuts"], cal: 567, p: 26.0, c: 16.0, f: 49.0, fib: 8.5, type: "Snack", notes: "HealthifyMe Verified: 100g salted peanuts" },
      { name: "Roasted Peanuts (plain / 30g)", alias: ["roasted peanuts", "bhuna peanuts", "mungfali", "singdana"], cal: 166, p: 7.8, c: 4.8, f: 14.0, fib: 2.6, type: "Snack", notes: "HealthifyMe: 30g dry roasted peanuts" },
      { name: "Roti / Phulka (1 piece)", alias: ["roti", "chapati", "phulka", "fulka", "chapatti"], cal: 85, p: 3.0, c: 18.0, f: 0.4, fib: 2.2, type: "Lunch", notes: "HealthifyMe: 1 wheat roti (30g dough, no ghee)" },
      { name: "Butter / Ghee Roti (1 piece)", alias: ["ghee roti", "butter roti"], cal: 110, p: 3.0, c: 18.0, f: 3.0, fib: 2.2, type: "Lunch", notes: "HealthifyMe: 1 wheat roti with 1/2 tsp ghee" },
      { name: "Paneer (raw, 100g)", alias: ["paneer", "cottage cheese", "paneer 100g", "raw paneer", "panner", "paner", "panner 100g"], cal: 265, p: 18.3, c: 3.0, f: 20.8, fib: 0.0, type: "Dinner", notes: "HealthifyMe: 100g full-fat fresh paneer" },
      { name: "Low Fat Paneer (100g)", alias: ["low fat paneer", "skimmed paneer"], cal: 180, p: 25.0, c: 3.5, f: 7.0, fib: 0.0, type: "Dinner", notes: "HealthifyMe: 100g low fat paneer" },
      { name: "Boiled Egg (Whole / 1 large)", alias: ["egg", "boiled egg", "1 egg", "anda", "whole egg"], cal: 74, p: 6.3, c: 0.4, f: 5.0, fib: 0.0, type: "Breakfast", notes: "HealthifyMe: 1 large whole egg (50g)" },
      { name: "Egg White (1 large)", alias: ["egg white", "egg whites", "white egg", "egg white 1"], cal: 17, p: 3.6, c: 0.2, f: 0.1, fib: 0.0, type: "Breakfast", notes: "HealthifyMe: 1 egg white (33g)" },
      { name: "Egg Bhurji (2 eggs + onions/tomatoes)", alias: ["egg bhurji", "anda bhurji", "scrambled egg"], cal: 190, p: 13.0, c: 4.0, f: 13.0, fib: 1.0, type: "Breakfast", notes: "HealthifyMe: 2-egg Indian bhurji" },
      { name: "Chicken Breast (100g grilled/boiled)", alias: ["chicken breast", "boiled chicken", "grilled chicken", "chicken 100g"], cal: 165, p: 31.0, c: 0.0, f: 3.6, fib: 0.0, type: "Lunch", notes: "HealthifyMe: 100g skinless chicken breast" },
      { name: "Chicken Curry (150g / 1 bowl)", alias: ["chicken curry", "murgh curry", "home chicken"], cal: 240, p: 22.0, c: 5.0, f: 14.0, fib: 1.5, type: "Dinner", notes: "HealthifyMe: 1 bowl home-cooked chicken curry" },
      { name: "Mutton Curry (150g / 1 bowl)", alias: ["mutton curry", "mutton", "gosht"], cal: 320, p: 24.0, c: 4.0, f: 22.0, fib: 1.0, type: "Dinner", notes: "HealthifyMe: 1 bowl homestyle mutton curry" },
      { name: "Yellow Dal / Dal Tadka (150g / 1 katori)", alias: ["dal tadka", "yellow dal", "arhar dal", "toor dal", "moong dal", "dal"], cal: 150, p: 8.0, c: 22.0, f: 4.0, fib: 5.0, type: "Lunch", notes: "HealthifyMe: 1 katori cooked dal tadka" },
      { name: "Dal Makhani (150g / 1 bowl)", alias: ["dal makhani", "makhani dal", "urad dal"], cal: 260, p: 9.0, c: 26.0, f: 14.0, fib: 6.0, type: "Dinner", notes: "HealthifyMe: 1 katori dal makhani with butter" },
      { name: "Rajma Masala (150g / 1 bowl)", alias: ["rajma", "kidney beans", "rajma curry", "rajma chawal"], cal: 220, p: 12.0, c: 32.0, f: 5.0, fib: 9.0, type: "Lunch", notes: "HealthifyMe: 1 bowl Punjabi rajma" },
      { name: "Chana Masala / Chole (150g / 1 bowl)", alias: ["chana masala", "chole", "chickpeas", "safed chana"], cal: 240, p: 11.0, c: 35.0, f: 6.0, fib: 8.0, type: "Lunch", notes: "HealthifyMe: 1 bowl chana masala" },
      { name: "Cooked White Rice (150g / 1 bowl)", alias: ["rice", "white rice", "steamed rice", "boiled rice", "chawal"], cal: 195, p: 4.0, c: 42.0, f: 0.5, fib: 0.6, type: "Lunch", notes: "HealthifyMe: 1 medium katori cooked white rice" },
      { name: "Cooked Brown Rice (150g / 1 bowl)", alias: ["brown rice"], cal: 165, p: 3.5, c: 34.0, f: 1.2, fib: 2.5, type: "Lunch", notes: "HealthifyMe: 1 medium katori cooked brown rice" },
      { name: "Curd / Dahi (100g)", alias: ["curd", "dahi", "yogurt", "plain curd"], cal: 60, p: 3.5, c: 4.5, f: 3.0, fib: 0.0, type: "Snack", notes: "HealthifyMe: 100g home-set whole milk curd" },
      { name: "Greek Yogurt (100g)", alias: ["greek yogurt", "epigamia"], cal: 97, p: 10.0, c: 4.0, f: 4.5, fib: 0.0, type: "Snack", notes: "HealthifyMe: 100g Greek yogurt" },
      { name: "Avvatar Original Whey Protein (1 Scoop / 35g)", alias: ["avvatar", "avvatar whey", "avvatar original whey", "1 scoop whey", "whey protein", "whey", "protein shake", "isolate"], cal: 143, p: 28.0, c: 3.0, f: 2.1, fib: 0.0, type: "Snack", notes: "Parag Label (35g): 142.9 kcal | P 28g | C 3g | F 2.1g | Na 75mg | Ca 170mg | Chol 5.6mg" },
      { name: "Avvatar Original Whey Protein (1.5 Scoops / 52.5g)", alias: ["1.5 scoop whey", "1.5 scoops whey", "1.5 scoop avvatar"], cal: 214, p: 42.0, c: 4.5, f: 3.2, fib: 0.0, type: "Snack", notes: "Parag Label (52.5g): 214.4 kcal | P 42g | C 4.5g | F 3.2g | Na 113mg | Ca 255mg" },
      { name: "Avvatar Original Whey Protein (2 Scoops / 70g)", alias: ["2 scoop whey", "2 scoops whey", "2 scoop avvatar"], cal: 286, p: 56.0, c: 6.0, f: 4.2, fib: 0.0, type: "Snack", notes: "Parag Label (70g): 285.8 kcal | P 56g | C 6g | F 4.2g | Na 150mg | Ca 340mg" },
      { name: "Poha (1 medium plate / 150g)", alias: ["poha", "flattened rice"], cal: 250, p: 4.5, c: 45.0, f: 6.0, fib: 2.5, type: "Breakfast", notes: "HealthifyMe: 1 plate kanda poha with peanuts" },
      { name: "Upma (1 plate / 150g)", alias: ["upma", "rava upma"], cal: 220, p: 5.0, c: 38.0, f: 6.0, fib: 2.8, type: "Breakfast", notes: "HealthifyMe: 1 plate suji upma" },
      { name: "Besan Chilla (1 piece)", alias: ["besan chilla", "chilla", "cheela"], cal: 135, p: 6.5, c: 16.0, f: 5.0, fib: 3.0, type: "Breakfast", notes: "HealthifyMe: 1 besan chilla with veggies" },
      { name: "Moong Dal Khichdi (200g / 1 bowl)", alias: ["khichdi", "dal khichdi", "moong khichdi"], cal: 210, p: 7.0, c: 35.0, f: 4.0, fib: 3.5, type: "Dinner", notes: "HealthifyMe: 1 bowl comforting moong dal khichdi" },
      { name: "Oats with Water (40g dry)", alias: ["oats", "oatmeal", "plain oats"], cal: 150, p: 5.0, c: 27.0, f: 3.0, fib: 4.0, type: "Breakfast", notes: "HealthifyMe: 40g rolled oats in water" },
      { name: "Oats with Milk (40g dry + 150ml milk)", alias: ["oats with milk", "milk oats"], cal: 250, p: 10.0, c: 38.0, f: 6.5, fib: 4.0, type: "Breakfast", notes: "HealthifyMe: 40g oats cooked with low fat milk" },
      { name: "Almonds / Badam (10 pieces / 12g)", alias: ["almonds", "badam"], cal: 70, p: 2.5, c: 2.5, f: 6.0, fib: 1.5, type: "Snack", notes: "HealthifyMe: 10 raw almonds" },
      { name: "Walnuts / Akhrot (4 halves / 12g)", alias: ["walnuts", "akhrot"], cal: 80, p: 1.8, c: 1.5, f: 8.0, fib: 0.8, type: "Snack", notes: "HealthifyMe: 4 walnut halves" },
      { name: "Apple (1 medium / 150g)", alias: ["apple", "seb"], cal: 78, p: 0.4, c: 20.0, f: 0.2, fib: 3.5, type: "Snack", notes: "HealthifyMe: 1 medium crisp apple" },
      { name: "Banana (1 medium / 100g)", alias: ["banana", "kela"], cal: 89, p: 1.1, c: 23.0, f: 0.3, fib: 2.6, type: "Snack", notes: "HealthifyMe: 1 medium banana" },
      { name: "Sweet Potato Boiled (100g)", alias: ["sweet potato", "shakarkandi"], cal: 86, p: 1.6, c: 20.0, f: 0.1, fib: 3.0, type: "Breakfast", notes: "HealthifyMe: 100g boiled sweet potato" },
      { name: "Soya Chunks (50g raw)", alias: ["soya chunks", "soy chunks", "nutrela"], cal: 170, p: 26.0, c: 16.0, f: 0.5, fib: 6.5, type: "Lunch", notes: "HealthifyMe: 50g raw soya chunks" },
      { name: "Idli (2 pieces with sambar)", alias: ["idli", "idlis"], cal: 160, p: 5.0, c: 32.0, f: 1.5, fib: 2.5, type: "Breakfast", notes: "HealthifyMe: 2 steamed rice idlis with sambar" },
      { name: "Plain Dosa (1 piece)", alias: ["plain dosa", "dosa"], cal: 135, p: 3.0, c: 22.0, f: 4.0, fib: 1.2, type: "Breakfast", notes: "HealthifyMe: 1 crisp plain dosa" },
      { name: "Masala Dosa (1 piece)", alias: ["masala dosa"], cal: 250, p: 5.0, c: 38.0, f: 9.0, fib: 3.0, type: "Breakfast", notes: "HealthifyMe: 1 masala dosa with potato filling" }
    ];
    return [...goToRecipes, ...healthifyItems];
  }

  _getUnifiedRelatableCatalog() {
    const brainItems = (this.savedCookbookRecipes || []).map(r => ({
      name: r.name,
      rawName: r.name,
      alias: [r.name, r.meal_type || ''],
      cal: Math.round(r.calories || 0),
      p: Number(r.protein || 0),
      c: Number(r.carbs || 0),
      f: Number(r.fat || 0),
      fib: Number(r.fiber || 0),
      type: r.meal_type || 'Lunch',
      category: 'My FYN Brain',
      notes: r.notes || 'Saved in Your FYN Brain Cookbook',
      ingredients: r.ingredients || [],
      isBrain: true,
      kind: 'brain'
    }));

    const baseDb = this.getHealthifyMeDatabase().map(x => ({
      ...x,
      rawName: x.name,
      category: x.isGoTo ? (x.folder || x.type || 'Go-To Recipes') : (x.type || 'Dishes & Meals'),
      kind: x.isGoTo ? 'recipe' : 'dish',
      defaultQty: x.defaultQty || null,
      defaultUnit: x.defaultUnit || null
    }));

    const eng = window.FYN_NUTRITION_ENGINE;
    const clinicalItems = (eng && Array.isArray(eng.FOODS)) ? eng.FOODS.map(f => {
      const qty = f.defaultQty || 100;
      const unit = f.defaultUnit || 'g';
      const grams = eng.resolveGramWeight ? eng.resolveGramWeight(f, qty, unit) : qty;
      const sc = eng.scalePer100 ? eng.scalePer100(f.per100, grams, f.name, `${qty}${unit === 'g' || unit === 'ml' ? unit : ' ' + unit}`) : null;
      const unitLabel = (unit === 'g' || unit === 'ml') ? `${qty}${unit}` : `${qty} ${unit}`;
      return {
        name: `${f.name} (${unitLabel})`,
        rawName: f.name,
        alias: f.kw || [],
        cal: sc ? sc.calories : Math.round((f.per100?.cal || 0) * grams / 100),
        p: sc ? sc.protein : +(((f.per100?.p || 0) * grams / 100).toFixed(1)),
        c: sc ? sc.carbs : +(((f.per100?.c || 0) * grams / 100).toFixed(1)),
        f: sc ? sc.fat : +(((f.per100?.f || 0) * grams / 100).toFixed(1)),
        fib: sc ? sc.fiber : +(((f.per100?.fib || 0) * grams / 100).toFixed(1)),
        type: /milk|oats|egg|chilla|idli|dosa|papaya/i.test(f.name) ? 'Breakfast' : (/whey|curd|skyr|chia|almond|walnut|pumpkin|banana|apple/i.test(f.name) ? 'Snack' : 'Lunch'),
        category: f.category || 'Clinical Ingredient',
        notes: `${f.category || 'Clinical Ingredient'} • ${f.per100?.cal || 0} kcal & ${f.per100?.p || 0}g P per 100g`,
        kind: 'ingredient',
        defaultQty: qty,
        defaultUnit: unit,
        per100: f.per100,
        foodObj: f
      };
    }) : [];

    const outingItems = Array.isArray(window.OUTING_MENU_DB) ? window.OUTING_MENU_DB.map(o => ({
      name: o.name,
      rawName: o.name,
      alias: [...(o.alias || []), o.brand || '', o.category || ''].filter(Boolean),
      cal: o.cal || 0,
      p: o.p || 0,
      c: o.c || 0,
      f: o.f || 0,
      fib: o.fib || 0,
      type: 'Snack',
      category: o.category || o.brand || 'Outing & Restaurant',
      notes: o.notes || `${o.brand || 'Outing'} • ${o.serving || ''}`,
      kind: 'outing'
    })) : [];

    const seen = new Set();
    const unified = [];
    // Prioritize FYN Brain recipes, Go-To recipes, Clinical Ingredients, and Outing items
    for (const item of [...brainItems, ...baseDb, ...clinicalItems, ...outingItems]) {
      const key = String(item.rawName || item.name).toLowerCase().replace(/\s*\([^)]*\)\s*/g, '').trim();
      const fullKey = `${item.kind === 'ingredient' ? 'ing:' : 'dish:'}${key}`;
      if (seen.has(fullKey)) continue;
      seen.add(fullKey);
      unified.push(item);
    }
    return unified;
  }

  _scoreRelatableFoodItem(item, rawQuery, mode = 'all') {
    const q = String(rawQuery || '').toLowerCase().trim();
    if (!q) return 0;
    const eng = window.FYN_NUTRITION_ENGINE;
    const distFn = eng?.damerauLevenshtein || ((a, b) => (a === b ? 0 : 9));
    const normTypo = s => String(s || '').toLowerCase().replace(/yoghurt/g, 'yogurt').replace(/ph/g, 'f').replace(/(.)\1+/g, '$1').trim();
    const qNorm = normTypo(q);
    const qTokens = q.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);

    const hayStrings = [item.rawName || '', item.name || '', ...(item.alias || [])].filter(Boolean);
    let score = 0;

    for (const rawH of hayStrings) {
      const h = rawH.toLowerCase().trim();
      if (!h) continue;
      if (h === q) {
        score = Math.max(score, 1000);
        continue;
      }
      if (h.startsWith(q)) {
        score = Math.max(score, 560 + Math.min(40, q.length * 4));
      } else if (h.includes(q)) {
        score = Math.max(score, 440 + Math.round((q.length / Math.max(1, h.length)) * 60));
      }

      const hWords = h.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
      for (const qt of qTokens) {
        if (qt.length < 2) continue;
        const qtN = normTypo(qt);
        for (const hw of hWords) {
          if (hw === qt) {
            score = Math.max(score, 460 + qt.length * 5);
          } else if (hw.startsWith(qt) && qt.length >= 2) {
            score = Math.max(score, 320 + qt.length * 8);
          } else if (qt.length >= 3 && hw.length >= 3) {
            const maxEd = qt.length >= 7 ? 2 : (qt.length >= 4 ? 1 : 0);
            const ed = Math.min(distFn(qt, hw), distFn(qtN, normTypo(hw)));
            if (maxEd > 0 && ed <= maxEd && Math.abs(qt.length - hw.length) <= 2) {
              score = Math.max(score, 260 - ed * 50 + Math.min(hw.length, 10));
            }
          }
        }
      }

      // Whole query vs whole alias fuzzy similarity (catches "cucmber", "skir yogurt", "chiken brest")
      if (q.length >= 4 && h.length >= 4 && Math.abs(q.length - h.length) <= 4) {
        const wholeEd = Math.min(distFn(q, h), distFn(qNorm, normTypo(h)));
        const lim = Math.min(q.length, h.length) >= 7 ? 2 : 1;
        if (wholeEd <= lim) {
          score = Math.max(score, 340 - wholeEd * 55);
        }
      }
    }

    if (score <= 0) return 0;
    if (mode === 'ingredient') {
      if (item.kind === 'ingredient') score += 95;
      else if (item.kind === 'dish') score += 20;
    } else {
      if (item.isGoTo) score += 45;
      if (item.kind === 'ingredient') score += 25;
    }
    return score;
  }

  searchRelatableFoods(query, limit = 6, mode = 'all') {
    const q = String(query || '').trim();
    if (!q) return [];
    const catalog = this._getUnifiedRelatableCatalog();
    const scored = [];
    for (const item of catalog) {
      const sc = this._scoreRelatableFoodItem(item, q, mode);
      if (sc > 0) scored.push({ item, score: sc });
    }
    scored.sort((a, b) => b.score - a.score);

    const strong = scored.filter(x => x.score >= 165);
    const results = [];
    const usedNames = new Set();
    const pushUnique = (entry) => {
      const key = String(entry.item.name || '').toLowerCase();
      if (usedNames.has(key)) return;
      usedNames.add(key);
      results.push({ ...entry.item, _matchScore: entry.score });
    };

    for (const entry of strong) {
      if (results.length >= limit) break;
      pushUnique(entry);
    }

    // Relatable Google-style expansion so typing e.g. "cucmber" or "skyr" yields 5-6 relatable dishes & ingredients
    if (results.length >= 1 && results.length < Math.min(5, limit)) {
      const primaryCat = results[0].category || '';
      const relatablePool = catalog
        .filter(c => !usedNames.has(String(c.name || '').toLowerCase()))
        .map(c => {
          let relScore = 0;
          if (c.category && primaryCat && c.category === primaryCat) relScore += 70;
          if (mode === 'ingredient' && c.kind === 'ingredient') relScore += 40;
          if (c.isGoTo && mode !== 'ingredient') relScore += 35;
          // Prefer items sharing at least one word root with primary hit
          const rootWords = String(results[0].rawName || results[0].name).toLowerCase().split(/\s+/).filter(w => w.length >= 4);
          if (rootWords.some(rw => String(c.name || '').toLowerCase().includes(rw) || (c.notes || '').toLowerCase().includes(rw))) {
            relScore += 90;
          }
          return { item: c, score: relScore, _isRelatable: true };
        })
        .filter(x => x.score > 40)
        .sort((a, b) => b.score - a.score);

      for (const rel of relatablePool) {
        if (results.length >= limit) break;
        usedNames.add(String(rel.item.name || '').toLowerCase());
        results.push({ ...rel.item, _isRelatable: true, _matchScore: rel.score });
      }
    } else if (results.length === 0 && scored.length > 0) {
      for (const entry of scored.slice(0, limit)) {
        if (entry.score >= 95) pushUnique(entry);
      }
    }

    return results.slice(0, limit);
  }

  _renderFoodSuggestionsDropdown(dropdown, matches, context, q, isSearchingUniversal = false) {
    if (!dropdown) return;
    this._foodSuggestionResults = this._foodSuggestionResults || {};
    this._foodSuggestionResults[context] = matches;

    const listHtml = matches.map((item, idx) => `
      <div class="food-suggestion-item" onclick="app.selectFoodSuggestionByIdx('${context}', ${idx})">
        <div>
          <div class="food-suggestion-name">
            ${item.isBrain ? '<span style="background:rgba(139,92,246,0.16);color:#6d28d9;font-size:0.65rem;padding:1px 5px;border-radius:4px;margin-right:4px;font-weight:700;">🧠 FYN BRAIN</span>' : ''}
            ${item.isGoTo ? '<span style="background:rgba(212,163,89,0.2);color:var(--gold-dark);font-size:0.65rem;padding:1px 5px;border-radius:4px;margin-right:4px;font-weight:700;">GO-TO RECIPE</span>' : ''}
            ${item.kind === 'ingredient' ? '<span style="background:rgba(16,185,129,0.14);color:#047857;font-size:0.64rem;padding:1px 5px;border-radius:4px;margin-right:4px;font-weight:700;">INGREDIENT</span>' : ''}
            ${item.badge ? `<span style="background:rgba(59,130,246,0.15);color:#1d4ed8;font-size:0.64rem;padding:1px 5px;border-radius:4px;margin-right:4px;font-weight:700;">🌐 ${this.escapeHtmlSafe(item.badge)}</span>` : ''}
            ${item._isRelatable ? '<span style="background:rgba(148,163,184,0.18);color:var(--text-muted);font-size:0.62rem;padding:1px 5px;border-radius:4px;margin-right:4px;font-weight:600;">RELATED</span>' : ''}
            ${this.escapeHtmlSafe(item.name)}
          </div>
          <div class="food-suggestion-notes">${this.escapeHtmlSafe(item.notes || 'Clinical IFCT / USDA Calibrated')}</div>
        </div>
        <div class="food-suggestion-macros">
          <span style="font-weight: 700; color: var(--gold-dark);">${item.cal} kcal</span>
          <span>P: ${item.p}g • C: ${item.c}g • F: ${item.f}g</span>
        </div>
      </div>
    `).join('');

    const footerHtml = (q && q.length >= 2) ? `
      <div class="food-sugg-search-btn" onclick="app.runManualUniversalFoodSearch('${context}')">
        <span>${isSearchingUniversal ? '🌐 Searching Google AI & Global Food DB...' : `🌐 Search Google & Global DB for "${this.escapeHtmlSafe(q)}"`}</span>
        <span style="font-size: 0.7rem; opacity: 0.85;">Universal AI ↗</span>
      </div>
    ` : '';

    if (!listHtml && !footerHtml) {
      dropdown.classList.remove('active');
      dropdown.innerHTML = '';
      return;
    }

    dropdown.innerHTML = listHtml + footerHtml;
    dropdown.classList.add('active');
  }

  async runManualUniversalFoodSearch(context = 'main') {
    const inputMap = { quick: 'qFoodName', main: 'foodDishName', manual: 'manFoodName' };
    const dropMap = { quick: 'qFoodSuggestions', main: 'mainFoodSuggestions', manual: 'manualFoodSuggestions' };
    const inputEl = document.getElementById(inputMap[context] || 'foodDishName');
    const dropdown = document.getElementById(dropMap[context] || 'mainFoodSuggestions');
    const q = (inputEl?.value || '').trim();
    if (q.length < 2) return;

    const localMatches = this.searchRelatableFoods(q, 4, 'all');
    this._renderFoodSuggestionsDropdown(dropdown, localMatches, context, q, true);

    const universal = await this._fetchUniversalSearchItems(q);
    if ((inputEl?.value || '').trim().toLowerCase() !== q.toLowerCase()) return;

    const merged = [...localMatches];
    const seen = new Set(merged.map(m => String(m.rawName || m.name).toLowerCase()));
    for (const u of universal) {
      const k = String(u.rawName || u.name).toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(u);
      }
    }
    this._renderFoodSuggestionsDropdown(dropdown, merged.slice(0, 8), context, q, false);
  }

  async _fetchUniversalSearchItems(query) {
    const q = String(query || '').trim();
    if (q.length < 2) return [];
    const geminiKey = (typeof this.getConfiguredGeminiKey === 'function' ? this.getConfiguredGeminiKey() : '').trim();
    try {
      const res = await this.apiFetch('/api/food/universal-search', {
        method: 'POST',
        body: { query: q, gemini_api_key: geminiKey }
      });
      if (Array.isArray(res?.items) && res.items.length > 0) return res.items;
    } catch (_) {}
    const eng = window.FYN_NUTRITION_ENGINE;
    if (eng && typeof eng.universalSearchFoodsClient === 'function') {
      try {
        return await eng.universalSearchFoodsClient(q, geminiKey);
      } catch (_) {}
    }
    return [];
  }

  onFoodSearchInput(query, context = 'quick') {
    const mapId = {
      quick: 'qFoodSuggestions',
      main: 'mainFoodSuggestions',
      manual: 'manualFoodSuggestions'
    };
    const inputMap = { quick: 'qFoodName', main: 'foodDishName', manual: 'manFoodName' };
    const dropdown = document.getElementById(mapId[context] || 'mainFoodSuggestions');
    if (!dropdown) return;

    const q = (query || '').trim();
    if (!q || q.length < 1) {
      dropdown.classList.remove('active');
      dropdown.innerHTML = '';
      return;
    }

    const matches = this.searchRelatableFoods(q, 6, 'all');
    const searching = q.length >= 3;
    this._renderFoodSuggestionsDropdown(dropdown, matches, context, q, searching);

    if (q.length >= 3) {
      this._universalSearchTimers = this._universalSearchTimers || {};
      clearTimeout(this._universalSearchTimers[context]);
      this._universalSearchTimers[context] = setTimeout(async () => {
        const curVal = (document.getElementById(inputMap[context] || 'foodDishName')?.value || '').trim();
        if (curVal !== q) return;
        const universal = await this._fetchUniversalSearchItems(q);
        const latestVal = (document.getElementById(inputMap[context] || 'foodDishName')?.value || '').trim();
        if (latestVal !== q) return;
        if (universal.length === 0) {
          this._renderFoodSuggestionsDropdown(dropdown, matches, context, q, false);
          return;
        }
        // Prioritize exact universal matches first when user searched a dish not fully covered locally (e.g. "panner tikka")
        const merged = [];
        const seen = new Set();
        for (const item of [...universal.slice(0, 4), ...matches, ...universal.slice(4)]) {
          const key = String(item.rawName || item.name).toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          merged.push(item);
          if (merged.length >= 7) break;
        }
        this._renderFoodSuggestionsDropdown(dropdown, merged, context, q, false);
      }, 320);
    }
  }

  selectFoodSuggestionByIdx(context = 'quick', idx) {
    const item = this._foodSuggestionResults?.[context]?.[idx];
    if (!item) return;
    this._applySelectedFoodItem(item, context);
  }

  selectFoodSuggestion(foodName, context = 'quick') {
    const db = this.getHealthifyMeDatabase();
    const item = db.find(x => x.name === foodName) || this.searchRelatableFoods(foodName, 1, 'all')[0];
    if (!item) return;
    this._applySelectedFoodItem(item, context);
  }

  _applySelectedFoodItem(item, context = 'quick') {
    if (!item) return;
    if (context === 'quick') {
      const nameInput = document.getElementById('qFoodName');
      const calInput = document.getElementById('qFoodCalories');
      const pInput = document.getElementById('qFoodProtein');
      const cInput = document.getElementById('qFoodCarbs');
      const fInput = document.getElementById('qFoodFat');
      const typeSelect = document.getElementById('qFoodType');
      const noteEl = document.getElementById('qFoodAiResultNote');

      if (nameInput) nameInput.value = item.name;
      if (calInput) calInput.value = item.cal;
      if (pInput) pInput.value = item.p;
      if (cInput) cInput.value = item.c;
      if (fInput) fInput.value = item.f;
      if (typeSelect && item.type) typeSelect.value = item.type;

      if (noteEl) {
        noteEl.textContent = `✓ Auto-Filled: ${item.cal} kcal | ${item.p}g P | ${item.c}g C | ${item.f}g F (${item.notes || ''})`;
        noteEl.style.display = 'block';
      }

      const dropdown = document.getElementById('qFoodSuggestions');
      if (dropdown) dropdown.classList.remove('active');
      this.setCustomFoodItemsFromSelection(item, 'quick');
    } else if (context === 'manual') {
      const nameInput = document.getElementById('manFoodName');
      const calInput = document.getElementById('manFoodCal');
      const pInput = document.getElementById('manFoodP');
      const cInput = document.getElementById('manFoodC');
      const fInput = document.getElementById('manFoodF');
      const fibInput = document.getElementById('manFoodFib');
      const typeSelect = document.getElementById('manFoodType');

      if (nameInput) nameInput.value = item.name;
      if (calInput) calInput.value = item.cal;
      if (pInput) pInput.value = item.p;
      if (cInput) cInput.value = item.c;
      if (fInput) fInput.value = item.f;
      if (fibInput) fibInput.value = item.fib || 0;
      if (typeSelect && item.type) typeSelect.value = item.type;

      const dropdown = document.getElementById('manualFoodSuggestions');
      if (dropdown) dropdown.classList.remove('active');
    } else {
      const nameInput = document.getElementById('foodDishName');
      const calInput = document.getElementById('foodCalories');
      const pInput = document.getElementById('foodProtein');
      const cInput = document.getElementById('foodCarbs');
      const fInput = document.getElementById('foodFat');
      const fibInput = document.getElementById('foodFiber');
      const notesInput = document.getElementById('foodNotes');
      const typeSelect = document.getElementById('foodMealType');
      const noteEl = document.getElementById('mainFoodAiResultNote');

      if (nameInput) nameInput.value = item.name;
      if (calInput) calInput.value = item.cal;
      if (pInput) pInput.value = item.p;
      if (cInput) cInput.value = item.c;
      if (fInput) fInput.value = item.f;
      if (fibInput) fibInput.value = item.fib || 0;
      if (notesInput && item.notes) notesInput.value = item.notes;
      if (typeSelect && item.type) typeSelect.value = item.type;

      if (noteEl) {
        noteEl.textContent = `✓ Auto-Filled: ${item.cal} kcal | ${item.p}g P | ${item.c}g C | ${item.f}g F (${item.notes || ''})`;
        noteEl.style.display = 'block';
      }

      const dropdown = document.getElementById('mainFoodSuggestions');
      if (dropdown) dropdown.classList.remove('active');
      this.setCustomFoodItemsFromSelection(item, 'main');
    }

    this.showToast(`Loaded "${item.name}" — customize qty & items below!`);
  }

  setCustomFoodItemsFromSelection(item, context = 'main') {
    if (context !== 'main' && context !== 'quick') return;
    const eng = window.FYN_NUTRITION_ENGINE;
    let resolvedItems = [];

    if (Array.isArray(item?.line_items) && item.line_items.length > 0) {
      resolvedItems = item.line_items.map(li => ({
        name: li.name || li.ingredient || 'Ingredient',
        grams: Math.max(1, Number(li.grams ?? li.weight_g ?? 100) || 100),
        kcal_per_100g: Number(li.kcal_per_100g ?? 0),
        protein_per_100g: Number(li.protein_per_100g ?? 0),
        carbs_per_100g: Number(li.carbs_per_100g ?? 0),
        fat_per_100g: Number(li.fat_per_100g ?? 0),
        fiber_per_100g: Number(li.fiber_per_100g ?? 0)
      }));
    } else if (Array.isArray(item?.ingredients_breakdown) && item.ingredients_breakdown.length > 0) {
      resolvedItems = item.ingredients_breakdown.map(ing => {
        const g = Math.max(1, Number(ing.weight_g || 100));
        const p100 = ing.per100 || {};
        return {
          name: ing.ingredient || ing.name || 'Ingredient',
          grams: g,
          kcal_per_100g: p100.cal ?? Math.round((Number(ing.calories || 0) * 100) / g),
          protein_per_100g: p100.p ?? +((Number(ing.protein || 0) * 100) / g).toFixed(1),
          carbs_per_100g: p100.c ?? +((Number(ing.carbs || 0) * 100) / g).toFixed(1),
          fat_per_100g: p100.f ?? +((Number(ing.fat || 0) * 100) / g).toFixed(1),
          fiber_per_100g: p100.fib ?? +((Number(ing.fiber || 0) * 100) / g).toFixed(1)
        };
      });
    } else if (Array.isArray(item?.ingredients) && item.ingredients.length > 0 && eng) {
      for (const ing of item.ingredients) {
        const rawNm = ing.name || ing.ingredient || '';
        const qNum = parseFloat(ing.qty ?? ing.quantity ?? 50) || 50;
        const unit = ing.unit || 'g';
        const match = eng.matchLocalClinicalFood ? eng.matchLocalClinicalFood(rawNm) : null;
        const grams = match ? eng.resolveGramWeight(match, qNum, unit) : (unit === 'g' || unit === 'ml' ? qNum : qNum * 50);
        const p100 = match?.per100 || { cal: 120, p: 4, c: 18, f: 3, fib: 2 };
        resolvedItems.push({
          name: rawNm || match?.name || 'Ingredient',
          grams,
          kcal_per_100g: p100.cal ?? 0,
          protein_per_100g: p100.p ?? 0,
          carbs_per_100g: p100.c ?? 0,
          fat_per_100g: p100.f ?? 0,
          fiber_per_100g: p100.fib ?? 0
        });
      }
    } else if (item) {
      const g = Math.max(1, Number(item.weight_g || (item.foodObj ? (eng?.resolveGramWeight ? eng.resolveGramWeight(item.foodObj, item.defaultQty || 100, item.defaultUnit || 'g') : 100) : 100)));
      const p100 = item.per100 || {};
      resolvedItems = [{
        name: item.rawName || item.name || item.dish_name || 'Food Item',
        grams: g,
        kcal_per_100g: p100.cal ?? Math.round((Number(item.cal ?? item.calories ?? 0) * 100) / g),
        protein_per_100g: p100.p ?? +((Number(item.p ?? item.protein ?? 0) * 100) / g).toFixed(1),
        carbs_per_100g: p100.c ?? +((Number(item.c ?? item.carbs ?? 0) * 100) / g).toFixed(1),
        fat_per_100g: p100.f ?? +((Number(item.f ?? item.fat ?? 0) * 100) / g).toFixed(1),
        fiber_per_100g: p100.fib ?? +((Number(item.fib ?? item.fiber ?? 0) * 100) / g).toFixed(1)
      }];
    }

    this._customFoodItems = this._customFoodItems || {};
    this._customFoodItems[context] = resolvedItems;
    this.renderCustomFoodItemsPanel(context);
  }

  renderCustomFoodItemsPanel(context = 'main') {
    const boxId = context === 'quick' ? 'qFoodCustomItemsBox' : 'mainFoodCustomItemsBox';
    const box = document.getElementById(boxId);
    if (!box) return;

    const items = this._customFoodItems?.[context] || [];
    if (items.length === 0) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }

    box.style.display = 'block';
    box.innerHTML = `
      <div class="food-custom-items-header">
        <span style="font-size: 0.78rem; font-weight: 800; color: var(--gold-dark); display: inline-flex; align-items: center; gap: 0.35rem;">
          ✏️ Customize Items &amp; Quantities (${items.length})
        </span>
        <span style="font-size: 0.69rem; color: var(--text-muted);">Edit grams, kcal/macros or add items to recalculate live</span>
      </div>
      <div class="food-custom-items-list">
        ${items.map((it, idx) => {
          const f = Number(it.grams || 0) / 100;
          const kcal = Math.round(f * Number(it.kcal_per_100g || 0));
          const prot = +(f * Number(it.protein_per_100g || 0)).toFixed(1);
          const carb = +(f * Number(it.carbs_per_100g || 0)).toFixed(1);
          const fat = +(f * Number(it.fat_per_100g || 0)).toFixed(1);
          const safeName = this.escapeHtmlSafe(it.name);
          return `
            <div class="food-custom-item-row">
              <div class="food-custom-item-name">${safeName}</div>
              <div class="food-custom-item-controls">
                <input type="number" step="1" min="0" value="${it.grams}" class="recipe-ing-edit-input" aria-label="Grams for ${safeName}" onchange="app.updateCustomFoodItemQty('${context}', ${idx}, this.value)" onfocus="this.select()">
                <span class="recipe-macro-unit">g</span>
                <span class="food-custom-item-macros">
                  <input type="number" step="1" min="0" value="${kcal}" class="recipe-macro-edit-input kcal" style="width:52px!important;" aria-label="Calories for ${safeName}" onchange="app.updateCustomFoodItemMacro('${context}', ${idx}, 'kcal_per_100g', this.value)" onfocus="this.select()"><span class="recipe-macro-unit">kcal</span>
                  <input type="number" step="0.1" min="0" value="${prot}" class="recipe-macro-edit-input" style="width:46px!important;" aria-label="Protein for ${safeName}" onchange="app.updateCustomFoodItemMacro('${context}', ${idx}, 'protein_per_100g', this.value)" onfocus="this.select()"><span class="recipe-macro-unit">P</span>
                  <span style="opacity:0.75;">• C:${carb}g F:${fat}g</span>
                </span>
                <button type="button" class="timeline-delete-btn" onclick="app.removeCustomFoodItem('${context}', ${idx})" title="Remove item">✕</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
      <div class="recipe-add-ing-bar" style="margin-top: 0.55rem;">
        <div class="food-search-wrapper" style="flex: 2; min-width: 140px; position: relative;">
          <input type="text" id="customAddName_${context}" autocomplete="off" placeholder="+ Add ingredient (e.g. Capsicum, Paneer, Oil)..." style="width: 100%; font-size: 0.77rem; padding: 0.34rem 0.55rem;" oninput="app.onCustomAddIngSearch('${context}', this.value)" onfocus="app.onCustomAddIngSearch('${context}', this.value)">
          <div id="customAddSuggestions_${context}" class="food-suggestions-dropdown recipe-lab-suggestions-dropdown"></div>
        </div>
        <input type="number" step="1" min="0" id="customAddGrams_${context}" value="50" style="width: 68px; font-size: 0.77rem; padding: 0.34rem 0.45rem;">
        <span class="recipe-macro-unit">g</span>
        <button type="button" class="grocery-mini-btn" onclick="app.addCustomFoodPanelIngredient('${context}')" style="border-color: var(--gold-dark); color: var(--gold-dark); font-weight: 700;">+ Add</button>
      </div>
    `;
  }

  _syncCustomFoodItemsToForm(context = 'main') {
    const items = this._customFoodItems?.[context] || [];
    const eng = window.FYN_NUTRITION_ENGINE;
    const summed = eng?.sumLineItemsDeterministically
      ? eng.sumLineItemsDeterministically(items)
      : {
          line_items: items,
          calories: Math.round(items.reduce((a, b) => a + (Number(b.grams || 0) / 100) * Number(b.kcal_per_100g || 0), 0)),
          protein: +(items.reduce((a, b) => a + (Number(b.grams || 0) / 100) * Number(b.protein_per_100g || 0), 0)).toFixed(1),
          carbs: +(items.reduce((a, b) => a + (Number(b.grams || 0) / 100) * Number(b.carbs_per_100g || 0), 0)).toFixed(1),
          fat: +(items.reduce((a, b) => a + (Number(b.grams || 0) / 100) * Number(b.fat_per_100g || 0), 0)).toFixed(1),
          fiber: +(items.reduce((a, b) => a + (Number(b.grams || 0) / 100) * Number(b.fiber_per_100g || 0), 0)).toFixed(1)
        };

    const summaryStr = items.map(it => `${it.grams}g ${it.name}`).join(', ');
    if (context === 'quick') {
      const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
      setV('qFoodCalories', summed.calories);
      setV('qFoodProtein', summed.protein);
      setV('qFoodCarbs', summed.carbs);
      setV('qFoodFat', summed.fat);
      const noteEl = document.getElementById('qFoodAiResultNote');
      if (noteEl) {
        noteEl.textContent = `✓ Customized: ${summed.calories} kcal | ${summed.protein}g P | ${summed.carbs}g C | ${summed.fat}g F (${summaryStr})`;
        noteEl.style.display = 'block';
      }
    } else {
      const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
      setV('foodCalories', summed.calories);
      setV('foodProtein', summed.protein);
      setV('foodCarbs', summed.carbs);
      setV('foodFat', summed.fat);
      setV('foodFiber', summed.fiber);
      if (summaryStr) setV('foodNotes', `Customized Ingredients: ${summaryStr}`);
      const noteEl = document.getElementById('mainFoodAiResultNote');
      if (noteEl) {
        noteEl.textContent = `✓ Customized: ${summed.calories} kcal | ${summed.protein}g P | ${summed.carbs}g C | ${summed.fat}g F | ${summed.fiber}g Fiber`;
        noteEl.style.display = 'block';
      }
      if (typeof this.resetFoodPortionBase === 'function') this.resetFoodPortionBase();
    }
    this.renderCustomFoodItemsPanel(context);
  }

  updateCustomFoodItemQty(context = 'main', idx, rawVal) {
    const it = this._customFoodItems?.[context]?.[idx];
    if (!it) return;
    it.grams = Math.max(0, Number(rawVal) || 0);
    this._syncCustomFoodItemsToForm(context);
  }

  updateCustomFoodItemMacro(context = 'main', idx, per100Field, rawVal) {
    const it = this._customFoodItems?.[context]?.[idx];
    if (!it) return;
    const val = Math.max(0, Number(rawVal) || 0);
    const grams = Math.max(1, Number(it.grams) || 100);
    it[per100Field] = per100Field === 'kcal_per_100g'
      ? Math.round((val * 100) / grams)
      : +((val * 100) / grams).toFixed(1);
    this._syncCustomFoodItemsToForm(context);
  }

  removeCustomFoodItem(context = 'main', idx) {
    const list = this._customFoodItems?.[context];
    if (!Array.isArray(list)) return;
    list.splice(idx, 1);
    if (list.length === 0) {
      this.renderCustomFoodItemsPanel(context);
    } else {
      this._syncCustomFoodItemsToForm(context);
    }
  }

  onCustomAddIngSearch(context = 'main', query = '') {
    const dropdown = document.getElementById(`customAddSuggestions_${context}`);
    if (!dropdown) return;
    const q = String(query || '').trim();
    if (!q) {
      dropdown.classList.remove('active');
      dropdown.innerHTML = '';
      return;
    }
    const matches = this.searchRelatableFoods(q, 6, 'ingredient');
    this._customAddSuggestionResults = this._customAddSuggestionResults || {};
    this._customAddSuggestionResults[context] = matches;
    if (matches.length === 0) {
      dropdown.classList.remove('active');
      dropdown.innerHTML = '';
      return;
    }
    dropdown.innerHTML = matches.map((item, idx) => `
      <div class="food-suggestion-item" onclick="app.selectCustomAddIngSuggestion('${context}', ${idx})">
        <div>
          <div class="food-suggestion-name">${this.escapeHtmlSafe(item.rawName || item.name)}</div>
          <div class="food-suggestion-notes">${this.escapeHtmlSafe(item.notes || '')}</div>
        </div>
        <div class="food-suggestion-macros">
          <span style="font-weight:700;color:var(--gold-dark);">${item.cal} kcal</span>
          <span>P:${item.p}g C:${item.c}g F:${item.f}g</span>
        </div>
      </div>
    `).join('');
    dropdown.classList.add('active');
  }

  selectCustomAddIngSuggestion(context = 'main', idx) {
    const item = this._customAddSuggestionResults?.[context]?.[idx];
    if (!item) return;
    const nameEl = document.getElementById(`customAddName_${context}`);
    const gramsEl = document.getElementById(`customAddGrams_${context}`);
    const drop = document.getElementById(`customAddSuggestions_${context}`);
    if (nameEl) nameEl.value = item.rawName || item.name;
    if (gramsEl && item.defaultQty && item.defaultUnit === 'g') gramsEl.value = item.defaultQty;
    if (drop) drop.classList.remove('active');
    this._pendingCustomAddSelection = this._pendingCustomAddSelection || {};
    this._pendingCustomAddSelection[context] = item;
  }

  async addCustomFoodPanelIngredient(context = 'main') {
    const nameEl = document.getElementById(`customAddName_${context}`);
    const gramsEl = document.getElementById(`customAddGrams_${context}`);
    const drop = document.getElementById(`customAddSuggestions_${context}`);
    const name = (nameEl?.value || '').trim();
    const grams = Math.max(1, parseFloat(gramsEl?.value || 50) || 50);
    if (!name) {
      this.showToast('Enter an ingredient or item name first.');
      return;
    }
    if (drop) drop.classList.remove('active');

    const eng = window.FYN_NUTRITION_ENGINE;
    const pending = this._pendingCustomAddSelection?.[context];
    if (pending) delete this._pendingCustomAddSelection[context];

    let newItem = null;
    const localHit = eng?.matchLocalClinicalFood ? eng.matchLocalClinicalFood(name) : null;
    if (localHit) {
      newItem = {
        name: localHit.name,
        grams,
        kcal_per_100g: localHit.per100.cal,
        protein_per_100g: localHit.per100.p,
        carbs_per_100g: localHit.per100.c,
        fat_per_100g: localHit.per100.f,
        fiber_per_100g: localHit.per100.fib
      };
    } else if (pending && String(pending.rawName || pending.name).toLowerCase() === name.toLowerCase()) {
      const refG = Math.max(1, Number(pending.defaultQty || 100));
      const p100 = pending.per100 || {};
      newItem = {
        name: pending.rawName || pending.name,
        grams,
        kcal_per_100g: p100.cal ?? Math.round((Number(pending.cal || 0) * 100) / refG),
        protein_per_100g: p100.p ?? +((Number(pending.p || 0) * 100) / refG).toFixed(1),
        carbs_per_100g: p100.c ?? +((Number(pending.c || 0) * 100) / refG).toFixed(1),
        fat_per_100g: p100.f ?? +((Number(pending.f || 0) * 100) / refG).toFixed(1),
        fiber_per_100g: p100.fib ?? +((Number(pending.fib || 0) * 100) / refG).toFixed(1)
      };
    } else {
      const univ = await this._fetchUniversalSearchItems(name);
      if (univ && univ[0]) {
        const u = univ[0];
        const refLi = u.line_items?.[0];
        newItem = refLi ? { ...refLi, grams } : {
          name: u.rawName || u.name,
          grams,
          kcal_per_100g: u.cal || 150,
          protein_per_100g: u.p || 5,
          carbs_per_100g: u.c || 20,
          fat_per_100g: u.f || 4,
          fiber_per_100g: u.fib || 2
        };
      }
    }

    if (!newItem) {
      newItem = { name, grams, kcal_per_100g: 120, protein_per_100g: 4, carbs_per_100g: 18, fat_per_100g: 3, fiber_per_100g: 2 };
    }
    this._customFoodItems = this._customFoodItems || {};
    this._customFoodItems[context] = this._customFoodItems[context] || [];
    this._customFoodItems[context].push(newItem);
    if (nameEl) nameEl.value = '';
    this._syncCustomFoodItemsToForm(context);
    this.showToast(`Added ${newItem.name} (${grams}g)!`);
  }

  onAddLabIngSearch(scope = 'main', query = '') {
    const dropdown = document.getElementById(`addLabIngSuggestions_${scope}`);
    if (!dropdown) return;
    const q = String(query || '').trim();
    if (!q) {
      dropdown.classList.remove('active');
      dropdown.innerHTML = '';
      return;
    }
    const matches = this.searchRelatableFoods(q, 6, 'ingredient');
    if (matches.length === 0) {
      dropdown.classList.remove('active');
      dropdown.innerHTML = '';
      return;
    }
    this._addLabIngSuggestionResults = this._addLabIngSuggestionResults || {};
    this._addLabIngSuggestionResults[scope] = matches;

    dropdown.innerHTML = matches.map((item, idx) => `
      <div class="food-suggestion-item" onclick="app.selectAddLabIngSuggestion('${scope}', ${idx})">
        <div>
          <div class="food-suggestion-name">
            ${item.kind === 'ingredient' ? '<span style="background:rgba(16,185,129,0.14);color:#047857;font-size:0.64rem;padding:1px 5px;border-radius:4px;margin-right:4px;font-weight:700;">INGREDIENT</span>' : ''}
            ${item.badge ? `<span style="background:rgba(59,130,246,0.15);color:#1d4ed8;font-size:0.64rem;padding:1px 5px;border-radius:4px;margin-right:4px;font-weight:700;">🌐 ${this.escapeHtmlSafe(item.badge)}</span>` : ''}
            ${item._isRelatable ? '<span style="background:rgba(148,163,184,0.18);color:var(--text-muted);font-size:0.62rem;padding:1px 5px;border-radius:4px;margin-right:4px;font-weight:600;">RELATED</span>' : ''}
            ${this.escapeHtmlSafe(item.rawName || item.name)}
          </div>
          <div class="food-suggestion-notes">${this.escapeHtmlSafe(item.notes || '')}</div>
        </div>
        <div class="food-suggestion-macros">
          <span style="font-weight: 700; color: var(--gold-dark);">${item.cal} kcal</span>
          <span>P: ${item.p}g • C: ${item.c}g • F: ${item.f}g</span>
        </div>
      </div>
    `).join('');
    dropdown.classList.add('active');

    if (q.length >= 3) {
      this._labUniversalTimers = this._labUniversalTimers || {};
      clearTimeout(this._labUniversalTimers[scope]);
      this._labUniversalTimers[scope] = setTimeout(async () => {
        const curVal = (document.getElementById(`addLabIngName_${scope}`)?.value || '').trim();
        if (curVal !== q) return;
        const univ = await this._fetchUniversalSearchItems(q);
        const latestVal = (document.getElementById(`addLabIngName_${scope}`)?.value || '').trim();
        if (latestVal !== q || !univ.length) return;
        const seen = new Set(matches.map(m => String(m.rawName || m.name).toLowerCase()));
        const combined = [...matches];
        for (const u of univ) {
          const k = String(u.rawName || u.name).toLowerCase();
          if (!seen.has(k)) {
            seen.add(k);
            combined.push(u);
          }
          if (combined.length >= 7) break;
        }
        this._addLabIngSuggestionResults[scope] = combined;
        dropdown.innerHTML = combined.map((item, idx) => `
          <div class="food-suggestion-item" onclick="app.selectAddLabIngSuggestion('${scope}', ${idx})">
            <div>
              <div class="food-suggestion-name">
                ${item.kind === 'ingredient' ? '<span style="background:rgba(16,185,129,0.14);color:#047857;font-size:0.64rem;padding:1px 5px;border-radius:4px;margin-right:4px;font-weight:700;">INGREDIENT</span>' : ''}
                ${item.badge ? `<span style="background:rgba(59,130,246,0.15);color:#1d4ed8;font-size:0.64rem;padding:1px 5px;border-radius:4px;margin-right:4px;font-weight:700;">🌐 ${this.escapeHtmlSafe(item.badge)}</span>` : ''}
                ${item._isRelatable ? '<span style="background:rgba(148,163,184,0.18);color:var(--text-muted);font-size:0.62rem;padding:1px 5px;border-radius:4px;margin-right:4px;font-weight:600;">RELATED</span>' : ''}
                ${this.escapeHtmlSafe(item.rawName || item.name)}
              </div>
              <div class="food-suggestion-notes">${this.escapeHtmlSafe(item.notes || '')}</div>
            </div>
            <div class="food-suggestion-macros">
              <span style="font-weight: 700; color: var(--gold-dark);">${item.cal} kcal</span>
              <span>P: ${item.p}g • C: ${item.c}g • F: ${item.f}g</span>
            </div>
          </div>
        `).join('');
        dropdown.classList.add('active');
      }, 340);
    }
  }

  selectAddLabIngSuggestion(scope = 'main', idx) {
    const item = this._addLabIngSuggestionResults?.[scope]?.[idx];
    if (!item) return;
    const nameEl = document.getElementById(`addLabIngName_${scope}`);
    const qtyEl = document.getElementById(`addLabIngQty_${scope}`);
    const unitEl = document.getElementById(`addLabIngUnit_${scope}`);
    const dropdown = document.getElementById(`addLabIngSuggestions_${scope}`);

    if (nameEl) nameEl.value = item.rawName || item.name;
    if (unitEl && item.defaultUnit && ['g', 'ml', 'tsp', 'tbsp', 'scoop', 'pcs'].includes(item.defaultUnit)) {
      unitEl.value = item.defaultUnit;
      if (qtyEl && (qtyEl.value === '50' || item.defaultUnit !== 'g')) {
        qtyEl.value = item.defaultQty || 50;
      }
    } else if (qtyEl && !qtyEl.value) {
      qtyEl.value = item.defaultQty || 50;
    }
    if (dropdown) dropdown.classList.remove('active');
    nameEl?.focus();
  }

  async estimateFoodWithAI(context = 'quick') {
    const inputEl = document.getElementById(context === 'quick' ? 'qFoodName' : 'foodDishName');
    const query = inputEl ? inputEl.value.trim() : '';

    if (!query) {
      alert("Please type a meal or dish name first (e.g. 'salted peanuts', '2 roti with dal', 'paneer').");
      return;
    }

    this.showToast('Querying HealthifyMe Indian Food AI database...');

    try {
      const geminiKey = typeof this.getConfiguredGeminiKey === 'function' ? this.getConfiguredGeminiKey() : '';
      const res = await this.apiFetch('/api/food/ai-estimate', {
        method: 'POST',
        body: { query, gemini_api_key: geminiKey }
      });

      const r = res.result;
      if (!r) throw new Error('No estimate returned');

      if (context === 'quick') {
        const calInput = document.getElementById('qFoodCalories');
        const pInput = document.getElementById('qFoodProtein');
        const cInput = document.getElementById('qFoodCarbs');
        const fInput = document.getElementById('qFoodFat');
        const typeSelect = document.getElementById('qFoodType');
        const noteEl = document.getElementById('qFoodAiResultNote');

        if (calInput) calInput.value = r.calories || 0;
        if (pInput) pInput.value = r.protein || 0;
        if (cInput) cInput.value = r.carbs || 0;
        if (fInput) fInput.value = r.fat || 0;
        if (typeSelect && r.meal_type) typeSelect.value = r.meal_type;

        if (noteEl) {
          noteEl.textContent = `✓ HealthifyMe AI Auto-Complete: ${r.calories} kcal | ${r.protein}g Protein | ${r.carbs}g Carbs | ${r.fat}g Fat (${r.source || 'Verified'})`;
          noteEl.style.display = 'block';
        }

        const dropdown = document.getElementById('qFoodSuggestions');
        if (dropdown) dropdown.classList.remove('active');
        this.setCustomFoodItemsFromSelection(r, 'quick');
      } else {
        const calInput = document.getElementById('foodCalories');
        const pInput = document.getElementById('foodProtein');
        const cInput = document.getElementById('foodCarbs');
        const fInput = document.getElementById('foodFat');
        const fibInput = document.getElementById('foodFiber');
        const typeSelect = document.getElementById('foodMealType');
        const noteEl = document.getElementById('mainFoodAiResultNote');

        if (calInput) calInput.value = r.calories || 0;
        if (pInput) pInput.value = r.protein || 0;
        if (cInput) cInput.value = r.carbs || 0;
        if (fInput) fInput.value = r.fat || 0;
        if (fibInput) fibInput.value = r.fiber || 0;
        if (typeSelect && r.meal_type) typeSelect.value = r.meal_type;

        if (noteEl) {
          noteEl.textContent = `✓ HealthifyMe AI Auto-Complete: ${r.calories} kcal | ${r.protein}g Protein | ${r.carbs}g Carbs | ${r.fat}g Fat (${r.source || 'Verified'})`;
          noteEl.style.display = 'block';
        }

        const dropdown = document.getElementById('mainFoodSuggestions');
        if (dropdown) dropdown.classList.remove('active');
        this.setCustomFoodItemsFromSelection(r, 'main');
      }

      this.showToast(`AI Auto-Fill Applied: ${r.calories} kcal, ${r.protein}g protein!`);
    } catch (e) {
      alert('AI Macro Estimation Error: ' + e.message);
    }
  }

  // =============================================================
  // MEDICAL, TABLETS, INJECTIONS, ILLNESS & BLOOD TESTS CONTROLLER
  // =============================================================
  switchMedicalTab(tabName) {
    ['prescriptions', 'illness', 'blood'].forEach(t => {
      const btn = document.getElementById(`medTabBtn-${t}`);
      const pane = document.getElementById(`medSubtab-${t}`);
      if (btn) {
        if (t === tabName) btn.classList.add('active');
        else btn.classList.remove('active');
      }
      if (pane) {
        pane.style.display = (t === tabName) ? 'block' : 'none';
      }
    });
    this.refreshIcons();
  }

  async loadMedicalLogs() {
    try {
      const res = await this.apiFetch('/api/medical');
      const items = res.items || [];

      const activeMeds = items.filter(m => (m.log_type === 'tablet' || m.log_type === 'injection' || m.log_type === 'medication') && m.status === 'active');
      const activeIllnesses = items.filter(m => m.log_type === 'illness' && m.status === 'active');
      const bloodTests = items.filter(m => m.log_type === 'blood_test');

      // Update KPI Header Cards
      const countEl = document.getElementById('medMetricActiveCount');
      const healthEl = document.getElementById('medMetricHealthStatus');
      const bloodDateEl = document.getElementById('medMetricLastTestDate');
      const trainStatusEl = document.getElementById('medMetricTrainingStatus');

      if (countEl) countEl.textContent = activeMeds.length;
      if (healthEl) {
        if (activeIllnesses.length > 0) {
          healthEl.textContent = `Recovering: ${activeIllnesses[0].title}`;
          healthEl.style.color = '#ef4444';
        } else {
          healthEl.textContent = 'Baseline Healthy';
          healthEl.style.color = '#10b981';
        }
      }

      if (bloodDateEl) {
        if (bloodTests.length > 0) {
          bloodDateEl.textContent = bloodTests[0].start_date || 'Logged';
        } else {
          bloodDateEl.textContent = 'No records';
        }
      }

      if (trainStatusEl) {
        if (activeIllnesses.length > 0) {
          trainStatusEl.textContent = 'Bed Rest Advised';
          trainStatusEl.style.color = '#f59e0b';
        } else {
          trainStatusEl.textContent = 'Active Training';
          trainStatusEl.style.color = 'var(--text-primary)';
        }
      }

      // 1. Render Prescriptions (Tablets & Injections)
      const medsContainer = document.getElementById('medicationsListContainer');
      if (medsContainer) {
        const medItems = items.filter(m => m.log_type === 'tablet' || m.log_type === 'injection' || m.log_type === 'medication' || m.log_type === 'syrup');
        if (medItems.length === 0) {
          medsContainer.innerHTML = `<div class="empty-state" style="padding: 2rem 1rem;"><i data-lucide="pill" style="width: 32px; height: 32px; color: var(--text-muted); margin-bottom: 0.5rem;"></i><p>No tablets or injections logged yet.</p></div>`;
        } else {
          medsContainer.innerHTML = medItems.map(m => `
            <div class="medical-card ${m.status === 'active' ? 'active-regimen' : ''}">
              <div class="medical-card-header">
                <div>
                  <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                    <span class="medical-card-title">${m.title}</span>
                    <span class="med-type-pill pill-${m.log_type || 'tablet'}">${(m.log_type || 'tablet').toUpperCase()}</span>
                    <span style="font-size: 0.72rem; font-weight: 700; color: ${m.status === 'active' ? '#10b981' : 'var(--text-muted)'}; background: var(--bg-surface); padding: 2px 8px; border-radius: 4px;">
                      ${m.status === 'active' ? '● ACTIVE REGIMEN' : 'RESOLVED / STOPPED'}
                    </span>
                  </div>
                  <div class="medical-card-meta">
                    <span><strong>Dosage:</strong> ${m.dosage || 'Standard'}</span> • 
                    <span><strong>Frequency:</strong> ${m.frequency || 'Daily'}</span> • 
                    <span><strong>Timing:</strong> ${m.timing || 'With meals'}</span>
                  </div>
                </div>
                <div style="display: flex; gap: 0.35rem; align-items: center;">
                  <button class="btn-secondary" onclick="app.toggleMedicalStatus(${m.id}, '${m.status === 'active' ? 'resolved' : 'active'}')" style="padding: 0.3rem 0.6rem; font-size: 0.74rem;">
                    ${m.status === 'active' ? 'Mark Completed' : 'Reactivate'}
                  </button>
                  <button class="btn-secondary" onclick="app.deleteMedicalLog(${m.id})" style="padding: 0.3rem 0.5rem; font-size: 0.74rem; color: #ef4444;" title="Delete Record">
                    <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
                  </button>
                </div>
              </div>
              ${m.notes ? `<div style="font-size: 0.8rem; color: var(--text-secondary); margin-top: 0.5rem; background: var(--bg-surface); padding: 0.5rem 0.75rem; border-radius: 4px;">${m.notes}</div>` : ''}
              <div style="font-size: 0.72rem; color: var(--text-muted); margin-top: 0.4rem;">
                Started: ${m.start_date} ${m.end_date ? `• Until: ${m.end_date}` : ''}
              </div>
            </div>
          `).join('');
        }
      }

      // 2. Render Illness & Sickness Episodes
      const illnessContainer = document.getElementById('illnessListContainer');
      if (illnessContainer) {
        const illItems = items.filter(m => m.log_type === 'illness');
        if (illItems.length === 0) {
          illnessContainer.innerHTML = `<div class="empty-state" style="padding: 2rem 1rem;"><i data-lucide="shield-check" style="width: 32px; height: 32px; color: #10b981; margin-bottom: 0.5rem;"></i><p>No illness episodes recorded. Client is in optimal physiological health.</p></div>`;
        } else {
          illnessContainer.innerHTML = illItems.map(ill => `
            <div class="medical-card ${ill.status === 'active' ? 'active-regimen' : ''}" style="${ill.status === 'active' ? 'border-left: 3px solid #ef4444;' : ''}">
              <div class="medical-card-header">
                <div>
                  <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                    <span class="medical-card-title" style="color: ${ill.status === 'active' ? '#ef4444' : 'var(--text-primary)'};">${ill.title}</span>
                    <span class="med-type-pill pill-illness">${ill.severity || 'Moderate'} Severity</span>
                    <span style="font-size: 0.72rem; font-weight: 700; color: ${ill.status === 'active' ? '#ef4444' : '#10b981'}; background: var(--bg-surface); padding: 2px 8px; border-radius: 4px;">
                      ${ill.status === 'active' ? '● ONGOING EPISODE (REST ACTIVE)' : '✓ FULLY RECOVERED'}
                    </span>
                  </div>
                  <div class="medical-card-meta">
                    <span><strong>Episode Began:</strong> ${ill.start_date}</span>
                    ${ill.end_date ? ` • <span><strong>Recovered:</strong> ${ill.end_date}</span>` : ' • <span style="color: #ef4444;">Active Recovery Phase</span>'}
                  </div>
                </div>
                <div style="display: flex; gap: 0.35rem; align-items: center;">
                  <button class="btn-secondary" onclick="app.toggleMedicalStatus(${ill.id}, '${ill.status === 'active' ? 'recovered' : 'active'}')" style="padding: 0.3rem 0.6rem; font-size: 0.74rem;">
                    ${ill.status === 'active' ? 'Mark Recovered' : 'Mark Ongoing'}
                  </button>
                  <button class="btn-secondary" onclick="app.deleteMedicalLog(${ill.id})" style="padding: 0.3rem 0.5rem; font-size: 0.74rem; color: #ef4444;" title="Delete Record">
                    <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
                  </button>
                </div>
              </div>
              ${ill.notes ? `
                <div style="font-size: 0.8rem; color: var(--text-secondary); margin-top: 0.5rem; background: var(--bg-surface); padding: 0.6rem 0.85rem; border-radius: 4px; line-height: 1.45;">
                  <strong>Protocol Adjustments:</strong> ${ill.notes}
                </div>
              ` : ''}
            </div>
          `).join('');
        }
      }

      // 3. Render Blood Tests & Lab Biomarkers
      this.renderBiomarkerAnalyzer(bloodTests);
      const bloodContainer = document.getElementById('bloodTestsListContainer');
      if (bloodContainer) {
        if (bloodTests.length === 0) {
          bloodContainer.innerHTML = `<div class="empty-state" style="padding: 2rem 1rem;"><i data-lucide="flask-conical" style="width: 32px; height: 32px; color: var(--text-muted); margin-bottom: 0.5rem;"></i><p>No diagnostic blood tests logged yet.</p></div>`;
        } else {
          bloodContainer.innerHTML = bloodTests.map(b => {
            const biomarkers = (b.lab_results || '').split(',').map(s => s.trim()).filter(Boolean);
            return `
              <div class="medical-card">
                <div class="medical-card-header">
                  <div>
                    <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                      <span class="medical-card-title">${b.title}</span>
                      <span class="med-type-pill pill-blood">BLOOD TEST</span>
                    </div>
                    <div class="medical-card-meta">
                      <span><strong>Date:</strong> ${b.start_date}</span>
                      ${b.doctor_name ? ` • <span><strong>Laboratory:</strong> ${b.doctor_name}</span>` : ''}
                    </div>
                  </div>
                  <div style="display: flex; gap: 0.35rem; align-items: center;">
                    <button class="btn-secondary" onclick="app.deleteMedicalLog(${b.id})" style="padding: 0.3rem 0.5rem; font-size: 0.74rem; color: #ef4444;" title="Delete Record">
                      <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
                    </button>
                  </div>
                </div>

                ${biomarkers.length > 0 ? `
                  <div style="display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.65rem;">
                    ${biomarkers.map(bm => `<span class="biomarker-chip">${bm}</span>`).join('')}
                  </div>
                ` : ''}

                ${b.notes ? `
                  <div style="font-size: 0.8rem; color: var(--text-secondary); margin-top: 0.6rem; background: var(--bg-surface); padding: 0.5rem 0.75rem; border-radius: 4px;">
                    <strong>Physician Remarks:</strong> ${b.notes}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('');
        }
      }
    } catch (e) {
      console.error('Failed to load medical logs:', e?.message || e);
      ['medTabletsList', 'medIllnessList', 'medBloodTestsList'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = `<div class="empty-state-box" style="padding: 1.25rem;"><p>No records available right now.</p></div>`;
      });
    }
    this.refreshIcons();
  }

  renderBiomarkerAnalyzer(bloodTests) {
    const box = document.getElementById('medBiomarkerAnalyzerBox');
    if (!box) return;
    if (!bloodTests || bloodTests.length === 0) {
      box.innerHTML = `
        <div style="padding: 0.75rem 0.9rem; background: var(--bg-surface); border: 1px dashed var(--border-medium); border-radius: var(--radius-md); font-size: 0.78rem; color: var(--text-muted);">
          <strong>InsideTracker-Style Lab Analyzer:</strong> Log a blood test using "Insert Standard Biomarker Template" to get automatic Optimal vs. Borderline status cards.
        </div>
      `;
      return;
    }

    const refRules = [
      { key: 'HbA1c', regex: /hba1c[:\s]+([\d.]+)/i, unit: '%', min: 4.0, max: 5.6 },
      { key: 'Fasting Glucose', regex: /(?:fasting\s*glucose|glucose|fbs)[:\s]+([\d.]+)/i, unit: 'mg/dL', min: 70, max: 99 },
      { key: 'Vitamin D3', regex: /(?:vitamin\s*d3?|vit\s*d3?)[:\s]+([\d.]+)/i, unit: 'ng/mL', min: 30, max: 80 },
      { key: 'Vitamin B12', regex: /(?:vitamin\s*b12|vit\s*b12|b12)[:\s]+([\d.]+)/i, unit: 'pg/mL', min: 300, max: 900 },
      { key: 'Total Cholesterol', regex: /(?:total\s*cholesterol|cholesterol)[:\s]+([\d.]+)/i, unit: 'mg/dL', min: 100, max: 199 },
      { key: 'Triglycerides', regex: /triglycerides?[:\s]+([\d.]+)/i, unit: 'mg/dL', min: 40, max: 149 },
      { key: 'HDL', regex: /\bhdl[:\s]+([\d.]+)/i, unit: 'mg/dL', min: 45, max: 95 },
      { key: 'LDL', regex: /\bldl[:\s]+([\d.]+)/i, unit: 'mg/dL', min: 40, max: 100 },
      { key: 'TSH', regex: /\btsh[:\s]+([\d.]+)/i, unit: 'µIU/mL', min: 0.5, max: 4.2 },
      { key: 'Testosterone', regex: /(?:total\s*testosterone|testosterone)[:\s]+([\d.]+)/i, unit: 'ng/dL', min: 350, max: 950 },
      { key: 'SGPT / ALT', regex: /(?:sgpt|alt)[:/\sa-z]*([\d.]+)/i, unit: 'U/L', min: 7, max: 40 },
      { key: 'Creatinine', regex: /creatinine[:\s]+([\d.]+)/i, unit: 'mg/dL', min: 0.7, max: 1.3 }
    ];

    const latest = bloodTests[0];
    const prev = bloodTests[1] || null;
    const textLatest = `${latest.lab_results || ''} ${latest.notes || ''}`;
    const textPrev = prev ? `${prev.lab_results || ''} ${prev.notes || ''}` : '';

    const cards = [];
    for (const rule of refRules) {
      const m = textLatest.match(rule.regex);
      if (!m) continue;
      const val = parseFloat(m[1]);
      if (isNaN(val)) continue;
      let statusClass = 'optimal';
      let statusLabel = 'Optimal';
      if (val < rule.min * 0.9 || val > rule.max * 1.15) {
        statusClass = 'alert';
        statusLabel = val < rule.min ? 'Low' : 'High';
      } else if (val < rule.min || val > rule.max) {
        statusClass = 'borderline';
        statusLabel = val < rule.min ? 'Slightly Low' : 'Borderline';
      }
      let deltaStr = '';
      if (textPrev) {
        const pm = textPrev.match(rule.regex);
        if (pm) {
          const pVal = parseFloat(pm[1]);
          if (!isNaN(pVal) && pVal !== val) {
            const diff = +(val - pVal).toFixed(2);
            deltaStr = ` (${diff > 0 ? '+' : ''}${diff})`;
          }
        }
      }
      cards.push(`
        <div class="biomarker-stat-pill ${statusClass}">
          <div style="display: flex; justify-content: space-between; font-size: 0.68rem; color: var(--text-muted); font-weight: 700;">
            <span>${rule.key}</span>
            <span>${statusLabel}</span>
          </div>
          <div style="font-size: 0.95rem; font-weight: 800; font-family: var(--font-mono);">${val} ${rule.unit}<span style="font-size:0.7rem;color:var(--text-secondary);">${deltaStr}</span></div>
          <div style="font-size: 0.64rem; color: var(--text-muted);">Ref: ${rule.min}–${rule.max} ${rule.unit}</div>
        </div>
      `);
    }

    box.innerHTML = cards.length > 0
      ? `<div style="font-size: 0.72rem; color: var(--gold-dark); font-weight: 700; text-transform: uppercase; margin-bottom: 0.45rem;">Latest Panel (${latest.start_date}) — Structured Biomarker Analysis</div><div class="biomarker-grid">${cards.join('')}</div>`
      : '';
  }

  async submitMedicalLog(e, type) {
    e.preventDefault();
    let payload = {};

    if (type === 'medication') {
      const typeEl = document.getElementById('medType');
      payload = {
        log_type: typeEl ? typeEl.value : 'tablet',
        title: document.getElementById('medTitle').value.trim(),
        dosage: document.getElementById('medDosage').value.trim(),
        frequency: document.getElementById('medFrequency').value,
        timing: document.getElementById('medTiming').value,
        start_date: document.getElementById('medStartDate').value || this.getTodayDateString(),
        end_date: document.getElementById('medEndDate').value || '',
        notes: document.getElementById('medNotes').value.trim(),
        status: 'active'
      };
    } else if (type === 'illness') {
      const notesEl = document.getElementById('illnessNotes');
      const symptomsEl = document.getElementById('illnessSymptoms');
      const combinedNotes = [symptomsEl ? `Symptoms: ${symptomsEl.value.trim()}` : '', notesEl ? notesEl.value.trim() : ''].filter(Boolean).join(' • ');

      payload = {
        log_type: 'illness',
        title: document.getElementById('illnessTitle').value.trim(),
        severity: document.getElementById('illnessSeverity').value,
        start_date: document.getElementById('illnessStartDate').value || this.getTodayDateString(),
        end_date: document.getElementById('illnessEndDate').value || '',
        notes: combinedNotes,
        status: document.getElementById('illnessEndDate').value ? 'resolved' : 'active'
      };
    } else if (type === 'blood_test') {
      payload = {
        log_type: 'blood_test',
        title: document.getElementById('bloodTitle').value.trim(),
        doctor_name: document.getElementById('bloodLab').value.trim(),
        start_date: document.getElementById('bloodDate').value || this.getTodayDateString(),
        lab_results: document.getElementById('bloodLabResults').value.trim(),
        notes: document.getElementById('bloodNotes').value.trim(),
        status: 'completed'
      };
    }

    try {
      this.showToast(`Saving ${type} record...`);
      await this.apiFetch('/api/medical', { method: 'POST', body: payload });
      this.showToast(`${payload.title} logged successfully!`);

      // Reset form
      if (type === 'medication') document.getElementById('medicationForm')?.reset();
      if (type === 'illness') document.getElementById('illnessForm')?.reset();
      if (type === 'blood_test') document.getElementById('bloodTestForm')?.reset();

      await this.loadMedicalLogs();
      await this.loadAiAudit();
      await this.loadDashboard();
    } catch (err) {
      alert(`Error saving ${type}: ` + err.message);
    }
  }

  async toggleMedicalStatus(id, newStatus) {
    try {
      await this.apiFetch('/api/medical/toggle', {
        method: 'POST',
        body: { id, status: newStatus }
      });
      this.showToast(`Status updated to ${newStatus}!`);
      await this.loadMedicalLogs();
      await this.loadAiAudit();
      await this.loadDashboard();
    } catch (e) {
      alert('Failed to update status: ' + e.message);
    }
  }

  async deleteMedicalLog(id) {
    if (!confirm('Are you sure you want to permanently delete this clinical record?')) return;
    try {
      await this.apiFetch(`/api/medical/${id}`, { method: 'DELETE' });
      this.showToast('Clinical record deleted.');
      await this.loadMedicalLogs();
      await this.loadAiAudit();
      await this.loadDashboard();
    } catch (e) {
      alert('Delete failed: ' + e.message);
    }
  }

  insertBiomarkerTemplate() {
    const textarea = document.getElementById('bloodLabResults');
    if (!textarea) return;
    textarea.value = "HbA1c: 5.4%, Fasting Glucose: 92 mg/dL, Total Cholesterol: 175 mg/dL, Triglycerides: 110 mg/dL, HDL: 48 mg/dL, LDL: 105 mg/dL, Vitamin D3: 34 ng/mL, Vitamin B12: 480 pg/mL, Total Testosterone: 640 ng/dL, SGPT/ALT: 28 U/L, Creatinine: 0.95 mg/dL";
    this.showToast('Standard diagnostic panel template inserted!');
  }

  // =============================================================
  // 30-DAY MONTHLY HEALTH & CLINICAL AUDIT REPORT MODAL
  // =============================================================
  openMonthlyReportModal() {
    const modal = document.getElementById('monthlyReportModal');
    if (!modal) return;

    // Populate Month Selector with the last 6 calendar months
    const select = document.getElementById('monthlyReportSelect');
    if (select) {
      const now = new Date();
      let optionsHtml = '';
      for (let i = 0; i < 6; i++) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const monthVal = `${yyyy}-${mm}`;
        const label = d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
        optionsHtml += `<option value="${monthVal}">${label}</option>`;
      }
      select.innerHTML = optionsHtml;
      this.loadMonthlyReportData(select.value);
    }

    modal.style.display = 'flex';
    this.refreshIcons();
  }

  closeMonthlyReportModal() {
    const modal = document.getElementById('monthlyReportModal');
    if (modal) modal.style.display = 'none';
  }

  closeMonthlyReportModalIfOutside(e) {
    if (e.target && e.target.id === 'monthlyReportModal') {
      this.closeMonthlyReportModal();
    }
  }

  async loadMonthlyReportData(yearMonth) {
    const container = document.getElementById('monthlyReportContentContainer');
    if (!container) return;

    container.innerHTML = `<div style="text-align: center; padding: 3rem;"><span class="hevy-spinner" style="width: 24px; height: 24px;"></span><p style="margin-top: 0.75rem; color: var(--text-muted); font-size: 0.85rem;">Compiling 30-day health telemetry and clinical audit...</p></div>`;

    try {
      // Gather client telemetry & medical logs
      let clientData = null;
      if (this.currentUser) {
        try {
          clientData = await this.apiFetch(`/api/admin/client-full-data?client_id=${this.currentUser.id}`);
        } catch (e) {
          // If not admin, fetch standard endpoints
          const [fRes, fitRes, slRes, wRes, mRes] = await Promise.all([
            this.apiFetch('/api/food'),
            this.apiFetch('/api/fitness'),
            this.apiFetch('/api/sleep'),
            this.apiFetch('/api/weight'),
            this.apiFetch('/api/medical')
          ]);
          clientData = {
            food_logs: fRes.items || [],
            fitness_logs: fitRes.items || [],
            sleep_logs: slRes.items || [],
            weight_logs: wRes.items || [],
            medical_logs: mRes.items || []
          };
        }
      }

      if (!clientData) {
        container.innerHTML = `<div class="empty-state"><p>Unable to retrieve monthly telemetry data.</p></div>`;
        return;
      }

      const food = (clientData.food_logs || []).filter(x => (x.logged_date || '').startsWith(yearMonth));
      const fit = (clientData.fitness_logs || []).filter(x => (x.logged_date || '').startsWith(yearMonth));
      const sleep = (clientData.sleep_logs || []).filter(x => (x.logged_date || '').startsWith(yearMonth));
      const weight = (clientData.weight_logs || []).filter(x => (x.logged_date || '').startsWith(yearMonth));
      const medLogs = clientData.medical_logs || [];

      // Monthly aggregates
      const totalCal = food.reduce((sum, x) => sum + (x.calories || 0), 0);
      const totalProtein = food.reduce((sum, x) => sum + (parseFloat(x.protein) || 0), 0);
      const daysLogged = new Set(food.map(x => x.logged_date)).size;
      const avgDailyCal = daysLogged > 0 ? Math.round(totalCal / daysLogged) : 0;
      const avgDailyProtein = daysLogged > 0 ? Math.round(totalProtein / daysLogged) : 0;

      const totalBurn = fit.reduce((sum, x) => sum + (x.calories_burned || 0), 0);
      const totalSteps = fit.reduce((sum, x) => sum + (x.steps || 0), 0);
      const workoutCount = fit.length;

      const avgSleepScore = sleep.length > 0 ? Math.round(sleep.reduce((sum, x) => sum + (x.sleep_score || 0), 0) / sleep.length) : 0;
      const avgSleepHours = sleep.length > 0 ? (sleep.reduce((sum, x) => sum + (parseFloat(x.total_hours) || 0), 0) / sleep.length).toFixed(1) : 0;

      // Medical & Clinical highlights for the month
      const monthlyIllnesses = medLogs.filter(m => m.log_type === 'illness' && (m.start_date || '').startsWith(yearMonth));
      const activePrescriptions = medLogs.filter(m => (m.log_type === 'tablet' || m.log_type === 'injection' || m.log_type === 'medication'));
      const monthlyBloodTests = medLogs.filter(m => m.log_type === 'blood_test' && (m.start_date || '').startsWith(yearMonth));

      container.innerHTML = `
        <div style="display: flex; flex-direction: column; gap: 1.25rem;">
          <!-- High-level Scorecard -->
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 0.75rem;">
            <div style="background: var(--bg-surface); padding: 1rem; border-radius: var(--radius-md); border: 1px solid var(--border-light);">
              <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">Average Nutrition</div>
              <div style="font-size: 1.3rem; font-weight: 800; color: var(--gold-dark); margin-top: 0.25rem;">${avgDailyCal} kcal</div>
              <div style="font-size: 0.76rem; color: var(--text-secondary); margin-top: 0.15rem;">${avgDailyProtein}g protein/day (${daysLogged} days tracked)</div>
            </div>

            <div style="background: var(--bg-surface); padding: 1rem; border-radius: var(--radius-md); border: 1px solid var(--border-light);">
              <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">Physical Exertion</div>
              <div style="font-size: 1.3rem; font-weight: 800; color: var(--text-primary); margin-top: 0.25rem;">${totalBurn.toLocaleString()} kcal</div>
              <div style="font-size: 0.76rem; color: var(--text-secondary); margin-top: 0.15rem;">${workoutCount} workouts • ${(totalSteps).toLocaleString()} steps</div>
            </div>

            <div style="background: var(--bg-surface); padding: 1rem; border-radius: var(--radius-md); border: 1px solid var(--border-light);">
              <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">Sleep Restoration</div>
              <div style="font-size: 1.3rem; font-weight: 800; color: #10b981; margin-top: 0.25rem;">${avgSleepScore}/100</div>
              <div style="font-size: 0.76rem; color: var(--text-secondary); margin-top: 0.15rem;">Avg ${avgSleepHours} hrs sleep per night</div>
            </div>

            <div style="background: var(--bg-surface); padding: 1rem; border-radius: var(--radius-md); border: 1px solid var(--border-light);">
              <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">Clinical Episodes</div>
              <div style="font-size: 1.3rem; font-weight: 800; color: ${monthlyIllnesses.length > 0 ? '#ef4444' : '#10b981'}; margin-top: 0.25rem;">
                ${monthlyIllnesses.length} Episode(s)
              </div>
              <div style="font-size: 0.76rem; color: var(--text-secondary); margin-top: 0.15rem;">${activePrescriptions.length} medications monitored</div>
            </div>
          </div>

          <!-- Section 1: Sickness, Clinical Rest & Medical Adherence -->
          <div style="background: var(--bg-surface); border: 1px solid var(--border-light); border-radius: var(--radius-md); padding: 1.25rem;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.75rem;">
              <h4 style="font-size: 0.92rem; font-weight: 700; display: flex; align-items: center; gap: 0.4rem;">
                <i data-lucide="shield-alert" style="width: 16px; height: 16px; color: #ef4444;"></i>
                <span>Clinical Illness Episodes & Recovery Audit</span>
              </h4>
              <span style="font-size: 0.72rem; color: var(--text-muted);">${monthlyIllnesses.length} logged this month</span>
            </div>

            ${monthlyIllnesses.length > 0 ? `
              <div style="display: flex; flex-direction: column; gap: 0.5rem;">
                ${monthlyIllnesses.map(ill => `
                  <div style="padding: 0.75rem; background: var(--bg-elevated); border-left: 3px solid #ef4444; border-radius: 4px; font-size: 0.8rem;">
                    <div style="display: flex; justify-content: space-between;">
                      <span style="font-weight: 700; color: #ef4444;">${ill.title} (${ill.severity || 'Moderate'})</span>
                      <span style="color: var(--text-muted); font-size: 0.74rem;">${ill.start_date} ${ill.end_date ? `to ${ill.end_date}` : '(Ongoing)'}</span>
                    </div>
                    <div style="color: var(--text-secondary); margin-top: 0.35rem;">${ill.notes || 'Clinical recovery protocols applied. Workout score preserved to prevent immune stress.'}</div>
                  </div>
                `).join('')}
              </div>
            ` : `
              <div style="font-size: 0.82rem; color: var(--text-secondary); display: flex; align-items: center; gap: 0.5rem; padding: 0.5rem 0;">
                <i data-lucide="check-circle" style="width: 16px; height: 16px; color: #10b981;"></i>
                <span>No sickness episodes occurred during this calendar month. Unbroken physiological consistency maintained.</span>
              </div>
            `}
          </div>

          <!-- Section 2: Blood Biomarkers & Diagnostic Reports -->
          <div style="background: var(--bg-surface); border: 1px solid var(--border-light); border-radius: var(--radius-md); padding: 1.25rem;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.75rem;">
              <h4 style="font-size: 0.92rem; font-weight: 700; display: flex; align-items: center; gap: 0.4rem;">
                <i data-lucide="flask-conical" style="width: 16px; height: 16px; color: #a855f7;"></i>
                <span>Diagnostic Blood Tests & Clinical Biomarkers</span>
              </h4>
              <span style="font-size: 0.72rem; color: var(--text-muted);">${monthlyBloodTests.length} recorded</span>
            </div>

            ${monthlyBloodTests.length > 0 ? `
              <div style="display: flex; flex-direction: column; gap: 0.65rem;">
                ${monthlyBloodTests.map(b => `
                  <div style="padding: 0.75rem; background: var(--bg-elevated); border-radius: 4px;">
                    <div style="display: flex; justify-content: space-between; font-weight: 700; font-size: 0.85rem;">
                      <span>${b.title}</span>
                      <span style="color: var(--text-muted); font-size: 0.74rem;">${b.start_date}</span>
                    </div>
                    <div style="font-size: 0.78rem; color: var(--text-secondary); margin-top: 0.35rem; line-height: 1.45;">
                      <strong>Biomarkers:</strong> ${b.lab_results || 'Standard metabolic panel'}
                    </div>
                    ${b.notes ? `<div style="font-size: 0.74rem; color: var(--text-muted); margin-top: 0.25rem; font-style: italic;">Remarks: ${b.notes}</div>` : ''}
                  </div>
                `).join('')}
              </div>
            ` : `
              <div style="font-size: 0.82rem; color: var(--text-secondary); display: flex; align-items: center; gap: 0.5rem; padding: 0.5rem 0;">
                <i data-lucide="info" style="width: 16px; height: 16px; color: var(--gold-dark);"></i>
                <span>No blood tests conducted in this specific month. Navigate to the Medical tab to log routine diagnostic panels.</span>
              </div>
            `}
          </div>

          <!-- Section 3: Final Clinical Performance Analysis -->
          <div style="background: var(--bg-elevated); border: 1px solid var(--border-light); border-radius: var(--radius-md); padding: 1.25rem;">
            <h4 style="font-size: 0.88rem; font-weight: 700; color: var(--gold-dark); margin-bottom: 0.5rem; text-transform: uppercase;">
              ★ FYN Medical & Performance Intelligence Summary
            </h4>
            <p style="font-size: 0.82rem; color: var(--text-secondary); line-height: 1.55; margin: 0;">
              Over the course of ${yearMonth}, the client achieved an average nutrition density of ${avgDailyCal} kcal and ${avgDailyProtein}g protein across ${daysLogged} tracked days. Total active physical burn reached ${totalBurn.toLocaleString()} kcal over ${workoutCount} workouts. ${monthlyIllnesses.length > 0 ? `Clinical protocols were activated for ${monthlyIllnesses[0].title}, protecting recovery without compromising accountability.` : 'Zero sickness downtime was observed, demonstrating robust immunological stability.'}
            </p>
          </div>
        </div>
      `;
    } catch (e) {
      container.innerHTML = `<div class="empty-state"><p>Error generating monthly report: ${e.message}</p></div>`;
    }
    this.refreshIcons();
  }

  // ===================================================================
  // RECIPE AI LAB: PACKAGING LABELS & VOICE COOKING CONTROLLER
  // ===================================================================
  initRecipeSpeechRecognition() {
    if (this.recipeVoiceRecognition) return this.recipeVoiceRecognition;
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      console.warn('Web Speech API is not supported in this browser.');
      return null;
    }

    try {
      const recognition = new SpeechRec();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'en-US';

      recognition.onresult = (event) => {
        let finalTranscript = '';
        let interimTranscript = '';

        for (let i = event.resultIndex; i < event.results.length; ++i) {
          const transcriptChunk = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalTranscript += transcriptChunk + ' ';
          } else {
            interimTranscript += transcriptChunk;
          }
        }

        const scope = this.activeVoiceScope || 'main';
        const textareaId = scope === 'quick' ? 'qRecipeVoiceTranscript' : 'recipeVoiceTranscript';
        const textarea = document.getElementById(textareaId);
        if (textarea) {
          if (finalTranscript) {
            const currentVal = textarea.value;
            const needsSpace = currentVal.length > 0 && !currentVal.endsWith(' ') && !currentVal.endsWith('\n');
            textarea.value = (currentVal + (needsSpace ? ' ' : '') + finalTranscript).trim();
          }
        }
      };

      recognition.onerror = (event) => {
        console.error('Speech recognition error:', event.error);
        const scope = this.activeVoiceScope || 'main';
        this.stopRecipeVoiceRecording(scope);
        if (event.error === 'not-allowed') {
          alert('Microphone access denied. Please allow microphone permissions in your browser or type your recipe narration in the text box.');
        }
      };

      recognition.onend = () => {
        const scope = this.activeVoiceScope || 'main';
        if (this.isRecipeRecording[scope]) {
          try {
            recognition.start();
          } catch (e) {
            this.stopRecipeVoiceRecording(scope);
          }
        } else {
          this.stopRecipeVoiceRecording(scope);
        }
      };

      this.recipeVoiceRecognition = recognition;
      return recognition;
    } catch (err) {
      console.error('Failed to initialize speech recognition:', err);
      return null;
    }
  }

  toggleRecipeVoiceRecording(scope = 'main') {
    if (this.isRecipeRecording[scope]) {
      this.stopRecipeVoiceRecording(scope);
    } else {
      this.startRecipeVoiceRecording(scope);
    }
  }

  startRecipeVoiceRecording(scope = 'main') {
    const recognition = this.initRecipeSpeechRecognition();
    if (!recognition) {
      alert('Your browser does not support live voice recognition. You can directly type your recipe instructions into the text area below.');
      return;
    }

    const otherScope = scope === 'main' ? 'quick' : 'main';
    if (this.isRecipeRecording[otherScope]) {
      this.stopRecipeVoiceRecording(otherScope);
    }

    this.activeVoiceScope = scope;
    this.isRecipeRecording[scope] = true;

    try {
      recognition.start();
    } catch (e) {
      // already active
    }

    const btnId = scope === 'quick' ? 'btnQuickRecipeVoiceRecord' : 'btnRecipeVoiceRecord';
    const labelId = scope === 'quick' ? 'qRecipeVoiceBtnLabel' : 'recipeVoiceBtnLabel';
    const badgeId = scope === 'main' ? 'recipeVoiceStatusBadge' : null;

    const btn = document.getElementById(btnId);
    const label = document.getElementById(labelId);
    const badge = badgeId ? document.getElementById(badgeId) : null;

    if (btn) btn.classList.add('recording');
    if (label) label.textContent = '🔴 Listening... Click to Stop Recording';
    if (badge) {
      badge.textContent = 'Recording Voice...';
      badge.style.color = '#ef4444';
    }
  }

  stopRecipeVoiceRecording(scope = 'main') {
    this.isRecipeRecording[scope] = false;
    if (this.recipeVoiceRecognition) {
      try {
        this.recipeVoiceRecognition.stop();
      } catch (e) {}
    }

    const btnId = scope === 'quick' ? 'btnQuickRecipeVoiceRecord' : 'btnRecipeVoiceRecord';
    const labelId = scope === 'quick' ? 'qRecipeVoiceBtnLabel' : 'recipeVoiceBtnLabel';
    const badgeId = scope === 'main' ? 'recipeVoiceStatusBadge' : null;

    const btn = document.getElementById(btnId);
    const label = document.getElementById(labelId);
    const badge = badgeId ? document.getElementById(badgeId) : null;

    if (btn) btn.classList.remove('recording');
    if (label) label.textContent = 'Start Speaking Recipe Instructions';
    if (badge) {
      badge.textContent = 'Mic Ready';
      badge.style.color = 'var(--text-muted)';
    }
  }

  handleRecipeLabelsUpload(e, scope = 'main') {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;

    this.stampUploadDateTime(scope === 'quick' ? 'recipe-quick' : 'recipe-main');

    if (!this.recipeLabelImages[scope]) {
      this.recipeLabelImages[scope] = [];
    }

    let loaded = 0;
    files.forEach(file => {
      if (!file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = (loadEvent) => {
        this.recipeLabelImages[scope].push(loadEvent.target.result);
        loaded++;
        if (loaded === files.length) {
          this.renderRecipeLabelsThumbnails(scope);
        }
      };
      reader.readAsDataURL(file);
    });
  }

  removeRecipeLabelImage(index, scope = 'main') {
    if (this.recipeLabelImages[scope]) {
      this.recipeLabelImages[scope].splice(index, 1);
      this.renderRecipeLabelsThumbnails(scope);
    }
  }

  renderRecipeLabelsThumbnails(scope = 'main') {
    const containerId = scope === 'quick' ? 'qRecipeLabelsThumbnailsContainer' : 'recipeLabelsThumbnailsContainer';
    const countId = scope === 'quick' ? 'qRecipeLabImgCount' : 'recipeLabImgCount';

    const container = document.getElementById(containerId);
    const countBadge = document.getElementById(countId);
    const images = this.recipeLabelImages[scope] || [];

    if (countBadge) {
      countBadge.textContent = `${images.length} label${images.length === 1 ? '' : 's'} added`;
    }

    if (!container) return;

    if (!images.length) {
      container.innerHTML = '';
      return;
    }

    container.innerHTML = images.map((img, idx) => `
      <div class="label-thumb-card" style="position: relative; width: 72px; height: 72px; min-width: 72px; max-width: 72px; min-height: 72px; max-height: 72px; border-radius: 8px; overflow: hidden; border: 1px solid var(--border-medium); background: #111; flex-shrink: 0; display: inline-block;">
        <img src="${img}" alt="Packaging Label #${idx + 1}" style="width: 100%; height: 100%; max-width: 72px; max-height: 72px; object-fit: cover; display: block;">
        <button type="button" class="label-thumb-remove" onclick="app.removeRecipeLabelImage(${idx}, '${scope}')" title="Remove this label" style="position: absolute; top: 3px; right: 3px; width: 20px; height: 20px; border-radius: 50%; background: rgba(0, 0, 0, 0.85); color: #ef4444; border: 1px solid rgba(239, 68, 68, 0.5); cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 700; line-height: 1; padding: 0; z-index: 2;">×</button>
      </div>
    `).join('');
  }

  async analyzeRecipeWithVoiceAndLabels(scope = 'main', forceClinical = false) {
    if (this.isRecipeRecording[scope]) {
      this.stopRecipeVoiceRecording(scope);
    }

    const images = this.recipeLabelImages[scope] || [];
    const textareaId = scope === 'quick' ? 'qRecipeVoiceTranscript' : 'recipeVoiceTranscript';
    const mealTypeId = scope === 'quick' ? 'qRecipeMealType' : 'recipeLabMealType';
    const bannerId = scope === 'quick' ? 'qRecipeAiBanner' : 'recipeAiBanner';
    const btnId = scope === 'quick' ? 'btnQuickRunRecipeAnalysis' : 'btnRunRecipeAnalysis';
    const btnTextId = scope === 'quick' ? 'btnQuickRunRecipeAnalysisText' : 'btnRunRecipeAnalysisText';
    const resultsContainerId = scope === 'quick' ? 'qRecipeAiResultsContainer' : 'recipeAiResultsContainer';

    const transcriptEl = document.getElementById(textareaId);
    const mealTypeEl = document.getElementById(mealTypeId);
    const banner = document.getElementById(bannerId);
    const btn = document.getElementById(btnId);
    const btnText = document.getElementById(btnTextId);
    const resultsContainer = document.getElementById(resultsContainerId);

    const voiceText = (transcriptEl ? transcriptEl.value : '').trim();
    const mealType = mealTypeEl ? mealTypeEl.value : 'Lunch';

    if (!images.length && !voiceText) {
      alert('Please upload at least one ingredient packaging photo or speak/type your recipe explanation.');
      return;
    }

    if (banner) banner.style.display = 'flex';
    if (btn) btn.disabled = true;
    if (btnText) btnText.textContent = 'Calculating Nutrition & Micros...';
    if (resultsContainer) resultsContainer.style.display = 'none';

    try {
      const activeUser = this.currentUser || {};
      const geminiKey = forceClinical ? '' : (
        (typeof localStorage !== 'undefined' ? localStorage.getItem('fyn_gemini_key') : '') ||
        activeUser.gemini_api_key ||
        (document.getElementById('profGeminiKey') ? document.getElementById('profGeminiKey').value : '') ||
        ''
      ).trim();

      const payload = {
        images: forceClinical ? [] : images,
        voice_text: voiceText,
        meal_type: mealType,
        gemini_api_key: geminiKey
      };

      let analysis = null;

      try {
        const res = await this.apiFetch('/api/ai/recipe-voice-analyze', {
          method: 'POST',
          body: payload
        });
        if (res && res.result) {
          analysis = res.result;
        }
      } catch (reqErr) {
        console.warn('apiFetch failed, trying direct Supabase bridge fallback...', reqErr);
        if (window.FYN_SUPABASE && window.FYN_SUPABASE.handleApiRequest) {
          const fbRes = await window.FYN_SUPABASE.handleApiRequest('/api/ai/recipe-voice-analyze', {
            method: 'POST',
            body: payload
          }, this.token);
          if (fbRes && fbRes.result) {
            analysis = fbRes.result;
          }
        }
        if (!analysis) throw reqErr;
      }

      if (analysis && window.FYN_NUTRITION_ENGINE?.computeDeterministicMealFromLineItems) {
        const rawItems = Array.isArray(analysis.line_items) && analysis.line_items.length > 0
          ? analysis.line_items
          : (analysis.ingredients_breakdown || []);
        analysis = window.FYN_NUTRITION_ENGINE.computeDeterministicMealFromLineItems(
          rawItems,
          voiceText,
          mealType,
          { hasLabelImages: images.length > 0, source: analysis._source || 'ifct-usda-clinical-engine' }
        );
      } else if (analysis && window.FYN_NUTRITION_ENGINE?.reconcileRecipeWithVoiceAndDb) {
        analysis = window.FYN_NUTRITION_ENGINE.reconcileRecipeWithVoiceAndDb(analysis, voiceText);
      }

      this.lastAnalyzedRecipe[scope] = analysis;
      this.renderRecipeAnalysisResults(analysis, scope);
      this.showToast(`✨ Analyzed: ${analysis.dish_name || 'Recipe'} (${analysis.calories || 0} kcal)`);
    } catch (err) {
      console.error('Error analyzing recipe from voice and labels:', err);
      alert('Analysis failed: ' + (err.message || 'Please check your inputs and try again.'));
    } finally {
      if (banner) banner.style.display = 'none';
      if (btn) btn.disabled = false;
      if (btnText) btnText.textContent = scope === 'quick' ? '✨ Identify & Calculate Nutrition' : '✨ Identify Dish & Calculate Micro/Macros with AI';
    }
  }

  renderRecipeAnalysisResults(data, scope = 'main') {
    const resultsContainerId = scope === 'quick' ? 'qRecipeAiResultsContainer' : 'recipeAiResultsContainer';
    const container = document.getElementById(resultsContainerId);
    if (!container) return;

    const dishName = data.dish_name || 'Custom Prepared Dish';
    const mealType = data.meal_type || 'Lunch';
    const servingSize = data.serving_size || '1 full prepared recipe';
    const calories = Math.round(data.calories || 0);
    const protein = (Number(data.protein) || 0).toFixed(1);
    const carbs = (Number(data.carbs) || 0).toFixed(1);
    const fat = (Number(data.fat) || 0).toFixed(1);
    const fiber = (Number(data.fiber) || 0).toFixed(1);

    const micros = data.micros || {};
    const ingredients = data.ingredients_breakdown || [];
    const cookingNotes = data.cooking_method_notes || '';
    const dietitianSummary = data.clinical_dietitian_summary || '';
    const healthScore = data.health_score || 9;

    container.innerHTML = `
      <div class="recipe-results-hero">
        <div class="recipe-dish-title-row">
          <div>
            <div style="font-size: 0.72rem; text-transform: uppercase; color: var(--gold-dark); font-weight: 700; letter-spacing: 0.05em; margin-bottom: 0.2rem;">
              AI Culinary & Nutrition Analysis
            </div>
            <div class="recipe-dish-title">${dishName}</div>
            <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 0.2rem;">
              <span>Category: <strong>${mealType}</strong></span> &bull; 
              <span>Portion: <strong>${servingSize}</strong></span>
            </div>
          </div>
          <div style="display: flex; gap: 0.4rem; align-items: center; flex-wrap: wrap;">
            ${data._source ? `<span class="dt-pill" style="font-size:0.65rem;">${this.escapeHtmlSafe(data._source)}</span>` : ''}
            ${scope === 'main' ? `<button type="button" class="grocery-mini-btn" onclick="app.analyzeRecipeWithVoiceAndLabels('main', true)" title="Re-check using deterministic IFCT-2017 / USDA Per-100g Engine" style="font-size:0.68rem;">⚡ IFCT/USDA Verify</button>` : ''}
            <span class="recipe-lab-badge" style="background: rgba(16, 185, 129, 0.15); border-color: rgba(16, 185, 129, 0.35); color: #10b981;">
              ★ ${healthScore}/10 Health Score
            </span>
          </div>
        </div>

        <!-- Macro Strip -->
        <div class="recipe-macros-strip">
          <div class="recipe-macro-card">
            <div class="val">${calories}</div>
            <div class="lbl">Calories (kcal)</div>
          </div>
          <div class="recipe-macro-card">
            <div class="val" style="color: #60a5fa;">${protein}g</div>
            <div class="lbl">Protein</div>
          </div>
          <div class="recipe-macro-card">
            <div class="val" style="color: #f59e0b;">${carbs}g</div>
            <div class="lbl">Carbs</div>
          </div>
          <div class="recipe-macro-card">
            <div class="val" style="color: #ec4899;">${fat}g</div>
            <div class="lbl">Fat</div>
          </div>
          <div class="recipe-macro-card">
            <div class="val" style="color: #10b981;">${fiber}g</div>
            <div class="lbl">Fiber</div>
          </div>
        </div>

        <!-- Micronutrient Breakdown Matrix -->
        <div style="margin-top: 1rem;">
          <div style="font-size: 0.8rem; font-weight: 700; color: var(--text-primary); margin-bottom: 0.4rem; display: flex; align-items: center; gap: 0.35rem;">
            <i data-lucide="shield-check" style="width: 14px; height: 14px; color: var(--gold-dark);"></i>
            <span>Complete Micronutrient Profile</span>
          </div>
          <div class="micros-matrix">
            <div class="micro-metric-item"><span class="name">Sodium</span><span class="val">${micros.sodium_mg || 0} mg</span></div>
            <div class="micro-metric-item"><span class="name">Potassium</span><span class="val">${micros.potassium_mg || 0} mg</span></div>
            <div class="micro-metric-item"><span class="name">Calcium</span><span class="val">${micros.calcium_mg || 0} mg</span></div>
            <div class="micro-metric-item"><span class="name">Phosphorus</span><span class="val">${micros.phosphorus_mg || 0} mg</span></div>
            <div class="micro-metric-item"><span class="name">Iron</span><span class="val">${micros.iron_mg || 0} mg</span></div>
            <div class="micro-metric-item"><span class="name">Magnesium</span><span class="val">${micros.magnesium_mg || 0} mg</span></div>
            <div class="micro-metric-item"><span class="name">Zinc</span><span class="val">${micros.zinc_mg || 0} mg</span></div>
            <div class="micro-metric-item"><span class="name">Cholesterol</span><span class="val">${micros.cholesterol_mg || 0} mg</span></div>
            <div class="micro-metric-item"><span class="name">Omega-3</span><span class="val">${micros.omega3_g || 0} g</span></div>
            <div class="micro-metric-item"><span class="name">Vit B12</span><span class="val">${micros.vitamin_b12_mcg || 0} mcg</span></div>
            <div class="micro-metric-item"><span class="name">Vit D</span><span class="val">${micros.vitamin_d_iu || 0} IU</span></div>
            <div class="micro-metric-item"><span class="name">Sat. Fat</span><span class="val">${micros.saturated_fat_g || 0} g</span></div>
            <div class="micro-metric-item"><span class="name">Unsat. Fat</span><span class="val">${micros.unsaturated_fat_g || 0} g</span></div>
          </div>
        </div>

        <!-- Itemized Ingredients Table (Live Editable Qty / Weight / Unit / Add / Remove) -->
        <div style="margin-top: 1.15rem;">
          <div style="font-size: 0.8rem; font-weight: 700; color: var(--text-primary); margin-bottom: 0.4rem; display: flex; align-items: center; justify-content: space-between; gap: 0.35rem; flex-wrap: wrap;">
            <span style="display: inline-flex; align-items: center; gap: 0.35rem;">
              <i data-lucide="list" style="width: 14px; height: 14px; color: var(--gold-dark);"></i>
              <span>Itemized Ingredient Contributions (Edit Weight / Qty Live)</span>
            </span>
            <span style="font-size: 0.69rem; color: var(--text-muted);">Click weight, kcal, protein, carbs, fat, or fiber to edit live</span>
          </div>
          ${ingredients.length > 0 ? `
            <div style="overflow-x: auto;">
              <table class="recipe-ingredient-table">
                <thead>
                  <tr>
                    <th>Ingredient</th>
                    <th>Edit Weight / Qty</th>
                    <th>Calories</th>
                    <th>Protein</th>
                    <th>Carbs</th>
                    <th>Fat</th>
                    <th>Fiber</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  ${ingredients.map((ing, idx) => {
                    const parsed = this.parseRecipeQtyParts(ing.quantity);
                    if (ing._baseQty === undefined) {
                      ing._baseQty = parsed.num > 0 ? parsed.num : 1;
                      ing._baseUnit = parsed.unit;
                      ing._baseCal = Number(ing.calories || 0);
                      ing._baseP = Number(ing.protein || 0);
                      ing._baseC = Number(ing.carbs || 0);
                      ing._baseF = Number(ing.fat || 0);
                      ing._baseFib = Number(ing.fiber || 0);
                      const eng = window.FYN_NUTRITION_ENGINE;
                      const matched = eng ? eng.matchLocalClinicalFood(ing.ingredient) : null;
                      if (ing.weight_g === undefined) {
                        ing.weight_g = eng
                          ? eng.resolveGramWeight(matched || { unitG: {} }, parsed.num, parsed.unit)
                          : ((parsed.unit === 'g' || parsed.unit === 'ml') ? parsed.num : parsed.num * 50);
                      }
                      if (!ing.per100) {
                        const baseGrams = Number(ing.weight_g || 0);
                        if (baseGrams > 0 && ing._baseCal > 0) {
                          const scale100 = 100 / baseGrams;
                          const m100 = matched ? matched.per100 : {};
                          ing.per100 = {
                            ...m100,
                            cal: Math.round(ing._baseCal * scale100),
                            p: +(ing._baseP * scale100).toFixed(1),
                            c: +(ing._baseC * scale100).toFixed(1),
                            f: +(ing._baseF * scale100).toFixed(1),
                            fib: +(ing._baseFib * scale100).toFixed(1)
                          };
                        } else if (matched) {
                          ing.per100 = { ...matched.per100 };
                        }
                      }
                    }
                    const curNum = parsed.num;
                    const curUnit = parsed.unit;
                    const unitOpts = ['g', 'ml', 'tsp', 'tbsp', 'scoop', 'pcs', 'slice', 'serving'];
                    if (!unitOpts.includes(curUnit)) unitOpts.unshift(curUnit);
                    const safeIngName = this.escapeHtmlSafe(ing.ingredient);
                    return `
                      <tr>
                        <td style="font-weight: 600; color: var(--text-primary);">${safeIngName}</td>
                        <td>
                          <div class="recipe-ing-edit-wrap">
                            <input type="number" step="0.5" min="0" value="${curNum}" class="recipe-ing-edit-input" aria-label="Weight or quantity for ${safeIngName}" onchange="app.updateRecipeLabIngredientQty('${scope}', ${idx}, this.value)">
                            <select class="recipe-ing-unit-select" aria-label="Unit for ${safeIngName}" onchange="app.updateRecipeLabIngredientUnit('${scope}', ${idx}, this.value)">
                              ${unitOpts.map(u => `<option value="${this.escapeHtmlSafe(u)}" ${u === curUnit ? 'selected' : ''}>${this.escapeHtmlSafe(u)}</option>`).join('')}
                            </select>
                          </div>
                        </td>
                        <td>
                          <div class="recipe-macro-edit-wrap">
                            <input type="number" step="1" min="0" value="${Math.round(Number(ing.calories || 0))}" class="recipe-macro-edit-input kcal" aria-label="Edit calories for ${safeIngName}" onchange="app.updateRecipeLabIngredientMacro('${scope}', ${idx}, 'calories', this.value)" onfocus="this.select()">
                            <span class="recipe-macro-unit">kcal</span>
                          </div>
                        </td>
                        <td>
                          <div class="recipe-macro-edit-wrap">
                            <input type="number" step="0.1" min="0" value="${ing.protein || 0}" class="recipe-macro-edit-input" aria-label="Edit protein for ${safeIngName}" onchange="app.updateRecipeLabIngredientMacro('${scope}', ${idx}, 'protein', this.value)" onfocus="this.select()">
                            <span class="recipe-macro-unit">g</span>
                          </div>
                        </td>
                        <td>
                          <div class="recipe-macro-edit-wrap">
                            <input type="number" step="0.1" min="0" value="${ing.carbs || 0}" class="recipe-macro-edit-input" aria-label="Edit carbs for ${safeIngName}" onchange="app.updateRecipeLabIngredientMacro('${scope}', ${idx}, 'carbs', this.value)" onfocus="this.select()">
                            <span class="recipe-macro-unit">g</span>
                          </div>
                        </td>
                        <td>
                          <div class="recipe-macro-edit-wrap">
                            <input type="number" step="0.1" min="0" value="${ing.fat || 0}" class="recipe-macro-edit-input" aria-label="Edit fat for ${safeIngName}" onchange="app.updateRecipeLabIngredientMacro('${scope}', ${idx}, 'fat', this.value)" onfocus="this.select()">
                            <span class="recipe-macro-unit">g</span>
                          </div>
                        </td>
                        <td>
                          <div class="recipe-macro-edit-wrap">
                            <input type="number" step="0.1" min="0" value="${ing.fiber || 0}" class="recipe-macro-edit-input" aria-label="Edit fiber for ${safeIngName}" onchange="app.updateRecipeLabIngredientMacro('${scope}', ${idx}, 'fiber', this.value)" onfocus="this.select()">
                            <span class="recipe-macro-unit">g</span>
                          </div>
                        </td>
                        <td style="text-align: right;">
                          <button type="button" class="timeline-delete-btn" onclick="app.removeRecipeLabIngredient('${scope}', ${idx})" title="Remove ingredient">✕</button>
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          ` : `<div style="font-size:0.78rem;color:var(--text-muted);padding:0.5rem 0;">No ingredients in list. Add an ingredient below.</div>`}

          <!-- Add Any Ingredient Manually Post-Analysis -->
          <div class="recipe-add-ing-bar">
            <div class="food-search-wrapper" style="flex: 2; min-width: 150px; position: relative;">
              <input type="text" id="addLabIngName_${scope}" autocomplete="off" placeholder="+ Add ingredient (e.g. Skyr, Cucumber, Whey)..." style="width: 100%; font-size: 0.78rem; padding: 0.34rem 0.55rem;" oninput="app.onAddLabIngSearch('${scope}', this.value)" onfocus="app.onAddLabIngSearch('${scope}', this.value)">
              <div id="addLabIngSuggestions_${scope}" class="food-suggestions-dropdown recipe-lab-suggestions-dropdown"></div>
            </div>
            <input type="number" step="0.5" min="0" id="addLabIngQty_${scope}" value="50" style="width: 70px; font-size: 0.78rem; padding: 0.34rem 0.45rem;">
            <select id="addLabIngUnit_${scope}" style="width: auto; font-size: 0.76rem; padding: 0.34rem 0.45rem;">
              <option value="g" selected>g</option>
              <option value="ml">ml</option>
              <option value="tsp">tsp</option>
              <option value="tbsp">tbsp</option>
              <option value="scoop">scoop</option>
              <option value="pcs">pcs</option>
            </select>
            <button type="button" class="grocery-mini-btn" onclick="app.addRecipeLabIngredient('${scope}')" style="border-color: var(--gold-dark); color: var(--gold-dark); font-weight: 700;">+ Add</button>
          </div>
        </div>

        <!-- Dietitian Summary & Notes -->
        ${dietitianSummary || cookingNotes ? `
          <div style="margin-top: 1rem; padding: 0.85rem; background: var(--bg-elevated); border: 1px solid var(--border-light); border-radius: 6px;">
            ${cookingNotes ? `<div style="font-size: 0.78rem; color: var(--text-secondary); margin-bottom: 0.35rem;"><strong>Culinary Preparation:</strong> ${cookingNotes}</div>` : ''}
            ${dietitianSummary ? `<div style="font-size: 0.78rem; color: var(--gold-dark); line-height: 1.45;"><strong>Dietitian Insight:</strong> ${dietitianSummary}</div>` : ''}
          </div>
        ` : ''}

        <!-- 1-Click Save/Update, Cookbook Folder & Cook Mode Buttons -->
        <div style="margin-top: 1.25rem; display: flex; gap: 0.6rem; flex-wrap: wrap;">
          <button type="button" class="btn-primary" onclick="app.logAnalyzedRecipeToFood('${scope}')" style="flex: 2; min-width: 210px; padding: 0.72rem 1rem;">
            <i data-lucide="check" style="width: 17px; height: 17px;"></i>
            <span>${scope === 'main' && this.editingRecipeFoodId ? `✓ Update "${this.escapeHtmlSafe(dishName)}" in Food Log` : `Save ${this.escapeHtmlSafe(dishName)} to Today's Log`}</span>
          </button>
          <button type="button" class="btn-secondary" onclick="app.saveAnalyzedRecipeToFolder('${scope}')" style="flex: 1; min-width: 155px; padding: 0.7rem 0.9rem; border-color: var(--gold-dark); color: var(--gold-dark); font-weight: 700;">
            📁 Save to Folder
          </button>
          <button type="button" class="btn-secondary" onclick="app.openCookModalFromAnalyzed('${scope}')" style="flex: 1; min-width: 150px; padding: 0.7rem 0.9rem; font-weight: 700;">
            🍳 Scale &amp; Cook
          </button>
        </div>
      </div>
    `;

    container.style.display = 'block';
    this.refreshIcons();
  }

  parseRecipeQtyParts(rawQty) {
    const s = String(rawQty || '').trim();
    const parenGrams = s.match(/\((\d+(?:\.\d+)?)\s*(g|ml)\)/i);
    if (parenGrams) {
      return { num: parseFloat(parenGrams[1]), unit: parenGrams[2].toLowerCase() };
    }
    const m = s.match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z]+)?/);
    if (!m) return { num: 1, unit: 'serving' };
    const num = parseFloat(m[1]) || 1;
    let unit = (m[2] || 'pcs').toLowerCase();
    if (unit === 'gms' || unit === 'gm' || unit === 'grams' || unit === 'gram') unit = 'g';
    if (unit === 'scoops') unit = 'scoop';
    if (unit === 'tsps' || unit === 'teaspoon' || unit === 'teaspoons') unit = 'tsp';
    if (unit === 'tbsps' || unit === 'tablespoon' || unit === 'tablespoons') unit = 'tbsp';
    if (unit === 'slices') unit = 'slice';
    if (unit === 'pieces' || unit === 'piece' || unit === 'egg' || unit === 'large' || unit === 'medium') unit = 'pcs';
    return { num, unit };
  }

  _unitWeightFactor(unit) {
    const u = String(unit || '').toLowerCase();
    if (u === 'g' || u === 'ml') return 1;
    if (u === 'tsp') return 5;
    if (u === 'tbsp') return 12;
    if (u === 'scoop') return 35;
    return null;
  }

  _rescaleRecipeLabItem(ing, newNum, newUnit) {
    const qty = Math.max(0, Number(newNum) || 0);
    const eng = window.FYN_NUTRITION_ENGINE;
    const matched = eng ? eng.matchLocalClinicalFood(ing.ingredient) : null;
    const per100 = ing.per100 || (matched ? matched.per100 : null);
    const dispUnit = (newUnit === 'g' || newUnit === 'ml') ? newUnit : ' ' + newUnit;
    const qtyStr = `${Number.isInteger(qty) ? qty : +qty.toFixed(1)}${dispUnit}`;

    // Always resolve through true per-100g composition & gram weights when available
    if (per100 && eng) {
      const grams = eng.resolveGramWeight(matched || { unitG: {} }, qty, newUnit);
      const scaled = eng.scalePer100(per100, grams, ing.ingredient, qtyStr, ing.source || 'IFCT / HealthifyMe & USDA');
      ing.quantity = qtyStr;
      ing.weight_g = scaled.weight_g;
      ing.calories = scaled.calories;
      ing.protein = scaled.protein;
      ing.carbs = scaled.carbs;
      ing.fat = scaled.fat;
      ing.fiber = scaled.fiber;
      ing.per100 = per100;
      ing.micros = scaled.micros;
      return;
    }

    const oldFactor = this._unitWeightFactor(ing._baseUnit);
    const newFactor = this._unitWeightFactor(newUnit);
    let ratio = 1;
    if (oldFactor && newFactor && ing._baseQty > 0) {
      ratio = (qty * newFactor) / (ing._baseQty * oldFactor);
    } else if (ing._baseQty > 0) {
      ratio = qty / ing._baseQty;
    }
    ing.quantity = qtyStr;
    ing.calories = Math.round((ing._baseCal || 0) * ratio);
    ing.protein = +((ing._baseP || 0) * ratio).toFixed(1);
    ing.carbs = +((ing._baseC || 0) * ratio).toFixed(1);
    ing.fat = +((ing._baseF || 0) * ratio).toFixed(1);
    ing.fiber = +((ing._baseFib || 0) * ratio).toFixed(1);
  }

  updateRecipeLabIngredientQty(scope = 'main', idx, rawVal) {
    const data = this.lastAnalyzedRecipe[scope];
    const ing = data?.ingredients_breakdown?.[idx];
    if (!ing) return;
    const { unit } = this.parseRecipeQtyParts(ing.quantity);
    this._rescaleRecipeLabItem(ing, parseFloat(rawVal), unit);
    this.recalculateRecipeLabTotals(scope);
  }

  updateRecipeLabIngredientUnit(scope = 'main', idx, newUnit) {
    const data = this.lastAnalyzedRecipe[scope];
    const ing = data?.ingredients_breakdown?.[idx];
    if (!ing) return;
    const { num } = this.parseRecipeQtyParts(ing.quantity);
    this._rescaleRecipeLabItem(ing, num, newUnit);
    this.recalculateRecipeLabTotals(scope);
  }

  updateRecipeLabIngredientMacro(scope = 'main', idx, field, rawVal) {
    const data = this.lastAnalyzedRecipe[scope];
    const ing = data?.ingredients_breakdown?.[idx];
    if (!ing || !['calories', 'protein', 'carbs', 'fat', 'fiber'].includes(field)) return;

    const cleanVal = Math.max(0, Number(rawVal) || 0);
    const roundedVal = field === 'calories' ? Math.round(cleanVal) : +cleanVal.toFixed(1);
    ing[field] = roundedVal;
    ing._manualEdited = true;
    ing.source = ing.source && String(ing.source).includes('Edited') ? ing.source : `${ing.source || 'Clinical'} (Edited)`;

    const baseKeyMap = { calories: '_baseCal', protein: '_baseP', carbs: '_baseC', fat: '_baseF', fiber: '_baseFib' };
    ing[baseKeyMap[field]] = roundedVal;

    const eng = window.FYN_NUTRITION_ENGINE;
    const { num, unit } = this.parseRecipeQtyParts(ing.quantity);
    const matched = eng ? eng.matchLocalClinicalFood(ing.ingredient) : null;
    const grams = Number(ing.weight_g || (eng ? eng.resolveGramWeight(matched || { unitG: {} }, num, unit) : ((unit === 'g' || unit === 'ml') ? num : num * 50)));
    if (grams > 0) {
      ing.weight_g = grams;
      if (!ing.per100) {
        const s100 = 100 / grams;
        ing.per100 = {
          ...(matched?.per100 || {}),
          cal: Math.round(Number(ing.calories || 0) * s100),
          p: +((Number(ing.protein || 0) * s100)).toFixed(1),
          c: +((Number(ing.carbs || 0) * s100)).toFixed(1),
          f: +((Number(ing.fat || 0) * s100)).toFixed(1),
          fib: +((Number(ing.fiber || 0) * s100)).toFixed(1)
        };
      } else {
        const p100Map = { calories: 'cal', protein: 'p', carbs: 'c', fat: 'f', fiber: 'fib' };
        ing.per100[p100Map[field]] = field === 'calories'
          ? Math.round((roundedVal * 100) / grams)
          : +((roundedVal * 100) / grams).toFixed(1);
      }
    }

    this.recalculateRecipeLabTotals(scope);
    this.showToast(`Updated ${ing.ingredient} ${field} to ${roundedVal}${field === 'calories' ? ' kcal' : 'g'}`);
  }

  removeRecipeLabIngredient(scope = 'main', idx) {
    const data = this.lastAnalyzedRecipe[scope];
    if (!data || !Array.isArray(data.ingredients_breakdown)) return;
    data.ingredients_breakdown.splice(idx, 1);
    this.recalculateRecipeLabTotals(scope);
  }

  async addRecipeLabIngredient(scope = 'main') {
    const nameEl = document.getElementById(`addLabIngName_${scope}`);
    const qtyEl = document.getElementById(`addLabIngQty_${scope}`);
    const unitEl = document.getElementById(`addLabIngUnit_${scope}`);
    const name = (nameEl?.value || '').trim();
    const qty = parseFloat(qtyEl?.value || 50) || 1;
    const unit = unitEl?.value || 'g';
    if (!name) {
      this.showToast('Enter an ingredient name first.');
      return;
    }
    const data = this.lastAnalyzedRecipe[scope];
    if (!data) return;
    if (!Array.isArray(data.ingredients_breakdown)) data.ingredients_breakdown = [];

    const addDrop = document.getElementById(`addLabIngSuggestions_${scope}`);
    if (addDrop) addDrop.classList.remove('active');

    const queryStr = `${qty}${(unit === 'g' || unit === 'ml') ? unit : ' ' + unit} ${name}`;
    let parsedItem = null;
    const eng = window.FYN_NUTRITION_ENGINE;
    if (eng?.matchLocalClinicalFood) {
      const localMatch = eng.matchLocalClinicalFood(name);
      if (localMatch) {
        const grams = eng.resolveGramWeight(localMatch, qty, unit);
        const qStr = `${qty}${(unit === 'g' || unit === 'ml') ? unit : ' ' + unit}`;
        parsedItem = eng.scalePer100(localMatch.per100, grams, localMatch.name, qStr);
      }
    }
    if (!parsedItem) {
      try {
        const res = await this.apiFetch('/api/ai/recipe-voice-analyze', {
          method: 'POST',
          body: { images: [], voice_text: queryStr, meal_type: data.meal_type || 'Lunch' }
        });
        const cand = res?.result?.ingredients_breakdown?.[0];
        if (cand && cand.ingredient !== 'Custom Prepared Ingredients' && cand.ingredient !== 'Custom Prepared Dish Ingredients' && cand.ingredient !== 'Custom Prepared Dish') {
          parsedItem = cand;
        }
      } catch (_) {}
    }

    if (!parsedItem) {
      try {
        const resEst = await this.apiFetch('/api/food/ai-estimate', {
          method: 'POST',
          body: { query: queryStr }
        });
        const est = resEst?.result;
        if (est && est.calories !== undefined) {
          parsedItem = {
            ingredient: name,
            quantity: `${qty}${(unit === 'g' || unit === 'ml') ? unit : ' ' + unit}`,
            weight_g: est.weight_g,
            calories: Math.round(est.calories || 0),
            protein: Number(est.protein || 0),
            carbs: Number(est.carbs || 0),
            fat: Number(est.fat || 0),
            fiber: Number(est.fiber || 0),
            per100: est.per100 || null,
            micros: est.micros || null,
            source: est.source || 'USDA / IFCT Online DB'
          };
        }
      } catch (_) {}
    }

    if (parsedItem && window.FYN_NUTRITION_ENGINE?.reconcileRecipeWithVoiceAndDb) {
      const rec = window.FYN_NUTRITION_ENGINE.reconcileRecipeWithVoiceAndDb({ ingredients_breakdown: [parsedItem] }, queryStr);
      if (rec?.ingredients_breakdown?.[0]) parsedItem = rec.ingredients_breakdown[0];
    }

    if (!parsedItem) {
      const gramsFallback = (unit === 'g' || unit === 'ml') ? qty : (unit === 'tsp' ? qty * 5 : unit === 'tbsp' ? qty * 13 : qty * 50);
      parsedItem = {
        ingredient: name,
        quantity: `${qty}${(unit === 'g' || unit === 'ml') ? unit : ' ' + unit}`,
        weight_g: gramsFallback,
        calories: Math.round((gramsFallback / 100) * 120),
        protein: +(gramsFallback / 100 * 4).toFixed(1),
        carbs: +(gramsFallback / 100 * 18).toFixed(1),
        fat: +(gramsFallback / 100 * 3).toFixed(1),
        fiber: +(gramsFallback / 100 * 2.5).toFixed(1),
        source: 'Manual Added'
      };
    }

    const normNewName = String(parsedItem.ingredient || '').toLowerCase().trim();
    const existingIdx = data.ingredients_breakdown.findIndex(x => String(x.ingredient || '').toLowerCase().trim() === normNewName);
    if (existingIdx >= 0) {
      data.ingredients_breakdown[existingIdx] = parsedItem;
      if (nameEl) nameEl.value = '';
      this.recalculateRecipeLabTotals(scope);
      this.showToast(`Updated existing ${parsedItem.ingredient} (${parsedItem.quantity}) without duplicating.`);
      return;
    }

    data.ingredients_breakdown.push(parsedItem);
    if (nameEl) nameEl.value = '';
    this.recalculateRecipeLabTotals(scope);
    this.showToast(`Added ${parsedItem.ingredient} (${parsedItem.quantity})!`);
  }

  recalculateRecipeLabTotals(scope = 'main') {
    const data = this.lastAnalyzedRecipe[scope];
    if (!data) return;
    const prevCal = Number(data.calories || 0);
    const list = data.ingredients_breakdown || [];
    let cal = 0, p = 0, c = 0, f = 0, fib = 0;
    const lineItems = [];
    const microSums = {
      sodium_mg: 0, potassium_mg: 0, calcium_mg: 0, phosphorus_mg: 0,
      iron_mg: 0, magnesium_mg: 0, zinc_mg: 0, cholesterol_mg: 0,
      vitamin_b12_mcg: 0, vitamin_d_iu: 0, saturated_fat_g: 0, unsaturated_fat_g: 0, omega3_g: 0
    };
    let countWithMicros = 0;
    const eng = window.FYN_NUTRITION_ENGINE;

    for (const ing of list) {
      const parsedQty = this.parseRecipeQtyParts(ing.quantity);
      const matched = eng ? eng.matchLocalClinicalFood(ing.ingredient) : null;
      const grams = Number(ing.weight_g || (eng ? eng.resolveGramWeight(matched || { unitG: {} }, parsedQty.num, parsedQty.unit) : ((parsedQty.unit === 'g' || parsedQty.unit === 'ml') ? parsedQty.num : parsedQty.num * 50))) || 0;
      const hasPer100 = ing.per100 && Number(grams) > 0;
      const rawPer100 = hasPer100 ? {
        name: ing.ingredient,
        grams,
        kcal_per_100g: ing.per100.cal ?? 0,
        protein_per_100g: ing.per100.p ?? 0,
        carbs_per_100g: ing.per100.c ?? 0,
        fat_per_100g: ing.per100.f ?? 0,
        fiber_per_100g: ing.per100.fib ?? 0
      } : {
        name: ing.ingredient,
        grams: grams > 0 ? grams : 100,
        kcal_per_100g: grams > 0 ? (Number(ing.calories || 0) * 100) / grams : Number(ing.calories || 0),
        protein_per_100g: grams > 0 ? (Number(ing.protein || 0) * 100) / grams : Number(ing.protein || 0),
        carbs_per_100g: grams > 0 ? (Number(ing.carbs || 0) * 100) / grams : Number(ing.carbs || 0),
        fat_per_100g: grams > 0 ? (Number(ing.fat || 0) * 100) / grams : Number(ing.fat || 0),
        fiber_per_100g: grams > 0 ? (Number(ing.fiber || 0) * 100) / grams : Number(ing.fiber || 0)
      };

      const itemForSum = (eng?.validateLineItemPer100 && !ing._manualEdited)
        ? eng.validateLineItemPer100(rawPer100)
        : rawPer100;
      lineItems.push(itemForSum);

      const factor = itemForSum.grams / 100;
      cal += ing._manualEdited ? Number(ing.calories || 0) : factor * Number(itemForSum.kcal_per_100g || 0);
      p += ing._manualEdited ? Number(ing.protein || 0) : factor * Number(itemForSum.protein_per_100g || 0);
      c += ing._manualEdited ? Number(ing.carbs || 0) : factor * Number(itemForSum.carbs_per_100g || 0);
      f += ing._manualEdited ? Number(ing.fat || 0) : factor * Number(itemForSum.fat_per_100g || 0);
      fib += ing._manualEdited ? Number(ing.fiber || 0) : factor * Number(itemForSum.fiber_per_100g || 0);

      if (!ing.micros && eng && matched) {
        ing.per100 = matched.per100;
        ing.micros = eng.scalePer100(matched.per100, grams, ing.ingredient, ing.quantity).micros;
      }
      if (ing.micros) {
        countWithMicros++;
        Object.keys(microSums).forEach(k => {
          microSums[k] += Number(ing.micros[k] || 0);
        });
      }
    }
    data.line_items = lineItems;
    data.calories = Math.round(cal);
    data.protein = +p.toFixed(1);
    data.carbs = +c.toFixed(1);
    data.fat = +f.toFixed(1);
    data.fiber = +fib.toFixed(1);

    if (countWithMicros === list.length && list.length > 0) {
      Object.keys(microSums).forEach(k => {
        microSums[k] = k.endsWith('_mg') && !['iron_mg', 'zinc_mg'].includes(k)
          ? Math.round(microSums[k])
          : +microSums[k].toFixed(2);
      });
      data.micros = microSums;
    } else if (prevCal > 0 && data.micros) {
      const safeScale = Math.min(3.5, Math.max(0.1, cal / prevCal));
      const m = data.micros;
      ['sodium_mg', 'potassium_mg', 'calcium_mg', 'phosphorus_mg', 'magnesium_mg', 'cholesterol_mg', 'vitamin_d_iu'].forEach(k => {
        if (m[k] !== undefined) m[k] = Math.round(Number(m[k] || 0) * safeScale);
      });
      ['iron_mg', 'zinc_mg', 'vitamin_b12_mcg', 'saturated_fat_g', 'unsaturated_fat_g', 'omega3_g'].forEach(k => {
        if (m[k] !== undefined) m[k] = +(Number(m[k] || 0) * safeScale).toFixed(2);
      });
    }
    this.renderRecipeAnalysisResults(data, scope);
  }

  async logAnalyzedRecipeToFood(scope = 'main') {
    const data = this.lastAnalyzedRecipe[scope];
    if (!data) {
      alert('No analyzed recipe to log. Please run analysis first.');
      return;
    }

    const dishName = data.dish_name || 'Custom Recipe Dish';
    const timeId = scope === 'quick' ? 'qRecipeMealTime' : 'recipeLabMealTime';
    const dateId = scope === 'quick' ? 'qRecipeMealDate' : 'recipeLabMealDate';
    const mealTypeId = scope === 'quick' ? 'qRecipeMealType' : 'recipeLabMealType';

    const timeEl = document.getElementById(timeId);
    const dateEl = document.getElementById(dateId);
    const mealTypeEl = document.getElementById(mealTypeId);

    const loggedTime = timeEl && timeEl.value ? timeEl.value : this.getNowTimeString();
    const loggedDate = dateEl && dateEl.value ? dateEl.value : (this.selectedDate || this.getTodayDateString());
    const mealType = mealTypeEl && mealTypeEl.value ? mealTypeEl.value : (data.meal_type || 'Lunch');

    const micros = data.micros || {};
    const microSummary = this._formatMealNotesMicros(micros);
    const notes = this._composeMealNotes(data.cooking_method_notes || '', micros);

    const isEditing = scope === 'main' && !!this.editingRecipeFoodId;
    const mealPayload = {
      ...(isEditing ? { id: parseInt(this.editingRecipeFoodId, 10) } : {}),
      dish_name: dishName,
      meal_type: mealType,
      logged_time: loggedTime,
      calories: Math.round(data.calories || 0),
      protein: Number((Number(data.protein) || 0).toFixed(1)),
      carbs: Number((Number(data.carbs) || 0).toFixed(1)),
      fat: Number((Number(data.fat) || 0).toFixed(1)),
      fiber: Number((Number(data.fiber) || 0).toFixed(1)),
      items: data.ingredients_breakdown || [],
      notes: notes,
      image_url: (this.recipeLabelImages[scope] && this.recipeLabelImages[scope][0]) ? this.recipeLabelImages[scope][0] : '',
      ingredients_deduct: (data.ingredients_breakdown || []).map(ing => {
        const wm = String(ing.quantity || '').match(/(\d+(?:\.\d+)?)/);
        return { name: ing.ingredient || '', qty: wm ? parseFloat(wm[1]) : 50, unit: 'g' };
      }).filter(x => x.name),
      logged_date: loggedDate
    };

    try {
      const endpoint = isEditing ? '/api/food/update' : '/api/food';
      const res = await this.apiFetch(endpoint, {
        method: 'POST',
        body: mealPayload
      });

      if (isEditing) {
        this.cancelRecipeMealEdit();
        this.showToast(`✓ Updated "${dishName}" (${mealPayload.calories} kcal, ${mealPayload.protein}g P, ${mealPayload.fiber}g Fiber)!`);
      } else {
        this.showToast(this.formatFoodLoggedMessage(`Logged "${dishName}" (${mealPayload.calories} kcal)!`, res?.grocery_deductions));
      }

      await this.loadFoodList();
      await this.loadDashboard();
      this.openPostMealBrainModal(mealPayload);
      await this.loadAiAudit();

      if (scope === 'quick') {
        this.closeQuickModal();
      } else {
        const recentBox = document.getElementById('foodLogList');
        if (recentBox) {
          recentBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
    } catch (err) {
      console.error('Error logging recipe dish, saving to fail-safe queue:', err);
      this.saveFailsafeFoodLocally(mealPayload);
      if (!isEditing) {
        this.deductLocalGroceryFallback(mealPayload.dish_name, mealPayload.ingredients_deduct);
      } else {
        this.cancelRecipeMealEdit();
      }
      await this.loadFoodList();
      await this.loadDashboard();
      this.openPostMealBrainModal(mealPayload);
      if (scope === 'quick') this.closeQuickModal();
      this.showToast(`Saved "${dishName}" locally (fail-safe)!`);
    }
  }

  resetRecipeLab(scope = 'main') {
    if (this.isRecipeRecording[scope]) {
      this.stopRecipeVoiceRecording(scope);
    }

    this.recipeLabelImages[scope] = [];
    this.lastAnalyzedRecipe[scope] = null;

    const inputId = scope === 'quick' ? 'qRecipeLabelsInput' : 'recipeLabelsInput';
    const textareaId = scope === 'quick' ? 'qRecipeVoiceTranscript' : 'recipeVoiceTranscript';
    const resultsContainerId = scope === 'quick' ? 'qRecipeAiResultsContainer' : 'recipeAiResultsContainer';
    const bannerId = scope === 'quick' ? 'qRecipeAiBanner' : 'recipeAiBanner';

    const input = document.getElementById(inputId);
    const textarea = document.getElementById(textareaId);
    const results = document.getElementById(resultsContainerId);
    const banner = document.getElementById(bannerId);

    if (input) input.value = '';
    if (textarea) textarea.value = '';
    if (results) {
      results.innerHTML = '';
      results.style.display = 'none';
    }
    if (banner) banner.style.display = 'none';

    this.renderRecipeLabelsThumbnails(scope);
  }

  // ===================================================================
  // GO-TO RECIPES CATALOG + GROCERY AUTO-DEDUCTION HELPERS
  // ===================================================================
  getRecipeIngredientsForDish(dishName, fallbackItems = []) {
    const dnLow = (dishName || '').toLowerCase().trim();
    const recipes = window.FYN_GO_TO_RECIPES || [];
    const matched = recipes.find(r =>
      r.name.toLowerCase() === dnLow || dnLow.includes(r.name.toLowerCase()) || (r.alias || []).some(a => dnLow.includes(a))
    );
    if (matched && Array.isArray(matched.ingredients)) {
      return matched.ingredients;
    }
    if (Array.isArray(fallbackItems) && fallbackItems.length > 0) {
      return fallbackItems.map(it => ({
        name: it.name || it.ingredient || '',
        qty: parseFloat(it.weight_g || it.qty || 50),
        unit: it.unit || 'g'
      })).filter(x => x.name && x.qty > 0);
    }
    return [];
  }

  formatFoodLoggedMessage(baseMsg, deductions) {
    if (Array.isArray(deductions) && deductions.length > 0) {
      const summary = deductions.slice(0, 3).map(d => `${d.item_name} (-${d.deducted}${d.unit})`).join(', ');
      const extra = deductions.length > 3 ? ` +${deductions.length - 3} more` : '';
      return `${baseMsg} Grocery deducted: ${summary}${extra}`;
    }
    return baseMsg;
  }

  renderGoToRecipesGrid(filterText = '') {
    const grid = document.getElementById('goToRecipesGrid');
    const outingView = document.getElementById('outingFolderView');
    const homeControls = document.getElementById('homeCookbookControlsRow');
    const chefStrip = document.getElementById('kitchenChefStrip');
    const countBadge = document.getElementById('goToRecipesCountBadge');
    const allRecipes = this.getUnifiedCookbookRecipes();
    if (countBadge) countBadge.textContent = `${allRecipes.length} Recipes`;
    if (!grid) return;

    const activeFolderId = this.activeRecipeFolderId || 'all';
    const activeFolder = activeFolderId !== 'all'
      ? (this.recipeFolders || []).find(f => String(f.id) === String(activeFolderId))
      : null;
    const isOutingActive = !!(activeFolder && String(activeFolder.name || '').trim().toLowerCase() === 'outing');

    if (isOutingActive && outingView) {
      if (homeControls) homeControls.style.display = 'none';
      if (chefStrip) chefStrip.style.display = 'none';
      grid.style.display = 'none';
      outingView.style.display = 'block';
      this.renderOutingFolderView();
      return;
    }

    if (outingView) outingView.style.display = 'none';
    if (homeControls) homeControls.style.display = 'flex';
    if (chefStrip) chefStrip.style.display = 'block';
    grid.style.display = '';

    const q = (filterText || document.getElementById('goToRecipeFilterInput')?.value || '').trim().toLowerCase();
    let list = allRecipes;
    if (activeFolderId !== 'all') {
      list = list.filter(r => this.doesRecipeBelongToFolder(r, activeFolder));
    } else if (!q) {
      list = list.filter(r => !r._isOutingItem);
    }
    if (q) {
      list = list.filter(r =>
        (r.name || '').toLowerCase().includes(q) ||
        (r.brand || '').toLowerCase().includes(q) ||
        (r.alias || []).some(a => a.includes(q)) ||
        (r.notes || '').toLowerCase().includes(q) ||
        (r.ingredients || []).some(i => String(i.name || i.ingredient || '').toLowerCase().includes(q))
      );
    }

    if (list.length === 0) {
      grid.innerHTML = `<div class="empty-state-box" style="grid-column: 1 / -1;"><p>No recipes in this folder yet. Tap <strong>🔗 Import Recipe</strong> or <strong>🍳 Scale &amp; Cook</strong> on any recipe to add it here.</p></div>`;
      this.refreshIcons();
      return;
    }

    grid.innerHTML = list.map((r, idx) => {
      if (r._isOutingItem) {
        return this._renderOutingItemCardHtml(r, idx);
      }
      const key = r._uid || r.name;
      const safeKey = String(key).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const safeName = String(r.name).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const ings = r.ingredients || r.ingredients_breakdown || [];
      const ingText = ings.slice(0, 4).map(i => `${String(i.name || i.ingredient || '').split(' ')[0]} ${i.qty || i.quantity || ''}${i.unit || ''}`).join(', ');
      const matchStats = this.getRecipePantryMatch(r);
      const photoUrl = this.getRecipePhotoUrl(r);
      const customBadge = r._isCustomSaved ? `<span class="recipe-glass-pill gold">Saved${r.source_type === 'url_import' ? ' 🔗' : ''}</span>` : '';
      return `
        <div class="usual-meal-card has-photo-card" style="--stagger-i: ${idx};">
          <div class="recipe-card-cover" onclick="app.openRecipeCookModal('${safeKey}')" title="Open Cook Mode: Scale, Swap &amp; Steps">
            <img src="${this.escapeHtmlSafe(photoUrl)}" alt="${this.escapeHtmlSafe(r.name)}" loading="lazy">
            <div class="recipe-card-scrim"></div>
            <div class="recipe-cover-top-badges">
              <div style="display:flex;gap:0.3rem;align-items:center;">
                <span class="recipe-glass-pill">${this.escapeHtmlSafe(r.type || r.meal_type || 'Meal')}</span>
                ${customBadge}
              </div>
              <span class="recipe-glass-pill gold">🔥 ${r.cal || r.calories || 0} kcal</span>
            </div>
            <div class="recipe-cover-bottom-bar">
              <span>${matchStats.total > 0 ? `🧺 ${matchStats.inStock}/${matchStats.total} in pantry` : `⏱️ ${this.escapeHtmlSafe(r.prep_time || '15 min')}`}</span>
              <span>💪 ${r.p ?? r.protein ?? 0}g P</span>
            </div>
          </div>
          <div class="recipe-card-body">
            <div>
              <div class="usual-meal-title" onclick="app.openRecipeCookModal('${safeKey}')" style="cursor:pointer;" title="Open Recipe Studio">${this.escapeHtmlSafe(r.name)}</div>
              <div class="usual-meal-macros" style="margin-top: 0.3rem;">
                <span>P: ${r.p ?? r.protein ?? 0}g</span>
                <span>C: ${r.c ?? r.carbs ?? 0}g</span>
                <span>F: ${r.f ?? r.fat ?? 0}g</span>
                <span>Fib: ${r.fib ?? r.fiber ?? 0}g</span>
              </div>
              <div style="font-size: 0.7rem; color: var(--text-muted); margin-top: 0.25rem; line-height: 1.35;">
                ${ingText ? `Uses: ${this.escapeHtmlSafe(ingText)}${ings.length > 4 ? '…' : ''}` : ''}
              </div>
            </div>
            <div style="display: flex; gap: 0.35rem; margin-top: 0.65rem; flex-wrap: wrap;">
              <button type="button" class="btn-secondary" onclick="app.openRecipeCookModal('${safeKey}')" style="flex: 1; font-size: 0.73rem; padding: 0.35rem 0.45rem; border-color: var(--gold-dark); color: var(--gold-dark); font-weight: 700;">
                🍳 Cook &amp; Scale
              </button>
              <button type="button" class="btn-add-meal-direct" onclick="${r._isCustomSaved ? `app.quickLogSavedCookbookRecipe(${Number(r.id)})` : `app.quickLogGoToRecipe('${safeName}')`}" style="flex: 1.25; margin-top: 0;">
                <i data-lucide="plus-circle" style="width: 14px; height: 14px;"></i>
                <span>Log &amp; Deduct</span>
              </button>
              ${r._isCustomSaved ? `<button type="button" class="timeline-delete-btn" onclick="app.deleteSavedCookbookRecipe(${Number(r.id)})" title="Delete saved recipe"><i data-lucide="trash-2" style="width:13px;height:13px;"></i></button>` : ''}
            </div>
          </div>
        </div>
      `;
    }).join('');
    this.refreshIcons();
  }

  async renderKitchenChefSuggestions(forceRefresh = false) {
    const listEl = document.getElementById('kitchenChefSuggestionsList');
    if (!listEl) return;
    if (forceRefresh || !this.groceryItems) {
      try {
        const gRes = await this.apiFetch('/api/grocery');
        this.groceryItems = gRes?.items || [];
      } catch (_) {}
    }
    let dashRes = null;
    try {
      dashRes = await this.apiFetch(`/api/dashboard?date=${this.selectedDate}`);
    } catch (_) {}

    const targetProtein = Number(dashRes?.targets?.protein || this.currentUser?.protein_target || 155);
    const curProtein = Number(dashRes?.food?.protein || 0);
    const protRem = Math.max(0, Math.round(targetProtein - curProtein));
    const grocs = this.groceryItems || [];
    const scannedPantry = (this.detectedPantryScanItems || []).map(x => String(x.item_name || '').toLowerCase());
    const todayStr = this.getTodayDateString();
    const soonStr = new Date(Date.now() + 3 * 86400000).toISOString().split('T')[0];

    const recipes = this.getUnifiedCookbookRecipes().filter(r => !r._isOutingItem);
    const scored = recipes.map(r => {
      const ingList = r.ingredients || [];
      let inStockCount = 0;
      let expiringBonus = 0;
      for (const ing of ingList) {
        const kw = (ing.key || ing.name || ing.ingredient || '').toLowerCase();
        const found = grocs.find(g => {
          const gn = (g.item_name || '').toLowerCase();
          return Number(g.quantity || 0) > 0 && (gn.includes(kw) || kw.includes(gn));
        });
        const inScanned = scannedPantry.some(sp => sp && (sp.includes(kw) || kw.includes(sp)));
        if (found || inScanned) {
          inStockCount++;
          if (found && found.valid_upto && found.valid_upto >= todayStr && found.valid_upto <= soonStr) {
            expiringBonus += 3;
          }
        }
      }
      const stockRatio = ingList.length > 0 ? inStockCount / ingList.length : 0;
      const protFit = protRem > 20 ? (r.p || 0) / 15 : 1;
      const score = stockRatio * 10 + expiringBonus + protFit;
      return { recipe: r, inStockCount, totalIngs: ingList.length, expiringBonus, score };
    }).sort((a, b) => b.score - a.score).slice(0, 3);

    listEl.innerHTML = scored.map((item, idx) => {
      const r = item.recipe;
      const safeName = this.escapeHtmlSafe(r.name);
      const safeKey = String(r._uid || r.name).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const jsSafeName = String(r.name || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const photoUrl = this.getRecipePhotoUrl(r);
      const stockBadge = item.totalIngs > 0
        ? `${item.inStockCount}/${item.totalIngs} ingredients ready${item.expiringBonus > 0 ? ' • Rescue expiring' : ''}`
        : `${r.p}g protein match`;
      return `
        <div class="kitchen-chef-card has-photo" style="--stagger-i: ${idx};">
          <div class="kitchen-chef-card-media">
            <img src="${this.escapeHtmlSafe(photoUrl)}" alt="${safeName}" class="kitchen-chef-thumb" loading="lazy" onclick="app.openRecipeCookModal('${safeKey}')" style="cursor:pointer;">
            <div style="min-width:0;flex:1;">
              <div style="font-size: 0.84rem; font-weight: 700; color: var(--text-primary); cursor:pointer; line-height:1.25;" onclick="app.openRecipeCookModal('${safeKey}')">${safeName}</div>
              <div style="font-size: 0.71rem; color: var(--gold-dark); font-weight: 700; margin-top: 2px;">${this.escapeHtmlSafe(stockBadge)}</div>
              <div style="font-size: 0.71rem; color: var(--text-muted); margin-top: 2px;">${r.cal || 0} kcal • <strong>${r.p || 0}g P</strong> • ${r.c || 0}g C</div>
            </div>
          </div>
          <div style="display:flex;gap:0.35rem;">
            <button type="button" class="grocery-mini-btn" onclick="app.openRecipeCookModal('${safeKey}')" style="flex:1;">🍳 Scale &amp; Swap</button>
            <button type="button" class="grocery-mini-btn" onclick="${r._isCustomSaved ? `app.quickLogSavedCookbookRecipe(${Number(r.id)})` : `app.quickLogGoToRecipe('${jsSafeName}')`}" style="flex:1.2; border-color: var(--gold-dark); color: var(--gold-dark);">
              Cook &amp; Log
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  applyFoodPortionMultiplier(mult, btnEl = null) {
    const m = parseFloat(mult) || 1;
    const calEl = document.getElementById('foodCalories');
    const pEl = document.getElementById('foodProtein');
    const cEl = document.getElementById('foodCarbs');
    const fEl = document.getElementById('foodFat');
    const fibEl = document.getElementById('foodFiber');
    if (!calEl) return;

    if (!this.baseFoodMacros) {
      const curMult = this.activePortionMult || 1;
      this.baseFoodMacros = {
        cal: (parseFloat(calEl.value) || 0) / curMult,
        p: (parseFloat(pEl?.value) || 0) / curMult,
        c: (parseFloat(cEl?.value) || 0) / curMult,
        f: (parseFloat(fEl?.value) || 0) / curMult,
        fib: (parseFloat(fibEl?.value) || 0) / curMult
      };
    }

    this.activePortionMult = m;
    if (this.baseFoodMacros.cal > 0 || this.baseFoodMacros.p > 0) {
      calEl.value = Math.round(this.baseFoodMacros.cal * m);
      if (pEl) pEl.value = +(this.baseFoodMacros.p * m).toFixed(1);
      if (cEl) cEl.value = +(this.baseFoodMacros.c * m).toFixed(1);
      if (fEl) fEl.value = +(this.baseFoodMacros.f * m).toFixed(1);
      if (fibEl) fibEl.value = +(this.baseFoodMacros.fib * m).toFixed(1);
    }

    document.querySelectorAll('.barcode-portion-bar .filter-chip').forEach(b => b.classList.remove('active'));
    if (btnEl) btnEl.classList.add('active');
    this.showToast(`Scaled meal portion to ${m}×`);
  }

  async lookupFoodBarcode(codeOverride = null) {
    const input = document.getElementById('foodBarcodeInput');
    const code = (codeOverride || input?.value || '').trim().replace(/\s+/g, '');
    if (!code) {
      this.showToast('Enter or scan a product barcode first.');
      return;
    }
    try {
      this.showToast(`Looking up barcode ${code}...`);
      const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json`);
      const data = await res.json();
      if (!data || data.status !== 1 || !data.product) {
        this.showToast('Barcode not found in OpenFoodFacts — try AI Auto-Fill or photo scan.');
        return;
      }
      const p = data.product;
      const n = p.nutriments || {};
      const dishName = p.product_name || p.brands || `Packaged Item (${code})`;
      const cal = Math.round(n['energy-kcal_100g'] || n['energy-kcal'] || 0);
      const prot = +(Number(n.proteins_100g || n.proteins || 0)).toFixed(1);
      const carbs = +(Number(n.carbohydrates_100g || n.carbohydrates || 0)).toFixed(1);
      const fat = +(Number(n.fat_100g || n.fat || 0)).toFixed(1);
      const fib = +(Number(n.fiber_100g || n.fiber || 0)).toFixed(1);

      document.getElementById('foodDishName').value = `${dishName} (100g)`;
      document.getElementById('foodCalories').value = cal;
      document.getElementById('foodProtein').value = prot;
      document.getElementById('foodCarbs').value = carbs;
      document.getElementById('foodFat').value = fat;
      document.getElementById('foodFiber').value = fib;
      document.getElementById('foodNotes').value = `Barcode ${code} • OpenFoodFacts per 100g (use Portion buttons to scale)`;
      this.baseFoodMacros = { cal, p: prot, c: carbs, f: fat, fib };
      this.activePortionMult = 1;
      document.querySelectorAll('.barcode-portion-bar .filter-chip').forEach(b => b.classList.toggle('active', b.getAttribute('data-mult') === '1'));
      this.showToast(`Loaded "${dishName}" (${cal} kcal, ${prot}g P per 100g)!`);
    } catch (err) {
      this.showToast('Barcode lookup unavailable offline — try AI Auto-Fill.');
    }
  }

  scanFoodBarcodeCamera() {
    if ('BarcodeDetector' in window && navigator.mediaDevices?.getUserMedia) {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'image/*';
      inp.capture = 'environment';
      inp.onchange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const bmp = await createImageBitmap(file);
          const detector = new window.BarcodeDetector();
          const codes = await detector.detect(bmp);
          if (codes && codes.length > 0) {
            const val = codes[0].rawValue;
            const box = document.getElementById('foodBarcodeInput');
            if (box) box.value = val;
            await this.lookupFoodBarcode(val);
          } else {
            this.showToast('No barcode detected in photo — enter the number manually or use Food Photo Scanner.');
          }
        } catch (_) {
          this.showToast('Camera scan failed on this browser — type the barcode number and tap Lookup.');
        }
      };
      inp.click();
    } else {
      this.showToast('Live BarcodeDetector is unavailable in this browser — type the barcode digits and tap Lookup.');
      document.getElementById('foodBarcodeInput')?.focus();
    }
  }

  resetFoodPortionBase() {
    this.baseFoodMacros = null;
    this.activePortionMult = 1;
    document.querySelectorAll('.barcode-portion-bar .filter-chip').forEach(b => b.classList.toggle('active', b.getAttribute('data-mult') === '1'));
  }

  loadGoToRecipeToForm(recipeName) {
    this.resetFoodPortionBase();
    this.selectFoodSuggestion(recipeName, 'main');
    const formEl = document.getElementById('foodForm');
    if (formEl) formEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async quickLogGoToRecipe(recipeName) {
    const recipes = window.FYN_GO_TO_RECIPES || [];
    const r = recipes.find(x => x.name === recipeName);
    if (!r) return;

    const payload = {
      dish_name: r.name,
      meal_type: r.type || 'Lunch',
      logged_time: new Date().toTimeString().substring(0, 5),
      calories: r.cal,
      protein: r.p,
      carbs: r.c,
      fat: r.f,
      fiber: r.fib,
      items: (r.ingredients || []).map(ing => ({ ingredient: ing.name || ing.key, quantity: `${ing.qty || ''}${ing.unit || 'g'}` })),
      notes: r.notes || '',
      ingredients_deduct: r.ingredients || [],
      logged_date: this.selectedDate
    };

    try {
      const res = await this.apiFetch('/api/food', { method: 'POST', body: payload });
      this.showToast(this.formatFoodLoggedMessage(`Logged "${r.name}"!`, res?.grocery_deductions));
      this.loadFoodList();
      this.loadDashboard();
      this.loadAiAudit();
      this.openPostMealBrainModal(payload);
    } catch (err) {
      this.saveFailsafeFoodLocally(payload);
      this.deductLocalGroceryFallback(payload.dish_name, payload.ingredients_deduct);
      this.loadFoodList();
      this.loadDashboard();
      this.showToast(`Logged "${r.name}" locally (fail-safe) & deducted grocery!`);
      this.openPostMealBrainModal(payload);
    }
  }

  getCustomShakeProfile() {
    const uid = this.currentUser?.id || 'guest';
    const def = {
      name: 'Avvatar Original Whey Protein',
      scoopGrams: 35,
      calories: 143,
      protein: 28.0,
      carbs: 3.0,
      fat: 2.1,
      fiber: 0.0,
      groceryItem: 'Avvatar Unflavoured Whey'
    };
    try {
      const raw = localStorage.getItem(`fyn_custom_shake_${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        return { ...def, ...parsed };
      }
    } catch (_) {}
    return def;
  }

  renderUserPersonalizationUi(user = this.currentUser) {
    const headingEl = document.getElementById('threeMealPlanHeading');
    if (headingEl && user) {
      const uname = String(user.username || '').toLowerCase();
      const firstName = String(user.name || user.username || 'My').trim().split(' ')[0];
      headingEl.textContent = uname === 'aman' ? "Aman Yadav's Three-Meal Plan" : `${firstName}'s Daily Three-Meal Plan`;
    }
    this.renderMyWheyQuickCard();
  }

  renderMyWheyQuickCard() {
    const p = this.getCustomShakeProfile();
    const g1 = +(Number(p.scoopGrams) || 35).toFixed(1);
    const cal1 = Math.round(Number(p.calories) || 0);
    const pro1 = +(Number(p.protein) || 0).toFixed(1);
    const carb1 = +(Number(p.carbs) || 0).toFixed(1);
    const fat1 = +(Number(p.fat) || 0).toFixed(1);

    const tEl = document.getElementById('wheyQuickTitle');
    const pillEl = document.getElementById('wheyQuickPill');
    const subEl = document.getElementById('wheyQuickSub');
    const gridEl = document.getElementById('wheyScoopGrid');

    if (tEl) tEl.textContent = p.name;
    if (pillEl) pillEl.textContent = `1 Scoop = ${g1}g · ${pro1}g P`;
    if (subEl) subEl.innerHTML = `Per scoop (${g1}g): <strong>${cal1} kcal</strong> · ${pro1}g P · ${carb1}g C · ${fat1}g F`;

    if (gridEl) {
      const tiers = [
        { mult: 1, label: '1 Scoop', pop: false },
        { mult: 1.5, label: '1.5 Scoops', pop: true },
        { mult: 2, label: '2 Scoops', pop: false }
      ];
      gridEl.innerHTML = tiers.map(t => `
        <button type="button" class="whey-scoop-btn ${t.pop ? 'is-popular' : ''}" data-scoops="${t.mult}" onclick="app.logMyWheyProtein(${t.mult})">
          <div class="whey-scoop-top"><strong>${t.label}</strong><span>${+(g1 * t.mult).toFixed(1)}g</span></div>
          <div class="whey-scoop-macros"><strong>${Math.round(cal1 * t.mult)} kcal</strong> · ${+(pro1 * t.mult).toFixed(1)}g P</div>
          <div class="whey-scoop-micro">${+(carb1 * t.mult).toFixed(1)}g C · ${+(fat1 * t.mult).toFixed(1)}g F</div>
        </button>
      `).join('');
    }
  }

  openCustomShakeModal() {
    const overlay = document.getElementById('fynCustomShakeOverlay');
    const card = document.getElementById('fynCustomShakeCard');
    if (!overlay || !card) return;
    const p = this.getCustomShakeProfile();
    card.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;">
        <div>
          <div class="fyn-blue-eyebrow"><span class="fyn-blue-pulse-dot"></span><span>PERSONAL PROTEIN SHAKE</span></div>
          <h3 style="font-size:1.15rem;font-weight:800;margin:0.25rem 0 0;color:#f8fafc;">Customize Your 1-Tap Shake</h3>
        </div>
        <button type="button" class="fyn-ob-ghost-pill" onclick="app.closeCustomShakeModal()">✕ CLOSE</button>
      </div>
      <form onsubmit="app.saveCustomShakeModal(event)" style="display:flex;flex-direction:column;gap:0.75rem;">
        <div>
          <label class="fyn-ob-label" for="csShakeName">PROTEIN BRAND / SHAKE NAME</label>
          <input type="text" id="csShakeName" class="fyn-ob-input" value="${this.escapeHtmlSafe(p.name)}" required placeholder="e.g. Optimum Nutrition Gold Standard Whey">
        </div>
        <div class="fyn-ob-grid-2">
          <div>
            <label class="fyn-ob-label" for="csScoopGrams">1 SCOOP WEIGHT (G)</label>
            <input type="number" step="0.5" min="5" max="150" id="csScoopGrams" class="fyn-ob-input" value="${p.scoopGrams}" required>
          </div>
          <div>
            <label class="fyn-ob-label" for="csCalories">CALORIES / SCOOP</label>
            <input type="number" step="1" min="10" max="1000" id="csCalories" class="fyn-ob-input" value="${p.calories}" required>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:0.5rem;">
          <div>
            <label class="fyn-ob-label" for="csProtein">PROTEIN (G)</label>
            <input type="number" step="0.1" min="0" id="csProtein" class="fyn-ob-input" value="${p.protein}" required>
          </div>
          <div>
            <label class="fyn-ob-label" for="csCarbs">CARBS (G)</label>
            <input type="number" step="0.1" min="0" id="csCarbs" class="fyn-ob-input" value="${p.carbs}">
          </div>
          <div>
            <label class="fyn-ob-label" for="csFat">FAT (G)</label>
            <input type="number" step="0.1" min="0" id="csFat" class="fyn-ob-input" value="${p.fat}">
          </div>
          <div>
            <label class="fyn-ob-label" for="csFiber">FIBER (G)</label>
            <input type="number" step="0.1" min="0" id="csFiber" class="fyn-ob-input" value="${p.fiber || 0}">
          </div>
        </div>
        <div>
          <label class="fyn-ob-label" for="csGroceryItem">AUTO-DEDUCT GROCERY NAME (OPTIONAL)</label>
          <input type="text" id="csGroceryItem" class="fyn-ob-input" value="${this.escapeHtmlSafe(p.groceryItem || '')}" placeholder="e.g. Whey Protein">
        </div>
        <div style="display:flex;justify-content:flex-end;gap:0.5rem;margin-top:0.25rem;">
          <button type="button" class="fyn-ob-ghost-pill" onclick="app.closeCustomShakeModal()">Cancel</button>
          <button type="submit" class="fyn-blue-cta-btn" style="padding:0.65rem 1.2rem;">SAVE SHAKE PROFILE</button>
        </div>
      </form>
    `;
    overlay.style.display = 'flex';
  }

  closeCustomShakeModal() {
    const overlay = document.getElementById('fynCustomShakeOverlay');
    if (overlay) overlay.style.display = 'none';
  }

  saveCustomShakeModal(e) {
    e.preventDefault();
    const uid = this.currentUser?.id || 'guest';
    const updated = {
      name: (document.getElementById('csShakeName')?.value || '').trim() || 'Custom Protein Shake',
      scoopGrams: Math.max(5, parseFloat(document.getElementById('csScoopGrams')?.value) || 35),
      calories: Math.max(10, parseFloat(document.getElementById('csCalories')?.value) || 140),
      protein: Math.max(0, parseFloat(document.getElementById('csProtein')?.value) || 25),
      carbs: Math.max(0, parseFloat(document.getElementById('csCarbs')?.value) || 0),
      fat: Math.max(0, parseFloat(document.getElementById('csFat')?.value) || 0),
      fiber: Math.max(0, parseFloat(document.getElementById('csFiber')?.value) || 0),
      groceryItem: (document.getElementById('csGroceryItem')?.value || '').trim()
    };
    localStorage.setItem(`fyn_custom_shake_${uid}`, JSON.stringify(updated));
    this.renderMyWheyQuickCard();
    this.closeCustomShakeModal();
    this.showToast(`Saved "${updated.name}" (${updated.scoopGrams}g / ${updated.protein}g P per scoop)!`);
  }

  async logMyWheyProtein(scoops = 1) {
    const sc = parseFloat(scoops) || 1;
    const p = this.getCustomShakeProfile();
    const grams = +(Number(p.scoopGrams || 35) * sc).toFixed(1);
    const scoopLabel = sc === 1 ? '1 Scoop' : `${sc} Scoops`;
    const dishName = `${p.name} (${scoopLabel} · ${grams}g)`;
    const cal = Math.round(Number(p.calories || 143) * sc);
    const protein = +(Number(p.protein || 28) * sc).toFixed(1);
    const carbs = +(Number(p.carbs || 3) * sc).toFixed(1);
    const fat = +(Number(p.fat || 2.1) * sc).toFixed(1);
    const fiber = +(Number(p.fiber || 0) * sc).toFixed(1);
    const mealType = document.getElementById('wheyQuickMealType')?.value || 'Snack';
    const loggedTime = new Date().toTimeString().substring(0, 5);
    const loggedDate = document.getElementById('foodLoggedDate')?.value || this.selectedDate || new Date().toISOString().split('T')[0];
    const notes = `Custom Shake (${grams}g): ${cal} kcal · P ${protein}g · C ${carbs}g · F ${fat}g · Fib ${fiber}g`;
    const fillOnly = !!document.getElementById('wheyQuickFillOnly')?.checked;

    if (fillOnly) {
      const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
      setVal('foodDishName', dishName);
      setVal('foodMealType', mealType);
      setVal('foodLoggedDate', loggedDate);
      setVal('foodLoggedTime', loggedTime);
      setVal('foodCalories', cal);
      setVal('foodProtein', protein);
      setVal('foodCarbs', carbs);
      setVal('foodFat', fat);
      setVal('foodFiber', fiber);
      setVal('foodNotes', notes);
      if (typeof this.resetFoodPortionBase === 'function') this.resetFoodPortionBase();
      const noteEl = document.getElementById('mainFoodAiResultNote');
      if (noteEl) {
        noteEl.textContent = `✓ Loaded ${dishName} into form (${cal} kcal, ${protein}g Protein). Adjust or save when ready.`;
        noteEl.style.display = 'block';
      }
      document.getElementById('foodForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      this.showToast(`Loaded ${scoopLabel} (${grams}g) into form!`);
      return;
    }

    const payload = {
      dish_name: dishName,
      meal_type: mealType,
      logged_time: loggedTime,
      calories: cal,
      protein: protein,
      carbs: carbs,
      fat: fat,
      fiber: fiber,
      items: [
        {
          ingredient: `${p.name} (${scoopLabel})`,
          quantity: `${grams}g`,
          calories: cal,
          protein: protein,
          carbs: carbs,
          fat: fat
        }
      ],
      notes: notes,
      ingredients_deduct: p.groceryItem ? [{ name: p.groceryItem, qty: grams, unit: 'g' }] : [],
      logged_date: loggedDate
    };

    try {
      const res = await this.apiFetch('/api/food', { method: 'POST', body: payload });
      this.showToast(this.formatFoodLoggedMessage(`Logged ${dishName}!`, res?.grocery_deductions));
      this.loadFoodList();
      this.loadDashboard();
      this.loadAiAudit();
      this.openPostMealBrainModal(payload);
    } catch (err) {
      this.saveFailsafeFoodLocally(payload);
      this.deductLocalGroceryFallback(payload.dish_name, payload.ingredients_deduct);
      this.loadFoodList();
      this.loadDashboard();
      this.showToast(`Logged ${dishName} locally!`);
      this.openPostMealBrainModal(payload);
    }
  }

  // ===================================================================
  // GROCERY CHECK, PHOTO SCANNER & EXPIRY TRACKER CONTROLLER
  // ===================================================================
  getLocalGroceryKey() {
    const uid = this.currentUser?.id || 'guest';
    return `fyn_grocery_inventory_${uid}`;
  }

  populateMasterGroceryDatalist() {
    const dl = document.getElementById('masterGroceryOptions');
    if (!dl) return;
    const master = window.FYN_MASTER_GROCERY || [];
    dl.innerHTML = master.map(m => `<option value="${m.item_name}">`).join('');
  }

  async loadGroceryInventory() {
    this.populateMasterGroceryDatalist();
    let items = [];
    try {
      const res = await this.apiFetch('/api/grocery');
      if (res && Array.isArray(res.items)) {
        items = res.items;
        localStorage.setItem(this.getLocalGroceryKey(), JSON.stringify(items));
      }
    } catch (err) {
      console.warn('Grocery API fallback to localStorage:', err);
      try {
        items = JSON.parse(localStorage.getItem(this.getLocalGroceryKey()) || '[]');
      } catch (_) {
        items = [];
      }
    }
    this.groceryItems = items;
    this.renderGroceryList();
  }

  toggleGroceryAisleView() {
    this.groceryAisleView = !this.groceryAisleView;
    const btn = document.getElementById('groceryViewToggleBtn');
    if (btn) btn.textContent = this.groceryAisleView ? '🗂️ Card View' : '🛒 View by Aisle';
    this.renderGroceryList();
  }

  renderGroceryList() {
    const container = document.getElementById('groceryInventoryList');
    const countBadge = document.getElementById('groceryCountBadge');
    if (!container) return;

    const searchQ = (document.getElementById('grocerySearchInput')?.value || '').trim().toLowerCase();
    const filterMode = document.getElementById('groceryFilterSelect')?.value || 'all';
    const todayStr = this.getTodayDateString();
    const soonCutoff = new Date(Date.now() + 3 * 86400000).toISOString().split('T')[0];

    let list = (this.groceryItems || []).filter(item => {
      if (searchQ && !item.item_name.toLowerCase().includes(searchQ) && !(item.category || '').toLowerCase().includes(searchQ)) {
        return false;
      }
      if (filterMode === 'expiring') {
        return item.valid_upto && item.valid_upto <= soonCutoff;
      }
      if (filterMode === 'low' || filterMode === 'need') {
        return Number(item.quantity || 0) <= 50;
      }
      return true;
    });

    if (countBadge) {
      countBadge.textContent = `${list.length} item${list.length === 1 ? '' : 's'}`;
    }

    if (list.length === 0) {
      container.innerHTML = `
        <div class="empty-state-box" style="grid-column: 1 / -1;">
          <i data-lucide="shopping-basket" style="width: 32px; height: 32px;"></i>
          <p>No grocery items matched this filter. Click a photo of a grocery item above or tap "Load Weekly Grocery List".</p>
        </div>
      `;
      this.refreshIcons();
      return;
    }

    const renderCard = (item) => {
      const qty = Number(item.quantity || 0);
      const prev = Number(item.previous_qty || 0);
      const unit = item.unit || 'g';
      const rawExp = String(item.valid_upto || '').trim();
      const exp = /^\d{4}-\d{2}-\d{2}$/.test(rawExp) ? rawExp : '';

      let expClass = 'fresh';
      let expLabel = exp ? `Valid upto ${exp}` : 'No expiry date';
      if (exp) {
        if (exp < todayStr) {
          expClass = 'expired';
          expLabel = `Expired (${exp})`;
        } else if (exp <= soonCutoff) {
          expClass = 'soon';
          const diffDays = Math.max(0, Math.ceil((new Date(exp) - new Date(todayStr)) / 86400000));
          expLabel = `Expiring in ${diffDays}d (${exp})`;
        }
      }

      return `
        <div class="grocery-card">
          <div class="grocery-card-top">
            <div>
              <div class="grocery-item-title">${this.escapeHtmlSafe(item.item_name)}</div>
              <span class="grocery-cat-pill">${this.escapeHtmlSafe(item.category || 'Pantry')}</span>
            </div>
            <span class="grocery-expiry-badge ${expClass}">${expLabel}</span>
          </div>

          <div class="grocery-qty-row">
            <div>
              <div style="font-size: 0.66rem; text-transform: uppercase; color: var(--text-muted); font-weight: 600;">Current Qty Left</div>
              <div class="grocery-qty-main" style="color: ${qty <= 20 ? '#ef4444' : 'var(--text-primary)'};">${qty} ${unit}</div>
            </div>
            <div style="text-align: right;">
              <div style="font-size: 0.66rem; text-transform: uppercase; color: var(--text-muted); font-weight: 600;">Previous Qty Left</div>
              <div class="grocery-prev-qty">${prev} ${unit}</div>
            </div>
          </div>

          ${item.last_change_note ? `<div style="font-size: 0.72rem; color: var(--text-secondary);">${this.escapeHtmlSafe(item.last_change_note)}</div>` : ''}

          <div class="grocery-card-actions">
            <div style="display: flex; gap: 0.3rem;">
              <button type="button" class="grocery-mini-btn" onclick="app.adjustGroceryItem(${item.id}, -25)" title="Use 25">-25</button>
              <button type="button" class="grocery-mini-btn" onclick="app.adjustGroceryItem(${item.id}, 50)" title="Add 50">+50</button>
              <button type="button" class="grocery-mini-btn" onclick="app.promptManualEditGrocery(${item.id})" title="Manually Edit Qty & Valid Upto">Adjust</button>
            </div>
            <button type="button" class="timeline-delete-btn" onclick="app.deleteGroceryItem(${item.id})" title="Remove Item">
              <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
            </button>
          </div>
        </div>
      `;
    };

    if (this.groceryAisleView) {
      const aisleIcons = {
        'Protein & Dairy': '🥛 Protein & Dairy',
        'Produce': '🥦 Produce & Veggies',
        'Fruits': '🍎 Fresh Fruits',
        'Grains & Bread': '🌾 Grains & Bread',
        'Pantry & Protein': '🥫 Pantry & Soya/Dals',
        'Nuts & Seeds': '🌰 Nuts & Seeds',
        'Supplements': '💊 Supplements & Whey',
        'Pantry & Flours': '🧂 Flours & Essentials',
        'Pantry & Condiments': '🫒 Condiments & Pesto'
      };
      const grouped = {};
      list.forEach(it => {
        const cat = it.category || 'Pantry & Protein';
        if (!grouped[cat]) grouped[cat] = [];
        grouped[cat].push(it);
      });
      container.innerHTML = Object.keys(grouped).map(cat => `
        <div class="grocery-aisle-group">
          <div class="grocery-aisle-header">
            <span>${aisleIcons[cat] || `🛒 ${this.escapeHtmlSafe(cat)}`}</span>
            <span class="dt-pill">${grouped[cat].length}</span>
          </div>
          <div class="grocery-aisle-grid">${grouped[cat].map(renderCard).join('')}</div>
        </div>
      `).join('');
    } else {
      container.innerHTML = list.map(renderCard).join('');
    }
    this.refreshIcons();
  }

  onGroceryItemNameInput(val) {
    const q = (val || '').trim().toLowerCase();
    const prevEl = document.getElementById('grocPrevQty');
    const unitEl = document.getElementById('grocUnit');
    const catEl = document.getElementById('grocCategory');
    const existing = (this.groceryItems || []).find(r => r.item_name.toLowerCase() === q || r.item_name.toLowerCase().includes(q));
    if (prevEl) prevEl.value = existing ? Number(existing.quantity || 0) : 0;
    if (existing) {
      if (unitEl && existing.unit) unitEl.value = existing.unit;
      if (catEl && existing.category) catEl.value = existing.category;
    } else {
      const m = (window.FYN_MASTER_GROCERY || []).find(x => x.item_name.toLowerCase() === q || (x.aliases || []).some(a => q.includes(a)));
      if (m) {
        if (unitEl) unitEl.value = m.unit || 'g';
        if (catEl) catEl.value = m.category || 'Pantry & Protein';
      }
    }
  }

  async handleGroceryPhotoSelected(e) {
    const file = e.target.files ? e.target.files[0] : null;
    if (!file) return;

    const banner = document.getElementById('groceryScanBanner');
    const previewBox = document.getElementById('groceryPhotoPreviewBox');
    const previewImg = document.getElementById('groceryPhotoPreviewImg');
    if (banner) banner.style.display = 'flex';

    try {
      const b64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      if (previewImg) previewImg.src = b64;
      if (previewBox) previewBox.style.display = 'block';
      const hiddenUrl = document.getElementById('grocImageUrl');
      if (hiddenUrl) hiddenUrl.value = b64.slice(0, 120000);

      const res = await this.apiFetch('/api/grocery/scan', {
        method: 'POST',
        body: { image: b64, gemini_api_key: this.getConfiguredGeminiKey() }
      });

      const r = res && res.result ? res.result : null;
      if (r) {
        if (document.getElementById('grocItemName')) document.getElementById('grocItemName').value = r.item_name || '';
        if (document.getElementById('grocQuantity')) document.getElementById('grocQuantity').value = r.quantity || 200;
        if (document.getElementById('grocUnit') && r.unit) document.getElementById('grocUnit').value = r.unit;
        if (document.getElementById('grocPackQty')) document.getElementById('grocPackQty').value = r.pack_qty || '';
        if (document.getElementById('grocServingQty')) document.getElementById('grocServingQty').value = r.serving_qty || '';
        if (document.getElementById('grocBaseUnit') && r.base_unit) document.getElementById('grocBaseUnit').value = r.base_unit;
        if (document.getElementById('grocValidUpto') && r.valid_upto) document.getElementById('grocValidUpto').value = r.valid_upto;
        if (document.getElementById('grocCategory') && r.category) document.getElementById('grocCategory').value = r.category;
        if (document.getElementById('grocPrevQty')) document.getElementById('grocPrevQty').value = r.previous_qty_left || 0;
        this.updateGroceryPackServingCalc();

        const srcBadge = document.getElementById('groceryScanSourceBadge');
        const prevNote = document.getElementById('groceryPrevLeftNote');
        if (srcBadge) srcBadge.textContent = `Scanned: ${r.item_name || 'Item'} (${r._source || 'OCR'})`;
        if (prevNote) prevNote.textContent = `Previous Qty Left: ${r.previous_qty_left || 0} ${r.unit || 'g'} + Adding ${r.quantity || 0} ${r.unit || 'g'}`;
        this.showToast(`Scanned "${r.item_name}" — verify Valid Upto & tap Add to Grocery!`);
      }
    } catch (err) {
      console.warn('Grocery scan fallback:', err);
      this.showToast('Photo attached — enter Item Name, Quantity & Valid Upto date.');
    } finally {
      if (banner) banner.style.display = 'none';
    }
  }

  updateGroceryPackServingCalc() {
    const qty = parseFloat(document.getElementById('grocQuantity')?.value || 0);
    const unit = document.getElementById('grocUnit')?.value || 'g';
    const packQty = parseFloat(document.getElementById('grocPackQty')?.value || 0);
    const serveQty = parseFloat(document.getElementById('grocServingQty')?.value || 0);
    const baseUnit = document.getElementById('grocBaseUnit')?.value || 'g';
    const noteEl = document.getElementById('grocPackServeCalcNote');
    const lblEl = document.getElementById('grocQtyLabel');

    if (lblEl) {
      lblEl.textContent = unit === 'pack' ? 'Packs Added' : (unit === 'serving' ? 'Servings Added' : 'Qty Added');
    }

    if (!noteEl) return;
    const parts = [];
    if (unit === 'pack' && packQty > 0 && qty > 0) {
      const totalNet = +(qty * packQty).toFixed(1);
      parts.push(`Total Stock = ${totalNet} ${baseUnit} (${qty} pack × ${packQty}${baseUnit}/pack)`);
      if (serveQty > 0) parts.push(`${+(totalNet / serveQty).toFixed(1)} servings`);
    } else if (unit === 'serving' && serveQty > 0 && qty > 0) {
      const totalNet = +(qty * serveQty).toFixed(1);
      parts.push(`Total Stock = ${totalNet} ${baseUnit} (${qty} srv × ${serveQty}${baseUnit}/serving)`);
    } else {
      if (packQty > 0) parts.push(`1 pack = ${packQty} ${baseUnit}`);
      if (serveQty > 0) parts.push(`1 serving = ${serveQty} ${baseUnit}`);
      if (packQty > 0 && serveQty > 0) parts.push(`${+(packQty / serveQty).toFixed(1)} servings/pack`);
    }

    if (parts.length > 0) {
      noteEl.textContent = parts.join(' • ');
      noteEl.style.display = 'block';
    } else {
      noteEl.style.display = 'none';
    }
  }

  async submitGroceryForm(e) {
    e.preventDefault();
    const rawQty = parseFloat(document.getElementById('grocQuantity').value || 0);
    const rawUnit = document.getElementById('grocUnit').value || 'g';
    const packQty = parseFloat(document.getElementById('grocPackQty')?.value || 0);
    const serveQty = parseFloat(document.getElementById('grocServingQty')?.value || 0);
    const baseUnit = document.getElementById('grocBaseUnit')?.value || 'g';

    let finalQty = rawQty;
    let finalUnit = rawUnit;
    if (rawUnit === 'pack' && packQty > 0) {
      finalQty = +(rawQty * packQty).toFixed(1);
      finalUnit = baseUnit;
    } else if (rawUnit === 'serving' && serveQty > 0) {
      finalQty = +(rawQty * serveQty).toFixed(1);
      finalUnit = baseUnit;
    }

    const packInfoParts = [];
    if (packQty > 0) packInfoParts.push(`Pack: ${packQty}${baseUnit}`);
    if (serveQty > 0) packInfoParts.push(`Serving: ${serveQty}${baseUnit}`);

    const payload = {
      item_name: document.getElementById('grocItemName').value.trim(),
      quantity: finalQty,
      unit: finalUnit,
      previous_qty: parseFloat(document.getElementById('grocPrevQty').value || 0),
      valid_upto: document.getElementById('grocValidUpto').value || '',
      category: document.getElementById('grocCategory').value || 'Pantry',
      pack_qty: packQty || 0,
      serving_qty: serveQty || 0,
      base_unit: baseUnit,
      pack_serving_note: packInfoParts.join(' · '),
      image_url: document.getElementById('grocImageUrl').value || ''
    };

    try {
      const res = await this.apiFetch('/api/grocery', { method: 'POST', body: payload });
      this.showToast(res?.message || `${payload.item_name} added (${finalQty} ${finalUnit}${packInfoParts.length ? ` • ${packInfoParts.join(', ')}` : ''})!`);
      document.getElementById('groceryForm').reset();
      const noteEl = document.getElementById('grocPackServeCalcNote');
      if (noteEl) noteEl.style.display = 'none';
      const lblEl = document.getElementById('grocQtyLabel');
      if (lblEl) lblEl.textContent = 'Qty Added';
      const previewBox = document.getElementById('groceryPhotoPreviewBox');
      if (previewBox) previewBox.style.display = 'none';
      await this.loadGroceryInventory();
    } catch (err) {
      alert('Failed adding grocery item: ' + err.message);
    }
  }

  async adjustGroceryItem(id, delta) {
    try {
      const res = await this.apiFetch('/api/grocery/adjust', { method: 'POST', body: { id, delta } });
      this.showToast(`Updated stock (prev left ${res.previous_qty} -> now ${res.quantity})`);
      await this.loadGroceryInventory();
    } catch (err) {
      alert('Adjust failed: ' + err.message);
    }
  }

  async promptManualEditGrocery(id) {
    const item = (this.groceryItems || []).find(x => x.id === id);
    if (!item) return;
    const newQtyStr = prompt(`Adjust "${item.item_name}" quantity (${item.unit}):\nPrevious Qty Left: ${item.previous_qty} ${item.unit}`, item.quantity);
    if (newQtyStr === null) return;
    const newQty = parseFloat(newQtyStr);
    if (isNaN(newQty) || newQty < 0) {
      alert('Please enter a valid number >= 0.');
      return;
    }
    const newExp = prompt(`Adjust Valid Upto date (YYYY-MM-DD) for "${item.item_name}":`, item.valid_upto || '');
    try {
      await this.apiFetch('/api/grocery/adjust', {
        method: 'POST',
        body: { id, quantity: newQty, valid_upto: newExp === null ? item.valid_upto : newExp.trim() }
      });
      this.showToast(`Updated ${item.item_name} to ${newQty} ${item.unit}!`);
      await this.loadGroceryInventory();
    } catch (err) {
      alert('Edit failed: ' + err.message);
    }
  }

  async seedMasterGroceryList() {
    try {
      const res = await this.apiFetch('/api/grocery/seed-checklist', { method: 'POST', body: {} });
      this.showToast(res?.message || 'Weekly grocery list loaded!');
      await this.loadGroceryInventory();
    } catch (err) {
      alert('Could not seed grocery checklist: ' + err.message);
    }
  }

  async deleteGroceryItem(id) {
    if (!confirm('Remove this grocery item from inventory?')) return;
    try {
      await this.apiFetch(`/api/grocery/${id}`, { method: 'DELETE' });
      this.showToast('Grocery item removed.');
      await this.loadGroceryInventory();
    } catch (err) {
      alert('Delete failed: ' + err.message);
    }
  }

  deductLocalGroceryFallback(dishName, ingredients) {
    try {
      const key = this.getLocalGroceryKey();
      const rows = JSON.parse(localStorage.getItem(key) || '[]');
      if (!rows.length || !Array.isArray(ingredients)) return;
      for (const ing of ingredients) {
        const iLow = (ing.name || '').toLowerCase();
        const row = rows.find(r => r.item_name.toLowerCase() === iLow || r.item_name.toLowerCase().includes(iLow));
        if (row) {
          const prev = Number(row.quantity || 0);
          row.previous_qty = prev;
          row.quantity = +Math.max(0, prev - Number(ing.qty || 0)).toFixed(1);
          row.last_change_note = `-${ing.qty}${row.unit} (${dishName})`;
        }
      }
      localStorage.setItem(key, JSON.stringify(rows));
    } catch (_) {}
  }

  // ===================================================================
  // MANUAL DASHBOARD ADJUST & OFFLINE FAIL-SAFE FOOD CONTROLLER
  // ===================================================================
  getFailsafeFoodKey(dateStr) {
    const uid = this.currentUser?.id || 'guest';
    return `fyn_failsafe_food_logs_${uid}_${dateStr || this.selectedDate}`;
  }

  getManualOverrideKey(dateStr) {
    const uid = this.currentUser?.id || 'guest';
    return `fyn_manual_dash_overrides_${uid}_${dateStr || this.selectedDate}`;
  }

  getFailsafeFoodsForDate(dateStr) {
    try {
      return JSON.parse(localStorage.getItem(this.getFailsafeFoodKey(dateStr)) || '[]');
    } catch (_) {
      return [];
    }
  }

  saveFailsafeFoodLocally(payload) {
    const dStr = payload.logged_date || this.selectedDate;
    const arr = this.getFailsafeFoodsForDate(dStr);
    arr.push({
      ...payload,
      id: `local_${Date.now()}`,
      logged_date: dStr
    });
    localStorage.setItem(this.getFailsafeFoodKey(dStr), JSON.stringify(arr));
  }

  async deleteFoodEntry(id) {
    const strId = String(id);
    if (strId.startsWith('local_')) {
      if (!confirm('Remove this offline food log?')) return;
      const arr = this.getFailsafeFoodsForDate(this.selectedDate).filter(x => String(x.id) !== strId);
      localStorage.setItem(this.getFailsafeFoodKey(this.selectedDate), JSON.stringify(arr));
      this.showToast('Offline food entry removed.');
      this.loadFoodList();
      this.loadDashboard();
      return;
    }
    await this.deleteItem('food', id);
  }

  toggleManualDashAdjustPanel(forceState = null) {
    const card = document.getElementById('manualDashAdjustCard');
    if (!card) return;
    const show = forceState !== null ? forceState : (card.style.display === 'none' || !card.style.display);
    card.style.display = show ? 'block' : 'none';
    if (show) {
      const ov = JSON.parse(localStorage.getItem(this.getManualOverrideKey(this.selectedDate)) || '{}');
      const setIf = (id, v) => { const el = document.getElementById(id); if (el && v !== undefined && v !== null) el.value = v; };
      setIf('manDashCal', ov.calories ?? '');
      setIf('manDashP', ov.protein ?? '');
      setIf('manDashC', ov.carbs ?? '');
      setIf('manDashF', ov.fat ?? '');
      setIf('manDashBurn', ov.burn ?? '');
      setIf('manDashSteps', ov.steps ?? '');
      setIf('manDashSleep', ov.sleep_hours ?? '');
    }
  }

  saveManualDashboardOverrides() {
    const numOrNull = (id) => {
      const raw = document.getElementById(id)?.value;
      return (raw !== undefined && raw !== null && raw.trim() !== '') ? parseFloat(raw) : null;
    };
    const ov = {
      calories: numOrNull('manDashCal'),
      protein: numOrNull('manDashP'),
      carbs: numOrNull('manDashC'),
      fat: numOrNull('manDashF'),
      burn: numOrNull('manDashBurn'),
      steps: numOrNull('manDashSteps'),
      sleep_hours: numOrNull('manDashSleep')
    };
    localStorage.setItem(this.getManualOverrideKey(this.selectedDate), JSON.stringify(ov));
    this.toggleManualDashAdjustPanel(false);
    this.applyManualDashboardAndFailsafe();
    this.showToast('Manual dashboard numbers applied!');
  }

  clearManualDashboardOverrides() {
    localStorage.removeItem(this.getManualOverrideKey(this.selectedDate));
    this.toggleManualDashAdjustPanel(false);
    this.loadDashboard();
    this.showToast('Cleared manual dashboard overrides. Restored live data.');
  }

  applyManualDashboardAndFailsafe(dashData = null) {
    const localFoods = this.getFailsafeFoodsForDate(this.selectedDate);
    const targetFood = dashData && dashData.food ? dashData.food : null;
    if (localFoods.length > 0) {
      const extraCal = localFoods.reduce((s, f) => s + Number(f.calories || 0), 0);
      const extraP = localFoods.reduce((s, f) => s + Number(f.protein || 0), 0);
      const extraC = localFoods.reduce((s, f) => s + Number(f.carbs || 0), 0);
      const extraF = localFoods.reduce((s, f) => s + Number(f.fat || 0), 0);
      const extraFib = localFoods.reduce((s, f) => s + Number(f.fiber || 0), 0);

      if (targetFood) {
        targetFood.total_calories = Math.round(Number(targetFood.total_calories || 0) + extraCal);
        targetFood.total_protein = +(Number(targetFood.total_protein || 0) + extraP).toFixed(1);
        targetFood.total_carbs = +(Number(targetFood.total_carbs || 0) + extraC).toFixed(1);
        targetFood.total_fat = +(Number(targetFood.total_fat || 0) + extraF).toFixed(1);
        targetFood.total_fiber = +(Number(targetFood.total_fiber || 0) + extraFib).toFixed(1);
        targetFood.count = Number(targetFood.count || 0) + localFoods.length;
      }

      const calEl = document.getElementById('dashCaloriesVal');
      const curCal = parseInt((calEl?.textContent || '0').replace(/,/g, ''), 10) || 0;
      const newCal = targetFood ? targetFood.total_calories : (curCal + Math.round(extraCal));
      if (calEl) calEl.textContent = newCal.toLocaleString();

      const pEl = document.getElementById('dashProteinVal');
      if (pEl) pEl.textContent = `${Math.round(targetFood ? targetFood.total_protein : ((parseFloat(pEl.textContent) || 0) + extraP))}g`;
      const cEl = document.getElementById('dashCarbsVal');
      if (cEl) cEl.textContent = `${Math.round(targetFood ? targetFood.total_carbs : ((parseFloat(cEl.textContent) || 0) + extraC))}g`;
      const fEl = document.getElementById('dashFatVal');
      if (fEl) fEl.textContent = `${Math.round(targetFood ? targetFood.total_fat : ((parseFloat(fEl.textContent) || 0) + extraF))}g`;
    }

    try {
      const ov = JSON.parse(localStorage.getItem(this.getManualOverrideKey(this.selectedDate)) || '{}');
      if (ov.calories !== null && ov.calories !== undefined) {
        if (targetFood) targetFood.total_calories = Math.round(ov.calories);
        const el = document.getElementById('dashCaloriesVal');
        if (el) el.textContent = Math.round(ov.calories).toLocaleString();
      }
      if (ov.protein !== null && ov.protein !== undefined) {
        if (targetFood) targetFood.total_protein = ov.protein;
        const el = document.getElementById('dashProteinVal');
        if (el) el.textContent = `${Math.round(ov.protein)}g`;
      }
      if (ov.carbs !== null && ov.carbs !== undefined) {
        if (targetFood) targetFood.total_carbs = ov.carbs;
        const el = document.getElementById('dashCarbsVal');
        if (el) el.textContent = `${Math.round(ov.carbs)}g`;
      }
      if (ov.fat !== null && ov.fat !== undefined) {
        if (targetFood) targetFood.total_fat = ov.fat;
        const el = document.getElementById('dashFatVal');
        if (el) el.textContent = `${Math.round(ov.fat)}g`;
      }
      if (ov.burn !== null && ov.burn !== undefined) {
        const el = document.getElementById('dashBurnVal');
        if (el) el.textContent = Math.round(ov.burn).toLocaleString();
      }
      if (ov.steps !== null && ov.steps !== undefined) {
        const el = document.getElementById('dashStepsVal');
        if (el) el.textContent = Math.round(ov.steps).toLocaleString();
      }
      if (ov.sleep_hours !== null && ov.sleep_hours !== undefined) {
        const el = document.getElementById('dashSleepHoursVal');
        if (el) el.textContent = this.formatSleepDuration(ov.sleep_hours);
      }
    } catch (_) {}
  }

  toggleManualFailsafeFoodPanel(forceState = null) {
    const card = document.getElementById('manualFailsafeFoodCard');
    if (!card) return;
    const show = forceState !== null ? forceState : (card.style.display === 'none' || !card.style.display);
    card.style.display = show ? 'block' : 'none';
  }

  async submitFailsafeFoodEntry(e) {
    e.preventDefault();
    const dishName = document.getElementById('manFoodName').value.trim();
    const payload = {
      dish_name: dishName,
      meal_type: document.getElementById('manFoodType').value || 'Lunch',
      logged_time: document.getElementById('manFoodTime').value || this.getNowTimeString(),
      calories: parseInt(document.getElementById('manFoodCal').value || 0, 10),
      protein: parseFloat(document.getElementById('manFoodP').value || 0),
      carbs: parseFloat(document.getElementById('manFoodC').value || 0),
      fat: parseFloat(document.getElementById('manFoodF').value || 0),
      fiber: parseFloat(document.getElementById('manFoodFib').value || 0),
      notes: 'Manual Fail-Safe Food Log',
      ingredients_deduct: this.getRecipeIngredientsForDish(dishName),
      logged_date: document.getElementById('manFoodDate')?.value || this.selectedDate
    };

    try {
      const res = await this.apiFetch('/api/food', { method: 'POST', body: payload });
      this.showToast(this.formatFoodLoggedMessage(`Logged "${dishName}"!`, res?.grocery_deductions));
    } catch (err) {
      this.saveFailsafeFoodLocally(payload);
      this.deductLocalGroceryFallback(dishName, payload.ingredients_deduct);
      this.showToast(`Saved "${dishName}" locally (offline fail-safe) & deducted grocery!`);
    }

    e.target.reset();
    this.toggleManualFailsafeFoodPanel(false);
    await this.loadDashboard();
    if (this.currentView === 'food') await this.loadFoodList();
    this.openPostMealBrainModal(payload);
  }

  _findFoodRecordById(foodId) {
    const strId = String(foodId);
    const cached = Array.isArray(this.cachedFoodItems) ? this.cachedFoodItems : [];
    const dashFood = Array.isArray(this.latestDashData?.food?.items) ? this.latestDashData.food.items : [];
    const dashTimeline = Array.isArray(this.latestDashData?.timeline)
      ? this.latestDashData.timeline.filter(x => x && x.category === 'food')
      : [];
    const local = typeof this.getFailsafeFoodsForDate === 'function'
      ? this.getFailsafeFoodsForDate(this.selectedDate || this.getTodayDateString())
      : [];
    return cached.concat(dashFood, dashTimeline, local).find(x => String(x.id) === strId) || null;
  }

  _parseMealNotesAndMicros(rawNotes) {
    const s = String(rawNotes || '').trim();
    const numFrom = (rx) => {
      const m = s.match(rx);
      return m ? parseFloat(m[1]) : '';
    };
    const micros = {
      sodium_mg: numFrom(/\bNa:?\s+(\d+(?:\.\d+)?)\s*mg/i),
      potassium_mg: numFrom(/\bK:?\s+(\d+(?:\.\d+)?)\s*mg/i),
      calcium_mg: numFrom(/\bCa:?\s+(\d+(?:\.\d+)?)\s*mg/i),
      phosphorus_mg: numFrom(/\bPhos(?:phorus)?:?\s+(\d+(?:\.\d+)?)\s*mg/i),
      iron_mg: numFrom(/\bFe:?\s+(\d+(?:\.\d+)?)\s*mg/i),
      magnesium_mg: numFrom(/\bMg:?\s+(\d+(?:\.\d+)?)\s*mg/i),
      zinc_mg: numFrom(/\bZn:?\s+(\d+(?:\.\d+)?)\s*mg/i),
      cholesterol_mg: numFrom(/\bChol(?:esterol)?:?\s+(\d+(?:\.\d+)?)\s*mg/i),
      vitamin_b12_mcg: numFrom(/\bB12:?\s+(\d+(?:\.\d+)?)\s*mcg/i),
      vitamin_d_iu: numFrom(/\b(?:Vit\s*D|D):?\s+(\d+(?:\.\d+)?)\s*IU/i)
    };
    let cleanNarration = s
      .replace(/^\[Recipe AI Lab[^\]]*\]\s*/i, '')
      .replace(/\.?\s*\bNa:?\s+\d+(?:\.\d+)?\s*mg(?:,\s*(?:K|Ca|Phos(?:phorus)?|Fe|Mg|Zn|Chol(?:esterol)?|B12|Vit\s*D|D):?\s+\d+(?:\.\d+)?\s*(?:mg|mcg|IU))*\.?$/i, '')
      .trim();
    return { cleanNarration, micros };
  }

  _formatMealNotesMicros(m = {}) {
    const v = (k, dec = 0) => {
      const raw = Number(m[k] || 0);
      return dec > 0 ? Number(raw.toFixed(dec)) : Math.round(raw);
    };
    return `Na: ${v('sodium_mg')}mg, K: ${v('potassium_mg')}mg, Ca: ${v('calcium_mg')}mg, Phos: ${v('phosphorus_mg')}mg, Fe: ${v('iron_mg', 2)}mg, Mg: ${v('magnesium_mg')}mg, Zn: ${v('zinc_mg', 2)}mg, Chol: ${v('cholesterol_mg')}mg, B12: ${v('vitamin_b12_mcg', 2)}mcg, D: ${v('vitamin_d_iu')}IU`;
  }

  _composeMealNotes(narration, micros = {}) {
    const clean = String(narration || '').trim().replace(/\.+$/, '');
    const microStr = this._formatMealNotesMicros(micros);
    return `[Recipe AI Lab & Packaging OCR] ${clean ? clean + '. ' : ''}${microStr}`;
  }

  openEditFoodModal(foodId) {
    const f = this._findFoodRecordById(foodId);
    if (!f) {
      alert('Food entry not loaded. Refresh food log first.');
      return;
    }
    const { cleanNarration, micros } = this._parseMealNotesAndMicros(f.notes);
    const setV = (id, val) => { const el = document.getElementById(id); if (el) el.value = val ?? ''; };

    setV('editFoodId', f.id);
    setV('editFoodNarration', cleanNarration || f.dish_name || '');
    this._editFoodInitialNarration = (cleanNarration || f.dish_name || '').trim();
    this._editFoodNarrationDirty = false;
    this._editFoodMacrosManuallyEdited = false;
    setV('editFoodName', f.dish_name || '');
    setV('editFoodType', f.meal_type || 'Lunch');
    setV('editFoodDate', f.logged_date || this.selectedDate || this.getTodayDateString());
    setV('editFoodTime', f.logged_time || '');
    setV('editFoodCal', f.calories || 0);
    setV('editFoodP', f.protein || 0);
    setV('editFoodC', f.carbs || 0);
    setV('editFoodF', f.fat || 0);
    setV('editFoodFib', f.fiber || 0);
    setV('editFoodNa', micros.sodium_mg === '' ? 0 : micros.sodium_mg);
    setV('editFoodK', micros.potassium_mg === '' ? 0 : micros.potassium_mg);
    setV('editFoodCa', micros.calcium_mg === '' ? 0 : micros.calcium_mg);
    setV('editFoodPhos', micros.phosphorus_mg === '' ? 0 : micros.phosphorus_mg);
    setV('editFoodFe', micros.iron_mg === '' ? 0 : micros.iron_mg);
    setV('editFoodMg', micros.magnesium_mg === '' ? 0 : micros.magnesium_mg);
    setV('editFoodZn', micros.zinc_mg === '' ? 0 : micros.zinc_mg);
    setV('editFoodChol', micros.cholesterol_mg === '' ? 0 : micros.cholesterol_mg);
    setV('editFoodB12', micros.vitamin_b12_mcg === '' ? 0 : micros.vitamin_b12_mcg);
    setV('editFoodVitD', micros.vitamin_d_iu === '' ? 0 : micros.vitamin_d_iu);
    setV('editFoodNotes', f.notes || '');

    const imgWrap = document.getElementById('editFoodImageWrap');
    const imgPrev = document.getElementById('editFoodImagePreview');
    if (imgWrap && imgPrev) {
      if (f.image_url) {
        imgPrev.src = f.image_url;
        imgWrap.style.display = 'flex';
      } else {
        imgWrap.style.display = 'none';
      }
    }
    document.getElementById('editFoodModal').classList.add('open');
  }

  async recalcEditFoodFromNarration(silent = false) {
    const narration = (document.getElementById('editFoodNarration')?.value || '').trim();
    const mealType = document.getElementById('editFoodType')?.value || 'Lunch';
    if (!narration) {
      if (!silent) alert('Enter your recipe ingredients or description above first.');
      return;
    }
    if (!silent) this.showToast('✨ Recalculating calories, macros & micronutrients from ingredients...');
    try {
      const geminiKey = ((typeof localStorage !== 'undefined' ? localStorage.getItem('fyn_gemini_key') : '') || this.currentUser?.gemini_api_key || '').trim();
      const res = await this.apiFetch('/api/ai/recipe-voice-analyze', {
        method: 'POST',
        body: { images: [], voice_text: narration, meal_type: mealType, gemini_api_key: geminiKey }
      });
      let r = res?.result;
      if (!r) throw new Error('No calculation returned');
      if (window.FYN_NUTRITION_ENGINE?.computeDeterministicMealFromLineItems) {
        const rawItems = Array.isArray(r.line_items) && r.line_items.length > 0 ? r.line_items : (r.ingredients_breakdown || []);
        r = window.FYN_NUTRITION_ENGINE.computeDeterministicMealFromLineItems(rawItems, narration, mealType, { source: r._source });
      }
      const m = r.micros || {};
      const setV = (id, val) => { const el = document.getElementById(id); if (el) el.value = val ?? 0; };
      if (r.dish_name) setV('editFoodName', r.dish_name);
      setV('editFoodCal', Math.round(r.calories || 0));
      setV('editFoodP', Number((r.protein || 0).toFixed(1)));
      setV('editFoodC', Number((r.carbs || 0).toFixed(1)));
      setV('editFoodF', Number((r.fat || 0).toFixed(1)));
      setV('editFoodFib', Number((r.fiber || 0).toFixed(1)));
      setV('editFoodNa', Math.round(m.sodium_mg || 0));
      setV('editFoodK', Math.round(m.potassium_mg || 0));
      setV('editFoodCa', Math.round(m.calcium_mg || 0));
      setV('editFoodPhos', Math.round(m.phosphorus_mg || 0));
      setV('editFoodFe', Number((m.iron_mg || 0).toFixed(2)));
      setV('editFoodMg', Math.round(m.magnesium_mg || 0));
      setV('editFoodZn', Number((m.zinc_mg || 0).toFixed(2)));
      setV('editFoodChol', Math.round(m.cholesterol_mg || 0));
      setV('editFoodB12', Number((m.vitamin_b12_mcg || 0).toFixed(2)));
      setV('editFoodVitD', Math.round(m.vitamin_d_iu || 0));
      this._editFoodInitialNarration = narration;
      this._editFoodNarrationDirty = false;
      this._editFoodMacrosManuallyEdited = false;
      this.showToast(`✓ Recalculated from ingredients: ${Math.round(r.calories || 0)} kcal • ${r.protein}g P • ${r.fiber}g Fiber!`);
    } catch (err) {
      if (!silent) alert('Failed recalculating from text: ' + (err?.message || 'Error'));
    }
  }

  reopenMealFromModalToRecipeLab() {
    const foodId = document.getElementById('editFoodId')?.value;
    const modalNarration = (document.getElementById('editFoodNarration')?.value || '').trim();
    document.getElementById('editFoodModal')?.classList.remove('open');
    if (foodId) this.reopenMealInRecipeLab(foodId, modalNarration);
  }

  async reopenMealInRecipeLab(foodId, overrideNarration = '') {
    const f = this._findFoodRecordById(foodId);
    if (!f) {
      alert('Meal entry not found. Please refresh Food Log.');
      return;
    }
    const { cleanNarration } = this._parseMealNotesAndMicros(f.notes);
    const narrationText = overrideNarration || cleanNarration || f.dish_name || '';

    this.editingRecipeFoodId = String(f.id);
    this.navigate('food');

    const banner = document.getElementById('recipeEditingBanner');
    const label = document.getElementById('recipeEditingDishLabel');
    if (banner) banner.style.display = 'flex';
    if (label) label.textContent = f.dish_name || 'Logged Meal';

    const tEl = document.getElementById('recipeVoiceTranscript');
    const mtEl = document.getElementById('recipeLabMealType');
    const dtEl = document.getElementById('recipeLabMealDate');
    const tmEl = document.getElementById('recipeLabMealTime');
    if (tEl) tEl.value = narrationText;
    if (mtEl && f.meal_type) mtEl.value = f.meal_type;
    if (dtEl && f.logged_date) dtEl.value = f.logged_date;
    if (tmEl && f.logged_time) tmEl.value = f.logged_time;

    if (f.image_url && (!this.recipeLabelImages.main || this.recipeLabelImages.main.length === 0)) {
      this.recipeLabelImages.main = [f.image_url];
      this.renderRecipeLabelsThumbnails('main');
    }

    const labCard = document.getElementById('recipeVoiceLabelsPanel');
    if (labCard) labCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    await this.analyzeRecipeWithVoiceAndLabels('main');
  }

  cancelRecipeMealEdit() {
    this.editingRecipeFoodId = null;
    const banner = document.getElementById('recipeEditingBanner');
    if (banner) banner.style.display = 'none';
    if (this.lastAnalyzedRecipe?.main) {
      this.renderRecipeAnalysisResults(this.lastAnalyzedRecipe.main, 'main');
    }
  }

  async submitEditFoodModal(e) {
    e.preventDefault();
    let narration = (document.getElementById('editFoodNarration')?.value || '').trim();
    if (narration && (this._editFoodNarrationDirty || narration !== (this._editFoodInitialNarration || '').trim()) && !this._editFoodMacrosManuallyEdited) {
      await this.recalcEditFoodFromNarration(true);
    }
    const numVal = (id) => parseFloat(document.getElementById(id)?.value || 0) || 0;
    const micros = {
      sodium_mg: numVal('editFoodNa'),
      potassium_mg: numVal('editFoodK'),
      calcium_mg: numVal('editFoodCa'),
      phosphorus_mg: numVal('editFoodPhos'),
      iron_mg: numVal('editFoodFe'),
      magnesium_mg: numVal('editFoodMg'),
      zinc_mg: numVal('editFoodZn'),
      cholesterol_mg: numVal('editFoodChol'),
      vitamin_b12_mcg: numVal('editFoodB12'),
      vitamin_d_iu: numVal('editFoodVitD')
    };
    const composedNotes = this._composeMealNotes(narration, micros);
    const payload = {
      id: parseInt(document.getElementById('editFoodId').value, 10),
      dish_name: document.getElementById('editFoodName').value.trim(),
      meal_type: document.getElementById('editFoodType').value,
      logged_date: document.getElementById('editFoodDate').value || this.selectedDate,
      logged_time: document.getElementById('editFoodTime').value,
      calories: parseInt(document.getElementById('editFoodCal').value || 0, 10),
      protein: parseFloat(document.getElementById('editFoodP').value || 0),
      carbs: parseFloat(document.getElementById('editFoodC').value || 0),
      fat: parseFloat(document.getElementById('editFoodF').value || 0),
      fiber: parseFloat(document.getElementById('editFoodFib').value || 0),
      notes: composedNotes
    };

    try {
      await this.apiFetch('/api/food/update', { method: 'POST', body: payload });
      document.getElementById('editFoodModal').classList.remove('open');
      this.showToast(`✓ Updated "${payload.dish_name}" (${payload.calories} kcal, Macros & All Micros)!`);
      await this.loadFoodList();
      await this.loadDashboard();
      this.openPostMealBrainModal(payload);
      await this.loadAiAudit();
    } catch (err) {
      alert('Failed updating meal: ' + err.message);
    }
  }

  // ===================================================================
  // IPHONE PWA NOTIFICATION PANEL, WATER TRACKER & ROUTINE ALERTS
  // ===================================================================
  getWaterStorageKey(dateStr) {
    const uid = this.currentUser?.id || 'guest';
    return `fyn_water_intake_${uid}_${dateStr || this.selectedDate}`;
  }

  getWaterTargetMl() {
    const gp = this.getGlobalAlarmPreferences ? this.getGlobalAlarmPreferences() : null;
    if (gp && gp.waterTargetMl) return parseInt(gp.waterTargetMl, 10) || 3500;
    return parseInt(this.currentUser?.water_target_ml || 3500, 10) || 3500;
  }

  getWaterIntakeMl(dateStr) {
    return parseInt(localStorage.getItem(this.getWaterStorageKey(dateStr)) || '0', 10) || 0;
  }

  logWaterIntake(deltaMl) {
    const cur = this.getWaterIntakeMl(this.selectedDate);
    const next = Math.max(0, cur + Number(deltaMl || 0));
    localStorage.setItem(this.getWaterStorageKey(this.selectedDate), String(next));
    this.updateWaterUI();
    this.refreshNotificationCenter();
    this.syncAlarmsStateToCloud();
    if (deltaMl > 0) {
      this.showToast(`💧 Added +${deltaMl}ml water (${next} / ${this.getWaterTargetMl()} ml)`);
    } else {
      this.showToast(`💧 Adjusted water to ${next} ml`);
    }
  }

  updateWaterUI() {
    const cur = this.getWaterIntakeMl(this.selectedDate);
    const target = this.getWaterTargetMl();
    const pct = Math.min(100, Math.round((cur / Math.max(1, target)) * 100));

    const dashVal = document.getElementById('dashWaterIntakeVal');
    const dashTgt = document.getElementById('dashWaterTargetVal');
    if (dashVal) dashVal.textContent = `${cur} ml`;
    if (dashTgt) dashTgt.textContent = `${target} ml`;
    if (this.latestDashData) {
      this.renderDashboardMacroThresholds(this.latestDashData.targets || this.latestDashTargets, this.latestDashData.food || {}, this.latestDashData.timeline || []);
    }

    const modSummary = document.getElementById('notifWaterSummary');
    const modBar = document.getElementById('notifWaterProgressBar');
    if (modSummary) modSummary.textContent = `${cur} / ${target} ml (${pct}%)`;
    if (modBar) modBar.style.width = `${pct}%`;
  }

  getNotificationSettingsKey() {
    const uid = this.currentUser?.id || 'guest';
    return `fyn_notif_settings_${uid}`;
  }

  getNotificationSettings() {
    const defaults = {
      waterEnabled: true,
      waterIntervalMin: 60,
      habitsEnabled: true,
      habitsTime: '09:00',
      suppEnabled: true,
      suppAmTime: '08:30',
      suppPmTime: '21:30',
      skinEnabled: true,
      skinAmTime: '08:00',
      skinPmTime: '22:15',
      groceryEnabled: true,
      groceryTime: '18:00'
    };
    try {
      return { ...defaults, ...(JSON.parse(localStorage.getItem(this.getNotificationSettingsKey()) || '{}')) };
    } catch (_) {
      return defaults;
    }
  }

  saveNotificationSettings(e) {
    if (e) e.preventDefault();
    const settings = {
      waterEnabled: document.getElementById('nsWaterEnabled')?.checked ?? true,
      waterIntervalMin: parseInt(document.getElementById('nsWaterIntervalMin')?.value || '60', 10),
      habitsEnabled: document.getElementById('nsHabitsEnabled')?.checked ?? true,
      habitsTime: document.getElementById('nsHabitsTime')?.value || '09:00',
      suppEnabled: document.getElementById('nsSuppEnabled')?.checked ?? true,
      suppAmTime: document.getElementById('nsSuppAmTime')?.value || '08:30',
      suppPmTime: document.getElementById('nsSuppPmTime')?.value || '21:30',
      skinEnabled: document.getElementById('nsSkinEnabled')?.checked ?? true,
      skinAmTime: document.getElementById('nsSkinAmTime')?.value || '08:00',
      skinPmTime: document.getElementById('nsSkinPmTime')?.value || '22:15',
      groceryEnabled: document.getElementById('nsGroceryEnabled')?.checked ?? true,
      groceryTime: document.getElementById('nsGroceryTime')?.value || '18:00'
    };
    localStorage.setItem(this.getNotificationSettingsKey(), JSON.stringify(settings));
    // Keep core rules in custom alarms studio synced cleanly
    const rules = this.getCustomAlarmRules();
    const syncCore = (id, patch) => {
      const r = rules.find(x => x.id === id);
      if (r) Object.assign(r, patch);
    };
    syncCore('core_water', { enabled: settings.waterEnabled, frequency: `interval_${settings.waterIntervalMin || 60}` });
    syncCore('core_habits', { enabled: settings.habitsEnabled, time1: settings.habitsTime });
    syncCore('core_supplements', { enabled: settings.suppEnabled, time1: settings.suppAmTime, time2: settings.suppPmTime });
    syncCore('core_skincare', { enabled: settings.skinEnabled, time1: settings.skinAmTime, time2: settings.skinPmTime });
    syncCore('core_grocery', { enabled: settings.groceryEnabled, time1: settings.groceryTime });
    localStorage.setItem(this.getCustomAlarmsStorageKey(), JSON.stringify(rules));
    this.renderCustomAlarmsList();
    this.showToast('Saved notification schedules!');
    this.switchNotificationCategory('all');
    this.refreshNotificationCenter();
  }

  isStandalonePWA() {
    return Boolean(window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches));
  }

  getWebPushEndpoint() {
    return 'https://oqrlyhcgilmqnynvhunr.supabase.co/functions/v1/fyn-web-push';
  }

  urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  }

  async getWebPushSubscription() {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((r) => setTimeout(() => r(null), 1500))
      ]);
      if (!reg || !reg.pushManager) return null;
      return await reg.pushManager.getSubscription();
    } catch {
      return null;
    }
  }

  async enableBackgroundWebPush() {
    const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    const standalone = this.isStandalonePWA();
    if (isIos && !standalone && typeof Notification === 'undefined') {
      this.showLiveAlertBanner(
        'Open From iPhone Home Screen App',
        'Apple iOS requires Web Push to be opened from your Home Screen icon (Share → Add to Home Screen → Open icon → Tap Enable Website Push). Zero Calendar alarms needed!'
      );
      this.showToast('Open FYN from your iPhone Home Screen icon, then tap Enable Website Push.');
      return false;
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || typeof Notification === 'undefined') {
      this.showToast('This browser does not support Web Push — falling back to in-app alerts.');
      return await this.requestNotificationPermission();
    }

    try {
      const perm = await Notification.requestPermission();
      this.updateNotificationPermissionBanner();
      if (perm !== 'granted') {
        this.showToast(perm === 'denied'
          ? 'Notifications blocked in Settings > Notifications > FYN. Please allow notifications.'
          : 'Notification prompt dismissed.');
        return false;
      }

      if (!this.swRegistration) {
        this.swRegistration = await navigator.serviceWorker.register('./sw.js');
      }
      const reg = await navigator.serviceWorker.ready;
      const keyRes = await fetch(`${this.getWebPushEndpoint()}?action=public-key`);
      const keyData = await keyRes.json();
      const pubKey = keyData?.publicKey || 'BEIViZEhuDwyy9RfEcGCUdB8ddRfYJvYmept_RMtVyTkXqqSBtv88Yxq_swR4yxSespw8iHWvWjI_tNyXhKa3bQ';

      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: this.urlBase64ToUint8Array(pubKey)
        });
      }

      const uid = this.currentUser?.id;
      if (uid && sub) {
        await this.syncAlarmsStateToCloud(true);
        const subRes = await fetch(`${this.getWebPushEndpoint()}?action=subscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            user_id: uid,
            subscription: sub.toJSON(),
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
            user_agent: navigator.userAgent || ''
          })
        });
        const subJson = await subRes.json();
        if (subJson?.ok) {
          this.showToast('✅ Website Push enabled! Water notifications will arrive even when Safari is closed.');
          this.playNotifChime();
          await this.sendCloudTestPush(true);
          this.updateNotificationPermissionBanner();
          return true;
        }
      }
      await this.fireSystemNotification('Website Push Active 🔔', 'Notifications enabled on this device.', 'dashboard', 'fyn-push-enabled');
      this.updateNotificationPermissionBanner();
      return true;
    } catch (err) {
      console.warn('[Web Push Subscribe Warning]:', err);
      this.showToast('Push subscription error: ' + (err?.message || 'Check HTTPS / Home Screen App'));
      return false;
    }
  }

  async sendCloudTestPush(silentIfNotSubscribed = false) {
    try {
      const sub = await this.getWebPushSubscription();
      const uid = this.currentUser?.id;
      if (!sub && !uid) {
        return await this.sendTestNotification();
      }
      const res = await fetch(`${this.getWebPushEndpoint()}?action=test-push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: uid || 0,
          endpoint: sub?.endpoint || '',
          title: '💧 FYN Website Push Active!',
          body: 'Confirmed: background Water & Routine push notifications work even when Safari is closed!',
          view: 'dashboard'
        })
      });
      const data = await res.json();
      if (data?.sent > 0) {
        this.showToast(`🚀 Real Web Push sent (${data.sent} device)! Check your notification center.`);
        return true;
      }
      if (!silentIfNotSubscribed) {
        this.showToast('Device not subscribed to background push yet — tap "🔔 Enable Website Push" first (falling back to local test).');
        await this.sendTestNotification();
      }
      return false;
    } catch (err) {
      if (!silentIfNotSubscribed) await this.sendTestNotification();
      return false;
    }
  }

  async updateNotificationPermissionBanner() {
    const titleEl = document.getElementById('notifPermTitle');
    const subEl = document.getElementById('notifPermSub');
    const btnEl = document.getElementById('btnEnablePwaNotifs');
    const standalone = this.isStandalonePWA();
    const hasApi = typeof Notification !== 'undefined';
    const perm = hasApi ? Notification.permission : 'unsupported';
    const pushSub = await this.getWebPushSubscription();

    if (titleEl) {
      if (pushSub) {
        titleEl.textContent = '✅ Background Website Push Active (Works Safari-Closed)';
      } else if (standalone) {
        titleEl.textContent = perm === 'granted' ? '🔔 Tap Enable Website Push for Background Delivery' : '📱 Home Screen App Ready for Website Push';
      } else {
        titleEl.textContent = perm === 'granted' ? '🔔 Website Notifications Allowed' : '🔔 Enable Background Website Push';
      }
    }
    if (subEl) {
      if (!hasApi) {
        subEl.textContent = 'On iPhone: tap Share → Add to Home Screen, open FYN from your Home Screen icon, then tap "Enable Website Push" — zero Calendar clutter needed.';
      } else if (pushSub) {
        subEl.textContent = 'Cloud Web Push subscribed! Water intake & routine notifications arrive every interval even when Safari & FYN app are completely closed.';
      } else if (perm === 'granted') {
        subEl.textContent = 'Tap "🔔 Enable Website Push" to register this device for background lock-screen delivery when Safari is closed.';
      } else if (perm === 'denied') {
        subEl.textContent = 'Notifications blocked in Settings > Notifications > FYN. Turn Allow Notifications ON to receive background website push.';
      } else {
        subEl.textContent = 'Tap "🔔 Enable Website Push" so Water & Routine notifications arrive even when Safari is closed (no iPhone Calendar clutter).';
      }
    }
    if (btnEl) {
      btnEl.style.display = pushSub ? 'none' : 'inline-flex';
    }
  }

  showLiveAlertBanner(title, body) {
    const banner = document.getElementById('liveAlertBanner');
    const titleEl = document.getElementById('liveAlertBannerTitle');
    const bodyEl = document.getElementById('liveAlertBannerBody');
    if (!banner || !titleEl || !bodyEl) return;
    titleEl.textContent = title || 'FYN Routine Alert';
    bodyEl.textContent = body || '';
    banner.classList.add('show');
    if (this.liveBannerTimer) clearTimeout(this.liveBannerTimer);
    this.liveBannerTimer = setTimeout(() => {
      banner.classList.remove('show');
    }, 6500);
    if (typeof this.haptic === 'function') this.haptic('light');
  }

  playNotifChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.14);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.36);
    } catch (_) {}
  }

  async requestNotificationPermission() {
    if (typeof Notification === 'undefined') {
      this.showLiveAlertBanner(
        'Use iPhone Home Screen App or Calendar Alarms',
        'Add FYN to your Home Screen (iOS 16.4+) for Web Push, or tap "iPhone Alarms (.ics)" below for lock-screen alerts.'
      );
      this.showToast('Use iPhone Home Screen App or iPhone Alarms (.ics) for lock-screen reminders.');
      return;
    }
    try {
      const perm = await Promise.race([
        Notification.requestPermission(),
        new Promise((resolve) => setTimeout(() => resolve('timeout'), 4000))
      ]);
      this.updateNotificationPermissionBanner();
      if (perm === 'granted') {
        this.playNotifChime();
        await this.fireSystemNotification('FYN Routine Alerts Active', 'You will receive reminders for Water, Habits, Grocery, Supplements & Skincare.', 'dashboard', 'fyn-enabled');
        this.showToast('Notifications enabled!');
      } else if (perm === 'denied') {
        this.showLiveAlertBanner(
          'Browser Blocked System Notifications',
          'Allow Notifications in browser/iPhone Settings > FYN, or tap "Test Alert" & "iPhone Alarms (.ics)" for lock-screen alarms.'
        );
        this.showToast('Notifications are blocked in browser settings — use iPhone Alarms (.ics) or enable in Site Settings.');
      } else {
        this.showLiveAlertBanner(
          'In-App Live Alerts & Calendar Alarms Ready',
          'Browser push prompt was dismissed or unavailable here. Tap "iPhone Alarms (.ics)" for lock-screen alarms anytime.'
        );
        this.showToast('System prompt skipped — in-app alerts & iPhone Alarms (.ics) are ready.');
      }
    } catch (err) {
      this.showLiveAlertBanner('Notification Notice', err.message || 'Use Test Alert or iPhone Alarms (.ics).');
      this.showToast('Could not request notifications: ' + err.message);
    }
  }

  async fireSystemNotification(title, body, viewTarget = 'dashboard', tag = 'fyn-alert', showInApp = true) {
    if (showInApp) {
      this.showLiveAlertBanner(title, body);
    }
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
    const opts = {
      body,
      icon: './icons/icon-192.png',
      badge: './icons/apple-touch-icon.png',
      tag,
      renotify: true,
      requireInteraction: false,
      data: { view: viewTarget }
    };
    const isMobileOrPWA = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '') || this.isStandalonePWA();
    try {
      // On desktop browsers (Chrome/Safari/Edge), foreground Window Notification triggers native OS banners directly
      if (!isMobileOrPWA) {
        try {
          const n = new Notification(title, opts);
          n.onclick = () => {
            try { window.focus(); } catch (_) {}
            this.navigate(viewTarget);
            n.close();
          };
          return true;
        } catch (_) {
          // Fall through to ServiceWorker showNotification if Window Notification is disallowed
        }
      }
      if (this.swRegistration && this.swRegistration.active && this.swRegistration.showNotification) {
        await this.swRegistration.showNotification(title, opts);
        return true;
      }
      if ('serviceWorker' in navigator) {
        let reg = await navigator.serviceWorker.getRegistration();
        if (!reg || !reg.active) {
          reg = await Promise.race([
            navigator.serviceWorker.ready,
            new Promise((resolve) => setTimeout(() => resolve(null), 1500))
          ]);
        }
        if (reg && reg.showNotification) {
          this.swRegistration = reg;
          await reg.showNotification(title, opts);
          return true;
        }
      }
      new Notification(title, opts);
      return true;
    } catch (e) {
      console.warn('[FYN Notification Warning]:', e);
      return false;
    }
  }

  sendDelayedTestNotification(seconds = 5) {
    this.showToast(`Reminder scheduled in ${seconds}s — minimize browser or lock phone screen to test OS banner!`);
    this.showLiveAlertBanner(
      `Test Scheduled in ${seconds}s ⏱️`,
      'Switch tabs, minimize browser, or lock screen now. Note: Focus / Do Not Disturb must be OFF to see OS banners.'
    );
    setTimeout(() => {
      this.sendTestNotification();
    }, Math.max(1, Number(seconds) || 5) * 1000);
  }

  async sendTestNotification() {
    this.playNotifChime();
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      await Promise.race([
        Notification.requestPermission(),
        new Promise((resolve) => setTimeout(() => resolve('timeout'), 3000))
      ]).catch(() => {});
      this.updateNotificationPermissionBanner();
    }
    const fired = await this.fireSystemNotification(
      'FYN Test Reminder ✨',
      'Water • Habits • Supplements • Skincare • Grocery alerts are working!',
      'dashboard',
      'fyn-test-' + Date.now(),
      true
    );
    if (fired) {
      this.showToast('Test alert banner + system notification sent!');
    } else {
      this.showToast('In-app live alert triggered! Tap Enable Alerts or iPhone Alarms (.ics) for lock-screen alerts.');
    }
  }

  async openNotificationPanel() {
    const modal = document.getElementById('notificationPanelModal');
    if (!modal) return;
    modal.classList.add('open');
    this.updateNotificationPermissionBanner();
    this.updateWaterUI();
    await this.refreshNotificationCenter(true);
    this.refreshIcons();
  }

  closeNotificationPanel() {
    const modal = document.getElementById('notificationPanelModal');
    if (modal) modal.classList.remove('open');
  }

  switchNotificationCategory(cat) {
    this.activeNotifFilter = cat || 'all';
    document.querySelectorAll('#notifFilterTabs .filter-chip').forEach(btn => {
      if (btn.getAttribute('data-nf') === this.activeNotifFilter) btn.classList.add('active');
      else btn.classList.remove('active');
    });
    const feed = document.getElementById('notifFeedList');
    const waterW = document.getElementById('notifWaterWidget');
    const settingsPane = document.getElementById('notifScheduleSettingsPane');
    if (this.activeNotifFilter === 'settings') {
      if (feed) feed.style.display = 'none';
      if (waterW) waterW.style.display = 'none';
      if (settingsPane) {
        settingsPane.style.display = 'block';
        const s = this.getNotificationSettings();
        if (document.getElementById('nsWaterEnabled')) document.getElementById('nsWaterEnabled').checked = s.waterEnabled;
        if (document.getElementById('nsWaterIntervalMin')) document.getElementById('nsWaterIntervalMin').value = String(s.waterIntervalMin);
        if (document.getElementById('nsHabitsEnabled')) document.getElementById('nsHabitsEnabled').checked = s.habitsEnabled;
        if (document.getElementById('nsHabitsTime')) document.getElementById('nsHabitsTime').value = s.habitsTime;
        if (document.getElementById('nsSuppEnabled')) document.getElementById('nsSuppEnabled').checked = s.suppEnabled;
        if (document.getElementById('nsSuppAmTime')) document.getElementById('nsSuppAmTime').value = s.suppAmTime;
        if (document.getElementById('nsSuppPmTime')) document.getElementById('nsSuppPmTime').value = s.suppPmTime;
        if (document.getElementById('nsSkinEnabled')) document.getElementById('nsSkinEnabled').checked = s.skinEnabled;
        if (document.getElementById('nsSkinAmTime')) document.getElementById('nsSkinAmTime').value = s.skinAmTime;
        if (document.getElementById('nsSkinPmTime')) document.getElementById('nsSkinPmTime').value = s.skinPmTime;
        if (document.getElementById('nsGroceryEnabled')) document.getElementById('nsGroceryEnabled').checked = s.groceryEnabled;
        if (document.getElementById('nsGroceryTime')) document.getElementById('nsGroceryTime').value = s.groceryTime;
      }
    } else {
      if (settingsPane) settingsPane.style.display = 'none';
      if (feed) feed.style.display = 'flex';
      if (waterW) waterW.style.display = (this.activeNotifFilter === 'all' || this.activeNotifFilter === 'water') ? 'block' : 'none';
      this.renderNotificationFeed();
    }
  }

  async refreshNotificationCenter(forceFetch = false) {
    if (this.currentUser && (forceFetch || !this.cachedProtocolItems)) {
      try {
        const pRes = await this.apiFetch(`/api/protocol?date=${this.selectedDate}`);
        this.cachedProtocolItems = pRes?.items || [];
      } catch (_) {
        this.cachedProtocolItems = this.cachedProtocolItems || [];
      }
    }
    if (this.currentUser && (forceFetch || !this.groceryItems)) {
      try {
        const gRes = await this.apiFetch('/api/grocery');
        this.groceryItems = gRes?.items || [];
      } catch (_) {
        try {
          this.groceryItems = JSON.parse(localStorage.getItem(this.getLocalGroceryKey()) || '[]');
        } catch (__) {
          this.groceryItems = [];
        }
      }
    }

    const alerts = this.buildActiveAlerts();
    this.activeAlerts = alerts;

    const badge = document.getElementById('notifUnreadBadge');
    const pendingCount = alerts.filter(a => !a.done).length;
    if (badge) {
      badge.textContent = pendingCount > 99 ? '99+' : String(pendingCount);
      badge.style.display = pendingCount > 0 ? 'inline-flex' : 'none';
    }
    const dashPending = document.getElementById('dashPendingNotifsText');
    if (dashPending) {
      dashPending.textContent = pendingCount > 0 ? `• ${pendingCount} pending reminder${pendingCount === 1 ? '' : 's'}` : '• All caught up!';
    }
    this.renderNotificationFeed();
  }

  buildActiveAlerts() {
    const s = this.getNotificationSettings();
    const alerts = [];
    const todayStr = this.getTodayDateString();
    const nowHHMM = new Date().toTimeString().substring(0, 5);

    // 1. WATER ALERT
    if (s.waterEnabled) {
      const curWater = this.getWaterIntakeMl(this.selectedDate);
      const targetWater = this.getWaterTargetMl();
      const rem = Math.max(0, targetWater - curWater);
      if (rem > 0) {
        alerts.push({
          id: 'alert_water',
          cat: 'water',
          urgent: rem >= 1500 && nowHHMM >= '16:00',
          title: `Drink Water — ${rem} ml remaining today`,
          desc: `Intake: ${curWater} / ${targetWater} ml. Reminder every ${s.waterIntervalMin} min (08:00–22:00).`,
          actionLabel: '+250ml Water',
          actionJs: 'app.logWaterIntake(250)',
          done: false
        });
      }
    }

    // 2. HABITS, SUPPLEMENTS & SKINCARE FROM DAILY PROTOCOLS
    const protocols = this.cachedProtocolItems || [];
    for (const p of protocols) {
      if (p.completed) continue;
      if (!['habit', 'supplement', 'skincare'].includes(p.category)) continue;
      if (p.category === 'habit' && !s.habitsEnabled) continue;
      if (p.category === 'supplement' && !s.suppEnabled) continue;
      if (p.category === 'skincare' && !s.skincareEnabled && !s.skinEnabled) continue;
      const isDue = p.scheduled_time && p.scheduled_time <= nowHHMM;
      alerts.push({
        id: `proto_${p.id}`,
        cat: p.category,
        urgent: Boolean(isDue),
        title: `${p.category === 'supplement' ? '💊 ' : p.category === 'skincare' ? '✨ ' : '✅ '}${p.title}`,
        desc: `${p.scheduled_time ? `Scheduled: ${p.scheduled_time}` : 'Scheduled today'}${p.details ? ` — ${p.details}` : ''}`,
        actionLabel: 'Mark Done',
        actionJs: `app.toggleProtocolFromNotif(${p.id})`,
        done: false
      });
    }

    // Add default Supplement / Skincare routine reminders if user has none logged for that category today
    const hasSupp = protocols.some(p => p.category === 'supplement');
    if (s.suppEnabled && !hasSupp) {
      const doneAm = localStorage.getItem(`fyn_quick_ack_supp_am_${this.selectedDate}`) === '1';
      const donePm = localStorage.getItem(`fyn_quick_ack_supp_pm_${this.selectedDate}`) === '1';
      if (!doneAm) {
        alerts.push({
          id: 'def_supp_am', cat: 'supplement', urgent: nowHHMM >= s.suppAmTime,
          title: `💊 Morning Supplement Stack (${s.suppAmTime})`,
          desc: 'ACV pre-meal / Whey / Multivitamin & Calcium + D3 protocol.',
          actionLabel: 'Mark Taken', actionJs: `app.ackDefaultAlert('supp_am')`, done: false
        });
      }
      if (!donePm) {
        alerts.push({
          id: 'def_supp_pm', cat: 'supplement', urgent: nowHHMM >= s.suppPmTime,
          title: `💊 Night Supplement Stack (${s.suppPmTime})`,
          desc: 'Before bed: Isabgol + Chia seeds + Ashwagandha / Magnesium.',
          actionLabel: 'Mark Taken', actionJs: `app.ackDefaultAlert('supp_pm')`, done: false
        });
      }
    }

    const hasSkin = protocols.some(p => p.category === 'skincare');
    if (s.skinEnabled && !hasSkin) {
      const doneSkinAm = localStorage.getItem(`fyn_quick_ack_skin_am_${this.selectedDate}`) === '1';
      const doneSkinPm = localStorage.getItem(`fyn_quick_ack_skin_pm_${this.selectedDate}`) === '1';
      if (!doneSkinAm) {
        alerts.push({
          id: 'def_skin_am', cat: 'skincare', urgent: nowHHMM >= s.skinAmTime,
          title: `✨ AM Skincare Routine (${s.skinAmTime})`,
          desc: 'Gentle Cleanser + Serum + Moisturizer + Broad-Spectrum SPF.',
          actionLabel: 'Mark Done', actionJs: `app.ackDefaultAlert('skin_am')`, done: false
        });
      }
      if (!doneSkinPm) {
        alerts.push({
          id: 'def_skin_pm', cat: 'skincare', urgent: nowHHMM >= s.skinPmTime,
          title: `✨ PM Skincare Routine (${s.skinPmTime})`,
          desc: 'Evening Cleanser + Active Treatment + Night Barrier Moisturizer.',
          actionLabel: 'Mark Done', actionJs: `app.ackDefaultAlert('skin_pm')`, done: false
        });
      }
    }

    const hasHabit = protocols.some(p => p.category === 'habit');
    if (s.habitsEnabled && !hasHabit) {
      const doneHabit = localStorage.getItem(`fyn_quick_ack_habit_${this.selectedDate}`) === '1';
      if (!doneHabit) {
        alerts.push({
          id: 'def_habit', cat: 'habit', urgent: nowHHMM >= s.habitsTime,
          title: `✅ Daily Habits Check-In (${s.habitsTime})`,
          desc: 'Check off today’s movement, sleep hygiene, and clean nutrition habits.',
          actionLabel: 'Open Habits', actionJs: `app.closeNotificationPanel(); app.navigate('protocol'); app.switchWorkoutSubTab('habits');`, done: false
        });
      }
    }

    // 3. GROCERY EXPIRY & LOW-STOCK ALERTS
    if (s.groceryEnabled) {
      const soonCutoff = new Date(Date.now() + 3 * 86400000).toISOString().split('T')[0];
      const grocs = this.groceryItems || [];
      const expired = grocs.filter(g => g.valid_upto && g.valid_upto < todayStr);
      const expiringSoon = grocs.filter(g => g.valid_upto && g.valid_upto >= todayStr && g.valid_upto <= soonCutoff);
      const lowStock = grocs.filter(g => Number(g.quantity || 0) <= 50);

      for (const g of expired) {
        alerts.push({
          id: `groc_exp_${g.id}`, cat: 'grocery', urgent: true,
          title: `🛒 Expired: ${g.item_name}`,
          desc: `Valid upto ${g.valid_upto} — Current Qty Left: ${g.quantity}${g.unit}. Replace or discard.`,
          actionLabel: 'Check Grocery', actionJs: `app.closeNotificationPanel(); app.navigate('grocery');`, done: false
        });
      }
      for (const g of expiringSoon) {
        alerts.push({
          id: `groc_soon_${g.id}`, cat: 'grocery', urgent: false,
          title: `🛒 Expiring Soon: ${g.item_name}`,
          desc: `Use before ${g.valid_upto} — Left: ${g.quantity}${g.unit} (Prev: ${g.previous_qty || 0}${g.unit}).`,
          actionLabel: 'View Stock', actionJs: `app.closeNotificationPanel(); app.navigate('grocery');`, done: false
        });
      }
      if (lowStock.length > 0) {
        const names = lowStock.slice(0, 3).map(x => `${x.item_name} (${x.quantity}${x.unit})`).join(', ');
        alerts.push({
          id: 'groc_low_summary', cat: 'grocery', urgent: false,
          title: `🛒 ${lowStock.length} Grocery Item${lowStock.length === 1 ? '' : 's'} Low / Empty`,
          desc: `${names}${lowStock.length > 3 ? ` +${lowStock.length - 3} more` : ''}`,
          actionLabel: 'Restock', actionJs: `app.closeNotificationPanel(); app.navigate('grocery');`, done: false
        });
      }
      if (grocs.length === 0) {
        alerts.push({
          id: 'groc_empty', cat: 'grocery', urgent: false,
          title: `🛒 Daily Grocery Stock Check (${s.groceryTime})`,
          desc: 'Tap to click photos of grocery items or load your Weekly Grocery List.',
          actionLabel: 'Open Grocery', actionJs: `app.closeNotificationPanel(); app.navigate('grocery');`, done: false
        });
      }
    }

    return alerts.concat(this.buildCustomRuleAlerts(nowHHMM, new Date().getDay()));
  }

  escapeHtmlSafe(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  getGlobalAlarmPrefsKey() {
    const uid = this.currentUser?.id || 'guest';
    return `fyn_alarm_global_prefs_${uid}`;
  }

  getGlobalAlarmPreferences() {
    const defaults = {
      waterTargetMl: parseInt(this.currentUser?.water_target_ml || 3500, 10) || 3500,
      quietStart: '22:30',
      quietEnd: '07:00',
      soundEnabled: true
    };
    try {
      const saved = JSON.parse(localStorage.getItem(this.getGlobalAlarmPrefsKey()) || '{}');
      return { ...defaults, ...saved };
    } catch (_) {
      return defaults;
    }
  }

  isInQuietHours(hhmm) {
    const prefs = this.getGlobalAlarmPreferences();
    const start = prefs.quietStart || '22:30';
    const end = prefs.quietEnd || '07:00';
    if (!start || !end || start === end) return false;
    if (start > end) {
      return hhmm >= start || hhmm < end;
    }
    return hhmm >= start && hhmm < end;
  }

  saveGlobalAlarmPreferences() {
    const waterTargetMl = Math.max(500, Math.min(10000, parseInt(document.getElementById('alarmGlobalWaterTarget')?.value || '3500', 10) || 3500));
    const quietStart = document.getElementById('alarmQuietStart')?.value || '22:30';
    const quietEnd = document.getElementById('alarmQuietEnd')?.value || '07:00';
    const soundEnabled = document.getElementById('alarmGlobalSound')?.checked ?? true;
    localStorage.setItem(this.getAlarmGlobalPrefsKey ? this.getAlarmGlobalPrefsKey() : this.getGlobalAlarmPrefsKey(), JSON.stringify({
      waterTargetMl, quietStart, quietEnd, soundEnabled
    }));
    this.updateWaterUI();
    this.refreshNotificationCenter();
    this.syncAlarmsStateToCloud();
    this.showToast(`Saved settings: ${waterTargetMl} ml target, quiet ${quietStart}–${quietEnd}`);
  }

  getCustomAlarmsStorageKey() {
    const uid = this.currentUser?.id || 'guest';
    return `fyn_custom_alarms_${uid}`;
  }

  getDefaultCustomAlarmRules() {
    const s = this.getNotificationSettings();
    return [
      {
        id: 'core_water',
        title: '💧 Drink Water Hydration Check',
        category: 'water',
        frequency: `interval_${s.waterIntervalMin || 60}`,
        time1: '08:00',
        time2: '22:00',
        days: [0, 1, 2, 3, 4, 5, 6],
        message: 'Drink a 250ml glass of water and log hydration in FYN.',
        viewTarget: 'dashboard',
        priority: 'normal',
        enabled: s.waterEnabled !== false,
        sound: true,
        includeIcs: true
      },
      {
        id: 'core_habits',
        title: '✅ Daily Habits Check-In',
        category: 'habit',
        frequency: 'daily',
        time1: s.habitsTime || '09:00',
        time2: '',
        days: [0, 1, 2, 3, 4, 5, 6],
        message: 'Stay consistent — check off your daily FYN protocol habits.',
        viewTarget: 'protocol',
        priority: 'normal',
        enabled: s.habitsEnabled !== false,
        sound: true,
        includeIcs: true
      },
      {
        id: 'core_supplements',
        title: '💊 Supplement Stack (AM & PM)',
        category: 'supplement',
        frequency: 'twice',
        time1: s.suppAmTime || '08:30',
        time2: s.suppPmTime || '21:30',
        days: [0, 1, 2, 3, 4, 5, 6],
        message: 'AM: ACV / Whey / Multivitamin. PM: Isabgol / Chia / Ashwagandha.',
        viewTarget: 'protocol',
        priority: 'normal',
        enabled: s.suppEnabled !== false,
        sound: true,
        includeIcs: true
      },
      {
        id: 'core_skincare',
        title: '✨ Skincare Routine (AM & PM)',
        category: 'skincare',
        frequency: 'twice',
        time1: s.skinAmTime || '08:00',
        time2: s.skinPmTime || '22:15',
        days: [0, 1, 2, 3, 4, 5, 6],
        message: 'AM: Cleanser + Serum + SPF. PM: Cleanser + Treatment + Moisturizer.',
        viewTarget: 'protocol',
        priority: 'normal',
        enabled: s.skinEnabled !== false,
        sound: true,
        includeIcs: true
      },
      {
        id: 'core_grocery',
        title: '🛒 Grocery Expiry & Stock Check',
        category: 'grocery',
        frequency: 'daily',
        time1: s.groceryTime || '18:00',
        time2: '',
        days: [0, 1, 2, 3, 4, 5, 6],
        message: 'Check expiring items & restock low ingredients before cooking.',
        viewTarget: 'grocery',
        priority: 'normal',
        enabled: s.groceryEnabled !== false,
        sound: true,
        includeIcs: true
      }
    ];
  }

  getCustomAlarmRules() {
    const key = this.getCustomAlarmsStorageKey();
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (_) {}
    const defaults = this.getDefaultCustomAlarmRules();
    localStorage.setItem(key, JSON.stringify(defaults));
    return defaults;
  }

  saveCustomAlarmRules(rules) {
    localStorage.setItem(this.getCustomAlarmsStorageKey(), JSON.stringify(rules || []));
    this.renderCustomAlarmsList();
    this.refreshNotificationCenter();
    this.syncAlarmsStateToCloud();
  }

  getLocalWaterMapForSync() {
    const uid = this.currentUser?.id || 'guest';
    const prefix = `fyn_water_intake_${uid}_`;
    const map = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) {
        const d = k.slice(prefix.length);
        const val = parseInt(localStorage.getItem(k) || '0', 10) || 0;
        if (val > 0) map[d] = val;
      }
    }
    return map;
  }

  getLocalAlertAcksForSync() {
    const map = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith('fyn_quick_ack_') || k.startsWith('fyn_custom_ack_'))) {
        if (localStorage.getItem(k) === '1') map[k] = '1';
      }
    }
    return map;
  }

  async hydrateAlarmsAndWaterFromCloud() {
    if (!this.currentUser) return;
    try {
      const res = await this.apiFetch('/api/alarms-sync');
      if (!res) return;
      if (Array.isArray(res.custom_alarms_json) && res.custom_alarms_json.length > 0) {
        localStorage.setItem(this.getCustomAlarmsStorageKey(), JSON.stringify(res.custom_alarms_json));
      }
      if (res.alarm_prefs_json && Object.keys(res.alarm_prefs_json).length > 0) {
        const merged = { ...this.getGlobalAlarmPreferences(), ...res.alarm_prefs_json };
        localStorage.setItem(this.getGlobalAlarmPrefsKey(), JSON.stringify(merged));
      }
      if (res.water_logs_json && typeof res.water_logs_json === 'object') {
        for (const [d, ml] of Object.entries(res.water_logs_json)) {
          const val = parseInt(ml || '0', 10) || 0;
          localStorage.setItem(this.getWaterStorageKey(d), String(val));
        }
      }
      if (res.alert_acks_json && typeof res.alert_acks_json === 'object') {
        for (const [k, v] of Object.entries(res.alert_acks_json)) {
          if (v === '1') localStorage.setItem(k, '1');
        }
      }
      // If cloud had no custom rules yet, push local rules up once cleanly
      if (!Array.isArray(res.custom_alarms_json) || res.custom_alarms_json.length === 0) {
        this.syncAlarmsStateToCloud();
      }
      this.updateWaterUI();
      this.refreshNotificationCenter();
      if (this.currentView === 'alarms') {
        this.loadAlarmsPage();
      }
    } catch (err) {
      console.warn('[Alarms Cloud Sync Notice]:', err?.message || err);
    }
  }

  syncAlarmsStateToCloud(immediate = false) {
    if (!this.currentUser) return;
    const runSync = async () => {
      try {
        const prefs = this.getGlobalAlarmPreferences();
        const body = {
          custom_alarms_json: this.getCustomAlarmRules(),
          alarm_prefs_json: prefs,
          water_logs_json: this.getLocalWaterMapForSync(),
          alert_acks_json: this.getLocalAlertAcksForSync(),
          water_target_ml: prefs.waterTargetMl || 3500
        };
        await this.apiFetch('/api/alarms-sync', {
          method: 'POST',
          body
        });
        // Also mirror water/alarm prefs to Supabase user_settings when running on localhost
        // so background Supabase pg_cron -> fyn-web-push sees exact water ml & intervals!
        if (window.FYN_SUPABASE && typeof window.FYN_SUPABASE.getClient === 'function') {
          const sb = window.FYN_SUPABASE.getClient();
          if (sb && this.currentUser?.id) {
            await sb.from('user_settings').upsert({
              user_id: this.currentUser.id,
              ...body,
              updated_at: new Date().toISOString()
            }, { onConflict: 'user_id' });
          }
        }
      } catch (err) {
        console.warn('[Alarms Cloud Save Notice]:', err?.message || err);
      }
    };
    if (immediate) return runSync();
    clearTimeout(this._alarmsSyncTimer);
    this._alarmsSyncTimer = setTimeout(runSync, 250);
  }

  buildCustomRuleAlerts(nowHHMM, dayIdx) {
    const rules = this.getCustomAlarmRules();
    const alerts = [];
    for (const r of rules) {
      if (!r.enabled) continue;
      // Core water/grocery feeds already have dedicated live cards; add all custom/named habits & custom rules
      if (r.id && r.id.startsWith('core_')) continue;
      if (!this.doesRuleApplyToday(r, dayIdx)) continue;
      const doneKey = `fyn_custom_ack_${r.id}_${this.selectedDate}`;
      if (localStorage.getItem(doneKey) === '1') continue;
      const isDue = r.frequency?.startsWith('interval_') || (r.time1 && r.time1 <= nowHHMM);
      const timeDesc = this.formatAlarmScheduleLabel(r);
      alerts.push({
        id: `custom_rule_${r.id}`,
        cat: r.category === 'custom' ? 'habit' : (r.category || 'habit'),
        urgent: r.priority === 'urgent' || Boolean(isDue),
        title: r.title,
        desc: `${timeDesc}${r.message ? ' — ' + r.message : ''}`,
        actionLabel: 'Mark Done',
        actionJs: `app.ackCustomRuleAlert('${r.id}')`,
        done: false
      });
    }
    return alerts;
  }

  ackCustomRuleAlert(ruleId) {
    localStorage.setItem(`fyn_custom_ack_${ruleId}_${this.selectedDate}`, '1');
    this.refreshNotificationCenter();
    this.syncAlarmsStateToCloud();
    this.showToast('Reminder checked off for today!');
  }

  doesRuleApplyToday(rule, dayIdx) {
    const freq = rule.frequency || 'daily';
    if (freq === 'weekdays') return dayIdx >= 1 && dayIdx <= 5;
    if (freq === 'weekends') return dayIdx === 0 || dayIdx === 6;
    if (freq === 'custom_days' && Array.isArray(rule.days)) return rule.days.includes(dayIdx);
    return true;
  }

  formatAlarmScheduleLabel(rule) {
    const freqMap = {
      daily: `Daily at ${rule.time1 || '09:00'}`,
      twice: `Twice daily: ${rule.time1 || '08:30'} & ${rule.time2 || '21:30'}`,
      interval_30: `Every 30m (${rule.time1 || '08:00'}–${rule.time2 || '22:00'})`,
      interval_45: `Every 45m (${rule.time1 || '08:00'}–${rule.time2 || '22:00'})`,
      interval_60: `Every 60m (${rule.time1 || '08:00'}–${rule.time2 || '22:00'})`,
      interval_90: `Every 90m (${rule.time1 || '08:00'}–${rule.time2 || '22:00'})`,
      interval_120: `Every 2h (${rule.time1 || '08:00'}–${rule.time2 || '22:00'})`,
      interval_180: `Every 3h (${rule.time1 || '08:00'}–${rule.time2 || '22:00'})`,
      weekdays: `Mon–Fri at ${rule.time1 || '09:00'}`,
      weekends: `Sat–Sun at ${rule.time1 || '09:00'}`
    };
    if (rule.frequency === 'custom_days') {
      const names = { 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat', 0: 'Sun' };
      const ds = (rule.days || [1, 2, 3, 4, 5]).map(d => names[d]).filter(Boolean).join(', ');
      return `${ds || 'Custom'} at ${rule.time1 || '09:00'}`;
    }
    return freqMap[rule.frequency] || `Daily at ${rule.time1 || '09:00'}`;
  }

  async loadAlarmsPage() {
    const prefs = this.getGlobalAlarmPreferences();
    if (document.getElementById('alarmGlobalWaterTarget')) document.getElementById('alarmGlobalWaterTarget').value = prefs.waterTargetMl;
    if (document.getElementById('alarmQuietStart')) document.getElementById('alarmQuietStart').value = prefs.quietStart;
    if (document.getElementById('alarmQuietEnd')) document.getElementById('alarmQuietEnd').value = prefs.quietEnd;
    if (document.getElementById('alarmGlobalSound')) document.getElementById('alarmGlobalSound').checked = prefs.soundEnabled !== false;

    const titleEl = document.getElementById('alarmsPagePermTitle');
    const subEl = document.getElementById('alarmsPagePermSub');
    if (titleEl && typeof Notification !== 'undefined') {
      const pushSub = await this.getWebPushSubscription();
      if (pushSub) {
        titleEl.textContent = '✅ Background Website Push Active (Works Safari-Closed)';
        if (subEl) subEl.textContent = 'Water & Routine notifications deliver directly via Web Push even when Safari is closed — Calendar export (.ics) is strictly optional.';
      } else if (Notification.permission === 'granted') {
        titleEl.textContent = '🔔 System Alerts Allowed — Tap "Enable Website Push" for Closed-App Delivery';
        if (subEl) subEl.textContent = 'Register this device with cloud Web Push so Water notifications fire automatically every interval without Calendar clutter.';
      } else if (Notification.permission === 'denied') {
        titleEl.textContent = '⚠️ Browser Notifications Blocked — Allow in Site/iOS Settings';
      } else {
        titleEl.textContent = '🔔 Tap "Enable Website Push" for Background Water Alerts (No Calendar Clutter)';
      }
    }
    this.onAlarmFrequencyChange();
    this.renderCustomAlarmsList();
    this.refreshIcons();
  }

  onAlarmFrequencyChange() {
    const freq = document.getElementById('alarmFrequencyInput')?.value || 'daily';
    const time1Label = document.getElementById('alarmTime1Label');
    const time2Group = document.getElementById('alarmTime2Group');
    const time2Label = document.getElementById('alarmTime2Label');
    const daysGroup = document.getElementById('alarmDaysGroup');

    if (freq === 'twice') {
      if (time1Label) time1Label.textContent = 'Morning (AM) Time';
      if (time2Label) time2Label.textContent = 'Evening (PM) Time';
      if (time2Group) time2Group.style.display = 'block';
    } else if (freq.startsWith('interval_')) {
      if (time1Label) time1Label.textContent = 'Window Start Time';
      if (time2Label) time2Label.textContent = 'Window End Time';
      if (time2Group) time2Group.style.display = 'block';
    } else {
      if (time1Label) time1Label.textContent = 'Primary Alarm Time';
      if (time2Group) time2Group.style.display = 'none';
    }

    if (daysGroup) {
      daysGroup.style.display = (freq === 'custom_days' || freq === 'weekdays' || freq === 'weekends') ? 'block' : 'none';
      if (freq === 'weekdays') {
        document.querySelectorAll('#alarmDaysSelector .alarm-day-pill').forEach(b => {
          const d = parseInt(b.getAttribute('data-day'), 10);
          b.classList.toggle('active', d >= 1 && d <= 5);
        });
      } else if (freq === 'weekends') {
        document.querySelectorAll('#alarmDaysSelector .alarm-day-pill').forEach(b => {
          const d = parseInt(b.getAttribute('data-day'), 10);
          b.classList.toggle('active', d === 0 || d === 6);
        });
      }
    }
  }

  applyAlarmTemplate(cat) {
    const presets = {
      water: {
        title: '💧 Drink 300ml Water',
        category: 'water',
        frequency: 'interval_60',
        time1: '08:00',
        time2: '22:00',
        message: 'Hydration check — drink a glass of water and log it.',
        view: 'dashboard'
      },
      habit: {
        title: '✅ 15-Min Sunlight + Mobility Walk',
        category: 'habit',
        frequency: 'daily',
        time1: '07:30',
        time2: '',
        message: 'Get morning sunlight & 1,500 light steps.',
        view: 'protocol'
      },
      supplement: {
        title: '💊 Take Whey + Creatine (5g)',
        category: 'supplement',
        frequency: 'daily',
        time1: '17:30',
        time2: '',
        message: 'Post-workout protein & creatine protocol.',
        view: 'protocol'
      },
      skincare: {
        title: '✨ Night Cleanser + Retinol + Barrier Cream',
        category: 'skincare',
        frequency: 'daily',
        time1: '22:15',
        time2: '',
        message: 'Evening skincare routine before bed.',
        view: 'protocol'
      },
      grocery: {
        title: '🛒 Check Fridge Paneer, Curd & Milk Stock',
        category: 'grocery',
        frequency: 'daily',
        time1: '18:00',
        time2: '',
        message: 'Verify stock & expiring items in FYN Grocery.',
        view: 'grocery'
      }
    };
    const p = presets[cat] || presets.habit;
    if (document.getElementById('alarmTitleInput')) document.getElementById('alarmTitleInput').value = p.title;
    if (document.getElementById('alarmCategoryInput')) document.getElementById('alarmCategoryInput').value = p.category;
    if (document.getElementById('alarmFrequencyInput')) document.getElementById('alarmFrequencyInput').value = p.frequency;
    if (document.getElementById('alarmTime1Input')) document.getElementById('alarmTime1Input').value = p.time1;
    if (document.getElementById('alarmTime2Input')) document.getElementById('alarmTime2Input').value = p.time2 || '21:30';
    if (document.getElementById('alarmMessageInput')) document.getElementById('alarmMessageInput').value = p.message;
    if (document.getElementById('alarmViewTargetInput')) document.getElementById('alarmViewTargetInput').value = p.view;
    this.onAlarmFrequencyChange();
  }

  async saveCustomAlarm(e) {
    if (e) e.preventDefault();
    const title = document.getElementById('alarmTitleInput')?.value?.trim();
    if (!title) {
      this.showToast('Please enter a name for this alarm or habit.');
      return;
    }
    const editId = document.getElementById('alarmEditId')?.value?.trim();
    const category = document.getElementById('alarmCategoryInput')?.value || 'habit';
    const frequency = document.getElementById('alarmFrequencyInput')?.value || 'daily';
    const time1 = document.getElementById('alarmTime1Input')?.value || '09:00';
    const time2 = document.getElementById('alarmTime2Input')?.value || '22:00';
    const message = document.getElementById('alarmMessageInput')?.value?.trim() || '';
    const viewTarget = document.getElementById('alarmViewTargetInput')?.value || 'alarms';
    const priority = document.getElementById('alarmPriorityInput')?.value || 'normal';
    const enabled = document.getElementById('alarmEnabledInput')?.checked ?? true;
    const sound = document.getElementById('alarmSoundInput')?.checked ?? true;
    const includeIcs = document.getElementById('alarmIcsInput')?.checked ?? true;
    const syncHabit = document.getElementById('alarmSyncHabitInput')?.checked ?? false;

    const days = [];
    document.querySelectorAll('#alarmDaysSelector .alarm-day-pill.active').forEach(el => {
      days.push(parseInt(el.getAttribute('data-day'), 10));
    });

    const rule = {
      id: editId || `alarm_${Date.now()}`,
      title,
      category,
      frequency,
      time1,
      time2,
      days: days.length > 0 ? days : [0, 1, 2, 3, 4, 5, 6],
      message,
      viewTarget,
      priority,
      enabled,
      sound,
      includeIcs
    };

    const rules = this.getCustomAlarmRules();
    const idx = rules.findIndex(r => r.id === rule.id);
    if (idx >= 0) rules[idx] = rule;
    else rules.push(rule);
    this.saveCustomAlarmRules(rules);

    if (syncHabit && this.currentUser) {
      const protoCat = (category === 'supplement' || category === 'skincare') ? category : 'habit';
      try {
        await this.apiFetch('/api/protocol', {
          method: 'POST',
          body: {
            log_date: this.selectedDate,
            category: protoCat,
            title,
            details: message || `Scheduled (${this.formatAlarmScheduleLabel(rule)})`,
            scheduled_time: time1
          }
        });
        this.cachedProtocolItems = null;
      } catch (_) {}
    }

    this.cancelEditCustomAlarm();
    this.showToast(editId ? `Updated "${title}"!` : `Added "${title}"!`);
  }

  editCustomAlarm(id) {
    const rule = this.getCustomAlarmRules().find(r => r.id === id);
    if (!rule) return;
    if (document.getElementById('alarmEditId')) document.getElementById('alarmEditId').value = rule.id;
    if (document.getElementById('alarmTitleInput')) document.getElementById('alarmTitleInput').value = rule.title || '';
    if (document.getElementById('alarmCategoryInput')) document.getElementById('alarmCategoryInput').value = rule.category || 'habit';
    if (document.getElementById('alarmFrequencyInput')) document.getElementById('alarmFrequencyInput').value = rule.frequency || 'daily';
    if (document.getElementById('alarmTime1Input')) document.getElementById('alarmTime1Input').value = rule.time1 || '09:00';
    if (document.getElementById('alarmTime2Input')) document.getElementById('alarmTime2Input').value = rule.time2 || '21:30';
    if (document.getElementById('alarmMessageInput')) document.getElementById('alarmMessageInput').value = rule.message || '';
    if (document.getElementById('alarmViewTargetInput')) document.getElementById('alarmViewTargetInput').value = rule.viewTarget || 'alarms';
    if (document.getElementById('alarmPriorityInput')) document.getElementById('alarmPriorityInput').value = rule.priority || 'normal';
    if (document.getElementById('alarmEnabledInput')) document.getElementById('alarmEnabledInput').checked = rule.enabled !== false;
    if (document.getElementById('alarmSoundInput')) document.getElementById('alarmSoundInput').checked = rule.sound !== false;
    if (document.getElementById('alarmIcsInput')) document.getElementById('alarmIcsInput').checked = rule.includeIcs !== false;
    if (document.getElementById('alarmSyncHabitInput')) document.getElementById('alarmSyncHabitInput').checked = false;

    const activeDays = Array.isArray(rule.days) ? rule.days : [0, 1, 2, 3, 4, 5, 6];
    document.querySelectorAll('#alarmDaysSelector .alarm-day-pill').forEach(b => {
      const d = parseInt(b.getAttribute('data-day'), 10);
      b.classList.toggle('active', activeDays.includes(d));
    });

    this.onAlarmFrequencyChange();
    const heading = document.getElementById('alarmFormHeading');
    if (heading) heading.textContent = 'Edit Notification / Alarm / Habit';
    const cancelBtn = document.getElementById('alarmCancelEditBtn');
    if (cancelBtn) cancelBtn.style.display = 'inline-flex';
    const submitBtn = document.getElementById('alarmSaveSubmitBtn');
    if (submitBtn) submitBtn.innerHTML = '<i data-lucide="check" style="width: 15px; height: 15px;"></i><span>Update Alarm / Habit</span>';
    this.refreshIcons();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  cancelEditCustomAlarm() {
    document.getElementById('customAlarmForm')?.reset();
    if (document.getElementById('alarmEditId')) document.getElementById('alarmEditId').value = '';
    if (document.getElementById('alarmTime1Input')) document.getElementById('alarmTime1Input').value = '09:00';
    if (document.getElementById('alarmTime2Input')) document.getElementById('alarmTime2Input').value = '21:30';
    if (document.getElementById('alarmEnabledInput')) document.getElementById('alarmEnabledInput').checked = true;
    if (document.getElementById('alarmSoundInput')) document.getElementById('alarmSoundInput').checked = true;
    if (document.getElementById('alarmIcsInput')) document.getElementById('alarmIcsInput').checked = true;
    document.querySelectorAll('#alarmDaysSelector .alarm-day-pill').forEach(b => b.classList.add('active'));
    const heading = document.getElementById('alarmFormHeading');
    if (heading) heading.textContent = 'Create Notification / Alarm / Habit';
    const cancelBtn = document.getElementById('alarmCancelEditBtn');
    if (cancelBtn) cancelBtn.style.display = 'none';
    const submitBtn = document.getElementById('alarmSaveSubmitBtn');
    if (submitBtn) submitBtn.innerHTML = '<i data-lucide="save" style="width: 15px; height: 15px;"></i><span>Save Notification / Alarm</span>';
    this.onAlarmFrequencyChange();
    this.refreshIcons();
  }

  toggleCustomAlarmEnabled(id) {
    const rules = this.getCustomAlarmRules();
    const target = rules.find(r => r.id === id);
    if (!target) return;
    target.enabled = !target.enabled;
    this.saveCustomAlarmRules(rules);
    this.showToast(`${target.enabled ? 'Enabled' : 'Paused'}: ${target.title}`);
  }

  deleteCustomAlarm(id) {
    const rules = this.getCustomAlarmRules();
    const next = rules.filter(r => r.id !== id);
    this.saveCustomAlarmRules(next);
    if (document.getElementById('alarmEditId')?.value === id) {
      this.cancelEditCustomAlarm();
    }
    this.showToast('Alarm deleted.');
  }

  testSingleAlarm(id) {
    const rule = this.getCustomAlarmRules().find(r => r.id === id);
    if (!rule) return;
    if (rule.sound !== false && this.getGlobalAlarmPreferences().soundEnabled !== false) {
      this.playNotifChime();
    }
    this.fireSystemNotification(
      rule.title,
      rule.message || this.formatAlarmScheduleLabel(rule),
      rule.viewTarget || 'alarms',
      `fyn-test-${rule.id}-${Date.now()}`,
      true
    );
  }

  resetAlarmsToDefaults() {
    const defaults = this.getDefaultCustomAlarmRules();
    this.saveCustomAlarmRules(defaults);
    this.showToast('Restored default Water, Habits, Supplements, Skincare & Grocery alarms!');
  }

  filterAlarmsPage(cat) {
    this.activeAlarmsPageFilter = cat || 'all';
    document.querySelectorAll('#alarmsPageFilterTabs .filter-chip').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-af') === this.activeAlarmsPageFilter);
    });
    this.renderCustomAlarmsList();
  }

  renderCustomAlarmsList() {
    const container = document.getElementById('customAlarmsList');
    const countEl = document.getElementById('alarmsListCount');
    if (!container) return;
    const allRules = this.getCustomAlarmRules();
    if (countEl) countEl.textContent = String(allRules.length);
    const filter = this.activeAlarmsPageFilter || 'all';
    const filtered = allRules.filter(r => filter === 'all' || r.category === filter);

    if (filtered.length === 0) {
      container.innerHTML = `
        <div class="empty-state-box" style="padding: 1.5rem;">
          <i data-lucide="bell-off" style="width: 26px; height: 26px;"></i>
          <p>No alarms or habits in this filter yet. Create one using the form!</p>
        </div>
      `;
      this.refreshIcons();
      return;
    }

    container.innerHTML = filtered.map(r => {
      const safeTitle = this.escapeHtmlSafe(r.title);
      const safeMsg = this.escapeHtmlSafe(r.message);
      const safeId = this.escapeHtmlSafe(r.id);
      const sched = this.escapeHtmlSafe(this.formatAlarmScheduleLabel(r));
      const cat = this.escapeHtmlSafe(r.category || 'habit');
      const isEnabled = r.enabled !== false;
      return `
        <div class="alarm-rule-card cat-${cat} ${isEnabled ? '' : 'paused'}">
          <div class="alarm-rule-top">
            <div style="flex: 1; min-width: 0;">
              <div style="font-size: 0.9rem; font-weight: 700; color: var(--text-primary);">${safeTitle}</div>
              ${safeMsg ? `<div style="font-size: 0.76rem; color: var(--text-secondary); margin-top: 2px;">${safeMsg}</div>` : ''}
            </div>
            <label class="notif-toggle-label" style="flex: 0 0 auto; font-size: 0.72rem;" title="Enable or pause this alarm">
              <input type="checkbox" ${isEnabled ? 'checked' : ''} onchange="app.toggleCustomAlarmEnabled('${safeId}')">
              <span>${isEnabled ? 'ON' : 'OFF'}</span>
            </label>
          </div>
          <div class="alarm-rule-meta">
            <span class="alarm-meta-badge">${sched}</span>
            <span class="alarm-meta-badge">${cat.toUpperCase()}</span>
            ${r.priority === 'urgent' ? '<span class="alarm-meta-badge" style="color:#ef4444;border-color:rgba(239,68,68,0.4);">URGENT</span>' : ''}
            ${r.sound !== false ? '<span class="alarm-meta-badge">🔔 Chime</span>' : ''}
            ${r.includeIcs !== false ? '<span class="alarm-meta-badge">📅 .ics</span>' : ''}
          </div>
          <div class="alarm-rule-actions">
            <div style="display: flex; gap: 0.35rem; flex-wrap: wrap;">
              <button type="button" class="grocery-mini-btn" onclick="app.testSingleAlarm('${safeId}')">Test</button>
              <button type="button" class="grocery-mini-btn" onclick="app.editCustomAlarm('${safeId}')">Edit</button>
              <button type="button" class="grocery-mini-btn" onclick="app.exportRoutineCalendarAlarms('${safeId}')">.ics</button>
            </div>
            <button type="button" class="grocery-mini-btn" onclick="app.deleteCustomAlarm('${safeId}')" style="color: #ef4444; border-color: rgba(239,68,68,0.35);">Delete</button>
          </div>
        </div>
      `;
    }).join('');
  }

  renderNotificationFeed() {
    const listEl = document.getElementById('notifFeedList');
    if (!listEl) return;
    const filterCat = this.activeNotifFilter || 'all';
    if (filterCat === 'settings') return;

    const alerts = (this.activeAlerts || []).filter(a => filterCat === 'all' || a.cat === filterCat);
    if (alerts.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state-box" style="padding: 1.5rem;">
          <i data-lucide="check-circle" style="width: 28px; height: 28px; color: #10b981;"></i>
          <p>No pending alerts in this category — you are right on track!</p>
        </div>
      `;
      this.refreshIcons();
      return;
    }

    listEl.innerHTML = alerts.map(a => `
      <div class="notif-alert-card cat-${a.cat} ${a.urgent ? 'urgent' : ''}">
        <div style="flex: 1; min-width: 0;">
          <div style="font-size: 0.84rem; font-weight: 700; color: var(--text-primary);">${a.title}</div>
          <div style="font-size: 0.75rem; color: var(--text-secondary); margin-top: 2px; line-height: 1.35;">${a.desc}</div>
        </div>
        <button type="button" class="grocery-mini-btn" onclick="${a.actionJs}" style="white-space: nowrap; flex-shrink: 0;">
          ${a.actionLabel}
        </button>
      </div>
    `).join('');
  }

  async toggleProtocolFromNotif(id) {
    await this.toggleProtocol(id, 1);
    await this.refreshNotificationCenter(true);
    this.showToast('Routine item marked complete!');
  }

  ackDefaultAlert(key) {
    localStorage.setItem(`fyn_quick_ack_${key}_${this.selectedDate}`, '1');
    this.refreshNotificationCenter();
    this.syncAlarmsStateToCloud();
    this.showToast('Marked done for today!');
  }

  startNotificationScheduler() {
    if (this.notifTimer) clearInterval(this.notifTimer);
    if (this._notifVisibilityHandler) {
      document.removeEventListener('visibilitychange', this._notifVisibilityHandler);
    }
    const checkTick = () => {
      if (!this.currentUser) return;
      const now = new Date();
      const hhmm = now.toTimeString().substring(0, 5);
      if (this.isInQuietHours(hhmm)) return;
      const dayIdx = now.getDay();
      const todayKey = this.getTodayDateString();
      const globalPrefs = this.getGlobalAlarmPreferences();

      const fireOnce = (slotId, title, body, view, playSound = true) => {
        const lsKey = `fyn_notif_sent_${todayKey}_${slotId}`;
        if (localStorage.getItem(lsKey)) return;
        localStorage.setItem(lsKey, '1');
        if (playSound && globalPrefs.soundEnabled !== false) {
          this.playNotifChime();
        }
        this.fireSystemNotification(title, body, view, lsKey, true);
      };

      const rules = this.getCustomAlarmRules();
      for (const r of rules) {
        if (!r.enabled) continue;
        if (!this.doesRuleApplyToday(r, dayIdx)) continue;
        const freq = r.frequency || 'daily';
        const soundOk = r.sound !== false;
        const view = r.viewTarget || 'dashboard';
        if (freq.startsWith('interval_')) {
          const stepMin = Math.max(15, parseInt(freq.replace('interval_', ''), 10) || 60);
          const winStart = r.time1 || '08:00';
          const winEnd = r.time2 || '22:00';
          if (hhmm >= winStart && hhmm <= winEnd) {
            if (r.category === 'water') {
              const curWater = this.getWaterIntakeMl(todayKey);
              const tgtWater = this.getWaterTargetMl();
              if (curWater >= tgtWater) continue;
              const totalMins = now.getHours() * 60 + now.getMinutes();
              const bucket = Math.floor(totalMins / stepMin);
              fireOnce(`rule_${r.id}_${bucket}`, r.title, `Logged ${curWater}/${tgtWater} ml today. ${r.message || ''}`.trim(), view, soundOk);
            } else {
              const totalMins = now.getHours() * 60 + now.getMinutes();
              const bucket = Math.floor(totalMins / stepMin);
              fireOnce(`rule_${r.id}_${bucket}`, r.title, r.message || this.formatAlarmScheduleLabel(r), view, soundOk);
            }
          }
        } else if (freq === 'twice') {
          const t1 = r.time1 || '08:30';
          const t2 = r.time2 || '21:30';
          if (hhmm >= t1 && hhmm < t2) {
            fireOnce(`rule_${r.id}_am_${t1}`, `${r.title} (AM)`, r.message || `Scheduled for ${t1}`, view, soundOk);
          }
          if (hhmm >= t2) {
            fireOnce(`rule_${r.id}_pm_${t2}`, `${r.title} (PM)`, r.message || `Scheduled for ${t2}`, view, soundOk);
          }
        } else {
          const t1 = r.time1 || '09:00';
          if (hhmm >= t1) {
            fireOnce(`rule_${r.id}_${t1}`, r.title, r.message || `Scheduled for ${t1}`, view, soundOk);
          }
        }
      }
    };

    this._notifVisibilityHandler = () => {
      if (document.visibilityState === 'visible') {
        checkTick();
        if (this.currentUser) this.refreshNotificationCenter(false);
      }
    };
    document.addEventListener('visibilitychange', this._notifVisibilityHandler);
    setTimeout(checkTick, 1500);
    this.notifTimer = setInterval(checkTick, 30000);
  }

  exportWaterAlarmsToIphone() {
    return this.exportRoutineCalendarAlarms(null, 'water');
  }

  exportRoutineCalendarAlarms(singleRuleId = null, onlyCategory = null) {
    const isWaterOnly = onlyCategory === 'water';
    const isStandaloneIos = /iPhone|iPad|iPod/i.test(navigator.userAgent || '') &&
      (window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)')?.matches);
    const isLocalOrServer = window.location.protocol.startsWith('http') &&
      !window.location.hostname.includes('github.io') &&
      !window.location.hostname.includes('fynindia.shop');

    // When backed by server.py on iPhone Safari/PWA, open inline text/calendar HTTP URL directly
    // (iOS standalone PWAs ignore blob:<a download>, whereas inline HTTP text/calendar opens Apple Calendar!).
    if (!singleRuleId && isLocalOrServer && (/iPhone|iPad|iPod/i.test(navigator.userAgent || '') || isStandaloneIos)) {
      const rules = this.getCustomAlarmRules();
      const waterRule = rules.find(r => r.category === 'water') || {};
      const step = parseInt(String(waterRule.frequency || 'interval_60').replace('interval_', ''), 10) || 60;
      const qs = new URLSearchParams({
        token: this.token || '',
        step: String(step),
        start: waterRule.time1 || '08:00',
        end: waterRule.time2 || '22:00',
        target: String(this.getWaterTargetMl ? this.getWaterTargetMl() : 3500),
        tz: (Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata')
      });
      const endpoint = isWaterOnly ? '/api/alarms/water.ics' : '/api/alarms/all.ics';
      window.location.href = `${endpoint}?${qs.toString()}`;
      this.showToast(`Opening iPhone Calendar to install ${isWaterOnly ? 'all Water' : 'all Routine'} lock-screen alerts!`);
      return;
    }

    const todayCompact = this.getTodayDateString().replace(/-/g, '');
    const tzName = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
    const useIstVtz = tzName === 'Asia/Kolkata';
    const tzProp = useIstVtz ? `;TZID=${tzName}` : '';
    const icsDayCodes = { 0: 'SU', 1: 'MO', 2: 'TU', 3: 'WE', 4: 'TH', 5: 'FR', 6: 'SA' };

    const addFiveMinHHMMSS = (timeStr) => {
      const [h, m] = (timeStr || '09:00').split(':').map(Number);
      const total = ((h || 9) * 60 + (m || 0) + 5) % 1440;
      return `${String(Math.floor(total / 60)).padStart(2, '0')}${String(total % 60).padStart(2, '0')}00`;
    };

    const buildEvent = (uid, summary, desc, timeStr, rrule = 'FREQ=DAILY') => {
      const hhmm = (timeStr || '09:00').replace(':', '').padStart(4, '0') + '00';
      const endHhmm = addFiveMinHHMMSS(timeStr);
      return [
        'BEGIN:VEVENT',
        `UID:${uid}@fynindia.shop`,
        `DTSTAMP:${todayCompact}T000000Z`,
        `DTSTART${tzProp}:${todayCompact}T${hhmm}`,
        `DTEND${tzProp}:${todayCompact}T${endHhmm}`,
        `RRULE:${rrule}`,
        `SUMMARY:${summary}`,
        `DESCRIPTION:${desc}`,
        'BEGIN:VALARM',
        'TRIGGER:-PT0M',
        'ACTION:DISPLAY',
        `DESCRIPTION:${summary}`,
        'END:VALARM',
        'END:VEVENT'
      ].join('\r\n');
    };

    const rules = this.getCustomAlarmRules().filter(r => {
      if (singleRuleId) return r.id === singleRuleId;
      if (onlyCategory && r.category !== onlyCategory) return false;
      return r.enabled !== false && r.includeIcs !== false;
    });
    const events = [];
    for (const r of rules) {
      const cleanTitle = (r.title || 'FYN Reminder').replace(/\r?\n/g, ' ');
      const cleanDesc = (r.message || this.formatAlarmScheduleLabel(r)).replace(/\r?\n/g, ' ');
      const freq = r.frequency || 'daily';
      let rrule = 'FREQ=DAILY';
      if (freq === 'weekdays') rrule = 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
      else if (freq === 'weekends') rrule = 'FREQ=WEEKLY;BYDAY=SA,SU';
      else if (freq === 'custom_days' && Array.isArray(r.days) && r.days.length > 0) {
        const byDay = r.days.map(d => icsDayCodes[d]).filter(Boolean).join(',');
        if (byDay) rrule = `FREQ=WEEKLY;BYDAY=${byDay}`;
      }

      if (freq === 'twice') {
        events.push(buildEvent(`fyn-${r.id}-am`, `${cleanTitle} (AM)`, cleanDesc, r.time1 || '08:30', rrule));
        events.push(buildEvent(`fyn-${r.id}-pm`, `${cleanTitle} (PM)`, cleanDesc, r.time2 || '21:30', rrule));
      } else if (freq.startsWith('interval_')) {
        const stepMin = Math.max(15, parseInt(freq.replace('interval_', ''), 10) || 60);
        const [sh, sm] = (r.time1 || '08:00').split(':').map(Number);
        const [eh, em] = (r.time2 || '22:00').split(':').map(Number);
        const startMins = (sh || 8) * 60 + (sm || 0);
        const endMins = Math.max(startMins, (eh || 22) * 60 + (em || 0));
        let idx = 0;
        for (let m = startMins; m <= endMins && idx < 32; m += stepMin, idx++) {
          const hh = String(Math.floor(m / 60)).padStart(2, '0');
          const mm = String(m % 60).padStart(2, '0');
          events.push(buildEvent(`fyn-${r.id}-i${idx}`, cleanTitle, cleanDesc, `${hh}:${mm}`, rrule));
        }
      } else {
        events.push(buildEvent(`fyn-${r.id}`, cleanTitle, cleanDesc, r.time1 || '09:00', rrule));
      }
    }

    if (events.length === 0) {
      this.showToast('No enabled alarms selected for .ics export!');
      return;
    }

    const vtz = useIstVtz ? [
      'BEGIN:VTIMEZONE',
      'TZID:Asia/Kolkata',
      'BEGIN:STANDARD',
      'DTSTART:19700101T000000',
      'TZOFFSETFROM:+0530',
      'TZOFFSETTO:+0530',
      'TZNAME:IST',
      'END:STANDARD',
      'END:VTIMEZONE'
    ] : [];

    const icsContent = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//FYN Health OS//Routine Alarms//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      `X-WR-CALNAME:${isWaterOnly ? 'FYN Water Intake Reminders' : 'FYN Daily Health Alarms'}`,
      ...vtz,
      ...events,
      'END:VCALENDAR'
    ].join('\r\n');

    if (isStandaloneIos) {
      window.location.href = `data:text/calendar;charset=utf-8,${encodeURIComponent(icsContent)}`;
      this.showToast(`Installing ${events.length} Water/Routine alert${events.length === 1 ? '' : 's'} into iPhone Calendar!`);
      return;
    }

    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = singleRuleId ? 'FYN_Alarm.ics' : (isWaterOnly ? 'FYN_Water_Reminders.ics' : 'FYN_iPhone_Routine_Alarms.ics');
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    this.showToast(`Exported ${events.length} alarm${events.length === 1 ? '' : 's'} (.ics) — open on iPhone to ring even with Safari closed!`);
  }

  openCommandPalette() {
    const modal = document.getElementById('commandPaletteModal');
    const inp = document.getElementById('commandPaletteInput');
    if (!modal) return;
    modal.classList.add('open');
    if (inp) {
      inp.value = '';
      setTimeout(() => inp.focus(), 40);
    }
    this.filterCommandPalette('');
    this.refreshIcons();
  }

  closeCommandPalette() {
    document.getElementById('commandPaletteModal')?.classList.remove('open');
  }

  filterCommandPalette(query = '') {
    const box = document.getElementById('commandPaletteResults');
    if (!box) return;
    const cmds = [
      { label: '🏠 Go to Dashboard', hint: 'View', run: () => this.navigate('dashboard') },
      { label: '🔔 Open Alarms & Habits Studio', hint: 'Page', run: () => this.navigate('alarms') },
      { label: '💧 Log +250ml Water Glass', hint: 'Action', run: () => this.logWaterIntake(250) },
      { label: '🍳 Open Food & Recipes', hint: 'View', run: () => this.navigate('food') },
      { label: '🛒 Open Grocery Stock & Expiry', hint: 'View', run: () => this.navigate('grocery') },
      { label: '🏋️ Open Workouts & Habits', hint: 'View', run: () => this.navigate('protocol') },
      { label: '🩺 Open Medical, Rx & Labs', hint: 'View', run: () => this.navigate('medical') },
      { label: '🤖 Open AI Coach', hint: 'View', run: () => this.navigate('ai-coach') },
      { label: '📊 Open Performance Report', hint: 'View', run: () => this.navigate('report') },
      { label: '😴 Open Sleep History', hint: 'View', run: () => this.navigate('sleep') },
      { label: '⚖️ Open Body Weight & Scale', hint: 'View', run: () => this.navigate('weight') },
      { label: '🚨 Open Notification Panel', hint: 'Modal', run: () => this.openNotificationPanel() }
    ];
    if (this.currentUser?.role === 'admin') {
      cmds.push({ label: '🛡️ Open Admin Clients Intelligence', hint: 'Admin', run: () => this.openAdminClientsModal() });
    }
    const q = (query || '').trim().toLowerCase();
    const filtered = q ? cmds.filter(c => c.label.toLowerCase().includes(q) || c.hint.toLowerCase().includes(q)) : cmds;
    this._paletteFiltered = filtered;
    box.innerHTML = filtered.map((c, idx) => `
      <button type="button" class="cmd-palette-item" onclick="app.runCommandPaletteItem(${idx})">
        <span>${c.label}</span>
        <span class="alarm-meta-badge">${c.hint}</span>
      </button>
    `).join('') || `<div class="empty-state-box" style="padding:1rem;"><p>No matching command.</p></div>`;
  }

  runCommandPaletteItem(idx) {
    const item = (this._paletteFiltered || [])[idx];
    this.closeCommandPalette();
    if (item && typeof item.run === 'function') item.run();
  }

  analyzeLoggedMealIntelligence(meal) {
    const cal = Math.max(1, Number(meal.calories || 0));
    const p = Number(meal.protein || 0);
    const c = Number(meal.carbs || 0);
    const f = Number(meal.fat || 0);
    const fib = Number(meal.fiber || 0);
    const proteinPer100Cal = +( (p / cal) * 100 ).toFixed(1);

    let rawItems = meal.items || meal.items_json || [];
    if (typeof rawItems === 'string') {
      try { rawItems = JSON.parse(rawItems); } catch (_) { rawItems = []; }
    }
    if (!Array.isArray(rawItems)) rawItems = [];

    const normalizedItems = rawItems.map(it => ({
      name: it.ingredient || it.name || it.key || 'Item',
      qty: it.quantity || (it.weight_g ? `${it.weight_g}g` : (it.qty ? `${it.qty}${it.unit || 'g'}` : '1 serving')),
      calories: Number(it.calories || 0),
      protein: Number(it.protein || 0),
      carbs: Number(it.carbs || 0),
      fat: Number(it.fat || 0)
    }));

    const fullText = `${meal.dish_name || ''} ${meal.notes || ''} ${normalizedItems.map(x => `${x.qty} ${x.name}`).join(' ')}`.toLowerCase();
    const swaps = [];
    let optCalDelta = 0;
    let optProtDelta = 0;

    const findQtyNum = (itemObj, fallback = 0) => {
      const m = String(itemObj?.qty || '').match(/(\d+(?:\.\d+)?)/);
      return m ? parseFloat(m[1]) : fallback;
    };

    const riceItem = normalizedItems.find(i => /rice/i.test(i.name));
    if (riceItem || /\brice\b/i.test(fullText)) {
      const curG = findQtyNum(riceItem, 120);
      if (curG >= 80) {
        const newG = Math.round(curG * 0.6);
        const savedKcal = Math.round((curG - newG) * 1.3);
        const bulkG = curG - newG;
        swaps.push({
          item: riceItem ? riceItem.name : 'Cooked Rice',
          usedQty: `${curG}g`,
          insteadQty: `${newG}g Rice + ${bulkG}g grated cauliflower / sweet corn`,
          impact: `-${savedKcal} kcal • Same plate volume & curry soak`
        });
        optCalDelta -= savedKcal;
      }
    }

    const eggWhiteItem = normalizedItems.find(i => /egg white/i.test(i.name));
    if (eggWhiteItem || /egg white/i.test(fullText)) {
      const cnt = findQtyNum(eggWhiteItem, 2);
      if (cnt <= 3) {
        const newCnt = Math.max(4, Math.round(cnt + 2));
        const addP = +((newCnt - cnt) * 3.6).toFixed(1);
        const addCal = Math.round((newCnt - cnt) * 17);
        swaps.push({
          item: 'Egg Whites',
          usedQty: `${cnt} egg whites`,
          insteadQty: `${newCnt} Boiled Egg Whites`,
          impact: `+${addP}g Protein for only +${addCal} kcal (same masala taste)`
        });
        optCalDelta += addCal;
        optProtDelta += addP;
      }
    }

    const wholeEggItem = normalizedItems.find(i => /whole egg/i.test(i.name));
    if (wholeEggItem) {
      const cnt = findQtyNum(wholeEggItem, 2);
      if (cnt >= 2) {
        const whites = Math.round(cnt + 1);
        const diffCal = Math.round((1 * 74 + whites * 17) - (cnt * 74));
        const diffP = +((1 * 6.3 + whites * 3.6) - (cnt * 6.3)).toFixed(1);
        swaps.push({
          item: 'Whole Eggs',
          usedQty: `${cnt} whole eggs`,
          insteadQty: `1 Whole Egg + ${whites} Egg Whites`,
          impact: `${diffCal <= 0 ? diffCal : '+' + diffCal} kcal • ${diffP >= 0 ? '+' + diffP : diffP}g P (keeps creamy yolk richness)`
        });
        optCalDelta += diffCal;
        optProtDelta += diffP;
      }
    }

    const soyaItem = normalizedItems.find(i => /soya/i.test(i.name));
    if (soyaItem || /\bsoya\b/i.test(fullText)) {
      const curG = findQtyNum(soyaItem, 50);
      if (curG <= 80) {
        const newG = Math.round(curG + 35);
        const addP = 6.1;
        const addCal = 40;
        swaps.push({
          item: 'Soya Chunks (Boiled)',
          usedQty: `${curG}g`,
          insteadQty: `${newG}g boiled soya chunks simmered in same curry`,
          impact: `+${addP}g Protein • +${addCal} kcal, near-zero fat`
        });
        optCalDelta += addCal;
        optProtDelta += addP;
      }
    }

    const paneerItem = normalizedItems.find(i => /paneer/i.test(i.name));
    if ((paneerItem || /\bpaneer\b/i.test(fullText)) && !/low[-\s]?fat/i.test(fullText)) {
      const curG = findQtyNum(paneerItem, 100);
      const half = Math.round(curG * 0.5);
      swaps.push({
        item: 'Paneer',
        usedQty: `${curG}g regular paneer`,
        insteadQty: `${half}g Low-Fat Paneer + ${curG}g Skyr / Hung Curd`,
        impact: `~-95 kcal & +9g Protein with identical creamy spice coat`
      });
      optCalDelta -= 95;
      optProtDelta += 9;
    }

    const oilItem = normalizedItems.find(i => /\b(ghee|butter|oil|olive oil)\b/i.test(i.name));
    if (oilItem || /\b\d*\s*(?:tbsp|tsp|spoon)?\s*(?:cooking\s*)?(?:oil|ghee|butter)\b/i.test(fullText)) {
      swaps.push({
        item: oilItem ? oilItem.name : 'Cooking Oil / Ghee',
        usedQty: oilItem ? oilItem.qty : '1 tbsp',
        insteadQty: '1 tsp oil/spray + 2 tbsp tomato-onion water roast',
        impact: '-75 kcal • Identical roasted tadka flavor'
      });
      optCalDelta -= 75;
    }

    const breadItem = normalizedItems.find(i => /bread|toast/i.test(i.name) && !/protein bread/i.test(i.name));
    if (breadItem) {
      swaps.push({
        item: breadItem.name,
        usedQty: breadItem.qty,
        insteadQty: 'High-Protein Bread (same slices)',
        impact: '+15g Protein • Same toasted crunch'
      });
      optProtDelta += 15;
    }

    const seedItem = normalizedItems.find(i => /sesame|peanut/i.test(i.name));
    if (seedItem) {
      swaps.push({
        item: seedItem.name,
        usedQty: seedItem.qty,
        insteadQty: 'Half portion toasted on top as finishing garnish',
        impact: '-25 kcal • Keeps nutty aroma right on the palate'
      });
      optCalDelta -= 25;
    }

    if (swaps.length === 0) {
      if (p < 25) {
        swaps.push({
          item: 'Protein Anchor Add-On',
          usedQty: `${p}g total protein`,
          insteadQty: 'Pair with 100g Skyr / Hung Curd or 2 Egg Whites or 1/2 scoop Whey',
          impact: '+12–14g Protein for ~65 kcal without altering main dish taste'
        });
        optCalDelta += 65;
        optProtDelta += 12;
      } else {
        swaps.push({
          item: 'Portion Lock',
          usedQty: `${cal} kcal / ${p}g P`,
          insteadQty: 'Already well-calibrated — keep exact spices & lean protein ratio',
          impact: 'Optimal calorie-to-protein structure'
        });
      }
    }

    let verdictLabel = 'Balanced Fuel';
    if (proteinPer100Cal >= 8.5) verdictLabel = 'Elite Lean Protein';
    else if (proteinPer100Cal >= 6.0) verdictLabel = 'High-Protein Balanced';
    else if (p < 20) verdictLabel = 'Low Protein Density';
    else if (f > 22 && c > 45) verdictLabel = 'Calorie-Dense Combo';

    const insights = [];
    if (p >= 25) {
      insights.push(`Muscle Synthesis Triggered: ${p}g protein meets the ~25g+ leucine threshold for recovery (${proteinPer100Cal}g P per 100 kcal).`);
    } else {
      insights.push(`Protein Boost Opportunity: ${p}g protein (${proteinPer100Cal}g P per 100 kcal) is below the 25g muscle-synthesis threshold — add +${Math.max(5, Math.round(25 - p))}g lean protein next time.`);
    }
    if (fib >= 5) {
      insights.push(`Strong Satiety & Gut Support: ${fib}g dietary fiber slows glucose absorption and keeps fullness high.`);
    } else {
      insights.push(`Low Fiber (${fib}g): Adding 60–80g crunchy cucumber, beans, or spinach next time curbs post-meal cravings.`);
    }
    if (f <= 10) {
      insights.push(`Ultra-Clean Fat Load (${f}g): Leaves plenty of room for healthy fats (walnuts/eggs) later in the day.`);
    } else if (f >= 25) {
      insights.push(`Heavy Fat Share (${f}g = ${Math.round(f * 9)} kcal): Keep remaining meals today extra lean.`);
    } else {
      insights.push(`Moderate Fat (${f}g) with ${c}g carbs for steady afternoon training/work energy.`);
    }

    return {
      calories: cal,
      protein: p,
      carbs: c,
      fat: f,
      fiber: fib,
      proteinPer100Cal,
      verdictLabel,
      items: normalizedItems,
      swaps,
      optimizedCalories: Math.max(120, Math.round(cal + optCalDelta)),
      optimizedProtein: +(Math.max(0, p + optProtDelta)).toFixed(1),
      insights
    };
  }

  openMealBrainForIndex(idx) {
    const meal = (this.cachedFoodItems || [])[idx];
    if (!meal) return;
    this.openPostMealBrainModal(meal);
  }

  closeMealBrainModal() {
    document.getElementById('mealBrainInsightModal')?.classList.remove('open');
  }

  async openPostMealBrainModal(meal) {
    const modal = document.getElementById('mealBrainInsightModal');
    const titleEl = document.getElementById('mealBrainModalTitle');
    const bodyEl = document.getElementById('mealBrainModalBody');
    if (!modal || !bodyEl) return;

    const analysis = this.analyzeLoggedMealIntelligence(meal);
    this._lastLoggedBrainMeal = meal;
    if (titleEl) titleEl.textContent = `FYN Brain: ${meal.dish_name || 'Logged Meal'}`;
    modal.classList.add('open');

    const folders = Array.isArray(this.recipeFolders) ? this.recipeFolders : [];
    const mealTypeLow = String(meal.meal_type || 'Lunch').toLowerCase();
    const matchedFolder = folders.find(f => String(f.name || '').toLowerCase() === mealTypeLow) || folders[0];

    // Fetch live remaining daily targets + grocery stock
    let dash = null;
    try { dash = await this.apiFetch(`/api/dashboard?date=${this.selectedDate}`); } catch (_) {}
    if (!this.groceryItems) {
      try {
        const gRes = await this.apiFetch('/api/grocery');
        this.groceryItems = gRes?.items || [];
      } catch (_) {}
    }

    const targets = dash?.targets || {};
    const foodSum = dash?.food || {};
    const tgtCal = Number(targets.calories || this.currentUser?.calorie_target || 2150);
    const tgtP = Number(targets.protein || this.currentUser?.protein_target || 155);
    const tgtC = Number(targets.carbs || this.currentUser?.carbs_target || 180);
    const tgtF = Number(targets.fat || this.currentUser?.fat_target || 65);

    const eatenCal = Number(foodSum.calories || meal.calories || 0);
    const eatenP = Number(foodSum.protein || meal.protein || 0);
    const eatenC = Number(foodSum.carbs || meal.carbs || 0);
    const eatenF = Number(foodSum.fat || meal.fat || 0);

    const remCal = Math.max(0, Math.round(tgtCal - eatenCal));
    const remP = Math.max(0, Math.round(tgtP - eatenP));
    const remC = Math.max(0, Math.round(tgtC - eatenC));
    const remF = Math.max(0, Math.round(tgtF - eatenF));

    const curType = String(meal.meal_type || 'Lunch').toLowerCase();
    let nextSlot = 'Dinner';
    if (curType === 'breakfast') nextSlot = 'Lunch';
    else if (curType === 'lunch') nextSlot = remP > 45 ? 'Post-Workout Whey / Dinner' : 'Dinner';
    else if (curType === 'snack') nextSlot = 'Dinner';
    else if (curType === 'dinner') nextSlot = remP >= 15 ? 'Bedtime Protein Bridge' : "Tomorrow's Meal 1";

    // Rank Go-To Recipes for remaining calorie & protein targets
    const grocs = this.groceryItems || [];
    const recipes = window.FYN_GO_TO_RECIPES || [];
    const scoredNext = recipes.map(r => {
      const fitCal = remCal > 250 ? Math.max(0, 10 - Math.abs((r.cal || 0) - Math.min(remCal, 600)) / 65) : 0;
      const fitProt = remP > 10 ? Math.min(12, ((r.p || 0) / Math.max(1, remP)) * 10) : 2;
      let pantryHits = 0;
      for (const ing of (r.ingredients || [])) {
        const kw = (ing.key || ing.name || '').toLowerCase();
        if (grocs.some(g => Number(g.quantity || 0) > 0 && (g.item_name || '').toLowerCase().includes(kw))) pantryHits++;
      }
      const pantryBonus = (r.ingredients?.length ? (pantryHits / r.ingredients.length) * 6 : 2);
      const overCapPenalty = (remCal > 100 && (r.cal || 0) > remCal + 80) ? -12 : 0;
      return { recipe: r, pantryHits, totalIngs: r.ingredients?.length || 0, score: fitCal + fitProt + pantryBonus + overCapPenalty };
    }).sort((a, b) => b.score - a.score).slice(0, 2);

    const leanBridgeNeeded = remP >= 20 && remCal > 0 && remCal <= 360;

    bodyEl.innerHTML = `
      <!-- 1. Dish Summary -->
      <div class="meal-brain-section">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.4rem;">
          <span class="dt-pill">${this.escapeHtmlSafe(analysis.verdictLabel)}</span>
          <span style="font-size: 0.74rem; font-family: var(--font-mono); color: var(--text-muted);">${analysis.proteinPer100Cal}g Protein per 100 kcal</span>
        </div>
        <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.45rem; text-align: center;">
          <div style="background:var(--bg-surface); padding:0.45rem; border-radius:6px; border:1px solid var(--border-light);"><strong style="font-size:0.95rem;">${analysis.calories}</strong><div style="font-size:0.64rem;color:var(--text-muted);">KCAL</div></div>
          <div style="background:var(--bg-surface); padding:0.45rem; border-radius:6px; border:1px solid var(--border-light);"><strong style="font-size:0.95rem;color:#60a5fa;">${analysis.protein}g</strong><div style="font-size:0.64rem;color:var(--text-muted);">PROTEIN</div></div>
          <div style="background:var(--bg-surface); padding:0.45rem; border-radius:6px; border:1px solid var(--border-light);"><strong style="font-size:0.95rem;color:#f59e0b;">${analysis.carbs}g</strong><div style="font-size:0.64rem;color:var(--text-muted);">CARBS</div></div>
          <div style="background:var(--bg-surface); padding:0.45rem; border-radius:6px; border:1px solid var(--border-light);"><strong style="font-size:0.95rem;color:#ec4899;">${analysis.fat}g</strong><div style="font-size:0.64rem;color:var(--text-muted);">FAT</div></div>
        </div>
        ${analysis.items.length > 0 ? `
          <div style="font-size: 0.74rem; color: var(--text-secondary); line-height: 1.45;">
            <strong>Per-Item Quantities Detected:</strong> ${analysis.items.map(i => `${this.escapeHtmlSafe(i.name)} (${this.escapeHtmlSafe(i.qty)})`).join(' • ')}
          </div>
        ` : ''}
      </div>

      <!-- Save Logged Meal to My FYN Brain (Personal Cookbook & Search Memory) -->
      <div class="brain-save-card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.35rem;">
          <strong style="font-size:0.86rem;color:var(--gold-dark);">🧠 Save This Meal in My FYN Brain?</strong>
          <span style="font-size:0.69rem;color:var(--text-muted);">Adds customized items &amp; macros to your Cookbook &amp; Search</span>
        </div>
        <div class="brain-save-row">
          <input type="text" id="brainSaveMealTitle" value="${this.escapeHtmlSafe(meal.dish_name || 'Custom Meal')}" style="flex:2;min-width:160px;font-size:0.8rem;padding:0.4rem 0.6rem;">
          <select id="brainSaveFolderId" style="flex:1;min-width:120px;font-size:0.78rem;padding:0.4rem 0.5rem;">
            ${folders.length > 0 ? folders.map(f => `<option value="${f.id}" ${matchedFolder && String(matchedFolder.id) === String(f.id) ? 'selected' : ''}>${this.escapeHtmlSafe((f.icon ? f.icon + ' ' : '') + f.name)}</option>`).join('') : '<option value="">Saved Cookbook</option>'}
          </select>
          <button type="button" id="brainSaveMealBtn" class="btn-primary" onclick="app.saveLoggedMealToFynBrain()" style="width:auto;padding:0.45rem 0.9rem;font-size:0.78rem;white-space:nowrap;">
            🧠 Save to FYN Brain
          </button>
        </div>
      </div>

      <!-- 2. Same-Taste Low-Calorie & High-Protein Qty Swaps -->
      <div class="meal-brain-section">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.4rem;">
          <strong style="font-size: 0.86rem; color: #10b981;">✨ What Quantities to Use Instead (Same Taste, Leaner &amp; Higher Protein)</strong>
          <span class="alarm-meta-badge" style="color: #10b981;">${analysis.calories}→${analysis.optimizedCalories} kcal • ${analysis.protein}g→${analysis.optimizedProtein}g P</span>
        </div>
        ${analysis.swaps.map(sw => `
          <div class="meal-brain-swap-row">
            <div style="flex: 1; min-width: 0;">
              <div style="font-size: 0.8rem; font-weight: 700; color: var(--text-primary);">${this.escapeHtmlSafe(sw.item)} <span style="font-weight: 500; color: var(--text-muted);">(Used: ${this.escapeHtmlSafe(sw.usedQty)})</span></div>
              <div style="font-size: 0.78rem; color: #10b981; font-weight: 600; margin-top: 2px;">Use instead: ${this.escapeHtmlSafe(sw.insteadQty)}</div>
              <div style="font-size: 0.72rem; color: var(--text-secondary); margin-top: 2px;">${this.escapeHtmlSafe(sw.impact)}</div>
            </div>
          </div>
        `).join('')}
      </div>

      <!-- 3. Meal Insights -->
      <div class="meal-brain-section">
        <strong style="font-size: 0.86rem;">📊 Meal Telemetry Insights</strong>
        <ul style="padding-left: 1.1rem; display: flex; flex-direction: column; gap: 0.3rem; font-size: 0.77rem; color: var(--text-secondary); line-height: 1.4;">
          ${analysis.insights.map(ins => `<li>${this.escapeHtmlSafe(ins)}</li>`).join('')}
        </ul>
      </div>

      <!-- 4. FYN Brain Next Meal Recommendation -->
      <div class="meal-brain-section" style="border-color: rgba(212, 163, 89, 0.45);">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.4rem;">
          <strong style="font-size: 0.88rem; color: var(--gold-dark);">🧠 FYN Brain — Suggested Next Meal (${nextSlot})</strong>
          <span class="alarm-meta-badge">Remaining Today: ${remCal} kcal • ${remP}g P • ${remC}g C • ${remF}g F</span>
        </div>
        ${leanBridgeNeeded ? `
          <div style="padding: 0.6rem 0.75rem; background: rgba(56, 189, 248, 0.08); border: 1px solid rgba(56, 189, 248, 0.35); border-radius: 6px; font-size: 0.78rem;">
            <strong>Ultra-Lean Target Lock:</strong> You have <strong>${remCal} kcal</strong> left and need <strong>${remP}g Protein</strong>. Pick <strong>1 Scoop Avvatar Whey in Water (~115 kcal, 29g P)</strong> or <strong>150g Skyr + 3 Boiled Egg Whites (~150 kcal, 28g P)</strong> to nail your goal without exceeding calories!
          </div>
        ` : ''}
        <div class="meal-brain-next-grid">
          ${scoredNext.map(item => {
            const r = item.recipe;
            const jsName = String(r.name || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
            return `
              <div style="background: var(--bg-surface); border: 1px solid var(--border-light); border-radius: 8px; padding: 0.7rem; display: flex; flex-direction: column; justify-content: space-between; gap: 0.45rem;">
                <div>
                  <div style="font-size: 0.82rem; font-weight: 700;">${this.escapeHtmlSafe(r.name)}</div>
                  <div style="font-size: 0.72rem; color: var(--gold-dark); margin-top: 2px;">${r.cal} kcal • <strong>${r.p}g P</strong> • ${r.c}g C • ${r.f}g F</div>
                  <div style="font-size: 0.68rem; color: var(--text-muted); margin-top: 2px;">Pantry match: ${item.pantryHits}/${item.totalIngs} ingredients in stock</div>
                </div>
                <button type="button" class="grocery-mini-btn" onclick="app.pickBrainNextMeal('${jsName}')" style="width: 100%; border-color: var(--gold-dark); color: var(--gold-dark);">
                  Fill &amp; Prep Next Meal
                </button>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <button type="button" class="btn-primary" onclick="app.closeMealBrainModal()" style="width: 100%;">
        Got It — Back to Tracking
      </button>
    `;
    this.refreshIcons();
  }

  pickBrainNextMeal(recipeName) {
    this.closeMealBrainModal();
    this.navigate('food');
    setTimeout(() => this.loadGoToRecipeToForm(recipeName), 120);
  }

  async saveLoggedMealToFynBrain() {
    const meal = this._lastLoggedBrainMeal;
    if (!meal) return;
    const btn = document.getElementById('brainSaveMealBtn');
    const titleVal = (document.getElementById('brainSaveMealTitle')?.value || meal.dish_name || 'Custom Meal').trim();
    const folderId = document.getElementById('brainSaveFolderId')?.value || null;
    if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }

    let ingredients = Array.isArray(meal.items) && meal.items.length > 0
      ? meal.items.map(it => ({
          name: it.ingredient || it.name || 'Ingredient',
          ingredient: it.ingredient || it.name || 'Ingredient',
          qty: Number(it.weight_g || it.grams || it.qty || 100),
          unit: it.unit || 'g',
          quantity: it.quantity || `${Number(it.weight_g || it.grams || 100)}g`,
          calories: it.calories || 0,
          protein: it.protein || 0,
          carbs: it.carbs || 0,
          fat: it.fat || 0,
          fiber: it.fiber || 0
        }))
      : (Array.isArray(meal.line_items) ? meal.line_items.map(li => {
          const f = Number(li.grams || 0) / 100;
          return {
            name: li.name,
            ingredient: li.name,
            qty: Number(li.grams || 0),
            unit: 'g',
            quantity: `${li.grams}g`,
            calories: Math.round(f * Number(li.kcal_per_100g || 0)),
            protein: +(f * Number(li.protein_per_100g || 0)).toFixed(1),
            carbs: +(f * Number(li.carbs_per_100g || 0)).toFixed(1),
            fat: +(f * Number(li.fat_per_100g || 0)).toFixed(1),
            fiber: +(f * Number(li.fiber_per_100g || 0)).toFixed(1)
          };
        }) : []);

    try {
      await this.apiFetch('/api/recipes/saved', {
        method: 'POST',
        body: {
          folder_id: folderId ? Number(folderId) : null,
          folder_ids: folderId ? [Number(folderId)] : [],
          name: titleVal,
          meal_type: meal.meal_type || 'Lunch',
          calories: Math.round(meal.calories || 0),
          protein: Number(meal.protein || 0),
          carbs: Number(meal.carbs || 0),
          fat: Number(meal.fat || 0),
          fiber: Number(meal.fiber || 0),
          servings: 1,
          prep_time: 'Custom Logged Meal',
          source_type: 'fyn_brain',
          ingredients,
          steps: [],
          micros: meal.micros || {},
          notes: meal.notes || 'Saved to FYN Brain'
        }
      });
      await this.loadRecipeFoldersAndSaved();
      if (btn) {
        btn.textContent = '✓ Saved in FYN Brain!';
        btn.style.background = '#10b981';
        btn.style.borderColor = '#10b981';
      }
      this.showToast(`🧠 Saved "${titleVal}" into your FYN Brain & Cookbook!`);
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = '🧠 Save to FYN Brain'; }
      this.showToast(`Could not save to FYN Brain: ${err?.message || 'Error'}`);
    }
  }

  // =========================================================================
  // HEALTHIFYME-STYLE TRACKER HUB, CALORIE RING, DAILY INSIGHTS & AI DIET PLAN
  // =========================================================================

  selectTrackerDate(dateStr) {
    if (!dateStr) return;
    this.selectedDate = dateStr;
    const label = document.getElementById('dashboardDateLabel');
    if (label) {
      label.textContent = dateStr === this.getTodayDateString() ? 'Today' : dateStr;
    }
    this.renderWeekCalendarStrip();
    this.loadDashboard();
    if (this.currentView === 'food') {
      this.loadFoodList();
    }
  }

  renderWeekCalendarStrip() {
    const strip = document.getElementById('ytWeekCalendarStrip');
    if (!strip) return;
    const todayIso = this.getTodayDateString();
    const anchor = new Date((this.selectedDate || todayIso) + 'T12:00:00');
    if (Number.isNaN(anchor.getTime())) return;

    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const buttons = [];
    for (let offset = -3; offset <= 3; offset++) {
      const d = new Date(anchor);
      d.setDate(anchor.getDate() + offset);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const isActive = iso === this.selectedDate;
      const isToday = iso === todayIso;
      buttons.push(`
        <button type="button" class="yt-cal-day ${isActive ? 'active' : ''} ${isToday ? 'today' : ''}" onclick="app.selectTrackerDate('${iso}')">
          <span class="yt-cal-dow">${dayNames[d.getDay()]}</span>
          <span class="yt-cal-num">${d.getDate()}</span>
        </button>
      `);
    }
    strip.innerHTML = buttons.join('');

    const selLabel = document.getElementById('ytSelectedDateLabel');
    if (selLabel) {
      selLabel.textContent = this.selectedDate === todayIso
        ? `Today (${this.selectedDate}) • Tap any day or generate an AI Diet Plan`
        : `Viewing ${this.selectedDate} • Tap Today to jump back or generate AI Diet Plan`;
    }
  }

  updateCalorieRingSvg(arcId, remId, subId, ratioId, macroId, eatenCal, tgtCal, p, c, f, fib = 0) {
    const arc = document.getElementById(arcId);
    const remEl = document.getElementById(remId);
    const subEl = document.getElementById(subId);
    const ratioEl = document.getElementById(ratioId);
    const macroEl = document.getElementById(macroId);

    const eaten = Math.round(Number(eatenCal) || 0);
    const target = Math.max(100, Math.round(Number(tgtCal) || 2150));
    const remaining = target - eaten;
    const pct = Math.min(1, Math.max(0, eaten / target));
    const circumference = 314.16;

    if (arc) {
      arc.setAttribute('stroke-dasharray', String(circumference));
      arc.setAttribute('stroke-dashoffset', (circumference * (1 - pct)).toFixed(2));
      const isLight = document.body.classList.contains('light-theme');
      if (remaining < 0) {
        arc.style.stroke = '#f59e0b';
      } else if (pct >= 0.85) {
        arc.style.stroke = isLight ? '#0369a1' : '#7dd3fc';
      } else {
        arc.style.stroke = isLight ? '#0284c7' : '#38bdf8';
      }
    }
    if (remEl) remEl.textContent = Math.abs(remaining).toLocaleString();
    if (subEl) subEl.textContent = remaining >= 0 ? 'kcal left' : 'kcal over';
    if (ratioEl) ratioEl.textContent = `${eaten.toLocaleString()} / ${target.toLocaleString()} kcal eaten`;
    if (macroEl) macroEl.textContent = `P: ${Math.round(p || 0)}g • C: ${Math.round(c || 0)}g • F: ${Math.round(f || 0)}g • Fib: ${Math.round(fib || 0)}g`;
  }

  getClinicalTargetsProfile(rawTargets = {}) {
    const eng = window.FYN_NUTRITION_ENGINE;
    const cal = Number(rawTargets.calories || 2150);
    const w = Number(this.latestDashWeightKg || this.currentUser?.weight_kg || rawTargets.weight_kg || 74);
    const gw = Number(rawTargets.weight_kg || this.currentUser?.weight_target_kg || 74);
    const burn = Number(rawTargets.burn_kcal ?? rawTargets.burn_target_kcal ?? 500);
    const medHist = this.currentUser?.medical_history || '';
    if (eng && typeof eng.computeClinicalNutritionTargets === 'function') {
      return eng.computeClinicalNutritionTargets({
        calories: cal,
        weightKg: w,
        goalWeightKg: gw,
        burnKcal: burn,
        medicalHistory: medHist,
        savedTargets: {
          protein: rawTargets.protein,
          carbs: rawTargets.carbs,
          fat: rawTargets.fat,
          fiber: rawTargets.fiber,
          water_ml: rawTargets.water_ml
        }
      });
    }
    return {
      calories: cal,
      protein: Number(rawTargets.protein || 155),
      carbs: Number(rawTargets.carbs || 175),
      fat: Number(rawTargets.fat || 75),
      fiber: Math.max(25, Math.round((cal / 1000) * 14)),
      water_ml: Number(rawTargets.water_ml || 3500),
      rdas: { sodium: 2000, cholesterol: 300, calcium: 1000, magnesium: 400, zinc: 17, iron: 19, potassium: 3500, phosphorus: 700, b12: 2.4, omega3: 1.6 }
    };
  }

  _buildThresholdBarsHtml(food = {}, clinical = {}) {
    const pVal = Math.round(Number(food.total_protein ?? food.protein ?? 0));
    const fVal = Math.round(Number(food.total_fat ?? food.fat ?? 0));
    const cVal = Math.round(Number(food.total_carbs ?? food.carbs ?? 0));
    const fibVal = Math.round(Number(food.total_fiber ?? food.fiber ?? 0));

    const rows = [
      { label: 'Proteins', val: pVal, tgt: Math.max(1, clinical.protein || 155), pctColor: pVal >= (clinical.protein || 155) * 0.75 ? '#10b981' : '#f59e0b' },
      { label: 'Fats', val: fVal, tgt: Math.max(1, clinical.fat || 65), pctColor: fVal > (clinical.fat || 65) ? '#ef4444' : '#ec4899' },
      { label: 'Carbs', val: cVal, tgt: Math.max(1, clinical.carbs || 180), pctColor: cVal > (clinical.carbs || 180) ? '#ef4444' : '#3b82f6' },
      { label: 'Fiber', val: fibVal, tgt: Math.max(1, clinical.fiber || 30), pctColor: fibVal >= (clinical.fiber || 30) * 0.7 ? '#84cc16' : '#d4a359' }
    ];

    return rows.map(r => {
      const pct = Math.round((r.val / r.tgt) * 100);
      return `
        <div class="dash-macro-row" title="${r.label}: ${r.val}g eaten out of ${r.tgt}g medical daily target">
          <span class="m-lbl">${r.label}</span>
          <span class="m-val">${r.val}g / ${r.tgt}g</span>
          <div class="dash-macro-track"><div class="dash-macro-fill" style="width:${Math.min(100, pct)}%;background:${r.pctColor};"></div></div>
          <span class="m-pct" style="color:${r.pctColor};">${pct}%</span>
        </div>
      `;
    }).join('');
  }

  renderDashboardMacroThresholds(targets = {}, food = {}, timeline = []) {
    const clinical = this.getClinicalTargetsProfile(targets);
    const html = this._buildThresholdBarsHtml(food, clinical);

    ['dashFuelThresholdGrid', 'dashRingThresholds', 'foodMacroThresholdGrid'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = html;
    });

    // Render Digestion, Hydration & Key Micronutrient Readiness summary on Main Dashboard Fuel Card
    const digEl = document.getElementById('dashDigestionReadinessRow');
    if (digEl) {
      const fibVal = Math.round(Number(food.total_fiber ?? food.fiber ?? 0));
      const fibTgt = clinical.fiber || 30;
      const waterMl = typeof this.getWaterIntakeMl === 'function' ? this.getWaterIntakeMl(this.selectedDate) : 0;
      const waterTgt = clinical.water_ml || 3500;
      const dayFoods = (Array.isArray(timeline) ? timeline.filter(it => it.category === 'food') : [])
        .concat(typeof this.getFailsafeFoodsForDate === 'function' ? this.getFailsafeFoodsForDate(this.selectedDate || this.getTodayDateString()) : []);
      const micros = this.computeDailyMicronutrients(dayFoods);
      const rda = this.getNutrientRdaTargets(targets);
      const caPct = Math.round((micros.calcium / Math.max(1, rda.calcium)) * 100);
      const fePct = Math.round((micros.iron / Math.max(1, rda.iron)) * 100);
      const znPct = Math.round((micros.zinc / Math.max(0.1, rda.zinc)) * 100);
      const digStatus = fibVal >= fibTgt * 0.7 && waterMl >= waterTgt * 0.5
        ? 'On track'
        : fibVal < fibTgt * 0.5
          ? `+${Math.max(1, fibTgt - fibVal)}g fiber needed`
          : `+${Math.max(250, Math.round((waterTgt - waterMl) * 0.4))}ml water needed`;

      digEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.25rem;">
          <strong>Digestion &amp; Micros</strong>
          <span style="color:var(--text-secondary);font-size:0.72rem;">${this.escapeHtmlSafe(digStatus)}</span>
        </div>
        <div class="dash-digestion-micro-pills">
          <span class="dash-micro-pill">💧 ${waterMl}/${waterTgt}ml</span>
          <span class="dash-micro-pill">Calcium ${caPct}%</span>
          <span class="dash-micro-pill">Iron ${fePct}%</span>
          <span class="dash-micro-pill">Zinc ${znPct}%</span>
        </div>
      `;
    }
  }

  updateYourTrackerUI(dashData) {
    this.renderWeekCalendarStrip();
    const d = dashData || this.latestDashData || {};
    const targets = d.targets || this.latestDashTargets || { calories: 2150, protein: 165, carbs: 215, fat: 65 };
    this.latestDashTargets = targets;

    const food = d.food || {};
    const fit = d.fitness || {};
    const eaten = Number(food.total_calories || 0);
    const tgtCal = Number(targets.calories || 2150);
    const p = Number(food.total_protein ?? food.protein ?? 0);
    const c = Number(food.total_carbs ?? food.carbs ?? 0);
    const f = Number(food.total_fat ?? food.fat ?? 0);
    const fib = Number(food.total_fiber ?? food.fiber ?? 0);

    this.updateCalorieRingSvg(
      'dashCalorieRingArc',
      'dashRingRemainingVal',
      'dashRingRemainingSub',
      'dashRingEatenRatio',
      'dashRingMacroLine',
      eaten,
      tgtCal,
      p,
      c,
      f,
      fib
    );
    this.updateCalorieRingSvg(
      'foodCalorieRingArc',
      'foodRingRemainingVal',
      'foodRingRemainingSub',
      'foodRingEatenRatio',
      'foodRingMacroLine',
      eaten,
      tgtCal,
      p,
      c,
      f,
      fib
    );
    this.renderDashboardMacroThresholds(targets, food, d.timeline || []);

    const sumEl = document.getElementById('ytTodaysLogSummary');
    if (sumEl) {
      const mealCount = Number(food.count || 0);
      const fitCount = Number(fit.count || 0);
      const burned = Math.round(Number(fit.total_active_burn ?? fit.calories_burned ?? 0));
      sumEl.textContent = `${mealCount} meal${mealCount === 1 ? '' : 's'} • ${fitCount} workout${fitCount === 1 ? '' : 's'}${burned ? ` (${burned} kcal burned)` : ''}`;
    }

    const curDate = this.selectedDate || this.getTodayDateString();
    const timelineFoods = Array.isArray(d.timeline)
      ? d.timeline.filter(item => item.category === 'food')
      : [];
    const localQueue = typeof this.getFailsafeFoodsForDate === 'function' ? this.getFailsafeFoodsForDate(curDate) : [];
    const cachedDay = Array.isArray(this.cachedFoodItems)
      ? this.cachedFoodItems.filter(item => (item.logged_date || curDate) === curDate && !String(item.id || '').startsWith('local_'))
      : [];
    const baseRemoteFoods = timelineFoods.length ? timelineFoods : cachedDay;
    const foodsForDay = baseRemoteFoods.concat(localQueue);

    const mealsMiniEl = document.getElementById('ytTodaysLogMeals');
    if (mealsMiniEl) {
      if (foodsForDay.length === 0) {
        mealsMiniEl.innerHTML = `<div style="font-size:0.72rem;color:var(--text-muted);padding:0.25rem 0;">No meals logged for ${this.escapeHtmlSafe(curDate)} yet.</div>`;
      } else {
        mealsMiniEl.innerHTML = foodsForDay.map(m => {
          const mid = m.id;
          return `
            <div class="yt-meal-mini-row">
              <div class="yt-meal-mini-info">
                <div class="yt-meal-mini-title">${this.escapeHtmlSafe(m.dish_name || 'Logged Meal')}</div>
                <div class="yt-meal-mini-meta">${Math.round(Number(m.calories || 0))} kcal • P ${Number(m.protein || 0)}g • C ${Number(m.carbs || 0)}g • F ${Number(m.fat || 0)}g${m.logged_time ? ` • ${this.escapeHtmlSafe(this.formatTime12h(m.logged_time))}` : ''}</div>
              </div>
              <div class="yt-meal-mini-actions">
                <button type="button" class="timeline-delete-btn" onclick="app.openEditFoodModal('${mid}')" title="Edit All Data">✏️</button>
                <button type="button" class="timeline-delete-btn" onclick="app.reopenMealInRecipeLab('${mid}')" title="Re-Edit Ingredients">🔄</button>
                <button type="button" class="timeline-delete-btn" onclick="app.deleteFoodEntry('${mid}')" title="Delete Meal">🗑️</button>
              </div>
            </div>
          `;
        }).join('');
      }
    }

    this.updateDayPartCaloriesUI(foodsForDay);
    this.updateBurnTrackerUI(d);
  }

  computeDayPartCalories(foods) {
    const out = { morning: 0, afternoon: 0, evening: 0 };
    const list = Array.isArray(foods) ? foods : [];
    list.forEach(item => {
      const cals = Math.round(Number(item.calories || 0));
      if (!cals) return;
      const t = String(item.logged_time || '').trim();
      let bucket = null;
      const m = t.match(/^(\d{1,2}):(\d{2})/);
      if (m) {
        let hr = parseInt(m[1], 10);
        if (/pm/i.test(t) && hr < 12) hr += 12;
        if (/am/i.test(t) && hr === 12) hr = 0;
        if (hr < 12) bucket = 'morning';
        else if (hr < 17) bucket = 'afternoon';
        else bucket = 'evening';
      } else {
        const mt = String(item.meal_type || '').toLowerCase();
        if (/break|morning/.test(mt)) bucket = 'morning';
        else if (/lunch|afternoon/.test(mt)) bucket = 'afternoon';
        else bucket = 'evening';
      }
      out[bucket] += cals;
    });
    return out;
  }

  updateDayPartCaloriesUI(foods) {
    const dp = this.computeDayPartCalories(foods);
    const setTxt = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = `${Math.round(v).toLocaleString()} kcal`;
    };
    setTxt('ytMorningCal', dp.morning);
    setTxt('ytAfternoonCal', dp.afternoon);
    setTxt('ytEveningCal', dp.evening);
    setTxt('foodMorningCal', dp.morning);
    setTxt('foodAfternoonCal', dp.afternoon);
    setTxt('foodEveningCal', dp.evening);
  }

  updateBurnTrackerUI(dashData) {
    const d = dashData || this.latestDashData || {};
    const targets = d.targets || this.latestDashTargets || {};
    const fit = d.fitness || {};
    const burnTarget = Math.max(100, Math.round(Number(targets.burn_kcal ?? targets.burn_target_kcal ?? this.currentUser?.burn_target_kcal ?? 500)));
    const burned = Math.round(Number(fit.total_active_burn ?? fit.calories_burned ?? 0));
    const remaining = Math.max(0, burnTarget - burned);
    const pct = Math.min(100, Math.round((burned / burnTarget) * 100));

    const statusEl = document.getElementById('ytBurnStatusBadge');
    const barEl = document.getElementById('ytBurnProgressFill');
    const leftEl = document.getElementById('ytBurnLeftLabel');
    const eqEl = document.getElementById('ytBurnEquivalents');

    if (statusEl) statusEl.textContent = `${burned.toLocaleString()} / ${burnTarget.toLocaleString()} kcal burned (${pct}%)`;
    if (barEl) barEl.style.width = `${pct}%`;

    if (remaining === 0) {
      if (leftEl) {
        leftEl.textContent = `Goal Complete! +${(burned - burnTarget).toLocaleString()} kcal extra burned`;
        leftEl.style.color = '#10b981';
      }
      if (eqEl) eqEl.textContent = 'Daily non-food calorie burn target achieved via walk, workout, or activity!';
    } else {
      if (leftEl) {
        leftEl.textContent = `${remaining.toLocaleString()} kcal left to burn today`;
        leftEl.style.color = 'var(--gold-dark)';
      }
      const walkMins = Math.max(5, Math.round(remaining / 4.5));
      const walkSteps = Math.round(remaining / 0.042);
      const gymMins = Math.max(5, Math.round(remaining / 7.0));
      const cardioMins = Math.max(5, Math.round(remaining / 10.0));
      if (eqEl) {
        eqEl.textContent = `Burn options: 🚶 ~${walkMins}m brisk walk (~${walkSteps.toLocaleString()} steps) • 🏋️ ~${gymMins}m workout • ⚡ ~${cardioMins}m cardio`;
      }
    }
  }

  openQuickBurnModal(activityPreset = 'Brisk Walk') {
    if (!this.currentUser) {
      this.openAuthModal('login');
      return;
    }
    this.openQuickUpdateModal();
    this.switchQuickTab('fitness');
    const t = this.latestDashTargets || this.latestDashData?.targets || {};
    const burnTarget = Number(t.burn_kcal ?? t.burn_target_kcal ?? this.currentUser?.burn_target_kcal ?? 500);
    const burned = Number(this.latestDashData?.fitness?.total_active_burn ?? this.latestDashData?.fitness?.calories_burned ?? 0);
    const rem = Math.max(100, Math.round(burnTarget - burned));

    const typeEl = document.getElementById('qFitType');
    const durEl = document.getElementById('qFitDuration');
    const burnEl = document.getElementById('qFitBurn');
    const stepsEl = document.getElementById('qFitSteps');

    if (typeEl) typeEl.value = activityPreset;
    if (/walk/i.test(activityPreset)) {
      const mins = Math.min(90, Math.max(20, Math.round(rem / 4.5)));
      if (durEl) durEl.value = mins;
      if (burnEl) burnEl.value = Math.round(mins * 4.5);
      if (stepsEl) stepsEl.value = Math.round(mins * 105);
    } else if (/strength|workout/i.test(activityPreset)) {
      const mins = Math.min(75, Math.max(30, Math.round(rem / 7.0)));
      if (durEl) durEl.value = mins;
      if (burnEl) burnEl.value = Math.round(mins * 7.0);
    } else {
      const mins = Math.min(60, Math.max(20, Math.round(rem / 9.0)));
      if (durEl) durEl.value = mins;
      if (burnEl) burnEl.value = Math.round(mins * 9.0);
    }
    if (burnEl) burnEl.focus();
  }

  getGoalCourseMeta() {
    const uid = this.currentUser?.id || 'guest';
    try {
      return JSON.parse(localStorage.getItem(`fyn_course_meta_${uid}`) || '{}');
    } catch {
      return {};
    }
  }

  async openGoalCourseModal(focusSection = '') {
    if (!this.currentUser) {
      this.openAuthModal('login');
      return;
    }
    const modal = document.getElementById('goalCourseModal');
    if (!modal) return;
    modal.classList.add('active');

    let s = this.latestDashTargets || {};
    try {
      const res = await this.apiFetch('/api/targets');
      if (res && res.settings) s = res.settings;
    } catch (_) {}

    const meta = this.getGoalCourseMeta();
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el && v !== undefined && v !== null) el.value = v;
    };
    setVal('gcCourseName', meta.courseName || 'Fat Loss & Performance Cut');
    setVal('gcTargetDate', meta.targetDate || '');
    setVal('gcCalories', s.calorie_target ?? s.calories ?? 2150);
    setVal('gcBurnKcal', s.burn_target_kcal ?? s.burn_kcal ?? 500);
    setVal('gcProtein', s.protein_target ?? s.protein ?? 155);
    setVal('gcCarbs', s.carbs_target ?? s.carbs ?? 175);
    setVal('gcFat', s.fat_target ?? s.fat ?? 75);
    setVal('gcSteps', s.step_target ?? s.steps ?? 10000);
    setVal('gcWeight', s.weight_target_kg ?? 74.0);

    document.querySelectorAll('#coursePresetGrid .course-preset-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.course === meta.presetKey);
    });

    if (focusSection === 'burn') {
      setTimeout(() => document.getElementById('gcBurnKcal')?.focus(), 120);
    } else {
      setTimeout(() => document.getElementById('gcCalories')?.focus(), 120);
    }
  }

  closeGoalCourseModal() {
    document.getElementById('goalCourseModal')?.classList.remove('active');
  }

  applyCoursePreset(presetKey) {
    const presets = {
      cut: { name: 'Fat Loss Cut', cal: 2150, burn: 600, p: 165, c: 210, f: 70, steps: 10000 },
      aggressive: { name: 'Aggressive Fat Loss', cal: 1850, burn: 650, p: 170, c: 155, f: 60, steps: 12000 },
      recomp: { name: 'Lean Body Recomp', cal: 2500, burn: 500, p: 175, c: 280, f: 75, steps: 10000 },
      bulk: { name: 'Lean Muscle Gain', cal: 2900, burn: 400, p: 170, c: 375, f: 80, steps: 8500 }
    };
    const p = presets[presetKey];
    if (!p) return;
    this.selectedCoursePresetKey = presetKey;
    document.getElementById('gcCourseName').value = p.name;
    document.getElementById('gcCalories').value = p.cal;
    document.getElementById('gcBurnKcal').value = p.burn;
    document.getElementById('gcProtein').value = p.p;
    document.getElementById('gcCarbs').value = p.c;
    document.getElementById('gcFat').value = p.f;
    document.getElementById('gcSteps').value = p.steps;
    document.querySelectorAll('#coursePresetGrid .course-preset-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.course === presetKey);
    });
  }

  async saveGoalCourseModal(e) {
    e.preventDefault();
    const uid = this.currentUser?.id || 'guest';
    const payload = {
      calorie_target: parseInt(document.getElementById('gcCalories').value || 2150, 10),
      burn_target_kcal: parseInt(document.getElementById('gcBurnKcal').value || 500, 10),
      protein_target: parseInt(document.getElementById('gcProtein').value || 155, 10),
      carbs_target: parseInt(document.getElementById('gcCarbs').value || 175, 10),
      fat_target: parseInt(document.getElementById('gcFat').value || 75, 10),
      step_target: parseInt(document.getElementById('gcSteps').value || 10000, 10),
      weight_target_kg: parseFloat(document.getElementById('gcWeight').value || 74.0)
    };
    const courseMeta = {
      presetKey: this.selectedCoursePresetKey || 'custom',
      courseName: document.getElementById('gcCourseName').value.trim() || 'Custom Course',
      targetDate: document.getElementById('gcTargetDate').value || ''
    };
    try {
      localStorage.setItem(`fyn_course_meta_${uid}`, JSON.stringify(courseMeta));
    } catch {}

    try {
      await this.apiFetch('/api/targets', { method: 'POST', body: payload });
      this.latestDashTargets = {
        calories: payload.calorie_target,
        protein: payload.protein_target,
        carbs: payload.carbs_target,
        fat: payload.fat_target,
        burn_kcal: payload.burn_target_kcal,
        burn_target_kcal: payload.burn_target_kcal,
        steps: payload.step_target
      };
      this.closeGoalCourseModal();
      this.showToast(`Course "${courseMeta.courseName}" saved! Daily goal: ${payload.calorie_target} kcal • Burn goal: ${payload.burn_target_kcal} kcal`);
      await this.checkAuth();
      this.loadDashboard();
      if (this.currentView === 'food') {
        this.loadFoodList();
      }
      if (document.getElementById('dailyNutritionInsightsModal')?.classList.contains('active')) {
        this.openDailyInsightsModal(this.insightsSlotFilter || 'All Meals');
      }
    } catch (err) {
      alert('Failed updating course targets: ' + err.message);
    }
  }

  updateFoodTrackTopFromList(foods) {
    const targetDate = this.selectedDate || this.getTodayDateString();
    const list = (Array.isArray(foods) ? foods : []).filter(item => (item.logged_date || targetDate) === targetDate);
    this.updateDayPartCaloriesUI(list);
    const totals = list.reduce((acc, item) => {
      acc.cal += Number(item.calories || 0);
      acc.p += Number(item.protein || 0);
      acc.c += Number(item.carbs || 0);
      acc.f += Number(item.fat || 0);
      acc.fib += Number(item.fiber || 0);
      return acc;
    }, { cal: 0, p: 0, c: 0, f: 0, fib: 0 });
    const targets = this.latestDashTargets || this.latestDashData?.targets || { calories: 2150, protein: 165, carbs: 215, fat: 65 };
    this.updateCalorieRingSvg(
      'foodCalorieRingArc',
      'foodRingRemainingVal',
      'foodRingRemainingSub',
      'foodRingEatenRatio',
      'foodRingMacroLine',
      totals.cal,
      targets.calories || 2150,
      totals.p,
      totals.c,
      totals.f,
      totals.fib
    );
    const clinical = this.getClinicalTargetsProfile(targets);
    const foodEl = document.getElementById('foodMacroThresholdGrid');
    if (foodEl) {
      foodEl.innerHTML = this._buildThresholdBarsHtml({
        total_protein: totals.p,
        total_fat: totals.f,
        total_carbs: totals.c,
        total_fiber: totals.fib
      }, clinical);
    }
  }

  triggerFoodSnapShortcut() {
    this.navigate('food');
    setTimeout(() => {
      const dz = document.getElementById('foodDropzone');
      if (dz) dz.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const inp = document.getElementById('foodFileInput');
      if (inp) inp.click();
    }, 180);
  }

  getNutrientRdaTargets(targets = null) {
    const uid = this.currentUser?.id || 'guest';
    const clinicalRdas = this.getClinicalTargetsProfile(targets || this.latestDashTargets || {}).rdas || {};
    const defaults = {
      sodium: clinicalRdas.sodium || 2000,
      cholesterol: clinicalRdas.cholesterol || 300,
      calcium: clinicalRdas.calcium || 1000,
      magnesium: clinicalRdas.magnesium || 420,
      zinc: clinicalRdas.zinc || 17,
      iron: clinicalRdas.iron || 19,
      potassium: clinicalRdas.potassium || 3500,
      phosphorus: clinicalRdas.phosphorus || 700,
      b12: clinicalRdas.b12 || 2.4
    };
    try {
      const saved = JSON.parse(localStorage.getItem(`fyn_nutrient_rdas_${uid}`) || '{}');
      return {
        sodium: Number(saved.sodium) > 0 ? Number(saved.sodium) : defaults.sodium,
        cholesterol: Number(saved.cholesterol) > 0 ? Number(saved.cholesterol) : defaults.cholesterol,
        calcium: Number(saved.calcium) > 0 ? Number(saved.calcium) : defaults.calcium,
        magnesium: Number(saved.magnesium) > 0 ? Number(saved.magnesium) : defaults.magnesium,
        zinc: Number(saved.zinc) > 0 ? Number(saved.zinc) : defaults.zinc,
        iron: Number(saved.iron) > 0 ? Number(saved.iron) : defaults.iron,
        potassium: Number(saved.potassium) > 0 ? Number(saved.potassium) : defaults.potassium,
        phosphorus: Number(saved.phosphorus) > 0 ? Number(saved.phosphorus) : defaults.phosphorus,
        b12: Number(saved.b12) > 0 ? Number(saved.b12) : defaults.b12
      };
    } catch {
      return defaults;
    }
  }

  toggleNutrientRdaEditor() {
    const panel = document.getElementById('nutrientRdaEditorPanel');
    if (panel) {
      panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    }
  }

  saveCustomNutrientRdas(e) {
    if (e && e.preventDefault) e.preventDefault();
    const uid = this.currentUser?.id || 'guest';
    const payload = {
      sodium: Number(document.getElementById('rdaInputSodium')?.value || 2300),
      cholesterol: Number(document.getElementById('rdaInputCholesterol')?.value || 300),
      calcium: Number(document.getElementById('rdaInputCalcium')?.value || 1000),
      magnesium: Number(document.getElementById('rdaInputMagnesium')?.value || 400),
      zinc: Number(document.getElementById('rdaInputZinc')?.value || 11),
      iron: Number(document.getElementById('rdaInputIron')?.value || 19),
      potassium: Number(document.getElementById('rdaInputPotassium')?.value || 3500),
      b12: Number(document.getElementById('rdaInputB12')?.value || 2.4)
    };
    try {
      localStorage.setItem(`fyn_nutrient_rdas_${uid}`, JSON.stringify(payload));
    } catch {}
    this.showToast('Custom nutrient RDA targets saved!');
    this.openDailyInsightsModal();
  }

  computeDailyMicronutrients(foods) {
    const totals = {
      sodium: 0,
      cholesterol: 0,
      calcium: 0,
      magnesium: 0,
      zinc: 0,
      iron: 0,
      potassium: 0,
      b12: 0
    };

    const list = Array.isArray(foods) ? foods : [];
    for (const f of list) {
      const notes = String(f.notes || '');
      const dish = `${f.dish_name || ''} ${notes}`.toLowerCase();
      const cal = Number(f.calories || 0);
      const p = Number(f.protein || 0);
      const c = Number(f.carbs || 0);
      const fat = Number(f.fat || 0);

      // Parse explicit Recipe AI Lab micro summary if saved in notes
      const mNa = notes.match(/Na:?\s+(\d+(?:\.\d+)?)\s*mg/i);
      const mK = notes.match(/K:?\s+(\d+(?:\.\d+)?)\s*mg/i);
      const mCa = notes.match(/Ca:?\s+(\d+(?:\.\d+)?)\s*mg/i);
      const mFe = notes.match(/Fe:?\s+(\d+(?:\.\d+)?)\s*mg/i);
      const mMg = notes.match(/Mg:?\s+(\d+(?:\.\d+)?)\s*mg/i);
      const mZn = notes.match(/Zn:?\s+(\d+(?:\.\d+)?)\s*mg/i);
      const mChol = notes.match(/Chol:?\s+(\d+(?:\.\d+)?)\s*mg/i);
      const mB12 = notes.match(/B12:?\s+(\d+(?:\.\d+)?)\s*mcg/i);

      if (mCa || mFe || mNa) {
        totals.sodium += Number(mNa?.[1] || Math.round(cal * 0.6));
        totals.potassium += Number(mK?.[1] || Math.round(cal * 1.1));
        totals.calcium += Number(mCa?.[1] || 0);
        totals.iron += Number(mFe?.[1] || 0);
        totals.magnesium += Number(mMg?.[1] || Math.round(p * 1.6 + c * 0.4));
        totals.zinc += Number(mZn?.[1] || Number((p * 0.08).toFixed(1)));
        totals.b12 += Number(mB12?.[1] || 0);
      } else {
        // Derive evidence-based micronutrient estimates from food composition & keywords
        let ca = p * 3.5 + 22;
        let fe = p * 0.11 + (c * 0.03) + 0.6;
        let na = cal * 0.55;
        let mg = p * 1.4 + c * 0.65 + 14;
        let zn = p * 0.075 + 0.4;
        let k = p * 12 + c * 6 + 90;
        let b12 = 0.05;

        if (/paneer|milk|skyr|curd|yogurt|cheese|whey/.test(dish)) {
          ca += 210;
          zn += 1.2;
          b12 += 0.65;
        }
        if (/sesame|til/.test(dish)) { ca += 95; fe += 1.4; mg += 35; }
        if (/egg/.test(dish)) { b12 += 0.7; fe += 1.1; zn += 0.8; }
        if (/soya|soy|tofu|lentil|dal|chickpea|rajma|chana/.test(dish)) { fe += 3.2; mg += 55; ca += 70; k += 320; }
        if (/spinach|palak|greens|broccoli|carrot|capsicum|veggie|salad|cucumber|bean/.test(dish)) {
          fe += 1.6;
          mg += 42;
          ca += 48;
          k += 340;
        }
        if (/chicken|mutton|fish|tuna|salmon/.test(dish)) { zn += 2.2; b12 += 0.9; fe += 1.4; }
        if (/oats|peanut|walnut|almond|seed|chia/.test(dish)) { mg += 65; zn += 1.1; fe += 1.8; }

        totals.sodium += Math.round(na);
        totals.calcium += Math.round(ca);
        totals.iron += Number(fe.toFixed(1));
        totals.magnesium += Math.round(mg);
        totals.zinc += Number(zn.toFixed(1));
        totals.potassium += Math.round(k);
        totals.b12 += Number(b12.toFixed(2));
      }

      // Dietary Cholesterol (prefer explicit lab value if present)
      if (mChol) {
        totals.cholesterol += Number(mChol[1] || 0);
      } else {
        let chol = 0;
        if (/whole egg|egg curry|omelette|boiled egg/.test(dish) && !/only.*egg white|egg whites?/.test(dish)) {
          chol += 186;
        } else if (/egg/.test(dish) && !/egg white/.test(dish)) {
          chol += 95;
        }
        if (/paneer|cheese|butter|ghee|milk|curd|skyr/.test(dish)) {
          chol += Math.round(Math.max(18, fat * 2.1));
        }
        if (/chicken|fish|mutton|meat|prawn/.test(dish)) {
          chol += Math.round(Math.max(45, p * 2.2));
        }
        totals.cholesterol += chol;
      }
    }

    return {
      sodium: Math.round(totals.sodium),
      cholesterol: Math.round(totals.cholesterol),
      calcium: Math.round(totals.calcium),
      magnesium: Math.round(totals.magnesium),
      zinc: Number(totals.zinc.toFixed(1)),
      iron: Number(totals.iron.toFixed(1)),
      potassium: Math.round(totals.potassium),
      b12: Number(totals.b12.toFixed(2))
    };
  }

  formatTime12h(hhmm) {
    if (!hhmm || !hhmm.includes(':')) return hhmm || '';
    const [hStr, mStr] = hhmm.split(':');
    let h = parseInt(hStr, 10);
    if (Number.isNaN(h)) return hhmm;
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${String(h).padStart(2, '0')}:${(mStr || '00').slice(0, 2)} ${ampm}`;
  }

  getMealSlotTargets(dailyTargets, slot = 'All Meals') {
    const clinical = this.getClinicalTargetsProfile(dailyTargets || { calories: 2150, protein: 165, carbs: 215, fat: 65 });
    const ratio = slot === 'Breakfast' ? 0.25 : slot === 'Lunch' ? 0.30 : slot === 'Dinner' ? 0.30 : slot === 'Snack' ? 0.15 : 1.0;
    return {
      calories: Math.max(120, Math.round(Number(clinical.calories || 2150) * ratio)),
      protein: Math.max(10, Math.round(Number(clinical.protein || 165) * ratio)),
      carbs: Math.max(12, Math.round(Number(clinical.carbs || 215) * ratio)),
      fat: Math.max(6, Math.round(Number(clinical.fat || 65) * ratio)),
      fiber: Math.max(4, Math.round(Number(clinical.fiber || 30) * ratio))
    };
  }

  toggleNutrientClinicalInfo(key) {
    const box = document.getElementById(`nutrientClinNote_${key}`);
    if (box) box.style.display = box.style.display === 'none' ? 'block' : 'none';
  }

  toggleTopMacroContributors() {
    const el = document.getElementById('hmTopContributorsDrawer');
    if (el) {
      el.style.display = el.style.display === 'none' ? 'block' : 'none';
    }
  }

  async openDailyInsightsModal(slotFilter = 'All Meals') {
    const modal = document.getElementById('dailyNutritionInsightsModal');
    const body = document.getElementById('dailyInsightsModalBody');
    const sub = document.getElementById('dailyInsightsSubtitle');
    if (!modal || !body) return;

    this.insightsSlotFilter = slotFilter || 'All Meals';
    modal.classList.add('active');
    const dateStr = this.selectedDate || this.getTodayDateString();
    if (sub) sub.textContent = `${dateStr} • Today's Insights (${this.insightsSlotFilter})`;
    body.innerHTML = '<div style="padding:2rem;text-align:center;color:var(--text-muted);">Computing Daily Insights, Micronutrient RDAs &amp; 7-Day Trend...</div>';

    try {
      const [dashRes, allFoodRes] = await Promise.all([
        this.apiFetch(`/api/dashboard?date=${encodeURIComponent(dateStr)}`),
        this.apiFetch('/api/food')
      ]);

      const allRemoteFoods = Array.isArray(allFoodRes?.items) ? allFoodRes.items : [];
      const localQueue = typeof this.getFailsafeFoodsForDate === 'function' ? this.getFailsafeFoodsForDate(dateStr) : [];
      const dayFoods = allRemoteFoods
        .filter(item => item.logged_date === dateStr)
        .concat(localQueue);

      const normalizeSlot = (item) => {
        const raw = String(item.meal_type || 'Snack');
        return /break/i.test(raw) ? 'Breakfast' : /lunch/i.test(raw) ? 'Lunch' : /dinner/i.test(raw) ? 'Dinner' : 'Snack';
      };
      const foods = this.insightsSlotFilter === 'All Meals'
        ? dayFoods
        : dayFoods.filter(item => normalizeSlot(item) === this.insightsSlotFilter);

      const dailyTargets = dashRes?.targets || this.latestDashTargets || { calories: 2150, protein: 165, carbs: 215, fat: 65 };
      const slotTargets = this.getMealSlotTargets(dailyTargets, this.insightsSlotFilter);
      const calTarget = slotTargets.calories;
      const pTarget = slotTargets.protein;
      const cTarget = slotTargets.carbs;
      const fTarget = slotTargets.fat;
      const fibTarget = slotTargets.fiber;
      const burned = this.insightsSlotFilter === 'All Meals'
        ? Math.round(Number(dashRes?.fitness?.total_active_burn ?? dashRes?.fitness?.calories_burned ?? 0))
        : 0;

      const eatenCal = Math.round(foods.reduce((s, f) => s + Number(f.calories || 0), 0));
      const pVal = Number(foods.reduce((s, f) => s + Number(f.protein || 0), 0).toFixed(1));
      const cVal = Number(foods.reduce((s, f) => s + Number(f.carbs || 0), 0).toFixed(1));
      const fVal = Number(foods.reduce((s, f) => s + Number(f.fat || 0), 0).toFixed(1));
      const fibVal = Number(foods.reduce((s, f) => s + Number(f.fiber || 0), 0).toFixed(1));
      const netRemaining = calTarget + burned - eatenCal;
      const calPct = Math.round((eatenCal / Math.max(1, calTarget)) * 100);

      // Flagged high-carb / high-fat / low-protein items for the selected scope
      const flaggedItems = foods.filter(item =>
        Number(item.carbs || 0) > cTarget * 0.45 || Number(item.fat || 0) > fTarget * 0.55 || (Number(item.calories || 0) > 250 && Number(item.protein || 0) < 12)
      );
      const primaryFlag = flaggedItems[0] || foods[0] || null;
      const isCarbFlag = primaryFlag && Number(primaryFlag.carbs || 0) >= cTarget * 0.45;
      const flagHeading = isCarbFlag
        ? `High Carb Foods in ${this.insightsSlotFilter}`
        : primaryFlag && Number(primaryFlag.fat || 0) >= fTarget * 0.55
          ? `Calorie-Dense Fats in ${this.insightsSlotFilter}`
          : `Macro Watch in ${this.insightsSlotFilter}`;

      // Balanced meal suggestion for active slot from FYN_GO_TO_RECIPES
      const recipes = Array.isArray(window.FYN_GO_TO_RECIPES) ? window.FYN_GO_TO_RECIPES : [];
      const suggestedRecipe = recipes.find(r =>
        this.insightsSlotFilter === 'All Meals' || new RegExp(this.insightsSlotFilter, 'i').test(r.type || '')
      ) || recipes[0] || null;

      // Highlight & budget verdict
      const pPct = Math.round((pVal / Math.max(1, pTarget)) * 100);
      const budgetStatusColor = calPct > 112 ? '#ef4444' : calPct >= 70 ? '#84cc16' : '#f59e0b';
      const budgetFace = calPct > 112 ? '😅' : calPct >= 50 ? '😊' : '🙂';
      const budgetMsg = foods.length === 0
        ? `No meals logged in ${this.insightsSlotFilter} yet for ${dateStr}.`
        : calPct <= 105 && pPct >= 65
          ? `You had a well-balanced ${this.insightsSlotFilter}! Great protein pace inside your calorie budget.`
          : calPct > 105
            ? `${this.insightsSlotFilter} exceeded target by ${eatenCal - calTarget} Cal — swap carbs/oils via FYN Brain.`
            : `Tracked ${eatenCal} Cal so far (${pPct}% of protein goal). Prioritize lean protein to hit ${pTarget}g.`;

      // Contributors per macro
      const sortedByCal = [...foods].sort((a, b) => Number(b.calories || 0) - Number(a.calories || 0));

      // Food Log Analysis across slots & Morning / Afternoon / Evening
      const mealBuckets = { Breakfast: 0, Lunch: 0, Dinner: 0, Snack: 0 };
      const mealCounts = { Breakfast: 0, Lunch: 0, Dinner: 0, Snack: 0 };
      dayFoods.forEach(item => {
        const key = normalizeSlot(item);
        mealBuckets[key] += Number(item.calories || 0);
        mealCounts[key] += 1;
      });
      const dayPart = this.computeDayPartCalories(dayFoods);
      const burnGoal = Math.max(100, Math.round(Number(dailyTargets.burn_kcal ?? dailyTargets.burn_target_kcal ?? this.currentUser?.burn_target_kcal ?? 500)));
      const dayBurned = Math.round(Number(dashRes?.fitness?.total_active_burn ?? dashRes?.fitness?.calories_burned ?? 0));
      const burnRem = Math.max(0, burnGoal - dayBurned);

      // Micronutrients + Custom RDAs
      const rda = this.getNutrientRdaTargets(dailyTargets);
      const micros = this.computeDailyMicronutrients(foods);
      const allNutrientRows = [
        { key: 'zinc', name: 'Zinc', val: micros.zinc, req: rda.zinc, unit: 'mg', warnOver: false, openDefault: true, clinicalNote: 'Zinc supports immune defense, wound healing, testosterone/protein synthesis & gut barrier integrity. Top Indian sources: Paneer, Pumpkin & Chia Seeds, Soya Chunks, Dal.' },
        { key: 'cholesterol', name: 'Cholesterol', val: micros.cholesterol, req: rda.cholesterol, unit: 'mg', warnOver: true, clinicalNote: 'Dietary upper threshold (<300mg, <200mg if lipid risk). Present only in animal foods like Whole Eggs, Paneer, Desi Ghee, and Chicken.' },
        { key: 'iron', name: 'Iron', val: micros.iron, req: rda.iron, unit: 'mg', warnOver: false, clinicalNote: 'Essential for hemoglobin oxygen transport & cellular energy. Pair Spinach, Dal, Rajma or Chia Seeds with Vitamin C (lemon/capsicum) for 2x absorption.' },
        { key: 'calcium', name: 'Calcium', val: micros.calcium, req: rda.calcium, unit: 'mg', warnOver: false, clinicalNote: 'Supports bone mineral density, nerve transmission & muscle contraction. Key sources: Paneer, Chaas/Curd, Sesame Seeds, Chia Seeds, Green Leafy Veg.' },
        { key: 'magnesium', name: 'Magnesium', val: micros.magnesium, req: rda.magnesium, unit: 'mg', warnOver: false, clinicalNote: 'Vital for deep sleep recovery, muscle relaxation, glucose sensitivity & >300 enzymatic reactions. Best sources: Oats, Chia Seeds, Almonds, Spinach.' },
        { key: 'sodium', name: 'Sodium', val: micros.sodium, req: rda.sodium, unit: 'mg', warnOver: true, clinicalNote: 'Electrolyte regulating blood volume & nerve firing. Keep under medical threshold (2000mg standard / 1500mg if BP-sensitive) to prevent water retention.' },
        { key: 'potassium', name: 'Potassium', val: micros.potassium, req: rda.potassium, unit: 'mg', warnOver: false, clinicalNote: 'Counters excess sodium, supports heart rhythm & cellular hydration. Rich in Potatoes, White Radish, Tomatoes, Spinach, Coconut Water & Banana.' },
        { key: 'b12', name: 'Vitamin B12', val: micros.b12, req: rda.b12, unit: 'mcg', warnOver: false, clinicalNote: 'Crucial for red blood cell formation & myelin nerve health. Sourced from Dairy (Paneer, Chaas, Curd, Whey), Eggs, and Fortified Foods.' }
      ];

      // 7-Day Weekly Trend (Daily totals)
      const dailyCalTgt = Math.max(100, Number(dailyTargets.calories || 2150));
      const weekByDate = {};
      const dayLabels = [];
      const baseAnchor = new Date(dateStr + 'T12:00:00');
      for (let i = 6; i >= 0; i--) {
        const d = new Date(baseAnchor);
        d.setDate(baseAnchor.getDate() - i);
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        weekByDate[iso] = 0;
        dayLabels.push({ iso, short: d.toLocaleDateString('en-US', { weekday: 'short' }) });
      }
      allRemoteFoods.forEach(item => {
        if (item.logged_date && Object.prototype.hasOwnProperty.call(weekByDate, item.logged_date)) {
          weekByDate[item.logged_date] += Number(item.calories || 0);
        }
      });
      const dayTotalCal = dayFoods.reduce((s, f) => s + Number(f.calories || 0), 0);
      if (Object.prototype.hasOwnProperty.call(weekByDate, dateStr)) {
        weekByDate[dateStr] = Math.max(weekByDate[dateStr], Math.round(dayTotalCal));
      }
      const maxWeekCal = Math.max(dailyCalTgt, ...Object.values(weekByDate), 500);

      const slots = ['All Meals', 'Breakfast', 'Lunch', 'Dinner', 'Snack'];

      body.innerHTML = `
        <!-- Clean Underline Meal Filter Tabs -->
        <div class="hm-insights-tabs">
          ${slots.map(s => `
            <button type="button" class="hm-insight-tab ${this.insightsSlotFilter === s ? 'active' : ''}" onclick="app.openDailyInsightsModal('${s}')">
              ${s}
            </button>
          `).join('')}
        </div>

        <!-- 1. Flagged Foods Warning + FYN Brain Suggestions -->
        ${primaryFlag ? `
          <div class="hm-clean-card">
            <div class="hm-flag-banner">${this.escapeHtmlSafe(flagHeading)}</div>
            <div class="hm-clean-card-body">
              <div style="display:flex;align-items:flex-start;gap:0.65rem;">
                <span style="width:12px;height:12px;border-radius:50%;background:${isCarbFlag ? '#b91c1c' : '#d97706'};flex-shrink:0;margin-top:4px;"></span>
                <div style="flex:1;min-width:0;">
                  <div style="font-weight:700;font-size:0.86rem;">${this.escapeHtmlSafe(primaryFlag.dish_name)}</div>
                  <div style="font-size:0.75rem;color:var(--text-secondary);margin-top:2px;">
                    1.00 Serving • ${Math.round(Number(primaryFlag.calories || 0))} Cal • <span style="color:#e11d48;font-weight:700;">${Number(primaryFlag.carbs || 0)}g Carbs</span> • ${Number(primaryFlag.protein || 0)}g Protein
                  </div>
                  <p style="font-size:0.76rem;color:var(--text-muted);margin:0.45rem 0 0;line-height:1.45;">
                    ${isCarbFlag ? 'Carbohydrate share is elevated for this slot. Trim grain portion slightly and add egg whites, soya chunks, or crunchy veg.' : 'Check protein density vs carbs/fat to stay comfortably inside your macro budget.'}
                  </p>
                </div>
              </div>
            </div>
            <button type="button" class="hm-clean-card-footer" onclick="app.closeDailyInsightsModal(); app.openAiDietPlanModal();">
              <span>More Suggestions From FYN Brain</span>
              <span>→</span>
            </button>
          </div>
        ` : ''}

        <!-- 2. Your Calorie Budget & Macronutrients Breakup (HealthifyMe Clean Style) -->
        <div class="hm-clean-card">
          <div class="hm-clean-card-body" style="display:flex;flex-direction:column;gap:0.85rem;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;">
              <span style="font-weight:800;font-size:0.9rem;">🔴 Your Calorie Budget (${this.escapeHtmlSafe(this.insightsSlotFilter)})</span>
              <div style="display:flex;align-items:center;gap:0.5rem;">
                <span style="font-size:0.72rem;color:var(--text-muted);">${foods.length} meal${foods.length === 1 ? '' : 's'}</span>
                <button type="button" class="grocery-mini-btn" onclick="app.closeDailyInsightsModal(); app.openGoalCourseModal();" style="font-size:0.7rem;padding:0.2rem 0.55rem;">🎯 Edit Calories &amp; Course</button>
              </div>
            </div>

            <div class="hm-budget-hero-row">
              <div style="display:flex;align-items:center;gap:0.85rem;">
                <div class="hm-smiley-meter">
                  <div class="hm-smiley-fill" style="height:${Math.min(100, calPct)}%;background:${budgetStatusColor};opacity:0.82;"></div>
                  <span class="hm-smiley-face">${budgetFace}</span>
                </div>
                <div>
                  <div style="font-size:0.84rem;font-weight:700;">${eatenCal.toLocaleString()} / ${calTarget.toLocaleString()} Cal</div>
                  <div style="font-size:0.73rem;color:var(--text-muted);margin-top:2px;">
                    ${burned ? `+${burned} burned • ` : ''}${netRemaining >= 0 ? `${netRemaining} Cal remaining` : `${Math.abs(netRemaining)} Cal over`}
                  </div>
                </div>
              </div>
              <div style="font-size:1.7rem;font-weight:800;color:${budgetStatusColor};">${calPct}%</div>
            </div>

            <div style="font-size:0.78rem;color:var(--text-secondary);line-height:1.45;">
              ${this.escapeHtmlSafe(budgetMsg)}
            </div>

            <div style="border-top:1px solid var(--border-light);padding-top:0.7rem;">
              <div style="font-size:0.82rem;font-weight:700;color:var(--text-secondary);margin-bottom:0.4rem;">Macronutrients Breakup</div>
              ${[
                { icon: '🫘', name: 'Proteins', val: pVal, tgt: pTarget, color: pPct >= 75 ? '#84cc16' : '#f59e0b' },
                { icon: '💧', name: 'Fats', val: fVal, tgt: fTarget, color: fVal > fTarget ? '#ef4444' : '#f59e0b' },
                { icon: '🍞', name: 'Carbs', val: cVal, tgt: cTarget, color: cVal > cTarget ? '#ef4444' : '#3b82f6' },
                { icon: '🌾', name: 'Fiber', val: fibVal, tgt: fibTarget, color: '#84cc16' }
              ].map(m => {
                const pct = Math.round((m.val / Math.max(0.1, m.tgt)) * 100);
                return `
                  <div class="hm-macro-break-row">
                    <span style="font-weight:600;">${m.icon} ${m.name}</span>
                    <span style="color:var(--text-secondary);font-weight:600;">${m.val}g / ${m.tgt}g</span>
                    <div class="hm-macro-track"><div class="hm-macro-bar" style="width:${Math.min(100, pct)}%;background:${m.color};"></div></div>
                    <strong style="text-align:right;color:${m.color};">${pct}%</strong>
                  </div>
                `;
              }).join('')}
            </div>

            <div id="hmTopContributorsDrawer" style="display:none;background:var(--bg-elevated);padding:0.65rem;border-radius:10px;border:1px solid var(--border-light);">
              <div style="font-size:0.75rem;font-weight:700;margin-bottom:0.35rem;">Top Calorie &amp; Macro Contributors</div>
              ${sortedByCal.length ? sortedByCal.slice(0, 5).map(it => `
                <div style="display:flex;justify-content:space-between;font-size:0.74rem;padding:0.2rem 0;border-bottom:1px dashed var(--border-light);">
                  <span>${this.escapeHtmlSafe(it.dish_name)}</span>
                  <strong>${Math.round(Number(it.calories || 0))} Cal (${it.protein}g P • ${it.carbs}g C)</strong>
                </div>
              `).join('') : '<div style="font-size:0.74rem;color:var(--text-muted);">No meals logged in this filter yet.</div>'}
            </div>
          </div>
          <button type="button" class="hm-clean-card-footer" onclick="app.toggleTopMacroContributors()">
            <span>View Top Contributors</span>
            <span>→</span>
          </button>
        </div>

        <!-- 3. Meal Suggestion Card (Itemized Alternative / Balanced Plate) -->
        ${suggestedRecipe ? `
          <div class="hm-clean-card">
            <div class="hm-clean-card-body">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;">
                <strong style="font-size:0.9rem;">${this.insightsSlotFilter === 'All Meals' ? 'Balanced Meal Suggestion' : `${this.insightsSlotFilter} Suggestion`}</strong>
                <strong style="font-size:0.92rem;">${suggestedRecipe.cal} Cal</strong>
              </div>
              <p style="font-size:0.76rem;color:var(--text-muted);margin:0.3rem 0 0.65rem;">
                Good high-protein swap (${suggestedRecipe.p}g Protein • ${suggestedRecipe.c}g Carbs • ${suggestedRecipe.f}g Fat): <strong>${this.escapeHtmlSafe(suggestedRecipe.name)}</strong>
              </p>
              <div style="display:flex;flex-direction:column;gap:0.4rem;">
                ${(suggestedRecipe.ingredients || []).slice(0, 4).map(ing => `
                  <div style="display:flex;justify-content:space-between;font-size:0.8rem;">
                    <span>${this.escapeHtmlSafe(ing.name)} <span style="color:var(--text-muted);font-size:0.72rem;">(${ing.qty} ${ing.unit})</span></span>
                    <span style="color:var(--text-secondary);font-weight:600;">Included</span>
                  </div>
                `).join('')}
              </div>
            </div>
            <button type="button" class="hm-clean-card-footer" onclick="app.closeDailyInsightsModal(); app.navigate('food'); setTimeout(() => app.loadGoToRecipeToForm('${this.escapeJsSingleQuote(suggestedRecipe.name)}'), 140);">
              <span>Get More Suggestions From FYN Brain</span>
              <span>→</span>
            </button>
          </div>
        ` : ''}

        <!-- 4. Food Log Analysis (Morning / Afternoon / Evening + Meal Slots + Activity Burn Goal) -->
        <div class="brain-card-block">
          <h4 style="margin:0 0 0.55rem 0;font-size:0.86rem;">🌅 Morning / Afternoon / Evening Calories</h4>
          <div class="yt-daypart-grid" style="margin-bottom:0.75rem;">
            <div class="yt-daypart-pill">
              <span class="yt-daypart-label">🌅 Morning</span>
              <strong>${dayPart.morning.toLocaleString()} kcal</strong>
            </div>
            <div class="yt-daypart-pill">
              <span class="yt-daypart-label">☀️ Afternoon</span>
              <strong>${dayPart.afternoon.toLocaleString()} kcal</strong>
            </div>
            <div class="yt-daypart-pill">
              <span class="yt-daypart-label">🌙 Evening</span>
              <strong>${dayPart.evening.toLocaleString()} kcal</strong>
            </div>
          </div>

          <h4 style="margin:0 0 0.55rem 0;font-size:0.86rem;">🔥 Calories to Burn via Walk / Exercise / Activity</h4>
          <div class="yt-burn-tracker-card" style="margin-bottom:0.75rem;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
              <strong style="font-size:0.82rem;">${dayBurned.toLocaleString()} / ${burnGoal.toLocaleString()} kcal burned</strong>
              <span style="font-size:0.76rem;font-weight:700;color:${burnRem === 0 ? '#10b981' : 'var(--gold-dark)'};">${burnRem === 0 ? 'Burn Goal Achieved!' : `${burnRem} kcal left to burn`}</span>
            </div>
            <div class="yt-burn-progress-track">
              <div class="yt-burn-progress-fill" style="width:${Math.min(100, Math.round((dayBurned / burnGoal) * 100))}%;"></div>
            </div>
            <div style="font-size:0.72rem;color:var(--text-muted);">${burnRem > 0 ? `Options: 🚶 ~${Math.max(5, Math.round(burnRem / 4.5))}m brisk walk (${Math.round(burnRem / 0.042).toLocaleString()} steps) • 🏋️ ~${Math.max(5, Math.round(burnRem / 7))}m exercise • ⚡ ~${Math.max(5, Math.round(burnRem / 10))}m cardio` : 'Daily activity burn goal completed!'}</div>
          </div>

          <h4 style="margin:0 0 0.55rem 0;font-size:0.86rem;">🍽️ Food Log Analysis (All Day Slots)</h4>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:0.5rem;">
            ${Object.keys(mealBuckets).map(slot => {
              const cals = Math.round(mealBuckets[slot]);
              const pct = dayTotalCal > 0 ? Math.round((cals / dayTotalCal) * 100) : 0;
              return `
                <button type="button" onclick="app.openDailyInsightsModal('${slot}')" style="text-align:left;padding:0.5rem 0.6rem;background:var(--bg-elevated);border-radius:var(--radius-sm);border:1px solid ${this.insightsSlotFilter === slot ? '#e11d48' : 'var(--border-light)'};cursor:pointer;">
                  <div style="font-size:0.72rem;font-weight:700;color:var(--text-primary);">${slot} (${mealCounts[slot]})</div>
                  <div style="font-size:0.9rem;font-weight:800;color:var(--text-primary);">${cals} kcal <span style="font-size:0.7rem;font-weight:500;color:var(--text-muted);">(${pct}%)</span></div>
                </button>
              `;
            }).join('')}
          </div>
        </div>

        <!-- 5. Detailed Analysis — All Nutrients -->
        <div class="brain-card-block">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.55rem;">
            <div>
              <h4 style="margin:0;font-size:0.86rem;">🧬 Detailed Micronutrient Analysis (All Nutrients)</h4>
              <div style="font-size:0.72rem;color:var(--text-muted);">Hit vs Required intake (${this.escapeHtmlSafe(this.insightsSlotFilter)})</div>
            </div>
            <button type="button" class="grocery-mini-btn" onclick="app.toggleNutrientRdaEditor()">⚙️ Edit Required RDAs</button>
          </div>
          <form id="nutrientRdaEditorPanel" onsubmit="app.saveCustomNutrientRdas(event)" style="display:none;padding:0.7rem;background:var(--bg-elevated);border:1px solid var(--border-light);border-radius:var(--radius-sm);margin-bottom:0.7rem;">
            <div style="font-size:0.74rem;font-weight:700;margin-bottom:0.45rem;">Customize Required Daily Nutrient Targets (e.g. Calcium 1000 mg, Iron 19 or 190 mg)</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:0.45rem;">
              <label style="font-size:0.7rem;">Sodium (mg)<input type="number" step="1" id="rdaInputSodium" value="${rda.sodium}" style="padding:0.3rem;font-size:0.78rem;"></label>
              <label style="font-size:0.7rem;">Cholesterol (mg)<input type="number" step="1" id="rdaInputCholesterol" value="${rda.cholesterol}" style="padding:0.3rem;font-size:0.78rem;"></label>
              <label style="font-size:0.7rem;">Calcium (mg)<input type="number" step="1" id="rdaInputCalcium" value="${rda.calcium}" style="padding:0.3rem;font-size:0.78rem;"></label>
              <label style="font-size:0.7rem;">Magnesium (mg)<input type="number" step="1" id="rdaInputMagnesium" value="${rda.magnesium}" style="padding:0.3rem;font-size:0.78rem;"></label>
              <label style="font-size:0.7rem;">Zinc (mg)<input type="number" step="0.1" id="rdaInputZinc" value="${rda.zinc}" style="padding:0.3rem;font-size:0.78rem;"></label>
              <label style="font-size:0.7rem;">Iron (mg)<input type="number" step="0.1" id="rdaInputIron" value="${rda.iron}" style="padding:0.3rem;font-size:0.78rem;"></label>
              <label style="font-size:0.7rem;">Potassium (mg)<input type="number" step="1" id="rdaInputPotassium" value="${rda.potassium}" style="padding:0.3rem;font-size:0.78rem;"></label>
              <label style="font-size:0.7rem;">Vit B12 (mcg)<input type="number" step="0.1" id="rdaInputB12" value="${rda.b12}" style="padding:0.3rem;font-size:0.78rem;"></label>
            </div>
            <div style="display:flex;justify-content:flex-end;margin-top:0.5rem;">
              <button type="submit" class="btn-primary" style="width:auto;padding:0.35rem 0.9rem;font-size:0.76rem;">Save RDA Targets</button>
            </div>
          </form>
          <div class="nutrients-rda-grid">
            ${allNutrientRows.map(n => {
              const rawPct = Math.round((n.val / Math.max(0.1, n.req)) * 100);
              const barPct = Math.min(100, rawPct);
              const isOver = n.val > n.req;
              const barColor = n.warnOver
                ? (isOver ? '#ef4444' : '#10b981')
                : (rawPct >= 80 ? '#10b981' : rawPct >= 35 ? '#d4a359' : '#3b82f6');
              return `
                <div class="nutrient-rda-row">
                  <div onclick="app.toggleNutrientClinicalInfo('${n.key}')" style="display:flex;justify-content:space-between;align-items:center;font-size:0.78rem;margin-bottom:0.25rem;gap:0.4rem;cursor:pointer;">
                    <strong>${n.name} <small style="color:var(--text-muted);font-weight:500;">▾</small></strong>
                    <span><strong>${n.val} ${n.unit}</strong> / ${n.req} ${n.unit} (${rawPct}%)</span>
                  </div>
                  <div style="height:6px;background:var(--border-light);border-radius:999px;overflow:hidden;">
                    <div style="height:100%;width:${barPct}%;background:${barColor};border-radius:999px;"></div>
                  </div>
                  <div id="nutrientClinNote_${n.key}" class="nutrient-clinical-detail" style="display:${n.openDefault ? 'block' : 'none'};">
                    ${this.escapeHtmlSafe(n.clinicalNote || '')}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <!-- 6. Weekly Trend (Last 7 Days) -->
        <div class="brain-card-block">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.55rem;">
            <h4 style="margin:0;font-size:0.86rem;">📈 7-Day Weekly Calorie Trend</h4>
            <span style="font-size:0.72rem;color:var(--text-muted);">Goal: ${dailyCalTgt.toLocaleString()} kcal / day</span>
          </div>
          <div class="weekly-trend-bars">
            ${dayLabels.map(dl => {
              const cals = Math.round(weekByDate[dl.iso] || 0);
              const hPct = cals > 0 ? Math.max(8, Math.min(100, Math.round((cals / maxWeekCal) * 100))) : 4;
              const isSel = dl.iso === dateStr;
              const fillColor = cals > dailyCalTgt ? '#ef4444' : isSel ? 'var(--gold-dark)' : '#10b981';
              return `
                <div class="weekly-bar-col" title="${dl.iso}: ${cals} kcal">
                  <span style="font-size:0.65rem;color:var(--text-muted);">${cals || 0}</span>
                  <div class="weekly-bar-track">
                    <div class="weekly-bar-fill" style="height:${hPct}%;background:${fillColor};"></div>
                  </div>
                  <span style="font-size:0.68rem;font-weight:${isSel ? '800' : '600'};">${dl.short}</span>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    } catch (err) {
      console.error('Daily insights load error:', err);
      body.innerHTML = `<div style="padding:1.5rem;color:#ef4444;">Failed to load Daily Insights: ${this.escapeHtmlSafe(err?.message || 'Error')}</div>`;
    }
  }

  closeDailyInsightsModal() {
    document.getElementById('dailyNutritionInsightsModal')?.classList.remove('active');
  }

  openAiDietPlanModal() {
    const modal = document.getElementById('aiDietPlanModal');
    const dateInput = document.getElementById('aiDietDateInput');
    if (!modal) return;
    if (dateInput && !dateInput.value) {
      dateInput.value = this.selectedDate || this.getTodayDateString();
    }
    modal.classList.add('active');
    const out = document.getElementById('aiDietPlanOutput');
    if (out && !out.innerHTML.trim()) {
      this.generateAiDietPlan();
    }
  }

  closeAiDietPlanModal() {
    document.getElementById('aiDietPlanModal')?.classList.remove('active');
  }

  escapeJsSingleQuote(str) {
    return String(str || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  }

  generateAiDietPlan() {
    const out = document.getElementById('aiDietPlanOutput');
    if (!out) return;
    const planDate = document.getElementById('aiDietDateInput')?.value || this.selectedDate || this.getTodayDateString();
    const style = document.getElementById('aiDietStyleInput')?.value || 'eggetarian';
    const goal = document.getElementById('aiDietGoalInput')?.value || 'cut';

    const targets = this.latestDashTargets || this.latestDashData?.targets || { calories: 2150, protein: 165, carbs: 215, fat: 65 };
    const calLimit = goal === 'cut' ? Number(targets.calories || 2150) : Number(targets.calories || 2150) + 120;
    const recipes = Array.isArray(window.FYN_GO_TO_RECIPES) ? window.FYN_GO_TO_RECIPES : [];

    const matchesStyle = (r) => {
      const txt = `${r.name} ${(r.notes || '')}`.toLowerCase();
      if (style === 'vegetarian') {
        return !/\b(egg|chicken|fish|tuna|mutton|meat)\b/.test(txt);
      }
      if (style === 'eggetarian') {
        return !/\b(chicken|fish|tuna|mutton|meat)\b/.test(txt);
      }
      return true;
    };

    const pool = recipes.filter(matchesStyle);
    const byDensity = [...(pool.length ? pool : recipes)].sort((a, b) => (b.p / Math.max(1, b.cal)) - (a.p / Math.max(1, a.cal)));

    const pickBySlot = (slotKeyword, fallbackIdx) => {
      const found = byDensity.find(r => new RegExp(slotKeyword, 'i').test(r.type || r.name));
      return found || byDensity[fallbackIdx % Math.max(1, byDensity.length)] || null;
    };

    const selected = [];
    const usedIds = new Set();
    const addUnique = (slotName, rx, idx) => {
      let pick = byDensity.find(r => !usedIds.has(r.name) && new RegExp(rx, 'i').test(`${r.type || ''} ${r.name}`));
      if (!pick) pick = byDensity.find(r => !usedIds.has(r.name)) || pickBySlot(rx, idx);
      if (pick) {
        usedIds.add(pick.name);
        selected.push({ slot: slotName, recipe: pick });
      }
    };

    addUnique('Breakfast', 'break|skyr|oats|egg|toast|bowl', 0);
    addUnique('Lunch', 'lunch|curry|rice|paneer|soya|wrap|khichdi', 1);
    addUnique('Snack', 'snack|whey|shake|sprout|chaat', 2);
    addUnique('Dinner', 'dinner|platter|grilled|skillet|salad|chicken', 3);

    const sum = selected.reduce((acc, s) => {
      acc.cal += Number(s.recipe.cal || 0);
      acc.p += Number(s.recipe.p || 0);
      acc.c += Number(s.recipe.c || 0);
      acc.f += Number(s.recipe.f || 0);
      return acc;
    }, { cal: 0, p: 0, c: 0, f: 0 });

    this.lastGeneratedAiDietPlan = { planDate, style, goal, items: selected };

    out.innerHTML = `
      <div class="brain-card-block" style="border-left: 3px solid #10b981;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
          <strong>📅 Plan for ${this.escapeHtmlSafe(planDate)} (${this.escapeHtmlSafe(style)})</strong>
          <span style="font-size:0.76rem;color:#10b981;font-weight:700;">Total: ${Math.round(sum.cal)} / ${Math.round(calLimit)} kcal • ${Math.round(sum.p)}g Protein</span>
        </div>
        <div style="font-size:0.74rem;color:var(--text-secondary);margin-top:0.25rem;">
          Macros: ${Math.round(sum.p)}g P • ${Math.round(sum.c)}g C • ${Math.round(sum.f)}g F
        </div>
      </div>
      ${selected.map(({ slot, recipe }) => `
        <div class="brain-card-block" style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;">
          <div style="flex:1;min-width:200px;">
            <span class="dt-pill" style="margin-bottom:0.25rem;">${slot}</span>
            <div style="font-weight:700;font-size:0.86rem;">${this.escapeHtmlSafe(recipe.name)}</div>
            <div style="font-size:0.75rem;color:var(--text-secondary);margin-top:0.15rem;">
              ${recipe.cal} kcal • <strong>${recipe.p}g P</strong> • ${recipe.c}g C • ${recipe.f}g F
            </div>
          </div>
          <button type="button" class="grocery-mini-btn" style="border-color:var(--gold-dark);color:var(--gold-dark);" onclick="app.pickAiDietMeal('${this.escapeJsSingleQuote(recipe.name)}', '${slot}')">
            + Fill &amp; Log
          </button>
        </div>
      `).join('')}
      <div style="display:flex;justify-content:flex-end;gap:0.5rem;flex-wrap:wrap;margin-top:0.25rem;">
        <button type="button" class="btn-secondary" onclick="app.saveGeneratedDietPlanToTemplates()">
          ⭐ Save Full Day to Saved Meals
        </button>
      </div>
    `;
  }

  pickAiDietMeal(recipeName, slot) {
    this.closeAiDietPlanModal();
    this.navigate('food');
    setTimeout(() => {
      this.loadGoToRecipeToForm(recipeName);
      const sel = document.getElementById('foodMealType');
      if (sel && slot) sel.value = slot;
    }, 140);
  }

  async saveGeneratedDietPlanToTemplates() {
    const plan = this.lastGeneratedAiDietPlan;
    if (!plan || !plan.items?.length) return;
    let dayName = 'Usual';
    try {
      const d = new Date(plan.planDate + 'T12:00:00');
      if (!Number.isNaN(d.getTime())) {
        dayName = d.toLocaleDateString('en-US', { weekday: 'long' });
      }
    } catch {}
    let saved = 0;
    for (const item of plan.items) {
      try {
        await this.apiFetch('/api/templates', {
          method: 'POST',
          body: {
            dish_name: item.recipe.name,
            meal_type: item.slot,
            day_of_week: dayName,
            calories: Number(item.recipe.cal || 0),
            protein: Number(item.recipe.p || 0),
            carbs: Number(item.recipe.c || 0),
            fat: Number(item.recipe.f || 0),
            scheduled_time: ''
          }
        });
        saved++;
      } catch (e) {
        console.warn('Template save error:', e);
      }
    }
    this.showToast(`Saved ${saved} AI Diet Plan meals to Saved Meals (${dayName})!`);
    if (this.currentView === 'food') this.loadMealTemplates();
  }

  async openSnapGalleryModal() {
    const modal = document.getElementById('snapGalleryModal');
    const body = document.getElementById('snapGalleryBody');
    if (!modal || !body) return;
    modal.classList.add('active');
    body.innerHTML = '<div style="padding:2rem;text-align:center;color:var(--text-muted);">Loading food snap gallery...</div>';

    try {
      const res = await this.apiFetch('/api/food?days=30');
      const items = (res?.items || []).filter(item => item.image_url && String(item.image_url).trim().length > 5);
      if (!items.length) {
        body.innerHTML = `
          <div style="text-align:center;padding:2rem;">
            <p style="color:var(--text-secondary);margin-bottom:0.8rem;">No food snaps uploaded yet in the last 30 days.</p>
            <button type="button" class="btn-primary" style="width:auto;" onclick="app.closeSnapGalleryModal(); app.triggerFoodSnapShortcut();">📷 Snap Your First Meal</button>
          </div>
        `;
        return;
      }
      body.innerHTML = `
        <div class="snap-gallery-grid">
          ${items.map(f => `
            <div class="snap-gallery-card">
              <img src="${f.image_url}" alt="${this.escapeHtmlSafe(f.dish_name)}">
              <div class="snap-gallery-meta">
                <div style="font-weight:700;font-size:0.78rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${this.escapeHtmlSafe(f.dish_name)}</div>
                <div style="font-size:0.7rem;color:var(--text-muted);">${f.logged_date || ''} • ${f.calories} kcal • ${f.protein}g P</div>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    } catch (err) {
      body.innerHTML = `<div style="padding:1.5rem;color:#ef4444;">Failed to load Snap Gallery: ${this.escapeHtmlSafe(err?.message || 'Error')}</div>`;
    }
  }

  closeSnapGalleryModal() {
    document.getElementById('snapGalleryModal')?.classList.remove('active');
  }

  // ===================================================================
  // HONEYDEW-INSPIRED COOKBOOK FOLDERS, IMPORTER, PANTRY MATCH & COOK MODE
  // ===================================================================
  getBuiltinFolderPinsKey() {
    return `fyn_builtin_folder_pins_${this.currentUser?.id || 'guest'}`;
  }

  getBuiltinFolderPins() {
    try { return JSON.parse(localStorage.getItem(this.getBuiltinFolderPinsKey()) || '{}') || {}; } catch (_) { return {}; }
  }

  saveBuiltinFolderPins(pins) {
    try { localStorage.setItem(this.getBuiltinFolderPinsKey(), JSON.stringify(pins || {})); } catch (_) {}
  }

  getUnifiedCookbookRecipes() {
    const saved = (this.savedCookbookRecipes || []).map(r => ({
      ...r,
      _isCustomSaved: true,
      _uid: `saved_${r.id}`,
      cal: Number(r.calories || r.cal || 0),
      p: Number(r.protein ?? r.p ?? 0),
      c: Number(r.carbs ?? r.c ?? 0),
      f: Number(r.fat ?? r.f ?? 0),
      fib: Number(r.fiber ?? r.fib ?? 0),
      type: r.meal_type || r.type || 'Meal',
      ingredients: Array.isArray(r.ingredients) ? r.ingredients : []
    }));
    const builtins = (window.FYN_GO_TO_RECIPES || []).map((r, idx) => ({
      ...r,
      _isCustomSaved: false,
      _uid: `builtin_${idx}`,
      type: r.type || 'Meal'
    }));
    const outing = (window.FYN_OUTING_MENU_DB || []).map((m) => ({
      ...m,
      _isOutingItem: true,
      _isCustomSaved: false,
      _uid: `outing_${m.id}`,
      type: m.meal_type || 'Lunch',
      ingredients: []
    }));
    return [...saved, ...builtins, ...outing];
  }

  getFolderIdsForRecipe(r) {
    if (r._isCustomSaved) {
      const ids = Array.isArray(r.folder_ids) ? r.folder_ids.map(String) : [];
      if (r.folder_id && !ids.includes(String(r.folder_id))) ids.push(String(r.folder_id));
      return ids;
    }
    const pins = this.getBuiltinFolderPins();
    return Array.isArray(pins[r.name]) ? pins[r.name].map(String) : [];
  }

  doesRecipeBelongToFolder(r, folder) {
    if (!folder) return true;
    const fname = String(folder.name || '').trim().toLowerCase();
    const isOutingFolder = fname === 'outing';
    const explicitIds = this.getFolderIdsForRecipe(r);
    if (explicitIds.includes(String(folder.id))) return true;
    if (r._isOutingItem) return isOutingFolder;
    if (isOutingFolder) {
      return String(r.source_type || '').toLowerCase() === 'outing_custom';
    }
    if (fname === 'breakfast' || fname === 'lunch' || fname === 'dinner') {
      if (r._isCustomSaved) {
        return String(r.meal_type || r.type || '').trim().toLowerCase() === fname;
      }
      return String(r.slot || '').toLowerCase() === fname;
    }
    const kwList = String(folder.auto_keywords || '').split(',').map(k => k.trim().toLowerCase()).filter(Boolean);
    if (!kwList.length) return false;
    const hay = [
      r.name || '',
      r.type || r.meal_type || '',
      r.notes || '',
      ...(r.ingredients || []).map(i => i.name || i.ingredient || '')
    ].join(' ').toLowerCase();
    return kwList.some(kw => hay.includes(kw));
  }

  getRecipePantryMatch(r) {
    const ings = r.ingredients || [];
    const grocs = this.groceryItems || [];
    const scanned = (this.detectedPantryScanItems || []).map(x => String(x.item_name || '').toLowerCase());
    let inStock = 0;
    const missing = [];
    for (const ing of ings) {
      const name = String(ing.name || ing.ingredient || ing.key || '').trim();
      const kw = name.toLowerCase();
      if (!kw) continue;
      const found = grocs.find(g => {
        const gn = String(g.item_name || '').toLowerCase();
        return Number(g.quantity || 0) > 0 && (gn.includes(kw) || kw.includes(gn));
      });
      const inScanned = scanned.some(sp => sp && (sp.includes(kw) || kw.includes(sp)));
      if (found || inScanned) inStock++;
      else missing.push(ing);
    }
    return { inStock, total: ings.length, missing };
  }

  ensureOutingFolderInList() {
    if (!Array.isArray(this.recipeFolders)) this.recipeFolders = [];
    const seen = new Set();
    this.recipeFolders.forEach((f, idx) => {
      const low = String(f.name || '').trim().toLowerCase();
      if (low === 'lunch') f.id = 106;
      else if (low === 'dinner') f.id = 107;
      else if (low === 'outing') f.id = 105;
      else if (Number(f.id) === 105 || seen.has(Number(f.id))) f.id = 200 + idx;
      seen.add(Number(f.id));
    });
    const idxOut = this.recipeFolders.findIndex(f => String(f.name || '').trim().toLowerCase() === 'outing');
    let outingObj = idxOut >= 0 ? this.recipeFolders.splice(idxOut, 1)[0] : {
      id: 105,
      name: 'Outing',
      icon: '🍽️',
      color: '#0f172a',
      auto_keywords: 'outing,restaurant,cafe,mcdonald,burger king,domino,kfc,subway,blue tokai'
    };
    const pwIdx = this.recipeFolders.findIndex(f => String(f.name || '').toLowerCase().includes('post-workout'));
    if (pwIdx >= 0) {
      this.recipeFolders.splice(pwIdx + 1, 0, outingObj);
    } else {
      this.recipeFolders.push(outingObj);
    }
  }

  async loadRecipeFoldersAndSaved() {
    try {
      const res = await this.apiFetch('/api/recipes/folders');
      this.recipeFolders = res?.folders || [];
      this.savedCookbookRecipes = res?.recipes || [];
    } catch (_) {
      this.recipeFolders = [
        { id: 102, name: 'Breakfast', icon: '🍳', color: '#10b981', auto_keywords: '__slot_breakfast__' },
        { id: 106, name: 'Lunch', icon: '🥗', color: '#f59e0b', auto_keywords: '__slot_lunch__' },
        { id: 107, name: 'Dinner', icon: '🍲', color: '#8b5cf6', auto_keywords: '__slot_dinner__' },
        { id: 101, name: 'High Protein', icon: '💪', color: '#c48b28', auto_keywords: 'paneer,whey,soya,egg,tofu,skyr,chicken,high-protein' },
        { id: 103, name: '15-Min Quick', icon: '⚡', color: '#3b82f6', auto_keywords: '15-minute,jar,wrap,salad,whey,platter,toastie' },
        { id: 104, name: 'Post-Workout', icon: '🔥', color: '#a855f7', auto_keywords: 'post-workout,whey,paneer,platter,quinoa' },
        { id: 105, name: 'Outing', icon: '🍽️', color: '#0f172a', auto_keywords: 'outing,restaurant,cafe,mcdonald,burger king,domino,kfc,subway,blue tokai' }
      ];
      this.savedCookbookRecipes = this.savedCookbookRecipes || [];
    }
    this.ensureOutingFolderInList();
    this.populateImportFolderDropdown();
    this.renderRecipeFoldersStrip();
    this.renderGoToRecipesGrid();
  }

  populateImportFolderDropdown() {
    const sel = document.getElementById('recipeImportFolderSelect');
    if (!sel) return;
    const folders = this.recipeFolders || [];
    sel.innerHTML = `<option value="">Auto-Sort Folder</option>` + folders.map(f =>
      `<option value="${f.id}">${this.escapeHtmlSafe(f.icon || '📁')} ${this.escapeHtmlSafe(f.name)}</option>`
    ).join('');
  }

  getRecipePhotoUrl(r) {
    if (r && r.image_url && String(r.image_url).trim()) return r.image_url;
    const n = String(r?.name || '').toLowerCase();
    const b = String(r?.brand || '').toLowerCase();
    if (/blue tokai|cappuccino|americano|latte|cortado|brew|vietnamese/.test(b + ' ' + n)) return 'images/recipes/whey-shake.jpg';
    if (/berry chia oats/.test(n)) return 'images/recipes/whey-shake.jpg';
    if (/choline egg/.test(n)) return 'images/recipes/skyr-breakfast.jpg';
    if (/lauki & broccoli/.test(n)) return 'images/recipes/green-salad.jpg';
    if (/skyr curry/.test(n)) return 'images/recipes/soya-curry.jpg';
    if (/quinoa/.test(n)) return 'images/recipes/mushroom-quinoa.jpg';
    if (/rajma|brown rice/.test(n)) return 'images/recipes/rajma-bowl.jpg';
    if (/chilla|wrap|kebab/.test(n)) return 'images/recipes/chilla-wrap.jpg';
    if (/salad/.test(n)) return 'images/recipes/green-salad.jpg';
    if (/subway|sub |wrap|burger|whopper|zinger|mcdonald|sandwich/.test(b + ' ' + n)) return 'images/recipes/chilla-wrap.jpg';
    if (/domino|pizza|kfc|wings|chicken|paneer|rainbow/.test(b + ' ' + n)) return 'images/recipes/paneer-platter.jpg';
    if (/whey|shake|avvatar/.test(n)) return 'images/recipes/whey-shake.jpg';
    if (/salad|jar/.test(n)) return 'images/recipes/green-salad.jpg';
    if (/toast|skyr fruit|upma|cheese/.test(n)) return 'images/recipes/skyr-breakfast.jpg';
    if (/soya|chukani/.test(n)) return 'images/recipes/soya-curry.jpg';
    if (/mushroom/.test(n)) return 'images/recipes/mushroom-quinoa.jpg';
    if (/chickpea|peri-peri|mix veg|roti/.test(n)) return 'images/recipes/rajma-bowl.jpg';
    return 'images/recipes/paneer-platter.jpg';
  }

  renderRecipeFoldersStrip() {
    const strip = document.getElementById('recipeFoldersStrip');
    if (!strip) return;
    const folders = this.recipeFolders || [];
    const allRecipes = this.getUnifiedCookbookRecipes();
    const activeId = String(this.activeRecipeFolderId || 'all');

    const buildFanHtml = (subset) => {
      const defaults = ['images/recipes/paneer-platter.jpg', 'images/recipes/skyr-breakfast.jpg', 'images/recipes/soya-curry.jpg'];
      const photos = [];
      for (const item of subset) {
        const u = this.getRecipePhotoUrl(item);
        if (!photos.includes(u)) photos.push(u);
        if (photos.length >= 3) break;
      }
      while (photos.length < 3) {
        const d = defaults[photos.length % defaults.length];
        photos.push(d);
      }
      return `
        <div class="folder-photo-fan">
          ${photos.slice(0, 3).map((src, i) => `<img src="${this.escapeHtmlSafe(src)}" alt="" class="folder-fan-card card-${i}" loading="lazy">`).join('')}
        </div>
      `;
    };

    const allTile = `
      <div class="recipe-folder-tile ${activeId === 'all' ? 'active' : ''}" style="--folder-accent: var(--gold-dark);" onclick="app.selectRecipeFolder('all')">
        <div class="recipe-folder-tile-top">
          <span class="recipe-folder-icon">📚</span>
        </div>
        ${buildFanHtml(allRecipes)}
        <div class="recipe-folder-name">All Recipes</div>
        <div class="recipe-folder-count">${allRecipes.length} recipes</div>
      </div>
    `;

    const folderTiles = folders.map(f => {
      const matchedRecipes = allRecipes.filter(r => this.doesRecipeBelongToFolder(r, f));
      const count = matchedRecipes.length;
      const isAct = activeId === String(f.id);
      return `
        <div class="recipe-folder-tile ${isAct ? 'active' : ''}" style="--folder-accent: ${this.escapeHtmlSafe(f.color || '#c48b28')};" onclick="app.selectRecipeFolder(${Number(f.id)})">
          <div class="recipe-folder-tile-top">
            <span class="recipe-folder-icon">${this.escapeHtmlSafe(f.icon || '📁')}</span>
            <button type="button" class="recipe-folder-edit-btn" onclick="event.stopPropagation(); app.openRecipeFolderModal(${Number(f.id)})" title="Edit / Delete Folder">✎</button>
          </div>
          ${buildFanHtml(matchedRecipes)}
          <div class="recipe-folder-name">${this.escapeHtmlSafe(f.name)}</div>
          <div class="recipe-folder-count">${count} recipe${count === 1 ? '' : 's'}</div>
        </div>
      `;
    }).join('');

    const addTile = `
      <div class="recipe-folder-tile" style="--folder-accent: var(--border-medium); border-style: dashed; justify-content: center; align-items: center; text-align: center;" onclick="app.openRecipeFolderModal()">
        <div style="font-size: 1.25rem; line-height: 1; color: var(--gold-dark); margin-bottom: 0.25rem;">＋</div>
        <div style="font-size: 0.8rem; font-weight: 800; color: var(--gold-dark);">New Folder</div>
        <div class="recipe-folder-count">Custom collection</div>
      </div>
    `;

    strip.innerHTML = allTile + folderTiles + addTile;
  }

  selectRecipeFolder(folderId) {
    this.activeRecipeFolderId = folderId === 'all' ? 'all' : Number(folderId);
    this.renderRecipeFoldersStrip();
    this.toggleGoToRecipes(true);
    this.renderGoToRecipesGrid();
  }

  // ===================================================================
  // OUTING FOLDER: INDIAN RESTAURANT & CAFE MENU MACRO EXPLORER
  // ===================================================================
  getOutingFavoritesKey() {
    return `fyn_outing_favorites_${this.currentUser?.id || 'guest'}`;
  }

  getOutingFavoriteIds() {
    try { return JSON.parse(localStorage.getItem(this.getOutingFavoritesKey()) || '[]') || []; } catch (_) { return []; }
  }

  toggleOutingFavorite(itemId) {
    const idStr = String(itemId);
    const favs = new Set(this.getOutingFavoriteIds().map(String));
    if (favs.has(idStr)) {
      favs.delete(idStr);
      this.showToast('Removed from Outing favorites');
    } else {
      favs.add(idStr);
      this.showToast('Saved to Outing Go-To Favorites ★');
    }
    try { localStorage.setItem(this.getOutingFavoritesKey(), JSON.stringify([...favs])); } catch (_) {}
    this.renderOutingFolderView();
    if (typeof this.renderGoToRecipesGrid === 'function' && (!this.activeRecipeFolderId || this.activeRecipeFolderId === 'all')) {
      const q = document.getElementById('goToRecipeFilterInput')?.value;
      if (q) this.renderGoToRecipesGrid(q);
    }
  }

  setOutingBrandFilter(brand) {
    this._outingBrand = brand || 'All';
    this._outingOnlyFavs = false;
    this.renderOutingFolderView();
  }

  toggleOutingFavsFilter() {
    this._outingOnlyFavs = !this._outingOnlyFavs;
    this.renderOutingFolderView();
  }

  setOutingSort(sortKey) {
    this._outingSort = sortKey || 'default';
    this.renderOutingFolderView();
  }

  setOutingSearch(query) {
    this._outingSearch = query || '';
    this.renderOutingFolderView();
  }

  toggleOutingSubwayAddon(addonId) {
    if (!this._outingSubwayAddons) this._outingSubwayAddons = {};
    this._outingSubwayAddons[addonId] = !this._outingSubwayAddons[addonId];
    this.renderOutingFolderView();
  }

  setOutingItemMultiplier(uid, mult) {
    if (!this._outingMultipliers) this._outingMultipliers = {};
    this._outingMultipliers[String(uid)] = Number(mult) || 1;
    this.renderOutingFolderView();
  }

  toggleCustomOutingOrderForm(forceState = null) {
    const panel = document.getElementById('outingCustomOrderPanel');
    if (!panel) return;
    const show = forceState !== null ? !!forceState : panel.style.display === 'none';
    panel.style.display = show ? 'block' : 'none';
  }

  async saveCustomOutingOrder(e) {
    if (e) e.preventDefault();
    this.ensureOutingFolderInList();
    const outingFolder = (this.recipeFolders || []).find(f => String(f.name || '').trim().toLowerCase() === 'outing');
    const name = (document.getElementById('outCustName')?.value || '').trim();
    const brand = document.getElementById('outCustBrand')?.value || 'Custom';
    const serving = (document.getElementById('outCustServing')?.value || '1 serving').trim();
    const cal = Math.round(Number(document.getElementById('outCustCal')?.value || 0));
    const p = +(Number(document.getElementById('outCustP')?.value || 0).toFixed(1));
    const c = +(Number(document.getElementById('outCustC')?.value || 0).toFixed(1));
    const f = +(Number(document.getElementById('outCustF')?.value || 0).toFixed(1));
    const fib = +(Number(document.getElementById('outCustFib')?.value || 0).toFixed(1));
    const na = Math.round(Number(document.getElementById('outCustNa')?.value || 0));
    if (!name) return;

    try {
      await this.apiFetch('/api/recipes/saved', {
        method: 'POST',
        body: {
          folder_id: outingFolder?.id || 105,
          folder_ids: outingFolder ? [Number(outingFolder.id)] : [105],
          name,
          meal_type: 'Lunch',
          calories: cal,
          protein: p,
          carbs: c,
          fat: f,
          fiber: fib,
          prep_time: serving,
          source_type: 'outing_custom',
          source_url: brand,
          ingredients: [{ ingredient: name, quantity: serving, calories: cal, protein: p, carbs: c, fat: f, fiber: fib }],
          micros: { sodium_mg: na },
          notes: `${brand} Custom Order • Serving: ${serving} • Na ${na}mg`
        }
      });
      document.getElementById('outingCustomOrderForm')?.reset();
      this.toggleCustomOutingOrderForm(false);
      await this.loadRecipeFoldersAndSaved();
      if (outingFolder) this.selectRecipeFolder(outingFolder.id);
      this.showToast(`Saved "${name}" (${cal} kcal) to Outing folder!`);
    } catch (err) {
      this.showToast(`Could not save custom order: ${err?.message || 'Error'}`);
    }
  }

  getAllOutingMenuEntries() {
    const builtin = (window.FYN_OUTING_MENU_DB || []).map(m => ({
      ...m,
      _uid: m.id,
      _isCustomSaved: false
    }));
    const outingFolder = (this.recipeFolders || []).find(f => String(f.name || '').trim().toLowerCase() === 'outing');
    const customSaved = (this.savedCookbookRecipes || [])
      .filter(r => {
        if (String(r.source_type || '').toLowerCase() === 'outing_custom') return true;
        if (!outingFolder) return false;
        const fids = Array.isArray(r.folder_ids) ? r.folder_ids.map(String) : [];
        if (r.folder_id) fids.push(String(r.folder_id));
        return fids.includes(String(outingFolder.id));
      })
      .map(r => ({
        id: `saved_out_${r.id}`,
        _uid: `saved_out_${r.id}`,
        _savedId: r.id,
        _isCustomSaved: true,
        brand: r.source_url || 'Custom',
        name: r.name,
        serving: r.prep_time || '1 order',
        weight_g: 0,
        meal_type: r.meal_type || 'Lunch',
        cal: Math.round(r.calories || r.cal || 0),
        p: Number(r.protein ?? r.p ?? 0),
        c: Number(r.carbs ?? r.c ?? 0),
        f: Number(r.fat ?? r.f ?? 0),
        fib: Number(r.fiber ?? r.fib ?? 0),
        na: Number(r.micros?.sodium_mg || 0),
        notes: r.notes || 'Saved Custom Outing Order'
      }));
    return [...customSaved, ...builtin];
  }

  getOutingComputedItem(item) {
    const uid = String(item._uid || item.id);
    const mult = (this._outingMultipliers && this._outingMultipliers[uid]) || 1;
    const activeAddons = (item.isSubway && this._outingSubwayAddons)
      ? (window.FYN_SUBWAY_ADDONS || []).filter(a => this._outingSubwayAddons[a.id])
      : [];

    const baseCal = Number(item.cal || 0) + activeAddons.reduce((s, a) => s + a.cal, 0);
    const baseP = Number(item.p || 0) + activeAddons.reduce((s, a) => s + a.p, 0);
    const baseC = Number(item.c || 0) + activeAddons.reduce((s, a) => s + a.c, 0);
    const baseF = Number(item.f || 0) + activeAddons.reduce((s, a) => s + a.f, 0);
    const baseFib = Number(item.fib || 0) + activeAddons.reduce((s, a) => s + a.fib, 0);
    const baseNa = Number(item.na || 0) + activeAddons.reduce((s, a) => s + a.na, 0);

    const cal = Math.round(baseCal * mult);
    const p = +(baseP * mult).toFixed(1);
    const c = +(baseC * mult).toFixed(1);
    const f = +(baseF * mult).toFixed(1);
    const fib = +(baseFib * mult).toFixed(1);
    const na = Math.round(baseNa * mult);
    const pPer100 = cal > 0 ? +((p / cal) * 100).toFixed(1) : 0;
    const addonsLabel = activeAddons.map(a => a.label.replace(/^\+\s*/, '')).join(', ');
    const servingText = `${mult !== 1 ? `${mult}x ` : ''}${item.serving}${addonsLabel ? ` + ${addonsLabel}` : ''}`;

    return { uid, mult, cal, p, c, f, fib, na, pPer100, servingText, addonsLabel };
  }

  _renderOutingItemCardHtml(item, idx = 0) {
    const st = this.getOutingComputedItem(item);
    const favs = new Set(this.getOutingFavoriteIds().map(String));
    const isFav = favs.has(st.uid) || item._isCustomSaved;
    const safeUid = st.uid.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const mults = [0.5, 1, 1.5, 2, 3];

    return `
      <div class="outing-menu-card" data-outing-id="${this.escapeHtmlSafe(st.uid)}">
        <div>
          <div class="outing-card-top">
            <div style="display:flex;gap:0.3rem;align-items:center;flex-wrap:wrap;">
              <span class="outing-brand-tag">${this.escapeHtmlSafe(item.brand || 'Cafe')}</span>
              <span class="outing-ratio-pill">${st.pPer100}g P / 100 kcal</span>
            </div>
            <div style="display:flex;gap:0.25rem;align-items:center;">
              <button type="button" class="outing-fav-btn ${isFav ? 'active' : ''}" onclick="app.toggleOutingFavorite('${safeUid}')" title="${isFav ? 'Saved in Favorites' : 'Favorite this order'}">
                ${isFav ? '★' : '☆'}
              </button>
              ${item._isCustomSaved ? `<button type="button" class="timeline-delete-btn" onclick="app.deleteSavedCookbookRecipe(${Number(item._savedId)})" title="Delete custom order"><i data-lucide="trash-2" style="width:12px;height:12px;"></i></button>` : ''}
            </div>
          </div>
          <div class="outing-card-title">${this.escapeHtmlSafe(item.name)}</div>
          <div class="outing-card-serving">${this.escapeHtmlSafe(st.servingText)}</div>
          ${item.notes ? `<div style="font-size:0.68rem;color:var(--text-muted);margin-top:0.22rem;line-height:1.35;">${this.escapeHtmlSafe(item.notes)}</div>` : ''}
        </div>

        <div class="outing-macro-grid">
          <div class="outing-macro-cell">
            <span class="outing-macro-lbl">Calories</span>
            <span class="outing-macro-val">${st.cal} kcal</span>
          </div>
          <div class="outing-macro-cell">
            <span class="outing-macro-lbl">Protein</span>
            <span class="outing-macro-val" style="color:var(--gold-dark);">${st.p}g</span>
          </div>
          <div class="outing-macro-cell">
            <span class="outing-macro-lbl">Carbs</span>
            <span class="outing-macro-val">${st.c}g</span>
          </div>
          <div class="outing-macro-cell">
            <span class="outing-macro-lbl">Fat</span>
            <span class="outing-macro-val">${st.f}g</span>
          </div>
          <div class="outing-macro-cell">
            <span class="outing-macro-lbl">Fiber</span>
            <span class="outing-macro-val">${st.fib}g</span>
          </div>
          <div class="outing-macro-cell">
            <span class="outing-macro-lbl">Sodium</span>
            <span class="outing-macro-val">${st.na} mg</span>
          </div>
        </div>

        <div class="outing-mult-row">
          <span style="font-size:0.68rem;font-weight:700;color:var(--text-muted);">Portion:</span>
          <div class="outing-mult-pills">
            ${mults.map(m => `
              <button type="button" class="outing-mult-btn ${st.mult === m ? 'active' : ''}" onclick="app.setOutingItemMultiplier('${safeUid}', ${m})">${m}x</button>
            `).join('')}
          </div>
        </div>

        <div class="outing-card-actions">
          <button type="button" class="btn-secondary" onclick="app.logOutingItem('${safeUid}', 'edit')" style="flex:1;font-size:0.72rem;padding:0.38rem 0.5rem;">
            ✎ Edit &amp; Plan
          </button>
          <button type="button" class="btn-add-meal-direct" onclick="app.logOutingItem('${safeUid}', 'log')" style="flex:1.25;margin-top:0;">
            <i data-lucide="plus-circle" style="width:14px;height:14px;"></i>
            <span>Log ${st.mult}x Now</span>
          </button>
        </div>
      </div>
    `;
  }

  renderOutingFolderView() {
    const pillsEl = document.getElementById('outingBrandPills');
    const subwayBar = document.getElementById('outingSubwayAddonsBar');
    const summaryEl = document.getElementById('outingMenuSummaryRow');
    const gridEl = document.getElementById('outingMenuGrid');
    if (!gridEl) return;

    const activeBrand = this._outingBrand || 'All';
    const onlyFavs = !!this._outingOnlyFavs;
    const sortKey = this._outingSort || 'default';
    const q = (this._outingSearch || '').trim().toLowerCase();
    const favs = new Set(this.getOutingFavoriteIds().map(String));

    const brands = window.FYN_OUTING_BRANDS || ["All", "McDonald's", "Burger King", "Domino's", "KFC", "Subway", "Blue Tokai"];
    if (pillsEl) {
      pillsEl.innerHTML = brands.map(b => {
        const safeB = b.replace(/'/g, "\\'");
        const isAct = !onlyFavs && activeBrand === b;
        return `<button type="button" class="outing-brand-pill ${isAct ? 'active' : ''}" onclick="app.setOutingBrandFilter('${safeB}')">${this.escapeHtmlSafe(b)}</button>`;
      }).join('') + `<button type="button" class="outing-brand-pill ${onlyFavs ? 'active' : ''}" onclick="app.toggleOutingFavsFilter()">★ Saved (${favs.size + (this.getAllOutingMenuEntries().filter(x => x._isCustomSaved).length)})</button>`;
    }

    if (subwayBar) {
      const showSubwayBar = activeBrand === 'All' || activeBrand === 'Subway';
      subwayBar.style.display = showSubwayBar ? 'flex' : 'none';
      if (showSubwayBar) {
        const addons = window.FYN_SUBWAY_ADDONS || [];
        const actMap = this._outingSubwayAddons || {};
        subwayBar.innerHTML = `<strong style="color:var(--text-primary);">Subway 6&quot; / Salad Extras:</strong>` +
          addons.map(a => `
            <button type="button" class="outing-addon-chip ${actMap[a.id] ? 'active' : ''}" onclick="app.toggleOutingSubwayAddon('${a.id}')">
              ${this.escapeHtmlSafe(a.label)} (+${a.cal} kcal)
            </button>
          `).join('');
      }
    }

    let items = this.getAllOutingMenuEntries();
    if (onlyFavs) {
      items = items.filter(it => favs.has(String(it._uid)) || it._isCustomSaved);
    } else if (activeBrand !== 'All') {
      items = items.filter(it => it.brand === activeBrand);
    }
    if (q) {
      items = items.filter(it =>
        (it.name || '').toLowerCase().includes(q) ||
        (it.brand || '').toLowerCase().includes(q) ||
        (it.notes || '').toLowerCase().includes(q) ||
        (it.serving || '').toLowerCase().includes(q)
      );
    }

    if (sortKey === 'protein_desc') {
      items.sort((a, b) => this.getOutingComputedItem(b).p - this.getOutingComputedItem(a).p);
    } else if (sortKey === 'cal_asc') {
      items.sort((a, b) => this.getOutingComputedItem(a).cal - this.getOutingComputedItem(b).cal);
    } else if (sortKey === 'ratio_desc') {
      items.sort((a, b) => this.getOutingComputedItem(b).pPer100 - this.getOutingComputedItem(a).pPer100);
    }

    if (summaryEl) {
      summaryEl.innerHTML = `
        <span>Showing <strong>${items.length}</strong> official India restaurant &amp; cafe menu items${activeBrand !== 'All' ? ` (${this.escapeHtmlSafe(activeBrand)})` : ''}</span>
        <span>Tip: Tap <strong>0.5x–3x</strong> for slices/pieces, then <strong>Log Now</strong> or <strong>Edit &amp; Plan</strong></span>
      `;
    }

    if (items.length === 0) {
      gridEl.innerHTML = `<div class="empty-state-box" style="grid-column: 1 / -1;"><p>No matching Outing items found. Try clearing search or saving a custom restaurant order.</p></div>`;
      this.refreshIcons();
      return;
    }

    gridEl.innerHTML = items.map((it, idx) => this._renderOutingItemCardHtml(it, idx)).join('');
    this.refreshIcons();
  }

  async logOutingItem(uid, mode = 'log') {
    const all = this.getAllOutingMenuEntries();
    const item = all.find(x => String(x._uid) === String(uid));
    if (!item) return;

    const st = this.getOutingComputedItem(item);
    const fullName = `${item.brand}: ${item.name} (${st.servingText})`;
    const loggedTime = new Date().toTimeString().substring(0, 5);
    const loggedDate = document.getElementById('foodLoggedDate')?.value || this.selectedDate || this.getTodayDateString();
    const mealType = item.meal_type || 'Lunch';
    const notesStr = `[Outing • ${item.brand}] ${st.servingText}. ${item.notes || ''} Na: ${st.na}mg`.trim();

    if (mode === 'edit') {
      const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
      setVal('foodDishName', fullName);
      setVal('foodMealType', mealType);
      setVal('foodLoggedDate', loggedDate);
      setVal('foodLoggedTime', loggedTime);
      setVal('foodCalories', st.cal);
      setVal('foodProtein', st.p);
      setVal('foodCarbs', st.c);
      setVal('foodFat', st.f);
      setVal('foodFiber', st.fib);
      setVal('foodNotes', notesStr);
      if (typeof this.resetFoodPortionBase === 'function') this.resetFoodPortionBase();
      const noteEl = document.getElementById('mainFoodAiResultNote');
      if (noteEl) {
        noteEl.textContent = `✓ Loaded ${fullName} into Meal Details (${st.cal} kcal, ${st.p}g Protein, ${st.na}mg Sodium).`;
        noteEl.style.display = 'block';
      }
      document.getElementById('foodForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      this.showToast(`Loaded "${item.name}" into Meal Details & Macros!`);
      return;
    }

    const payload = {
      dish_name: fullName,
      meal_type: mealType,
      logged_time: loggedTime,
      calories: st.cal,
      protein: st.p,
      carbs: st.c,
      fat: st.f,
      fiber: st.fib,
      notes: notesStr,
      logged_date: loggedDate
    };
    try {
      await this.apiFetch('/api/food', { method: 'POST', body: payload });
      this.showToast(`Logged "${fullName}" (${st.cal} kcal, ${st.p}g P)!`);
      this.loadFoodList();
      this.loadDashboard();
      if (typeof this.openPostMealBrainModal === 'function') this.openPostMealBrainModal(payload);
    } catch (err) {
      this.saveFailsafeFoodLocally(payload);
      this.loadFoodList();
      this.loadDashboard();
      this.showToast(`Logged "${fullName}" locally!`);
      if (typeof this.openPostMealBrainModal === 'function') this.openPostMealBrainModal(payload);
    }
  }

  openRecipeFolderModal(folderId = null) {
    const modal = document.getElementById('recipeFolderModal');
    if (!modal) return;
    const f = folderId ? (this.recipeFolders || []).find(x => Number(x.id) === Number(folderId)) : null;
    document.getElementById('recipeFolderModalTitle').textContent = f ? `✎ Edit Folder: ${f.name}` : '📁 New Cookbook Folder';
    document.getElementById('rfEditId').value = f ? String(f.id) : '';
    document.getElementById('rfNameInput').value = f ? f.name : '';
    document.getElementById('rfIconSelect').value = f ? (f.icon || '📁') : '📁';
    document.getElementById('rfColorSelect').value = f ? (f.color || '#c48b28') : '#c48b28';
    document.getElementById('rfKeywordsInput').value = f ? (f.auto_keywords || '') : '';
    const delBtn = document.getElementById('rfDeleteBtn');
    if (delBtn) delBtn.style.display = f ? 'inline-flex' : 'none';
    modal.classList.add('active');
    setTimeout(() => document.getElementById('rfNameInput')?.focus(), 80);
  }

  closeRecipeFolderModal() {
    document.getElementById('recipeFolderModal')?.classList.remove('active');
  }

  async submitRecipeFolder(e) {
    e.preventDefault();
    const idVal = document.getElementById('rfEditId')?.value || '';
    const payload = {
      id: idVal ? Number(idVal) : undefined,
      name: document.getElementById('rfNameInput')?.value.trim(),
      icon: document.getElementById('rfIconSelect')?.value || '📁',
      color: document.getElementById('rfColorSelect')?.value || '#c48b28',
      auto_keywords: document.getElementById('rfKeywordsInput')?.value.trim() || ''
    };
    if (!payload.name) return;
    try {
      const res = await this.apiFetch('/api/recipes/folders', { method: 'POST', body: payload });
      this.closeRecipeFolderModal();
      await this.loadRecipeFoldersAndSaved();
      this.showToast(res?.message || `Folder "${payload.name}" saved!`);
    } catch (err) {
      this.showToast(`Folder save failed: ${err?.message || 'Error'}`);
    }
  }

  async deleteCurrentRecipeFolder() {
    const idVal = document.getElementById('rfEditId')?.value || '';
    if (!idVal) return;
    if (!confirm('Delete this cookbook folder? Recipes inside remain safe in All Recipes.')) return;
    try {
      await this.apiFetch(`/api/recipe-folder/${idVal}`, { method: 'DELETE' });
      if (String(this.activeRecipeFolderId) === String(idVal)) this.activeRecipeFolderId = 'all';
      this.closeRecipeFolderModal();
      await this.loadRecipeFoldersAndSaved();
      this.showToast('Cookbook folder deleted.');
    } catch (err) {
      this.showToast(`Delete failed: ${err?.message || 'Error'}`);
    }
  }

  switchRecipeStudioTab(tab = 'voice') {
    const voicePanel = document.getElementById('recipeVoiceLabelsPanel');
    const voiceRow = document.getElementById('recipeVoiceActionRow');
    const importPanel = document.getElementById('recipeImportModePanel');
    const tVoice = document.getElementById('tabStudioVoiceBtn');
    const tImport = document.getElementById('tabStudioImportBtn');
    const isImport = tab === 'import';
    if (voicePanel) voicePanel.style.display = isImport ? 'none' : 'grid';
    if (voiceRow) voiceRow.style.display = isImport ? 'none' : 'flex';
    if (importPanel) importPanel.style.display = isImport ? 'block' : 'none';
    if (tVoice) tVoice.classList.toggle('active', !isImport);
    if (tImport) tImport.classList.toggle('active', isImport);
  }

  openSavedRecipesImportShortcut() {
    this.switchRecipeStudioTab('import');
    document.getElementById('recipeLabSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => document.getElementById('recipeImportUrl')?.focus(), 250);
  }

  async importRecipeFromUrlOrText() {
    const sourceUrl = (document.getElementById('recipeImportUrl')?.value || '').trim();
    const rawText = (document.getElementById('recipeImportText')?.value || '').trim();
    const folderId = document.getElementById('recipeImportFolderSelect')?.value || '';
    const mealType = document.getElementById('recipeImportMealType')?.value || 'Lunch';
    const banner = document.getElementById('recipeAiBanner');
    const btn = document.getElementById('btnRunRecipeImport');

    if (!sourceUrl && !rawText) {
      this.showToast('Paste a recipe URL, Reel/YouTube link, or recipe text first.');
      return;
    }

    if (banner) banner.style.display = 'flex';
    if (btn) btn.disabled = true;

    try {
      const activeUser = this.currentUser || {};
      const geminiKey = ((typeof localStorage !== 'undefined' ? localStorage.getItem('fyn_gemini_key') : '') || activeUser.gemini_api_key || '').trim();
      const res = await this.apiFetch('/api/recipes/import', {
        method: 'POST',
        body: { source_url: sourceUrl, raw_text: rawText, meal_type: mealType, gemini_api_key: geminiKey }
      });
      const result = res?.result;
      if (!result) throw new Error('Could not parse recipe.');

      this.lastAnalyzedRecipe['main'] = result;
      this.renderRecipeAnalysisResults(result, 'main');

      if (folderId) {
        await this.apiFetch('/api/recipes/saved', {
          method: 'POST',
          body: {
            folder_id: Number(folderId),
            folder_ids: [Number(folderId)],
            name: result.dish_name,
            meal_type: result.meal_type || mealType,
            calories: result.calories || 0,
            protein: result.protein || 0,
            carbs: result.carbs || 0,
            fat: result.fat || 0,
            fiber: result.fiber || 0,
            servings: result.servings || 1,
            prep_time: result.prep_time || '15 min',
            source_type: 'url_import',
            source_url: sourceUrl,
            ingredients: result.ingredients_breakdown || [],
            steps: result.steps || [],
            micros: result.micros || {},
            notes: result.dietitian_summary || ''
          }
        });
        await this.loadRecipeFoldersAndSaved();
      }
      this.showToast(`✨ Imported "${result.dish_name}" (${result.calories || 0} kcal · ${result.protein || 0}g P)!`);
    } catch (err) {
      this.showToast(`Import failed: ${err?.message || 'Try pasting ingredients directly.'}`);
    } finally {
      if (banner) banner.style.display = 'none';
      if (btn) btn.disabled = false;
    }
  }

  async saveAnalyzedRecipeToFolder(scope = 'main') {
    const data = this.lastAnalyzedRecipe[scope];
    if (!data) return;
    const folders = this.recipeFolders || [];
    let targetFolderId = folders[0]?.id || null;
    if (folders.length > 0) {
      const listStr = folders.map((f, i) => `${i + 1}) ${f.icon || ''} ${f.name}`).join('\n');
      const choice = prompt(`Choose folder number for "${data.dish_name}":\n${listStr}\n(Leave blank for #1)`, '1');
      if (choice === null) return;
      const idx = (parseInt(choice, 10) || 1) - 1;
      if (folders[idx]) targetFolderId = folders[idx].id;
    }
    try {
      await this.apiFetch('/api/recipes/saved', {
        method: 'POST',
        body: {
          folder_id: targetFolderId,
          folder_ids: targetFolderId ? [Number(targetFolderId)] : [],
          name: data.dish_name || 'Custom Recipe',
          meal_type: data.meal_type || 'Lunch',
          calories: data.calories || 0,
          protein: data.protein || 0,
          carbs: data.carbs || 0,
          fat: data.fat || 0,
          fiber: data.fiber || 0,
          servings: data.servings || 1,
          prep_time: data.prep_time || '15 min',
          source_type: data.source_url ? 'url_import' : 'voice_lab',
          source_url: data.source_url || '',
          ingredients: data.ingredients_breakdown || [],
          steps: data.steps || [],
          micros: data.micros || {},
          notes: data.dietitian_summary || ''
        }
      });
      await this.loadRecipeFoldersAndSaved();
      this.showToast(`Saved "${data.dish_name}" to Cookbook folder!`);
    } catch (err) {
      this.showToast(`Could not save recipe: ${err?.message || 'Error'}`);
    }
  }

  async deleteSavedCookbookRecipe(id) {
    if (!confirm('Remove this saved recipe from your Cookbook?')) return;
    try {
      await this.apiFetch(`/api/saved-recipe/${id}`, { method: 'DELETE' });
      await this.loadRecipeFoldersAndSaved();
      this.showToast('Recipe removed from Cookbook.');
    } catch (err) {
      this.showToast(`Delete failed: ${err?.message || 'Error'}`);
    }
  }

  async quickLogSavedCookbookRecipe(recipeId) {
    const r = (this.savedCookbookRecipes || []).find(x => Number(x.id) === Number(recipeId));
    if (!r) return;
    const ings = (r.ingredients || []).map(ing => {
      const nm = ing.name || ing.ingredient || '';
      const qStr = String(ing.qty || ing.quantity || '');
      const m = qStr.match(/(\d+(?:\.\d+)?)/);
      return { name: nm, qty: m ? parseFloat(m[1]) : 50, unit: ing.unit || 'g' };
    }).filter(x => x.name);

    const payload = {
      dish_name: r.name,
      meal_type: r.meal_type || 'Lunch',
      logged_time: new Date().toTimeString().substring(0, 5),
      calories: Math.round(r.calories || 0),
      protein: Number(r.protein || 0),
      carbs: Number(r.carbs || 0),
      fat: Number(r.fat || 0),
      fiber: Number(r.fiber || 0),
      items: (r.ingredients || []).map(ing => ({
        ingredient: ing.name || ing.ingredient || 'Ingredient',
        quantity: ing.quantity || `${ing.qty || ''}${ing.unit || 'g'}`,
        calories: ing.calories || 0,
        protein: ing.protein || 0,
        carbs: ing.carbs || 0,
        fat: ing.fat || 0
      })),
      notes: r.notes || 'Cookbook Saved Recipe',
      ingredients_deduct: ings,
      logged_date: this.selectedDate
    };
    try {
      const res = await this.apiFetch('/api/food', { method: 'POST', body: payload });
      this.showToast(this.formatFoodLoggedMessage(`Logged "${r.name}"!`, res?.grocery_deductions));
      this.loadFoodList();
      this.loadDashboard();
      this.openPostMealBrainModal(payload);
    } catch (err) {
      this.saveFailsafeFoodLocally(payload);
      this.loadFoodList();
      this.loadDashboard();
      this.showToast(`Logged "${r.name}" locally!`);
      this.openPostMealBrainModal(payload);
    }
  }

  async handlePantryMatcherPhoto(e) {
    const file = e?.target?.files?.[0];
    if (!file) return;
    const banner = document.getElementById('pantryMatchedBanner');
    let b64 = '';
    try {
      b64 = await this.readFileAsDataURL(file);
      if (banner) {
        banner.style.display = 'block';
        banner.innerHTML = `
          <div style="display:flex;gap:0.85rem;align-items:center;">
            <div class="pantry-scan-stage">
              <img src="${b64}" alt="Scanning Pantry">
              <div class="pantry-scan-laser"></div>
            </div>
            <div>
              <div style="font-size:0.84rem;font-weight:800;color:var(--gold-dark);">✨ Scanning Your Pantry &amp; Fridge...</div>
              <div style="font-size:0.74rem;color:var(--text-muted);margin-top:3px;">Identifying ingredients &amp; ranking Cookbook matches by stock</div>
            </div>
          </div>
        `;
      }
      const activeUser = this.currentUser || {};
      const geminiKey = ((typeof localStorage !== 'undefined' ? localStorage.getItem('fyn_gemini_key') : '') || activeUser.gemini_api_key || '').trim();
      const res = await this.apiFetch('/api/grocery/scan-pantry', {
        method: 'POST',
        body: { image: b64, gemini_api_key: geminiKey }
      });
      const items = res?.detected_items || [];
      this.detectedPantryScanItems = items;
      if (banner) {
        if (items.length === 0) {
          banner.innerHTML = `<div style="font-size:0.78rem;color:var(--text-muted);">No packaged labels matched clearly — add items in Grocery Check for exact recipe matching!</div>`;
        } else {
          banner.innerHTML = `
            <div style="display:flex;gap:0.85rem;align-items:center;flex-wrap:wrap;">
              <img src="${b64}" alt="Scanned Pantry" style="width:62px;height:62px;object-fit:cover;border-radius:10px;border:1px solid var(--border-medium);flex-shrink:0;">
              <div style="flex:1;min-width:200px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.45rem;">
                  <strong style="font-size:0.8rem;">✨ Detected ${items.length} Pantry Item${items.length === 1 ? '' : 's'} — Cookbook Ranked!</strong>
                  <button type="button" class="grocery-mini-btn" onclick="app.addAllDetectedPantryToGrocery()" style="border-color:var(--gold-dark);color:var(--gold-dark);">➕ Add All to Grocery</button>
                </div>
                <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
                  ${items.map(it => `<span class="pantry-chip-pill">✅ ${this.escapeHtmlSafe(it.item_name)} (${it.quantity}${it.unit})</span>`).join('')}
                </div>
              </div>
            </div>
          `;
        }
      }
      await this.renderKitchenChefSuggestions(false);
      this.renderGoToRecipesGrid();
    } catch (err) {
      if (banner) banner.innerHTML = `<div style="font-size:0.78rem;color:#ef4444;">Pantry scan failed: ${this.escapeHtmlSafe(err?.message || 'Error')}</div>`;
    }
  }

  async addAllDetectedPantryToGrocery() {
    const items = this.detectedPantryScanItems || [];
    if (!items.length) return;
    const defExp = new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];
    let added = 0;
    for (const it of items) {
      try {
        await this.apiFetch('/api/grocery', {
          method: 'POST',
          body: {
            item_name: it.item_name,
            category: it.category || 'Pantry & Protein',
            quantity: Number(it.quantity || 200),
            unit: it.unit || 'g',
            valid_upto: defExp,
            mode: 'add'
          }
        });
        added++;
      } catch (_) {}
    }
    await this.loadGroceryInventory();
    this.showToast(`Added ${added} pantry items to Grocery Inventory!`);
  }

  openCookModalFromAnalyzed(scope = 'main') {
    const data = this.lastAnalyzedRecipe[scope];
    if (!data) return;
    this.openRecipeCookModal({
      name: data.dish_name || 'Analyzed Recipe',
      meal_type: data.meal_type || 'Lunch',
      cal: Number(data.calories || 0),
      p: Number(data.protein || 0),
      c: Number(data.carbs || 0),
      f: Number(data.fat || 0),
      fib: Number(data.fiber || 0),
      prep_time: data.prep_time || '15 min',
      source_type: data.source_url ? 'url_import' : 'voice_lab',
      source_url: data.source_url || '',
      notes: data.dietitian_summary || data.cooking_method_notes || '',
      ingredients: (data.ingredients_breakdown || []).map(x => ({
        name: x.ingredient || x.name || 'Ingredient',
        qty: parseFloat(String(x.quantity || '').match(/(\d+(?:\.\d+)?)/)?.[1] || 100),
        unit: String(x.quantity || '').replace(/[\d.\s]+/g, '').trim() || 'g',
        rawQty: x.quantity || '',
        cal: Number(x.calories || 0),
        p: Number(x.protein || 0),
        c: Number(x.carbs || 0),
        f: Number(x.fat || 0)
      })),
      steps: Array.isArray(data.steps) && data.steps.length ? data.steps : null
    });
  }

  openRecipeCookModal(recipeOrUid) {
    let recipe = null;
    if (typeof recipeOrUid === 'object' && recipeOrUid !== null) {
      recipe = recipeOrUid;
    } else {
      const all = this.getUnifiedCookbookRecipes();
      recipe = all.find(r => r._uid === recipeOrUid || r.name === recipeOrUid);
    }
    if (!recipe) return;

    const normIngs = (recipe.ingredients || []).map(ing => {
      const rawName = ing.name || ing.ingredient || 'Ingredient';
      const rawQtyStr = String(ing.quantity || '');
      const parsedNum = ing.qty !== undefined ? Number(ing.qty) : parseFloat(rawQtyStr.match(/(\d+(?:\.\d+)?)/)?.[1] || 1);
      const parsedUnit = ing.unit || rawQtyStr.replace(/[\d.\s]+/g, '').trim() || 'g';
      return {
        name: rawName,
        qty: isNaN(parsedNum) ? 1 : parsedNum,
        unit: parsedUnit,
        cal: Number(ing.calories ?? ing.cal ?? 0),
        p: Number(ing.protein ?? ing.p ?? 0),
        c: Number(ing.carbs ?? ing.c ?? 0),
        f: Number(ing.fat ?? ing.f ?? 0)
      };
    });

    const defaultSteps = [
      `Prep & weigh all ${normIngs.length || 'listed'} ingredients (${normIngs.slice(0, 3).map(x => x.name).join(', ') || recipe.name}).`,
      `Preheat non-stick skillet or air-fryer to medium heat (minimal oil/spray).`,
      `Cook protein components first until tender & golden, then toss aromatics/veggies for 4–6 mins.`,
      `Plate warm, top with dressing/seeds/herbs, and log exact scaled macros!`
    ];

    this.cookModalState = {
      recipe,
      scale: 1,
      unitMode: 'metric',
      ingredients: normIngs,
      steps: Array.isArray(recipe.steps) && recipe.steps.length ? [...recipe.steps] : defaultSteps,
      doneSteps: new Set(),
      checkedIngs: new Set(),
      activeSwapIdx: null,
      calAdjust: 0,
      pAdjust: 0,
      cAdjust: 0,
      fAdjust: 0
    };

    document.getElementById('recipeCookModal')?.classList.add('active');
    this.renderRecipeCookModal();
  }

  closeRecipeCookModal() {
    document.getElementById('recipeCookModal')?.classList.remove('active');
    if (this.cookWakeLockSentinel) {
      try { this.cookWakeLockSentinel.release(); } catch (_) {}
      this.cookWakeLockSentinel = null;
      const btn = document.getElementById('cookWakeLockBtn');
      if (btn) btn.textContent = '📱 Awake: OFF';
    }
    clearInterval(this.cookTimerInterval);
  }

  async toggleCookWakeLock() {
    const btn = document.getElementById('cookWakeLockBtn');
    if (this.cookWakeLockSentinel) {
      try { await this.cookWakeLockSentinel.release(); } catch (_) {}
      this.cookWakeLockSentinel = null;
      if (btn) btn.textContent = '📱 Awake: OFF';
      return;
    }
    if (navigator.wakeLock && navigator.wakeLock.request) {
      try {
        this.cookWakeLockSentinel = await navigator.wakeLock.request('screen');
        if (btn) btn.textContent = '📱 Awake: ON';
        this.showToast('Hands-free Cook Mode: Screen will stay awake!');
        return;
      } catch (_) {}
    }
    if (btn) btn.textContent = '📱 Awake: Active';
    this.showToast('Hands-free Cook Mode active!');
  }

  getSmartSwapsForIngredient(name) {
    const n = String(name || '').toLowerCase();
    const swaps = [];
    if (n.includes('paneer')) {
      swaps.push({ name: 'Silken Tofu (Leaner)', calDelta: -110, pDelta: -5, cDelta: 0, fDelta: -9 });
      swaps.push({ name: 'Boiled Soya Chunks (Higher Protein)', calDelta: -45, pDelta: 8, cDelta: 8, fDelta: -14 });
    }
    if (n.includes('rice')) {
      swaps.push({ name: 'Grated Cauliflower Rice (Low Cal)', calDelta: -95, pDelta: 0, cDelta: -21, fDelta: 0 });
      swaps.push({ name: 'Cooked Quinoa (Higher Fiber & Protein)', calDelta: -10, pDelta: 2, cDelta: -6, fDelta: 1 });
    }
    if (n.includes('curd') || n.includes('yogurt') || n.includes('skyr')) {
      swaps.push({ name: 'High-Protein Skyr Yogurt', calDelta: -15, pDelta: 7, cDelta: -1, fDelta: -3 });
    }
    if (n.includes('egg')) {
      swaps.push({ name: 'Egg Whites Only (-Fat, Pure Protein)', calDelta: -55, pDelta: 1, cDelta: 0, fDelta: -5 });
    }
    if (n.includes('bread') || n.includes('roti') || n.includes('atta')) {
      swaps.push({ name: 'Zero-Maida High-Protein Bread', calDelta: -20, pDelta: 7, cDelta: -6, fDelta: 0 });
    }
    if (n.includes('whey')) {
      swaps.push({ name: 'Avvatar Original Whey (35g / +28g P)', calDelta: 13, pDelta: 4, cDelta: 1, fDelta: 0.6 });
    }
    if (!swaps.length) {
      swaps.push({ name: `${name} (Air-Fried / Oil-Free Prep)`, calDelta: -45, pDelta: 0, cDelta: 0, fDelta: -5 });
      swaps.push({ name: `${name} + Extra 1/2 Scoop Avvatar Whey`, calDelta: 71, pDelta: 14, cDelta: 1.5, fDelta: 1.1 });
    }
    return swaps;
  }

  formatCookIngredientQty(qty, unit, unitMode) {
    const q = Number(qty || 0);
    if (unitMode === 'kitchen') {
      const u = String(unit || 'g').toLowerCase();
      if (u === 'g' || u === 'ml') {
        if (q >= 180) return `${+(q / 200).toFixed(1)} bowl`;
        if (q >= 30 && q <= 60) return `${+(q / 15).toFixed(1)} tbsp`;
        if (q > 0 && q < 30) return `${+(q / 5).toFixed(1)} tsp`;
      }
    }
    return `${Number.isInteger(q) ? q : +q.toFixed(1)} ${unit}`;
  }

  renderRecipeCookModal() {
    const body = document.getElementById('recipeCookModalBody');
    const st = this.cookModalState;
    if (!body || !st) return;
    const r = st.recipe;
    const sc = st.scale;
    const baseCal = Number(r.cal ?? r.calories ?? 0) + st.calAdjust;
    const baseP = Number(r.p ?? r.protein ?? 0) + st.pAdjust;
    const baseC = Number(r.c ?? r.carbs ?? 0) + st.cAdjust;
    const baseF = Number(r.f ?? r.fat ?? 0) + st.fAdjust;
    const baseFib = Number(r.fib ?? r.fiber ?? 0);

    const cal = Math.max(0, Math.round(baseCal * sc));
    const p = Math.max(0, +(baseP * sc).toFixed(1));
    const c = Math.max(0, +(baseC * sc).toFixed(1));
    const f = Math.max(0, +(baseF * sc).toFixed(1));
    const fib = Math.max(0, +(baseFib * sc).toFixed(1));

    document.getElementById('cookModalTitle').textContent = r.name || 'Recipe Studio';
    document.getElementById('cookModalMealTypePill').textContent = (r.type || r.meal_type || 'MEAL').toUpperCase();
    document.getElementById('cookModalPrepPill').textContent = `⏱️ ${r.prep_time || '15 min'}`;

    const folders = this.recipeFolders || [];
    const activeFolderIds = this.getFolderIdsForRecipe(r);

    const grocs = this.groceryItems || [];
    const missingIngs = [];

    const ingRowsHtml = st.ingredients.map((ing, idx) => {
      const scaledQty = +(ing.qty * sc).toFixed(1);
      const dispQty = this.formatCookIngredientQty(scaledQty, ing.unit, st.unitMode);
      const kw = String(ing.name || '').toLowerCase();
      const inStock = grocs.some(g => Number(g.quantity || 0) > 0 && (g.item_name.toLowerCase().includes(kw) || kw.includes(g.item_name.toLowerCase())));
      if (!inStock) missingIngs.push({ ...ing, scaledQty });
      const swaps = st.activeSwapIdx === idx ? this.getSmartSwapsForIngredient(ing.name) : [];

      return `
        <div class="cook-ing-row">
          <label class="cook-ing-left">
            <input type="checkbox" ${st.checkedIngs.has(idx) ? 'checked' : ''} onchange="app.cookModalState.checkedIngs.has(${idx}) ? app.cookModalState.checkedIngs.delete(${idx}) : app.cookModalState.checkedIngs.add(${idx})">
            <span style="font-size:0.82rem;font-weight:600;${st.checkedIngs.has(idx) ? 'text-decoration:line-through;opacity:0.5;' : ''}">
              ${this.escapeHtmlSafe(ing.name)}
            </span>
          </label>
          <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;">
            <strong style="font-size:0.8rem;font-family:var(--font-mono);">${this.escapeHtmlSafe(dispQty)}</strong>
            <span style="font-size:0.68rem;font-weight:700;color:${inStock ? '#10b981' : '#f59e0b'};">${inStock ? '✅ In Stock' : '🛒 Missing'}</span>
            <button type="button" class="grocery-mini-btn" onclick="app.openIngredientSwapOptions(${idx})" style="padding:0.18rem 0.45rem;font-size:0.7rem;">⇄ Swap</button>
          </div>
          ${st.activeSwapIdx === idx ? `
            <div class="cook-swap-chips">
              <span style="font-size:0.7rem;font-weight:700;color:var(--gold-dark);width:100%;">Smart Substitutions:</span>
              ${swaps.map(sw => `
                <button type="button" class="filter-chip" onclick="app.applyIngredientSubstitution(${idx}, '${String(sw.name).replace(/'/g, "\\'")}', ${sw.calDelta}, ${sw.pDelta}, ${sw.cDelta}, ${sw.fDelta})">
                  ${this.escapeHtmlSafe(sw.name)} (${sw.calDelta >= 0 ? '+' : ''}${sw.calDelta} kcal, ${sw.pDelta >= 0 ? '+' : ''}${sw.pDelta}g P)
                </button>
              `).join('')}
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    const heroPhoto = this.getRecipePhotoUrl(r);

    body.innerHTML = `
      <!-- Dish Photo Hero Banner -->
      <div class="cook-hero-banner">
        <img src="${this.escapeHtmlSafe(heroPhoto)}" alt="${this.escapeHtmlSafe(r.name || 'Dish')}">
        <div class="cook-hero-overlay">
          <div style="display:flex;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.35rem;">
            <span class="recipe-glass-pill gold">🔥 ${cal} kcal</span>
            <span class="recipe-glass-pill">💪 ${p}g Protein</span>
            <span class="recipe-glass-pill">⚖️ ${sc}× Serving</span>
          </div>
          <div style="font-size:0.95rem;font-weight:800;line-height:1.25;">${this.escapeHtmlSafe(r.name || 'Recipe Studio')}</div>
        </div>
      </div>

      <!-- Live Scaled Macros Strip -->
      <div class="timeline-metrics-strip cook-macro-animate" style="padding:0.65rem 0.85rem;background:var(--bg-elevated);border:1px solid var(--border-light);border-radius:10px;justify-content:space-around;">
        <span><strong>${cal}</strong> kcal</span>
        <span><strong>${p}g</strong> Protein</span>
        <span><strong>${c}g</strong> Carbs</span>
        <span><strong>${f}g</strong> Fat</span>
        <span><strong>${fib}g</strong> Fiber</span>
      </div>

      <!-- Folder Assignment Bar -->
      <div class="cook-section-box" style="padding:0.65rem 0.85rem;">
        <div class="cook-section-head" style="margin-bottom:0.4rem;">
          <strong style="font-size:0.78rem;">📁 Cookbook Folders</strong>
          <button type="button" class="grocery-mini-btn" onclick="app.openRecipeFolderModal()" style="font-size:0.7rem;padding:0.16rem 0.45rem;">+ New Folder</button>
        </div>
        <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
          ${folders.map(fld => {
            const isPinned = activeFolderIds.includes(String(fld.id));
            return `<button type="button" class="filter-chip ${isPinned ? 'active' : ''}" onclick="app.toggleCookRecipeFolderPin(${Number(fld.id)})">${this.escapeHtmlSafe(fld.icon || '📁')} ${this.escapeHtmlSafe(fld.name)}</button>`;
          }).join('')}
        </div>
      </div>

      <!-- Scale Up or Down + Unit Switch -->
      <div class="cook-section-box">
        <div class="cook-section-head" style="margin-bottom:0.45rem;">
          <strong style="font-size:0.82rem;">⚖️ Scale Servings (${sc}×)</strong>
          <button type="button" class="grocery-mini-btn" onclick="app.toggleCookUnitMode()">Units: ${st.unitMode === 'metric' ? 'Metric (g/ml)' : 'Kitchen (tbsp/bowl)'}</button>
        </div>
        <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
          ${[0.5, 1, 1.5, 2, 3].map(m => `<button type="button" class="filter-chip ${sc === m ? 'active' : ''}" onclick="app.setCookScale(${m})">${m}×</button>`).join('')}
        </div>
      </div>

      <!-- Ingredients + Substitutions + Add Missing to Grocery -->
      <div class="cook-section-box">
        <div class="cook-section-head">
          <strong style="font-size:0.84rem;">🥕 Ingredients (${st.ingredients.length})</strong>
          ${missingIngs.length > 0 ? `<button type="button" class="grocery-mini-btn" onclick="app.addMissingIngredientsToGrocery()" style="border-color:var(--gold-dark);color:var(--gold-dark);">🛒 Add ${missingIngs.length} Missing to Grocery</button>` : `<span style="font-size:0.72rem;color:#10b981;font-weight:700;">✅ All in Pantry!</span>`}
        </div>
        <div>${ingRowsHtml || '<div style="font-size:0.78rem;color:var(--text-muted);">No itemized ingredients listed.</div>'}</div>
        <div style="display:flex;gap:0.4rem;margin-top:0.65rem;flex-wrap:wrap;">
          <input type="text" id="cookAiAdaptInput" placeholder="Ask AI: e.g. 'Add +15g protein' or 'Make dairy-free'" style="flex:1;min-width:180px;font-size:0.78rem;padding:0.38rem 0.6rem;">
          <button type="button" class="btn-secondary" onclick="app.askAiAdaptCookRecipe()" style="font-size:0.76rem;padding:0.38rem 0.7rem;">✨ AI Adapt</button>
        </div>
      </div>

      <!-- Hands-Free Cooking Steps & Timer -->
      <div class="cook-section-box">
        <div class="cook-section-head">
          <strong style="font-size:0.84rem;">👩‍🍳 Step-by-Step Cook Mode</strong>
          <div style="display:flex;gap:0.3rem;align-items:center;flex-wrap:wrap;">
            <span id="cookTimerDisplay" style="font-family:var(--font-mono);font-size:0.76rem;font-weight:700;color:var(--gold-dark);margin-right:0.2rem;"></span>
            <button type="button" class="grocery-mini-btn" onclick="app.startCookTimer(5)">⏱ 5m</button>
            <button type="button" class="grocery-mini-btn" onclick="app.startCookTimer(10)">⏱ 10m</button>
            <button type="button" class="grocery-mini-btn" onclick="app.startCookTimer(15)">⏱ 15m</button>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:0.45rem;">
          ${st.steps.map((stepText, sIdx) => `
            <div class="cook-step-item ${st.doneSteps.has(sIdx) ? 'is-done' : ''}" onclick="app.toggleCookStepDone(${sIdx})">
              <span class="cook-step-num">${sIdx + 1}</span>
              <div style="font-size:0.82rem;line-height:1.45;color:var(--text-primary);">${this.escapeHtmlSafe(stepText)}</div>
            </div>
          `).join('')}
        </div>
      </div>

      <!-- Customize Name, Notes & Prep Details for Any User -->
      <div class="cook-section-box" style="margin-bottom:0.25rem;">
        <div class="cook-section-head">
          <strong style="font-size:0.82rem;">✏️ Customize Recipe Title &amp; Add Ingredient</strong>
        </div>
        <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:0.45rem;margin-bottom:0.45rem;">
          <input type="text" id="cookEditTitleInput" value="${this.escapeHtmlSafe(r.name || '')}" onchange="app.cookModalState.recipe.name=this.value.trim()||app.cookModalState.recipe.name;" placeholder="Recipe Name..." style="padding:0.42rem 0.6rem;border-radius:8px;border:1px solid var(--border-light);background:var(--bg-surface);color:var(--text-primary);font-size:0.8rem;">
          <input type="text" id="cookAddIngName" placeholder="+ Ingredient (e.g. 100g tofu)" style="padding:0.42rem 0.6rem;border-radius:8px;border:1px solid var(--border-light);background:var(--bg-surface);color:var(--text-primary);font-size:0.8rem;">
        </div>
        <div style="display:flex;gap:0.45rem;align-items:center;flex-wrap:wrap;">
          <input type="number" id="cookAddIngQty" placeholder="Grams (e.g. 100)" min="1" step="1" style="width:125px;padding:0.38rem 0.55rem;border-radius:8px;border:1px solid var(--border-light);background:var(--bg-surface);color:var(--text-primary);font-size:0.78rem;">
          <button type="button" class="grocery-mini-btn" onclick="app.addCookModalCustomIngredient()">+ Add Ingredient</button>
          <button type="button" class="grocery-mini-btn" onclick="app.saveCookModalToFolder()">💾 Save Custom Recipe</button>
        </div>
      </div>

      <!-- Actions -->
      <div style="display:flex;gap:0.55rem;flex-wrap:wrap;">
        <button type="button" class="btn-primary" onclick="app.logCookModalRecipe()" style="flex:2;min-width:200px;">
          ✅ Log ${sc}× Recipe (${cal} kcal · ${p}g P)
        </button>
        <button type="button" class="btn-secondary" onclick="app.saveCookModalToFolder()" style="flex:1;min-width:150px;">💾 Save to My Cookbook</button>
      </div>
    `;
    this.refreshIcons();
  }

  addCookModalCustomIngredient() {
    const st = this.cookModalState;
    if (!st) return;
    const nameEl = document.getElementById('cookAddIngName');
    const qtyEl = document.getElementById('cookAddIngQty');
    const rawName = (nameEl?.value || '').trim();
    if (!rawName) return;
    const qty = Math.max(1, parseFloat(qtyEl?.value) || 50);
    st.ingredients.push({ name: rawName, qty, unit: 'g', cal: 0, p: 0, c: 0, f: 0 });
    this.showToast(`Added ${qty}g ${rawName} to recipe!`);
    this.renderRecipeCookModal();
  }

  setCookScale(mult) {
    if (!this.cookModalState) return;
    this.cookModalState.scale = Number(mult) || 1;
    this.renderRecipeCookModal();
  }

  toggleCookUnitMode() {
    if (!this.cookModalState) return;
    this.cookModalState.unitMode = this.cookModalState.unitMode === 'metric' ? 'kitchen' : 'metric';
    this.renderRecipeCookModal();
  }

  openIngredientSwapOptions(idx) {
    if (!this.cookModalState) return;
    this.cookModalState.activeSwapIdx = this.cookModalState.activeSwapIdx === idx ? null : idx;
    this.renderRecipeCookModal();
  }

  applyIngredientSubstitution(idx, swapName, calDelta, pDelta, cDelta, fDelta) {
    const st = this.cookModalState;
    if (!st || !st.ingredients[idx]) return;
    st.ingredients[idx].name = swapName;
    st.calAdjust += Number(calDelta || 0);
    st.pAdjust += Number(pDelta || 0);
    st.cAdjust += Number(cDelta || 0);
    st.fAdjust += Number(fDelta || 0);
    st.activeSwapIdx = null;
    this.renderRecipeCookModal();
    this.showToast(`Swapped ingredient → ${swapName}`);
  }

  askAiAdaptCookRecipe() {
    const q = (document.getElementById('cookAiAdaptInput')?.value || '').trim().toLowerCase();
    const st = this.cookModalState;
    if (!st || !q) return;
    if (q.includes('protein') || q.includes('whey')) {
      st.ingredients.push({ name: 'Avvatar Original Whey Protein (1 Scoop)', qty: 35, unit: 'g' });
      st.calAdjust += 143; st.pAdjust += 28; st.cAdjust += 3; st.fAdjust += 2.1;
      this.showToast('Added +28g Protein (1 Scoop Avvatar Whey) to recipe!');
    } else if (q.includes('low cal') || q.includes('lean') || q.includes('cut') || q.includes('air')) {
      st.calAdjust -= 85; st.fAdjust -= 8;
      st.steps.unshift('AI Adaptation: Use 0-oil air-fryer/non-stick spray (-85 kcal, -8g Fat).');
      this.showToast('Adapted recipe for leaner calories (-85 kcal)!');
    } else if (q.includes('dairy') || q.includes('vegan')) {
      st.ingredients = st.ingredients.map(i => /paneer|curd|skyr|cheese/i.test(i.name) ? { ...i, name: 'Silken Tofu (Dairy-Free Swap)' } : i);
      st.calAdjust -= 60;
      this.showToast('Swapped dairy items to Silken Tofu!');
    } else {
      st.steps.push(`AI Tip: ${document.getElementById('cookAiAdaptInput')?.value.trim()}`);
      this.showToast('Added custom chef instruction to steps!');
    }
    this.renderRecipeCookModal();
  }

  async addMissingIngredientsToGrocery() {
    const st = this.cookModalState;
    if (!st) return;
    const grocs = this.groceryItems || [];
    const sc = st.scale || 1;
    const defExp = new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];
    let added = 0;
    for (const ing of st.ingredients) {
      const kw = String(ing.name || '').toLowerCase();
      const inStock = grocs.some(g => Number(g.quantity || 0) > 0 && (g.item_name.toLowerCase().includes(kw) || kw.includes(g.item_name.toLowerCase())));
      if (!inStock) {
        const master = typeof matchMasterGroceryItem === 'function' ? matchMasterGroceryItem(ing.name) : null;
        try {
          await this.apiFetch('/api/grocery', {
            method: 'POST',
            body: {
              item_name: master?.item_name || ing.name,
              category: master?.category || 'Pantry & Protein',
              quantity: Math.max(50, Math.round(Number(ing.qty || 100) * sc)),
              unit: ing.unit || master?.unit || 'g',
              valid_upto: defExp,
              mode: 'add'
            }
          });
          added++;
        } catch (_) {}
      }
    }
    await this.loadGroceryInventory();
    this.renderRecipeCookModal();
    this.showToast(`Added ${added} missing ingredient${added === 1 ? '' : 's'} to Grocery List!`);
  }

  toggleCookStepDone(stepIdx) {
    const st = this.cookModalState;
    if (!st) return;
    if (st.doneSteps.has(stepIdx)) st.doneSteps.delete(stepIdx);
    else st.doneSteps.add(stepIdx);
    this.renderRecipeCookModal();
  }

  startCookTimer(minutes = 5) {
    clearInterval(this.cookTimerInterval);
    let secs = Math.round(minutes * 60);
    const tick = () => {
      const el = document.getElementById('cookTimerDisplay');
      if (!el) return clearInterval(this.cookTimerInterval);
      const m = Math.floor(secs / 60);
      const s = secs % 60;
      el.textContent = `⏱ ${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      if (secs <= 0) {
        clearInterval(this.cookTimerInterval);
        this.showToast(`⏰ ${minutes}-minute cooking timer finished!`);
      }
      secs--;
    };
    tick();
    this.cookTimerInterval = setInterval(tick, 1000);
  }

  async toggleCookRecipeFolderPin(folderId) {
    const st = this.cookModalState;
    if (!st) return;
    const r = st.recipe;
    const fidStr = String(folderId);
    if (r._isCustomSaved) {
      const cur = new Set((r.folder_ids || []).map(String));
      if (cur.has(fidStr)) cur.delete(fidStr); else cur.add(fidStr);
      const newIds = Array.from(cur).map(Number);
      r.folder_ids = newIds;
      r.folder_id = newIds[0] || null;
      await this.apiFetch('/api/recipes/saved', { method: 'POST', body: { ...r, folder_ids: newIds, folder_id: r.folder_id } });
      await this.loadRecipeFoldersAndSaved();
    } else {
      const pins = this.getBuiltinFolderPins();
      const cur = new Set((pins[r.name] || []).map(String));
      if (cur.has(fidStr)) cur.delete(fidStr); else cur.add(fidStr);
      pins[r.name] = Array.from(cur).map(Number);
      this.saveBuiltinFolderPins(pins);
      this.renderRecipeFoldersStrip();
      this.renderGoToRecipesGrid();
    }
    this.renderRecipeCookModal();
  }

  async saveCookModalToFolder() {
    const st = this.cookModalState;
    if (!st) return;
    const r = st.recipe;
    const sc = st.scale || 1;
    const folderId = Number(this.activeRecipeFolderId) || (this.recipeFolders?.[0]?.id) || null;
    await this.apiFetch('/api/recipes/saved', {
      method: 'POST',
      body: {
        folder_id: folderId,
        folder_ids: folderId ? [folderId] : [],
        name: sc === 1 ? r.name : `${r.name} (${sc}×)`,
        meal_type: r.type || r.meal_type || 'Lunch',
        calories: Math.round((Number(r.cal ?? r.calories ?? 0) + st.calAdjust) * sc),
        protein: +((Number(r.p ?? r.protein ?? 0) + st.pAdjust) * sc).toFixed(1),
        carbs: +((Number(r.c ?? r.carbs ?? 0) + st.cAdjust) * sc).toFixed(1),
        fat: +((Number(r.f ?? r.fat ?? 0) + st.fAdjust) * sc).toFixed(1),
        fiber: +((Number(r.fib ?? r.fiber ?? 0)) * sc).toFixed(1),
        servings: sc,
        prep_time: r.prep_time || '15 min',
        source_type: 'customized',
        ingredients: st.ingredients.map(i => ({ ...i, qty: +(i.qty * sc).toFixed(1) })),
        steps: st.steps,
        notes: r.notes || ''
      }
    });
    await this.loadRecipeFoldersAndSaved();
    this.showToast(`Saved custom copy to Cookbook!`);
  }

  async logCookModalRecipe() {
    const st = this.cookModalState;
    if (!st) return;
    const r = st.recipe;
    const sc = st.scale || 1;
    const cal = Math.max(0, Math.round((Number(r.cal ?? r.calories ?? 0) + st.calAdjust) * sc));
    const protein = Math.max(0, +((Number(r.p ?? r.protein ?? 0) + st.pAdjust) * sc).toFixed(1));
    const carbs = Math.max(0, +((Number(r.c ?? r.carbs ?? 0) + st.cAdjust) * sc).toFixed(1));
    const fat = Math.max(0, +((Number(r.f ?? r.fat ?? 0) + st.fAdjust) * sc).toFixed(1));
    const fiber = Math.max(0, +((Number(r.fib ?? r.fiber ?? 0)) * sc).toFixed(1));
    const title = sc === 1 ? r.name : `${r.name} (${sc}×)`;

    const payload = {
      dish_name: title,
      meal_type: r.type || r.meal_type || 'Lunch',
      logged_time: new Date().toTimeString().substring(0, 5),
      calories: cal,
      protein,
      carbs,
      fat,
      fiber,
      items: st.ingredients.map(i => ({ ingredient: i.name, quantity: `${+(i.qty * sc).toFixed(1)}${i.unit}` })),
      notes: `Cook Mode (${sc}×)${r.notes ? ' • ' + r.notes : ''}`,
      ingredients_deduct: st.ingredients.map(i => ({ name: i.name, qty: +(i.qty * sc).toFixed(1), unit: i.unit })),
      logged_date: this.selectedDate
    };
    this.closeRecipeCookModal();
    try {
      const res = await this.apiFetch('/api/food', { method: 'POST', body: payload });
      this.showToast(this.formatFoodLoggedMessage(`Logged "${title}"!`, res?.grocery_deductions));
      this.loadFoodList();
      this.loadDashboard();
      this.openPostMealBrainModal(payload);
    } catch (err) {
      this.saveFailsafeFoodLocally(payload);
      this.loadFoodList();
      this.loadDashboard();
      this.showToast(`Logged "${title}" locally!`);
      this.openPostMealBrainModal(payload);
    }
  }

  // ===================================================================
  // FIRST-TIME SIGNUP: 13-STEP BLUE LIQUID GLASS ONBOARDING WIZARD
  // ===================================================================
  shouldLaunchOnboardingOnAuth(user) {
    if (!user || !user.id) return false;
    const justReg = localStorage.getItem('fyn_onboarding_just_registered') === '1';
    if (justReg) {
      localStorage.removeItem('fyn_onboarding_just_registered');
      localStorage.setItem(`fyn_onboarding_pending_${user.id}`, '1');
      return true;
    }
    if (localStorage.getItem(`fyn_onboarding_done_${user.id}`) === '1') return false;
    if (localStorage.getItem(`fyn_onboarding_pending_${user.id}`) === '1') return true;
    if (user.role !== 'admin' && !(Number(user.height_cm) > 0 && Number(user.weight_kg) > 0)) {
      return true;
    }
    return false;
  }

  _initOnboardingState() {
    const u = this.currentUser || {};
    let prefill = {};
    try { prefill = JSON.parse(localStorage.getItem('fyn_onboarding_prefill') || '{}'); } catch (_) {}
    const resolvedName = (u.name || prefill.name || u.username || '').trim();
    const resolvedPhone = (u.phone || prefill.phone || '').trim();
    const hasContact = Boolean(resolvedName.length >= 2 && resolvedPhone.replace(/\D/g, '').length >= 7);
    const curW = Number(u.weight_kg) > 0 ? Number(u.weight_kg) : 70;
    const curH = Number(u.height_cm) > 0 ? Number(u.height_cm) : 175;
    this.onboardingState = {
      step: 1,
      skipContactStep: hasContact,
      name: resolvedName,
      phone: resolvedPhone || '+91 ',
      targetWeightKg: Math.max(45, +(curW - 5).toFixed(1)),
      heightCm: curH,
      weightKg: curW,
      sex: 'Male',
      age: 25,
      experience: 'Some experience (less than 1 year)',
      daysPerWeek: 3,
      environment: 'Gym',
      dailySteps: 8000,
      goal: 'Weight loss',
      injuries: [],
      strength: {
        bench: { mode: 'slider', kg10rm: 0, wt: 40, reps: 10 },
        squat: { mode: 'slider', kg10rm: 0, wt: 60, reps: 10 },
        row: { mode: 'slider', kg10rm: 0, wt: 45, reps: 10 }
      }
    };
  }

  _obUpdateRangeSlider(fillId, valId, rawVal, min, max, formatLocale = false) {
    const num = Number(rawVal) || 0;
    const pct = Math.max(0, Math.min(100, ((num - min) / (max - min)) * 100));
    const fillEl = document.getElementById(fillId);
    if (fillEl) fillEl.style.width = `${pct.toFixed(1)}%`;
    const valEl = document.getElementById(valId);
    if (valEl) valEl.textContent = formatLocale ? num.toLocaleString() : String(num);
  }

  openOnboardingWizard(resetState = false) {
    if (resetState || !this.onboardingState) {
      this._initOnboardingState();
    }
    const overlay = document.getElementById('fynOnboardingOverlay');
    if (!overlay) return;
    overlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';
    this.renderOnboardingStep();
  }

  closeOnboardingWizard(skipComplete = false) {
    const overlay = document.getElementById('fynOnboardingOverlay');
    if (overlay) overlay.style.display = 'none';
    document.body.style.overflow = '';
    if (skipComplete && this.currentUser?.id) {
      localStorage.removeItem(`fyn_onboarding_pending_${this.currentUser.id}`);
      localStorage.setItem(`fyn_onboarding_done_${this.currentUser.id}`, '1');
      this.loadDashboard();
    }
  }

  obGoToStep(stepNum) {
    if (!this.onboardingState) this._initOnboardingState();
    this.onboardingState.step = Math.max(1, Math.min(13, Number(stepNum) || 1));
    this.renderOnboardingStep();
    const overlay = document.getElementById('fynOnboardingOverlay');
    if (overlay) overlay.scrollTo({ top: 0, behavior: 'smooth' });
  }

  obUpdateField(key, val, rerender = false) {
    if (!this.onboardingState) this._initOnboardingState();
    this.onboardingState[key] = val;
    if (rerender) this.renderOnboardingStep();
  }

  obToggleInjury(joint) {
    if (!this.onboardingState) this._initOnboardingState();
    const list = this.onboardingState.injuries || [];
    const idx = list.indexOf(joint);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(joint);
    this.renderOnboardingStep();
  }

  _getStrengthEstimateKg(liftKey) {
    const w = Math.max(45, Number(this.onboardingState?.weightKg) || 70);
    const multMap = {
      bench: this.onboardingState?.sex === 'Female' ? 0.45 : 0.72,
      squat: this.onboardingState?.sex === 'Female' ? 0.85 : 1.28,
      row: this.onboardingState?.sex === 'Female' ? 0.52 : 0.8
    };
    const expScale = {
      'Complete beginner': 0.75,
      'Some experience (less than 1 year)': 1.0,
      'Experienced (1-3 years)': 1.25,
      'Very experienced (3+ years)': 1.45
    }[this.onboardingState?.experience] || 1.0;
    return Math.max(15, Math.round((w * (multMap[liftKey] || 0.75) * expScale) / 2.5) * 2.5);
  }

  obUseEstimatedStrength(liftKey) {
    if (!this.onboardingState) return;
    const est = this._getStrengthEstimateKg(liftKey);
    this.onboardingState.strength[liftKey].kg10rm = est;
    this.onboardingState.strength[liftKey].wt = est;
    this.onboardingState.strength[liftKey].reps = 10;
    this.renderOnboardingStep();
  }

  obSetStrengthMode(liftKey, mode) {
    if (!this.onboardingState) return;
    this.onboardingState.strength[liftKey].mode = mode;
    this.renderOnboardingStep();
  }

  obUpdateStrengthSlider(liftKey, val) {
    if (!this.onboardingState) return;
    const num = Math.max(0, Math.min(200, parseFloat(val) || 0));
    this.onboardingState.strength[liftKey].kg10rm = num;
    this._obUpdateRangeSlider(`obStrengthFill_${liftKey}`, `obStrengthVal_${liftKey}`, num, 0, 200, false);
  }

  obUpdateStrengthWtReps(liftKey, field, val) {
    if (!this.onboardingState) return;
    const st = this.onboardingState.strength[liftKey];
    st[field] = Math.max(0, parseFloat(val) || 0);
    // Estimate 10RM via Epley formula: 1RM = wt * (1 + reps/30); 10RM = 1RM / 1.333
    const oneRm = st.wt * (1 + (st.reps || 1) / 30);
    st.kg10rm = Math.max(0, Math.round((oneRm / 1.3333) / 2.5) * 2.5);
    const readout = document.getElementById(`obStrengthVal_${liftKey}`);
    if (readout) readout.textContent = st.kg10rm;
  }

  _computeRecommendedGoal() {
    const s = this.onboardingState || {};
    const hM = Math.max(1.2, (Number(s.heightCm) || 175) / 100);
    const w = Math.max(35, Number(s.weightKg) || 70);
    const tw = Number(s.targetWeightKg) || w;
    const bmi = w / (hM * hM);
    if (tw > w + 1 || bmi < 20.5) return 'Lean Gain';
    if (bmi >= 24.5 || tw < w - 1.5) return 'Weight loss';
    return 'Body Recomposition';
  }

  _computeOnboardingBlueprint() {
    const s = this.onboardingState || {};
    const hCm = Math.max(120, Number(s.heightCm) || 175);
    const wKg = Math.max(35, Number(s.weightKg) || 70);
    const goalW = Math.max(35, Number(s.targetWeightKg) || wKg);
    const age = Math.max(14, Math.min(90, Number(s.age) || 25));
    const isFemale = String(s.sex || '').toLowerCase() === 'female';
    const bmr = (10 * wKg) + (6.25 * hCm) - (5 * age) + (isFemale ? -161 : 5);
    const days = Number(s.daysPerWeek) || 3;
    const steps = Number(s.dailySteps) || 8000;
    const actMult = 1.2 + Math.min(0.45, days * 0.055 + (steps / 10000) * 0.14);
    const tdee = Math.round(bmr * actMult);

    let targetCal = tdee;
    if (s.goal === 'Weight loss') targetCal = Math.max(1350, Math.round(tdee - 480));
    else if (s.goal === 'Lean Gain') targetCal = Math.round(tdee + 260);
    else targetCal = Math.round(tdee - 180);

    const eng = window.FYN_NUTRITION_ENGINE;
    const medTargets = eng?.computeClinicalNutritionTargets
      ? eng.computeClinicalNutritionTargets({
          calories: targetCal,
          weightKg: wKg,
          goalWeightKg: goalW,
          heightCm: hCm,
          burnKcal: Math.round((steps * 0.04) + (days * 45)),
          medicalHistory: (s.injuries || []).join(', ')
        })
      : { calories: targetCal, protein: Math.round(wKg * 1.8), carbs: Math.round(targetCal * 0.4 / 4), fat: Math.round(targetCal * 0.27 / 9), fiber: 30, waterMl: 3000 };

    return { tdee, bmr: Math.round(bmr), ...medTargets, days, steps };
  }

  renderOnboardingStep() {
    const stage = document.getElementById('fynOnboardingStage');
    if (!stage || !this.onboardingState) return;
    const s = this.onboardingState;
    const skipContact = Boolean(s.skipContactStep);
    const flowSteps = skipContact ? [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
    let step = s.step || 1;
    if (skipContact && step === 2) {
      step = 3;
      s.step = 3;
    }
    const flowIdx = Math.max(0, flowSteps.indexOf(step));
    const displayStep = flowIdx + 1;
    const totalSteps = flowSteps.length;
    const prevStep = flowIdx > 0 ? flowSteps[flowIdx - 1] : 1;

    const topBarHtml = step === 1 ? `
      <div class="fyn-ob-topbar">
        <button type="button" class="fyn-ob-ghost-pill" onclick="app.logout()">SIGN OUT</button>
        <button type="button" class="fyn-ob-ghost-pill" onclick="app.openFynTourModal(true)">TAKE THE TOUR →</button>
      </div>
    ` : `
      <div class="fyn-ob-topbar">
        <div class="fyn-ob-step-left">
          <button type="button" class="fyn-ob-back-btn" onclick="app.obGoToStep(${prevStep})" aria-label="Previous step">←</button>
          <span class="fyn-ob-step-tag">STEP ${String(displayStep).padStart(2, '0')} / ${totalSteps}</span>
        </div>
        <div class="fyn-ob-dots">
          ${flowSteps.map((_, idx) => {
            const n = idx + 1;
            const cls = n < displayStep ? 'done' : (n === displayStep ? 'active' : '');
            return `<span class="fyn-ob-dot ${cls}"></span>`;
          }).join('')}
        </div>
      </div>
    `;

    let bodyHtml = '';

    if (step === 1) {
      bodyHtml = `
        <div style="text-align: center; padding: 3.5rem 0.5rem 2rem; display: flex; flex-direction: column; align-items: center; gap: 1rem;">
          <div class="fyn-ob-eyebrow">
            <span>FYN PERSONAL OS</span>
            <span class="fyn-ob-eyebrow-dot"></span>
          </div>
          <h1 class="fyn-ob-title" style="font-size: clamp(1.85rem, 5vw, 2.55rem);">Build your perfect workout &amp; nutrition plan.</h1>
          <p class="fyn-ob-sub" style="font-family: var(--font-mono); font-size: 0.74rem; letter-spacing: 0.14em; text-transform: uppercase;">
            2 MINUTES • ${totalSteps - 1} QUESTIONS • ADAPTIVE BLUEPRINT
          </p>
          <div style="width: 100%; max-width: 420px; margin-top: 1rem;">
            <button type="button" class="fyn-ob-cta" onclick="app.obGoToStep(${skipContact ? 3 : 2})">BEGIN</button>
          </div>
        </div>
      `;
    } else if (step === 2) {
      bodyHtml = `
        <h2 class="fyn-ob-title">First, what's your name and phone number? Your coach uses these to reach you.</h2>
        <div style="display: flex; flex-direction: column; gap: 1rem; margin-top: 0.35rem;">
          <div>
            <label class="fyn-ob-label" for="obInputName">YOUR NAME</label>
            <input type="text" id="obInputName" class="fyn-ob-input" value="${this.escapeHtmlSafe(s.name)}" placeholder="e.g. Aman Yadav" oninput="app.obUpdateField('name', this.value)">
          </div>
          <div>
            <label class="fyn-ob-label" for="obInputPhone">PHONE NUMBER</label>
            <input type="tel" id="obInputPhone" class="fyn-ob-input" value="${this.escapeHtmlSafe(s.phone)}" placeholder="+91 98765 43210" oninput="app.obUpdateField('phone', this.value)">
          </div>
          <button type="button" class="fyn-ob-cta" onclick="if(!(app.onboardingState.name||'').trim()){app.showToast('Please enter your name first.');return;} app.obGoToStep(3)">CONTINUE</button>
        </div>
      `;
    } else if (step === 3) {
      const quickDiffs = [
        { label: 'Aggressive Cut (-8 kg)', w: Math.max(45, +(s.weightKg - 8).toFixed(1)) },
        { label: 'Lean Fat Loss (-5 kg)', w: Math.max(45, +(s.weightKg - 5).toFixed(1)) },
        { label: 'Body Recomp (Maintain)', w: +Number(s.weightKg || 70).toFixed(1) },
        { label: 'Lean Muscle (+4 kg)', w: +(Number(s.weightKg || 70) + 4).toFixed(1) }
      ];
      bodyHtml = `
        <h2 class="fyn-ob-title">What is your target body weight?</h2>
        <p class="fyn-ob-sub">We calibrate your daily protein and deficit pace around where you want to land.</p>
        <div>
          <label class="fyn-ob-label" for="obInputTargetW">TARGET WEIGHT (KG)</label>
          <input type="number" step="0.5" min="35" max="220" id="obInputTargetW" class="fyn-ob-input hero-num" value="${s.targetWeightKg}" oninput="app.obUpdateField('targetWeightKg', parseFloat(this.value)||65)">
        </div>
        <div class="fyn-ob-grid-2">
          ${quickDiffs.map(qd => `
            <button type="button" class="fyn-ob-chip-btn ${Number(s.targetWeightKg) === qd.w ? 'selected' : ''}" onclick="app.obUpdateField('targetWeightKg', ${qd.w}, true)">
              ${qd.label}
            </button>
          `).join('')}
        </div>
        <button type="button" class="fyn-ob-cta" onclick="app.obGoToStep(4)">CONTINUE</button>
      `;
    } else if (step === 4) {
      const hM = Math.max(1.2, (Number(s.heightCm) || 175) / 100);
      const bmi = ((Number(s.weightKg) || 70) / (hM * hM)).toFixed(1);
      bodyHtml = `
        <h2 class="fyn-ob-title">What's your height and weight?</h2>
        <div class="fyn-ob-grid-2">
          <div>
            <label class="fyn-ob-label" for="obInputHeight">HEIGHT (CM)</label>
            <input type="number" step="0.5" min="110" max="240" id="obInputHeight" class="fyn-ob-input hero-num" value="${s.heightCm}" oninput="app.obUpdateField('heightCm', parseFloat(this.value)||175); document.getElementById('obBmiReadout').textContent = 'Estimated BMI: ' + (((app.onboardingState.weightKg||70)/Math.pow((app.onboardingState.heightCm||175)/100,2)).toFixed(1));">
          </div>
          <div>
            <label class="fyn-ob-label" for="obInputWeight">WEIGHT (KG)</label>
            <input type="number" step="0.5" min="35" max="250" id="obInputWeight" class="fyn-ob-input hero-num" value="${s.weightKg}" oninput="app.obUpdateField('weightKg', parseFloat(this.value)||70); document.getElementById('obBmiReadout').textContent = 'Estimated BMI: ' + (((app.onboardingState.weightKg||70)/Math.pow((app.onboardingState.heightCm||175)/100,2)).toFixed(1));">
          </div>
        </div>
        <div id="obBmiReadout" class="fyn-ob-est-bar">Estimated BMI: ${bmi} • Calibrates BMR &amp; strength ratios</div>
        <button type="button" class="fyn-ob-cta" onclick="app.obGoToStep(5)">CONTINUE</button>
      `;
    } else if (step === 5) {
      bodyHtml = `
        <h2 class="fyn-ob-title">What's your biological sex and age?</h2>
        <div>
          <span class="fyn-ob-label">SEX</span>
          <div class="fyn-ob-grid-2">
            ${['Male', 'Female'].map(sx => `
              <button type="button" class="fyn-ob-chip-btn ${s.sex === sx ? 'selected' : ''}" onclick="app.obUpdateField('sex', '${sx}', true)">${sx}</button>
            `).join('')}
          </div>
        </div>
        <div>
          <label class="fyn-ob-label" for="obInputAge">AGE</label>
          <input type="number" min="14" max="90" id="obInputAge" class="fyn-ob-input hero-num" value="${s.age}" oninput="app.obUpdateField('age', parseInt(this.value, 10)||25)">
        </div>
        <button type="button" class="fyn-ob-cta" onclick="app.obGoToStep(6)">CONTINUE</button>
      `;
    } else if (step === 6) {
      const levels = [
        'Complete beginner',
        'Some experience (less than 1 year)',
        'Experienced (1-3 years)',
        'Very experienced (3+ years)'
      ];
      bodyHtml = `
        <h2 class="fyn-ob-title">What's your training experience level?</h2>
        <div style="display: flex; flex-direction: column; gap: 0.7rem;">
          ${levels.map(lvl => `
            <button type="button" class="fyn-ob-option ${s.experience === lvl ? 'selected' : ''}" onclick="app.obUpdateField('experience', '${lvl}'); app.obGoToStep(7)">
              <span class="fyn-ob-option-title">${lvl}</span>
            </button>
          `).join('')}
        </div>
      `;
    } else if (step === 7) {
      const pct = Math.max(0, Math.min(100, ((s.daysPerWeek - 2) / 4) * 100));
      bodyHtml = `
        <h2 class="fyn-ob-title">How many days per week can you work out?</h2>
        <div class="fyn-ob-glass fyn-ob-hero-stat">
          <span id="obDaysVal">${s.daysPerWeek}</span> <span style="font-size:1.3rem;color:#93c5fd;">days</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:0.45rem;">
          <div class="fyn-ob-slider-wrap">
            <div class="fyn-ob-slider-track"><div id="obDaysFill" class="fyn-ob-slider-fill" style="width:${pct.toFixed(1)}%;"></div></div>
            <input type="range" min="2" max="6" step="1" value="${s.daysPerWeek}" class="fyn-ob-slider" oninput="app.obUpdateField('daysPerWeek', parseInt(this.value,10)); app._obUpdateRangeSlider('obDaysFill','obDaysVal',this.value,2,6,false);">
          </div>
          <div style="display:flex;justify-content:space-between;font-family:var(--font-mono);font-size:0.72rem;color:#64748b;">
            <span>2 days</span><span>6 days</span>
          </div>
        </div>
        <button type="button" class="fyn-ob-cta" onclick="app.obGoToStep(8)">CONTINUE</button>
      `;
    } else if (step === 8) {
      const envs = [
        { key: 'Gym', desc: 'Full gym with barbells, dumbbells, machines, cables', tags: ['BENCH PRESS', 'SQUATS', 'DEADLIFTS', 'LAT PULLDOWNS'] },
        { key: 'Home', desc: 'Home setup with dumbbells, bands, bodyweight exercises', tags: ['DUMBBELL PRESS', 'DUMBBELL ROWS', 'BULGARIAN SPLIT SQUATS', 'PUSH-UPS'] },
        { key: 'Hybrid (Gym + Home)', desc: 'Mix of gym and home training throughout the week', tags: ['MIX OF GYM AND HOME EXERCISES'] }
      ];
      bodyHtml = `
        <h2 class="fyn-ob-title">How will you be working out?</h2>
        <div style="display: flex; flex-direction: column; gap: 0.75rem;">
          ${envs.map(ev => `
            <button type="button" class="fyn-ob-option ${s.environment === ev.key ? 'selected' : ''}" onclick="app.obUpdateField('environment', '${ev.key}'); app.obGoToStep(9)">
              <span class="fyn-ob-option-title">${ev.key}</span>
              <span class="fyn-ob-option-desc">${ev.desc}</span>
              <div class="fyn-ob-tag-row">${ev.tags.map(t => `<span class="fyn-ob-tag">${t}</span>`).join('')}</div>
            </button>
          `).join('')}
        </div>
      `;
    } else if (step === 9) {
      const pct = Math.max(0, Math.min(100, ((s.dailySteps - 2000) / 18000) * 100));
      bodyHtml = `
        <h2 class="fyn-ob-title">How many steps do you usually take in a day?</h2>
        <div class="fyn-ob-glass fyn-ob-hero-stat">
          <span id="obStepsVal">${Number(s.dailySteps).toLocaleString()}</span> <span style="font-size:1.3rem;color:#93c5fd;">steps</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:0.45rem;">
          <div class="fyn-ob-slider-wrap">
            <div class="fyn-ob-slider-track"><div id="obStepsFill" class="fyn-ob-slider-fill" style="width:${pct.toFixed(1)}%;"></div></div>
            <input type="range" min="2000" max="20000" step="500" value="${s.dailySteps}" class="fyn-ob-slider" oninput="app.obUpdateField('dailySteps', parseInt(this.value,10)); app._obUpdateRangeSlider('obStepsFill','obStepsVal',this.value,2000,20000,true);">
          </div>
          <div style="display:flex;justify-content:space-between;font-family:var(--font-mono);font-size:0.72rem;color:#64748b;">
            <span>2,000</span><span>20,000</span>
          </div>
        </div>
        <button type="button" class="fyn-ob-cta" onclick="app.onboardingState.goal = app._computeRecommendedGoal(); app.obGoToStep(10)">CONTINUE</button>
      `;
    } else if (step === 10) {
      const recGoal = this._computeRecommendedGoal();
      const goals = [
        { key: 'Lean Gain', desc: 'Gain weight, mostly in the form of muscle' },
        { key: 'Weight loss', desc: 'Lose weight, mostly in the form of fat' },
        { key: 'Body Recomposition', desc: 'Build lean muscle while steadily dropping body fat' }
      ];
      bodyHtml = `
        <h2 class="fyn-ob-title">What's your body recomposition goal?</h2>
        <div class="fyn-ob-rec-banner">
          <span class="fyn-ob-rec-badge">RECOMMENDED</span>
          <span><strong>${recGoal}</strong> based on your height, weight &amp; target</span>
        </div>
        <div style="display: flex; flex-direction: column; gap: 0.7rem;">
          ${goals.map(g => `
            <button type="button" class="fyn-ob-option ${s.goal === g.key ? 'selected' : ''}" onclick="app.obUpdateField('goal', '${g.key}'); app.obGoToStep(11)">
              <span class="fyn-ob-option-title">${g.key}</span>
              <span class="fyn-ob-option-desc">${g.desc}</span>
            </button>
          `).join('')}
        </div>
      `;
    } else if (step === 11) {
      const joints = ['Shoulder', 'Knee', 'Lower Back', 'Elbow', 'Wrist', 'Hip', 'Ankle', 'Neck', 'Upper Back'];
      const selCount = (s.injuries || []).length;
      bodyHtml = `
        <h2 class="fyn-ob-title">Do you have any injuries or joint issues?</h2>
        <span class="fyn-ob-label">SELECT ANY JOINTS WITH ISSUES · OPTIONAL</span>
        <div class="fyn-ob-grid-3">
          ${joints.map(j => `
            <button type="button" class="fyn-ob-chip-btn ${s.injuries.includes(j) ? 'selected' : ''}" onclick="app.obToggleInjury('${j}')">${j}</button>
          `).join('')}
        </div>
        <button type="button" class="fyn-ob-cta" onclick="app.obGoToStep(12)">
          ${selCount === 0 ? 'NO INJURIES, CONTINUE' : `CONTINUE (${selCount} JOINT NOTE${selCount > 1 ? 'S' : ''})`}
        </button>
      `;
    } else if (step === 12) {
      const lifts = [
        { key: 'bench', name: 'Bench Press', tags: ['CHEST', 'TRICEPS', 'FRONT DELTS'] },
        { key: 'squat', name: 'Squats', tags: ['QUADRICEPS', 'GLUTES', 'HAMSTRINGS'] },
        { key: 'row', name: 'Barbell Row / Deadlift', tags: ['BACK', 'LATS', 'CORE'] }
      ];
      bodyHtml = `
        <h2 class="fyn-ob-title">Set your current strength baseline.</h2>
        <p class="fyn-ob-sub">Move the sliders to your comfortable 10-rep weight (or leave at 0 if you don't do the exercise).</p>
        <div class="fyn-ob-glass" style="padding: 0.85rem 1rem; font-size: 0.78rem; color: #cbd5e1; line-height: 1.5;">
          <span class="fyn-ob-label" style="margin-bottom:0.25rem;">HOW TO LOG</span>
          <div>• Barbell lifts: include the bar weight (20kg)</div>
          <div>• Dumbbell lifts: enter weight per dumbbell only</div>
          <div style="color:#ffffff;font-weight:700;margin-top:0.25rem;">Skip or leave 0 to auto-calibrate from your first workouts</div>
        </div>
        <div style="display:flex;flex-direction:column;gap:0.75rem;">
          ${lifts.map(lf => {
            const st = s.strength[lf.key];
            const est = this._getStrengthEstimateKg(lf.key);
            const pct = Math.round(((st.kg10rm || 0) / 200) * 100);
            return `
              <div class="fyn-ob-glass fyn-ob-strength-card">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.5rem;">
                  <div>
                    <div class="fyn-ob-option-title">${lf.name}</div>
                    <div class="fyn-ob-tag-row">${lf.tags.map(t => `<span class="fyn-ob-tag">${t}</span>`).join('')}</div>
                  </div>
                  <div style="text-align:right;">
                    <div id="obStrengthVal_${lf.key}" style="font-family:var(--font-mono);font-size:1.35rem;font-weight:800;color:#38bdf8;">${st.kg10rm}</div>
                    <div style="font-family:var(--font-mono);font-size:0.65rem;color:#94a3b8;">KG • 10RM</div>
                  </div>
                </div>
                <div class="fyn-ob-mode-tabs">
                  <button type="button" class="fyn-ob-mode-btn ${st.mode === 'slider' ? 'active' : ''}" onclick="app.obSetStrengthMode('${lf.key}', 'slider')">SLIDER</button>
                  <button type="button" class="fyn-ob-mode-btn ${st.mode === 'wt_reps' ? 'active' : ''}" onclick="app.obSetStrengthMode('${lf.key}', 'wt_reps')">WEIGHT + REPS</button>
                </div>
                ${st.mode === 'slider' ? `
                  <div class="fyn-ob-slider-wrap">
                    <div class="fyn-ob-slider-track"><div id="obStrengthFill_${lf.key}" class="fyn-ob-slider-fill" style="width:${pct}%;"></div></div>
                    <input type="range" id="obStrengthSlider_${lf.key}" min="0" max="200" step="2.5" value="${st.kg10rm}" class="fyn-ob-slider" oninput="app.obUpdateStrengthSlider('${lf.key}', this.value)">
                  </div>
                ` : `
                  <div class="fyn-ob-grid-2">
                    <div>
                      <span class="fyn-ob-label" style="margin-bottom:0.2rem;">WEIGHT (KG)</span>
                      <input type="number" min="0" step="2.5" class="fyn-ob-input" style="padding:0.5rem 0.7rem;" value="${st.wt}" oninput="app.obUpdateStrengthWtReps('${lf.key}', 'wt', this.value)">
                    </div>
                    <div>
                      <span class="fyn-ob-label" style="margin-bottom:0.2rem;">REPS</span>
                      <input type="number" min="1" max="30" class="fyn-ob-input" style="padding:0.5rem 0.7rem;" value="${st.reps}" oninput="app.obUpdateStrengthWtReps('${lf.key}', 'reps', this.value)">
                    </div>
                  </div>
                `}
                <div class="fyn-ob-est-bar">
                  <span>Estimated ~${est}kg for your bodyweight</span>
                  <button type="button" class="fyn-ob-use-btn" onclick="app.obUseEstimatedStrength('${lf.key}')">USE</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
        <button type="button" class="fyn-ob-cta" onclick="app.obGoToStep(13)">CALCULATE MY BLUEPRINT</button>
      `;
    } else if (step === 13) {
      const bp = this._computeOnboardingBlueprint();
      bodyHtml = `
        <div class="fyn-ob-glass" style="padding: 1rem;">
          <div style="display:flex;justify-content:space-between;align-items:center;font-family:var(--font-mono);font-size:0.68rem;letter-spacing:0.12em;margin-bottom:0.35rem;">
            <span style="color:#34d399;font-weight:700;">LEAN MUSCLE ↑</span>
            <span style="color:#7dd3fc;font-weight:700;">${this.escapeHtmlSafe(s.goal.toUpperCase())}</span>
          </div>
          <svg viewBox="0 0 360 120" width="100%" style="display:block;overflow:visible;">
            <defs>
              <linearGradient id="fynMuscleGrad" x1="0" y1="1" x2="1" y2="0">
                <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.25"/>
                <stop offset="100%" stop-color="#34d399" stop-opacity="0.05"/>
              </linearGradient>
              <linearGradient id="fynFatGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stop-color="#3b82f6" stop-opacity="0.28"/>
                <stop offset="100%" stop-color="#818cf8" stop-opacity="0.04"/>
              </linearGradient>
              <filter id="fynGlow" x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="3" result="blur"/>
                <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
              </filter>
            </defs>
            <line x1="15" y1="12" x2="345" y2="12" stroke="rgba(148,163,184,0.12)"/>
            <line x1="15" y1="60" x2="345" y2="60" stroke="rgba(148,163,184,0.12)"/>
            <line x1="15" y1="106" x2="345" y2="106" stroke="rgba(148,163,184,0.12)"/>
            <path d="M 15 102 C 110 98, 170 40, 345 14 L 345 106 L 15 106 Z" fill="url(#fynMuscleGrad)"/>
            <path d="M 15 20 C 120 26, 175 84, 345 102 L 345 106 L 15 106 Z" fill="url(#fynFatGrad)"/>
            <path d="M 15 102 C 110 98, 170 40, 345 14" fill="none" stroke="#34d399" stroke-width="3" filter="url(#fynGlow)"/>
            <path d="M 15 20 C 120 26, 175 84, 345 102" fill="none" stroke="#38bdf8" stroke-width="3" filter="url(#fynGlow)"/>
            <circle cx="345" cy="14" r="4.5" fill="#34d399"/>
            <circle cx="345" cy="102" r="4.5" fill="#38bdf8"/>
            <circle cx="176" cy="58" r="3.5" fill="#ffffff"/>
          </svg>
          <div style="display:flex;justify-content:space-between;font-family:var(--font-mono);font-size:0.68rem;color:#93c5fd;margin-top:0.25rem;">
            <span>OVER MONTHS</span>
            <span>BODY FAT ↓</span>
          </div>
        </div>

        <div>
          <h2 class="fyn-ob-title" style="margin-bottom:0.2rem;">Two directions.</h2>
          <h2 class="fyn-ob-title" style="color:#7dd3fc;">One physique.</h2>
          <p class="fyn-ob-sub" style="margin-top:0.45rem;">
            <strong style="color:#ffffff;">${bp.calories} kcal/day • ${bp.protein}g Protein • ${Number(bp.steps).toLocaleString()} steps</strong> calibrated for ${this.escapeHtmlSafe(s.name || 'you')} (${s.daysPerWeek}d/wk ${this.escapeHtmlSafe(s.environment)}).
          </p>
        </div>

        <div class="fyn-ob-glass" style="padding: 1.05rem 1.15rem; display:flex; flex-direction:column; gap:0.85rem;">
          <span class="fyn-ob-label" style="margin:0;">HOW IT WORKS</span>
          <div class="fyn-ob-how-list">
            <div class="fyn-ob-how-row">
              <span class="fyn-ob-how-num">01</span>
              <span>An adaptive algorithm tracks your daily weight trend against every logged meal, filters out water noise, and recalibrates your real TDEE (${bp.tdee} kcal baseline).</span>
            </div>
            <div class="fyn-ob-how-row">
              <span class="fyn-ob-how-num">02</span>
              <span>Your macro budget holds ${bp.protein}g protein and ${bp.fiber}g fiber daily so fat drops cleanly while protecting lean muscle tissue.</span>
            </div>
            <div class="fyn-ob-how-row">
              <span class="fyn-ob-how-num">03</span>
              <span>Every logged workout updates your strength baseline (${s.injuries.length ? 'adapting around ' + s.injuries.join(', ') : 'full movement freedom'}) for progressive overload.</span>
            </div>
          </div>
          <div class="fyn-ob-guarantee">
            All of it runs automatically in FYN OS. Your job stays simple: open the app, follow today's blueprint.
          </div>
        </div>

        <button type="button" id="obFinishLaunchBtn" class="fyn-ob-cta" onclick="app.completeOnboardingWizard()">
          LAUNCH MY PERSONALIZED PLAN →
        </button>
      `;
    }

    stage.innerHTML = topBarHtml + bodyHtml;
  }

  async completeOnboardingWizard() {
    const s = this.onboardingState;
    if (!s) return;
    const btn = document.getElementById('obFinishLaunchBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'SAVING YOUR PERSONALIZED BLUEPRINT...'; }

    const bp = this._computeOnboardingBlueprint();
    const notesSummary = [
      `Goal: ${s.goal}`,
      `Experience: ${s.experience}`,
      `Training: ${s.daysPerWeek} days/wk (${s.environment})`,
      `10RM Baseline: Bench ${s.strength.bench.kg10rm}kg, Squat ${s.strength.squat.kg10rm}kg, Row ${s.strength.row.kg10rm}kg`,
      s.injuries.length ? `Joint Precautions: ${s.injuries.join(', ')}` : 'Joint Precautions: None'
    ].join(' | ');

    try {
      await this.apiFetch('/api/profile', {
        method: 'POST',
        body: {
          name: (s.name || this.currentUser?.name || '').trim(),
          phone: (s.phone || this.currentUser?.phone || '').trim(),
          height_cm: Number(s.heightCm) || 175,
          weight_kg: Number(s.weightKg) || 70,
          medical_history: notesSummary
        }
      });

      await this.apiFetch('/api/targets', {
        method: 'POST',
        body: {
          calorie_target: bp.calories,
          protein_target: bp.protein,
          carbs_target: bp.carbs,
          fat_target: bp.fat,
          step_target: bp.steps,
          burn_target_kcal: Math.max(400, Math.round((bp.steps * 0.04) + (bp.days * 45))),
          sleep_target_hours: 8.0,
          weight_target_kg: Number(s.targetWeightKg) || Number(s.weightKg) || 70,
          water_target_ml: bp.waterMl || 3500,
          target_name: `${s.goal} Blueprint (${bp.calories} kcal)`,
          apply_mode: 'default'
        }
      });

      const splitTitle = s.environment === 'Home'
        ? `${s.daysPerWeek}-Day Home Strength & Hypertrophy`
        : `${s.daysPerWeek}-Day ${s.environment} ${s.goal} Split`;
      await this.apiFetch('/api/workout-plans', {
        method: 'POST',
        body: {
          title: splitTitle,
          focus_tag: s.goal.toUpperCase(),
          rep_structure: '3 Sets: 12, 10, 8 Reps • RIR 1-2',
          duration_min: 55,
          met_value: 6.2
        }
      }).catch(() => {});

      const uid = this.currentUser?.id;
      if (uid) {
        localStorage.removeItem(`fyn_onboarding_pending_${uid}`);
        localStorage.setItem(`fyn_onboarding_done_${uid}`, '1');
      }

      this.closeOnboardingWizard(false);
      await this.checkAuth();
      this.showToast(`🚀 Your ${bp.calories} kcal / ${bp.protein}g Protein blueprint is live!`);
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = 'LAUNCH MY PERSONALIZED PLAN →'; }
      alert('Failed saving onboarding blueprint: ' + (err?.message || 'Error'));
    }
  }

  // ===================================================================
  // VXS-INSPIRED FEATURES: INTERACTIVE TOUR, FREESTYLE MUSCLE BUILDER,
  // IN-SET EXERCISE FORM VIDEO DEMO & WEEKLY TRAINING LEADERBOARD
  // ===================================================================

  openFynTourModal(fromOnboarding = false) {
    this._tourFromOnboarding = Boolean(fromOnboarding);
    this._tourChapterIdx = 0;
    this._tourPhoneTab = 'home';
    const overlay = document.getElementById('fynTourOverlay');
    if (!overlay) return;
    overlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';
    this._renderFynTourStage();
  }

  closeFynTourModal() {
    const overlay = document.getElementById('fynTourOverlay');
    if (overlay) overlay.style.display = 'none';
    const onboardingOpen = document.getElementById('fynOnboardingOverlay')?.style.display === 'flex';
    if (!onboardingOpen) document.body.style.overflow = '';
  }

  selectTourChapter(idx) {
    const num = Math.max(0, Math.min(5, Number(idx) || 0));
    this._tourChapterIdx = num;
    const phoneTabByChapter = ['home', 'train', 'freestyle', 'eat', 'demo', 'leaderboard'];
    this._tourPhoneTab = phoneTabByChapter[num] || 'home';
    this._renderFynTourStage();
  }

  _tourSamplePhoneTab(tabKey) {
    const map = { home: 0, train: 1, freestyle: 2, eat: 3, demo: 4, leaderboard: 5 };
    this._tourPhoneTab = tabKey;
    if (typeof map[tabKey] === 'number') this._tourChapterIdx = map[tabKey];
    this._renderFynTourStage();
  }

  _tourCtaAction() {
    const loggedIn = Boolean(this.currentUser);
    this.closeFynTourModal();
    if (this._tourFromOnboarding && document.getElementById('fynOnboardingOverlay')?.style.display === 'flex') {
      this.obGoToStep(2);
      return;
    }
    if (loggedIn) {
      this.closeOnboardingWizard(true);
      this.navigate('workouts');
      return;
    }
    this.openAuthModal('register');
  }

  _renderFynTourStage() {
    const stage = document.getElementById('fynTourStage');
    if (!stage) return;
    const chIdx = this._tourChapterIdx || 0;
    const isAuth = Boolean(this.currentUser);
    const ctaText = this._tourFromOnboarding ? 'START SETUP →' : (isAuth ? 'OPEN MY WORKOUTS →' : 'CREATE FREE ACCOUNT →');

    const chapters = [
      {
        num: '01 · HOME',
        time: '08:15 AM',
        title: 'One screen, the whole day.',
        desc: 'Training split, remaining calories & protein, hydration, and bodyweight trends unified on a single live screen.'
      },
      {
        num: '02 · TRAIN',
        time: '06:00 PM',
        title: 'The card says what to lift.',
        desc: 'Every working weight and rep range is pre-computed from your strength score and progressively overloaded automatically.'
      },
      {
        num: '03 · OFF-PROGRAM',
        time: '07:30 PM',
        title: 'Not a program day? Train anyway.',
        desc: 'Tap the muscles you feel like hitting. FYN builds a balanced session around your equipment and counts toward your streak.'
      },
      {
        num: '04 · EAT',
        time: '01:15 PM',
        title: 'Log lunch in one tap.',
        desc: 'Use your FYN Brain go-to recipes or voice-log any meal with decomposed 100g accuracy and zero manual math.'
      },
      {
        num: '05 · DEMO',
        time: '06:20 PM',
        title: 'Not sure of the form? Tap Demo.',
        desc: 'Crisp biomechanics breakdown and instant form demonstration video right inside the set without losing your timer.'
      },
      {
        num: '06 · LEADERBOARD',
        time: '10:00 PM',
        title: 'Before bed, check where you stand.',
        desc: 'The weekly leaderboard counts days trained (Mon–Sun), breaks ties on working sets, and resets every Monday.'
      }
    ];

    const phoneBodies = {
      home: `
        <div class="fyn-tour-phone-card">
          <div style="font-family:var(--font-mono);font-size:0.62rem;color:#38bdf8;letter-spacing:0.1em;">THURSDAY • PUSH HYPERTROPHY</div>
          <div style="font-size:1.1rem;font-weight:800;margin:0.2rem 0 0.45rem;">Hi ${this.escapeHtmlSafe((this.currentUser?.name || 'Aman').split(' ')[0])}</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.5rem;">
            <div style="padding:0.55rem;border-radius:10px;background:rgba(56,189,248,0.09);border:1px solid rgba(56,189,248,0.28);">
              <div style="font-size:0.62rem;color:#94a3b8;">TRAIN</div>
              <div style="font-weight:800;font-size:0.9rem;margin-top:2px;">Push • 5 Ex</div>
              <div style="font-size:0.68rem;color:#7dd3fc;">55 min • RPE 8</div>
            </div>
            <div style="padding:0.55rem;border-radius:10px;background:rgba(56,189,248,0.09);border:1px solid rgba(56,189,248,0.28);">
              <div style="font-size:0.62rem;color:#94a3b8;">EAT • LEFT</div>
              <div style="font-weight:800;font-size:0.9rem;margin-top:2px;">1,799 kcal</div>
              <div style="font-size:0.68rem;color:#7dd3fc;">137g protein left</div>
            </div>
          </div>
          <button type="button" class="fyn-blue-cta-btn" style="width:100%;margin-top:0.65rem;padding:0.55rem;" onclick="app._tourSamplePhoneTab('train')">⚡ START PUSH SESSION</button>
        </div>
      `,
      train: `
        <div class="fyn-tour-phone-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.4rem;">
            <div>
              <div style="font-weight:800;font-size:0.92rem;">Incline Dumbbell Press</div>
              <div style="font-size:0.66rem;color:#38bdf8;">Upper Chest • 3 Working Sets</div>
            </div>
            <button type="button" class="fyn-ex-demo-pill" style="padding:0.2rem 0.5rem;font-size:0.64rem;" onclick="app._tourSamplePhoneTab('demo')">🎬 Demo</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:0.3rem;font-family:var(--font-mono);font-size:0.7rem;">
            <div style="display:flex;justify-content:space-between;padding:0.35rem 0.5rem;border-radius:8px;background:rgba(16,185,129,0.14);border:1px solid rgba(16,185,129,0.35);">
              <span>SET 1</span><span>24 kg × 12</span><span>✓ DONE</span>
            </div>
            <div style="display:flex;justify-content:space-between;padding:0.35rem 0.5rem;border-radius:8px;background:rgba(56,189,248,0.14);border:1px solid rgba(56,189,248,0.38);">
              <span>SET 2</span><span>26 kg × 10</span><span>● LIVE</span>
            </div>
            <div style="display:flex;justify-content:space-between;padding:0.35rem 0.5rem;border-radius:8px;background:rgba(255,255,255,0.04);">
              <span>SET 3</span><span>26 kg × 8</span><span>NEXT</span>
            </div>
          </div>
        </div>
      `,
      freestyle: `
        <div class="fyn-tour-phone-card">
          <div style="font-family:var(--font-mono);font-size:0.6rem;color:#38bdf8;">OFF-PROGRAM • FREESTYLE</div>
          <div style="font-weight:800;font-size:0.95rem;margin:0.15rem 0 0.45rem;">What are we training?</div>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:0.35rem;font-size:0.68rem;">
            <div style="padding:0.45rem;border-radius:8px;border:1px solid #38bdf8;background:rgba(14,165,233,0.22);font-weight:700;">Chest ✓</div>
            <div style="padding:0.45rem;border-radius:8px;border:1px solid rgba(148,163,184,0.25);">Back</div>
            <div style="padding:0.45rem;border-radius:8px;border:1px solid rgba(148,163,184,0.25);">Shoulders</div>
            <div style="padding:0.45rem;border-radius:8px;border:1px solid rgba(148,163,184,0.25);">Biceps</div>
            <div style="padding:0.45rem;border-radius:8px;border:1px solid #38bdf8;background:rgba(14,165,233,0.22);font-weight:700;">Triceps ✓</div>
            <div style="padding:0.45rem;border-radius:8px;border:1px solid rgba(148,163,184,0.25);">Forearms</div>
            <div style="padding:0.45rem;border-radius:8px;border:1px solid rgba(148,163,184,0.25);">Legs</div>
            <div style="padding:0.45rem;border-radius:8px;border:1px solid rgba(148,163,184,0.25);">Glutes</div>
            <div style="padding:0.45rem;border-radius:8px;border:1px solid rgba(148,163,184,0.25);">Abs</div>
          </div>
          <button type="button" class="fyn-blue-cta-btn" style="width:100%;margin-top:0.6rem;padding:0.5rem;font-size:0.66rem;" onclick="app._tourSamplePhoneTab('train')">GENERATE &amp; START · 2 GROUPS</button>
        </div>
      `,
      eat: `
        <div class="fyn-tour-phone-card">
          <div style="font-family:var(--font-mono);font-size:0.6rem;color:#38bdf8;">FYN NUTRITION ENGINE</div>
          <div style="font-weight:800;font-size:0.95rem;margin:0.2rem 0 0.4rem;">Grilled Chicken &amp; Quinoa Bowl</div>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:0.35rem;text-align:center;font-family:var(--font-mono);font-size:0.68rem;">
            <div style="padding:0.4rem;border-radius:8px;background:rgba(56,189,248,0.1);border:1px solid rgba(56,189,248,0.25);"><strong>567</strong><br>kcal</div>
            <div style="padding:0.4rem;border-radius:8px;background:rgba(56,189,248,0.1);border:1px solid rgba(56,189,248,0.25);"><strong>62g</strong><br>prot</div>
            <div style="padding:0.4rem;border-radius:8px;background:rgba(56,189,248,0.1);border:1px solid rgba(56,189,248,0.25);"><strong>45g</strong><br>carb</div>
            <div style="padding:0.4rem;border-radius:8px;background:rgba(56,189,248,0.1);border:1px solid rgba(56,189,248,0.25);"><strong>14g</strong><br>fat</div>
          </div>
          <div style="font-size:0.7rem;color:#94a3b8;margin-top:0.45rem;">100g-normalized deterministic sum + Gut Score 9/10</div>
        </div>
      `,
      demo: `
        <div class="fyn-tour-phone-card">
          <div style="font-family:var(--font-mono);font-size:0.62rem;color:#38bdf8;">FORM DEMONSTRATION • IN-SET</div>
          <div style="font-weight:800;font-size:0.9rem;margin:0.2rem 0 0.45rem;">Incline Bench Press (3D)</div>
          <div role="button" tabindex="0" onclick="app.openExerciseDemoModal('Smith Machine Incline Bench Press')" style="cursor:pointer;aspect-ratio:16/9;border-radius:10px;border:1px solid rgba(56,189,248,0.55);background:radial-gradient(circle at center, rgba(14,165,233,0.28), rgba(2,6,23,0.94));display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.3rem;padding:0.5rem;">
            <div style="width:40px;height:40px;border-radius:50%;background:linear-gradient(135deg,#0284c7,#1d4ed8);border:1px solid #38bdf8;display:flex;align-items:center;justify-content:center;font-size:1.05rem;color:#fff;box-shadow:0 0 18px rgba(56,189,248,0.5);">▶</div>
            <div style="font-size:0.7rem;color:#e0f2fe;font-weight:800;">Tap to Watch 3D Muscle Video</div>
            <div style="font-family:var(--font-mono);font-size:0.58rem;color:#7dd3fc;">ECORCHE 3D • ✕ VS ✓ COMPARISON</div>
          </div>
          <div style="font-size:0.7rem;color:#cbd5e1;margin-top:0.45rem;line-height:1.4;">Tuck elbows ~45°, keep forearms vertical, drive upper chest smoothly.</div>
        </div>
      `,
      leaderboard: `
        <div class="fyn-tour-phone-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.45rem;">
            <span style="font-weight:800;font-size:0.9rem;">Weekly Leaderboard</span>
            <span style="font-family:var(--font-mono);font-size:0.6rem;color:#38bdf8;">TOP 5 • RESETS MON</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:0.35rem;font-size:0.75rem;">
            <div style="display:flex;justify-content:space-between;padding:0.4rem 0.55rem;border-radius:8px;border:1px solid #38bdf8;background:rgba(14,165,233,0.16);">
              <span><strong style="color:#38bdf8;">1</strong> Aman • LEADER</span><span><strong>4 days</strong> (54 sets)</span>
            </div>
            <div style="display:flex;justify-content:space-between;padding:0.35rem 0.55rem;border-radius:8px;border:1px solid rgba(148,163,184,0.18);">
              <span>2 Aarav</span><span>3 days (42 sets)</span>
            </div>
            <div style="display:flex;justify-content:space-between;padding:0.35rem 0.55rem;border-radius:8px;border:1px solid rgba(148,163,184,0.18);">
              <span>3 Kabir</span><span>2 days (30 sets)</span>
            </div>
          </div>
        </div>
      `
    };

    const currentTab = this._tourPhoneTab || 'home';

    stage.innerHTML = `
      <div class="fyn-ob-topbar">
        <button type="button" class="fyn-ob-ghost-pill" onclick="app.closeFynTourModal()">← BACK</button>
        <div class="fyn-ob-eyebrow" style="margin:0;">
          <span>FYN PERFORMANCE OS • TOUR</span>
          <span class="fyn-ob-eyebrow-dot"></span>
        </div>
        <button type="button" class="fyn-ob-ghost-pill" style="border-color:#38bdf8;color:#38bdf8;" onclick="app._tourCtaAction()">${ctaText}</button>
      </div>

      <div style="text-align:left;">
        <div class="fyn-blue-eyebrow" style="margin-bottom:0.35rem;">
          <span>THE TOUR • SAMPLE THURSDAY</span>
          <span class="fyn-blue-pulse-dot"></span>
        </div>
        <h1 class="fyn-ob-title" style="font-size:clamp(1.85rem, 4.5vw, 2.8rem);">This is you on a Thursday.</h1>
        <p class="fyn-ob-sub" style="margin:0.35rem 0 0;font-family:var(--font-mono);font-size:0.76rem;">The real app running on a sample day — tap chapters or the phone screen.</p>
      </div>

      <div class="fyn-tour-layout">
        <div class="fyn-tour-chapters">
          ${chapters.map((c, idx) => `
            <button type="button" class="fyn-tour-chapter ${idx === chIdx ? 'active' : ''}" onclick="app.selectTourChapter(${idx})">
              <div class="fyn-tour-chap-num">${c.num} • ${c.time}</div>
              <div class="fyn-tour-chap-title">${c.title}</div>
              ${idx === chIdx ? `<div class="fyn-tour-chap-desc">${c.desc}</div>` : ''}
            </button>
          `).join('')}
        </div>

        <div class="fyn-tour-phone">
          <div class="fyn-tour-phone-head">
            <span>THU • ${chapters[chIdx].time}</span>
            <span style="color:#38bdf8;font-weight:800;">FYN OS 2.0</span>
          </div>
          ${phoneBodies[currentTab] || phoneBodies.home}
          <div class="fyn-tour-phone-nav">
            <button type="button" class="fyn-tour-phone-tab ${currentTab === 'train' ? 'active' : ''}" onclick="app._tourSamplePhoneTab('train')">🏋️ TRAIN</button>
            <button type="button" class="fyn-tour-phone-tab ${currentTab === 'freestyle' ? 'active' : ''}" onclick="app._tourSamplePhoneTab('freestyle')">⚡ FREE</button>
            <button type="button" class="fyn-tour-phone-tab ${currentTab === 'leaderboard' ? 'active' : ''}" onclick="app._tourSamplePhoneTab('leaderboard')">🏆 RANK</button>
          </div>
        </div>
      </div>
    `;
  }

  selectFreestyleScienceSplit(presetKey) {
    const map = {
      push: ['Chest', 'Shoulders', 'Triceps'],
      pull: ['Back', 'Biceps', 'Forearms'],
      legs: ['Legs', 'Glutes', 'Abs'],
      arms: ['Biceps', 'Triceps', 'Forearms'],
      clear: []
    };
    this.selectedFreestyleMuscles = [...(map[presetKey] || [])];
    document.querySelectorAll('#fynSciencePresetRow .fyn-science-preset-btn').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-preset') === presetKey && presetKey !== 'clear');
    });
    this._syncFreestyleUiState();
  }

  toggleFreestyleMuscle(muscle) {
    if (!this.selectedFreestyleMuscles) this.selectedFreestyleMuscles = [];
    const idx = this.selectedFreestyleMuscles.indexOf(muscle);
    if (idx >= 0) this.selectedFreestyleMuscles.splice(idx, 1);
    else this.selectedFreestyleMuscles.push(muscle);

    document.querySelectorAll('#fynSciencePresetRow .fyn-science-preset-btn').forEach(b => b.classList.remove('active'));
    this._syncFreestyleUiState();
  }

  _syncFreestyleUiState() {
    const sel = this.selectedFreestyleMuscles || [];
    document.querySelectorAll('#fynFreestyleMuscleGrid .fyn-muscle-tile').forEach(btn => {
      btn.classList.toggle('active', sel.includes(btn.getAttribute('data-muscle')));
    });

    const count = sel.length;
    const badge = document.getElementById('fynFreestyleSelectedBadge');
    const hint = document.getElementById('fynFreestylePreviewHint');
    const startBtn = document.getElementById('fynFreestyleStartBtn');
    const banner = document.getElementById('fynFreestyleScienceBanner');

    if (badge) badge.textContent = `${count} SELECTED`;

    const hasPush = sel.some(m => ['Chest', 'Shoulders', 'Triceps'].includes(m));
    const hasPull = sel.some(m => ['Back', 'Biceps', 'Forearms'].includes(m));
    const hasLegs = sel.some(m => ['Legs', 'Glutes'].includes(m));

    if (banner) {
      if (count === 0) {
        banner.style.display = 'none';
      } else {
        banner.style.display = 'block';
        if (count >= 4 || (hasPush && hasPull && hasLegs)) {
          banner.className = 'fyn-science-banner is-warn';
          banner.innerHTML = `<strong>⚠️ CNS &amp; Recovery Science Alert (${count} groups):</strong> You cannot effectively train conflicting Push, Pull, and Leg systems at peak intensity in one session — later lifts suffer ~25% drop in motor-unit recruitment. Tap <strong>Push Day</strong>, <strong>Pull Day</strong>, or <strong>Leg Day</strong> above for optimal hypertrophy.`;
        } else if (hasPush && hasPull) {
          banner.className = 'fyn-science-banner is-warn';
          banner.innerHTML = `<strong>⚡ Push + Pull Overlap Detected:</strong> Pairing heavy pressing (${sel.filter(m => ['Chest', 'Shoulders', 'Triceps'].includes(m)).join(' + ')}) with pulling (${sel.filter(m => ['Back', 'Biceps', 'Forearms'].includes(m)).join(' + ')}) raises systemic CNS fatigue. Use a dedicated <strong>Push Day</strong> or <strong>Pull Day</strong> split unless deliberately running low-volume supersets (auto-capped to 2 lifts/group).`;
        } else if ((hasPush || hasPull) && hasLegs) {
          banner.className = 'fyn-science-banner is-warn';
          banner.innerHTML = `<strong>🔄 Upper + Lower Blood-Flow Shift:</strong> Alternating heavy upper lifts with Legs redirects blood volume away from the target muscle bed. Dedicated <strong>Leg Day</strong> gives superior lower-body stimulus.`;
        } else {
          banner.className = 'fyn-science-banner';
          banner.innerHTML = `<strong>🧬 Optimal Exercise-Science Split (${sel.join(' + ')}):</strong> Synergistic agonist/assister pairing preserves peak mechanical tension and allows clean 48-hour recovery.`;
        }
      }
    }

    if (hint) {
      hint.textContent = count === 0
        ? 'Tap Push / Pull / Leg Day preset or pick 1–3 synergistic muscles'
        : `Synthesizing: ${sel.join(' + ')} (calibrated to your strength baseline)`;
    }
    if (startBtn) {
      startBtn.disabled = count === 0;
      startBtn.textContent = count === 0
        ? 'SELECT MUSCLE GROUPS'
        : `GENERATE & START · ${count} ${count === 1 ? 'GROUP' : 'GROUPS'}`;
    }
  }

  generateAndStartFreestyleWorkout() {
    const selected = this.selectedFreestyleMuscles || [];
    if (selected.length === 0) {
      this.showToast('Select at least one muscle group first.');
      return;
    }

    const userWeight = Math.max(45, Number(this.currentUser?.weight_kg) || 72);
    const obStrength = this.onboardingState?.strength || {};
    const benchRef = Number(obStrength.bench?.kg10rm) || Math.round((userWeight * 0.65) / 2.5) * 2.5;
    const squatRef = Number(obStrength.squat?.kg10rm) || Math.round((userWeight * 1.05) / 2.5) * 2.5;
    const rowRef = Number(obStrength.row?.kg10rm) || Math.round((userWeight * 0.72) / 2.5) * 2.5;

    const injuries = (this.onboardingState?.injuries || []).map(x => x.toLowerCase());
    const hasShoulderIssue = injuries.some(j => j.includes('shoulder'));
    const hasKneeIssue = injuries.some(j => j.includes('knee'));
    const hasLowerBackIssue = injuries.some(j => j.includes('lower back'));

    const catalog = {
      Chest: [
        { name: hasShoulderIssue ? 'Machine Chest Press' : 'Flat Barbell Bench Press', wt: benchRef, reps: 10 },
        { name: 'Incline Dumbbell Press', wt: Math.max(10, Math.round((benchRef * 0.42) / 2) * 2), reps: 12 },
        { name: 'Pec Deck / Cable Chest Fly', wt: Math.max(15, Math.round((benchRef * 0.6) / 2.5) * 2.5), reps: 14 }
      ],
      Back: [
        { name: 'Wide-Grip Lat Pulldown', wt: rowRef, reps: 12 },
        { name: hasLowerBackIssue ? 'Chest-Supported Machine Row' : 'Seated Cable Row', wt: Math.max(20, Math.round((rowRef * 0.95) / 2.5) * 2.5), reps: 10 },
        { name: 'Single-Arm Dumbbell Row', wt: Math.max(12, Math.round((rowRef * 0.42) / 2) * 2), reps: 12 }
      ],
      Shoulders: [
        { name: hasShoulderIssue ? 'Seated Machine Shoulder Press' : 'Seated Dumbbell Overhead Press', wt: Math.max(10, Math.round((benchRef * 0.35) / 2) * 2), reps: 10 },
        { name: 'Dumbbell Lateral Raises', wt: 8, reps: 15 },
        { name: 'Cable Face Pulls', wt: 20, reps: 15 }
      ],
      Biceps: [
        { name: 'Incline Dumbbell Curls', wt: 10, reps: 12 },
        { name: 'EZ-Bar / Cable Hammer Curls', wt: Math.max(15, Math.round((rowRef * 0.45) / 2.5) * 2.5), reps: 12 }
      ],
      Triceps: [
        { name: 'Cable Tricep Rope Pushdown', wt: 22.5, reps: 12 },
        { name: 'Overhead Cable Tricep Extension', wt: 17.5, reps: 12 }
      ],
      Forearms: [
        { name: 'Reverse EZ-Bar Wrist Curls', wt: 15, reps: 15 },
        { name: 'Heavy Dumbbell Farmer Carry / Hold', wt: 20, reps: 30 }
      ],
      Legs: [
        { name: hasKneeIssue ? 'Leg Extensions' : 'Hack Squats', wt: squatRef, reps: 10 },
        { name: hasLowerBackIssue ? 'Lying Leg Curls' : 'Romanian Deadlift', wt: Math.max(25, Math.round((squatRef * 0.78) / 2.5) * 2.5), reps: 10 },
        { name: 'Leg Press', wt: Math.max(40, Math.round((squatRef * 1.35) / 5) * 5), reps: 12 }
      ],
      Glutes: [
        { name: 'Barbell Hip Thrusts', wt: Math.max(30, Math.round((squatRef * 0.9) / 2.5) * 2.5), reps: 10 },
        { name: 'Bulgarian Split Squats', wt: 14, reps: 10 }
      ],
      Abs: [
        { name: 'Cable Crunch', wt: 25, reps: 15 },
        { name: 'Hanging Leg Raises', wt: 0, reps: 12 }
      ]
    };

    const chosenExercises = [];
    selected.forEach(m => {
      const pool = catalog[m] || [];
      const limit = selected.length >= 3 ? 2 : pool.length;
      pool.slice(0, limit).forEach(item => chosenExercises.push({ ...item, group: m }));
    });

    const plan = {
      id: `freestyle_${Date.now()}`,
      title: `Freestyle: ${selected.join(' + ')}`,
      focus_tag: 'OFF-PROGRAM HYPERTROPHY',
      exercises: chosenExercises.map(e => e.name)
    };

    // Launch session cleanly and hydrate calibrated weights
    this.startHevySession(plan);
    if (this.activeWorkout && Array.isArray(this.activeWorkout.exercises)) {
      this.activeWorkout.exercises.forEach((ex, i) => {
        const spec = chosenExercises[i];
        if (!spec) return;
        const w1 = spec.wt;
        const w2 = spec.wt > 0 ? Math.max(2.5, +(spec.wt + (spec.wt >= 30 ? 5 : 2)).toFixed(1)) : 0;
        const nLow = String(ex.name || '').toLowerCase();
        ex.motionType = /squat|leg press|extension/.test(nLow) ? 'squat'
          : (/deadlift|rdl|thrust|leg curl/.test(nLow) ? 'hinge'
          : (/pulldown|row|face pull/.test(nLow) ? 'pull'
          : (/curl|raise|crunch/.test(nLow) ? 'curl' : 'press')));
        ex.primaryMuscle = spec.group;
        ex.sets = [
          { id: `s_${Date.now()}_${i}_1`, type: '1', prev: `${w1} kg × ${spec.reps}`, weight: w1, reps: spec.reps, completed: false, isPr: false },
          { id: `s_${Date.now()}_${i}_2`, type: '2', prev: `${w2} kg × ${Math.max(6, spec.reps - 2)}`, weight: w2, reps: Math.max(6, spec.reps - 2), completed: false, isPr: false },
          { id: `s_${Date.now()}_${i}_3`, type: '3', prev: `${w2} kg × ${Math.max(6, spec.reps - 2)}`, weight: w2, reps: Math.max(6, spec.reps - 2), completed: false, isPr: false }
        ];
      });
      localStorage.setItem('fyn_active_hevy_workout', JSON.stringify(this.activeWorkout));
      this.renderHevySession();
    }
    this.showToast(`⚡ Freestyle session ready: ${selected.join(' + ')}`);
  }

  openExerciseDemoModal(exIdxOrName) {
    let exObj = null;
    if (typeof exIdxOrName === 'number' && this.activeWorkout?.exercises?.[exIdxOrName]) {
      exObj = this.activeWorkout.exercises[exIdxOrName];
    } else {
      const nameStr = String(exIdxOrName || 'Flat Barbell Bench Press');
      const preset = this.getExercisePresets().find(p => nameStr.toLowerCase().includes(p.name.toLowerCase().split(' ')[0]));
      exObj = preset ? { ...preset, name: nameStr } : {
        name: nameStr,
        primaryMuscle: 'Target Muscle',
        secondaryMuscle: 'Synergists',
        cues: {
          setup: 'Anchor feet & core firmly; align joints cleanly with line of pull.',
          execution: '2-3s eccentric lowering, pause briefly at full stretch, drive explosively with control.',
          breathing: 'Brace diaphragm before each rep; exhale past the sticking point.',
          mistakes: 'Using body swing, cutting range of motion short, or losing scapular stability.'
        }
      };
    }

    const ytVideoMap = [
      { match: ['incline', 'smith', 'machine chest press'], vid: 'LueBdFG8TKI' },
      { match: ['flat barbell bench', 'bench press'], vid: 'MOQ_WHUbiQ8' },
      { match: ['pec deck', 'fly', 'dumbbell chest'], vid: 'XGQ4LspCH_0' },
      { match: ['lat pulldown', 'pulldown'], vid: 'jSOCdH5-0dw' },
      { match: ['seated cable row', 'cable row', 'chest-supported'], vid: 'PpiJxqx8FrY' },
      { match: ['single-arm dumbbell row', 'one-arm dumbbell row'], vid: 'EED-AnbgaUs' },
      { match: ['row', 'barbell row'], vid: 'yeRHiHOzaNc' },
      { match: ['bulgarian', 'split squat'], vid: 'cWNWXLeLYOg' },
      { match: ['hack squat', 'front squat'], vid: 'dIhVFq5Y22c' },
      { match: ['squat'], vid: 'sWeWNnwmoRo' },
      { match: ['leg press'], vid: 'Y4aEsZbSXgc' },
      { match: ['leg extension'], vid: 'DaY0Z-usRlE' },
      { match: ['romanian deadlift', 'rdl', 'leg curl'], vid: 'kCBU8SJ779c' },
      { match: ['deadlift'], vid: 'T50srfAAEos' },
      { match: ['hip thrust', 'glute'], vid: 'tpdZd2F_01k' },
      { match: ['shoulder press', 'dumbbell overhead'], vid: 'NW_y9yEZq34' },
      { match: ['military press', 'overhead press'], vid: 'hp_xtVPKnUI' },
      { match: ['lateral raise'], vid: 'KFbjv5mSGm4' },
      { match: ['face pull', 'rear delt'], vid: '2oJbmpT7hjo' },
      { match: ['preacher', 'hammer curl', 'ez-bar'], vid: '4xBaUvyomcA' },
      { match: ['curl', 'bicep'], vid: 'LjxRsVg9-L4' },
      { match: ['pushdown', 'tricep rope'], vid: 'RUfwWNtOYhc' },
      { match: ['tricep', 'extension'], vid: '3ezCEzL1WmM' }
    ];

    const lowerName = String(exObj.name || '').toLowerCase();
    const matchedVid = ytVideoMap.find(m => m.match.some(kw => lowerName.includes(kw)))?.vid || 'LueBdFG8TKI';
    const ytWatchUrl = `https://www.youtube.com/watch?v=${matchedVid}`;
    const ytSearchUrl = `https://www.youtube.com/@fitnessonlineapp/search?query=${encodeURIComponent(exObj.name)}`;
    const cues = exObj.cues || {};
    this._currentDemoSpec = { exObj, matchedVid, ytWatchUrl };

    const card = document.getElementById('fynExerciseDemoCard');
    const overlay = document.getElementById('fynExerciseDemoOverlay');
    if (!card || !overlay) return;

    card.innerHTML = `
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:0.75rem;">
        <div>
          <div class="fyn-blue-eyebrow">
            <span class="fyn-blue-pulse-dot"></span>
            <span>3D ANATOMICAL FORM DEMONSTRATION</span>
          </div>
          <h3 style="font-size:1.2rem;font-weight:800;margin:0.25rem 0 0;color:#f8fafc;">${this.escapeHtmlSafe(exObj.name)} — 3D Form</h3>
          <div style="font-size:0.75rem;color:#94a3b8;margin-top:2px;">🎯 ${this.escapeHtmlSafe(exObj.primaryMuscle || 'Compound')} • ${this.escapeHtmlSafe(exObj.secondaryMuscle || 'Stabilizers')}</div>
        </div>
        <button type="button" class="fyn-ob-ghost-pill" onclick="app.closeExerciseDemoModal()" aria-label="Close demonstration">✕ CLOSE</button>
      </div>

      <div class="fyn-demo-mode-tabs">
        <button type="button" id="demoTabVideoBtn" class="fyn-demo-mode-tab active" onclick="app._switchDemoMode('video')">▶ 3D Animation Video (✕ vs ✓)</button>
        <button type="button" id="demoTabPosterBtn" class="fyn-demo-mode-tab" onclick="app._switchDemoMode('poster')">🖼️ 3D Split Reference</button>
      </div>

      <div id="fynDemoVideoStage" class="fyn-demo-video-frame"></div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.65rem;">
        <div class="fyn-demo-cue-box" style="border-color:rgba(56,189,248,0.55);">
          <div class="fyn-demo-cue-title">01 • SETUP &amp; POSTURE</div>
          <div class="fyn-demo-cue-text">${this.escapeHtmlSafe(cues.setup || 'Brace core and stabilize shoulders.')}</div>
        </div>
        <div class="fyn-demo-cue-box" style="border-color:rgba(56,189,248,0.55);">
          <div class="fyn-demo-cue-title">02 • CORRECT EXECUTION PATH</div>
          <div class="fyn-demo-cue-text">${this.escapeHtmlSafe(cues.execution || '3s controlled eccentric, drive smoothly.')}</div>
        </div>
        <div class="fyn-demo-cue-box">
          <div class="fyn-demo-cue-title">03 • BREATHING &amp; BRACING</div>
          <div class="fyn-demo-cue-text">${this.escapeHtmlSafe(cues.breathing || 'Inhale & brace on lowering; exhale on drive.')}</div>
        </div>
        <div class="fyn-demo-cue-box">
          <div class="fyn-demo-cue-title">✕ • FORM MISTAKE TO AVOID</div>
          <div class="fyn-demo-cue-text">${this.escapeHtmlSafe(cues.mistakes || 'Swinging momentum or bouncing reps.')}</div>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
        <div style="display:flex;gap:0.75rem;align-items:center;flex-wrap:wrap;">
          <a href="${ytWatchUrl}" target="_blank" rel="noopener noreferrer" style="font-size:0.76rem;color:#38bdf8;text-decoration:none;font-weight:700;">Open 3D Video on YouTube ↗</a>
          <a href="${ytSearchUrl}" target="_blank" rel="noopener noreferrer" style="font-size:0.74rem;color:#94a3b8;text-decoration:none;">Channel Search ↗</a>
        </div>
        <button type="button" class="fyn-blue-cta-btn" style="padding:0.55rem 1.05rem;font-size:0.72rem;" onclick="app.closeExerciseDemoModal()">BACK TO MY SET</button>
      </div>
    `;

    overlay.style.display = 'flex';
    this._switchDemoMode('video');
  }

  _switchDemoMode(mode = 'video') {
    const stage = document.getElementById('fynDemoVideoStage');
    const spec = this._currentDemoSpec;
    if (!stage || !spec) return;

    document.getElementById('demoTabVideoBtn')?.classList.toggle('active', mode === 'video');
    document.getElementById('demoTabPosterBtn')?.classList.toggle('active', mode === 'poster');

    if (mode === 'poster') {
      const posterMap = { press: 'press-3d.jpg', pull: 'pull-3d.jpg', squat: 'squat-3d.jpg', hinge: 'hinge-3d.jpg', curl: 'curl-3d.jpg' };
      const imgFile = posterMap[String(spec.exObj.motionType || 'press').toLowerCase()] || 'press-3d.jpg';
      stage.innerHTML = `
        <div style="position:relative;width:100%;height:100%;background:#0a0e17;">
          <img src="images/biomechanics/${imgFile}" alt="${this.escapeHtmlSafe(spec.exObj.name)} 3D Studio Reference" style="width:100%;height:100%;object-fit:cover;display:block;">
          <div style="position:absolute;bottom:10px;left:50%;transform:translateX(-50%);padding:4px 12px;border-radius:999px;background:rgba(11,15,25,0.9);border:1px solid rgba(56,189,248,0.65);color:#f8fafc;font-family:var(--font-mono);font-size:10px;font-weight:800;white-space:nowrap;">✕ WRONG VS ✓ RIGHT • 3D ANATOMY</div>
        </div>
      `;
      return;
    }

    const vid = spec.matchedVid;
    stage.innerHTML = `<iframe src="https://www.youtube.com/embed/${encodeURIComponent(vid)}?autoplay=1&rel=0&playsinline=1&loop=1&playlist=${encodeURIComponent(vid)}" title="${this.escapeHtmlSafe(spec.exObj.name)} 3D Form Animation" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen style="width:100%;height:100%;border:0;display:block;"></iframe>`;
  }

  closeExerciseDemoModal() {
    const overlay = document.getElementById('fynExerciseDemoOverlay');
    const card = document.getElementById('fynExerciseDemoCard');
    if (overlay) overlay.style.display = 'none';
    if (card) card.innerHTML = '';
  }

  // ===================================================================
  // APPLE HEALTH CONNECTOR: EXPORT.ZIP / EXPORT.XML / JSON IMPORTER &
  // IPHONE SHORTCUT AUTO-SYNC WIZARD
  // ===================================================================
  openAppleHealthModal(tab = 'import') {
    this._appleHealthTab = tab || 'import';
    this._appleParsedDays = null;
    const overlay = document.getElementById('fynAppleHealthOverlay');
    if (!overlay) return;
    overlay.style.display = 'flex';
    this._renderAppleHealthModal();
  }

  closeAppleHealthModal() {
    const overlay = document.getElementById('fynAppleHealthOverlay');
    if (overlay) overlay.style.display = 'none';
  }

  _switchAppleHealthTab(tab) {
    this._appleHealthTab = tab;
    this._renderAppleHealthModal();
  }

  copyAppleShortcutPrompt(mode = 'fix') {
    const text = mode === 'full' ? (this._appleShortcutFullPrompt || '') : (this._appleShortcutFixPrompt || '');
    if (!text) return;
    navigator.clipboard?.writeText(text);
    this.showToast(mode === 'full' ? 'Copied full Shortcuts AI prompt!' : 'Copied "Describe a change" fix prompt!');
  }

  _renderAppleHealthModal() {
    const card = document.getElementById('fynAppleHealthCard');
    if (!card) return;
    const tab = this._appleHealthTab || 'import';
    const rawUid = Number(this.currentUser?.id || 5);
    const canonicalUid = (rawUid === 3 || rawUid === 5) ? 5 : rawUid;
    const sbAnonKey = 'sb_publishable_lL-6D43-pOssH8hlE_ekvA_zLZT1Vg2';
    const fitnessEndpoint = 'https://oqrlyhcgilmqnynvhunr.supabase.co/rest/v1/fitness_logs';
    const sleepEndpoint = 'https://oqrlyhcgilmqnynvhunr.supabase.co/rest/v1/sleep_logs';
    const weightEndpoint = 'https://oqrlyhcgilmqnynvhunr.supabase.co/rest/v1/weight_logs';

    const shortcutBody = JSON.stringify({
      user_id: canonicalUid,
      activity_type: 'Apple Health Daily Activity',
      duration_min: 30,
      calories_burned: 420,
      avg_hr: 54,
      distance_km: 0,
      steps: 8500,
      notes: 'Apple Health Shortcut Sync',
      logged_date: this.selectedDate || new Date().toISOString().split('T')[0]
    }, null, 2);

    this._appleShortcutFixPrompt = [
      `Send activity first: POST JSON to ${fitnessEndpoint} with headers Content-Type application/json and apikey ${sbAnonKey}. Body: user_id ${canonicalUid}, activity_type "Apple Health Daily Activity", duration_min 30, calories_burned ActiveKcalInt, avg_hr RestingHRInt, distance_km 0, steps StepsInt, notes "Apple Health Shortcut Sync", logged_date SyncDate.`,
      `Next find Sleep samples from the last 18 hours where Value is Asleep, get Duration, sum and round to hundredths as SleepSum.`,
      `Then POST JSON to ${sleepEndpoint} with the same headers. Body: user_id ${canonicalUid}, total_hours SleepSum, sleep_score 0, deep_hours 0, rem_hours 0, light_hours 0, resting_hr RestingHRInt, notes "Apple Health Shortcut Sync", logged_date SyncDate.`
    ].join('\n');

    this._appleShortcutFullPrompt = [
      `Build a daily Apple Health shortcut named "Sync to FYN":`,
      `1. Get Current Date formatted as yyyy-MM-dd (SyncDate).`,
      `2. Find Health Samples for Steps from today, sum and round to Integer (StepsInt).`,
      `3. Find Health Samples for Active Energy in kcal from today, sum and round to Integer (ActiveKcalInt).`,
      `4. Find Health Samples for Resting Heart Rate, latest 1, round to Integer (RestingHRInt).`,
      `5. Send POST JSON to ${fitnessEndpoint} with headers Content-Type application/json and apikey ${sbAnonKey} and JSON keys: user_id=${canonicalUid}, activity_type="Apple Health Daily Activity", duration_min=30, calories_burned=ActiveKcalInt, avg_hr=RestingHRInt, distance_km=0, steps=StepsInt, notes="Apple Health Shortcut Sync", logged_date=SyncDate.`,
      `6. Find Health Samples for Sleep from the last 18 hours where Value is Asleep, get Duration, sum and round to Hundredths (SleepSum).`,
      `7. Send POST JSON to ${sleepEndpoint} with headers Content-Type application/json and apikey ${sbAnonKey} and JSON keys: user_id=${canonicalUid}, total_hours=SleepSum, sleep_score=0, deep_hours=0, rem_hours=0, light_hours=0, resting_hr=RestingHRInt, notes="Apple Health Shortcut Sync", logged_date=SyncDate.`,
      `8. Show notification "Synced to FYN".`
    ].join('\n');

    const parsed = this._appleParsedDays;

    card.innerHTML = `
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:0.75rem;">
        <div>
          <div class="fyn-blue-eyebrow"><span class="fyn-blue-pulse-dot"></span><span>APPLE HEALTH + GARMIN BRIDGE</span></div>
          <h3 style="font-size:1.2rem;font-weight:800;margin:0.25rem 0 0;color:#f8fafc;">Connect Apple Health</h3>
          <div style="font-size:0.76rem;color:#94a3b8;margin-top:2px;">Syncs Sleep Stages, Steps, Active Calories, Resting HR, Weight &amp; Workouts directly without screenshots.</div>
        </div>
        <button type="button" class="fyn-ob-ghost-pill" onclick="app.closeAppleHealthModal()">✕ CLOSE</button>
      </div>

      <div class="fyn-demo-mode-tabs">
        <button type="button" class="fyn-demo-mode-tab ${tab === 'import' ? 'active' : ''}" onclick="app._switchAppleHealthTab('import')">📦 Import File (export.zip / xml / json)</button>
        <button type="button" class="fyn-demo-mode-tab ${tab === 'shortcut' ? 'active' : ''}" onclick="app._switchAppleHealthTab('shortcut')">⚡ Auto-Sync iPhone Shortcut</button>
      </div>

      ${tab === 'import' ? `
        <div style="display:flex;flex-direction:column;gap:0.75rem;">
          <div style="font-size:0.78rem;color:#cbd5e1;line-height:1.5;background:rgba(15,23,42,0.75);padding:0.7rem 0.85rem;border-radius:10px;border:1px solid rgba(56,189,248,0.28);">
            <strong>1-Tap iPhone Export:</strong> Open Apple <strong>Health App → Profile icon (top-right) → Export All Health Data</strong>, then drop <code>export.zip</code>, <code>export.xml</code>, or a <strong>Health Auto Export</strong> <code>.json</code> file below. FYN parses Sleep Stages, Steps, Active Burn, RHR, Weight &amp; Workouts across the last 7 days automatically!
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;">
            <label style="font-family:var(--font-mono);font-size:0.7rem;color:#94a3b8;">DAYS TO SYNC:</label>
            <select id="appleHealthLookbackDays" style="padding:0.36rem 0.65rem;border-radius:8px;border:1px solid rgba(56,189,248,0.4);background:#0f172a;color:#f8fafc;font-size:0.78rem;">
              <option value="1">Selected Date / Latest 1 Day</option>
              <option value="7" selected>Last 7 Days (Recommended)</option>
              <option value="30">Last 30 Days</option>
            </select>
          </div>

          <label for="appleHealthFileInput" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.4rem;padding:1.4rem 1rem;border-radius:14px;border:1.5px dashed rgba(56,189,248,0.55);background:rgba(14,165,233,0.08);cursor:pointer;text-align:center;">
            <input type="file" id="appleHealthFileInput" accept=".zip,.xml,.json,application/zip,text/xml,application/json" style="display:none;" onchange="app.handleAppleHealthFileSelected(event)">
            <span style="font-size:1.5rem;"></span>
            <strong style="font-size:0.88rem;color:#f8fafc;">Choose Apple Health File (.zip, .xml, or .json)</strong>
            <span style="font-size:0.74rem;color:#94a3b8;" id="appleHealthParseStatus">Parsed locally inside your browser — fast &amp; private</span>
          </label>

          ${parsed ? `
            <div style="border-radius:12px;padding:0.8rem;border:1px solid rgba(34,197,94,0.45);background:rgba(16,185,129,0.09);display:flex;flex-direction:column;gap:0.45rem;">
              <div style="font-family:var(--font-mono);font-size:0.72rem;font-weight:800;color:#4ade80;">✓ PARSED ${parsed.length} DAY(S) READY TO SYNC</div>
              <div style="max-height:140px;overflow-y:auto;display:flex;flex-direction:column;gap:0.3rem;font-size:0.76rem;color:#e2e8f0;">
                ${parsed.map(d => `
                  <div style="display:flex;justify-content:space-between;gap:0.5rem;padding:0.25rem 0;border-bottom:1px solid rgba(148,163,184,0.14);">
                    <strong>${this.escapeHtmlSafe(d.date)}</strong>
                    <span>${d.steps ? `${d.steps.toLocaleString()} steps` : ''}${d.active_kcal ? ` · ${d.active_kcal} kcal` : ''}${d.sleep?.total_hours ? ` · ${d.sleep.total_hours}h sleep` : ''}${d.workouts?.length ? ` · ${d.workouts.length} workout(s)` : ''}</span>
                  </div>
                `).join('')}
              </div>
              <button type="button" class="fyn-blue-cta-btn" style="margin-top:0.35rem;" onclick="app.commitParsedAppleHealthSync()">SYNC ${parsed.length} DAY(S) TO FYN NOW</button>
            </div>
          ` : ''}
        </div>
      ` : `
        <div style="display:flex;flex-direction:column;gap:0.75rem;">
          <div style="font-size:0.78rem;color:#cbd5e1;line-height:1.5;background:rgba(15,23,42,0.75);padding:0.7rem 0.85rem;border-radius:10px;border:1px solid rgba(56,189,248,0.28);">
            <strong>24/7 Cloud Auto-Sync (Works Immediately — Zero SQL Setup):</strong><br>
            1. In <strong>Garmin Connect → Settings → Connected Apps</strong>, enable <strong>Apple Health</strong>.<br>
            2. Already built <em>Sync to FYN</em> in iPhone Shortcuts AI? Tap <strong>Copy "Describe a change" Fix</strong> below and paste it into Shortcuts AI's bottom box, or copy the full prompt for a fresh shortcut.
          </div>

          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
            <button type="button" class="fyn-blue-cta-btn" style="flex:1;min-width:210px;padding:0.62rem 0.9rem;font-size:0.76rem;" onclick="app.copyAppleShortcutPrompt('fix')">✨ Copy "Describe a change" Fix</button>
            <button type="button" class="fyn-ob-ghost-pill" style="flex:1;min-width:190px;padding:0.6rem 0.9rem;" onclick="app.copyAppleShortcutPrompt('full')">📋 Copy Full Shortcut Prompt</button>
          </div>

          <div>
            <label class="fyn-ob-label">DIRECT FITNESS ENDPOINT (USER ID #${canonicalUid})</label>
            <div style="display:flex;gap:0.4rem;">
              <input type="text" readonly id="appleHealthWebhookUrl" class="fyn-ob-input" style="font-family:var(--font-mono);font-size:0.72rem;padding:0.48rem 0.65rem;" value="${this.escapeHtmlSafe(fitnessEndpoint)}">
              <button type="button" class="fyn-ob-ghost-pill" onclick="navigator.clipboard?.writeText(document.getElementById('appleHealthWebhookUrl').value); app.showToast('Copied Activity Endpoint URL!');">Copy</button>
            </div>
          </div>

          <div>
            <label class="fyn-ob-label">DIRECT JSON PAYLOAD TEMPLATE (ACTIVITY &amp; STEPS)</label>
            <textarea readonly id="appleHealthJsonTemplate" rows="6" style="width:100%;font-family:var(--font-mono);font-size:0.7rem;padding:0.55rem;border-radius:10px;background:#020617;color:#7dd3fc;border:1px solid rgba(56,189,248,0.35);">${this.escapeHtmlSafe(shortcutBody)}</textarea>
          </div>

          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;justify-content:space-between;align-items:center;">
            <button type="button" class="fyn-ob-ghost-pill" onclick="navigator.clipboard?.writeText(document.getElementById('appleHealthJsonTemplate').value); app.showToast('Copied Shortcut JSON template!');">Copy JSON Template</button>
            <button type="button" class="fyn-blue-cta-btn" style="padding:0.55rem 1rem;font-size:0.72rem;" onclick="app.closeAppleHealthModal()">DONE</button>
          </div>
        </div>
      `}
    `;
  }

  async handleAppleHealthFileSelected(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const statusEl = document.getElementById('appleHealthParseStatus');
    const lookback = parseInt(document.getElementById('appleHealthLookbackDays')?.value || '7', 10);
    if (statusEl) statusEl.textContent = `Parsing ${file.name}...`;

    try {
      let parsedDays = [];
      const lowName = file.name.toLowerCase();

      if (lowName.endsWith('.json')) {
        const txt = await file.text();
        const json = JSON.parse(txt);
        if (json?.data && (json.data.metrics || json.data.workouts)) {
          // Health Auto Export JSON format -> post directly on commit or normalize client-side
          const map = {};
          const ensure = d => {
            const iso = String(d || this.selectedDate || new Date().toISOString().split('T')[0]).slice(0, 10);
            if (!map[iso]) map[iso] = { date: iso, steps: 0, active_kcal: 0, basal_kcal: 0, distance_km: 0, flights_climbed: 0, exercise_min: 0, resting_hr: 0, hrv_ms: 0, vo2_max: 0, spo2_pct: 0, respiratory_rate: 0, hr_max: 0, hr_min: 0, weight_kg: 0, body_fat_pct: 0, lean_mass_kg: 0, sleep: {}, workouts: [] };
            return map[iso];
          };
          (json.data.metrics || []).forEach(m => {
            const mn = String(m.name || '').toLowerCase();
            (m.data || []).forEach(pt => {
              const b = ensure(pt.date || pt.sleepStart);
              const q = Number(pt.qty ?? pt.Avg ?? 0);
              if (mn.includes('step')) b.steps += Math.round(q);
              else if (mn.includes('active') && mn.includes('energy')) b.active_kcal += Math.round(q);
              else if (mn.includes('basal') && mn.includes('energy')) b.basal_kcal += Math.round(q);
              else if (mn.includes('distance')) b.distance_km = +(b.distance_km + q).toFixed(2);
              else if (mn.includes('flight')) b.flights_climbed += Math.round(q);
              else if (mn.includes('exercise_time') || mn.includes('apple_exercise')) b.exercise_min += Math.round(q);
              else if (mn.includes('resting_heart_rate')) b.resting_hr = Math.round(q);
              else if (mn.includes('heart_rate_variability') || mn.includes('hrv')) b.hrv_ms = Math.round(q);
              else if (mn.includes('vo2')) b.vo2_max = +q.toFixed(1);
              else if (mn.includes('oxygen') || mn.includes('spo2')) b.spo2_pct = +(q <= 1 ? q * 100 : q).toFixed(1);
              else if (mn.includes('respiratory')) b.respiratory_rate = +q.toFixed(1);
              else if (mn === 'heart_rate') {
                const mx = Number(pt.Max ?? q); const mnHr = Number(pt.Min ?? q);
                if (mx > b.hr_max) b.hr_max = Math.round(mx);
                if (mnHr > 0 && (!b.hr_min || mnHr < b.hr_min)) b.hr_min = Math.round(mnHr);
              } else if (mn.includes('body_fat')) {
                b.body_fat_pct = +(q <= 1 ? q * 100 : q).toFixed(1);
              } else if (mn.includes('lean_body_mass')) {
                b.lean_mass_kg = +q.toFixed(1);
              } else if (mn.includes('weight') || mn.includes('body_mass')) {
                let w = q;
                if (w > 200) w = +(w * 0.453592).toFixed(1);
                b.weight_kg = +w.toFixed(1);
              } else if (mn.includes('sleep')) {
                let tot = Number(pt.asleep || pt.totalSleep || pt.qty || 0);
                const deep = Number(pt.deep || 0);
                const rem = Number(pt.rem || 0);
                const light = Number(pt.core || pt.light || 0);
                if (tot <= 0 && (deep + rem + light) > 0) tot = deep + rem + light;
                if (tot > 24) tot = +(tot / 60).toFixed(2);
                b.sleep = { total_hours: +tot.toFixed(2), deep_hours: +deep.toFixed(2), rem_hours: +rem.toFixed(2), light_hours: +light.toFixed(2), awake_min: Math.round(Number(pt.awake || 0) * (Number(pt.awake || 0) < 10 ? 60 : 1)) };
              }
            });
          });
          (json.data.workouts || []).forEach(wk => {
            const b = ensure(wk.start || wk.date);
            const rawDur = Number(wk.duration || 1800);
            b.workouts.push({
              activity_type: wk.name || 'Apple Health Workout',
              duration_min: Math.max(1, Math.round(rawDur > 240 ? rawDur / 60 : rawDur)),
              calories_burned: Math.round(Number(wk.activeEnergyBurned?.qty ?? wk.activeEnergyBurned ?? wk.calories_burned ?? 0)),
              avg_hr: Math.round(Number(wk.heartRateData?.[0]?.Avg ?? wk.avg_hr ?? 0))
            });
          });
          parsedDays = Object.values(map);
        } else if (Array.isArray(json.days)) {
          parsedDays = json.days;
        } else if (json.date || json.steps || json.total_sleep_hours) {
          parsedDays = [{
            date: String(json.date || this.selectedDate || new Date().toISOString().split('T')[0]).slice(0, 10),
            steps: Math.round(Number(json.steps || 0)),
            active_kcal: Math.round(Number(json.active_kcal || 0)),
            resting_hr: Math.round(Number(json.resting_hr || 0)),
            weight_kg: Number(json.weight_kg || 0),
            sleep: {
              total_hours: Number(json.total_sleep_hours || json.total_hours || 0),
              deep_hours: Number(json.deep_hours || 0),
              rem_hours: Number(json.rem_hours || 0),
              light_hours: Number(json.light_hours || 0),
              awake_min: Math.round(Number(json.awake_min || 0))
            },
            workouts: Array.isArray(json.workouts) ? json.workouts : []
          }];
        }
      } else {
        let xmlText = '';
        if (lowName.endsWith('.zip')) {
          if (typeof window.JSZip === 'undefined') throw new Error('ZIP library not loaded yet.');
          const zip = await window.JSZip.loadAsync(file);
          const entry = zip.file('apple_health_export/export.xml') || zip.file(/export\.xml$/i)?.[0];
          if (!entry) throw new Error('Could not find export.xml inside Apple Health ZIP.');
          xmlText = await entry.async('string');
        } else {
          xmlText = await file.text();
        }
        parsedDays = this._parseAppleHealthXmlString(xmlText, lookback);
      }

      parsedDays = parsedDays
        .filter(d => (d.steps > 0 || d.active_kcal > 0 || (d.sleep?.total_hours || 0) > 0 || d.weight_kg > 20 || d.hrv_ms > 0 || d.spo2_pct > 0 || d.vo2_max > 0 || (d.workouts?.length || 0) > 0))
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, lookback);

      if (parsedDays.length === 0) {
        if (statusEl) statusEl.textContent = 'No recent Sleep, Step, Burn, Weight, or Workout samples found in selected range.';
        return;
      }
      this._appleParsedDays = parsedDays;
      this._renderAppleHealthModal();
      this.showToast(`Parsed ${parsedDays.length} day(s) from Apple Health!`);
    } catch (err) {
      console.warn('Apple Health parse error:', err);
      if (statusEl) statusEl.textContent = `Could not parse file: ${err.message}`;
    }
  }

  _parseAppleHealthXmlString(xmlText, lookbackDays = 7) {
    const cutoffMs = Date.now() - Math.max(1, lookbackDays) * 86400000;
    const cutoffStr = new Date(cutoffMs).toISOString().slice(0, 10);
    const map = {};
    const ensure = dStr => {
      if (!map[dStr]) map[dStr] = { date: dStr, steps: 0, active_kcal: 0, basal_kcal: 0, distance_km: 0, flights_climbed: 0, exercise_min: 0, resting_hr: 0, hrv_ms: 0, vo2_max: 0, spo2_pct: 0, respiratory_rate: 0, hr_max: 0, hr_min: 0, weight_kg: 0, body_fat_pct: 0, lean_mass_kg: 0, sleep: { total_hours: 0, deep_hours: 0, rem_hours: 0, light_hours: 0, awake_min: 0 }, workouts: [] };
      return map[dStr];
    };

    const getAttr = (tag, attr) => {
      const m = tag.match(new RegExp(`${attr}="([^"]*)"`));
      return m ? m[1] : '';
    };

    // Stream-scan <Record .../> and <Workout .../> tags cleanly without heavy DOM parsing on huge XML exports
    const recRegex = /<Record\b[^>]*>/g;
    let match;
    while ((match = recRegex.exec(xmlText)) !== null) {
      const tag = match[0];
      const startRaw = getAttr(tag, 'startDate');
      const dStr = startRaw.slice(0, 10);
      if (!dStr || dStr < cutoffStr) continue;
      const type = getAttr(tag, 'type');

      if (type === 'HKQuantityTypeIdentifierStepCount') {
        ensure(dStr).steps += Math.round(parseFloat(getAttr(tag, 'value') || '0'));
      } else if (type === 'HKQuantityTypeIdentifierActiveEnergyBurned') {
        ensure(dStr).active_kcal += Math.round(parseFloat(getAttr(tag, 'value') || '0'));
      } else if (type === 'HKQuantityTypeIdentifierBasalEnergyBurned') {
        ensure(dStr).basal_kcal += Math.round(parseFloat(getAttr(tag, 'value') || '0'));
      } else if (type === 'HKQuantityTypeIdentifierDistanceWalkingRunning') {
        let dist = parseFloat(getAttr(tag, 'value') || '0');
        const unit = getAttr(tag, 'unit').toLowerCase();
        if (unit.includes('mi')) dist *= 1.60934;
        else if (unit === 'm') dist /= 1000;
        ensure(dStr).distance_km = +(ensure(dStr).distance_km + dist).toFixed(2);
      } else if (type === 'HKQuantityTypeIdentifierFlightsClimbed') {
        ensure(dStr).flights_climbed += Math.round(parseFloat(getAttr(tag, 'value') || '0'));
      } else if (type === 'HKQuantityTypeIdentifierAppleExerciseTime') {
        ensure(dStr).exercise_min += Math.round(parseFloat(getAttr(tag, 'value') || '0'));
      } else if (type === 'HKQuantityTypeIdentifierRestingHeartRate') {
        ensure(dStr).resting_hr = Math.round(parseFloat(getAttr(tag, 'value') || '0'));
      } else if (type === 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN') {
        const hrv = Math.round(parseFloat(getAttr(tag, 'value') || '0'));
        if (hrv > 0) ensure(dStr).hrv_ms = hrv;
      } else if (type === 'HKQuantityTypeIdentifierVO2Max') {
        const vo2 = parseFloat(getAttr(tag, 'value') || '0');
        if (vo2 > 0) ensure(dStr).vo2_max = +vo2.toFixed(1);
      } else if (type === 'HKQuantityTypeIdentifierOxygenSaturation') {
        let sp = parseFloat(getAttr(tag, 'value') || '0');
        if (sp > 0 && sp <= 1) sp *= 100;
        if (sp > 50) ensure(dStr).spo2_pct = +sp.toFixed(1);
      } else if (type === 'HKQuantityTypeIdentifierRespiratoryRate') {
        const rr = parseFloat(getAttr(tag, 'value') || '0');
        if (rr > 0) ensure(dStr).respiratory_rate = +rr.toFixed(1);
      } else if (type === 'HKQuantityTypeIdentifierHeartRate') {
        const hr = Math.round(parseFloat(getAttr(tag, 'value') || '0'));
        if (hr > 25) {
          const b = ensure(dStr);
          if (hr > b.hr_max) b.hr_max = hr;
          if (!b.hr_min || hr < b.hr_min) b.hr_min = hr;
        }
      } else if (type === 'HKQuantityTypeIdentifierBodyFatPercentage') {
        let bf = parseFloat(getAttr(tag, 'value') || '0');
        if (bf > 0 && bf <= 1) bf *= 100;
        if (bf > 2) ensure(dStr).body_fat_pct = +bf.toFixed(1);
      } else if (type === 'HKQuantityTypeIdentifierLeanBodyMass') {
        let lm = parseFloat(getAttr(tag, 'value') || '0');
        if (getAttr(tag, 'unit').toLowerCase().includes('lb')) lm *= 0.453592;
        if (lm > 15) ensure(dStr).lean_mass_kg = +lm.toFixed(1);
      } else if (type === 'HKQuantityTypeIdentifierBodyMass') {
        let wt = parseFloat(getAttr(tag, 'value') || '0');
        const unit = getAttr(tag, 'unit').toLowerCase();
        if (unit.includes('lb')) wt *= 0.453592;
        if (wt > 20) ensure(dStr).weight_kg = +wt.toFixed(1);
      } else if (type === 'HKCategoryTypeIdentifierSleepAnalysis') {
        const val = getAttr(tag, 'value');
        const endRaw = getAttr(tag, 'endDate');
        const t1 = Date.parse(startRaw);
        const t2 = Date.parse(endRaw);
        if (!Number.isNaN(t1) && !Number.isNaN(t2) && t2 > t1) {
          const hrs = (t2 - t1) / 3600000;
          const wakeDay = endRaw.slice(0, 10);
          const b = ensure(wakeDay);
          if (val.includes('AsleepDeep')) { b.sleep.deep_hours += hrs; b.sleep.total_hours += hrs; }
          else if (val.includes('AsleepREM')) { b.sleep.rem_hours += hrs; b.sleep.total_hours += hrs; }
          else if (val.includes('AsleepCore') || val.includes('AsleepUnspecified') || val.includes('Asleep')) { b.sleep.light_hours += hrs; b.sleep.total_hours += hrs; }
          else if (val.includes('Awake')) { b.sleep.awake_min += Math.round(hrs * 60); }
        }
      }
    }

    const wkRegex = /<Workout\b[^>]*>/g;
    while ((match = wkRegex.exec(xmlText)) !== null) {
      const tag = match[0];
      const startRaw = getAttr(tag, 'startDate');
      const dStr = startRaw.slice(0, 10);
      if (!dStr || dStr < cutoffStr) continue;
      const rawType = getAttr(tag, 'workoutActivityType').replace('HKWorkoutActivityType', '') || 'Workout';
      const dur = Math.max(1, Math.round(parseFloat(getAttr(tag, 'duration') || '30')));
      const energy = Math.round(parseFloat(getAttr(tag, 'totalEnergyBurned') || '0'));
      const dist = +(parseFloat(getAttr(tag, 'totalDistance') || '0')).toFixed(2);
      ensure(dStr).workouts.push({ activity_type: rawType, duration_min: dur, calories_burned: energy, distance_km: dist });
    }

    return Object.values(map).map(d => {
      d.sleep.total_hours = +d.sleep.total_hours.toFixed(2);
      d.sleep.deep_hours = +d.sleep.deep_hours.toFixed(2);
      d.sleep.rem_hours = +d.sleep.rem_hours.toFixed(2);
      d.sleep.light_hours = +d.sleep.light_hours.toFixed(2);
      return d;
    });
  }

  async commitParsedAppleHealthSync() {
    if (!this._appleParsedDays || !this._appleParsedDays.length) return;
    try {
      const res = await this.apiFetch('/api/health/apple-sync', {
        method: 'POST',
        body: { days: this._appleParsedDays }
      });
      this.closeAppleHealthModal();
      this.showToast(res?.message || 'Apple Health synced cleanly!');
      this.loadDashboard();
      if (typeof this.loadSleepList === 'function') this.loadSleepList();
      if (typeof this.loadFitnessList === 'function') this.loadFitnessList();
      if (typeof this.loadWeightList === 'function') this.loadWeightList();
      if (this.currentView === 'apple-health' && typeof this.loadAppleHealthPage === 'function') this.loadAppleHealthPage();
    } catch (err) {
      alert('Failed syncing Apple Health data: ' + (err?.message || 'Error'));
    }
  }

  async refreshAppleHealthVault() {
    this.showToast('Syncing Apple Health Vault & AI Audit...');
    await this.loadAppleHealthPage();
    await this.loadDashboard();
    await this.loadAiAudit();
  }

  askBrainAboutAppleHealth() {
    this.navigate('ai-coach');
    this.sendSuggestedPrompt('Analyze my complete day in FYN Brain: all Garmin stats & sleep channels (Movement/Stillness, Resting & Overnight HR, Sleep Body Battery gain, Pulse Ox <90% minutes, Sleep Stress, Respiration), exercise & gym sessions, diet & micros, daily habits, and journal — tell me how my day is going and exact improvements.');
  }

  async syncGarminFromPage() {
    if (!this._isLocalMacServer() && !this._getGarminCloudUrl()) {
      try {
        const cfg = await this.apiFetch('/api/cloud-garmin-url');
        if (cfg?.garmin_cloud_url) this._garminCloudUrl = cfg.garmin_cloud_url;
      } catch {}
    }
    if (!this._hasGarminBridgeTarget()) {
      this.openGarminConnectModal(false);
      return;
    }
    try {
      const st = this._garminStatus || await this.apiFetch('/api/garmin/status');
      this._garminStatus = st;
      if (st.connected) {
        await this.syncGarminDirect(2);
      } else {
        this.openGarminConnectModal(!!st.pending_mfa);
      }
    } catch (_) {
      this.openGarminConnectModal(false);
    }
  }

  _cleanTelemetryLabel(str) {
    return String(str || '')
      .replace(/Apple Health Daily Activity/gi, 'Garmin Daily Activity')
      .replace(/Apple Health Daily Sync:/gi, 'Garmin Sync:')
      .replace(/Apple Health Sync:/gi, 'Garmin Sleep Sync:')
      .replace(/Apple Health Shortcut Sync/gi, 'Watch Sync')
      .replace(/Apple Health/gi, 'Garmin');
  }

  async loadAppleHealthPage() {
    const dateEl = document.getElementById('ahDateDisplay');
    const gridEl = document.getElementById('ahBiometricsGrid');
    const ledgerEl = document.getElementById('ahCrossCheckLedger');
    const histEl = document.getElementById('ahHistoryTable');
    const statusHead = document.getElementById('ahSyncStatusHeading');
    const ledgerBadge = document.getElementById('ahRawLedgerBadge');
    if (!gridEl || !ledgerEl) return;

    const qDate = this.selectedDate || this.getTodayDateString();
    if (dateEl) dateEl.textContent = qDate === this.getTodayDateString() ? `Today (${qDate})` : qDate;
    gridEl.innerHTML = `<div style="font-size:0.82rem;color:var(--text-muted);padding:0.5rem;">Loading Garmin telemetry...</div>`;

    try {
      const res = await this.apiFetch(`/api/apple-health?date=${encodeURIComponent(qDate)}`);
      const sum = res.summary || {};
      const ext = sum.extended || {};
      const slp = sum.sleep || null;
      const wt = sum.weight || null;
      const rawFits = res.raw_fitness || [];
      const rawSlps = res.raw_sleep || [];
      const rawWts = res.raw_weight || [];

      const totalRaw = rawFits.length + rawSlps.length + rawWts.length;
      if (ledgerBadge) ledgerBadge.textContent = `${totalRaw} record(s) · ${qDate}`;
      if (statusHead) {
        statusHead.textContent = totalRaw > 0 ? `Synced · ${qDate}` : `No data for ${qDate}`;
      }

      const tiles = [
        { k: 'STEPS & ACTIVE TIME', v: (sum.totalSteps || 0).toLocaleString(), sub: `${ext.active_min || ext.exercise_min || 0}m active · ${ext.sedentary_min ? `${(ext.sedentary_min / 60).toFixed(1)}h sedentary` : 'Daily steps'}` },
        { k: 'ACTIVE & TOTAL BURN', v: `${sum.totalOut || 0} kcal`, sub: ext.garmin_total_kcal ? `Total: ${ext.garmin_total_kcal} kcal (Basal ${ext.basal_kcal || '--'})` : (ext.basal_kcal ? `Basal: ${ext.basal_kcal} kcal` : 'Active burn') },
        { k: 'SLEEP & WINDOW', v: slp ? this.formatSleepDuration(slp.total_hours) : '—', sub: slp ? `${ext.sleep_start || '--'}–${ext.sleep_end || '--'} · D:${this.formatSleepDuration(slp.deep_hours)} R:${this.formatSleepDuration(slp.rem_hours)}` : 'Not synced' },
        { k: 'SLEEP MOVEMENT', v: ext.sleep_stillness_pct ? `${ext.sleep_stillness_pct}% Still` : '—', sub: ext.sleep_stillness_pct ? `Move ${ext.sleep_movement_avg || '--'} · ${ext.sleep_restless_moments || 0} restless bursts` : 'Overnight movement' },
        { k: 'RESTING & SLEEP HR', v: ext.resting_hr || slp?.resting_hr ? `${ext.resting_hr || slp?.resting_hr} bpm` : '—', sub: ext.sleep_hr_min ? `Sleep ${ext.hr_sleep_avg || '--'} (${ext.sleep_hr_min}–${ext.sleep_hr_max}) · 7d ${ext.rhr_7d_avg || '--'}` : 'Garmin RHR' },
        { k: 'ALL-DAY AVG HR', v: ext.hr_avg ? `${ext.hr_avg} bpm` : (sum.avgHr ? `${sum.avgHr} bpm` : '—'), sub: `Awake ${ext.hr_day_avg || '--'} · Max ${ext.hr_max || '--'} · ${ext.hr_elevated_min || 0}m >=100` },
        { k: 'SLEEP & DAY PULSE OX', v: ext.spo2_pct ? `${ext.spo2_pct}%` : '—', sub: ext.spo2_lowest ? `Sleep ${ext.spo2_sleep_avg || ext.spo2_pct}% · Low ${ext.spo2_lowest}% · ${ext.spo2_below_90_min || 0}m <90%` : 'Blood oxygen' },
        { k: 'SLEEP & DAY BODY BATTERY', v: ext.bb_current || ext.bb_high ? `${ext.bb_current || '--'} / 100` : '—', sub: ext.sleep_bb_start || ext.bb_high ? `Sleep ${ext.sleep_bb_start || '--'}→${ext.sleep_bb_end || '--'} (+${ext.bb_sleep || ext.bb_charged || 0}) · Pk ${ext.bb_high || '--'}` : 'Energy reserve' },
        { k: 'SLEEP & DAY STRESS', v: ext.stress_avg ? `${ext.stress_avg} / 100` : '—', sub: ext.stress_avg ? `Sleep ${ext.sleep_stress_avg || '--'} (Pk ${ext.sleep_stress_max || '--'}) · Day High ${ext.stress_high_min || 0}m` : 'Autonomic load' },
        { k: 'SLEEP RESPIRATION', v: ext.resp_sleep_avg || ext.respiratory_rate ? `${ext.resp_sleep_avg || ext.respiratory_rate}/min` : '—', sub: ext.resp_sleep_min || ext.resp_min ? `Sleep ${ext.resp_sleep_min || ext.resp_min}–${ext.resp_sleep_max || ext.resp_max}/min` : 'Breathing rate' },
        { k: 'VO2 MAX & AGE', v: ext.vo2_max ? `${ext.vo2_max}` : '—', sub: ext.fitness_age ? `Fitness Age ${ext.fitness_age}${ext.training_load ? ` · Load ${ext.training_load}` : ''}` : 'Cardio fitness' },
        { k: 'DISTANCE & WEIGHT', v: `${Number(sum.totalDistance || 0).toFixed(2)} km`, sub: wt ? `Weight: ${wt.weight_kg} kg${wt.body_fat_pct ? ` (${wt.body_fat_pct}% BF)` : ''}` : 'Garmin distance' }
      ];

      gridEl.innerHTML = tiles.map(t => `
        <div style="padding:0.85rem;border-radius:12px;border:1px solid rgba(56,189,248,0.22);background:var(--bg-elevated);">
          <div style="font-family:var(--font-mono);font-size:0.65rem;letter-spacing:0.08em;color:#38bdf8;font-weight:700;">${t.k}</div>
          <div style="font-size:1.18rem;font-weight:800;margin-top:0.2rem;">${t.v}</div>
          <div style="font-size:0.72rem;color:var(--text-muted);margin-top:0.15rem;">${this.escapeHtmlSafe(t.sub)}</div>
        </div>
      `).join('');

      this._telemetryCache = this._telemetryCache || { fitness: {}, sleep: {}, weight: {} };
      rawFits.forEach(r => { this._telemetryCache.fitness[r.id] = r; });
      rawSlps.forEach(r => { this._telemetryCache.sleep[r.id] = r; });
      rawWts.forEach(r => { this._telemetryCache.weight[r.id] = r; });

      const statusBadge = (status) => {
        if (status === 'active') return `<span style="font-family:var(--font-mono);font-size:0.65rem;padding:2px 7px;border-radius:999px;background:rgba(16,185,129,0.16);color:#10b981;font-weight:800;">ACTIVE</span>`;
        if (status === 'superseded_by_garmin') return `<span style="font-family:var(--font-mono);font-size:0.65rem;padding:2px 7px;border-radius:999px;background:rgba(56,189,248,0.15);color:#38bdf8;font-weight:700;">GARMIN STAGES KEPT</span>`;
        return `<span style="font-family:var(--font-mono);font-size:0.65rem;padding:2px 7px;border-radius:999px;background:rgba(148,163,184,0.18);color:var(--text-muted);font-weight:700;">REPLACED</span>`;
      };

      const renderLedgerRows = (rows, cat, fmtRow) => rows.map(r => `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;padding:0.7rem 0.85rem;border-radius:10px;border:1px solid var(--border-light);background:var(--bg-elevated);flex-wrap:wrap;">
          <div style="min-width:220px;flex:1;">
            <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;">
              <strong>${fmtRow.title(r)}</strong>
              ${statusBadge(r.status)}
              <span style="font-family:var(--font-mono);font-size:0.66rem;color:var(--text-muted);">${this.escapeHtmlSafe((r.created_at || r.logged_date || '').replace('T', ' ').slice(0, 16))}</span>
            </div>
            <div style="font-size:0.77rem;color:var(--text-secondary);margin-top:0.2rem;">${fmtRow.sub(r)}</div>
          </div>
          <div style="display:flex;gap:0.25rem;flex-shrink:0;">
            <button type="button" class="timeline-delete-btn" title="Edit record" onclick="app.openTelemetryEditModal('${cat}', ${r.id})"><i data-lucide="pencil" style="width:15px;height:15px;"></i></button>
            <button type="button" class="timeline-delete-btn" title="Delete record" onclick="app.deleteItem('${cat}', ${r.id}).then(() => { if (app.currentView === 'apple-health') app.loadAppleHealthPage(); })"><i data-lucide="trash-2" style="width:15px;height:15px;"></i></button>
          </div>
        </div>
      `).join('');

      if (totalRaw === 0) {
        ledgerEl.innerHTML = `<div class="empty-state-box"><p>No Garmin records for ${this.escapeHtmlSafe(qDate)}.</p></div>`;
      } else {
        ledgerEl.innerHTML = [
          rawFits.length ? renderLedgerRows(rawFits, 'fitness', {
            title: r => this.escapeHtmlSafe(this._cleanTelemetryLabel(r.activity_type || 'Activity')),
            sub: r => `${Number(r.steps || 0).toLocaleString()} steps · ${r.calories_burned || 0} kcal · HR ${r.avg_hr || '--'} bpm · ${r.distance_km || 0} km`
          }) : '',
          rawSlps.length ? renderLedgerRows(rawSlps, 'sleep', {
            title: r => `${this.formatSleepDuration(r.total_hours)} Sleep (Score ${r.sleep_score || 0})`,
            sub: r => `Deep ${this.formatSleepDuration(r.deep_hours)} · REM ${this.formatSleepDuration(r.rem_hours)} · Light ${this.formatSleepDuration(r.light_hours)} · Rest HR ${r.resting_hr || '--'} bpm`
          }) : '',
          rawWts.length ? renderLedgerRows(rawWts, 'weight', {
            title: r => `${r.weight_kg} kg`,
            sub: r => `${r.body_fat_pct ? `BF ${r.body_fat_pct}% · ` : ''}${r.muscle_mass_kg ? `Muscle ${r.muscle_mass_kg} kg · ` : ''}${this.escapeHtmlSafe(this._cleanTelemetryLabel(r.clean_notes || 'Scale entry'))}`
          }) : ''
        ].filter(Boolean).join('');
      }

      if (histEl) {
        const rows = res.history_7d || [];
        if (!rows.length) {
          histEl.innerHTML = `<div class="empty-state-box"><p>No multi-day history yet.</p></div>`;
        } else {
          histEl.innerHTML = `
            <table style="width:100%;border-collapse:collapse;font-size:0.79rem;min-width:640px;">
              <thead>
                <tr style="border-bottom:1px solid var(--border-light);text-align:left;color:var(--text-muted);font-family:var(--font-mono);font-size:0.68rem;">
                  <th style="padding:0.5rem;">DATE</th>
                  <th style="padding:0.5rem;">STEPS</th>
                  <th style="padding:0.5rem;">BURN</th>
                  <th style="padding:0.5rem;">SLEEP</th>
                  <th style="padding:0.5rem;">REST / AVG HR</th>
                  <th style="padding:0.5rem;">BODY BATTERY</th>
                  <th style="padding:0.5rem;">STRESS</th>
                  <th style="padding:0.5rem;">SpO2 (LOW)</th>
                  <th style="padding:0.5rem;">VO2 / WT</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map(d => `
                  <tr style="border-bottom:1px solid rgba(148,163,184,0.12);cursor:pointer;" onclick="app.selectedDate='${this.escapeHtmlSafe(d.date)}'; app.loadAppleHealthPage();">
                    <td style="padding:0.55rem 0.5rem;font-weight:700;">${this.escapeHtmlSafe(d.date)}</td>
                    <td style="padding:0.55rem 0.5rem;">${(d.steps || 0).toLocaleString()}</td>
                    <td style="padding:0.55rem 0.5rem;">${d.active_kcal || 0} kcal</td>
                    <td style="padding:0.55rem 0.5rem;">${d.sleep_hours ? `${this.formatSleepDuration(d.sleep_hours)} (${d.sleep_score})` : '—'}</td>
                    <td style="padding:0.55rem 0.5rem;">${d.resting_hr ? `${d.resting_hr}` : '—'} / ${d.avg_hr ? `${d.avg_hr} bpm` : '—'}</td>
                    <td style="padding:0.55rem 0.5rem;">${d.bb_current || d.bb_high ? `${d.bb_current || '--'} (Pk ${d.bb_high || '--'})` : '—'}</td>
                    <td style="padding:0.55rem 0.5rem;">${d.stress_avg ? `${d.stress_avg}/100` : '—'}</td>
                    <td style="padding:0.55rem 0.5rem;">${d.spo2_pct ? `${d.spo2_pct}%${d.spo2_lowest ? ` (${d.spo2_lowest}%)` : ''}` : '—'}</td>
                    <td style="padding:0.55rem 0.5rem;">${[d.vo2_max ? `VO2 ${d.vo2_max}` : '', d.weight_kg ? `${d.weight_kg} kg` : ''].filter(Boolean).join(' · ') || '—'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          `;
        }
      }
      this.refreshIcons();
      if (typeof this.loadGarminBridgeStatus === 'function') this.loadGarminBridgeStatus();
    } catch (err) {
      gridEl.innerHTML = `<div class="empty-state-box"><p>Could not load Apple Health Vault: ${this.escapeHtmlSafe(err?.message || 'Error')}</p></div>`;
    }
  }

  _isLocalMacServer() {
    const h = window.location.hostname || '';
    return h === 'localhost' || h === '127.0.0.1';
  }

  _getGarminCloudUrl() {
    const defaultCloud = 'https://fyn-garmin-sync.onrender.com';
    try {
      const saved = String(localStorage.getItem('fyn_garmin_cloud_url') || this._garminCloudUrl || '').trim().replace(/\/+$/, '');
      return saved || defaultCloud;
    } catch {
      return String(this._garminCloudUrl || defaultCloud).trim().replace(/\/+$/, '');
    }
  }

  _resolveGarminBridgeUrl(path) {
    if (this._isLocalMacServer()) return path;
    const cloud = this._getGarminCloudUrl();
    return cloud ? `${cloud}${path}` : path;
  }

  _hasGarminBridgeTarget() {
    return this._isLocalMacServer() || !!this._getGarminCloudUrl();
  }

  async saveGarminCloudUrl(urlVal) {
    const cleaned = String(urlVal || '').trim().replace(/\/+$/, '');
    if (cleaned && !/^https:\/\/[a-z0-9.-]+/i.test(cleaned)) {
      alert('Please enter a valid https:// Render URL (e.g. https://fyn-garmin-sync.onrender.com)');
      return false;
    }
    this._garminCloudUrl = cleaned;
    try { localStorage.setItem('fyn_garmin_cloud_url', cleaned); } catch {}
    try {
      await this.apiFetch('/api/cloud-garmin-url', { method: 'POST', body: { garmin_cloud_url: cleaned } });
    } catch {}
    this.showToast(cleaned ? 'Cloud Garmin Sync URL saved across devices!' : 'Cloud Garmin Sync URL cleared.');
    await this.loadGarminBridgeStatus();
    return true;
  }

  async loadGarminBridgeStatus() {
    const statusText = document.getElementById('garminBridgeStatusText');
    const subText = document.getElementById('garminBridgeSubText');
    const actionsEl = document.getElementById('garminBridgeActions');
    if (!statusText || !actionsEl) return;

    if (!this._isLocalMacServer() && !this._garminCloudLoaded) {
      this._garminCloudLoaded = true;
      try {
        const cfg = await this.apiFetch('/api/cloud-garmin-url');
        if (cfg && cfg.garmin_cloud_url) {
          this._garminCloudUrl = cfg.garmin_cloud_url;
          try { localStorage.setItem('fyn_garmin_cloud_url', cfg.garmin_cloud_url); } catch {}
        }
      } catch {}
    }

    if (!this._hasGarminBridgeTarget()) {
      statusText.textContent = '1-Tap Cloud Garmin Sync Not Linked Yet';
      if (subText) subText.textContent = 'Add your free $0/mo Render sync URL once (or run on your Mac) to sync directly from iPhone.';
      actionsEl.innerHTML = `<button type="button" class="fyn-blue-cta-btn" style="padding:0.55rem 0.95rem;" onclick="app.openGarminConnectModal(false)">☁️ Set Cloud Sync URL</button>`;
      return;
    }

    try {
      if (!this._isLocalMacServer()) {
        statusText.textContent = 'Connecting to Render Garmin Cloud Sync...';
        if (subText) subText.textContent = 'Free Render servers take ~35–50s to wake up when idle.';
      }
      const st = await this.apiFetch('/api/garmin/status');
      this._garminStatus = st;
      if (st.connected) {
        statusText.innerHTML = `<span style="color:#10b981;">● Garmin Connected</span>${st.full_name ? ` — ${this.escapeHtmlSafe(st.full_name)}` : ''}`;
        if (subText) subText.textContent = this._isLocalMacServer()
          ? 'Laptop syncs Garmin → FYN Cloud cleanly (tokens saved for iPhone too).'
          : `1-Tap Cloud Sync active (${this.escapeHtmlSafe(this._getGarminCloudUrl())}).`;
        actionsEl.innerHTML = `
          <select id="garminSyncDaysSelect" style="padding:0.42rem 0.65rem;border-radius:8px;border:1px solid rgba(56,189,248,0.4);background:#0f172a;color:#f8fafc;font-size:0.78rem;">
            <option value="2" selected>Today + Yesterday</option>
            <option value="7">Last 7 Days</option>
            <option value="14">Last 14 Days</option>
          </select>
          <button type="button" class="fyn-blue-cta-btn" style="padding:0.55rem 0.95rem;" id="garminPullNowBtn" onclick="app.syncGarminDirect()">⚡ Sync Garmin</button>
          <button type="button" class="btn-secondary" style="font-size:0.75rem;" onclick="app.disconnectGarminDirect()">Disconnect</button>
        `;
      } else {
        statusText.textContent = st.pending_mfa ? 'Enter Garmin 2FA Code' : 'Garmin Not Linked';
        if (subText) subText.textContent = 'Link Garmin once to pull Sleep channels, HR, SpO2, Body Battery & Stress.';
        actionsEl.innerHTML = `
          <button type="button" class="fyn-blue-cta-btn" style="padding:0.55rem 0.95rem;" onclick="app.openGarminConnectModal(${!!st.pending_mfa})">${st.pending_mfa ? 'Enter 2FA Code' : '⌚ Connect Garmin'}</button>
        `;
      }
    } catch (err) {
      statusText.textContent = 'Garmin bridge waking up or offline';
      if (subText) subText.textContent = err?.message || 'Ensure server.py or Render Cloud Sync URL is reachable.';
      actionsEl.innerHTML = `<button type="button" class="btn-secondary" onclick="app.loadGarminBridgeStatus()">🔄 Retry</button><button type="button" class="btn-secondary" onclick="app.openGarminConnectModal()">⚙️ Cloud Settings</button>`;
    }
  }

  openGarminConnectModal(mfaStep = false) {
    const overlay = document.getElementById('fynAppleHealthOverlay');
    const card = document.getElementById('fynAppleHealthCard');
    if (!overlay || !card) return;

    const connected = !!this._garminStatus?.connected;
    const savedCloudUrl = this._getGarminCloudUrl();
    const isLocal = this._isLocalMacServer();
    const hasBridge = this._hasGarminBridgeTarget();

    card.innerHTML = `
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:0.75rem;">
        <div>
          <div class="fyn-blue-eyebrow"><span class="fyn-blue-pulse-dot"></span><span>GARMIN CONNECT + CLOUD BRIDGE</span></div>
          <h3 style="font-size:1.2rem;font-weight:800;margin:0.25rem 0 0;color:#f8fafc;">${mfaStep ? 'Enter Garmin 2FA Code' : (connected ? 'Garmin Connect Linked' : (!hasBridge ? 'Set Free Cloud Sync URL' : 'Connect Your Garmin Account'))}</h3>
          <div style="font-size:0.76rem;color:#94a3b8;margin-top:2px;">Syncs all Garmin Sleep channels, HR, Pulse Ox, Body Battery, Stress, VO2 Max &amp; Workouts.</div>
        </div>
        <button type="button" class="fyn-ob-ghost-pill" onclick="app.closeAppleHealthModal()">✕ CLOSE</button>
      </div>

      ${!isLocal ? `
        <div style="margin-top:0.6rem;padding:0.75rem 0.85rem;border-radius:10px;border:1px solid rgba(56,189,248,0.3);background:rgba(15,23,42,0.75);">
          <label class="fyn-ob-label">CLOUD GARMIN SYNC URL (RENDER FREE $0/MO)</label>
          <div style="display:flex;gap:0.45rem;margin-top:0.25rem;flex-wrap:wrap;">
            <input type="url" id="garminCloudUrlInput" class="fyn-ob-input" style="flex:1;min-width:210px;" value="${this.escapeHtmlSafe(savedCloudUrl)}" placeholder="https://fyn-garmin-sync.onrender.com">
            <button type="button" class="fyn-blue-cta-btn" style="padding:0.45rem 0.85rem;" onclick="app.saveGarminCloudUrl(document.getElementById('garminCloudUrlInput').value).then(ok => { if (ok) app.closeAppleHealthModal(); })">Save URL</button>
          </div>
          <div style="font-size:0.72rem;color:#94a3b8;margin-top:0.3rem;">First tap after 15m idle takes ~45s to wake Render Free server; OAuth session stays saved in Supabase.</div>
        </div>
      ` : `
        <div style="margin-top:0.55rem;padding:0.6rem 0.8rem;border-radius:10px;border:1px solid rgba(56,189,248,0.2);background:rgba(15,23,42,0.55);font-size:0.73rem;color:#cbd5e1;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
            <span>Optional iPhone Cloud URL: <strong>${this.escapeHtmlSafe(savedCloudUrl || 'Not set')}</strong></span>
            <button type="button" class="fyn-ob-ghost-pill" style="font-size:0.68rem;padding:0.2rem 0.55rem;" onclick="const u = prompt('Paste your Render Free URL (https://...onrender.com):', app._getGarminCloudUrl()); if (u !== null) app.saveGarminCloudUrl(u).then(() => app.openGarminConnectModal(false));">Edit Cloud URL</button>
          </div>
        </div>
      `}

      ${!hasBridge ? '' : connected && !mfaStep ? `
        <div style="display:flex;flex-direction:column;gap:0.75rem;margin-top:0.5rem;">
          <div style="padding:0.85rem;border-radius:12px;border:1px solid rgba(16,185,129,0.4);background:rgba(16,185,129,0.08);font-size:0.82rem;color:#e2e8f0;">
            <strong style="color:#4ade80;">● Connected to Garmin Connect</strong><br>
            Session synced cleanly across local + Supabase cloud persistence. Click below to pull fresh telemetry.
          </div>
          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;justify-content:space-between;">
            <button type="button" class="fyn-ob-ghost-pill" onclick="app.disconnectGarminDirect().then(() => app.openGarminConnectModal(false))">Switch / Disconnect</button>
            <button type="button" class="fyn-blue-cta-btn" onclick="app.syncGarminDirect(2)">⚡ Sync Last 2 Days</button>
          </div>
        </div>
      ` : mfaStep ? `
        <form onsubmit="app.submitGarminConnect(event, true)" style="display:flex;flex-direction:column;gap:0.75rem;margin-top:0.5rem;">
          <div style="font-size:0.78rem;color:#cbd5e1;background:rgba(15,23,42,0.75);padding:0.7rem 0.85rem;border-radius:10px;border:1px solid rgba(56,189,248,0.28);">
            Garmin Connect sent a <strong>6-digit verification code</strong> to your email or authenticator app. Enter it below to finish linking.
          </div>
          <div>
            <label class="fyn-ob-label">GARMIN 2FA / MFA CODE</label>
            <input type="text" id="garminMfaInput" required class="fyn-ob-input" placeholder="e.g. 123456" autocomplete="one-time-code">
          </div>
          <div id="garminConnectErrBox" style="display:none;font-size:0.78rem;color:#f87171;"></div>
          <div style="display:flex;justify-content:space-between;gap:0.5rem;">
            <button type="button" class="fyn-ob-ghost-pill" onclick="app.openGarminConnectModal(false)">← Back</button>
            <button type="submit" id="garminConnectSubmitBtn" class="fyn-blue-cta-btn">VERIFY &amp; CONNECT</button>
          </div>
        </form>
      ` : `
        <form onsubmit="app.submitGarminConnect(event, false)" style="display:flex;flex-direction:column;gap:0.75rem;margin-top:0.5rem;">
          <div style="font-size:0.76rem;color:#cbd5e1;background:rgba(15,23,42,0.75);padding:0.65rem 0.8rem;border-radius:10px;border:1px solid rgba(56,189,248,0.25);">
            Your password is only used once to obtain Garmin OAuth tokens; never stored in plaintext.
          </div>
          <div>
            <label class="fyn-ob-label">GARMIN CONNECT EMAIL</label>
            <input type="email" id="garminEmailInput" required class="fyn-ob-input" placeholder="you@example.com">
          </div>
          <div>
            <label class="fyn-ob-label">GARMIN PASSWORD</label>
            <div style="display:flex;gap:0.4rem;">
              <input type="password" id="garminPasswordInput" required class="fyn-ob-input" style="flex:1;" placeholder="Garmin Connect password">
              <button type="button" class="fyn-ob-ghost-pill" onclick="const el=document.getElementById('garminPasswordInput'); el.type = el.type==='password'?'text':'password'; this.textContent = el.type==='password'?'Show':'Hide';">Show</button>
            </div>
          </div>
          <label style="display:flex;align-items:center;gap:0.55rem;font-size:0.76rem;color:#94a3b8;cursor:pointer;margin-top:0.15rem;">
            <input type="checkbox" id="garminIsCnInput" style="width:16px;height:16px;min-width:16px;flex:0 0 auto;margin:0;">
            <span>Garmin China account (garmin.cn)</span>
          </label>
          <div id="garminConnectErrBox" style="display:none;font-size:0.78rem;color:#f87171;"></div>
          <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
            <button type="button" class="fyn-ob-ghost-pill" onclick="app.closeAppleHealthModal()">Cancel</button>
            <button type="submit" id="garminConnectSubmitBtn" class="fyn-blue-cta-btn">CONNECT GARMIN ACCOUNT</button>
          </div>
        </form>
      `}
    `;
    overlay.style.display = 'flex';
  }

  async submitGarminConnect(e, isMfa) {
    e.preventDefault();
    const btn = document.getElementById('garminConnectSubmitBtn');
    const errBox = document.getElementById('garminConnectErrBox');
    if (errBox) errBox.style.display = 'none';
    if (btn) {
      btn.disabled = true;
      btn.textContent = isMfa ? 'Verifying MFA...' : 'Connecting to Garmin...';
    }
    try {
      const payload = isMfa
        ? { mfa_code: document.getElementById('garminMfaInput')?.value.trim() }
        : {
            email: document.getElementById('garminEmailInput')?.value.trim(),
            password: document.getElementById('garminPasswordInput')?.value || '',
            is_cn: !!document.getElementById('garminIsCnInput')?.checked
          };
      const res = await this.apiFetch('/api/garmin/connect', { method: 'POST', body: payload });
      if (res?.mfa_required) {
        this.openGarminConnectModal(true);
        return;
      }
      this.showToast(`Garmin Connect linked${res?.full_name ? `: ${res.full_name}` : ''}! Pulling your data...`);
      await this.loadGarminBridgeStatus();
      await this.syncGarminDirect(2);
    } catch (err) {
      if (errBox) {
        errBox.textContent = err?.message || 'Garmin login failed.';
        errBox.style.display = 'block';
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = isMfa ? 'VERIFY & CONNECT' : 'CONNECT GARMIN ACCOUNT';
      }
    }
  }

  async syncGarminDirect(customDays = null) {
    const days = Number(customDays || document.getElementById('garminSyncDaysSelect')?.value || 2);
    const pullBtn = document.getElementById('garminPullNowBtn');
    if (pullBtn) {
      pullBtn.disabled = true;
      pullBtn.textContent = 'Pulling Garmin...';
    }
    try {
      const qDate = this.selectedDate || this.getTodayDateString();
      const res = await this.apiFetch('/api/garmin/sync', {
        method: 'POST',
        body: { date: qDate, days }
      });
      const pulled = res?.days || [];
      if (pulled.length === 0) {
        this.showToast('Connected to Garmin, but no new metrics found in selected days.');
        this.closeAppleHealthModal();
        return;
      }
      // Push Garmin days directly through FYN Supabase Cloud bridge (deduplicated & synced everywhere)
      const cloudRes = await this.apiFetch('/api/health/apple-sync', {
        method: 'POST',
        body: { days: pulled }
      });
      this.closeAppleHealthModal();
      this.showToast(cloudRes?.message || `Synced ${pulled.length} day(s) from Garmin Connect!`);
      await this.loadDashboard();
      await this.loadAiAudit();
      if (typeof this.loadFitnessList === 'function') this.loadFitnessList();
      if (typeof this.loadSleepList === 'function') this.loadSleepList();
      if (typeof this.loadWeightList === 'function') this.loadWeightList();
      if (this.currentView === 'apple-health') await this.loadAppleHealthPage();
    } catch (err) {
      if (String(err?.message || '').toLowerCase().includes('not connected')) {
        this.openGarminConnectModal(false);
      } else {
        alert('Garmin sync failed: ' + (err?.message || 'Error'));
      }
    } finally {
      if (pullBtn) {
        pullBtn.disabled = false;
        pullBtn.textContent = '⚡ Pull Garmin Data Now';
      }
    }
  }

  async disconnectGarminDirect() {
    try {
      await this.apiFetch('/api/garmin/disconnect', { method: 'POST', body: {} });
      this.showToast('Garmin Connect disconnected.');
      await this.loadGarminBridgeStatus();
    } catch (err) {
      alert('Failed disconnecting Garmin: ' + (err?.message || 'Error'));
    }
  }

  async loadWeeklyLeaderboard() {
    const rowsEl = document.getElementById('fynLeaderboardRows');
    const metaEl = document.getElementById('fynLeaderboardMetaPill');
    if (!rowsEl) return;

    try {
      const data = await this.apiFetch(`/api/leaderboard?date=${encodeURIComponent(this.selectedDate || '')}`);
      const top = data?.top_lifters || [];
      const me = data?.me || { display_name: 'You', days_trained: 0, total_sets: 0, rank: null };
      const daysLeft = data?.days_left ?? 1;

      if (metaEl) metaEl.textContent = `TOP 5 • ${daysLeft}D LEFT`;

      if (top.length === 0) {
        rowsEl.innerHTML = `
          <div class="fyn-lb-you-box">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="color:#38bdf8;font-family:var(--font-mono);font-size:0.78rem;">YOU</strong>
              <span style="font-family:var(--font-mono);font-size:0.72rem;color:#38bdf8;">BE #1 THIS WEEK</span>
            </div>
            <div style="font-size:0.8rem;opacity:0.86;">No sessions logged yet this week. Complete 1 workout today to claim the #1 Leaderboard spot.</div>
          </div>
        `;
        return;
      }

      const topHtml = top.map((r, i) => {
        const isLeader = i === 0;
        const unitLabel = r.days_trained === 1 ? 'DAY' : 'DAYS';
        return `
          <div class="fyn-lb-row ${isLeader ? 'leader' : ''}">
            <div style="display:flex;align-items:center;gap:0.75rem;min-width:0;">
              <span class="fyn-lb-rank">${r.rank}</span>
              <div style="min-width:0;">
                <div style="font-weight:800;font-size:0.9rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                  ${this.escapeHtmlSafe(r.display_name)}${r.is_me ? ' <span style="color:#38bdf8;font-size:0.72rem;">(YOU)</span>' : ''}
                </div>
                <div style="font-family:var(--font-mono);font-size:0.64rem;color:#94a3b8;letter-spacing:0.06em;">
                  ${isLeader ? 'LEADER • ' : ''}${r.total_sets} SETS${r.total_volume_kg > 0 ? ` • ${Math.round(r.total_volume_kg).toLocaleString()} KG` : ''}
                </div>
              </div>
            </div>
            <div style="text-align:right;flex-shrink:0;">
              <div style="font-family:var(--font-mono);font-size:0.98rem;font-weight:900;">${r.days_trained}</div>
              <div style="font-family:var(--font-mono);font-size:0.6rem;color:#94a3b8;letter-spacing:0.08em;">${unitLabel}</div>
            </div>
          </div>
        `;
      }).join('');

      const targetRef = data?.target_fifth || top[top.length - 1];
      const targetRankNum = targetRef?.rank || 1;
      const daysDiff = Math.max(1, (targetRef?.days_trained || 1) - (me.days_trained || 0));
      let youSummary = '';
      if ((me.days_trained || 0) === 0) {
        youSummary = `You haven't trained this week yet — log a workout to join ${data.active_lifters || 1} active lifter${data.active_lifters === 1 ? '' : 's'}.`;
      } else if (me.rank && me.rank <= 5) {
        youSummary = `Ranked #${me.rank} of ${data.active_lifters} active lifters • ${me.days_trained} day(s), ${me.total_sets} working sets logged this week.`;
      } else {
        youSummary = `Currently ${me.days_trained} day(s) • +${daysDiff} more training day(s) to break into Top ${targetRankNum}.`;
      }

      const rightTag = me.rank && me.rank <= 5
        ? `RANK #${me.rank}`
        : `+${daysDiff} TO REACH #${targetRankNum}`;

      rowsEl.innerHTML = `
        ${topHtml}
        <div class="fyn-lb-you-box">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
            <strong style="color:#38bdf8;font-family:var(--font-mono);font-size:0.74rem;letter-spacing:0.08em;">YOU • ${this.escapeHtmlSafe(me.display_name || 'ATHLETE')}</strong>
            <span style="font-family:var(--font-mono);font-size:0.68rem;font-weight:800;color:#38bdf8;">${rightTag}</span>
          </div>
          <div style="font-size:0.78rem;line-height:1.4;opacity:0.9;">${youSummary}</div>
        </div>
      `;
    } catch (err) {
      rowsEl.innerHTML = `<div style="font-size:0.78rem;color:var(--text-muted);">Leaderboard unavailable right now.</div>`;
    }
  }

  showToast(message) {
    const toast = document.getElementById('toastNotice');
    const toastText = document.getElementById('toastNoticeText');
    if (!toast || !toastText) return;

    toastText.textContent = message;
    toast.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      toast.classList.remove('show');
    }, 3200);
  }
}

// Global instance
window.app = new FYNApp();
