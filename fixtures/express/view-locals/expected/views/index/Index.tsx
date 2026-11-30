export type IndexProps = {
  title: string | number;
  users: {
    age: unknown;
    name: string | number;
    species: string | number;
  }[];
};

export default function Index(props: IndexProps) {
  const { title, users } = props;

  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{title}</title>
        <style
          media="screen"
          dangerouslySetInnerHTML={{
            __html: `
      body {
        padding: 50px;
        font: 16px Helvetica, Arial;
      }
    `,
          }}
        />
      </head>
      <body>
        <h2>{title}</h2>
        {users.map((user, index) => {
          user.age;
          return (
            <li key={index}>
              <strong>{user.name}</strong> is a year old {user.species}
            </li>
          );
        })}
      </body>
    </html>
  );
}
