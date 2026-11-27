export type IndexProps = {
  title: string | number;
};

export default function Index(props: IndexProps) {
  const { title } = props;

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{title}</title>
        <link rel="stylesheet" href="/style.css" />
      </head>
      <body>
        <h1>{title}</h1>
        <ul>
          <li>
            Visit the <a href="/users">users</a> page.
          </li>
          <li>
            Visit the <a href="/posts">posts</a> page.
          </li>
        </ul>
      </body>
    </html>
  );
}
