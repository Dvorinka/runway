import { api } from "@/lib/api";
import { Button, Input, Segmented } from "@/components/ui";
import { Wordmark } from "@/components/brand";
import { KeyRound } from "@/components/icons";
import { Eye, EyeOff, GitBranch, Mail } from "@/components/icons-extra";
import { cn } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";

// The right half of the mark at the size of the window. Its runway parts
// the form from the brand, and lights up while the sign-in is on its way.
function SignInRunway({ live }: { live: boolean }) {
  return (
    <>
      <div className="signin-slab split-pic flex items-end justify-end bg-brand p-6 text-[#140500] sm:p-12" aria-hidden>
        <p className="page-title max-w-[9ch] text-right text-[clamp(44px,5.6vw,92px)] leading-[0.98] max-lg:hidden">
          Push to git. Live on your own server.
        </p>
      </div>
      <div className="split-gap" aria-hidden>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full">
          {["M5.7 100 94.3 0", "M15 100 85 0"].map((d, phone) => (
            <path
              key={d}
              className={cn("signin-dashes", live && "runway-live", phone ? "lg:hidden" : "max-lg:hidden")}
              d={d}
              strokeWidth={phone ? 3 : 5}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
      </div>
    </>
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
    <div className="signin relative min-h-screen overflow-hidden bg-background">
      <div className="split signin-split">
        <SignInRunway live={busy} />
        <Wordmark className="absolute left-5 top-6 text-[21px] sm:left-10 sm:top-9" />
      </div>

      {/* Form */}
      <div className="relative flex px-5 pb-10 pt-10 sm:px-10 lg:min-h-screen lg:w-[46%] lg:items-center lg:justify-center lg:py-24">
        <div className="w-full max-w-[380px] max-lg:mx-auto">

          <h1 className="page-title text-[30px] leading-tight">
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
