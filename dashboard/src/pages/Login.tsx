import { api } from "@/lib/api";
import { Button, Input, Segmented } from "@/components/ui";
import { ApproachLights, RunwayMark, Wordmark } from "@/components/brand";
import { KeyRound } from "@/components/icons";
import { Eye, EyeOff, GitBranch, Mail } from "@/components/icons-extra";
import { useEffect, useRef, useState } from "react";

const POINTS = [
  "Push a branch, get a URL. Every deployment keeps its own.",
  "Promote, roll back, and preview on hardware you run.",
  "GitHub, GitLab, Gitea, Bitbucket, or a folder upload.",
];

export default function Login() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [oidc, setOidc] = useState<{ enabled: boolean; display_name: string | null } | null>(null);
  const [magic, setMagic] = useState(false);
  const [oauth, setOauth] = useState({ github: false, google: false });
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState("");
  const [code, setCode] = useState("");
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.oidcInfo().then(setOidc).catch(() => {});
    api.providers()
      .then((p) => {
        setMagic(p.magic_link);
        setOauth({ github: p.github, google: p.google });
      })
      .catch(() => {});
    if (new URLSearchParams(location.search).get("error") === "invalid_link") {
      setError("That sign-in link is invalid or has expired.");
    }
    emailRef.current?.focus();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (pending) {
        await api.totpChallenge(pending, code);
      } else if (mode === "register") {
        await api.register(email, password, username || undefined);
      } else {
        const res = await api.login(email, password);
        if (res.two_factor && res.pending) {
          setPending(res.pending);
          setBusy(false);
          return;
        }
      }
      const next = new URLSearchParams(location.search).get("next");
      const safeNext =
        next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\")
          ? next
          : "/";
      window.location.href = safeNext;
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed");
      setBusy(false);
    }
  }

  const label = "mb-1.5 block text-[13px] font-medium text-foreground";
  const altAuth = oidc?.enabled || oauth.github || oauth.google;

  return (
    <div className="grid min-h-screen grid-cols-1 bg-background lg:grid-cols-[minmax(0,1.15fr)_minmax(440px,1fr)]">
      {/* The approach: a runway at night, markings rolling toward you. */}
      <div className="approach-scene relative hidden overflow-hidden lg:block" aria-hidden>
        <div className="glow-horizon absolute inset-x-0 top-[6%] h-[22%]" />
        <div className="approach-plane">
          <div className="approach-threshold" />
          <div className="designator pointer-events-none absolute bottom-[28.5%] left-1/2 -translate-x-1/2 bg-[#121821] px-4 text-center text-[58px] leading-none tracking-[0.08em] text-[#e9edf2]/55">
            09R
          </div>
          <div className="absolute bottom-[16%] left-1/2 flex -translate-x-1/2 flex-col items-center gap-4 opacity-90">
            <ApproachLights count={5} size={6} tone="intent" className="flex-col gap-4" />
          </div>
        </div>
        <div className="absolute inset-x-0 bottom-0 h-[38%] bg-gradient-to-t from-[#0b0e13] via-[#0b0e13]/70 to-transparent" />
        <div className="absolute left-12 top-10 text-[22px] text-white">
          <span className="inline-flex items-center gap-2.5">
            <RunwayMark className="h-8 w-8 text-white" />
            <span className="text-[24px] leading-none font-[750] tracking-[-0.03em]">runway</span>
          </span>
        </div>
        <div className="absolute bottom-12 left-12 right-12 max-w-[520px] text-white">
          <h2 className="title-condensed text-[44px] leading-[1.02]">Deploy from your own runway.</h2>
          <ul className="mt-6 space-y-2.5 text-[14.5px] text-[#aeb8c5]">
            {POINTS.map((p) => (
              <li key={p} className="flex gap-3">
                <span className="mt-[9px] h-1 w-3 shrink-0 rounded-full bg-[#ff4d00]" />
                {p}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Form */}
      <div className="flex items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-[380px]">
          <div className="mb-10 text-[20px] lg:hidden">
            <Wordmark />
          </div>

          <h1 className="title-condensed text-[30px] leading-tight">
            {pending ? "Two-factor check" : mode === "login" ? "Sign in" : "Create your account"}
          </h1>
          <p className="mb-7 mt-1.5 text-[14px] text-muted-foreground">
            {pending
              ? "Enter the 6-digit code from your authenticator, or a recovery code."
              : mode === "login"
                ? "Welcome back to this instance."
                : "The first account on an instance becomes its admin."}
          </p>

          {!pending && (
            <Segmented
              label="Account"
              className="mb-6 w-full [&>button]:flex-1 [&>button]:justify-center"
              value={mode}
              onChange={(m) => {
                setMode(m);
                setError("");
              }}
              options={[
                { value: "login", label: "Sign in" },
                { value: "register", label: "Register" },
              ]}
            />
          )}

          <form onSubmit={submit} className="space-y-4">
            {pending ? (
              <div>
                <label htmlFor="totp" className={label}>
                  Code
                </label>
                <Input
                  id="totp"
                  required
                  autoFocus
                  autoComplete="one-time-code"
                  placeholder="000000"
                  aria-label="Two-factor code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="h-11 text-center font-mono text-[18px] tracking-[0.3em]"
                />
              </div>
            ) : (
              <>
                <div>
                  <label htmlFor="email" className={label}>
                    Email
                  </label>
                  <Input
                    id="email"
                    name="email"
                    ref={emailRef}
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="h-10"
                  />
                </div>
                {mode === "register" && (
                  <div>
                    <label htmlFor="username" className={label}>
                      Username <span className="font-normal text-faint">optional</span>
                    </label>
                    <Input
                      id="username"
                      name="username"
                      autoComplete="username"
                      placeholder="your-name"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="h-10"
                    />
                  </div>
                )}
                <div>
                  <label htmlFor="password" className={label}>
                    Password
                  </label>
                  <div className="relative">
                    {/* key remounts on tab switch: password managers classify the
                        field at insert time and miss React-only autocomplete
                        flips (login fills, register generation never appears). */}
                    <Input
                      id="password"
                      key={mode}
                      name="password"
                      type={showPw ? "text" : "password"}
                      required
                      autoComplete={mode === "login" ? "current-password" : "new-password"}
                      placeholder={mode === "register" ? "Choose a password" : "Your password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="h-10 pr-10"
                    />
                    <button
                      type="button"
                      aria-label={showPw ? "Hide password" : "Show password"}
                      onClick={() => setShowPw(!showPw)}
                      className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-[6px] text-muted-foreground hover:bg-raised hover:text-foreground"
                    >
                      {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </>
            )}
            {error && (
              <p role="alert" className="rounded-control border border-stop/30 bg-stop/8 px-3 py-2 text-[13px] text-stop">
                {error}
              </p>
            )}
            {sent && (
              <p role="status" className="rounded-control border border-border bg-raised px-3 py-2 text-[13px] text-muted-foreground">
                If that address has an account, a sign-in link is on its way.
              </p>
            )}
            <Button type="submit" variant="brand" size="lg" className="w-full" disabled={busy} data-testid="login-submit">
              {busy ? "Checking…" : pending ? "Verify" : mode === "login" ? "Sign in" : "Create account"}
            </Button>
          </form>

          {(altAuth || (magic && mode === "login" && !pending)) && (
            <div className="my-6 flex items-center gap-3 text-[12px] text-faint">
              <div className="h-px flex-1 bg-border" /> or <div className="h-px flex-1 bg-border" />
            </div>
          )}
          <div className="space-y-2.5">
            {oidc?.enabled && (
              <a href="/api/auth/oidc" className="block">
                <Button variant="outline" className="h-10 w-full">
                  <KeyRound /> Continue with {oidc.display_name || "SSO"}
                </Button>
              </a>
            )}
            {oauth.github && (
              <a href="/api/auth/oauth/github" className="block">
                <Button variant="outline" className="h-10 w-full">
                  <GitBranch /> Continue with GitHub
                </Button>
              </a>
            )}
            {oauth.google && (
              <a href="/api/auth/oauth/google" className="block">
                <Button variant="outline" className="h-10 w-full">
                  <KeyRound /> Continue with Google
                </Button>
              </a>
            )}
            {magic && mode === "login" && !pending && (
              <Button
                variant="outline"
                className="h-10 w-full"
                disabled={busy || !email.includes("@")}
                title={email.includes("@") ? undefined : "Enter your email first"}
                onClick={async () => {
                  setError("");
                  setBusy(true);
                  try {
                    await api.magicLink(email);
                    setSent(true);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "failed");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <Mail /> Email me a sign-in link
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
