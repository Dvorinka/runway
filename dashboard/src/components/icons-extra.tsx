// Airfield icons used by lazy pages and secondary cards. Kept separate
// from the shell icon module so initial loads do not parse every glyph.
import { icon, Dot, Pip, FOLDER, SHIELD, EYE } from "./icons-base";
import { AlertTriangle } from "./icons";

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

export const SlidersHorizontal = /*#__PURE__*/ icon(
  "SlidersHorizontal",
  <>
    <path d="M4 7h6M14 7h6M4 12h10M18 12h2M4 17h3M11 17h9" />
    <circle cx="12" cy="7" r="2" />
    <circle className="ic-a" cx="16" cy="12" r="2.1" />
    <circle cx="9" cy="17" r="2" />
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

export const History = /*#__PURE__*/ icon(
  "History",
  <>
    <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9M4.5 4.5V9H9" />
    <path d="M12 8v4l2.8 1.8" />
    <Dot x={12} y={12} r={1.2} />
  </>,
);

/* ---------- Status ---------------------------------------------------- */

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

export const TriangleAlert = AlertTriangle;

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

export const CheckCheck = /*#__PURE__*/ icon("CheckCheck", <path d="M2.5 12.5l4 4L15 8M11.5 16l.5.5L20.5 8" />);

export const ArrowDown = /*#__PURE__*/ icon("ArrowDown", <path d="M12 5v14M6 13l6 6 6-6" />);

export const ArrowDownRight = /*#__PURE__*/ icon("ArrowDownRight", <path d="M7 7l10 10M17 9v8H9" />);

export const ArrowUpToLine = /*#__PURE__*/ icon("ArrowUpToLine", <path d="M5 4.5h14M12 20V9M7.5 13.5 12 9l4.5 4.5" />);

export const CornerDownLeft = /*#__PURE__*/ icon("CornerDownLeft", <path d="M19 5v6.5a3 3 0 0 1-3 3H5M9 10.5l-4 4 4 4" />);

export const ExternalLink = /*#__PURE__*/ icon(
  "ExternalLink",
  <path d="M13.5 4.5h6v6M19.5 4.5 11 13M17.5 14v3.5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2H10" />,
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
