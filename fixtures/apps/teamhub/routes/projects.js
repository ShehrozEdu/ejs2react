const router = require("express").Router();
const store = require("../lib/store");

const SORTS = { name: (a, b) => a.name.localeCompare(b.name), start: (a, b) => a.start - b.start, tasks: (a, b) => b.tasks.length - a.tasks.length };

router.param("slug", (req, res, next, slug) => {
  req.project = store.project(slug);
  if (!req.project) return next("route");
  next();
});
const view = (p) => ({ ...p, owner: store.user(p.ownerId), members: p.memberIds.map(store.user), tasks: store.withPeople(store.tasksOf(p.id)) });

router.get("/", (req, res) => {
  const { show = "active", sort = "name", view: layout = "grid" } = req.query;
  const projects = store.projects.filter((p) => show === "all" || p.archived === (show === "archived")).map(view).sort(SORTS[sort] || SORTS.name);
  res.render("projects/index", { title: "Projects", projects, show, sort, layout, sorts: Object.keys(SORTS) });
});

const blank = { name: "", summary: "", color: "#6366f1", memberIds: [], start: null };
router.get("/new", (req, res) => res.render("projects/form", { title: "New project", project: blank, users: store.users, errors: [], colors: ["#6366f1", "#10b981", "#ef4444"] }));
router.post("/", (req, res) => {
  const errors = [];
  const project = { ...blank, ...req.body, memberIds: [].concat(req.body.memberIds || []).map(Number) };
  if (!req.body.name.trim()) errors.push({ field: "name", message: "A project needs a name." });
  if (!project.memberIds.length) errors.push({ field: "memberIds", message: "Pick at least one member." });
  if (errors.length) return res.status(422).render("projects/form", { title: "New project", project, users: store.users, errors, colors: ["#6366f1", "#10b981", "#ef4444"] });
  const slug = req.body.name.toLowerCase().replace(/\W+/g, "-");
  store.projects.push({ id: store.projects.length + 1, slug, ownerId: req.user.id, archived: false, end: null, budget: null, ...project, start: project.start ? new Date(project.start) : new Date("2026-06-15T00:00:00Z") });
  req.session.messages = [{ kind: "success", text: "Project created." }];
  res.redirect("/projects/" + slug);
});

router.get("/:slug", (req, res) => {
  res.render("projects/show", { title: req.project.name, project: view(req.project), columns: store.columns });
});
router.get("/:slug/edit", (req, res) => {
  res.render("projects/form", { title: "Edit " + req.project.name, project: req.project, users: store.users, errors: [], colors: ["#6366f1", "#10b981", "#ef4444"] });
});
router.put("/:slug", (req, res) => {
  Object.assign(req.project, { name: req.body.name, summary: req.body.summary, color: req.body.color, memberIds: [].concat(req.body.memberIds || []).map(Number) });
  req.session.messages = [{ kind: "success", text: "Saved." }, { kind: "info", text: "Members were notified." }];
  res.redirect("/projects/" + req.project.slug);
});
router.get("/:slug/calendar", (req, res) => {
  const first = new Date("2026-06-01T00:00:00Z").getUTCDay();
  const tasks = store.tasksOf(req.project.id);
  const days = Array.from({ length: 30 }, (_, i) => ({ n: i + 1, tasks: tasks.filter((x) => x.due && x.due.getUTCMonth() === 5 && x.due.getUTCDate() === i + 1) }));
  res.render("projects/calendar", { title: "Calendar", project: req.project, first, days });
});
router.get("/:slug/print", (req, res) => res.render("projects/print", { project: view(req.project) }));
module.exports = router;
