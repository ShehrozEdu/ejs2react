// An in-memory store, so the example runs without a database.
var posts = [
  {
    id: 1,
    title: 'Hello, field',
    body: 'First post.\nIt has two lines.',
    tags: ['intro'],
    draft: false,
    createdAt: new Date(Date.UTC(2024, 0, 15, 9, 30)),
  },
  {
    id: 2,
    title: 'Forms & <escaping>',
    body: 'Ampersands & angle brackets <b>stay</b> text.',
    tags: ['html', 'forms'],
    draft: false,
    createdAt: new Date(Date.UTC(2024, 2, 3)),
  },
  {
    id: 3,
    title: 'Unfinished',
    body: 'Not ready.',
    tags: [],
    draft: true,
    createdAt: new Date(Date.UTC(2024, 4, 1)),
  },
];

exports.published = function () {
  return posts.filter(function (p) { return !p.draft; });
};

exports.find = function (id) {
  return posts.find(function (p) { return p.id === Number(id); });
};

exports.search = function (q) {
  var needle = q.toLowerCase();
  return exports.published().filter(function (p) {
    return p.title.toLowerCase().includes(needle) || p.tags.indexOf(needle) !== -1;
  });
};

exports.add = function (values) {
  var post = {
    id: posts.length + 1,
    title: values.title.trim(),
    body: values.body,
    tags: values.tags.split(',').map(function (t) { return t.trim(); }).filter(Boolean),
    draft: values.draft,
    createdAt: new Date(),
  };
  posts.push(post);
  return post;
};
