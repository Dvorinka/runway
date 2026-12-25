// Airfield icons: Runway's own set, drawn on a 24px grid with a 1.6
// stroke and round joins. Most icons carry one lit element (`.ic-a`
// fill, `.ic-as` stroke), the way the logo carries its orange junction
// dot. It takes `--ic-accent`, which defaults to the icon's colour; nav
// sets it to the intent orange on the current page.
//
// Names match the lucide icons they replace, so call sites only change
// the import path.
import { forwardRef } from "react";

export type IconProps = React.SVGProps<SVGSVGElement>;
export type Icon = React.ComponentType<{ className?: string }>;

function icon(name: string, body: React.ReactNode) {
  const C = forwardRef<SVGSVGElement, IconProps>(({ className, ...rest }, ref) => (
    <svg
      ref={ref}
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
  ));
  C.displayName = name;
  return C;
}

/** Lit dot. */
const Dot = ({ x, y, r = 1.8 }: { x: number; y: number; r?: number }) => <circle className="ic-a" cx={x} cy={y} r={r} />;
/** Solid dot in the icon's own colour (list bullets, key caps). */
const Pip = ({ x, y, r = 1.2 }: { x: number; y: number; r?: number }) => <circle cx={x} cy={y} r={r} fill="currentColor" stroke="none" />;

const FOLDER = "M3.5 17V7a2 2 0 0 1 2-2h3.8l2.2 2.4h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z";
const SHIELD = "M12 3.5 19.5 6.4v5.3c0 4.4-3 7.7-7.5 8.8-4.5-1.1-7.5-4.4-7.5-8.8V6.4z";
const TRIANGLE = "M10.3 4.7 3.1 17.4a2 2 0 0 0 1.7 3h14.4a2 2 0 0 0 1.7-3L13.7 4.7a2 2 0 0 0-3.4 0z";
const EYE = "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z";
const GEAR =
  "M10.26 5.01L10.69 2.69A9.4 9.4 0 0 1 13.31 2.69L13.74 5.01A7.2 7.2 0 0 1 15.71 5.83L17.66 4.49A9.4 9.4 0 0 1 19.51 6.34L18.17 8.29A7.2 7.2 0 0 1 18.99 10.26L21.31 10.69A9.4 9.4 0 0 1 21.31 13.31L18.99 13.74A7.2 7.2 0 0 1 18.17 15.71L19.51 17.66A9.4 9.4 0 0 1 17.66 19.51L15.71 18.17A7.2 7.2 0 0 1 13.74 18.99L13.31 21.31A9.4 9.4 0 0 1 10.69 21.31L10.26 18.99A7.2 7.2 0 0 1 8.29 18.17L6.34 19.51A9.4 9.4 0 0 1 4.49 17.66L5.83 15.71A7.2 7.2 0 0 1 5.01 13.74L2.69 13.31A9.4 9.4 0 0 1 2.69 10.69L5.01 10.26A7.2 7.2 0 0 1 5.83 8.29L4.49 6.34A9.4 9.4 0 0 1 6.34 4.49L8.29 5.83A7.2 7.2 0 0 1 10.26 5.01Z";

/* ---------- Airfield: the product's own nouns ------------------------ */

/** Deploy: the logo's route, leaving the runway and climbing. */
export const Rocket = /*#__PURE__*/ icon(
  "Rocket",
  <>
    <path d="M2.5 19.5H9Q16 19.5 19.5 5" />
    <path d="M15.6 7.9 19.5 5l2.1 4.3" />
    <Dot x={9} y={19.5} r={2.3} />
  </>,
);
export const Takeoff = Rocket;

/** Overview: the apron from above, one stand lit. */
export const LayoutDashboard = /*#__PURE__*/ icon(
  "LayoutDashboard",
  <>
    <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
    <Dot x={17} y={17} r={2.75} />
  </>,
);

