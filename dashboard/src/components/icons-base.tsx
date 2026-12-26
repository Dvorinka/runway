// Shared Airfield icon primitives: 24px grid, 1.6 stroke, round joins,
// one lit part per icon. Kept in its own module so page-only icons can
// split into a lazy chunk without duplicating the wrapper.

export type IconProps = React.SVGProps<SVGSVGElement>;
export type Icon = React.ComponentType<{ className?: string }>;

export function icon(name: string, body: React.ReactNode) {
  const C = ({ className, ...rest }: IconProps) => (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className ? `ic ${className}` : "ic"}
      {...rest}
    >
      {body}
    </svg>
  );
  C.displayName = name;
  return C;
}

/** Lit dot. */
export const Dot = ({ x, y, r = 1.8 }: { x: number; y: number; r?: number }) => <circle className="ic-a" cx={x} cy={y} r={r} />;
/** Solid dot in the icon's own colour (list bullets, key caps). */
export const Pip = ({ x, y, r = 1.2 }: { x: number; y: number; r?: number }) => <circle cx={x} cy={y} r={r} fill="currentColor" stroke="none" />;

export const FOLDER = "M3.5 17V7a2 2 0 0 1 2-2h3.8l2.2 2.4h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z";
export const SHIELD = "M12 3.5 19.5 6.4v5.3c0 4.4-3 7.7-7.5 8.8-4.5-1.1-7.5-4.4-7.5-8.8V6.4z";
export const TRIANGLE = "M10.3 4.7 3.1 17.4a2 2 0 0 0 1.7 3h14.4a2 2 0 0 0 1.7-3L13.7 4.7a2 2 0 0 0-3.4 0z";
export const EYE = "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z";
export const GEAR =
  "M10.26 5.01L10.69 2.69A9.4 9.4 0 0 1 13.31 2.69L13.74 5.01A7.2 7.2 0 0 1 15.71 5.83L17.66 4.49A9.4 9.4 0 0 1 19.51 6.34L18.17 8.29A7.2 7.2 0 0 1 18.99 10.26L21.31 10.69A9.4 9.4 0 0 1 21.31 13.31L18.99 13.74A7.2 7.2 0 0 1 18.17 15.71L19.51 17.66A9.4 9.4 0 0 1 17.66 19.51L15.71 18.17A7.2 7.2 0 0 1 13.74 18.99L13.31 21.31A9.4 9.4 0 0 1 10.69 21.31L10.26 18.99A7.2 7.2 0 0 1 8.29 18.17L6.34 19.51A9.4 9.4 0 0 1 4.49 17.66L5.83 15.71A7.2 7.2 0 0 1 5.01 13.74L2.69 13.31A9.4 9.4 0 0 1 2.69 10.69L5.01 10.26A7.2 7.2 0 0 1 5.83 8.29L4.49 6.34A9.4 9.4 0 0 1 6.34 4.49L8.29 5.83A7.2 7.2 0 0 1 10.26 5.01Z";
