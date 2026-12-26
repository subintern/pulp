"use client";

import { useId, type CSSProperties, type ReactNode } from "react";
import { ICONS, type IconName } from "./icon-paths";

export function Icon({ name, size = 20, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      dangerouslySetInnerHTML={{ __html: ICONS[name] }}
    />
  );
}

/** Two to four choices on one track; the raised thumb slides to the chosen one. */
export function Segment<T extends string | number>({
  label,
  value,
  options,
  onChange,
  showLabel = true,
}: {
  label: string;
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  showLabel?: boolean;
}) {
  const id = useId();
  const at = options.findIndex((o) => o.value === value); // -1: something typed instead
  return (
    <div role="radiogroup" aria-label={label}>
      {showLabel && <div className="label">{label}</div>}
      <div className="seg" style={{ "--n": options.length, "--at": at } as CSSProperties}>
        {at >= 0 && <span className="seg-thumb" />}
        {options.map((o) => (
          <label key={String(o.value)}>
            <input type="radio" name={id} checked={o.value === value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </div>
  );
}

/** A short list of choices that each need a line of explanation. */
export function Picks<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; title: string; hint?: string; aside?: string }[];
  onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-2.5">
      {options.map((o) => (
        <label key={o.value} className="pick">
          <input type="radio" name={id} checked={o.value === value} onChange={() => onChange(o.value)} />
          <i />
          <span>
            <span className="block text-[15.5px] font-semibold leading-tight">{o.title}</span>
            {o.hint && <span className="mt-0.5 block text-[13.5px] leading-snug text-muted-foreground">{o.hint}</span>}
          </span>
          {o.aside && <span className="text-[13.5px] tabular-nums text-muted-foreground">{o.aside}</span>}
        </label>
      ))}
    </div>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  show,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  show: (v: number) => string;
  onChange: (v: number) => void;
}) {
  const id = useId();
  return (
    <div>
      <div className="label" style={{ marginBottom: 0 }}>
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id}>{show(value)}</output>
      </div>
      <input
        id={id}
        type="range"
        className="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={show(value)}
        style={{ "--p": `${((value - min) / (max - min)) * 100}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: (id: string) => ReactNode; hint?: ReactNode }) {
  const id = useId();
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {children(id)}
      {hint && <p className="mt-2 text-[13.5px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="switch">
      {label}
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="text-[14px] leading-relaxed text-muted-foreground">{children}</p>;
}
