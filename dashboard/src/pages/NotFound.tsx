import { MARK } from "@/components/brand";
import { Button } from "@/components/ui";
import { Link } from "react-router-dom";

/** 404: the mark with its lamp off. */
export default function NotFound() {
  return (
    <div className="page-enter mx-auto flex min-h-[72vh] flex-col items-center justify-center px-4 text-center">
      <svg viewBox="20 20 216 216" className="mb-7 w-20 fill-(--rw-rule-strong)" aria-hidden>
        <path d={MARK} />
      </svg>
      <h1 className="page-title text-[24px] leading-8">Page not found</h1>
      <p className="mt-1 max-w-sm text-[14px] text-muted-foreground">The page doesn't exist, or it moved.</p>
      <Link to="/" className="mt-6">
        <Button>Go to projects</Button>
      </Link>
    </div>
  );
}
