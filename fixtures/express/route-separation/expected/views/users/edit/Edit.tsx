export type EditProps = {
  title: string | number;
  user: {
    email: string;
    name: string;
  };
};

export default function Edit(props: EditProps) {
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
        <h1>Editing {user.name}</h1>
        <div id="user">
          <form action="?_method=put" method="post">
            <p>
              Name:{" "}
              <input
                type="text"
                defaultValue={user.name ?? ""}
                name="user[name]"
              />
            </p>
            <p>
              Email:{" "}
              <input
                type="email"
                defaultValue={user.email ?? ""}
                name="user[email]"
              />
            </p>
            <p>
              <input type="submit" value="Save" />
            </p>
          </form>
        </div>
      </body>
    </html>
  );
}
