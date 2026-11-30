// Starter templates for the playground. All written for ejs2react (MIT).

export type Example = {
  id: string;
  label: string;
  entry: string;
  files: Record<string, string>;
  /** Sample data as JSON text; empty means "generate test data". */
  data: string;
};

export const EXAMPLES: Example[] = [
  {
    id: "list",
    label: "List with if / else",
    entry: "views/users.ejs",
    data: "",
    files: {
      "views/users.ejs": `<h1><%= title %></h1>
<% if (users.length > 0) { %>
  <ul class="users">
    <% users.forEach(function (u) { %>
      <li class="<%= u.admin ? 'admin' : '' %>">
        <%= u.name %> <small>(<%= u.email %>)</small>
      </li>
    <% }) %>
  </ul>
<% } else { %>
  <p class="empty">No users yet.</p>
<% } %>`,
    },
  },
  {
    id: "layout",
    label: "Header / footer partials",
    entry: "views/index.ejs",
    data: "",
    files: {
      "views/index.ejs": `<%- include('partials/header', { title: 'Posts' }) %>
<main>
  <% posts.forEach(function (post) { %>
    <%- include('partials/card', { post: post }) %>
  <% }) %>
</main>
<%- include('partials/footer') %>`,
      "views/partials/header.ejs": `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title><%= title %> | <%= site %></title>
</head>
<body>
<nav><a href="/">Home</a> <a href="/about">About</a></nav>`,
      "views/partials/card.ejs": `<article class="card">
  <h2><%= post.title %></h2>
  <p><%= post.summary %></p>
</article>`,
      "views/partials/footer.ejs": `<footer>&copy; <%= year %></footer>
</body>
</html>`,
    },
  },
  {
    id: "form",
    label: "Form and attributes",
    entry: "views/signup.ejs",
    data: `{
  "email": "ann@example.com",
  "plan": "pro",
  "newsletter": true,
  "plans": [{ "id": "free", "name": "Free" }, { "id": "pro", "name": "Pro" }],
  "errors": [{ "msg": "Password is too short" }]
}`,
    files: {
      "views/signup.ejs": `<form action="/signup" method="post" class="form">
  <% if (errors.length) { %>
    <ul class="errors"><% errors.forEach(e => { %><li><%= e.msg %></li><% }) %></ul>
  <% } %>
  <label for="email">Email</label>
  <input id="email" name="email" type="email" value="<%= email %>" required>
  <select name="plan">
    <% plans.forEach(p => { %><option value="<%= p.id %>" <%= p.id === plan ? 'selected' : '' %>><%= p.name %></option><% }) %>
  </select>
  <label><input type="checkbox" name="news" <% if (newsletter) { %>checked<% } %>> Newsletter</label>
  <button type="submit" style="font-weight: bold" onclick="track()">Sign up</button>
</form>`,
    },
  },
  {
    id: "broken",
    label: "Something JSX can't do",
    entry: "views/page.ejs",
    data: "",
    files: {
      "views/page.ejs": `<% if (wide) { %>
  <div class="wide">
<% } else { %>
  <div class="narrow">
<% } %>
  <p>The div opens inside the if, but closes after it.</p>
</div>`,
    },
  },
];
