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
        <title>Error</title>
      </head>
      <body>
        <h1>An error occurred!</h1>
        <h2>Cannot find {url}</h2>
      </body>
    </html>
  );
}
