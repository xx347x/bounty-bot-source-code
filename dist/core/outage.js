/**
 * Telling "the database is not there" apart from "this query was wrong".
 *
 * On 2026-10-18 Neon's free quota ran out and every query failed with
 * 53000 "Your account or project has exceeded the quota", which took every
 * prefix command down with it. An outage is now handled as an outage: config
 * lookups fall back to defaults, the pool stops asking for a minute at a time,
 * the log gets one line instead of a stack trace per message, and users get
 * a plain "saved data is unavailable" instead of "something broke".
 *
 * A database bounty can't log in to counts too. Moving to Supabase means
 * pasting a new DATABASE_URL by hand, and a wrong password or project id
 * there used to stop startup at the migrations, so the launcher restarted
 * bounty over and over. Now bounty stays online on defaults, and the log
 * line names the reason.
 */
const NET_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);
/** TLS failures while connecting, from Node rather than Postgres. */
const TLS_CODES = new Set(['SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID']);
/**
 * Postgres classes 53 (insufficient resources, which is how Neon reports a
 * spent quota), 57P (shut down / cannot connect now), 08 (connection) and 28
 * (login refused, e.g. 28P01 wrong password), 3D000 (no such database), the
 * usual network and TLS failures, Supabase's pooler refusing an unknown
 * project or user, and bounty's own DB_DOWN from the paused pool.
 */
export function isDatabaseOutage(err, depth = 0) {
    if (!err || typeof err !== 'object')
        return false;
    // Drizzle wraps the real Postgres error ("Failed query: …") and keeps it as `cause`.
    if (err.cause && depth < 3 && isDatabaseOutage(err.cause, depth + 1))
        return true;
    const code = String(err.code ?? '');
    if (code === 'DB_DOWN' || code === '3D000' || /^(53|57P|08|28)/.test(code) || NET_CODES.has(code) || TLS_CODES.has(code))
        return true;
    return /exceeded the (compute time |data transfer )?quota|Connection terminated|timeout exceeded when trying to connect|Tenant or user not found|password authentication failed|does not support SSL/i.test(String(err.message ?? ''));
}
