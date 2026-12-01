#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 CSS / 数据 JSON / JS 打进一个 index.html（单文件、零依赖、离线可开）。"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))       # dashboard/src
ROOT = os.path.dirname(os.path.dirname(HERE))            # C6A/

tpl = open(os.path.join(HERE, "app.tpl.html"), encoding="utf-8").read()
css = open(os.path.join(HERE, "style.css"), encoding="utf-8").read()
js = open(os.path.join(HERE, "app.js"), encoding="utf-8").read()
data = open(os.path.join(ROOT, "data", "submissions.json"), encoding="utf-8").read()

# 数据只保留仪表盘用得到的字段，减小体积
D = json.loads(data)
slim = {
    "meta": D["meta"],
    "students": D["students"],
    "challenges": D["challenges"],
    "submissions": [{k: s[k] for k in (
        "student_id", "class_name", "challenge_id", "series", "challenge_title",
        "submitted_at", "hours_before_deadline", "is_late", "revision_no",
        "status", "review_state", "ai_score", "teacher_score",
        "missing_deliverables", "missing_count")} for s in D["submissions"]],
}
payload = "window.__C6A__ = " + json.dumps(slim, ensure_ascii=False, separators=(",", ":")) + ";"

out = tpl.replace("{{CSS}}", css).replace("{{JS}}", js).replace("{{DATA}}", payload)
dst = os.path.join(ROOT, "dashboard", "index.html")
os.makedirs(os.path.dirname(dst), exist_ok=True)
with open(dst, "w", encoding="utf-8") as f:
    f.write(out)
print("built -> %s  (%.1f KB)" % (dst, len(out.encode("utf-8")) / 1024))
