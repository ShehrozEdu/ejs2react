// In-memory data. Dates are real Date objects, like an ORM returns.
const d = (s) => new Date(s + "Z");

const users = [
  { id: 1, name: "Ada Lovelace", email: "ada@example.com", password: "secret", role: "admin", title: "Head of Engineering", managerId: null, color: "#6366f1", capacity: 5, passwordHash: "never-send-me" },
  { id: 2, name: "Grace Hopper", email: "grace@example.com", password: "secret", role: "member", title: "Backend Lead", managerId: 1, color: "#10b981", capacity: 4 },
  { id: 3, name: "Alan Turing", email: "alan@example.com", password: "secret", role: "member", title: "Researcher", managerId: 2, color: "#f59e0b", capacity: 3 },
  { id: 4, name: "Katherine O'Neil", email: "kate@example.com", password: "secret", role: "member", title: "Designer", managerId: 1, color: "#ef4444", capacity: 4 },
];

const columns = [
  { key: "todo", name: "To do", limit: null },
  { key: "in-progress", name: "In progress", limit: 2 },
  { key: "review", name: "Review", limit: 2 },
  { key: "done", name: "Done", limit: null },
];

const projects = [
  { id: 1, slug: "apollo", name: "Apollo Website", color: "#6366f1", ownerId: 1, memberIds: [1, 2, 4], archived: false, start: d("2026-05-01T00:00:00"), end: d("2026-07-31T00:00:00"), summary: "Redesign <the> public site & docs.", budget: { spent: 42000, total: 60000 } },
  { id: 2, slug: "enigma", name: "Enigma \"Next\"", color: "#10b981", ownerId: 2, memberIds: [2, 3], archived: false, start: d("2026-04-10T00:00:00"), end: null, summary: "", budget: null },
  { id: 3, slug: "babbage", name: "Babbage Archive", color: "#6b7280", ownerId: 3, memberIds: [3], archived: true, start: d("2025-10-01T00:00:00"), end: d("2026-02-01T00:00:00"), summary: "Old records, digitised.", budget: { spent: 9000, total: 8000 } },
];

const tasks = [
  { id: 1, projectId: 1, title: "Design the landing page", status: "in-progress", priority: 3, assigneeId: 4, due: d("2026-06-12T00:00:00"), estimate: 8, labels: ["design", "ui"], html: "<p>Use the <strong>new</strong> brand kit.</p><ul><li>Hero</li><li>Pricing</li></ul>", subtasks: [{ text: "Moodboard", done: true }, { text: "Wireframe", done: true }, { text: "Final mock", done: false }] },
  { id: 2, projectId: 1, title: "Fix <script> escaping in search", status: "review", priority: 5, assigneeId: 2, due: d("2026-06-16T00:00:00"), estimate: 3, labels: ["bug", "security"], html: "<p>Search prints raw HTML. See <code>search.js</code>.</p>", subtasks: [] },
  { id: 3, projectId: 1, title: "Write the API guide", status: "todo", priority: 2, assigneeId: null, due: null, estimate: null, labels: [], html: "", subtasks: [] },
  { id: 4, projectId: 1, title: "Set up CI", status: "done", priority: 1, assigneeId: 2, due: d("2026-05-20T00:00:00"), estimate: 5, labels: ["infra"], html: "<p>Done.</p>", subtasks: [{ text: "Lint", done: true }] },
  { id: 5, projectId: 2, title: "Benchmark the solver", status: "in-progress", priority: 4, assigneeId: 3, due: d("2026-06-25T00:00:00"), estimate: 13, labels: ["research"], html: "<p>Compare v1 &amp; v2.</p>", subtasks: [{ text: "Baseline", done: false }] },
  { id: 6, projectId: 2, title: "Clean up old rotors", status: "todo", priority: 1, assigneeId: 3, due: d("2026-06-01T00:00:00"), estimate: 2, labels: ["chore"], html: "", subtasks: [] },
];

const comments = [
  { id: 1, taskId: 2, parentId: null, userId: 1, text: "Reproduced with \"<b>hi</b>\".", at: d("2026-06-14T10:00:00") },
  { id: 2, taskId: 2, parentId: 1, userId: 2, text: "Fix is up.\nPlease review.", at: d("2026-06-14T18:00:00") },
  { id: 3, taskId: 2, parentId: 2, userId: 1, text: "Looks good & merged.", at: d("2026-06-15T08:40:00") },
  { id: 4, taskId: 2, parentId: null, userId: 4, text: "Same bug on the docs page?", at: d("2026-06-15T07:00:00") },
];

const activity = [
  { id: 1, type: "comment", userId: 1, taskId: 2, at: d("2026-06-15T08:40:00") },
  { id: 2, type: "moved", userId: 2, taskId: 2, from: "in-progress", to: "review", at: d("2026-06-14T17:30:00") },
  { id: 3, type: "assigned", userId: 1, taskId: 1, to: "Katherine O'Neil", at: d("2026-06-13T09:00:00") },
  { id: 4, type: "completed", userId: 2, taskId: 4, at: d("2026-05-20T15:00:00") },
];

const user = (id) => users.find((u) => u.id === id) || null;
const project = (slug) => projects.find((p) => p.slug === slug);
const tasksOf = (projectId) => tasks.filter((x) => x.projectId === projectId);

/** Tasks with their assignee, like a JOIN. */
const withPeople = (list) => list.map((x) => ({ ...x, assignee: user(x.assigneeId), project: projects.find((p) => p.id === x.projectId) }));
const activityFeed = () => activity.map((a) => ({ ...a, user: user(a.userId), task: tasks.find((x) => x.id === a.taskId) }));

function commentTree(taskId, parentId = null) {
  return comments
    .filter((c) => c.taskId === taskId && c.parentId === parentId)
    .map((c) => ({ ...c, author: user(c.userId), replies: commentTree(taskId, c.id) }));
}
function orgTree(managerId = null) {
  return users.filter((u) => u.managerId === managerId).map((u) => ({ id: u.id, name: u.name, title: u.title, color: u.color, reports: orgTree(u.id) }));
}

module.exports = { users, columns, projects, tasks, comments, activity, user, project, tasksOf, withPeople, activityFeed, commentTree, orgTree };
