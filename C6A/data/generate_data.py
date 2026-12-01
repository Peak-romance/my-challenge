#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
C6A 提交数据仪表盘 —— 样例数据集生成器
================================================
为什么要有这个脚本：
  平台（EduSeed）的班级全量提交记录需要教师席位/运行时凭证才能导出，本机不可达。
  为了交付一个"可运行、可复核、可重建"的仪表盘，这里按平台真实字段结构
  （submission_id / challenge_id / github_repo_url / status / task_state / submitted_at ...）
  合成一份脱敏样例数据，并用固定随机数种子保证任何人重跑得到逐字节一致的结果。

诚实性约定（重要）：
  1. 本数据集是 **合成样例**，不对应任何真实班级，不用于对外声称真实结论；
  2. 所有字段含义、派生口径（见 data/口径说明.md）与平台一致；
  3. 合成时故意注入了四种真实场景里常见的结构，使仪表盘的口径问题可被观察到：
     a) 一次作业多次提交（返修重交）→ 按"提交条数"统计会重复计数；
     b) 部分提交尚未终审（teacher_score 为空）→ 空值当 0 分会系统性压低均值；
     c) AI 初评存在系统性乐观偏差，且偏差随"交付物缺件"放大；
     d) 后半程参与率下滑（低投入学生的掉队），与"平均分"口径互相干扰。

输出：
  data/submissions.csv   一行一条提交记录（含返修重交）
  data/students.csv      学生花名册（已脱敏）
  data/challenges.csv    挑战定义（含截止时间、难度、必备交付物）
  data/submissions.json  仪表盘直接内联的同一份数据（避免 CSV 解析歧义）

用法：
  python generate_data.py            # 在 data/ 目录下生成上述四个文件
