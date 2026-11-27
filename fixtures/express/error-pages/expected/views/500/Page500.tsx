export type Page500Props = {
  error: {
    message: string | number;
    stack: string | number;
  };
  settings: {
    "verbose errors": boolean;
  };
};

export default function Page500(props: Page500Props) {
  const { error, settings } = props;

  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>Error</title>
      </head>
      <body>
        <h1>An error occurred!</h1>
        <h2>Error: {error.message}</h2>
        {settings["verbose errors"] ? (
          <pre>{error.stack}</pre>
        ) : (
          <p>An error occurred!</p>
        )}
      </body>
    </html>
  );
}
