//! runway — single binary for the platform.
//!
//! `runway serve` runs the full instance (API + embedded workers).
//! The same binary is the user-facing CLI (`deploy`, `logs`, `env`, `domains`, ...).

use clap::{Parser, Subcommand};

mod client;
mod commands;
mod nouns;

#[derive(Parser)]
#[command(name = "runway", version, about = "Self-hosted deployment platform")]
struct Cli {
    /// Named server profile (see `runway profile list`).
    #[arg(long, global = true, env = "RUNWAY_PROFILE", value_name = "NAME")]
    profile: Option<String>,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Run the Runway instance (API + workers + migrations).
    Serve,
    /// Apply database migrations only.
    Migrate,
    /// Create the first user + team and mint an API key (local bootstrap).
    /// With --password, also sets the login password (creates or resets).
    Bootstrap {
        /// Email for the admin user.
        #[arg(long)]
        email: String,
        /// Display name / username base.
        #[arg(long)]
        username: Option<String>,
        /// Sign-in password.
        #[arg(long)]
        password: Option<String>,
    },
    /// Deploy the current directory (upload tarball to the linked project).
    /// Returns immediately with the queued deployment ID unless --wait,
    /// --logs, or --follow is passed.
    Deploy {
        /// Poll deployment status until it settles (no build log stream).
        #[arg(long)]
        wait: bool,
        /// Stream build logs until the deployment settles (implies --wait).
        #[arg(long)]
        logs: bool,
        /// Stream build logs until the deployment settles (alias for --logs;
        /// accepts --follow=false for scripts).
        #[arg(long, default_value_t = false, num_args = 0..=1, default_missing_value = "true", action = clap::ArgAction::Set)]
        follow: bool,
        /// Re-attach --wait / --logs / --follow to an existing deployment ID
        /// instead of uploading a new tarball.
        #[arg(long, value_name = "ID")]
        deployment: Option<String>,
        /// Resolve the plan server-side (preset, env, config) without deploying.
        #[arg(long)]
        dry_run: bool,
        /// Pack this directory instead of CWD — for monorepos, point at the
        /// repo root and let the project's `root_directory` select the app
        /// subtree server-side (Vercel parity).
        #[arg(long, value_name = "DIR")]
        root: Option<std::path::PathBuf>,
        /// Print machine-readable JSON.
        #[arg(long)]
        json: bool,
        /// Confirm a real deploy (or use --dry-run to preview).
        #[arg(long)]
        yes: bool,
    },
    /// Instance + auth + link preflight — exits non-zero on failures.
    Doctor {
        /// Machine-readable check results.
        #[arg(long)]
        json: bool,
        /// Include live dependency and self-sufficiency probes (superadmin).
        #[arg(long)]
        deps: bool,
    },
    /// Live self-sufficiency and dependency report (superadmin).
    Deps {
        /// Print the raw API response as JSON.
        #[arg(long)]
        json: bool,
    },
    /// New deployment from the same source (latest or a given ID).
    Redeploy {
        /// Deployment ID (defaults to the latest of the linked project).
        deployment: Option<String>,
        /// Poll deployment status until it settles (no build log stream).
        #[arg(long)]
        wait: bool,
        /// Stream build logs until the deployment settles.
        #[arg(long)]
        logs: bool,
        /// Stream build logs until the deployment settles (default: on; pass --follow=false to return immediately).
        #[arg(long, default_value_t = true, num_args = 0..=1, default_missing_value = "true", action = clap::ArgAction::Set)]
        follow: bool,
        /// Confirm a real redeploy (non-interactive runs require it).
        #[arg(long)]
        yes: bool,
    },
    /// Show the logged-in user and instance health.
    Whoami {
        /// Print machine-readable JSON.
        #[arg(long)]
        json: bool,
    },
    /// Log out this machine (delete stored credentials).
    Logout,
    /// Unlink the current directory (delete .runway/project.json).
    Unlink,
    /// List all projects on the instance.
    Projects {
        /// Print the raw API response as JSON.
        #[arg(long)]
        json: bool,
    },
    /// Show instance, link, project, and latest deployment status.
    Status {
        /// Print machine-readable JSON.
        #[arg(long)]
        json: bool,
    },
    /// Print shell completions (bash|zsh|fish|powershell|elvish).
    #[command(visible_alias = "completion")]
    Completions {
        /// Shell name.
        shell: String,
    },
    /// Print the CLI version.
    Version {
        /// Print machine-readable JSON.
        #[arg(long)]
        json: bool,
    },
    /// Stream logs for a deployment.
    Logs {
        /// Deployment ID (defaults to latest of the linked project).
        deployment: Option<String>,
        /// Keep tailing until the deployment concludes.
        #[arg(long)]
        follow: bool,
        /// Merged logs across the linked project's recent deployments.
        #[arg(long)]
        project: bool,
    },
    /// Authenticate this machine against an instance.
    Login {
        /// Instance URL (e.g. http://localhost:8000).
        #[arg(long)]
        server: Option<String>,
        /// Read the ak_ API key from stdin (never pass tokens as arguments).
        #[arg(long)]
        token_stdin: bool,
        /// Account email (key-minting sign-in). RUNWAY_TOKEN also works.
        #[arg(long)]
        email: Option<String>,
        /// Account password (key-minting sign-in; prefer the prompt).
        #[arg(long)]
        password: Option<String>,
    },
    /// Link the current directory to a project.
    Link {
        /// Project ID (interactive list if omitted).
        project: Option<String>,
        /// Overwrite an existing .runway/AGENTS.md.
        #[arg(long)]
        force: bool,
    },
    /// Create an upload-based project from the current directory and link it.
    Create {
        /// Project name (defaults to the directory name).
        name: Option<String>,
        /// Preset slug (e.g. "static", "nextjs"). Omit for auto-detect.
        #[arg(long)]
        preset: Option<String>,
    },
    /// Manage environment variables: env [list|set K=V|unset K|pull [file]|push [file]|diff <a> <b>].
    Env {
        /// list | set KEY=VALUE | unset KEY | pull [file] | push [file] | diff <env-a> <env-b>
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
        /// Environment slug to scope the variable to.
        #[arg(long)]
        environment: Option<String>,
    },
    /// Manage domains: domains [list|add <host>|remove <host>|assign-cf <host>].
    Domains {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Manage scheduled deployments: cron [list|add <name> --schedule <s>|enable|disable|rm <id|name>].
    Cron {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Live container resource stats for a deployment.
    Stats {
        /// Deployment ID (defaults to latest of the linked project).
        deployment: Option<String>,
        /// Print machine-readable JSON.
        #[arg(long)]
        json: bool,
    },
    /// Usage metering for the linked project (deploys, build time, artifact bytes).
    Usage {
        /// Aggregation window in days (1-365).
        #[arg(long, default_value_t = 30)]
        days: i64,
        /// Print machine-readable JSON.
        #[arg(long)]
        json: bool,
    },
    /// Audit log this account is allowed to see.
    Audit {
        /// Team id to narrow to.
        #[arg(long)]
        team: Option<String>,
        /// Action identifier, for example deployment.create.
        #[arg(long)]
        action: Option<String>,
        /// Max rows (paged reads cap at 200; --export caps at 10000).
        #[arg(long)]
        limit: Option<i64>,
        /// Return rows older than this audit id. Pass with --at.
        #[arg(long)]
        before: Option<i64>,
        /// created_at of that audit row. Pass with --before.
        #[arg(long)]
        at: Option<String>,
        /// Export every visible row up to the export bound instead of paging.
        #[arg(long, conflicts_with_all = ["before", "at"])]
        export: bool,
        /// Print the raw API response as JSON.
        #[arg(long)]
        json: bool,
    },
    /// List recent deployments for the linked project.
    Deployments {
        /// Max rows to print.
        #[arg(long, default_value_t = 15)]
        limit: usize,
        /// Print the raw API response as JSON.
        #[arg(long)]
        json: bool,
    },
    /// Inspect a deployment's status, preview URL, and alias targets.
    Inspect {
        /// Deployment ID (defaults to the latest of the linked project).
        deployment: Option<String>,
        /// Print per-deployment usage counters from the manifest endpoint.
        #[arg(long)]
        usage: bool,
        /// Print the raw API response as JSON.
        #[arg(long)]
        json: bool,
    },
    /// Download the retained source tarball of an upload deployment.
    Source {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Roll back an environment to its previous deployment.
    Rollback {
        /// Environment slug (default: prod).
        #[arg(default_value = "prod")]
        environment: String,
        /// Confirm the rollback (non-interactive runs require it).
        #[arg(long)]
        yes: bool,
    },
    /// Promote a deployment so an environment's alias serves it.
    /// Point an environment alias at a deployment. `--diff` previews the
    /// env and config key changes and does not promote.
    Promote {
        /// Deployment ID (defaults to the latest of the linked project).
        deployment: Option<String>,
        /// Environment slug (default: prod).
        #[arg(long, default_value = "prod")]
        environment: String,
        /// Print what would change. Does not promote.
        #[arg(long)]
        diff: bool,
        /// Print the API payload as JSON.
        #[arg(long)]
        json: bool,
        /// Confirm a real promotion (otherwise prints the diff preview).
        #[arg(long)]
        yes: bool,
    },
    /// Cancel a running deployment and stop its container.
    Cancel {
        /// Deployment ID (defaults to the latest of the linked project).
        deployment: Option<String>,
        /// Confirm the cancel (non-interactive runs require it).
        #[arg(long)]
        yes: bool,
    },
    /// Skip a queued deployment so the worker never picks it up.
    Skip {
        /// Deployment ID (defaults to the latest of the linked project).
        deployment: Option<String>,
        /// Confirm the skip (non-interactive runs require it).
        #[arg(long)]
        yes: bool,
    },
    /// Open a deployment preview, or the linked project's production site.
    Open {
        /// Deployment ID to open without a linked project.
        deployment: Option<String>,
        /// Print the URL instead of opening a browser.
        #[arg(long)]
        print: bool,
    },
    /// Manage remote Docker nodes: nodes [ls|add --command|approve <id|name>|rm <id|name>|token ls|token rm <id>].
    Nodes {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Restrict sign-up: allowlist-add [--email E | --domain D | --pattern P].
    /// Empty allowlist means open registration; adding any rule restricts it.
    AllowlistAdd {
        /// Exact email address to allow.
        #[arg(long)]
        email: Option<String>,
        /// Email domain to allow (e.g. example.com).
        #[arg(long)]
        domain: Option<String>,
        /// Regex pattern to allow (case-insensitive).
        #[arg(long)]
        pattern: Option<String>,
    },
    /// Manage managed app primitives: service [ls|enable|disable|rotate|objects|kv] [--json|--yes].
    Service {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Project operations: project <list|show|create|update|delete|...> [--json|--yes].
    #[command(disable_help_flag = true)]
    Project {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Deployment operations: deployment <list|show|create|watch|rollback|promote|...> [--json|--yes].
    #[command(disable_help_flag = true)]
    Deployment {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Team operations: team <list|show|create|member|invite|kern|cloudflare|...>.
    #[command(disable_help_flag = true)]
    Team {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// API key operations: key <list|create|revoke> [--json|--yes].
    #[command(disable_help_flag = true)]
    Key {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Deploy hook operations: hook <list|create|delete> [--json|--yes].
    #[command(disable_help_flag = true)]
    Hook {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Outbound webhook operations: webhook <list|create|delete> [--team] [--json|--yes].
    #[command(disable_help_flag = true)]
    Webhook {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Redirect rule operations: redirect <list|create|update|delete> [--json|--yes].
    #[command(disable_help_flag = true)]
    Redirect {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Team storage operations: storage <list|show|create|delete|reset|link|unlink>.
    #[command(disable_help_flag = true)]
    Storage {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Notification operations: notification <list|read> [--json|--yes].
    #[command(disable_help_flag = true)]
    Notification {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Git provider operations: git <connections|connect|disconnect|repos|branches|github-app|installations>.
    #[command(disable_help_flag = true)]
    Git {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Instance administration: admin <allowlist|jobs|system|nodes> <verb> [--json|--yes].
    #[command(disable_help_flag = true)]
    Admin {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// MCP client setup and stdio bridge: mcp <install <client>|serve>.
    #[command(disable_help_flag = true)]
    Mcp {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Server profiles: profile <list|show|use|delete>.
    #[command(disable_help_flag = true)]
    Profile {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
}

/// Install error reporting when SENTRY_DSN is set; inert otherwise.
fn init_sentry() -> Option<sentry::ClientInitGuard> {
    let dsn = std::env::var("SENTRY_DSN").ok()?;
    // ClientOptions is #[non_exhaustive], so it is built by mutation.
    let mut options = sentry::ClientOptions::default();
    options.release = Some(env!("CARGO_PKG_VERSION").into());
    options.environment = std::env::var("SENTRY_ENVIRONMENT").ok().map(Into::into);
    options.send_default_pii = false;
    Some(sentry::init((dsn, options)))
}

fn main() {
    // The unified API/MCP router has a large async dispatch tree in debug
    // builds; give worker threads room so a tool call can never overflow
    // the default 2 MiB stack.
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .thread_stack_size(32 * 1024 * 1024)
        .build()
        .expect("tokio runtime");
    if let Err(err) = runtime.block_on(real_main()) {
        eprintln!("error: {err:#}");
        std::process::exit(exit_code(&err));
    }
}

/// Stable exit codes for scripts: 0 ok, 1 usage/other, 2 auth/config,
/// 3 not found, 4 confirmation/conflict, 5 rate limited, 6 server/network.
fn exit_code(err: &anyhow::Error) -> i32 {
    let msg = err.to_string().to_lowercase();
    for (prefix, code) in [
        ("401 ", 2),
        ("403 ", 2),
        ("404 ", 3),
        ("409 ", 4),
        ("429 ", 5),
        ("500 ", 6),
        ("502 ", 6),
        ("503 ", 6),
        ("504 ", 6),
    ] {
        if msg.starts_with(prefix) {
            return code;
        }
    }
    if msg.contains("not logged in")
        || msg.contains("no server")
        || msg.contains("no token")
        || msg.contains("unauthorized")
        || msg.contains("forbidden")
        || msg.contains("without --yes")
    {
        return 2;
    }
    if msg.contains("not found") {
        return 3;
    }
    if msg.contains("connection refused") || msg.contains("error sending request") {
        return 6;
    }
    1
}

async fn real_main() -> anyhow::Result<()> {
    // tracing-log is enabled by default in tracing-subscriber: sqlx's
    // `log` records (incl. slow-statement warnings) reach tracing.
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();

    let cli = Cli::parse();
    if let Some(profile) = &cli.profile {
        client::set_profile_override(profile);
    }
    let profile = cli.profile.clone();

    match cli.command {
        Command::Serve | Command::Migrate => {
            let settings = runway_core::Settings::from_env()?;
            let db = runway_core::db::connect(&settings).await?;
            runway_core::db::migrate(&db).await?;

            if matches!(cli.command, Command::Migrate) {
                tracing::info!("migrations applied");
                return Ok(());
            }

            // Error reporting to the self-hosted Rustrak instance. Dropping the
            // guard flushes on shutdown; SENTRY_DSN unset leaves it inert.
            let _sentry = init_sentry();

            let crypto = runway_core::crypto::Crypto::new(&settings.encryption_key)?;
            let bus = runway_core::events::EventBus::new();

            // One shared GitHub service for API + workers; env creds first,
            // then the DB-registered app (manifest flow) when env is absent.
            let github = runway_core::github::GithubService::from_settings(&settings);
            if let Err(e) = github.load_from_db(&db, &crypto).await {
                tracing::warn!(error = %e, "github_app row unreadable — continuing unconfigured");
            }

            // Workers run embedded in the same process.
            {
                let db = db.clone();
                let settings = settings.clone();
                let bus = bus.clone();
                let crypto = crypto.clone();
                let github = github.clone();
                tokio::spawn(async move {
                    if let Err(e) = runway_worker::run(db, settings, bus, crypto, github).await {
                        tracing::error!(error = %e, "worker init failed");
                    }
                });
            }

            let state = runway_api::AppState {
                db,
                settings: settings.clone(),
                bus: bus.clone(),
                crypto: crypto.clone(),
                github,
                logs: runway_core::logs::LogStore::new(&settings.data_dir, bus),
                docker: runway_core::docker::connect(&settings).ok(),
                http: runway_core::http::client(),
                http_probe: runway_core::http::probe_client(),
                preview_cache: Default::default(),
                etag_cache: Default::default(),
                job_notify: runway_core::deploy::job_notify(),
                login_attempts: std::sync::Arc::new(std::sync::Mutex::new(
                    std::collections::HashMap::new(),
                )),
                mcp_sessions: std::sync::Arc::new(std::sync::Mutex::new(
                    std::collections::HashMap::new(),
                )),
                service_rates: std::sync::Arc::new(std::sync::Mutex::new(
                    std::collections::HashMap::new(),
                )),
            };
            let app = runway_api::router(state);
            let listener = tokio::net::TcpListener::bind(&settings.listen_addr).await?;
            tracing::info!(addr = %settings.listen_addr, "runway serving");
            axum::serve(listener, app).await?;
        }
        Command::Bootstrap {
            email,
            username,
            password,
        } => {
            let settings = runway_core::Settings::from_env()?;
            let db = runway_core::db::connect(&settings).await?;
            runway_core::db::migrate(&db).await?;
            let crypto = runway_core::crypto::Crypto::new(&settings.encryption_key)?;
            bootstrap(&db, &crypto, &email, username.as_deref(), password).await?;
        }
        Command::AllowlistAdd {
            email,
            domain,
            pattern,
        } => {
            let settings = runway_core::Settings::from_env()?;
            let db = runway_core::db::connect(&settings).await?;
            runway_core::db::migrate(&db).await?;
            allowlist_add(&db, email, domain, pattern).await?;
        }
        Command::Login {
            server,
            token_stdin,
            email,
            password,
        } => commands::login(profile, server, token_stdin, email, password).await?,
        Command::Link { project, force } => commands::link(project, force).await?,
        Command::Whoami { json } => commands::whoami(json).await?,
        Command::Logout => commands::logout().await?,
        Command::Unlink => commands::unlink().await?,
        Command::Projects { json } => commands::projects(json).await?,
        Command::Status { json } => commands::status(json).await?,
        Command::Completions { shell } => {
            use clap::CommandFactory;
            use clap_complete::{generate, shells::*};
            let mut cmd = Cli::command();
            match shell.to_lowercase().as_str() {
                "bash" => generate(Bash, &mut cmd, "runway", &mut std::io::stdout()),
                "zsh" => generate(Zsh, &mut cmd, "runway", &mut std::io::stdout()),
                "fish" => generate(Fish, &mut cmd, "runway", &mut std::io::stdout()),
                "powershell" | "ps1" => {
                    generate(PowerShell, &mut cmd, "runway", &mut std::io::stdout())
                }
                "elvish" => generate(Elvish, &mut cmd, "runway", &mut std::io::stdout()),
                other => anyhow::bail!("unknown shell: {other} (bash|zsh|fish|powershell|elvish)"),
            }
        }
        Command::Version { json } => {
            if json {
                println!(
                    "{}",
                    serde_json::json!({"name": "runway", "version": env!("CARGO_PKG_VERSION")})
                );
            } else {
                println!("runway {}", env!("CARGO_PKG_VERSION"));
            }
        }
        Command::Redeploy {
            deployment,
            wait,
            logs,
            follow,
            yes,
        } => commands::redeploy(deployment, wait, logs, follow, yes).await?,
        Command::Create { name, preset } => {
            commands::create(name, preset).await?;
        }
        Command::Deploy {
            wait,
            logs,
            follow,
            deployment,
            dry_run,
            root,
            json,
            yes,
        } => commands::deploy(wait, logs, follow, deployment, dry_run, root, json, yes).await?,
        Command::Doctor { json, deps } => commands::doctor(json, deps).await?,
        Command::Deps { json } => commands::deps(json).await?,
        Command::Logs {
            deployment,
            follow,
            project,
        } => commands::logs(deployment, follow, project).await?,
        Command::Env { args, environment } => commands::env(args, environment).await?,
        Command::Domains { args } => commands::domains(args).await?,
        Command::Cron { args } => commands::cron(args).await?,
        Command::Stats { deployment, json } => commands::stats(deployment, json).await?,
        Command::Usage { days, json } => commands::usage(days, json).await?,
        Command::Audit {
            team,
            action,
            limit,
            before,
            at,
            export,
            json,
        } => commands::audit(team, action, limit, before, at, export, json).await?,
        Command::Deployments { limit, json } => commands::deployments(limit, json).await?,
        Command::Inspect {
            deployment,
            usage,
            json,
        } => commands::inspect(deployment, usage, json).await?,
        Command::Source { args } => commands::source(args).await?,
        Command::Rollback { environment, yes } => commands::rollback(environment, yes).await?,
        Command::Promote {
            deployment,
            environment,
            diff,
            json,
            yes,
        } => commands::promote(deployment, environment, diff, json, yes).await?,
        Command::Cancel { deployment, yes } => commands::cancel(deployment, yes).await?,
        Command::Skip { deployment, yes } => commands::skip(deployment, yes).await?,
        Command::Open { deployment, print } => commands::open(deployment, print).await?,
        Command::Nodes { args } => commands::nodes(args).await?,
        Command::Service { args } => commands::service(args).await?,
        Command::Project { args } => nouns::project(args).await?,
        Command::Deployment { args } => nouns::deployment(args).await?,
        Command::Team { args } => nouns::team(args).await?,
        Command::Key { args } => nouns::key(args).await?,
        Command::Hook { args } => nouns::hook(args).await?,
        Command::Webhook { args } => nouns::webhook(args).await?,
        Command::Redirect { args } => nouns::redirect(args).await?,
        Command::Storage { args } => nouns::storage(args).await?,
        Command::Notification { args } => nouns::notification(args).await?,
        Command::Git { args } => nouns::git(args).await?,
        Command::Admin { args } => nouns::admin(args).await?,
        Command::Mcp { args } => nouns::mcp(args).await?,
        Command::Profile { args } => nouns::profile(args).await?,
    }

    Ok(())
}

/// First-run setup: user + team + API key, printed once to stdout.
async fn bootstrap(
    db: &sqlx::PgPool,
    crypto: &runway_core::crypto::Crypto,
    email: &str,
    username: Option<&str>,
    password: Option<String>,
) -> anyhow::Result<()> {
    use runway_core::models::{ApiKey, Team};
    use runway_core::slugify::{slugify, token_hex};

    let username = username
        .map(|u| slugify(u, 50))
        .filter(|u| !u.is_empty())
        .unwrap_or_else(|| {
            let local = email.split('@').next().unwrap_or("admin");
            let s = slugify(local, 50);
            if s.is_empty() {
                format!("user-{}", token_hex(4))
            } else {
                s
            }
        });

    let user_id: i64 = sqlx::query_scalar(
        "INSERT INTO \"user\" (email, username, email_verified)
         VALUES ($1, $2, true)
         ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
         RETURNING id",
    )
    .bind(email)
    .bind(&username)
    .fetch_one(db)
    .await?;

    let has_team: Option<(String,)> =
        sqlx::query_as("SELECT team_id FROM team_member WHERE user_id = $1 LIMIT 1")
            .bind(user_id)
            .fetch_optional(db)
            .await?;
    if has_team.is_none() {
        let team = Team::new(&format!("{username}'s team"), user_id);
        sqlx::query("INSERT INTO team (id, name, created_by_user_id) VALUES ($1,$2,$3)")
            .bind(&team.id)
            .bind(&team.name)
            .bind(user_id)
            .execute(db)
            .await?;
        runway_core::models::Project::assign_team_slug(db, &team).await?;
        sqlx::query("INSERT INTO team_member (team_id, user_id, role) VALUES ($1,$2,'owner')")
            .bind(&team.id)
            .bind(user_id)
            .execute(db)
            .await?;
        sqlx::query("UPDATE \"user\" SET default_team_id = $1 WHERE id = $2")
            .bind(&team.id)
            .bind(user_id)
            .execute(db)
            .await?;
    }

    let (raw, hash) = ApiKey::generate();
    sqlx::query("INSERT INTO api_key (id, user_id, name, token) VALUES ($1,$2,'bootstrap',$3)")
        .bind(token_hex(16))
        .bind(user_id)
        .bind(&hash)
        .execute(db)
        .await?;

    if let Some(pw) = password {
        anyhow::ensure!(!pw.is_empty(), "password must not be empty");
        let hash = runway_core::password::hash(&pw)?;
        sqlx::query("UPDATE \"user\" SET password_hash = $1 WHERE id = $2")
            .bind(&hash)
            .bind(user_id)
            .execute(db)
            .await?;
        println!("password: set");
    }

    let _ = crypto;
    println!("user_id:  {user_id}");
    println!("api_key:  {raw}");
    println!("(shown once — store it safely)");
    Ok(())
}

/// Restrict sign-up by adding an allowlist rule. Idempotent: an identical
/// rule is reported, not duplicated. An empty allowlist means open
/// registration, so the first rule added closes it to matches only.
async fn allowlist_add(
    db: &sqlx::PgPool,
    email: Option<String>,
    domain: Option<String>,
    pattern: Option<String>,
) -> anyhow::Result<()> {
    let rules: Vec<(String, String)> = [("email", email), ("domain", domain), ("pattern", pattern)]
        .into_iter()
        .filter_map(|(ty, v)| v.map(|v| (ty.to_string(), v)))
        .collect();
    anyhow::ensure!(
        !rules.is_empty(),
        "pass one of --email, --domain, or --pattern"
    );
    for (ty, value) in rules {
        let value = value.trim().to_string();
        anyhow::ensure!(!value.is_empty(), "{ty} rule must not be empty");
        if ty == "email" {
            anyhow::ensure!(value.contains('@'), "invalid email: {value}");
        }
        let existing: Option<(i64,)> =
            sqlx::query_as("SELECT id FROM allowlist WHERE type = $1 AND value = $2")
                .bind(&ty)
                .bind(&value)
                .fetch_optional(db)
                .await?;
        if let Some((id,)) = existing {
            println!("{ty}:{value} already allowed (rule {id})");
            continue;
        }
        let id: (i64,) =
            sqlx::query_as("INSERT INTO allowlist (type, value) VALUES ($1, $2) RETURNING id")
                .bind(&ty)
                .bind(&value)
                .fetch_one(db)
                .await?;
        println!("allowlist rule {}: {ty}:{value}", id.0);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deploy_defaults_to_async_and_supports_wait_logs_follow() {
        let cli = Cli::try_parse_from(["runway", "deploy"]).unwrap();
        match cli.command {
            Command::Deploy {
                wait,
                logs,
                follow,
                deployment,
                dry_run,
                root,
                json,
                yes,
            } => {
                assert!(!wait);
                assert!(!logs);
                assert!(!follow);
                assert!(deployment.is_none());
                assert!(!dry_run);
                assert!(root.is_none());
                assert!(!json);
                assert!(!yes);
            }
            _ => panic!("expected Deploy"),
        }

        let cli = Cli::try_parse_from(["runway", "deploy", "--wait", "--json"]).unwrap();
        match cli.command {
            Command::Deploy {
                wait,
                logs,
                follow,
                json,
                ..
            } => {
                assert!(wait);
                assert!(!logs);
                assert!(!follow);
                assert!(json);
            }
            _ => panic!("expected Deploy"),
        }

        let cli =
            Cli::try_parse_from(["runway", "deploy", "--logs", "--deployment", "abc123"]).unwrap();
        match cli.command {
            Command::Deploy {
                logs, deployment, ..
            } => {
                assert!(logs);
                assert_eq!(deployment.as_deref(), Some("abc123"));
            }
            _ => panic!("expected Deploy"),
        }

        let cli = Cli::try_parse_from(["runway", "deploy", "--follow"]).unwrap();
        assert!(matches!(cli.command, Command::Deploy { follow: true, .. }));

        let cli = Cli::try_parse_from(["runway", "deploy", "--follow=false"]).unwrap();
        assert!(matches!(cli.command, Command::Deploy { follow: false, .. }));
    }

    #[test]
    fn destructive_shortcuts_accept_yes() {
        for argv in [
            vec!["runway", "cancel", "abc123", "--yes"],
            vec!["runway", "skip", "abc123", "--yes"],
            vec!["runway", "redeploy", "abc123", "--yes"],
        ] {
            let cli = Cli::try_parse_from(argv.clone()).unwrap();
            match cli.command {
                Command::Cancel { deployment, yes } => {
                    assert_eq!(deployment.as_deref(), Some("abc123"));
                    assert!(yes);
                }
                Command::Skip { deployment, yes } => {
                    assert_eq!(deployment.as_deref(), Some("abc123"));
                    assert!(yes);
                }
                Command::Redeploy {
                    deployment, yes, ..
                } => {
                    assert_eq!(deployment.as_deref(), Some("abc123"));
                    assert!(yes);
                }
                _ => panic!("unexpected command for {argv:?}"),
            }
        }
    }

    #[test]
    fn version_command_parses_with_json_flag() {
        let cli = Cli::try_parse_from(["runway", "version"]).unwrap();
        assert!(matches!(cli.command, Command::Version { json: false }));
        let cli = Cli::try_parse_from(["runway", "version", "--json"]).unwrap();
        assert!(matches!(cli.command, Command::Version { json: true }));
        let cli = Cli::try_parse_from(["runway", "completion", "bash"]).unwrap();
        assert!(matches!(cli.command, Command::Completions { .. }));
    }

    #[test]
    fn doctor_and_deps_flags_parse() {
        let cli = Cli::try_parse_from(["runway", "doctor", "--deps", "--json"]).unwrap();
        assert!(matches!(
            cli.command,
            Command::Doctor {
                json: true,
                deps: true
            }
        ));
        let cli = Cli::try_parse_from(["runway", "deps", "--json"]).unwrap();
        assert!(matches!(cli.command, Command::Deps { json: true }));
    }
}
