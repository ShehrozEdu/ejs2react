export type EditProps = {
  pet: {
    id: string;
    name: string;
  };
};

export default function Edit(props: EditProps) {
  const { pet } = props;

  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <link rel="stylesheet" href="/style.css" />
        <title>{`Edit ${pet.name ?? ""}`}</title>
      </head>
      <body>
        <h1>{pet.name}</h1>
        <form action={`/pet/${pet.id ?? ""}?_method=put`} method="post">
          <label>
            Name:{" "}
            <input type="text" name="pet[name]" defaultValue={pet.name ?? ""} />
          </label>{" "}
          <input type="submit" value="Update" />
        </form>
      </body>
    </html>
  );
}
