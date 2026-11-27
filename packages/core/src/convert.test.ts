import { describe, expect, it } from "vitest";
import { convertTemplate, type LoadTemplate } from "./convert";
import { formatDiff } from "./verify/diff";
import type { VerifyReport } from "./verify/verify";

const loader =
  (files: Record<string, string>): LoadTemplate =>
  (path) =>
    files[path];

function explain(report: VerifyReport | undefined): string {
  return (report?.results ?? [])
    .map((r) => {
      if (r.status === "different")
        return `${r.name}: ${r.diffs.map(formatDiff).join("; ")}`;
      if (r.status === "react-failed" || r.status === "skipped")
        return `${r.name}: ${r.issue.message}`;
      return `${r.name}: ok`;
    })
    .join("\n");
}

const site = {
  "views/index.ejs": `<%- include('partials/header', { title: "Users" }) %>
<main>
  <% if (users.length) { %>
    <ul>
      <% users.forEach(function (u) { %>
        <%- include('partials/user-card', { u }) %>
      <% }) %>
    </ul>
  <% } else { %>
    <p>Nobody here.</p>
  <% } %>
</main>
<%- include('partials/footer') %>`,
  "views/partials/header.ejs": `<header><h1><%= title %> · <%= siteName %></h1></header>`,
  "views/partials/user-card.ejs": `<li class="card"><b><%= u.name %></b> <%= u.email %></li>`,
  "views/partials/footer.ejs": `<footer>&copy; <%= year %></footer>`,
};

describe("convertTemplate", () => {
  it("converts a page with partials and verifies it", async () => {
    const r = await convertTemplate({
      entry: "views/index.ejs",
      load: loader(site),
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.files.map((f) => f.module)).toEqual([
      "Index",
      "partials/Header",
      "partials/UserCard",
      "partials/Footer",
    ]);
    expect(r.value.report?.verified, explain(r.value.report)).toBe(true);
  });

  it("page props include what partials need from shared data", async () => {
    const r = await convertTemplate({
      entry: "views/index.ejs",
      load: loader(site),
      verify: false,
    });
    if (!r.ok) throw new Error(r.error.message);
    // title and u are passed explicitly; siteName and year come from the page data
    expect(Object.keys(r.value.props).sort()).toEqual([
      "siteName",
      "users",
      "year",
    ]);
  });

  it("imports partials with relative paths", async () => {
    const r = await convertTemplate({
      entry: "views/index.ejs",
      load: loader(site),
      verify: false,
    });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.value.files[0]?.component.code).toContain(
      'import Header from "./partials/Header";',
    );
  });

  it("reports a missing partial with its location", async () => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({ "a.ejs": "line\n<%- include('nope') %>" }),
    });
    expect(
      r.ok
        ? null
        : { code: r.error.code, line: r.error.loc?.line, file: r.error.file },
    ).toEqual({
      code: "INCLUDE_NOT_FOUND",
      line: 2,
      file: "a.ejs",
    });
  });

  it("tags parse errors with the file they came from", async () => {
    const r = await convertTemplate({
      entry: "a.ejs",
      load: loader({
        "a.ejs": "<%- include('b') %>",
        "b.ejs": "<% if (x) { %><div><% } %></div>",
      }),
    });
    expect(r.ok ? null : [r.error.code, r.error.file]).toEqual([
      "UNBALANCED_HTML",
      "b.ejs",
    ]);
  });
});
