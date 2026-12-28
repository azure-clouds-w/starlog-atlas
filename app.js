/* ============================================================
 * StarLog · app.js
 * 状态 / 任务 / 热力图 / 专注计时 / 星球抽取 / 星空背景
 * ============================================================ */
(function(){
  'use strict';

  const PLANETS = window.PLANETS;
  const RARITY = window.RARITY;
  const drawPlanet = window.drawPlanet;
  const STARCHART_CATALOG = window.STARCHART_CATALOG || [];

  // 兜底：嵌在横版舞台里时保证横版排版（即使 URL 参数丢了）
  try{
    if(window.top !== window.self) document.documentElement.classList.add('mobile-landscape');
  }catch(e){ /* 跨域访问 top 时忽略 */ }

  const KEY = 'starlog.v2';
  const LUCK_CAP = 6;                      // 星运上限（超出不再提升稀有率）
  const OLD_KEY = 'starlog.v1';

  const TITLES = [
    '星际旅人', '见习宇航员', '星尘收集者', '彗星骑手', '星云探索者',
    '银河领航员', '恒星锻造师', '星域守望者', '宇宙织梦者', '银河主宰'
  ];

  const STAGES = [
    { name: '星胚凝聚', lore: '气体与尘埃在引力下坍缩，核心温度不断升高……' },
    { name: '壳层成形', lore: '岩层冷却、地幔开始对流，第一块大陆初见雏形。' },
    { name: '大气与卫星', lore: '火山气体织成大气层，引力捕获了它的第一颗卫星。' },
    { name: '完全体', lore: '一颗星球正式诞生，星图记录下它的坐标。' }
  ];

  const DEFAULT_PICKER_PLANETS = ['P-001', 'P-013', 'P-024'];
  const PICKER_MAX_PLANETS = 7;            // 除「随机跃迁」外最多展示 7 颗（共 2 行 × 4 格）

  const TIMER_PRESETS = [
    { min: 5, name: '试运行' },
    { min: 15, name: '近轨观测' },
    { min: 45, name: '标准观测' },
    { min: 90, name: '深空观测' }
  ];
  const MIN_REWARD_SECONDS = 180;
  const MIN_OBSERVE_MIN = 1;
  const MAX_OBSERVE_MIN = 180;
  const MAX_BREAK_MIN = 60;
  const MAX_ROUNDS = 10;
  const MAX_FAVORITES = 8;
  const MAX_FOCUS_SESSIONS = 1000;
  const MAX_LEDGER = 800;                  // 星尘流水保留条数
  const AI_RECENT_SESSIONS_IN_SUMMARY = 20;
  const APP_VERSION = '2026122836';        // 与 index.html 的 ?v= 保持同步
  const LIVE_KEY = 'starlog.liveTimer';    // 观测中的心跳快照（防杀进程丢数据）
  const LIVE_TICK_MS = 5000;               // 心跳写入间隔
  const AUDIT_MIN_SECONDS = 60;            // ≥1 分钟的零收益结算写审计流水（秒退不写）

  /* ---------- 1. 小工具 ---------- */
  const pad = n => String(n).padStart(2, '0');
  const dateStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const yesterdayStr = () => dateStr(new Date(Date.now() - 86400000));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const $ = id => document.getElementById(id);
  const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const clampInt = (v, lo, hi, fallback) => {
    const n = Number(v);
    if(!isFinite(n)) return fallback;
    return clamp(Math.round(n), lo, hi);
  };
  const fmtDuration = sec => {
    sec = Math.max(0, Math.round(sec));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if(m >= 60){
      const h = Math.floor(m / 60);
      const rm = m % 60;
      return rm ? `${h} 小时 ${rm} 分钟` : `${h} 小时`;
    }
    if(m > 0) return s ? `${m} 分 ${s} 秒` : `${m} 分钟`;
    return `${s} 秒`;
  };
  const presetByMin = min => TIMER_PRESETS.find(p => p.min === min) || null;
  // 预设默认休息：5→无、15→5、45→10、90→15；自定义时长沿用同一分段规则
  const defaultBreakFor = min => (min >= 90 ? 15 : min >= 45 ? 10 : min >= 15 ? 5 : 0);

  /* ---------- 2. 状态 ---------- */
  function freshTimerSettings(){
    return {
      autoBreak: true,
      autoContinue: false,
      hardcore: false,
      rounds: 1,
      breakOverrides: {},
      favorites: [],
      customMinutes: 60
    };
  }

  function freshState(){
    return {
      version: 2,
      date: dateStr(),
      stardust: 0,
      streak: 0,
      lastActive: null,
      checkinCount: 0,
      tasks: [],
      planetProgress: {},
      timerSettings: freshTimerSettings(),
      dailyTasks: [
        { id: 'd1', text: '喝够 8 杯水', done: false },
        { id: 'd2', text: '阅读 10 分钟', done: false },
        { id: 'd3', text: '活动身体 15 分钟', done: false }
      ],
      history: {},
      focusSessions: [],
      ledger: [],
      ledgerBackfill: [],
      ledgerMeta: {},
      codex: {},
      chartCollected: {},
      chartTarget: null,
      chartPoints: 0
    };
  }

  function loadState(){
    try{
      const raw = localStorage.getItem(KEY);
      if(raw){
        const s = Object.assign(freshState(), JSON.parse(raw));
        if(!Array.isArray(s.tasks)) s.tasks = [];
        if(!s.chartCollected || typeof s.chartCollected !== 'object') s.chartCollected = {};
        if(typeof s.chartPoints !== 'number' || !isFinite(s.chartPoints)) s.chartPoints = 0;
        s.chartPoints = Math.max(0, Math.min(5, Math.floor(s.chartPoints)));
        if(typeof s.chartTarget !== 'string') s.chartTarget = null;
        if(!Array.isArray(s.dailyTasks)) s.dailyTasks = [];
        if(!s.history || typeof s.history !== 'object') s.history = {};
        if(!s.codex || typeof s.codex !== 'object') s.codex = {};
        if(!s.planetProgress || typeof s.planetProgress !== 'object' || Array.isArray(s.planetProgress)) s.planetProgress = {};
        s.checkinCount = clampInt(s.checkinCount, 0, LUCK_CAP, 0);
        if(!Array.isArray(s.focusSessions)) s.focusSessions = [];
        s.focusSessions = s.focusSessions.filter(x => x && typeof x === 'object').slice(-MAX_FOCUS_SESSIONS);
        if(!Array.isArray(s.ledger)) s.ledger = [];
        s.ledger = s.ledger
          .filter(x => x && typeof x === 'object' && isFinite(Number(x.delta)))
          .slice(-MAX_LEDGER);

        // 账本纪元 / 期初余额：让 earlyBalance 不再是黑箱
        if(!s.ledgerMeta || typeof s.ledgerMeta !== 'object' || Array.isArray(s.ledgerMeta)) s.ledgerMeta = {};
        if(!Array.isArray(s.ledgerBackfill)) s.ledgerBackfill = [];
        s.ledgerBackfill = s.ledgerBackfill.filter(x => x && typeof x === 'object' && isFinite(Number(x.delta)));
        if(!s.ledgerMeta.epoch){
          const first = s.ledger[0];
          if(!Number.isFinite(Number(s.ledgerMeta.seq))) s.ledgerMeta.seq = s.ledger.length;
          s.ledgerMeta.epoch = first
            ? {
                atIso: first.atIso || new Date().toISOString(),
                balanceBefore: Math.max(0, Math.round(Number(first.balanceAfter) || 0) - Math.round(Number(first.delta) || 0)),
                reason: 'first-ledger-entry'
              }
            // 从未记过账：把纪元推到最早，让历史会话全部走回填，期初 = 余额 − 回填合计
            : { atIso: '1970-01-01T00:00:00.000Z', balanceBefore: null, reason: 'no-ledger-history' };
        }
        // 旧会话结构补全：由 planetId + rewardDust 反推星尘构成；明确「历史会话不追溯自动完成任务」
        (function upgradeLegacySessions(){
          const bonusOf = rarity => {
            const r = RARITY && RARITY[rarity];
            return r && isFinite(Number(r.bonus)) ? Number(r.bonus) : null;
          };
          s.focusSessions.forEach(sess => {
            if(!sess || typeof sess !== 'object') return;
            if(!sess.dustBreakdown){
              const totalDust = Math.max(0, Math.round(Number(sess.rewardDust) || 0));
              const def = sess.planetId ? getPlanet(sess.planetId) : null;
              const rarity = def ? def.rarity : null;
              const rarityBonus = rarity ? bonusOf(rarity) : null;
              let baseDust = 0, rb = 0, tb = 0;
              if(totalDust > 0 && rarityBonus != null && totalDust >= 20 + rarityBonus){
                baseDust = 20;
                rb = rarityBonus;
                tb = totalDust - baseDust - rb;   // 旧版本把「顺手完成任务」的 10 直接并进了奖励
              }else if(totalDust > 0){
                baseDust = Math.min(20, totalDust);
                rb = Math.max(0, totalDust - baseDust);
              }
              sess.dustBreakdown = { baseDust, rarityBonus: rb, taskBonus: tb, totalDust, source: 'reconstructed' };
              sess.legacy = true;
            }
            if(sess.endReason == null || sess.endReason === 'unknown'){
              sess.endReason = 'legacy-unknown';
            }
            if(!sess.endReasonSource){
              sess.endReasonSource = sess.recovered ? 'heartbeat'
                : (/^legacy/.test(sess.endReason) ? 'legacy' : 'recorded');
            }
            if(sess.endReasonRecoverable == null) sess.endReasonRecoverable = !!sess.recovered;
            if(!sess.endReasonNote && sess.endReasonSource === 'legacy'){
              sess.endReasonNote = '旧版本没有记录真实结束原因，不能据此判断是手动退出还是系统异常';
            }
            if(!sess.taskLink){
              const bd = sess.dustBreakdown;
              sess.taskLink = {
                taskId: sess.taskId || null,
                text: sess.project || null,
                linked: !!sess.taskId,
                alreadyDoneAtStart: null,          // 旧数据无从判断
                autoCompleteEnabled: true,         // 规则允许
                autoCompleted: false,              // 迁移本身不执行自动完成
                completedByThis: false,
                undoneAfter: false,
                completionEligible: false,         // 历史会话不参与完成判定
                completionSkippedReason: 'legacy-session-not-migrated',
                legacyBackfill: true,
                progressSeconds: Math.max(0, Math.round(Number(sess.focusSeconds) || 0)),
                // 反推：旧版本当时是否已经自动完成并给过 +10（只是推断，不改任务状态）
                inferredLegacyAutoCompleted: bd.taskBonus > 0 ? true : null,
                inferredLegacyTaskBonus: bd.taskBonus > 0 ? bd.taskBonus : 0
              };
            }
          });
        })();

        // 回填：纪元之后产生、却没有流水记录的会话（旧版本只加余额不记流水）
        (function backfillLedger(){
          const known = new Set();
          s.ledger.forEach(e => { if(e && e.sessionId) known.add(e.sessionId); });
          s.ledgerBackfill.forEach(e => { if(e && e.sessionId) known.add(e.sessionId); });
          const epochMs = Date.parse(s.ledgerMeta.epoch.atIso) || 0;
          s.focusSessions.forEach(sess => {
            if(!sess || !sess.id) return;
            const dust = Math.max(0, Math.round(Number(sess.rewardDust) || 0));
            if(dust <= 0 || known.has(sess.id)) return;
            const endedMs = Date.parse(sess.endedAtIso || sess.startedAtIso || '') || 0;
            if(epochMs && endedMs && endedMs < epochMs) return;
            known.add(sess.id);
            const bd = sess.dustBreakdown || { baseDust: 0, rarityBonus: 0, taskBonus: 0, totalDust: dust };
            const pdef = sess.planetId ? getPlanet(sess.planetId) : null;
            const prarity = pdef ? pdef.rarity : null;
            s.ledgerBackfill.push({
              type: 'focus.backfill',
              category: 'focus',
              at: sess.endedAt || sess.startedAt || '',
              atIso: sess.endedAtIso || sess.startedAtIso || new Date().toISOString(),
              delta: dust,
              sessionId: sess.id,
              taskId: sess.taskId || null,
              project: sess.project || '未关联任务',
              planetId: sess.planetId || null,
              planetName: sess.planetName || (pdef ? pdef.name : null),
              rarity: prarity,
              rarityLabel: prarity && RARITY && RARITY[prarity] ? RARITY[prarity].label : null,
              baseDust: bd.baseDust,
              rarityBonus: bd.rarityBonus,
              taskBonus: bd.taskBonus,
              totalDust: bd.totalDust != null ? bd.totalDust : dust,
              dustBreakdownSource: bd.source || 'reconstructed',
              taskAutoCompletedInferred: sess.taskLink ? sess.taskLink.inferredLegacyAutoCompleted : null,
              migrationId: 'backfill:' + sess.id,
              migratedAtIso: new Date().toISOString(),
              source: 'reconstructed',
              balanceAfter: null,
              note: '旧版本已结算并发放过星尘（含并进奖励里的 +10 任务奖励）；这里只回填流水，不补完成任务、不重复发奖'
            });
          });
        })();
        // 残留观测：上次退出时没有正常结算（杀进程 / 切后台被回收）
        (function settleOrphan(){
          let raw = null;
          try{ raw = JSON.parse(localStorage.getItem(LIVE_KEY) || 'null'); }catch(e){ raw = null; }
          if(!raw || typeof raw !== 'object') return;
          const startedMs = Number(raw.startedAtMs) || 0;
          const elapsedSec = Math.max(0, Math.floor(Number(raw.elapsedSeconds) || 0));
          const plannedSec = Math.max(0, Math.floor(Number(raw.plannedSeconds) || 0));
          try{ localStorage.removeItem(LIVE_KEY); }catch(e){}
          if(!startedMs || elapsedSec < 1) return;
          const endedMs = Math.min(Date.now(), startedMs + elapsedSec * 1000 + 60000);
          s.focusSessions.push({
            id: uid(),
            date: dateStr(new Date(startedMs)),
            project: String(raw.taskText || '').trim() || '未关联任务',
            taskId: raw.taskId || null,
            taskKind: raw.taskKind === 'daily' ? 'daily' : 'free',
            planetId: raw.planetId || null,
            planetName: raw.planetName || null,
            mode: 'unclean-exit',
            startedAt: fmtDateTime(new Date(startedMs)),
            endedAt: fmtDateTime(new Date(endedMs)),
            startedAtIso: new Date(startedMs).toISOString(),
            endedAtIso: new Date(endedMs).toISOString(),
            focusSeconds: elapsedSec,
            plannedSeconds: plannedSec,
            completionPercent: plannedSec > 0 ? Math.round(clamp01(elapsedSec / plannedSec) * 100) : 100,
            pausedSeconds: 0,
            rewardDust: 0,
            dustBreakdown: { baseDust: 0, rarityBonus: 0, taskBonus: 0, totalDust: 0, source: 'recorded' },
            evolutionPercent: 0,
            endReason: 'system-kill',
            endReasonSource: 'heartbeat',
            endReasonRecoverable: false,
            endReasonNote: '进程被杀或切后台未正常结算，由 5 秒心跳快照恢复时长',
            credited: false,
            valid: false,
            taskDoneByThis: false,
            taskLink: {
              taskId: raw.taskId || null,
              text: raw.taskText || null,
              linked: !!raw.taskId,
              alreadyDoneAtStart: !!raw.alreadyDoneAtStart,
              completedByThis: false,
              undoneAfter: false,
              autoComplete: true,
              progressSeconds: elapsedSec
            },
            quickExit: elapsedSec < 60,
            recovered: true,
            note: '由心跳快照恢复：进程被杀/切后台未正常结算，时长保留但不计收益'
          });
          if(s.focusSessions.length > MAX_FOCUS_SESSIONS) s.focusSessions.splice(0, s.focusSessions.length - MAX_FOCUS_SESSIONS);
        })();

        // 计时设置：与存档一起持久化（旧存档缺省时补全）
        s.timerSettings = Object.assign(freshTimerSettings(), (s.timerSettings && typeof s.timerSettings === 'object') ? s.timerSettings : {});
        const ts = s.timerSettings;
        if(!ts.breakOverrides || typeof ts.breakOverrides !== 'object' || Array.isArray(ts.breakOverrides)) ts.breakOverrides = {};
        if(!Array.isArray(ts.favorites)) ts.favorites = [];
        ts.favorites = Array.from(new Set(
          ts.favorites.map(n => clampInt(n, MIN_OBSERVE_MIN, MAX_OBSERVE_MIN, NaN)).filter(n => isFinite(n))
        )).slice(0, MAX_FAVORITES);
        ts.rounds = clampInt(ts.rounds, 1, MAX_ROUNDS, 1);
        ts.customMinutes = clampInt(ts.customMinutes, MIN_OBSERVE_MIN, MAX_OBSERVE_MIN, 60);
        ts.autoBreak = ts.autoBreak !== false;
        ts.autoContinue = !!ts.autoContinue;
        ts.hardcore = !!ts.hardcore;
        // 任务级「重复」规则：清洗历史数据
        const fixRepeat = t => {
          if(!t || typeof t !== 'object') return;
          if(!t.repeat || typeof t.repeat !== 'object' || ['daily', 'everyN', 'weekly', 'custom'].indexOf(t.repeat.mode) < 0){
            delete t.repeat;
            return;
          }
          const r = t.repeat;
          r.gap = clampInt(r.gap, 2, 60, 2);
          if(!Array.isArray(r.weekdays)) r.weekdays = [];
          r.weekdays = Array.from(new Set(
            r.weekdays.map(n => clampInt(n, 1, 7, NaN)).filter(n => isFinite(n))
          )).sort((a, b) => a - b);
          if(!Array.isArray(r.dates)) r.dates = [];
          r.dates = r.dates
            .filter(d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
            .filter((d, i, arr) => arr.indexOf(d) === i)
            .sort()
            .slice(0, 90);
          if(typeof r.start !== 'string') r.start = '';
          if(typeof r.end !== 'string') r.end = '';
          if(typeof r.since !== 'string') r.since = '';
          t.repeat = r;
        };
        s.tasks.forEach(fixRepeat);
        s.dailyTasks.forEach(fixRepeat);
        Object.keys(ts.breakOverrides).forEach(k => {
          ts.breakOverrides[k] = clampInt(ts.breakOverrides[k], 0, MAX_BREAK_MIN, 0);
        });

        // 跨天：重置今日勾选，判断是否断签（历史记录保留）
        if(s.date !== dateStr()){
          s.tasks.forEach(t => { t.done = false; t.pt = 0; });
          s.dailyTasks.forEach(t => { t.done = false; t.pt = 0; });
          s.date = dateStr();
          if(s.lastActive !== yesterdayStr()) s.streak = 0;
          saveState(s);
        }
        return s;
      }

      // 从 v1 迁移
      const oldRaw = localStorage.getItem(OLD_KEY);
      if(oldRaw){
        const o = JSON.parse(oldRaw);
        const s = freshState();
        s.stardust = o.stardust || 0;
        s.streak = o.streak || 0;
        s.lastActive = o.lastActive || null;
        s.tasks = (o.tasks || []).map(t => ({ id: t.id || uid(), text: t.text, done: !!t.done }));
        saveState(s);
        return s;
      }
    }catch(e){ /* 忽略损坏的存档 */ }
    return freshState();
  }

  function saveState(s = state){
    try{ localStorage.setItem(KEY, JSON.stringify(s)); }catch(e){ /* 忽略 */ }
  }

  let state = loadState();
  ensureTaskOrder(state);
  const timerSettings = state.timerSettings;

  // 等级门槛：升到下一级需要 40 + 60 × 当前等级 星尘（第一次两次专注就能升级，之后逐级加码）
  function levelOf(xp){
    let lv = 1, need = 100, acc = 0;   // LV.1 → LV.2 = 40 + 60×1
    while(xp >= acc + need){
      acc += need;
      lv++;
      need = 40 + 60 * lv;
    }
    return { lv, cur: xp - acc, need, title: TITLES[Math.min(lv - 1, TITLES.length - 1)] };
  }

  /* ---------- 星尘结算公式（一处定义，完成 / 中途退出共用） ----------
     基础：6 + 分钟数 × 0.6 —— 时间越长给得越多，短观测不再和长观测同价
     稀有加成：普通 10 / 少见 25 / 稀有 50 / 传说 100，但不足 15 分钟只算一半（避免「3 分钟刷传说」） */
  function baseDustFor(minutes){
    const m = Math.max(0, Number(minutes) || 0);
    return Math.max(6, Math.round(6 + m * 0.6));
  }
  function rarityDustFor(rarity, minutes){
    const bonus = (RARITY[rarity] && RARITY[rarity].bonus) || 0;
    return Math.round(Number(minutes) >= 15 ? bonus : bonus / 2);
  }

  function touchStreak(){
    const today = dateStr();
    if(state.lastActive !== today){
      state.streak = state.lastActive === yesterdayStr() ? state.streak + 1 : 1;
      state.lastActive = today;
    }
  }

  /* ---------- 3. 星运 / 稀有概率 ---------- */
  function rarityWeights(){
    const luck = Math.min(state.checkinCount, LUCK_CAP);
    const w = {
      common: Math.max(36, 68 - luck * 3.6),
      uncommon: 24,
      rare: 7 + luck * 2.8,
      legendary: 1 + luck * 0.8
    };
    const sum = w.common + w.uncommon + w.rare + w.legendary;
    return { w, sum };
  }
  function rarityPercent(){
    const { w, sum } = rarityWeights();
    return Math.round(((w.rare + w.legendary) / sum) * 100);
  }
  function rollPlanet(){
    const { w, sum } = rarityWeights();
    let r = Math.random() * sum;
    let tier = 'common';
    for(const k of ['common', 'uncommon', 'rare', 'legendary']){
      if(r < w[k]){ tier = k; break; }
      r -= w[k];
    }
    const pool = PLANETS.filter(p => p.rarity === tier);
    return pool[Math.floor(Math.random() * pool.length)];
  }
  function getPlanet(id){
    return PLANETS.find(p => p.id === id);
  }

  /** 累加星球演化进度；进度满 1 时收录进图鉴并保留溢出部分 */
  function addPlanetProgress(id, delta){
    const cur = clamp(Number(state.planetProgress[id]) || 0, 0, 0.999);
    const total = cur + Math.max(0, delta);
    if(total >= 1){
      state.codex[id] = (state.codex[id] || 0) + 1;
      const rem = total - 1;
      if(rem > 0.001) state.planetProgress[id] = Math.min(0.999, rem);
      else delete state.planetProgress[id];
      return { collected: true, progress: rem };
    }
    state.planetProgress[id] = total;
    return { collected: false, progress: total };
  }

  /** 已解锁/已收录的星球 ID 列表（按收录顺序） */
  function unlockedPlanetIds(){
    return Object.keys(state.codex || {}).filter(id => state.codex[id] > 0 && getPlanet(id));
  }

  /** Fisher–Yates 洗牌后取前 count 个，不修改原数组 */
  function drawRandomPlanets(pool, count){
    const arr = pool.slice();
    for(let i = arr.length - 1; i > 0; i--){
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr.slice(0, Math.max(0, count));
  }

  /**
   * 每次打开弹窗生成一次星球选择区的候选列表（最多 7 个 ID）：
   * - 已收录 ≥7：随机抽 7 个
   * - 已收录 1～6：全部展示，不足 7 的位置留空
   * - 已收录 0：固定展示 3 颗默认基础星球
   */
  function buildPlanetChoices(){
    const unlocked = unlockedPlanetIds();
    if(unlocked.length >= PICKER_MAX_PLANETS){
      return drawRandomPlanets(unlocked, PICKER_MAX_PLANETS);
    }
    if(unlocked.length > 0){
      return unlocked.slice(0, PICKER_MAX_PLANETS);
    }
    return DEFAULT_PICKER_PLANETS.filter(id => getPlanet(id)).slice(0, PICKER_MAX_PLANETS);
  }

  /* ---------- 4. 渲染 ---------- */
  function totalDone(){
    return state.dailyTasks.filter(t => t.done).length + state.tasks.filter(t => t.done).length;
  }

  /** 老数据补 order：首次迁移按「每日在前、今日在后」的现有顺序编号 */
  function ensureTaskOrder(s = state){
    const all = [...(s.dailyTasks || []), ...(s.tasks || [])];
    if(all.some(t => !Number.isFinite(Number(t.order)))){
      all.forEach((t, i) => { t.order = i; });
      saveState(s);
    }
  }

  function nextTaskOrder(){
    const all = [...state.dailyTasks, ...state.tasks];
    return all.reduce((m, t) => Math.max(m, Number(t.order) || 0), 0) + 1;
  }

  /** 未完成在前、已完成在后；同组内按创建时间（数组顺序）排列 */
  function orderedTasks(list){
    return (list || [])
      .map((task, index) => ({ task, index }))
      .sort((a, b) => {
        const ad = a.task && a.task.done ? 1 : 0;
        const bd = b.task && b.task.done ? 1 : 0;
        return ad - bd || a.index - b.index;
      })
      .map(item => item.task);
  }

  function render(){
    // HUD
    const info = levelOf(state.stardust);
    $('lvText').textContent = `LV.${info.lv}`;
    $('titleText').textContent = info.title;
    $('dustText').textContent = state.stardust;
    $('streakText').textContent = state.streak;
    $('xpFill').style.width = `${Math.min(100, (info.cur / info.need) * 100)}%`;

    // 任务列表：每日任务按各自的「重复」规则决定今天出不出现
    const todayISO = dateStr();
    const activeDaily = state.dailyTasks.filter(t => matchesRepeat(t.repeat, todayISO));
    renderMergedTasks($('taskList'), [...activeDaily, ...state.tasks]);

    // 合并进度：今日到点的每日任务 + 今日自由任务
    const allTotal = activeDaily.length + state.tasks.length;
    const allDone = activeDaily.filter(t => t.done).length + state.tasks.filter(t => t.done).length;
    $('empty').classList.toggle('show', allTotal === 0);
    $('progText').textContent = `${allDone}/${allTotal}`;
    syncSortBtn();
    $('bar').style.width = allTotal ? `${(allDone / allTotal) * 100}%` : '0%';

    // 同步背景星图（形状 = 当前要收集的星图，亮起的星数 = 已点亮星点）
    syncSky();

    syncHistory();
    renderHeatmap();

    // 图鉴数量
    const found = PLANETS.filter(p => state.codex && state.codex[p.id] > 0).length;
    $('codexCount').textContent = `${found}/${PLANETS.length}`;
  }

  /** 在同组、同完成状态的相邻位置之间交换（不跨每日/自由、不跨未完成/已完成） */
  function moveTask(task, dir, list){
    const sameBlock = list.filter(t => !!t.done === !!task.done);
    const at = sameBlock.indexOf(task);
    const to = at + dir;
    if(at < 0 || to < 0 || to >= sameBlock.length) return false;
    const other = sameBlock[to];
    const i = list.indexOf(task), j = list.indexOf(other);
    if(i < 0 || j < 0) return false;
    list[i] = other; list[j] = task;
    return true;
  }

  /** 把 task 挪到 target 原来的位置（同一组、同一完成状态内部） */
  function reorderTo(task, target, list){
    if(task === target) return false;
    if(!!task.done !== !!target.done) return false;
    const block = list.filter(t => !!t.done === !!task.done);
    const from = block.indexOf(task), to = block.indexOf(target);
    if(from < 0 || to < 0) return false;
    block.splice(from, 1);
    block.splice(to, 0, task);
    const slots = [];
    list.forEach((t, i) => { if(!!t.done === !!task.done) slots.push(i); });
    slots.forEach((idx, k) => { list[idx] = block[k]; });
    return true;
  }

  function makeTaskRow(task, kind){
    const li = document.createElement('li');
    li.className = 'task' + (task.done ? ' done' : '');
    li.dataset.id = task.id;
    li.dataset.kind = kind;

    const check = document.createElement('button');
    check.type = 'button';
    check.className = 'check';
    check.setAttribute('aria-label', task.done ? '取消完成' : '标记完成');

    let txt;
    if(taskRenamingId === task.id && !taskEditMode){
      li.classList.add('renaming');
      txt = document.createElement('input');
      txt.type = 'text';
      txt.className = 'tb-input';
      txt.value = task.text;
      txt.setAttribute('aria-label', '修改任务名');
      txt.maxLength = 80;
    }else{
      txt = document.createElement('span');
      txt.className = 'txt';
      txt.textContent = task.text;
    }

    const focus = document.createElement('button');
    focus.type = 'button';
    focus.className = 'focus';
    focus.textContent = '⏱';
    focus.title = '开始专注计时';
    focus.setAttribute('aria-label', '开始专注计时');

    if(taskEditMode){
      li.classList.add('editing');
      check.className = 'drag';
      check.textContent = '⠿';
      check.setAttribute('aria-label', '长按拖动排序');
      check.disabled = false;
      const del = document.createElement('button');
      del.type = 'button'; del.className = 'del'; del.textContent = '×';
      del.setAttribute('aria-label', '删除任务');
      li.append(check, txt, del);
      return li;
    }

    li.append(check, txt, focus);
    return li;
  }

  /** 头部 ≡ / ✓ 按钮的外观跟随排序模式 */
  function syncSortBtn(){
    const btn = $('taskSortBtn');
    if(!btn) return;
    btn.textContent = taskEditMode ? '✓' : '≡';
    btn.title = taskEditMode ? '退出排序 / 删除' : '排序 / 删除任务';
    btn.setAttribute('aria-label', btn.title);
    btn.classList.toggle('on', taskEditMode);
  }

  /** 每日固定与今日自由合成一条列表：每日在前，今日在后 */
  function renderMergedTasks(ul, tasks){
    const keepScroll = ul.scrollTop;   // 列表重建会重置滚动位置，先记下来，避免整页跳回顶部
    // 排序模式：列表不播入场动画、整行接管手势（不然拖动会被浏览器当成滚动）
    ul.classList.toggle('sorting', taskEditMode);
    ul.innerHTML = '';
    // 每日 / 今日共用一条 order：拖动可以跨两类互换位置；
    // 未完成永远在上、已完成沉到底部，各自内部按 order 排。
    const byOrder = (a, b) => (Number(a.order) || 0) - (Number(b.order) || 0);
    const pending = tasks.filter(t => !t.done).sort(byOrder);
    const done = tasks.filter(t => t.done).sort(byOrder);
    [...pending, ...done].forEach(t => {
      ul.appendChild(makeTaskRow(t, state.dailyTasks.includes(t) ? 'daily' : 'free'));
    });
    ul.scrollTop = keepScroll;
  }

  function syncHistory(){
    const today = dateStr();
    const rec = state.history[today] || (state.history[today] = { checks: 0, focus: 0 });
    rec.checks = totalDone();
    if(!rec.focus) rec.focus = 0;
    saveState();
  }

  /* ---------- 5. 热力图 ---------- */
  const nowDate = new Date();
  const heatView = { y: nowDate.getFullYear(), m: nowDate.getMonth() };

  function dayLevel(rec){
    if(!rec) return 0;
    const v = (rec.checks || 0) + (rec.focus || 0) / 900; // 每 15 分钟专注折算 1
    if(v <= 0) return 0;
    if(v < 1.5) return 1;
    if(v < 3) return 2;
    if(v < 5) return 3;
    return 4;
  }

  function renderHeatmap(){
    const { y, m } = heatView;
    $('monthLabel').textContent = `${y}-${pad(m + 1)}`;
    const grid = $('heatGrid');
    grid.innerHTML = '';

    ['一', '二', '三', '四', '五', '六', '日'].forEach(w => {
      const el = document.createElement('div');
      el.className = 'heat-head';
      el.textContent = w;
      grid.appendChild(el);
    });

    const firstDow = new Date(y, m, 1).getDay(); // 0 = 周日
    const offset = (firstDow + 6) % 7;            // 周一为一周开始
    for(let i = 0; i < offset; i++){
      const el = document.createElement('div');
      el.className = 'heat-cell empty';
      grid.appendChild(el);
    }

    const days = new Date(y, m + 1, 0).getDate();
    const today = dateStr();
    for(let d = 1; d <= days; d++){
      const ds = `${y}-${pad(m + 1)}-${pad(d)}`;
      const rec = state.history[ds];
      const cell = document.createElement('div');
      cell.className = 'heat-cell' + (ds === today ? ' today' : '') + (ds > today ? ' future' : '');
      cell.dataset.level = dayLevel(rec);
      const focusMin = rec && rec.focus ? Math.round(rec.focus / 60) : 0;
      const checks = rec ? (rec.checks || 0) : 0;
      cell.title = (checks || focusMin)
        ? `${ds} · 完成 ${checks} 项${focusMin ? ` · 专注 ${focusMin} 分钟` : ''}`
        : `${ds} · 无记录`;
      grid.appendChild(cell);
    }

    // 本月统计
    let daysActive = 0, totalChecks = 0, totalFocus = 0;
    for(let d = 1; d <= days; d++){
      const rec = state.history[`${y}-${pad(m + 1)}-${pad(d)}`];
      if(!rec) continue;
      const c = rec.checks || 0, f = rec.focus || 0;
      if(c > 0 || f > 0){
        daysActive++;
        totalChecks += c;
        totalFocus += f;
      }
    }

    const stats = $('heatStats');
    stats.innerHTML = '';
    const parts = [
      ['打卡天数', `${daysActive} 天`],
      ['完成任务', `${totalChecks} 项`],
      ['专注时长', `${Math.round(totalFocus / 60)} 分钟`],
      ['星运值', `${Math.min(state.checkinCount, LUCK_CAP)}/${LUCK_CAP} · 稀有率 ${rarityPercent()}%`]
    ];
    for(const [k, v] of parts){
      const div = document.createElement('div');
      div.className = 'stat-mini';
      const s = document.createElement('small');
      s.textContent = k;
      const b = document.createElement('b');
      b.textContent = v;
      div.append(s, b);
      stats.appendChild(div);
    }
  }

  $('prevMonth').addEventListener('click', () => {
    heatView.m--;
    if(heatView.m < 0){ heatView.m = 11; heatView.y--; }
    renderHeatmap();
  });
  $('nextMonth').addEventListener('click', () => {
    const now = new Date();
    if(heatView.y === now.getFullYear() && heatView.m === now.getMonth()) return; // 不看未来
    heatView.m++;
    if(heatView.m > 11){ heatView.m = 0; heatView.y++; }
    renderHeatmap();
  });

  // HUD 上的「热力图」小按钮：点开查看打卡热力图（弹窗）
  const heatBtnEl = $('openHeat');
  if(heatBtnEl){
    heatBtnEl.addEventListener('click', () => {
      renderHeatmap();
      openOverlay('heatOverlay');
    });
  }
  const heatOverlayEl = $('heatOverlay');
  if(heatOverlayEl){
    heatOverlayEl.addEventListener('click', e => {
      if(e.target === heatOverlayEl) closeOverlay('heatOverlay');
    });
  }

  /* ---------- 6. 任务交互 ---------- */
  function toggleTask(task){
    if(!task.done){
      task.done = true;
      task.pt = 1; // 标记已点亮过星点，取消完成时要收回
      task.completedAtIso = new Date().toISOString();
      task.completionSource = 'manual';
      task.focusSessionId = null;
      touchStreak();
      const gain = 10 + Math.min(Math.max(state.streak - 1, 0), 5);
      const checkinBefore = state.checkinCount;
      const beforeLv = levelOf(state.stardust).lv;
      state.stardust += gain;
      state.checkinCount = Math.min(LUCK_CAP, state.checkinCount + 1);
      logLedger('task.complete', gain, {
        taskId: task.id,
        task: String(task.text || ''),
        sessionId: null,
        kind: state.dailyTasks.indexOf(task) >= 0 ? 'daily' : 'free',
        streak: state.streak,
        base: 10,
        streakBonus: gain - 10,
        source: 'manual',
        levelBefore: beforeLv
      });
      task.lastGain = gain;
      task.checkinApplied = state.checkinCount > checkinBefore;
      const afterInfo = levelOf(state.stardust);
      saveState();
      render();

      const done = totalDone();
      const p = skyPoint(Math.max(0, done - 1));
      spawnGain(p.x, p.y, `+${gain} ✦`);

      addStarPoint();
      beep(640 + Math.min(state.streak, 8) * 24, .1, 'sine', .06);
      toast(state.streak > 1 ? `连续打卡 ${state.streak} 天 ✦ +${gain} 星尘` : `星尘 +${gain}`);
      if(afterInfo.lv > beforeLv) levelUp(afterInfo);
    }else{
      task.done = false;
      task.completionSource = null;
      task.completedAtIso = null;
      if(task.pt){ task.pt = 0; removeStarPoint(); } // 取消完成，收回这颗星点
      // 若这次完成是「专注顺手完成」带来的 +10，则同一笔流水回退，并把会话标记为已撤销
      const sid = task.focusSessionId || null;
      const linkedSession = sid
        ? (state.focusSessions || []).find(x => x && x.id === sid)
        : null;
      if(linkedSession && !linkedSession.taskBonusRevoked){
        linkedSession.taskBonusRevoked = true;
        if(linkedSession.taskLink) linkedSession.taskLink.undoneAfter = true;
      }
      task.focusSessionId = null;
      const dustBefore = state.stardust;
      const back = Math.max(0, Number(task.lastGain) || 10);   // 按本次实发额回退，避免撤销后多出 1 星尘
      state.stardust = Math.max(0, state.stardust - back);
      if(task.checkinApplied){ state.checkinCount = Math.max(0, state.checkinCount - 1); }
      task.lastGain = null;
      task.checkinApplied = false;
      logLedger('task.undo', state.stardust - dustBefore, {
        taskId: task.id,
        task: String(task.text || ''),
        sessionId: sid,
        kind: state.dailyTasks.indexOf(task) >= 0 ? 'daily' : 'free',
        source: linkedSession ? 'focus.taskBonus' : 'manual',
        gain: -back,
        note: linkedSession ? '撤销由专注自动完成的任务：回退该次任务奖励' : `撤销手动完成：扣回本次实发 ${back} 星尘`
      });
      saveState();
      render();
      beep(300, .08, 'sine', .04);
    }
  }

  let taskEditMode = false;  // 任务排序/删除模式
  let pressTimer = 0;        // 长按计时器
  let longPressDone = null;  // {id, done} 长按已处理，用于忽略随后那一次重复 click
  let taskRenamingId = null; // 正在行内改名的任务 id
  let renameCancelled = false; // Esc 取消：随后那次 focusout 不许再保存
  let taskRenameTimer = 0;   // 长按改名计时器
  let renamePressFired = null; // 长按改名已触发，用于忽略随后那一次 click

  function bindList(ul){
    const taskFromEvent = e => {
      const li = e.target.closest('.task');
      if(!li) return null;
      const kind = li.dataset.kind === 'daily' ? 'daily' : 'free';
      const list = kind === 'daily' ? state.dailyTasks : state.tasks;
      const task = list.find(t => t.id === li.dataset.id);
      return task ? { task, kind, list, li } : null;
    };

    // 排序模式：按下即抓，整行脱离文档流跟手浮动，占位块按行中线换位
    let drag = null;
    function scrollParentOf(el){
      let n = el.parentElement;
      while(n && n !== document.body){
        const st = getComputedStyle(n);
        if(/(auto|scroll)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 2) return n;
        n = n.parentElement;
      }
      return null;
    }
    // 抓起：留一个同尺寸占位块，把整行改成 fixed 悬浮在手指下
    // 尺寸和抓握偏移都取按下那一刻的数据，避免「手一抬行就跳一下」
    function liftRow(e){
      const li = drag.li;
      const r = drag.rect || li.getBoundingClientRect();
      drag.dx = drag.downX - r.left;
      drag.dy = drag.downY - r.top;
      const ph = document.createElement('div');
      ph.className = 'task-ph';
      ph.style.width = r.width + 'px';
      ph.style.height = r.height + 'px';
      drag.ph = ph;
      li.parentNode.insertBefore(ph, li);
      li.classList.add('dragging');
      li.style.position = 'fixed';
      li.style.left = r.left + 'px';
      li.style.top = r.top + 'px';
      li.style.width = r.width + 'px';
      li.style.height = r.height + 'px';
      li.style.boxSizing = 'border-box';
      li.style.margin = '0';
      li.style.zIndex = '40';
      li.style.pointerEvents = 'none';
      beep(600, .05, 'square', .04);
      moveRow(e);
    }
    function moveRow(e){
      drag.li.style.left = (e.clientX - drag.dx) + 'px';
      drag.li.style.top = (e.clientY - drag.dy) + 'px';
      reorderPlaceholder(e.clientY);
    }
    function reorderPlaceholder(y){
      const ph = drag.ph, parent = ph.parentNode;
      const isDone = drag.li.classList.contains('done');
      const peers = [...parent.children].filter(el =>
        el !== ph && el !== drag.li && el.classList.contains('task') && el.classList.contains('done') === isDone);
      const refNode = peers.find(el => {
        const r = el.getBoundingClientRect();
        return y < r.top + r.height / 2;
      }) || null;
      const kids = [...parent.children];
      const cur = kids.indexOf(ph);
      if(refNode){
        if(kids.indexOf(refNode) === cur + 1) return;
        parent.insertBefore(ph, refNode);
      }else{
        const last = peers[peers.length - 1];
        if(!last || cur === kids.length - 1) return;
        parent.insertBefore(ph, last.nextSibling);
      }
      beep(560, .04, 'square', .03);
    }
    function edgeScroll(y){
      const sp = drag.scrollEl || (drag.scrollEl = scrollParentOf(drag.ph));
      if(!sp) return;
      const r = sp.getBoundingClientRect(), m = 40;
      if(y < r.top + m) sp.scrollTop -= Math.min(16, r.top + m - y);
      else if(y > r.bottom - m) sp.scrollTop += Math.min(16, y - (r.bottom - m));
    }
    function onDragMove(e){
      if(!drag) return;
      if(!drag.active){
        if(Math.abs(e.clientY - drag.startY) < 4) return;   // 4px 内当点击，不动
        drag.active = true;
        liftRow(e);
      }else{
        moveRow(e);
      }
      if(e.cancelable) e.preventDefault();
      edgeScroll(e.clientY);
    }
    const endDrag = () => {
      document.removeEventListener('pointermove', onDragMove);
      document.removeEventListener('pointerup', endDrag);
      document.removeEventListener('pointercancel', endDrag);
      if(!drag) return;
      const d = drag; drag = null;
      if(!d.active) return;                    // 只是点了一下，不算拖动
      // 先让悬浮行滑回占位块，再回填 DOM（避免落点瞬移）
      const slot = d.ph.getBoundingClientRect();
      d.li.style.transition = 'left .12s ease, top .12s ease';
      d.li.style.left = slot.left + 'px';
      d.li.style.top = slot.top + 'px';
      setTimeout(() => {
        const parent = d.ph.parentNode;
        d.li.style.cssText = '';
        d.li.classList.remove('dragging');
        if(parent) parent.replaceChild(d.li, d.ph);
        // 按屏幕上的真实顺序回写 order
        const all = [...state.dailyTasks, ...state.tasks];
        const byId = new Map(all.map(t => [t.id, t]));
        [...ul.querySelectorAll('.task')].forEach((li, i) => {
          const t = byId.get(li.dataset.id);
          if(t) t.order = i;
        });
        all.forEach((t, i) => { if(!ul.querySelector(`.task[data-id="${t.id}"]`)) t.order = 400 + i; });
        saveState();
        ul.classList.add('no-in');      // 这一轮重建不播入场动画，否则整列会「重新蹦一遍」
        render();
        setTimeout(() => ul.classList.remove('no-in'), 90);
      }, 125);
    };

    // 长按 550ms：手动勾选 / 取消（不开计时器）
    ul.addEventListener('pointerdown', e => {
      if(e.target.closest('.del') || e.target.closest('.move')) return;
      const hit = taskFromEvent(e);
      if(!hit) return;
      if(taskEditMode){                       // 排序模式：按下就抓住，移动 4px 即开始跟随
        const r0 = hit.li.getBoundingClientRect();
        drag = { task: hit.task, li: hit.li, list: hit.list, startY: e.clientY,
                 downX: e.clientX, downY: e.clientY, rect: { left: r0.left, top: r0.top, width: r0.width, height: r0.height },
                 active: false, ph: null, dx: 0, dy: 0, scrollEl: null };
        document.addEventListener('pointermove', onDragMove, { passive: false });
        document.addEventListener('pointerup', endDrag);
        document.addEventListener('pointercancel', endDrag);
        return;
      }
      // 正常模式：长按文字 500ms 开始行内改名（点击仍是主行动，不受影响）
      if(!e.target.closest('.txt')) return;
      if(taskRenameTimer) clearTimeout(taskRenameTimer);
      const startX = e.clientX, startY = e.clientY;
      const moveGuard = ev => {
        if(Math.abs(ev.clientX - startX) > 10 || Math.abs(ev.clientY - startY) > 10) cancelRenamePress();
      };
      document.addEventListener('pointermove', moveGuard);
      const offGuard = () => document.removeEventListener('pointermove', moveGuard);
      taskRenameTimer = setTimeout(() => {
        taskRenameTimer = 0;
        offGuard();
        taskRenamingId = hit.task.id;
        renameCancelled = false;
        renamePressFired = hit.task.id;
        render();
        const input = document.querySelector('#taskList .tb-input');
        if(input){ input.focus(); input.select(); }
        beep(640, .05, 'square', .04);
      }, 500);
      function cancelRenamePress(){
        if(taskRenameTimer){ clearTimeout(taskRenameTimer); taskRenameTimer = 0; }
        offGuard();
      }
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => {
      ul.addEventListener(ev, () => {
        if(pressTimer){ clearTimeout(pressTimer); pressTimer = 0; }
        if(taskRenameTimer){ clearTimeout(taskRenameTimer); taskRenameTimer = 0; }
      });
    });

    ul.addEventListener('contextmenu', e => {
      if(e.target.closest('.task')) e.preventDefault();
    });

    ul.addEventListener('click', e => {
      const hit = taskFromEvent(e);
      if(!hit) return;
      const { task, kind, list } = hit;

      if(e.target.closest('.del')){
        if(!taskEditMode) return;
        const idx = list.indexOf(task);
        if(idx >= 0) list.splice(idx, 1);
        saveState();
        render();
        beep(300, .07, 'triangle', .04);
        return;
      }
      if(taskEditMode){
        return;   // 排序模式下点行本身不勾选、不进专注
      }
      if(e.target.closest('.tb-input')) return;
      if(taskRenamingId === task.id) return;              // 正在改名，点行不勾选、不进计时
      if(renamePressFired === task.id){ renamePressFired = null; return; }  // 长按改名后补发的 click
      if(e.target.closest('.focus')){ openTimer(task, kind); return; }
      if(longPressDone && longPressDone.id === task.id && !!task.done === longPressDone.done){
        longPressDone = null; return;   // 长按后浏览器补发的 click，忽略
      }

      // 已完成的再点 = 取消完成；未完成的点 = 进入这个任务的专注界面（带它保存的时长）
      if(task.done){ toggleTask(task); return; }
      if(timer.phase === 'focus' && timer.running){
        toast('正在观测中 · 先结束当前观测');
        return;
      }
      // 没设置过专注（还没跑过一次计时）的任务：点一下 = 直接打勾
      // 设置过的任务：点一下 = 进它自己的专注界面（沿用上次时长）
      const preset = task.focusPreset;
      if(!preset || !isFinite(Number(preset.minutes))){
        toggleTask(task);
        if(!state.timerHinted){
          state.timerHinted = true;
          saveState();
          setTimeout(() => toast('想计时？点任务右边的 ⏱ 设时长'), 1100);
        }
        return;
      }
      openTimer(task, kind, { autoStart: true });   // 设置过的任务：点一下直接开跑，沿用上次设置
    });
  }
  /* ---------- 任务行内改名（长按文字 500ms，口径同本地歌单改名） ---------- */
  function renameTask(taskId, raw){
    const task = [...state.dailyTasks, ...state.tasks].find(t => t.id === taskId);
    if(!task) return false;
    const nm = String(raw || '').trim().slice(0, 80);
    if(!nm){ toast('任务名不能为空'); return false; }
    if(nm === task.text) return true;
    task.text = nm;
    saveState();
    render();
    toast(`已改名为「${nm}」`);
    return true;
  }

  $('taskList').addEventListener('keydown', e => {
    const input = e.target.closest('.tb-input');
    if(!input) return;
    if(e.key === 'Enter'){ e.preventDefault(); input.blur(); }
    else if(e.key === 'Escape'){
      e.preventDefault();
      renameCancelled = true;   // 先打标记：render 拆掉输入框时会补发 focusout
      taskRenamingId = null;
      render();
    }
  });

  $('taskList').addEventListener('focusout', e => {
    const input = e.target.closest('.tb-input');
    if(!input) return;
    if(renameCancelled){ renameCancelled = false; return; }   // Esc 取消：不保存
    if(!input.isConnected) return;
    const li = input.closest('.task');
    const id = li ? li.dataset.id : null;
    const val = input.value;
    taskRenamingId = null;
    if(!id || !renameTask(id, val)) render();
  });

  bindList($('taskList'));

  $('addForm').addEventListener('submit', e => {
    e.preventDefault();
    const input = $('taskInput');
    const text = input.value.trim();
    if(!text){ input.focus(); return; }
    state.tasks.push({ id: uid(), text, done: false, order: nextTaskOrder() });
    input.value = '';
    saveState();
    render();
    beep(520, .08, 'triangle', .05);
  });

  /* ---------- 7. 反馈（提示 / 飘字 / 升级 / 音效） ---------- */
  let toastTimer;
  function toast(msg){
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
  }

  function spawnGain(x, y, text){
    const el = document.createElement('div');
    el.className = 'float-gain';
    el.textContent = text;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1200);
  }

  function levelUp(info){
    const el = $('levelup');
    $('levelupText').textContent = `LV.${info.lv} · ${info.title}`;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 1900);
    [0, 140, 280].forEach((d, i) => setTimeout(() => beep(660 + i * 220, .18, 'sine', .07), d));
  }

  let soundOn = localStorage.getItem('starlog.sound') !== 'off';
  let audioCtx = null;
  function beep(freq = 660, dur = .1, type = 'sine', vol = .05){
    if(!soundOn) return;
    try{
      audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
      if(audioCtx.state === 'suspended') audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(vol, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + dur);
    }catch(e){ /* 静默失败 */ }
  }
  const soundBtn = $('soundBtn');
  soundBtn.addEventListener('click', () => {
    soundOn = !soundOn;
    localStorage.setItem('starlog.sound', soundOn ? 'on' : 'off');
    syncSoundBtn();
    if(soundOn) beep(720, .1, 'sine', .06);
  });
  function syncSoundBtn(){
    soundBtn.textContent = soundOn ? '🔊' : '🔇';
    soundBtn.style.opacity = soundOn ? 1 : .55;
  }

  /* ---------- 8. 星空 & 星座画布（像素风） ---------- */
  const canvas = $('sky');
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0;

  const bgStars = [];
  const particles = [];
  const shooting = [];
  const litAnim = new Map();        // 星点下标 → 点亮时刻（用于闪光动画）
  // 逐颗点亮动画：shown = 当前已亮的星数；grow = 正在向下一颗星推进的连线
  const skyAnim = { shown: 0, grow: null };
  let lastT = performance.now() / 1000;
  let nextShoot = 3;

  // 背景星图 = 当前正在收集的那张星图的真实星座形状（数据见 charts-sky.js）
  const sky = { id: null, stars: [], edges: [], lit: 0, aspect: 1.6, lineColor: '165,228,248' };
  const skyArea = { x0: 0, x1: 0, y0: 0, y1: 0 };   // 可用来画星图的空白区域
  const skyBox = { x0: 0, x1: 0, y0: 0, y1: 0 };    // 星图实际画出来的矩形

  function layoutSkyBox(){
    const ax0 = skyArea.x0, ax1 = skyArea.x1, ay0 = skyArea.y0, ay1 = skyArea.y1;
    const ratio = Math.max(0.15, Math.min(4, sky.aspect || 1.6));
    let bw = Math.max(120, ax1 - ax0), bh = Math.max(80, ay1 - ay0);
    if(bw / bh > ratio) bw = bh * ratio; else bh = bw / ratio;
    if(bh > 560){ bw *= 560 / bh; bh = 560; }     // 别铺得太满
    if(bw > 860){ bh *= 860 / bw; bw = 860; }
    skyBox.x0 = ax0 + ((ax1 - ax0) - bw) / 2;
    skyBox.x1 = skyBox.x0 + bw;
    skyBox.y0 = ay0 + ((ay1 - ay0) - bh) / 2;
    skyBox.y1 = skyBox.y0 + bh;
  }

  function updateSkyBox(){
    const col = document.querySelector('.col');
    const cr = col.getBoundingClientRect();
    if(W > 900 && cr.left > 240){
      // 任务列在右侧：星图画在它左边的空白里
      skyArea.x0 = 32; skyArea.x1 = cr.left - 32;
    }else{
      // 窄屏：星图铺满背景（在面板背后）
      skyArea.x0 = W * 0.07; skyArea.x1 = W * 0.93;
    }
    skyArea.y0 = H * 0.18; skyArea.y1 = H * 0.84;
    layoutSkyBox();
  }

  function skyPoint(i){
    const n = sky.stars.length;
    if(!n) return { x: (skyBox.x0 + skyBox.x1) / 2, y: (skyBox.y0 + skyBox.y1) / 2 };
    const s = sky.stars[((i % n) + n) % n];
    return {
      x: skyBox.x0 + s[0] * (skyBox.x1 - skyBox.x0),
      y: skyBox.y0 + s[1] * (skyBox.y1 - skyBox.y0)
    };
  }

  // 与星图生成器一致的星点尺寸（视星等 → 像素边长）
  function starPx(mag){
    if(mag <= 0.6) return 6;
    if(mag <= 1.5) return 5;
    if(mag <= 2.3) return 4;
    if(mag <= 3.1) return 3;
    if(mag <= 3.9) return 2;
    return 1;
  }

  /** 把背景星图同步成当前要收集的星图；已点亮星点（0~5）决定亮起多少颗星 */
  function syncSky(){
    const shapes = window.STARCHART_SHAPES || {};
    const id = state.chartTarget;
    if(sky.id !== id){
      sky.id = id;
      const shape = shapes[id] || null;
      sky.stars = shape ? shape.stars : [];
      sky.edges = shape ? shape.edges : [];
      sky.aspect = shape && shape.aspect ? shape.aspect : 1.6;
      // 连线颜色和星图一致：西方星座淡青、中国星官淡金
      sky.lineColor = (id || '').startsWith('western/') ? '165,228,248' : '238,206,118';
      layoutSkyBox();
      sky.lit = 0;
      litAnim.clear();
      skyAnim.shown = 0;
      skyAnim.grow = null;
    }
    const n = sky.stars.length;
    if(!n){ sky.lit = 0; return; }
    const pts = Math.max(0, Math.min(state.chartPoints, CHART_NEED));
    let lit = pts >= CHART_NEED ? n : Math.round((pts / CHART_NEED) * n);
    if(pts > 0 && lit < 1) lit = 1;          // 星点少的星图，第一颗星点也要点亮至少 1 颗星
    sky.lit = Math.min(n, lit);
  }

  /** 点亮第 i 颗星（i 就是当前已亮星数） */
  function lightStar(i, t){
    skyAnim.shown = i + 1;
    litAnim.set(i, t);
    const p = skyPoint(i);
    burst(p.x, p.y, 16);
    beep(640 + (i % 5) * 70, .05, 'sine', .022);
  }

  /**
   * 逐颗点亮：星点一颗一颗地亮。
   * 每亮下一颗星之前，先把它与已亮星相连的星官连线从已亮的一端「推进」过去，
   * 线走到头，这颗星才亮起来。
   */
  function stepSkyLight(t, dt){
    const n = sky.stars.length;
    if(!n){ skyAnim.shown = 0; skyAnim.grow = null; return; }
    if(skyAnim.shown > sky.lit){            // 星点被收回：直接熄到目标数量
      skyAnim.shown = sky.lit;
      skyAnim.grow = null;
      return;
    }
    if(skyAnim.shown >= sky.lit){ skyAnim.grow = null; return; }

    const i = skyAnim.shown;                // 下一颗要点亮的星
    if(!skyAnim.grow){
      const froms = [];                      // 已亮的相邻星（连线起点）
      for(const [a, b] of sky.edges){
        if(a === i && b < i) froms.push(b);
        else if(b === i && a < i) froms.push(a);
      }
      if(froms.length){
        const remain = Math.max(1, sky.lit - skyAnim.shown);
        const dur = Math.max(.07, Math.min(.34, 2.4 / remain));   // 要亮的星多时线走快一点
        skyAnim.grow = { to: i, froms, p: 0, dur };
      }else{
        lightStar(i, t);                     // 没有连线（第一颗星 / 独立星官）：直接亮
      }
      return;
    }
    const g = skyAnim.grow;
    g.p += dt / g.dur;
    if(g.p >= 1){
      skyAnim.grow = null;
      lightStar(g.to, t);
    }
  }

  function resize(){
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    bgStars.length = 0;
    const count = Math.min(260, Math.round((W * H) / 9000));
    for(let i = 0; i < count; i++){
      bgStars.push({
        x: Math.floor(Math.random() * W),
        y: Math.floor(Math.random() * H),
        s: Math.random() < 0.22 ? 2 : 1,
        a: Math.random() * 0.6 + 0.25,
        sp: Math.random() * 1.6 + 0.4,
        ph: Math.random() * Math.PI * 2,
        vy: Math.random() * 0.02 + 0.004
      });
    }
    updateSkyBox();
  }

  function burst(x, y, n = 24){
    for(let i = 0; i < n; i++){
      const a = Math.random() * Math.PI * 2;
      const sp = 40 + Math.random() * 160;
      const r = Math.random();
      particles.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0,
        max: 0.5 + Math.random() * 0.6,
        r: 1 + Math.random() * 2,
        color: r < 0.5 ? '252,211,77' : (r < 0.75 ? '125,211,252' : '167,139,250')
      });
    }
  }

  function spawnShooting(){
    const dir = Math.random() < 0.5 ? 1 : -1;
    const sp = 460 + Math.random() * 300;
    shooting.push({
      x: dir === 1 ? -40 : W + 40,
      y: Math.random() * H * 0.4,
      vx: dir * sp,
      vy: sp * 0.42,
      life: 0,
      max: 1.1
    });
  }

  function drawConstellation(t){
    const n = sky.stars.length;
    if(!n) return;
    const shown = skyAnim.shown;
    const grow = skyAnim.grow;
    const pts = [];
    for(let i = 0; i < n; i++){
      pts.push(Object.assign(skyPoint(i), { lit: i < shown, mag: sky.stars[i][2] }));
    }
    const k = Math.max(1, Math.min(2.4, (skyBox.x1 - skyBox.x0) / 252));   // 与星图 PNG 同比例的缩放
    const lc = sky.lineColor;
    const dash = Math.max(3, Math.round(3 * k));

    // 1) 星官连线（虚线，和星图里一样）：先把整张基础星图的连线铺满
    ctx.save();
    ctx.setLineDash([dash, dash]);
    ctx.lineWidth = Math.max(2, Math.min(3, Math.round(k * 1.2)));
    ctx.strokeStyle = `rgba(${lc},.62)`;
    for(const [a, b] of sky.edges){
      if(a >= n || b >= n) continue;
      ctx.beginPath();
      ctx.moveTo(pts[a].x, pts[a].y);
      ctx.lineTo(pts[b].x, pts[b].y);
      ctx.stroke();
    }

    // 2) 已点亮的星之间：金色发光连线；正在推进的那段：金色从已亮的一端走过去
    for(const [a, b] of sky.edges){
      if(a >= n || b >= n) continue;
      const bothLit = pts[a].lit && pts[b].lit;
      if(bothLit){
        ctx.strokeStyle = 'rgba(252,211,77,.75)';
        ctx.shadowColor = 'rgba(252,211,77,.9)';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.moveTo(pts[a].x, pts[a].y);
        ctx.lineTo(pts[b].x, pts[b].y);
        ctx.stroke();
        ctx.shadowBlur = 0;
      }else if(grow){
        let from = -1;
        if(grow.to === a && pts[b].lit) from = b;
        else if(grow.to === b && pts[a].lit) from = a;
        if(from >= 0){
          const p0 = pts[from], p1 = pts[grow.to];
          const ex = p0.x + (p1.x - p0.x) * grow.p;
          const ey = p0.y + (p1.y - p0.y) * grow.p;
          ctx.strokeStyle = 'rgba(255,226,138,.95)';
          ctx.shadowColor = 'rgba(252,211,77,1)';
          ctx.shadowBlur = 12;
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(ex, ey);
          ctx.stroke();
          ctx.shadowBlur = 0;
          ctx.fillStyle = '#fffbea';
          ctx.fillRect(Math.round(ex) - 2, Math.round(ey) - 2, 4, 4);
        }
      }
    }
    ctx.restore();

    // 3) 基础星点：和星图里一样 —— 亮黄方块 + 亮核 + 亮星十字闪光（大小对应视星等）
    for(let i = 0; i < n; i++){
      const p = pts[i];
      const size = Math.max(2, Math.round(starPx(p.mag) * k));
      const half = Math.floor(size / 2);
      const x = Math.round(p.x), y = Math.round(p.y);
      if(size >= 4){                                  // 亮星的暖色外晕
        ctx.fillStyle = 'rgba(78,66,28,.95)';
        ctx.fillRect(x - half - 1, y - half - 1, size + 2, size + 2);
      }
      ctx.fillStyle = '#ffe26e';
      ctx.fillRect(x - half, y - half, size, size);
      const core = Math.max(1, size - 2);             // 亮核
      ctx.fillStyle = '#fffad8';
      ctx.fillRect(x - Math.floor(core / 2), y - Math.floor(core / 2), core, core);
      if(p.mag <= 1.8 && size >= 3){                  // 最亮的星加十字闪光
        const arm = size >= 5 ? 3 : 2;
        ctx.fillStyle = '#ffe26e';
        ctx.fillRect(x - half - arm, y, arm, 1);
        ctx.fillRect(x + half + 1, y, arm, 1);
        ctx.fillRect(x, y - half - arm, 1, arm);
        ctx.fillRect(x, y + half + 1, 1, arm);
      }
    }

    // 4) 已点亮的星：在基础星点上叠一层金色辉光（点亮反馈）
    for(let i = 0; i < shown; i++){
      const p = pts[i];
      const size = Math.max(2, Math.round(starPx(p.mag) * k));
      const anim = litAnim.get(i);
      const age = anim === undefined ? 9 : t - anim;
      const pulse = 1 + (age < 1 ? Math.max(0, 1 - age) * 1.4 : 0) + Math.sin(t * 2 + i) * 0.12;
      const rad = (12 + size * 2.6) * pulse;

      const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad);
      glow.addColorStop(0, 'rgba(255,244,200,.9)');
      glow.addColorStop(0.35, 'rgba(252,211,77,.4)');
      glow.addColorStop(1, 'rgba(252,211,77,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
      ctx.fill();

      const s = Math.max(2, Math.round(size * pulse));
      const cx = Math.round(p.x - s / 2), cy = Math.round(p.y - s / 2);
      ctx.fillStyle = '#fffbea';
      ctx.shadowColor = 'rgba(252,211,77,1)';
      ctx.shadowBlur = 14;
      ctx.fillRect(cx, cy, s, s);
      ctx.shadowBlur = 0;
    }

    // 5) 下一颗待点亮的星：一闪一闪提示
    if(grow && grow.to < n){
      const p = pts[grow.to];
      const a = 0.5 + 0.42 * Math.sin(t * 9);
      const r = 6 + 2 * Math.sin(t * 9);
      ctx.strokeStyle = `rgba(255,235,160,${(0.35 + 0.35 * a).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(p.x - r), Math.round(p.y - r), Math.round(r * 2), Math.round(r * 2));
    }
  }

  function loop(){
    const t = performance.now() / 1000;
    const dt = Math.min(t - lastT, 0.05);
    lastT = t;

    ctx.clearRect(0, 0, W, H);

    // 1) 背景星（像素方块）
    for(const s of bgStars){
      s.y += s.vy * (dt * 60);
      if(s.y > H + 2){ s.y = -2; s.x = Math.floor(Math.random() * W); }
      const a = s.a * (0.55 + 0.45 * Math.sin(t * s.sp + s.ph));
      ctx.fillStyle = `rgba(205,225,255,${Math.max(0, a).toFixed(3)})`;
      ctx.fillRect(s.x, Math.round(s.y), s.s, s.s);
    }

    // 2) 星座
    drawConstellation(t);

    // 3) 流星
    nextShoot -= dt;
    if(nextShoot <= 0){
      spawnShooting();
      nextShoot = 4 + Math.random() * 6;
    }
    for(let i = shooting.length - 1; i >= 0; i--){
      const s = shooting[i];
      s.life += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      if(s.life > s.max){ shooting.splice(i, 1); continue; }

      const alpha = Math.min(1, s.life * 6) * Math.min(1, (s.max - s.life) * 3);
      const tx = s.x - s.vx * 0.1;
      const ty = s.y - s.vy * 0.1;
      const grad = ctx.createLinearGradient(s.x, s.y, tx, ty);
      grad.addColorStop(0, `rgba(255,255,255,${alpha.toFixed(3)})`);
      grad.addColorStop(1, 'rgba(125,211,252,0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(tx, ty);
      ctx.stroke();

      ctx.fillStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
      ctx.shadowColor = 'rgba(125,211,252,1)';
      ctx.shadowBlur = 12;
      ctx.fillRect(Math.round(s.x), Math.round(s.y), 2, 2);
      ctx.shadowBlur = 0;
    }

    // 4) 点亮粒子（方块）
    for(let i = particles.length - 1; i >= 0; i--){
      const p = particles[i];
      p.life += dt;
      if(p.life >= p.max){ particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.96;
      p.vy = p.vy * 0.96 + 30 * dt;
      const k = 1 - p.life / p.max;
      ctx.fillStyle = `rgba(${p.color},${(k * k).toFixed(3)})`;
      const sz = Math.max(1, Math.round(p.r * k * 2));
      ctx.fillRect(Math.round(p.x), Math.round(p.y), sz, sz);
    }

    // 5) 星点逐颗点亮（连线推进到下一颗星时亮起）
    stepSkyLight(t, dt);

    requestAnimationFrame(loop);
  }

  /* ---------- 9. 专注计时 ---------- */
  const timer = {
    task: null,
    taskKind: 'free',        // daily | free
    duration: 45 * 60,
    pick: 'random',
    def: null,
    isRandom: true,
    elapsed: 0,
    running: false,
    paused: false,
    raf: 0,
    last: 0,
    stage: -1,
    phase: 'idle',         // idle | focus | break | wait | result
    round: 1,
    rounds: 1,
    breakTotal: 0,
    breakElapsed: 0,
    cycleFocus: 0,
    cycleDust: 0,
    customMode: false,
    lowReward: false,
    resultAction: null,
    planetChoices: [],       // 本次弹窗打开期间固定的候选星球 ID（不含随机跃迁）
    startedAt: 0,            // 当前这一轮观测的真实开始时间（ms）
    pausedMs: 0,             // 当前轮累计暂停时长（ms）
    pausedAt: 0              // 当前轮最近一次暂停的开始时间（ms）
  };

  function openOverlay(id){ $(id).classList.add('open'); }
  function closeOverlay(id){
    if(id === 'timerOverlay' && timer.phase === 'focus' && timer.running){
      exitFocusMidway('overlay-close');  // 关闭弹层：按完成比例结算 / 硬核清零
      return;
    }
    $(id).classList.remove('open');
    // 从「我的」叠上来的子层（热力图 / 星球图鉴 / 数据），关掉后回到「我的」，不要一下跳回主界面
    if((id === 'heatOverlay' || id === 'codexOverlay' || id === 'dataOverlay') && meReturnPending){
      meReturnPending = false;
      openOverlay('meOverlay');
      updateDataUsage();
    }
    if(id === 'timerOverlay'){
      timer.running = false;
      timer.paused = false;
      cancelAnimationFrame(timer.raf);
      clearLiveSnapshot();
      stopResultAnim();
      timer.phase = 'idle';
      timer.resultAction = null;
      localMusicDuck(false);
      const so = document.getElementById('settingsOverlay');
      if(so) so.classList.remove('open');
    }
  }
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => closeOverlay(btn.dataset.close));
  });


  function showTimerPanel(name){
    $('timerModal').classList.toggle('is-result', name === 'result');
    $('timerSetup').hidden = name !== 'setup';
    $('timerRun').hidden = name !== 'run';
    $('timerBreak').hidden = name !== 'break';
    $('timerNext').hidden = name !== 'next';
    $('timerResult').hidden = name !== 'result';
    $('abandonBtn').hidden = name !== 'run';
  }

  function breakMinutesFor(min){
    const o = timerSettings.breakOverrides[String(min)];
    if(typeof o === 'number' && isFinite(o)) return clampInt(o, 0, MAX_BREAK_MIN, defaultBreakFor(min));
    return defaultBreakFor(min);
  }

  function openTimer(task, kind, opt){
    timer.task = task;
    timer.taskKind = kind || (state.dailyTasks.includes(task) ? 'daily' : 'free');
    timer.startedAt = 0;
    timer.pausedMs = 0;
    timer.pausedAt = 0;
    timer.duration = 45 * 60;             // 默认选中 45 分钟（标准观测）
    timer.pick = 'random';
    timer.def = null;
    timer.isRandom = true;
    timer.elapsed = 0;
    timer.running = false;
    timer.paused = false;
    timer.stage = -1;
    timer.phase = 'idle';
    timer.round = 1;
    timer.rounds = timerSettings.rounds;
    timer.breakTotal = 0;
    timer.breakElapsed = 0;
    timer.cycleFocus = 0;
    timer.cycleDust = 0;
    timer.customMode = false;
    timer.lowReward = false;
    timer.resultAction = null;

    $('timerTaskName').textContent = task.text;
    cancelAnimationFrame(timer.raf);
    stopResultAnim();
    $('timerModal').dataset.rarity = '';
    $('timerResult').classList.remove('simple');
    $('timerRun').classList.remove('low');
    setLocalMusicExpanded(false);
    showLocalMusicStatus('');

    loadTimerSettingsUI();
    $('customMin').value = timerSettings.customMinutes;
    setCustomPanel(false);
    // 这个任务上次用过的时长 = 它的“专注设置”
    const preset = (task && task.focusPreset && isFinite(Number(task.focusPreset.minutes)))
      ? task.focusPreset : null;
    if(preset){
      const m = clampInt(Number(preset.minutes), MIN_OBSERVE_MIN, MAX_OBSERVE_MIN, 45);
      timer.duration = m * 60;
      timer.customMode = !!preset.custom;
      if(timer.customMode){ $('customMin').value = m; setCustomPanel(true); }
    }
    setCustomNote('输入 1～180 分钟，可用 ±5 微调；低于 3 分钟只记录专注时长。', false);
    renderFavorites();
    updateDurationChips();
    syncDurationUI();
    timer.planetChoices = buildPlanetChoices();   // 每次打开弹窗刷新一次，打开期间不再重抽
    // 沿用这个任务上次用的观测星球（不在本次候选里就补进第一格）
    if(preset && preset.planetId){
      const pid = String(preset.planetId);
      if(pid === 'random'){ timer.pick = 'random'; }
      else if(getPlanet(pid)){
        if(!timer.planetChoices.includes(pid)){
          timer.planetChoices = [pid].concat(timer.planetChoices).slice(0, PICKER_MAX_PLANETS);
        }
        timer.pick = pid;
      }
    }
    buildPlanetPicker();
    showTimerPanel('setup');
    openOverlay('timerOverlay');
    // 点任务直接开跑：跳过 ①②③ 设置，沿用上次的时长与星球
    if(opt && opt.autoStart) $('startTimerBtn').click();
  }

  function loadTimerSettingsUI(){
    $('autoBreakChk').checked = timerSettings.autoBreak;
    $('autoContinueChk').checked = timerSettings.autoContinue;
    $('hardcoreChk').checked = timerSettings.hardcore;
    $('roundsInput').value = timerSettings.rounds;
  }

  function setCustomPanel(show){
    $('customPanel').hidden = !show;
    $('customChip').classList.toggle('open', show);
  }

  function setCustomNote(text, warn){
    const el = $('customNote');
    el.textContent = text;
    el.classList.toggle('warn', !!warn);
  }

  function updateDurationChips(){
    document.querySelectorAll('#durationRow .chip[data-min]').forEach(chip => {
      chip.classList.toggle('active', !timer.customMode && Number(chip.dataset.min) * 60 === timer.duration);
    });
    $('customChip').classList.toggle('active', timer.customMode);
  }

  function syncDurationUI(){
    const min = clampInt(timer.duration / 60, MIN_OBSERVE_MIN, MAX_OBSERVE_MIN, 45);
    const breakInput = $('breakMinInput');
    breakInput.disabled = !timerSettings.autoBreak;
    $('breakRow').classList.toggle('disabled', !timerSettings.autoBreak);
    breakInput.value = breakMinutesFor(min);
    $('roundsInput').value = timerSettings.rounds;

    const low = timer.duration < MIN_REWARD_SECONDS;
    $('planetSection').hidden = low;
    $('lowRewardNote').hidden = !low;

    const preset = presetByMin(min);
    const title = preset ? `${preset.name} ${min} 分钟` : `自定义观测 ${min} 分钟`;
    const brk = breakMinutesFor(min);
    const parts = [title];
    parts.push(timerSettings.autoBreak ? (brk > 0 ? `休息 ${brk} 分钟` : '休息：无') : '自动休息已关闭');
    if(timerSettings.rounds > 1) parts.push(`循环 ${timerSettings.rounds} 轮`);
    if(timerSettings.autoContinue) parts.push('自动续跑');
    if(timerSettings.hardcore) parts.push('硬核模式');
    const summaryEl = $('timerSummary');
    if(summaryEl) summaryEl.textContent = parts.join(' · ');
  }

  /* ---------- 观测设置弹层：重复规则（按任务生效） ---------- */
  const WEEK_NAMES = ['一', '二', '三', '四', '五', '六', '日'];

  function freshRepeat(){
    return { mode: 'none', gap: 2, weekdays: [], dates: [], start: '', end: '', since: '' };
  }

  function repeatOf(task){
    if(!task) return freshRepeat();
    return task.repeat ? Object.assign(freshRepeat(), task.repeat) : freshRepeat();
  }

  function isoWeekdayOf(day){
    const p = String(day).split('-').map(Number);
    const wd = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();   // 0 = 周日
    return wd === 0 ? 7 : wd;
  }

  function dayDiff(a, b){
    const pa = String(a).split('-').map(Number), pb = String(b).split('-').map(Number);
    return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
  }

  function matchesRepeat(r, day){
    if(!r || r.mode === 'none') return true;
    if(r.start && day < r.start) return false;
    if(r.end && day > r.end) return false;
    if(r.mode === 'daily') return true;
    if(r.mode === 'everyN'){
      const gap = Math.max(2, Number(r.gap) || 2);
      const diff = dayDiff(r.since || day, day);
      return diff >= 0 && diff % gap === 0;
    }
    if(r.mode === 'weekly') return (r.weekdays || []).indexOf(isoWeekdayOf(day)) >= 0;
    if(r.mode === 'custom') return (r.dates || []).indexOf(day) >= 0;
    return true;
  }

  function repeatLabel(r){
    if(!r || r.mode === 'none') return '不重复';
    if(r.mode === 'daily') return '每日';
    if(r.mode === 'everyN') return `每 ${r.gap} 天`;
    if(r.mode === 'weekly'){
      const ds = (r.weekdays || []).slice().sort((a, b) => a - b).map(n => '周' + WEEK_NAMES[n - 1]);
      return ds.length ? ds.join(' ') : '每周几 · 未选';
    }
    if(r.mode === 'custom'){
      const n = (r.dates || []).length;
      return n ? `自定义 ${n} 天` : '自定义 · 未选';
    }
    return '不重复';
  }

  // 把规则落到任务上：需要重复的任务移进「每日」池，取消重复则退回今日任务
  function applyRepeatConfig(task, cfg){
    if(!task) return;
    if(cfg.mode === 'none'){
      delete task.repeat;
      if(task.fromRepeat){
        const i = state.dailyTasks.indexOf(task);
        if(i >= 0) state.dailyTasks.splice(i, 1);
        delete task.fromRepeat;
        task.done = false;
        task.pt = 0;
        if(state.tasks.indexOf(task) < 0) state.tasks.push(task);
      }
      return;
    }
    task.repeat = cfg;
    if(state.tasks.indexOf(task) >= 0){
      state.tasks.splice(state.tasks.indexOf(task), 1);
      task.fromRepeat = true;
      task.done = false;
      task.pt = 0;
      state.dailyTasks.push(task);
    }
  }

  function saveRepeat(patch){
    const task = timer.task;
    if(!task) return;
    const next = Object.assign(repeatOf(task), patch);
    if(next.mode === 'none') next.since = '';
    else if(!next.since) next.since = dateStr();
    applyRepeatConfig(next.mode === 'none' ? task : task, next);
    saveState();
    render();
    syncRepeatRows();
  }

  function renderRepeatDates(r){
    const box = document.getElementById('repeatDates');
    if(!box) return;
    box.innerHTML = '';
    const dates = (r && r.dates) ? r.dates.slice().sort() : [];
    if(!dates.length){
      const tip = document.createElement('span');
      tip.className = 'date-empty';
      tip.textContent = '还没选日期';
      box.appendChild(tip);
      return;
    }
    dates.forEach(d => {
      const chip = document.createElement('span');
      chip.className = 'date-chip';
      chip.textContent = d.slice(5).replace('-', '/');
      const x = document.createElement('button');
      x.type = 'button';
      x.textContent = '✕';
      x.setAttribute('aria-label', '删除 ' + d);
      x.addEventListener('click', () => {
        const cur = repeatOf(timer.task);
        saveRepeat({ dates: cur.dates.filter(v => v !== d) });
      });
      chip.appendChild(x);
      box.appendChild(chip);
    });
  }

  function syncRepeatRows(){
    const r = repeatOf(timer.task);
    document.querySelectorAll('input[name="repeatMode"]').forEach(el => { el.checked = (el.value === r.mode); });
    const every = document.getElementById('repeatEveryN');
    const weekly = document.getElementById('repeatWeekly');
    const custom = document.getElementById('repeatCustom');
    if(every) every.hidden = r.mode !== 'everyN';
    if(weekly) weekly.hidden = r.mode !== 'weekly';
    if(custom) custom.hidden = r.mode !== 'custom';
    const gap = document.getElementById('repeatGapInput');
    if(gap) gap.value = r.gap || 2;
    document.querySelectorAll('#weekdayRow .wd').forEach(b => {
      b.classList.toggle('on', (r.weekdays || []).indexOf(Number(b.dataset.wd)) >= 0);
    });
    renderRepeatDates(r);
    const st = document.getElementById('repeatStart');
    const en = document.getElementById('repeatEnd');
    if(st) st.value = r.start || '';
    if(en) en.value = r.end || '';
  }

  function applyCustomMinutes(min, noteText, noteWarn){
    min = clampInt(min, MIN_OBSERVE_MIN, MAX_OBSERVE_MIN, 1);
    timer.customMode = true;
    timer.duration = min * 60;
    timerSettings.customMinutes = min;
    $('customMin').value = min;
    setCustomPanel(true);
    setCustomNote(noteText || '输入 1～180 分钟，可用 ±5 微调；低于 3 分钟只记录专注时长。', noteWarn);
    updateDurationChips();
    syncDurationUI();
    saveState();
    return min;
  }

  $('durationRow').addEventListener('click', e => {
    const chip = e.target.closest('.chip[data-min]');
    if(!chip) return;
    timer.customMode = false;
    timer.duration = Number(chip.dataset.min) * 60;
    setCustomPanel(false);
    updateDurationChips();
    syncDurationUI();
    beep(620, .05, 'square', .04);
  });

  $('customChip').addEventListener('click', () => {
    const raw = parseInt($('customMin').value, 10);
    const cur = clampInt(isFinite(raw) ? raw : timerSettings.customMinutes, MIN_OBSERVE_MIN, MAX_OBSERVE_MIN, 60);
    applyCustomMinutes(cur);
    beep(620, .05, 'square', .04);
  });

  $('customMin').addEventListener('input', () => {
    const raw = parseInt($('customMin').value, 10);
    if(!isFinite(raw)) return;
    if(raw > MAX_OBSERVE_MIN){
      setCustomNote(`⚠ 超过 ${MAX_OBSERVE_MIN} 分钟，建议先休息一下（单次上限 ${MAX_OBSERVE_MIN} 分钟）`, true);
      return;
    }
    if(raw < MIN_OBSERVE_MIN){
      setCustomNote('最低 1 分钟', true);
      return;
    }
    timer.customMode = true;
    timer.duration = raw * 60;
    timerSettings.customMinutes = raw;
    updateDurationChips();
    syncDurationUI();
  });

  $('customMin').addEventListener('change', () => {
    const raw = parseInt($('customMin').value, 10);
    const val = isFinite(raw) ? raw : timerSettings.customMinutes;
    if(val > MAX_OBSERVE_MIN){
      applyCustomMinutes(MAX_OBSERVE_MIN, `⚠ 超过 ${MAX_OBSERVE_MIN} 分钟，建议先休息一下 · 已调整至上限 ${MAX_OBSERVE_MIN} 分钟`, true);
      toast(`超过 ${MAX_OBSERVE_MIN} 分钟，建议先休息 · 已调整至 ${MAX_OBSERVE_MIN} 分钟`);
    }else if(val < MIN_OBSERVE_MIN){
      applyCustomMinutes(MIN_OBSERVE_MIN, '已调整至最低 1 分钟', true);
    }else{
      applyCustomMinutes(val);
    }
  });

  $('customMinus').addEventListener('click', () => {
    const raw = parseInt($('customMin').value, 10);
    const base = isFinite(raw) ? raw : clampInt(timer.duration / 60, MIN_OBSERVE_MIN, MAX_OBSERVE_MIN, 60);
    applyCustomMinutes(clamp(base - 5, MIN_OBSERVE_MIN, MAX_OBSERVE_MIN));
    beep(560, .05, 'square', .03);
  });

  $('customPlus').addEventListener('click', () => {
    const raw = parseInt($('customMin').value, 10);
    const base = isFinite(raw) ? raw : clampInt(timer.duration / 60, MIN_OBSERVE_MIN, MAX_OBSERVE_MIN, 60);
    if(base >= MAX_OBSERVE_MIN){
      applyCustomMinutes(MAX_OBSERVE_MIN, `⚠ 已达上限 ${MAX_OBSERVE_MIN} 分钟，记得适当休息`, true);
      return;
    }
    applyCustomMinutes(clamp(base + 5, MIN_OBSERVE_MIN, MAX_OBSERVE_MIN));
    beep(600, .05, 'square', .03);
  });

  function renderFavorites(){
    const row = $('favRow');
    row.innerHTML = '';
    if(!timerSettings.favorites.length){
      const sp = document.createElement('span');
      sp.className = 'fav-empty';
      sp.textContent = '保存常用时长后会显示在这里';
      row.appendChild(sp);
      return;
    }
    for(const m of timerSettings.favorites){
      const wrap = document.createElement('span');
      wrap.className = 'fav-item';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'fav-chip';
      b.dataset.min = String(m);
      b.textContent = `${m}′`;
      const d = document.createElement('button');
      d.type = 'button';
      d.className = 'fav-del';
      d.dataset.del = String(m);
      d.setAttribute('aria-label', `删除常用时长 ${m} 分钟`);
      d.textContent = '×';
      wrap.append(b, d);
      row.appendChild(wrap);
    }
  }

  $('favRow').addEventListener('click', e => {
    const del = e.target.closest('.fav-del');
    if(del){
      const m = Number(del.dataset.del);
      timerSettings.favorites = timerSettings.favorites.filter(x => x !== m);
      saveState();
      renderFavorites();
      toast(`已删除常用时长 ${m} 分钟`);
      return;
    }
    const chip = e.target.closest('.fav-chip');
    if(!chip) return;
    applyCustomMinutes(Number(chip.dataset.min));
    beep(620, .05, 'square', .04);
  });

  $('customSaveBtn').addEventListener('click', () => {
    const raw = parseInt($('customMin').value, 10);
    const src = isFinite(raw) ? raw : timerSettings.customMinutes;
    const over = src > MAX_OBSERVE_MIN;
    const val = applyCustomMinutes(src, over ? `⚠ 超过 ${MAX_OBSERVE_MIN} 分钟，建议先休息一下 · 已保存为 ${MAX_OBSERVE_MIN} 分钟` : '', over);
    if(over) toast(`超过 ${MAX_OBSERVE_MIN} 分钟，建议先休息 · 已按 ${MAX_OBSERVE_MIN} 分钟保存`);
    if(timerSettings.favorites.includes(val)){
      toast(`已保存过 ${val} 分钟`);
      return;
    }
    if(timerSettings.favorites.length >= MAX_FAVORITES){
      toast(`最多保存 ${MAX_FAVORITES} 个常用时长`);
      return;
    }
    timerSettings.favorites.push(val);
    timerSettings.favorites.sort((a, b) => a - b);
    saveState();
    renderFavorites();
    toast(`已保存常用时长 ${val} 分钟`);
  });

  $('autoBreakChk').addEventListener('change', e => {
    timerSettings.autoBreak = e.target.checked;
    saveState();
    syncDurationUI();
  });
  $('autoContinueChk').addEventListener('change', e => {
    timerSettings.autoContinue = e.target.checked;
    saveState();
    syncDurationUI();
  });
  $('hardcoreChk').addEventListener('change', e => {
    timerSettings.hardcore = e.target.checked;
    saveState();
    syncDurationUI();
  });
  $('breakMinInput').addEventListener('change', e => {
    const min = clampInt(timer.duration / 60, MIN_OBSERVE_MIN, MAX_OBSERVE_MIN, 45);
    const val = clampInt(e.target.value, 0, MAX_BREAK_MIN, breakMinutesFor(min));
    timerSettings.breakOverrides[String(min)] = val;
    e.target.value = val;
    saveState();
    syncDurationUI();
  });
  const meOpenBtn = $('meOpenBtn');
  if(meOpenBtn){
    meOpenBtn.addEventListener('click', () => {
      openOverlay('meOverlay');
      updateDataUsage();
    });
  }
  let meReturnPending = false;
  const meOverlayEl = $('meOverlay');
  if(meOverlayEl){
    // 打开图鉴/热力图前先收起「我的」，避免两个浮层叠着；下载 JSON 不需要收起
    const navRows = ['openCodex', 'openChartsBtn', 'openHeat', 'openData'];
    meOverlayEl.addEventListener('click', e => {
      const row = e.target.closest('.me-row');
      if(row && navRows.includes(row.id)){ meReturnPending = true; closeOverlay('meOverlay'); }
    }, true);
  }

  const openDataBtn = $('openData');
  if(openDataBtn){
    openDataBtn.addEventListener('click', () => {
      updateDataUsage();
      openOverlay('dataOverlay');
    });
  }

  if($('settingsBtn')){
    $('settingsBtn').addEventListener('click', () => {
      loadTimerSettingsUI();
      syncDurationUI();
      syncRepeatRows();
      openOverlay('settingsOverlay');
    });

    document.querySelectorAll('input[name="repeatMode"]').forEach(r => {
      r.addEventListener('change', e => {
        if(!e.target.checked) return;
        saveRepeat({ mode: e.target.value });
        toast(`重复：${repeatLabel(repeatOf(timer.task))}`);
      });
    });

    $('repeatGapInput').addEventListener('change', e => {
      const v = clampInt(e.target.value, 2, 60, repeatOf(timer.task).gap);
      e.target.value = v;
      saveRepeat({ gap: v });
    });

    document.querySelectorAll('#weekdayRow .wd').forEach(b => {
      b.addEventListener('click', () => {
        const n = Number(b.dataset.wd);
        const cur = repeatOf(timer.task).weekdays.slice();
        const i = cur.indexOf(n);
        if(i >= 0) cur.splice(i, 1);
        else cur.push(n);
        saveRepeat({ weekdays: cur.sort((a, c) => a - c) });
      });
    });

    $('repeatAddDateBtn').addEventListener('click', () => {
      const val = $('repeatDateInput').value;
      if(!/^\d{4}-\d{2}-\d{2}$/.test(val)){ toast('先选一个日期'); return; }
      const cur = repeatOf(timer.task).dates.slice();
      if(cur.indexOf(val) < 0) cur.push(val);
      $('repeatDateInput').value = '';
      saveRepeat({ dates: cur.sort() });
    });

    $('repeatStart').addEventListener('change', e => {
      saveRepeat({ start: e.target.value || '' });
    });

    $('repeatEnd').addEventListener('change', e => {
      saveRepeat({ end: e.target.value || '' });
    });
  }

  $('roundsInput').addEventListener('change', e => {
    const val = clampInt(e.target.value, 1, MAX_ROUNDS, timerSettings.rounds);
    timerSettings.rounds = val;
    e.target.value = val;
    if(timer.phase === 'idle') timer.rounds = val;
    saveState();
    syncDurationUI();
  });

  function buildPlanetPicker(){
    const grid = $('planetGrid');
    grid.innerHTML = '';

    // 第 1 格固定为「随机跃迁」，独立于普通星球计数
    const rnd = document.createElement('button');
    rnd.type = 'button';
    rnd.className = 'planet-tile random' + (timer.pick === 'random' ? ' active' : '');
    rnd.dataset.pick = 'random';
    rnd.innerHTML = `<span class="tile-icon">✨</span><span class="tile-name">随机跃迁</span><em>稀有 ${rarityPercent()}%</em>`;
    grid.appendChild(rnd);

    // 其余 7 格：按本次弹窗固定的候选列表渲染，不足的位置保持空白
    for(let i = 0; i < PICKER_MAX_PLANETS; i++){
      const def = timer.planetChoices[i] ? getPlanet(timer.planetChoices[i]) : null;
      if(!def){
        const blank = document.createElement('div');
        blank.className = 'planet-slot empty';
        blank.setAttribute('aria-hidden', 'true');
        grid.appendChild(blank);
        continue;
      }

      const id = def.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'planet-tile' + (timer.pick === id ? ' active' : '');
      btn.dataset.pick = id;
      btn.title = def.name;

      const cv = document.createElement('canvas');
      cv.width = 40;
      cv.height = 40;
      drawPlanet(cv, def, { growth: 1, t: 1.2 });

      const nm = document.createElement('span');
      nm.className = 'tile-name';
      nm.textContent = def.name;

      const badge = document.createElement('em');
      badge.className = 'r-' + def.rarity;
      badge.textContent = RARITY[def.rarity].label;

      btn.append(cv, nm, badge);
      grid.appendChild(btn);
    }

    const luckShow = Math.min(state.checkinCount, LUCK_CAP);
    $('luckLabel').textContent = `星运 ${luckShow}/${LUCK_CAP} · 稀有概率 ${rarityPercent()}% ⓘ`;
    $('luckLabel').title = '普通 +1 · 少见 −1 · 稀有 / 传说 清零';
  }

  const luckTapEl = $('luckLabel');
  if(luckTapEl){
    luckTapEl.classList.add('luck-tap');
    luckTapEl.addEventListener('click', () => {
      toast('星运越高越容易刷出稀有；普通 +1 · 少见 −1 · 稀有/传说 清零 · 上限 6');
    });
  }

  $('planetGrid').addEventListener('click', e => {
    const tile = e.target.closest('.planet-tile');
    if(!tile) return;
    const pick = tile.dataset.pick;
    if(pick !== 'random' && !timer.planetChoices.includes(pick)) return;
    timer.pick = pick;
    document.querySelectorAll('#planetGrid .planet-tile').forEach(t => t.classList.toggle('active', t === tile));
    beep(600, .05, 'square', .04);
  });

  $('taskSortBtn').addEventListener('click', () => {
    taskEditMode = !taskEditMode;
    render();
    beep(taskEditMode ? 620 : 420, .06, 'square', .04);
  });

  $('startTimerBtn').addEventListener('click', () => {
    if(timer.customMode){
      const raw = parseInt($('customMin').value, 10);
      const src = isFinite(raw) ? raw : timerSettings.customMinutes;
      const over = src > MAX_OBSERVE_MIN;
      const note = over ? `⚠ 超过 ${MAX_OBSERVE_MIN} 分钟，建议先休息一下 · 已调整至上限 ${MAX_OBSERVE_MIN} 分钟` : '';
      timer.duration = applyCustomMinutes(src, note, over) * 60;
    }
    if(timer.pick !== 'random' && !timer.planetChoices.includes(timer.pick)) timer.pick = 'random';
    timer.isRandom = timer.pick === 'random';
    timer.def = null;
    timer.round = 1;
    timer.rounds = timerSettings.rounds;
    timer.cycleFocus = 0;
    timer.cycleDust = 0;
    timer.lowReward = timer.duration < MIN_REWARD_SECONDS;
    timer.breakTotal = timerSettings.autoBreak ? breakMinutesFor(Math.round(timer.duration / 60)) * 60 : 0;
    // 记住这个任务自己的专注设置，下次点它直接回到这个界面
    if(timer.task){
      timer.task.focusPreset = {
        minutes: Math.round(timer.duration / 60),
        custom: !!timer.customMode,
        planetId: timer.isRandom ? 'random' : timer.pick,
        updatedAtIso: new Date().toISOString()
      };
    }
    startFocusRound();
  });

  function startFocusRound(){
    if(!timer.def){
      timer.def = timer.isRandom ? rollPlanet() : (getPlanet(timer.pick) || rollPlanet());
    }
    timer.elapsed = 0;
    timer.running = true;
    timer.paused = false;
    timer.stage = -1;
    timer.phase = 'focus';
    timer.resultAction = null;
    timer.startedAt = Date.now();
    timer.pausedMs = 0;
    timer.pausedAt = 0;
    localMusicDuck(false);
    localMusicOnFocusStart();

    stopResultAnim();
    $('timerModal').dataset.rarity = '';
    $('timerResult').classList.remove('simple');
    $('timerRun').classList.toggle('low', timer.lowReward);
    showTimerPanel('run');

    $('pauseBtn').textContent = '暂停';
    $('abandonBtn').textContent = '×';
    $('runBar').style.width = '0%';
    $('runRound').textContent = timer.rounds > 1 ? `第 ${timer.round} / ${timer.rounds} 轮` : '';

    if(timer.lowReward){
      $('runPlanetName').textContent = '快速观测 · 仅记录时长';
      $('runRarity').textContent = '无星尘';
      $('runRarity').className = 'rarity-badge';
      $('runStage').textContent = '仅记录专注时长';
      $('runLore').textContent = '不足 3 分钟：只记录专注时长，不产生星尘与星球演化进度。';
    }else{
      if(timer.isRandom){
        $('runPlanetName').textContent = '未知星体 · 信号解析中…';
        $('runRarity').textContent = '???';
        $('runRarity').className = 'rarity-badge';
      }else{
        $('runPlanetName').textContent = timer.def.name;
        $('runRarity').textContent = RARITY[timer.def.rarity].label;
        $('runRarity').className = 'rarity-badge r-' + timer.def.rarity;
      }
      $('runLore').textContent = '信号已锁定，开始观测。';
    }

    updateTimeText(timer.duration);
    timer.last = performance.now();
    timer.lastLiveAt = 0;
    liveSnapshot();
    cancelAnimationFrame(timer.raf);
    timer.raf = requestAnimationFrame(tick);
  }

  function updateTimeText(remain){
    const mm = Math.floor(remain / 60);
    const ss = Math.floor(remain % 60);
    $('runTime').textContent = `${pad(mm)}:${pad(ss)}`;
  }

  function updateBreakText(remain){
    const mm = Math.floor(remain / 60);
    const ss = Math.floor(remain % 60);
    $('breakTime').textContent = `${pad(mm)}:${pad(ss)}`;
  }

  /* 心跳快照：观测中每 5 秒落盘一次，杀进程/切后台也能事后结算 */
  function liveSnapshot(){
    if(timer.phase !== 'focus' || !timer.running) return;
    try{
      localStorage.setItem(LIVE_KEY, JSON.stringify({
        atMs: Date.now(),
        startedAtMs: timer.startedAt || 0,
        elapsedSeconds: Math.floor(timer.elapsed),
        plannedSeconds: Math.floor(timer.duration),
        round: timer.round,
        rounds: timer.rounds,
        planetId: timer.def ? timer.def.id : null,
        planetName: timer.def ? timer.def.name : null,
        taskId: timer.task ? timer.task.id : null,
        taskText: timer.task ? String(timer.task.text || '') : '',
        taskKind: timer.taskKind || 'free',
        alreadyDoneAtStart: !!(timer.task && timer.task.done)
      }));
    }catch(e){ /* 私密模式等写入失败时忽略 */ }
  }
  function clearLiveSnapshot(){
    try{ localStorage.removeItem(LIVE_KEY); }catch(e){}
  }

  function tick(ts){
    if(!timer.running) return;
    const dt = Math.min((ts - timer.last) / 1000, 0.1);
    timer.last = ts;

    if(timer.phase === 'break'){
      timer.breakElapsed += dt;
      const remain = Math.max(0, timer.breakTotal - timer.breakElapsed);
      updateBreakText(remain);
      $('breakBar').style.width = `${clamp01(timer.breakElapsed / timer.breakTotal) * 100}%`;
      if(timer.breakElapsed >= timer.breakTotal){ finishBreak(false); return; }
      timer.raf = requestAnimationFrame(tick);
      return;
    }

    if(timer.phase !== 'focus') return;
    if(!timer.paused) timer.elapsed += dt;
    if(ts - (timer.lastLiveAt || 0) >= LIVE_TICK_MS){
      timer.lastLiveAt = ts;
      liveSnapshot();
    }

    const total = timer.duration;
    const prog = clamp01(timer.elapsed / total);

    if(!timer.lowReward){
      // 阶段
      const stage = Math.min(3, Math.floor(prog * 4));
      if(stage !== timer.stage){
        timer.stage = stage;
        $('runStage').textContent = STAGES[stage].name;
        $('runLore').textContent = STAGES[stage].lore;
        beep(420 + stage * 130, .12, 'square', .05);
      }
      // 星球绘制（随进度成长）
      drawPlanet($('runPlanet'), timer.def, {
        growth: 0.06 + prog * 0.94,
        t: performance.now() / 1000
      });
    }

    updateTimeText(Math.max(0, total - timer.elapsed));
    $('runBar').style.width = `${prog * 100}%`;

    if(timer.elapsed >= total){ finishTimer(); return; }
    timer.raf = requestAnimationFrame(tick);
  }

  $('pauseBtn').addEventListener('click', () => {
    if(timer.phase !== 'focus') return;
    timer.paused = !timer.paused;
    if(timer.paused) localMusicOnFocusPause();
    const now = Date.now();
    if(timer.paused){
      timer.pausedAt = now;
    }else if(timer.pausedAt){
      timer.pausedMs += now - timer.pausedAt;
      timer.pausedAt = 0;
    }
    $('pauseBtn').textContent = timer.paused ? '继续' : '暂停';
    beep(300, .06, 'square', .04);
  });

  $('exportPkgBtn').addEventListener('click', exportPackage);
  $('resetAllBtn').addEventListener('click', resetAllData);
  $('importPkgBtn').addEventListener('click', () => $('importPkgInput').click());
  $('importPkgInput').addEventListener('change', e => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if(f) importPackage(f);
  });

  $('abandonBtn').addEventListener('click', () => {
    if(timer.phase === 'focus') exitFocusMidway('abandon');
  });

  function startBreak(sec){
    timer.breakTotal = Math.max(1, sec);
    timer.breakElapsed = 0;
    timer.phase = 'break';
    timer.running = true;
    timer.paused = false;
    stopResultAnim();
    $('timerModal').dataset.rarity = '';
    showTimerPanel('break');
    $('breakRound').textContent = `已完成第 ${timer.round} / ${timer.rounds} 轮 · 休息中`;
    $('breakTip').textContent = timerSettings.autoContinue
      ? '休息一下，放松眼睛。自动续跑已开启，休息结束后将自动开始下一轮。'
      : '休息一下，放松眼睛。休息结束后确认即可开始下一轮。';
    $('breakBar').style.width = '0%';
    updateBreakText(timer.breakTotal);
    localMusicDuck(true);
    timer.last = performance.now();
    cancelAnimationFrame(timer.raf);
    timer.raf = requestAnimationFrame(tick);
    [0, 150].forEach((d, i) => setTimeout(() => beep(520 + i * 120, .16, 'sine', .06), d));
  }

  $('skipBreakBtn').addEventListener('click', () => {
    if(timer.phase === 'break') finishBreak(true);
  });

  $('endBreakBtn').addEventListener('click', () => {
    closeOverlay('timerOverlay');
    toast('已结束本次周期');
  });

  function finishBreak(skipped){
    timer.running = false;
    cancelAnimationFrame(timer.raf);
    timer.phase = 'wait';
    localMusicDuck(false);
    if(skipped){
      beep(420, .08, 'sine', .04);
    }else{
      [0, 140, 280].forEach((d, i) => setTimeout(() => beep(520 + i * 160, .14, 'sine', .06), d));
    }
    if(timerSettings.autoContinue){
      advanceToNextRound();
    }else{
      showNextConfirm(skipped);
    }
  }

  function showNextConfirm(skipped){
    timer.phase = 'wait';
    timer.running = false;
    stopResultAnim();
    showTimerPanel('next');
    $('nextTag').textContent = skipped ? '⏭ 已跳过休息' : '☕ 休息结束';
    $('nextInfo').textContent = `已完成第 ${timer.round} / ${timer.rounds} 轮`;
    $('nextTip').textContent = skipped
      ? '确认后开始下一轮观测，或结束本次周期。'
      : '休息结束，确认后开始下一轮观测，或结束本次周期。';
    $('nextRoundBtn').textContent = `开始第 ${timer.round + 1} 轮 →`;
  }

  $('nextRoundBtn').addEventListener('click', () => {
    beep(640, .07, 'sine', .05);
    advanceToNextRound();
  });

  $('endCycleBtn').addEventListener('click', () => {
    closeOverlay('timerOverlay');
    toast('已结束本次周期');
  });

  function advanceToNextRound(){
    if(timer.round >= timer.rounds){
      closeOverlay('timerOverlay');
      return;
    }
    timer.round += 1;
    timer.elapsed = 0;
    timer.paused = false;
    timer.stage = -1;
    if(timer.isRandom) timer.def = null;
    startFocusRound();
  }

  function recordFocusTime(sec){
    const today = dateStr();
    const rec = state.history[today] || (state.history[today] = { checks: 0, focus: 0 });
    rec.focus = (rec.focus || 0) + Math.max(0, Math.floor(sec));
    return rec;
  }

  /** 记录一次逐轮观测（项目、开始/结束时间、时长、结算方式） */
  /* 星尘流水：任何一次余额变化都留痕，导出时可逐条核对 */
  function logLedger(type, delta, meta){
    const d = Math.round(Number(delta) || 0);
    const now = Date.now();
    const m = meta || {};
    if(!state.ledgerMeta || typeof state.ledgerMeta !== 'object') state.ledgerMeta = {};
    const seq = (Number(state.ledgerMeta.seq) || 0) + 1;
    state.ledgerMeta.seq = seq;
    const entry = Object.assign({
      seq,
      at: fmtDateTime(new Date(now)),
      atIso: new Date(now).toISOString(),
      type,
      category: /^task\./.test(type) ? 'task' : (/^focus\./.test(type) ? 'focus' : 'other'),
      delta: d,
      balanceAfter: Math.round(state.stardust),
      source: 'recorded'
    }, m);
    if(m.auditOnly) entry.category = 'audit';
    if(!Array.isArray(state.ledger)) state.ledger = [];
    state.ledger.push(entry);
    if(state.ledger.length > MAX_LEDGER) state.ledger.splice(0, state.ledger.length - MAX_LEDGER);
    return entry;
  }

  function addFocusSession(opts = {}){
    const focusSec = Math.max(0, Math.floor(Number(opts.focusSeconds) || 0));
    if(focusSec <= 0) return null;

    const endedAtMs = opts.endedAt || Date.now();
    const plannedSec = Math.max(0, Math.floor(Number(opts.plannedSeconds) || 0));
    const startedAtMs = opts.startedAt || (endedAtMs - focusSec * 1000);
    const pausedMs = timer.pausedMs + (timer.pausedAt ? Math.max(0, endedAtMs - timer.pausedAt) : 0);
    const completionPercent = opts.completionPercent != null
      ? Math.round(clamp(Number(opts.completionPercent) || 0, 0, 100))
      : (plannedSec > 0 ? Math.round(clamp01(focusSec / plannedSec) * 100) : 100);

    const project = (timer.task && String(timer.task.text || '').trim()) || '未关联任务';
    const linkedTask = timer.task || null;
    const rewardDust = Math.max(0, Math.floor(Number(opts.rewardDust) || 0));
    const bd = opts.dustBreakdown && typeof opts.dustBreakdown === 'object' ? opts.dustBreakdown : {};
    const bdBase = Math.max(0, Math.round(Number(bd.baseDust != null ? bd.baseDust : bd.base) || 0));
    const bdRarity = Math.max(0, Math.round(Number(bd.rarityBonus) || 0));
    const bdTask = Math.max(0, Math.round(Number(bd.taskBonus) || 0));
    const session = {
      id: opts.id || uid(),
      date: dateStr(new Date(startedAtMs)),
      project,
      taskId: timer.task ? timer.task.id : null,
      taskKind: timer.taskKind === 'daily' ? 'daily' : 'free',
      planetId: opts.planetId || null,
      planetName: opts.planetName || null,
      mode: opts.mode || 'complete',
      startedAt: fmtDateTime(new Date(startedAtMs)),
      endedAt: fmtDateTime(new Date(endedAtMs)),
      startedAtIso: new Date(startedAtMs).toISOString(),
      endedAtIso: new Date(endedAtMs).toISOString(),
      focusSeconds: focusSec,
      plannedSeconds: plannedSec,
      completionPercent,
      pausedSeconds: Math.max(0, Math.round(pausedMs / 1000)),
      rewardDust,
      // 星尘构成：基础 / 稀有加成 / 顺手完成任务，便于与流水逐项核对
      dustBreakdown: {
        baseDust: bdBase,
        rarityBonus: bdRarity,
        taskBonus: bdTask,
        totalDust: rewardDust,
        source: bd.source || 'recorded'
      },
      evolutionPercent: Math.max(0, Math.round(Number(opts.evolutionPercent) || 0)),
      // 结束原因 / 是否算一次「有效观测」（>=3 分钟且有收益）
      endReason: opts.endReason || 'unknown',
      credited: opts.mode === 'complete' || opts.mode === 'partial',
      valid: opts.valid != null
        ? !!opts.valid
        : (focusSec >= MIN_REWARD_SECONDS && (opts.mode === 'complete' || opts.mode === 'partial')),
      taskDoneByThis: !!opts.taskDoneByThis,
      // 任务关联：把「规则是否允许」「这次是否真的执行了」拆成两个字段，避免一个布尔两头猜
      taskLink: (function(){
        const mode = opts.mode || 'complete';
        const eligible = mode === 'complete' && focusSec >= MIN_REWARD_SECONDS && !!linkedTask;
        let skipped = opts.completionSkippedReason || null;
        if(!skipped && !opts.taskDoneByThis){
          if(!linkedTask) skipped = 'not-linked';
          else if(mode === 'partial') skipped = 'partial-not-auto';
          else if(mode !== 'complete' || focusSec < MIN_REWARD_SECONDS) skipped = 'not-valid';
          else if(opts.taskAlreadyDone) skipped = 'task-already-done';
        }
        return {
          taskId: linkedTask ? linkedTask.id : null,
          text: linkedTask ? String(linkedTask.text || '') : null,
          linked: !!linkedTask,
          alreadyDoneAtStart: opts.taskAlreadyDone == null ? null : !!opts.taskAlreadyDone,
          autoCompleteEnabled: true,          // 规则：绑定任务的有效观测允许自动完成
          autoCompleted: !!opts.taskDoneByThis, // 本次会话实际是否执行了自动完成
          completedByThis: !!opts.taskDoneByThis, // 向下兼容字段
          undoneAfter: false,
          completionEligible: !!eligible,
          completionSkippedReason: skipped,
          legacyBackfill: !!opts.legacy,
          progressSeconds: focusSec
        };
      })(),
      quickExit: focusSec < 60            // 误触/秒退：低于 1 分钟单独标记
    };
    if(opts.taskBonusRevoked) session.taskBonusRevoked = true;
    if(opts.legacy) session.legacy = true;

    state.focusSessions.push(session);
    if(state.focusSessions.length > MAX_FOCUS_SESSIONS){
      state.focusSessions.splice(0, state.focusSessions.length - MAX_FOCUS_SESSIONS);
    }
    return session;
  }

  function setupNextAfterRound(){
    const hasMore = timer.round < timer.rounds;
    if(!hasMore){
      timer.resultAction = {
        label: '完成周期 ✓',
        run: () => {
          closeOverlay('timerOverlay');
          toast(`周期完成 · 共 ${timer.rounds} 轮`);
        }
      };
      return false;
    }
    const min = Math.round(timer.duration / 60);
    const brkMin = timerSettings.autoBreak ? breakMinutesFor(min) : 0;
    if(brkMin > 0){
      timer.resultAction = {
        label: `开始休息 ${brkMin} 分钟 →`,
        run: () => startBreak(brkMin * 60)
      };
    }else{
      timer.resultAction = {
        label: `开始第 ${timer.round + 1} 轮 →`,
        run: () => advanceToNextRound()
      };
    }
    return true;
  }

  function finishTimer(){
    timer.running = false;
    cancelAnimationFrame(timer.raf);
    timer.phase = 'result';
    clearLiveSnapshot();

    const def = timer.def;
    const total = Math.floor(timer.duration);
    const low = timer.lowReward || total < MIN_REWARD_SECONDS;

    if(low){
      // 低于 3 分钟：只记录专注时长，不产生星尘与星球演化进度
      recordFocusTime(total);
      addFocusSession({
        mode: 'low',
        focusSeconds: total,
        plannedSeconds: total,
        planetId: null,
        planetName: null,
        rewardDust: 0,
        evolutionPercent: 0,
        endReason: 'too-short'
      });
      timer.cycleFocus += total;
      const hasMore = setupNextAfterRound();
      saveState();
      render();
      showTimerResult(def, { mode: 'low', focusSec: total, cycleDone: !hasMore });
      toast('不足 3 分钟：只记录专注时长');
      return;
    }

    const rar = RARITY[def.rarity];
    const isNew = !state.codex[def.id];

    touchStreak();

    // 奖励：基础（按时长）+ 稀有加成（按时长打折）+ 顺手完成任务 +10（任务奖励单独入账，撤销时可逐笔回退）
    const minutes = total / 60;
    const rarityBonus = rarityDustFor(def.rarity, minutes);
    const baseGain = baseDustFor(minutes) + rarityBonus;
    let taskBonus = 0;
    let taskDoneByThis = false;
    const linkedTask = timer.task || null;
    const taskAlreadyDone = !!(linkedTask && linkedTask.done);
    if(linkedTask && !linkedTask.done){
      linkedTask.done = true;
      linkedTask.pt = 1;
      linkedTask.completedAtIso = new Date().toISOString();
      linkedTask.completionSource = 'focus';
      taskBonus = 10;
      taskDoneByThis = true;
    }
    const gain = baseGain + taskBonus;
    const beforeLv = levelOf(state.stardust).lv;
    state.stardust += baseGain;
    // 星运：普通 +1；开到少见 -1；稀有 / 传说 直接重置为默认值 0
    const luckBefore = state.checkinCount;
    let luckNote = '星运 +1';
    if(def.rarity === 'uncommon'){
      state.checkinCount = Math.max(0, state.checkinCount - 1);
      luckNote = state.checkinCount < luckBefore ? '星运 -1' : '星运已是最低';
    }else if(def.rarity === 'rare' || def.rarity === 'legendary'){
      state.checkinCount = 0;
      luckNote = '星运重置为 0';
    }else if(state.checkinCount < LUCK_CAP){
      state.checkinCount += 1;
    }else{
      luckNote = '星运已满';
    }
    const evo = addPlanetProgress(def.id, 1);
    recordFocusTime(total);
    const completeSession = addFocusSession({
      mode: 'complete',
      focusSeconds: total,
      plannedSeconds: total,
      planetId: def.id,
      planetName: def.name,
      rewardDust: gain,
      dustBreakdown: { baseDust: baseGain - rarityBonus, rarityBonus, taskBonus, totalDust: gain, source: 'recorded' },
      evolutionPercent: 100,
      endReason: 'completed',
      valid: true,
      taskDoneByThis,
      taskAlreadyDone
    });
    if(linkedTask && taskBonus && completeSession){
      linkedTask.focusSessionId = completeSession.id;   // 撤销完成时据此回退这笔 +10
    }
    timer.cycleFocus += total;
    timer.cycleDust += gain;
    logLedger('focus.complete', baseGain, {
      sessionId: completeSession ? completeSession.id : null,
      project: completeSession ? completeSession.project : null,
      taskId: completeSession ? completeSession.taskId : null,
      planetId: def.id,
      planetName: def.name,
      rarity: def.rarity,
      base: 20,
      rarityBonus,
      taskBonus: 0,
      levelBefore: beforeLv
    });
    if(taskBonus){
      state.stardust += taskBonus;
      if(linkedTask){ linkedTask.lastGain = taskBonus; linkedTask.checkinApplied = false; }
      logLedger('task.auto-complete', taskBonus, {
        sessionId: completeSession ? completeSession.id : null,
        taskId: linkedTask ? linkedTask.id : null,
        task: linkedTask ? String(linkedTask.text || '') : null,
        source: 'focus',
        note: '绑定任务的有效观测自动完成任务'
      });
    }

    const hasMore = setupNextAfterRound();
    saveState();
    render();

    addStarPoint();
    const afterInfo = levelOf(state.stardust);
    if(afterInfo.lv > beforeLv) levelUp(afterInfo);

    showTimerResult(def, { mode: 'complete', rar, gain, isNew, evo, cycleDone: !hasMore, luckNote });
    if(taskDoneByThis && linkedTask) toast(`${linkedTask.text} 已自动勾选 ✓`);
  }

  function exitFocusMidway(reason){
    if(timer.phase !== 'focus' || !timer.running) return;
    timer.running = false;
    cancelAnimationFrame(timer.raf);
    clearLiveSnapshot();

    const def = timer.def;
    const elapsed = Math.min(timer.elapsed, timer.duration);
    if(elapsed < 1){
      timer.phase = 'idle';
      closeOverlay('timerOverlay');
      toast('已退出观测');
      return;
    }

    const total = timer.duration;
    const ratio = clamp01(elapsed / total);
    const focusSec = Math.floor(elapsed);
    recordFocusTime(focusSec);
    timer.cycleFocus += focusSec;
    timer.phase = 'result';
    timer.paused = false;
    timer.resultAction = {
      label: '确认关闭 ✓',
      run: () => closeOverlay('timerOverlay')
    };

    // 低于 3 分钟：只记录时长
    if(total < MIN_REWARD_SECONDS || elapsed < MIN_REWARD_SECONDS){
      const lowSession = addFocusSession({
        mode: 'low',
        focusSeconds: focusSec,
        plannedSeconds: total,
        completionPercent: ratio * 100,
        planetId: null,
        planetName: null,
        rewardDust: 0,
        dustBreakdown: { baseDust: 0, rarityBonus: 0, taskBonus: 0, totalDust: 0, source: 'recorded' },
        evolutionPercent: 0,
        endReason: 'too-short',
        taskAlreadyDone: !!(timer.task && timer.task.done)
      });
      if(focusSec >= AUDIT_MIN_SECONDS){
        logLedger('focus.audit', 0, {
          auditOnly: true, sessionId: lowSession ? lowSession.id : null,
          mode: 'low', endReason: 'too-short',
          note: '不足 3 分钟：只记时长、不给星尘（保留一条 0 值审计记录便于解释）'
        });
      }
      saveState();
      render();
      showTimerResult(def, { mode: 'low', focusSec, tag: '中途退出 · 仅记录时长' });
      toast('不足 3 分钟：只记录专注时长');
      return;
    }

    // 硬核模式：中途退出收益清零
    if(timerSettings.hardcore){
      const hcSession = addFocusSession({
        mode: 'hardcore',
        focusSeconds: focusSec,
        plannedSeconds: total,
        completionPercent: ratio * 100,
        planetId: def.id,
        planetName: def.name,
        rewardDust: 0,
        dustBreakdown: { baseDust: 0, rarityBonus: 0, taskBonus: 0, totalDust: 0, source: 'recorded' },
        evolutionPercent: 0,
        endReason: 'hardcore-exit',
        taskAlreadyDone: !!(timer.task && timer.task.done)
      });
      logLedger('focus.audit', 0, {
        auditOnly: true, sessionId: hcSession ? hcSession.id : null,
        mode: 'hardcore', endReason: 'hardcore-exit',
        note: '硬核模式中途退出：收益清零（0 值审计记录）'
      });
      saveState();
      render();
      showTimerResult(def, { mode: 'hardcore', focusSec, ratio });
      toast('硬核模式：中途退出，收益清零');
      return;
    }

    // 默认：按完成比例结算星尘与星球演化进度（全额按计划时长算，再乘完成比例）
    const rar = RARITY[def.rarity];
    const plannedMinutes = total / 60;
    const fullBase = baseDustFor(plannedMinutes);
    const fullRarity = rarityDustFor(def.rarity, plannedMinutes);
    const gain = Math.floor((fullBase + fullRarity) * ratio);
    const beforeLv = levelOf(state.stardust).lv;
    state.stardust += gain;
    timer.cycleDust += gain;
    const evo = addPlanetProgress(def.id, ratio);
    const partialBase = Math.floor(fullBase * ratio);
    const partialSession = addFocusSession({
      mode: 'partial',
      focusSeconds: focusSec,
      plannedSeconds: total,
      completionPercent: ratio * 100,
      planetId: def.id,
      planetName: def.name,
      rewardDust: gain,
      dustBreakdown: { baseDust: partialBase, rarityBonus: gain - partialBase, taskBonus: 0, totalDust: gain, source: 'recorded' },
      evolutionPercent: ratio * 100,
      endReason: reason || 'manual-exit',
      valid: focusSec >= MIN_REWARD_SECONDS,
      taskAlreadyDone: !!(timer.task && timer.task.done)
    });
    logLedger('focus.partial', gain, {
      sessionId: partialSession ? partialSession.id : null,
      project: partialSession ? partialSession.project : null,
      taskId: partialSession ? partialSession.taskId : null,
      planetId: def.id,
      planetName: def.name,
      rarity: def.rarity,
      ratio: Math.round(ratio * 100),
      base: partialBase,
      rarityBonus: gain - partialBase,
      taskBonus: 0,
      levelBefore: beforeLv,
      note: '中途退出按完成比例结算：任务不会因此自动完成，进度记在 session.taskLink.progressSeconds'
    });
    saveState();
    render();
    const afterInfo = levelOf(state.stardust);
    if(afterInfo.lv > beforeLv) levelUp(afterInfo);

    showTimerResult(def, { mode: 'partial', rar, gain, ratio, evo, focusSec });
    toast(`中途退出 · 已按 ${Math.round(ratio * 100)}% 结算`);
  }

  function playResultSound(rarity){
    if(rarity === 'legendary'){
      [523, 659, 784, 1047, 1319].forEach((f, i) => setTimeout(() => beep(f, .22, 'sine', .08), i * 110));
    }else if(rarity === 'rare'){
      [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => beep(f, .2, 'sine', .07), i * 120));
    }else{
      [523, 659, 784].forEach((f, i) => setTimeout(() => beep(f, .16, 'sine', .06), i * 120));
    }
  }

  function showTimerResult(def, opts = {}){
    stopResultAnim();
    showTimerPanel('result');

    const mode = opts.mode || 'complete';
    const simple = mode === 'low' || mode === 'hardcore';
    const resultEl = $('timerResult');
    resultEl.classList.toggle('simple', simple);

    const tag = $('resultTag');
    const nameEl = $('resultName');
    const badge = $('resultRarity');
    const descEl = $('resultDesc');
    const factEl = $('resultFact');
    const gainEl = $('resultGain');
    const cycleEl = $('resultCycle');
    const btn = $('resultClose');

    cycleEl.hidden = true;
    cycleEl.textContent = '';
    badge.hidden = simple;
    $('timerModal').dataset.rarity = (!simple && def) ? def.rarity : '';

    if(mode === 'complete'){
      const rar = opts.rar || RARITY[def.rarity];
      const isNew = !!opts.isNew;
      tag.textContent = (timer.rounds > 1 ? `第 ${timer.round}/${timer.rounds} 轮 · ` : '') +
        (isNew ? (timer.isRandom ? '✦ 发现新星球 ✦' : '✦ 首次观测完成 ✦') : '观测完成');
      tag.className = 'result-tag' + (isNew ? ' new' : '');
      nameEl.textContent = def.name;
      badge.textContent = `${'★'.repeat(rar.stars)} ${rar.label}`;
      badge.className = 'rarity-badge r-' + def.rarity;
      descEl.textContent = def.desc;
      factEl.textContent = `💡 ${def.fact}`;
      gainEl.textContent = `+${opts.gain} ✦ 星尘 · 总计 ${state.stardust} · ${opts.luckNote || '星运 +1'}（${state.checkinCount}）`;
      if(timer.rounds > 1 && opts.cycleDone){
        cycleEl.hidden = false;
        cycleEl.textContent = `✦ 周期完成 · ${timer.rounds} 轮 · 累计专注 ${fmtDuration(timer.cycleFocus)} · 共 +${timer.cycleDust} 星尘`;
      }
      startResultAnim(def, 1);
      playResultSound(def.rarity);
    }else if(mode === 'partial'){
      const rar = opts.rar || RARITY[def.rarity];
      const pct = Math.round(opts.ratio * 100);
      const evo = opts.evo || { collected: false, progress: 0 };
      tag.textContent = `中途退出 · 按 ${pct}% 结算`;
      tag.className = 'result-tag';
      nameEl.textContent = def.name;
      badge.textContent = `${'★'.repeat(rar.stars)} ${rar.label}`;
      badge.className = 'rarity-badge r-' + def.rarity;
      descEl.textContent = def.desc;
      factEl.textContent = `💡 ${def.fact}`;
      let txt = `+${opts.gain} ✦ 星尘 · 星球演化 +${pct}%`;
      if(evo.collected) txt += ' · 星球已收录！';
      else txt += `（当前演化 ${Math.round((evo.progress || 0) * 100)}%）`;
      txt += ` · 已记录专注 ${fmtDuration(opts.focusSec)}`;
      gainEl.textContent = txt;
      startResultAnim(def, 0.06 + opts.ratio * 0.94);
      beep(440, .12, 'sine', .05);
    }else if(mode === 'hardcore'){
      tag.textContent = '硬核模式 · 收益清零';
      tag.className = 'result-tag danger';
      nameEl.textContent = '中途退出';
      descEl.textContent = '';
      factEl.textContent = '';
      gainEl.textContent = `本次收益清零 · 已记录专注 ${fmtDuration(opts.focusSec)} · 下次坚持到观测结束吧`;
      beep(220, .2, 'square', .05);
    }else{
      tag.textContent = opts.tag || '不足 3 分钟 · 仅记录时长';
      tag.className = 'result-tag';
      nameEl.textContent = '快速观测';
      descEl.textContent = '';
      factEl.textContent = '';
      gainEl.textContent = `已记录专注 ${fmtDuration(opts.focusSec)} · 不产生星尘与星球演化进度`;
      if(opts.cycleDone && timer.rounds > 1){
        cycleEl.hidden = false;
        cycleEl.textContent = `✦ 周期完成 · ${timer.rounds} 轮 · 累计专注 ${fmtDuration(timer.cycleFocus)}`;
      }
      beep(520, .12, 'sine', .05);
    }

    btn.textContent = timer.resultAction ? timer.resultAction.label : '确认 ✓';
  }

  let resultRaf = 0;
  let resultActive = false;
  let resultDef = null;

  function startResultAnim(def, growth = 1){
    resultActive = true;
    resultDef = def;
    const cv = $('resultPlanet');
    const tickR = () => {
      if(!resultActive) return;
      drawPlanet(cv, resultDef, { growth, t: performance.now() / 1000 });
      resultRaf = requestAnimationFrame(tickR);
    };
    cancelAnimationFrame(resultRaf);
    tickR();
  }
  function stopResultAnim(){
    resultActive = false;
    cancelAnimationFrame(resultRaf);
  }

  $('resultClose').addEventListener('click', () => {
    beep(700, .08, 'sine', .05);
    const act = timer.resultAction;
    timer.resultAction = null;
    if(act && typeof act.run === 'function') act.run();
    else closeOverlay('timerOverlay');
  });

  /* ---------- 10. 星球图鉴 ---------- */
  function openCodex(){
    const grid = $('codexGrid');
    grid.innerHTML = '';
    const ownedCount = PLANETS.filter(p => state.codex[p.id] > 0).length;
    const prog = $('codexProg');
    if(prog) prog.textContent = `${ownedCount} / ${PLANETS.length}`;

    for(const def of PLANETS){
      const owned = (state.codex[def.id] || 0) > 0;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'codex-card r-' + def.rarity + (owned ? '' : ' locked');
      card.dataset.id = def.id;

      const cv = document.createElement('canvas');
      cv.width = 44;
      cv.height = 44;
      drawPlanet(cv, def, { growth: 1, t: 1.4 });

      const nm = document.createElement('span');
      nm.className = 'codex-name';
      nm.textContent = owned ? def.name : '？？？';

      const evoPct = Math.round((Number(state.planetProgress && state.planetProgress[def.id]) || 0) * 100);
      const info = document.createElement('em');
      info.className = 'r-' + def.rarity;
      info.textContent = owned
        ? `${RARITY[def.rarity].label} ×${state.codex[def.id]}`
        : `${RARITY[def.rarity].label}${evoPct > 0 ? ` · 演化 ${evoPct}%` : ''}`;

      card.append(cv, nm, info);
      grid.appendChild(card);
    }

    $('codexDetail').innerHTML = '<span class="dim">点击任意星球，查看它的介绍和冷知识。</span>';
    openOverlay('codexOverlay');
  }

  $('openCodex').addEventListener('click', e => {
    e.preventDefault();
    openCodex();
  });

  $('codexGrid').addEventListener('click', e => {
    const card = e.target.closest('.codex-card');
    if(!card) return;
    const def = getPlanet(card.dataset.id);
    if(!def) return;
    const owned = (state.codex[def.id] || 0) > 0;
    const rar = RARITY[def.rarity];
    const detail = $('codexDetail');

    if(owned){
      detail.innerHTML = `
        <h4>${def.name} <span class="rarity-badge r-${def.rarity}">${'★'.repeat(rar.stars)} ${rar.label}</span></h4>
        <p class="codex-desc">${def.desc}</p>
        <p class="codex-fact">💡 ${def.fact}</p>
        <p class="codex-meta">${def.type || '行星'} · 已收录 ×${state.codex[def.id]} · 在专注计时里选择它，可以再次观测</p>
      `;
    }else{
      const evoPct = Math.round((Number(state.planetProgress && state.planetProgress[def.id]) || 0) * 100);
      detail.innerHTML = `
        <h4>？？？ <span class="rarity-badge r-${def.rarity}">${rar.label}</span></h4>
        <p class="codex-desc dim">尚未发现。在专注计时里选择「✨ 随机跃迁」，星运值越高，越容易遇到它。</p>
        ${evoPct > 0 ? `<p class="codex-meta">星球演化进度 ${evoPct}% · 累积观测或按比例结算可完成收录</p>` : ''}
      `;
    }
    beep(600, .05, 'square', .04);
  });

  /* ---------- 11. 星图收集（星点进度显示在 HUD 的星座图鉴按钮上） ---------- */
  const CHART_NEED = 5; // 每张星图需要点亮的星点数
  let chartRevealTimer = 0;

  function chartDef(id){
    return STARCHART_CATALOG.find(c => c.id === id) || null;
  }
  function chartCollectedCount(){
    return STARCHART_CATALOG.filter(c => state.chartCollected && state.chartCollected[c.id]).length;
  }
  function chartReady(){
    return !!(state.chartTarget && state.chartPoints >= CHART_NEED &&
      !(state.chartCollected && state.chartCollected[state.chartTarget]));
  }
  function updateChartButton(){
    const el = $('chartCount');
    if(el) el.textContent = `${chartCollectedCount()}/${STARCHART_CATALOG.length}`;
    const btn = $('openChartsBtn');
    const ready = chartReady();
    if(btn){
      btn.classList.toggle('ready', ready);
      btn.title = ready ? '星点已集齐 · 点击查看大图鉴' : '星座图鉴';
    }
    syncSky();
  }
  function ensureChartTarget(){
    if(!state.chartCollected) state.chartCollected = {};
    if(state.chartTarget && (state.chartCollected[state.chartTarget] || !chartDef(state.chartTarget))){
      state.chartTarget = null;
      state.chartPoints = 0;
    }
    if(!state.chartTarget){
      const next = STARCHART_CATALOG.find(c => !state.chartCollected[c.id]);
      state.chartTarget = next ? next.id : null;
      state.chartPoints = 0;
    }
  }

  function openRevealModal(){
    const def = chartDef(state.chartTarget);
    const body = $('chartRevealBody');
    const overlay = $('chartRevealOverlay');
    if(!def || !body || !overlay) return;
    body.innerHTML = `
      <span class="chart-tag">✦ 星点凑齐 · 大图鉴 ✦</span>
      <a class="reveal-img-wrap" href="${def.full}" target="_blank" title="点击查看完整大图">
        <img class="reveal-img" id="revealImg" src="${def.preview}" alt="${def.name}">
      </a>
      <h3 class="reveal-name">${def.name}</h3>
      <p class="reveal-sub">${def.en} · ${def.alias}</p>
      <div class="reveal-info">
        <div><span>肉眼可见度</span><b>${def.vis}</b></div>
        <div><span>观测季节</span><b>${def.season}</b></div>
        <div><span>天区</span><b>${def.region}</b></div>
      </div>
      <p class="reveal-story">${def.story}</p>
      <button id="collectChartBtn" class="pixel-btn primary wide" type="button">收录进星座图鉴 ✓</button>
      <p class="reveal-tip">收录后，它会变成小图鉴飞入顶部的「星座图鉴」按钮</p>`;
    overlay.classList.add('open');
  }

  function addStarPoint(){
    if(!STARCHART_CATALOG.length) return;
    ensureChartTarget();
    if(!state.chartTarget){ updateChartButton(); return; }              // 已全部收录
    if(state.chartPoints >= CHART_NEED){ updateChartButton(); return; } // 已凑齐，等收录（不重复弹窗）

    state.chartPoints += 1;
    saveState();
    updateChartButton();

    if(state.chartPoints >= CHART_NEED){
      beep(880, .18, 'sine', .07);
      [0, 130, 260].forEach((d, i) => setTimeout(() => beep(660 + i * 220, .16, 'sine', .06), d));
      toast('星点凑齐！星图大图鉴浮现');
      clearTimeout(chartRevealTimer);
      chartRevealTimer = setTimeout(() => {
        if(state.chartTarget && state.chartPoints >= CHART_NEED && !state.chartCollected[state.chartTarget]){
          openRevealModal();
        }
      }, 750);
    }else{
      beep(780, .07, 'sine', .05);
    }
  }

  /** 取消任务时收回一颗星点，星点不足 5 颗则关掉待收录的大图鉴 */
  function removeStarPoint(){
    if(!state.chartTarget || state.chartPoints <= 0) return;
    state.chartPoints -= 1;
    saveState();
    updateChartButton();
    if(state.chartPoints < CHART_NEED){
      clearTimeout(chartRevealTimer);
      const ov = $('chartRevealOverlay');
      if(ov) ov.classList.remove('open');
    }
  }

  function bumpBtn(btn){
    if(!btn) return;
    btn.classList.remove('bump');
    void btn.offsetWidth;
    btn.classList.add('bump');
    setTimeout(() => btn.classList.remove('bump'), 800);
  }

  function flyToCodex(img, target){
    if(!img || !target || !img.animate) return;
    const r1 = img.getBoundingClientRect();
    const r2 = target.getBoundingClientRect();
    if(!r1.width || !r1.height) return;
    const clone = img.cloneNode(true);
    clone.removeAttribute('id');
    clone.className = 'fly-thumb';
    clone.style.cssText = `position:fixed;left:${r1.left}px;top:${r1.top}px;width:${r1.width}px;height:${r1.height}px;` +
      'margin:0;z-index:80;pointer-events:none;image-rendering:pixelated;';
    document.body.appendChild(clone);
    const dx = (r2.left + r2.width / 2) - (r1.left + r1.width / 2);
    const dy = (r2.top + r2.height / 2) - (r1.top + r1.height / 2);
    const scale = Math.max(0.1, 34 / r1.height);
    const anim = clone.animate([
      { transform: 'translate(0px, 0px) scale(1) rotate(0deg)', opacity: 1 },
      { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 72}px) scale(0.5) rotate(-6deg)`, opacity: .95, offset: 0.55 },
      { transform: `translate(${dx}px, ${dy}px) scale(${scale}) rotate(8deg)`, opacity: 0.15 }
    ], { duration: 900, easing: 'cubic-bezier(.35,.05,.35,1)' });
    anim.onfinish = () => clone.remove();
    setTimeout(() => { if(clone.parentNode) clone.remove(); }, 1200);
  }

  function collectChartTarget(){
    const id = state.chartTarget;
    const def = chartDef(id);
    const btn = $('collectChartBtn');
    if(!def || !btn || state.chartPoints < CHART_NEED) return;

    const img = $('revealImg');
    const codexBtn = ($('openChartsBtn').getBoundingClientRect().width ? $('openChartsBtn') : $('meOpenBtn')) || $('openChartsBtn');
    const overlay = $('chartRevealOverlay');
    btn.disabled = true;
    btn.textContent = '收录中…';
    flyToCodex(img, codexBtn);            // 先从弹窗位置克隆大图，再让它飞向「星座图鉴」按钮
    if(overlay) overlay.classList.remove('open');

    state.chartCollected[id] = Date.now();
    state.chartPoints = 0;
    state.chartTarget = null;
    ensureChartTarget();
    saveState();
    updateChartButton();
    bumpBtn(codexBtn);
    toast(`已收录「${def.name}」到星座图鉴`);
    beep(700, .1, 'sine', .06);
    [0, 110, 220].forEach((d, i) => setTimeout(() => beep(780 + i * 180, .14, 'sine', .05), d));
  }

  const chartRevealOverlayEl = $('chartRevealOverlay');
  if(chartRevealOverlayEl){
    chartRevealOverlayEl.addEventListener('click', e => {
      if(e.target.closest('#collectChartBtn')) collectChartTarget();
    });
  }

  // 星点集齐后，点顶部「星座图鉴」按钮先打开大图鉴（而不是直接跳页）
  const chartsBtnEl = $('openChartsBtn');
  if(chartsBtnEl){
    chartsBtnEl.addEventListener('click', e => {
      if(chartReady()){
        e.preventDefault();
        openRevealModal();
        beep(760, .08, 'sine', .05);
      }
    });
  }

  /* ---------- 12. 本地音乐播放器 ---------- */
  const LM_STORAGE_KEY = 'starlog.music.v1';
  const LM_ALLOWED_EXTS = ['mp3', 'wav', 'ogg', 'm4a', 'flac'];
  const LM_MODES = ['list', 'one', 'shuffle'];
  const LM_MODE_META = {
    list: { icon: '⇄', title: '列表循环' },
    one: { icon: '⇄', title: '单曲循环' },
    shuffle: { icon: '⇄', title: '随机播放' }
  };

  const LM_DEFAULT_PLAYLIST_ID = 'pl-default';
  const MAX_LM_PLAYLISTS = 30;
  const MAX_LM_TRACKS = 200;

  function freshLocalMusicState(){
    const pl = { id: LM_DEFAULT_PLAYLIST_ID, name: '默认歌单', tracks: [], createdAtIso: new Date().toISOString() };
    return { playlists: [pl], currentPlaylistId: pl.id, tracks: pl.tracks, currentIndex: -1, volume: 0.7, mode: 'list' };
  }

  function normalizeLmTrack(t, seen){
    let id = (typeof t.id === 'string' && t.id) ? t.id : uid();
    while(seen.has(id)) id = uid();
    seen.add(id);
    return {
      id,
      name: String(t.name || '').trim() || '未命名',
      fileName: typeof t.fileName === 'string' ? t.fileName : '',
      size: Number(t.size) > 0 ? Math.floor(Number(t.size)) : 0,
      url: null,
      hasFile: false
    };
  }

  function loadLocalMusicState(){
    const base = freshLocalMusicState();
    try{
      const raw = localStorage.getItem(LM_STORAGE_KEY);
      if(!raw) return base;
      const s = JSON.parse(raw);
      if(!s || typeof s !== 'object') return base;
      const seen = new Set();
      let playlists = [];
      if(Array.isArray(s.playlists) && s.playlists.length){
        playlists = s.playlists
          .filter(p => p && typeof p === 'object')
          .map((p, i) => ({
            id: (typeof p.id === 'string' && p.id) ? p.id : ('pl' + i + uid()),
            name: String(p.name || '').trim() || `歌单 ${i + 1}`,
            createdAtIso: typeof p.createdAtIso === 'string' ? p.createdAtIso : null,
            tracks: (Array.isArray(p.tracks) ? p.tracks : [])
              .filter(t => t && typeof t === 'object' && typeof t.name === 'string')
              .map(t => normalizeLmTrack(t, seen))
              .slice(0, MAX_LM_TRACKS)
          }))
          .slice(0, MAX_LM_PLAYLISTS);
      }else{
        // 旧版本：一个扁平 tracks 列表 → 迁移成「默认歌单」
        const legacy = (Array.isArray(s.tracks) ? s.tracks : [])
          .filter(t => t && typeof t === 'object' && typeof t.name === 'string')
          .map(t => normalizeLmTrack(t, seen))
          .slice(0, MAX_LM_TRACKS);
        playlists = [{ id: LM_DEFAULT_PLAYLIST_ID, name: '默认歌单', tracks: legacy, createdAtIso: null }];
      }
      if(!playlists.length) playlists = base.playlists;
      base.playlists = playlists;
      const pid = playlists.some(p => p.id === s.currentPlaylistId) ? s.currentPlaylistId : playlists[0].id;
      base.currentPlaylistId = pid;
      base.tracks = playlists.find(p => p.id === pid).tracks;
      const idx = Number(s.currentIndex);
      base.currentIndex = base.tracks.length
        ? (Number.isInteger(idx) ? clamp(idx, 0, base.tracks.length - 1) : 0)
        : -1;
      const vol = Number(s.volume);
      base.volume = isFinite(vol) ? clamp(vol, 0, 1) : 0.7;
      base.mode = LM_MODES.includes(s.mode) ? s.mode : 'list';
    }catch(e){ /* 存储损坏时使用默认状态 */ }
    return base;
  }

  const localMusicState = loadLocalMusicState();
  const localAudio = $('lmAudio');
  localAudio.preload = 'metadata';
  localAudio.volume = localMusicState.volume;
  let localMusicSeeking = false;
  let localMusicDucked = false;
  let localMusicStatusTimer = 0;

  function saveLocalMusicState(){
    try{
      const pack = pl => ({
        id: pl.id,
        name: pl.name,
        createdAtIso: pl.createdAtIso || null,
        tracks: pl.tracks.map(t => ({ id: t.id, name: t.name, fileName: t.fileName, size: t.size }))
      });
      localStorage.setItem(LM_STORAGE_KEY, JSON.stringify({
        playlists: localMusicState.playlists.map(pack),
        currentPlaylistId: localMusicState.currentPlaylistId,
        // 兼容旧版本的读取路径
        tracks: localMusicState.tracks.map(t => ({ id: t.id, name: t.name, fileName: t.fileName, size: t.size })),
        currentIndex: localMusicState.currentIndex,
        volume: localMusicState.volume,
        mode: localMusicState.mode
      }));
    }catch(e){ /* 忽略存储失败 */ }
  }

  function fmtLocalMusicTime(sec){
    if(!isFinite(sec) || sec < 0) return '00:00';
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function showLocalMusicStatus(text, type = '', autoHideMs = 0){
    const el = $('lmStatus');
    if(!el) return;
    el.hidden = !text;
    el.className = 'lm-status' + (type ? ' ' + type : '');
    el.textContent = text || '';
    clearTimeout(localMusicStatusTimer);
    if(text && autoHideMs){
      localMusicStatusTimer = setTimeout(() => { el.hidden = true; }, autoHideMs);
    }
  }

  function localMusicCurrentTrack(){
    const idx = localMusicState.currentIndex;
    return (idx >= 0 && idx < localMusicState.tracks.length) ? localMusicState.tracks[idx] : null;
  }

  function localMusicModeMeta(){
    return LM_MODE_META[localMusicState.mode] || LM_MODE_META.list;
  }

  function updateLocalMusicTime(){
    const dur = isFinite(localAudio.duration) && localAudio.duration > 0 ? localAudio.duration : 0;
    const cur = dur ? Math.min(localAudio.currentTime || 0, dur) : 0;
    $('lmCurTime').textContent = fmtLocalMusicTime(cur);
    $('lmDurTime').textContent = dur ? fmtLocalMusicTime(Math.ceil(dur)) : '00:00';
    if(!localMusicSeeking){
      $('lmProgress').value = dur ? Math.round((cur / dur) * 1000) : 0;
    }
  }

  function localMusicApplyVolume(){
    localAudio.volume = clamp(localMusicState.volume * (localMusicDucked ? 0.3 : 1), 0, 1);
  }

  function localMusicDuck(active){
    localMusicDucked = !!active;
    localMusicApplyVolume();
  }

  /* ---------- 歌单 ---------- */
  let lmSelectionMode = false;
  let lmRenamingId = null;
  const lmSelected = new Set();

  function lmCurrentPlaylist(){
    return localMusicState.playlists.find(p => p.id === localMusicState.currentPlaylistId)
      || localMusicState.playlists[0];
  }

  function lmSetPlaylist(id){
    const pl = localMusicState.playlists.find(p => p.id === id);
    const cur = lmCurrentPlaylist();
    if(!pl || (cur && pl.id === cur.id)) return;
    localMusicStopAudio();
    localMusicState.currentPlaylistId = pl.id;
    localMusicState.tracks = pl.tracks;          // tracks 始终指向当前歌单的数组
    localMusicState.currentIndex = pl.tracks.length ? 0 : -1;
    lmSelectionMode = false;
    lmSelected.clear();
    saveLocalMusicState();
    renderLocalMusic();
    renderPlaylistModal();
    showLocalMusicStatus(`已切到歌单「${pl.name}」`, '', 1600);
  }

  function lmCreatePlaylist(name){
    const nm = String(name || '').trim().slice(0, 14);
    if(!nm){ showPlaylistStatus('先给歌单起个名字。', 'warn', 2400); return null; }
    if(localMusicState.playlists.length >= MAX_LM_PLAYLISTS){
      showPlaylistStatus(`最多 ${MAX_LM_PLAYLISTS} 个歌单。`, 'warn', 2400);
      return null;
    }
    if(localMusicState.playlists.some(p => p.name === nm)){
      showPlaylistStatus(`已经有叫「${nm}」的歌单了。`, 'warn', 2400);
      return null;
    }
    const pl = { id: uid(), name: nm, tracks: [], createdAtIso: new Date().toISOString() };
    localMusicState.playlists.push(pl);
    saveLocalMusicState();
    lmSetPlaylist(pl.id);
    renderPlaylistModal();
    showPlaylistStatus(`已新建歌单「${nm}」，点 ＋ 添加音乐。`, 'ok', 2600);
    return pl;
  }

  let lmPlStatusTimer = 0;
  function showPlaylistStatus(text, type = '', autoHideMs = 0){
    const el = $('lmPlStatus');
    if(!el) return;
    if(lmPlStatusTimer){ clearTimeout(lmPlStatusTimer); lmPlStatusTimer = 0; }
    el.className = 'lm-pl-status' + (type ? ' ' + type : '');
    el.textContent = text || '';
    el.hidden = !text;
    if(text && autoHideMs > 0){
      lmPlStatusTimer = setTimeout(() => {
        lmPlStatusTimer = 0;
        el.textContent = '';
        el.hidden = true;
      }, autoHideMs);
    }
  }

  function lmDeletePlaylist(id){
    if(localMusicState.playlists.length <= 1){
      showPlaylistStatus('至少要留一个歌单', 'warn', 2400);
      return;
    }
    const pl = localMusicState.playlists.find(p => p.id === id);
    if(!pl) return;
    const wasCurrent = pl.id === localMusicState.currentPlaylistId;
    mediaDeleteMany(pl.tracks.map(t => t.id)).catch(() => {});
    pl.tracks.forEach(t => { if(t.url){ try{ URL.revokeObjectURL(t.url); }catch(e){ /* 忽略 */ } } });
    localMusicState.playlists = localMusicState.playlists.filter(p => p.id !== id);
    if(wasCurrent){
      localMusicStopAudio();
      const next = localMusicState.playlists[0];
      localMusicState.currentPlaylistId = next.id;
      localMusicState.tracks = next.tracks;
      localMusicState.currentIndex = next.tracks.length ? 0 : -1;
      lmSelectionMode = false;
      lmSelected.clear();
    }
    saveLocalMusicState();
    renderLocalMusic();
    renderPlaylistModal();
    showPlaylistStatus(`已删除歌单「${pl.name}」`, 'ok', 2200);
  }

  function lmRenamePlaylist(id, raw){
    const pl = localMusicState.playlists.find(p => p.id === id);
    if(!pl) return false;
    const nm = String(raw || '').trim().slice(0, 14);
    if(!nm){ showPlaylistStatus('歌单名不能为空。', 'warn', 2400); return false; }
    if(localMusicState.playlists.some(p => p.id !== id && p.name === nm)){
      showPlaylistStatus(`已经有叫「${nm}」的歌单了。`, 'warn', 2600);
      return false;
    }
    if(nm === pl.name) return true;
    pl.name = nm;
    saveLocalMusicState();
    renderLocalMusic();
    showPlaylistStatus(`歌单已改名为「${nm}」`, 'ok', 2000);
    return true;
  }

  function renderPlaylistModal(){
    const ul = $('lmPlList');
    if(!ul) return;
    ul.innerHTML = '';
    localMusicState.playlists.forEach(pl => {
      const li = document.createElement('li');
      li.className = 'lm-pl-row' + (pl.id === localMusicState.currentPlaylistId ? ' active' : '');
      li.dataset.id = pl.id;

      let pick;
      if(pl.id === lmRenamingId){
        pick = document.createElement('input');
        pick.type = 'text';
        pick.className = 'lm-pl-input';
        pick.value = pl.name;
        pick.maxLength = 14;
        pick.setAttribute('aria-label', '修改歌单名');
      }else{
        pick = document.createElement('button');
        pick.type = 'button';
        pick.className = 'lm-pl-pick';
        pick.title = '点击切换 · 长按改名';
        const nm = document.createElement('span');
        nm.className = 'lm-pl-nm';
        nm.textContent = pl.name;
        const ct = document.createElement('em');
        ct.textContent = `${pl.tracks.length} 首`;
        pick.append(nm, ct);
      }

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'lm-pl-del';
      del.textContent = '×';
      del.title = '删除歌单';
      del.setAttribute('aria-label', `删除歌单 ${pl.name}`);

      li.append(pick, del);
      ul.appendChild(li);
    });
    if(lmRenamingId){
      const input = ul.querySelector('.lm-pl-input');
      if(input){
        input.focus();
        try{ input.setSelectionRange(input.value.length, input.value.length); }catch(e){ /* 忽略 */ }
      }
    }
  }

  /* ---------- 选择删除 ---------- */
  function lmSetSelection(on){
    if(on && !localMusicState.tracks.length){
      showLocalMusicStatus('这个歌单还没有歌，先点 ＋ 添加。', 'warn', 2400);
      return;
    }
    lmSelectionMode = !!on;
    lmSelected.clear();
    renderLocalMusic();
  }

  function lmToggleSelected(id){
    if(lmSelected.has(id)) lmSelected.delete(id); else lmSelected.add(id);
    renderLocalMusic();
  }

  function lmToggleSelectAll(){
    if(lmSelected.size >= localMusicState.tracks.length) lmSelected.clear();
    else localMusicState.tracks.forEach(t => lmSelected.add(t.id));
    renderLocalMusic();
  }

  function lmDeleteTracks(ids){
    const set = new Set(ids);
    if(!set.size) return;
    mediaDeleteMany([...set]).catch(() => {});
    const tracks = localMusicState.tracks;
    const cur = tracks[localMusicState.currentIndex];
    const removingCurrent = !!(cur && set.has(cur.id));
    if(removingCurrent) localMusicStopAudio();
    tracks.forEach(t => {
      if(set.has(t.id) && t.url){ try{ URL.revokeObjectURL(t.url); }catch(e){ /* 忽略 */ } }
    });
    const left = tracks.filter(t => !set.has(t.id));
    tracks.length = 0;
    left.forEach(t => tracks.push(t));
    if(localMusicState.currentIndex >= tracks.length || removingCurrent){
      localMusicState.currentIndex = tracks.length ? 0 : -1;
    }
    lmSelectionMode = false;
    lmSelected.clear();
    saveLocalMusicState();
    renderLocalMusic();
    renderPlaylistModal();
    showLocalMusicStatus(`已删除 ${set.size} 首`, 'ok', 2200);
  }

  function lmDeleteSelected(){
    if(!lmSelected.size){
      showLocalMusicStatus('先点歌名勾选要删的歌。', 'warn', 2200);
      return;
    }
    lmDeleteTracks([...lmSelected]);
  }

  function renderLocalMusic(){
    const tracks = localMusicState.tracks;
    const current = localMusicCurrentTrack();
    const pl = lmCurrentPlaylist();
    $('lmPlaylistName').textContent = pl ? pl.name : '默认歌单';
    $('lmClearBtn').classList.toggle('on', lmSelectionMode);
    $('lmClearBtn').title = lmSelectionMode ? '退出选择' : '选择歌曲删除';
    $('lmSelBar').hidden = !lmSelectionMode;
    if(lmSelectionMode){
      $('lmSelCount').textContent = `已选 ${lmSelected.size} / ${tracks.length} 首`;
      $('lmSelAll').textContent = lmSelected.size >= tracks.length && tracks.length ? '取消全选' : '全选';
    }
    $('lmNowName').textContent = current ? current.name : '暂无歌曲';
    $('lmNowName').title = current ? (current.fileName || current.name) : '';
    $('lmToggle').title = current ? `本地音乐：${current.name}` : '本地音乐';

    const list = $('lmList');
    list.innerHTML = '';
    tracks.forEach((track, idx) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lm-item' + (idx === localMusicState.currentIndex ? ' active' : '') + (!track.hasFile ? ' missing' : '');
      btn.dataset.index = String(idx);
      const no = document.createElement('span');
      no.className = 'lm-item-index';
      no.textContent = `${idx + 1}`.padStart(2, '0');
      const nm = document.createElement('span');
      nm.className = 'lm-item-name';
      nm.textContent = track.name;
      nm.title = track.fileName || track.name;
      if(lmSelectionMode){
        btn.classList.add('selecting');
        if(lmSelected.has(track.id)) btn.classList.add('sel');
        const box = document.createElement('span');
        box.className = 'lm-item-box';
        box.textContent = lmSelected.has(track.id) ? '✓' : '';
        btn.append(box, no, nm);
      }else{
        btn.append(no, nm);
      }
      if(!track.hasFile){
        const tag = document.createElement('span');
        tag.className = 'lm-item-tag';
        tag.textContent = '需重新选文件';
        btn.appendChild(tag);
      }
      li.appendChild(btn);
      list.appendChild(li);
    });
    $('lmEmpty').hidden = tracks.length > 0;

    const playing = !localAudio.paused && !localAudio.ended && !!localAudio.getAttribute('src');
    $('lmPlayBtn').textContent = playing ? '❚❚' : '▶';
    $('lmPlayBtn').title = playing ? '暂停' : '播放';
    $('lmPlayBtn').setAttribute('aria-label', playing ? '暂停' : '播放');
    const meta = localMusicModeMeta();
    $('lmModeBtn').textContent = meta.icon;
    $('lmModeBtn').dataset.mode = localMusicState.mode;
    $('lmModeBtn').title = `播放模式：${meta.title}`;
    $('lmModeBtn').setAttribute('aria-label', `播放模式：${meta.title}`);
    $('lmVolume').value = localMusicState.volume;
    updateLocalMusicTime();
  }

  function setLocalMusicExpanded(expanded){
    const root = $('localMusic');
    const panel = $('lmPanel');
    const toggle = $('lmToggle');
    if(!root || !panel || !toggle) return;
    root.classList.toggle('expanded', !!expanded);
    panel.hidden = !expanded;
    toggle.hidden = !!expanded;
    toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    if(expanded){
      renderLocalMusic();
      renderPlaylistModal();
      if(localMusicState.tracks.length && localMusicState.tracks.every(t => !t.hasFile)){
        showLocalMusicStatus('刷新后列表已保留，请重新选择本地音频文件后再播放。', 'warn');
      }
    }
  }

  function localMusicStopAudio(){
    localAudio.pause();
    localAudio.removeAttribute('src');
    localAudio.dataset.trackId = '';
    try{ localAudio.load(); }catch(e){ /* 忽略 */ }
  }

  async function playLocalMusic(){
    const tracks = localMusicState.tracks;
    if(!tracks.length){
      showLocalMusicStatus('还没有歌曲，请先点击「＋ 添加」本地音频。', 'warn');
      return;
    }
    if(localMusicState.currentIndex < 0 || localMusicState.currentIndex >= tracks.length){
      localMusicState.currentIndex = 0;
      saveLocalMusicState();
      renderLocalMusic();
    }
    const track = tracks[localMusicState.currentIndex];
    if(!track.hasFile || !track.url){
      localMusicStopAudio();
      renderLocalMusic();
      showLocalMusicStatus(`「${track.name}」需要重选文件，点「＋」添加原文件。`, 'warn');
      return;
    }
    if(localAudio.dataset.trackId !== track.id || !localAudio.getAttribute('src')){
      localAudio.src = track.url;
      localAudio.dataset.trackId = track.id;
      localAudio.load();
      localMusicApplyVolume();
    }
    if(localAudio.ended || (isFinite(localAudio.duration) && localAudio.duration > 0 && localAudio.currentTime >= localAudio.duration - 0.05)){
      localAudio.currentTime = 0;
    }
    try{
      await localAudio.play();
      showLocalMusicStatus('');
    }catch(err){
      if(err && err.name === 'AbortError') return;
      showLocalMusicStatus('播放失败：浏览器阻止了自动播放或音频无法播放，请点击播放按钮重试。', 'error');
      renderLocalMusic();
    }
  }

  function pauseLocalMusic(){
    localAudio.pause();
  }

  function toggleLocalMusic(){
    if(localAudio.paused || localAudio.ended) playLocalMusic();
    else pauseLocalMusic();
  }

  function pickRandomTrackIndex(exclude){
    const n = localMusicState.tracks.length;
    if(n <= 1) return n - 1;
    let idx = exclude;
    let tries = 0;
    while(idx === exclude && tries < 20){
      idx = Math.floor(Math.random() * n);
      tries++;
    }
    return idx;
  }

  function selectLocalTrack(index, opts = {}){
    const tracks = localMusicState.tracks;
    if(!tracks.length){
      localMusicState.currentIndex = -1;
      localMusicStopAudio();
      saveLocalMusicState();
      renderLocalMusic();
      return false;
    }
    const idx = clampInt(index, 0, tracks.length - 1, 0);
    localMusicState.currentIndex = idx;
    saveLocalMusicState();
    const track = tracks[idx];
    renderLocalMusic();
    if(!track.hasFile || !track.url){
      localMusicStopAudio();
      updateLocalMusicTime();
      showLocalMusicStatus(`「${track.name}」需要重选文件，点「＋」添加原文件。`, 'warn');
      return false;
    }
    if(localAudio.dataset.trackId !== track.id || !localAudio.getAttribute('src')){
      localAudio.src = track.url;
      localAudio.dataset.trackId = track.id;
      localAudio.load();
      localMusicApplyVolume();
    }
    if(opts.autoplay) playLocalMusic();
    return true;
  }

  function playAdjacentLocalTrack(dir){
    const tracks = localMusicState.tracks;
    if(!tracks.length){
      showLocalMusicStatus('还没有歌曲，请先点击「＋ 添加」本地音频。', 'warn');
      return;
    }
    let idx;
    if(localMusicState.mode === 'shuffle'){
      idx = pickRandomTrackIndex(localMusicState.currentIndex);
    }else{
      const base = localMusicState.currentIndex < 0 ? 0 : localMusicState.currentIndex;
      idx = (base + dir + tracks.length) % tracks.length;
    }
    selectLocalTrack(idx, { autoplay: true });
  }

  function handleLocalMusicEnded(){
    const tracks = localMusicState.tracks;
    if(!tracks.length) return;
    if(localMusicState.mode === 'one'){
      localAudio.currentTime = 0;
      playLocalMusic();
      return;
    }
    const next = localMusicState.mode === 'shuffle'
      ? pickRandomTrackIndex(localMusicState.currentIndex)
      : (localMusicState.currentIndex + 1) % tracks.length;
    selectLocalTrack(next, { autoplay: true });
  }

  function localMusicExtOf(name){
    const m = /\.([^.\/\\]+)$/.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
  }

  function attachLocalAudioFile(track, file, persist){
    if(track.url){
      try{ URL.revokeObjectURL(track.url); }catch(e){ /* 忽略 */ }
    }
    track.url = URL.createObjectURL(file);
    track.hasFile = true;
    track.fileName = file.name || track.fileName;
    track.size = file.size || track.size || 0;
    if(!track.name || track.name === '未命名'){
      track.name = String(file.name || '未命名').replace(/\.[^.]+$/, '') || '未命名';
    }
    if(persist !== false) mediaPersistTrack(track, file);
    return track;
  }

  function addLocalMusicFiles(fileList){
    const files = Array.from(fileList || []);
    if(!files.length) return;
    const rejected = [];
    let added = 0;
    let attached = 0;
    let duplicate = 0;

    files.forEach(file => {
      const ext = localMusicExtOf(file.name);
      if(!LM_ALLOWED_EXTS.includes(ext)){
        rejected.push(file.name || '未知文件');
        return;
      }
      const size = file.size || 0;
      const placeholder = localMusicState.tracks.find(t =>
        !t.hasFile && t.fileName === file.name && (t.size === size || !t.size || !size));
      if(placeholder){
        attachLocalAudioFile(placeholder, file);
        attached++;
        return;
      }
      const existing = localMusicState.tracks.find(t => t.fileName === file.name && (t.size === size || !t.size || !size));
      if(existing){
        if(existing.hasFile){
          duplicate++;
        }else{
          attachLocalAudioFile(existing, file);
          attached++;
        }
        return;
      }
      const track = {
        id: uid(),
        name: String(file.name || '未命名').replace(/\.[^.]+$/, '') || '未命名',
        fileName: file.name || '',
        size,
        url: null,
        hasFile: false
      };
      attachLocalAudioFile(track, file);
      localMusicState.tracks.push(track);
      added++;
    });

    if(localMusicState.tracks.length && (localMusicState.currentIndex < 0 || localMusicState.currentIndex >= localMusicState.tracks.length)){
      localMusicState.currentIndex = 0;
    }
    const current = localMusicCurrentTrack();
    if(current && current.hasFile && current.url){
      if(localAudio.dataset.trackId !== current.id || !localAudio.getAttribute('src')){
        localAudio.src = current.url;
        localAudio.dataset.trackId = current.id;
        localAudio.load();
        localMusicApplyVolume();
      }
    }
    saveLocalMusicState();
    renderLocalMusic();

    const parts = [];
    if(added || attached) parts.push(`已添加 ${added + attached} 首`);
    if(duplicate) parts.push(`跳过重复 ${duplicate} 首`);
    if(rejected.length){
      parts.push(`不支持 ${rejected.length} 个文件：${rejected.slice(0, 3).join('、')}${rejected.length > 3 ? ' 等' : ''}（仅支持 MP3 / WAV / OGG / M4A / FLAC）`);
    }
    if(parts.length){
      showLocalMusicStatus(parts.join('；'), rejected.length ? 'warn' : 'ok', rejected.length ? 0 : 3000);
    }
  }

  function clearLocalMusicList(){
    localMusicStopAudio();
    mediaDeleteMany(localMusicState.tracks.map(t => t.id)).catch(() => {});
    localMusicState.tracks.forEach(t => {
      if(t.url){
        try{ URL.revokeObjectURL(t.url); }catch(e){ /* 忽略 */ }
      }
    });
    localMusicState.tracks = [];
    localMusicState.currentIndex = -1;
    saveLocalMusicState();
    renderLocalMusic();
    showLocalMusicStatus('已清空播放列表。', 'ok', 2500);
  }

  function localMusicOnFocusStart(){
    const tracks = localMusicState.tracks;
    if(!tracks.length) return;
    let idx = localMusicState.currentIndex;
    if(idx < 0 || idx >= tracks.length || !tracks[idx].hasFile || !tracks[idx].url){
      idx = tracks.findIndex(t => t.hasFile && t.url);
      if(idx < 0) return;
      localMusicState.currentIndex = idx;
      saveLocalMusicState();
      renderLocalMusic();
    }
    if(localAudio.paused || localAudio.ended){
      const track = tracks[idx];
      if(localAudio.dataset.trackId !== track.id || !localAudio.getAttribute('src')){
        localAudio.src = track.url;
        localAudio.dataset.trackId = track.id;
        localAudio.load();
        localMusicApplyVolume();
      }
      playLocalMusic();
    }
  }

  function localMusicOnFocusPause(){
    if(!localAudio.paused) localAudio.pause();
  }

  localAudio.addEventListener('loadedmetadata', updateLocalMusicTime);
  localAudio.addEventListener('durationchange', updateLocalMusicTime);
  localAudio.addEventListener('timeupdate', updateLocalMusicTime);
  localAudio.addEventListener('play', renderLocalMusic);
  localAudio.addEventListener('pause', renderLocalMusic);
  localAudio.addEventListener('ended', () => {
    renderLocalMusic();
    handleLocalMusicEnded();
  });
  localAudio.addEventListener('error', () => {
    if(!localAudio.getAttribute('src')) return;
    const track = localMusicCurrentTrack();
    const name = track ? track.name : '当前歌曲';
    showLocalMusicStatus(`音频加载失败：「${name}」可能已损坏或浏览器不支持该格式。`, 'error');
    renderLocalMusic();
  });

  $('lmToggle').addEventListener('click', () => {
    setLocalMusicExpanded(true);
    beep(680, .05, 'sine', .04);
  });
  $('lmCollapseBtn').addEventListener('click', () => setLocalMusicExpanded(false));
  $('lmAddBtn').addEventListener('click', () => $('lmFileInput').click());
  $('lmFileInput').addEventListener('change', e => {
    addLocalMusicFiles(e.target.files);
    e.target.value = '';
  });
  $('lmClearBtn').addEventListener('click', () => {
    lmSetSelection(!lmSelectionMode);
    beep(lmSelectionMode ? 620 : 420, .05, 'square', .035);
  });
  $('lmSelAll').addEventListener('click', lmToggleSelectAll);
  $('lmSelDelete').addEventListener('click', lmDeleteSelected);
  $('lmSelCancel').addEventListener('click', () => lmSetSelection(false));
  $('lmPlaylistBtn').addEventListener('click', () => {
    lmRenamingId = null;
    showPlaylistStatus('');
    renderPlaylistModal();
    openOverlay('lmPlOverlay');
  });
  let lmRenameTimer = 0;
  $('lmPlList').addEventListener('pointerdown', e => {
    const pick = e.target.closest('.lm-pl-pick');
    if(!pick) return;
    const row = e.target.closest('.lm-pl-row');
    if(!row) return;
    if(lmRenameTimer) clearTimeout(lmRenameTimer);
    lmRenameTimer = setTimeout(() => {
      lmRenameTimer = 0;
      lmRenamingId = row.dataset.id;
      renderPlaylistModal();
      beep(640, .05, 'square', .04);
    }, 500);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => {
    $('lmPlList').addEventListener(ev, () => {
      if(lmRenameTimer){ clearTimeout(lmRenameTimer); lmRenameTimer = 0; }
    });
  });
  $('lmPlList').addEventListener('click', e => {
    const row = e.target.closest('.lm-pl-row');
    if(!row) return;
    if(lmRenamingId) return;                       // 正在改名，不切换歌单
    if(e.target.closest('.lm-pl-del')){ lmDeletePlaylist(row.dataset.id); return; }
    lmSetPlaylist(row.dataset.id);
  });
  $('lmPlList').addEventListener('keydown', e => {
    const input = e.target.closest('.lm-pl-input');
    if(!input) return;
    if(e.key === 'Enter'){
      e.preventDefault();
      input.blur();
    }else if(e.key === 'Escape'){
      e.preventDefault();
      lmRenamingId = null;
      renderPlaylistModal();
    }
  });
  $('lmPlList').addEventListener('focusout', e => {
    const input = e.target.closest('.lm-pl-input');
    if(!input || !input.isConnected) return;
    const row = input.closest('.lm-pl-row');
    const id = row ? row.dataset.id : null;
    const val = input.value;
    lmRenamingId = null;
    if(id) lmRenamePlaylist(id, val);
    renderPlaylistModal();
  });
  $('lmPlForm').addEventListener('submit', e => {
    e.preventDefault();
    const input = $('lmPlInput');
    if(lmCreatePlaylist(input.value)) input.value = '';
    input.blur();
  });
  $('lmPlayBtn').addEventListener('click', toggleLocalMusic);
  $('lmPrevBtn').addEventListener('click', () => playAdjacentLocalTrack(-1));
  $('lmNextBtn').addEventListener('click', () => playAdjacentLocalTrack(1));
  $('lmModeBtn').addEventListener('click', () => {
    const order = LM_MODES;
    const i = order.indexOf(localMusicState.mode);
    localMusicState.mode = order[(i + 1) % order.length];
    saveLocalMusicState();
    renderLocalMusic();
    showLocalMusicStatus(`播放模式：${localMusicModeMeta().title}`, '', 1800);
    beep(600, .05, 'square', .04);
  });
  $('lmList').addEventListener('click', e => {
    const btn = e.target.closest('.lm-item');
    if(!btn) return;
    const idx = Number(btn.dataset.index);
    if(!Number.isInteger(idx) || !localMusicState.tracks[idx]) return;
    const track = localMusicState.tracks[idx];
    if(lmSelectionMode){ lmToggleSelected(track.id); return; }
    if(track.hasFile && track.url){
      selectLocalTrack(idx, { autoplay: true });
    }else{
      localMusicState.currentIndex = idx;
      localMusicStopAudio();
      saveLocalMusicState();
      renderLocalMusic();
      showLocalMusicStatus(`「${track.name}」需要重选文件，点「＋」添加原文件。`, 'warn');
    }
  });
  $('lmVolume').addEventListener('input', e => {
    localMusicState.volume = clamp(Number(e.target.value) || 0, 0, 1);
    localMusicApplyVolume();
    saveLocalMusicState();
  });
  $('lmProgress').addEventListener('pointerdown', () => { localMusicSeeking = true; });
  $('lmProgress').addEventListener('input', e => {
    const dur = localAudio.duration;
    if(isFinite(dur) && dur > 0){
      localAudio.currentTime = (Number(e.target.value) / 1000) * dur;
      updateLocalMusicTime();
    }
  });
  const endLocalMusicSeek = () => {
    localMusicSeeking = false;
    updateLocalMusicTime();
  };
  $('lmProgress').addEventListener('change', endLocalMusicSeek);
  $('lmProgress').addEventListener('pointerup', endLocalMusicSeek);
  $('lmProgress').addEventListener('pointercancel', endLocalMusicSeek);
  renderLocalMusic();

  /* ---------- 12.5 本地音乐持久化（IndexedDB）---------- */
  const MEDIA_DB = 'starlog-media';
  const MEDIA_STORE = 'files';
  const MEDIA_BACKUP_KEY = 'starlog.backup.pre-import';
  let mediaDbPromise = null;

  function mediaDbOpen(){
    if(mediaDbPromise) return mediaDbPromise;
    mediaDbPromise = new Promise((resolve, reject) => {
      if(!('indexedDB' in window)){ reject(new Error('indexeddb-unavailable')); return; }
      let req;
      try{ req = indexedDB.open(MEDIA_DB, 1); }
      catch(e){ reject(e); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if(!db.objectStoreNames.contains(MEDIA_STORE)) db.createObjectStore(MEDIA_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('indexeddb-open-failed'));
    });
    return mediaDbPromise;
  }

  function mediaTx(mode, fn){
    return mediaDbOpen().then(db => new Promise((resolve, reject) => {
      let tx;
      try{ tx = db.transaction(MEDIA_STORE, mode); }
      catch(e){ reject(e); return; }
      const store = tx.objectStore(MEDIA_STORE);
      let out;
      try{ out = fn(store); }
      catch(e){ reject(e); return; }
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => reject(tx.error || new Error('indexeddb-tx-failed'));
      tx.onabort = () => reject(tx.error || new Error('indexeddb-tx-aborted'));
    }));
  }

  function mediaPut(id, blob, meta){
    return mediaTx('readwrite', store => store.put({
      id,
      blob,
      name: meta && meta.name || '',
      type: meta && meta.type || blob.type || '',
      size: blob.size || 0,
      addedAtIso: new Date().toISOString()
    }, id));
  }

  function mediaGet(id){
    return mediaDbOpen().then(db => new Promise((resolve, reject) => {
      const req = db.transaction(MEDIA_STORE, 'readonly').objectStore(MEDIA_STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    }));
  }

  function mediaDeleteMany(ids){
    const list = (ids || []).filter(Boolean);
    if(!list.length) return Promise.resolve();
    return mediaTx('readwrite', store => { list.forEach(id => store.delete(id)); });
  }

  function mediaAll(){
    return mediaDbOpen().then(db => new Promise((resolve, reject) => {
      const req = db.transaction(MEDIA_STORE, 'readonly').objectStore(MEDIA_STORE).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error);
    }));
  }

  function mediaClearAll(){
    return mediaTx('readwrite', store => store.clear());
  }

  async function mediaEstimateOk(extraBytes){
    try{
      if(!navigator.storage || !navigator.storage.estimate) return true;
      const est = await navigator.storage.estimate();
      const quota = Number(est.quota) || 0;
      const usage = Number(est.usage) || 0;
      if(!quota) return true;
      return (usage + extraBytes) < quota * 0.95;
    }catch(e){ return true; }
  }

  function mediaPersistTrack(track, file){
    if(!track || !file) return Promise.resolve(false);
    return mediaPut(track.id, file, { name: file.name || track.fileName, type: file.type })
      .then(() => { track.persisted = true; return true; })
      .catch(err => {
        track.persisted = false;
        if(!mediaWarnedOnce){
          mediaWarnedOnce = true;
          showLocalMusicStatus(`「${track.name}」没能存到本机（空间不足或被浏览器限制），这次能播，刷新后需要重新添加。`, 'warn', 4200);
        }
        console.warn('media persist failed', err);
        return false;
      });
  }
  let mediaWarnedOnce = false;

  async function hydrateLocalMusicFiles(silent){
    let restored = 0;
    try{
      for(const pl of localMusicState.playlists){
        for(const t of pl.tracks){
          if(t.url && t.hasFile) continue;
          const rec = await mediaGet(t.id).catch(() => null);
          if(!rec || !rec.blob) continue;
          const blob = rec.blob instanceof Blob ? rec.blob : new Blob([rec.blob], { type: rec.type || '' });
          const file = new File([blob], rec.name || t.fileName || 'audio', { type: blob.type || rec.type || '' });
          attachLocalAudioFile(t, file, false);
          t.persisted = true;
          restored++;
        }
      }
      if(restored){
        saveLocalMusicState();
        renderLocalMusic();
        const cur = localMusicCurrentTrack();
        if(cur && cur.hasFile && cur.url && !localAudio.getAttribute('src')){
          localAudio.src = cur.url;
          localAudio.dataset.trackId = cur.id;
          localAudio.load();
          localMusicApplyVolume();
        }
        if(!silent) showLocalMusicStatus(`已从本机恢复 ${restored} 首音频，可直接播放。`, 'ok', 2600);
      }
    }catch(err){
      console.warn('hydrate failed', err);
    }
    return restored;
  }

  /* ---------- 12.6 整站备份（.starlog = zip：state.json + media/*）---------- */
  const PKG_FORMAT = 'starlog-package';
  const PKG_VERSION = 1;
  let crcTable = null;
  function crc32(u8){
    if(!crcTable){
      crcTable = new Uint32Array(256);
      for(let n = 0; n < 256; n++){
        let c = n;
        for(let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        crcTable[n] = c >>> 0;
      }
    }
    let c = 0xFFFFFFFF;
    for(let i = 0; i < u8.length; i++) c = crcTable[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function zipStore(entries){
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    const now = new Date();
    const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2)) & 0xFFFF;
    const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
    entries.forEach(entry => {
      const nameBytes = enc.encode(entry.name);
      const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
      const crc = crc32(data);
      const head = new Uint8Array(30 + nameBytes.length);
      const hv = new DataView(head.buffer);
      hv.setUint32(0, 0x04034b50, true);
      hv.setUint16(4, 20, true);
      hv.setUint16(6, 0x0800, true);      // UTF-8 文件名
      hv.setUint16(8, 0, true);           // store
      hv.setUint16(10, dosTime, true);
      hv.setUint16(12, dosDate, true);
      hv.setUint32(14, crc, true);
      hv.setUint32(18, data.length, true);
      hv.setUint32(22, data.length, true);
      hv.setUint16(26, nameBytes.length, true);
      hv.setUint16(28, 0, true);
      head.set(nameBytes, 30);
      parts.push(head, data);

      const cd = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      cd.set(nameBytes, 46);
      central.push(cd);
      offset += head.length + data.length;
    });
    const cdSize = central.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end], { type: 'application/zip' });
  }

  async function inflateRaw(u8){
    if(typeof DecompressionStream === 'undefined') throw new Error('deflate-unsupported');
    const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function unzip(blob){
    const buf = new Uint8Array(await blob.arrayBuffer());
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let eocd = -1;
    for(let i = buf.length - 22; i >= 0 && i > buf.length - 22 - 65536; i--){
      if(dv.getUint32(i, true) === 0x06054b50){ eocd = i; break; }
    }
    if(eocd < 0) throw new Error('zip-eocd-missing');
    const count = dv.getUint16(eocd + 10, true);
    let ptr = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    const files = {};
    for(let i = 0; i < count; i++){
      if(dv.getUint32(ptr, true) !== 0x02014b50) throw new Error('zip-cd-broken');
      const method = dv.getUint16(ptr + 10, true);
      const compSize = dv.getUint32(ptr + 20, true);
      const nameLen = dv.getUint16(ptr + 28, true);
      const extraLen = dv.getUint16(ptr + 30, true);
      const cmtLen = dv.getUint16(ptr + 32, true);
      const localOff = dv.getUint32(ptr + 42, true);
      const name = dec.decode(buf.subarray(ptr + 46, ptr + 46 + nameLen));
      const lNameLen = dv.getUint16(localOff + 26, true);
      const lExtraLen = dv.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const raw = buf.subarray(dataStart, dataStart + compSize);
      files[name] = method === 0 ? raw.slice() : await inflateRaw(raw);
      ptr += 46 + nameLen + extraLen + cmtLen;
    }
    return files;
  }

  function pkgFilename(){
    const d = new Date();
    const pad2 = n => String(n).padStart(2, '0');
    return `starlog-backup-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}.starlog`;
  }

  function askConfirm(title, message, okText, opts){
    return new Promise(resolve => {
      const overlay = $('confirmOverlay');
      const okBtn = $('confirmOk');
      const cancelBtn = $('confirmCancel');
      const closeBtn = $('confirmClose');
      $('confirmTitle').textContent = title || '确认';
      $('confirmMsg').textContent = message || '';
      okBtn.textContent = okText || '确认';
      okBtn.classList.toggle('danger', !!(opts && opts.danger));
      let done = false;
      function finish(val){
        if(done) return;
        done = true;
        overlay.classList.remove('open');
        okBtn.classList.remove('danger');
        okBtn.removeEventListener('click', onOk);
        cancelBtn.removeEventListener('click', onCancel);
        closeBtn.removeEventListener('click', onCancel);
        overlay.removeEventListener('click', onBackdrop);
        document.removeEventListener('keydown', onKey);
        resolve(val);
      }
      function onOk(){ finish(true); }
      function onCancel(){ finish(false); }
      function onBackdrop(e){ if(e.target === overlay) finish(false); }
      function onKey(e){
        if(e.key === 'Escape'){ e.preventDefault(); finish(false); }
        else if(e.key === 'Enter'){ e.preventDefault(); finish(true); }
      }
      okBtn.addEventListener('click', onOk);
      cancelBtn.addEventListener('click', onCancel);
      closeBtn.addEventListener('click', onCancel);
      overlay.addEventListener('click', onBackdrop);
      document.addEventListener('keydown', onKey);
      overlay.classList.add('open');
      setTimeout(() => { try{ cancelBtn.focus(); }catch(e){ /* 忽略 */ } }, 30);
    });
  }

  function fmtBytes(bytes){
    const b = Math.max(0, Number(bytes) || 0);
    if(b < 1024) return `${b} B`;
    if(b < 1048576) return `${(b / 1024).toFixed(0)} KB`;
    return `${(b / 1048576).toFixed(1)} MB`;
  }

  async function updateDataUsage(){
    const el = $('dataUsage');
    if(!el) return;
    try{
      const files = await mediaAll();
      const bytes = files.reduce((n, f) => n + (f && f.blob && f.blob.size || 0), 0);
      el.textContent = `本机已用 ${fmtBytes(bytes)} / 共 ${files.length} 首`;
    }catch(e){
      el.textContent = '本机已用 — / 共 — 首';
    }
  }

  function setDataHint(text){
    const el = $('dataHint');
    if(el) el.textContent = text || '备份含任务、专注记录与本地音乐文件；导入会覆盖本机数据。';
  }

  function downloadBlob(blob, filename){
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try{ URL.revokeObjectURL(url); }catch(e){ /* 忽略 */ } }, 1500);
  }

  async function resetAllData(){
    const ok = await askConfirm(
      '重置全部数据',
      '将清空本机全部任务、专注记录、星尘账本与本地音乐，无法撤销。\n想留档的话，先点「导出备份」。',
      '确认重置',
      { danger: true }
    );
    if(!ok){ setDataHint('已取消重置。'); return; }
    try{
      [KEY, OLD_KEY, LM_STORAGE_KEY, MEDIA_BACKUP_KEY, LIVE_KEY].forEach(k => localStorage.removeItem(k));
    }catch(e){ /* 忽略存储异常 */ }
    try{ await mediaClearAll(); }catch(e){ /* 忽略库异常 */ }
    location.reload();
  }

  async function exportPackage(){
    const btn = $('exportPkgBtn');
    if(btn) btn.disabled = true;
    try{
      setDataHint('正在整理数据…');
      const enc = new TextEncoder();
      const appRaw = localStorage.getItem(KEY) || 'null';
      const musicRaw = localStorage.getItem(LM_STORAGE_KEY) || 'null';
      const files = await mediaAll().catch(() => []);
      const mediaIndex = {};
      files.forEach(rec => {
        if(rec && rec.id && rec.blob) mediaIndex[rec.id] = { name: rec.name || '', type: rec.type || '', size: rec.size || rec.blob.size || 0 };
      });
      const manifest = {
        format: PKG_FORMAT,
        version: PKG_VERSION,
        appVersion: APP_VERSION,
        exportedAtIso: new Date().toISOString(),
        appState: appRaw,
        musicState: musicRaw,
        media: mediaIndex
      };
      const entries = [{ name: 'state.json', data: enc.encode(JSON.stringify(manifest, null, 2)) }];
      let total = 0;
      for(const rec of files){
        if(!rec || !rec.id || !rec.blob) continue;
        const bytes = new Uint8Array(await rec.blob.arrayBuffer());
        total += bytes.length;
        const ext = localMusicExtOf(rec.name || '') || 'bin';
        entries.push({ name: `media/${rec.id}.${ext}`, data: bytes });
        setDataHint(`正在打包 ${entries.length - 1} / ${files.length} 首…`);
      }
      setDataHint('正在生成备份文件…');
      const zip = zipStore(entries);
      downloadBlob(zip, pkgFilename());
      const mb = (zip.size / 1048576).toFixed(1);
      setDataHint(`已导出 ${files.length} 首音频，共 ${mb} MB。`);
      updateDataUsage();
      toast('备份已导出');
    }catch(err){
      console.warn('export failed', err);
      setDataHint('导出失败：' + (err && err.message ? err.message : '未知错误'));
      toast('导出失败');
    }finally{
      if(btn) btn.disabled = false;
    }
  }

  async function importPackage(file){
    if(!file) return;
    let manifest = null;
    let mediaFiles = {};
    try{
      setDataHint('正在读取备份…');
      const files = await unzip(file);
      const stateBytes = files['state.json'];
      if(!stateBytes) throw new Error('缺少 state.json');
      manifest = JSON.parse(new TextDecoder().decode(stateBytes));
      if(!manifest || manifest.format !== PKG_FORMAT) throw new Error('不是星图志备份文件');
      Object.keys(files).forEach(name => { if(name.startsWith('media/')) mediaFiles[name] = files[name]; });
    }catch(err){
      console.warn('import read failed', err);
      setDataHint('读取失败：' + (err && err.message ? err.message : '文件损坏'));
      toast('备份读取失败');
      return;
    }
    const ok = await askConfirm(
      '导入备份',
      `将覆盖本机当前数据，并写入 ${Object.keys(mediaFiles).length} 首本地音乐。\n导入前的记录会先在本机留一份（starlog.backup.pre-import）。`,
      '确认导入'
    );
    if(!ok){ setDataHint('已取消导入。'); return; }
    try{
      // 1. 备份当前
      try{
        localStorage.setItem(MEDIA_BACKUP_KEY, JSON.stringify({
          atIso: new Date().toISOString(),
          appState: localStorage.getItem(KEY),
          musicState: localStorage.getItem(LM_STORAGE_KEY)
        }));
      }catch(e){ /* 空间不足就跳过 */ }

      // 2. 写入音频
      await mediaClearAll();
      const ids = Object.keys(mediaFiles);
      for(const name of ids){
        const trackId = name.slice('media/'.length).replace(/\.[^.]+$/, '');
        const meta = (manifest.media && manifest.media[trackId]) || {};
        const blob = new Blob([mediaFiles[name]], { type: meta.type || '' });
        await mediaPut(trackId, blob, { name: meta.name || '', type: meta.type || '' });
        setDataHint(`正在写入 ${ids.indexOf(name) + 1} / ${ids.length} 首…`);
      }

      // 3. 写入数据
      if(manifest.appState) localStorage.setItem(KEY, manifest.appState);
      if(manifest.musicState) localStorage.setItem(LM_STORAGE_KEY, manifest.musicState);

      setDataHint('导入完成，正在重新载入…');
      toast('导入完成');
      setTimeout(() => location.reload(), 700);
    }catch(err){
      console.warn('import write failed', err);
      setDataHint('写入失败：' + (err && err.message ? err.message : '未知错误'));
      toast('导入失败');
    }
  }

  /* 首次载入：把 IndexedDB 里的音频挂回来（必须放在上面常量声明之后，避免 TDZ） */
  hydrateLocalMusicFiles(true);

  /* ---------- 13. JSON 导出 ---------- */
  const AI_SCHEMA = 'starlog.ai.v3';
  const AI_HISTORY_DAYS_IN_SUMMARY = 14;
  function fmtDateTime(d = new Date()){
    return `${dateStr(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function historyEntries(){
    const out = [];
    for(const date of Object.keys(state.history || {}).sort()){
      const rec = state.history[date];
      if(!rec || typeof rec !== 'object') continue;
      const checks = Math.max(0, Number(rec.checks) || 0);
      const focusSeconds = Math.max(0, Math.round(Number(rec.focus) || 0));
      const focusMinutes = Math.round(focusSeconds / 60);
      if(checks <= 0 && focusSeconds <= 0) continue;
      out.push({ date, checks, focusSeconds, focusMinutes });
    }
    return out;
  }

  function focusSessionEntries(){
    return (Array.isArray(state.focusSessions) ? state.focusSessions : [])
      .filter(s => s && typeof s === 'object' && Number(s.focusSeconds) > 0)
      .map(s => ({
        id: s.id || null,
        date: s.date || null,
        project: s.project || '未关联任务',
        taskId: s.taskId || null,
        taskKind: s.taskKind || 'free',
        planetId: s.planetId || null,
        planetName: s.planetName || null,
        mode: s.mode || 'complete',
        startedAt: s.startedAt || null,
        endedAt: s.endedAt || null,
        startedAtIso: s.startedAtIso || null,
        endedAtIso: s.endedAtIso || null,
        focusSeconds: Math.max(0, Math.round(Number(s.focusSeconds) || 0)),
        focusMinutes: Math.round(Math.max(0, Number(s.focusSeconds) || 0) / 60 * 10) / 10,
        plannedSeconds: Math.max(0, Math.round(Number(s.plannedSeconds) || 0)),
        completionPercent: Math.max(0, Math.min(100, Math.round(Number(s.completionPercent) || 0))),
        pausedSeconds: Math.max(0, Math.round(Number(s.pausedSeconds) || 0)),
        rewardDust: Math.max(0, Math.round(Number(s.rewardDust) || 0)),
        dustBreakdown: s.dustBreakdown && typeof s.dustBreakdown === 'object'
          ? {
              baseDust: Math.max(0, Math.round(Number(s.dustBreakdown.baseDust != null ? s.dustBreakdown.baseDust : s.dustBreakdown.base) || 0)),
              rarityBonus: Math.max(0, Math.round(Number(s.dustBreakdown.rarityBonus) || 0)),
              taskBonus: Math.max(0, Math.round(Number(s.dustBreakdown.taskBonus) || 0)),
              totalDust: Math.max(0, Math.round(Number(s.dustBreakdown.totalDust != null ? s.dustBreakdown.totalDust : s.rewardDust) || 0)),
              source: s.dustBreakdown.source || 'recorded'
            }
          : null,
        dustBreakdownSource: s.dustBreakdown ? (s.dustBreakdown.source || 'recorded') : null,
        taskBonusRevoked: !!s.taskBonusRevoked,
        effectiveDust: Math.max(0, Math.round(Number(s.rewardDust) || 0) - (s.taskBonusRevoked ? 10 : 0)),
        evolutionPercent: Math.max(0, Math.min(100, Math.round(Number(s.evolutionPercent) || 0))),
        endReason: s.endReason || 'legacy-unknown',
        endReasonSource: s.endReasonSource || (/^legacy/.test(s.endReason || '') ? 'legacy' : 'recorded'),
        endReasonRecoverable: s.endReasonRecoverable != null ? !!s.endReasonRecoverable : /^legacy/.test(s.endReason || '') ? false : true,
        endReasonNote: s.endReasonNote || (/^legacy/.test(s.endReason || '') ? '旧版本没有记录真实结束原因，不能据此判断是手动退出还是系统异常' : null),
        // 没有星尘构成 = 旧版本写入（v3 起每条会话都会带 dustBreakdown）
        legacy: !!s.legacy || !s.dustBreakdown,
        recovered: !!s.recovered,
        credited: s.credited != null
          ? !!s.credited
          : (s.mode === 'complete' || s.mode === 'partial'),
        valid: s.valid != null
          ? !!s.valid
          : (Math.max(0, Number(s.focusSeconds) || 0) >= MIN_REWARD_SECONDS && (s.mode === 'complete' || s.mode === 'partial')),
        taskDoneByThis: !!(s.taskLink ? (s.taskLink.completedByThis && !s.taskLink.undoneAfter) : s.taskDoneByThis),
        taskLink: (function(){
          const tl = (s.taskLink && typeof s.taskLink === 'object') ? s.taskLink : null;
          const legacyLink = !tl;
          return {
            taskId: (tl ? tl.taskId : s.taskId) || null,
            text: tl ? (tl.text || null) : (s.project || null),
            linked: tl ? !!tl.linked : !!s.taskId,
            alreadyDoneAtStart: tl && tl.alreadyDoneAtStart != null ? !!tl.alreadyDoneAtStart : null,
            // 规则层：任务是否允许自动完成
            autoCompleteEnabled: true,
            // 执行层：这次会话是否真的完成了任务
            autoCompleted: tl ? !!tl.autoCompleted : false,
            // 现状层：之后是否被撤销
            undoneAfter: tl ? !!tl.undoneAfter : false,
            completedByThis: tl ? !!tl.completedByThis : false,
            completionEligible: tl ? !!tl.completionEligible : false,
            completionSkippedReason: tl ? (tl.completionSkippedReason || null) : 'legacy-session-not-migrated',
            legacyBackfill: tl ? !!tl.legacyBackfill : legacyLink,
            inferredLegacyAutoCompleted: tl && tl.inferredLegacyAutoCompleted != null ? !!tl.inferredLegacyAutoCompleted : null,
            inferredLegacyTaskBonus: tl && tl.inferredLegacyTaskBonus ? Math.round(tl.inferredLegacyTaskBonus) : 0,
            progressSeconds: Math.max(0, Math.round(Number(tl ? tl.progressSeconds : s.focusSeconds) || 0))
          };
        })(),
        quickExit: Math.max(0, Number(s.focusSeconds) || 0) < 60
      }))
      .sort((a, b) => String(a.startedAtIso || a.startedAt || '').localeCompare(String(b.startedAtIso || b.startedAt || '')));
  }

  function aggregateProjects(sessions){
    const map = new Map();
    for(const s of sessions){
      const key = s.project || '未关联任务';
      let p = map.get(key);
      if(!p){
        p = {
          project: key,
          taskKind: s.taskKind,
          totalSeconds: 0,
          totalMinutes: 0,
          sessionCount: 0,
          firstStartedAt: s.startedAt,
          lastStartedAt: s.startedAt,
          byMode: {}
        };
        map.set(key, p);
      }
      p.totalSeconds += s.focusSeconds;
      p.sessionCount += 1;
      p.byMode[s.mode] = (p.byMode[s.mode] || 0) + 1;
      const t = s.startedAt || '';
      if(p.firstStartedAt && t && t < p.firstStartedAt) p.firstStartedAt = t;
      if(t && (!p.lastStartedAt || t > p.lastStartedAt)) p.lastStartedAt = t;
    }
    return Array.from(map.values())
      .map(p => Object.assign(p, { totalMinutes: Math.round(p.totalSeconds / 60 * 10) / 10 }))
      .sort((a, b) => b.totalSeconds - a.totalSeconds);
  }

  /** 星尘账本：期初 + 逐笔流水 + 回填，四者可互相核对 */
  function buildLedgerView(sessions){
    const recorded = (Array.isArray(state.ledger) ? state.ledger : []).map(e => {
      const type = e.type || 'unknown';
      return {
        seq: Number(e.seq) || null,
        at: e.at || null,
        atIso: e.atIso || null,
        type,
        category: e.auditOnly ? 'audit'
          : (e.category || (/^task\./.test(type) ? 'task' : (/^focus\./.test(type) ? 'focus' : 'other'))),
        delta: Math.round(Number(e.delta) || 0),
        balanceAfter: isFinite(Number(e.balanceAfter)) ? Math.round(Number(e.balanceAfter)) : null,
        source: 'recorded',
        auditOnly: !!e.auditOnly,
        sessionId: e.sessionId || null,
        taskId: e.taskId || null,
        project: e.project || e.task || null,
        planetName: e.planetName || null,
        rarity: e.rarity || null,
        note: e.note || null
      };
    });
    const backfill = (Array.isArray(state.ledgerBackfill) ? state.ledgerBackfill : []).map(e => ({
      seq: null,
      at: e.at || null,
      atIso: e.atIso || null,
      type: e.type || 'focus.backfill',
      category: 'focus',
      delta: Math.round(Number(e.delta) || 0),
      balanceAfter: null,
      source: 'reconstructed',
      auditOnly: false,
      sessionId: e.sessionId || null,
      taskId: e.taskId || null,
      project: e.project || null,
      planetId: e.planetId || null,
      planetName: e.planetName || null,
      rarity: e.rarity || null,
      rarityLabel: e.rarityLabel || null,
      baseDust: isFinite(Number(e.baseDust)) ? Math.round(Number(e.baseDust)) : null,
      rarityBonus: isFinite(Number(e.rarityBonus)) ? Math.round(Number(e.rarityBonus)) : null,
      taskBonus: isFinite(Number(e.taskBonus)) ? Math.round(Number(e.taskBonus)) : null,
      totalDust: isFinite(Number(e.totalDust)) ? Math.round(Number(e.totalDust)) : Math.round(Number(e.delta) || 0),
      dustBreakdownSource: e.dustBreakdownSource || 'reconstructed',
      taskAutoCompletedInferred: e.taskAutoCompletedInferred == null ? null : !!e.taskAutoCompletedInferred,
      migrationId: e.migrationId || null,
      migratedAtIso: e.migratedAtIso || null,
      note: e.note || null
    }));

    const closing = Math.round(state.stardust);
    const totalDelta = recorded.concat(backfill).reduce((n, e) => n + e.delta, 0);
    const opening = closing - totalDelta;

    const epoch = (state.ledgerMeta && state.ledgerMeta.epoch) || null;
    const byType = recorded.concat(backfill).reduce((acc, e) => {
      acc[e.type] = acc[e.type] || { count: 0, delta: 0 };
      acc[e.type].count += 1;
      acc[e.type].delta += e.delta;
      return acc;
    }, {});

    // 会话侧合计：撤销过任务奖励的会话按有效值计
    const sessionDust = sessions.reduce((n, x) => n + (Number(x.effectiveDust) || 0), 0);
    const sessionDustRaw = sessions.reduce((n, x) => n + x.rewardDust, 0);
    const sessionDustRevoked = sessionDustRaw - sessionDust;
    // 流水侧：带 sessionId 的记账 + 全部回填 = 来自观测的星尘
    const focusLogged = recorded.concat(backfill)
      .filter(e => e.sessionId && !e.auditOnly)
      .reduce((n, e) => n + e.delta, 0);
    const taskOnlyDust = recorded
      .filter(e => !e.sessionId && e.category === 'task' && !e.auditOnly)
      .reduce((n, e) => n + e.delta, 0);
    const otherDust = recorded
      .filter(e => !e.sessionId && e.category !== 'task' && !e.auditOnly)
      .reduce((n, e) => n + e.delta, 0);

    // 逐笔余额链：只看记账条目（回填的历史条目没有 balanceAfter）
    let chainOk = true, prev = null;
    recorded.forEach(e => {
      if(e.auditOnly || e.balanceAfter == null) return;
      if(prev != null && prev + e.delta !== e.balanceAfter) chainOk = false;
      prev = e.balanceAfter;
    });

    const epochOk = !epoch || epoch.balanceBefore == null ? null : (opening === epoch.balanceBefore);
    // 任务类：只有「带 sessionId 的自动完成流水」属于会话侧，重算一遍核对
    const autoCompletedCount = sessions.filter(x => x.taskLink && x.taskLink.autoCompleted).length;
    const revokedCount = sessions.filter(x => x.taskBonusRevoked).length;
    const taskAutoNet = recorded
      .filter(e => e.category === 'task' && e.sessionId && !e.auditOnly)
      .reduce((n, e) => n + e.delta, 0);
    const taskAutoExpected = autoCompletedCount * 10 - revokedCount * 10;

    // 回填必须与原始会话一一对应
    const backfillIds = new Set(backfill.map(e => e.sessionId).filter(Boolean));
    const legacyValid = sessions.filter(x => x.legacy && x.rewardDust > 0);
    const backfillMapped = legacyValid.every(x => backfillIds.has(x.id))
      && backfillIds.size >= legacyValid.length;

    const checks = [
      { id: 'balance', desc: '期初 + 流水合计 = 期末余额', expected: closing, actual: opening + totalDelta, ok: opening + totalDelta === closing },
      { id: 'session', desc: 'Σ 会话有效星尘 = Σ 观测相关流水（含回填）', expected: sessionDust, actual: focusLogged, ok: sessionDust === focusLogged },
      { id: 'taskAuto', desc: '自动完成流水净额 = 自动完成次数 ×10 − 撤销次数 ×10', expected: taskAutoExpected, actual: taskAutoNet, ok: taskAutoNet === taskAutoExpected },
      { id: 'backfill', desc: '每条回填都能对应到原始会话', ok: backfillMapped },
      { id: 'chain', desc: '逐笔 balanceAfter 首尾相接', ok: chainOk },
      { id: 'epoch', desc: '期初余额 = 首笔流水之前的余额', ok: epochOk }
    ].filter(c => c.ok !== null);

    return {
      currency: '星尘',
      epoch: epoch ? {
        atIso: epoch.atIso || null,
        balanceBefore: epoch.balanceBefore == null ? null : Math.round(epoch.balanceBefore),
        reason: epoch.reason || null
      } : null,
      opening: {
        balance: opening,
        note: '期初 = 期末 − 流水合计；这是记账功能上线前的存量，不是“错误余额”'
      },
      closingBalance: closing,
      totalDelta,
      breakdown: {
        focusLogged, taskOnlyDust, otherDust,
        sessionDust, sessionDustRaw, sessionDustRevoked,
        autoCompletedCount, revokedCount, taskAutoNet
      },
      count: recorded.length + backfill.length,
      recordedCount: recorded.length,
      backfillCount: backfill.length,
      byType,
      reconcile: {
        ok: checks.every(c => c.ok),
        sessionVsLedger: sessionDust - focusLogged,
        checks
      },
      entries: recorded.concat(backfill)
        .sort((a, b) => String(a.atIso || '').localeCompare(String(b.atIso || '')))
    };
  }

  /** 生成给 AI 阅读的结构化快照（纯 JSON 数据，不包含函数/循环引用） */
  function buildAISnapshot(){
    const info = levelOf(state.stardust);
    const history = historyEntries();
    const focusSeconds = history.reduce((n, d) => n + d.focusSeconds, 0);
    const activeDays = history.length;
    const knownDays = new Set(history.map(d => d.date));
    const sessions = focusSessionEntries();
    const projects = aggregateProjects(sessions);
    const sessionSeconds = sessions.reduce((n, s) => n + s.focusSeconds, 0);

    const owned = unlockedPlanetIds().map(id => {
      const def = getPlanet(id);
      const rar = RARITY[def.rarity] || { label: def.rarity };
      return {
        id,
        name: def.name,
        rarity: def.rarity,
        rarityLabel: rar.label,
        collected: state.codex[id],
        progressPercent: Math.round((Number(state.planetProgress && state.planetProgress[id]) || 0) * 100)
      };
    });

    const progressOnly = Object.keys(state.planetProgress || {})
      .filter(id => !owned.some(p => p.id === id) && getPlanet(id))
      .map(id => {
        const def = getPlanet(id);
        return {
          id,
          name: def.name,
          progressPercent: Math.round((Number(state.planetProgress[id]) || 0) * 100)
        };
      });

    const chartIds = STARCHART_CATALOG
      .filter(c => state.chartCollected && state.chartCollected[c.id])
      .map(c => c.id);

    const timerSettingsView = {
      autoBreak: timerSettings.autoBreak,
      autoContinue: timerSettings.autoContinue,
      hardcore: timerSettings.hardcore,
      rounds: timerSettings.rounds,
      customMinutes: timerSettings.customMinutes,
      favorites: (timerSettings.favorites || []).slice(),
      breakOverrides: Object.assign({}, timerSettings.breakOverrides || {})
    };
    const sessionsByMode = sessions.reduce((acc, s) => {
      acc[s.mode] = (acc[s.mode] || 0) + 1;
      return acc;
    }, {});

    /* ---- v2 新增：有效观测 / 尝试、按任务聚合、星尘流水 ---- */
    const attempts = sessions.slice();
    const validSessions = sessions.filter(x => x.valid);
    const validSeconds = validSessions.reduce((n, x) => n + x.focusSeconds, 0);
    const attemptSeconds = sessions.reduce((n, x) => n + x.focusSeconds, 0);
    const endReasons = sessions.reduce((acc, x) => {
      const k = x.endReason || 'unknown';
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {});
    const validRate = sessions.length ? Math.round(validSessions.length / sessions.length * 1000) / 10 : 0;

    const byTaskMap = new Map();
    for(const x of sessions){
      const key = x.project || '未关联任务';
      let t = byTaskMap.get(key);
      if(!t){
        t = { project: key, taskId: x.taskId, taskKind: x.taskKind, attempts: 0, validCount: 0, attemptSeconds: 0, validSeconds: 0, dust: 0, lastAtIso: x.startedAtIso };
        byTaskMap.set(key, t);
      }
      t.attempts += 1;
      t.attemptSeconds += x.focusSeconds;
      t.dust += x.effectiveDust;
      if(x.valid){ t.validCount += 1; t.validSeconds += x.focusSeconds; }
      if(x.startedAtIso && (!t.lastAtIso || x.startedAtIso > t.lastAtIso)) t.lastAtIso = x.startedAtIso;
      if(t.taskId == null && x.taskId) t.taskId = x.taskId;
    }
    const byTask = Array.from(byTaskMap.values()).map(t => ({
      project: t.project,
      taskId: t.taskId,
      taskKind: t.taskKind,
      attempts: t.attempts,
      validCount: t.validCount,
      attemptMinutes: Math.round(t.attemptSeconds / 60 * 10) / 10,
      validMinutes: Math.round(t.validSeconds / 60 * 10) / 10,
      dust: t.dust,
      validRate: t.attempts ? Math.round(t.validCount / t.attempts * 1000) / 10 : 0,
      lastSessionAt: t.lastAtIso || null
    })).sort((a, b) => b.validMinutes - a.validMinutes || b.attemptMinutes - a.attemptMinutes);

    // 按任务聚合时，撤销过任务奖励的会话按有效值计
    const byTaskIdMap = new Map();
    for(const x of sessions){
      if(!x.taskId) continue;
      const prev = byTaskIdMap.get(x.taskId) || { attempts: 0, validCount: 0, validSeconds: 0, dust: 0, progressSeconds: 0, lastSessionAt: null };
      prev.attempts += 1;
      prev.dust += x.effectiveDust;
      prev.progressSeconds += x.focusSeconds;
      if(x.valid){ prev.validCount += 1; prev.validSeconds += x.focusSeconds; }
      if(x.startedAtIso && (!prev.lastSessionAt || x.startedAtIso > prev.lastSessionAt)) prev.lastSessionAt = x.startedAtIso;
      byTaskIdMap.set(x.taskId, prev);
    }
    const legacyByTaskId = new Map();
    for(const x of sessions){
      if(!x.legacy || !x.taskId) continue;
      const rec = legacyByTaskId.get(x.taskId) || { validCount: 0, inferredAutoCompleted: 0, lastEndedAtIso: null, lastMode: null };
      if(x.rewardDust > 0){
        rec.validCount += 1;
        if(x.taskLink && x.taskLink.inferredLegacyAutoCompleted) rec.inferredAutoCompleted += 1;
        // 只让「有效且给过星尘」的历史会话刷新“最近一次”
        const at = x.endedAtIso || x.startedAtIso;
        if(at && (!rec.lastEndedAtIso || at > rec.lastEndedAtIso)){ rec.lastEndedAtIso = at; rec.lastMode = x.mode; }
      }
      legacyByTaskId.set(x.taskId, rec);
    }

    const taskDetail = []
      .concat(orderedTasks(state.dailyTasks).map(t => ({ t, kind: 'daily' })))
      .concat(orderedTasks(state.tasks).map(t => ({ t, kind: 'free' })))
      .map(({ t, kind }) => {
        const byId = byTaskIdMap.get(t.id) || null;
        const byText = byTaskMap.get(String(t.text || '').trim()) || null;
        const stat = byId || byText;
        return {
          id: t.id,
          text: t.text,
          kind,
          done: !!t.done,
          completionSource: t.completedAtIso ? (t.completionSource || 'unknown') : null,
          completedAtIso: t.completedAtIso || null,
          autoCompletedBySessionId: t.focusSessionId || null,
          // 历史专注的归属说明：旧会话只回填星尘，不改今天的完成状态
          migrationStatus: (function(){
            const lg = legacyByTaskId.get(t.id);
            if(!lg || !lg.validCount) return 'not-applicable';
            if(lg.inferredAutoCompleted){
              return t.done ? 'legacy-completed-and-done' : 'legacy-completed-then-reset';
            }
            return 'legacy-focus-only';
          })(),
          legacyFocus: legacyByTaskId.get(t.id) || null,
          repeat: t.repeat ? Object.assign({}, t.repeat) : null,
          // 这个任务自己保存的专注设置（点它就直接回到这个界面）
          focusPreset: t.focusPreset && isFinite(Number(t.focusPreset.minutes))
            ? {
                minutes: Math.round(Number(t.focusPreset.minutes)),
                custom: !!t.focusPreset.custom,
                planetId: t.focusPreset.planetId || null,
                planetName: t.focusPreset.planetId && t.focusPreset.planetId !== 'random'
                  ? ((getPlanet(t.focusPreset.planetId) || {}).name || null) : (t.focusPreset.planetId === 'random' ? '随机跃迁' : null),
                updatedAtIso: t.focusPreset.updatedAtIso || null
              }
            : null,
          focus: stat ? {
            attempts: stat.attempts,
            validCount: stat.validCount,
            validMinutes: Math.round(stat.validSeconds / 60 * 10) / 10,
            progressMinutes: Math.round((byId ? stat.progressSeconds : stat.attemptSeconds) / 60 * 10) / 10,
            dust: byId ? stat.dust : stat.dust,
            lastSessionAt: byId ? (stat.lastSessionAt || null) : (stat.lastAtIso || null)
          } : { attempts: 0, validCount: 0, validMinutes: 0, progressMinutes: 0, dust: 0, lastSessionAt: null }
        };
      });

    const ledgerView = buildLedgerView(sessions);

    return {
      schema: AI_SCHEMA,
      app: 'StarLog 星图志',
      generatedAt: fmtDateTime(),
      generatedAtIso: new Date().toISOString(),
      provenance: {
        appVersion: APP_VERSION,
        sessionSchema: 3,
        ledgerSchema: 3,
        migrationPolicy: {
          choice: 'A',
          statement: '历史 legacy 会话只回填已发放的专注星尘（其中 +10 任务奖励在旧版本已并入奖励发出），不追溯完成今天/历史的任何任务，也不补发 task.auto-complete',
          reason: '旧版本发放的 rewardDust 已包含 +10 任务奖励（55 = 20+25+10，80 = 20+50+10），再补一笔会重复计星尘',
          taskStatusEffect: 'none',
          userAction: '需要完成任务时手动勾选（10 + 连续天数加成），UI 会提示该任务上次专注时已自动完成过'
        },
        ledgerEnabledAtIso: (state.ledgerMeta && state.ledgerMeta.epoch && state.ledgerMeta.epoch.atIso) || null,
        ledgerEnabledReason: (state.ledgerMeta && state.ledgerMeta.epoch && state.ledgerMeta.epoch.reason) || null,
        note: '若 session.legacy = true，说明这条会话来自没有 endReason / 星尘构成的旧版本，缺省值不是新逻辑的空值'
      },
      profile: {
        level: info.lv,
        title: info.title,
        stardust: state.stardust,
        xpToNextLevel: Math.max(0, info.need - info.cur),
        streakDays: state.streak,
        lastActive: state.lastActive,
        checkinCount: state.checkinCount,
        rarityPercent: rarityPercent(),
        xpModel: {
          note: '星尘即经验值：没有独立的经验条，等级完全由累计星尘决定',
          dust: state.stardust,
          level: info.lv,
          xpIntoLevel: info.cur,
          xpNeedForThisLevel: info.need,
          xpToNextLevel: Math.max(0, info.need - info.cur),
          rule: '升到第 N 级需要累计 60×(1+2+…+(N−1)) 星尘；每级新增门槛 = 60 × 当前等级'
        }
      },
      today: {
        date: dateStr(),
        dailyTasks: orderedTasks(state.dailyTasks).map(t => ({ text: t.text, done: !!t.done })),
        tasks: orderedTasks(state.tasks).map(t => ({ text: t.text, done: !!t.done })),
        done: totalDone(),
        total: state.dailyTasks.length + state.tasks.length
      },
      focus: {
        totalMinutes: Math.round(focusSeconds / 60),
        totalSeconds: focusSeconds,
        activeDays,
        recentHistory: history.slice(-AI_HISTORY_DAYS_IN_SUMMARY),
        timerSettings: timerSettingsView,
        sessionCount: sessions.length,
        sessionsTotalSeconds: sessionSeconds,
        // 升级前只有每日汇总，这部分时长没有项目与时间段明细
        untrackedSeconds: Math.max(0, focusSeconds - sessionSeconds),
        projects,
        sessions,
        // 尝试 vs 有效观测：1 秒、9 秒这类记录保留，但不计入有效
        attemptCount: sessions.length,
        validCount: validSessions.length,
        validRate,
        attemptSeconds,
        validSeconds,
        attemptMinutes: Math.round(attemptSeconds / 60 * 10) / 10,
        validMinutes: Math.round(validSeconds / 60 * 10) / 10,
        validDefinition: `专注时长 ≥ ${MIN_REWARD_SECONDS} 秒（3 分钟）且正常结算（complete / partial）才算一次有效观测`,
        endReasons,
        byTask,
        validSessions: validSessions,
        attempts
      },
      tasks: {
        total: state.dailyTasks.length + state.tasks.length,
        done: totalDone(),
        detail: taskDetail,
        note: '任务带 repeat 说明是排期任务；focus 为该任务绑定专注的聚合（尝试 / 有效 / 星尘）'
      },
      economy: {
        currency: '星尘',
        levelRule: '每级门槛 = 60 × 当前等级；累计星尘到 60、180、360… 依次升到 2、3、4 级',
        dustRules: [
          { event: 'task.complete', formula: '10 + min(max(连续天数−1,0),5)', range: [10, 15], source: 'manual' },
          { event: 'task.undo', formula: '扣回本次该任务实发额（含连续加成；若来自专注自动完成则回退 10，并同时标记该会话 taskBonusRevoked）' },
          { event: 'focus.complete', formula: '基础(6 + 分钟×0.6，取整) + 稀有加成(普通10/少见25/稀有50/传说100，<15分钟减半)（任务奖励另记一笔 task.auto-complete）' },
          { event: 'task.auto-complete', formula: '10（绑定任务的有效观测自动完成任务时单独入账）' },
          { event: 'focus.partial', formula: 'floor((基础(计划时长) + 稀有加成(计划时长)) × 完成比例)' },
          { event: 'focus.low', formula: '0（不足 3 分钟只记录时长，≥60 秒留 0 值审计流水）' },
          { event: 'focus.hardcore', formula: '0（硬核模式中途退出清零，留 0 值审计流水）' },
          { event: 'focus.audit', formula: '0（审计用，不影响余额，可解释每次没给星尘的原因）' },
          { event: 'focus.backfill', formula: '旧版本已发星尘的事后回填，balanceAfter 为空' }
        ],
        legacyBackfillRule: {
          applies: 'legacy = true 的历史会话',
          ledger: '只写 focus.backfill，金额 = 会话 rewardDust（已含旧版本给的 +10）',
          task: '不追溯完成、不补发 task.auto-complete，任务 completionSource 保持 null',
          idempotent: '按 sessionId 去重，重复加载/导出只回填一次'
        },
        autoCompleteTaskRule: {
          enabled: true,
          note: '当前规则：绑定任务的有效观测（complete）会自动把任务置为完成并给 10 星尘；中途退出只累加进度不自动完成；用户仍可手动勾选 / 取消',
          manualFallback: '任何时候都能手动勾选任务（10 + 连续天数加成）'
        },
        rarityBonus: { common: 10, uncommon: 25, rare: 50, legendary: 100 },
        minRewardSeconds: MIN_REWARD_SECONDS,
        luckCap: LUCK_CAP,
        luckRules: '普通 +1 · 少见 −1 · 稀有 / 传说清零，上限 6'
      },
      ledger: {
        openings: {
          note: 'earlyBalance = 期初余额（记账上线前的存量）；回填条目会把旧版本发放的星尘补进 entries，可在 reconcile 里核对',
          earlyBalance: Math.max(0, ledgerView.opening.balance)
        },
        ...ledgerView
      },
      history,
      observation: {
        roundsPerCycle: timerSettings.rounds,
        autoBreak: timerSettings.autoBreak,
        autoContinue: timerSettings.autoContinue,
        hardcore: timerSettings.hardcore,
        sessionCount: sessions.length,
        sessionsByMode,
        totalSessionMinutes: Math.round(sessionSeconds / 60),
        projects: projects.map(pr => ({
          project: pr.project,
          taskKind: pr.taskKind,
          totalMinutes: pr.totalMinutes,
          sessionCount: pr.sessionCount
        }))
      },
      collection: {
        planetsOwned: owned.length,
        planetsTotal: PLANETS.length,
        planets: owned,
        planetProgressOnly: progressOnly,
        chartsCollected: chartIds.length,
        chartsTotal: STARCHART_CATALOG.length,
        chartIds,
        chartTarget: state.chartTarget,
        chartPoints: state.chartPoints
      },
      // 保留原始日期的健康检查：历史里出现过但今天没记录也属于有效数据
      hasHistoryToday: knownDays.has(dateStr())
    };
  }

  function aiTaskLine(t){
    const text = String(t.text || '').replace(/\s+/g, ' ').trim() || '（未命名）';
    return `- [${t.done ? 'x' : ' '}] ${text}`;
  }

  /** 生成可直接粘贴给 AI 的 Markdown 摘要 */
  function buildAIMarkdown(snap){
    const p = snap.profile;
    const t = snap.today;
    const f = snap.focus;
    const c = snap.collection;
    const ts = f.timerSettings;
    const lines = [];

    lines.push('# StarLog 星图志 · 数据快照');
    lines.push(`> 生成时间：${snap.generatedAt}`);
    lines.push('');
    lines.push('## 概览');
    lines.push(`- 等级：LV.${p.level} ${p.title}（星尘 ${p.stardust}，距下一级 ${p.xpToNextLevel}）`);
    lines.push(`- 连续打卡：${p.streakDays} 天 · 累计打卡 ${p.checkinCount} 次 · 星运稀有率 ${p.rarityPercent}%`);
    lines.push(`- 专注：累计 ${f.totalMinutes} 分钟 · 活跃 ${f.activeDays} 天 · 今日记录 ${snap.hasHistoryToday ? '有' : '无'}`);
    lines.push(`- 逐次观测：已记录 ${f.sessionCount} 次${f.untrackedSeconds > 0 ? `（另有 ${Math.round(f.untrackedSeconds / 60)} 分钟为升级前的每日汇总，无项目/时间段明细）` : ''}`);
    lines.push(`- 有效观测：${f.validCount}/${f.attemptCount} 次已计入奖励（${f.validMinutes} 分钟，有效率 ${f.validRate}%）；其余为不足 3 分钟的尝试或硬核清零`);
    lines.push(`- 星尘流水：${snap.ledger.count} 笔（其中 ${snap.ledger.backfillCount} 笔为旧数据回填）· 期初 ${snap.ledger.openings.earlyBalance} + 变动 ${snap.ledger.totalDelta} = 当前 ${snap.ledger.closingBalance}（星尘 = 经验值，等级由累计星尘决定）`);
    lines.push(`- 账本核对：${snap.ledger.reconcile.ok ? '通过 ✓' : '不通过 ✗'} · Σ会话星尘 ${snap.ledger.breakdown.sessionDust} vs Σ观测流水 ${snap.ledger.breakdown.focusLogged}（差 ${snap.ledger.reconcile.sessionVsLedger}）`);
    lines.push(`- 收藏：星球 ${c.planetsOwned}/${c.planetsTotal} · 星座图鉴 ${c.chartsCollected}/${c.chartsTotal} · 当前星点 ${c.chartPoints}/5`);
    lines.push('');
    lines.push('## 今日任务（' + t.done + '/' + t.total + '）');
    lines.push('');
    lines.push('### 每日必做');
    if(t.dailyTasks.length) t.dailyTasks.forEach(task => lines.push(aiTaskLine(task)));
    else lines.push('- （暂无）');
    lines.push('');
    lines.push('### 今日任务');
    if(t.tasks.length) t.tasks.forEach(task => lines.push(aiTaskLine(task)));
    else lines.push('- （暂无）');
    lines.push('');
    lines.push(`## 最近 ${AI_HISTORY_DAYS_IN_SUMMARY} 天记录`);
    lines.push('');
    if(f.recentHistory.length){
      lines.push('| 日期 | 完成任务 | 专注分钟 |');
      lines.push('| --- | ---: | ---: |');
      f.recentHistory.slice(-AI_HISTORY_DAYS_IN_SUMMARY).forEach(d => {
        lines.push(`| ${d.date} | ${d.checks} | ${d.focusMinutes} |`);
      });
    }else{
      lines.push('- 暂无历史记录');
    }
    lines.push('');

    const mdCell = v => String(v == null ? '' : v).replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim() || '-';
    const modeLabel = m => ({ complete: '完成', partial: '比例结算', hardcore: '硬核清零', low: '仅记录' }[m] || m);

    lines.push('## 项目用时汇总');
    lines.push('');
    if(f.projects.length){
      lines.push('| 项目 | 类型 | 累计用时 | 观测次数 | 最近一次 |');
      lines.push('| --- | --- | ---: | ---: | --- |');
      f.projects.forEach(pr => {
        const kind = pr.taskKind === 'daily' ? '每日必做' : '今日任务';
        lines.push(`| ${mdCell(pr.project)} | ${kind} | ${fmtDuration(pr.totalSeconds)} | ${pr.sessionCount} | ${mdCell(pr.lastStartedAt)} |`);
      });
    }else{
      lines.push('- 暂无按项目统计（升级前的历史数据只有每日汇总，未记录项目与具体时间段）');
    }
    lines.push('');
    lines.push(`## 最近观测记录（最近 ${AI_RECENT_SESSIONS_IN_SUMMARY} 次）`);
    lines.push('');
    if(f.sessions.length){
      lines.push('| 开始时间 | 结束时间 | 项目 | 用时 | 完成度 | 结算 | 星球 |');
      lines.push('| --- | --- | --- | ---: | ---: | --- | --- |');
      f.sessions.slice(-AI_RECENT_SESSIONS_IN_SUMMARY).forEach(s => {
        lines.push(`| ${mdCell(s.startedAt)} | ${mdCell(s.endedAt)} | ${mdCell(s.project)} | ${fmtDuration(s.focusSeconds)} | ${s.completionPercent}% | ${modeLabel(s.mode)} | ${mdCell(s.planetName || s.planetId)} |`);
      });
    }else{
      lines.push('- 暂无逐次观测记录');
    }
    lines.push('');
    lines.push('## 已收录星球（' + c.planetsOwned + '/' + c.planetsTotal + '）');
    lines.push('');
    if(c.planets.length){
      c.planets.forEach(pl => {
        const extra = pl.progressPercent > 0 ? ` · 演化 ${pl.progressPercent}%` : '';
        lines.push(`- ${pl.id} ${pl.name} · ${pl.rarityLabel} 稀有度 · 已收录 ×${pl.collected}${extra}`);
      });
    }else{
      lines.push('- 暂无已收录星球');
    }
    if(c.planetProgressOnly.length){
      lines.push('');
      lines.push('### 演化中的星球');
      c.planetProgressOnly.forEach(pl => lines.push(`- ${pl.id} ${pl.name} · 演化 ${pl.progressPercent}%`));
    }
    lines.push('');
    lines.push('## 观测计时设置');
    lines.push(`- 自动休息：${ts.autoBreak ? '开启' : '关闭'} · 自动续跑：${ts.autoContinue ? '开启' : '关闭'} · 硬核模式：${ts.hardcore ? '开启' : '关闭'}`);
    lines.push(`- 循环轮数：${ts.rounds} 轮 · 自定义观测：${ts.customMinutes} 分钟`);
    if(ts.favorites.length) lines.push(`- 常用时长：${ts.favorites.map(m => `${m} 分钟`).join('、')}`);
    const breaks = Object.keys(ts.breakOverrides).map(m => `${m} 分钟→${ts.breakOverrides[m]} 分钟`);
    if(breaks.length) lines.push(`- 自定义休息：${breaks.join('、')}`);
    lines.push('');
    lines.push('## 可以这样问 AI');
    lines.push('- 根据我的任务完成和专注记录，帮我总结最近的节奏并给出改进建议。');
    lines.push('- 每个项目分别用了多少时间？分别在什么时间段做的？');
    lines.push('- 结合我当前的星球收集进度，帮我制定下一周的观测计划。');
    lines.push('- 我今天还剩哪些任务，怎样分配时间比较合理？');
    return lines.join('\n');
  }

  /* ----- 本地 AI 分析（OpenAI 兼容 /chat/completions） ----- */
  function downloadAISnapshot(snap){
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `starlog-data-${dateStr()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  $('downloadJsonBtn').addEventListener('click', () => {
    downloadAISnapshot(buildAISnapshot());
    toast('??? JSON ??');
    beep(700, .07, 'sine', .05);
  });

  /* 历史专注已经顺手完成过、今天还没打卡的任务：只提示，不改状态 */
  function legacyTaskNotices(){
    const map = new Map();
    (Array.isArray(state.focusSessions) ? state.focusSessions : []).forEach(x => {
      if(!x || !x.taskId || !x.legacy) return;
      const bd = x.dustBreakdown || {};
      if(!(Number(bd.taskBonus) > 0)) return;
      const rec = map.get(x.taskId) || { forced: false };
      rec.forced = true;
      map.set(x.taskId, rec);
    });
    const out = [];
    (state.tasks || []).concat(state.dailyTasks || []).forEach(t => {
      if(!t || t.done || !map.has(t.id)) return;
      out.push(String(t.text || ''));
    });
    return out;
  }

  window.StarLogAI = {
    getSnapshot: () => JSON.parse(JSON.stringify(buildAISnapshot())),
    getMarkdown: () => buildAIMarkdown(buildAISnapshot()),
    getJSON: () => JSON.stringify(buildAISnapshot(), null, 2)
  };

  /* ---------- 13. 启动 ---------- */
  window.addEventListener('resize', resize);
  resize();
  render();
  ensureChartTarget();
  updateChartButton();
  setTimeout(() => {
    // 星点已集齐但还没收录：不自动弹窗，只提示去点顶部「星座图鉴」按钮
    if(chartReady()) toast('星点已集齐 · 点「星座图鉴」查看大图鉴');
  }, 450);
  setTimeout(() => {
    try{
      if(state.legacyNoticeDate === dateStr()) return;
      const names = legacyTaskNotices();
      if(!names.length) return;
      state.legacyNoticeDate = dateStr();
      saveState();
      toast(`${names.slice(0, 2).join('、')} 上次专注时已顺手完成 · 今天还没打卡`);
    }catch(e){ /* 忽略 */ }
  }, 1600);
  skyAnim.shown = sky.lit;          // 首屏直接显示已点亮的星，不重放动画
  lastT = performance.now() / 1000;
  syncSoundBtn();
  requestAnimationFrame(loop);
})();