/** Projects: a hangar with its door light on. */
export const FolderKanban = /*#__PURE__*/ icon(
  "FolderKanban",
  <>
    <path d="M2.5 20h19" />
    <path d="M4 20v-8.5a8 7 0 0 1 16 0V20" />
    <path d="M8.5 20v-5h7v5" />
    <Dot x={12} y={11} r={1.5} />
  </>,
);
export const Hangar = FolderKanban;
export const FolderGit2 = FolderKanban;

/** Activity: the logbook, latest entry lit. */
export const ScrollText = /*#__PURE__*/ icon(
  "ScrollText",
  <>
    <rect x="5" y="3.5" width="14" height="17" rx="2.5" />
    <path d="M8.5 8h7M8.5 11.5h7M8.5 15h3.5" />
    <Dot x={15.5} y={15} r={1.5} />
  </>,
);

/** Usage: a pie with its largest share pulled out. */
export const PieChart = /*#__PURE__*/ icon(
  "PieChart",
  <>
    <path d="M19 13A8 8 0 1 1 11 5" />
    <path d="M11 5v8h8" />
    <path className="ic-a" d="M13 3.5A7.5 7.5 0 0 1 20.5 11H13z" />
  </>,
);

/** Analytics: traffic climbing, latest point lit. */
export const BarChart3 = /*#__PURE__*/ icon(
  "BarChart3",
  <>
    <path d="M3.5 3.5v14a3 3 0 0 0 3 3h14" />
    <path d="M7.5 15l3.5-4 3 2.5 4-5.5" />
    <Dot x={18} y={8} r={1.9} />
  </>,
);

/** Speed: an airspeed dial. */
export const Gauge = /*#__PURE__*/ icon(
  "Gauge",
  <>
    <path d="M4.5 17.5a8.5 8.5 0 1 1 15 0" />
    <path className="ic-as" d="M12 13.5l3.5-4" />
    <path d="M12 5.5v1.3M6.4 8l.9.9M17.6 8l-.9.9" />
    <Dot x={12} y={13.5} r={1.7} />
  </>,
);

/** Notifications: the beacon. */
export const Bell = /*#__PURE__*/ icon(
  "Bell",
  <>
    <path d="M12 3.5v1.5" />
    <path d="M6.5 16v-5a5.5 5.5 0 0 1 11 0v5l1.5 2h-14z" />
    <Dot x={12} y={20.6} r={1.5} />
  </>,
);

/** Teams: crew, the second member lit. */
export const Users = /*#__PURE__*/ icon(
  "Users",
  <>
    <circle cx="9" cy="8.5" r="3.2" />
    <path d="M3.5 19.5c.6-3.3 2.8-5.2 5.5-5.2s4.9 1.9 5.5 5.2" />
    <circle className="ic-a" cx="16.8" cy="9" r="2.4" />
    <path className="ic-as" d="M16.4 14.4c2.3.2 3.7 1.9 4.1 5.1" />
  </>,
);

export const User = /*#__PURE__*/ icon(
  "User",
  <>
    <circle className="ic-a" cx="12" cy="8.5" r="3.3" />
    <path d="M5 20c.9-3.7 3.6-5.6 7-5.6s6.1 1.9 7 5.6" />
  </>,
);
export const UserRound = User;

export const UserCog = /*#__PURE__*/ icon(
  "UserCog",
  <>
    <circle cx="10" cy="8.5" r="3.2" />
    <path d="M3.5 20c.8-3.5 3.3-5.4 6.5-5.4 1.1 0 2.1.2 3 .6" />
    <circle className="ic-as" cx="17.5" cy="16.5" r="2" />
    <path className="ic-as" d="M17.5 12.9v1M17.5 19.1v1M13.9 16.5h1M20.1 16.5h1" />
  </>,
);

export const UserMinus = /*#__PURE__*/ icon(
  "UserMinus",
  <>
    <circle cx="10" cy="8.5" r="3.2" />
    <path d="M3.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5" />
    <path className="ic-as" d="M16.5 9.5h5" />
  </>,
);

