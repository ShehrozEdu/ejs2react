const router = require("express").Router();
const store = require("../lib/store");

router.get("/", (req, res) => {
  const byRole = {};
  for (const u of store.users) (byRole[u.role] = byRole[u.role] || []).push(u);
  res.render("team/index", { title: "Team", tree: store.orgTree(), byRole });
});
router.get("/:id(\\d+)", (req, res, next) => {
  const person = store.user(Number(req.params.id));
  if (!person) return next();
  const fields = [
    { name: "name", label: "Name", type: "text", value: person.name },
    { name: "title", label: "Job title", type: "text", value: person.title, hint: "Shown on your card" },
    { name: "role", label: "Role", type: "select", value: person.role, options: ["admin", "member", "guest"] },
    { name: "bio", label: "Bio", type: "textarea", value: "Likes <engines>\nand tea." },
    { name: "digest", label: "Weekly digest", type: "checkbox", value: person.id % 2 === 1 },
  ];
  res.render("team/profile", { title: person.name, person, fields });
});
module.exports = router;
