# ejs2react: rules for every session

## Project summary

**ejs2react** is an open-source TypeScript CLI that migrates Express + EJS apps to React (plus a Node API) and **proves** that the converted pages render the same as the originals.

- `npx ejs2react file views/x.ejs --data sample.json` converts one template (Level 1).
- `npx ejs2react convert --out app.zip` converts the whole app into a runnable zip with a migration report (Level 2).
- What makes it different: **"AI rewrites it, the tool proves it."** It renders the old EJS and the new React with the same test data, normalizes both HTML outputs and diffs the DOM trees.
- Monorepo: `packages/core` (browser-safe), `packages/cli` (Node only), `apps/playground` (Vite site).
- Full product spec and roadmap: `docs/PLAN.md`. Progress log: `docs/PROGRESS.md`. Decisions: `docs/DECISIONS.md`.

## About the developer

- Full-stack developer (React, Node, Express, MongoDB, 3.5 years). Migrated a production EJS app to a React SPA by hand at work.
- **New to TypeScript.** A main goal is to learn TypeScript well enough to put it on a CV and explain every line in an interview.
- Works **30–90 minutes a day**. Every session ends with something small that works and is committed.

## The learning rule (updated 2026-11-27, see ADR-018)

**Claude writes all the code, core included. The developer learns it afterwards and must be able to explain it.**

Current mode: **build first, explain later.** Claude builds v1 (Phase 1 + 2) in larger batches without stopping for understanding checks:

1. Tests first for core code, still (they're the proof the code works).
2. One conventional commit per roadmap task, `npm run check` green before each.
3. Short doc comments on the important types and functions so the code reads on its own.
4. Log every new TS concept with its file in `docs/PROGRESS.md` as it appears.

**Walkthrough phase (after the build):** go module by module (ir → parser → html → generate → infer → verify → cli). For each: the concept with a tiny example, the key lines, then 1–2 questions. Re-explain if the answer is wrong. Small optional exercises are welcome here.

For non-core code: write it and explain it in a few lines. Answer any "why" properly.

**Always:**

- When asked "why", answer properly, at any time.
- Teaching style: short and direct. No long lectures.
- Keep the running list of TS concepts in `docs/PROGRESS.md` (interview prep).

## Hard rules

- **Never** use, copy or reference code or templates from the developer's employer (GeniusMesh). Build from scratch. Test fixtures come only from **open-source** EJS projects (record the repo URL and license in `fixtures/SOURCES.md`) or templates we write ourselves.
- TypeScript `strict: true` plus `noUncheckedIndexedAccess`. No `any` without a comment explaining why. Prefer `unknown` + narrowing.
- `packages/core` must **never** import Node-only modules (`fs`, `path`, `child_process`, `os`, `node:*`). It has to run in a browser for the playground. Anything Node-only lives in `packages/cli`.
- Errors are values inside core: use `Result<T, Issue>` with coded `Issue`s instead of throwing.
- Never invent results. If a test is skipped or something isn't verified, say so.
- Small commits with conventional messages (`feat(parser): …`, `test(ir): …`, `chore: …`, `docs: …`).
- Every `switch` on an IR `kind` ends with a `never` exhaustiveness check.
- Version 1 of `init` implements only setup questions 1–3 (output target, React version, language). Don't build the later questions early.

## How every session goes

**Start**

1. Read `docs/PROGRESS.md` and `docs/PLAN.md`.
2. Say in 3–5 lines where we are, then propose **one** task for today that fits 30–90 minutes.

**During**

3. Core: concept → failing tests → Claude implements in small pieces with explanations → understanding check. Non-core: Claude implements and explains briefly.

**End**

4. Run `npm run check` (format, lint, typecheck, tests). Commit only when green, or say clearly what isn't.
5. Update `docs/PROGRESS.md`: date, what was done, TS concepts learned (by name), open questions, next task.
6. Ask one quick recap question about today's code.

Record every real decision (alternatives + why) in `docs/DECISIONS.md`, ADR-style and short.
