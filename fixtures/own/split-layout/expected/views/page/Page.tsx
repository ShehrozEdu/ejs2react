export type PageProps = {
  title: string | number;
};

export default function Page(props: PageProps) {
  const { title } = props;

  return (
    <html>
      <body>
        <div className="wrapper">
          <h1>{title}</h1>
        </div>
      </body>
    </html>
  );
}
