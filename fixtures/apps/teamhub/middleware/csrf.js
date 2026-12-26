const crypto = require("crypto");
// A small session token check for every form post
module.exports = function csrf(req, res, next) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(12).toString("hex");
  res.locals.csrfToken = req.session.csrf;
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (req.body._csrf === req.session.csrf) return next();
  const err = new Error("Your form expired. Please try again.");
  err.status = 403;
  next(err);
};
