const { users } = require("../lib/store");

// DEMO_USER=ada@example.com signs everyone in (so tools that can't log in see every page)
function loadUser(req, res, next) {
  const email = req.session.email || process.env.DEMO_USER;
  req.user = users.find((u) => u.email === email);
  res.locals.user = req.user;
  res.locals.isAdmin = Boolean(req.user && req.user.role === "admin");
  next();
}
function requireLogin(req, res, next) {
  if (req.user) return next();
  req.session.messages = [{ kind: "warning", text: "Please sign in first." }];
  res.redirect("/auth/login?next=" + encodeURIComponent(req.originalUrl));
}
function requireAdmin(req, res, next) {
  if (res.locals.isAdmin) return next();
  const err = new Error("Admins only.");
  err.status = 403;
  next(err);
}
module.exports = { loadUser, requireLogin, requireAdmin };
