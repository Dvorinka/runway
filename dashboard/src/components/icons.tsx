// Airfield icons used by the shell and common primitives. Page-only
// icons live in components/icons-extra.tsx.
import { icon, Dot, Pip, TRIANGLE, GEAR } from "./icons-base";
export type { IconProps, Icon } from "./icons-base";

export const Rocket = /*#__PURE__*/ icon(
  "Rocket",
  <>
    <path d="M2.5 19.5H9Q16 19.5 19.5 5" />
    <path d="M15.6 7.9 19.5 5l2.1 4.3" />
    <Dot x={9} y={19.5} r={2.3} />
  </>,
);

export const LayoutDashboard = /*#__PURE__*/ icon(
  "LayoutDashboard",
  <>
    <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
    <Dot x={17} y={17} r={2.75} />
  </>,
);

export const FolderKanban = /*#__PURE__*/ icon(
  "FolderKanban",
  <>
    <path d="M2.5 20h19" />
    <path d="M4 20v-8.5a8 7 0 0 1 16 0V20" />
    <path d="M8.5 20v-5h7v5" />
    <Dot x={12} y={11} r={1.5} />
  </>,
);

export const ScrollText = /*#__PURE__*/ icon(
  "ScrollText",
  <>
    <rect x="5" y="3.5" width="14" height="17" rx="2.5" />
    <path d="M8.5 8h7M8.5 11.5h7M8.5 15h3.5" />
    <Dot x={15.5} y={15} r={1.5} />
  </>,
);

export const PieChart = /*#__PURE__*/ icon(
  "PieChart",
  <>
    <path d="M19 13A8 8 0 1 1 11 5" />
    <path d="M11 5v8h8" />
    <path className="ic-a" d="M13 3.5A7.5 7.5 0 0 1 20.5 11H13z" />
  </>,
);

export const BarChart3 = /*#__PURE__*/ icon(
  "BarChart3",
  <>
    <path d="M3.5 3.5v14a3 3 0 0 0 3 3h14" />
    <path d="M7.5 15l3.5-4 3 2.5 4-5.5" />
    <Dot x={18} y={8} r={1.9} />
  </>,
);

export const Gauge = /*#__PURE__*/ icon(
  "Gauge",
  <>
    <path d="M4.5 17.5a8.5 8.5 0 1 1 15 0" />
    <path className="ic-as" d="M12 13.5l3.5-4" />
    <path d="M12 5.5v1.3M6.4 8l.9.9M17.6 8l-.9.9" />
    <Dot x={12} y={13.5} r={1.7} />
  </>,
);

export const Bell = /*#__PURE__*/ icon(
  "Bell",
  <>
    <path d="M12 3.5v1.5" />
    <path d="M6.5 16v-5a5.5 5.5 0 0 1 11 0v5l1.5 2h-14z" />
    <Dot x={12} y={20.6} r={1.5} />
  </>,
);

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

export const Settings = /*#__PURE__*/ icon(
  "Settings",
  <>
    <path d={GEAR} />
    <Dot x={12} y={12} r={2.6} />
  </>,
);

export const SquareTerminal = /*#__PURE__*/ icon(
  "SquareTerminal",
  <>
    <rect x="3.5" y="4" width="17" height="16" rx="3" />
    <path d="M7.5 9l3 3-3 3" />
    <path className="ic-as" d="M12.5 15h4" />
  </>,
);

export const Globe = /*#__PURE__*/ icon(
  "Globe",
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 3.5c-2.5 2.3-3.6 5.2-3.6 8.5s1.1 6.2 3.6 8.5c2.5-2.3 3.6-5.2 3.6-8.5S14.5 5.8 12 3.5z" />
    <path className="ic-as" d="M3.5 12h17" />
  </>,
);

export const KeyRound = /*#__PURE__*/ icon(
  "KeyRound",
  <>
    <circle cx="8.5" cy="15.5" r="4" />
    <path d="M11.4 12.6 19.5 4.5M16.5 7.5l2.2 2.2M14.3 9.7l1.6 1.6" />
    <Dot x={8.5} y={15.5} r={1.4} />
  </>,
);

export const ArrowRightLeft = /*#__PURE__*/ icon(
  "ArrowRightLeft",
  <>
    <path className="ic-as" d="M4 8h15M15.5 4.5 19 8l-3.5 3.5" />
    <path d="M20 16H5M8.5 12.5 5 16l3.5 3.5" />
  </>,
);

export const Clock = /*#__PURE__*/ icon(
  "Clock",
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
    <Dot x={12} y={12} r={1.3} />
  </>,
);

export const Webhook = /*#__PURE__*/ icon(
  "Webhook",
  <>
    <circle cx="6" cy="17.5" r="2.3" />
    <circle cx="18" cy="17.5" r="2.3" />
    <path d="M10.8 8.7 7.2 15.4M13.2 8.7l3.6 6.7M8.3 17.5h7.4" />
    <Dot x={12} y={6.5} r={2.5} />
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

export const AlertTriangle = /*#__PURE__*/ icon(
  "AlertTriangle",
  <>
    <path d={TRIANGLE} />
    <path d="M12 9.5v4.3" />
    <Dot x={12} y={17} r={1.1} />
  </>,
);

export const Copy = /*#__PURE__*/ icon(
  "Copy",
  <>
    <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
    <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
  </>,
);

export const Plus = /*#__PURE__*/ icon("Plus", <path d="M12 5v14M5 12h14" />);

export const X = /*#__PURE__*/ icon("X", <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />);

export const Check = /*#__PURE__*/ icon("Check", <path d="M5 12.5l4.5 4.5L19 7.5" />);

export const ChevronRight = /*#__PURE__*/ icon("ChevronRight", <path d="M9.5 6l6 6-6 6" />);

export const ChevronsUpDown = /*#__PURE__*/ icon("ChevronsUpDown", <path d="M8 9.5l4-4 4 4M8 14.5l4 4 4-4" />);

export const ArrowLeft = /*#__PURE__*/ icon("ArrowLeft", <path d="M19 12H5M11 6l-6 6 6 6" />);

export const ArrowUpRight = /*#__PURE__*/ icon("ArrowUpRight", <path d="M7 17 17 7M9 7h8v8" />);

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