"""
import csv
import json
import math
import os
import random
from datetime import datetime, timedelta

SEED = 20261201
rng = random.Random(SEED)
HERE = os.path.dirname(os.path.abspath(__file__))

# ----------------------------------------------------------------------------
# 1. 挑战定义：与仓库里真实存在的系列对齐（C3 / C5 / C6 / C7 / C8 / C9 / C10）
# ----------------------------------------------------------------------------
CHALLENGES = [
    # (id, series, title, 截止日, 难度 0~1, 必备交付物数, 是否强制 demo)
    ("ch-01", "C3",  "数据叙事与可视化看板",        "2026-09-20", 0.45, 4, True),
    ("ch-02", "C3C", "跨组联合成果与联调",          "2026-10-02", 0.70, 5, True),
    ("ch-03", "C5",  "Git 协作与分支纪律",          "2026-10-12", 0.40, 4, False),
    ("ch-04", "C5A", "GitHub 入门与仓库理解",       "2026-10-22", 0.30, 4, False),
    ("ch-05", "C6",  "真实可运行的 Web 应用",       "2026-11-02", 0.80, 5, True),
    ("ch-06", "C7",  "多智能体协作流水线",          "2026-11-10", 0.75, 5, True),
    ("ch-07", "C8",  "部署、可观测与运维",          "2026-11-17", 0.65, 4, True),
    ("ch-08", "C9",  "自建评测基准",                "2026-11-23", 0.85, 5, True),
    ("ch-09", "C10", "自建 Agent 运行时",           "2026-11-28", 0.90, 6, True),
    ("ch-10", "C10H","Agent 硬化与安全边界",        "2026-12-01", 0.80, 5, True),
]
DELIVERABLES = ["README", "AI日志", "AAR", "demo"]

# ----------------------------------------------------------------------------
# 2. 学生花名册：48 人 / 3 个班，已脱敏为 S01..S48
# ----------------------------------------------------------------------------
def build_students():
    students = []
    for idx in range(1, 49):
        cls = ["一班", "二班", "三班"][(idx - 1) // 16]
        ability = min(97.0, max(45.0, rng.gauss(74, 9)))
        # 尽责度决定"提早动手"的概率，与能力独立
        consc = min(0.95, max(0.05, rng.gauss(0.52, 0.20)))
        # 长期投入度：决定后半程是否掉队
        persist = min(0.98, max(0.25, rng.gauss(0.72, 0.18)))
        students.append({
            "student_id": "S%02d" % idx,
            "class_name": cls,
            "ability": round(ability, 1),
            "conscientiousness": round(consc, 3),
            "persistence": round(persist, 3),
        })
    return students


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


# ----------------------------------------------------------------------------
# 3. 生成提交记录
# ----------------------------------------------------------------------------
def build_submissions(students):
    rows = []
    seq = 0
    for ci, (cid, series, title, dl_str, diff, n_req, need_demo) in enumerate(CHALLENGES):
        deadline = datetime.strptime(dl_str + " 23:59", "%Y-%m-%d %H:%M")
        # 越靠后的挑战，低投入学生越容易缺席（掉队）
        for s in students:
            p_join = 0.94 - 0.75 * (ci / 9) * (1 - s["persistence"]) - 0.10 * (1 - s["persistence"])
            p_join = clamp(p_join, 0.25, 0.985)
            if rng.random() > p_join:
                continue  # 未提交

            # ---- 提交时机：卡点型 vs 提前型（单位：小时）----
            p_lastminute = clamp(0.16 + 0.62 * (1 - s["conscientiousness"]), 0.08, 0.90)
            if rng.random() < p_lastminute:
                hours_before = max(0.1, rng.lognormvariate(1.55, 0.75))  # 中位约 4.7h
            else:
                hours_before = rng.uniform(1.4, 6.0) * 24

            is_late = False
            if rng.random() < clamp(0.03 + 0.14 * (1 - s["conscientiousness"]), 0.01, 0.25):
                is_late = True
                submitted = deadline + timedelta(hours=rng.uniform(0.5, 30))
                hours_before = -(submitted - deadline).total_seconds() / 3600.0
            else:
                submitted = deadline - timedelta(hours=hours_before)

            # ---- 投入度：提前动手 ≠ 一定做得好，但强相关（边际递减）----
            effort = clamp(
                46 + 34 * math.log1p(max(0.1, hours_before)) / math.log1p(150) + rng.gauss(0, 9),
                5, 100)
            if is_late:
                effort = clamp(effort - 12, 5, 100)

            # ---- 交付物缺件：越卡点越容易漏，无 demo 要求的挑战不会漏 demo ----
            p_miss_ai = clamp(0.06 + 0.42 * (1 - effort / 100) + 0.18 * (1 - s["conscientiousness"]), 0.02, 0.80)
            m_readme = rng.random() < 0.06 + 0.18 * (1 - effort / 100)
            m_ailog = rng.random() < p_miss_ai
            m_aar = rng.random() < clamp(0.05 + 0.38 * (1 - effort / 100), 0.02, 0.75)
            m_demo = need_demo and rng.random() < clamp(0.04 + 0.30 * (1 - effort / 100), 0.02, 0.60)
            missing = [n for n, f in zip(DELIVERABLES, [m_readme, m_ailog, m_aar, m_demo]) if f]

            # ---- AI 初评 ----
            ai = (80.0
                  + 0.85 * (s["ability"] - 74)
                  + 0.28 * (effort - 60)
                  - 6.0 * diff
                  + rng.gauss(0, 3.5))
            ai = clamp(ai, 28, 98)

            # ---- 行为特征：返修重交更完整 ----
            revision_no = 1
            reviewed_recent = ci >= 8  # 最近两个挑战有一部分还没终审
            pending = reviewed_recent and rng.random() < 0.52

            def make_row(rev, ai_val, miss, sub_dt, hb, late):
                nonlocal seq
                seq += 1
                sid = "sub-2026%04d-%04d" % (1000 + seq, rev)
                # 教师终审：AI 系统性乐观 + 缺件惩罚 + 个体噪声
                if pending:
                    teacher = None
                else:
                    penalty = (7.0 * ("AI日志" in miss) + 4.0 * ("AAR" in miss)
                               + 2.5 * ("README" in miss) + 5.0 * ("demo" in miss))
                    teacher = clamp(ai_val - 3.4 - penalty + rng.gauss(0, 2.6), 20, 99)
                if teacher is None:
                    status, state = "submitted", "pending_teacher_review"
                elif teacher < 60 or len(miss) >= 2:
                    status, state = "needs_revision", "returned_for_revision"
                else:
                    status, state = "checked", "completed"
                return {
                    "submission_id": sid,
                    "student_id": s["student_id"],
                    "class_name": s["class_name"],
                    "challenge_id": cid,
                    "series": series,
                    "challenge_title": title,
                    "deadline": deadline.strftime("%Y-%m-%dT%H:%M:%S"),
                    "submitted_at": sub_dt.strftime("%Y-%m-%dT%H:%M:%S"),
                    "hours_before_deadline": round(hb, 2),
                    "is_late": bool(late),
                    "revision_no": rev,
                    "status": status,
                    "review_state": state,
                    "ai_score": round(ai_val, 1),
                    "teacher_score": None if teacher is None else round(teacher, 1),
                    "missing_deliverables": miss,
                    "missing_count": len(miss),
                    "deliverables_required": n_req,
                    "github_repo_url": "https://github.com/Peak-romance/my-challenge",
                    "ai_log_chars": int(clamp(2400 * effort / 100 + rng.gauss(0, 500), 0, 9000))
                                   if "AI日志" not in miss else 0,
                    "aar_chars": int(clamp(1800 * effort / 100 + rng.gauss(0, 400), 0, 7000))
                                 if "AAR" not in miss else 0,
                }

            rows.append(make_row(1, ai, missing, submitted, hours_before, is_late))

            # ---- 返修重交：只有一部分人真的重交（打回 ≠ 改进）----
            first = rows[-1]
            if first["status"] == "needs_revision" and rng.random() < 0.46:
                gap = timedelta(hours=rng.uniform(6, 72))
                new_dt = submitted + gap
                new_miss = [m for m in missing if rng.random() < 0.45]
                improved = ai + rng.uniform(6, 18)
                rows.append(make_row(
                    2, improved, new_miss, new_dt,
                    (deadline - new_dt).total_seconds() / 3600.0,
                    new_dt > deadline))
    return rows


def main():
    students = build_students()
    rows = build_submissions(students)

    with open(os.path.join(HERE, "students.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(students[0].keys()))
        w.writeheader()
        w.writerows(students)

    with open(os.path.join(HERE, "challenges.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["challenge_id", "series", "title", "deadline", "difficulty",
                    "required_deliverables", "needs_demo"])
        for cid, series, title, dl, diff, n_req, need_demo in CHALLENGES:
            w.writerow([cid, series, title, dl, diff, n_req, int(need_demo)])

    cols = ["submission_id", "student_id", "class_name", "challenge_id", "series",
            "challenge_title", "deadline", "submitted_at", "hours_before_deadline",
            "is_late", "revision_no", "status", "review_state", "ai_score",
            "teacher_score", "missing_deliverables", "missing_count",
            "deliverables_required", "github_repo_url", "ai_log_chars", "aar_chars"]
    with open(os.path.join(HERE, "submissions.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=cols)
        w.writeheader()
        for r in rows:
            rr = dict(r)
            rr["missing_deliverables"] = "|".join(r["missing_deliverables"])
            w.writerow(rr)

    payload = {
        "meta": {
            "dataset": "C6A 样例数据集（脱敏合成）",
            "seed": SEED,
            "generated_at": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
            "note": "合成样例，按平台真实字段结构生成；用于演示系统与口径，不代表真实班级结论。",
            "n_students": len(students),
            "n_submissions": len(rows),
        },
        "students": [{k: s[k] for k in ("student_id", "class_name")} for s in students],
        "challenges": [
            {"challenge_id": cid, "series": series, "title": title, "deadline": dl,
             "difficulty": diff, "required_deliverables": n_req, "needs_demo": need_demo}
            for cid, series, title, dl, diff, n_req, need_demo in CHALLENGES
        ],
        "submissions": rows,
    }
    with open(os.path.join(HERE, "submissions.json"), "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)

    print("students=%d  submissions=%d  -> %s" % (len(students), len(rows), HERE))


if __name__ == "__main__":
    main()
