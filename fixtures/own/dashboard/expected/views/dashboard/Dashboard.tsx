import Icon from "./partials/Icon";

/** Turns a CSS string into a React style object (added by ejs2react). */
function styleToObject(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const decl of css.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim();
    const value = decl.slice(i + 1).trim();
    // an empty --x is a value of its own; React only writes it as " "
    if (prop === "" || (value === "" && !prop.startsWith("--"))) continue;
    const key = prop.startsWith("--")
      ? prop
      : prop
          .toLowerCase()
          .replace(/^-ms-/, "ms-")
          .replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    out[key] = value || " ";
  }
  return out;
}

export type DashboardProps = {
  generatedAt: string | number;
  groups: {
    items: {
      label: string | number;
      percent: string;
    }[];
    title: string | number;
  }[];
};

export default function Dashboard(props: DashboardProps) {
  const { generatedAt, groups } = props;

  return (
    <div className="dashboard">
      {groups.map((g, index) => (
        <section key={index} className="group">
          <h2>
            <Icon {...props} /> {g.title}
          </h2>
          {g.items.length ? (
            g.items.map((item, index) => (
              <div
                key={index}
                className="bar"
                style={styleToObject(
                  `width: ${item.percent ?? ""}%; background: #4a90d9`,
                )}
              >
                <span>
                  {item.label}: {item.percent}%
                </span>
              </div>
            ))
          ) : (
            <em>No data</em>
          )}
        </section>
      ))}
      <pre className="debug">
        {"  generated at "}
        {generatedAt}
        {"\n    keep   this   spacing"}
      </pre>
    </div>
  );
}
