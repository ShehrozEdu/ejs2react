export type ShowProps = {
  pet: {
    id: string;
    name: string | number;
  };
};

export default function Show(props: ShowProps) {
  const { pet } = props;

  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <link rel="stylesheet" href="/style.css" />
        <title>{pet.name}</title>
      </head>
      <body>
        <h1>
          {pet.name} <a href={`/pet/${pet.id ?? ""}/edit`}>edit</a>
        </h1>
        <p>You are viewing {pet.name}</p>
      </body>
    </html>
  );
}
