import type { SVGProps } from "react";

/** Agent Alcove's mark: an arch with a dot. Original artwork, not T3 Tools' wordmark. */
export function AppMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M6 20V11.5a6 6 0 0 1 12 0V20" />
      <path d="M3.5 20h17" />
      <circle cx="12" cy="14.6" r="2" fill="currentColor" stroke="none" />
    </svg>
  );
}
