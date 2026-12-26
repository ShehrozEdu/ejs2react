const router = require("express").Router();
const { users } = require("../lib/store");

router
  .route("/login")
  .get((req, res) => res.render("auth/login", { title: "Sign in", next: req.query.next || "/" }))
  .post((req, res) => {
    const found = users.find((u) => u.email === req.body.email && u.password === req.body.password);
    if (!found) {
      return res.status(401).render("auth/login", { title: "Sign in", next: req.body.next, email: req.body.email, error: "Wrong email or password." });
    }
    req.session.email = found.email;
    req.session.messages = [{ kind: "success", text: "Welcome back!" }];
    res.redirect(req.body.next || "/");
  });
router.post("/logout", (req, res) => req.session.destroy(() => res.redirect("/auth/login")));
module.exports = router;
