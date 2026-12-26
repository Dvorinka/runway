//! Opt-in instance quotas (admin policy via `INSTANCE_*` env vars).
//! Every check returns the first violated bucket with current/limit,
//! a UTC reset timestamp, and a retry delay for `Retry-After`.

#[cfg(test)]
use chrono::TimeZone;
use chrono::{Datelike, Duration, Utc};
use sqlx::PgPool;

use crate::config::Settings;
use crate::error::Result;

pub struct QuotaViolation {
    pub bucket: &'static str,
    pub current: i64,
    pub limit: i64,
    pub reset_at: chrono::DateTime<Utc>,
    pub retry_after: u64,
    pub suggestion: &'static str,
}

fn next_utc_day(now: chrono::DateTime<Utc>) -> chrono::DateTime<Utc> {
    (now.date_naive() + Duration::days(1))
        .and_hms_opt(0, 0, 0)
        .expect("valid midnight")
        .and_utc()
}

fn next_utc_month(now: chrono::DateTime<Utc>) -> chrono::DateTime<Utc> {
    let (ny, nm) = if now.month() == 12 {
        (now.year() + 1, 1)
    } else {
        (now.year(), now.month() + 1)
    };
    chrono::NaiveDate::from_ymd_opt(ny, nm, 1)
        .expect("valid month start")
        .and_hms_opt(0, 0, 0)
        .expect("valid midnight")
        .and_utc()
}

fn seconds_until(reset_at: chrono::DateTime<Utc>, now: chrono::DateTime<Utc>) -> u64 {
    (reset_at - now).num_seconds().max(1) as u64
}

/// Check configured quotas for a team. `None` when the instance has no
/// limits configured or all buckets are under their limit.
pub async fn check(
    db: &PgPool,
    settings: &Settings,
    team_id: &str,
) -> Result<Option<QuotaViolation>> {
    let now = Utc::now();

    if let Some(limit) = settings.max_deploys_per_day_per_team {
        let day_start = now
            .date_naive()
            .and_hms_opt(0, 0, 0)
            .expect("valid midnight")
            .and_utc();
        let current: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM deployment d
             JOIN project p ON p.id = d.project_id
             WHERE p.team_id = $1 AND d.created_at >= $2",
        )
        .bind(team_id)
        .bind(day_start)
        .fetch_one(db)
        .await?;
        if current >= limit {
            let reset_at = next_utc_day(now);
            return Ok(Some(QuotaViolation {
                bucket: "deploys_per_day",
                current,
                limit,
                reset_at,
                retry_after: seconds_until(reset_at, now),
                suggestion: "wait for the daily reset or lower deployment frequency",
            }));
        }
    }

    if let Some(limit) = settings.max_concurrent_builds {
        let current: i64 =
            sqlx::query_scalar("SELECT count(*) FROM deployment WHERE conclusion IS NULL")
                .fetch_one(db)
                .await?;
        if current >= limit {
            let reset_at = now + Duration::seconds(60);
            return Ok(Some(QuotaViolation {
                bucket: "concurrent_builds",
                current,
                limit,
                reset_at,
                retry_after: 60,
                suggestion: "wait for an in-flight build to finish or cancel one",
            }));
        }
    }

    if let Some(limit) = settings.instance_bandwidth_cap_bytes {
        let month_start = chrono::NaiveDate::from_ymd_opt(now.year(), now.month(), 1)
            .expect("valid month start")
            .and_hms_opt(0, 0, 0)
            .expect("valid midnight")
            .and_utc();
        let current: i64 = sqlx::query_scalar(
            "SELECT coalesce(sum(delta), 0)::bigint FROM (
                 SELECT (max(m.net_tx) - min(m.net_tx))
                      + (max(m.net_rx) - min(m.net_rx)) AS delta
                 FROM deployment_metric m
                 JOIN deployment d ON d.id = m.deployment_id
                 JOIN project p ON p.id = d.project_id
                 WHERE p.team_id = $1 AND m.ts >= $2
                 GROUP BY m.deployment_id
             ) t",
        )
        .bind(team_id)
        .bind(month_start)
        .fetch_one(db)
        .await?;
        if current >= limit {
            let reset_at = next_utc_month(now);
            return Ok(Some(QuotaViolation {
                bucket: "bandwidth_bytes",
                current,
                limit,
                reset_at,
                retry_after: seconds_until(reset_at, now),
                suggestion: "wait for the monthly reset or raise INSTANCE_BANDWIDTH_CAP_BYTES",
            }));
        }
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reset_boundaries_are_utc_midnight() {
        let now = Utc.with_ymd_and_hms(2026, 12, 24, 10, 15, 30).unwrap();
        assert_eq!(
            next_utc_day(now),
            Utc.with_ymd_and_hms(2026, 12, 25, 0, 0, 0).unwrap()
        );
        assert_eq!(
            next_utc_month(now),
            Utc.with_ymd_and_hms(2027, 1, 1, 0, 0, 0).unwrap()
        );
        assert_eq!(
            seconds_until(next_utc_day(now), now),
            13 * 3600 + 44 * 60 + 30
        );
    }
}