/** Settings: a gear with a lit hub. */
export const Settings = /*#__PURE__*/ icon(
  "Settings",
  <>
    <path d={GEAR} />
    <Dot x={12} y={12} r={2.6} />
  </>,
);

export const SlidersHorizontal = /*#__PURE__*/ icon(
  "SlidersHorizontal",
  <>
    <path d="M4 7h6M14 7h6M4 12h10M18 12h2M4 17h3M11 17h9" />
    <circle cx="12" cy="7" r="2" />
    <circle className="ic-a" cx="16" cy="12" r="2.1" />
    <circle cx="9" cy="17" r="2" />
  </>,
);

/** Logs: the terminal, cursor lit. */
export const SquareTerminal = /*#__PURE__*/ icon(
  "SquareTerminal",
  <>
    <rect x="3.5" y="4" width="17" height="16" rx="3" />
    <path d="M7.5 9l3 3-3 3" />
    <path className="ic-as" d="M12.5 15h4" />
  </>,
);

/** Domains. */
export const Globe = /*#__PURE__*/ icon(
  "Globe",
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 3.5c-2.5 2.3-3.6 5.2-3.6 8.5s1.1 6.2 3.6 8.5c2.5-2.3 3.6-5.2 3.6-8.5S14.5 5.8 12 3.5z" />
    <path className="ic-as" d="M3.5 12h17" />
  </>,
);

/** Environment variables and passwords. */
export const KeyRound = /*#__PURE__*/ icon(
  "KeyRound",
  <>
    <circle cx="8.5" cy="15.5" r="4" />
    <path d="M11.4 12.6 19.5 4.5M16.5 7.5l2.2 2.2M14.3 9.7l1.6 1.6" />
    <Dot x={8.5} y={15.5} r={1.4} />
  </>,
);

/** Redirects: two lanes, the new one lit. */
export const ArrowRightLeft = /*#__PURE__*/ icon(
  "ArrowRightLeft",
  <>
    <path className="ic-as" d="M4 8h15M15.5 4.5 19 8l-3.5 3.5" />
    <path d="M20 16H5M8.5 12.5 5 16l3.5 3.5" />
  </>,
);

/** Cron. */
export const Clock = /*#__PURE__*/ icon(
  "Clock",
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
    <Dot x={12} y={12} r={1.3} />
  </>,
);

/** Webhooks: one signal fanned out to two endpoints. */
export const Webhook = /*#__PURE__*/ icon(
  "Webhook",
  <>
    <circle cx="6" cy="17.5" r="2.3" />
    <circle cx="18" cy="17.5" r="2.3" />
    <path d="M10.8 8.7 7.2 15.4M13.2 8.7l3.6 6.7M8.3 17.5h7.4" />
    <Dot x={12} y={6.5} r={2.5} />
  </>,
);

export const GitBranch = /*#__PURE__*/ icon(
  "GitBranch",
  <>
    <circle cx="7" cy="5.5" r="2" />
    <circle cx="7" cy="18.5" r="2" />
    <path d="M7 7.5v9M17 9.2c0 4.6-10 3.2-10 7.3" />
    <Dot x={17} y={7} r={2.2} />
  </>,
);

export const GitCommitHorizontal = /*#__PURE__*/ icon(
  "GitCommitHorizontal",
  <>
    <path d="M3.5 12h5M15.5 12h5" />
    <circle cx="12" cy="12" r="3.5" />
    <Dot x={12} y={12} r={1.3} />
  </>,
);

export const Database = /*#__PURE__*/ icon(
  "Database",
  <>
    <ellipse cx="12" cy="6.5" rx="7" ry="2.8" />
    <path d="M5 6.5v11c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-11" />
    <path d="M5 12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8" />
    <Dot x={16.2} y={17.6} r={1.1} />
  </>,
);

