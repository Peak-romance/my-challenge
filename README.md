# 挑战交付物总库（my-challenge）

> 本仓库是全部挑战交付物的集合，**按挑战编号分目录，每个目录自包含该挑战的必填交付物**。
> 评审或平台读取时，请指向对应子目录，例如 `C6A/`，而不是仓库根目录。

---

## 一、目录与内容对照

| 挑战 | 目录 | 主要内容 |
| --- | --- | --- |
| C3 | `C3/` | AI日志、AAR、反思 |
| C3C | `C3C/` | 协作记录、联合成果、AI日志、AAR |
| C5 | `C5/` | README、repo 链接、AI日志、拿来说明、源码 / 测试 / CI |
| C5A | `C5A/` | README、仓库分析、AI日志、AAR |
| C6 | `C6/` | app 链接、demo、repo 链接、AI日志、AAR、可运行源码副本 |
| C6A | `C6A/` | 仪表盘、数据、demo、AI日志、AAR、拿来说明 |
| C7 | `C7/` | 传播文章、数据看板、AI日志、AAR |
| C8 | `C8/` | AI日志、AAR、方案、拿来说明、安装与冒烟日志 |
| C9 | `C9/` | AI日志、AAR、artifact、proposal |
| C10 | `C10/` | AGENT.md、skills、src、tests、logs、AAR |
| C10H | `C10H/` | 交付说明、配置说明、安装记录、demo、AAR |

---

## 二、需返修三项：必填交付物对照

### C5 · GitHub 仓库挑战

| 必填项 | 文件位置 |
| --- | --- |
| README.md | `C5/README.md` |
| repo 链接 | `C5/REPO_LINK.txt` → <https://github.com/Peak-romance/handy> |
| AI日志 | `C5/AI日志.md`（原文 `C5/AI_USAGE_LOG.md`，内容一致） |
| 拿来说明 | `C5/拿来说明.md`（原文 `C5/DELIVERABLE_GUIDE.md`，内容一致） |

### C6 · Web 应用挑战

| 必填项 | 文件位置 |
| --- | --- |
| app 链接 | `C6/LINKS.md`、`C6/README.md` → <https://idle-asset-platform.app.workbuddy.host/?sharecode=SLUWH4EXLI> |
| demo | `C6/demo.md`（演示动线，在线应用即 demo） |
| repo 链接 | <https://github.com/Peak-romance/c6-idle-asset-platform> |
| AI日志 | `C6/AI日志.md` |

### C6A · 提交数据仪表盘

| 必填项 | 文件位置 |
| --- | --- |
| 仪表盘 | `C6A/dashboard/index.html`（单文件，零依赖，双击即开） |
| demo | `C6A/demo/演示脚本.md` + `C6A/demo/shots/`（4 张运行截图） |
| 数据 | `C6A/data/submissions.csv`（427 条）、`students.csv`（48 人）、`challenges.csv`（10 项）、`submissions.json`、`口径说明.md` |
| AI日志 | `C6A/AI日志.md` |

---

## 三、交付物所在的独立仓库

部分挑战的成果以独立仓库交付，本仓库内保留同一份副本以便核对：

- C5 → <https://github.com/Peak-romance/handy>
- C6 → <https://github.com/Peak-romance/c6-idle-asset-platform>

---

## 四、根目录遗留文件说明

仓库根目录早期按挑战混放过一批散件，**不属于 C5 / C6 / C6A 的交付物**，读取时请勿误判：

- `AI日志.md` —— C5A 的旧副本，正式位置为 `C5A/AI日志.md`。
- `拿来说明.md` —— 属于 C1 挑战（本仓库暂无 C1 目录）。
- `AAR.md`、`AAR复盘.md`、`AI协作日志.md`、`仓库分析.md`、`术语表.md` —— 早期挑战的散件。
- `StudentName_C2A_*`、`XUJIALE_C4*`、`xujiale_C2G_*`、`xujiale_C4C_*`、`all_homework*`、`paper.*`、`run_demo.py`、`demo_map.html`、`demo运行输出.txt` —— 按挑战命名的单件交付物。

原先放在根目录的 C5A README 已归位到 `C5A/README.md`（两者内容完全一致，无信息丢失）。

---

## 五、自查方式

```bash
# 列出某项挑战目录下的全部交付物
git ls-tree -r --name-only main C5A

# 确认三项关键文件是否在库
git ls-tree -r --name-only main | grep -E "C5/(AI日志|拿来说明)\.md|C6/AI日志\.md|C6A/(AI日志\.md|dashboard/index\.html)"
```
