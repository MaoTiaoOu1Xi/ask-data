let chartCollapsed = false;
let currentColumns = [];
let currentRows = [];
let sortIndex = -1;
let sortAsc = true;
let filterText = "";
const PAGE_SIZE_KEY = "askDataPageSize";
function loadPageSize() {
  try {
    const saved = Number(localStorage.getItem(PAGE_SIZE_KEY));
    return [5, 10, 20].includes(saved) ? saved : 10;
  } catch (err) {
    return 10;
  }
}
let pageSize = loadPageSize();
let currentPage = 1;
const HISTORY_KEY = "askDataHistory";
const historyList = loadHistory();
function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.label === "string" && (item.kind === "sql" || item.kind === "question"))
      .slice(0, 5)
      .map((item) => ({ time: String(item.time || ""), kind: item.kind, label: item.label, status: String(item.status || ""), ok: !!item.ok }));
  } catch (err) {
    return [];
  }
}
function saveHistory() {
  try {
    const safe = historyList.slice(0, 5).map((item) => ({ time: item.time, kind: item.kind, label: item.label, status: item.status, ok: item.ok }));
    localStorage.setItem(HISTORY_KEY, JSON.stringify(safe));
  } catch (err) {
    // 存储不可用时只保留本次打开期间的记录
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
function setCount(text) {
  document.getElementById("count").textContent = text;
}
function setBusy(busy, text) {
  document.getElementById("askBtn").disabled = busy;
  document.getElementById("runBtn").disabled = busy;
  document.getElementById("queryStatus").textContent = busy ? text : "";
}
function clearTable() {
  filterText = "";
  const input = document.getElementById("filterInput");
  if (input) input.value = "";
  const line = document.getElementById("filterLine");
  if (line) line.hidden = true;
  const tip = document.getElementById("exportTip");
  if (tip) tip.textContent = "";
  currentColumns = [];
  currentRows = [];
  sortIndex = -1;
  sortAsc = true;
  currentPage = 1;
  const pager = document.getElementById("pager");
  if (pager) pager.hidden = true;
  const chart = document.getElementById("chart");
  if (chart) { chart.hidden = true; chart.innerHTML = ""; }
  const toggleLine = document.getElementById("chartToggleLine");
  if (toggleLine) toggleLine.hidden = true;
}
function showTip(text) {
  const box = document.getElementById("result");
  setElapsed("");
  clearTable();
  box.className = "tip";
  box.textContent = text;
  setCount("");
}
function isNumber(value) {
  if (value == null || value === "") return false;
  return typeof value === "number" || (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value)));
}
function compareCells(a, b) {
  const aEmpty = a == null || a === "";
  const bEmpty = b == null || b === "";
  if (aEmpty || bEmpty) return aEmpty && bEmpty ? 0 : (aEmpty ? 1 : -1);
  if (isNumber(a) && isNumber(b)) return Number(a) - Number(b);
  return String(a).localeCompare(String(b), "zh-CN");
}
function sortedRows() {
  const rows = currentRows.map((row, i) => ({ row, i }));
  if (sortIndex >= 0) {
    rows.sort((x, y) => {
      const a = x.row[sortIndex];
      const b = y.row[sortIndex];
      const aEmpty = a == null || a === "";
      const bEmpty = b == null || b === "";
      if (aEmpty || bEmpty) return aEmpty && bEmpty ? x.i - y.i : (aEmpty ? 1 : -1);
      const c = compareCells(a, b);
      return c === 0 ? x.i - y.i : (sortAsc ? c : -c);
    });
  }
  let result = rows.map((item) => item.row);
  const keyword = filterText.trim().toLowerCase();
  if (keyword) {
    result = result.filter((row) => row.some((cell) => cell != null && String(cell).toLowerCase().includes(keyword)));
  }
  return result;
}
function renderTable() {
  const box = document.getElementById("result");
  const rows = sortedRows();
  const filtering = filterText.trim() !== "";
  let html = "";
  if (!rows.length) {
    html = '<p class="empty">没有符合筛选的行</p>';
    currentPage = 1;
  } else {
    html = "<table><thead><tr>";
    currentColumns.forEach((column, index) => {
      let mark = "";
      if (index === sortIndex) mark = sortAsc ? " ▲" : " ▼";
      const ariaSort = index === sortIndex ? (sortAsc ? "ascending" : "descending") : "none";
      html += '<th class="sortable" scope="col" tabindex="0" aria-sort="' + ariaSort + '" data-index="' + index + '" title="点击排序，或按 Enter、空格排序">' + escapeHtml(column) + mark + "</th>";
    });
    html += "</tr></thead><tbody>";
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    if (currentPage > totalPages) currentPage = totalPages;
    const start = (currentPage - 1) * pageSize;
    for (const row of rows.slice(start, start + pageSize)) {
      html += "<tr>";
      for (const cell of row) html += "<td>" + escapeHtml(cell == null ? "" : cell) + "</td>";
      html += "</tr>";
    }
    html += "</tbody></table>";
  }
  box.className = "";
  box.innerHTML = html;
  const sortByColumn = (index, keepFocus) => {
    if (sortIndex === index) sortAsc = !sortAsc;
    else { sortIndex = index; sortAsc = true; }
    currentPage = 1;
    renderTable();
    if (keepFocus) {
      const next = box.querySelector('th.sortable[data-index="' + index + '"]');
      if (next) next.focus({ preventScroll: true });
    }
  };
  box.querySelectorAll("th.sortable").forEach((th) => {
    th.addEventListener("click", () => sortByColumn(Number(th.dataset.index), false));
    th.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " " && event.key !== "Spacebar") return;
      if (event.isComposing) return;
      event.preventDefault();
      sortByColumn(Number(th.dataset.index), true);
    });
  });
  renderPager(rows.length);
  renderChart(rows);
  if (filtering) setCount("共 " + rows.length + " 条（筛选自 " + currentRows.length + " 条）");
  else setCount("共 " + rows.length + " 条");
}
function setFilterVisible(visible) {
  document.getElementById("filterLine").hidden = !visible;
}
function failureKind(reason) {
  const text = String(reason || "");
  if (text === "只允许 SELECT 查询" || text === "一次只能执行一条语句" || text === "检测到写操作或危险语句，已拦住") return "blocked";
  if (/^\(\d+,/.test(text)) return "sqlError";
  if (text.startsWith("大模型调用失败") || text === "没有找到大模型的 Key") return "modelError";
  return "other";
}
function failureLabel(kind) {
  if (kind === "blocked") return "已拦住";
  if (kind === "sqlError") return "SQL 执行出错";
  if (kind === "modelError") return "大模型调用失败";
  return "未完成";
}
function modelErrorText(reason) {
  const text = String(reason || "").trim();
  if (text === "没有找到大模型的 Key") return "大模型调用失败：没有配置大模型的 Key";
  const body = text.replace(/^大模型调用失败[：:]\s*/, "");
  if (/^请求太频繁/.test(body)) return "大模型调用失败：请求太频繁，请稍后再试";
  if (/^密钥或权限有问题/.test(body)) return "大模型调用失败：密钥或权限有问题";
  if (/^连不上大模型服务/.test(body)) return "大模型调用失败：连不上大模型服务";
  const safeCode = body.match(/^调用失败，状态码 (\d{3})$/);
  if (safeCode) return "大模型调用失败：调用失败，状态码 " + safeCode[1];
  const oldCode = body.match(/^(\d{3})\b/);
  if (oldCode) {
    const code = oldCode[1];
    if (code === "429") return "大模型调用失败：请求太频繁，请稍后再试";
    if (code === "401" || code === "403") return "大模型调用失败：密钥或权限有问题";
    return "大模型调用失败：调用失败，状态码 " + code;
  }
  return "大模型调用失败：调用出错";
}
const SQL_ERROR_TEXT = {
  "1146": "表不存在",
  "1109": "表不存在",
  "1054": "字段不存在",
  "1064": "SQL 语法错误",
  "1052": "字段名有歧义，需要加上表名",
  "1051": "表不存在",
  "1046": "没有选择数据库",
  "1049": "数据库不存在",
  "1066": "表名重复，需要使用别名",
  "1111": "聚合函数的用法不对",
  "1055": "SELECT 里的字段不在 GROUP BY 中",
  "1140": "聚合查询的写法不对",
  "1241": "子查询返回的列数不对",
  "1242": "子查询返回了多行",
  "1060": "列名重复",
  "1093": "不能在子查询里引用正在查询的同一张表",
  "1142": "数据库账号没有执行这个操作的权限",
  "1143": "数据库账号没有访问这个字段的权限",
  "1221": "这个查询不能使用的写法",
  "1305": "函数不存在",
  "1582": "函数的参数个数不对",
  "1630": "函数不存在",
};
function sqlErrorText(reason) {
  const text = String(reason || "");
  const m = text.match(/^\((\d+),/);
  if (!m) return "SQL 执行出错";
  const code = m[1];
  const known = SQL_ERROR_TEXT[code];
  if (known) return "SQL 执行出错：" + known + "（错误号 " + code + "）";
  return "SQL 执行出错（错误号 " + code + "）";
}
function show(data, fallbackSql) {
  document.getElementById("shown").textContent = data.sql || fallbackSql || "";
  const box = document.getElementById("result");
  clearTable();
  if (!data.ok) {
    const kind = failureKind(data.reason);
    box.className = "blocked";
    box.dataset.failure = kind;
    if (kind === "modelError") {
      box.textContent = modelErrorText(data.reason);
    } else if (kind === "sqlError") {
      box.textContent = sqlErrorText(data.reason);
    } else {
      box.textContent = failureLabel(kind) + "：" + (data.reason || "");
    }
    setCount("");
    return;
  }
  const columns = data.columns || [];
  const rows = data.rows || [];
  if (!rows.length) {
    box.className = "empty";
    box.textContent = "没有查到数据";
    setCount("共 0 条");
    return;
  }
  currentColumns = columns;
  currentRows = rows;
  setFilterVisible(true);
  renderTable();
}
function setElapsed(text) {
  document.getElementById("elapsed").textContent = text;
}
let lastFailedRequest = null;
function setRetryVisible(visible) {
  const line = document.getElementById("retryLine");
  if (line) line.hidden = !visible;
  if (!visible) lastFailedRequest = null;
}
function requestErrorText(err, status) {
  if (status !== null && status !== undefined) {
    if (status === 404) return "请求失败：服务上没有找到这个接口（HTTP 404），可以点「重试」再试一次。";
    if (status >= 500) return "请求失败：服务内部出错（HTTP " + status + "），可以点「重试」再试一次。";
    if (status >= 400) return "请求失败：服务返回了错误状态（HTTP " + status + "），返回内容无法读取，可以点「重试」再试一次。";
    return "请求失败：服务返回的内容无法读取（HTTP " + status + "），可能不是问数服务在响应，可以点「重试」再试一次。";
  }
  if (err && err.name === "AbortError") return "请求失败：请求被中止，可以点「重试」再试一次。";
  if (err && err.name === "TypeError") return "请求失败：连不上服务，可能是服务没有启动或网络断开，请检查服务状态后点「重试」。";
  const name = err && err.name ? err.name : "未知错误";
  return "请求失败：出现了其他错误（" + name + "），可以点「重试」再试一次。";
}
async function request(url, fallbackSql, label, kind) {
  const started = performance.now();
  setRetryVisible(false);
  let res_status = null;
  try {
    const res = await fetch(url);
    res_status = res.status;
    const data = await res.json();
    show(data, fallbackSql);
    addHistory(label, kind, data);
    setElapsed("用时 " + ((performance.now() - started) / 1000).toFixed(2) + " 秒");
  } catch (err) {
    const box = document.getElementById("result");
    clearTable();
    box.className = "blocked";
    box.textContent = requestErrorText(err, res_status);
    setCount("");
    lastFailedRequest = { url: url, fallbackSql: fallbackSql, label: label, kind: kind };
    document.getElementById("retryLine").hidden = false;
  } finally {
    setBusy(false, "");
  }
}
async function run() {
  const sql = document.getElementById("sql").value;
  if (!sql.trim()) {
    showTip("请先输入 SQL");
    return;
  }
  setElapsed("");
  setBusy(true, "正在查询...");
  await request("/run-sql?sql=" + encodeURIComponent(sql), sql, sql.trim(), "sql");
}
async function ask() {
  const question = document.getElementById("question").value;
  if (!question.trim()) {
    showTip("请先输入问题");
    return;
  }
  document.getElementById("shown").textContent = "正在生成 SQL...";
  document.getElementById("result").className = "empty";
  document.getElementById("result").textContent = "";
  setCount("");
  setElapsed("");
  setBusy(true, "正在生成 SQL 并查询...");
  await request("/ask?question=" + encodeURIComponent(question), "", question.trim(), "question");
}
function bindEnter(id, action) {
  document.getElementById(id).addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (document.getElementById("askBtn").disabled) return;
    action();
  });
}
bindEnter("question", ask);
bindEnter("sql", run);

