export type UsersProps = {
  title: string | number;
  users: {
    email: string | number;
    name: string | number;
  }[];
};

export default function Users(props: UsersProps) {
  const { title, users } = props;

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{title}</title>
        <link rel="stylesheet" href="/stylesheets/style.css" />
      </head>
      <body>
        <h1>Users</h1>
        <ul id="users">
          {users.map((user, index) => (
            <li key={index}>
              {user.name} &lt;{user.email}&gt;
            </li>
          ))}
        </ul>
      </body>
    </html>
  );
}
