#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
C6A 提交数据仪表盘 —— 口径核对脚本
==================================
作用：不开浏览器，直接在命令行把仪表盘里每个指标算一遍，用于
  1) 复核页面数字是否正确（同一份 submissions.json）；
  2) 支撑 AAR / README 里引用的具体数值（全部可复现）；
  3) 对比"同一指标不同口径"的差异——这正是本次挑战要复盘的核心。

用法：python analyze.py
"""
import json
import os
from collections import Counter, defaultdict
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HERE, "submissions.json"), encoding="utf-8") as f:
    D = json.load(f)

SUB = D["submissions"]
STU = D["students"]
CH = D["challenges"]
N_STU = len(STU)
N_CH = len(CH)
TOTAL_SLOTS = N_STU * N_CH


def mean(xs):
    xs = list(xs)
    return sum(xs) / len(xs) if xs else float("nan")


def pct(a, b):
    return 100.0 * a / b if b else 0.0


def w(title):
    print("\n" + "=" * 62)
    print(title)
    print("=" * 62)


# ---------------------------------------------------------------- 基础规模
w("0. 基础规模")
latest = {}
for s in SUB:  # 同一(学生,挑战)只保留最后一条，代表最终提交
    k = (s["student_id"], s["challenge_id"])
    if k not in latest or s["revision_no"] > latest[k]["revision_no"]:
        latest[k] = s
final = list(latest.values())
print("提交记录条数          : %d" % len(SUB))
print("学生数 / 挑战数       : %d / %d" % (N_STU, N_CH))
print("唯一(学生,挑战)对数   : %d" % len(latest))
print("理论应交槽位          : %d" % TOTAL_SLOTS)
print("返修重交记录          : %d" % (len(SUB) - len(latest)))

# ---------------------------------------------------------------- 口径坑 1
w("1. 口径坑 A：参与率用「提交条数」还是「唯一对数」")
p_naive = pct(len(SUB), TOTAL_SLOTS)
p_true = pct(len(latest), TOTAL_SLOTS)
print("按提交条数   ：%d/%d = %.1f%%  （虚高，重交被算成新一轮参与）" % (len(SUB), TOTAL_SLOTS, p_naive))
print("按唯一对数   ：%d/%d = %.1f%%  （去重后真实覆盖率）" % (len(latest), TOTAL_SLOTS, p_true))
print("口径差异     ：+%.1f 个百分点（相对误差 %.0f%%）" % (p_naive - p_true, pct(p_naive - p_true, p_true)))

# ---------------------------------------------------------------- 口径坑 2
w("2. 口径坑 B：未终审记录当 0 分还是排除")
reviewed = [s for s in final if s["teacher_score"] is not None]
with_zero = [s["teacher_score"] if s["teacher_score"] is not None else 0 for s in final]
print("最终提交中已终审    : %d / %d (%.1f%%)" % (len(reviewed), len(final), pct(len(reviewed), len(final))))
print("平均分 · 空值当 0 分 : %.1f" % mean(with_zero))
print("平均分 · 排除空值    : %.1f" % mean(s["teacher_score"] for s in reviewed))
print("平均分 · 仅用 AI 分  : %.1f" % mean(s["ai_score"] for s in final))
print("口径差异            : %.1f 分" % (mean(reviewed and [s["teacher_score"] for s in reviewed])
                                          - mean(with_zero)))

# ---------------------------------------------------------------- 提交时机
w("3. 提交时机：卡点提交是不是真的更差")
BUCKETS = [(72, 10 ** 9, "提前 3 天以上"), (24, 72, "1~3 天"), (6, 24, "6~24 小时"),
           (0, 6, "6 小时内"), (-10 ** 9, 0, "逾期")]


def bucket_of(h):
    for lo, hi, name in BUCKETS:
        if lo <= h < hi:
            return name
    return "逾期"


by_b = defaultdict(list)
for s in final:
    by_b[bucket_of(s["hours_before_deadline"])].append(s)
print("%-14s %6s %8s %9s %9s" % ("时段", "条数", "占比", "AI均值", "终审均值"))
for _, _, name in BUCKETS:
    g = by_b.get(name, [])
    if not g:
        continue
    ts = [x["teacher_score"] for x in g if x["teacher_score"] is not None]
    print("%-14s %6d %7.1f%% %9.1f %9s" % (name, len(g), pct(len(g), len(final)),
                                           mean(x["ai_score"] for x in g),
                                           ("%.1f" % mean(ts)) if ts else "-"))
late_or_6h = [x for x in final if x["hours_before_deadline"] < 6]
early = [x for x in final if x["hours_before_deadline"] >= 24]
print("6 小时内/逾期占比     : %.1f%%" % pct(len(late_or_6h), len(final)))
print("提前 1 天以上 vs 6 小时内，AI 分差 : %.1f 分" %
      (mean(x["ai_score"] for x in early) - mean(x["ai_score"] for x in late_or_6h)))
print("按时率                : %.1f%%" % pct(sum(1 for s in final if not s["is_late"]), len(final)))

# ---------------------------------------------------------------- AI vs 教师
w("4. AI 初评偏差：系统性乐观，且随缺件放大")
pairs = [(s["ai_score"], s["teacher_score"]) for s in final if s["teacher_score"] is not None]
deltas = [a - t for a, t in pairs]
big = [d for d in deltas if d > 15]
print("可比样本              : %d" % len(pairs))
print("AI - 终审 平均差      : %+.1f 分（正=AI 给高了）" % mean(deltas))
print("偏差 >15 分占比       : %.1f%% (%d 条)" % (pct(len(big), len(deltas)), len(big)))
print("AI 高估 / 低估 比例   : %.0f%% / %.0f%%" % (
    pct(sum(1 for d in deltas if d > 0), len(deltas)),
    pct(sum(1 for d in deltas if d < 0), len(deltas))))
clean = [a - t for a, t in pairs if True]
cmp_miss = defaultdict(list)
for s in final:
    if s["teacher_score"] is None:
        continue
    key = "有缺件" if s["missing_count"] > 0 else "无缺件"
    cmp_miss[key].append(s["ai_score"] - s["teacher_score"])
for k, v in cmp_miss.items():
    print("%-8s n=%3d  平均偏差 %+.1f" % (k, len(v), mean(v)))

# ---------------------------------------------------------------- 缺件
w("5. 交付物缺件：缺什么最多，代价多大")
miss_cnt = Counter()
for s in final:
    for m in s["missing_deliverables"]:
        miss_cnt[m] += 1
for m, c in miss_cnt.most_common():
    print("缺 %-8s %3d 条  占最终提交 %.1f%%" % (m, c, pct(c, len(final))))
none = [s for s in final if s["missing_count"] == 0 and s["teacher_score"] is not None]
some = [s for s in final if s["missing_count"] > 0 and s["teacher_score"] is not None]
print("无缺件终审均分        : %.1f (n=%d)" % (mean(s["teacher_score"] for s in none), len(none)))
print("有缺件终审均分        : %.1f (n=%d)" % (mean(s["teacher_score"] for s in some), len(some)))
print("分差                  : %.1f 分" % (mean(s["teacher_score"] for s in none)
                                          - mean(s["teacher_score"] for s in some)))

# ---------------------------------------------------------------- 返修漏斗
w("6. 返修漏斗：打回之后真的改了吗")
first_only = [s for s in SUB if s["revision_no"] == 1]
returned = [s for s in first_only if s["status"] == "needs_revision"]
resub_ids = {(s["student_id"], s["challenge_id"]) for s in SUB if s["revision_no"] == 2}
resub_of_returned = [s for s in returned if (s["student_id"], s["challenge_id"]) in resub_ids]
print("首次提交              : %d" % len(first_only))
print("被判返修              : %d (%.1f%%)" % (len(returned), pct(len(returned), len(first_only))))
print("其中真的重交          : %d (%.1f%%)" % (len(resub_of_returned), pct(len(resub_of_returned), len(returned))))
print("未重交（石沉大海）    : %d (%.1f%%)" % (len(returned) - len(resub_of_returned),
                                            pct(len(returned) - len(resub_of_returned), len(returned))))
imp = []
for s in resub_of_returned:
    second = next(x for x in SUB if x["student_id"] == s["student_id"]
                  and x["challenge_id"] == s["challenge_id"] and x["revision_no"] == 2)
    imp.append(second["ai_score"] - s["ai_score"])
print("重交后 AI 分提升均值  : %+.1f 分 (n=%d)" % (mean(imp), len(imp)))

# ---------------------------------------------------------------- 掉队
w("7. 后半程掉队：参与率随时间下滑")
half = len(CH) // 2
for label, subset in (("前半程(ch-01~05)", CH[:half]), ("后半程(ch-06~10)", CH[half:])):
    ids = {c["challenge_id"] for c in subset}
    got = sum(1 for (sid, cid) in latest if cid in ids)
    print("%-18s 覆盖 %d/%d = %.1f%%" % (label, got, N_STU * half, pct(got, N_STU * half)))

per_stu = Counter(s["student_id"] for s in latest.values())
drop = [k for k, v in per_stu.items() if v <= 6]
print("提交 ≤6 个挑战的学生  : %d 人 (%.1f%%)" % (len(drop), pct(len(drop), N_STU)))
print("人均完成挑战数        : %.1f / %d" % (mean(per_stu.values()), N_CH))

# ---------------------------------------------------------------- 班级
w("8. 分班对比（口径：唯一对数 + 仅已终审）")
for cls in ("一班", "二班", "三班"):
    g = [s for s in final if s["class_name"] == cls]
    ts = [s["teacher_score"] for s in g if s["teacher_score"] is not None]
    print("%-4s 覆盖 %5.1f%%  终审均分 %5.1f  按时率 %5.1f%%  缺件率 %5.1f%%" % (
        cls, pct(len(g), N_STU // 3 * N_CH), mean(ts),
        pct(sum(1 for s in g if not s["is_late"]), len(g)),
        pct(sum(1 for s in g if s["missing_count"] > 0), len(g))))

w("核对完成")
