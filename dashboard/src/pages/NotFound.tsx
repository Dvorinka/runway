import { RunwaySplit } from "@/components/RunwaySplit";
import { Button, Page } from "@/components/ui";
import { Link, useLocation } from "react-router-dom";

/** 404: a runway with nothing on it. */
export default function NotFound() {
  const { pathname } = useLocation();
  return (
    <Page>
      <RunwaySplit
        height={300}
        pic="50%"
        gap={20}
        words={
          <div className="flex h-full flex-col p-5 sm:p-7">
            <h1 className="page-title text-[25px] leading-[1.15] sm:text-[30px]">Page not found</h1>
            <p className="mt-2 max-w-[34ch] text-[14.5px] text-muted-foreground">It was moved or deleted, or the link has a typo.</p>
            <Link to="/" className="mt-auto self-start">
              <Button>Go to projects</Button>
            </Link>
          </div>
        }
        picture={
          <p className="flex h-full items-end justify-end bg-raised p-5 text-right font-mono text-[13px] text-muted-foreground [overflow-wrap:anywhere] sm:p-7">
            {pathname}
          </p>
        }
      />
    </Page>
  );
}
