import { Button } from "@/components/ui";
import { Link } from "react-router-dom";

/** 404: a runway with its lamp off. */
export default function NotFound() {
  return (
    <div className="page-enter mx-auto flex min-h-[72vh] max-w-[1100px] flex-col items-center justify-center px-4 text-center">
      <svg viewBox="20 20 216 200" className="mb-8 w-40 fill-(--rw-rule-strong)" aria-hidden>
        <path d="M66 216.4A108 108 0 1 1 190 216.4L135 74H121Z" />
      </svg>
      <h1 className="title-condensed text-[28px] leading-tight">Page not found</h1>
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
