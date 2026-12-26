const router = require("express").Router();
const store = require("../lib/store");

router.get("/", (req, res) => {
  const mine = store.withPeople(store.tasks.filter((x) => x.assigneeId === req.user.id || req.user.role === "admin"));
  const perWeek = [3, 5, 2, 8, 6, 9];
  const widgets = [
    { type: "stats", title: "This week", stats: { Open: mine.filter((x) => x.status !== "done").length, Done: mine.filter((x) => x.status === "done").length, Projects: store.projects.filter((p) => !p.archived).length } },
    { type: "chart", title: "Completed per week", points: perWeek },
    { type: "tasks", title: "Up next", tasks: mine.filter((x) => x.status !== "done").sort((a, b) => b.priority - a.priority).slice(0, 4) },
    { type: "activity", title: "Activity", items: store.activityFeed() },
  ];
  res.render("dashboard", { title: "Dashboard", widgets });
});

router.get("/search", (req, res) => {
  const q = (req.query.q || "").trim();
  const status = [].concat(req.query.status || []);
  const results = q || status.length
    ? store.withPeople(store.tasks).filter((x) => x.title.toLowerCase().includes(q.toLowerCase()) && (!status.length || status.includes(x.status)))
    : null;
  res.render("search", { title: "Search", q, status, results, columns: store.columns });
});
module.exports = router;
