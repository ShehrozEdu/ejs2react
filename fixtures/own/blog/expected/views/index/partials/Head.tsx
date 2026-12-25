export type HeadProps = {
  siteName: string | number;
  title: string | number;
};

export default function Head(props: HeadProps) {
  const { siteName, title } = props;

  return (
    <head>
      <meta charSet="utf-8" />
      <title>{`${title ?? ""} | ${siteName ?? ""}`}</title>
      <link rel="stylesheet" href="/css/site.css" />
    </head>
  );
}
