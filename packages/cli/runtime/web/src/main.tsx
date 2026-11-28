import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Ejs2ReactApp } from "./ejs2react/runtime";
import { HELPERS } from "./helpers";
import { VIEWS } from "./views";

const root = document.getElementById("root");
if (!root) throw new Error("#root is missing from index.html");

createRoot(root).render(
  <StrictMode>
    <Ejs2ReactApp views={VIEWS} helpers={HELPERS} />
  </StrictMode>,
);