function addHistory(label, kind, data) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const time = pad(now.getHours()) + ":" + pad(now.getMinutes()) + ":" + pad(now.getSeconds());
  const status = data.ok ? "成功 " + (data.rows || []).length + " 条" : failureLabel(failureKind(data.reason));
  historyList.unshift({ label: label || "", kind: kind, status: status, ok: !!data.ok, time: time });
  if (historyList.length > 5) historyList.pop();
  saveHistory();
  renderHistory();
}
function renderHistory() {
  const list = document.getElementById("history");
  const clearBtn = document.getElementById("clearHistoryBtn");
  if (clearBtn) clearBtn.hidden = !historyList.length;
  if (!historyList.length) {
    list.innerHTML = '<li class="empty">还没有查询记录</li>';
    return;
  }
  list.innerHTML = historyList.map((item, index) =>
    '<li><button type="button" class="history-item" data-index="' + index + '">' +
    '<span class="history-time">' + escapeHtml(item.time) + "</span>" +
    '<span class="history-kind">' + (item.kind === "question" ? "提问" : "SQL") + "</span>" +
    '<span class="history-label">' + escapeHtml(item.label) + "</span>" +
    '<span class="' + (item.ok ? "history-ok" : "blocked") + '">' + escapeHtml(item.status) + "</span>" +
    "</button></li>"
  ).join("");
  list.querySelectorAll(".history-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = historyList[Number(btn.dataset.index)];
      if (item.kind === "question") {
        document.getElementById("question").value = item.label;
        saveDraftInputs();
        ask();
      } else {
        document.getElementById("sql").value = item.label;
        saveDraftInputs();
        run();
      }
    });
  });
}

