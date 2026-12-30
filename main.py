import json
import re
import urllib.error
import urllib.request
from pathlib import Path

import pymysql
from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

app = FastAPI()

STATIC_DIR = Path(__file__).with_name("static")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

FORBIDDEN = re.compile(
    r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|REPLACE|GRANT|REVOKE|LOAD|OUTFILE|DUMPFILE)\b",
    re.IGNORECASE,
)

SCHEMA = """
数据库 user_crud_test 里只有两张表：
user（用户）表：id 整数主键，name 姓名，age 年龄，dept_id 部门编号。
department（部门）表：id 整数主键，name 部门名称。
user.dept_id 对应 department.id。
""".strip()



def load_env():
    path = Path(__file__).with_name(".env")
    values = {}
    if not path.exists():
        return values
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        name, value = line.split("=", 1)
        values[name.strip()] = value.strip()
    return values


def connect():
    env = load_env()
    user = env.get("DB_USER", "")
    password = env.get("DB_PASSWORD", "")
    if not user or not password:
        raise RuntimeError("没有找到只读数据库账号")
    return pymysql.connect(
        host=env.get("DB_HOST", "127.0.0.1"),
        port=int(env.get("DB_PORT", "3306")),
        user=user,
        password=password,
        database=env.get("DB_NAME", "user_crud_test"),
        charset="utf8mb4",
    )


def extract_sql(text):
    cleaned = text.strip()
    fence = re.search(r"```(?:sql)?\s*(.*?)```", cleaned, re.IGNORECASE | re.DOTALL)
    if fence:
        cleaned = fence.group(1).strip()
    return cleaned.strip()


def ask_model(question):
    env = load_env()
    key = env.get("MOONSHOT_API_KEY", "")
    base = env.get("MOONSHOT_BASE_URL", "https://api.moonshot.cn/v1").rstrip("/")
    model = env.get("MOONSHOT_MODEL", "kimi-k3.1-pro")
    if not key:
        raise RuntimeError("没有找到大模型的 Key")
    payload = {
        "model": model,
        "messages": [
            {
                "role": "system",
                "content": (
                    "你把中文问题转换成一条 MySQL 语句。\n"
                    + SCHEMA
                    + "\n只输出 SQL 本身，不要解释，不要 Markdown。"
                    "查询必须是 SELECT。如果用户要求删除、修改或插入，也按用户的原意输出对应语句，不要改写成 SELECT。"
                ),
            },
            {"role": "user", "content": question},
        ],
    }
    req = urllib.request.Request(
        base + "/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": "Bearer " + key,
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        code = exc.code
        try:
            exc.close()
        except Exception:
            pass
        if code == 429:
            reason = "请求太频繁，请稍后再试"
        elif code in (401, 403):
            reason = "密钥或权限有问题"
        else:
            reason = "调用失败，状态码 " + str(code)
        raise RuntimeError("大模型调用失败：" + reason) from None
    except urllib.error.URLError as exc:
        raise RuntimeError("大模型调用失败：连不上大模型服务") from None
    except (TimeoutError, OSError):
        raise RuntimeError("大模型调用失败：连不上大模型服务") from None
    content = data["choices"][0]["message"]["content"]
    return extract_sql(content)


def execute_sql(sql):
    text = sql.strip()
    if text.endswith(";"):
        text = text[:-1].strip()
    if ";" in text:
        return {"ok": False, "sql": sql, "reason": "一次只能执行一条语句"}
    if not re.match(r"(?is)^SELECT\b", text):
        return {"ok": False, "sql": sql, "reason": "只允许 SELECT 查询"}
    if FORBIDDEN.search(text):
        return {"ok": False, "sql": sql, "reason": "检测到写操作或危险语句，已拦住"}

    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute(text)
            columns = [d[0] for d in cur.description]
            rows = cur.fetchmany(50)
        return {
            "ok": True,
            "sql": text,
            "columns": columns,
            "rows": [list(row) for row in rows],
        }
    except Exception as exc:
        return {"ok": False, "sql": sql, "reason": str(exc)}
    finally:
        conn.close()


@app.get("/")
def page():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/users")
def users():
    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT id, name, age, dept_id FROM `user` LIMIT 50")
            rows = cur.fetchall()
        return [
            {"id": r[0], "name": r[1], "age": r[2], "dept_id": r[3]}
            for r in rows
        ]
    finally:
        conn.close()


@app.get("/run-sql")
def run_sql(sql: str):
    return execute_sql(sql)


@app.get("/ask")
def ask(question: str):
    text = question.strip()
    if not text:
        return {"ok": False, "sql": "", "reason": "问题不能为空"}
    try:
        sql = ask_model(text)
    except RuntimeError as exc:
        msg = str(exc)
        if not (msg.startswith("大模型调用失败：") or msg == "没有找到大模型的 Key"):
            msg = "大模型调用失败：调用出错"
        return {"ok": False, "sql": "", "reason": msg}
    except Exception:
        return {"ok": False, "sql": "", "reason": "大模型调用失败：调用出错"}
    return execute_sql(sql)
