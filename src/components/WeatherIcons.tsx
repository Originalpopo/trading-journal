import { useId } from "react";

// The five weather icons of HealthWeather, drawn from the same Lucide lines, that move gently on a loop: the one
// in use in the title line is shown with these (2026-12-13, to give the page some life). The motions are in
// globals.css ("Weather icons"); they stop when the device asks for reduced motion. Colour is currentColor.

const svgProps = {
  xmlns: "http://www.w3.org/2000/svg",
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  overflow: "visible",
  "aria-hidden": true,
};

type IconProps = { className?: string };

// Rain driven by the wind, falling slant in turn; the cloud sways.
export function RainWindIcon({ className }: IconProps) {
  return (
    <svg {...svgProps} className={className}>
      <path className="wx1-cloud" d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
      <path className="wx1-drop" style={{ animationDelay: "0s" }} d="m9 13-3 7" />
      <path className="wx1-drop" style={{ animationDelay: "-0.53s" }} d="m17 13-3 7" />
      <path className="wx1-drop" style={{ animationDelay: "-1.07s" }} d="m9.2 22 3-7" />
    </svg>
  );
}

// The bolt dim, flashing twice every 3s; the cloud bobs.
export function LightningIcon({ className }: IconProps) {
  return (
    <svg {...svgProps} className={className}>
      <path className="wx2-cloud" d="M6 16.326A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.973" />
      <path className="wx2-bolt" d="m13 12-3 5h4l-3 5" />
    </svg>
  );
}

// A cloud drifting and breathing.
export function CloudIcon({ className }: IconProps) {
  return (
    <svg {...svgProps} className={className}>
      <path className="wx3-cloud" d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
    </svg>
  );
}

// The sun, a whole circle and eight rays, rises from behind the cloud and sinks back while its rays turn; a mask
// hides it under the cloud (with a gap round it) and below the cloud's top, so only what peeks out shows.
const SMALL_CLOUD = "M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z";
export function CloudSunIcon({ className }: IconProps) {
  const mask = `wx4-mask-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg {...svgProps} className={className}>
      <defs>
        <mask id={mask} maskUnits="userSpaceOnUse" x="-2" y="-2" width="28" height="28">
          <rect x="-2" y="-2" width="28" height="16" fill="#fff" stroke="none" />
          <path d={SMALL_CLOUD} fill="#000" stroke="#000" strokeWidth={4.5} />
        </mask>
      </defs>
      <g mask={`url(#${mask})`}>
        <g className="wx4-sun">
          <circle cx="12" cy="12" r="4" />
          <g className="wx4-rays">
            {[0, 45, 90, 135, 180, 225, 270, 315].map(a => <path key={a} d="M12 2v2" transform={`rotate(${a} 12 12)`} />)}
          </g>
        </g>
      </g>
      <path d={SMALL_CLOUD} />
    </svg>
  );
}

// The rays turn slowly round a still sun and shimmer one after another.
const SUN_RAYS = ["M12 3v1", "m18.364 5.636-.707.707", "M20 12h1", "m17.657 17.657.707.707", "M12 20v1", "m6.343 17.657-.707.707", "M3 12h1", "m5.636 5.636.707.707"];
export function SunIcon({ className }: IconProps) {
  return (
    <svg {...svgProps} className={className}>
      <circle cx="12" cy="12" r="4" />
      <g className="wx5-rays">
        {SUN_RAYS.map((d, i) => <path key={d} className="wx5-ray" style={{ animationDelay: `-${i * 0.375}s` }} d={d} />)}
      </g>
    </svg>
  );
}
