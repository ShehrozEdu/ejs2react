import Title from "./partials/page/Title";
import Nav from "./partials/page/Nav";

export type YellProps = {
  message: string | number;
  title: string | number;
  yell: (...args: any[]) => any;
};

export default function Yell(props: YellProps) {
  const { message, title, yell } = props;

  return (
    <>
      <h1>
        <Title {...props} />
      </h1>
      <Nav {...props} />
      <p>{yell(message)}</p>
    </>
  );
}