export const Server = /*#__PURE__*/ icon(
  "Server",
  <>
    <rect x="3.5" y="4" width="17" height="7" rx="2" />
    <rect x="3.5" y="13" width="17" height="7" rx="2" />
    <path d="M11 7.5h6M11 16.5h6" />
    <Dot x={7} y={7.5} r={1.1} />
    <Dot x={7} y={16.5} r={1.1} />
  </>,
);

export const HardDrive = /*#__PURE__*/ icon(
  "HardDrive",
  <>
    <rect x="3.5" y="13" width="17" height="6.5" rx="2" />
    <path d="M5.3 13 7.6 6.1A2 2 0 0 1 9.5 4.7h5a2 2 0 0 1 1.9 1.4l2.3 6.9" />
    <Dot x={16.5} y={16.25} r={1.1} />
  </>,
);

export const Cloud = /*#__PURE__*/ icon("Cloud", <path d="M7.5 18.5a4.5 4.5 0 0 1-.7-8.95 6 6 0 0 1 11.5 1.55 3.75 3.75 0 0 1-1.05 7.4z" />);

export const AppWindow = /*#__PURE__*/ icon(
  "AppWindow",
  <>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
    <path d="M3.5 9h17" />
    <Dot x={6.6} y={6.75} r={0.9} />
    <Dot x={9.2} y={6.75} r={0.9} />
  </>,
);

export const Shield = /*#__PURE__*/ icon(
  "Shield",
  <>
    <path d={SHIELD} />
    <Dot x={12} y={11.5} r={1.8} />
  </>,
);

export const ShieldCheck = /*#__PURE__*/ icon(
  "ShieldCheck",
  <>
    <path d={SHIELD} />
    <path className="ic-as" d="M9 12l2 2 4-4" />
  </>,
);

export const Smartphone = /*#__PURE__*/ icon(
  "Smartphone",
  <>
    <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
    <path className="ic-as" d="M10.5 18h3" />
  </>,
);

/** Build: a hammer. */
export const Hammer = /*#__PURE__*/ icon(
  "Hammer",
  <>
    <path d="M11.3 10.3 19.6 18.6" />
    <rect className="ic-as" x="4" y="5.75" width="11" height="5.5" rx="1.5" transform="rotate(-45 9.5 8.5)" />
  </>,
);

export const Mail = /*#__PURE__*/ icon(
  "Mail",
  <>
    <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" />
    <path className="ic-as" d="M4.5 7.5l7.5 5.5 7.5-5.5" />
  </>,
);

export const MailPlus = /*#__PURE__*/ icon(
  "MailPlus",
  <>
    <path d="M20.5 12V8a2.5 2.5 0 0 0-2.5-2.5H6A2.5 2.5 0 0 0 3.5 8v8A2.5 2.5 0 0 0 6 18.5h7" />
    <path d="M4.5 7.5l7.5 5.5 7.5-5.5" />
    <path className="ic-as" d="M18.5 15v6M15.5 18h6" />
  </>,
);

export const BookOpen = /*#__PURE__*/ icon(
  "BookOpen",
  <>
    <path d="M12 7c-1.8-1.5-4.3-2.2-8.5-2.2v13c4.2 0 6.7.7 8.5 2.2 1.8-1.5 4.3-2.2 8.5-2.2v-13c-4.2 0-6.7.7-8.5 2.2zM12 7v13" />
    <path className="ic-a" d="M15.4 5.4v4.8l1.6-1.2 1.6 1.2V5z" />
  </>,
);

export const Keyboard = /*#__PURE__*/ icon(
  "Keyboard",
  <>
    <rect x="2.5" y="6" width="19" height="12" rx="2.5" />
    <Pip x={6.5} y={10} r={0.9} />
    <Pip x={9.8} y={10} r={0.9} />
    <Pip x={13.1} y={10} r={0.9} />
    <Pip x={16.4} y={10} r={0.9} />
    <path className="ic-as" d="M8.5 14h7" />
  </>,
);

export const History = /*#__PURE__*/ icon(
  "History",
  <>
    <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9M4.5 4.5V9H9" />
    <path d="M12 8v4l2.8 1.8" />
    <Dot x={12} y={12} r={1.2} />
  </>,
);

