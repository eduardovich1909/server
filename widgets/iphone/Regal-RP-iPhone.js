// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: red; icon-glyph: code;

const REGAL_REPO = "eduardovich1909/server";
const REGAL_GITHUB = "https://github.com/" + REGAL_REPO;
const REGAL_API = "https://api.github.com/repos/" + REGAL_REPO;
const REGAL_PROGRESS = "https://raw.githubusercontent.com/eduardovich1909/server/refs/heads/status/regal-public/widgets/progress.json";
const REGAL_PHASE = { planning: "Подготовка", coding: "Разработка", testing: "Проверка", reviewing: "Ревью", waiting: "На паузе", done: "Готово" };
const REGAL_SHA = /^[a-f0-9]{40}$/i;
const REGAL_STATES = ["success", "failed", "pending", "missing", "unknown"];
function openCount(result) {
  if (!Array.isArray(result.data) || result.data.length > 1) return null;
  if (!result.link) return result.data.length;
  const last = String(result.link).split(",").find(part => /;\s*rel="last"\s*$/.test(part));
  const digits = last && last.match(/[?&]page=(\d+)(?:&|>)/);
  if (!digits) return null;
  const count = Number(digits[1]);
  return Number.isSafeInteger(count) && count > 0 ? count : null;
}
function ciState(result, sha) {
  if (!result || !Array.isArray(result.workflow_runs) || !Number.isInteger(result.total_count) ||
      result.total_count !== result.workflow_runs.length || result.total_count > 100) return "unknown";
  const byWorkflow = new Map();
  for (const run of result.workflow_runs) {
    if (!run || run.head_sha !== sha || run.head_branch !== "main" || run.event !== "push") continue;
    if (!Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.workflow_id)) return "unknown";
    const existing = byWorkflow.get(run.workflow_id);
    if (!existing || run.id > existing.id) byWorkflow.set(run.workflow_id, run);
  }
  const exact = [...byWorkflow.values()];
  if (!exact.length) return "missing";
  if (exact.some(run => run.status === "completed" &&
      ["failure", "timed_out", "action_required"].includes(run.conclusion))) return "failed";
  if (exact.some(run => ["queued", "in_progress", "requested", "waiting", "pending"].includes(run.status))) return "pending";
  return exact.every(run => run.status === "completed" && run.conclusion === "success") ? "success" : "unknown";
}
function validCache(row) {
  return row && REGAL_SHA.test(String(row.sha)) && typeof row.title === "string" && row.title.length <= 180 &&
    Number.isFinite(row.fetchedAt) && row.fetchedAt > 0 && REGAL_STATES.includes(row.ci) &&
    (row.prCount === null || (Number.isSafeInteger(row.prCount) && row.prCount >= 0));
}
function titleFrom(message) {
  const title = message.split(/\r?\n/, 1)[0].replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ").trim();
  return [...title].slice(0, 90).join("") || "Без заголовка";
}
function localizedTitle(title) {
  if (!title) return "Нет данных GitHub";
  if (/[А-Яа-яЁё]/.test(title)) return title;
  const known = {
    "1": "Запуск сервера и создание персонажей",
    "2": "Вход, ателье, выбор спавна и инвентарь",
    "3": "Здоровье и броня в HUD",
    "4": "Каталог и выдача предметов",
    "5": "Исправление запуска клиента GTA",
    "6": "Новое ателье и игровой HUD",
    "7": "Виджеты разработки для iPhone и Windows"
  };
  const pr = title.match(/^(?:Merge PR|Merge pull request) #(\d+)/i);
  if (pr) return known[pr[1]] || "Обновление №" + pr[1];
  if (/^fix(?:\W|$)/i.test(title)) return "Исправление проекта";
  if (/^docs(?:\W|$)/i.test(title)) return "Обновление документации";
  if (/^feat(?:\W|$)/i.test(title)) return "Новая функция проекта";
  return "Последнее обновление проекта";
}
async function refresh(request, cached, now = Date.now) {
  const safe = path => Promise.resolve().then(() => request(path)).catch(() => null);
  const [ref, pulls] = await Promise.all([safe("/commits/main"), safe("/pulls?state=open&per_page=1")]);
  const data = ref && ref.data;
  if (!data || !REGAL_SHA.test(String(data.sha)) || typeof data.commit?.message !== "string") {
    if (validCache(cached)) return { ...cached, cached: true };
    return { sha: null, title: null, ci: "unknown", prCount: null, fetchedAt: null, cached: false };
  }
  const sha = data.sha;
  const checks = await safe("/actions/runs?branch=main&event=push&head_sha=" + sha + "&per_page=100");
  return { sha, title: titleFrom(data.commit.message), ci: checks ? ciState(checks.data, sha) : "unknown",
    prCount: pulls ? openCount(pulls) : null, fetchedAt: now(), cached: false };
}

async function fromGitHub(path) {
  const request = new Request(REGAL_API + path);
  request.method = "GET";
  request.timeoutInterval = 5;
  request.headers = { Accept: "application/vnd.github+json", "User-Agent": "Regal-RP-Scriptable-Widget" };
  const data = await request.loadJSON();
  const response = request.response;
  if (!response || response.statusCode !== 200) throw new Error("GitHub unavailable");
  const headers = response.headers || {};
  const name = Object.keys(headers).find(k => k.toLowerCase() === "link");
  return { data, link: name ? headers[name] : null };
}
function liveStatus(raw, now = Date.now()) {
  if (!raw || raw.schema !== 1 || raw.project !== "Regal RP" || !Object.prototype.hasOwnProperty.call(REGAL_PHASE, raw.phase) || typeof raw.task !== "string" || !raw.task.trim()) return null;
  const at = Date.parse(raw.updatedAt);
  if (!Number.isFinite(at) || at > now + 5 * 60000 || now - at > 48 * 3600000) return null;
  const old = now - at > 45 * 60000 && raw.phase !== "done";
  return { task: [...raw.task.trim()].slice(0, 76).join(""), phase: old ? "Последняя отметка" : REGAL_PHASE[raw.phase], at };
}
async function fromProgress() {
  try {
    const request = new Request(REGAL_PROGRESS + "?v=" + Math.floor(Date.now() / 15000));
    request.method = "GET";
    request.timeoutInterval = 5;
    const result = await request.loadJSON();
    return request.response && request.response.statusCode === 200 ? liveStatus(result) : null;
  } catch (_) { return null; }
}
function createWidget(stats, family, live = null) {
  const widget = new ListWidget();
  widget.url = REGAL_GITHUB;
  widget.setPadding(12, 12, 12, 12);
  const background = new LinearGradient();
  background.colors = [new Color("#0c0d10"), new Color("#16171e")];
  background.locations = [0, 1];
  widget.backgroundGradient = background;
  const compact = family !== "medium";
  const red = "#ff304f";
  const gray = "#aeb3be";
  function label(parent, title, size, tint, weight, lines = 1) {
    const node = parent.addText(title);
    node.font = weight === "heavy" ? Font.heavySystemFont(size) :
      weight === "bold" ? Font.semiboldSystemFont(size) : Font.systemFont(size);
    node.textColor = new Color(tint);
    node.lineLimit = lines;
    node.minimumScaleFactor = 0.8;
    return node;
  }
  const header = widget.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();
  label(header, "REGAL", 16, "#ffffff", "heavy");
  header.addSpacer(4);
  label(header, "RP", 12, red, "heavy");
  if (!compact) {
    header.addSpacer();
    label(header, "ХОД РАЗРАБОТКИ", 9, gray, "bold");
  }
  widget.addSpacer(7);
  const rule = widget.addStack();
  rule.backgroundColor = new Color(red);
  rule.size = new Size(25, 2);
  widget.addSpacer(8);
  const ref = stats.sha ? "Основная  ·  " + stats.sha.slice(0, 7) : "Основная  ·  —";
  label(widget, ref, 11, gray, "bold");
  widget.addSpacer(3);
  if (live) {
    label(widget, live.phase.toUpperCase(), 9, red, "bold");
    widget.addSpacer(2);
    label(widget, live.task, compact ? 11 : 13, "#ffffff", "bold", 2);
    if (!compact && stats.title) label(widget, localizedTitle(stats.title), 9, gray, "bold");
  } else label(widget, localizedTitle(stats.title), compact ? 11 : 13, "#ffffff", "bold", 2);
  widget.addSpacer(7);
  const ci = {
    success: ["прошли", "#86e1ae"],
    failed: ["ошибка", red],
    pending: ["в процессе", "#f0c75e"],
    missing: ["нет запуска", gray],
    unknown: ["неизвестно", gray]
  }[stats.ci];
  const metrics = widget.addStack();
  metrics.layoutHorizontally();
  metrics.centerAlignContent();
  label(metrics, "На слияние: " + (stats.prCount ?? "—"), compact ? 10 : 12, "#ffffff", "bold");
  metrics.addSpacer(compact ? 6 : 14);
  label(metrics, "Тесты: " + ci[0], compact ? 10 : 12, ci[1], "bold");
  widget.addSpacer();
  let stamp = "Без связи с GitHub";
  if (stats.fetchedAt || live) {
    const format = new DateFormatter();
    format.dateFormat = "dd.MM HH:mm";
    stamp = (live ? "Отметка · " : stats.cached ? "Кэш · " : "Проверено · ") + format.string(new Date(live ? live.at : stats.fetchedAt));
  }
  label(widget, stamp, 9, gray, "bold");
  widget.refreshAfterDate = new Date(Date.now() + (live ? 5 : 15) * 60000);
  return widget;
}
async function runWidget() {
  let fm, cacheFile, cached;
  try {
    fm = FileManager.local();
    cacheFile = fm.joinPath(fm.documentsDirectory(), "regal-rp-widget-public-cache-v1.json");
    if (fm.fileExists(cacheFile)) cached = JSON.parse(fm.readString(cacheFile));
  } catch (_) { cached = null; }
  const [stats, live] = await Promise.all([refresh(fromGitHub, cached), fromProgress()]);
  if (!stats.cached && stats.sha && cacheFile) {
    try { fm.writeString(cacheFile, JSON.stringify(stats)); } catch (_) { /* cache is optional */ }
  }
  const family = config.runsInWidget ? config.widgetFamily : "medium";
  const widget = createWidget(stats, family, live);
  if (config.runsInWidget) Script.setWidget(widget);
  else await widget.presentMedium();
  Script.complete();
}

await runWidget();
