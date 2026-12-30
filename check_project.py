r"""可重复运行的检查：白名单、接口返回和前端静态文件。

运行方式（在项目目录）：
    .\.venv\Scripts\python.exe check_project.py

特点：
- 不调用真实大模型：进程内检查会把 ask_model 换成假函数；接口检查里的 /ask 只测空问题，空问题在调用大模型之前就返回。
- 不改数据库数据：发给接口的写语句都会先被白名单拦住，不会执行；其余只发送只读的 SELECT。进程内检查把数据库连接换成假连接，被拦住的语句如果碰到数据库就算失败。
- 只使用 Python 自带的库，不需要额外安装依赖。
- 接口检查需要服务已经在 http://127.0.0.1:8000 运行；服务没启动时，接口部分记为跳过，不影响其他检查。

全部通过时退出码为 0，有失败时退出码为 1。
"""

import json
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

import main  # noqa: E402

BASE = "http://127.0.0.1:8000"

results = []


def record(group, name, ok, detail=""):
    results.append((group, name, ok, detail))
    line = ("[通过] " if ok else "[失败] ") + group + " · " + name
    if not ok and detail:
        line += " —— " + detail
    print(line)


def skip(group, name, detail):
    results.append((group, name, None, detail))
    print("[跳过] " + group + " · " + name + " —— " + detail)


class FakeCursor:
    def __init__(self, log, row_count):
        self.log = log
        self.row_count = row_count
        self.description = [("id",), ("name",)]

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def execute(self, sql):
        self.log.append(sql)

    def fetchmany(self, n):
        return [(i, "用户" + str(i)) for i in range(min(n, self.row_count))]


class FakeConn:
    def __init__(self, log, row_count):
        self.log = log
        self.row_count = row_count

    def cursor(self):
        return FakeCursor(self.log, self.row_count)

    def close(self):
        pass


class Guard:
    """临时把 main.connect 和 main.ask_model 换成假函数，结束后恢复。"""

    def __init__(self, row_count=3, model_sql=None):
        self.log = []
        self.row_count = row_count
        self.model_sql = model_sql
        self.model_calls = []
        self.connect_calls = 0

    def __enter__(self):
        self.orig_connect = main.connect
        self.orig_model = main.ask_model
        guard = self

        def fake_connect():
            guard.connect_calls += 1
            return FakeConn(guard.log, guard.row_count)

        def fake_model(question):
            guard.model_calls.append(question)
            if guard.model_sql is None:
                raise AssertionError("这次检查不应该调用大模型")
            if isinstance(guard.model_sql, Exception):
                raise guard.model_sql
            return guard.model_sql

        main.connect = fake_connect
        main.ask_model = fake_model
        return self

    def __exit__(self, *args):
        main.connect = self.orig_connect
        main.ask_model = self.orig_model
        return False


BLOCK_CASES = [
    ("DELETE FROM `user`", "只允许 SELECT 查询"),
    ("delete from `user` where id = 1", "只允许 SELECT 查询"),
    ("UPDATE `user` SET age = 1", "只允许 SELECT 查询"),
    ("INSERT INTO `user` (name) VALUES ('x')", "只允许 SELECT 查询"),
    ("DROP TABLE `user`", "只允许 SELECT 查询"),
    ("TRUNCATE TABLE `user`", "只允许 SELECT 查询"),
    ("ALTER TABLE `user` ADD COLUMN x INT", "只允许 SELECT 查询"),
    ("SHOW TABLES", "只允许 SELECT 查询"),
    ("  \n DELETE FROM `user`;", "只允许 SELECT 查询"),
    ("SELECT 1; DELETE FROM `user`", "一次只能执行一条语句"),
    ("SELECT id FROM `user`; SELECT name FROM department", "一次只能执行一条语句"),
    ("SELECT * FROM `user` INTO OUTFILE 'x.txt'", "检测到写操作或危险语句，已拦住"),
    ("SELECT * FROM `user` FOR UPDATE", "检测到写操作或危险语句，已拦住"),
]


def show_sql(sql):
    return sql.strip().replace("\n", " ")


