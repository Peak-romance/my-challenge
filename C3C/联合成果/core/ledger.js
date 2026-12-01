/*!
 * ledger.js — TimeLedger 数据引擎
 * 版本：schema v2 | 引擎 1.2.0
 * 契约：零依赖 / 纯函数（不修改入参）/ 浏览器与 Node 同构 / 时间单位统一为「分钟」整数
 *
 * 代码标注约定（用于评审与技能迁移追溯）：
 *   [契约-A]  由成员 A 建立并主责：数据校验、schema 版本迁移、聚合不变量
 *   [迁移自B] 成员 A 在本次协作中从成员 B 习得并首次复用：可读的失败信息分级、防御式降级
 */
(function (global) {
  'use strict';

  var SCHEMA_VERSION = 2;
  var ENGINE_VERSION = '1.2.0';
  var MAX_MINUTES_PER_ENTRY = 24 * 60;

  var CATEGORY_META = {
    deep:    { label: '深度工作', color: '#4f46e5' },
    meeting: { label: '会议沟通', color: '#0891b2' },
    admin:   { label: '事务杂项', color: '#b45309' },
    learn:   { label: '学习输入', color: '#15803d' },
    rest:    { label: '休息恢复', color: '#6b7280' }
  };
  var CATEGORIES = Object.keys(CATEGORY_META);

  // ---------------------------------------------------------------- 时间工具
  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function parseDate(s) {
    var p = String(s).split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }

  function toDateStr(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function isValidDateStr(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = parseDate(s);
    if (isNaN(d.getTime())) return false;
    return toDateStr(d) === s; // 拦截 2026-02-31 这类「看起来合法」的日期
  }

  function addDays(dateStr, n) {
    var d = parseDate(dateStr);
    d.setDate(d.getDate() + n);
    return toDateStr(d);
  }

  function weekStart(dateStr) {
    var d = parseDate(dateStr);
    var dow = d.getDay();                 // 0=周日
    var offset = dow === 0 ? 6 : dow - 1; // 周一为一周起点
    return addDays(dateStr, -offset);
  }

  function weekRange(dateStr) {
    var start = weekStart(dateStr);
    var days = [];
    for (var i = 0; i < 7; i++) days.push(addDays(start, i));
    return { start: start, end: days[6], days: days };
  }

  function weekdayLabel(dateStr) {
    return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][parseDate(dateStr).getDay()];
  }

  // ------------------------------------------------------- 时长解析 [迁移自B]
  // 成员 B 的原话：「用户不会按你的格式输入，你要按他的格式解析，错了还要告诉他错在哪。」
  // 迁移动作：把 A 原来单一的 parseInt 换成「多格式接受 + 结构化失败原因」。
  function parseMinutes(input) {
    if (input === null || input === undefined) return null;
    if (typeof input === 'number') {
      return isFinite(input) && input > 0 ? Math.round(input) : null;
    }
    var s = String(input).trim().toLowerCase().replace(/\s+/g, '');
    if (!s) return null;

    var m = /^(\d+(?:\.\d+)?)(?:m|min|分钟)?$/.exec(s);
    if (m) { var v = parseFloat(m[1]); return v > 0 ? Math.round(v) : null; }

    var h = /^(\d+(?:\.\d+)?)h(?:(\d+(?:\.\d+)?)(?:m|min)?)?$/.exec(s);
    if (h) {
      var total = parseFloat(h[1]) * 60 + (h[2] ? parseFloat(h[2]) : 0);
      return total > 0 ? Math.round(total) : null;
    }

    var c = /^(\d+):([0-5]\d)$/.exec(s);
    if (c) {
      var t = parseInt(c[1], 10) * 60 + parseInt(c[2], 10);
      return t > 0 ? t : null;
    }
    return null;
  }

  function formatDuration(min) {
    var n = Math.round(Number(min) || 0);
    if (n <= 0) return '0m';
    var h = Math.floor(n / 60), m = n % 60;
    if (h === 0) return m + 'm';
    if (m === 0) return h + 'h';
    return h + 'h' + pad2(m);
  }

  function normalizeTags(tags) {
    if (!tags) return [];
    var arr = Array.isArray(tags) ? tags : String(tags).split(/[,，;；\s]+/);
    var out = [], seen = {};
    for (var i = 0; i < arr.length; i++) {
      var t = String(arr[i]).trim().replace(/^#/, '').slice(0, 16);
      if (!t || seen[t.toLowerCase()]) continue;
      seen[t.toLowerCase()] = 1;
      out.push(t);
    }
    return out.slice(0, 6);
  }

  // ------------------------------------------------------- 哈希 ID [契约-A]
  // 设计取舍：id 由「内容」决定，不含时间戳 —— 换取「同一份 CSV 反复导入结果不变」的幂等性。
  // 代价：完全相同的两条记录会被视为同一条，需要区分时请在备注或标签上加差异。
  function hash32(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return h >>> 0;
  }

  function makeId(date, category, minutes, note, tags) {
    var seed = [date, category, minutes, note, (tags || []).join(' ')].join('|');
    return 'e' + hash32(seed).toString(36);
  }

  // --------------------------------------------------- 条目构造与校验 [契约-A]
  function makeEntry(raw, now) {
    var errors = [];
    raw = raw || {};
    var date = raw.date ? String(raw.date).trim() : '';
    if (!isValidDateStr(date)) errors.push({ field: 'date', msg: '日期必须是真实存在的 YYYY-MM-DD' });

    var minutes = parseMinutes(raw.minutes);
    if (minutes === null) {
      errors.push({ field: 'minutes', msg: '时长无法解析（可用 90 / 90m / 1h30m / 1.5h / 1:30）' });
    } else if (minutes > MAX_MINUTES_PER_ENTRY) {
      errors.push({ field: 'minutes', msg: '单条超过 1440 分钟，疑似单位写错（h 当成了 m？）' });
    }

    var category = raw.category ? String(raw.category).trim() : '';
    if (CATEGORIES.indexOf(category) === -1) {
      errors.push({ field: 'category', msg: '分类必须是 ' + CATEGORIES.join(' / ') + ' 之一' });
    }

    if (errors.length) return { ok: false, errors: errors, entry: null };

    var note = raw.note ? String(raw.note).trim().slice(0, 120) : '';
    var tags = normalizeTags(raw.tags);
    var ts = now && now.getTime ? now.getTime() : Date.now();
    return {
      ok: true,
      errors: [],
      entry: {
        schemaVersion: SCHEMA_VERSION,
        id: makeId(date, category, minutes, note, tags),
        date: date,
        category: category,
        minutes: minutes,
        note: note,
        tags: tags,
        createdAt: ts
      }
    };
  }

  /**
   * schema 迁移：v1（无 id / 无 tags / minutes 可能是字符串）→ v2
   * 不变量：迁移是幂等的；对 v2 输入原样返回；无法修复的条目进入 rejects 而不是丢弃。
   */
  function migrateRecord(raw) {
    if (!raw || typeof raw !== 'object') return { ok: false, reason: 'not-an-object' };
    if (raw.schemaVersion === SCHEMA_VERSION && raw.id && Array.isArray(raw.tags)) {
      return { ok: true, entry: raw, migrated: false };
    }
    var date = raw.date;
    if (!isValidDateStr(date) && raw.createdAt) {
      date = toDateStr(new Date(raw.createdAt));
    }
    var res = makeEntry({
      date: date,
      category: raw.category || 'admin',
      minutes: raw.minutes,
      note: raw.note || '',
      tags: raw.tags || []
    }, raw.createdAt ? new Date(raw.createdAt) : null);
    if (!res.ok) return { ok: false, reason: 'unrepairable', errors: res.errors, raw: raw };
    return { ok: true, entry: res.entry, migrated: true };
  }

  function migrateAll(list) {
    var entries = [], rejects = [], migrated = 0;
    (list || []).forEach(function (raw) {
      var r = migrateRecord(raw);
      if (r.ok) {
        if (r.migrated) migrated++;
        entries.push(r.entry);
      } else {
        rejects.push({ raw: raw, reason: r.reason });
      }
    });
    return { entries: entries, rejects: rejects, migrated: migrated, version: SCHEMA_VERSION };
  }

  // ------------------------------------------------------------- 聚合 [契约-A]
  var byDateThenCreated = function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return (a.createdAt || 0) - (b.createdAt || 0);
  };

  function sortEntries(entries) {
    return (entries || []).slice().sort(byDateThenCreated);
  }

  function sumMinutes(entries) {
    return (entries || []).reduce(function (s, e) { return s + (Number(e.minutes) || 0); }, 0);
  }

  function aggregateByCategory(entries) {
    var total = sumMinutes(entries);
    var bucket = {};
    CATEGORIES.forEach(function (c) { bucket[c] = { category: c, label: CATEGORY_META[c].label, color: CATEGORY_META[c].color, minutes: 0, count: 0 }; });
    (entries || []).forEach(function (e) {
      var b = bucket[e.category];
      if (!b) return; // 未知分类不计入，避免污染分母
      b.minutes += Number(e.minutes) || 0;
      b.count += 1;
    });
    return CATEGORIES.map(function (c) {
      var b = bucket[c];
      b.ratio = total > 0 ? b.minutes / total : 0;
      return b;
    }).sort(function (a, b) { return b.minutes - a.minutes || a.category.localeCompare(b.category); });
  }

  function aggregateByDay(entries) {
    var map = {};
    (entries || []).forEach(function (e) {
      map[e.date] = (map[e.date] || 0) + (Number(e.minutes) || 0);
    });
    return map;
  }

  function filterEntries(entries, opt) {
    opt = opt || {};
    var from = opt.from || '0000-00-00';
    var to = opt.to || '9999-99-99';
    var cats = opt.categories && opt.categories.length ? opt.categories : null;
    var kw = (opt.keyword || '').trim().toLowerCase();
    return (entries || []).filter(function (e) {
      if (e.date < from || e.date > to) return false;
      if (cats && cats.indexOf(e.category) === -1) return false;
      if (kw) {
        var hay = (e.note + ' ' + (e.tags || []).join(' ')).toLowerCase();
        if (hay.indexOf(kw) === -1) return false;
      }
      return true;
    });
  }

  function streak(entries, endDate) {
    var dayMap = aggregateByDay(entries);
    var d = endDate || toDateStr(new Date());
    var n = 0;
    while (dayMap[d] > 0) { n++; d = addDays(d, -1); }
    return n;
  }

  function summary(entries) {
    var total = sumMinutes(entries);
    var dayMap = aggregateByDay(entries);
    var days = Object.keys(dayMap).filter(function (k) { return dayMap[k] > 0; });
    var cats = aggregateByCategory(entries);
    var deep = 0;
    cats.forEach(function (c) { if (c.category === 'deep') deep = c.minutes; });
    var peakDate = null, peakMinutes = 0;
    days.forEach(function (d) { if (dayMap[d] > peakMinutes) { peakMinutes = dayMap[d]; peakDate = d; } });
    return {
      totalMinutes: total,
      entryCount: (entries || []).length,
      activeDays: days.length,
      avgPerActiveDay: days.length ? Math.round(total / days.length) : 0,
      deepMinutes: deep,
      deepRatio: total > 0 ? deep / total : 0,
      peakDate: peakDate,
      peakMinutes: peakMinutes,
      topCategory: cats.length && cats[0].minutes > 0 ? cats[0] : null
    };
  }

  /** 洞察：把数字翻译成人话。[迁移自B] 原设计只返回数字，B 要求「结论必须能直接读出来」。 */
  function insights(entries) {
    var s = summary(entries);
    var out = [];
    if (!s.entryCount) return ['这一周还没有记录。先记一条，图表才有意义。'];
    if (s.topCategory) {
      out.push('投入最多的是「' + s.topCategory.label + '」，' + formatDuration(s.topCategory.minutes) +
        '，占 ' + Math.round(s.topCategory.ratio * 100) + '%。');
    }
    if (s.deepRatio < 0.3) {
      out.push('深度工作占比 ' + Math.round(s.deepRatio * 100) + '%，低于 30% 的警戒线：注意力被切碎了。');
    } else {
      out.push('深度工作占比 ' + Math.round(s.deepRatio * 100) + '%，结构健康。');
    }
    if (s.peakDate) {
      out.push('单日峰值在 ' + s.peakDate + '（' + weekdayLabel(s.peakDate) + '），' + formatDuration(s.peakMinutes) + '。');
    }
    out.push('活跃 ' + s.activeDays + ' 天，活跃日均 ' + formatDuration(s.avgPerActiveDay) + '。');
    return out;
  }

  // ------------------------------------------------------------------- CSV
  function csvCell(v) {
    var s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCSV(entries) {
    var lines = ['date,category,minutes,note,tags'];
    sortEntries(entries).forEach(function (e) {
      lines.push([e.date, e.category, e.minutes, csvCell(e.note), csvCell((e.tags || []).join(' '))].join(','));
    });
    return lines.join('\r\n');
  }

  function parseCSVRows(text) {
    var rows = [], row = [], cell = '', inQ = false;
    var s = String(text).replace(/^\uFEFF/, '');
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (inQ) {
        if (ch === '"') {
          if (s[i + 1] === '"') { cell += '"'; i++; }
          else inQ = false;
        } else cell += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (ch === '\r') { /* skip */ }
      else cell += ch;
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return String(c).trim() !== ''; }); });
  }

  /** 导入：容错优先。坏行不中断整批，返回 accepted / rejected 双清单。 */
  function parseCSV(text) {
    var rows = parseCSVRows(text);
    var accepted = [], rejected = [], errors = [];
    if (!rows.length) return { accepted: accepted, rejected: rejected, errors: ['文件是空的'] };
    var head = rows[0].map(function (h) { return String(h).trim().toLowerCase(); });
    var idx = { date: head.indexOf('date'), category: head.indexOf('category'), minutes: head.indexOf('minutes'), note: head.indexOf('note'), tags: head.indexOf('tags') };
    if (idx.date === -1 || idx.category === -1 || idx.minutes === -1) {
      return { accepted: [], rejected: [], errors: ['表头必须包含 date, category, minutes 三列'] };
    }
    for (var r = 1; r < rows.length; r++) {
      var cells = rows[r];
      var res = makeEntry({
        date: cells[idx.date],
        category: cells[idx.category],
        minutes: cells[idx.minutes],
        note: idx.note > -1 ? cells[idx.note] : '',
        tags: idx.tags > -1 ? cells[idx.tags] : ''
      });
      if (res.ok) accepted.push(res.entry);
      else rejected.push({ line: r + 1, cells: cells, errors: res.errors });
    }
    return { accepted: accepted, rejected: rejected, errors: errors };
  }

  /** 按 id 去重合并（导入同一份文件两次不会翻倍）。 */
  function mergeEntries(base, incoming) {
    var seen = {}, out = [];
    (base || []).concat(incoming || []).forEach(function (e) {
      if (!e || !e.id || seen[e.id]) return;
      seen[e.id] = 1;
      out.push(e);
    });
    return sortEntries(out);
  }

  // -------------------------------------------------------------- 自检用例
  function selftest() {
    var cases = [], pass = 0, fail = 0;
    function eq(name, actual, expected) {
      var ok = JSON.stringify(actual) === JSON.stringify(expected);
      cases.push({ name: name, ok: ok, actual: actual, expected: expected });
      ok ? pass++ : fail++;
    }
    function ok_(name, cond, detail) {
      cases.push({ name: name, ok: !!cond, actual: detail === undefined ? !!cond : detail, expected: true });
      cond ? pass++ : fail++;
    }

    eq('parseMinutes 纯数字', parseMinutes('90'), 90);
    eq('parseMinutes 1h30m', parseMinutes('1h30m'), 90);
    eq('parseMinutes 1.5h', parseMinutes('1.5h'), 90);
    eq('parseMinutes 1:30', parseMinutes('1:30'), 90);
    eq('parseMinutes 非法输入返回 null', parseMinutes('abc'), null);
    eq('formatDuration 90', formatDuration(90), '1h30');
    eq('formatDuration 60', formatDuration(60), '1h');

    ok_('isValidDateStr 拦截 2026-02-31', isValidDateStr('2026-02-31') === false);
    eq('weekStart 周日归入上一周周一', weekStart('2026-11-29'), '2026-11-23');
    eq('weekRange 返回 7 天', weekRange('2026-11-25').days.length, 7);

    var bad = makeEntry({ date: '2026-13-01', category: 'deep', minutes: '0' });
    ok_('非法条目返回结构化错误', bad.ok === false && bad.errors.length >= 2, bad.errors.map(function (e) { return e.field; }));
    ok_('单条超 1440 分钟被拒', makeEntry({ date: '2026-11-25', category: 'deep', minutes: '25h' }).ok === false);

    var good = makeEntry({ date: '2026-11-25', category: 'deep', minutes: '1h30', note: '写引擎', tags: '#引擎 引擎' }, new Date(2026, 10, 25, 9, 0, 0));
    ok_('合法条目构造成功', good.ok === true);
    eq('tags 去重且去 #', good.entry.tags, ['引擎']);

    var v1 = { date: '2026-11-24', category: 'meeting', minutes: '45', note: '旧数据' };
    var mig = migrateRecord(v1);
    ok_('v1 迁移到 v2 并补 id/tags', mig.ok && mig.migrated && mig.entry.schemaVersion === 2 && !!mig.entry.id && Array.isArray(mig.entry.tags));
    ok_('迁移幂等', migrateRecord(mig.entry).migrated === false);

    var sample = [
      makeEntry({ date: '2026-11-24', category: 'deep', minutes: 120 }).entry,
      makeEntry({ date: '2026-11-24', category: 'meeting', minutes: 60 }).entry,
      makeEntry({ date: '2026-11-25', category: 'deep', minutes: 60 }).entry
    ];
    eq('sumMinutes', sumMinutes(sample), 240);
    eq('aggregateByCategory 首位为 deep', aggregateByCategory(sample)[0].category, 'deep');
    eq('aggregateByCategory 占比之和为 1', Math.round(aggregateByCategory(sample).reduce(function (s, c) { return s + c.ratio; }, 0) * 1000) / 1000, 1);
    eq('aggregateByDay', aggregateByDay(sample)['2026-11-24'], 180);
    eq('filterEntries 区间含端点', filterEntries(sample, { from: '2026-11-24', to: '2026-11-24' }).length, 2);
    eq('filterEntries 分类过滤', filterEntries(sample, { categories: ['deep'] }).length, 2);
    eq('summary 深度占比', summary(sample).deepRatio, 0.75);

    var csv = toCSV(sample);
    var back = parseCSV(csv);
    eq('CSV 往返条目数一致', back.accepted.length, 3);
    eq('CSV 往返不丢备注分隔符', parseCSV('date,category,minutes,note,tags\r\n2026-11-25,deep,30,"含,逗号",a\r\n').accepted[0].note, '含,逗号');
    eq('合并去重', mergeEntries(sample, sample).length, 3);

    var again = parseCSV(toCSV(sample)).accepted;
    eq('同一份 CSV 导入两次不翻倍（幂等）', mergeEntries(again, again).length, 3);
    eq('id 稳定：同内容两次构造得到同一 id', makeEntry({ date: '2026-11-25', category: 'deep', minutes: 30 }).entry.id,
      makeEntry({ date: '2026-11-25', category: 'deep', minutes: 30 }, new Date(2026, 11, 1)).entry.id);

    return { pass: pass, fail: fail, total: pass + fail, cases: cases, engine: ENGINE_VERSION, schema: SCHEMA_VERSION };
  }

  var API = {
    SCHEMA_VERSION: SCHEMA_VERSION,
    ENGINE_VERSION: ENGINE_VERSION,
    CATEGORIES: CATEGORIES,
    CATEGORY_META: CATEGORY_META,
    parseDate: parseDate,
    toDateStr: toDateStr,
    isValidDateStr: isValidDateStr,
    addDays: addDays,
    weekStart: weekStart,
    weekRange: weekRange,
    weekdayLabel: weekdayLabel,
    parseMinutes: parseMinutes,
    formatDuration: formatDuration,
    normalizeTags: normalizeTags,
    makeEntry: makeEntry,
    migrateRecord: migrateRecord,
    migrateAll: migrateAll,
    sortEntries: sortEntries,
    sumMinutes: sumMinutes,
    aggregateByCategory: aggregateByCategory,
    aggregateByDay: aggregateByDay,
    filterEntries: filterEntries,
    streak: streak,
    summary: summary,
    insights: insights,
    toCSV: toCSV,
    parseCSV: parseCSV,
    mergeEntries: mergeEntries,
    selftest: selftest
  };

  if (typeof module === 'object' && module.exports) module.exports = API;
  if (typeof window !== 'undefined') window.Ledger = API;
  if (global) global.Ledger = API;

  // ------------------------------------------------------------------ CLI
  if (typeof process !== 'undefined' && process.versions && process.versions.node &&
      typeof module !== 'undefined' && require.main === module) {
    runCLI(API);
  }

  function runCLI(L) {
    var fs = require('fs');
    var path = require('path');
    var args = process.argv.slice(2);
    var cmd = args[0] || '--help';

    if (cmd === '--selftest') {
      var r = L.selftest();
      console.log('TimeLedger 自检 | engine ' + r.engine + ' | schema v' + r.schema);
      console.log('-'.repeat(64));
      r.cases.forEach(function (c) {
        console.log((c.ok ? 'PASS  ' : 'FAIL  ') + c.name + (c.ok ? '' : '  → 实际 ' + JSON.stringify(c.actual) + ' / 期望 ' + JSON.stringify(c.expected)));
      });
      console.log('-'.repeat(64));
      console.log('合计 ' + r.total + ' 项：通过 ' + r.pass + '，失败 ' + r.fail);
      process.exit(r.fail === 0 ? 0 : 1);
    }

    if (cmd === '--demo') {
      var csvPath = path.join(__dirname, '..', 'data', 'sample.csv');
      var raw = fs.readFileSync(csvPath, 'utf8');
      var parsed = L.parseCSV(raw);
      var all = L.mergeEntries([], parsed.accepted);
      // 终端对齐：CJK 字符占 2 列，按显示宽度补空格
      function padLabel(str, width) {
        var w = 0;
        for (var i = 0; i < str.length; i++) w += str.charCodeAt(i) > 255 ? 2 : 1;
        return str + new Array(Math.max(1, width - w) + 1).join(' ');
      }
      var wk = L.weekRange('2026-11-24');
      var week = L.filterEntries(all, { from: wk.start, to: wk.end });
      console.log('TimeLedger 演示报告 | engine ' + L.ENGINE_VERSION);
      console.log('='.repeat(64));
      console.log('导入：' + all.length + ' 条有效，' + parsed.rejected.length + ' 条被拒');
      parsed.rejected.forEach(function (rj) {
        console.log('  第 ' + rj.line + ' 行被拒：' + rj.errors.map(function (e) { return e.msg; }).join('；'));
      });
      console.log('');
      console.log('【' + wk.start + ' ~ ' + wk.end + ' 这一周】');
      var s = L.summary(week);
      console.log('  总时长    ' + L.formatDuration(s.totalMinutes) + '（' + s.entryCount + ' 条，活跃 ' + s.activeDays + ' 天）');
      console.log('  深度占比  ' + Math.round(s.deepRatio * 100) + '%');
      console.log('');
      console.log('  分类占比：');
      L.aggregateByCategory(week).filter(function (c) { return c.minutes > 0; }).forEach(function (c) {
        var bars = Math.round(c.ratio * 30);
        console.log('    ' + padLabel(c.label, 10) +
          new Array(bars + 1).join('#') + ' ' + L.formatDuration(c.minutes) + ' (' + Math.round(c.ratio * 100) + '%)');
      });
      console.log('');
      console.log('  逐日：');
      wk.days.forEach(function (d) {
        var dayEntries = L.filterEntries(week, { from: d, to: d });
        var m = L.sumMinutes(dayEntries);
        var bar = new Array(Math.round(m / 15) + 1).join('=');
        console.log('    ' + d + ' ' + L.weekdayLabel(d) + ' ' + (bar || '·') + ' ' + L.formatDuration(m));
      });
      console.log('');
      console.log('  洞察：');
      L.insights(week).forEach(function (t) { console.log('    · ' + t); });
      console.log('');
      console.log('='.repeat(64));
      console.log('CSV 导出预览（前 3 行）：');
      console.log(L.toCSV(L.sortEntries(week)).split('\r\n').slice(0, 4).join('\n'));
      return;
    }

    console.log('TimeLedger CLI\n  node core/ledger.js --selftest\n  node core/ledger.js --demo');
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