/* ---------- Status ---------------------------------------------------- */

export const Circle = /*#__PURE__*/ icon("Circle", <circle cx="12" cy="12" r="8.5" />);

export const CheckCircle2 = /*#__PURE__*/ icon(
  "CheckCircle2",
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path className="ic-as" d="M8.5 12.2l2.4 2.4 4.8-4.9" />
  </>,
);
export const CircleCheck = CheckCircle2;

export const CircleX = /*#__PURE__*/ icon(
  "CircleX",
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path className="ic-as" d="M9.3 9.3l5.4 5.4M14.7 9.3l-5.4 5.4" />
  </>,
);

export const AlertTriangle = /*#__PURE__*/ icon(
  "AlertTriangle",
  <>
    <path d={TRIANGLE} />
    <path d="M12 9.5v4.3" />
    <Dot x={12} y={17} r={1.1} />
  </>,
);
export const TriangleAlert = AlertTriangle;

/** App down: a heart with a crack through it. */
export const HeartCrack = /*#__PURE__*/ icon(
  "HeartCrack",
  <>
    <path d="M12 19.5s-7.5-4.4-7.5-10A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7.5 2.5c0 5.6-7.5 10-7.5 10z" />
    <path className="ic-as" d="M12.4 7.4 10.6 11l2.8 1.9-1.4 3" />
  </>,
);

/* ---------- Folders and files ---------------------------------------- */

export const FolderPlus = /*#__PURE__*/ icon(
  "FolderPlus",
  <>
    <path d={FOLDER} />
    <path className="ic-as" d="M12 10.5v5.5M9.25 13.25h5.5" />
  </>,
);

export const FolderUp = /*#__PURE__*/ icon(
  "FolderUp",
  <>
    <path d={FOLDER} />
    <path className="ic-as" d="M12 16v-5.5M9.5 13l2.5-2.5 2.5 2.5" />
  </>,
);

export const FolderX = /*#__PURE__*/ icon(
  "FolderX",
  <>
    <path d={FOLDER} />
    <path className="ic-as" d="M10 11.3l4 4M14 11.3l-4 4" />
  </>,
);

export const FolderTree = /*#__PURE__*/ icon(
  "FolderTree",
  <>
    <path d="M5 4v12a1.5 1.5 0 0 0 1.5 1.5H10M5 8.5h5" />
    <rect className="ic-as" x="10" y="5.5" width="10" height="6" rx="1.6" />
    <rect x="10" y="14.5" width="10" height="6" rx="1.6" />
  </>,
);

export const Copy = /*#__PURE__*/ icon(
  "Copy",
  <>
    <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
    <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
  </>,
);

export const Trash2 = /*#__PURE__*/ icon(
  "Trash2",
  <>
    <path d="M4.5 7h15M9.5 7V5.2c0-.7.5-1.2 1.2-1.2h2.6c.7 0 1.2.5 1.2 1.2V7" />
    <path d="M6.5 7l.9 11.4c.1 1.2 1 2.1 2.2 2.1h4.8c1.2 0 2.1-.9 2.2-2.1L17.5 7" />
    <path className="ic-as" d="M10.3 11v5.5M13.7 11v5.5" />
  </>,
);

export const Link2 = /*#__PURE__*/ icon(
  "Link2",
  <>
    <path d="M9.5 16H8a4 4 0 0 1 0-8h1.5M14.5 8H16a4 4 0 0 1 0 8h-1.5" />
    <path className="ic-as" d="M8.5 12h7" />
  </>,
);

export const Upload = /*#__PURE__*/ icon(
  "Upload",
  <>
    <path className="ic-as" d="M12 15.5v-11M7.5 9 12 4.5 16.5 9" />
    <path d="M4.5 15v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3" />
  </>,
);

