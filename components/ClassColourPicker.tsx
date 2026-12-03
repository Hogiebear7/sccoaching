"use client";

import { CLASS_COLOURS, classTint } from "@/lib/class-details";

// Picks the optional colour of a class: none, the gym's own colour, one of a few ready ones, or any other.
export function ClassColourPicker({ value, onChange, gymColour }: { value: string; onChange: (colour: string) => void; gymColour?: string | null }) {
  const choices = [
    ...(gymColour ? [{ name: "Your gym colour", value: gymColour.toLowerCase() }] : []),
    ...CLASS_COLOURS.filter((c) => c.value !== gymColour?.toLowerCase()),
  ];
  const custom = !!value && !choices.some((c) => c.value === value);
  const swatch = (on: boolean) => `h-9 w-9 shrink-0 rounded-full border border-black/20 ${on ? "outline outline-2 outline-offset-2 outline-primary" : ""}`;

  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 block text-sm font-medium text-foreground">Colour (optional)</legend>
      <div className="flex flex-wrap items-center gap-2.5">
        <button type="button" aria-pressed={!value} onClick={() => onChange("")} className={`h-9 rounded-full border border-border px-3 text-xs font-medium ${!value ? "outline outline-2 outline-offset-2 outline-primary" : ""}`}>
          None
        </button>
        {choices.map((c) => (
          <button key={c.value} type="button" aria-label={c.name} title={c.name} aria-pressed={value === c.value} onClick={() => onChange(c.value)} className={swatch(value === c.value)} style={{ backgroundColor: c.value }} />
        ))}
        <label className={`flex h-9 cursor-pointer items-center gap-2 rounded-full border border-border px-3 text-xs font-medium ${custom ? "outline outline-2 outline-offset-2 outline-primary" : ""}`}>
          Other
          <input type="color" value={value || "#64748b"} onChange={(e) => onChange(e.target.value)} className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0" />
        </label>
      </div>
      <p className="mt-2 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground" style={classTint(value)}>
        {value ? "The class box will be tinted like this." : "No colour: the class box looks as normal."}
      </p>
    </fieldset>
  );
}
