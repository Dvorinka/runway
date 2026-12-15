// Repo docs rendered on GitHub — target for settings-card "Learn more" links.
export const DOCS = "https://github.com/Dvorinka/runway/blob/main/docs";

export const inputCls =
  "w-full rounded-control border border-border bg-card px-3 py-2 font-mono text-[12.5px] placeholder:text-faint hover:border-rule-strong focus:border-brand/70 focus:outline-none focus:ring-3 focus:ring-brand/15";

export function Err({ msg }: { msg: string }) {
  return msg ? <p className="mt-2 text-[13px] text-stop">{msg}</p> : null;
}
