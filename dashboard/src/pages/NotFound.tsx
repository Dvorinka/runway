import { Button } from "@/components/ui";
import { Link } from "react-router-dom";

/** 404, painted like a runway designator at the threshold. */
export default function NotFound() {
  return (
    <div className="page-enter mx-auto flex min-h-[72vh] max-w-[1100px] flex-col items-center justify-center px-4 text-center">
      <div className="asphalt relative mb-8 w-full max-w-md overflow-hidden rounded-panel px-6 pb-6 pt-8" aria-hidden>
        <div className="absolute inset-x-6 top-3 h-3 bg-[repeating-linear-gradient(90deg,rgb(255_255_255/0.55)_0_10px,transparent_10px_18px)]" />
        <p className="designator text-[96px] leading-none text-[#e9edf2]">404</p>
        <div className="mx-auto mt-5 h-16 w-[3px] bg-[repeating-linear-gradient(180deg,rgb(255_255_255/0.4)_0_12px,transparent_12px_22px)]" />
        <div className="mt-4 flex justify-between">
          {Array.from({ length: 9 }, (_, i) => (
            <span key={i} className="lamp lamp-off" style={{ width: 7, height: 7 }} />
          ))}
        </div>
      </div>
      <h1 className="title-condensed text-[28px] leading-tight">Nothing on this runway</h1>
      <p className="mt-2 max-w-sm text-[14px] text-muted-foreground">The page doesn't exist, or it moved.</p>
      <div className="mt-6 flex gap-2">
        <Link to="/">
          <Button variant="outline">Overview</Button>
        </Link>
        <Link to="/projects">
          <Button>Projects</Button>
        </Link>
      </div>
    </div>
  );
}
