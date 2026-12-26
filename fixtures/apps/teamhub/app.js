// TeamHub: projects, a kanban board, tasks with comment threads, reports.
const path = require("path");
const express = require("express");
const session = require("express-session");
const methodOverride = require("method-override");
const helpers = require("./lib/helpers");
const store = require("./lib/store");
const { loadUser, requireLogin, requireAdmin } = require("./middleware/auth");
const csrf = require("./middleware/csrf");

const app = express();
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

app.use(express.static(path.join(__dirname, "public")));
app.use(express.urlencoded({ extended: true }));
app.use(methodOverride("_method"));
app.use(session({ secret: "test-only", resave: false, saveUninitialized: false }));

Object.assign(app.locals, helpers);
app.locals.appName = "TeamHub";
app.locals.year = 2026;

app.use(loadUser);
app.use(csrf);
app.use((req, res, next) => {
  res.locals.path = req.path;
  res.locals.messages = req.session.messages || [];
  req.session.messages = [];
  res.locals.nav = [
    { href: "/", label: "Dashboard", icon: "home" },
    { href: "/projects", label: "Projects", icon: "folder", count: store.projects.length },
    { href: "/search", label: "Search", icon: "search" },
    { href: "/team", label: "Team", icon: "people" },
    { href: "/reports/workload", label: "Reports", icon: "chart", adminOnly: true },
  ];
  next();
});

app.use("/auth", require("./routes/auth"));
app.get("/feed.xml", (req, res) => {
  res.type("application/rss+xml").render("feed", { items: store.activity });
});
app.use(requireLogin);
app.use("/", require("./routes/dashboard"));
app.use("/projects", require("./routes/projects"));
app.use("/projects/:projectId/tasks", require("./routes/tasks"));
app.use("/team", require("./routes/team"));
app.use("/reports", requireAdmin, require("./routes/reports"));

app.use((req, res) => res.status(404).render("errors/404", { title: "Not found" }));
app.use((err, req, res, next) => {
  const status = err.status || 500;
  res.status(status).render("errors/error", { title: "Error " + status, status, err });
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log("TeamHub on http://localhost:" + port));
}
module.exports = app;
