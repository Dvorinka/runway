//! Build command helpers shared by the deploy pipeline.

/// Askpass script with credentials baked in, base64-encoded. The token
/// exists only inside the file, which the fetch command deletes before
/// user build commands run — env vars would leak via /proc/1/environ.
pub(super) fn b64_askpass(user: &str, token: &str) -> String {
    use base64::Engine;
    let script = format!(
        "#!/bin/sh\ncase \"$1\" in *Username*) echo \"{user}\";; *) echo \"{token}\";; esac\n"
    );
    base64::engine::general_purpose::STANDARD.encode(script)
}

/// Run `steps` once per container: `marker` records success in the writable
/// layer, so a restarted container skips straight past them.
pub(super) fn once(marker: &str, what: &str, steps: &[String]) -> String {
    format!(
        "if [ -f {marker} ]; then echo 'Container restarted, reusing {what}'; \
         else {{ {} && touch {marker}; }}; fi",
        steps.join(" && ")
    )
}

/// runway.json override wrapper for a config-command step (see `readcfg`).
pub(super) fn config_command(key: &str, command: &str) -> String {
    // `( )` is a parse error in dash — substitute a no-op for empty commands.
    let command = if command.is_empty() { ":" } else { command };
    format!(
        "{{ OVERRIDE=$(readcfg {key}); \
         if [ -n \"$OVERRIDE\" ]; then \
         echo 'Using {key} from runway.json'; \
         ( eval \"$OVERRIDE\" ); \
         else \
         ( {command} ); \
         fi; }}"
    )
}