function setExportTip(text) {
  document.getElementById("exportTip").textContent = text;
}
function csvCell(value) {
  const text = value == null ? "" : String(value);
  if (/[",\r\n]/.test(text)) return '"' + text.replaceAll('"', '""') + '"';
  return text;
}
function buildCsv(columns, rows) {
  const lines = [columns.map(csvCell).join(",")];
  for (const row of rows) lines.push(row.map(csvCell).join(","));
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
function exportCsv() {
  const rows = currentRows.length ? sortedRows() : [];
  if (!rows.length) {
    const box = document.getElementById("result");
    if (box.classList.contains("blocked")) setExportTip(box.dataset.failure && box.dataset.failure !== "blocked" ? "查询没有成功，没有可导出的结果" : "查询被拦住，没有可导出的结果");
    else if (currentRows.length) setExportTip("筛选后没有可导出的行");
    else setExportTip("没有可导出的结果");
    return;
  }
  const csv = buildCsv(currentColumns, rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  link.href = url;
  link.download = "查询结果_" + now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + "_" + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds()) + ".csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setExportTip("已导出 " + rows.length + " 条");
}
document.getElementById("exportBtn").addEventListener("click", exportCsv);

document.getElementById("filterInput").addEventListener("input", (event) => {
  filterText = event.target.value;
  currentPage = 1;
  if (currentRows.length) renderTable();
});

function copyFallback(text) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.left = "-9999px";
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch (err) { ok = false; }
  area.remove();
  return ok;
}
async function copySql() {
  const tip = document.getElementById("copyTip");
  const text = document.getElementById("shown").textContent.trim();
  if (!text || text === "还没有执行" || text === "正在生成 SQL...") {
    tip.textContent = "还没有可复制的 SQL";
    return;
  }
  let ok = false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch (err) { ok = false; }
  if (!ok) ok = copyFallback(text);
  tip.textContent = ok ? "已复制" : "复制失败，请手动选中 SQL 复制";
}
document.getElementById("copyBtn").addEventListener("click", copySql);

function renderPager(total) {
  const pager = document.getElementById("pager");
  if (!currentRows.length) {
    pager.hidden = true;
    return;
  }
  pager.hidden = false;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = total ? (currentPage - 1) * pageSize + 1 : 0;
  const to = Math.min(currentPage * pageSize, total);
  document.getElementById("pageRange").textContent = total ? "显示第 " + from + "–" + to + " 条" : "显示 0 条";
  document.getElementById("pageInfo").textContent = "第 " + currentPage + " 页 / 共 " + totalPages + " 页";
  document.getElementById("prevBtn").disabled = currentPage <= 1;
  document.getElementById("nextBtn").disabled = currentPage >= totalPages;
}
document.getElementById("prevBtn").addEventListener("click", () => {
  if (currentPage > 1) { currentPage -= 1; renderTable(); }
});
document.getElementById("nextBtn").addEventListener("click", () => {
  currentPage += 1;
  renderTable();
});
document.getElementById("pageSize").addEventListener("change", (event) => {
  pageSize = Number(event.target.value) || 10;
  try { localStorage.setItem(PAGE_SIZE_KEY, String(pageSize)); } catch (err) { /* 存储不可用时只在本次打开期间生效 */ }
  currentPage = 1;
  if (currentRows.length) renderTable();
});

function isNumericColumn(rows, index) {
  let seen = false;
  for (const row of rows) {
    const value = row[index];
    if (value == null || value === "") continue;
    if (!isNumber(value)) return false;
    seen = true;
  }
  return seen;
}
function isTextColumn(rows, index) {
  return rows.some((row) => row[index] != null && row[index] !== "" && !isNumber(row[index]));
}
function renderChart(rows) {
  const chart = document.getElementById("chart");
  chart.hidden = true;
  chart.innerHTML = "";
  document.getElementById("chartToggleLine").hidden = true;
  if (!rows.length || !currentColumns.length) return;
  let labelIndex = -1;
  let valueIndex = -1;
  for (let i = 0; i < currentColumns.length; i++) {
    if (labelIndex < 0 && isTextColumn(rows, i)) labelIndex = i;
  }
  const ageIndex = currentColumns.findIndex((c) => String(c).toLowerCase() === "age");
  if (ageIndex >= 0 && ageIndex !== labelIndex && isNumericColumn(rows, ageIndex)) valueIndex = ageIndex;
  if (valueIndex < 0) {
    for (let i = 0; i < currentColumns.length; i++) {
      if (i !== labelIndex && String(currentColumns[i]).toLowerCase() !== "id" && isNumericColumn(rows, i)) { valueIndex = i; break; }
    }
  }
  if (valueIndex < 0) {
    for (let i = 0; i < currentColumns.length; i++) {
      if (i !== labelIndex && isNumericColumn(rows, i)) { valueIndex = i; break; }
    }
  }
  if (labelIndex < 0 || valueIndex < 0) return;
  const values = rows.map((row) => (isNumber(row[valueIndex]) ? Number(row[valueIndex]) : 0));
  const max = Math.max(...values.map((v) => Math.abs(v)), 0);
  let html = '<h3 class="chart-title">柱状图：' + escapeHtml(currentColumns[valueIndex]) + '（按 ' + escapeHtml(currentColumns[labelIndex]) + '）<span class="count"> 共 ' + rows.length + ' 条</span></h3>';
  html += '<div class="chart-bars">';
  rows.forEach((row, i) => {
    const label = row[labelIndex] == null ? "" : row[labelIndex];
    const value = row[valueIndex];
    const width = max > 0 ? Math.abs(values[i]) / max * 100 : 0;
    html += '<div class="chart-row" data-label="' + escapeHtml(label) + '" data-value="' + escapeHtml(value == null ? "" : value) + '">' +
      '<span class="chart-label" title="' + escapeHtml(label) + '">' + escapeHtml(label) + '</span>' +
      '<span class="chart-track"><span class="chart-bar' + (values[i] < 0 ? ' negative' : '') + '" style="width:' + width.toFixed(2) + '%"></span></span>' +
      '<span class="chart-value">' + escapeHtml(value == null ? "" : value) + '</span></div>';
  });
  html += "</div>";
  chart.innerHTML = html;
  chart.hidden = chartCollapsed;
  const toggleLine = document.getElementById("chartToggleLine");
  toggleLine.hidden = false;
  document.getElementById("chartToggle").textContent = chartCollapsed ? "显示柱状图" : "隐藏柱状图";
}

document.getElementById("chartToggle").addEventListener("click", () => {
  chartCollapsed = !chartCollapsed;
  const chart = document.getElementById("chart");
  chart.hidden = chartCollapsed;
  document.getElementById("chartToggle").textContent = chartCollapsed ? "显示柱状图" : "隐藏柱状图";
});

document.getElementById("clearHistoryBtn").addEventListener("click", () => {
  historyList.length = 0;
  saveHistory();
  renderHistory();
});
renderHistory();

document.querySelectorAll(".example-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (document.getElementById("runBtn").disabled) return;
    document.getElementById("sql").value = btn.dataset.sql;
    saveDraftInputs();
    run();
  });
});

