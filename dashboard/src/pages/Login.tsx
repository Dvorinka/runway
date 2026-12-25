import { api } from "@/lib/api";
import { Button, Input, Segmented } from "@/components/ui";
import { Wordmark } from "@/components/brand";
import { KeyRound } from "@/components/icons";
import { Eye, EyeOff, GitBranch, Mail } from "@/components/icons-extra";
import { useEffect, useRef, useState } from "react";

// The mark, close enough to stand on: a field of lamp orange with the
// runway cut out of it. Dash k spans [far, near] along the taper, and
// each rolls into the place of the next one.
const HORIZON = 330;
const WEDGE = 560;
const DASHES = Array.from({ length: 10 }, (_, k) => {
  const t = 0.012 * 1.72 ** k;
  const y0 = HORIZON + WEDGE * t;
  const y1 = HORIZON + WEDGE * t * 1.36;
  const half = (y: number) => (y - HORIZON) * 0.034;
  return `M${400 - half(y0)} ${y0}H${400 + half(y0)}L${400 + half(y1)} ${y1}H${400 - half(y1)}Z`;
});

function SignInRunway() {
  return (
    <div className="relative hidden overflow-hidden bg-brand text-brand-foreground lg:block" aria-hidden>
      <svg viewBox="0 0 800 900" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 h-full w-full">
        <path d={`M390 ${HORIZON}H410L700 900H100Z`} fill="#171716" />
        <g fill="#ff4d00" className="runway-roll" style={{ transformOrigin: `400px ${HORIZON}px` }}>
          {DASHES.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
      </svg>
      <div className="absolute left-10 right-10 top-10">
        <p className="text-[24px] font-[700] leading-none tracking-[-0.03em]">runway</p>
        <h2 className="title-condensed mt-6 max-w-[11ch] text-[clamp(44px,5vw,72px)] leading-[0.98]">
          Push to git. Live on your own server.
        </h2>
      </div>
    </div>
  );
}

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
      <SignInRunway />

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
