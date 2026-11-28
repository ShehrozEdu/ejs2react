var express = require('express');
var path = require('path');
var cookieParser = require('cookie-parser');
var logger = require('morgan');

var indexRouter = require('./routes/index');
var postsRouter = require('./routes/posts');

var app = express();

app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'ejs');

app.locals.siteName = 'Field Notes';
app.locals.formatDate = function (date) {
  return date.toISOString().slice(0, 10);
};

app.use(logger('dev'));
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());
app.use('/static', express.static(path.join(__dirname, 'public')));

// Who is reading: a cookie keeps the example small (no session store).
app.use(function (req, res, next) {
  res.locals.reader = req.cookies.reader || null;
  next();
});

app.use('/', indexRouter);
app.use('/posts', postsRouter);

app.use(function (req, res) {
  res.status(404).render('error', { title: 'Not found', message: 'There is no page at ' + req.originalUrl + '.', status: 404 });
});

// eslint-disable-next-line no-unused-vars
app.use(function (err, req, res, next) {
  res.status(err.status || 500).render('error', { title: 'Error', message: err.message, status: err.status || 500 });
});

module.exports = app;
