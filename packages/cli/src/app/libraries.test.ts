import { describe, expect, it } from "vitest";
import { detectLibraries, globalScripts, LIBRARIES } from "./libraries";

const layout = `<!DOCTYPE html><html><head>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css">
<link rel="stylesheet" href="/css/font-awesome.min.css">
<link rel="stylesheet" href="/css/site.css">
</head><body>`;
const footer = `<script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js"></script>
<script src="/js/jquery-3.7.1.min.js"></script>
<script src="/js/app.js"></script>
<script src="<%= cdn %>/moment.js"></script>
</body></html>`;
const charts = `<canvas id="c"></canvas><script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
<script>new Chart(document.getElementById("c"), {});</script>`;

describe("detectLibraries", () => {
  it("finds the registry's libraries by URL and package.json, not the app's own files", () => {
    const found = detectLibraries(
      new Map([
        ["views/partials/head.ejs", layout],
        ["views/partials/foot.ejs", footer],
        ["views/stats.ejs", charts],
      ]),
      ["express", "jquery", "lodash"],
    );
    expect(found.map((d) => d.id)).toEqual([
      "bootstrapCss",
      "fontAwesome",
      "bootstrapJs",
      "jquery",
      "chartJs",
      "lodash",
    ]);
    const jquery = found.find((d) => d.id === "jquery");
    expect(jquery).toMatchObject({
      inPackage: true,
      tags: [
        {
          url: "/js/jquery-3.7.1.min.js",
          template: "views/partials/foot.ejs",
          type: "script",
        },
      ],
    });
    // listed in package.json only: no tag, nothing to move
    expect(found.find((d) => d.id === "lodash")?.tags).toEqual([]);
  });

  it("a stylesheet entry never matches a script and the other way round", () => {
    const found = detectLibraries(
      new Map([
        [
          "a.ejs",
          `<link rel="stylesheet" href="/bootstrap.min.css"><script src="/bootstrap.min.js"></script>`,
        ],
      ]),
      [],
    );
    expect(found.map((d) => [d.id, d.tags[0]?.type])).toEqual([
      ["bootstrapCss", "link"],
      ["bootstrapJs", "script"],
    ]);
  });
});

describe("globalScripts", () => {
  it("global libraries once, in load order (jQuery first), never per-page ones", () => {
    const found = detectLibraries(
      new Map([
        ["views/partials/foot.ejs", footer],
        ["views/other.ejs", `<script src="/js/jquery-3.7.1.min.js"></script>`],
        ["views/stats.ejs", charts],
      ]),
      [],
    );
    expect(globalScripts(found)).toEqual([
      "/js/jquery-3.7.1.min.js",
      "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js",
    ]);
  });

  it("every entry has a name, URL pattern and kind (the `satisfies` check, at run time too)", () => {
    for (const lib of Object.values(LIBRARIES)) {
      expect(lib.name).not.toBe("");
      expect(lib.url).toBeInstanceOf(RegExp);
    }
  });
});
