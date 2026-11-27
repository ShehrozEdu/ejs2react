export type IndexProps = Record<string, unknown>;

export default function Index(props: IndexProps) {
  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>Custom Pages Example</title>
      </head>
      <body>
        <h1>My Site</h1>
        <h2>Pages Example</h2>
        <ul>
          <li>
            visit <a href="/500">500</a>
          </li>
          <li>
            visit <a href="/404">404</a>
          </li>
          <li>
            visit <a href="/403">403</a>
          </li>
        </ul>
      </body>
    </html>
  );
}
