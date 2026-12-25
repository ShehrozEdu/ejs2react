// Shop pages: home, product list (filters, sort, pages), product detail, cart, contact.
const express = require("express");
const { categories, products } = require("../data");

const router = express.Router();
const PER_PAGE = 2;

router.get("/", (req, res) => {
  const featured = products.filter((p) => p.salePrice !== null);
  const counts = {};
  for (const p of products) counts[p.category] = (counts[p.category] || 0) + 1;
  res.render("index", { title: "Home", featured, counts, announcement: "Free shipping over $50 & more!" });
});

router.get("/products", (req, res) => {
  const category = typeof req.query.category === "string" ? req.query.category : "";
  const sort = req.query.sort === "price" ? "price" : "newest";
  const page = Math.max(1, Number(req.query.page) || 1);
  let list = category ? products.filter((p) => p.category === category) : products.slice();
  list.sort((a, b) => (sort === "price" ? a.price - b.price : b.created.localeCompare(a.created)));
  const totalPages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  const items = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  res.render("products/list", { title: "Products", items, category, sort, page, totalPages, total: list.length });
});

router.get("/products/:slug", (req, res, next) => {
  const product = products.find((p) => p.slug === req.params.slug);
  if (!product) return next();
  const related = products.filter((p) => p.category === product.category && p.id !== product.id);
  res.render("products/detail", { title: product.name, product, related });
});

router.post("/cart", (req, res) => {
  const id = Number(req.body.productId);
  const cart = req.session.cart || [];
  const line = cart.find((l) => l.productId === id);
  if (line) line.qty += 1;
  else cart.push({ productId: id, qty: 1 });
  req.session.cart = cart;
  req.session.flash = { type: "success", text: "Added to your cart." };
  res.redirect("/cart");
});

router.get("/cart", (req, res) => {
  const lines = (req.session.cart || []).map((l) => {
    const product = products.find((p) => p.id === l.productId);
    return { product, qty: l.qty, unit: product.salePrice ?? product.price };
  });
  res.render("cart", { title: "Your cart", lines });
});

router.get("/contact", (req, res) => {
  res.render("contact", { title: "Contact", errors: {}, values: { name: "", email: "", topic: "order", message: "", subscribe: false } });
});

router.post("/contact", (req, res) => {
  const values = {
    name: (req.body.name || "").trim(),
    email: (req.body.email || "").trim(),
    topic: req.body.topic || "order",
    message: (req.body.message || "").trim(),
    subscribe: req.body.subscribe === "on",
  };
  const errors = {};
  if (!values.name) errors.name = "Please tell us your name.";
  if (!/^[^@\s]+@[^@\s]+$/.test(values.email)) errors.email = "That email doesn't look right.";
  if (values.message.length < 10) errors.message = "A little more detail, please (10+ characters).";
  if (Object.keys(errors).length > 0) {
    return res.status(422).render("contact", { title: "Contact", errors, values });
  }
  req.session.flash = { type: "success", text: "Thanks, " + values.name + "! We'll reply soon." };
  res.redirect("/");
});

router.get("/categories", (req, res) => {
  res.render("categories", { title: "Categories", categories, products });
});

module.exports = router;
