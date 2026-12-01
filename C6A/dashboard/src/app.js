/* ==========================================================================
   C6A 提交数据仪表盘 · 渲染逻辑（零依赖，纯 SVG）
   设计原则：
     1. 所有图表都由 state 实时重算，切换口径立刻看到数字怎么变；
     2. 每个指标都在 tooltip / 副标题里写清分母，避免"没有口径的数字"；
     3. 不引任何外部库，断网、离线、单文件都能跑。
   ========================================================================== */
(function () {
  'use strict';

  var D = window.__C6A__;
  var SUBS = D.submissions, STUS = D.students, CHS = D.challenges;
  var SERIES = [];
  CHS.forEach(function (c) { if (SERIES.indexOf(c.series) < 0) SERIES.push(c.series); });

  var state = { unit: 'pair', cls: '全部', series: '全部', pending: 'exclude' };

  /* ---------------------------------------------------------------- 基础工具 */
  var $ = function (s) { return document.querySelector(s); };
  function mean(a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : NaN; }
  function f1(v) { return isFinite(v) ? v.toFixed(1) : '—'; }
  function pct(a, b) { return b ? 100 * a / b : 0; }
  function pass(r) {
    return (state.cls === '全部' || r.class_name === state.cls) &&
           (state.series === '全部' || r.series === state.series);
  }
  function dedupe(rows) {
    var m = new Map();
    rows.forEach(function (r) {
      var k = r.student_id + '|' + r.challenge_id, p = m.get(k);
      if (!p || r.revision_no > p.revision_no) m.set(k, r);
    });
    return Array.from(m.values());
  }
  function scopeStudents() { return STUS.filter(function (s) { return state.cls === '全部' || s.class_name === state.cls; }); }
  function scopeChallenges() { return CHS.filter(function (c) { return state.series === '全部' || c.series === state.series; }); }

  /* 均值口径：排除未终审 / 当 0 分。返回 {m, n} 便于在副标题写分母。 */
  function avgScore(rows) {
    if (state.pending === 'zero') {
      return { m: mean(rows.map(function (r) { return r.teacher_score == null ? 0 : r.teacher_score; })), n: rows.length };
    }
    var v = rows.filter(function (r) { return r.teacher_score != null; }).map(function (r) { return r.teacher_score; });
    return { m: mean(v), n: v.length };
  }
  /* 学生口径：先按学生求均值，再对学生的均值求均值（避免"交得多的学生权重更大"） */
  function avgScoreStudent(rows) {
    var by = new Map();
    rows.forEach(function (r) {
      if (state.pending !== 'zero' && r.teacher_score == null) return;
      if (!by.has(r.student_id)) by.set(r.student_id, []);
      by.get(r.student_id).push(r.teacher_score == null ? 0 : r.teacher_score);
    });
    var per = Array.from(by.values()).map(mean);
    return { m: mean(per), n: by.size };
  }

  /* ---------------------------------------------------------------- SVG 工具 */
  var NS = 'http://www.w3.org/2000/svg';
  function mk(name, attrs, parent) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function txt(el, x, y, s, attrs) {
    var t = mk('text', Object.assign({ x: x, y: y }, attrs || {}), el);
    t.textContent = s;
    return t;
  }
  function niceStep(x) {
    if (!isFinite(x) || x <= 0) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(x))), c = x / p;
    var m = c <= 1 ? 1 : c <= 2 ? 2 : c <= 2.5 ? 2.5 : c <= 5 ? 5 : 10;
    return m * p;
  }
  function frame(host, W, H, mg) {
    host.innerHTML = '';
    var svg = mk('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'chart', role: 'img' }, host);
    return {
      svg: svg, W: W, H: H, m: mg,
      iw: W - mg.l - mg.r, ih: H - mg.t - mg.b
    };
  }
  /* 纵轴：按"好看的步长"取刻度，返回实际最大值（绘图要用它做比例尺） */
  function yAxis(ctx, rawMax, opt) {
    opt = opt || {};
    var cols = opt.cols || 4;
    var step = niceStep(rawMax / cols);
    var maxY = Math.ceil(rawMax / step) * step;
    if (maxY <= 0) maxY = step;
    var n = Math.round(maxY / step);
    for (var i = 0; i <= n; i++) {
      var v = step * i;
      var y = ctx.m.t + ctx.ih - ctx.ih * i / n;
      mk('line', { x1: ctx.m.l, y1: y, x2: ctx.m.l + ctx.iw, y2: y, class: i === 0 ? 'zero' : 'gridline' }, ctx.svg);
      txt(ctx.svg, ctx.m.l - 8, y + 3.5, opt.fmt ? opt.fmt(v) : Math.round(v), { class: 'ax', 'text-anchor': 'end' });
    }
    return maxY;
  }
  function emptyNote(host, msg) {
    host.innerHTML = '<div style="padding:38px 0;text-align:center;color:#8b93a1;font-size:12px">' + (msg || '当前筛选下没有数据') + '</div>';
  }

  /* ---------------------------------------------------------------- tooltip */
  var tip = $('#tip');
  function showTip(ev, html) {
    tip.innerHTML = html;
    tip.style.opacity = 1;
    var x = ev.clientX + 14, y = ev.clientY + 16;
    var r = tip.getBoundingClientRect();
    if (x + r.width > window.innerWidth - 8) x = ev.clientX - r.width - 14;
    if (y + r.height > window.innerHeight - 8) y = ev.clientY - r.height - 12;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }
  function hideTip() { tip.style.opacity = 0; }
  function bindTip(el, html) {
    el.addEventListener('mousemove', function (e) { showTip(e, html); });
    el.addEventListener('mouseleave', hideTip);
  }

  /* ---------------------------------------------------------------- 汇总计算 */
  function analytics() {
    var rows = SUBS.filter(pass);
    var pairs = dedupe(rows);
    var nStu = scopeStudents().length, nCh = scopeChallenges().length;
    var slots = nStu * nCh;

    var partNum, partDen, partNote, partRate;
    if (state.unit === 'student') {
      /* 学生口径下"有提交的学生占比"几乎恒为 100%，没有分辨力，
         改用"人均完成挑战数 ÷ 挑战总数"——同样按学生去重，但保留了差异。 */
      var avgDone = nStu ? pairs.length / nStu : 0;
      partNum = f1(avgDone); partDen = String(nCh);
      partNote = '人均完成挑战数 ÷ 挑战总数';
      partRate = nCh ? 100 * avgDone / nCh : 0;
    } else {
      partDen = String(slots);
      if (state.unit === 'submission') { partNum = String(rows.length); partNote = '提交条数 ÷ 应交槽位'; }
      else { partNum = String(pairs.length); partNote = '唯一对 ÷ 应交槽位'; }
      partRate = pct(parseFloat(partNum), slots);
    }

    var unitRows = state.unit === 'submission' ? rows : pairs;
    var sc = state.unit === 'student' ? avgScoreStudent(pairs) : avgScore(unitRows);

    var reviewed = unitRows.filter(function (r) { return r.teacher_score != null; });
    var deltas = reviewed.map(function (r) { return r.ai_score - r.teacher_score; });
    var over = deltas.filter(function (d) { return d > 0; }).length;

    /* 缺件率的分母跟着统计单位走：按记录统计时不能拿唯一对做分母 */
    var missBase = state.unit === 'submission' ? rows : pairs;
    var missRows = missBase.filter(function (r) { return r.missing_count > 0; });

    return {
      rows: rows, pairs: pairs, unitRows: unitRows, slots: slots,
      nStu: nStu, nCh: nCh,
      partNum: partNum, partDen: partDen, partRate: partRate, partNote: partNote,
      onTime: unitRows.length ? pct(unitRows.filter(function (r) { return !r.is_late; }).length, unitRows.length) : 0,
      onTimeN: unitRows.length,
      score: sc,
      delta: mean(deltas), overRate: pct(over, deltas.length), deltaN: deltas.length,
      missRate: pct(missRows.length, missBase.length), missN: missRows.length, missDen: missBase.length,
      reviewedN: reviewed.length
    };
  }

  /* ---------------------------------------------------------------- KPI */
  function renderKpis() {
    var a = analytics();
    var cards = [
      { cls: '', k: '参与率', v: f1(a.partRate) + '<small>%</small>', c: '<b>' + a.partNum + ' / ' + a.partDen + '</b> · ' + a.partNote },
      { cls: 'p', k: '唯一提交数', v: String(a.pairs.length), c: '<b>' + new Set(a.pairs.map(function (r) { return r.student_id; })).size + '</b> 人 · 记录 <b>' + a.rows.length + '</b> 条' },
      { cls: 'g', k: '按时率', v: f1(a.onTime) + '<small>%</small>', c: '分母 <b>' + a.onTimeN + '</b> 条 · 逾期 ' + (a.onTimeN - Math.round(a.onTimeN * a.onTime / 100)) + ' 条' },
      { cls: '', k: '终审均分', v: f1(a.score.m), c: state.pending === 'zero' ? '未终审按 <b>0 分</b> 计入（分母 ' + a.score.n + '）' : '已终审 <b>' + a.score.n + '</b> 条 · 排除未终审' },
      { cls: 'o', k: 'AI − 终审 偏差', v: (a.delta >= 0 ? '+' : '') + f1(a.delta), c: 'AI 高估占 <b>' + Math.round(a.overRate) + '%</b> · 可比 ' + a.deltaN + ' 条' },
      { cls: 'r', k: '缺件率', v: f1(a.missRate) + '<small>%</small>', c: '<b>' + a.missN + '</b> 条至少缺一件 · 分母 ' + a.missDen }
    ];
    $('#kpis').innerHTML = cards.map(function (c) {
      return '<div class="kpi ' + c.cls + '"><div class="k">' + c.k + '</div><div class="v num">' + c.v + '</div><div class="c">' + c.c + '</div></div>';
    }).join('');

    $('#badge-scale').textContent = a.pairs.length + ' 条唯一提交 / ' + a.slots + ' 个应交槽位';
    var uLabel = { submission: '提交记录', pair: '学生×挑战', student: '学生' }[state.unit];
    $('#hint').innerHTML = '当前口径：按「' + uLabel + '」统计 · ' +
      (state.pending === 'zero' ? '未终审按 0 分计入均分' : '未终审记录不计入均分') +
      ' · 筛选 ' + (state.cls === '全部' ? '全班' : state.cls) + (state.series === '全部' ? '·全部系列' : '·' + state.series);
  }

  /* ---------------------------------------------------------------- 图1 提交时机 */
  var BUCKETS = [
    { lo: 72, hi: 1e9, name: '提前 3 天以上' },
    { lo: 24, hi: 72, name: '提前 1–3 天' },
    { lo: 6, hi: 24, name: '6–24 小时' },
    { lo: 0, hi: 6, name: '6 小时内' },
    { lo: -1e9, hi: 0, name: '逾期' }
  ];
  function bucketOf(h) {
    for (var i = 0; i < BUCKETS.length; i++) if (h >= BUCKETS[i].lo && h < BUCKETS[i].hi) return i;
    return 4;
  }
  function renderTiming() {
    var host = $('#c-timing');
    var rows = state.unit === 'submission' ? SUBS.filter(pass) : dedupe(SUBS.filter(pass));
    if (!rows.length) return emptyNote(host);

    var cnt = [0, 0, 0, 0, 0], sc = [[], [], [], [], []];
    rows.forEach(function (r) {
      var i = bucketOf(r.hours_before_deadline);
      cnt[i]++;
      if (state.pending === 'zero' || r.teacher_score != null) sc[i].push(r.teacher_score == null ? 0 : r.teacher_score);
    });

    /* 上下两段式布局：上段画提交量柱、下段单独画均分折线。
       同一绘图区里叠柱+线，在 5 个分桶的宽度下标签必然打架，所以拆开。 */
    var W = 780, H = 330, ctx = frame(host, W, H, { l: 46, r: 46, t: 20, b: 34 });
    var barH = 168, gap = 22, stripH = ctx.ih - barH - gap - 16;
    var barTop = ctx.m.t, stripTop = barTop + barH + gap;

    var maxC = yAxis({ svg: ctx.svg, m: { l: ctx.m.l, t: barTop }, iw: ctx.iw, ih: barH },
      Math.max(Math.max.apply(null, cnt), 1), { cols: 4 });

    // 均分条带的纵轴：60 / 70 / 80
    var sMin = 58, sMax = 84;
    [60, 70, 80].forEach(function (v) {
      var y = stripTop + stripH - stripH * (v - sMin) / (sMax - sMin);
      mk('line', { x1: ctx.m.l, y1: y, x2: ctx.m.l + ctx.iw, y2: y, class: 'gridline' }, ctx.svg);
      txt(ctx.svg, ctx.m.l - 8, y + 3.5, v, { class: 'ax', 'text-anchor': 'end' });
    });
    mk('line', { x1: ctx.m.l, y1: stripTop + stripH, x2: ctx.m.l + ctx.iw, y2: stripTop + stripH, class: 'zero' }, ctx.svg);

    var slot = ctx.iw / 5, bw = Math.min(52, slot * 0.38);
    var pts = [];
    cnt.forEach(function (c, i) {
      var cx = ctx.m.l + slot * (i + 0.5);
      var h = barH * c / maxC;
      var y = barTop + barH - h;
      var rect = mk('rect', {
        x: cx - bw / 2, y: y, width: bw, height: Math.max(h, 1), rx: 3,
        fill: i >= 3 ? '#a9bcf5' : '#c9d7fb'
      }, ctx.svg);
      bindTip(rect, '<b>' + BUCKETS[i].name + '</b><br>提交 ' + c + ' 条 · 占 ' + f1(pct(c, rows.length)) + '%' +
        (sc[i].length ? '<br>终审均分 ' + f1(mean(sc[i])) : '<br>暂无已终审样本'));
      if (h > 24) txt(ctx.svg, cx, y + 14, c, { class: 'ax', 'text-anchor': 'middle', fill: '#fff', 'font-weight': 600, 'font-size': 11 });
      else txt(ctx.svg, cx, y - 6, c, { class: 'ax', 'text-anchor': 'middle', fill: '#6d7480' });
      txt(ctx.svg, cx, barTop + barH + 15, BUCKETS[i].name, { class: 'axl', 'text-anchor': 'middle' });
      if (sc[i].length) {
        var my = mean(sc[i]);
        pts.push([cx, stripTop + stripH - stripH * (my - sMin) / (sMax - sMin), my, sc[i].length, i]);
      }
    });

    // 均分折线
    if (pts.length > 1) {
      mk('path', {
        d: pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0] + ' ' + p[1]; }).join(' '),
        fill: 'none', stroke: '#d93a3a', 'stroke-width': 1.8, 'stroke-linejoin': 'round', opacity: .9
      }, ctx.svg);
    }
    pts.forEach(function (p) {
      var dot = mk('circle', { cx: p[0], cy: p[1], r: 4, fill: '#fff', stroke: '#d93a3a', 'stroke-width': 2 }, ctx.svg);
      bindTip(dot, '<b>' + BUCKETS[p[4]].name + '</b><br>终审均分 ' + f1(p[2]) + '<br>样本 ' + p[3] + ' 条');
      txt(ctx.svg, p[0], p[1] - 8, f1(p[2]), { class: 'ax', fill: '#d93a3a', 'text-anchor': 'middle', 'font-weight': 600 });
    });

    txt(ctx.svg, ctx.m.l - 40, barTop - 6, '条', { class: 'ax', 'text-anchor': 'start', fill: '#8b93a1' });
    txt(ctx.svg, ctx.m.l - 40, stripTop + 4, '分', { class: 'ax', 'text-anchor': 'start', fill: '#8b93a1' });
  }

  /* ---------------------------------------------------------------- 图2 每挑战 */
  function renderChallenge() {
    var host = $('#c-challenge');
    var chs = scopeChallenges();
    if (!chs.length) return emptyNote(host);
    var rows = SUBS.filter(pass);

    var data = chs.map(function (c) {
      var sub = rows.filter(function (r) { return r.challenge_id === c.challenge_id; });
      var pairs = dedupe(sub);
      var studs = new Set(rows.filter(function (r) { return state.cls === '全部' || true; }).map(function (r) { return r.student_id; }));
      var nStu = scopeStudents().length;
      return {
        c: c,
        join: pct(pairs.length, nStu),
        ontime: pairs.length ? pct(pairs.filter(function (r) { return !r.is_late; }).length, pairs.length) : 0,
        miss: pairs.length ? pct(pairs.filter(function (r) { return r.missing_count > 0; }).length, pairs.length) : 0,
        n: pairs.length
      };
    });

    var W = 780, H = 340, ctx = frame(host, W, H, { l: 44, r: 18, t: 18, b: 58 });
    yAxis(ctx, 100, { cols: 4, fmt: function (v) { return Math.round(v) + '%'; } });

    var slot = ctx.iw / data.length, bw = Math.min(20, slot * 0.26);
    data.forEach(function (d, i) {
      var cx = ctx.m.l + slot * (i + 0.5);
      [['join', '#2f6bff', -bw - 2], ['miss', '#f0c48a', 2]].forEach(function (s) {
        var v = d[s[0]];
        var h = ctx.ih * v / 100;
        var r = mk('rect', { x: cx + s[2], y: ctx.m.t + ctx.ih - h, width: bw, height: Math.max(h, 1), rx: 2.5, fill: s[1] }, ctx.svg);
        bindTip(r, '<b>' + d.c.series + ' ' + d.c.title + '</b><br>' +
          (s[0] === 'join' ? '参与率 ' : '缺件率 ') + f1(v) + '%<br>唯一提交 ' + d.n + ' / ' + scopeStudents().length);
      });
      // 按时率 折线点
      var py = ctx.m.t + ctx.ih - ctx.ih * d.ontime / 100;
      if (i > 0) {
        var prev = data[i - 1];
        var px0 = ctx.m.l + slot * (i - 0.5);
        var py0 = ctx.m.t + ctx.ih - ctx.ih * prev.ontime / 100;
        mk('line', { x1: px0, y1: py0, x2: cx, y2: py, stroke: '#d93a3a', 'stroke-width': 1.7, opacity: .85 }, ctx.svg);
      }
      var dot = mk('circle', { cx: cx, cy: py, r: 3.4, fill: '#fff', stroke: '#d93a3a', 'stroke-width': 1.8 }, ctx.svg);
      bindTip(dot, '<b>' + d.c.series + '</b><br>按时率 ' + f1(d.ontime) + '%<br>n = ' + d.n);
      txt(ctx.svg, cx, ctx.m.t + ctx.ih + 17, d.c.series, { class: 'axl', 'text-anchor': 'middle' });
      txt(ctx.svg, cx, ctx.m.t + ctx.ih + 31, d.c.challenge_id.replace('ch-', '#'), { class: 'ax', 'text-anchor': 'middle', fill: '#b3b9c2' });
    });
  }

  /* ---------------------------------------------------------------- 图3 返修漏斗 */
  function renderFunnel() {
    var host = $('#c-funnel');
    var rows = SUBS.filter(pass);
    if (!rows.length) return emptyNote(host);

    var first = rows.filter(function (r) { return r.revision_no === 1; });
    var returned = first.filter(function (r) { return r.status === 'needs_revision'; });
    var resubKeys = new Set(rows.filter(function (r) { return r.revision_no === 2; })
      .map(function (r) { return r.student_id + '|' + r.challenge_id; }));
    var resub = returned.filter(function (r) { return resubKeys.has(r.student_id + '|' + r.challenge_id); });
    var resubPass = rows.filter(function (r) { return r.revision_no === 2 && r.status === 'checked'; });
    var oncePass = first.filter(function (r) { return r.status === 'checked'; });

    /* 严格嵌套的三级漏斗：被判返修 → 真的重交 → 重交后通过。
       一次通过的那一批不进漏斗（它不是漏斗的下一级），只在标题旁边说明。 */
    var stages = [
      { name: '被判返修', v: returned.length, col: '#e8871e', note: f1(pct(returned.length, first.length)) + '% 被退回' },
      { name: '真的重交', v: resub.length, col: '#6b52d6', note: f1(pct(resub.length, returned.length)) + '% 回来了' },
      { name: '重交后通过', v: resubPass.length, col: '#16855b', note: f1(pct(resubPass.length, resub.length)) + '% 过关' }
    ];
    if (!first.length || !returned.length) return emptyNote(host, '当前筛选下没有被判返修的提交');

    var W = 560, H = 286, ctx = frame(host, W, H, { l: 74, r: 156, t: 10, b: 26 });
    var maxV = Math.max.apply(null, stages.map(function (s) { return s.v; }));
    var sh = ctx.ih / stages.length;

    stages.forEach(function (s, i) {
      var y = ctx.m.t + i * sh + 6;
      var h = sh - 20;
      var w = Math.max(6, ctx.iw * s.v / maxV);
      var g = mk('g', {}, ctx.svg);
      txt(g, -8, y + h / 2 + 4, s.name, { class: 'axl', 'text-anchor': 'end' });
      var r = mk('rect', { x: 0, y: y, width: w, height: h, rx: 4, fill: s.col, opacity: .9 }, g);
      bindTip(r, '<b>' + s.name + '</b><br>' + s.v + ' 条 · ' + s.note);
      txt(g, w + 10, y + h / 2 + 1, s.v, { class: 'num', 'font-size': 15, 'font-weight': 650, fill: '#14171c' });
      txt(g, w + 10, y + h / 2 + 15, s.note, { class: 'ax', fill: '#8b93a1' });
      g.setAttribute('transform', 'translate(' + ctx.m.l + ',0)');
      if (i < stages.length - 1) {
        var conv = pct(stages[i + 1].v, s.v);
        txt(ctx.svg, ctx.m.l - 8, y + h + 10, '↓ ' + f1(conv) + '%', { class: 'ax', 'text-anchor': 'end', fill: '#b3b9c2' });
      }
    });
    txt(ctx.svg, ctx.m.l, H - 8, '另有 ' + oncePass.length + ' 条一次通过（' + f1(pct(oncePass.length, first.length)) + '%），不进入返修链路',
      { class: 'ax', fill: '#8b93a1' });
  }

  /* ---------------------------------------------------------------- 图4 缺件构成 */
  function renderMissing() {
    var host = $('#c-missing');
    var pairs = dedupe(SUBS.filter(pass));
    if (!pairs.length) return emptyNote(host);
    var kinds = ['AI日志', 'AAR', 'README', 'demo'];
    var cols = { 'AI日志': '#d93a3a', 'AAR': '#e8871e', 'README': '#6b52d6', 'demo': '#2f6bff' };
    var data = kinds.map(function (k) {
      return { k: k, n: pairs.filter(function (r) { return r.missing_deliverables.indexOf(k) >= 0; }).length };
    });
    var maxV = Math.max(1, Math.max.apply(null, data.map(function (d) { return d.n; })));

    var W = 520, H = 240, ctx = frame(host, W, H, { l: 62, r: 62, t: 8, b: 26 });
    var sh = ctx.ih / data.length;
    data.forEach(function (d, i) {
      var y = ctx.m.t + i * sh + 8, h = sh - 22;
      txt(ctx.svg, ctx.m.l - 8, y + h / 2 + 4, d.k, { class: 'axl', 'text-anchor': 'end' });
      var w = Math.max(2, ctx.iw * d.n / maxV);
      var r = mk('rect', { x: ctx.m.l, y: y, width: w, height: h, rx: 3, fill: cols[d.k], opacity: .88 }, ctx.svg);
      bindTip(r, '<b>缺 ' + d.k + '</b><br>' + d.n + ' 条 · 占最终提交 ' + f1(pct(d.n, pairs.length)) + '%');
      txt(ctx.svg, ctx.m.l + w + 8, y + h / 2 + 4, d.n + ' 条', { 'font-size': 11.5, fill: '#3d434d', class: 'num' });
    });
    txt(ctx.svg, ctx.m.l, ctx.m.t + ctx.ih + 16, '分母：' + pairs.length + ' 条唯一提交（一件不缺 ' +
      pairs.filter(function (r) { return r.missing_count === 0; }).length + ' 条）', { class: 'ax', fill: '#8b93a1' });
  }

  /* ---------------------------------------------------------------- 图5 散点 */
  function renderScatter() {
    var host = $('#c-scatter');
    var rows = dedupe(SUBS.filter(pass)).filter(function (r) { return r.teacher_score != null; });
    if (!rows.length) return emptyNote(host, '当前筛选下没有已终审的样本');

    var W = 780, H = 380, ctx = frame(host, W, H, { l: 52, r: 30, t: 16, b: 44 });
    var lo = 30, hi = 100;
    var X = function (v) { return ctx.m.l + ctx.iw * (v - lo) / (hi - lo); };
    var Y = function (v) { return ctx.m.t + ctx.ih - ctx.ih * (v - lo) / (hi - lo); };

    [40, 50, 60, 70, 80, 90, 100].forEach(function (v) {
      mk('line', { x1: X(v), y1: ctx.m.t, x2: X(v), y2: ctx.m.t + ctx.ih, class: 'gridline' }, ctx.svg);
      mk('line', { x1: ctx.m.l, y1: Y(v), x2: ctx.m.l + ctx.iw, y2: Y(v), class: 'gridline' }, ctx.svg);
      txt(ctx.svg, X(v), ctx.m.t + ctx.ih + 15, v, { class: 'ax', 'text-anchor': 'middle' });
      txt(ctx.svg, ctx.m.l - 8, Y(v) + 3.5, v, { class: 'ax', 'text-anchor': 'end' });
    });
    mk('line', { x1: ctx.m.l, y1: ctx.m.t, x2: ctx.m.l, y2: ctx.m.t + ctx.ih, class: 'zero' }, ctx.svg);
    mk('line', { x1: ctx.m.l, y1: ctx.m.t + ctx.ih, x2: ctx.m.l + ctx.iw, y2: ctx.m.t + ctx.ih, class: 'zero' }, ctx.svg);

    // y = x 参考线
    mk('line', { x1: X(lo), y1: Y(lo), x2: X(hi), y2: Y(hi), stroke: '#9aa2ae', 'stroke-width': 1.2, 'stroke-dasharray': '5 4' }, ctx.svg);
    var labX = X(36), labY = Y(36) - 9;
    txt(ctx.svg, labX, labY, 'AI = 教师（完全一致）',
      { class: 'ax', fill: '#8b93a1', 'text-anchor': 'start', stroke: '#fff', 'stroke-width': 3, 'paint-order': 'stroke' });

    rows.forEach(function (r) {
      var d = r.ai_score - r.teacher_score;
      var big = d > 15;
      var c = big ? '#d93a3a' : (r.missing_count > 0 ? '#e8871e' : '#2f6bff');
      var dot = mk('circle', {
        cx: X(r.ai_score), cy: Y(r.teacher_score), r: big ? 4 : 3.1,
        fill: c, opacity: big ? .95 : .62, stroke: big ? '#fff' : 'none', 'stroke-width': 1
      }, ctx.svg);
      bindTip(dot, '<b>' + r.student_id + ' · ' + r.series + '</b><br>AI 初评 ' + r.ai_score + ' / 终审 ' + r.teacher_score +
        '<br>偏差 ' + (d >= 0 ? '+' : '') + f1(d) + (r.missing_count ? '<br>缺件：' + r.missing_deliverables.join('、') : '<br>交付物齐全'));
    });

    txt(ctx.svg, ctx.m.l + ctx.iw / 2, ctx.m.t + ctx.ih + 33, 'AI 初评（分）', { class: 'axl', 'text-anchor': 'middle' });
    var yl = txt(ctx.svg, 0, 0, '教师终审（分）', { class: 'axl', 'text-anchor': 'middle' });
    yl.setAttribute('transform', 'translate(' + (ctx.m.l - 34) + ',' + (ctx.m.t + ctx.ih / 2) + ') rotate(-90)');

    var md = mean(rows.map(function (r) { return r.ai_score - r.teacher_score; }));
    txt(ctx.svg, ctx.m.l + 8, ctx.m.t + 14, '平均偏差 ' + (md >= 0 ? '+' : '') + f1(md) + ' 分 · n = ' + rows.length,
      { class: 'axl', 'text-anchor': 'start', fill: '#3d434d' });
  }

  /* ---------------------------------------------------------------- 图6 分班 */
  function renderClass() {
    var host = $('#c-class');
    if (state.cls !== '全部') { return emptyNote(host, '已筛选「' + state.cls + '」，清空班级筛选可看三班对比'); }
    var classes = ['一班', '二班', '三班'];
    var nStu = 16, nCh = scopeChallenges().length;

    var data = classes.map(function (c) {
      var rows = SUBS.filter(function (r) { return r.class_name === c && (state.series === '全部' || r.series === state.series); });
      var pairs = dedupe(rows);
      var rev = pairs.filter(function (r) { return r.teacher_score != null; });
      return {
        c: c,
        join: pct(pairs.length, nStu * nCh),
        ontime: pairs.length ? pct(pairs.filter(function (r) { return !r.is_late; }).length, pairs.length) : 0,
        miss: pairs.length ? pct(pairs.filter(function (r) { return r.missing_count > 0; }).length, pairs.length) : 0,
        score: mean(rev.map(function (r) { return r.teacher_score; })),
        n: rev.length
      };
    });

    var W = 780, H = 280, ctx = frame(host, W, H, { l: 46, r: 18, t: 18, b: 44 });
    yAxis(ctx, 100, { cols: 4, fmt: function (v) { return Math.round(v) + '%'; } });
    var metrics = [['join', '参与率', '#2f6bff'], ['ontime', '按时率', '#16855b'], ['miss', '缺件率', '#e8871e']];
    var slot = ctx.iw / 3, bw = Math.min(46, slot * 0.18);
    data.forEach(function (d, i) {
      var cx = ctx.m.l + slot * (i + 0.5);
      metrics.forEach(function (m, j) {
        var v = d[m[0]], h = ctx.ih * v / 100;
        var r = mk('rect', {
          x: cx + (j - 1) * (bw + 4) - bw / 2, y: ctx.m.t + ctx.ih - h,
          width: bw, height: Math.max(h, 1), rx: 3, fill: m[2], opacity: .88
        }, ctx.svg);
        bindTip(r, '<b>' + d.c + ' · ' + m[1] + '</b><br>' + f1(v) + '%' + (m[0] === 'join' ? '<br>n = ' + Math.round(d.join * nStu * nCh / 100) : ''));
        txt(ctx.svg, cx + (j - 1) * (bw + 4), ctx.m.t + ctx.ih - h - 6, f1(v) + '%',
          { class: 'ax', 'text-anchor': 'middle', fill: m[2], 'font-weight': 600 });
      });
      txt(ctx.svg, cx, ctx.m.t + ctx.ih + 17, d.c, { class: 'axl', 'text-anchor': 'middle' });
      txt(ctx.svg, cx, ctx.m.t + ctx.ih + 32, '终审均分 ' + f1(d.score), { class: 'ax', 'text-anchor': 'middle', fill: '#8b93a1' });
    });
    metrics.forEach(function (m, j) {
      var x = 90 + j * 96;
      mk('rect', { x: x, y: 2, width: 9, height: 9, rx: 2.5, fill: m[2] }, ctx.svg);
      txt(ctx.svg, x + 14, 10, m[1], { class: 'ax', fill: '#3d434d' });
    });
  }

  /* ---------------------------------------------------------------- 交互绑定 */
  function bindSeg(id, key) {
    var wrap = $(id);
    wrap.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      state[key] = b.dataset.v;
      Array.prototype.forEach.call(wrap.querySelectorAll('button'), function (x) {
        x.setAttribute('aria-pressed', String(x === b));
      });
      renderAll();
    });
  }

  function renderAll() {
    renderKpis();
    renderTiming();
    renderChallenge();
    renderFunnel();
    renderMissing();
    renderScatter();
    renderClass();
  }

  function init() {
    var sel = $('#sel-series');
    sel.innerHTML = ['全部'].concat(SERIES).map(function (s) {
      return '<option value="' + s + '">' + (s === '全部' ? '全部系列' : s) + '</option>';
    }).join('');

    bindSeg('#seg-unit', 'unit');
    bindSeg('#seg-pending', 'pending');
    $('#sel-class').addEventListener('change', function (e) { state.cls = e.target.value; renderAll(); });
    sel.addEventListener('change', function (e) { state.series = e.target.value; renderAll(); });
    window.addEventListener('resize', function () { hideTip(); });

    renderAll();
  }

  /* 可编程验收接口：供自动化测试/演示脚本切换口径后校验数字，不影响正常使用 */
  window.C6A = {
    set: function (k, v) { state[k] = v; renderAll(); },
    get: function () { return { state: Object.assign({}, state), kpi: analytics() }; },
    render: renderAll
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
