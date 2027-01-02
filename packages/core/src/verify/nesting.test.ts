import { describe, expect, it } from "vitest";
import { movedByBrowser } from "./nesting";

describe("movedByBrowser: HTML that a browser doesn't read as written", () => {
  it.each([
    ["<p><b>x<pre>y</pre></b></p>", "<pre>"],
    ["<p>a<div>b</div></p>", "<div>"],
    ["<table><tr><td>x</td></tr></table>", "<tr> in <table>"],
    ['<a href="/">a<span><a href="/b">b</a></span></a>', "<a>"],
    ["<form><div><form><input/></form></div></form>", "<form>"],
    ["<html><body><p><ul><li>x</li></ul></p></body></html>", "<ul>"],
  ])("%s", (html, what) => {
    expect(movedByBrowser(html)).toContain(what);
  });

  it.each([
    `<ul><li title="a > b">x<ul><li>y</li></ul></li></ul>`,
    "<table><tbody><tr><td><form><input/></form></td></tr></tbody></table>",
    `<svg viewBox="0 0 1 1"><title>t</title><path d="M0"></path><foreignObject><p>x</p></foreignObject></svg>`,
    "<html><head><title>a <b></title><script>if (a < b) document.write('<p>')</script></head><body><p>x</p></body></html>",
    "<div><noscript><img src='/x'></noscript><textarea><p></textarea><br/></div>",
    "<select><option selected=''>a</option></select><button>b<span>c</span></button>",
  ])("nothing moves in %s", (html) => {
    expect(movedByBrowser(html)).toBeUndefined();
  });
});
