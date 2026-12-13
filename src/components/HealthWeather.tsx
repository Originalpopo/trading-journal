import { CloudRainWind, CloudLightning, Cloud, CloudSun, SunMedium } from "lucide-react";
import { RainWindIcon, LightningIcon, CloudIcon, CloudSunIcon, SunIcon } from "./WeatherIcons";

// Profit factor as weather, worst to best (the icon tells the five apart; the colour says bad, neutral or good); `tier` (1-5) comes from healthTierFromProfitFactor.
const WEATHER = [
  // The one in use is drawn moving (WeatherIcons.tsx); the small ones beside it stay still.
  { Icon: CloudRainWind, Moving: RainWindIcon, title: "PF < 0.5", tone: "text-ink" },
  { Icon: CloudLightning, Moving: LightningIcon, title: "PF 0.5 - 0.79", tone: "text-ink" },
  { Icon: Cloud, Moving: CloudIcon, title: "PF 0.8 - 1.19", tone: "text-ink-muted" },
  { Icon: CloudSun, Moving: CloudSunIcon, title: "PF 1.2 - 1.99", tone: "text-accent" },
  { Icon: SunMedium, Moving: SunIcon, title: "PF >= 2.0", tone: "text-accent" },
];

// For a page's title line: all five with the current one large on a computer, only the current one on a phone.
export default function HealthWeather({ tier }: { tier: number }) {
  return (
    <div className="flex items-center justify-center md:gap-1 h-9 shrink-0">
      {WEATHER.map(({ Icon, Moving, title, tone }, i) => {
        const isCurrent = tier === i + 1;
        const Shown = isCurrent ? Moving : Icon;
        return (
          <div key={title} title={title} className={`${isCurrent ? 'flex' : 'hidden md:flex'} items-center justify-center w-9 h-9 md:w-10 md:h-10 cursor-help`}>
            <Shown className={`transition-all duration-500 hover:scale-110 ${isCurrent ? `w-8 h-8 md:w-10 md:h-10 ${tone} drop-shadow-md` : 'w-4 h-4 text-ink-faint'}`} />
          </div>
        );
      })}
    </div>
  );
}
