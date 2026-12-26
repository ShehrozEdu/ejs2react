const router = require("express").Router();
const store = require("../lib/store");

router.get("/workload", (req, res) => {
  const rows = store.users.map((u) => {
    const open = store.tasks.filter((x) => x.assigneeId === u.id && x.status !== "done");
    return { user: u, open, hours: open.reduce((sum, x) => sum + (x.estimate || 0), 0) };
  });
  res.render("reports/workload", { title: "Workload", rows });
});
router.get("/budget", (req, res) => {
  res.render("reports/budget", { title: "Budget", projects: store.projects });
});
router.get("/timesheet", (req, res) => {
  const groups = store.projects.map((p) => ({ project: p, tasks: store.withPeople(store.tasksOf(p.id)) })).filter((g) => g.tasks.length);
  res.render("reports/timesheet", { title: "Timesheet", groups });
});
router.get("/workload.csv", (req, res) => {
  res.type("text/csv").send("name,open\n" + store.users.map((u) => u.name + "," + store.tasks.filter((x) => x.assigneeId === u.id).length).join("\n"));
});
module.exports = router;