export const Download = /*#__PURE__*/ icon(
  "Download",
  <>
    <path className="ic-as" d="M12 4.5v11M7.5 11l4.5 4.5 4.5-4.5" />
    <path d="M4.5 15v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3" />
  </>,
);

/* ---------- Lists ------------------------------------------------------ */

export const List = /*#__PURE__*/ icon(
  "List",
  <>
    <path d="M9 6.5h11M9 12h11M9 17.5h11" />
    <Pip x={4.8} y={6.5} />
    <Pip x={4.8} y={12} />
    <Pip x={4.8} y={17.5} />
  </>,
);

export const LayoutGrid = /*#__PURE__*/ icon(
  "LayoutGrid",
  <>
    <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
  </>,
);

export const ListFilter = /*#__PURE__*/ icon("ListFilter", <path d="M4 7h16M7 12h10M10 17h4" />);

export const ListPlus = /*#__PURE__*/ icon(
  "ListPlus",
  <>
    <path d="M4 7h12M4 12h12M4 17h7" />
    <path className="ic-as" d="M17.5 14.5v6M14.5 17.5h6" />
  </>,
);

export const ListChecks = /*#__PURE__*/ icon(
  "ListChecks",
  <>
    <path d="M11.5 7h8.5M11.5 12h8.5M11.5 17h8.5" />
    <path className="ic-as" d="M4 7l1.6 1.6L8.8 5.4M4 12l1.6 1.6 3.2-3.2" />
    <path d="M4.5 17h4" />
  </>,
);

export const ListOrdered = /*#__PURE__*/ icon(
  "ListOrdered",
  <>
    <path d="M10.5 6.5h9.5M10.5 12h9.5M10.5 17.5h9.5" />
    <path className="ic-as" d="M4.8 4.5h1v4.5M4.3 9h3" />
    <path d="M4.3 14.6c.2-.6.7-1 1.4-1 .8 0 1.3.5 1.3 1.2 0 1-2.7 1.9-2.7 3.2h2.8" />
  </>,
);

/* ---------- Plain utility glyphs -------------------------------------- */

