export type Page404Props = {
  url: string | number;
};

export default function Page404(props: Page404Props) {
  const { url } = props;

  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>Not Found</title>
        <link rel="stylesheet" href="/style.css" />
      </head>
      <body>
        <h1>404: Not Found</h1>
        <p>Sorry we can't find {url}</p>
      </body>
    </html>
  );
}
