// Small inline icons (24px outline). aria-hidden: always paired with visible text.
import type { SVGProps } from 'react';

function Icon({ d, ...props }: SVGProps<SVGSVGElement> & { d: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-5 shrink-0"
      {...props}
    >
      <path d={d} />
    </svg>
  );
}

type P = SVGProps<SVGSVGElement>;
export const HomeIcon = (p: P) => <Icon d="M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10" {...p} />;
export const InboxIcon = (p: P) => <Icon d="M4 13h4l2 3h4l2-3h4M4 13l2-8h12l2 8v6H4z" {...p} />;
export const UsersIcon = (p: P) => (
  <Icon
    d="M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6M22 19v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8"
    {...p}
  />
);
export const UploadIcon = (p: P) => <Icon d="M12 16V4m0 0L7 9m5-5 5 5M4 16v4h16v-4" {...p} />;
export const SettingsIcon = (p: P) => (
  <Icon
    d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
    {...p}
  />
);
export const CalendarIcon = (p: P) => (
  <Icon
    d="M8 3v4m8-4v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"
    {...p}
  />
);
export const UserIcon = (p: P) => (
  <Icon d="M20 21v-1a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v1M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8" {...p} />
);
export const MenuIcon = (p: P) => <Icon d="M4 6h16M4 12h16M4 18h16" {...p} />;
export const CloseIcon = (p: P) => <Icon d="M6 6l12 12M18 6 6 18" {...p} />;
export const LogoutIcon = (p: P) => (
  <Icon d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3" {...p} />
);
export const PhoneIcon = (p: P) => (
  <Icon
    d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"
    {...p}
  />
);
export const ChatIcon = (p: P) => (
  <Icon d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L3 21l2.1-5.6A8.4 8.4 0 1 1 21 11.5z" {...p} />
);
export const SearchIcon = (p: P) => (
  <Icon d="M21 21l-4.3-4.3M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z" {...p} />
);
export const PlusIcon = (p: P) => <Icon d="M12 5v14M5 12h14" {...p} />;
export const ArrowLeftIcon = (p: P) => <Icon d="M19 12H5m0 0 7 7m-7-7 7-7" {...p} />;
export const BellIcon = (p: P) => (
  <Icon d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" {...p} />
);
export const ClockIcon = (p: P) => (
  <Icon d="M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" {...p} />
);
export const ChevronLeftIcon = (p: P) => <Icon d="M15 18l-6-6 6-6" {...p} />;
export const ChevronRightIcon = (p: P) => <Icon d="M9 18l6-6-6-6" {...p} />;
export const ChevronDownIcon = (p: P) => <Icon d="M6 9l6 6 6-6" {...p} />;
export const SidebarIcon = (p: P) => (
  <Icon d="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM9 5v14" {...p} />
);
export const FilterIcon = (p: P) => <Icon d="M3 5h18M6 12h12M10 19h4" {...p} />;
export const MailIcon = (p: P) => <Icon d="M4 6h16v12H4zM4 7l8 6 8-6" {...p} />;
export const CheckCircleIcon = (p: P) => (
  <Icon d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 12.5l2.5 2.5 4.5-5" {...p} />
);
export const DownloadIcon = (p: P) => <Icon d="M12 4v12m0 0-5-5m5 5 5-5M4 20h16" {...p} />;
export const ExternalIcon = (p: P) => <Icon d="M14 4h6v6M20 4l-9 9M18 14v5H5V6h5" {...p} />;