export const Plus = /*#__PURE__*/ icon("Plus", <path d="M12 5v14M5 12h14" />);
export const X = /*#__PURE__*/ icon("X", <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />);
export const Check = /*#__PURE__*/ icon("Check", <path d="M5 12.5l4.5 4.5L19 7.5" />);
export const CheckCheck = /*#__PURE__*/ icon("CheckCheck", <path d="M2.5 12.5l4 4L15 8M11.5 16l.5.5L20.5 8" />);
export const ChevronRight = /*#__PURE__*/ icon("ChevronRight", <path d="M9.5 6l6 6-6 6" />);
export const ChevronsUpDown = /*#__PURE__*/ icon("ChevronsUpDown", <path d="M8 9.5l4-4 4 4M8 14.5l4 4 4-4" />);
export const ArrowLeft = /*#__PURE__*/ icon("ArrowLeft", <path d="M19 12H5M11 6l-6 6 6 6" />);
export const ArrowDown = /*#__PURE__*/ icon("ArrowDown", <path d="M12 5v14M6 13l6 6 6-6" />);
export const ArrowUpRight = /*#__PURE__*/ icon("ArrowUpRight", <path d="M7 17 17 7M9 7h8v8" />);
export const ArrowDownRight = /*#__PURE__*/ icon("ArrowDownRight", <path d="M7 7l10 10M17 9v8H9" />);
export const ArrowUpToLine = /*#__PURE__*/ icon("ArrowUpToLine", <path d="M5 4.5h14M12 20V9M7.5 13.5 12 9l4.5 4.5" />);
export const CornerDownLeft = /*#__PURE__*/ icon("CornerDownLeft", <path d="M19 5v6.5a3 3 0 0 1-3 3H5M9 10.5l-4 4 4 4" />);
export const ExternalLink = /*#__PURE__*/ icon(
  "ExternalLink",
  <path d="M13.5 4.5h6v6M19.5 4.5 11 13M17.5 14v3.5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2H10" />,
);
export const Menu = /*#__PURE__*/ icon("Menu", <path d="M4 7h16M4 12h16M4 17h9" />);
export const MoreHorizontal = /*#__PURE__*/ icon(
  "MoreHorizontal",
  <>
    <Pip x={6} y={12} r={1.4} />
    <Pip x={12} y={12} r={1.4} />
    <Pip x={18} y={12} r={1.4} />
  </>,
);
export const Search = /*#__PURE__*/ icon(
  "Search",
  <>
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="M15.3 15.3 20 20" />
    <path className="ic-as" d="M7.6 9.6a3 3 0 0 1 2-2" />
  </>,
);
export const Eye = /*#__PURE__*/ icon(
  "Eye",
  <>
    <path d={EYE} />
    <circle className="ic-a" cx="12" cy="12" r="2.6" />
  </>,
);
export const EyeOff = /*#__PURE__*/ icon(
  "EyeOff",
  <>
    <path d={EYE} />
    <circle className="ic-a" cx="12" cy="12" r="2.6" />
    <path d="M4 4l16 16" />
  </>,
);
export const RefreshCw = /*#__PURE__*/ icon(
  "RefreshCw",
  <path d="M19.5 9A8 8 0 0 0 5.6 7.2L4 9M4 4.5V9h4.5M4.5 15a8 8 0 0 0 13.9 1.8L20 15M20 19.5V15h-4.5" />,
);
export const Repeat = /*#__PURE__*/ icon(
  "Repeat",
  <path d="M4.5 11V9.5a3 3 0 0 1 3-3H19M16 3.5l3 3-3 3M19.5 13v1.5a3 3 0 0 1-3 3H5M8 20.5l-3-3 3-3" />,
);
export const Play = /*#__PURE__*/ icon("Play", <path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l10.3-6.8a.8.8 0 0 0 0-1.4L9.2 4.5a.8.8 0 0 0-1.2.7z" />);
export const Pause = /*#__PURE__*/ icon("Pause", <path d="M8.5 5.5v13M15.5 5.5v13" />);
export const LogOut = /*#__PURE__*/ icon(
  "LogOut",
  <path d="M14.5 4.5H7A2.5 2.5 0 0 0 4.5 7v10A2.5 2.5 0 0 0 7 19.5h7.5M10.5 12h10M17 8.5l3.5 3.5-3.5 3.5" />,
);
export const Monitor = /*#__PURE__*/ icon(
  "Monitor",
  <>
    <rect x="3" y="4.5" width="18" height="12" rx="2.5" />
    <path d="M8.5 20.5h7M12 16.5v4" />
  </>,
);
export const Sun = /*#__PURE__*/ icon(
  "Sun",
  <>
    <circle className="ic-a" cx="12" cy="12" r="3.4" />
    <path d="M18.3 12h2.2M16.45 7.55l1.56-1.56M12 5.7V3.5M7.55 7.55 5.99 5.99M5.7 12H3.5M7.55 16.45l-1.56 1.56M12 18.3v2.2M16.45 16.45l1.56 1.56" />
  </>,
);
export const Moon = /*#__PURE__*/ icon(
  "Moon",
  <>
    <path d="M20 14.2A8 8 0 1 1 9.8 4a6.5 6.5 0 0 0 10.2 10.2z" />
    <Dot x={17.5} y={5.5} r={1.2} />
  </>,
);
export const PanelLeftClose = /*#__PURE__*/ icon(
  "PanelLeftClose",
  <>
    <rect x="3.5" y="4" width="17" height="16" rx="3" />
    <path d="M9.5 4v16M15.5 9.5 13 12l2.5 2.5" />
  </>,
);
export const PanelLeftOpen = /*#__PURE__*/ icon(
  "PanelLeftOpen",
  <>
    <rect x="3.5" y="4" width="17" height="16" rx="3" />
    <path d="M9.5 4v16M13 9.5l2.5 2.5-2.5 2.5" />
  </>,
);
