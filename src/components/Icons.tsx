import type { SVGProps } from 'react';
import type { WeatherCondition } from '../../shared/types';

/** Eigene Linien-Icons im Stil analoger Anzeigetafeln (24er Raster, 1.6px Strich). */

type IconProps = SVGProps<SVGSVGElement> & { title?: string };

function Svg({ title, children, ...rest }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="square"
      strokeLinejoin="miter"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      {children}
    </svg>
  );
}

const cloud = <path d="M6.5 18h11a3.5 3.5 0 0 0 .4-7A5.5 5.5 0 0 0 7.3 9.6 4.2 4.2 0 0 0 6.5 18Z" />;
const cloudHigh = <path d="M6.5 14.5h11a3.2 3.2 0 0 0 .3-6.4A5 5 0 0 0 7.4 6.8a3.9 3.9 0 0 0-.9 7.7Z" />;

export function WeatherIcon({ condition, isDay = true, ...rest }: IconProps & { condition: WeatherCondition; isDay?: boolean }) {
  switch (condition) {
    case 'clear':
      return isDay ? (
        <Svg {...rest}>
          <circle cx="12" cy="12" r="4.2" />
          <path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" />
        </Svg>
      ) : (
        <Svg {...rest}>
          <path d="M15.5 3.8A8.3 8.3 0 1 0 20.2 15a6.6 6.6 0 0 1-4.7-11.2Z" />
        </Svg>
      );
    case 'partly':
      return (
        <Svg {...rest}>
          {isDay ? (
            <path d="M8.5 3v1.8M3 8.5h1.8M4.6 4.6l1.3 1.3M12.4 4.6l-1.3 1.3M5.6 11.3a3.6 3.6 0 1 1 6.4-3.5" />
          ) : (
            <path d="M9.8 2.8a5.4 5.4 0 1 0 3 8" />
          )}
          <path d="M8 20h9.5a3.2 3.2 0 0 0 .3-6.4 5 5 0 0 0-9.4-1.3A3.9 3.9 0 0 0 8 20Z" />
        </Svg>
      );
    case 'cloudy':
      return (
        <Svg {...rest}>
          <path d="M4.5 9.5a4 4 0 0 1 7-2.3" />
          {cloud}
        </Svg>
      );
    case 'fog':
      return (
        <Svg {...rest}>
          {cloudHigh}
          <path d="M3 17.5h13M7 20.5h14M3 14.5h3" />
        </Svg>
      );
    case 'drizzle':
      return (
        <Svg {...rest}>
          {cloudHigh}
          <path d="M8 18v.6M12 19.5v.6M16 18v.6M10 21.5v.6M14 21.5v.6" />
        </Svg>
      );
    case 'rain':
      return (
        <Svg {...rest}>
          {cloudHigh}
          <path d="M8.5 17l-1 3.5M12.5 17l-1 3.5M16.5 17l-1 3.5" />
        </Svg>
      );
    case 'sleet':
      return (
        <Svg {...rest}>
          {cloudHigh}
          <path d="M8.5 17l-1 3.5M15.5 17l-1 3.5" />
          <path d="M12 18.2v3M10.7 19.7h2.6" />
        </Svg>
      );
    case 'snow':
      return <SnowflakeIcon {...rest} />;
    case 'storm':
      return (
        <Svg {...rest}>
          {cloudHigh}
          <path d="M12.8 15.5l-2.6 3.6h3.2l-2.4 3.4" />
        </Svg>
      );
  }
}

export function SnowflakeIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 2.5v19M3.8 7.25l16.4 9.5M3.8 16.75l16.4-9.5" />
      <path d="M9.6 3.9 12 6.2l2.4-2.3M9.6 20.1 12 17.8l2.4 2.3M4 10.4l3.2.9-.8-3.2M20 13.6l-3.2-.9.8 3.2M4 13.6l3.2-.9-.8 3.2M20 10.4l-3.2.9.8-3.2" />
    </Svg>
  );
}

export function WarningIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3 2.5 20h19L12 3Z" />
      <path d="M12 9.5v5M12 16.8v.6" />
    </Svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 3.5v4.2h-4.2" />
    </Svg>
  );
}

/** Würfel: 3D-Welt an/aus. */
export function CubeIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 2.8 20 7.2v9.6L12 21.2 4 16.8V7.2Z" />
      <path d="M4 7.2 12 11.6 20 7.2M12 11.6v9.6" />
    </Svg>
  );
}

