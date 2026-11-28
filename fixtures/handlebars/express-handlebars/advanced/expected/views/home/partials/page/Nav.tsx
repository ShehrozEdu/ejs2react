export type NavProps = Record<string, unknown>;

export default function Nav(props: NavProps) {
  return (
    <ul>
      <li>
        <a href="/">Home</a>
      </li>
      <li>
        <a href="/yell">Yell</a>
      </li>
      <li>
        <a href="/exclaim">Exclaim</a>
      </li>
      <li>
        <a href="/echo/Hello">Echo: Hello</a>
      </li>
    </ul>
  );
}