async function checkHealth() {
  const badge = document.getElementById("healthBadge");
  let ok = false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch("/health", { cache: "no-store", signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      ok = data && data.status === "ok";
    }
  } catch (err) {
    ok = false;
  }
  badge.textContent = ok ? "服务正常" : "服务不可用";
  badge.className = "health-badge " + (ok ? "ok" : "down");
}
checkHealth();

document.getElementById("healthRecheckBtn").addEventListener("click", async () => {
  const btn = document.getElementById("healthRecheckBtn");
  const badge = document.getElementById("healthBadge");
  if (btn.disabled) return;
  btn.disabled = true;
  badge.textContent = "正在检查服务...";
  badge.className = "health-badge checking";
  await checkHealth();
  btn.disabled = false;
});
setInterval(() => {
  if (!document.hidden) checkHealth();
}, 30000);

const DRAFT_KEY = "askDataDraftInputs";
const DRAFT_MAX = 5000;
function saveDraftInputs() {
  try {
    const question = document.getElementById("question").value.slice(0, DRAFT_MAX);
    const sql = document.getElementById("sql").value.slice(0, DRAFT_MAX);
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ question: question, sql: sql }));
  } catch (err) {
    // 存储不可用时不保存
  }
}
function restoreDraftInputs() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    if (typeof parsed.question === "string") document.getElementById("question").value = parsed.question.slice(0, DRAFT_MAX);
    if (typeof parsed.sql === "string") document.getElementById("sql").value = parsed.sql.slice(0, DRAFT_MAX);
  } catch (err) {
    // 读取失败时保留默认文字
  }
}
restoreDraftInputs();
["question", "sql"].forEach((id) => {
  document.getElementById(id).addEventListener("input", saveDraftInputs);
});
window.addEventListener("pagehide", saveDraftInputs);

