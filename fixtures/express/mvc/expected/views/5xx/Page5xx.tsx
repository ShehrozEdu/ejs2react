export type Page5xxProps = Record<string, unknown>;

export default function Page5xx(props: Page5xxProps) {
  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>Internal Server Error</title>
        <link rel="stylesheet" href="/style.css" />
      </head>
      <body>
        <h1>500: Internal Server Error</h1>
        <p>Looks like something blew up!</p>
      </body>
    </html>
  );
}
