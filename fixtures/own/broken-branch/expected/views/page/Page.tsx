export type PageProps = {
  wide: boolean;
};

export default function Page(props: PageProps) {
  const { wide } = props;

  return wide ? (
    <div className="wide">
      <p>Content</p>
    </div>
  ) : (
    <div className="narrow">
      <p>Content</p>
    </div>
  );
}