const DEFAULT_QUESTION = "查询所有用户的姓名和年龄";
const DEFAULT_SQL = "SELECT id, name, age, dept_id FROM user";
document.getElementById("resetInputsBtn").addEventListener("click", () => {
  document.getElementById("question").value = DEFAULT_QUESTION;
  document.getElementById("sql").value = DEFAULT_SQL;
  saveDraftInputs();
});

document.getElementById("filterInput").addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.isComposing) return;
  const input = event.target;
  if (!input.value && !filterText) return;
  event.preventDefault();
  input.value = "";
  filterText = "";
  currentPage = 1;
  if (currentRows.length) renderTable();
});

document.getElementById("retryBtn").addEventListener("click", async () => {
  if (!lastFailedRequest || document.getElementById("askBtn").disabled) return;
  const again = lastFailedRequest;
  setRetryVisible(false);
  if (again.kind === "question") {
    document.getElementById("shown").textContent = "正在生成 SQL...";
    document.getElementById("result").className = "empty";
    document.getElementById("result").textContent = "";
    setCount("");
  }
  setElapsed("");
  setBusy(true, again.kind === "question" ? "正在生成 SQL 并查询..." : "正在查询...");
  await request(again.url, again.fallbackSql, again.label, again.kind);
});

document.getElementById("pageSize").value = String(pageSize);
