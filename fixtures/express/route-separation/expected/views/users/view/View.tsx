export type ViewProps = {
  title: string | number;
  user: {
    email: string | number;
    name: string | number;
  };
};

export default function View(props: ViewProps) {
  const { title, user } = props;

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{title}</title>
        <link rel="stylesheet" href="/style.css" />
      </head>
      <body>
        <h1>{user.name}</h1>
        <div id="user">
          <p>Email: {user.email}</p>
        </div>
      </body>
    </html>
  );
}
