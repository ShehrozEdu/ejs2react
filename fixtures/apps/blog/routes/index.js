var express = require('express');
var store = require('../lib/store');
var router = express.Router();

router.get('/', function (req, res) {
  res.render('index', { title: 'Latest', posts: store.published() });
});

router.get('/about', function (req, res) {
  res.render('about', { title: 'About' });
});

router.get('/search', function (req, res) {
  var q = String(req.query.q || '').trim();
  res.render('search', { title: 'Search', q: q, results: q ? store.search(q) : [] });
});

router.post('/reader', function (req, res) {
  res.cookie('reader', String(req.body.name || '').slice(0, 40));
  res.redirect('/');
});

module.exports = router;
