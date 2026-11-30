export type IconProps = Record<string, unknown>;

export default function Icon(props: IconProps) {
  return (
    <svg
      className="icon"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <circle
        cx="8"
        cy="8"
        r="7"
        strokeWidth="2"
        fill="none"
        stroke="currentColor"
      />
    </svg>
  );
}
