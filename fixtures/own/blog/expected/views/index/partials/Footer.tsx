export type FooterProps = {
  siteName: string | number;
  year: string | number;
};

export default function Footer(props: FooterProps) {
  const { siteName, year } = props;

  return (
    <footer className="site-footer">
      <p>
        &copy; {year} {siteName}. Built with Express &amp; EJS.
      </p>
    </footer>
  );
}
