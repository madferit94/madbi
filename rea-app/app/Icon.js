// One line-icon set for the whole app: 16px box, 1.6 stroke, the colour of the text around it.
const PATHS = {
  search: <><circle cx="10" cy="10" r="6.5"/><path d="m15 15 5.5 5.5"/></>,
  compass: <><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/></>,
  layers: <><path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/></>,
  pencil: <><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></>,
  'chevron-down': <path d="m6 9 6 6 6-6"/>,
  'chevron-right': <path d="m9 6 6 6-6 6"/>,
  'arrow-up': <path d="M12 19V5m-6 6 6-6 6 6"/>,
  'arrow-down': <path d="M12 5v14m-6-6 6 6 6-6"/>,
  x: <path d="M6 6l12 12M18 6 6 18"/>,
  undo: <><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></>,
  check: <path d="m5 12 5 5 9-10"/>,
  stop: <rect x="7" y="7" width="10" height="10" rx="1.5"/>,
};
export default function Icon({name, size = 16}) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{PATHS[name]}</svg>;
}
