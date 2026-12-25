// Marketplace: an Express + EJS shop for testing ejs2react.
const path = require("path");
const express = require("express");
const session = require("express-session");
const { categories } = require("./data");
const shopRoutes = require("./routes/shop");
const accountRoutes = require("./routes/account");

const app = express();
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

app.use(express.static(path.join(__dirname, "public")));
app.use(express.urlencoded({ extended: false }));
app.use(session({ secret: "test-only-secret", resave: false, saveUninitialized: false }));

// Helpers every template can call
app.locals.siteName = "Marketplace";
app.locals.formatPrice = (cents) => "$" + (cents / 100).toFixed(2);
app.locals.formatDate = (iso) => new Date(iso).toISOString().slice(0, 10);

// Per-request values for the layout: who is logged in, cart size, one-time message
app.use((req, res, next) => {
  const cart = req.session.cart || [];
  res.locals.currentUser = req.session.user || null;
  res.locals.cartCount = cart.reduce((n, line) => n + line.qty, 0);
  res.locals.flash = req.session.flash || null;
  res.locals.categories = categories;
  delete req.session.flash;
  next();
});

app.use("/", shopRoutes);
app.use("/account", accountRoutes);

app.get("/boom", () => {
  throw new Error("Something broke");
});

app.use((req, res) => {
  res.status(404).render("errors/404", { title: "Not found", path: req.path });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  res.status(500).render("errors/500", { title: "Server error", message: err.message });
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log("Marketplace on http://localhost:" + port));
}

module.exports = app;
