var express = require('express');
var store = require('../lib/store');
var router = express.Router();

router.get('/new', function (req, res) {
  res.render('posts/form', { title: 'Write', values: {}, errors: {} });
});

router.post('/', function (req, res) {
  var values = {
    title: req.body.title || '',
    body: req.body.body || '',
    tags: req.body.tags || '',
    draft: req.body.draft === 'on',
  };
  var errors = {};
  if (!values.title.trim()) errors.title = 'A title is required.';
  if (values.body.length < 5) errors.body = 'Write at least 5 characters.';
  if (Object.keys(errors).length > 0) {
    res.status(422).render('posts/form', { title: 'Write', values: values, errors: errors });
    return;
  }
  var post = store.add(values);
  res.redirect('/posts/' + post.id);
});

router.get('/:id', function (req, res, next) {
  var post = store.find(req.params.id);
  if (!post) return next();
  res.render('posts/show', { title: post.title, post: post });
});

module.exports = router;