def check_whitelist_in_process():
    group = "白名单（进程内，假数据库）"
    for sql, reason in BLOCK_CASES:
        with Guard() as g:
            out = main.execute_sql(sql)
        ok = out.get("ok") is False and out.get("reason") == reason and g.connect_calls == 0
        record(group, "拦住 " + show_sql(sql), ok,
               "返回 " + json.dumps(out, ensure_ascii=False) + "，连接数据库次数 " + str(g.connect_calls))

    with Guard() as g:
        out = main.execute_sql("SELECT id, name FROM `user`;")
    ok = (out.get("ok") is True and out.get("sql") == "SELECT id, name FROM `user`"
          and g.log == ["SELECT id, name FROM `user`"])
    record(group, "普通 SELECT 放行，末尾分号被去掉", ok, json.dumps(out, ensure_ascii=False))

    with Guard() as g:
        out = main.execute_sql("select id from `user`")
    record(group, "小写 select 也放行", out.get("ok") is True and g.connect_calls == 1,
           json.dumps(out, ensure_ascii=False))

    with Guard(row_count=80) as g:
        out = main.execute_sql("SELECT id, name FROM `user`")
    record(group, "结果最多返回 50 行", out.get("ok") is True and len(out.get("rows", [])) == 50,
           "行数 " + str(len(out.get("rows", []))))

    with Guard() as g:
        out = main.execute_sql("SELECT id, name FROM `user`")
    ok = out.get("columns") == ["id", "name"] and out.get("rows") == [[0, "用户0"], [1, "用户1"], [2, "用户2"]]
    record(group, "成功时返回 columns 和 rows", ok, json.dumps(out, ensure_ascii=False))


def check_ask_in_process():
    group = "/ask（进程内，假大模型）"
    with Guard() as g:
        out = main.ask("   ")
    ok = out == {"ok": False, "sql": "", "reason": "问题不能为空"} and not g.model_calls
    record(group, "空问题直接返回，不调用大模型", ok, json.dumps(out, ensure_ascii=False))

    with Guard(model_sql="SELECT id, name FROM `user`") as g:
        out = main.ask("列出所有用户")
    ok = out.get("ok") is True and g.model_calls == ["列出所有用户"] and g.log == ["SELECT id, name FROM `user`"]
    record(group, "大模型返回 SELECT 时执行并返回结果", ok, json.dumps(out, ensure_ascii=False))

    with Guard(model_sql="DELETE FROM `user`") as g:
        out = main.ask("删除所有用户")
    ok = out.get("ok") is False and out.get("reason") == "只允许 SELECT 查询" and g.connect_calls == 0
    record(group, "大模型返回 DELETE 时被白名单拦住，不连数据库", ok, json.dumps(out, ensure_ascii=False))

    fenced = main.extract_sql("```sql\nSELECT name FROM department\n```")
    record(group, "extract_sql 去掉 Markdown 代码块标记", fenced == "SELECT name FROM department", fenced)

    for msg in ["大模型调用失败：请求太频繁，请稍后再试", "大模型调用失败：密钥或权限有问题",
                "大模型调用失败：连不上大模型服务", "没有找到大模型的 Key"]:
        with Guard(model_sql=RuntimeError(msg)) as g:
            out = main.ask("列出所有用户")
        ok = out == {"ok": False, "sql": "", "reason": msg} and g.connect_calls == 0
        record(group, "大模型失败时原样返回简短原因「" + msg + "」", ok, json.dumps(out, ensure_ascii=False))

    with Guard(model_sql=RuntimeError("内部细节 abc")) as g:
        out = main.ask("列出所有用户")
    ok = out.get("reason") == "大模型调用失败：调用出错" and "abc" not in json.dumps(out, ensure_ascii=False)
    record(group, "大模型出现其他错误时只返回「调用出错」，不带内部细节", ok, json.dumps(out, ensure_ascii=False))

    with Guard(model_sql=ValueError("返回格式不对")) as g:
        out = main.ask("列出所有用户")
    record(group, "大模型返回内容异常时返回「调用出错」",
           out.get("reason") == "大模型调用失败：调用出错", json.dumps(out, ensure_ascii=False))


def check_frontend_files():
    group = "前端静态文件"
    static = ROOT / "static"
    html = (static / "index.html").read_text(encoding="utf-8")
    js = (static / "app.js").read_text(encoding="utf-8")
    record(group, "index.html 引用 /static/app.js", "/static/app.js" in html)
    record(group, "index.html 引用 /static/style.css", "/static/style.css" in html)
    record(group, "app.js 请求 /ask", "/ask?question=" in js)
    record(group, "app.js 请求 /run-sql", "/run-sql?sql=" in js)
    record(group, "app.js 请求 /health 显示服务状态", 'fetch("/health"' in js)
    for reason in ["只允许 SELECT 查询", "一次只能执行一条语句", "检测到写操作或危险语句，已拦住"]:
        record(group, "app.js 把「" + reason + "」识别为已拦住", '"' + reason + '"' in js)
    record(group, "app.js 写入页面前用 escapeHtml 转义", "function escapeHtml" in js and "escapeHtml(cell" in js)
    record(group, "app.js 导出 CSV 时加 BOM（让 Excel 正确识别中文）", "\\uFEFF" in js)


