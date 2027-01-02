import {
  convertTemplate,
  formatDiff,
  printedFields,
  type ConvertResult,
  type Dataset,
  type DatasetResult,
  type Issue,
} from "@ejs2react/core";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { EXAMPLES, type Example } from "./examples";

type Outcome =
  | { status: "converted"; result: ConvertResult }
  | { status: "failed"; issue: Issue }
  /** A bug in ejs2react itself (core threw instead of returning an Issue). */
  | { status: "crashed"; message: string };

type OutputTab = "react" | "proof" | "html" | "warnings";

/** `…/#form` opens the "form" example, so examples can be linked to. */
const FIRST: Example =
  EXAMPLES.find((e) => `#${e.id}` === window.location.hash) ??
  (EXAMPLES[0] as Example);

export function App() {
  const [example, setExample] = useState<Example>(FIRST);
  const [files, setFiles] = useState<Record<string, string>>(FIRST.files);
  const [activeFile, setActiveFile] = useState(FIRST.entry);
  const [dataText, setDataText] = useState(FIRST.data);
  // The last finished conversion stays on screen while the next one runs,
  // so the output doesn't flash empty on every keystroke.
  const [outcome, setOutcome] = useState<Outcome | undefined>();
  const [working, setWorking] = useState(true);
  const [tab, setTab] = useState<OutputTab>("proof");
  const [module, setModule] = useState(0);
  const [dataset, setDataset] = useState(0);

  const data = useMemo(() => parseData(dataText), [dataText]);

  // Convert + verify whenever the input changes (debounced while typing).
  useEffect(() => {
    if (data.kind === "invalid") return;
    let cancelled = false;
    setWorking(true);
    const timer = setTimeout(() => {
      void convertTemplate({
        entry: example.entry,
        load: (path) => files[path],
        list: (dir) =>
          Object.keys(files).filter(
            (f) => dir === "" || f.startsWith(`${dir}/`),
          ),
        ...(data.kind === "datasets" ? { datasets: data.datasets } : {}),
      })
        .then(
          (r): Outcome =>
            r.ok
              ? { status: "converted", result: r.value }
              : { status: "failed", issue: r.error },
          (e: unknown): Outcome => ({
            status: "crashed",
            message: e instanceof Error ? e.message : String(e),
          }),
        )
        .then((next) => {
          if (cancelled) return;
          setOutcome(next);
          setWorking(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [files, data, example.entry]);

  const pick = (id: string) => {
    const next = EXAMPLES.find((e) => e.id === id);
    if (!next) return;
    window.history.replaceState(null, "", `#${next.id}`);
    setExample(next);
    setFiles(next.files);
    setActiveFile(next.entry);
    setDataText(next.data);
    setModule(0);
    setDataset(0);
  };

  const result = outcome?.status === "converted" ? outcome.result : undefined;
  const report = result?.report;
  // your own test data shows what the values are; ours assumes text
  const assumed =
    result && dataText.trim() === "" ? printedFields(result.props) : [];
  // Indexes into lists that can shrink while editing (a partial removed…)
  const shownModule = result?.files[module] ? module : 0;
  const shownDataset = report?.results[dataset] ? dataset : 0;
  const reactWarnings = [
    ...new Set(
      (report?.results ?? []).flatMap((r) =>
        r.status === "equal" || r.status === "different" ? r.reactWarnings : [],
      ),
    ),
  ];
  const warningCount = (result?.warnings.length ?? 0) + reactWarnings.length;

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <h1>ejs2react</h1>
          <p>Convert EJS to React, and prove both render the same.</p>
        </div>
        <label className="picker">
          Example
          <select value={example.id} onChange={(e) => pick(e.target.value)}>
            {EXAMPLES.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label}
              </option>
            ))}
          </select>
        </label>
        <Status
          outcome={outcome}
          working={working}
          invalidData={data.kind === "invalid"}
        />
      </header>

      <main className="panes">
        <section className="pane" aria-label="Input">
          <div className="tabs" role="tablist">
            {Object.keys(files).map((path) => (
              <button
                key={path}
                role="tab"
                aria-selected={path === activeFile}
                className={path === activeFile ? "tab active" : "tab"}
                onClick={() => setActiveFile(path)}
              >
                {path.replace(/^views\//, "")}
              </button>
            ))}
          </div>
          <textarea
            className="code"
            spellCheck={false}
            aria-label={`Source of ${activeFile}`}
            value={files[activeFile] ?? ""}
            onKeyDown={insertSpacesOnTab}
            onChange={(e) =>
              setFiles({ ...files, [activeFile]: e.target.value })
            }
          />
          <label className="data-label" htmlFor="data">
            Data (JSON object or array) — leave empty to generate test data
          </label>
          <textarea
            id="data"
            className={
              data.kind === "invalid" ? "code data invalid" : "code data"
            }
            spellCheck={false}
            placeholder='{ "title": "Hello" }'
            value={dataText}
            onKeyDown={insertSpacesOnTab}
            onChange={(e) => setDataText(e.target.value)}
          />
          {data.kind === "invalid" && (
            <p className="error-text">{data.message}</p>
          )}
        </section>

        <section className="pane" aria-label="Output">
          <div className="tabs" role="tablist">
            <TabButton id="proof" tab={tab} setTab={setTab} label="Proof" />
            <TabButton id="react" tab={tab} setTab={setTab} label="React" />
            <TabButton id="html" tab={tab} setTab={setTab} label="HTML" />
            <TabButton
              id="warnings"
              tab={tab}
              setTab={setTab}
              label={`Warnings (${warningCount})`}
            />
          </div>

          {outcome?.status === "failed" && <IssueBox issue={outcome.issue} />}
          {outcome?.status === "crashed" && (
            <div className="issue">
              <p>
                ejs2react crashed (a bug in the tool, not in your template):
              </p>
              <p>{outcome.message}</p>
            </div>
          )}

          {result && tab === "react" && (
            <>
              <div className="subtabs">
                {result.files.map((f, i) => (
                  <button
                    key={f.module}
                    className={i === shownModule ? "chip active" : "chip"}
                    onClick={() => setModule(i)}
                  >
                    {f.module}.tsx
                  </button>
                ))}
              </div>
              <pre className="code out">
                {result.files[shownModule]?.component.code ?? ""}
              </pre>
            </>
          )}

          {result && tab === "proof" && (
            <div className="proof">
              {report?.results.map((r) => (
                <ProofRow key={r.name} r={r} />
              ))}
              <p className={report?.verified ? "verdict ok" : "verdict bad"}>
                {report?.verified
                  ? "✔ Verified: the React output renders the same DOM as the EJS output."
                  : "✘ Not verified: see the differences above."}
              </p>
              {report?.verified && assumed.length > 0 && (
                <p>
                  Taken to be text or numbers, because the template only prints
                  them: {assumed.join(", ")}. React shows a boolean, a list or a
                  date differently.
                </p>
              )}
              <details>
                <summary>Test data used</summary>
                <pre className="code out">
                  {JSON.stringify(result.datasets, null, 2)}
                </pre>
              </details>
            </div>
          )}

          {result && tab === "html" && report && (
            <>
              <div className="subtabs">
                {report.results.map((r, i) => (
                  <button
                    key={r.name}
                    className={i === shownDataset ? "chip active" : "chip"}
                    onClick={() => setDataset(i)}
                  >
                    {r.name}
                  </button>
                ))}
              </div>
              <HtmlCompare r={report.results[shownDataset]} />
            </>
          )}

          {result && tab === "warnings" && (
            <ul className="warnings">
              {warningCount === 0 && <li>No warnings.</li>}
              {result.warnings.map((w, i) => (
                <li key={i}>
                  <code>{w.code}</code> {w.file}
                  {w.loc ? `:${w.loc.line}` : ""} — {w.message}
                </li>
              ))}
              {reactWarnings.map((w) => (
                <li key={w}>
                  <code>REACT</code> React warned while rendering — {w}
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <footer className="bottom">
        Everything runs in your browser: the parser, the generator, EJS and
        React. Nothing is uploaded.
      </footer>
    </div>
  );
}

function TabButton(props: {
  id: OutputTab;
  tab: OutputTab;
  setTab: (t: OutputTab) => void;
  label: string;
}) {
  const active = props.id === props.tab;
  return (
    <button
      role="tab"
      aria-selected={active}
      className={active ? "tab active" : "tab"}
      onClick={() => props.setTab(props.id)}
    >
      {props.label}
    </button>
  );
}

function Status({
  outcome,
  working,
  invalidData,
}: {
  outcome: Outcome | undefined;
  working: boolean;
  invalidData: boolean;
}) {
  if (invalidData) return <span className="badge bad">Fix the JSON</span>;
  if (working || !outcome) return <span className="badge">Converting…</span>;
  if (outcome.status === "crashed")
    return <span className="badge bad">Crashed</span>;
  if (outcome.status === "failed")
    return <span className="badge bad">Can't convert</span>;
  return outcome.result.report?.verified ? (
    <span className="badge ok">Verified</span>
  ) : (
    <span className="badge bad">Differences</span>
  );
}

function IssueBox({ issue }: { issue: Issue }) {
  return (
    <div className="issue">
      <p>
        <code>{issue.code}</code>
        {issue.file ? ` in ${issue.file}` : ""}
        {issue.loc
          ? ` at line ${issue.loc.line}, column ${issue.loc.column}`
          : ""}
      </p>
      <p>{issue.message}</p>
    </div>
  );
}

function ProofRow({ r }: { r: DatasetResult }) {
  switch (r.status) {
    case "equal":
      return <p className="row ok">✔ {r.name}: same DOM</p>;
    case "different":
      return (
        <div className="row bad">
          <p>
            ✘ {r.name}: {r.diffs.length} difference(s)
          </p>
          <ul>
            {r.diffs.slice(0, 20).map((d, i) => (
              <li key={i}>
                <code>{formatDiff(d)}</code>
              </li>
            ))}
          </ul>
        </div>
      );
    case "react-failed":
      return (
        <p className="row bad">
          ✘ {r.name}: {r.issue.message}
        </p>
      );
    case "old-page":
      return (
        <p className="row skip">
          – {r.name}: {r.issue.message}
        </p>
      );
    case "skipped":
      return (
        <p className="row skip">
          – {r.name}: skipped, the original template can't render this data (
          {r.issue.message})
        </p>
      );
    default: {
      const never: never = r;
      return never;
    }
  }
}

function HtmlCompare({ r }: { r: DatasetResult | undefined }) {
  if (!r) return null;
  if (r.status === "skipped" || r.status === "old-page")
    return <p className="row skip">This dataset was skipped.</p>;
  return (
    <div className="compare">
      <div>
        <h3>EJS</h3>
        <pre className="code out">{r.ejsHtml}</pre>
      </div>
      <div>
        <h3>React</h3>
        <pre className="code out">
          {r.status === "react-failed" ? r.issue.message : r.reactHtml}
        </pre>
      </div>
    </div>
  );
}

type ParsedData =
  | { kind: "generate" }
  | { kind: "datasets"; datasets: Dataset[] }
  | { kind: "invalid"; message: string };

/** The data box: empty → generated test data, else one object or an array. */
function parseData(text: string): ParsedData {
  if (text.trim() === "") return { kind: "generate" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e: unknown) {
    return {
      kind: "invalid",
      message: e instanceof Error ? e.message : String(e),
    };
  }
  const list: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  const datasets: Dataset[] = [];
  for (const [i, item] of list.entries()) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return {
        kind: "invalid",
        message: "Data must be a JSON object, or an array of objects.",
      };
    }
    datasets.push({
      name: list.length === 1 ? "your data" : `data[${i}]`,
      data: item as Record<string, unknown>,
    });
  }
  return { kind: "datasets", datasets };
}

/** Tab inserts two spaces instead of leaving the editor. */
function insertSpacesOnTab(e: KeyboardEvent<HTMLTextAreaElement>) {
  if (e.key !== "Tab") return;
  e.preventDefault();
  const el = e.currentTarget;
  el.setRangeText("  ", el.selectionStart, el.selectionEnd, "end");
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
