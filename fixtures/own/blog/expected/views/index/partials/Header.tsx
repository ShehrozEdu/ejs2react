import { Fragment } from "react";

export type HeaderProps = {
  current: string;
  menu: {
    href: string;
    label: string | number;
  }[];
  siteName: string | number;
  user?: {
    name: string | number;
  };
};

export default function Header(props: HeaderProps) {
  const { current, menu, siteName, user } = props;

  return (
    <header className="site-header">
      <a className="logo" href="/">
        {siteName}
      </a>
      <nav>
        {menu.map((item, index) => (
          <Fragment key={index}>
            {" "}
            <a
              href={item.href ?? ""}
              className={item.href === current ? "active" : ""}
            >
              {item.label}
            </a>{" "}
          </Fragment>
        ))}
      </nav>
      {user ? (
        <span className="who">Hi, {user.name}</span>
      ) : (
        <a href="/login">Log in</a>
      )}
    </header>
  );
}
