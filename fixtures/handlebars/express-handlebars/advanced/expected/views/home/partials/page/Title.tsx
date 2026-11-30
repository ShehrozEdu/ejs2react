export type TitleProps = {
  title: string | number;
};

export default function Title(props: TitleProps) {
  const { title } = props;

  return <>Example App: {title}</>;
}
