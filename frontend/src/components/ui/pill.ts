/**
 * One pill style for every segmented control and filter tab: rounded-full options in a
 * rounded-full track. Unselected options get a light brand tint on hover; the selected one is
 * solid brand blue and doesn't change on hover. 150 ms colour transition, visible focus ring.
 */
export const PILL_TRACK =
  'inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full border border-gray-200 bg-white p-1 [scrollbar-width:none]';

export function pillOption(selected: boolean): string {
  return `inline-flex min-h-9 max-md:min-h-11 max-md:min-w-11 shrink-0 cursor-pointer items-center max-md:justify-center gap-1.5 rounded-full px-2.5 text-sm font-semibold sm:px-3.5 whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
    selected ? 'bg-brand-600 text-white' : 'text-gray-600 hover:bg-brand-50 hover:text-brand-700'
  }`;
}
