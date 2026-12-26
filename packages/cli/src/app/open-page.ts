// For tests: open a URL the way a browser's address bar or a form does.
// Node's fetch() says it's a script (Sec-Fetch-Mode: cors), which gets the
// EJS page (ADR-054).

import { request } from "node:http";

export function openPage(
  url: string,
  method: "GET" | "POST" = "GET",
): Promise<{ status: number; text: () => Promise<string> }> {
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method,
        headers: { Accept: "text/html", "Sec-Fetch-Mode": "navigate" },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (body += chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            text: () => Promise.resolve(body),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}
