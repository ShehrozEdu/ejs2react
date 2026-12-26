// Template helpers, all put on app.locals.
const NOW = new Date("2026-06-15T09:00:00Z"); // fixed, so pages are repeatable
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const TEXT = {
  "tasks.count": "{n} open of {total}",
  "empty.tasks": "No tasks here. Enjoy the quiet!",
  "empty.projects": "No projects match these filters.",
  "greeting": "Good morning, {name}",
};

const escape = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function t(key, vars = {}) {
  return (TEXT[key] || key).replace(/\{(\w+)\}/g, (m, name) => (name in vars ? vars[name] : m));
}
function fmtDate(value, style) {
  if (!value) return "—";
  const d = new Date(value);
  const day = d.getUTCDate() + " " + MONTHS[d.getUTCMonth()];
  return style === "short" ? day : day + " " + d.getUTCFullYear();
}
function timeAgo(value) {
  const hours = Math.round((NOW - new Date(value)) / 3600000);
  if (hours < 1) return "just now";
  if (hours < 24) return hours + "h ago";
  return Math.round(hours / 24) + "d ago";
}
const isOverdue = (task) => Boolean(task.due) && task.status !== "done" && new Date(task.due) < NOW;
const initials = (name) => name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const plural = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");
const percent = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);
const badge = (status) => '<span class="badge badge-' + escape(status) + '">' + escape(status.replace("-", " ")) + "</span>";
const nl2br = (text) => escape(text).replace(/\r?\n/g, "<br>");
function highlight(text, query) {
  const safe = escape(text);
  if (!query) return safe;
  const q = escape(query).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return safe.replace(new RegExp(q, "gi"), (m) => "<mark>" + m + "</mark>");
}

module.exports = { t, fmtDate, timeAgo, isOverdue, initials, plural, percent, badge, nl2br, highlight };
