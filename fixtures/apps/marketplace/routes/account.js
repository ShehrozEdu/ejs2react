// Login, logout and the account page (login required).
const express = require("express");
const { users, orders } = require("../data");

const router = express.Router();

function requireLogin(req, res, next) {
  if (req.session.user) return next();
  req.session.flash = { type: "warning", text: "Please log in first." };
  res.redirect("/account/login?next=" + encodeURIComponent(req.originalUrl));
}

router.get("/login", (req, res) => {
  res.render("account/login", { title: "Log in", error: null, email: "", next: req.query.next || "/account" });
});

router.post("/login", (req, res) => {
  const user = users.find((u) => u.email === req.body.email && u.password === req.body.password);
  if (!user) {
    return res.status(401).render("account/login", {
      title: "Log in",
      error: "Wrong email or password.",
      email: req.body.email || "",
      next: req.body.next || "/account",
    });
  }
  req.session.user = { id: user.id, name: user.name, role: user.role };
  res.redirect(req.body.next || "/account");
});

router.post("/logout", (req, res) => {
  req.session.destroy(() => res.redirect("/"));
});

router.get("/", requireLogin, (req, res) => {
  const mine = orders.filter((o) => o.userId === req.session.user.id);
  res.render("account/index", { title: "Your account", orders: mine });
});

// Admin view of the same orders: written with a switch statement (see the view)
router.get("/orders", requireLogin, (req, res) => {
  res.render("account/orders", { title: "Orders", orders });
});

module.exports = router;
