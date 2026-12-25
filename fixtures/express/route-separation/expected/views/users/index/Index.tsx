export type IndexProps = {
  title: string | number;
  users: {
    name: string | number;
  }[];
};

export default function Index(props: IndexProps) {
  const { title, users } = props;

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
        <div id="users">
          {users.map((user, index) => (
            <li key={index}>
              <a href={`/user/${index ?? ""}`}>{user.name}</a>{" "}
              <a href={`/user/${index ?? ""}/edit`}>edit</a>
            </li>
          ))}
        </div>
      </body>
    </html>
  );
}
