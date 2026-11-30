import Title from "./partials/page/Title";
import Nav from "./partials/page/Nav";

export type HomeProps = {
  title: string | number;
};

export default function Home(props: HomeProps) {
  const { title } = props;

  return (
    <>
      <h1>
        <Title {...props} />
      </h1>
      <Nav {...props} />
    </>
  );
}
