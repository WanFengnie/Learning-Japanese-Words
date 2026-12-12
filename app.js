/* 新标日单词记忆 · 应用逻辑 */
(function () {
  'use strict';

  var DATA = (typeof LESSONS !== 'undefined') ? LESSONS : {};
  var META = (typeof LESSON_META !== 'undefined') ? LESSON_META : {};
  /* 各课生词表分组：[{n:条数, t:组名}]；无数据的课不分组 */
  var GROUP_DATA = (typeof GROUPS !== 'undefined' && GROUPS) ? GROUPS : {};
  var BOOK_LIST = (typeof BOOKS !== 'undefined') ? BOOKS : [
    { id: 'up', name: '初级上', from: 1, to: 24 },
    { id: 'down', name: '初级下', from: 25, to: 48 },
    { id: 'mid1', name: '中级上', from: 49, to: 64 },
    { id: 'mid2', name: '中级下', from: 65, to: 80 },
    { id: 'hi1', name: '高级上', from: 81, to: 92 },
    { id: 'hi2', name: '高级下', from: 93, to: 104 }
  ];
  /* 全局最后一课课次 */
  var MAX_LESSON = 0;
  Object.keys(DATA).forEach(function (k) { var n = +k; if (n > MAX_LESSON) MAX_LESSON = n; });
  if (!MAX_LESSON) MAX_LESSON = BOOK_LIST[BOOK_LIST.length - 1].to;

  var STORE_KEY = 'sbj2_vocab_v1';
  var $ = function (s) { return document.querySelector(s); };

  /* 掌握度分数满 PRO_NEED（默认 3）即标记「掌握」。卡片：掌握=满分，记住=+1（每词每天限 1 次），忘记=归零；测验：答对+1，答错归零 */
  var PRO_NEED = 3;
  /* 分数 0~2 为待巩固；满 3（LV_MAX）为掌握，移出学习与测验，仅在复习中出现 */
  var LV_MAX = 3;
  /* 每轮复习的掌握词数量上限 */
  var PRO_SAMPLE = 12;

  /* 测验题型：id 同时作为开关键；needKanji 表示需要本课有带表记的词 */
  var QUIZ_TYPES = [
    { id: 'j2c', label: '日→中', hint: '看读音选释义', needKanji: false },
    { id: 'c2j', label: '中→日', hint: '看释义选读音', needKanji: false },
    { id: 'listen', label: '听音辨义', hint: '只听发音选释义', needKanji: false },
    { id: 'k2y', label: '汉字→假名', hint: '看汉字选读音', needKanji: true },
    { id: 'kji', label: '假名→汉字', hint: '看读音选正确汉字', needKanji: true },
    { id: 'inkana', label: '输入假名', hint: '看释义写出读音', needKanji: false, input: true }
  ];
  var DEFAULT_QN = 10;               /* 每轮默认词数（每词遍历全部勾选题型） */
  var QN_CHOICES = [10, 20, 30, 0];  /* 0 = 本课/本池全部词 */

  /* ---------- 间隔重复 ---------- */
  /* 掌握后复习间隔（天）：4 档走完或连续秒答跳出末档即自动转为熟词归档 */
  var INTERVALS = [3, 10, 30, 90];
  var HOUR = 3600000, DAY = 86400000;
  /* 每日目标默认次数，以及可选档位 */
  var DAILY_GOAL = 30;
  var GOAL_CHOICES = [20, 30, 50, 100];
  /* 每日到期复习默认上限（避免积压雪崩），0 = 不限 */
  var DEFAULT_REV_CAP = 30;
  var REV_CAP_CHOICES = [20, 30, 50, 0];

  /* ---------- 存储 ---------- */
  var migrated = false;   /* 迁移后立即落盘 */
  var store = loadStore();
  if (migrated) saveStore();

  function loadStore() {
    var def = {
      marks: {}, today: { date: '', n: 0 }, last: null, pos: {}, book: null,
      history: {},
      settings: {
        shuffle: false, hideKanji: false, showPro: false, proNeed: PRO_NEED, proVer: 2,
        quizQn: DEFAULT_QN, quizVer: 2, dailyGoal: DAILY_GOAL,
        /* 读音题选项是否附带汉字表记；关闭则只给假名 */
        optKanji: false,
        /* 选择题选项数量（6 选 1 或 4 选 1） */
        optCount: 6,
        /* 先想后选：先看题干回忆 2 秒再展开选项 */
        thinkFirst: false,
        /* 输入假名题是否改为从平/片假名中点选（默认手写） */
        kanaBank: false,
        /* 题型默认全开；出题时自动跳过不可用题型 */
        quizTypes: { j2c: true, c2j: true, listen: true, k2y: true, kji: true },
        /* 做题口径：test = 测验（写入掌握度/错词本/复习计划）；practice = 练习（只给对错反馈） */
        quizMode: 'test',
        /* 词表遮罩：c = 隐藏中文，k = 隐藏假名（自测用） */
        listMask: { c: false, k: false },
        /* 单词卡每组词数：0 为整课 */
        studyQn: 0
      }
    };
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return def;
      var obj = JSON.parse(raw);
      var st = Object.assign({}, def.settings, obj.settings || {});
      st.quizTypes = Object.assign({}, def.settings.quizTypes, (obj.settings || {}).quizTypes || {});
      st.listMask = Object.assign({}, def.settings.listMask, (obj.settings || {}).listMask || {});
      /* 旧默认阈值 2 迁移为 3（仅一次） */
      if (!(obj.settings || {}).proVer) {
        if (st.proNeed === 2) st.proNeed = PRO_NEED;
        st.proVer = 2;
        migrated = true;
      }
      /* ok 迁移为掌握度分数：掌握词记满分，其余归零 */
      if ((st.proVer || 0) < 3) {
        var mk = obj.marks || {};
        Object.keys(mk).forEach(function (k) {
          var m = mk[k];
          if (!m) return;
          m.ok = (m.lv >= LV_MAX) ? (st.proNeed || PRO_NEED) : 0;
        });
        st.proVer = 3;
        migrated = true;
      }
      /* 补齐默认题型与题量（仅一次） */
      if (!(obj.settings || {}).quizVer) {
        st.quizTypes = { j2c: true, c2j: true, listen: true, k2y: true, kji: true };
        st.quizQn = DEFAULT_QN;
        st.quizVer = 2;
        migrated = true;
      }
      /* 等级合并为 1/2/3 三档：lv4 并入 lv3 */
      var marks = obj.marks || {};
      if (!(obj.settings || {}).lvVer) {
        Object.keys(marks).forEach(function (k) {
          var m = marks[k];
          if (m && m.lv > LV_MAX) {
            marks[k] = Object.assign({}, m, { lv: LV_MAX, t: m.t || Date.now(), ok: Math.max(m.ok || 0, st.proNeed || PRO_NEED) });
          }
        });
        st.lvVer = 3;
        migrated = true;
      }
      /* 补齐缺失的 due / err / step 为 0 */
      if (!(obj.settings || {}).srsVer) {
        Object.keys(marks).forEach(function (k) {
          var m = marks[k];
          if (!m) return;
          if (typeof m.due !== 'number') m.due = 0;
          if (typeof m.err !== 'number') m.err = 0;
          if (typeof m.step !== 'number') m.step = 0;
        });
        st.srsVer = 1;
        migrated = true;
      }
      st.showPro = false;   /* 「含掌握词」仅作临时查看，重启/刷新恢复默认移出 */
      return {
        marks: marks,
        today: obj.today || def.today,
        history: obj.history || {},
        last: obj.last || null,
        /* 每课的卡片浏览位置：{ '7': { key: '假名|表记', i: 20 } } */
        pos: obj.pos || {},
        book: obj.book || null,
        settings: st
      };
    } catch (e) { return def; }
  }
  function saveStore() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) {}
  }
  /* ---------- 备份：导出 / 导入 ---------- */
  function exportStore() {
    try {
      var payload = { app: 'sbj2-vocab', ver: 1, at: new Date().toISOString(), store: store };
      var blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      var d = new Date();
      a.href = url;
      a.download = 'sbj2-backup-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
      toast('已导出 ' + Object.keys(store.marks || {}).length + ' 条学习记录', 'pro');
    } catch (e) {
      toast('导出失败：' + (e.message || '浏览器不允许下载'), 'back');
    }
  }
  function importStore(text) {
    var obj = JSON.parse(text);
    var next = (obj && obj.store) ? obj.store : obj;      /* 兼容裸存档与带 store 包装的备份 */
    if (!next || typeof next !== 'object' || !next.marks || typeof next.marks !== 'object') {
      throw new Error('文件里没有有效的字段');
    }
    var cnt = Object.keys(next.marks).length;
    if (!confirm('文件中的 ' + cnt + ' 条记录将覆盖当前学习进度，是否确定继续？')) return false;
    store = {
      marks: next.marks,
      today: next.today || { date: '', n: 0 },
      history: next.history || {},
      last: next.last || null,
      pos: next.pos || {},
      book: next.book || null,
      settings: Object.assign({}, store.settings, next.settings || {})
    };
    saveStore();
    state.deckSig = null; state.quiz = null; state.rquiz = null; state.reviewDeck = null;
    toast('已导入 ' + cnt + ' 条记录', 'pro');
    return true;
  }
  function dateStr(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }
  function todayStr() { return dateStr(); }
  function bumpToday(isRevDone) {
    var t = todayStr();
    if (!store.today || store.today.date !== t) store.today = { date: t, n: 0, rev: 0 };
    store.today.n++;
    if (isRevDone) store.today.rev = (store.today.rev || 0) + 1;
    /* 按日累计，用于打卡与目标进度 */
    if (!store.history) store.history = {};
    store.history[t] = (store.history[t] || 0) + 1;
    pruneHistory();
  }
  /* 仅保留最近 400 天 */
  function pruneHistory() {
    var keys = Object.keys(store.history || {});
    if (keys.length <= 400) return;
    keys.sort();
    keys.slice(0, keys.length - 400).forEach(function (k) { delete store.history[k]; });
  }
  function todayCount() {
    return (store.today && store.today.date === todayStr()) ? store.today.n : 0;
  }
  function todayRevCount() {
    return (store.today && store.today.date === todayStr()) ? (store.today.rev || 0) : 0;
  }
  function revCap() {
    var c = store.settings.revCap;
    return c === undefined ? DEFAULT_REV_CAP : c;
  }
  function todayRevLeft() {
    if (state.revCapBypass) return 999999;
    var c = revCap();
    return c > 0 ? Math.max(0, c - todayRevCount()) : 999999;
  }
  /* 连续打卡天数；今日未练则从昨日起算 */
  function streakDays() {
    var h = store.history || {}, n = 0, d = new Date();
    if (!h[dateStr(d)]) d = new Date(d.getTime() - DAY);
    while (n < 4000) {
      if (!h[dateStr(d)]) break;
      n++;
      d = new Date(d.getTime() - DAY);
    }
    return n;
  }
  function dailyGoal() { return store.settings.dailyGoal || DAILY_GOAL; }

  /* ---------- 词条工具 ---------- */
  /* 记录结构：{ lv, t, ok, step, err, due }
     lv 0 未学 / 1 遗忘 / 2 记住 / 3 掌握；ok 掌握度分数；step 复习间隔档位；err 错误次数；due 到期时间戳 */
  function keyOf(w) { return w[0] + '|' + w[1]; }
  function recOf(w) { return store.marks[keyOf(w)] || null; }
  function lvOf(w) { var m = recOf(w); return m ? Math.min(m.lv || 0, LV_MAX) : 0; }
  function okOf(w) { var m = recOf(w); return m ? (m.ok || 0) : 0; }
  function errOf(w) { var m = recOf(w); return m ? (m.err || 0) : 0; }
  function dueOf(w) { var m = recOf(w); return m ? (m.due || 0) : 0; }
  function isPro(w) { return lvOf(w) >= LV_MAX; }
  function isGrad(w) { var m = recOf(w); return !!(m && m.grad); }
  function proNeed() { return store.settings.proNeed || PRO_NEED; }
  /* 由掌握度分数推等级：满分为 3，1~2 分为 2，0 分为 1 */
  function lvAfterScore(score) {
    return score >= proNeed() ? LV_MAX : (score > 0 ? 2 : 1);
  }
  /* 第 step 档的间隔天数（从 1 起，超出取末档） */
  function ivDays(step) { return INTERVALS[Math.min(Math.max(step || 1, 1), INTERVALS.length) - 1]; }
  /* 有效作答耗时（ms）：超过 45 秒视为中途离开，不计入犹豫惩罚 */
  function elapsedMs(ts) {
    if (!ts) return 0;
    var d = Date.now() - ts;
    return (d > 0 && d <= 45000) ? d : 0;
  }
  /* 间隔缩放倍率：高频错词（err >= 3）或犹豫作答（>= 7s）缩小间隔至 0.6 倍 */
  function intervalFactor(err, elapsed) {
    return (err >= 3 || elapsed >= 7000) ? 0.6 : 1;
  }
  /* 到期时间：掌握态按 step 取间隔并乘缩放系数；记住 1 天（缩放到最少 12 小时）；忘记立即到期 */
  function dueAfter(lv, step, factor) {
    var now = Date.now(), f = factor || 1;
    if (lv >= LV_MAX) return now + Math.max(1, Math.round(ivDays(step) * f)) * DAY;
    if (lv === 2) return now + Math.max(12 * HOUR, Math.round(DAY * f));
    return now;
  }
  /* 掌握词复习成功的档位：提前复习（距到期超过半个间隔）或犹豫作答时不升档 */
  function proStepAfterOk(prev, isSlow) {
    var step = prev.step || 0;
    if (isSlow) return Math.max(step, 1);
    if (prev.lv >= LV_MAX && prev.due && prev.due - Date.now() > ivDays(step) * DAY / 2) return Math.max(step, 1);
    return step + 1;
  }
  /* 掌握词遗忘：档位回退 3 级（最低 0） */
  function lapseStep(prev) { return Math.max(0, (prev.step || 0) - 3); }
  /* 答对抵消一次错误计数 */
  function decErr(w) { var m = recOf(w); if (m && m.err > 0) m.err--; }
  /* 卡片判级：掌握＝满分；记住＝+1 分；忘记＝归零且错误 +1。已掌握词判记住则保持掌握、提前复习 */
  function markWord(w, lv, elapsed) {
    var k = keyOf(w), prev = recOf(w) || {}, need = proNeed(), wasPro = prev.lv >= LV_MAX;
    var ok, err = prev.err || 0, od = prev.od || '', capped = false, shortened = false, today = todayStr();
    var step = prev.step || 0, due = null;
    var el = elapsed || 0;
    var isFast = el > 0 && el <= 2500;
    var isSlow = el >= 7000;
    var fast = prev.fast || 0;
    if (lv >= LV_MAX) {
      ok = need; err = Math.max(0, err - 1);        /* 满分 */
      fast = isFast ? fast + 1 : 0;
    } else if (lv === 2) {
      if (wasPro) {
        ok = need; shortened = true; err = Math.max(0, err - 1);
        fast = isFast ? fast + 1 : 0;
      } else if (od === today) {
        ok = prev.ok || 0; capped = true;           /* 每词每天最多加 1 分 */
      } else {
        ok = Math.min((prev.ok || 0) + 1, need); od = today; err = Math.max(0, err - 1);   /* 记住：+1 分 */
        fast = isFast ? fast + 1 : 0;
      }
    } else {
      ok = 0; err++; fast = 0;                      /* 遗忘：归零 */
    }
    var nl = lvAfterScore(ok), grad = false;
    if (shortened) {
      step = Math.max(step, 1);
      due = Date.now() + Math.max(1, Math.round(ivDays(step) / 2)) * DAY;
    } else if (nl >= LV_MAX) {
      step = wasPro ? proStepAfterOk(prev, isSlow) : step + 1;
      if (!isSlow && err === 0 && fast >= 2) {
        step = step + 1; /* 连续秒答加速跳档 */
      }
      if (wasPro && step > INTERVALS.length) {
        grad = true;
        step = INTERVALS.length;
        due = 0;
      } else if (step > INTERVALS.length) {
        step = INTERVALS.length;
      }
    } else if (wasPro) {
      step = lapseStep(prev);
    }                                               /* 待巩固保留 step */
    var factor = intervalFactor(err, isSlow ? el : 0);
    if (due === null) due = dueAfter(nl, step, factor);
    store.marks[k] = { lv: nl, t: Date.now(), learnedAt: learnedAt(prev) || Date.now(), masteredAt: nl >= LV_MAX && !wasPro ? Date.now() : (prev.masteredAt || 0), reviewedAt: prev.reviewedAt || 0, ok: ok, step: step, err: err, fast: fast, grad: grad, due: due, od: od };
    bumpToday(wasPro && state.mode === 'review');
    saveStore();
    return { lv: nl, ok: ok, need: need, promoted: nl >= LV_MAX && !wasPro, graduated: grad, left: Math.max(0, need - ok), capped: capped, shortened: shortened };
  }
  /* 熟词归档：不再主动提醒，仍可在已掌握词库手动恢复 */
  function graduateWord(w) {
    var k = keyOf(w), prev = recOf(w) || {}, need = proNeed();
    store.marks[k] = {
      lv: LV_MAX, t: Date.now(), learnedAt: learnedAt(prev) || Date.now(),
      masteredAt: prev.masteredAt || Date.now(), reviewedAt: Date.now(),
      ok: need, step: INTERVALS.length, err: 0, fast: prev.fast || 0, grad: true, due: 0, od: prev.od || ''
    };
    bumpToday(state.mode === 'review');
    saveStore();
    toast('「' + w[0] + '」已归档为熟词，不再主动提醒', 'pro');
  }
  /* 手动恢复复习：取消归档并立即加入到期队列 */
  function ungraduateWord(w) {
    var k = keyOf(w), prev = recOf(w) || {}, need = proNeed();
    store.marks[k] = {
      lv: LV_MAX, t: Date.now(), learnedAt: learnedAt(prev) || Date.now(),
      masteredAt: prev.masteredAt || Date.now(), reviewedAt: prev.reviewedAt || 0,
      ok: need, step: 1, err: prev.err || 0, fast: 0, grad: false, due: Date.now(), od: prev.od || ''
    };
    saveStore();
    toast('「' + w[0] + '」已恢复到期复习');
  }
  /* 测验答错：打回待巩固，ok 清零，err +1，连续秒答归零 */
  function markQuizWrong(w) {
    var prev = recOf(w) || {};
    store.marks[keyOf(w)] = {
      learnedAt: learnedAt(prev) || Date.now(),
      masteredAt: prev.masteredAt || 0,
      reviewedAt: prev.reviewedAt || 0,
      lv: 1, t: Date.now(), ok: 0, step: prev.lv >= LV_MAX ? lapseStep(prev) : (prev.step || 0),
      err: (prev.err || 0) + 1, fast: 0, due: dueAfter(1, 0), od: prev.od || ''
    };
    bumpToday();
    saveStore();
  }
    /* 轮内间隔重现：答错的题重新生成干扰项后插入 3~5 题之后（每题最多回炉 2 次） */
  function scheduleRetryQuestion(sess, cur) {
    if (!sess || !sess.qs || !cur) return;
    var rc = cur.retryCount || 0;
    if (rc >= 2) return;
    var nq = makeQuestion(cur.type, cur.item, distractorWords(cur.item, cur.type));
    nq.lesson = cur.lesson;
    nq.isRetry = true;
    nq.retryCount = rc + 1;
    var offset = 3 + Math.floor(Math.random() * 3);
    var pos = Math.min(sess.qs.length, sess.i + 1 + offset);
    sess.qs.splice(pos, 0, nq);
  }
  /* 测验/复习按词结算：本轮全部题型答完且无错才判掌握；中途答错即打回待巩固并安排轮内重现 */
  function quizSettle(sess, cur, ok) {
    if (sess && sess.mode === 'practice') { practiceSettle(sess, cur, ok); return; }
    recordReviewTime(cur.item);
    if (cur.isRetry) {
      if (!ok) scheduleRetryQuestion(sess, cur);
      else { decErr(cur.item); bumpToday(); saveStore(); }
      cur.retryOk = ok;
      return;
    }
    var k = keyOf(cur.item);
    var st = sess.stat || (sess.stat = {});
    var e = st[k] || (st[k] = { ok: 0, wrong: 0, done: 0, maxEl: 0 });
    var el = elapsedMs(cur.shownAt);
    if (el > (e.maxEl || 0)) e.maxEl = el;
    e.done++;
    if (ok) e.ok++; else e.wrong++;
    var total = (sess.total && sess.total[k]) || e.done;
    if (ok && e.done >= total && e.wrong === 0) {
      markWord(cur.item, LV_MAX, e.maxEl || el);
      sess.proCount++;
      cur.pro = { ok: e.ok, need: total, promoted: true, left: 0 };
      return;
    }
    if (!ok) {
      markQuizWrong(cur.item);
      if (sess.wrong) sess.wrong.push({ lesson: cur.lesson, w: cur.item, type: cur.type });
      scheduleRetryQuestion(sess, cur);
    } else {
      decErr(cur.item);
      bumpToday();          /* 计入练习量 */
      saveStore();
    }
    cur.pro = { ok: e.ok, need: total, promoted: false, left: Math.max(0, total - e.done) };
  }
  /* 练习模式结算：只给对错反馈。不写掌握度、错词本、到期计划，仅累计今日练习量 */
  function practiceSettle(sess, cur, ok) {
    if (cur.isRetry) {
      if (!ok) scheduleRetryQuestion(sess, cur);
      cur.retryOk = ok;
      return;
    }
    var k = keyOf(cur.item);
    var st = sess.stat || (sess.stat = {});
    var e = st[k] || (st[k] = { ok: 0, wrong: 0, done: 0, maxEl: 0 });
    var el = elapsedMs(cur.shownAt);
    if (el > (e.maxEl || 0)) e.maxEl = el;
    e.done++;
    if (ok) e.ok++; else {
      e.wrong++;
      if (sess.wrong) sess.wrong.push({ lesson: cur.lesson, w: cur.item, type: cur.type });
      scheduleRetryQuestion(sess, cur);   /* 答错的词本轮稍后再出现，仅限本轮 */
    }
    cur.pro = null;                       /* 练习不显示「本词题型 x/y」进度 */
    bumpToday();                          /* 只计入练习量 */
    saveStore();
  }
  /* ---------- 每课学习位置（翻到第几张） ---------- */
  function posOf(n) { return (store.pos && store.pos[n]) || null; }
  /* 保存当前卡片位置：词条 key 为主，序号为兜底 */
  function savePos() {
    if (state.mode !== 'study' || !state.lesson) return;
    var list = DATA[state.lesson] || [];
    var di = state.deck[state.idx];
    if (!store.pos) store.pos = {};
    /* 位于第一张或无卡时清除该课位置 */
    if (state.idx === 0 || di === undefined || !list[di]) {
      if (store.pos[state.lesson]) { delete store.pos[state.lesson]; saveStore(); }
      return;
    }
    store.pos[state.lesson] = { key: keyOf(list[di]), i: state.idx };
    saveStore();
  }
  function resumeIdx(list) {
    var p = posOf(state.lesson);
    if (!p) return 0;
    if (p.key) {
      for (var i = 0; i < state.deck.length; i++) {
        if (keyOf(list[state.deck[i]]) === p.key) return i;
      }
    }
    if (typeof p.i === 'number' && p.i > 0) return Math.min(p.i, Math.max(0, state.deck.length - 1));
    return 0;
  }
  function allWords() {
    var out = [];
    Object.keys(DATA).forEach(function (k) {
      (DATA[k] || []).forEach(function (w) { out.push({ lesson: +k, w: w }); });
    });
    return out;
  }
  function lessonStats(n) {
    var list = DATA[n] || [], learned = 0, mastered = 0;
    list.forEach(function (w) {
      var lv = lvOf(w);
      if (lv > 0) learned++;
      if (lv >= LV_MAX) mastered++;
    });
    /* pro 与 mastered 同义，保留以兼容调用处 */
    return { total: list.length, learned: learned, mastered: mastered, pro: mastered };
  }
  /* 标日教材与 JLPT 等级映射统计 */
  function jlptStats() {
    var tiers = [
      { level: 'N5', name: '初级上 (1–24课)', from: 1, to: 24, book: 'up' },
      { level: 'N4', name: '初级下 (25–48课)', from: 25, to: 48, book: 'down' },
      { level: 'N3', name: '中级上 (49–64课)', from: 49, to: 64, book: 'mid1' },
      { level: 'N2', name: '中级下 (65–80课)', from: 65, to: 80, book: 'mid2' },
      { level: 'N1', name: '高级 (81–104课)', from: 81, to: 104, book: 'hi1' }
    ];
    return tiers.map(function (t) {
      var total = 0, pro = 0, seen = {};
      for (var n = t.from; n <= t.to; n++) {
        (DATA[n] || []).forEach(function (w) {
          var k = keyOf(w);
          if (seen[k]) return;
          seen[k] = 1;
          total++;
          if (lvOf(w) >= LV_MAX) pro++;
        });
      }
      return {
        level: t.level, name: t.name, book: t.book, from: t.from,
        total: total, pro: pro, pct: total ? Math.round((pro / total) * 100) : 0
      };
    });
  }
  var inRender = false;
  var renderStatsCache = null;
  function globalStats() {
    if (inRender && renderStatsCache) return renderStatsCache;
    var total = 0, learned = 0, mastered = 0, review = 0, dueNow = 0, proDueNow = 0, proGrad = 0, seen = {}, now = Date.now();
    Object.keys(DATA).forEach(function (k) {
      (DATA[k] || []).forEach(function (w) {
        total++;
        var lv = lvOf(w);
        if (lv <= 0) return;
        var key = keyOf(w);
        if (seen[key]) return;   /* 同一词条跨课重复只计一次 */
        seen[key] = 1;
        learned++;
        if (lv >= LV_MAX) {
          mastered++;
          if (isGrad(w)) proGrad++;
          else if (dueOf(w) <= now) proDueNow++;
        } else {
          review++;
          if (dueOf(w) <= now) dueNow++;
        }
      });
    });
    var res = {
      total: total, learned: learned, mastered: mastered, review: review,
      dueNow: dueNow, proDueNow: proDueNow, proGrad: proGrad, allDueNow: dueNow + proDueNow,
      pro: mastered, proSample: Math.min(mastered, PRO_SAMPLE)
    };
    if (inRender) renderStatsCache = res;
    return res;
  }
  /* 排序：已到期优先（逾期越久越前），其次按到期时间；同到期时错误数多者在前 */
  function sortByDueFirst(arr) {
    var now = Date.now();
    arr.sort(function (a, b) {
      var da = dueOf(a.w), db = dueOf(b.w);
      var oa = da <= now ? 0 : 1, ob = db <= now ? 0 : 1;
      if (oa !== ob) return oa - ob;
      if (da !== db) return da - db;
      return errOf(b.w) - errOf(a.w);
    });
    return arr;
  }
  /* 复习范围：选定课次则只扫该课，否则扫全库 */
  function revLessonKeys() {
    var n = state.reviewLesson;
    return (n && DATA[n]) ? [String(n)] : Object.keys(DATA);
  }
  /* 保留首次学习时间，兼容已有学习记录 */
  function learnedAt(prev) { return prev.learnedAt || prev.t || 0; }
  /* 只有在复习中提交答案或卡片判级才记时间，单纯浏览不算复习 */
  function recordReviewTime(w) {
    var m = recOf(w);
    if (state.mode !== 'review' || !m) return;
    m.reviewedAt = Date.now();
  }
  function hasReviewTimeFilters() {
    return state.reviewFrom || state.reviewTo || state.reviewedFrom || state.reviewedTo ||
      state.reviewedTime === 'none' || state.reviewedTime === 'notToday';
  }
  function inReviewTime(w) {
    var m = recOf(w) || {}, t = m.masteredAt || 0, r = m.reviewedAt || 0;
    if ((state.reviewFrom || state.reviewTo) &&
      !(t > 0 && (!state.reviewFrom || t >= state.reviewFrom) && (!state.reviewTo || t <= state.reviewTo))) return false;
    if (state.reviewedTime === 'none') return !r;
    if (state.reviewedTime === 'notToday') return !r || r < state.reviewedFrom;
    return (!state.reviewedFrom && !state.reviewedTo) ||
      (r > 0 && (!state.reviewedFrom || r >= state.reviewedFrom) && (!state.reviewedTo || r <= state.reviewedTo));
  }
  /* 待巩固池：分数 0~2 的词，到期优先，同词条只计一次 */
  function duePoolRaw() {
    var out = [], seen = {};
    revLessonKeys().forEach(function (k) {
      (DATA[k] || []).forEach(function (w, i) {
        if (!inReviewTime(w)) return;
        var key = keyOf(w);
        if (seen[key]) return;
        var lv = lvOf(w);
        if (lv !== 1 && lv !== 2) return;
        seen[key] = 1;
        out.push({ lesson: +k, w: w, i: i, pro: false });
      });
    });
    sortByDueFirst(out);
    return out;
  }
  function duePool() {
    return duePoolRaw();
  }
  /* 掌握复习池：已掌握词按到期优先排序 */
  function proPoolAllRaw() {
    var out = [], seen = {};
    revLessonKeys().forEach(function (k) {
      (DATA[k] || []).forEach(function (w, i) {
        if (!inReviewTime(w)) return;
        var key = keyOf(w);
        if (seen[key]) return;
        if (lvOf(w) >= LV_MAX) { seen[key] = 1; out.push({ lesson: +k, w: w, i: i, pro: true }); }
      });
    });
    sortByDueFirst(out);
    return out;
  }
  function proPoolAll() {
    var raw = proPoolAllRaw();
    /* 自选复习（主动复习）：返回筛选范围内全部词（优先未归档），不受到期和每日上限限制 */
    if (!state.reviewDueOnly) {
      var ungrad = raw.filter(function (c) { return !isGrad(c.w); });
      return ungrad.length ? ungrad : raw;
    }
    /* 今日到期（被动复习）：仅推送已到期且未归档的词，受每日上限控制 */
    var now = Date.now();
    var left = todayRevLeft();
    return raw.filter(function (c) { return !isGrad(c.w) && dueOf(c.w) <= now; }).slice(0, left);
  }
  function proPool() {
    return proPoolAll().slice(0, PRO_SAMPLE);
  }
  /* 复习列表用池：两池取全量（不受 reviewDueOnly 遮蔽，由列表自身筛选条控制） */
  function reviewListPool(scope) {
    var rows = scope === 'pro' ? proPoolAllRaw() : duePoolRaw();
    var sort = state.reviewSort || 'err';
    rows.sort(function (a, b) {
      if (sort === 'lesson') {
        if (a.lesson !== b.lesson) return a.lesson - b.lesson;
        return a.i - b.i;
      }
      if (sort === 'due') {
        var da = dueOf(a.w), db = dueOf(b.w);
        if (da !== db) return da - db;
        return errOf(b.w) - errOf(a.w);
      }
      var ea = errOf(a.w), eb = errOf(b.w);
      if (ea !== eb) return eb - ea;
      return dueOf(a.w) - dueOf(b.w);
    });
    return rows;
  }
  /* 到期文案：相对天数 */
  function dueLabel(ts) {
    if (!ts) return '未安排';
    var d = ts - Date.now();
    if (d <= 0) return '已到期';
    var days = Math.ceil(d / DAY);
    return days <= 1 ? '今天' : days + ' 天后';
  }
  /* 复习队列用池：两池取全量，到期词在前 */
  function poolOf(scope) {
    return scope === 'pro' ? proPool() : duePool();
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  /* 轻提示：升级掌握或降级时显示 */
  var toastTimer = null;
  function toast(msg, kind) {
    var el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.className = 'show' + (kind ? ' ' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = ''; }, 2800);
  }
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  /* ---------- 语音 ---------- */
  var voices = [];
  function loadVoices() {
    if (!('speechSynthesis' in window)) return;
    voices = window.speechSynthesis.getVoices() || [];
  }
  if ('speechSynthesis' in window) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }
  var speechSeq = 0;          /* 递增以打断上一朗读链 */
  function makeUtterance(text, lang, rate) {
    var u = new SpeechSynthesisUtterance(text);
    var l = lang || 'ja-JP';
    u.lang = l;
    u.rate = rate || 0.86;
    var prefix = /^zh/i.test(l) ? /^zh/i : /^ja/i;
    var v = voices.filter(function (x) { return prefix.test(x.lang); })[0];
    if (v) u.voice = v;
    return u;
  }
  function speak(text) {
    if (!('speechSynthesis' in window) || !text) return;
    try {
      speechSeq++;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(makeUtterance(text));
    } catch (e) {}
  }
  /* 连续朗读：按 onend 串行推进；单点发音会打断整条链 */
  function speakList(words) {
    if (!('speechSynthesis' in window) || !words || !words.length) return;
    try {
      var token = ++speechSeq;
      window.speechSynthesis.cancel();
      var i = 0;
      (function next() {
        if (token !== speechSeq || i >= words.length) return;
        var u = makeUtterance(words[i][0]);
        u.onend = function () { i++; if (token === speechSeq) setTimeout(next, 200); };
        u.onerror = u.onend;
        window.speechSynthesis.speak(u);
      })();
    } catch (e) {}
  }

  /* ---------- 盲听连播 / 磨耳朵 ---------- */
  function clearBlindTimer() {
    if (state.blind && state.blind.timer) {
      clearTimeout(state.blind.timer);
      state.blind.timer = null;
    }
  }
  function stopBlind() {
    if (!state.blind) return;
    clearBlindTimer();
    speechSeq++;
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
    state.blind = null;
    renderStage();
  }
  function startBlind(words, title) {
    if (!words || !words.length) { toast('当前没有可连播的词汇'); return; }
    clearBlindTimer();
    speechSeq++;
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
    state.blind = {
      title: title || '磨耳朵盲听',
      words: words.slice(),
      idx: 0,
      phase: 'listen',
      paused: false,
      hideAns: true,
      gapMs: 2500,
      rate: 0.86,
      timer: null,
      token: 0
    };
    renderStage();
    blindRun();
  }
  function blindBarHtml() {
    var b = state.blind;
    if (!b || !b.words.length) return '';
    var w = b.words[b.idx];
    var showAns = !b.hideAns || b.phase === 'reveal';
    var kj = hasKanji(w) ? '<span class="blind-kanji">' + esc(w[1]) + '</span>' : '';
    var body = showAns
      ? '<div class="blind-word"><div class="blind-kana">' + esc(w[0]) + kj + '</div>' +
        '<div class="blind-mean">' + (w[2] ? '[' + esc(w[2]) + '] ' : '') + esc(w[3]) + '</div></div>'
      : '<div class="blind-word"><div class="blind-mask">正在盲听思考中…（按 B 立即查看）</div></div>';
    var gapSec = (b.gapMs / 1000).toFixed(1).replace(/\.0$/, '') + 's';
    var rateLbl = b.rate === 0.86 ? '0.85x' : (b.rate + 'x');
    return '<div class="blind-bar" id="blindBar">' +
      '<div class="blind-top"><span class="blind-title">' + esc(b.title) + '</span>' +
      '<span>' + (b.idx + 1) + ' / ' + b.words.length + '</span></div>' +
      '<div class="blind-body">' + body +
      '<span class="blind-phase ' + (b.phase === 'reveal' ? 'reveal' : '') + '">' +
      (b.paused ? '已暂停' : (b.phase === 'reveal' ? '释义揭晓' : '盲听思考')) + '</span></div>' +
      '<div class="blind-ctls">' +
      '<button class="btn" id="blindPrev" title="上一词 (←)">上一词</button>' +
      '<button class="btn primary" id="blindToggle" title="暂停/继续 (Space)">' + (b.paused ? '继续' : '暂停') + '</button>' +
      '<button class="btn" id="blindNext" title="下一词 (→)">下一词</button>' +
      '<button class="btn" id="blindReplay" title="重读 (S/R)">重读</button>' +
      '<button class="chip ' + (b.hideAns ? 'on' : '') + '" id="blindHide" title="盲听遮罩 (B)">盲听</button>' +
      '<button class="chip" id="blindGap" title="切换思考留白时长">留白 ' + gapSec + '</button>' +
      '<button class="chip" id="blindRate" title="切换语速">语速 ' + rateLbl + '</button>' +
      '<button class="btn blind-close" id="blindClose" title="退出磨耳朵 (Esc)">退出</button>' +
      '</div></div>';
  }
  function patchBlindBar() {
    var el = document.getElementById('blindBar');
    if (!el) return;
    el.outerHTML = blindBarHtml();
  }
  function blindRun() {
    var b = state.blind;
    if (!b || b.paused || !b.words.length) return;
    clearBlindTimer();
    var token = ++b.token;
    var spToken = ++speechSeq;
    b.phase = 'listen';
    patchBlindBar();
    var w = b.words[b.idx];
    var afterSpeak = function () {
      if (!state.blind || state.blind.token !== token || state.blind.paused) return;
      state.blind.timer = setTimeout(function () {
        if (!state.blind || state.blind.token !== token || state.blind.paused) return;
        state.blind.phase = 'reveal';
        patchBlindBar();
        state.blind.timer = setTimeout(function () {
          if (!state.blind || state.blind.token !== token || state.blind.paused) return;
          state.blind.idx = (state.blind.idx + 1) % state.blind.words.length;
          blindRun();
        }, 1600);
      }, b.gapMs);
    };
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        var u = makeUtterance(w[0], 'ja-JP', b.rate);
        u.onend = function () { if (speechSeq === spToken) afterSpeak(); };
        u.onerror = u.onend;
        window.speechSynthesis.speak(u);
        return;
      } catch (e) {}
    }
    afterSpeak();
  }
  function blindJump(d) {
    var b = state.blind;
    if (!b || !b.words.length) return;
    clearBlindTimer();
    b.token++;
    b.idx = (b.idx + d + b.words.length) % b.words.length;
    if (b.paused) {
      b.phase = 'reveal';
      patchBlindBar();
      if ('speechSynthesis' in window) speak(b.words[b.idx][0]);
    } else {
      blindRun();
    }
  }

  /* ---------- 状态 ---------- */
  /* 课次属于哪一册 */
  function bookOfLesson(n) {
    for (var i = 0; i < BOOK_LIST.length; i++) {
      if (n >= BOOK_LIST[i].from && n <= BOOK_LIST[i].to) return BOOK_LIST[i].id;
    }
    return BOOK_LIST[0].id;
  }
  /* 侧栏默认册：优先上次选择，其次按上次学习课次推断 */
  function initBook() {
    var saved = store.book;
    if (saved && BOOK_LIST.some(function (b) { return b.id === saved; })) return saved;
    if (store.last) return bookOfLesson(store.last);
    return BOOK_LIST[0].id;
  }

  var state = {
    book: initBook(),
    lesson: null,
    mode: 'home',
    deck: [],
    idx: 0,
    flipped: false,
    quiz: null,
    query: '',
    reviewScope: 'due',   /* due = 待巩固（不会的）；pro = 掌握复习（会了的） */
    reviewPhase: 'quiz',  /* quiz = 做题检验（默认）；card = 翻卡重看；list = 词条列表 */
    reviewSort: 'err',    /* 列表排序：err 错得多优先 / due 到期最近 / lesson 按课次 */
    reviewFilter: 'all',  /* 列表筛选：all / due 已到期 / err 错 ≥ 2 */
    reviewDueOnly: true,  /* 到期复习默认只练已到期的词 */
    revCapBypass: false,  /* 临时突破今日复习上限 */
    revFiltersOpen: false,/* 课程/时间筛选面板是否展开 */
    quizOptsOpen: false,  /* 测验题型与词数设置面板是否展开 */
    wlReveal: null,       /* 词表遮罩下临时揭示的行号 */
    wlRevealLesson: null, /* 临时揭示所属课次（换课自动失效） */
    homePrefsOpen: false, /* 首页学习偏好设置是否展开 */
    reviewLesson: 0,      /* 课程范围：0 为全部课程，否则为课次 */
    reviewTime: 'all',    /* 最近变为已掌握的时间：all / 10 / 30 / 60 分钟 / today / custom */
    reviewFrom: 0,
    reviewTo: 0,
    reviewedTime: 'all',  /* 最近复习时间，可与掌握时间组合筛选 */
    reviewedFrom: 0,
    reviewedTo: 0,
    rquiz: null,          /* 复习做题会话：{ scope, qs, i, score, proCount, avail } */
    collapsed: {},        /* 词表分组折叠状态：键为「课号|组序」 */
    quizSegs: {},         /* 测验选中的生词表：课号 -> 组序数组；无键 = 全部 */
    cardShownAt: 0,       /* 当前卡片展示时间戳 */
    blind: null,          /* 磨耳朵盲听连播状态 */
    specialTab: 'num',    /* 专项训练子标签：num / scene / kata / conj / confuse */
    numCat: 'all',        /* 数字听写类别：all / num / yen / date / time / counter */
    numLevel: 'auto',     /* 数字听写难度：auto / basic / mid / full */
    numMode: 'input',     /* 数字听写作答方式：input / choice */
    numCur: null,         /* 当前数字听写题目 */
    numStat: { n: 0, ok: 0, streak: 0, totalMs: 0 },
    numWeak: {},          /* 各类错误权重 */
    sceneId: 'konbini',   /* 当前生活场景 ID */
    scenePhase: 'list',   /* 生活场景练法：list / card / quiz */
    sceneDeck: null,
    sceneQuiz: null,
    kataFilter: 'progress',/* 外来语筛选：progress / all / up / mid / hi / unlearned */
    kataPhase: 'quiz',    /* 外来语练法：list / card / quiz */
    kataDeck: null,
    kataQuiz: null,
    conjScope: 'progress',/* 活用变形范围：progress / verb / adj / all */
    conjQuiz: null,
    confuseCat: 'trans',  /* 易混专项：trans（自他动词） / adv（副词与拟声词） */
    advScope: 'progress', /* 副词/拟声词范围：progress / all */
    confusePhase: 'list',
    confuseDeck: null,
    confuseQuiz: null,
    partCat: 'all',       /* 助词填空分类：all / wa_ga / ni_de / wo_ni / other */
    partScope: 'progress',/* 助词填空范围：progress / all */
    partQuiz: null,
    partWeak: {}
  };

  /* ---------- 侧栏 ---------- */
  var lastSidebarLesson = null;   /* 侧栏上次展开的课次，用于判断是否换课 */
  function renderSidebar() {
    var s = globalStats();
    $('#overview').innerHTML =
      '<div class="ov-item pro"><b>' + s.pro + '</b><span>已掌握</span></div>' +
      '<div class="ov-item accent" title="待巩固到期 ' + s.dueNow + ' · 掌握池到期 ' + s.proDueNow + '"><b>' + s.allDueNow + '</b><span>待复习</span></div>' +
      '<div class="ov-item green"><b>' + s.learned + '</b><span>已学过</span></div>' +
      '<div class="ov-item"><b>' + s.total + '</b><span>总词数</span></div>';

    $('#bookTabs').innerHTML = BOOK_LIST.map(function (b) {
      return '<button data-book="' + b.id + '" class="' + (state.book === b.id ? 'on' : '') + '">' + esc(b.name) + '</button>';
    }).join('');

    var book = BOOK_LIST.filter(function (b) { return b.id === state.book; })[0] || BOOK_LIST[0];
    var html = '';
    for (var n = book.from; n <= book.to; n++) {
      var st = lessonStats(n);
      var pct = st.total ? Math.round((st.learned / st.total) * 100) : 0;
      html += '<button class="lesson-item ' + (state.lesson === n ? 'on' : '') + '" data-lesson="' + n + '">' +
        '<span class="no">' + pad2(n) + '</span>' +
        '<span class="meta"><b>' + esc(META[n] || ('第 ' + n + ' 课')) + '</b>' +
        '<i><em style="width:' + pct + '%"></em></i></span>' +
        '<span class="cnt">' + (st.pro ? '<em>' + st.pro + '</em>' : '') + st.total + '</span>' +
        '</button>';
      /* 仅展开当前课的生词表子选项 */
      if (state.lesson === n) html += sidebarSegs(n);
    }
    $('#lessonScroll').innerHTML = html;
    /* 换课时才滚动到可见位置 */
    if (lastSidebarLesson !== state.lesson) {
      lastSidebarLesson = state.lesson;
      var segRow = document.querySelector('#lessonScroll .lesson-segs');
      var onItem = document.querySelector('#lessonScroll .lesson-item.on');
      var tgt = segRow || onItem;
      if (tgt && tgt.scrollIntoView) tgt.scrollIntoView({ block: 'nearest' });
    }
  }

  /* 侧栏生词表子选项：仅有分组数据的课次显示；点一组只看该组，再点回到全部 */
  function sidebarSegs(lesson) {
    var segs = segsOf(lesson);
    if (segs.length < 2) return '';
    var sel = segSel(lesson);
    var h = '<div class="lesson-segs"><b>生词表</b>' +
      '<button data-sseg="all" data-slsn="' + lesson + '" class="' + (sel ? '' : 'on') + '">全部</button>';
    segs.forEach(function (sg, gi) {
      var on = !!sel && sel.indexOf(gi) >= 0;
      h += '<button data-sseg="' + gi + '" data-slsn="' + lesson + '" class="' + (on ? 'on' : '') + '"' +
        ' title="只看 ' + esc(sg.t) + '（' + sg.n + ' 词），再点一次回到全部">' + esc(shortSeg(sg.t)) + '<em>' + sg.n + '</em></button>';
    });
    return h + '</div>';
  }

  /* ---------- 顶栏 ---------- */
  function activeNavId() {
    if (state.mode === 'home') return 'home';
    if (state.mode === 'special') return 'special';
    if (state.mode === 'review') return state.reviewScope === 'pro' ? 'review' : 'weak';
    return 'lesson';
  }
  function renderTopbar() {
    var label = state.lesson ? ('第 ' + state.lesson + ' 课 ' + (META[state.lesson] || '')) : '选择一课开始';
    $('#crumb').innerHTML = state.lesson
      ? '<b>第 ' + state.lesson + ' 课</b><span class="jp">' + esc(META[state.lesson] || '') + '</span>'
      : '<b>' + label + '</b>';

    var curNav = activeNavId();
    var navs = [['home', '首页'], ['lesson', '课程学习'], ['weak', '错词本'], ['review', '到期复习'], ['special', '专项训练']];
    $('#modes').innerHTML = navs.map(function (m) {
      return '<button data-nav="' + m[0] + '" class="' + (curNav === m[0] ? 'on' : '') + '">' + m[1] + '</button>';
    }).join('');
    /* 同步移动端底部导航高亮 */
    var tb = document.getElementById('tabbar');
    if (tb) {
      Array.prototype.forEach.call(tb.children, function (b) {
        if (b.dataset.nav === curNav) b.classList.add('on');
        else b.classList.remove('on');
      });
    }
  }

  /* 课程学习二级子导航：单词卡 / 先看后测 / 测验 / 词表 */
  function lessonSubNav(active) {
    return '<div class="sub-nav">' +
      '<button data-mode="study" class="' + (active === 'study' ? 'on' : '') + '">单词卡</button>' +
      '<button data-mode="loop" class="' + (active === 'loop' ? 'on' : '') + '">先看后测</button>' +
      '<button data-mode="quiz" class="' + (active === 'quiz' ? 'on' : '') + '">测验</button>' +
      '<button data-mode="list" class="' + (active === 'list' ? 'on' : '') + '">词表</button>' +
      '</div>';
  }

  /* ---------- 主区 ---------- */
  function renderStage() {
    var stage = $('#stage');
    var pre = state.blind ? blindBarHtml() : '';
    if (state.query) { stage.innerHTML = pre + viewSearch(); return; }
    if (state.mode === 'study') { stage.innerHTML = pre + lessonSubNav('study') + viewStudy(); return; }
    if (state.mode === 'quiz') { stage.innerHTML = pre + lessonSubNav(state.looping ? 'loop' : 'quiz') + viewQuiz(); return; }
    if (state.mode === 'list') { stage.innerHTML = pre + lessonSubNav('list') + viewList(); return; }
    if (state.mode === 'special') { stage.innerHTML = pre + viewSpecial(); return; }
    if (state.mode === 'review') {
      stage.innerHTML = pre + (state.reviewPhase === 'card' ? viewStudy()
        : (state.reviewPhase === 'list' ? viewReviewList() : viewReviewQuiz()));
      return;
    }
    stage.innerHTML = pre + viewHome();
  }

  /* ---------- 总览 ---------- */
  function viewHome() {
    var s = globalStats();
    var book = BOOK_LIST.filter(function (b) { return b.id === state.book; })[0] || BOOK_LIST[0];
    var heat = '';
    for (var n = book.from; n <= book.to; n++) {
      var st = lessonStats(n);
      var pct = st.total ? st.learned / st.total : 0;
      var cls = 'heat-btn';
      if (pct > 0.95) cls += ' g3 full';
      else if (pct > 0.6) cls += ' g3';
      else if (pct > 0.3) cls += ' g2';
      else if (pct > 0) cls += ' g1';
      heat += '<button class="' + cls + '" data-lesson="' + n + '" title="第' + n + '课 · 点击开始">' +
        '<i style="height:' + Math.round(pct * 100) + '%"></i><span>' + n + '</span></button>';
    }

    var tc = todayCount(), goal = dailyGoal(), stk = streakDays();
    var last = store.last;
    var curLesson = (last && DATA[last]) ? last : 1;
    var curMeta = META[curLesson] ? (' · ' + esc(META[curLesson])) : '';
    var prefOpen = !!state.homePrefsOpen;
    var revLeft = todayRevLeft();
    var revPlan = Math.min(s.proDueNow, revLeft);
    var revSub = s.proDueNow
      ? (revLeft === 0 ? '今日上限已达 · 剩余 ' + s.proDueNow + ' 词待后续分批' : '今日待复习：' + revPlan + ' 词' + (s.proDueNow > revPlan ? '（共 ' + s.proDueNow + ' 到期）' : ''))
      : '今日到期词汇已全部复习';

    return '<div class="home">' +
      '<div class="home-hero"><h2>学习概览</h2></div>' +
      '<div class="kpis">' +
      '<div class="kpi k5"><b>' + s.pro + '</b><span>已掌握</span></div>' +
      '<div class="kpi k3"><b>' + revPlan + '</b><span>今日待复习</span></div>' +
      '<div class="kpi"><b>' + s.review + '</b><span>错词数</span></div>' +
      '<div class="kpi k4"><b>' + tc + '<small> / ' + goal + '</small></b><span>今日练习 · 连续 ' + stk + ' 天</span></div>' +
      '</div>' +
      '<div class="panel task-panel"><h3>今日待办</h3>' +
      '<div class="task-list">' +
      '<div class="task-row">' +
      '<div class="task-info"><b>1. 到期复习</b><span>' + revSub + '</span></div>' +
      (revPlan ? '<button class="btn primary" data-nav="review">开始复习 (' + revPlan + ')</button>'
        : (s.proDueNow ? '<button class="btn" data-nav="review">继续加练</button>' : '<span class="task-done">已完成</span>')) +
      '</div>' +
      '<div class="task-row">' +
      '<div class="task-info"><b>2. 错词强化</b><span>' + (s.review ? '未掌握：' + s.review + ' 词' : '暂无错词') + '</span></div>' +
      (s.review ? '<button class="btn" data-nav="weak">开始练习 (' + s.review + ')</button>' : '<span class="task-done">已完成</span>') +
      '</div>' +
      '<div class="task-row">' +
      '<div class="task-info"><b>3. 课程学习</b><span>当前课次：第 ' + curLesson + ' 课' + curMeta + '</span></div>' +
      '<div class="task-btns"><button class="btn primary" data-lesson="' + curLesson + '" data-mode="loop">先看后测</button>' +
      '<button class="btn" data-lesson="' + curLesson + '" data-mode="study">单词卡</button>' +
      '<button class="btn" data-lesson="' + curLesson + '" data-mode="quiz">测验</button></div>' +
      '</div></div></div>' +
      '<div class="panel"><h3>课程进度<em>' + esc(book.name) + '</em></h3><div class="heat">' + heat + '</div></div>' +
      '<div class="panel"><h3>JLPT 考级映射<em>按已掌握词统计</em></h3><div class="jlpt-list">' +
      jlptStats().map(function (j) {
        return '<button class="jlpt-row" data-jlptbook="' + j.book + '" data-jlptfrom="' + j.from + '">' +
          '<span class="jlpt-lv">' + j.level + '</span>' +
          '<span class="jlpt-name">' + j.name + '</span>' +
          '<span class="jlpt-bar"><em style="width:' + j.pct + '%"></em></span>' +
          '<span class="jlpt-cnt">' + j.pro + '/' + j.total + ' (' + j.pct + '%)</span>' +
          '</button>';
      }).join('') +
      '</div></div>' +
      '<div class="panel">' +
      '<div class="panel-head-row"><h3>偏好设置</h3>' +
      '<button class="chip ' + (prefOpen ? 'on' : '') + '" id="homePrefsToggle">' + (prefOpen ? '收起 ▴' : '展开 ▾') + '</button></div>' +
      (prefOpen ? (
        '<div class="prefs-body">' +
        '<div class="prefs-sec"><b>默认测验题型</b><div class="qtype-grid">' + qtypeCards() + '</div>' +
        '<div class="panel-sub"><em>每轮词数</em>' + qnSeg() + '</div></div>' +
        '<div class="prefs-sec"><b>掌握阈值</b><p class="panel-note">卡片选择「模糊」加 1 分，累计达到阈值后标记为「已掌握」（选择「掌握」可直接达成）。</p>' +
        '<div class="seg" id="proSeg">' + [2, 3, 4].map(function (n) {
          return '<button data-pro="' + n + '" class="' + (proNeed() === n ? 'on' : '') + '">' + n + ' 分掌握</button>';
        }).join('') + '</div></div>' +
        '<div class="prefs-sec"><b>每日练习目标</b>' +
        '<div class="seg" id="goalSeg">' + GOAL_CHOICES.map(function (n) {
          return '<button data-goal="' + n + '" class="' + (goal === n ? 'on' : '') + '">' + n + ' 次 / 天</button>';
        }).join('') + '</div></div>' +
        '<div class="prefs-sec"><b>每日复习上限</b><p class="panel-note">防止积压过多导致复习压力过大，超出部分将在后续天数分批提醒。</p>' +
        '<div class="seg" id="revCapSeg">' + REV_CAP_CHOICES.map(function (n) {
          return '<button data-revcap="' + n + '" class="' + (revCap() === n ? 'on' : '') + '">' + (n ? n + ' 词 / 天' : '不限') + '</button>';
        }).join('') + '</div></div>' +
        '</div>'
      ) : '') +
      '</div>' +
      '</div>';
  }

  /* ---------- 学习 / 复习 ---------- */
  function ensureDeck() {
    var list = DATA[state.lesson] || [];
    if (state.mode === 'review') return;
    var sel = segSel(state.lesson), segs = segsOf(state.lesson);
    var allow = null;
    if (sel) {
      allow = {};
      sel.forEach(function (gi) {
        for (var j = segs[gi].from; j < segs[gi].to; j++) allow[j] = 1;
      });
    }
    var sig = state.lesson + '|' + (store.settings.showPro ? 1 : 0) + '|' + (sel ? sel.join(',') : 'all') + '|' + deckCap();
    if (state.deckSig !== sig) {
      state.deckSig = sig;
      state.deckLesson = state.lesson;
      /* 默认不含已掌握词；选定生词表时仅取所选范围 */
      state.deck = list.map(function (_, i) { return i; }).filter(function (i) {
        if (allow && !allow[i]) return false;
        return store.settings.showPro || lvOf(list[i]) < LV_MAX;
      });
      if (store.settings.shuffle) shuffle(state.deck);
      /* 每组词数：0 为整课 */
      var cap = deckCap();
      if (cap) state.deck = state.deck.slice(0, cap);
      /* 选定生词表时从该范围第一张开始 */
      state.idx = sel ? 0 : resumeIdx(list);
      state.flipped = false;
      savePos();   /* 序号变化后同步保存位置 */
    }
  }
  /* 卡片每组词数：0 为整课 */
  function deckCap() {
    var n = store.settings.studyQn;
    return (n === 0 || n === undefined || n === null) ? 0 : n;
  }
  function deckQnSeg() {
    var cap = deckCap();
    return '<div class="seg qn-seg">' + [10, 20, 0].map(function (n) {
      var on = n === 0 ? !cap : cap === n;
      return '<button data-dqn="' + n + '" class="' + (on ? 'on' : '') + '">' + (n === 0 ? '整课' : n + ' 个') + '</button>';
    }).join('') + '</div>';
  }

  /* 复习统计：选定课次时只统计该课，否则为全局统计 */
  function revStats() {
    if (!state.reviewLesson && !hasReviewTimeFilters()) return globalStats();
    var due = duePoolRaw(), pro = proPoolAllRaw(), now = Date.now();
    var dueNow = due.filter(function (c) { return dueOf(c.w) <= now; }).length;
    var proDueNow = pro.filter(function (c) { return !isGrad(c.w) && dueOf(c.w) <= now; }).length;
    var proGrad = pro.filter(function (c) { return isGrad(c.w); }).length;
    return {
      review: due.length, pro: pro.length, proSample: Math.min(pro.length, PRO_SAMPLE),
      dueNow: dueNow, proDueNow: proDueNow, proGrad: proGrad, allDueNow: dueNow + proDueNow
    };
  }
  /* 课程筛选下拉：按册分组，列出池中有词的课，当前选中课始终保留 */
  function revLessonSelect() {
    var isPro = state.reviewScope === 'pro', cur = state.reviewLesson || 0, seen = {}, total = 0;
    var groups = BOOK_LIST.map(function (b) {
      var opts = '';
      for (var n = b.from; n <= b.to; n++) {
        var cnt = 0;
        (DATA[n] || []).forEach(function (w) {
          var lv = lvOf(w);
          if (isPro ? lv >= LV_MAX : (lv === 1 || lv === 2)) {
            cnt++;
            if (!seen[keyOf(w)]) { seen[keyOf(w)] = 1; total++; }
          }
        });
        if (cnt || n === cur) opts += '<option value="' + n + '"' + (n === cur ? ' selected' : '') + '>第 ' + n + ' 课 · ' + cnt + ' 词</option>';
      }
      return opts ? '<optgroup label="' + esc(b.name) + '">' + opts + '</optgroup>' : '';
    }).join('');
    return '<select class="rev-lesson" id="revLesson" aria-label="复习课程" title="按课程筛选">' +
      '<option value="0"' + (cur ? '' : ' selected') + '>全部课程 · ' + total + ' 词</option>' + groups + '</select>';
  }
  function localDateTime(t) {
    if (!t) return '';
    var d = new Date(t);
    return new Date(t - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }
  function revTimeSelect(reviewed) {
    var prefix = reviewed ? 'revReviewed' : 'revTime', field = reviewed ? 'reviewed' : 'review';
    var label = reviewed ? '最近复习时间' : '掌握时间';
    var options = [['all', '全部时间'], ['10', '最近 10 分钟'], ['30', '最近 30 分钟'],
      ['60', '最近 1 小时'], ['today', reviewed ? '今天复习过' : '今天掌握'], ['custom', '自定义时间范围']];
    if (reviewed) options.splice(1, 0, ['none', '尚无复习记录'], ['notToday', '今天未复习']);
    var html = '<div class="rev-filter"><label class="rev-time-label" title="' + (reviewed
      ? '仅记录复习中答题或卡片判级的时间，旧记录无法还原历史复习时间'
      : '记录最近一次从未掌握变为已掌握的时间，保持掌握不更新时间，旧记录无法还原历史掌握时间') + '">' + label +
      ' <select class="rev-lesson" id="' + prefix + '" aria-label="' + (reviewed ? '复习时间范围' : '掌握时间范围') + '">' + options.map(function (o) {
      return '<option value="' + o[0] + '"' + (state[field + 'Time'] === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
    }).join('') + '</select></label>';
    if (state[field + 'Time'] === 'custom') html += '<form id="' + prefix + 'Form" class="rev-time-form">' +
      '<span class="rev-mode-tip">' + label + '</span>' +
      '<label>从 <input class="rev-lesson" id="' + prefix + 'From" type="datetime-local" required value="' + localDateTime(state[field + 'From']) + '"></label>' +
      '<label>至 <input class="rev-lesson" id="' + prefix + 'To" type="datetime-local" required value="' + localDateTime(state[field + 'To']) + '"></label>' +
      '<button type="submit">应用时间范围</button></form>';
    return html + '</div>';
  }
  function setReviewLesson(n) {
    state.reviewLesson = n;
    resetReviewSession();
  }
  function resetReviewSession() {
    state.reviewDeck = null;
    state.rquiz = null;
    state.reviewFilter = 'all';
    state.idx = 0; state.flipped = false;
    render();
  }

  /* 板块标题头：错词本 / 到期复习各自独立 */
  function revTabs(active) {
    var s = revStats();
    if (active === 'pro') {
      var pTip = s.proDueNow ? ('今日到期 ' + s.proDueNow + ' 词 · 已掌握 ' + s.pro + ' 词') : ('当前无到期 · 已掌握 ' + s.pro + ' 词');
      var dueOn = !!state.reviewDueOnly;
      return '<div class="rev-head-row"><b>复习中心</b><span>' + pTip + '</span></div>' +
        '<div class="sub-nav" style="margin-bottom:16px">' +
        '<button data-revm="due" class="' + (dueOn ? 'on' : '') + '">今日到期（系统提醒）</button>' +
        '<button data-revm="custom" class="' + (!dueOn ? 'on' : '') + '">自选复习（全题型）</button>' +
        '</div>';
    }
    var wTip = s.review ? ('未掌握词汇 ' + s.review + ' 个') : '暂无错词';
    return '<div class="rev-head-row"><b>错词本</b><span>' + wTip + '</span></div>';
  }

  /* 练法栏：测验 / 卡片 / 盲听 / 列表（自选复习自动展开课程与时间筛选） */
  function revModeBar(active) {
    var isPro = state.reviewScope === 'pro';
    var isCustom = isPro && !state.reviewDueOnly;
    var s = revStats();
    var hasF = !!(state.reviewLesson || hasReviewTimeFilters());
    var open = isCustom || state.revFiltersOpen || state.reviewTime === 'custom' || state.reviewedTime === 'custom';
    var filters = open
      ? '<div class="rev-filters" aria-label="筛选">' +
        '<label class="rev-filter rev-time-label">课程' + revLessonSelect() + '</label>' +
        revTimeSelect(false) + revTimeSelect(true) + '</div>'
      : '';
    return '<div class="rev-mode"><div class="rev-actions">' +
      '<button data-rphase="quiz" class="' + (active === 'quiz' ? 'on' : '') + '">' + (isPro ? (isCustom ? '全题型测验' : '复习测验') : '错词测验') + '</button>' +
      '<button data-rphase="card" class="' + (active === 'card' ? 'on' : '') + '">' + (isPro ? '复习卡片' : '错词卡片') + '</button>' +
      '<button id="blindRevBtn" title="盲听连播当前词汇">盲听连播</button>' +
      '<button data-rphase="list" class="' + (active === 'list' ? 'on' : '') + '">' + (isPro ? '已掌握词库 (' + s.pro + ')' : '错词列表') + '</button>' +
      (isCustom || !isPro ? '<button id="revFilterToggle" class="rev-filter-btn ' + (hasF ? 'on' : '') + '">' +
        (hasF ? '筛选中' : '筛选') + (open ? ' ▴' : ' ▾') + '</button>' : '') +
      '</div>' + filters + '</div>';
  }

  /* 空态下仍可切换练法 */
  function emptyModeBar() {
    return revModeBar(state.reviewPhase === 'card' ? 'card' : (state.reviewPhase === 'list' ? 'list' : 'quiz'));
  }

  function viewReviewEmpty(scope) {
    var s = globalStats();
    var rawLen = (scope === 'pro' ? proPoolAllRaw() : duePoolRaw()).length;
    if (scope === 'pro' && state.reviewDueOnly && rawLen > 0) {
      var st = revStats();
      if (st.proDueNow > 0 && todayRevLeft() === 0) {
        return '<div class="review-wrap">' + revTabs(scope) + emptyModeBar() +
          '<div class="empty"><b>今日复习上限（' + revCap() + ' 词）已完成</b>' +
          '<p>剩余 ' + st.proDueNow + ' 个到期词将在后续天数分批提醒，避免一次积压过多。</p>' +
          '<div class="continue-row" style="justify-content:center;margin-top:20px">' +
          '<button class="btn primary" id="revBypassBtn">继续加练一轮</button>' +
          '<button class="btn" data-rphase="list">已掌握词库</button>' +
          '</div></div></div>';
      }
      return '<div class="review-wrap">' + revTabs(scope) + emptyModeBar() +
        '<div class="empty"><b>今日到期词汇已全部复习完成</b>' +
        '<p>当前无到期词，已掌握的 ' + rawLen + ' 个词将在各自周期到达后自动加入复习队列。</p>' +
        '<div class="continue-row" style="justify-content:center;margin-top:20px">' +
        '<button class="btn primary" data-rphase="list">查看已掌握词库</button>' +
        '<button class="btn" id="revAllBtn">提前复习全部 (' + rawLen + ')</button>' +
        '<button class="btn" data-mode="study" data-lesson="' + (state.lesson || 1) + '">课程学习</button>' +
        '</div></div></div>';
    }
    if (state.reviewLesson || hasReviewTimeFilters()) {
      return '<div class="review-wrap">' + revTabs(scope) + emptyModeBar() +
        '<div class="empty"><b>' + (state.reviewLesson ? '第 ' + state.reviewLesson + ' 课' : '') +
        (hasReviewTimeFilters() ? '所选时间范围内' : '') +
        '暂无' + (scope === 'pro' ? '已掌握词汇' : '错词') + '</b>' +
        '<div class="continue-row" style="justify-content:center;margin-top:20px">' +
        (hasReviewTimeFilters() ? '<button class="btn" data-rtime-clear>清除时间筛选</button>' : '') +
        '<button class="btn primary" data-rlesson="0">查看全部课程</button>' +
        '</div></div></div>';
    }
    if (scope === 'pro') {
      return '<div class="review-wrap">' + revTabs('pro') + emptyModeBar() +
        '<div class="empty"><b>暂无已掌握词汇</b><p>在课程学习或测验中掌握的词汇，将在记忆周期到期后自动出现在此处。</p>' +
        '<div class="continue-row" style="justify-content:center;margin-top:20px">' +
        '<button class="btn primary" data-mode="study" data-lesson="' + (state.lesson || 1) + '">课程学习</button>' +
        (s.review ? '<button class="btn" data-nav="weak">错词本 (' + s.review + ')</button>' : '') +
        '</div></div></div>';
    }
    return '<div class="review-wrap">' + revTabs('due') + emptyModeBar() +
      '<div class="empty"><b>暂无错词</b><p>卡片标记为「忘记 / 模糊」或测验答错的词汇，将自动收录至此列表。</p>' +
      '<div class="continue-row" style="justify-content:center;margin-top:20px">' +
      (s.proDueNow ? '<button class="btn primary" data-nav="review">到期复习 (' + s.proDueNow + ')</button>' : '') +
      '<button class="btn" data-mode="study" data-lesson="' + (state.lesson || 1) + '">课程学习</button>' +
      '</div></div></div>';
  }

  /* 动词 / 形容词活用自动推导引擎（返回 null 或 { kind, forms: [{ key, label, val, wrongs }] }） */
  var GODAN_I = { 'う':'い','く':'き','ぐ':'ぎ','す':'し','つ':'ち','ぬ':'に','ぶ':'び','む':'み','る':'り' };
  var GODAN_A = { 'う':'わ','く':'か','ぐ':'が','す':'さ','つ':'た','ぬ':'な','ぶ':'ば','む':'ま','る':'ら' };
  var GODAN_E = { 'う':'え','く':'け','ぐ':'げ','す':'せ','つ':'て','ぬ':'ね','ぶ':'べ','む':'め','る':'れ' };
  function conjugateWord(w) {
    if (!w) return null;
    var k = (w[0] || '').trim(), pos = w[2] || '';
    if (!k) return null;
    /* 去除 ～ / 〜 前缀 */
    k = k.replace(/^[～〜]/, '');
    if (/动1/.test(pos)) {
      var stem = k.slice(0, -1), end = k.slice(-1);
      if (!GODAN_I[end]) return null;
      var masu = stem + GODAN_I[end] + 'ます';
      var nai = (k === 'ある') ? 'ない' : (stem + GODAN_A[end] + 'ない');
      var te, ta, teW = [];
      if (k === 'いく' || k === 'ゆく') {
        te = stem + 'って'; ta = stem + 'った';
        teW = [stem + 'いて', stem + 'いで', stem + 'きて'];
      } else if (end === 'う' || end === 'つ' || end === 'る') {
        te = stem + 'って'; ta = stem + 'った';
        teW = [stem + 'て', stem + 'いて', stem + 'んで'];
      } else if (end === 'む' || end === 'ぶ' || end === 'ぬ') {
        te = stem + 'んで'; ta = stem + 'んだ';
        teW = [stem + 'って', stem + 'いて', stem + 'て'];
      } else if (end === 'く') {
        te = stem + 'いて'; ta = stem + 'いた';
        teW = [stem + 'って', stem + 'いで', stem + 'きて'];
      } else if (end === 'ぐ') {
        te = stem + 'いで'; ta = stem + 'いだ';
        teW = [stem + 'いて', stem + 'って', stem + 'んで'];
      } else {
        te = stem + 'して'; ta = stem + 'した';
        teW = [stem + 'って', stem + 'いて', stem + 'て'];
      }
      var pot = stem + GODAN_E[end] + 'る';
      var ba = stem + GODAN_E[end] + 'ば';
      return {
        kind: '一类动词（五段）',
        forms: [
          { key: 'masu', label: 'ます形', val: masu, wrongs: [stem + 'ます', stem + GODAN_E[end] + 'ます', stem + GODAN_A[end] + 'ます'] },
          { key: 'te', label: 'て形', val: te, wrongs: teW },
          { key: 'nai', label: 'ない形', val: nai, wrongs: [stem + 'ない', stem + GODAN_I[end] + 'ない', stem + GODAN_E[end] + 'ない'] },
          { key: 'ta', label: 'た形', val: ta, wrongs: teW.map(function (x) { return x.replace(/て$/, 'た').replace(/で$/, 'だ'); }) },
          { key: 'pot', label: '可能形', val: pot, wrongs: [stem + 'られる', stem + GODAN_I[end] + 'れる', stem + GODAN_A[end] + 'れる'] },
          { key: 'ba', label: 'ば形', val: ba, wrongs: [stem + 'れば', stem + GODAN_A[end] + 'ば', stem + GODAN_I[end] + 'ば'] }
        ]
      };
    }
    if (/动2/.test(pos)) {
      if (k.slice(-1) !== 'る') return null;
      var s2 = k.slice(0, -1);
      return {
        kind: '二类动词（一段）',
        forms: [
          { key: 'masu', label: 'ます形', val: s2 + 'ます', wrongs: [s2 + 'ります', s2 + 'います', k + 'ます'] },
          { key: 'te', label: 'て形', val: s2 + 'て', wrongs: [s2 + 'って', s2 + 'いで', s2 + 'んで'] },
          { key: 'nai', label: 'ない形', val: s2 + 'ない', wrongs: [s2 + 'らない', s2 + 'わない', k + 'ない'] },
          { key: 'ta', label: 'た形', val: s2 + 'た', wrongs: [s2 + 'った', s2 + 'いだ', s2 + 'んだ'] },
          { key: 'pot', label: '可能形', val: s2 + 'られる', wrongs: [s2 + 'る', s2 + 'れる', s2 + 'せる'] },
          { key: 'ba', label: 'ば形', val: s2 + 'れば', wrongs: [s2 + 'えば', s2 + 'ば', s2 + 'たら'] }
        ]
      };
    }
    if (/动3/.test(pos)) {
      if (k === 'くる' || /くる$/.test(k)) {
        var preK = k.slice(0, -2);
        return {
          kind: '三类动词（カ变）',
          forms: [
            { key: 'masu', label: 'ます形', val: preK + 'きます', wrongs: [preK + 'くます', preK + 'こます', preK + 'くるます'] },
            { key: 'te', label: 'て形', val: preK + 'きて', wrongs: [preK + 'くて', preK + 'こて', preK + 'きって'] },
            { key: 'nai', label: 'ない形', val: preK + 'こない', wrongs: [preK + 'きない', preK + 'くない', preK + 'からない'] },
            { key: 'ta', label: 'た形', val: preK + 'きた', wrongs: [preK + 'くた', preK + 'こた', preK + 'きった'] },
            { key: 'pot', label: '可能形', val: preK + 'こられる', wrongs: [preK + 'きられる', preK + 'くれる', preK + 'くられる'] },
            { key: 'ba', label: 'ば形', val: preK + 'くれば', wrongs: [preK + 'きれば', preK + 'これば', preK + 'けば'] }
          ]
        };
      }
      var preS = /する$/.test(k) ? k.slice(0, -2) : k;
      return {
        kind: '三类动词（サ变）',
        forms: [
          { key: 'masu', label: 'ます形', val: preS + 'します', wrongs: [preS + 'すます', preS + 'さます', preS + 'せます'] },
          { key: 'te', label: 'て形', val: preS + 'して', wrongs: [preS + 'すて', preS + 'しって', preS + 'いて'] },
          { key: 'nai', label: 'ない形', val: preS + 'しない', wrongs: [preS + 'さない', preS + 'すない', preS + 'せない'] },
          { key: 'ta', label: 'た形', val: preS + 'した', wrongs: [preS + 'すた', preS + 'しった', preS + 'いた'] },
          { key: 'pot', label: '可能形', val: preS + 'できる', wrongs: [preS + 'される', preS + 'しられる', preS + 'せる'] },
          { key: 'ba', label: 'ば形', val: preS + 'すれば', wrongs: [preS + 'しれば', preS + 'されば', preS + 'せば'] }
        ]
      };
    }
    if (/形1/.test(pos)) {
      if (k.slice(-1) !== 'い') return null;
      var sA1 = (k === 'いい' || k === 'よい') ? 'よ' : k.slice(0, -1);
      return {
        kind: '一类形容词（い形）',
        forms: [
          { key: 'te', label: 'て形', val: sA1 + 'くて', wrongs: [sA1 + 'いで', sA1 + 'って', sA1 + 'かった'] },
          { key: 'nai', label: '否定形', val: sA1 + 'くない', wrongs: [sA1 + 'じゃない', sA1 + 'いない', sA1 + 'でない'] },
          { key: 'ta', label: '过去形', val: sA1 + 'かった', wrongs: [sA1 + 'いた', sA1 + 'だった', sA1 + 'くった'] },
          { key: 'ba', label: 'ば形', val: sA1 + 'ければ', wrongs: [sA1 + 'いれば', sA1 + 'ならば', sA1 + 'くてば'] }
        ]
      };
    }
    if (/形2/.test(pos)) {
      var sA2 = k.replace(/だ$/, '');
      return {
        kind: '二类形容词（な形）',
        forms: [
          { key: 'te', label: 'て形', val: sA2 + 'で', wrongs: [sA2 + 'くて', sA2 + 'て', sA2 + 'だで'] },
          { key: 'nai', label: '否定形', val: sA2 + 'ではない', wrongs: [sA2 + 'くない', sA2 + 'いない', sA2 + 'だない'] },
          { key: 'ta', label: '过去形', val: sA2 + 'だった', wrongs: [sA2 + 'かった', sA2 + 'でしたっ', sA2 + 'た'] },
          { key: 'ba', label: 'ば形', val: sA2 + 'なら', wrongs: [sA2 + 'ければ', sA2 + 'れば', sA2 + 'でば'] }
        ]
      };
    }
    return null;
  }

  /* 同汉字词族 & 同音词反查 */
  function kanjiButtonsHtml(text) {
    return esc(text).replace(/[\u4e00-\u9fff]/g, function (ch) {
      return '<button type="button" class="kj-char" data-kj="' + ch + '" title="查看包含「' + ch + '」的词族">' + ch + '</button>';
    });
  }
  function findKanjiFamily(ch) {
    var out = [], seen = {};
    Object.keys(DATA).forEach(function (k) {
      (DATA[k] || []).forEach(function (w) {
        if ((w[1] || '').indexOf(ch) < 0) return;
        var key = keyOf(w);
        if (seen[key]) return;
        seen[key] = 1;
        out.push({ lesson: +k, w: w });
      });
    });
    return out;
  }
  function findHomophones(kana, excludeKey) {
    var out = [], seen = {};
    Object.keys(DATA).forEach(function (k) {
      (DATA[k] || []).forEach(function (w) {
        if (w[0] !== kana) return;
        var key = keyOf(w);
        if (key === excludeKey || seen[key]) return;
        seen[key] = 1;
        out.push({ lesson: +k, w: w });
      });
    });
    return out;
  }
  function openLookupModal(title, items) {
    var old = document.getElementById('lookupModal');
    if (old) old.remove();
    var body = items.length
      ? items.slice(0, 60).map(function (x) {
          var w = x.w, kj = hasKanji(w);
          return '<div class="wl-row" data-luk="' + esc(w[0]) + '">' +
            '<span class="wl-idx">' + x.lesson + '</span>' +
            '<span class="wl-main"><span class="wl-kana">' + esc(w[0]) + (kj ? '<em>' + esc(w[1]) + '</em>' : '') + '</span>' +
            '<div class="wl-mean">' + esc(w[3]) + '</div></span>' +
            '<span class="wl-pos">' + esc(w[2] || '') + '</span></div>';
        }).join('')
      : '<div class="empty" style="padding:28px"><b>暂无其他匹配词条</b></div>';
    var div = document.createElement('div');
    div.id = 'lookupModal';
    div.className = 'lu-scrim';
    div.innerHTML = '<div class="lu-dialog" role="dialog" aria-modal="true">' +
      '<div class="lu-head"><b>' + esc(title) + '（' + items.length + '）</b>' +
      '<button class="btn" id="luCloseBtn">关闭</button></div>' +
      '<div class="lu-body word-list">' + body + '</div></div>';
    document.body.appendChild(div);
  }

  /* 卡片正反面：viewStudy 首屏与翻卡局部更新共用 */
  function cardFacesHTML(cur) {
    var w = cur.w;
    var isReview = state.mode === 'review';
    var srcTag = isReview ? '<span class="src-tag">' + esc(originLabel(cur.lesson, w)) + '</span>' : '';
    var hideKanji = store.settings.hideKanji;
    var hasKanji = w[1] && w[1] !== w[0];
    var curOk = okOf(w);
    var need = proNeed();
    /* 长词降字号：假名 ≥16 / ≥11 字，表记 ≥10 字 */
    var kanaLen = (w[0] || '').length;
    var kanaCls = kanaLen >= 16 ? ' len-16' : (kanaLen >= 11 ? ' len-11' : '');
    var kanjiCls = (w[1] || '').length >= 10 ? ' len-10' : '';
    var conj = conjugateWord(w);
    var conjHtml = conj ? '<div class="conj-box"><div class="conj-title">' + esc(conj.kind) + '</div><div class="conj-grid">' +
      conj.forms.map(function (f) { return '<span><em>' + esc(f.label) + '</em><b>' + esc(f.val) + '</b></span>'; }).join('') +
      '</div></div>' : '';
    var homos = findHomophones(w[0], keyOf(w));
    var homoBtn = homos.length ? '<button type="button" class="chip lu-btn" data-homok="' + esc(w[0]) + '" data-homoex="' + esc(keyOf(w)) + '">同音词 (' + homos.length + ')</button>' : '';
    return '<div class="face front">' +
      '<span class="pos-tag">' + esc(w[2] || '') + '</span>' +
      srcTag +
      (cur.pro ? '<span class="pro-flag">到期复习</span>' : '') +
      '<button class="speak-fab" id="speakFab" title="发音">♪</button>' +
      '<div class="kana' + kanaCls + '">' + esc(w[0]) + '</div>' +
      (hasKanji ? '<div class="kanji ' + (hideKanji ? 'hidden' : '') + kanjiCls + '">' + esc(w[1]) + '</div>' : '') +
      '<div class="hintline">点击卡片查看释义</div>' +
      '</div>' +
      '<div class="face back">' +
      '<span class="pos-tag">' + esc(w[2] || '') + '</span>' +
      srcTag +
      (cur.pro ? '<span class="pro-flag">到期复习</span>' : '') +
      '<div class="mean">' + esc(w[3]) + '</div>' +
      '<div class="mean-sub">' + esc(w[0]) + (hasKanji ? ' · ' + kanjiButtonsHtml(w[1]) : '') + homoBtn + '</div>' +
      conjHtml +
      (curOk ? '<div class="pro-track">掌握度 ' + curOk + ' / ' + need + (curOk >= need ? ' · 已掌握' : ' · 再 ' + (need - curOk) + ' 分掌握') + '</div>' : '') +
      '</div>';
  }

  /* 翻卡 / 判级只替换卡片内容与进度，不重建舞台 */
  function patchStudy() {
    var stage = $('#stage');
    var card = $('#theCard');
    if (!stage || !card) return false;
    var isReview = state.mode === 'review';
    var cards = isReview ? (state.reviewDeck || []) : (state.deck || []);
    var cur;
    if (isReview) {
      cur = cards[state.idx] || null;
    } else {
      var list = DATA[state.lesson] || [];
      var di = cards[state.idx];
      cur = di === undefined ? null : { lesson: state.lesson, w: list[di], i: di, pro: false };
    }
    if (!cur || !cur.w) return false;         /* 已走完，交给全量渲染 */

    card.classList.remove('flipped', 'card-out-next', 'card-out-prev');
    card.innerHTML = cardFacesHTML(cur);
    card.classList.add('card-in');
    setTimeout(function () { card.classList.remove('card-in'); }, 260);

    var n = cards.length;
    var cnt = stage.querySelector('[data-k="count"]');
    if (cnt) {
      cnt.textContent = (state.idx + 1) + ' / ' + n + (isReview ? '' : studyProHint(state.lesson));
    }
    var bar = stage.querySelector('[data-k="bar"]');
    if (bar) bar.style.width = Math.round((state.idx / n) * 100) + '%';
    var prev = $('#prevBtn');
    if (prev) prev.disabled = state.idx === 0;
    var rb = $('#restartBtn');
    if (rb) {
      if (state.idx > 0) rb.removeAttribute('hidden');
      else rb.setAttribute('hidden', '');
    }
    var j1 = stage.querySelector('[data-k="j1"]');
    if (j1 && j1.firstChild) j1.firstChild.nodeValue = '忘记';
    var j3 = stage.querySelector('[data-k="j3"]');
    if (j3 && j3.firstChild) j3.firstChild.nodeValue = '掌握';
    return true;
  }

  /* 翻卡轻量渲染；失败则整页渲染 */
  function renderCard(withSidebar) {
    state.cardShownAt = Date.now();
    if (patchStudy()) {
      if (withSidebar) renderSidebar();
      autoSpeak();
    } else {
      render();
    }
  }

  function studyProHint(lesson) {
    var pro = 0;
    segWords(lesson, segSel(lesson)).forEach(function (w) {
      if (lvOf(w) >= LV_MAX) pro++;
    });
    if (!pro) return '';
    return store.settings.showPro ? '（含 ' + pro + ' 词已掌握）' : '（' + pro + ' 词掌握被移出）';
  }

  function viewStudy() {
    var isReview = state.mode === 'review';
    if (!state.lesson && !isReview) {
      return '<div class="empty"><b>未选择课次</b><p>课次可在左侧课程列表或首页「课程进度」中选择。</p></div>';
    }
    var isPro = isReview && state.reviewScope === 'pro';
    var cards;

    if (isReview) {
      var scope = isPro ? 'pro' : 'due';
      /* 复习类型变化时重建队列 */
      if (state.reviewDeck && state.reviewDeckScope !== scope) state.reviewDeck = null;

      if (state.reviewDeck && state.reviewDeck.length && state.idx >= state.reviewDeck.length) {
        /* 本轮已走完，显示完成页 */
        cards = state.reviewDeck;
      } else {
        var pool = poolOf(scope);
        if (!pool.length) return viewReviewEmpty(scope);
        if (!state.reviewDeck) {
          /* 不打乱，保持到期优先顺序 */
          state.reviewDeck = pool.slice();
          state.reviewDeckScope = scope;
          state.idx = 0;
          state.flipped = false;
        }
        cards = state.reviewDeck;
      }
    } else {
      ensureDeck();
      var list = DATA[state.lesson] || [];
      if (!list.length) {
        return '<div class="empty"><b>本课暂无词表</b><p>第 ' + state.lesson + ' 课的数据尚未抓取，可在 data.js 中补充后刷新页面。</p></div>';
      }
      cards = state.deck.map(function (i) { return { lesson: state.lesson, w: list[i], i: i, pro: false }; });
      if (!cards.length) {
        var selNow = segSel(state.lesson);
        var baseN = segWords(state.lesson, selNow).length;
        return '<div class="empty"><b>' + (selNow ? '所选生词表已全部掌握' : '本课已全部掌握') + '</b><p>' +
          (selNow ? '所选生词表共 ' : '第 ' + state.lesson + ' 课的 ') + baseN + ' 个词均已掌握，不再出现在单词卡学习中。<br>到期后将自动加入「到期复习」。</p>' +
          '<div class="continue-row" style="justify-content:center;margin-top:20px">' +
          '<button class="btn primary" data-nav="review">到期复习</button>' +
          '<button class="btn" id="showProBtn">浏览' + (selNow ? '所选范围' : '本课') + '</button>' +
          '</div></div>';
      }
    }

    if (state.idx >= cards.length) return viewDone(cards.length, isReview);

    var cur = cards[state.idx];
    if (!state.cardShownAt) state.cardShownAt = Date.now();
    var pct = Math.round((state.idx / cards.length) * 100);
    var hideKanji = store.settings.hideKanji;

    var head = isReview
      ? '<div class="study-head"><div class="prog"><div class="prog-top"><b>' + (isPro ? '复习卡片' : '错词卡片') + '</b><span data-k="count">' + (state.idx + 1) + ' / ' + cards.length + '</span></div>'
      : '<div class="study-head"><div class="prog"><div class="prog-top"><b>第 ' + state.lesson + ' 课 · ' + esc(META[state.lesson] || '') + '</b><span data-k="count">' + (state.idx + 1) + ' / ' + cards.length +
        studyProHint(state.lesson) + '</span></div>';

    head += '<div class="track"><em data-k="bar" style="width:' + pct + '%"></em></div></div>' +
      '<div class="toggles">' +
      (isReview ? (isPro ? '<button class="chip" id="gradCurBtn" title="不再主动提醒，可在已掌握词库手动恢复 (G)">熟词归档</button>' : '') : '<button class="chip ' + (store.settings.shuffle ? 'on' : '') + '" id="shuffleBtn">随机顺序</button>') +
      '<button class="chip ' + (hideKanji ? 'on' : '') + '" id="hideBtn">隐藏汉字</button>' +
      (store.settings.showPro ? '<button class="chip on" id="proToggle">显示已掌握</button>' : '') +
      (!isReview ? '<button class="chip" id="restartBtn" title="回到第 1 张"' + (state.idx > 0 ? '' : ' hidden') + '>从头</button>' : '') +
      '</div></div>';

    var segBar = (!isReview && segsOf(state.lesson).length) ? segChips(state.lesson) : '';
    var deckBar = (!isReview && cards.length > 1)
      ? '<div class="deck-bar"><span class="deck-lbl">每组</span>' + deckQnSeg() +
        '<button class="btn" id="deckQuizBtn">测这批 ' + cards.length + ' 个</button></div>'
      : '';
    return '<div class="study">' + (isReview ? revTabs(isPro ? 'pro' : 'due') + revModeBar('card') : '') + segBar + head + deckBar +
      '<div class="card-scene">' +
      '<button class="arrow card-nav prev" id="prevBtn"' + (state.idx === 0 ? ' disabled' : '') + '>‹</button>' +
      '<div class="card ' + (state.flipped ? 'flipped' : '') + '" id="theCard">' +
      cardFacesHTML(cur) +
      '</div>' +
      '<button class="arrow card-nav next" id="nextBtn">›</button>' +
      '</div>' +
      '<div class="judge">' +
      '<button class="j1" data-lv="1" data-k="j1">忘记<small>1</small></button>' +
      '<button class="j2" data-lv="2">模糊<small>2</small></button>' +
      '<button class="j3" data-lv="3" data-k="j3">掌握<small>3</small></button>' +
      '</div>' +
      '<div class="kbd-hint"><kbd>空格</kbd>/<kbd>F</kbd> 翻转 · <kbd>←</kbd><kbd>→</kbd> 切换 · <kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> 标记 · <kbd>S</kbd>/<kbd>R</kbd> 发音</div>' +
      '</div>';
  }

  function viewDone(n, isReview) {
    var st = state.lesson ? lessonStats(state.lesson) : { mastered: 0, total: 0, pro: 0 };
    var isPro = isReview && state.reviewScope === 'pro';
    var s = globalStats();
    var otherBtn = isPro
      ? (s.review ? '<button class="btn" data-nav="weak">错词本 (' + s.review + ')</button>' : '')
      : (s.proDueNow ? '<button class="btn" data-nav="review">到期复习 (' + s.proDueNow + ')</button>' : '');
    return '<div class="result">' +
      '<div class="score">' + n + '<small> / 张</small></div>' +
      '<p>' + (isPro ? '本轮复习卡片已完成' : isReview ? '本轮错词卡片已完成' : '第 ' + state.lesson + ' 课已学习一轮') +
      (isReview ? '' : '，本课已掌握 ' + st.mastered + ' / ' + st.total) + '</p>' +
      '<div class="continue-row" style="justify-content:center;margin-top:22px">' +
      '<button class="btn primary" id="againBtn">再来一轮</button>' +
      (isReview ? '' : '<button class="btn" data-mode="quiz" data-lesson="' + state.lesson + '">本课测验</button>' +
        '<button class="btn" data-lesson="' + Math.min(state.lesson + 1, MAX_LESSON) + '" data-mode="study">下一课</button>') +
      otherBtn +
      '</div></div>';
  }

  /* ---------- 复习做题 ---------- */
  /* 中文释义拆分与语义冲突检测：防止同题出现近义/重叠释义的选项 */
  var DEF_SYNONYMS = [
    [/打搅/g, '打扰'],
    [/失敬/g, '失礼'],
    [/不礼貌/g, '失礼'],
    [/不好意思/g, '对不起'],
    [/抱歉/g, '对不起'],
    [/非常感谢/g, '感谢'],
    [/多谢/g, '感谢'],
    [/谢谢/g, '感谢']
  ];
  function defSegments(defStr) {
    var s = String(defStr || '')
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/[～~…・･\s　]/g, '');
    for (var i = 0; i < DEF_SYNONYMS.length; i++) {
      s = s.replace(DEF_SYNONYMS[i][0], DEF_SYNONYMS[i][1]);
    }
    var parts = s.split(/[，,、；;\/／]/), out = [];
    for (var j = 0; j < parts.length; j++) {
      var p = parts[j].replace(/[了着过的地得啊呀吧呢吗]+$/g, '');
      if (p) out.push(p);
    }
    return out;
  }
  function defsConflict(segsA, segsB) {
    if (!segsA || !segsB || !segsA.length || !segsB.length) return false;
    for (var i = 0; i < segsA.length; i++) {
      var a = segsA[i];
      for (var j = 0; j < segsB.length; j++) {
        var b = segsB[j];
        if (a === b) return true;
        if (a.length >= 2 && b.length >= 2 && (a.indexOf(b) >= 0 || b.indexOf(a) >= 0)) return true;
      }
    }
    return false;
  }
  /* 全库词池：复习跨课出题，干扰项从这里取 */
  var allWordCache = null;
  var allWordEntryCache = null;
  var wordLessonMap = null;
  var wordMetaMap = null;
  function buildWordMeta(w, lesson) {
    var k = w[0] || '';
    var hasK = hasKanji(w);
    var kStr = w[1] || '';
    var kChars = hasK ? (kStr.match(/[\u4e00-\u9fff]/g) || null) : null;
    return {
      w: w,
      key: keyOf(w),
      lesson: lesson || 0,
      k: k,
      kLen: k.length,
      kFirst: k ? k[0] : '',
      kLast: k.length > 1 ? k[k.length - 1] : '',
      base: kanaBase(k),
      skel: kanaSkeleton(k),
      pos: posClass(w[2]),
      hasK: hasK,
      kanji: kChars,
      kanjiStr: kChars ? kChars.join('') : '',
      kanjiLen: kStr.length,
      defSegs: defSegments(w[3])
    };
  }
  function wordMetaOf(w, lesson) {
    if (wordMetaMap) {
      var m = wordMetaMap.get(w);
      if (m) return m;
    }
    return buildWordMeta(w, lesson);
  }
  function allWordEntries() {
    if (!allWordEntryCache) {
      allWordEntryCache = allWords();
      wordLessonMap = new Map();
      wordMetaMap = new Map();
      for (var i = 0; i < allWordEntryCache.length; i++) {
        var x = allWordEntryCache[i];
        wordLessonMap.set(x.w, x.lesson);
        var m = buildWordMeta(x.w, x.lesson);
        x.meta = m;
        wordMetaMap.set(x.w, m);
      }
    }
    return allWordEntryCache;
  }
  function allWordsFlat() {
    if (!allWordCache) allWordCache = allWordEntries().map(function (x) { return x.w; });
    return allWordCache;
  }
  /* 词性归类：动词 / 形容词 / 名词（含代词、サ变名词）/ 其余保持原词性 */
  function posClass(p) {
    p = p || '';
    if (p.charAt(0) === '动') return 'v';
    if (p.indexOf('形') >= 0) return 'a';
    if (p.charAt(0) === '名' || p === '代') return 'n';
    return p;
  }
  /* 假名音近基形：清浊/半浊音归一、移除长音/促音/小假名，用于识别易混读音 */
  var KANA_DAKU_MAP = {
    'が':'か','ぎ':'き','ぐ':'く','げ':'け','ご':'こ',
    'ざ':'さ','じ':'し','ず':'す','ぜ':'せ','ぞ':'そ',
    'だ':'た','ぢ':'ち','づ':'つ','で':'て','ど':'と',
    'ば':'は','び':'ひ','ぶ':'ふ','べ':'へ','ぼ':'ほ',
    'ぱ':'は','ぴ':'ひ','ぷ':'ふ','ぺ':'へ','ぽ':'ほ',
    'ガ':'カ','ギ':'キ','グ':'ク','ゲ':'ケ','ゴ':'コ',
    'ザ':'サ','ジ':'シ','ズ':'ス','ゼ':'セ','ゾ':'ソ',
    'ダ':'タ','ヂ':'チ','ヅ':'ツ','デ':'テ','ド':'ト',
    'バ':'ハ','ビ':'ヒ','ブ':'フ','ベ':'ヘ','ボ':'ホ',
    'パ':'ハ','ピ':'ヒ','プ':'フ','ペ':'ヘ','ポ':'ホ',
    'ヴ':'ウ'
  };
  var KANA_VOWEL_ROW = {
    'あ':'あ','か':'あ','さ':'あ','た':'あ','な':'あ','は':'あ','ま':'あ','や':'あ','ら':'あ','わ':'あ',
    'い':'い','き':'い','し':'い','ち':'い','に':'い','ひ':'い','み':'い','り':'い',
    'う':'う','く':'う','す':'う','つ':'う','ぬ':'う','ふ':'う','む':'う','ゆ':'う','る':'う',
    'え':'え','け':'え','せ':'え','て':'え','ね':'え','へ':'え','め':'え','れ':'え',
    'お':'お','こ':'お','そ':'お','と':'お','の':'お','ほ':'お','も':'お','よ':'お','ろ':'お','を':'お'
  };
  function kanaBase(s) {
    return (s || '').replace(/[ーっッゃゅょぁぃぅぇぉャュョァィゥェォ]/g, '').replace(/./g, function (ch) {
      return KANA_DAKU_MAP[ch] || ch;
    });
  }
  /* 进一步折叠平假名长音（如 おばあさん → おばさん、こうこう → ここ、せんせい → せんせ） */
  function kanaSkeleton(s) {
    var b = kanaBase(s), out = '';
    for (var i = 0; i < b.length; i++) {
      var ch = b[i], prev = out ? out[out.length - 1] : '';
      var pv = KANA_VOWEL_ROW[prev] || '';
      if (i > 0 && ((ch === pv) || (ch === 'う' && (pv === 'お' || pv === 'う')) || (ch === 'い' && (pv === 'え' || pv === 'い')))) {
        continue;
      }
      out += ch;
    }
    return out;
  }
  function kanjiOverlap(a, b) {
    var ma = (a || '').match(/[\u4e00-\u9fff]/g);
    var mb = (b || '').match(/[\u4e00-\u9fff]/g);
    if (!ma || !mb) return 0;
    var hit = 0;
    ma.forEach(function (ch) { if (mb.indexOf(ch) >= 0) hit++; });
    return hit;
  }
  /* 干扰项混淆度打分：越高越容易混淆（清浊/长短/促音/拗音、同长度、同首尾、同汉字、同词性、同课） */
  function confuseScoreMeta(m1, m2, isKji, l1, l2) {
    var score = 0;
    if (m1.kLen === m2.kLen) score += 14;
    else if (m1.kLen - m2.kLen === 1 || m2.kLen - m1.kLen === 1) score += 7;
    if (m1.kFirst && m1.kFirst === m2.kFirst) score += 16;
    if (m1.kLast && m1.kLast === m2.kLast) score += 8;
    if (m1.base && m1.base === m2.base) score += 45;
    else if (m1.skel && m1.skel === m2.skel) score += 42;
    if (m1.pos === m2.pos) score += 10;
    if (l1 && l2 && l1 === l2) score += 18;
    if (isKji || (m1.hasK && m2.hasK)) {
      var ma = m1.kanji, mb = m2.kanji;
      if (ma && mb) {
        var hit = 0;
        for (var j = 0; j < ma.length; j++) {
          if (mb.indexOf(ma[j]) >= 0) hit++;
        }
        if (hit > 0) score += hit * 35;
      }
      if (m1.kanjiLen === m2.kanjiLen) score += 8;
    }
    return score;
  }
  function sortByConfuse(list, item, type, itemLesson) {
    if (list.length <= 1) return list.slice();
    allWordEntries();
    var m1 = wordMetaOf(item, itemLesson || 0);
    var l1 = itemLesson || m1.lesson;
    var isKji = type === 'kji';
    var scored = shuffle(list.slice()).map(function (w) {
      var m2 = wordMetaOf(w, 0);
      return { w: w, s: confuseScoreMeta(m1, m2, isKji, l1, m2.lesson) };
    });
    scored.sort(function (a, b) { return b.s - a.s; });
    return scored.map(function (x) { return x.w; });
  }

  function distractorWords(item, type, itemLesson) {
    var entries = allWordEntries();
    var m1 = wordMetaOf(item, itemLesson || 0);
    var l1 = itemLesson || m1.lesson;
    var marks = store.marks;
    var r1 = marks[m1.key];
    var seen = !!(r1 && r1.lv > 0);
    var isKji = type === 'kji';
    var isSemantic = (type !== 'kji' && type !== 'k2y');
    var itemDef = item[3], itemK = item[0], itemKanji = item[1], itemHasK = m1.hasK;
    /* 高分桶 (>=20) 与中分桶 (1..19) 分层收集，避免对全库 7500+ 词排序 */
    var high = [], mid = [], low = [];
    for (var i = 0; i < entries.length; i++) {
      var m2 = entries[i].meta, w = m2.w;
      if (w === item) continue;
      if (w[3] === itemDef) continue;   /* 释义相同则两项皆对 */
      if (w[0] === itemK) continue;   /* 读音相同 */
      if (itemHasK && w[1] === itemKanji) continue;   /* 表记相同 */
      if (isSemantic) {
        if (defsConflict(m1.defSegs, m2.defSegs)) continue;
        if (m1.kanjiStr && m2.kanjiStr && m1.kanjiStr.length >= 2 && m1.kanjiStr === m2.kanjiStr) continue;
      }
      var sc = confuseScoreMeta(m1, m2, isKji, l1, m2.lesson);
      var rm = marks[m2.key];
      if ((!!(rm && rm.lv > 0)) === seen) sc += 12;
      if (sc >= 20) high.push({ w: w, s: sc + Math.random() * 4 });
      else if (sc > 0) mid.push({ w: w, s: sc + Math.random() * 4 });
      else low.push(w);
    }
    var pool;
    if (high.length >= 100) {
      high.sort(function (a, b) { return b.s - a.s; });
      pool = high;
    } else if (high.length + mid.length >= 80) {
      pool = high.concat(mid);
      pool.sort(function (a, b) { return b.s - a.s; });
    } else {
      pool = high.concat(mid);
      pool.sort(function (a, b) { return b.s - a.s; });
      var need = 80 - pool.length;
      if (need > 0 && low.length) {
        for (var k = 0; k < need && low.length; k++) {
          var idx = Math.floor(Math.random() * low.length);
          pool.push({ w: low[idx], s: 0 });
          low[idx] = low[low.length - 1];
          low.pop();
        }
      }
    }
    return pool.slice(0, 80).map(function (x) { return x.w; });
  }

  function buildReviewQuiz(scope, customCards, prePool) {
    var candidates = customCards ? customCards.slice() : (prePool || (scope === 'pro' ? proPoolAll() : duePool()));
    var pool = candidates; /* 做题按所选词数取词，不使用翻卡的抽样上限 */
    if (!pool.length) return { scope: scope, qs: [], i: 0, score: 0, proCount: 0, avail: [], wrong: [], fixed: false, stat: {}, total: {} };
    /* 先截取候选词，再打乱 */
    var cards = shuffle(pool.slice(0, quizQn(pool.length)));
    var words = cards.map(function (c) { return c.w; });
    var avTypes = availTypesByWords(words);   /* 词池可用题型（供开关显示） */
    var types = activeTypesByWords(words);    /* 本次出题题型（受开关限制） */
    var lessonMap = {};
    cards.forEach(function (c) { lessonMap[keyOf(c.w)] = c.lesson; });

    /* 仅被动「今日到期」模式每词抽 1 题快速唤醒；主动「自选复习」与列表测验按勾选题型完整出题 */
    var onePerWord = (scope === 'pro' && !customCards && state.reviewDueOnly);
    var qs = composeQuiz(words, types, distractorWords, function (w) {
      return lessonMap[keyOf(w)] || state.lesson || 1;
    }, onePerWord);

    spokenKey = '';
    return {
      scope: scope, qs: qs, i: 0, score: 0, proCount: 0, matchedCount: candidates.length,
      avail: avTypes.map(function (t) { return t.id; }), wrong: [], fixed: false,
      stat: {}, total: wordTotals(qs)
    };
  }

  /* 掌握复习答对：保持掌握，按 step 推进间隔（结合响应时长与连续秒答） */
  function keepPro(w, elapsed) {
    var prev = recOf(w) || {};
    var el = elapsed || 0;
    var isFast = el > 0 && el <= 2500;
    var isSlow = el >= 7000;
    var err = Math.max(0, (prev.err || 0) - 1);
    var fast = isFast ? (prev.fast || 0) + 1 : 0;
    var step = proStepAfterOk(prev, isSlow);
    if (!isSlow && err === 0 && fast >= 2) {
      step = step + 1;
    }
    var grad = step > INTERVALS.length;
    if (grad) step = INTERVALS.length;
    var factor = intervalFactor(err, isSlow ? el : 0);
    store.marks[keyOf(w)] = {
      learnedAt: learnedAt(prev) || Date.now(),
      masteredAt: prev.masteredAt || 0,
      reviewedAt: prev.reviewedAt || 0,
      lv: LV_MAX, t: Date.now(), ok: proNeed(), step: step,
      err: err, fast: fast, grad: grad, due: grad ? 0 : dueAfter(LV_MAX, step, factor), od: prev.od || ''
    };
    bumpToday(true);
    saveStore();
    return grad;
  }
  /* 掌握复习答错：打回待巩固，err +1，连续秒答归零 */
  function demoteFromPro(w) {
    var prev = recOf(w) || {};
    store.marks[keyOf(w)] = {
      learnedAt: learnedAt(prev) || Date.now(),
      masteredAt: prev.masteredAt || 0,
      reviewedAt: prev.reviewedAt || 0,
      lv: 1, t: Date.now(), ok: 0, step: lapseStep(prev),
      err: (prev.err || 0) + 1, fast: 0, grad: false, due: dueAfter(1, 0), od: prev.od || ''
    };
    bumpToday(state.mode === 'review');
    saveStore();
    toast('「' + w[0] + '」已收入错词本', 'back');
  }
  /* 掌握复习按词结算：首次答错即打回待巩固并安排轮内重现；全部题型答对且仍为掌握态时推进一次间隔 */
  function proSettle(sess, cur, ok) {
    recordReviewTime(cur.item);
    if (cur.isRetry) {
      if (!ok) scheduleRetryQuestion(sess, cur);
      else { decErr(cur.item); bumpToday(); saveStore(); }
      cur.retryOk = ok;
      return;
    }
    var k = keyOf(cur.item);
    var st = sess.stat || (sess.stat = {});
    var e = st[k] || (st[k] = { ok: 0, wrong: 0, done: 0, maxEl: 0 });
    var el = elapsedMs(cur.shownAt);
    if (el > (e.maxEl || 0)) e.maxEl = el;
    e.done++;
    if (ok) e.ok++; else e.wrong++;
    var total = (sess.total && sess.total[k]) || e.done;
    var left = Math.max(0, total - e.done), kept = false, grad = false;
    if (!ok && e.wrong === 1) {
      if (isPro(cur.item)) demoteFromPro(cur.item); else markQuizWrong(cur.item);
    } else if (ok && !left && !e.wrong && isPro(cur.item)) {
      grad = keepPro(cur.item, e.maxEl || el); kept = true; cur.note = grad ? '已归档' : '掌握';
    } else {
      if (ok) decErr(cur.item);
      bumpToday();          /* 其余题仅计练习量 */
      saveStore();
    }
    if (!ok) {
      if (sess.wrong) sess.wrong.push({ lesson: cur.lesson, w: cur.item, type: cur.type });
      scheduleRetryQuestion(sess, cur);
    }
    cur.proRev = { kept: kept, grad: grad, left: left, failed: e.wrong > 0 };
  }

  function reviewPick(pi) {
    var q = state.rquiz;
    if (!q) return;
    var cur = ensureQuestion(q.qs[q.i]);
    if (!cur || (cur.picked !== null && cur.picked !== undefined)) return;
    cur.picked = pi;
    cur.correct = (pi === cur.answer);
    if (cur.correct) {
      q.score++;
      if (q.scope === 'pro') proSettle(q, cur, true);
      else quizSettle(q, cur, true);
    } else if (q.scope === 'pro') {
      proSettle(q, cur, false);
    } else {
      quizSettle(q, cur, false);
    }
    render();
  }

  function viewReviewQuiz() {
    var scope = state.reviewScope === 'pro' ? 'pro' : 'due';
    /* 池空且无进行中会话时显示空态 */
    if (!state.rquiz || (!state.rquiz.fixed && state.rquiz.scope !== scope)) {
      var initPool = scope === 'pro' ? proPoolAll() : duePool();
      if (!initPool.length) return viewReviewEmpty(scope);
      state.rquiz = buildReviewQuiz(scope, null, initPool);
    }
    var q = state.rquiz;
    if (!q.qs.length) return viewReviewEmpty(scope);

    var roundWords = Object.keys(q.total).length;
    var head = revTabs(scope) + revModeBar('quiz');
    var onMap = quizOn();
    var effId = q.avail.filter(function (id) { return onMap[id]; }).length ? null : q.avail[0];
    var sumTxt = (q.fixed ? '错题重练' : '符合 ' + q.matchedCount + ' 词') + ' · 本轮 ' + roundWords + ' 词 / ' + q.qs.length + ' 题';
    var chips = quizSettingsFold(q.avail, null, effId, '', sumTxt);

    if (q.i >= q.qs.length) {
      var rate = Math.round((q.score / q.qs.length) * 100);
      var brk = {}, order = [];
      q.qs.forEach(function (x) {
        if (!brk[x.type]) { brk[x.type] = { ok: 0, n: 0 }; order.push(x.type); }
        brk[x.type].n++;
        if (x.picked !== null && x.picked !== undefined && x.correct) brk[x.type].ok++;
      });
      var brkHtml = order.map(function (id) {
        var b = brk[id];
        return '<span class="qb-item ' + (b.ok === b.n ? 'ok' : (b.ok === 0 ? 'no' : '')) + '">' +
          typeMeta(id).label + ' <b>' + b.ok + '</b>/' + b.n + '</span>';
      }).join('');
      return '<div class="quiz">' + head +
        '<div class="q-card result">' +
        '<div class="score">' + q.score + '<small> / ' + q.qs.length + '</small></div>' +
        '<p>' + (q.scope === 'pro'
          ? '本轮到期复习结束。全部答对的词已推迟到下个周期，答错的词已收入错词本。'
          : '错词练习完成。全部答对的词已标记为「已掌握」，其余继续留在错词本。') +
        (q.proCount ? '<br>本轮新掌握 <b>' + q.proCount + '</b> 词。' : '') +
        (rate >= 90 ? '<br>正确率很高，继续保持！' : rate >= 70 ? '<br>整体不错，错题再过一遍就稳了。' : '<br>错题较多，建议用「翻卡」再过一遍。') +
        '</p>' +
        '<div class="q-break">' + brkHtml + '</div>' +
        wrongListHtml(q.wrong) +
        '<div class="continue-row" style="justify-content:center;margin-top:22px">' +
        (q.wrong && q.wrong.length ? '<button class="btn primary" id="retryWrong">重练这 ' + q.wrong.length + ' 个错题</button>' : '') +
        '<button class="btn' + (q.wrong && q.wrong.length ? '' : ' primary') + '" id="againBtn">再来一轮</button>' +
        '<button class="btn" data-rphase="card">翻卡再看</button>' +
        (q.scope === 'pro' && globalStats().review
          ? '<button class="btn" data-nav="weak">去错词本 (' + globalStats().review + ')</button>'
          : '') +
        (!q.scope || q.scope === 'due'
          ? '<button class="btn" data-mode="quiz" data-lesson="' + (state.lesson || 1) + '">本课测验</button>'
          : '') +
        '</div></div></div>';
    }

    var cur = ensureQuestion(q.qs[q.i]);
    var tm = typeMeta(cur.type);
    var revealed = (cur.picked !== null && cur.picked !== undefined);
    if (!revealed && !cur.shownAt) cur.shownAt = Date.now();
    var pt = promptOf(cur);

    var fb = '';
    if (revealed) {
      if (cur.isRetry) {
        fb = cur.correct ? '轮内巩固通过' : '正确答案：' + esc(answerText(cur)) + '（稍后将继续巩固）';
      } else if (cur.correct) {
        fb = '正确';
        if (cur.proRev) fb += cur.proRev.grad ? ' · 已熟练归档，不再主动提醒'
          : (cur.proRev.kept ? ' · 全部答对，已安排下次复习'
          : (cur.proRev.failed ? ' · 本轮已答错，收入错词本'
            : (cur.proRev.left ? ' · 本词还剩 ' + cur.proRev.left + ' 题' : ' · 留在错词本')));
        else if (cur.pro) fb += ' · 本词 ' + cur.pro.ok + '/' + cur.pro.need +
          (cur.pro.promoted ? '，全部答对，已掌握' : (cur.pro.left ? '（还剩 ' + cur.pro.left + ' 题）' : '，本轮未全对，留在错词本'));
      } else {
        fb = '正确答案：' + esc(answerText(cur)) + (q.scope === 'pro' ? '（已收入错词本）' : '（留在错词本）');
      }
    }

    return '<div class="quiz">' + head +
      '<div class="quiz-head"><span>' + (scope === 'pro' ? '到期复习' : '错词本') +
      ' · 第 ' + (q.i + 1) + ' / ' + q.qs.length + ' 题' +
      '<span class="q-origin">' + esc(originLabel(cur.lesson, cur.item)) + '</span></span>' +
      '<span class="q-badge">' + tm.label + '</span></div>' + chips +
      '<div class="q-card">' +
      pt.prompt +
      (pt.tip ? '<div class="q-tip">' + pt.tip + '</div>' : '') +
      renderQuizOptsHtml(cur, revealed, 'data-opt') +
      '<div class="quiz-foot"><div class="feedback ' + (revealed ? (cur.correct ? 'ok' : 'no') : '') + '">' + fb + '</div>' +
      (!revealed && scope === 'pro' && !cur.isRetry ? '<button class="btn" id="gradCurBtn" title="不再主动提醒，可在已掌握词库手动恢复 (G)">熟词归档</button>' : '') +
      (revealed ? '<button class="btn dark" id="quizNext">' + (q.i + 1 >= q.qs.length ? '看结果' : '下一题') + '</button>'
        : (cur.type === 'inkana' ? '<button class="btn dark" id="kanaSubmit">提交</button>' : '')) +
      '</div></div>' + kbdHintHtml(cur, scope === 'pro' ? ' · <kbd>G</kbd> 熟词归档' : '') + '</div>';
  }

  /* ---------- 复习：词条列表（整池总览） ---------- */
  /* 整池词条列表：行尾显示错误次数、掌握度与到期时间；点击行从该词开始翻卡 */
  function reviewListFiltered(scope) {
    var all = reviewListPool(scope);
    var now = Date.now();
    var filter = state.reviewFilter || 'all';
    var shown = all.filter(function (c) {
      if (filter === 'due') return !isGrad(c.w) && dueOf(c.w) <= now;
      if (filter === 'grad') return isGrad(c.w);
      if (filter === 'err') return errOf(c.w) >= 2;
      return true;
    });
    return { all: all, shown: shown, filter: filter, now: now };
  }

  function viewReviewList() {
    var scope = state.reviewScope === 'pro' ? 'pro' : 'due';
    var res = reviewListFiltered(scope);
    var all = res.all, shown = res.shown, filter = res.filter, now = res.now;
    var head = revTabs(scope) + revModeBar('list');

    if (!all.length) {
      if (state.reviewLesson || hasReviewTimeFilters()) return viewReviewEmpty(scope);
      return '<div class="review-wrap">' + head +
        '<div class="empty"><b>' + (scope === 'pro' ? '暂无已掌握词汇' : '暂无错词') + '</b>' +
        '<p>' + (scope === 'pro'
          ? '在课程学习或测验中掌握的词汇将收录于此。'
          : '卡片标记为「忘记 / 模糊」或测验答错的词汇将收录于此。') + '</p></div></div>';
    }

    var dueNow = 0, errSum = 0, err2 = 0, gradCnt = 0;
    all.forEach(function (c) {
      if (isGrad(c.w)) gradCnt++;
      else if (dueOf(c.w) <= now) dueNow++;
      var e = errOf(c.w);
      errSum += e;
      if (e >= 2) err2++;
    });

    function chip(attr, val, on, label) {
      return '<button ' + attr + '="' + val + '" class="' + (on ? 'on' : '') + '">' + label + '</button>';
    }
    var bar = '<div class="rl-bar">' +
      '<span class="rl-grp"><em>排序</em>' +
      chip('data-rsort', 'err', (state.reviewSort || 'err') === 'err', '错误最多') +
      chip('data-rsort', 'due', state.reviewSort === 'due', '到期最近') +
      chip('data-rsort', 'lesson', state.reviewSort === 'lesson', '按课次') +
      '</span>' +
      '<span class="rl-grp"><em>筛选</em>' +
      chip('data-rfilter', 'all', filter === 'all', '全部 ' + all.length) +
      chip('data-rfilter', 'due', filter === 'due', '已到期 ' + dueNow) +
      (scope === 'pro' ? chip('data-rfilter', 'grad', filter === 'grad', '已归档 ' + gradCnt) : '') +
      chip('data-rfilter', 'err', filter === 'err', '错 ≥ 2 · ' + err2) +
      '</span></div>';

    var opsHtml = shown.length ? '<span class="rl-ops">' +
      '<button class="btn primary" id="listToQuizBtn">测验 (' + shown.length + ')</button>' +
      '<button class="btn" id="listToCardBtn">单词卡</button>' +
      '<button class="btn" id="listToBlindBtn">盲听连播</button></span>' : '';

    var sum = '<div class="rl-sum"><b>' + (scope === 'pro' ? '已掌握词库' : '错词列表') + ' ' + all.length + ' 词</b>' +
      '<span>' + (dueNow ? dueNow + ' 已到期' : '暂无到期') + (gradCnt ? ' · ' + gradCnt + ' 已归档' : '') + (err2 ? ' · ' + err2 + ' 错 ≥ 2' : '') + '</span>' +
      opsHtml + '</div>';

    var rows = shown.map(function (c) {
      var w = c.w, lv = lvOf(w), err = errOf(w), ok = okOf(w), due = dueOf(w), gr = isGrad(w);
      var hasKanji = w[1] && w[1] !== w[0];
      var meta = '';
      if (scope === 'pro' || lv >= LV_MAX) meta += '<span class="rl-ok" title="掌握度分数 / 升掌握满分值">掌握度 ' + ok + '/' + proNeed() + '</span>';
      else if (ok) meta += '<span class="rl-ok" title="已得 ' + ok + ' 分，满 ' + proNeed() + ' 分升掌握">掌握度 ' + ok + '/' + proNeed() + '</span>';
      if (err) meta += '<span class="rl-err" title="累计答错 ' + err + ' 次">错 ' + err + '</span>';
      var dueCell = gr
        ? '<button class="chip on" data-ungrad="' + esc(keyOf(w)) + '" title="点击恢复到期复习" style="height:24px;padding:0 8px;font-size:11px">已归档 · 恢复</button>'
        : '<span class="rl-due' + (due <= now ? ' now' : '') + '">' + dueLabel(due) + '</span>';
      return '<div class="wl-row rl-row" data-rkey="' + esc(keyOf(w)) + '">' +
        '<span class="wl-idx">' + c.lesson + '</span>' +
        '<span class="wl-main"><span class="wl-kana">' + esc(w[0]) + (hasKanji ? '<em>' + esc(w[1]) + '</em>' : '') + '</span>' +
        '<div class="wl-mean">' + esc(w[3]) + '</div></span>' +
        meta +
        dueCell +
        '<span class="dot lv' + lv + '" title="' + ['未学习', '忘记', '模糊', '掌握'][lv] + '"></span>' +
        '</div>';
    }).join('');

    var body = shown.length
      ? '<div class="word-list">' + rows + '</div>'
      : '<div class="empty" style="padding:44px 20px"><b>该筛选下没有词条</b></div>';

    return '<div class="review-wrap">' + head + sum + bar + body + '</div>';
  }

  /* ---------- 生词表分组：词表页与测验共用 ---------- */
  /* 返回 [{t:组名, n:词数, from, to}]；无分组数据则为空数组 */
  function segsOf(lesson) {
    var segs = GROUP_DATA[lesson], list = DATA[lesson] || [];
    if (!segs || segs.length < 2 || !list.length) return [];
    var p = 0;
    return segs.map(function (s) {
      var end = Math.min(p + s.n, list.length);
      var seg = { t: s.t, n: end - p, from: p, to: end };
      p = end;
      return seg;
    });
  }
  /* 当前选中的生词表下标数组；null = 全部选中 */
  function segSel(lesson) {
    var segs = segsOf(lesson);
    if (!segs.length) return null;
    var s = state.quizSegs[lesson];
    if (!s || !s.length) return null;
    s = s.filter(function (i) { return i >= 0 && i < segs.length; });
    if (!s.length || s.length >= segs.length) return null;
    return s;
  }
  /* 选中生词表覆盖的词条，按教材顺序 */
  function segWords(lesson, sel) {
    var list = DATA[lesson] || [], segs = segsOf(lesson);
    if (!segs.length || !sel) return list.slice();
    var out = [];
    segs.forEach(function (sg, gi) {
      if (sel.indexOf(gi) >= 0) out = out.concat(list.slice(sg.from, sg.to));
    });
    return out;
  }
  /* 「表 3」短名，用于测验页窄条 */
  function shortSeg(t) {
    var m = /生词表\s*(\d+)/.exec(t || '');
    return m ? ('表 ' + m[1]) : (t || '');
  }
  function segLabel(lesson, sel) {
    if (!sel) return '';
    var segs = segsOf(lesson);
    return ' · ' + sel.map(function (gi) {
      return shortSeg(segs[gi] && segs[gi].t);
    }).join('+');
  }
  /* 词条出处：第 N 课 · 生词表 X；无分组数据时只显示课号 */
  function originLabel(lesson, w) {
    var segs = segsOf(lesson);
    if (segs.length) {
      var idx = (DATA[lesson] || []).indexOf(w);
      if (idx >= 0) {
        for (var k = 0; k < segs.length; k++) {
          if (idx >= segs[k].from && idx < segs[k].to) return '第 ' + lesson + ' 课 · ' + segs[k].t;
        }
      }
    }
    return '第 ' + lesson + ' 课';
  }

  /* ---------- 测验 ---------- */
  /* 已掌握词不进入测验，仅在复习中出现 */
  function hasKanji(w) { return !!(w[1] && w[1] !== w[0]); }
  /* 汉字题可用性：表记含省略号「～」且假名不含时不出题；接尾词（词性含「接」）除外 */
  function kanjiQuizOk(w) {
    if (!hasKanji(w)) return false;
    return !/[〜～~]/.test(w[1]) || /[〜～~]/.test(w[0]) || (w[2] || '').indexOf('接') >= 0;
  }
  function quizPool(n, sel) {
    var s = (sel === undefined) ? segSel(n) : sel;
    return segWords(n, s).filter(function (w) { return lvOf(w) < LV_MAX; });
  }
  function quizKanjiPool(n, sel) {
    return quizPool(n, sel).filter(kanjiQuizOk);
  }
  function quizOn() {
    var t = store.settings.quizTypes;
    if (!t) { t = {}; store.settings.quizTypes = t; }
    /* 新增题型默认开启 */
    if (t.inkana === undefined) t.inkana = true;
    return t;
  }
  /* 做题口径：test 测验（写记录）/ practice 练习（只反馈，不写记录） */
  function quizMode() { return store.settings.quizMode === 'practice' ? 'practice' : 'test'; }
  function isPractice() { return quizMode() === 'practice'; }
  /* 做题页顶部的「测验 / 练习」切换条 */
  function quizModeBar() {
    var p = isPractice();
    return '<div class="qmode-bar">' +
      '<div class="seg qmode-seg">' +
      '<button data-qmode="test" class="' + (p ? '' : 'on') + '">测验</button>' +
      '<button data-qmode="practice" class="' + (p ? 'on' : '') + '">练习</button>' +
      '</div>' +
      '<span class="qmode-tip">' + (p
        ? '练习：只判对错，不写掌握度、错词本与复习计划'
        : '测验：答完会写入掌握度与复习计划') + '</span>' +
      '</div>';
  }
  /* 每轮词数：0 为全部，不超过池大小 */
  function quizQnCap() {
    var n = store.settings.quizQn;
    return (n === 0 || n === undefined || n === null) ? 0 : n;
  }
  function quizQn(poolLen) {
    var cap = quizQnCap();
    return cap ? Math.min(cap, poolLen) : poolLen;
  }
  /* 每轮词数选择器：测验页与首页共用 */
  function qnSeg() {
    var cap = quizQnCap();
    return '<div class="seg qn-seg">' + QN_CHOICES.map(function (n) {
      var on = n === 0 ? !cap : cap === n;
      return '<button data-qn="' + n + '" class="' + (on ? 'on' : '') + '">' + (n === 0 ? '全部词' : n + ' 词') + '</button>';
    }).join('') + '</div>';
  }
  /* 本课（或所选生词表）可用题型：词池至少 1 词即可 */
  function availTypes(n, sel) {
    var pool = quizPool(n, sel), kj = quizKanjiPool(n, sel);
    var voice = ('speechSynthesis' in window);
    return QUIZ_TYPES.filter(function (t) {
      if (t.id === 'listen') return voice && pool.length >= 1;
      if (t.id === 'k2y') return kj.length >= 1 && pool.length >= 1;
      if (t.id === 'kji') return kj.length >= 1;
      return pool.length >= 1;
    });
  }
  /* 当前开启且可用的题型；全未开启时取第一个可用题型 */
  function activeTypes(n, sel) {
    var on = quizOn(), av = availTypes(n, sel);
    var picked = av.filter(function (t) { return on[t.id]; });
    return picked.length ? picked : av.slice(0, 1);
  }
  function typeMeta(id) {
    return QUIZ_TYPES.filter(function (t) { return t.id === id; })[0] || QUIZ_TYPES[0];
  }
  /* 读音题选项是否带汉字表记 */
  function optKanji() { return !!store.settings.optKanji; }
  function optCount() { return store.settings.optCount === 4 ? 4 : 6; }
  function thinkFirstOn() { return !!store.settings.thinkFirst; }
  function optKjChip() {
    return '<button class="chip' + (optKanji() ? ' on' : '') + '" id="optKjBtn"' +
      ' title="「中→日」题的读音选项后面是否附上汉字表记">选项带汉字</button>';
  }
  function optCountChip() {
    var six = optCount() === 6;
    return '<button class="chip' + (six ? ' on' : '') + '" id="optCountBtn"' +
      ' title="切换选择题选项数量：6 选 1（更难）或 4 选 1">6 选项</button>';
  }
  function thinkFirstChip() {
    return '<button class="chip' + (thinkFirstOn() ? ' on' : '') + '" id="thinkFirstBtn"' +
      ' title="先看题干回忆 2 秒再展开选项，避免直接看选项蒙猜">先想后选</button>';
  }
  /* 选项样式开关：单独成行，相关题型可用时才显示 */
  function optStyleBar(availIds) {
    var has = function (id) { return (availIds || []).indexOf(id) >= 0; };
    var hasChoice = ['j2c', 'c2j', 'listen', 'k2y', 'kji'].some(has);
    var chips = '';
    if (hasChoice) chips += optCountChip() + thinkFirstChip();
    if (has('c2j')) chips += optKjChip();
    if (has('inkana')) chips += kanaBankChip();
    return chips ? '<div class="qt-bar qt-opt"><em>选项</em>' + chips + '</div>' : '';
  }
  /* 测验/复习做题共用设置折叠条：平时只显示精简摘要，点击展开题型/词数/选项样式 */
  function quizSettingsFold(availIds, lesson, effId, prefixHtml, summaryPrefix) {
    var onMap = quizOn();
    var cnt = (availIds || []).filter(function (id) { return onMap[id]; }).length || 1;
    var qn = quizQnCap();
    var qnLbl = qn ? qn + ' 词' : '全部词';
    var open = !!state.quizOptsOpen;
    var body = '';
    if (open) {
      var typeHtml = lesson ? qtypeChips(lesson, effId) : qtypeChipsByAvail(availIds, effId);
      body = (prefixHtml || '') + '<div class="qt-bar"><em>题型</em><div class="qtypes" id="qtypes">' +
        typeHtml + '</div><span class="qt-qn"><em>词数</em>' + qnSeg() + '</span></div>' + optStyleBar(availIds);
    }
    return '<div class="qcfg-wrap">' +
      '<div class="qcfg-bar">' +
      (summaryPrefix ? '<span class="qcfg-sum">' + summaryPrefix + '</span>' : '') +
      '<button class="chip ' + (open ? 'on' : '') + '" id="quizOptsToggle">' +
      cnt + ' 题型 · ' + qnLbl + (open ? ' ▴' : ' ▾') + '</button></div>' +
      body + '</div>';
  }
  /* 首页用的题型开关卡片 */
  function qtypeCards() {
    var on = quizOn();
    return QUIZ_TYPES.map(function (t) {
      return '<button class="qt-card' + (on[t.id] ? ' on' : '') + '" data-qtype="' + t.id + '">' +
        '<b>' + t.label + '</b><span>' + t.hint + '</span>' +
        '<i>✓</i></button>';
    }).join('');
  }

  /* 按词条数组判断题型可用性（复习跨课出题用，至少 1 词） */
  function availTypesByWords(words) {
    var kj = words.filter(kanjiQuizOk);
    var voice = ('speechSynthesis' in window);
    return QUIZ_TYPES.filter(function (t) {
      if (t.id === 'listen') return voice && words.length >= 1;
      if (t.id === 'k2y') return kj.length >= 1;
      if (t.id === 'kji') return kj.length >= 1;
      return words.length >= 1;
    });
  }
  function activeTypesByWords(words) {
    var on = quizOn(), av = availTypesByWords(words);
    var picked = av.filter(function (t) { return on[t.id]; });
    return picked.length ? picked : av.slice(0, 1);
  }

  /* 测验页题型开关：lesson 决定可用题型 */
  function qtypeChips(lesson, effId) {
    var av = lesson ? availTypes(lesson).map(function (t) { return t.id; }) : null;
    return qtypeChipsByAvail(av, effId);
  }
  /* av = 可用题型 id 数组，null 表示不限制（首页/全局） */
  function qtypeChipsByAvail(av, effId) {
    var on = quizOn();
    return QUIZ_TYPES.map(function (t) {
      var usable = !av || av.indexOf(t.id) >= 0;
      var isOn = !!on[t.id] && usable;
      var cls = 'qtype' + (isOn ? ' on' : (effId === t.id ? ' eff' : '')) + (usable ? '' : ' na');
      return '<button class="' + cls + '" data-qtype="' + t.id + '" title="' +
        t.hint + (usable ? '' : '（当前词池不满足该题型条件）') + '"' +
        (usable ? '' : ' disabled') + '>' + t.label + '</button>';
    }).join('');
  }

  /* 测验页生词表多选条，默认全选 */
  function segChips(lesson) {
    var segs = segsOf(lesson);
    if (!segs.length) return '';
    var sel = segSel(lesson);
    var chips = segs.map(function (sg, gi) {
      var on = !sel || sel.indexOf(gi) >= 0;
      return '<button class="qseg' + (on ? ' on' : '') + '" data-qseg="' + gi + '"' +
        ' title="' + esc(sg.t) + ' · ' + sg.n + ' 词（可同时勾选多个生词表）">' +
        '<b>' + esc(shortSeg(sg.t)) + '</b><i>' + sg.n + '</i></button>';
    }).join('');
    var cnt = segWords(lesson, sel).length;
    return '<div class="qt-bar qseg-bar"><em>生词表</em>' +
      '<div class="qsegs">' +
      '<button class="qseg all' + (sel ? '' : ' on') + '" data-qseg="all">全部</button>' +
      chips + '</div>' +
      '<span class="qseg-sum">' + (sel ? '已选 ' + sel.length + '/' + segs.length + ' 表' : '全选 ' + segs.length + ' 表') +
      ' · ' + cnt + ' 词</span></div>';
  }

  /* 题干 + 提示：测验与复习做题共用 */
  function promptOf(cur) {
    var item = cur.item;
    var revealed = (cur.picked !== null && cur.picked !== undefined);
    var prompt, tip;
    if (cur.type === 'c2j') {
      prompt = '<div class="q-word cn">' + esc(item[3]) + '</div>';
      tip = '选择正确假名';
    } else if (cur.type === 'inkana') {
      prompt = '<div class="q-word cn">' + esc(item[3]) + '</div>';
      tip = revealed ? esc(item[0]) : '写出假名';
    } else if (cur.type === 'listen') {
      prompt = revealed
        ? '<div class="q-word">' + esc(item[0]) + '</div>'
        : '<button class="q-play" id="replayBtn" title="再听一次">' +
          '<span>♪</span><b>播放发音</b></button>';
      tip = revealed ? (hasKanji(item) ? esc(item[1]) : '') : '听发音，选择正确释义';
    } else if (cur.type === 'k2y') {
      prompt = '<div class="q-word kj">' + esc(item[1]) + '</div>';
      tip = '选择正确假名';
    } else if (cur.type === 'kji') {
      prompt = '<div class="q-word">' + esc(item[0]) + '</div>';
      tip = esc(item[3]) + ' · 选择正确汉字';
    } else {
      prompt = '<div class="q-word">' + esc(item[0]) + '</div>';
      tip = hasKanji(item) ? esc(item[1]) : '选择正确释义';
    }
    return { prompt: prompt, tip: tip };
  }

  function viewQuiz() {
    if (!state.lesson) return '<div class="empty"><b>未选择课次</b><p>在左侧课程列表中选择课次后即可开始测验。</p></div>';
    var sel = segSel(state.lesson);
    var base = segWords(state.lesson, sel);       /* 当前选中生词表覆盖的词条 */
    if (!base.length) {
      return '<div class="empty"><b>' + (sel ? '所选生词表暂无词条' : '本课暂无词条') + '</b>' +
        '<p>当前范围内没有词条' + (sel ? '（已选 ' + sel.length + ' 个生词表）。' : '。') + '</p></div>';
    }

    var segBar = segChips(state.lesson);
    var pool = quizPool(state.lesson, sel);
    if (!pool.length) {
      return '<div class="quiz">' + segBar + '<div class="empty" style="border:0;background:none;padding:30px 0">' +
        '<b>所选范围已全部掌握</b>' +
        '<p>' + (sel ? '所选生词表' : '第 ' + state.lesson + ' 课') + '共 ' + base.length + ' 词，均已掌握，没有可测的词条。' +
        '<br>已掌握的词仅在「复习 → 掌握复习」中出现，在此答「遗忘」或「记住」会退回待巩固。</p>' +
        '<div class="continue-row" style="justify-content:center;margin-top:20px">' +
        '<button class="btn primary" data-mode="review" data-scope="pro">去掌握复习</button>' +
        '<button class="btn" data-lesson="' + state.lesson + '" data-mode="study">回到卡片</button>' +
        '</div></div></div>';
    }

    var sig = sel ? sel.join(',') : 'all';
    if (!state.quiz || (!state.quiz.fixed && (state.quiz.lesson !== state.lesson || state.quiz.sig !== sig))) {
      state.quiz = buildQuiz(state.lesson);
    }
    var q = state.quiz;
    if (q.warm && q.warm.i < q.warm.words.length) return warmView(q);

    var onMap = quizOn(), usableNow = availTypes(state.lesson, sel);
    var usableIds = usableNow.map(function (t) { return t.id; });
    var effId = usableNow.filter(function (t) { return onMap[t.id]; }).length ? null : (usableNow[0] || {}).id;
    var chips = quizSettingsFold(usableIds, state.lesson, effId, segBar, '');
    var mbar = quizModeBar();
    var prac = q.mode === 'practice';

    if (q.i >= q.qs.length) {
      var rate = Math.round((q.score / q.qs.length) * 100);
      var brk = {}, order = [];
      q.qs.forEach(function (x) {
        if (!brk[x.type]) { brk[x.type] = { ok: 0, n: 0 }; order.push(x.type); }
        brk[x.type].n++;
        if (x.picked !== null && x.picked !== undefined && x.correct) brk[x.type].ok++;
      });
      var brkHtml = order.map(function (id) {
        var b = brk[id];
        return '<span class="qb-item ' + (b.ok === b.n ? 'ok' : (b.ok === 0 ? 'no' : '')) + '">' +
          typeMeta(id).label + ' <b>' + b.ok + '</b>/' + b.n + '</span>';
      }).join('');
      return '<div class="quiz">' + mbar + chips + '<div class="q-card result">' +
        '<div class="score">' + q.score + '<small> / ' + q.qs.length + '</small></div>' +
        '<p>' + (prac
          ? '本轮为练习，没有写入任何记录；觉得有把握了，切到「测验」再做一轮。'
          : (rate >= 90 ? '正确率较高，可以进入下一课。' : rate >= 70 ? '基本掌握，部分错题仍需复习。' : '正确率偏低，可先用卡片模式或练习模式过一遍。')) +
        (q.proCount ? '<br>本轮新掌握 <b>' + q.proCount + '</b> 个词，此后仅在复习中出现。' : '') + '</p>' +
        '<div class="q-break">' + brkHtml + '</div>' +
        wrongListHtml(q.wrong) +
        '<div class="continue-row" style="justify-content:center;margin-top:22px">' +
        (q.wrong && q.wrong.length ? '<button class="btn primary" id="retryWrong">重练这 ' + q.wrong.length + ' 个错题</button>' : '') +
        '<button class="btn' + (q.wrong && q.wrong.length ? '' : ' primary') + '" id="quizAgain">再' + (prac ? '练' : '测') + '一次</button>' +
        '<button class="btn" data-lesson="' + state.lesson + '" data-mode="study">回到卡片</button>' +
        '<button class="btn" data-mode="review" data-scope="due">复习错词</button>' +
        '</div></div></div>';
    }

    var cur = ensureQuestion(q.qs[q.i]);
    var item = cur.item;
    var tm = typeMeta(cur.type);
    var revealed = (cur.picked !== null && cur.picked !== undefined);
    if (!revealed && !cur.shownAt) cur.shownAt = Date.now();
    var pt = promptOf(cur);
    var prompt = pt.prompt, tip = pt.tip;

    return '<div class="quiz">' +
      '<div class="quiz-head">' +
      '<span>第 ' + state.lesson + ' 课' + segLabel(state.lesson, sel) + ' · 第 ' + (q.i + 1) + ' / ' + q.qs.length + ' 题</span>' +
      '<span class="q-badge">' + (prac ? '练习' : '测验') + ' · ' + tm.label + (cur.isRetry ? ' · 轮内巩固' : '') + '</span>' +
      '</div>' + mbar + chips +
      '<div class="q-card">' +
      prompt +
      (tip ? '<div class="q-tip">' + tip + '</div>' : '') +
      renderQuizOptsHtml(cur, revealed, 'data-opt') +
      '<div class="quiz-foot"><div class="feedback ' + (revealed ? (cur.correct ? 'ok' : 'no') : '') + '">' +
      (revealed ? (cur.isRetry
        ? (cur.correct ? '轮内巩固通过' : '正确答案：' + esc(answerText(cur)) + '（稍后将继续巩固）')
        : (cur.correct
          ? '正确' + (prac ? ' · 练习不计记录'
            : (cur.pro ? ' · 本词题型 ' + cur.pro.ok + '/' + cur.pro.need +
              (cur.pro.promoted ? '，全部答对，已掌握' : (cur.pro.left ? '（还剩 ' + cur.pro.left + ' 题）' : '，本轮未全对，留在待巩固')) : ''))
          : '正确答案：' + esc(answerText(cur)))) : '') +
      '</div>' +
      (revealed ? '<button class="btn dark" id="quizNext">下一题</button>'
        : (cur.type === 'inkana' ? '<button class="btn dark" id="kanaSubmit">提交</button>' : '')) +
      '</div></div>' + kbdHintHtml(cur) + '</div>';
  }

  var thinkTimer = null;
  function clearThinkTimer() {
    if (thinkTimer) { clearTimeout(thinkTimer); thinkTimer = null; }
  }
  /* 选择题选项区渲染：支持 4/6 选项与「先想后选」2s 延迟展开 */
  function renderQuizOptsHtml(cur, revealed, attrName) {
    if (cur.type === 'inkana') return inputHtml(cur, revealed);
    if (!revealed && thinkFirstOn() && !cur.optsShown) {
      clearThinkTimer();
      thinkTimer = setTimeout(function () {
        thinkTimer = null;
        if (!cur.optsShown && (cur.picked === null || cur.picked === undefined)) {
          cur.optsShown = true;
          render();
        }
      }, 2000);
      return '<div class="think-gate">' +
        '<span class="think-msg">先看题干回忆读音/释义… 2 秒后展开选项</span>' +
        '<button class="btn" id="revealOptsBtn">立即看选项 (Space)</button>' +
        '</div>';
    }
    var jpOpt = (cur.type === 'c2j' || cur.type === 'k2y' || cur.type === 'kji');
    var letters = 'ABCDEF';
    var opts = cur.opts.map(function (o, i) {
      var cls = 'opt';
      if (revealed) {
        if (i === cur.answer) cls += ' right';
        else if (i === cur.picked) cls += ' wrong';
        cls += ' done';
      }
      return '<button class="' + cls + '" ' + attrName + '="' + i + '"><span class="idx">' + (letters[i] || (i + 1)) + '</span>' +
        '<span class="' + (jpOpt ? 'jp' : '') + '">' + esc(optLabel(cur, o)) + '</span></button>';
    }).join('');
    return '<div class="opts">' + opts + '</div>';
  }
  function kbdHintHtml(cur, extra) {
    var n = (cur.opts && cur.opts.length) ? cur.opts.length : 4;
    var act = (cur.type !== 'inkana' && thinkFirstOn() && !cur.optsShown && (cur.picked === null || cur.picked === undefined))
      ? '<kbd>Space</kbd> 看选项'
      : '<kbd>1</kbd>-<kbd>' + n + '</kbd> 选择';
    return '<div class="kbd-hint">' + act + ' · <kbd>Enter</kbd> 提交/下一题 · <kbd>S</kbd>/<kbd>R</kbd> 发音' + (extra || '') + '</div>';
  }

  function optLabel(cur, o) {
    if (typeof o === 'string') return o;
    if (cur.type === 'c2j') return o[0] + (hasKanji(o) && optKanji() ? '　' + o[1] : '');
    return o[3];
  }
  function answerText(cur) {
    if (!cur.opts || !cur.opts.length) return cur.item[0];
    var o = cur.opts[cur.answer];
    if (typeof o === 'string') return o;
    if (cur.type === 'c2j') return o[0] + (hasKanji(o) && optKanji() ? '　' + o[1] : '');
    return o[3];
  }

  /* ---------- 输入题：罗马音转假名 & 假名比对 ---------- */
  var ROMAJI_MAP = {
    'kya':'きゃ','kyu':'きゅ','kyo':'きょ','sha':'しゃ','shi':'し','shu':'しゅ','sho':'しょ',
    'sya':'しゃ','syu':'しゅ','syo':'しょ','chi':'ち','cha':'ちゃ','chu':'ちゅ','cho':'ちょ',
    'tya':'ちゃ','tyu':'ちゅ','tyo':'ちょ','tsu':'つ','nya':'にゃ','nyu':'にゅ','nyo':'にょ',
    'hya':'ひゃ','hyu':'ひゅ','hyo':'ひょ','mya':'みゃ','myu':'みゅ','myo':'みょ',
    'rya':'りゃ','ryu':'りゅ','ryo':'りょ','gya':'ぎゃ','gyu':'ぎゅ','gyo':'ぎょ',
    'jya':'じゃ','jyu':'じゅ','jyo':'じょ','ja':'じゃ','ju':'じゅ','jo':'じょ',
    'zya':'じゃ','zyu':'じゅ','zyo':'じょ','dya':'ぢゃ','dyu':'ぢゅ','dyo':'ぢょ',
    'bya':'びゃ','byu':'びゅ','byo':'びょ','pya':'ぴゃ','pyu':'ぴゅ','pyo':'ぴょ',
    'fya':'ふゃ','fyu':'ふゅ','fyo':'ふょ','ltu':'っ','xtu':'っ','ltsu':'っ','xtsu':'っ',
    'lya':'ゃ','lyu':'ゅ','lyo':'ょ','xya':'ゃ','xyu':'ゅ','xyo':'ょ',
    'ka':'か','ki':'き','ku':'く','ke':'け','ko':'こ',
    'sa':'さ','si':'し','su':'す','se':'せ','so':'そ',
    'ta':'た','ti':'ち','tu':'つ','te':'て','to':'と',
    'na':'な','ni':'に','nu':'ぬ','ne':'ね','no':'の',
    'ha':'は','hi':'ひ','hu':'ふ','fu':'ふ','he':'へ','ho':'ほ',
    'ma':'ま','mi':'み','mu':'む','me':'め','mo':'も',
    'ya':'や','yu':'ゆ','yo':'よ',
    'ra':'ら','ri':'り','ru':'る','re':'れ','ro':'ろ',
    'wa':'わ','wi':'うぃ','we':'うぇ','wo':'を',
    'ga':'が','gi':'ぎ','gu':'ぐ','ge':'げ','go':'ご',
    'za':'ざ','ji':'じ','zi':'じ','zu':'ず','ze':'ぜ','zo':'ぞ',
    'da':'だ','di':'ぢ','du':'づ','de':'で','do':'ど',
    'ba':'ば','bi':'び','bu':'ぶ','be':'べ','bo':'ぼ',
    'pa':'ぱ','pi':'ぴ','pu':'ぷ','pe':'ぺ','po':'ぽ',
    'fa':'ふぁ','fi':'ふぃ','fe':'ふぇ','fo':'ふぉ',
    'va':'ゔぁ','vi':'ゔぃ','vu':'ゔ','ve':'ゔぇ','vo':'ゔぉ',
    'la':'ぁ','li':'ぃ','lu':'ぅ','le':'ぇ','lo':'ぉ',
    'xa':'ぁ','xi':'ぃ','xu':'ぅ','xe':'ぇ','xo':'ぉ',
    'a':'あ','i':'い','u':'う','e':'え','o':'お','-':'ー'
  };
  function hiraToKata(s) {
    return (s || '').replace(/[\u3041-\u3096]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) + 0x60);
    });
  }
  function kataToHira(s) {
    return (s || '').replace(/[\u30A1-\u30F6]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0x60);
    });
  }
  function isKataWord(s) {
    var k = ((s || '').match(/[\u30A1-\u30FA\u30FC]/g) || []).length;
    var h = ((s || '').match(/[\u3041-\u3096]/g) || []).length;
    return k > h;
  }
  /* 将字符串中的罗马音实时转为假名；flushN 为 true 时末尾孤立 n 也转为 ん/ン */
  function romajiToKana(str, toKata, flushN) {
    var s = (str || '').toLowerCase();
    var out = '', i = 0;
    var pick = function (h) { return toKata ? hiraToKata(h) : h; };
    while (i < s.length) {
      var ch = s[i];
      if (!/[a-z'\-]/.test(ch)) { out += str[i]; i++; continue; }
      if (ch === '-') { out += 'ー'; i++; continue; }
      if (s.slice(i, i + 2) === 'nn' || s.slice(i, i + 2) === "n'") {
        out += pick('ん'); i += 2; continue;
      }
      if (ch === 'n') {
        var nx = s[i + 1];
        if (!nx) {
          if (flushN) { out += pick('ん'); i++; continue; }
          out += 'n'; i++; continue;
        }
        if (!/[aiueoyn']/.test(nx)) {
          out += pick('ん'); i++; continue;
        }
      }
      /* 促音：双写辅音（不含 n 和元音） */
      if (s[i + 1] === ch && /[bcdfghjklmpqrstvwxyz]/.test(ch) && ch !== 'n') {
        out += pick('っ'); i++; continue;
      }
      var matched = false;
      for (var l = 4; l >= 1; l--) {
        if (i + l <= s.length) {
          var sub = s.slice(i, i + l);
          if (ROMAJI_MAP[sub]) { out += pick(ROMAJI_MAP[sub]); i += l; matched = true; break; }
        }
      }
      if (!matched) { out += str[i]; i++; }
    }
    return out;
  }

  function normKana(s) {
    return String(s == null ? '' : s)
      .replace(/[\s　]/g, '')
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/[～~・･]/g, '')
      .replace(/[Ａ-Ｚａ-ｚ０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .toLowerCase();
  }
  /* 忽略空白、波浪线、全角半角与长音符；片假名仍须写对 */
  function kanaEq(input, answer) {
    var b = normKana(input);
    if (!b) return false;
    /* 「そう/ああ」这类多写法词条：任一写法或整串均算对 */
    var alts = [normKana(answer)].concat(String(answer == null ? '' : answer).split(/[\/／]/).map(normKana));
    var bb = b.replace(/ー/g, '');
    return alts.some(function (a) { return a && (a === b || a.replace(/ー/g, '') === bb); });
  }
  /* 错因诊断：针对平片假名混用、长音、促音、清浊音给出友好提示 */
  function diagnoseKanaErr(input, answer) {
    var b = normKana(input);
    if (!b) return '';
    var alts = [normKana(answer)].concat(String(answer == null ? '' : answer).split(/[\/／]/).map(normKana)).filter(Boolean);
    var bh = kataToHira(b);
    for (var i = 0; i < alts.length; i++) {
      var a = alts[i], ah = kataToHira(a);
      if (bh === ah || bh.replace(/ー/g, '') === ah.replace(/ー/g, '')) {
        return '平/片假名写混了（注意区分平假名与片假名）';
      }
      if (kanaSkeleton(bh) === kanaSkeleton(ah)) {
        return '长音有误（注意 ー / う / あ 等长音）';
      }
      if (bh.replace(/[っつ]/g, '') === ah.replace(/[っつ]/g, '') && (bh.indexOf('っ') >= 0 || ah.indexOf('っ') >= 0)) {
        return '促音有误（注意小「っ/ッ」）';
      }
      if (kanaBase(bh) === kanaBase(ah)) {
        return '清浊音或拗音有误';
      }
    }
    return '';
  }
  /* 长度格子：格数为标准答案假名数（小假名、长音符各算一格），多输入的字符追加虚线格 */
  function kanaCellsHtml(len, value, caret) {
    var chars = Array.from(value || '');
    var total = Math.max(len, chars.length, 1);
    var h = '';
    for (var i = 0; i < total; i++) {
      h += '<i class="' + (i >= len ? 'over' : '') + (i === caret ? ' on' : '') + '">' +
        (chars[i] ? esc(chars[i]) : '') + '</i>';
    }
    return h;
  }
  /* 格子宽度由 CSS 的 --n 决定，此处只给字号档位 */
  function kanaSizeCls(len) {
    return len <= 6 ? '' : len <= 10 ? ' s' : ' xs';
  }
  function syncKanaFill() {
    var inp = document.getElementById('kanaInput');
    var row = document.getElementById('kanaCells');
    if (!inp || !row) return;
    var len = +row.dataset.len || 1;
    /* 点选模式无光标，高亮固定在下一待填格 */
    var caret = (inp.readOnly || inp.selectionStart === null) ? Array.from(inp.value || '').length : inp.selectionStart;
    row.innerHTML = kanaCellsHtml(len, inp.value, caret);
  }
  /* 输入题作答区：未作答显示格子与透明输入框，已作答只回显 */
  function inputHtml(cur, revealed) {
    if (revealed) {
      return '<div class="answer-input done ' + (cur.correct ? 'ok' : 'no') + '">' +
        '<span class="ai-what">' + esc(String(cur.picked || '（空）')) + '</span>' +
        (cur.correct ? '<em>正确</em>' : '<em>' + (cur.kanaDiag ? esc(cur.kanaDiag) + ' · ' : '') + '应写：' + esc(cur.item[0]) + '</em>') +
        '</div>';
    }
    var len = Array.from(cur.item[0]).length;
    var bank = kanaBankOn();
    return '<div class="answer-input">' +
      '<div class="kana-fill">' +
      '<div class="kc-row' + kanaSizeCls(len) + '" id="kanaCells" data-len="' + len + '" style="--n:' + len + '">' + kanaCellsHtml(len, '', 0) + '</div>' +
      '<input id="kanaInput" class="kana-raw" type="text" lang="ja" autocomplete="off" spellcheck="false"' +
      (bank ? ' readonly inputmode="none" maxlength="' + len + '"' : '') +
      ' aria-label="假名读音，共 ' + len + ' 格">' +
      '</div></div>' +
      (bank ? kanaBankHtml(cur) : '') +
      '<div class="ai-tools">' +
      '<button class="btn" id="kanaHintBtn"' + (cur.hinted ? ' disabled' : '') + ' title="填入下一个 1 个假名（每题限一次）">' + (cur.hinted ? '已提示' : '提示 1 格') + '</button>' +
      '<span class="ai-tip">' + (bank ? '点选下方假名拼出读音' : '支持直接敲罗马音自动转假名（如 taberu、kitte）') + '</span>' +
      '</div>';
  }

  /* ---------- 假名点选：从一堆平/片假名里挑着填 ---------- */
  var KANA_HIRA = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽゃゅょっぁぃぅぇぉ';
  var KANA_KATA = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲンガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポャュョッァィゥェォー';
  function kanaBankOn() { return !!store.settings.kanaBank; }
  function kanaBankChip() {
    return '<button class="chip' + (kanaBankOn() ? ' on' : '') + '" id="kanaBankBtn"' +
      ' title="输入假名题不再手写，而是从一堆平/片假名里点选拼出读音">点选假名</button>';
  }
  /* 每个答案假名各一块，另加若干干扰块；答案为片假名时干扰偏片假名 */
  function buildKanaBank(ans) {
    var chars = Array.from(ans);
    var have = {};
    chars.forEach(function (c) { have[c] = 1; });
    var kata = /[\u30A1-\u30FA\u30FC]/.test(ans);
    var poolStr = kata ? (KANA_KATA + KANA_HIRA) : (KANA_HIRA + KANA_KATA);
    var pool = shuffle(poolStr.split('').filter(function (c) { return !have[c]; }));
    var extra = Math.max(3, Math.min(5, Math.round(chars.length * 0.6) + 1));
    var tiles = chars.slice();
    for (var i = 0; i < extra && i < pool.length; i++) tiles.push(pool[i]);
    return shuffle(tiles);
  }
  function kanaBankHtml(cur) {
    if (!cur.kanaBank) cur.kanaBank = buildKanaBank(cur.item[0]);
    var t = cur.kanaBank.map(function (c, i) {
      return '<button class="ktile" data-ktile="' + i + '" data-k="' + esc(c) + '">' + esc(c) + '</button>';
    }).join('');
    /* 退格键与磁贴同排 */
    return '<div class="kana-bank"><div class="kb-grid">' + t +
      '<button class="kb-del" id="kbDel" title="删掉最后一格" disabled>⌫</button></div></div>';
  }
  function curKanaQ() {
    var sess = state.mode === 'review' ? state.rquiz : state.quiz;
    return (sess && sess.qs) ? sess.qs[sess.i] : null;
  }
  /* 点选 / 退格后刷新磁贴状态：按 cur.kbTap 记录的已点磁贴置灰；键盘输入部分按字符从左匹配 */
  function markBankUsed() {
    var inp = document.getElementById('kanaInput');
    var tiles = document.querySelectorAll('#stage .ktile');
    if (!inp) return;
    var val = Array.from(inp.value || ''), cur = curKanaQ();
    var tap = (cur && cur.kbTap) || [], used = {}, n = 0;
    /* 仅保留与输入框逐位一致的点击记录；手动改动的部分作废 */
    while (n < tap.length && n < val.length && tiles[tap[n]] && tiles[tap[n]].dataset.k === val[n]) { used[tap[n]] = 1; n++; }
    if (cur) cur.kbTap = tap.slice(0, n);
    var left = {};
    val.slice(n).forEach(function (c) { left[c] = (left[c] || 0) + 1; });
    for (var i = 0; i < tiles.length; i++) {
      var c = tiles[i].dataset.k;
      if (!used[i] && left[c] > 0) { left[c]--; used[i] = 1; }
      if (used[i]) { tiles[i].classList.add('used'); tiles[i].disabled = true; }
      else { tiles[i].classList.remove('used'); tiles[i].disabled = false; }
    }
    var del = document.getElementById('kbDel');
    if (del) del.disabled = !(inp.value || '').length;
  }
  /* 点磁贴 / 退格：直接修改输入框的值 */
  function kanaBankTap(ch, ti) {
    var inp = document.getElementById('kanaInput');
    if (!inp) return;
    var cur = Array.from(inp.value || '');
    var max = +inp.maxLength || 99;
    var q = curKanaQ();
    if (q && !q.kbTap) q.kbTap = [];
    if (ch === null) {
      if (!cur.length) return;
      cur.pop();
      if (q && q.kbTap.length > cur.length) q.kbTap.length = cur.length;
    } else {
      if (cur.length >= max) return;
      /* 输入框已有手打内容时不记录点击 */
      if (q && ti !== undefined && q.kbTap.length === cur.length) q.kbTap.push(ti);
      cur.push(ch);
    }
    inp.value = cur.join('');
    syncKanaFill();
    markBankUsed();
  }
  function activeQuizSess() {
    if (state.mode === 'review') return state.rquiz;
    if (state.mode === 'special') {
      if (state.specialTab === 'scene' && state.scenePhase === 'quiz') return state.sceneQuiz;
      if (state.specialTab === 'kata' && state.kataPhase === 'quiz') return state.kataQuiz;
      if (state.specialTab === 'confuse' && state.confusePhase === 'quiz') return state.confuseQuiz;
      return null;
    }
    return state.mode === 'quiz' ? state.quiz : null;
  }
  /* 提交输入答案：与选项作答同一计分路径 */
  function submitKana() {
    var inp = $('#kanaInput');
    if (!inp) return;
    var sess = activeQuizSess();
    if (!sess || !sess.qs) return;
    var cur = sess.qs[sess.i];
    if (!cur || (cur.picked !== null && cur.picked !== undefined)) return;
    var raw = (inp.value || '').trim();
    if (!raw) return;   /* 空答案不判错 */
    var finalVal = romajiToKana(raw, isKataWord(cur.item[0]), true);
    var ok = kanaEq(finalVal, cur.item[0]);
    cur.picked = finalVal || '（空）';
    cur.correct = ok;
    cur.kanaDiag = ok ? '' : diagnoseKanaErr(finalVal, cur.item[0]);
    if (ok) {
      sess.score++;
      if (state.mode === 'review' && sess.scope === 'pro') {
        proSettle(sess, cur, true);
      } else {
        quizSettle(sess, cur, true);
      }
    } else if (state.mode === 'review' && sess.scope === 'pro') {
      proSettle(sess, cur, false);
    } else {
      quizSettle(sess, cur, false);
    }
    render();
  }

  /* 取 n 个干扰项：按 keyFn 去重，排除与正确项同值者；语义题额外排除释义冲突与同汉字词干；pool 按 distractorWords 顺序取 */
  function distractors(pool, item, keyFn, n, type) {
    var seen = {}, out = [], exclude = keyFn(item);
    var isSemantic = (type !== 'kji' && type !== 'k2y');
    var m1 = isSemantic ? wordMetaOf(item, 0) : null;
    var outMetas = [], fallback = [];
    for (var i = 0; i < pool.length && out.length < n; i++) {
      var x = pool[i];
      if (x === item) continue;
      var k = keyFn(x);
      if (k === exclude || seen[k]) continue;
      if (isSemantic) {
        var m2 = wordMetaOf(x, 0);
        if (defsConflict(m1.defSegs, m2.defSegs)) continue;
        if (m1.kanjiStr && m2.kanjiStr && m1.kanjiStr.length >= 2 && m1.kanjiStr === m2.kanjiStr) continue;
        var peerConflict = false;
        for (var j = 0; j < outMetas.length; j++) {
          if (defsConflict(outMetas[j].defSegs, m2.defSegs)) { peerConflict = true; break; }
        }
        if (peerConflict) { fallback.push(x); continue; }
        outMetas.push(m2);
      }
      seen[k] = 1;
      out.push(x);
    }
    for (var f = 0; f < fallback.length && out.length < n; f++) {
      var fx = fallback[f], fk = keyFn(fx);
      if (seen[fk]) continue;
      seen[fk] = 1;
      out.push(fx);
    }
    return out;
  }

  /* 单题：按题型生成题干与选项，answer 为正确项下标 */
  function makeQuestion(type, item, pool) {
    var opts, dis, answer = -1;
    var disN = optCount() - 1;

    /* 输入题无选项，答案比对见 kanaEq */
    if (type === 'inkana') {
      return { type: type, item: item, opts: [], answer: -1, picked: null, correct: false, pro: null };
    }
    if (type === 'kji') {
      dis = distractors(pool.filter(kanjiQuizOk), item, function (x) { return x[1]; }, disN, type)
        .map(function (x) { return x[1]; });
      opts = shuffle([item[1]].concat(dis));
      answer = opts.indexOf(item[1]);
    } else if (type === 'k2y') {
      /* 读音题干扰项不得与正确项同音 */
      dis = distractors(pool, item, function (x) { return x[0]; }, disN, type)
        .map(function (x) { return x[0]; });
      opts = shuffle([item[0]].concat(dis));
      answer = opts.indexOf(item[0]);
    } else {
      /* c2j 按读音去重；j2c / listen 按释义去重 */
      var keyFn = function (x) { return type === 'c2j' ? x[0] : x[3]; };
      dis = distractors(pool, item, keyFn, disN, type);
      opts = shuffle([item].concat(dis));
      opts.forEach(function (o, i) { if (o === item) answer = i; });
    }

    return { type: type, item: item, opts: opts, answer: answer, picked: null, correct: false, pro: null };
  }

  /* 按需生成单题选项，避免组卷时一次性遍历全库生成上千题的选项造成切换卡顿 */
  function ensureQuestion(q) {
    if (!q || q.opts !== null) return q;
    var pool = q._poolFor ? q._poolFor(q.item, q.type, q.lesson) : [];
    var built = makeQuestion(q.type, q.item, pool);
    q.opts = built.opts;
    q.answer = built.answer;
    q._poolFor = null;
    return q;
  }

  /* 组装一轮题目：onePerWord 为 true 时每词随机抽 1 种题型（用于到期复习），否则遍历全部勾选题型 */
  function composeQuiz(items, types, poolFor, lessonOf, onePerWord) {
    var qs = [], seen = {};
    shuffle(items.slice()).forEach(function (w) {
      if (seen[keyOf(w)]) return;      /* 同一个词只遍历一遍 */
      seen[keyOf(w)] = 1;
      var les = lessonOf(w);
      var avail = shuffle(types.filter(function (t) { return !t.needKanji || kanjiQuizOk(w); }));
      if (onePerWord && avail.length > 1) avail = avail.slice(0, 1);
      avail.forEach(function (t) {
        qs.push({
          type: t.id, item: w, lesson: les,
          opts: t.id === 'inkana' ? [] : null,
          answer: -1, picked: null, correct: false, pro: null,
          _poolFor: t.id === 'inkana' ? null : poolFor
        });
      });
    });
    shuffle(qs);          /* 题序整体打乱 */
    return qs;
  }
  /* 每个词在本轮的题数 */
  function wordTotals(qs) {
    var t = {};
    qs.forEach(function (q) { var k = keyOf(q.item); t[k] = (t[k] || 0) + 1; });
    return t;
  }

  function buildQuiz(lesson) {
    var sel = segSel(lesson);
    var pool = quizPool(lesson, sel);
    var types = activeTypes(lesson, sel);
    var words = shuffle(pool.slice()).slice(0, quizQn(pool.length));   /* 先随机取词 */
    /* 干扰项从全库取 */
    var qs = composeQuiz(words, types, distractorWords, function () { return lesson; });

    spokenKey = '';   /* 新一轮重置自动朗读标记 */
    return {
      lesson: lesson, sig: sel ? sel.join(',') : 'all', sel: sel, qs: qs, i: 0, score: 0,
      mode: quizMode(), proCount: 0, wrong: [], fixed: false, stat: {}, total: wordTotals(qs)
    };
  }
  /* 先看后测：同一轮里先极简速览一批词，再无缝进入这批词的测验 */
  function buildLoopQuiz(lesson) {
    var sel = segSel(lesson);
    var pool = quizPool(lesson, sel);
    var types = activeTypes(lesson, sel);
    var fresh = [], rest = [];
    pool.forEach(function (w) {
      var m = recOf(w);
      if (!m || !m.learnedAt) fresh.push(w); else rest.push(w);
    });
    var words = shuffle(fresh).concat(shuffle(rest)).slice(0, quizQn(pool.length));
    var qs = composeQuiz(words, types, distractorWords, function () { return lesson; });
    spokenKey = '';
    return {
      lesson: lesson, sig: sel ? sel.join(',') : 'all', sel: sel, qs: qs, i: 0, score: 0,
      mode: quizMode(), proCount: 0, wrong: [], fixed: true, stat: {}, total: wordTotals(qs),
      warm: { i: 0, words: words, sig: Date.now() }
    };
  }
  /* 速览卡：只露假名、汉字与一个核心义，不显示词性、例句 */
  function warmView(q) {
    var ws = q.warm.words, i = q.warm.i, w = ws[i];
    var kana = esc(w[0]), kanji = (w[1] && w[1] !== w[0]) ? esc(w[1]) : '';
    var mean = esc((w[3] || '').split(/[；;]/)[0]);
    if (kanji === mean) kanji = '';   /* 汉字与词义相同就不重复显示 */
    var pct = Math.round((i / ws.length) * 100);
    return '<div class="quiz">' +
      '<div class="quiz-head"><span>第 ' + q.lesson + ' 课 · 先看后测 · 第 ' + (i + 1) + ' / ' + ws.length + ' 个词</span>' +
      '<span class="q-badge">速览</span></div>' +
      '<div class="warm-track"><em style="width:' + pct + '%"></em></div>' +
      '<div class="warm-card">' +
      '<div class="warm-kana">' + kana + '</div>' +
      (kanji ? '<div class="warm-kanji">' + kanji + '</div>' : '') +
      '<div class="warm-mean">' + mean + '</div>' +
      '<button class="warm-say" id="warmSay" title="再听一遍">听一遍</button>' +
      '</div>' +
      '<div class="warm-foot">' +
      '<button class="btn" id="warmSkip">直接做题</button>' +
      '<button class="btn primary" id="warmNext">' + (i + 1 >= ws.length ? '开始做题' : '下一个') + '</button>' +
      '</div>' +
      '<div class="kbd-hint"><kbd>空格</kbd> 下一个 · 看完这 ' + ws.length + ' 个词立刻进测验</div>' +
      '</div>';
  }
  /* 速览推进：n 步；走完即无缝切到做题 */
  function warmStep(n) {
    var q = state.quiz;
    if (!q || !q.warm) return;
    q.warm.i = Math.min(q.warm.i + n, q.warm.words.length);
    render();
  }
  /* 单词卡「测这批」：用当前卡片队列直接组一轮题 */
  function quizFromDeck() {
    if (!state.lesson) return;
    var list = DATA[state.lesson] || [];
    var words = state.deck.map(function (i) { return list[i]; }).filter(Boolean);
    if (!words.length) { toast('当前这组没有可测的词'); return; }
    var types = activeTypesByWords(words);
    var qs = composeQuiz(words, types, distractorWords, function () { return state.lesson; });
    spokenKey = '';
    state.quiz = {
      lesson: state.lesson, sig: 'deck', sel: segSel(state.lesson), qs: qs, i: 0, score: 0,
      mode: quizMode(), proCount: 0, wrong: [], fixed: true, stat: {}, total: wordTotals(qs)
    };
    state.looping = false;
    if (state.mode === 'study') savePos();
    state.mode = 'quiz';
    render();
  }
  /* 错题重练：以答错的词组卷，题型沿用当前开关 */
  function buildWrongQuiz(cards) {
    var words = cards.map(function (c) { return c.w; });
    var types = activeTypesByWords(words);
    var lessonMap = {};
    cards.forEach(function (c) { lessonMap[keyOf(c.w)] = c.lesson; });
    var qs = composeQuiz(words, types, distractorWords, function (w) {
      return lessonMap[keyOf(w)] || state.lesson || 1;
    });
    return {
      lesson: state.lesson, scope: state.mode === 'review' ? state.reviewScope : null,
      sig: 'wrong', qs: qs, i: 0, score: 0, proCount: 0, wrong: [],
      avail: availTypesByWords(words).map(function (t) { return t.id; }),
      fixed: true, stat: {}, total: wordTotals(qs)
    };
  }
  /* 结果页的错题清单 */
  function wrongListHtml(list) {
    if (!list || !list.length) return '';
    return '<div class="wrong-list"><h4>本轮错题 <em>' + list.length + ' 个</em></h4>' +
      list.map(function (x) {
        return '<div class="wrong-row">' +
          '<span class="wr-kana">' + esc(x.w[0]) + '</span>' +
          (x.w[1] && x.w[1] !== x.w[0] ? '<span class="wr-kanji">' + esc(x.w[1]) + '</span>' : '') +
          '<span class="wr-mean">' + esc(x.w[3]) + '</span>' +
          '<span class="wr-type">' + typeMeta(x.type).label + '</span>' +
          '</div>';
      }).join('') + '</div>';
  }

  /* ---------- 词表 ---------- */
  /* 词表遮罩：c 隐藏中文、k 隐藏假名；用于做题前自己过一遍 */
  function listMask() {
    var m = store.settings.listMask;
    if (!m) { m = { c: false, k: false }; store.settings.listMask = m; }
    return m;
  }
  function viewList() {
    if (!state.lesson) return '<div class="empty"><b>请先选择一课</b></div>';
    var list = DATA[state.lesson] || [];
    if (!list.length) return '<div class="empty"><b>本课词表暂缺</b></div>';
    var stl = lessonStats(state.lesson);

    function rowHtml(w, i) {
      var lv = lvOf(w);
      var hasKanji = w[1] && w[1] !== w[0];
      var mk = listMask();
      var cls = 'wl-row';
      if (mk.c) cls += ' mask-mean';
      if (mk.k) cls += ' mask-read';
      if (state.wlReveal === i && state.wlRevealLesson === state.lesson) cls += ' revealed';
      return '<div class="' + cls + '" data-word="' + i + '">' +
        '<span class="wl-idx">' + (i + 1) + '</span>' +
        '<span class="wl-main"><span class="wl-kana"><span class="wl-read">' + esc(w[0]) + '</span>' + (hasKanji ? '<em>' + esc(w[1]) + '</em>' : '') + '</span>' +
        '<div class="wl-mean">' + esc(w[3]) + '</div></span>' +
        '<span class="wl-pos">' + esc(w[2] || '') + '</span>' +
        (lv >= LV_MAX ? '<span class="wl-pro" title="掌握度满 ' + proNeed() + ' 分，仅在复习中复习">掌握</span>' : '') +
        '<span class="dot lv' + lv + '" title="' + ['未学习', '忘记', '模糊', '掌握'][lv] + '"></span>' +
        '</div>';
    }

    var segs = segsOf(state.lesson);
    var sel = segSel(state.lesson);
    var rows;
    if (segs.length > 1) {
      rows = segs.map(function (seg, gi) {
        if (sel && sel.indexOf(gi) < 0) return '';
        var body = '';
        for (var j = seg.from; j < seg.to; j++) body += rowHtml(list[j], j);
        var collapsed = !!state.collapsed[state.lesson + '|' + gi];
        return '<div class="wl-group' + (collapsed ? ' is-off' : '') + '">' +
          '<div class="wl-ghead" data-gtoggle="' + gi + '">' +
          '<span class="wl-gname">' + esc(seg.t) + '</span>' +
          '<span class="wl-gnum">' + seg.n + ' 词</span>' +
          '<span class="wl-gright">' +
          '<button class="wl-gtest" data-qtest="' + gi + '" title="只测验这一组">测这组</button>' +
          '<i class="wl-garrow"></i></span></div>' +
          '<div class="wl-gbody">' + body + '</div></div>';
      }).join('');
    } else {
      rows = list.map(rowHtml).join('');
    }

    var shown = sel ? segWords(state.lesson, sel).length : list.length;
    var mk = listMask();
    return '<div class="study">' + segChips(state.lesson) +
      '<div class="study-head list-head"><div class="prog"><div class="prog-top"><b>第 ' + state.lesson + ' 课 · ' + esc(META[state.lesson] || '') + '</b></div></div>' +
      '<div class="toggles"><span class="head-cnt">' + shown + ' 词' +
      (stl.pro ? ' · 掌握 ' + stl.pro : '') + (sel ? ' · 全课 ' + list.length : '') + '</span>' +
      '<button class="chip ' + (mk.c ? 'on' : '') + '" data-mask="c">隐藏中文</button>' +
      '<button class="chip ' + (mk.k ? 'on' : '') + '" data-mask="k">隐藏假名</button>' +
      '<button class="btn" id="blindListBtn" style="height:28px;padding:0 10px;font-size:11.5px">盲听连播</button></div></div>' +
      ((mk.c || mk.k) ? '<p class="wl-mask-tip">遮罩已开：先自己回想，悬停或用手指点一行可就地揭开。</p>' : '') +
      '<div class="word-list">' + rows + '</div></div>';
  }

  /* ---------- 搜索 ---------- */
  function viewSearch() {
    var q = state.query.trim().toLowerCase();
    var hits = allWords().filter(function (x) {
      var w = x.w;
      return (w[0] + w[1] + w[3]).toLowerCase().indexOf(q) >= 0;
    }).slice(0, 80);

    if (!hits.length) return '<div class="search-res"><div class="empty"><b>未找到「' + esc(state.query) + '」相关词条</b><p>支持按假名、汉字或中文释义搜索。</p></div></div>';

    var rows = hits.map(function (x) {
      var w = x.w;
      var hasKanji = w[1] && w[1] !== w[0];
      return '<div class="wl-row" data-jump="' + x.lesson + '" data-idx="' + (DATA[x.lesson] || []).indexOf(w) + '">' +
        '<span class="wl-idx">' + x.lesson + '</span>' +
        '<span class="wl-main"><span class="wl-kana">' + esc(w[0]) + (hasKanji ? '<em>' + esc(w[1]) + '</em>' : '') + '</span>' +
        '<div class="wl-mean">' + esc(w[3]) + '</div></span>' +
        '<span class="wl-pos">' + esc(w[2] || '') + '</span>' +
        '</div>';
    }).join('');
    return '<div class="search-res"><p class="section-title">「' + esc(state.query) + '」命中 ' + hits.length + ' 条（点击进入对应课次）</p><div class="word-list">' + rows + '</div></div>';
  }

  /* ---------- 专项训练：数字听写 / 生活场景 / 外来语 ---------- */
  var JP_D = ['', 'いち', 'に', 'さん', 'よん', 'ご', 'ろく', 'なな', 'はち', 'きゅう'];
  function jpNumUnder10000(n) {
    if (n === 0) return 'ぜろ';
    var s = '';
    var th = Math.floor(n / 1000); n %= 1000;
    if (th) s += (th === 1 ? 'せん' : th === 3 ? 'さんぜん' : th === 8 ? 'はっせん' : JP_D[th] + 'せん');
    var hu = Math.floor(n / 100); n %= 100;
    if (hu) s += (hu === 1 ? 'ひゃく' : hu === 3 ? 'さんびゃく' : hu === 6 ? 'ろっぴゃく' : hu === 8 ? 'はっぴゃく' : JP_D[hu] + 'ひゃく');
    var te = Math.floor(n / 10); n %= 10;
    if (te) s += (te === 1 ? 'じゅう' : JP_D[te] + 'じゅう');
    if (n) s += JP_D[n];
    return s;
  }
  function jpNum(n) {
    if (n === 0) return 'ぜろ';
    var man = Math.floor(n / 10000), rest = n % 10000;
    return (man ? jpNumUnder10000(man) + 'まん' : '') + (rest ? jpNumUnder10000(rest) : '');
  }
  var JP_MONTHS = ['', 'いちがつ', 'にがつ', 'さんがつ', 'しがつ', 'ごがつ', 'ろくがつ', 'しちがつ', 'はちがつ', 'くがつ', 'じゅうがつ', 'じゅういちがつ', 'じゅうにがつ'];
  var JP_DAYS = {
    1:'ついたち',2:'ふつか',3:'みっか',4:'よっか',5:'いつか',6:'むいか',7:'なのか',8:'ようか',9:'ここのか',10:'とおか',
    14:'じゅうよっか',20:'はつか',24:'にじゅうよっか'
  };
  function jpDay(d) { return JP_DAYS[d] || (jpNumUnder10000(d) + 'にち'); }
  var JP_HOURS = ['', 'いちじ', 'にじ', 'さんじ', 'よじ', 'ごじ', 'ろくじ', 'しちじ', 'はちじ', 'くじ', 'じゅうじ', 'じゅういちじ', 'じゅうにじ'];
  var JP_MINS = { 1:'いっぷん', 3:'さんぷん', 4:'よんぷん', 6:'ろっぷん', 8:'はっぷん', 10:'じゅっぷん' };
  function jpMin(m) {
    if (!m) return '';
    if (m <= 10) return JP_MINS[m] || (JP_D[m] + 'ふん');
    var te = Math.floor(m / 10), u = m % 10;
    if (u === 0) return (te === 1 ? 'じゅっぷん' : JP_D[te] + 'じゅっぷん');
    return (te === 1 ? 'じゅう' : JP_D[te] + 'じゅう') + (JP_MINS[u] || (JP_D[u] + 'ふん'));
  }
  function randInt(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
  function effectiveNumLevel() {
    if (state.numLevel && state.numLevel !== 'auto') return state.numLevel;
    var prog = userProgressLesson();
    if (prog <= 15) return 'basic';
    if (prog <= 48) return 'mid';
    return 'full';
  }
  function pickNumCatWeighted(cats) {
    var w = state.numWeak || {}, total = 0;
    var weights = cats.map(function (c) { var wt = 1 + (w[c] || 0); total += wt; return wt; });
    var r = Math.random() * total;
    for (var i = 0; i < cats.length; i++) {
      r -= weights[i];
      if (r <= 0) return cats[i];
    }
    return cats[0];
  }
  function genNumItem(cat) {
    var cats = ['num', 'yen', 'date', 'time', 'counter'];
    var c = (cat && cat !== 'all') ? cat : pickNumCatWeighted(cats);
    var lv = effectiveNumLevel();
    var label = '', tts = '', display = '', accepts = [], hint = '', dis = [];
    if (c === 'num') {
      var poolN = lv === 'basic'
        ? [randInt(11, 99), randInt(1, 9) * 100, randInt(100, 999)]
        : (lv === 'mid'
          ? [randInt(11, 99), randInt(100, 999), randInt(1000, 9999), [300, 600, 800, 3000, 8000][randInt(0, 4)]]
          : [randInt(100, 999), randInt(1000, 9999), randInt(10000, 99999), [300, 600, 800, 3000, 8000, 12500, 34800][randInt(0, 6)]]);
      var n = poolN[randInt(0, poolN.length - 1)];
      label = '数字'; tts = jpNum(n); display = String(n);
      accepts = [String(n)]; hint = '输入阿拉伯数字，如 3800';
      dis = [n + 100, Math.max(1, n - 10), n * 10, n + 200].map(function (x) { return String(x); });
    } else if (c === 'yen') {
      var yenPool = lv === 'basic'
        ? [100, 150, 200, 350, 500, 800, 1200, 1500, 2000, 3000]
        : [108, 150, 298, 380, 490, 650, 880, 1280, 1480, 1980, 2400, 3200, 3980, 4800, 6500, 8400, 12800, 29800];
      var y = (lv === 'full' && Math.random() < 0.4) ? (randInt(1, 95) * 100 + [0, 50, 80][randInt(0, 2)]) : yenPool[randInt(0, yenPool.length - 1)];
      label = '金额'; tts = jpNum(y) + 'えん'; display = y.toLocaleString() + ' 円';
      accepts = [String(y), y + '円', y + '元']; hint = '输入金额数字即可，如 1480';
      dis = [y + 100, Math.max(10, y - 100), y + 1000, Math.round(y / 10) * 10 + 50].map(function (x) { return x.toLocaleString() + ' 円'; });
    } else if (c === 'date') {
      var m = randInt(1, 12);
      var specialDays = lv === 'basic' ? [1, 2, 3, 5, 10, 11, 12, 15, 25] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 14, 20, 24, randInt(11, 28)];
      var d = specialDays[randInt(0, specialDays.length - 1)];
      label = '日期'; tts = JP_MONTHS[m] + jpDay(d); display = m + '月' + d + '日';
      accepts = [m + '/' + d, m + '-' + d, m + '.' + d, m + '月' + d + '日', m + '月' + d];
      hint = '输入 月/日，如 4/8';
      dis = [
        (m === 4 ? 7 : 4) + '月' + d + '日',
        m + '月' + (d === 4 ? 8 : d === 8 ? 4 : Math.min(28, d + 1)) + '日',
        (m === 7 ? 9 : 7) + '月' + d + '日',
        d <= 12 ? (d + '月' + m + '日') : (m + '月' + Math.max(1, d - 2) + '日')
      ];
    } else if (c === 'time') {
      var h = randInt(1, 12);
      var mins = lv === 'basic' ? [0, 15, 30, 45] : [0, 5, 10, 15, 20, 30, 40, 45, 50];
      var mm = mins[randInt(0, mins.length - 1)];
      var mStr = pad2(mm);
      label = '时间'; tts = JP_HOURS[h] + jpMin(mm); display = h + ':' + mStr;
      accepts = [h + ':' + mStr, h + '点' + mm, h + '点' + mm + '分', mm === 0 ? String(h) : h + ':' + mm];
      if (mm === 0) accepts.push(h + '点', h + '时');
      hint = '输入 时:分，如 9:30 或 4:00';
      dis = [
        (h === 4 ? 7 : 4) + ':' + mStr,
        h + ':' + pad2((mm + 15) % 60),
        (h === 9 ? 7 : 9) + ':' + mStr,
        h + ':' + pad2((mm + 30) % 60)
      ];
    } else {
      var sub = randInt(0, 2);
      var maxCnt = lv === 'basic' ? 5 : 10;
      if (sub === 0) {
        var pn = randInt(1, maxCnt);
        var pKana = ['', 'ひとり', 'ふたり', 'さんにん', 'よにん', 'ごにん', 'ろくにん', 'しちにん', 'はちにん', 'きゅうにん', 'じゅうにん'][pn];
        label = '人数'; tts = pKana; display = pn + '人';
        accepts = [String(pn), pn + '人']; hint = '输入数字即可，如 2';
        dis = [1, 2, 4, 7].filter(function (x) { return x !== pn; }).concat([pn + 1]).slice(0, 4).map(function (x) { return x + '人'; });
      } else if (sub === 1) {
        var fn = randInt(1, maxCnt);
        var fKana = ['', 'いっかい', 'にかい', 'さんがい', 'よんかい', 'ごかい', 'ろっかい', 'ななかい', 'はっかい', 'きゅうかい', 'じゅっかい'][fn];
        label = '楼层'; tts = fKana; display = fn + '楼 (' + fn + '階)';
        accepts = [String(fn), fn + '楼', fn + '层', fn + '階']; hint = '输入数字即可，如 3';
        dis = [1, 3, 6, 8].filter(function (x) { return x !== fn; }).concat([fn + 2]).slice(0, 4).map(function (x) { return x + '楼 (' + x + '階)'; });
      } else {
        var gn = randInt(1, maxCnt);
        var gKana = ['', 'ひとつ', 'ふたつ', 'みっつ', 'よっつ', 'いつつ', 'むっつ', 'ななつ', 'やっつ', 'ここのつ', 'とお'][gn];
        label = '数量'; tts = gKana; display = gn + '个';
        accepts = [String(gn), gn + '个']; hint = '输入数字即可，如 4';
        dis = [2, 4, 6, 8].filter(function (x) { return x !== gn; }).concat([gn + 1]).slice(0, 4).map(function (x) { return x + '个'; });
      }
    }
    var opts = [display];
    dis.forEach(function (x) { if (opts.length < 4 && opts.indexOf(x) < 0) opts.push(x); });
    while (opts.length < 4) opts.push(display + ' ');
    opts = shuffle(opts);
    return {
      cat: c, label: label, tts: tts, display: display, accepts: accepts, hint: hint,
      opts: opts, answer: opts.indexOf(display), picked: null, inputVal: '', correct: false,
      shownAt: Date.now(), elapsed: 0
    };
  }
  function normNumStr(s) {
    return String(s || '').trim()
      .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 65248); })
      .replace(/[：]/g, ':').replace(/[／]/g, '/').replace(/[,，\s]/g, '').toLowerCase();
  }
  function nextNumQuestion(autoPlay) {
    state.numCur = genNumItem(state.numCat);
    render();
    if (autoPlay !== false) speak(state.numCur.tts);
    setTimeout(function () { var inp = document.getElementById('numInput'); if (inp) inp.focus(); }, 20);
  }
  function settleNumAnswer(ok, inputText) {
    var cur = state.numCur;
    if (!cur || cur.picked !== null) return;
    cur.picked = inputText;
    cur.correct = ok;
    cur.elapsed = elapsedMs(cur.shownAt) || (Date.now() - cur.shownAt);
    state.numStat.n++;
    if (!state.numWeak) state.numWeak = {};
    if (ok) {
      state.numStat.ok++; state.numStat.streak++;
      if ((state.numWeak[cur.cat] || 0) > 0) state.numWeak[cur.cat]--;
    } else {
      state.numStat.streak = 0;
      state.numWeak[cur.cat] = Math.min(6, (state.numWeak[cur.cat] || 0) + 2);
    }
    if (cur.elapsed > 0 && cur.elapsed < 30000) state.numStat.totalMs += cur.elapsed;
    render();
  }
  function viewSpecialNum() {
    if (!state.numCur) {
      state.numCur = genNumItem(state.numCat);
      setTimeout(function () { if (state.numCur) speak(state.numCur.tts); }, 40);
    }
    var cur = state.numCur, st = state.numStat;
    var cats = [['all', '全部随机'], ['num', '数字'], ['yen', '金额'], ['date', '日期'], ['time', '时间'], ['counter', '量词(人/楼/个)']];
    var lvNames = { basic: '入门', mid: '进阶', full: '高阶' };
    var lvs = [['auto', '随进度(' + lvNames[effectiveNumLevel()] + ')'], ['basic', '入门'], ['mid', '进阶'], ['full', '高阶']];
    var bar = '<div class="sp-bar">' +
      '<div class="sp-chips">' + cats.map(function (x) {
        return '<button class="chip ' + (state.numCat === x[0] ? 'on' : '') + '" data-numcat="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="sp-chips">' +
      '<button class="chip ' + (state.numMode === 'input' ? 'on' : '') + '" data-nummode="input">听写输入</button>' +
      '<button class="chip ' + (state.numMode === 'choice' ? 'on' : '') + '" data-nummode="choice">四选一</button>' +
      '</div></div>' +
      '<div class="sp-bar" style="margin-top:-6px"><div class="sp-chips">' + lvs.map(function (x) {
        return '<button class="chip ' + (state.numLevel === x[0] ? 'on' : '') + '" data-numlv="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</div></div>';

    var avg = st.n ? (st.totalMs / st.n / 1000).toFixed(1) + 's' : '--';
    var rate = st.n ? Math.round((st.ok / st.n) * 100) + '%' : '--';
    var statRow = '<div class="quiz-head"><span>已练 ' + st.n + ' 题 · 正确率 ' + rate + ' · 连胜 ' + st.streak + ' · 平均反应 ' + avg + '</span>' +
      '<span class="q-badge">' + cur.label + '</span></div>';

    var revealed = cur.picked !== null;
    var bodyHtml = '';
    if (state.numMode === 'input') {
      bodyHtml = '<div class="num-input-box">' +
        '<input class="num-input ' + (revealed ? (cur.correct ? 'ok' : 'no') : '') + '" id="numInput" type="text" autocomplete="off" placeholder="' + esc(cur.hint) + '" value="' + esc(cur.inputVal || '') + '"' + (revealed ? ' disabled' : '') + '>' +
        '</div>';
    } else {
      bodyHtml = '<div class="opts">' + cur.opts.map(function (o, i) {
        var cls = 'opt';
        if (revealed) {
          if (i === cur.answer) cls += ' right';
          else if (i === cur.picked) cls += ' wrong';
          cls += ' done';
        }
        return '<button class="' + cls + '" data-numopt="' + i + '"><span class="idx">' + 'ABCD'[i] + '</span><span>' + esc(o) + '</span></button>';
      }).join('') + '</div>';
    }

    var fb = '';
    if (revealed) {
      var sec = (cur.elapsed / 1000).toFixed(1) + 's';
      fb = cur.correct
        ? '正确（' + sec + '）· ' + esc(cur.display) + ' [' + esc(cur.tts) + ']'
        : '答案：' + esc(cur.display) + ' [' + esc(cur.tts) + ']';
    }

    return '<div class="quiz">' + bar + statRow +
      '<div class="q-card">' +
      '<button class="q-play" id="numPlayBtn"><span>♪</span><b>点击重听</b></button>' +
      '<div class="q-tip">' + (revealed ? esc(cur.tts) : '听发音，快速反应作答') + '</div>' +
      bodyHtml +
      '<div class="quiz-foot"><div class="feedback ' + (revealed ? (cur.correct ? 'ok' : 'no') : '') + '">' + fb + '</div>' +
      (revealed ? '<button class="btn dark" id="numNextBtn">下一题</button>'
        : (state.numMode === 'input' ? '<button class="btn dark" id="numSubmitBtn">提交</button>' : '')) +
      '</div></div>' +
      '<div class="kbd-hint"><kbd>Enter</kbd> 提交/下一题 · <kbd>S</kbd>/<kbd>R</kbd> 重听' + (state.numMode === 'choice' ? ' · <kbd>1</kbd>-<kbd>4</kbd> 选择' : '') + '</div></div>';
  }

  /* 用户当前已学到的最大课次：按整课完全掌握判定（若尚未有完全掌握的课则取当前课或 1） */
  function userProgressLesson() {
    var maxL = 0;
    Object.keys(DATA).forEach(function (k) {
      var n = +k;
      var st = lessonStats(n);
      if (st.total > 0 && st.mastered >= st.total && n > maxL) maxL = n;
    });
    return maxL || store.last || 1;
  }
  /* 弱项优先抽样：错得多、未掌握的排在前面，同时保留随机性 */
  function pickByWeakFirst(cards, cap) {
    var weak = [], unmastered = [], mastered = [];
    shuffle(cards.slice()).forEach(function (c) {
      var w = c.w;
      if (errOf(w) > 0) weak.push(c);
      else if (lvOf(w) < LV_MAX) unmastered.push(c);
      else mastered.push(c);
    });
    weak.sort(function (a, b) { return errOf(b.w) - errOf(a.w); });
    return weak.concat(unmastered, mastered).slice(0, cap);
  }
  /* 片假名外来语池提取（自动从 DATA 筛选纯片假名词条，去重） */
  var kataCache = null;
  function allKataWords() {
    if (kataCache) return kataCache;
    var out = [], seen = {};
    Object.keys(DATA).forEach(function (k) {
      var n = +k;
      (DATA[k] || []).forEach(function (w, i) {
        if (!/^[\u30A1-\u30F6ー・]+$/.test(w[0] || '')) return;
        var key = keyOf(w);
        if (seen[key]) return;
        seen[key] = 1;
        out.push({ lesson: n, w: w, i: i, pro: false });
      });
    });
    kataCache = out;
    return out;
  }
  function kataPoolFiltered() {
    var all = allKataWords(), f = state.kataFilter || 'progress', prog = userProgressLesson();
    if (f === 'progress') return all.filter(function (c) { return c.lesson <= prog; });
    if (f === 'up') return all.filter(function (c) { return c.lesson <= 48; });
    if (f === 'mid') return all.filter(function (c) { return c.lesson >= 49 && c.lesson <= 80; });
    if (f === 'hi') return all.filter(function (c) { return c.lesson >= 81; });
    if (f === 'unlearned') return all.filter(function (c) { return c.lesson <= prog && lvOf(c.w) < LV_MAX; });
    return all;
  }
  function activeSceneObj() {
    var list = (typeof LIFE_SCENES !== 'undefined') ? LIFE_SCENES : [];
    return list.filter(function (s) { return s.id === state.sceneId; })[0] || list[0] || { id: '', name: '生活场景', desc: '', words: [] };
  }
  function buildSpecialQuiz(cards, isKata) {
    if (!cards.length) return { qs: [], i: 0, score: 0, proCount: 0, wrong: [], stat: {}, total: {} };
    var cap = quizQn(cards.length);
    if (isKata && (!cap || cap > 30)) cap = Math.min(cards.length, 20);
    var picked = pickByWeakFirst(cards, cap);
    var words = picked.map(function (c) { return c.w; });
    var types = isKata
      ? QUIZ_TYPES.filter(function (t) { return !t.needKanji && (t.id !== 'listen' || ('speechSynthesis' in window)); })
      : activeTypesByWords(words);
    var lessonMap = {};
    picked.forEach(function (c) { lessonMap[keyOf(c.w)] = c.lesson || 1; });
    var qs = composeQuiz(words, types, function (w, tid, les) {
      /* 优先从同专项池里全量按混淆度排序，不够再从全库补齐 */
      var local = words.filter(function (x) { return x !== w && x[3] !== w[3] && x[0] !== w[0]; });
      if (local.length >= 12) return sortByConfuse(local, w, tid, les);
      return sortByConfuse(local, w, tid, les).concat(distractorWords(w, tid, les));
    }, function (w) { return lessonMap[keyOf(w)] || 1; }, true);
    spokenKey = '';
    return { qs: qs, i: 0, score: 0, proCount: 0, wrong: [], stat: {}, total: wordTotals(qs) };
  }
  /* 高频自他动词配对库 & 副词/拟声拟态词库 */
  var TRANS_WORDS = [
    ['あく', '開く', '动1(自)', '开、打开（门/店等自动开）', '配对：他动词「開ける (あける)」· ドアが開く'],
    ['あける', '開ける', '动2(他)', '打开、开启（人为打开）', '配对：自动词「開く (あく)」· ドアを開ける'],
    ['しまる', '閉まる', '动1(自)', '关闭、关上（自动关）', '配对：他动词「閉める (しめる)」· 窓が閉まる'],
    ['しめる', '閉める', '动2(他)', '关、关闭（人为关）', '配对：自动词「閉まる (しまる)」· 窓を閉める'],
    ['はじまる', '始まる', '动1(自)', '开始（会议/课程等开始）', '配对：他动词「始める (はじめる)」· 授業が始まる'],
    ['はじめる', '始める', '动2(他)', '开始做某事（人为开始）', '配对：自动词「始まる (はじまる)」· 仕事を始める'],
    ['おわる', '終わる', '动1(自)', '结束、完结', '配对：他动词「終える (おえる)」· 会議が終わる'],
    ['おえる', '終える', '动2(他)', '做完、结束（某任务）', '配对：自动词「終わる (おわる)」· 宿題を終える'],
    ['はいる', '入る', '动1(自)', '进入、进来', '配对：他动词「入れる (いれる)」· 部屋に入る'],
    ['いれる', '入れる', '动2(他)', '放入、装入', '配对：自动词「入る (はいる)」· かばんに入れる'],
    ['でる', '出る', '动2(自)', '出去、出来、出发', '配对：他动词「出す (だす)」· 家を出る'],
    ['だす', '出す', '动1(他)', '拿出、寄出、提交', '配对：自动词「出る (でる)」· レポートを出す'],
    ['つく', '付く', '动1(自)', '灯亮、附上、沾上', '配对：他动词「付ける (つける)」· 電気が付く'],
    ['つける', '付ける', '动2(他)', '开灯、贴上、附上', '配对：自动词「付く (つく)」· 電気を付ける'],
    ['きえる', '消える', '动2(自)', '熄灭、消失', '配对：他动词「消す (けす)」· 火が消える'],
    ['けす', '消す', '动1(他)', '关灯、熄灭、擦掉', '配对：自动词「消える (きえる)」· 電気を消す'],
    ['こわれる', '壊れる', '动2(自)', '坏掉、损坏', '配对：他动词「壊す (こわす)」· 携帯が壊れる'],
    ['こわす', '壊す', '动1(他)', '弄坏、破坏', '配对：自动词「壊れる (こわれる)」· おもちゃを壊す'],
    ['おちる', '落ちる', '动2(自)', '掉落、落下、落榜', '配对：他动词「落とす (おとす)」· 葉が落ちる'],
    ['おとす', '落とす', '动1(他)', '弄丢、使落下', '配对：自动词「落ちる (おちる)」· 財布を落とす'],
    ['きまる', '決まる', '动1(自)', '决定下来（结果定好）', '配对：他动词「決める (きめる)」· 日程が決まる'],
    ['きめる', '決める', '动2(他)', '决定、选定（人为决定）', '配对：自动词「決まる (きまる)」· メニューを決める'],
    ['みつかる', '見つかる', '动1(自)', '被找到、被发现', '配对：他动词「見つける (みつける)」· 鍵が見つかる'],
    ['みつける', '見つける', '动2(他)', '找到、发现（主动找）', '配对：自动词「見つかる (みつかる)」· 仕事を見つける']
  ];
  var advCache = null;
  function allAdverbWords(scope) {
    if (!advCache) {
      var out = [], seen = {};
      Object.keys(DATA).forEach(function (k) {
        var n = +k;
        (DATA[k] || []).forEach(function (w, i) {
          var pos = w[2] || '', ka = w[0] || '';
          var isOnomat = /^(..)\1$/.test(ka) || /^[ぁ-んァ-ン]+[っッ][ぁ-んァ-ン]+り$/.test(ka) || /^[ぁ-んァ-ン]+ん[ぁ-んァ-ン]+り$/.test(ka);
          if (!/副/.test(pos) && !isOnomat) return;
          var key = keyOf(w);
          if (seen[key]) return;
          seen[key] = 1;
          out.push({ lesson: n, w: w, i: i, pro: false });
        });
      });
      advCache = out;
    }
    if (scope === 'progress') {
      var prog = userProgressLesson();
      return advCache.filter(function (c) { return c.lesson <= prog; });
    }
    return advCache;
  }

  /* 活用变形测验 */
  function buildConjQuiz(scope) {
    var pool = [], prog = userProgressLesson();
    Object.keys(DATA).forEach(function (k) {
      var n = +k;
      if (scope === 'progress' && n > prog) return;
      (DATA[k] || []).forEach(function (w) {
        var pos = w[2] || '';
        if (scope === 'verb' && !/动/.test(pos)) return;
        if (scope === 'adj' && !/形/.test(pos)) return;
        var c = conjugateWord(w);
        if (c) pool.push({ lesson: n, w: w, conj: c });
      });
    });
    if (!pool.length) return { qs: [], i: 0, score: 0 };
    var picked = pickByWeakFirst(pool, 20);
    var qs = picked.map(function (x) {
      var f = x.conj.forms[randInt(0, x.conj.forms.length - 1)];
      var opts = [f.val];
      (f.wrongs || []).forEach(function (wr) { if (opts.length < 4 && wr && opts.indexOf(wr) < 0) opts.push(wr); });
      while (opts.length < 4) opts.push(x.w[0] + '…');
      opts = shuffle(opts);
      return {
        item: x.w, kind: x.conj.kind, targetLabel: f.label,
        rule: x.conj.kind + ' · ' + f.label + '：' + x.w[0] + ' → ' + f.val,
        opts: opts, answer: opts.indexOf(f.val), picked: null, correct: false
      };
    });
    return { qs: qs, i: 0, score: 0 };
  }
  function viewSpecialConj() {
    if (!state.conjQuiz) state.conjQuiz = buildConjQuiz(state.conjScope);
    var q = state.conjQuiz, prog = userProgressLesson();
    var scopes = [['progress', '已学进度 (1–' + prog + '课)'], ['verb', '全书动词'], ['adj', '全书形容词'], ['all', '全部词类']];
    var bar = '<div class="sp-bar"><div class="sp-chips">' + scopes.map(function (s) {
      return '<button class="chip ' + (state.conjScope === s[0] ? 'on' : '') + '" data-conjscope="' + s[0] + '">' + s[1] + '</button>';
    }).join('') + '</div></div>';
    if (!q.qs.length) return '<div class="sp-wrap">' + bar + '<div class="empty"><b>当前范围暂无可变形的动词或形容词</b></div></div>';
    if (q.i >= q.qs.length) {
      return '<div class="sp-wrap">' + bar + '<div class="q-card result"><div class="score">' + q.score + '<small> / ' + q.qs.length + '</small></div>' +
        '<p>活用变形测验完成</p><div class="continue-row" style="justify-content:center;margin-top:22px">' +
        '<button class="btn primary" id="conjAgainBtn">再来一轮</button></div></div></div>';
    }
    var cur = q.qs[q.i], revealed = (cur.picked !== null && cur.picked !== undefined);
    var kj = hasKanji(cur.item) ? '（' + esc(cur.item[1]) + '）' : '';
    var opts = cur.opts.map(function (o, i) {
      var cls = 'opt';
      if (revealed) { if (i === cur.answer) cls += ' right'; else if (i === cur.picked) cls += ' wrong'; cls += ' done'; }
      return '<button class="' + cls + '" data-conjopt="' + i + '"><span class="idx">' + 'ABCD'[i] + '</span><span class="jp">' + esc(o) + '</span></button>';
    }).join('');
    var fb = revealed ? (cur.correct ? '正确' : '正确变形：' + esc(cur.opts[cur.answer])) : '';
    return '<div class="sp-wrap">' + bar +
      '<div class="quiz"><div class="quiz-head"><span>活用变形 · 第 ' + (q.i + 1) + ' / ' + q.qs.length + ' 题</span>' +
      '<span class="q-badge">' + esc(cur.kind) + '</span></div>' +
      '<div class="q-card">' +
      '<div class="q-word">' + esc(cur.item[0]) + '<small style="font-size:20px;color:var(--muted)">' + kj + '</small></div>' +
      '<div class="q-tip">' + esc(cur.item[3]) + ' → 请选择「<b>' + esc(cur.targetLabel) + '</b>」</div>' +
      '<div class="opts">' + opts + '</div>' +
      '<div class="quiz-foot"><div class="feedback ' + (revealed ? (cur.correct ? 'ok' : 'no') : '') + '">' + fb + '</div>' +
      (revealed ? '<button class="btn dark" id="conjNextBtn">下一题</button>' : '') +
      '</div>' + (revealed && cur.rule ? '<div class="part-exp">' + esc(cur.rule) + '</div>' : '') +
      '</div><div class="kbd-hint"><kbd>1</kbd>-<kbd>4</kbd> 选择 · <kbd>Enter</kbd> 下一题 · <kbd>S</kbd>/<kbd>R</kbd> 发音</div></div></div>';
  }

  /* 高频助词填空（は/が/に/で/を 等） */
  function buildPartQuiz() {
    var list = (typeof PARTICLE_QUIZ !== 'undefined') ? PARTICLE_QUIZ : [];
    var prog = userProgressLesson();
    var maxLv = prog <= 24 ? 1 : (prog <= 48 ? 2 : 3);
    var pool = list.filter(function (x) {
      if (state.partScope === 'progress' && x.lv > maxLv) return false;
      if (state.partCat !== 'all' && x.cat !== state.partCat) return false;
      return true;
    });
    if (!pool.length) return { qs: [], i: 0, score: 0 };
    var wk = state.partWeak || {};
    var sorted = shuffle(pool.slice()).sort(function (a, b) { return (wk[b.q] || 0) - (wk[a.q] || 0); });
    var picked = sorted.slice(0, Math.min(15, sorted.length));
    var qs = picked.map(function (x) {
      var opts = shuffle(x.opts.slice());
      return {
        q: x.q, ans: x.ans, zh: x.zh, exp: x.exp, lv: x.lv,
        full: x.q.replace('（　）', x.ans),
        opts: opts, answer: opts.indexOf(x.ans), picked: null, correct: false
      };
    });
    return { qs: qs, i: 0, score: 0 };
  }
  function viewSpecialPart() {
    if (!state.partQuiz) state.partQuiz = buildPartQuiz();
    var q = state.partQuiz, prog = userProgressLesson();
    var cats = [['all', '全部助词'], ['wa_ga', 'は / が'], ['ni_de', 'に / で'], ['wo_ni', 'を / に'], ['other', '其他(と/から/より)']];
    var bar = '<div class="sp-bar"><div class="sp-chips">' + cats.map(function (c) {
      return '<button class="chip ' + (state.partCat === c[0] ? 'on' : '') + '" data-partcat="' + c[0] + '">' + c[1] + '</button>';
    }).join('') + '</div><div class="sp-chips">' +
      '<button class="chip ' + (state.partScope === 'progress' ? 'on' : '') + '" data-partscope="' + (state.partScope === 'progress' ? 'all' : 'progress') + '">' +
      (state.partScope === 'progress' ? '进度 1–' + prog + '课' : '全部难度') + '</button></div></div>';
    if (!q.qs.length) return '<div class="sp-wrap">' + bar + '<div class="empty"><b>当前筛选下暂无助词题目</b></div></div>';
    if (q.i >= q.qs.length) {
      return '<div class="sp-wrap">' + bar + '<div class="q-card result"><div class="score">' + q.score + '<small> / ' + q.qs.length + '</small></div>' +
        '<p>助词填空练习完成</p><div class="continue-row" style="justify-content:center;margin-top:22px">' +
        '<button class="btn primary" id="partAgainBtn">再来一轮</button></div></div></div>';
    }
    var cur = q.qs[q.i], revealed = (cur.picked !== null && cur.picked !== undefined);
    var blank = revealed ? '<em class="part-ans">' + esc(cur.ans) + '</em>' : '<em class="part-blank">　</em>';
    var sentHtml = esc(cur.q).replace('（　）', blank);
    var opts = cur.opts.map(function (o, i) {
      var cls = 'opt';
      if (revealed) { if (i === cur.answer) cls += ' right'; else if (i === cur.picked) cls += ' wrong'; cls += ' done'; }
      return '<button class="' + cls + '" data-partopt="' + i + '"><span class="idx">' + 'ABCD'[i] + '</span><span class="jp">' + esc(o) + '</span></button>';
    }).join('');
    var fb = revealed ? (cur.correct ? '正确' : '正确答案：' + esc(cur.ans)) : '';
    return '<div class="sp-wrap">' + bar +
      '<div class="quiz"><div class="quiz-head"><span>助词填空 · 第 ' + (q.i + 1) + ' / ' + q.qs.length + ' 题</span>' +
      '<span class="q-badge">N' + (6 - cur.lv) + '</span></div>' +
      '<div class="q-card">' +
      '<div class="part-sent">' + sentHtml + '</div>' +
      '<div class="q-tip">' + esc(cur.zh) + (revealed ? ' <button class="chip" id="partPlayBtn" style="margin-left:6px">♪ 朗读整句</button>' : '') + '</div>' +
      '<div class="opts">' + opts + '</div>' +
      '<div class="quiz-foot"><div class="feedback ' + (revealed ? (cur.correct ? 'ok' : 'no') : '') + '">' + fb + '</div>' +
      (revealed ? '<button class="btn dark" id="partNextBtn">下一题</button>' : '') +
      '</div>' + (revealed ? '<div class="part-exp">' + esc(cur.exp) + '</div>' : '') +
      '</div><div class="kbd-hint"><kbd>1</kbd>-<kbd>4</kbd> 选择 · <kbd>Enter</kbd> 下一题 · <kbd>S</kbd>/<kbd>R</kbd> 朗读</div></div></div>';
  }

  function viewSpecialPool(kind) {
    var isScene = (kind === 'scene'), isConf = (kind === 'confuse');
    var phase = isScene ? state.scenePhase : (isConf ? state.confusePhase : state.kataPhase);
    var cards = [], headBar = '', title = '';

    if (isScene) {
      var listS = (typeof LIFE_SCENES !== 'undefined') ? LIFE_SCENES : [];
      var curS = activeSceneObj(), progS = userProgressLesson();
      var recMap = { konbini: progS <= 24, restaurant: progS <= 24, transit: progS > 12 && progS <= 48, trash: progS > 12 && progS <= 48, hospital: progS > 24, admin: progS > 24 };
      title = curS.name;
      cards = curS.words.map(function (w, i) { return { lesson: 0, w: w, i: i, pro: false }; });
      headBar = '<div class="sp-scenes">' + listS.map(function (sc) {
        var doneN = sc.words.filter(function (w) { return lvOf(w) >= LV_MAX; }).length;
        var rec = recMap[sc.id] ? ' · 推荐' : '';
        return '<button class="sp-scard ' + (sc.id === curS.id ? 'on' : '') + '" data-scene="' + sc.id + '">' +
          '<b>' + esc(sc.name) + '</b><span>' + doneN + '/' + sc.words.length + ' 掌握' + rec + '</span></button>';
      }).join('') + '</div>';
    } else if (isConf) {
      var isTrans = state.confuseCat === 'trans', progA = userProgressLesson();
      title = isTrans ? '自他动词配对' : '副词与拟声拟态词';
      cards = isTrans
        ? TRANS_WORDS.map(function (w, i) { return { lesson: 0, w: w, i: i, pro: false }; })
        : allAdverbWords(state.advScope);
      headBar = '<div class="sp-bar"><div class="sp-chips">' +
        '<button class="chip ' + (isTrans ? 'on' : '') + '" data-confcat="trans">自他动词配对</button>' +
        '<button class="chip ' + (!isTrans ? 'on' : '') + '" data-confcat="adv">副词 / 拟声拟态词</button>' +
        (!isTrans ? '<button class="chip ' + (state.advScope === 'progress' ? 'on' : '') + '" data-advscope="' + (state.advScope === 'progress' ? 'all' : 'progress') + '">' + (state.advScope === 'progress' ? '进度 1–' + progA + '课' : '全部课程') + '</button>' : '') +
        '</div><span class="head-cnt">共 ' + cards.length + ' 词</span></div>';
    } else {
      title = '片假名外来语';
      cards = kataPoolFiltered();
      var progK = userProgressLesson();
      var filters = [['progress', '已学进度 (1–' + progK + '课)'], ['unlearned', '进度内未掌握'], ['up', '初级'], ['mid', '中级'], ['hi', '高级'], ['all', '全部']];
      headBar = '<div class="sp-bar"><div class="sp-chips">' + filters.map(function (f) {
        return '<button class="chip ' + (state.kataFilter === f[0] ? 'on' : '') + '" data-kataf="' + f[0] + '">' + f[1] + '</button>';
      }).join('') + '</div><span class="head-cnt">共 ' + cards.length + ' 词</span></div>';
    }

    var modeBar = '<div class="rev-mode"><div class="rev-actions">' +
      '<button data-spphase="list" class="' + (phase === 'list' ? 'on' : '') + '">词表</button>' +
      '<button data-spphase="card" class="' + (phase === 'card' ? 'on' : '') + '">单词卡</button>' +
      '<button data-spphase="quiz" class="' + (phase === 'quiz' ? 'on' : '') + '">测验</button>' +
      '<button id="spBlindBtn">盲听连播</button>' +
      '</div></div>';

    if (!cards.length) {
      return '<div class="sp-wrap">' + headBar + modeBar + '<div class="empty"><b>当前筛选下暂无词条</b></div></div>';
    }

    if (phase === 'list') {
      var rows = cards.map(function (c, idx) {
        var w = c.w, lv = lvOf(w), kj = hasKanji(w);
        var tip = w[4] ? '<div class="wl-tip">' + esc(w[4]) + '</div>' : '';
        return '<div class="wl-row" data-spword="' + idx + '">' +
          '<span class="wl-idx">' + (c.lesson || (idx + 1)) + '</span>' +
          '<span class="wl-main"><span class="wl-kana">' + esc(w[0]) + (kj ? '<em>' + esc(w[1]) + '</em>' : '') + '</span>' +
          '<div class="wl-mean">' + esc(w[3]) + '</div>' + tip + '</span>' +
          '<span class="wl-pos">' + esc(w[2] || '') + '</span>' +
          '<span class="dot lv' + lv + '" title="' + ['未学习', '忘记', '模糊', '掌握'][lv] + '"></span>' +
          '</div>';
      }).join('');
      return '<div class="sp-wrap">' + headBar + modeBar + '<div class="word-list">' + rows + '</div></div>';
    }

    if (phase === 'card') {
      var deckKey = isScene ? 'sceneDeck' : (isConf ? 'confuseDeck' : 'kataDeck');
      if (!state[deckKey] || !state[deckKey].length) {
        state[deckKey] = cards.slice();
        state.idx = 0; state.flipped = false;
      }
      var dk = state[deckKey];
      if (state.idx >= dk.length) {
        return '<div class="sp-wrap">' + headBar + modeBar +
          '<div class="result"><div class="score">' + dk.length + '<small> / 张</small></div>' +
          '<p>' + esc(title) + ' 单词卡已完成一轮</p>' +
          '<div class="continue-row" style="justify-content:center;margin-top:22px">' +
          '<button class="btn primary" id="spCardAgain">再来一轮</button>' +
          '<button class="btn" data-spphase="quiz">开始测验</button></div></div></div>';
      }
      var curC = dk[state.idx];
      if (!state.cardShownAt) state.cardShownAt = Date.now();
      var pct = Math.round((state.idx / dk.length) * 100);
      return '<div class="sp-wrap">' + headBar + modeBar +
        '<div class="study"><div class="study-head"><div class="prog"><div class="prog-top"><b>' + esc(title) + '</b><span data-k="count">' + (state.idx + 1) + ' / ' + dk.length + '</span></div>' +
        '<div class="track"><em data-k="bar" style="width:' + pct + '%"></em></div></div></div>' +
        '<div class="card-scene"><button class="arrow card-nav prev" id="prevBtn"' + (state.idx === 0 ? ' disabled' : '') + '>‹</button>' +
        '<div class="card ' + (state.flipped ? 'flipped' : '') + '" id="theCard">' + cardFacesHTML(curC) + '</div>' +
        '<button class="arrow card-nav next" id="nextBtn">›</button></div>' +
        '<div class="judge"><button class="j1" data-lv="1" data-k="j1">忘记<small>1</small></button>' +
        '<button class="j2" data-lv="2">模糊<small>2</small></button>' +
        '<button class="j3" data-lv="3" data-k="j3">掌握<small>3</small></button></div>' +
        '<div class="kbd-hint"><kbd>空格</kbd>/<kbd>F</kbd> 翻转 · <kbd>←</kbd><kbd>→</kbd> 切换 · <kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> 标记 · <kbd>S</kbd>/<kbd>R</kbd> 发音</div></div></div>';
    }

    var qKey = isScene ? 'sceneQuiz' : (isConf ? 'confuseQuiz' : 'kataQuiz');
    if (!state[qKey]) state[qKey] = buildSpecialQuiz(cards, !isScene && !isConf);
    var q = state[qKey];
    if (q.i >= q.qs.length) {
      return '<div class="sp-wrap">' + headBar + modeBar +
        '<div class="q-card result"><div class="score">' + q.score + '<small> / ' + q.qs.length + '</small></div>' +
        '<p>' + esc(title) + ' 测验完成</p>' +
        wrongListHtml(q.wrong) +
        '<div class="continue-row" style="justify-content:center;margin-top:22px">' +
        '<button class="btn primary" id="spQuizAgain">再来一轮</button></div></div></div>';
    }
    var cur = q.qs[q.i], tm = typeMeta(cur.type), revealed = (cur.picked !== null && cur.picked !== undefined);
    if (!revealed && !cur.shownAt) cur.shownAt = Date.now();
    var pt = promptOf(cur);
    var fb = revealed ? (cur.correct ? '正确' : '正确答案：' + esc(answerText(cur))) : '';
    return '<div class="sp-wrap">' + headBar + modeBar +
      '<div class="quiz"><div class="quiz-head"><span>' + esc(title) + ' · 第 ' + (q.i + 1) + ' / ' + q.qs.length + ' 题</span>' +
      '<span class="q-badge">' + tm.label + '</span></div>' +
      '<div class="q-card">' + pt.prompt + (pt.tip ? '<div class="q-tip">' + pt.tip + '</div>' : '') +
      renderQuizOptsHtml(cur, revealed, 'data-spopt') +
      '<div class="quiz-foot"><div class="feedback ' + (revealed ? (cur.correct ? 'ok' : 'no') : '') + '">' + fb + '</div>' +
      (revealed ? '<button class="btn dark" id="spQuizNext">下一题</button>'
        : (cur.type === 'inkana' ? '<button class="btn dark" id="spKanaSubmit">提交</button>' : '')) +
      '</div></div>' + kbdHintHtml(cur) + '</div></div>';
  }

  function viewSpecial() {
    var sub = '<div class="sub-nav">' +
      '<button data-sptab="num" class="' + (state.specialTab === 'num' ? 'on' : '') + '">数字听写</button>' +
      '<button data-sptab="part" class="' + (state.specialTab === 'part' ? 'on' : '') + '">助词填空</button>' +
      '<button data-sptab="scene" class="' + (state.specialTab === 'scene' ? 'on' : '') + '">生活场景</button>' +
      '<button data-sptab="kata" class="' + (state.specialTab === 'kata' ? 'on' : '') + '">外来语</button>' +
      '<button data-sptab="conj" class="' + (state.specialTab === 'conj' ? 'on' : '') + '">活用变形</button>' +
      '<button data-sptab="confuse" class="' + (state.specialTab === 'confuse' ? 'on' : '') + '">易混辨析</button>' +
      '</div>';
    if (state.specialTab === 'part') return sub + viewSpecialPart();
    if (state.specialTab === 'scene') return sub + viewSpecialPool('scene');
    if (state.specialTab === 'kata') return sub + viewSpecialPool('kata');
    if (state.specialTab === 'conj') return sub + viewSpecialConj();
    if (state.specialTab === 'confuse') return sub + viewSpecialPool('confuse');
    return sub + viewSpecialNum();
  }

  /* ---------- 交互 ---------- */
  function selectLesson(n, mode) {
    savePos();                       /* 保存当前课位置 */
    state.lesson = n;
    store.last = n;
    store.settings.showPro = false;  /* 切课恢复默认移出掌握词 */
    saveStore();
    state.deckSig = null;
    state.quiz = null;
    state.flipped = false;           /* 位置由 ensureDeck 按存档恢复 */
    var wantLoop = mode === 'loop';
    if (mode) state.looping = wantLoop;
    state.mode = mode || (state.mode === 'home' ? 'study' : state.mode);
    if (state.mode === 'loop') state.mode = 'quiz';
    if (state.mode === 'home') state.mode = 'study';
    if (wantLoop) state.quiz = buildLoopQuiz(n);
    closeMenu();
    render();
  }

  /* 回首页：保留当前课次，仅切换视图 */
  function goHome() {
    if (state.mode === 'study') savePos();
    state.mode = 'home';
    state.query = '';
    var si = $('#searchInput');
    if (si) si.value = '';
    closeMenu();
    render();
  }

  function currentCard() {
    if (state.mode === 'review') {
      var p = state.reviewDeck || [];
      return p[state.idx] ? p[state.idx].w : null;
    }
    if (state.mode === 'special') {
      var sp = state.specialTab === 'scene' ? state.sceneDeck : (state.specialTab === 'confuse' ? state.confuseDeck : (state.specialTab === 'kata' ? state.kataDeck : null));
      return sp && sp[state.idx] ? sp[state.idx].w : null;
    }
    var list = DATA[state.lesson] || [];
    var di = state.deck[state.idx];
    return di === undefined ? null : list[di];
  }

  /* 离场过渡：卡片淡出后执行回调；动画期间忽略重复操作 */
  var animating = false;
  function leaveCard(dir, done) {
    var card = $('#theCard');
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!card || animating || reduce) { done(); return; }
    animating = true;
    card.classList.add(dir > 0 ? 'card-out-next' : 'card-out-prev');
    setTimeout(function () {
      animating = false;
      card.classList.remove('card-out-next', 'card-out-prev');
      done();
    }, 190);
  }
  function judge(lv) {
    if (animating) return;
    leaveCard(lv === 1 ? -1 : 1, function () { judgeNow(lv); });
  }

  function judgeNow(lv) {
    var res = null, word = null, wasPro = false;
    var el = elapsedMs(state.cardShownAt);
    if (state.mode === 'review') {
      var card = (state.reviewDeck || [])[state.idx];
      if (!card) return;
      word = card.w;
      wasPro = lvOf(word) >= LV_MAX;
      recordReviewTime(word);
      /* 掌握词判级：忘记打回待巩固，记住与掌握均保持掌握 */
      res = markWord(word, lv, el);
    } else {
      var w = currentCard();
      if (!w) return;
      word = w;
      wasPro = lvOf(w) >= LV_MAX;
      /* 已掌握词点「掌握」不降级 */
      res = markWord(w, lv, el);
    }
    if (res && res.graduated) {
      toast('「' + word[0] + '」已熟练归档，不再主动提醒', 'pro');
    } else if (res && res.promoted) {
      toast('「' + word[0] + '」已满 ' + res.need + ' 分，标记为掌握', 'pro');
    } else if (res && wasPro && res.lv < LV_MAX) {
      toast('「' + word[0] + '」已退回待巩固，当前 ' + res.ok + ' 分', 'back');
    } else if (res && res.shortened) {
      toast('「' + word[0] + '」仍为掌握，下次复习提前');
    } else if (res && res.capped) {
      toast('「' + word[0] + '」今天已加过分，明天再判「记住」才加分');
    }
    state.flipped = false;
    if (state.mode === 'study' && !store.settings.showPro && res && res.lv >= LV_MAX) {
      /* 学习中标记掌握后即时移出当前队列，后续卡片自动前移 */
      state.deck.splice(state.idx, 1);
    } else {
      state.idx++;
    }
    if (state.mode === 'study') savePos();
    renderCard(true);          /* 判级后刷新侧栏 */
  }

  function move(d) {
    if (animating) return;
    leaveCard(d, function () { moveNow(d); });
  }
  function moveNow(d) {
    var n = state.idx + d;
    if (n < 0) return;
    state.idx = n;
    state.flipped = false;
    if (state.mode === 'study') savePos();
    renderCard(false);         /* 翻卡不刷新侧栏 */
  }

  function closeMenu() {
    $('#sidebar').classList.remove('open');
    $('#scrim').classList.remove('show');
  }
  function openMenu() {
    $('#sidebar').classList.add('open');
    $('#scrim').classList.add('show');
  }

  /* 同步课次与模式到地址栏 hash */
  function syncHash() {
    if (!state.lesson) return;
    var c = '';
    if (state.mode === 'quiz') c = 'q';
    else if (state.mode === 'list') c = 'v';
    else if (state.mode === 'review') c = state.reviewScope === 'pro' ? 'p' : 'r';
    var next = '#L' + state.lesson + c;
    if (location.hash === next) return;
    try { history.replaceState(null, '', next); }
    catch (e) { location.hash = next; }   /* file:// 下 replaceState 可能被拒，改用 hash */
  }

  function render() {
    inRender = true;
    renderStatsCache = null;
    try {
      renderSidebar();
      renderTopbar();
      renderStage();
      syncHash();
      autoSpeak();
      focusKanaInput();
    } finally {
      inRender = false;
      renderStatsCache = null;
    }
  }
  /* 输入题自动聚焦；触屏设备不主动弹键盘 */
  function focusKanaInput() {
    var ki = document.getElementById('kanaInput');
    if (!ki) return;
    if (window.matchMedia && !window.matchMedia('(hover:hover)').matches) return;
    var ae = document.activeElement;
    if (ae && ae.id === 'searchInput') return;
    try { ki.focus(); } catch (e) {}
    syncKanaFill();
  }

  /* 听音辨义：进入题目即自动朗读一次 */
  var spokenKey = '';
  /* 自动朗读：读音已在题干中露出或为听音题时出题即读；读音即答案的题型在作答后再读 */
  var SPEAK_BEFORE = { listen: 1, j2c: 1, kji: 1 };
  function autoSpeak() {
    var isSpCard = state.mode === 'special' && ((state.specialTab === 'scene' && state.scenePhase === 'card') || (state.specialTab === 'kata' && state.kataPhase === 'card') || (state.specialTab === 'confuse' && state.confusePhase === 'card'));
    /* 卡片正面显示假名，换卡即朗读一次 */
    if (!state.query && (state.mode === 'study' || (state.mode === 'review' && state.reviewPhase === 'card') || isSpCard)) {
      var cw = currentCard();
      if (!cw) return;
      var ck = 'card|' + state.mode + '|' + (state.lesson || state.reviewScope || state.specialTab) + '|' + state.idx + '|' + keyOf(cw);
      if (spokenKey === ck) return;
      spokenKey = ck;
      setTimeout(function () { speak(cw[0]); }, 140);
      return;
    }
    var q = activeQuizSess();
    if (!q || !q.qs) return;
    if (q.warm && q.warm.i < q.warm.words.length) {
      var ww = q.warm.words[q.warm.i];
      var wk = 'warm|' + q.warm.sig + '|' + q.warm.i;
      if (spokenKey === wk) return;
      spokenKey = wk;
      setTimeout(function () { if (ww) speak(ww[0]); }, 140);
      return;
    }
    var cur = ensureQuestion(q.qs[q.i]);
    if (!cur) return;
    var answered = cur.picked !== null && cur.picked !== undefined;
    if (answered === !!SPEAK_BEFORE[cur.type]) return;
    var key = (q.scope || q.lesson) + '|' + (q.sig || '') + '|' + q.i + '|' + keyOf(cur.item) + '|' + (answered ? 1 : 0);
    if (spokenKey === key) return;
    spokenKey = key;
    setTimeout(function () { speak(cur.item[0]); }, 140);
  }

  document.addEventListener('change', function (e) {
    if (e.target && e.target.id === 'revLesson') setReviewLesson(+e.target.value);
    if (e.target && (e.target.id === 'revTime' || e.target.id === 'revReviewed')) {
      var field = e.target.id === 'revReviewed' ? 'reviewed' : 'review';
      state[field + 'Time'] = e.target.value;
      var now = Date.now(), from = 0;
      if (e.target.value === 'today' || e.target.value === 'notToday') { var d = new Date(now); d.setHours(0, 0, 0, 0); from = +d; }
      else if (/^\d+$/.test(e.target.value)) from = now - (+e.target.value * 60000);
      state[field + 'From'] = from; state[field + 'To'] = 0;
      resetReviewSession();
    }
    if (e.target && /^(revTime|revReviewed)(From|To)$/.test(e.target.id)) {
      $('#' + e.target.id.replace(/(From|To)$/, 'To')).setCustomValidity('');
    }
  });

  document.addEventListener('submit', function (e) {
    if (e.target.id !== 'revTimeForm' && e.target.id !== 'revReviewedForm') return;
    e.preventDefault();
    var prefix = e.target.id.replace(/Form$/, ''), field = prefix === 'revReviewed' ? 'reviewed' : 'review';
    var endInput = $('#' + prefix + 'To');
    var from = +new Date($('#' + prefix + 'From').value), to = +new Date(endInput.value);
    if (!isFinite(from) || !isFinite(to)) return;
    if (from > to) { endInput.setCustomValidity('结束时间不能早于开始时间'); endInput.reportValidity(); return; }
    state[field + 'From'] = from; state[field + 'To'] = to + 59999; /* 包含结束时间的整分钟 */
    resetReviewSession();
  });

  /* 事件委托 */
  document.addEventListener('click', function (e) {
    /* 吞掉滑动结束后补发的 click */
    if (suppressClick) { suppressClick = false; e.preventDefault(); return; }
    var t = e.target;
    if (t.closest('[data-rtime-clear]')) {
      state.reviewTime = 'all'; state.reviewFrom = 0; state.reviewTo = 0;
      state.reviewedTime = 'all'; state.reviewedFrom = 0; state.reviewedTo = 0;
      resetReviewSession(); return;
    }

    if (t.closest('#brandHome')) { goHome(); return; }

    /* 侧栏生词表子选项：学习 / 测验 / 词表共用同一范围选择 */
    var sSegBtn = t.closest('[data-sseg]');
    if (sSegBtn) {
      var sl = +(sSegBtn.dataset.slsn || state.lesson || 0);
      if (!sl) return;
      var ssegs = segsOf(sl);
      if (!ssegs.length) return;
      state.lesson = sl;
      var sv = sSegBtn.dataset.sseg;
      if (sv === 'all') {
        delete state.quizSegs[sl];
      } else {
        /* 侧栏单选：点一组只看该组，再点回到全部 */
        var sOnly = state.quizSegs[sl];
        if (sOnly && sOnly.length === 1 && sOnly[0] === +sv) delete state.quizSegs[sl];
        else state.quizSegs[sl] = [+sv];
      }
      state.deckSig = null;                                  /* 按新范围重建卡片队列 */
      state.quiz = quizPool(sl, segSel(sl)).length ? buildQuiz(sl) : null;
      savePos();
      render();
      return;
    }

    var lessonBtn = t.closest('[data-lesson]');
    if (lessonBtn && !lessonBtn.classList.contains('modes')) {
      var ln = +lessonBtn.dataset.lesson;
      var md = lessonBtn.dataset.mode;
      selectLesson(ln, md);
      return;
    }

    /* 词表组头「测这组」：仅测验该组 */
    var testBtn = t.closest('[data-qtest]');
    if (testBtn && state.lesson) {
      var ti = +testBtn.dataset.qtest;
      if (segsOf(state.lesson).length > 1) {
        state.quizSegs[state.lesson] = [ti];
        state.quiz = buildQuiz(state.lesson);
        state.mode = 'quiz';
        render();
      }
      return;
    }

    /* 词表分组折叠/展开 */
    var gHead = t.closest('[data-gtoggle]');
    if (gHead) {
      var gk = state.lesson + '|' + gHead.dataset.gtoggle;
      state.collapsed[gk] = !state.collapsed[gk];
      gHead.parentNode.classList.toggle('is-off', state.collapsed[gk]);
      return;
    }

    var bookBtn = t.closest('[data-book]');
    if (bookBtn) {
      state.book = bookBtn.dataset.book;
      store.book = state.book;
      saveStore();
      renderSidebar();
      if (state.mode === 'home') renderStage();
      return;
    }

    /* 复习区切换：待巩固 / 掌握复习 */
    var scopeBtn = t.closest('.rev-tabs [data-scope]');
    if (scopeBtn) {
      state.reviewScope = scopeBtn.dataset.scope === 'pro' ? 'pro' : 'due';
      state.reviewDeck = null;
      state.rquiz = null;
      state.reviewFilter = 'all';   /* 换池后重置筛选 */
      state.idx = 0; state.flipped = false;
      render();
      return;
    }

    var rlBtn = t.closest('[data-rlesson]');
    if (rlBtn) { setReviewLesson(+rlBtn.dataset.rlesson); return; }

    /* 复习模式切换：今日到期（被动） / 自选复习（主动） */
    var revm = t.closest('[data-revm]');
    if (revm) {
      var isDueM = revm.dataset.revm === 'due';
      if (!!state.reviewDueOnly === isDueM) return;
      state.reviewDueOnly = isDueM;
      state.revCapBypass = !isDueM;
      if (isDueM) {
        state.reviewLesson = 0;
        state.reviewTime = 'all'; state.reviewFrom = 0; state.reviewTo = 0;
        state.reviewedTime = 'all'; state.reviewedFrom = 0; state.reviewedTo = 0;
      }
      resetReviewSession();
      return;
    }

    /* 复习练法切换 */
    var rpBtn = t.closest('[data-rphase]');
    if (rpBtn) {
      var raw = rpBtn.dataset.rphase;
      var phase = raw === 'card' ? 'card' : (raw === 'list' ? 'list' : 'quiz');
      if (state.reviewPhase !== phase) {
        state.reviewPhase = phase;
        state.reviewDeck = null;
        state.rquiz = null;
        state.idx = 0;
        state.flipped = false;
        render();
      }
      return;
    }

    /* 复习列表：排序 / 筛选 / 点词直达卡片 */
    var rsort = t.closest('[data-rsort]');
    if (rsort) {
      state.reviewSort = rsort.dataset.rsort;
      render();
      return;
    }
    var rfilter = t.closest('[data-rfilter]');
    if (rfilter) {
      state.reviewFilter = rfilter.dataset.rfilter;
      render();
      return;
    }
    var ungrad = t.closest('[data-ungrad]');
    if (ungrad) {
      var uk = ungrad.dataset.ungrad;
      var scU = state.reviewScope === 'pro' ? 'pro' : 'due';
      var listU = reviewListPool(scU);
      for (var ui = 0; ui < listU.length; ui++) {
        if (keyOf(listU[ui].w) === uk) { ungraduateWord(listU[ui].w); break; }
      }
      state.reviewDeck = null; state.rquiz = null;
      render();
      return;
    }
    var rkey = t.closest('#stage [data-rkey]');
    if (rkey) {
      var sc = state.reviewScope === 'pro' ? 'pro' : 'due';
      var deck = reviewListPool(sc), at = -1;
      deck.forEach(function (c, i) { if (keyOf(c.w) === rkey.dataset.rkey) at = i; });
      if (at >= 0) {
        state.reviewPhase = 'card';
        state.reviewDeck = deck;        /* 顺序与列表一致 */
        state.reviewDeckScope = sc;
        state.idx = at;
        state.flipped = false;
        render();
      }
      return;
    }

    /* 顶栏与底栏一级导航：home / lesson / weak / review */
    var navBtn = t.closest('[data-nav]');
    if (navBtn) {
      var nav = navBtn.dataset.nav;
      if (state.mode === 'study') savePos();
      state.query = '';
      $('#searchInput').value = '';
      if (nav === 'home') {
        goHome();
        return;
      }
      if (nav === 'lesson') {
        if (!state.lesson) state.lesson = store.last && DATA[store.last] ? store.last : 1;
        if (state.mode !== 'study' && state.mode !== 'quiz' && state.mode !== 'list') {
          state.mode = 'study';
          state.deckSig = null;
          state.flipped = false;
          state.idx = resumeIdx(DATA[state.lesson] || []);
        }
        render();
        return;
      }
      if (nav === 'special') {
        state.mode = 'special';
        render();
        return;
      }
      if (nav === 'weak' || nav === 'review') {
        state.mode = 'review';
        state.reviewScope = (nav === 'review') ? 'pro' : 'due';
        state.reviewDueOnly = (nav === 'review');
        state.revCapBypass = false;
        state.reviewPhase = 'quiz';
        state.reviewDeck = null;
        state.rquiz = null;
        state.idx = 0; state.flipped = false;
        render();
        return;
      }
    }
    if (t.closest('#homePrefsToggle')) {
      state.homePrefsOpen = !state.homePrefsOpen;
      render();
      return;
    }

    /* 顶栏模式切换及页内模式按钮 */
    var modeBtn = t.closest('[data-mode]');
    if (modeBtn) {
      var m = modeBtn.dataset.mode;
      if (state.mode === 'study') savePos();   /* 离开学习页前保存位置 */
      if (m === 'review') {
        /* data-scope 决定复习队列；顶栏「复习」无 scope 时沿用上次 */
        var sc = modeBtn.dataset.scope;
        if (sc === 'due' || sc === 'pro') {
          state.reviewScope = sc;
          state.reviewPhase = 'quiz';   /* 从首页或结果页进入时直接进入做题检验 */
          state.reviewLesson = 0;       /* 范围复位为全部课程 */
          state.reviewTime = 'all'; state.reviewFrom = 0; state.reviewTo = 0;
          state.reviewedTime = 'all'; state.reviewedFrom = 0; state.reviewedTo = 0;
        }
        state.reviewDeck = null; state.rquiz = null;
        state.idx = 0; state.flipped = false;
      }
      if (m === 'quiz' && state.lesson) { state.quiz = buildQuiz(state.lesson); state.looping = false; }
      if (m === 'loop' && state.lesson) { state.quiz = buildLoopQuiz(state.lesson); state.looping = true; }
      if (m === 'study' && state.lesson) {
        /* 切回学习时按最新掌握状态重建队列并恢复位置 */
        state.flipped = false;
        if (state.mode !== 'study') state.deckSig = null;
        if (state.mode === 'review') state.idx = resumeIdx(DATA[state.lesson] || []);
      }
      state.query = '';
      $('#searchInput').value = '';
      state.mode = (m === 'loop' ? 'quiz' : m);
      render();
      return;
    }

    if (t.closest('#theCard') && !t.closest('#speakFab') && !t.closest('[data-kj]') && !t.closest('[data-homok]')) {
      if (suppressClick) return;
      state.flipped = !state.flipped;
      var card = $('#theCard');
      if (card) card.classList.toggle('flipped', state.flipped);
      return;
    }
    if (t.closest('#speakFab')) {
      var w = currentCard();
      if (w) speak(w[0]);
      return;
    }
    if (t.closest('#prevBtn')) { move(-1); return; }
    if (t.closest('#nextBtn')) { move(1); return; }

    var jbtn = t.closest('.judge [data-lv]');
    if (jbtn) { judge(+jbtn.dataset.lv); return; }

    if (t.closest('#shuffleBtn')) {
      store.settings.shuffle = !store.settings.shuffle;
      saveStore();
      state.deckSig = null;
      render();
      return;
    }
    if (t.closest('#restartBtn')) {
      state.idx = 0;
      state.flipped = false;
      state.deckSig = null;
      if (store.pos) delete store.pos[state.lesson];
      saveStore();
      render();
      return;
    }
    /* 卡片每组词数 */
    var dqn = t.closest('[data-dqn]');
    if (dqn) {
      store.settings.studyQn = +dqn.dataset.dqn;
      saveStore();
      state.deckSig = null;
      state.idx = 0;
      state.flipped = false;
      if (store.pos) delete store.pos[state.lesson];
      saveStore();
      render();
      return;
    }
    if (t.closest('#deckQuizBtn')) { quizFromDeck(); return; }
    if (t.closest('#optKjBtn')) {
      store.settings.optKanji = !store.settings.optKanji;
      saveStore();
      render();
      return;
    }
    if (t.closest('#optCountBtn')) {
      store.settings.optCount = (optCount() === 6 ? 4 : 6);
      saveStore();
      clearThinkTimer();
      if (state.mode === 'review') state.rquiz = buildReviewQuiz(state.reviewScope);
      else if (state.mode === 'quiz' && state.lesson) state.quiz = buildQuiz(state.lesson);
      render();
      return;
    }
    if (t.closest('#thinkFirstBtn')) {
      store.settings.thinkFirst = !store.settings.thinkFirst;
      saveStore();
      clearThinkTimer();
      render();
      return;
    }
    if (t.closest('#revealOptsBtn')) {
      var aq = activeQuizSess();
      var ac = (aq && aq.qs) ? aq.qs[aq.i] : null;
      if (ac) ac.optsShown = true;
      clearThinkTimer();
      render();
      return;
    }
    if (t.closest('#kanaHintBtn')) {
      var hq = activeQuizSess();
      var hc = (hq && hq.qs) ? hq.qs[hq.i] : null;
      var hinp = document.getElementById('kanaInput');
      if (!hc || hc.hinted || !hinp || (hc.picked !== null && hc.picked !== undefined)) return;
      var ansChars = Array.from(hc.item[0] || '');
      var curChars = Array.from(hinp.value || '');
      var pos = 0;
      while (pos < ansChars.length && pos < curChars.length && curChars[pos] === ansChars[pos]) pos++;
      if (pos >= ansChars.length) return;
      hinp.value = ansChars.slice(0, pos + 1).join('') + curChars.slice(pos + 1).join('');
      hc.hinted = true;
      var hb = document.getElementById('kanaHintBtn');
      if (hb) { hb.disabled = true; hb.textContent = '已提示'; }
      syncKanaFill();
      if (kanaBankOn()) markBankUsed();
      else {
        try { hinp.focus(); hinp.setSelectionRange(pos + 1, pos + 1); } catch (err) {}
      }
      return;
    }
    if (t.closest('#kanaBankBtn')) {
      store.settings.kanaBank = !store.settings.kanaBank;
      saveStore();
      render();
      return;
    }
    /* 假名点选：点磁贴补齐下一格，⌫ 退一格 */
    var kTile = t.closest('.ktile');
    if (kTile) { kanaBankTap(kTile.dataset.k, +kTile.dataset.ktile); return; }
    if (t.closest('#kbDel')) { kanaBankTap(null); return; }
    if (t.closest('#hideBtn')) {
      store.settings.hideKanji = !store.settings.hideKanji;
      saveStore();
      render();
      return;
    }
    if (t.closest('#proToggle')) {
      store.settings.showPro = false;
      saveStore();
      state.deckSig = null;
      render();
      return;
    }
    if (t.closest('#showProBtn')) {
      /* 临时将掌握词加回卡片队列，不持久化到设置 */
      store.settings.showPro = true;
      state.deckSig = null;
      render();
      return;
    }
    var proBtn = t.closest('#proSeg [data-pro]');
    if (proBtn) {
      store.settings.proNeed = +proBtn.dataset.pro;
      saveStore();
      render();
      return;
    }
    var capBtn = t.closest('#revCapSeg [data-revcap]');
    if (capBtn) {
      store.settings.revCap = +capBtn.dataset.revcap;
      state.revCapBypass = false;
      saveStore();
      render();
      return;
    }
    if (t.closest('#revBypassBtn')) {
      state.revCapBypass = true;
      resetReviewSession();
      return;
    }
    if (t.closest('#revAllBtn')) {
      state.reviewDueOnly = false;
      state.revCapBypass = true;
      resetReviewSession();
      return;
    }
    if (t.closest('#gradCurBtn')) {
      if (state.mode === 'review' && state.reviewPhase === 'quiz' && state.rquiz) {
        var gq = state.rquiz, gc = gq.qs[gq.i];
        if (gc) {
          graduateWord(gc.item);
          gq.i++;
          render();
        }
      } else if (state.mode === 'review' && state.reviewPhase === 'card' && state.reviewDeck) {
        var gd = state.reviewDeck[state.idx];
        if (gd) {
          graduateWord(gd.w);
          state.reviewDeck.splice(state.idx, 1);
          state.flipped = false;
          renderCard(true);
        }
      }
      return;
    }
    if (t.closest('#againBtn')) {
      if (state.mode === 'review') {
        if (state.reviewPhase === 'quiz') {
          state.rquiz = buildReviewQuiz(state.reviewScope);
        } else {
          var again = poolOf(state.reviewScope);
          state.reviewDeck = again.length ? shuffle(again) : null;
          if (again.length) state.reviewDeckScope = state.reviewScope === 'pro' ? 'pro' : 'due';
        }
      }
      state.idx = 0; state.flipped = false;
      /* 重新一轮从头开始，重建队列并清除旧位置 */
      if (state.mode !== 'review') {
        state.deckSig = null;
        if (store.pos && store.pos[state.lesson]) {
          delete store.pos[state.lesson];
          saveStore();
        }
      }
      render();
      return;
    }

    /* 先看后测：速览阶段 */
    if (t.closest('#warmNext')) { warmStep(1); return; }
    if (t.closest('#warmSkip')) { warmStep(9999); return; }
    if (t.closest('#warmSay')) {
      var wq = state.quiz;
      if (wq && wq.warm && wq.warm.words[wq.warm.i]) speak(wq.warm.words[wq.warm.i][0]);
      return;
    }

    /* 测验 / 复习做题 */
    if (t.closest('#kanaSubmit')) { submitKana(); return; }
    var opt = t.closest('[data-opt]');
    if (opt) {
      if (state.mode === 'review') { reviewPick(+opt.dataset.opt); return; }
      if (!state.quiz) return;
      var q = state.quiz;
      var cur = ensureQuestion(q.qs[q.i]);
      if (cur.picked !== null && cur.picked !== undefined) return;
      var pi = +opt.dataset.opt;
      cur.picked = pi;
      cur.correct = (pi === cur.answer);
      if (cur.correct) {
        q.score++;
        quizSettle(q, cur, true);
      } else {
        quizSettle(q, cur, false);
      }
      render();
      return;
    }
    if (t.closest('#replayBtn')) {
      var sess = activeQuizSess();
      if (sess && sess.qs && sess.qs[sess.i]) speak(sess.qs[sess.i].item[0]);
      return;
    }
    if (t.closest('#quizNext')) {
      if (state.mode === 'review') { if (state.rquiz) state.rquiz.i++; }
      else if (state.quiz) state.quiz.i++;
      render();
      return;
    }
    if (t.closest('#quizAgain')) {
      state.quiz = buildQuiz(state.lesson);
      state.looping = false;
      render();
      return;
    }
    /* 结果页：只重练本轮错题 */
    if (t.closest('#retryWrong')) {
      var wsess = state.mode === 'review' ? state.rquiz : state.quiz;
      if (wsess && wsess.wrong && wsess.wrong.length) {
        var nq = buildWrongQuiz(wsess.wrong);
        nq.scope = state.mode === 'review' ? (wsess.scope || state.reviewScope) : null;
        nq.mode = wsess.mode || 'test';        /* 沿用本轮口径 */
        if (state.mode === 'review') state.rquiz = nq;
        else state.quiz = nq;
      }
      render();
      return;
    }
    /* 测验 / 练习 切换：从下一题起生效，本轮进度保留 */
    var qmBtn = t.closest('[data-qmode]');
    if (qmBtn) {
      var mv = qmBtn.dataset.qmode === 'practice' ? 'practice' : 'test';
      if (quizMode() !== mv) {
        store.settings.quizMode = mv;
        saveStore();
        if (state.quiz) state.quiz.mode = mv;   /* 同一轮内切换也即时改口径 */
        toast(mv === 'practice' ? '已切换为练习：不写掌握度、错词本与复习计划' : '已切换为测验：之后的题会写入记录');
        render();
      }
      return;
    }
    /* 每轮词数变化后重新组卷 */
    var qnBtn = t.closest('[data-qn]');
    if (qnBtn) {
      store.settings.quizQn = +qnBtn.dataset.qn;
      saveStore();
      if (state.mode === 'review') state.rquiz = buildReviewQuiz(state.reviewScope);
      else if (state.mode === 'quiz' && state.lesson) state.quiz = buildQuiz(state.lesson);
      render();
      return;
    }

    /* 学习 / 测验 / 词表页：生词表多选切换 */
    var qsegBtn = t.closest('[data-qseg]');
    if (qsegBtn && (state.mode === 'quiz' || state.mode === 'study' || state.mode === 'list') && state.lesson) {
      var segs = segsOf(state.lesson);
      var sv = qsegBtn.dataset.qseg;
      if (sv === 'all') {
        delete state.quizSegs[state.lesson];
      } else {
        var cur = state.quizSegs[state.lesson] ? state.quizSegs[state.lesson].slice()
          : segs.map(function (_, i) { return i; });
        var k = cur.indexOf(+sv);
        if (k >= 0) {
          if (cur.length <= 1) return;       /* 至少保留一个生词表 */
          cur.splice(k, 1);
        } else {
          cur.push(+sv);
          cur.sort(function (a, b) { return a - b; });
        }
        if (cur.length >= segs.length) delete state.quizSegs[state.lesson];
        else state.quizSegs[state.lesson] = cur;
      }
      state.deckSig = null;                  /* 按新范围重建卡片队列 */
      state.quiz = quizPool(state.lesson, segSel(state.lesson)).length ? buildQuiz(state.lesson) : null;
      render();
      return;
    }

    var qtBtn = t.closest('[data-qtype]');
    if (qtBtn) {
      var qid = qtBtn.dataset.qtype;
      var onMap = quizOn();
      var availIds;
      if (state.mode === 'review') {
        availIds = (state.rquiz && state.rquiz.avail) ||
          availTypesByWords(poolOf(state.reviewScope).map(function (c) { return c.w; }))
            .map(function (x) { return x.id; });
      } else {
        availIds = state.lesson ? availTypes(state.lesson).map(function (x) { return x.id; }) : null;
      }
      if (availIds && availIds.indexOf(qid) < 0) return;   /* 当前词池不支持的题型 */
      if (onMap[qid]) {
        /* 至少保留一种题型 */
        var left = QUIZ_TYPES.filter(function (x) { return onMap[x.id] && (!availIds || availIds.indexOf(x.id) >= 0); });
        if (left.length <= 1) return;
        onMap[qid] = false;
      } else {
        onMap[qid] = true;
      }
      saveStore();
      if (state.mode === 'review') state.rquiz = buildReviewQuiz(state.reviewScope);
      else if (state.mode === 'quiz' && state.lesson) state.quiz = buildQuiz(state.lesson);
      render();
      return;
    }

    /* 词表遮罩开关 */
    var maskBtn = t.closest('[data-mask]');
    if (maskBtn) {
      var mk = listMask();
      mk[maskBtn.dataset.mask === 'k' ? 'k' : 'c'] = !mk[maskBtn.dataset.mask === 'k' ? 'k' : 'c'];
      state.wlReveal = null; state.wlRevealLesson = null;
      saveStore();
      render();
      return;
    }

    /* 词表行：遮罩开启时先揭开该行，再点才朗读 */
    var row = t.closest('#stage .wl-row[data-word]');
    if (row) {
      var wl = DATA[state.lesson] || [];
      var wi = +row.dataset.word;
      var ww = wl[wi];
      var mkOn = listMask();
      var masked = mkOn.c || mkOn.k;
      var shown = state.wlReveal === wi && state.wlRevealLesson === state.lesson;
      if (masked && !shown) {
        state.wlReveal = wi; state.wlRevealLesson = state.lesson;
        if (ww) speak(ww[0]);
        render();
        return;
      }
      if (ww) speak(ww[0]);
      return;
    }
    if (t.closest('#revFilterToggle')) {
      state.revFiltersOpen = !state.revFiltersOpen;
      render();
      return;
    }
    if (t.closest('#quizOptsToggle')) {
      state.quizOptsOpen = !state.quizOptsOpen;
      render();
      return;
    }
    if (t.closest('#blindListBtn')) {
      var bWords = segWords(state.lesson, segSel(state.lesson));
      startBlind(bWords, '第 ' + state.lesson + ' 课 · 盲听连播');
      return;
    }
    if (t.closest('#blindRevBtn')) {
      var rPool = (state.reviewScope === 'pro' ? proPoolAll() : duePool()).map(function (c) { return c.w; });
      startBlind(rPool, (state.reviewScope === 'pro' ? '到期复习' : '错词本') + ' · 盲听连播');
      return;
    }
    if (t.closest('#dueOnlyBtn')) {
      state.reviewDueOnly = !state.reviewDueOnly;
      resetReviewSession();
      return;
    }
    if (t.closest('#dueOnlyOffBtn')) {
      state.reviewDueOnly = false;
      resetReviewSession();
      return;
    }
    if (t.closest('#listToQuizBtn') || t.closest('#listToCardBtn') || t.closest('#listToBlindBtn')) {
      var lScope = state.reviewScope === 'pro' ? 'pro' : 'due';
      var lr = reviewListFiltered(lScope);
      if (!lr.shown.length) return;
      if (t.closest('#listToBlindBtn')) {
        startBlind(lr.shown.map(function (c) { return c.w; }), (lScope === 'pro' ? '已掌握词库' : '错词本') + ' · 盲听连播');
        return;
      }
      if (lr.filter === 'due') state.reviewDueOnly = true;
      if (t.closest('#listToQuizBtn')) {
        state.reviewPhase = 'quiz';
        state.rquiz = lr.filter === 'due' ? buildReviewQuiz(lScope) : buildReviewQuiz(lScope, lr.shown);
      } else {
        state.reviewPhase = 'card';
        state.reviewDeck = lr.shown.slice();
        state.reviewDeckScope = lScope;
        state.idx = 0;
        state.flipped = false;
      }
      render();
      return;
    }
    if (t.closest('#blindPrev')) { blindJump(-1); return; }
    if (t.closest('#blindNext')) { blindJump(1); return; }
    if (t.closest('#blindReplay')) {
      if (state.blind && state.blind.words.length) speak(state.blind.words[state.blind.idx][0]);
      return;
    }
    if (t.closest('#blindToggle')) {
      if (!state.blind) return;
      state.blind.paused = !state.blind.paused;
      if (state.blind.paused) {
        clearBlindTimer();
        speechSeq++;
        try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
        patchBlindBar();
      } else {
        blindRun();
      }
      return;
    }
    if (t.closest('#blindHide')) {
      if (!state.blind) return;
      state.blind.hideAns = !state.blind.hideAns;
      patchBlindBar();
      return;
    }
    if (t.closest('#blindGap')) {
      if (!state.blind) return;
      var gaps = [1500, 2500, 4000];
      state.blind.gapMs = gaps[(gaps.indexOf(state.blind.gapMs) + 1) % gaps.length];
      patchBlindBar();
      return;
    }
    if (t.closest('#blindRate')) {
      if (!state.blind) return;
      var rates = [0.86, 1.0, 1.2];
      state.blind.rate = rates[(rates.indexOf(state.blind.rate) + 1) % rates.length];
      patchBlindBar();
      return;
    }
    if (t.closest('#blindClose')) { stopBlind(); return; }

    /* 专项训练交互 */
    var spt = t.closest('[data-sptab]');
    if (spt) {
      state.specialTab = spt.dataset.sptab;
      state.idx = 0; state.flipped = false;
      render();
      return;
    }
    var nc = t.closest('[data-numcat]');
    if (nc) { state.numCat = nc.dataset.numcat; nextNumQuestion(true); return; }
    var nlv = t.closest('[data-numlv]');
    if (nlv) { state.numLevel = nlv.dataset.numlv; nextNumQuestion(true); return; }
    var nm = t.closest('[data-nummode]');
    if (nm) {
      state.numMode = nm.dataset.nummode;
      render();
      setTimeout(function () { var inp = document.getElementById('numInput'); if (inp) inp.focus(); }, 20);
      return;
    }
    if (t.closest('#numPlayBtn')) { if (state.numCur) speak(state.numCur.tts); return; }
    if (t.closest('#numNextBtn')) { nextNumQuestion(true); return; }
    if (t.closest('#numSubmitBtn')) {
      var ni = $('#numInput'), curN = state.numCur;
      if (ni && curN && curN.picked === null) {
        var rawV = ni.value || '';
        if (!rawV.trim()) return;
        curN.inputVal = rawV;
        var nv = normNumStr(rawV);
        var okN = curN.accepts.some(function (a) { return normNumStr(a) === nv; });
        settleNumAnswer(okN, rawV);
      }
      return;
    }
    var nopt = t.closest('[data-numopt]');
    if (nopt && state.numCur && state.numCur.picked === null) {
      var piN = +nopt.dataset.numopt;
      settleNumAnswer(piN === state.numCur.answer, piN);
      return;
    }
    var scBtn = t.closest('[data-scene]');
    if (scBtn) {
      state.sceneId = scBtn.dataset.scene;
      state.sceneDeck = null; state.sceneQuiz = null; state.idx = 0; state.flipped = false;
      render();
      return;
    }
    /* 汉字词族 & 同音词反查弹窗 */
    var kjBtn = t.closest('[data-kj]');
    if (kjBtn) {
      e.stopPropagation();
      var ch = kjBtn.dataset.kj;
      openLookupModal('包含汉字「' + ch + '」的词族', findKanjiFamily(ch));
      return;
    }
    var hmBtn = t.closest('[data-homok]');
    if (hmBtn) {
      e.stopPropagation();
      openLookupModal('「' + hmBtn.dataset.homok + '」的同音词', findHomophones(hmBtn.dataset.homok, hmBtn.dataset.homoex || ''));
      return;
    }
    var lukRow = t.closest('[data-luk]');
    if (lukRow) { speak(lukRow.dataset.luk); return; }
    if (t.closest('#luCloseBtn') || (t.id === 'lookupModal')) {
      var lm = document.getElementById('lookupModal'); if (lm) lm.remove();
      return;
    }
    var jlptRow = t.closest('[data-jlptbook]');
    if (jlptRow) {
      state.book = jlptRow.dataset.jlptbook;
      store.book = state.book;
      selectLesson(+jlptRow.dataset.jlptfrom, 'study');
      return;
    }

    var kfBtn = t.closest('[data-kataf]');
    if (kfBtn) {
      state.kataFilter = kfBtn.dataset.kataf;
      state.kataDeck = null; state.kataQuiz = null; state.idx = 0; state.flipped = false;
      render();
      return;
    }
    var cfBtn = t.closest('[data-confcat]');
    if (cfBtn) {
      state.confuseCat = cfBtn.dataset.confcat;
      state.confuseDeck = null; state.confuseQuiz = null; state.idx = 0; state.flipped = false;
      render();
      return;
    }
    var advBtn = t.closest('[data-advscope]');
    if (advBtn) {
      state.advScope = advBtn.dataset.advscope;
      state.confuseDeck = null; state.confuseQuiz = null; state.idx = 0; state.flipped = false;
      render();
      return;
    }
    var csBtn = t.closest('[data-conjscope]');
    if (csBtn) {
      state.conjScope = csBtn.dataset.conjscope;
      state.conjQuiz = buildConjQuiz(state.conjScope);
      render();
      return;
    }
    var conjOpt = t.closest('[data-conjopt]');
    if (conjOpt && state.conjQuiz) {
      var cq = state.conjQuiz, cc = cq.qs[cq.i];
      if (!cc || cc.picked !== null) return;
      var cp = +conjOpt.dataset.conjopt;
      cc.picked = cp; cc.correct = (cp === cc.answer);
      if (cc.correct) cq.score++;
      render();
      return;
    }
    if (t.closest('#conjNextBtn')) { if (state.conjQuiz) { state.conjQuiz.i++; render(); } return; }
    if (t.closest('#conjAgainBtn')) { state.conjQuiz = buildConjQuiz(state.conjScope); render(); return; }
    var pcBtn = t.closest('[data-partcat]');
    if (pcBtn) { state.partCat = pcBtn.dataset.partcat; state.partQuiz = buildPartQuiz(); render(); return; }
    var psBtn = t.closest('[data-partscope]');
    if (psBtn) { state.partScope = psBtn.dataset.partscope; state.partQuiz = buildPartQuiz(); render(); return; }
    var partOpt = t.closest('[data-partopt]');
    if (partOpt && state.partQuiz) {
      var pq = state.partQuiz, pc = pq.qs[pq.i];
      if (!pc || pc.picked !== null) return;
      var pp = +partOpt.dataset.partopt;
      pc.picked = pp; pc.correct = (pp === pc.answer);
      if (!state.partWeak) state.partWeak = {};
      if (pc.correct) { pq.score++; if ((state.partWeak[pc.q] || 0) > 0) state.partWeak[pc.q]--; }
      else { state.partWeak[pc.q] = (state.partWeak[pc.q] || 0) + 2; }
      render();
      speak(pc.full);
      return;
    }
    if (t.closest('#partPlayBtn')) {
      if (state.partQuiz && state.partQuiz.qs[state.partQuiz.i]) speak(state.partQuiz.qs[state.partQuiz.i].full);
      return;
    }
    if (t.closest('#partNextBtn')) { if (state.partQuiz) { state.partQuiz.i++; render(); } return; }
    if (t.closest('#partAgainBtn')) { state.partQuiz = buildPartQuiz(); render(); return; }
    var spP = t.closest('[data-spphase]');
    if (spP) {
      var ph = spP.dataset.spphase;
      if (state.specialTab === 'scene') { state.scenePhase = ph; state.sceneDeck = null; state.sceneQuiz = null; }
      else if (state.specialTab === 'confuse') { state.confusePhase = ph; state.confuseDeck = null; state.confuseQuiz = null; }
      else { state.kataPhase = ph; state.kataDeck = null; state.kataQuiz = null; }
      state.idx = 0; state.flipped = false;
      render();
      return;
    }
    var spW = t.closest('[data-spword]');
    if (spW) {
      var wList = state.specialTab === 'scene' ? activeSceneObj().words
        : (state.specialTab === 'confuse' ? (state.confuseCat === 'trans' ? TRANS_WORDS : allAdverbWords(state.advScope).map(function (c) { return c.w; }))
        : kataPoolFiltered().map(function (c) { return c.w; }));
      var wwS = wList[+spW.dataset.spword];
      if (wwS) speak(wwS[0]);
      return;
    }
    if (t.closest('#spBlindBtn')) {
      var bPool = state.specialTab === 'scene' ? activeSceneObj().words
        : (state.specialTab === 'confuse' ? (state.confuseCat === 'trans' ? TRANS_WORDS : allAdverbWords(state.advScope).map(function (c) { return c.w; }))
        : kataPoolFiltered().map(function (c) { return c.w; }));
      var bTit = state.specialTab === 'scene' ? activeSceneObj().name
        : (state.specialTab === 'confuse' ? (state.confuseCat === 'trans' ? '自他动词配对' : '副词与拟声词') : '片假名外来语');
      startBlind(bPool, bTit + ' · 盲听连播');
      return;
    }
    if (t.closest('#spCardAgain')) {
      if (state.specialTab === 'scene') state.sceneDeck = null;
      else if (state.specialTab === 'confuse') state.confuseDeck = null;
      else state.kataDeck = null;
      state.idx = 0; state.flipped = false; render(); return;
    }
    if (t.closest('#spQuizAgain')) {
      if (state.specialTab === 'scene') state.sceneQuiz = null;
      else if (state.specialTab === 'confuse') state.confuseQuiz = null;
      else state.kataQuiz = null;
      render(); return;
    }
    if (t.closest('#spKanaSubmit')) { submitKana(); return; }
    if (t.closest('#spQuizNext')) {
      var sq = activeQuizSess();
      if (sq) { sq.i++; render(); }
      return;
    }
    var spOpt = t.closest('[data-spopt]');
    if (spOpt) {
      var sq2 = activeQuizSess();
      if (!sq2 || !sq2.qs) return;
      var curS = sq2.qs[sq2.i];
      if (!curS || (curS.picked !== null && curS.picked !== undefined)) return;
      var piS = +spOpt.dataset.spopt;
      curS.picked = piS; curS.correct = (piS === curS.answer);
      if (curS.correct) sq2.score++;
      quizSettle(sq2, curS, curS.correct);
      render();
      return;
    }

    /* 搜索结果跳转 */
    var jump = t.closest('[data-jump]');
    if (jump) {
      state.query = '';
      $('#searchInput').value = '';
      selectLesson(+jump.dataset.jump, 'study');
      state.idx = +jump.dataset.idx;
      state.flipped = false;
      render();
      return;
    }

    if (t.closest('#menuBtn')) { openMenu(); return; }
    if (t.closest('#scrim')) { closeMenu(); return; }

    if (t.closest('#resetBtn')) {
      if (confirm('将清除全部学习记录，清除后无法恢复，可先通过「导出记录」备份 是否确定继续？')) {
        store = {
          marks: {}, today: { date: '', n: 0 }, history: {}, last: null,
          pos: {}, book: null, settings: store.settings
        };
        saveStore();
        render();
      }
      return;
    }
    if (t.closest('#exportBtn')) { exportStore(); return; }
    if (t.closest('#importBtn')) { var fi = $('#importFile'); if (fi) fi.click(); return; }
    var goalBtn = t.closest('[data-goal]');
    if (goalBtn) {
      store.settings.dailyGoal = +goalBtn.dataset.goal;
      saveStore();
      render();
      return;
    }
  });

  /* ---------- 触屏手势：左滑忘记、右滑掌握（跟手位移与视觉提示） ---------- */
  var touch0 = null, suppressClick = false;
  function resetCardDrag(card) {
    if (!card) return;
    card.classList.remove('is-dragging');
    card.style.transform = '';
    var sc = card.closest('.card-scene');
    if (sc) sc.removeAttribute('data-swipe');
  }
  document.addEventListener('touchstart', function (e) {
    var card = (e.target && e.target.closest) ? e.target.closest('#theCard') : null;
    if (!card || animating) { touch0 = null; return; }
    var t = e.touches[0];
    touch0 = { x: t.clientX, y: t.clientY, card: card, lock: '' };
  }, { passive: true });
  document.addEventListener('touchmove', function (e) {
    if (!touch0 || !touch0.card) return;
    var t = e.touches[0];
    var dx = t.clientX - touch0.x, dy = t.clientY - touch0.y;
    if (!touch0.lock) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      touch0.lock = (Math.abs(dx) > Math.abs(dy) * 1.15) ? 'h' : 'v';
    }
    if (touch0.lock !== 'h') return;
    var card = touch0.card;
    card.classList.add('is-dragging');
    var deg = Math.max(-10, Math.min(10, dx / 22));
    card.style.transform = 'translate3d(' + dx + 'px,0,0) rotate(' + deg + 'deg)' + (state.flipped ? ' rotateY(180deg)' : '');
    var sc = card.closest('.card-scene');
    if (sc) {
      if (dx <= -72) sc.setAttribute('data-swipe', 'left');
      else if (dx >= 72) sc.setAttribute('data-swipe', 'right');
      else sc.removeAttribute('data-swipe');
    }
  }, { passive: true });
  document.addEventListener('touchend', function (e) {
    if (!touch0) return;
    var info = touch0;
    touch0 = null;
    var t = e.changedTouches[0];
    var dx = t.clientX - info.x;
    resetCardDrag(info.card);
    if (info.lock !== 'h' || Math.abs(dx) < 72) return;
    suppressClick = true;
    setTimeout(function () { suppressClick = false; }, 380);
    if (state.mode === 'study' || (state.mode === 'review' && state.reviewPhase === 'card') ||
        (state.mode === 'special' && ((state.specialTab === 'scene' && state.scenePhase === 'card') || (state.specialTab === 'kata' && state.kataPhase === 'card') || (state.specialTab === 'confuse' && state.confusePhase === 'card')))) {
      judge(dx > 0 ? LV_MAX : 1);
    }
  }, { passive: true });
  document.addEventListener('touchcancel', function () {
    if (touch0) { resetCardDrag(touch0.card); touch0 = null; }
  }, { passive: true });

  /* 导入：读取所选文件文本后校验并覆盖 */
  var importInput = $('#importFile');
  if (importInput) {
    importInput.addEventListener('change', function () {
      var f = importInput.files && importInput.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          if (importStore(String(fr.result))) render();
        } catch (e) {
          toast('导入失败：' + (e.message || '文件格式不对'), 'back');
        } finally {
          importInput.value = '';
        }
      };
      fr.onerror = function () {
        toast('导入失败：文件读取错误', 'back');
        importInput.value = '';
      };
      fr.readAsText(f);
    });
  }

  /* 搜索输入 */
  var si = $('#searchInput');
  si.addEventListener('input', function () {
    state.query = si.value;
    renderStage();
  });
  si.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { si.value = ''; state.query = ''; renderStage(); }
  });

  /* 输入题：罗马音实时转假名 + 同步长度格子 */
  var kanaComposing = false;
  function applyRomajiInput(inp) {
    if (!inp || inp.readOnly || kanaComposing) return;
    var val = inp.value || '';
    if (!/[a-zA-Z'\-]/.test(val)) return;
    var aq = activeQuizSess();
    var ac = (aq && aq.qs) ? aq.qs[aq.i] : null;
    var toKata = ac ? isKataWord(ac.item[0]) : false;
    var caret = inp.selectionStart === null ? val.length : inp.selectionStart;
    var head = romajiToKana(val.slice(0, caret), toKata, false);
    var tail = val.slice(caret);
    var next = head + tail;
    if (next !== val) {
      inp.value = next;
      try { inp.setSelectionRange(head.length, head.length); } catch (err) {}
    }
  }
  document.addEventListener('compositionstart', function (e) {
    if (e.target && e.target.id === 'kanaInput') kanaComposing = true;
  });
  document.addEventListener('compositionend', function (e) {
    if (e.target && e.target.id === 'kanaInput') {
      kanaComposing = false;
      applyRomajiInput(e.target);
      syncKanaFill();
    }
  });
  document.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'kanaInput') {
      if (!e.isComposing) applyRomajiInput(e.target);
      syncKanaFill();
      if (kanaBankOn()) markBankUsed();
    }
  });
  document.addEventListener('selectionchange', function () {
    var a = document.activeElement;
    if (a && a.id === 'kanaInput') syncKanaFill();
  });
  /* 点击格子时将光标定位到对应格 */
  document.addEventListener('pointerdown', function (e) {
    var inp = e.target;
    if (!inp || inp.id !== 'kanaInput') return;
    if (inp.readOnly) return;                 /* 点选模式无需定位光标 */
    var cells = document.querySelectorAll('#kanaCells i');
    if (!cells.length) return;
    var idx = cells.length;
    for (var i = 0; i < cells.length; i++) {
      var r = cells[i].getBoundingClientRect();
      if (e.clientX < r.left + r.width / 2) { idx = i; break; }
    }
    e.preventDefault();
    try { inp.focus(); inp.setSelectionRange(idx, idx); } catch (err) {}
    syncKanaFill();
  });

  /* 键盘 */
  document.addEventListener('keydown', function (e) {
    /* 输入题：Enter 提交 */
    if (e.target && e.target.id === 'kanaInput' && e.key === 'Enter') {
      e.preventDefault();
      submitKana();
      return;
    }
    if (e.target && e.target.id === 'numInput' && e.key === 'Enter') {
      e.preventDefault();
      var sb = $('#numSubmitBtn'); if (sb) sb.click();
      return;
    }
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
    /* 专项训练快捷键 */
    if (state.mode === 'special') {
      if (state.specialTab === 'part') {
        if (e.key === 'Enter') { var pn = $('#partNextBtn'); if (pn) { e.preventDefault(); pn.click(); } return; }
        if (/^[1-4]$/.test(e.key)) { var po = document.querySelectorAll('[data-partopt]')[+e.key - 1]; if (po) po.click(); return; }
        if (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'r') {
          if (state.partQuiz && state.partQuiz.qs[state.partQuiz.i]) speak(state.partQuiz.qs[state.partQuiz.i].full);
          return;
        }
      } else if (state.specialTab === 'conj') {
        if (e.key === 'Enter') { var cn = $('#conjNextBtn'); if (cn) { e.preventDefault(); cn.click(); } return; }
        if (/^[1-4]$/.test(e.key)) { var co = document.querySelectorAll('[data-conjopt]')[+e.key - 1]; if (co) co.click(); return; }
        if (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'r') {
          if (state.conjQuiz && state.conjQuiz.qs[state.conjQuiz.i]) speak(state.conjQuiz.qs[state.conjQuiz.i].item[0]);
          return;
        }
      } else if (state.specialTab === 'num') {
        if (e.key === 'Enter') {
          e.preventDefault();
          var nn = $('#numNextBtn'), ns = $('#numSubmitBtn');
          if (nn) nn.click(); else if (ns) ns.click();
          return;
        }
        if (/^[1-4]$/.test(e.key)) { var no = document.querySelectorAll('[data-numopt]')[+e.key - 1]; if (no) no.click(); return; }
        if (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'r') { if (state.numCur) speak(state.numCur.tts); return; }
      } else {
        var spPh = state.specialTab === 'scene' ? state.scenePhase : (state.specialTab === 'confuse' ? state.confusePhase : state.kataPhase);
        if (spPh === 'quiz') {
          if (e.key === 'Enter') {
            if (document.getElementById('kanaInput') && !document.getElementById('spQuizNext')) { e.preventDefault(); submitKana(); return; }
            var sn = $('#spQuizNext'); if (sn) sn.click();
            return;
          }
          if (/^[1-6]$/.test(e.key)) { var so = document.querySelectorAll('[data-spopt]')[+e.key - 1]; if (so) so.click(); return; }
          if (e.code === 'Space') { var srb = $('#revealOptsBtn'); if (srb) { e.preventDefault(); srb.click(); return; } }
          if (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'r') {
            var sqk = activeQuizSess(); if (sqk && sqk.qs && sqk.qs[sqk.i]) speak(sqk.qs[sqk.i].item[0]);
            return;
          }
        }
      }
    }
    /* 磨耳朵激活时的全局快捷键 */
    if (state.blind) {
      if (e.key === 'Escape') { e.preventDefault(); stopBlind(); return; }
      if (e.code === 'Space') { e.preventDefault(); var bt = $('#blindToggle'); if (bt) bt.click(); return; }
      if (e.key === 'ArrowLeft') { e.preventDefault(); blindJump(-1); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); blindJump(1); return; }
      if (e.key.toLowerCase() === 'b') { e.preventDefault(); var bh = $('#blindHide'); if (bh) bh.click(); return; }
      if (e.key.toLowerCase() === 'r' || (e.key.toLowerCase() === 's' && state.mode === 'list')) {
        e.preventDefault();
        if (state.blind.words.length) speak(state.blind.words[state.blind.idx][0]);
        return;
      }
    }
    if (state.mode === 'quiz' || (state.mode === 'review' && state.reviewPhase === 'quiz')) {
      /* 先看后测：速览阶段只响应推进 */
      if (state.mode === 'quiz' && state.quiz && state.quiz.warm && state.quiz.warm.i < state.quiz.warm.words.length) {
        if (e.code === 'Space' || e.key === 'Enter') { e.preventDefault(); warmStep(1); return; }
        if (e.key === 'Escape') { e.preventDefault(); warmStep(9999); return; }
        if (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'r') {
          var ww2 = state.quiz.warm.words[state.quiz.warm.i];
          if (ww2) speak(ww2[0]);
        }
        return;
      }
      if (e.key === 'Enter') {
        /* 点选模式下 Enter 同样提交 */
        if (document.getElementById('kanaInput') && !document.getElementById('quizNext')) {
          e.preventDefault();
          submitKana();
          return;
        }
        var nb = $('#quizNext'); if (nb) nb.click();
      }
      if (/^[1-6]$/.test(e.key)) { var ob = document.querySelectorAll('[data-opt]')[+e.key - 1]; if (ob) ob.click(); }
      if (e.code === 'Space') { var rb = $('#revealOptsBtn'); if (rb) { e.preventDefault(); rb.click(); return; } }
      if (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'r') {
        var qs = state.mode === 'review' ? state.rquiz : state.quiz;
        if (qs && qs.qs && qs.qs[qs.i]) speak(qs.qs[qs.i].item[0]);
      }
      if (e.key.toLowerCase() === 'g' && state.mode === 'review' && state.reviewScope === 'pro') {
        var gb = $('#gradCurBtn'); if (gb) gb.click();
      }
      if (e.key === 'Backspace' && document.getElementById('kanaBank') && !document.getElementById('quizNext')) {
        e.preventDefault();
        var bk = $('#kanaBack'); if (bk) bk.click();
      }
      if (e.key === 'Escape' && document.getElementById('kanaBank') && !document.getElementById('quizNext')) {
        var cl = $('#kanaClear'); if (cl) cl.click();
      }
      return;
    }
    if (state.mode === 'study' || (state.mode === 'review' && state.reviewPhase === 'card') ||
        (state.mode === 'special' && ((state.specialTab === 'scene' && state.scenePhase === 'card') || (state.specialTab === 'kata' && state.kataPhase === 'card') || (state.specialTab === 'confuse' && state.confusePhase === 'card')))) {
      if (e.code === 'Space' || e.key === 'Enter' || e.key.toLowerCase() === 'f') {
        e.preventDefault();
        var c = $('#theCard');
        if (c) { state.flipped = !state.flipped; c.classList.toggle('flipped', state.flipped); }
      } else if (e.key === 'ArrowRight') { e.preventDefault(); move(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1); }
      else if (e.key === '1') judge(1);
      else if (e.key === '2') judge(2);
      else if (e.key === '3') judge(3);
      else if (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'r') { var w = currentCard(); if (w) speak(w[0]); }
      else if (e.key.toLowerCase() === 'g' && state.mode === 'review' && state.reviewScope === 'pro') { var gb2 = $('#gradCurBtn'); if (gb2) gb2.click(); }
    }
  });

  /* 关页或切到后台前保存位置 */
  window.addEventListener('beforeunload', function () { savePos(); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') savePos();
  });

  /* 初始化 */
  var hashMatch = (location.hash || '').match(/L(\d+)([a-z]?)/);
  var hashModes = { q: 'quiz', v: 'list', r: 'review', p: 'review', s: 'study' };
  if (hashMatch && DATA[hashMatch[1]]) {
    state.lesson = +hashMatch[1];
    state.book = bookOfLesson(state.lesson);   /* 侧栏切换到该课所属册 */
    store.book = state.book;
    store.last = state.lesson;
    saveStore();
    state.mode = hashModes[hashMatch[2]] || 'study';
    if (hashMatch[2] === 'p') state.reviewScope = 'pro';
    else if (hashMatch[2] === 'r') state.reviewScope = 'due';
  } else if (store.last && DATA[store.last]) {
    state.lesson = store.last;
    state.mode = 'study';
  }
  render();

  /* PWA 离线缓存注册（仅在 http/https 下启用） */
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    });
  }
})();
