// The app's icons: Lucide (lucide-react, ISC licence), imported one by one so only the icons
// used reach the bundle. Every screen imports from here, never from lucide-react directly, so
// the look (24px grid, 1.75 stroke, 20px default size) stays the same everywhere.
// Icons are decorative (aria-hidden): each one sits next to visible text, or the control that
// holds it has its own aria-label.
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Ban,
  BarChart3,
  Briefcase,
  Bell,
  Building2,
  CalendarCheck,
  CalendarClock,
  Calendar,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  CircleCheck,
  CircleX,
  Clock,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  GraduationCap,
  Funnel,
  Hourglass,
  House,
  Inbox,
  KeyRound,
  Landmark,
  ListChecks,
  LogOut,
  type LucideIcon,
  type LucideProps,
  Mail,
  MailCheck,
  Menu,
  Monitor,
  MessageCircle,
  PanelLeft,
  Pencil,
  Phone,
  PhoneCall,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Shuffle,
  StickyNote,
  Trash2,
  TriangleAlert,
  Umbrella,
  Trophy,
  Upload,
  User,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react';

export type IconProps = LucideProps;

function icon(Lucide: LucideIcon, name: string) {
  const Icon = ({ className = 'size-5 shrink-0', ...props }: IconProps) => (
    <Lucide aria-hidden="true" strokeWidth={1.75} className={className} {...props} />
  );
  Icon.displayName = name;
  return Icon;
}

// Navigation and layout
export const HomeIcon = icon(House, 'HomeIcon');
export const ChartIcon = icon(BarChart3, 'ChartIcon');
export const InboxIcon = icon(Inbox, 'InboxIcon');
export const UsersIcon = icon(Users, 'UsersIcon');
export const UploadIcon = icon(Upload, 'UploadIcon');
export const SettingsIcon = icon(Settings, 'SettingsIcon');
export const CalendarIcon = icon(Calendar, 'CalendarIcon');
export const UserIcon = icon(User, 'UserIcon');
export const MenuIcon = icon(Menu, 'MenuIcon');
export const CloseIcon = icon(X, 'CloseIcon');
export const LogoutIcon = icon(LogOut, 'LogoutIcon');
export const SidebarIcon = icon(PanelLeft, 'SidebarIcon');
export const ArrowLeftIcon = icon(ArrowLeft, 'ArrowLeftIcon');
export const ArrowRightIcon = icon(ArrowRight, 'ArrowRightIcon');
export const EyeIcon = icon(Eye, 'EyeIcon');
export const EyeOffIcon = icon(EyeOff, 'EyeOffIcon');
export const ChevronLeftIcon = icon(ChevronLeft, 'ChevronLeftIcon');
export const ChevronRightIcon = icon(ChevronRight, 'ChevronRightIcon');
export const ChevronDownIcon = icon(ChevronDown, 'ChevronDownIcon');
export const ChevronsUpDownIcon = icon(ChevronsUpDown, 'ChevronsUpDownIcon');
export const ExternalIcon = icon(ExternalLink, 'ExternalIcon');
export const BuildingIcon = icon(Building2, 'BuildingIcon');

// Actions
export const SearchIcon = icon(Search, 'SearchIcon');
export const PlusIcon = icon(Plus, 'PlusIcon');
export const FilterIcon = icon(Funnel, 'FilterIcon');
export const DownloadIcon = icon(Download, 'DownloadIcon');
export const SaveIcon = icon(Save, 'SaveIcon');
export const EditIcon = icon(Pencil, 'EditIcon');
export const TrashIcon = icon(Trash2, 'TrashIcon');
export const UndoIcon = icon(RotateCcw, 'UndoIcon');
export const UserPlusIcon = icon(UserPlus, 'UserPlusIcon');
export const UserOffIcon = icon(UserX, 'UserOffIcon');
export const ReassignIcon = icon(Shuffle, 'ReassignIcon');
export const ReadAllIcon = icon(CheckCheck, 'ReadAllIcon');
export const KeyIcon = icon(KeyRound, 'KeyIcon');
export const BanIcon = icon(Ban, 'BanIcon');
export const ShieldIcon = icon(ShieldCheck, 'ShieldIcon');
export const ComputerIcon = icon(Monitor, 'ComputerIcon');
export const MobileIcon = icon(Smartphone, 'MobileIcon');
export const SpreadsheetIcon = icon(FileSpreadsheet, 'SpreadsheetIcon');
export const ListIcon = icon(ListChecks, 'ListIcon');

// Contact and lead work
export const PhoneIcon = icon(Phone, 'PhoneIcon');
export const CallIcon = icon(PhoneCall, 'CallIcon');
export const ChatIcon = icon(MessageCircle, 'ChatIcon');
export const MailIcon = icon(Mail, 'MailIcon');
export const NoteIcon = icon(StickyNote, 'NoteIcon');
export const FollowUpIcon = icon(CalendarClock, 'FollowUpIcon');
export const DoneIcon = icon(CalendarCheck, 'DoneIcon');
export const ActivityIcon = icon(Activity, 'ActivityIcon');

// Status
export const BellIcon = icon(Bell, 'BellIcon');
export const ClockIcon = icon(Clock, 'ClockIcon');
export const StaleIcon = icon(Hourglass, 'StaleIcon');
export const CheckCircleIcon = icon(CircleCheck, 'CheckCircleIcon');
export const LostIcon = icon(CircleX, 'LostIcon');
export const WonIcon = icon(Trophy, 'WonIcon');
export const WarningIcon = icon(TriangleAlert, 'WarningIcon');

// Signup: industries and the email / approval steps
export const RealEstateIcon = icon(Building2, 'RealEstateIcon');
export const EducationIcon = icon(GraduationCap, 'EducationIcon');
export const InsuranceIcon = icon(Umbrella, 'InsuranceIcon');
export const FinanceIcon = icon(Landmark, 'FinanceIcon');
export const BriefcaseIcon = icon(Briefcase, 'BriefcaseIcon');
export const MailCheckIcon = icon(MailCheck, 'MailCheckIcon');
