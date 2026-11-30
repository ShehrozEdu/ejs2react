export type HomeProps = Record<string, unknown>;

export default function Home(props: HomeProps) {
  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <title>Example App</title>
      </head>
      <body>
        <h1>Example App: Home</h1>
      </body>
    </html>
  );
}