export function PowerIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 2.8v8.4" />
      <path d="M7 5.6a7.6 7.6 0 1 0 10 0" />
    </Svg>
  );
}

export function KeyIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="8" cy="12" r="3.6" />
      <path d="M11.6 12H21" />
      <path d="M17.5 12v3.2M20.6 12v2.4" />
    </Svg>
  );
}

export function SunMoonIcon({ mode, ...props }: IconProps & { mode: 'day' | 'night' }) {
  return mode === 'day' ? (
    <Svg {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
    </Svg>
  ) : (
    <Svg {...props}>
      <path d="M15.5 3.8A8.3 8.3 0 1 0 20.2 15a6.6 6.6 0 0 1-4.7-11.2Z" />
    </Svg>
  );
}

export function ClockIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5.2l3.4 2" />
    </Svg>
  );
}

/** Wortmarke: schräges Parallelogramm mit Horizontlinie – eigenes Zeichen. */
export function BrandMark(props: IconProps) {
  return (
    <svg viewBox="0 0 40 24" width="2.5em" height="1.5em" aria-hidden="true" {...props}>
      <path d="M8 1h31l-7 22H1L8 1Z" fill="var(--c-amber)" />
      <path d="M6.2 13.5h27.6" stroke="var(--c-bg)" strokeWidth="2.2" />
      <path d="M8.6 18.5h21.2" stroke="var(--c-bg)" strokeWidth="1.2" />
      <circle cx="22" cy="8.4" r="3.4" fill="var(--c-bg)" />
    </svg>
  );
}

export function DropIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3.2c3 4 5.6 7.3 5.6 10.3a5.6 5.6 0 0 1-11.2 0c0-3 2.6-6.3 5.6-10.3Z" />
    </Svg>
  );
}

export function WaveIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.5 8.5c1.6 0 1.6-1.6 3.2-1.6s1.6 1.6 3.2 1.6 1.6-1.6 3.2-1.6 1.6 1.6 3.2 1.6 1.6-1.6 3.2-1.6 1.6 1.6 3 1.6" />
      <path d="M2.5 13.5c1.6 0 1.6-1.6 3.2-1.6s1.6 1.6 3.2 1.6 1.6-1.6 3.2-1.6 1.6 1.6 3.2 1.6 1.6-1.6 3.2-1.6 1.6 1.6 3 1.6" />
      <path d="M2.5 18.5c1.6 0 1.6-1.6 3.2-1.6s1.6 1.6 3.2 1.6 1.6-1.6 3.2-1.6 1.6 1.6 3.2 1.6 1.6-1.6 3.2-1.6 1.6 1.6 3 1.6" />
    </Svg>
  );
}

// ── Social: Plattform-Zeichen und Kennzahlen, gleiche Linienführung wie oben ──

/** Instagram als Linienzeichen: Kamerakörper, Linse, Sucherpunkt. */
export function InstagramIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
      <circle cx="12" cy="12" r="3.9" />
      <circle cx="17.1" cy="6.9" r="1.1" fill="currentColor" stroke="none" />
    </Svg>
  );
}

/** TikTok als Linienzeichen: Note mit Fähnchen, darunter ein leiser Versatz als Echo des Originals. */
export function TikTokIcon(props: IconProps) {
  const note = (
    <>
      <path d="M13.4 3.5v11.3a3.7 3.7 0 1 1-3.7-3.7" />
      <path d="M13.4 3.5c.5 2.7 2.5 4.6 5.1 4.8" />
    </>
  );
  return (
    <Svg {...props} strokeLinecap="round" strokeLinejoin="round">
      <g opacity="0.35" transform="translate(1 0.8)">
        {note}
      </g>
      <g>{note}</g>
    </Svg>
  );
}

/** Follower: zwei Personen, die vordere vollständig. */
export function FollowersIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="9.5" cy="8.3" r="3.3" />
      <path d="M3.5 19.5v-.8a6 6 0 0 1 12 0v.8" />
      <path d="M15.6 5.2a3.3 3.3 0 0 1 0 6.3" />
      <path d="M18.2 13.6a6 6 0 0 1 2.3 4.9v1" />
    </Svg>
  );
}

/** Likes: Herz. */
export function HeartIcon(props: IconProps) {
  return (
    <Svg {...props} strokeLinejoin="round">
      <path d="M12 19.8S4.2 15.2 4.2 9.6A4.1 4.1 0 0 1 12 7.4a4.1 4.1 0 0 1 7.8 2.2c0 5.6-7.8 10.2-7.8 10.2Z" />
    </Svg>
  );
}
