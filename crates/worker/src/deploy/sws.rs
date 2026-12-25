//! Static Web Server config rendering from runway.json rules.

/// Translate runway.json `redirects`/`rewrites`/`headers` (vercel.json
/// shape) into a static-web-server `advanced` config. None when the
/// file carries none of them.
pub(super) fn sws_config(val: &serde_json::Value, spa_fallback: bool) -> Option<String> {
    let esc = |s: &str| s.replace('\\', "\\\\").replace('"', "\\\"");
    // SWS `source` patterns are globs, not Vercel regex — "/(.*)" → "/**".
    let src_glob = |s: &str| -> String {
        if let Some(prefix) = s.strip_suffix("(.*)") {
            format!("{prefix}**")
        } else {
            s.to_string()
        }
    };
    let mut rules = String::new();

    if let Some(redirects) = val.get("redirects").and_then(|v| v.as_array()) {
        for r in redirects {
            let (Some(src), Some(dst)) = (r["source"].as_str(), r["destination"].as_str()) else {
                continue;
            };
            // SWS accepts only 301/302 — map permanent→301, everything
            // else→302 (vercel's 307/308 have no SWS equivalent).
            let requested = r["status_code"].as_i64().or_else(|| r["status"].as_i64());
            let permanent = requested
                .map(|k| k == 301 || k == 308)
                .unwrap_or(r["permanent"].as_bool() == Some(true));
            let kind = if permanent { 301 } else { 302 };
            rules += &format!(
                "[[advanced.redirects]]\nsource = \"{}\"\ndestination = \"{}\"\nkind = {kind}\n\n",
                esc(&src_glob(src)),
                esc(dst)
            );
        }
    }
    if let Some(rewrites) = val.get("rewrites").and_then(|v| v.as_array()) {
        for r in rewrites {
            let (Some(src), Some(dst)) = (r["source"].as_str(), r["destination"].as_str()) else {
                continue;
            };
            rules += &format!(
                "[[advanced.rewrites]]\nsource = \"{}\"\ndestination = \"{}\"\n\n",
                esc(&src_glob(src)),
                esc(dst)
            );
        }
    }
    if let Some(headers) = val.get("headers").and_then(|v| v.as_array()) {
        for h in headers {
            let Some(src) = h["source"].as_str() else {
                continue;
            };
            let entries = h["headers"].as_array();
            let mut block = format!(
                "[[advanced.headers]]\nsource = \"{}\"\n",
                esc(&src_glob(src))
            );
            if let Some(entries) = entries {
                // SWS expects a single header-name → value map under
                // `[advanced.headers.headers]`, not an array of
                // `{key, value}` pairs.
                let mut map = String::from("[advanced.headers.headers]\n");
                for e in entries {
                    let (Some(k), Some(v)) = (e["key"].as_str(), e["value"].as_str()) else {
                        continue;
                    };
                    map += &format!("\"{}\" = \"{}\"\n", esc(k), esc(v));
                }
                if !entries.is_empty() {
                    block += &map;
                }
            }
            rules += &block;
            rules += "\n\n";
        }
    }

    if rules.is_empty() && !spa_fallback {
        return None;
    }
    // A config file replaces SERVER_* envs wholesale — root (and the SPA
    // fallback when requested) must be restated under [general].
    let mut out = String::from("[general]\nroot = \"/public\"\n");
    if spa_fallback {
        out += "page-fallback = \"/public/index.html\"\n";
    }
    if !rules.is_empty() {
        out += &format!("\n[advanced]\n{rules}");
    }
    Some(out)
}
