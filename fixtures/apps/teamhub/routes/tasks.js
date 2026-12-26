const router = require("express").Router({ mergeParams: true });
const store = require("../lib/store");

router.use((req, res, next) => {
  req.project = store.project(req.params.projectId);
  next(req.project ? undefined : "router");
});
router.get("/:id", (req, res, next) => {
  const [task] = store.withPeople(store.tasks.filter((x) => x.id === Number(req.params.id) && x.projectId === req.project.id));
  if (!task) return next();
  res.render("tasks/show", {
    title: task.title,
    project: req.project,
    task,
    comments: store.commentTree(task.id),
    history: store.activityFeed().filter((a) => a.taskId === task.id),
    columns: store.columns,
  });
});
router.patch("/:id", (req, res) => {
  const task = store.tasks.find((x) => x.id === Number(req.params.id));
  task.status = req.body.status;
  req.session.messages = [{ kind: "success", text: "Moved to " + req.body.status + "." }];
  res.redirect(req.baseUrl + "/" + task.id);
});
router.post("/:id/comments", (req, res) => {
  const id = Number(req.params.id);
  if (req.body.text.trim()) store.comments.push({ id: store.comments.length + 1, taskId: id, parentId: Number(req.body.parentId) || null, userId: req.user.id, text: req.body.text, at: new Date("2026-06-15T09:00:00Z") });
  res.redirect(req.baseUrl + "/" + id + "#comments");
});
router.delete("/:id", (req, res) => {
  store.tasks.splice(store.tasks.findIndex((x) => x.id === Number(req.params.id)), 1);
  req.session.messages = [{ kind: "info", text: "Task deleted." }];
  res.redirect("/projects/" + req.project.slug);
});
module.exports = router;
