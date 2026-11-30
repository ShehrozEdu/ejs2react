export type MainProps = {
  body: string | number;
};

export default function Main(props: MainProps) {
  const { body } = props;

  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <title>Example App</title>
      </head>
      <body dangerouslySetInnerHTML={{ __html: body }} />
    </html>
  );
}
