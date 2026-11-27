"use strict";
// Preloaded by `ejs2react check` (node --require): the app's first listen()
// uses EJS2REACT_PORT instead of its own port, so the old and the new app
// can run side by side without editing the app's code. Not copied into the
// converted app.

const net = require("node:net");

const port = Number(process.env.EJS2REACT_PORT);
const listen = net.Server.prototype.listen;
let done = false;

net.Server.prototype.listen = function ejs2reactListen(...args) {
  if (!done && port > 0) {
    done = true;
    const [first] = args;
    if (typeof first === "object" && first !== null && !Array.isArray(first)) {
      if (!("path" in first)) args[0] = { ...first, port };
    } else if (
      typeof first === "number" ||
      (typeof first === "string" && /^\d+$/.test(first))
    ) {
      args[0] = port;
    } else if (first === undefined || typeof first === "function") {
      args.unshift(port);
    }
    // a string that isn't a number is a socket path: leave it alone
  }
  return listen.apply(this, args);
};