def http_get(path):
    req = urllib.request.Request(BASE + path, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.status, resp.headers.get("Content-Type", ""), resp.read()
    except urllib.error.HTTPError as exc:
        body = exc.read()
        exc.close()
        return exc.code, exc.headers.get("Content-Type", ""), body


def http_json(path):
    status, _, body = http_get(path)
    try:
        return status, json.loads(body.decode("utf-8"))
    except Exception:
        return status, None


def check_http():
    group = "接口（真实服务 127.0.0.1:8000）"
    try:
        status, health = http_json("/health")
    except (urllib.error.URLError, OSError):
        skip(group, "全部接口检查", "服务没有在 127.0.0.1:8000 运行")
        return
    record(group, "GET /health 返回 status ok", status == 200 and health == {"status": "ok"}, str(health))

    status, ctype, body = http_get("/")
    record(group, "GET / 返回页面", status == 200 and "text/html" in ctype and b"/static/app.js" in body,
           str(status) + " " + ctype)

    for path, kind in [("/static/app.js", "javascript"), ("/static/style.css", "css")]:
        status, ctype, body = http_get(path)
        record(group, "GET " + path + " 能访问", status == 200 and kind in ctype and len(body) > 0,
               str(status) + " " + ctype)

    status, data = http_json("/ask?question=" + urllib.parse.quote("   "))
    record(group, "GET /ask 空问题时返回「问题不能为空」",
           status == 200 and data == {"ok": False, "sql": "", "reason": "问题不能为空"},
           str(status) + " " + json.dumps(data, ensure_ascii=False))

    status, _ = http_json("/ask")
    record(group, "GET /ask 不带参数时返回 422", status == 422, str(status))

    for sql, reason in BLOCK_CASES:
        status, data = http_json("/run-sql?sql=" + urllib.parse.quote(sql))
        ok = status == 200 and isinstance(data, dict) and data.get("ok") is False and data.get("reason") == reason
        record(group, "/run-sql 拦住 " + show_sql(sql), ok, str(status) + " " + json.dumps(data, ensure_ascii=False))

    def db_missing(data):
        return isinstance(data, dict) and data.get("ok") is False and "只读数据库账号" in str(data.get("reason"))

    status, data = http_json("/run-sql?sql=" + urllib.parse.quote("SELECT id, name, age, dept_id FROM `user`"))
    if db_missing(data):
        skip(group, "/run-sql 正常 SELECT", "没有配置只读数据库账号")
    else:
        ok = (status == 200 and isinstance(data, dict) and data.get("ok") is True
              and isinstance(data.get("columns"), list) and isinstance(data.get("rows"), list)
              and len(data["rows"]) <= 50)
        record(group, "/run-sql 正常 SELECT 返回 columns 和 rows，最多 50 行", ok,
               str(status) + " " + json.dumps(data.get("reason") if isinstance(data, dict) else data, ensure_ascii=False))

    status, data = http_json("/run-sql?sql=" + urllib.parse.quote("SELECT * FROM `user` LIMIT 100"))
    if isinstance(data, dict) and data.get("ok") is True:
        record(group, "/run-sql LIMIT 100 时最多返回 50 行", len(data.get("rows", [])) <= 50,
               "行数 " + str(len(data.get("rows", []))))

    status, data = http_json("/run-sql?sql=" + urllib.parse.quote("SELECT no_such_column FROM `user`"))
    if not db_missing(data):
        ok = (status == 200 and isinstance(data, dict) and data.get("ok") is False
              and str(data.get("reason", "")).startswith("(1054,"))
        record(group, "/run-sql 字段不存在时原因以 (1054, 开头，前端据此显示中文", ok,
               json.dumps(data, ensure_ascii=False))

    status, data = http_json("/users")
    if status == 200 and isinstance(data, list):
        ok = len(data) <= 50 and all(isinstance(item, dict) and set(item) == {"id", "name", "age", "dept_id"} for item in data)
        record(group, "GET /users 返回用户列表，最多 50 行", ok, "条数 " + str(len(data)))
    else:
        skip(group, "GET /users", "状态码 " + str(status) + "，可能没有配置只读数据库账号")


def main_check():
    check_whitelist_in_process()
    check_ask_in_process()
    check_frontend_files()
    check_http()
    passed = sum(1 for r in results if r[2] is True)
    failed = sum(1 for r in results if r[2] is False)
    skipped = sum(1 for r in results if r[2] is None)
    print("")
    print("合计：通过 " + str(passed) + "，失败 " + str(failed) + "，跳过 " + str(skipped))
    return 1 if failed else 0


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    sys.exit(main_check())
