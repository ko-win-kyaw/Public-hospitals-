
'use strict';

// 
=========================
functions/shared/fan-out.js
================================================================
// EmotioN FANOUT WORKER
// Production-oriented shared engine
// Handles:
// 1. Badge Post Follower Fanout
// 2. Page Post Follower Fanout
// ================================================================

// ------------------------------------------------
// 1. WORKER LIMITS
// ------------------------------------------------

const MAX_BATCH_SIZE = 3;
const PAGE_SIZE = 500;
const MAX_PAGES_PER_JOB = 5;
const MAX_CONCURRENT_JOBS = 3;
const LEASE_SECONDS = 300;

// ------------------------------------------------
// 2. RPC CONFIGURATION
// ------------------------------------------------

const CONFIG = Object.freeze({
    badge: {
        claim: 'claim_badge_post_fanout_batch',
        process: 'process_badge_post_fanout_page'
    },

    page: {
        claim: 'claim_page_post_fanout_batch',
        process: 'process_page_post_fanout_page'
    }
});

// ------------------------------------------------
// 3. JSON RESPONSE
// ------------------------------------------------

function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff'
        }
    });
}

// ------------------------------------------------
// 4. SECRET COMPARISON
// ------------------------------------------------

function safeSecretCompare(expected, supplied) {
    if (
        typeof expected !== 'string' ||
        typeof supplied !== 'string' ||
        expected.length === 0 ||
        expected.length !== supplied.length
    ) {
        return false;
    }

    let difference = 0;

    for (let i = 0; i < expected.length; i++) {
        difference |=
            expected.charCodeAt(i) ^
            supplied.charCodeAt(i);
    }

    return difference === 0;
}

// ------------------------------------------------
// 5. UUID VALIDATION
// ------------------------------------------------

function validUuid(value) {
    return (
        typeof value === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    );
}

// ------------------------------------------------
// 6. SUPABASE RPC
// ------------------------------------------------

async function supabaseRpc(name, args, env) {
    if (
        typeof env.SUPABASE_URL !== 'string' ||
        typeof env.SUPABASE_SERVICE_ROLE_KEY !== 'string' ||
        !env.SUPABASE_URL ||
        !env.SUPABASE_SERVICE_ROLE_KEY
    ) {
        throw new Error('SUPABASE_CONFIGURATION_ERROR');
    }

    const baseUrl = env.SUPABASE_URL.replace(/\/+$/, '');

    const response = await fetch(
        `${baseUrl}/rest/v1/rpc/${name}`,
        {
            method: 'POST',

            headers: {
                'Content-Type': 'application/json',
                'apikey': env.SUPABASE_SERVICE_ROLE_KEY,
                'Authorization':
                    `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
            },

            body: JSON.stringify(args)
        }
    );

    if (!response.ok) {
        throw new Error(
            `RPC_${name}_HTTP_${response.status}`
        );
    }

    return await response.json();
}

// ------------------------------------------------
// 7. CLAIM RESPONSE VALIDATION
// ------------------------------------------------

function validateJobs(jobs) {
    if (
        !Array.isArray(jobs) ||
        jobs.length > MAX_BATCH_SIZE
    ) {
        throw new Error('INVALID_CLAIM_RESPONSE');
    }

    if (jobs.length === 0) {
        return null;
    }

    const token = jobs[0]?.claim_token;
    const ids = new Set();

    if (!validUuid(token)) {
        throw new Error('INVALID_CLAIM_TOKEN');
    }

    for (const job of jobs) {
        const id = String(job?.id ?? '');

        if (
            !job ||
            !/^[1-9]\d{0,18}$/.test(id) ||
            !validUuid(job.actor_user_id) ||
            job.claim_token !== token ||
            ids.has(id)
        ) {
            throw new Error('INVALID_CLAIMED_JOB');
        }

        ids.add(id);
    }

    return token;
}

// ------------------------------------------------
// 8. PROCESS ONE FANOUT JOB
// ------------------------------------------------

async function processOneJob(
    job,
    claimToken,
    config,
    env
) {
    const queueId = String(job.id);

    let pages = 0;
    let processed = 0;

    try {
        while (pages < MAX_PAGES_PER_JOB) {
            const result = await supabaseRpc(
                config.process,
                {
                    p_queue_id: queueId,
                    p_claim_token: claimToken,
                    p_page_size: PAGE_SIZE,
                    p_lease_seconds: LEASE_SECONDS
                },
                env
            );

            if (
                !Array.isArray(result) ||
                result.length !== 1
            ) {
                throw new Error(
                    'INVALID_PROCESS_RESPONSE'
                );
            }

            const row = result[0];

            if (
                !row ||
                !Number.isInteger(row.processed_count) ||
                row.processed_count < 0 ||
                typeof row.has_more !== 'boolean' ||
                typeof row.job_status !== 'string'
            ) {
                throw new Error(
                    'INVALID_PROCESS_RESULT'
                );
            }

            pages++;
            processed += row.processed_count;

            // Claim was lost or expired.
            if (row.job_status === 'not_claimed') {
                return {
                    status: 'stale',
                    pages,
                    processed
                };
            }

            // Database marked the job failed.
            if (row.job_status === 'failed') {
                return {
                    status: 'failed',
                    pages,
                    processed
                };
            }

            // Job completed successfully.
            if (row.job_status === 'completed') {
                if (row.has_more) {
                    throw new Error(
                        'INVALID_COMPLETION_STATE'
                    );
                }

                return {
                    status: 'completed',
                    pages,
                    processed
                };
            }

            // Job must remain processing when more data exists.
            if (
                row.job_status !== 'processing' ||
                !row.has_more
            ) {
                throw new Error(
                    'INVALID_JOB_STATE'
                );
            }
        }

        // Maximum pages reached.
        // Job remains processing.
        // Its lease will be renewed by the RPC.
        // Another worker can continue after lease expiry.

        return {
            status: 'continued',
            pages,
            processed
        };

    } catch (error) {
        console.error(
            'Fanout job error:',
            error?.message || 'Unknown error'
        );

        // Do not release an uncertain claim.
        // Allow database lease recovery.

        return {
            status: 'lease',
            pages,
            processed
        };
    }
}

// ------------------------------------------------
// 9. BOUNDED CONCURRENCY
// ------------------------------------------------

async function runBounded(
    items,
    concurrency,
    handler
) {
    let next = 0;

    const results = new Array(items.length);

    const workerCount = Math.min(
        concurrency,
        items.length
    );

    const workers = Array.from(
        { length: workerCount },
        async () => {
            while (true) {
                const index = next++;

                if (index >= items.length) {
                    return;
                }

                results[index] = await handler(
                    items[index]
                );
            }
        }
    );

    await Promise.all(workers);

    return results;
}

// ------------------------------------------------
// 10. FANOUT WORKER ENTRY
// ------------------------------------------------

export async function runFanout(
    request,
    env,
    kind
) {
    try {
        // ----------------------------------------
        // Method validation
        // ----------------------------------------

        if (request.method !== 'POST') {
            return jsonResponse(
                {
                    success: false,
                    error: 'Method not allowed'
                },
                405
            );
        }

        // ----------------------------------------
        // Configuration validation
        // ----------------------------------------

        if (
            !CONFIG[kind] ||
            typeof env.SUPABASE_URL !== 'string' ||
            !env.SUPABASE_URL ||
            typeof env.SUPABASE_SERVICE_ROLE_KEY !== 'string' ||
            !env.SUPABASE_SERVICE_ROLE_KEY ||
            typeof env.FANOUT_SECRET !== 'string' ||
            env.FANOUT_SECRET.length < 32
        ) {
            return jsonResponse(
                {
                    success: false,
                    error: 'Worker configuration missing'
                },
                500
            );
        }

        // ----------------------------------------
        // Authentication
        // ----------------------------------------

        const suppliedSecret =
            request.headers.get(
                'X-EmotioN-Fanout-Secret'
            ) || '';

        if (
            !safeSecretCompare(
                env.FANOUT_SECRET,
                suppliedSecret
            )
        ) {
            return jsonResponse(
                {
                    success: false,
                    error: 'Unauthorized'
                },
                401
            );
        }

        // ----------------------------------------
        // Select worker
        // ----------------------------------------

        const config = CONFIG[kind];

        // ----------------------------------------
        // Claim queue jobs
        // ----------------------------------------

        const jobs = await supabaseRpc(
            config.claim,
            {
                p_batch_size: MAX_BATCH_SIZE,
                p_lease_seconds: LEASE_SECONDS
            },
            env
        );

        const claimToken = validateJobs(jobs);

        // ----------------------------------------
        // No jobs available
        // ----------------------------------------

        if (!claimToken) {
            return jsonResponse({
                success: true,
                type: kind,
                claimed: 0,
                completed: 0,
                continued: 0,
                failed: 0,
                stale: 0,
                lease: 0,
                processed: 0
            });
        }

        // ----------------------------------------
        // Process claimed jobs
        // ----------------------------------------

        const results = await runBounded(
            jobs,
            MAX_CONCURRENT_JOBS,

            job => processOneJob(
                job,
                claimToken,
                config,
                env
            )
        );

        // ----------------------------------------
        // Result counters
        // ----------------------------------------

        const counts = {
            completed: 0,
            continued: 0,
            failed: 0,
            stale: 0,
            lease: 0,
            processed: 0
        };

        for (const result of results) {
            if (
                result &&
                Object.hasOwn(
                    counts,
                    result.status
                )
            ) {
                counts[result.status]++;

                counts.processed +=
                    result.processed || 0;

            } else {
                counts.lease++;
            }
        }

        // ----------------------------------------
        // Final response
        // ----------------------------------------

        return jsonResponse({
            success: true,
            type: kind,
            claimed: jobs.length,
            ...counts
        });

    } catch (error) {
        console.error(
            'Fanout worker failed:',
            error?.message || 'Unknown error'
        );

        return jsonResponse(
            {
                success: false,
                error: 'Fanout processing failed'
            },
            500
        );
    }
}


// functions/api/push/batch.js//

// ============================================================
// EmotioN BATCH WEB PUSH WORKER
// functions/api/push/batch.js
//
// Active-device-only
// Claim-token protected
// Bounded concurrency
// Per-item retry with database backoff
// ============================================================

import {
    sendPushNotification
} from '@mmmike/web-push/send';

// ------------------------------------------------------------
// CONFIGURATION
// ------------------------------------------------------------

const MAX_BATCH_SIZE = 10;
const MAX_SUBSCRIPTIONS_PER_USER = 20;

const MAX_CONCURRENT_ITEMS = 5;
const MAX_CONCURRENT_SUBSCRIPTIONS = 4;

const LEASE_SECONDS = 900;
const PUSH_TTL_SECONDS = 86400;
const PUSH_TIMEOUT_MS = 10000;

const MAX_BODY_LENGTH = 300;

const ALLOWED_PUSH_HOSTS = [
    'fcm.googleapis.com',
    'push.services.mozilla.com',
    'push.apple.com'
];

const ALLOWED_NOTIFICATION_TYPES = new Set([
    'reaction',
    'comment',
    'comment_reply',
    'share',
    'badge_post',
    'page_post'
]);

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const QUEUE_ID_PATTERN = /^[1-9]\d{0,18}$/;

const DEVICE_ID_PATTERN =
    /^dev_[A-Za-z0-9-]{8,100}$/;

// ------------------------------------------------------------
// JSON RESPONSE
// ------------------------------------------------------------

function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff'
        }
    });
}

// ------------------------------------------------------------
// CONSTANT-TIME SECRET COMPARISON
// ------------------------------------------------------------

function safeSecretCompare(expected, supplied) {
    if (
        typeof expected !== 'string' ||
        typeof supplied !== 'string' ||
        !expected ||
        expected.length !== supplied.length
    ) {
        return false;
    }

    let difference = 0;

    for (let i = 0; i < expected.length; i++) {
        difference |=
            expected.charCodeAt(i) ^
            supplied.charCodeAt(i);
    }

    return difference === 0;
}

// ------------------------------------------------------------
// SAFE TEXT
// ------------------------------------------------------------

function sanitizeText(value, maxLength) {
    if (typeof value !== 'string') {
        return '';
    }

    return value
        .replace(
            /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,
            ''
        )
        .trim()
        .slice(0, maxLength);
}

// ------------------------------------------------------------
// PUSH ENDPOINT VALIDATION
// ------------------------------------------------------------

function isAllowedPushEndpoint(value) {
    if (typeof value !== 'string') {
        return false;
    }

    try {
        const url = new URL(value);

        if (
            url.protocol !== 'https:' ||
            url.username ||
            url.password ||
            url.port
        ) {
            return false;
        }

        return ALLOWED_PUSH_HOSTS.some(host =>
            url.hostname === host ||
            url.hostname.endsWith('.' + host)
        );

    } catch {
        return false;
    }
}

// ------------------------------------------------------------
// HTTP ERROR STATUS
// ------------------------------------------------------------

function getHttpStatus(error) {
    return Number(
        error?.statusCode ||
        error?.status ||
        error?.response?.status ||
        0
    );
}

// ------------------------------------------------------------
// SUPABASE RPC
// ------------------------------------------------------------

async function supabaseRpc(name, args, env) {
    const baseUrl =
        env.SUPABASE_URL.replace(/\/+$/, '');

    const response = await fetch(
        `${baseUrl}/rest/v1/rpc/${name}`,
        {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                apikey: env.SUPABASE_SERVICE_ROLE_KEY,
                Authorization:
                    `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
            },
            body: JSON.stringify(args)
        }
    );

    if (!response.ok) {
        throw new Error(
            `RPC_${name}_HTTP_${response.status}`
        );
    }

    return response.json();
}

// ------------------------------------------------------------
// DELETE EXPIRED SUBSCRIPTION
// ------------------------------------------------------------

async function deleteExpiredSubscription(row, env) {
    if (
        !row ||
        !UUID_PATTERN.test(
            String(row.subscription_id || '')
        ) ||
        !UUID_PATTERN.test(
            String(row.user_id || '')
        ) ||
        !DEVICE_ID_PATTERN.test(
            String(row.device_id || '')
        )
    ) {
        return false;
    }

    const baseUrl =
        env.SUPABASE_URL.replace(/\/+$/, '');

    const query = new URLSearchParams({
        id: `eq.${row.subscription_id}`,
        user_id: `eq.${row.user_id}`,
        device_id: `eq.${row.device_id}`
    });

    const response = await fetch(
        `${baseUrl}/rest/v1/push_subscriptions?${query}`,
        {
            method: 'DELETE',
            headers: {
                apikey: env.SUPABASE_SERVICE_ROLE_KEY,
                Authorization:
                    `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
                Prefer: 'return=minimal'
            }
        }
    );

    return response.ok;
}

// ------------------------------------------------------------
// BUILD NOTIFICATION
// ------------------------------------------------------------

function buildNotification(notification) {
    if (
        !notification ||
        !ALLOWED_NOTIFICATION_TYPES.has(
            notification.notification_type
        )
    ) {
        return null;
    }

    let title;

    switch (notification.notification_type) {
        case 'reaction':
            title = 'EmotioN — Like';
            break;

        case 'comment':
            title = 'EmotioN — Comment';
            break;

        case 'comment_reply':
            title = 'EmotioN — Reply';
            break;

        case 'share':
            title = 'EmotioN — Shared Post';
            break;

        case 'badge_post':
            title = 'EmotioN — Badge Post';
            break;

        case 'page_post':
            title = 'EmotioN — Page Post';
            break;

        default:
            return null;
    }

    const body =
        sanitizeText(
            notification.message,
            MAX_BODY_LENGTH
        ) ||
        'သင့်အကောင့်တွင် Notification အသစ်ရှိပါသည်။';

    const postId = String(
        notification.target_id || ''
    ).trim();

    const postType = String(
        notification.target_post_type ||
        (
            ['feed', 'profile', 'page'].includes(
                notification.target_type
            )
                ? notification.target_type
                : ''
        )
    ).trim().toLowerCase();

    const commentId = String(
        notification.target_comment_id || ''
    ).trim();

    let url = '/user.html?tab=notiTab';

    if (
        UUID_PATTERN.test(postId) &&
        ['feed', 'profile', 'page'].includes(postType)
    ) {
        const params = new URLSearchParams();

        params.set('post', postId);
        params.set('postType', postType);

        if (
            (
                notification.notification_type === 'comment' ||
                notification.notification_type === 'comment_reply'
            ) &&
            UUID_PATTERN.test(commentId)
        ) {
            params.set('comment', commentId);
        }

        url = '/user.html?' + params.toString();
    }

    return {
        title,
        body,
        url
    };
}

// ------------------------------------------------------------
// FINISH ONE QUEUE ITEM
// ------------------------------------------------------------

async function finishItem(
    queueId,
    claimToken,
    success,
    error,
    env
) {
    const result = await supabaseRpc(
        'finish_push_delivery_item',
        {
            p_queue_id: queueId,
            p_claim_token: claimToken,
            p_success: success,
            p_error: error || null
        },
        env
    );

    return result === true;
}

// ------------------------------------------------------------
// SKIP ONE QUEUE ITEM
// ------------------------------------------------------------

async function skipItem(
    queueId,
    claimToken,
    reason,
    env
) {
    const result = await supabaseRpc(
        'skip_push_delivery_item',
        {
            p_queue_id: queueId,
            p_claim_token: claimToken,
            p_reason: reason
        },
        env
    );

    return result === true;
}

// ------------------------------------------------------------
// SAFE SKIP RESULT
// ------------------------------------------------------------

async function completeSkip(
    queueId,
    claimToken,
    reason,
    env
) {
    const updated = await skipItem(
        queueId,
        claimToken,
        reason,
        env
    );

    return updated ? 'skipped' : 'stale';
}

// ------------------------------------------------------------
// VALIDATE SUBSCRIPTIONS
// ------------------------------------------------------------

function getValidSubscriptions(
    rows,
    recipientId
) {
    if (!Array.isArray(rows)) {
        return [];
    }

    const valid = [];
    const seen = new Set();

    for (const row of rows) {
        if (
            !row ||
            row.user_id !== recipientId ||
            !UUID_PATTERN.test(
                String(row.subscription_id || '')
            ) ||
            !DEVICE_ID_PATTERN.test(
                String(row.device_id || '')
            ) ||
            typeof row.p256dh !== 'string' ||
            typeof row.auth !== 'string' ||
            !row.p256dh ||
            !row.auth ||
            !isAllowedPushEndpoint(row.endpoint)
        ) {
            continue;
        }

        const id = String(row.subscription_id);

        if (seen.has(id)) {
            continue;
        }

        seen.add(id);
        valid.push(row);

        if (
            valid.length >=
            MAX_SUBSCRIPTIONS_PER_USER
        ) {
            break;
        }
    }

    return valid;
}

// ------------------------------------------------------------
// SEND ONE SUBSCRIPTION
// ------------------------------------------------------------

async function sendOneSubscription(
    row,
    payload,
    vapid,
    env
) {
    const subscription = {
        endpoint: row.endpoint,
        keys: {
            p256dh: row.p256dh,
            auth: row.auth
        }
    };

    try {
        const result = await sendPushNotification(
            subscription,
            payload,
            vapid,
            {
                ttl: PUSH_TTL_SECONDS,
                urgency: 'high',
                timeoutMs: PUSH_TIMEOUT_MS
            }
        );

        // Library resolves false for HTTP 404/410.

        if (result === false) {
            const deleted =
                await deleteExpiredSubscription(row, env);

            return deleted
                ? 'expired'
                : 'failed';
        }

        // Push provider accepted this subscription.

        return 'accepted';

    } catch (error) {
        const status = getHttpStatus(error);

        if (status === 404 || status === 410) {
            const deleted =
                await deleteExpiredSubscription(row, env);

            return deleted
                ? 'expired'
                : 'failed';
        }

        // Never log endpoints, keys, tokens, or secrets.

        console.error(
            'Batch subscription failed:',
            status || error?.name || 'Unknown error'
        );

        return 'failed';
    }
}

// ------------------------------------------------------------
// BOUNDED CONCURRENCY
// ------------------------------------------------------------

async function runBounded(
    items,
    concurrency,
    handler
) {
    if (!Array.isArray(items) || items.length === 0) {
        return;
    }

    let nextIndex = 0;

    const workerCount = Math.min(
        concurrency,
        items.length
    );

    const workers = Array.from(
        { length: workerCount },
        async () => {
            while (true) {
                const index = nextIndex++;

                if (index >= items.length) {
                    return;
                }

                try {
                    await handler(items[index], index);

                } catch (error) {
                    // Keep one failed item from stopping
                    // the remaining bounded workers.

                    console.error(
                        'Bounded worker failed:',
                        error?.name || 'Unknown error'
                    );
                }
            }
        }
    );

    await Promise.all(workers);
}

// ------------------------------------------------------------
// PROCESS ONE QUEUE ITEM
// ------------------------------------------------------------

async function processQueueItem(
    job,
    notification,
    subscriptionRows,
    claimToken,
    vapid,
    env
) {
    const queueId = String(job.id);

    try {
        if (!notification) {
            return await completeSkip(
                queueId,
                claimToken,
                'INVALID_NOTIFICATION_OR_MISSING_DETAILS',
                env
            );
        }

        if (
            !UUID_PATTERN.test(
                String(notification.recipient_id || '')
            ) ||
            notification.recipient_id !== job.recipient_id ||
            !UUID_PATTERN.test(
                String(notification.actor_user_id || '')
            ) ||
            notification.actor_user_id ===
                notification.recipient_id ||
            !QUEUE_ID_PATTERN.test(
                String(notification.notification_id || '')
            )
        ) {
            return await completeSkip(
                queueId,
                claimToken,
                'INVALID_NOTIFICATION_RECIPIENT_OR_DETAILS',
                env
            );
        }

        if (
            !ALLOWED_NOTIFICATION_TYPES.has(
                notification.notification_type
            )
        ) {
            return await completeSkip(
                queueId,
                claimToken,
                'UNSUPPORTED_NOTIFICATION',
                env
            );
        }

        const prepared =
            buildNotification(notification);

        if (!prepared) {
            return await completeSkip(
                queueId,
                claimToken,
                'INVALID_NOTIFICATION_CONTENT',
                env
            );
        }

        const validSubscriptions =
            getValidSubscriptions(
                subscriptionRows,
                notification.recipient_id
            );

        if (validSubscriptions.length === 0) {
            return await completeSkip(
                queueId,
                claimToken,
                'NO_VALID_ACTIVE_SUBSCRIPTION',
                env
            );
        }

        const payload = {
            title: prepared.title,
            body: prepared.body,
            url: prepared.url,
            tag:
                `notification-${notification.notification_id}`,
            icon: '/icons/icon-192.png',
            badge: '/icons/icon-192.png'
        };

        const outcomes = {
            accepted: 0,
            expired: 0,
            failed: 0
        };

        // Limit concurrent sends for each recipient.

        await runBounded(
            validSubscriptions,
            MAX_CONCURRENT_SUBSCRIPTIONS,
            async row => {
                const result = await sendOneSubscription(
                    row,
                    payload,
                    vapid,
                    env
                );

                if (
                    Object.prototype.hasOwnProperty.call(
                        outcomes,
                        result
                    )
                ) {
                    outcomes[result]++;
                }
            }
        );

        // At least one provider accepted the notification.
        // Do not retry the entire item and duplicate accepted sends.

        if (outcomes.accepted > 0) {
            const updated = await finishItem(
                queueId,
                claimToken,
                true,
                null,
                env
            );

            return updated ? 'sent' : 'stale';
        }

        // Every valid subscription expired and was removed.

        if (
            outcomes.failed === 0 &&
            outcomes.expired > 0
        ) {
            return await completeSkip(
                queueId,
                claimToken,
                'ALL_SUBSCRIPTIONS_EXPIRED',
                env
            );
        }

        // No provider acceptance:
        // retry using database backoff.

        const updated = await finishItem(
            queueId,
            claimToken,
            false,
            `No provider acceptance; expired=${outcomes.expired}; failed=${outcomes.failed}`,
            env
        );

        return updated ? 'retry' : 'stale';

    } catch (error) {
        console.error(
            'Batch queue item failed:',
            error?.message || 'Unknown error'
        );

        try {
            const updated = await finishItem(
                queueId,
                claimToken,
                false,
                'Batch item processing error',
                env
            );

            return updated ? 'retry' : 'stale';

        } catch {
            // Leave the item leased.
            // It can be reclaimed after lease expiry.

            return 'lease';
        }
    }
}

// ------------------------------------------------------------
// VALIDATE CLAIMED JOBS
// ------------------------------------------------------------

function validateClaimedJobs(jobs) {
    if (!Array.isArray(jobs)) {
        throw new Error('Invalid batch claim response');
    }

    if (jobs.length === 0) {
        return null;
    }

    const claimToken = jobs[0]?.claim_token;

    if (
        !UUID_PATTERN.test(
            String(claimToken || '')
        )
    ) {
        throw new Error('Invalid batch claim token');
    }

    const seenIds = new Set();

    for (const job of jobs) {
        if (
            !job ||
            String(job.claim_token) !== claimToken ||
            !QUEUE_ID_PATTERN.test(String(job.id || '')) ||
            !UUID_PATTERN.test(String(job.recipient_id || '')) ||
            seenIds.has(String(job.id))
        ) {
            throw new Error('Invalid claimed queue row');
        }

        seenIds.add(String(job.id));
    }

    return claimToken;
}

// ------------------------------------------------------------
// BATCH WORKER
// ------------------------------------------------------------

export async function onRequestPost({ request, env }) {
    try {
        // ----------------------------------------------------
        // 1. METHOD
        // ----------------------------------------------------

        if (request.method !== 'POST') {
            return jsonResponse(
                {
                    success: false,
                    error: 'Method not allowed'
                },
                405
            );
        }

        // ----------------------------------------------------
        // 2. SERVER CONFIGURATION
        // ----------------------------------------------------

        if (
            !env.SUPABASE_URL ||
            !env.SUPABASE_SERVICE_ROLE_KEY ||
            !env.VAPID_PUBLIC_KEY ||
            !env.VAPID_PRIVATE_KEY ||
            !env.VAPID_SUBJECT ||
            typeof env.PUSH_BATCH_SECRET !== 'string' ||
            env.PUSH_BATCH_SECRET.length < 32
        ) {
            return jsonResponse(
                {
                    success: false,
                    error: 'Batch worker configuration missing'
                },
                500
            );
        }

        // ----------------------------------------------------
        // 3. AUTHENTICATE BEFORE ANY DATABASE RPC
        // ----------------------------------------------------

        const suppliedSecret =
            request.headers.get(
                'X-EmotioN-Batch-Secret'
            ) || '';

        if (
            !safeSecretCompare(
                env.PUSH_BATCH_SECRET,
                suppliedSecret
            )
        ) {
            return jsonResponse(
                {
                    success: false,
                    error: 'Unauthorized'
                },
                401
            );
        }

        // ----------------------------------------------------
        // 4. CLAIM QUEUE
        // ----------------------------------------------------

        const jobs = await supabaseRpc(
            'claim_push_delivery_batch',
            {
                p_batch_size: MAX_BATCH_SIZE,
                p_lease_seconds: LEASE_SECONDS
            },
            env
        );

        if (!Array.isArray(jobs)) {
            throw new Error('Invalid batch claim response');
        }

        if (jobs.length === 0) {
            return jsonResponse({
                success: true,
                claimed: 0,
                sent: 0,
                skipped: 0,
                retry: 0,
                stale: 0,
                lease: 0
            });
        }

        const claimToken =
            validateClaimedJobs(jobs);

        // ----------------------------------------------------
        // 5. LOAD NOTIFICATION DETAILS ONCE
        // ----------------------------------------------------

        const queueIds = jobs.map(
            job => String(job.id)
        );

        const details = await supabaseRpc(
            'get_push_batch_details',
            {
                p_queue_ids: queueIds,
                p_claim_token: claimToken
            },
            env
        );

        if (!Array.isArray(details)) {
            throw new Error(
                'Invalid batch details response'
            );
        }

        const detailMap = new Map();

        for (const detail of details) {
            if (
                !detail ||
                !QUEUE_ID_PATTERN.test(
                    String(detail.queue_id || '')
                )
            ) {
                continue;
            }

            const queueId = String(detail.queue_id);

            if (detailMap.has(queueId)) {
                throw new Error(
                    'Duplicate notification detail'
                );
            }

            detailMap.set(queueId, detail);
        }

        // ----------------------------------------------------
        // 6. LOAD RECIPIENT SUBSCRIPTIONS ONCE
        // ----------------------------------------------------

        const recipientIds = [
            ...new Set(
                jobs.map(job => String(job.recipient_id))
            )
        ];

        const subscriptionRows = await supabaseRpc(
            'get_push_batch_subscriptions',
            {
                p_recipient_ids: recipientIds
            },
            env
        );

        if (!Array.isArray(subscriptionRows)) {
            throw new Error(
                'Invalid subscription batch response'
            );
        }

        const subscriptionsByUser = new Map();

        for (const row of subscriptionRows) {
            if (
                !row ||
                !UUID_PATTERN.test(
                    String(row.user_id || '')
                ) ||
                !recipientIds.includes(row.user_id)
            ) {
                continue;
            }

            if (
                !subscriptionsByUser.has(row.user_id)
            ) {
                subscriptionsByUser.set(
                    row.user_id,
                    []
                );
            }

            const userRows =
                subscriptionsByUser.get(row.user_id);

            if (
                userRows.length <
                MAX_SUBSCRIPTIONS_PER_USER
            ) {
                userRows.push(row);
            }
        }

        // ----------------------------------------------------
        // 7. PREPARE VAPID
        // ----------------------------------------------------

        const vapid = {
            subject: env.VAPID_SUBJECT,
            publicKey: env.VAPID_PUBLIC_KEY,
            privateKey: env.VAPID_PRIVATE_KEY
        };

        const counts = {
            sent: 0,
            skipped: 0,
            retry: 0,
            stale: 0,
            lease: 0
        };

        // ----------------------------------------------------
        // 8. PROCESS QUEUE WITH BOUNDED CONCURRENCY
        // ----------------------------------------------------

        await runBounded(
            jobs,
            MAX_CONCURRENT_ITEMS,
            async job => {
                const detail =
                    detailMap.get(String(job.id)) || null;

                const subscriptions = detail
                    ? (
                        subscriptionsByUser.get(
                            detail.recipient_id
                        ) || []
                    )
                    : [];

                const result = await processQueueItem(
                    job,
                    detail,
                    subscriptions,
                    claimToken,
                    vapid,
                    env
                );

                if (
                    Object.prototype.hasOwnProperty.call(
                        counts,
                        result
                    )
                ) {
                    counts[result]++;
                }
            }
        );

        // ----------------------------------------------------
        // 9. RESPONSE
        // ----------------------------------------------------

        return jsonResponse({
            success: true,
            claimed: jobs.length,
            sent: counts.sent,
            skipped: counts.skipped,
            retry: counts.retry,
            stale: counts.stale,
            lease: counts.lease
        });

    } catch (error) {
        // Never log request body, secrets, tokens,
        // private keys, or subscription endpoints.

        console.error(
            'Batch push worker failed:',
            error?.message || 'Unknown error'
        );

        return jsonResponse(
            {
                success: false,
                error: 'Batch processing failed'
            },
            500
        );
    }
}


//api/push/public-key.js//
export async function onRequestGet({ env }) {
    const publicKey = env.VAPID_PUBLIC_KEY;

    if (!publicKey) {
        return new Response(
            JSON.stringify({
                success: false,
                error: "Push public key is not configured"
            }),
            {
                status: 503,
                headers: {
                    "Content-Type": "application/json; charset=utf-8",
                    "Cache-Control": "no-store"
                }
            }
        );
    }

    return new Response(
        JSON.stringify({
            success: true,
            publicKey
        }),
        {
            status: 200,
            headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "no-store"
            }
        }
    );
}

//api/push/register.js//

// ============================================================
// EmotioN WEB PUSH REGISTRATION
// functions/api/push/register.js
// Device-bound registration
// ============================================================

const MAX_BODY_BYTES = 16384;

const ALLOWED_APP_ORIGINS = new Set([
    'https://emotion-app-bkh.pages.dev',
    'https://winkyaw.com',
    'https://www.winkyaw.com'
]);

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const DEVICE_PATTERN =
    /^dev_[A-Za-z0-9-]{8,100}$/;

const CREDENTIAL_PATTERN =
    /^[A-Za-z0-9_-]{43}$/;

const ALLOWED_PUSH_HOSTS = [
    'fcm.googleapis.com',
    'push.services.mozilla.com',
    'push.apple.com'
];

// ------------------------------------------------------------
// JSON RESPONSE
// ------------------------------------------------------------

function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff'
        }
    });
}

// ------------------------------------------------------------
// READ LIMITED BODY
// ------------------------------------------------------------

async function readLimitedBody(request) {
    if (!request.body) return '';

    const reader = request.body.getReader();
    const decoder = new TextDecoder();

    let total = 0;
    let result = '';

    try {
        while (true) {
            const { done, value } = await reader.read();

            if (done) break;

            total += value.byteLength;

            if (total > MAX_BODY_BYTES) {
                await reader.cancel();
                return null;
            }

            result += decoder.decode(value, {
                stream: true
            });
        }

        result += decoder.decode();

        return result;

    } finally {
        reader.releaseLock();
    }
}

// ------------------------------------------------------------
// BEARER TOKEN
// ------------------------------------------------------------

function getBearerToken(request) {
    const header =
        request.headers.get('Authorization') || '';

    const match = header.match(/^Bearer\s+(.+)$/i);

    return match ? match[1].trim() : '';
}

// ------------------------------------------------------------
// AUTHENTICATE USER
// ------------------------------------------------------------

async function authenticateUser(request, env) {
    const token = getBearerToken(request);

    if (!token) {
        return { error: jsonResponse({
            success: false,
            error: 'Unauthorized'
        }, 401) };
    }

    const response = await fetch(
        `${env.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1/user`,
        {
            method: 'GET',
            headers: {
                apikey: env.SUPABASE_ANON_KEY ||
                    env.SUPABASE_SERVICE_ROLE_KEY,
                Authorization: `Bearer ${token}`
            }
        }
    );

    if (!response.ok) {
        return { error: jsonResponse({
            success: false,
            error: 'Invalid session'
        }, 401) };
    }

    const user = await response.json();

    if (!UUID_PATTERN.test(user?.id || '')) {
        return { error: jsonResponse({
            success: false,
            error: 'Invalid user'
        }, 401) };
    }

    return { user };
}

// ------------------------------------------------------------
// SUPABASE REST HELPERS
// ------------------------------------------------------------

function supabaseHeaders(env, extra = {}) {
    return {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        ...extra
    };
}

function restUrl(env, table, params = {}) {
    const url = new URL(
        `${env.SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/${table}`
    );

    for (const [key, value] of Object.entries(params)) {
        url.searchParams.set(key, value);
    }

    return url.toString();
}

async function restGet(env, table, params) {
    const response = await fetch(
        restUrl(env, table, params),
        {
            method: 'GET',
            headers: supabaseHeaders(env)
        }
    );

    if (!response.ok) {
        throw new Error(`Database read failed: ${table}`);
    }

    const rows = await response.json();

    if (!Array.isArray(rows)) {
        throw new Error('Invalid database response');
    }

    return rows;
}

// ------------------------------------------------------------
// SHA-256 CREDENTIAL HASH
// ------------------------------------------------------------

async function hashCredential(credential) {
    const bytes = new TextEncoder().encode(credential);

    const digest = await crypto.subtle.digest(
        'SHA-256',
        bytes
    );

    return Array.from(new Uint8Array(digest))
        .map(value => value.toString(16).padStart(2, '0'))
        .join('');
}

// ------------------------------------------------------------
// CONSTANT-TIME HASH COMPARISON
// ------------------------------------------------------------

function safeHashCompare(a, b) {
    if (
        typeof a !== 'string' ||
        typeof b !== 'string' ||
        a.length !== 64 ||
        b.length !== 64
    ) {
        return false;
    }

    let difference = 0;

    for (let i = 0; i < 64; i++) {
        difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }

    return difference === 0;
}

// ------------------------------------------------------------
// VERIFY DEVICE OWNERSHIP AND ACTIVE STATUS
// ------------------------------------------------------------

async function verifyActiveDevice(userId, deviceId, env) {
    const rows = await restGet(env, 'devices', {
        select: 'device_id,user_id,is_active,is_banned',
        device_id: `eq.${deviceId}`,
        user_id: `eq.${userId}`,
        limit: '1'
    });

    if (!Array.isArray(rows) || rows.length !== 1) {
        return false;
    }

    const device = rows[0];

    return (
        device.device_id === deviceId &&
        device.user_id === userId &&
        device.is_active === true &&
        device.is_banned !== true
    );
}

// ------------------------------------------------------------
// VERIFY OR ENROLL DEVICE CREDENTIAL
// ------------------------------------------------------------

async function verifyDeviceCredential(
    userId,
    deviceId,
    credentialHash,
    env
) {
    const rows = await restGet(
        env,
        'device_credentials',
        {
            select: 'credential_hash',
            user_id: `eq.${userId}`,
            device_id: `eq.${deviceId}`,
            limit: '1'
        }
    );

    if (rows.length > 1) {
        throw new Error('Invalid credential records');
    }

    // First enrollment is allowed only after active-device
    // verification has already succeeded.
    if (rows.length === 0) {
        const response = await fetch(
            restUrl(env, 'device_credentials'),
            {
                method: 'POST',
                headers: supabaseHeaders(env, {
                    'Content-Type': 'application/json',
                    Prefer: 'return=minimal'
                }),
                body: JSON.stringify({
                    user_id: userId,
                    device_id: deviceId,
                    credential_hash: credentialHash,
                    last_verified_at: new Date().toISOString()
                })
            }
        );

        if (response.ok) {
            return true;
        }

        // Another registration may have won the first-enrollment
        // race. Re-read and verify instead of replacing the record.
        const retryRows = await restGet(
            env,
            'device_credentials',
            {
                select: 'credential_hash',
                user_id: `eq.${userId}`,
                device_id: `eq.${deviceId}`,
                limit: '1'
            }
        );

        if (
            retryRows.length !== 1 ||
            !safeHashCompare(
                retryRows[0].credential_hash,
                credentialHash
            )
        ) {
            return false;
        }

        return true;
    }

    if (!safeHashCompare(
        rows[0].credential_hash,
        credentialHash
    )) {
        return false;
    }

    // Update verification timestamp only.
    const updateResponse = await fetch(
        restUrl(env, 'device_credentials', {
            user_id: `eq.${userId}`,
            device_id: `eq.${deviceId}`
        }),
        {
            method: 'PATCH',
            headers: supabaseHeaders(env, {
                'Content-Type': 'application/json',
                Prefer: 'return=minimal'
            }),
            body: JSON.stringify({
                last_verified_at: new Date().toISOString()
            })
        }
    );

    if (!updateResponse.ok) {
        throw new Error('Credential verification update failed');
    }

    return true;
}

// ------------------------------------------------------------
// VALIDATE PUSH ENDPOINT
// ------------------------------------------------------------

function isAllowedPushEndpoint(value) {
    try {
        const url = new URL(value);

        if (
            url.protocol !== 'https:' ||
            url.username ||
            url.password ||
            url.port
        ) {
            return false;
        }

        return ALLOWED_PUSH_HOSTS.some(host =>
            url.hostname === host ||
            url.hostname.endsWith('.' + host)
        );

    } catch {
        return false;
    }
}

// ------------------------------------------------------------
// SAVE SUBSCRIPTION WITHOUT REASSIGNING ANOTHER DEVICE
// ------------------------------------------------------------

async function saveSubscription(
    userId,
    deviceId,
    subscription,
    env
) {
    const endpoint = subscription.endpoint;

    const existing = await restGet(
        env,
        'push_subscriptions',
        {
            select: 'id,user_id,device_id',
            endpoint: `eq.${endpoint}`,
            limit: '2'
        }
    );

    if (existing.length > 1) {
        throw new Error('Duplicate push endpoints');
    }

    const record = {
        user_id: userId,
        device_id: deviceId,
        endpoint,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        updated_at: new Date().toISOString()
    };

    if (existing.length === 1) {
        const row = existing[0];

        // Never transfer another user's subscription.
        if (row.user_id !== userId) {
            return false;
        }

        // Existing subscription already belongs to this device.
        if (row.device_id === deviceId) {
            const response = await fetch(
                restUrl(env, 'push_subscriptions', {
                    id: `eq.${row.id}`,
                    user_id: `eq.${userId}`,
                    device_id: `eq.${deviceId}`
                }),
                {
                    method: 'PATCH',
                    headers: supabaseHeaders(env, {
                        'Content-Type': 'application/json',
                        Prefer: 'return=minimal'
                    }),
                    body: JSON.stringify({
                        p256dh: record.p256dh,
                        auth: record.auth,
                        updated_at: record.updated_at
                    })
                }
            );

            return response.ok;
        }

        // Legacy subscription: claim only if device_id is NULL.
        // The NULL condition prevents overwriting a concurrent
        // registration by another device.
        if (row.device_id === null) {
            const response = await fetch(
                restUrl(env, 'push_subscriptions', {
                    id: `eq.${row.id}`,
                    user_id: `eq.${userId}`,
                    device_id: 'is.null'
                }),
                {
                    method: 'PATCH',
                    headers: supabaseHeaders(env, {
                        'Content-Type': 'application/json',
                        Prefer: 'return=representation'
                    }),
                    body: JSON.stringify(record)
                }
            );

            if (!response.ok) {
                return false;
            }

            const updatedRows = await response.json();

            return Array.isArray(updatedRows) &&
                updatedRows.length === 1 &&
                updatedRows[0].user_id === userId &&
                updatedRows[0].device_id === deviceId;
        }

        // Already belongs to another device.
        return false;
    }

    // New subscription.
    const response = await fetch(
        restUrl(env, 'push_subscriptions'),
        {
            method: 'POST',
            headers: supabaseHeaders(env, {
                'Content-Type': 'application/json',
                Prefer: 'return=minimal'
            }),
            body: JSON.stringify(record)
        }
    );

    return response.ok;
}


// ------------------------------------------------------------
// REGISTER PUSH SUBSCRIPTION
// ------------------------------------------------------------

export async function onRequestPost({ request, env }) {
    try {
        if (
            !env.SUPABASE_URL ||
            !env.SUPABASE_SERVICE_ROLE_KEY
        ) {
            return jsonResponse({
                success: false,
                error: 'Server configuration missing'
            }, 500);
        }

        const origin = request.headers.get('Origin');

        if (
            origin &&
            !ALLOWED_APP_ORIGINS.has(origin)
        ) {
            return jsonResponse({
                success: false,
                error: 'Origin not allowed'
            }, 403);
        }

        const contentType =
            request.headers.get('Content-Type') || '';

        if (!contentType.toLowerCase().includes('application/json')) {
            return jsonResponse({
                success: false,
                error: 'JSON required'
            }, 415);
        }

        const rawBody = await readLimitedBody(request);

        if (rawBody === null) {
            return jsonResponse({
                success: false,
                error: 'Request body too large'
            }, 413);
        }

        let input;

        try {
            input = JSON.parse(rawBody);
        } catch {
            return jsonResponse({
                success: false,
                error: 'Invalid JSON'
            }, 400);
        }

        const authResult = await authenticateUser(
            request,
            env
        );

        if (authResult.error) {
            return authResult.error;
        }

        const userId = authResult.user.id;
        const deviceId = input?.device_id;
        const credential = input?.device_credential;
        const subscription = input?.subscription;

        if (!DEVICE_PATTERN.test(deviceId || '')) {
            return jsonResponse({
                success: false,
                error: 'Invalid device ID'
            }, 400);
        }

        if (!CREDENTIAL_PATTERN.test(credential || '')) {
            return jsonResponse({
                success: false,
                error: 'Invalid device credential'
            }, 400);
        }

        if (
            !subscription ||
            !isAllowedPushEndpoint(subscription.endpoint) ||
            typeof subscription.keys?.p256dh !== 'string' ||
            typeof subscription.keys?.auth !== 'string' ||
            !subscription.keys.p256dh ||
            !subscription.keys.auth ||
            subscription.keys.p256dh.length > 256 ||
            subscription.keys.auth.length > 256
        ) {
            return jsonResponse({
                success: false,
                error: 'Invalid push subscription'
            }, 400);
        }

        // Server-side active-device verification.
        const isActive = await verifyActiveDevice(
            userId,
            deviceId,
            env
        );

        if (!isActive) {
            return jsonResponse({
                success: false,
                error: 'This device is not active'
            }, 403);
        }

        const credentialHash =
            await hashCredential(credential);

        const credentialValid =
            await verifyDeviceCredential(
                userId,
                deviceId,
                credentialHash,
                env
            );

        if (!credentialValid) {
            return jsonResponse({
                success: false,
                error: 'Device credential verification failed'
            }, 403);
        }

        const saved = await saveSubscription(
            userId,
            deviceId,
            subscription,
            env
        );

        if (!saved) {
            return jsonResponse({
                success: false,
                error: 'Subscription belongs to another device'
            }, 409);
        }

        return jsonResponse({
            success: true,
            registered: true
        });

    } catch (error) {
        console.error(
            'Push registration failed:',
            error?.message || 'Unknown error'
        );

        return jsonResponse({
            success: false,
            error: 'Push registration failed'
        }, 500);
    }
}

//api/push/send.js//

// ============================================================
// EmotioN WEB PUSH SENDER
// functions/api/push/send.js
// Active-device-only push delivery
// ============================================================

import {
    sendPushNotification
} from '@mmmike/web-push/send';

const MAX_SUBSCRIPTIONS_PER_USER = 20;
const MAX_BODY_BYTES = 4096;

const ALLOWED_PUSH_HOSTS = [
    'fcm.googleapis.com',
    'push.services.mozilla.com',
    'push.apple.com'
];

const ALLOWED_APP_ORIGINS = new Set([
    'https://emotion-app-bkh.pages.dev',
    'https://winkyaw.com',
    'https://www.winkyaw.com'
]);

const ALLOWED_NOTIFICATION_TYPES = new Set([
    'reaction',
    'comment',
    'comment_reply'
]);

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// ------------------------------------------------------------
// JSON RESPONSE
// ------------------------------------------------------------

function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff'
        }
    });
}

// ------------------------------------------------------------
// CONSTANT-TIME SECRET COMPARISON
// ------------------------------------------------------------

function safeSecretCompare(expected, supplied) {
    if (
        typeof expected !== 'string' ||
        typeof supplied !== 'string' ||
        !expected ||
        expected.length !== supplied.length
    ) {
        return false;
    }

    let difference = 0;

    for (let i = 0; i < expected.length; i++) {
        difference |=
            expected.charCodeAt(i) ^ supplied.charCodeAt(i);
    }

    return difference === 0;
}

// ------------------------------------------------------------
// READ LIMITED REQUEST BODY
// ------------------------------------------------------------

async function readLimitedBody(request, maxBytes) {
    if (!request.body) {
        return '';
    }

    const reader = request.body.getReader();
    const decoder = new TextDecoder();

    let totalBytes = 0;
    let result = '';

    try {
        while (true) {
            const { done, value } = await reader.read();

            if (done) break;

            totalBytes += value.byteLength;

            if (totalBytes > maxBytes) {
                await reader.cancel();
                return null;
            }

            result += decoder.decode(value, {
                stream: true
            });
        }

        result += decoder.decode();

        return result;

    } finally {
        reader.releaseLock();
    }
}

// ------------------------------------------------------------
// AUTH TOKEN
// ------------------------------------------------------------

function getBearerToken(request) {
    const header =
        request.headers.get('Authorization') || '';

    const match = header.match(/^Bearer\s+(.+)$/i);

    return match ? match[1].trim() : '';
}

// ------------------------------------------------------------
// SAFE TEXT
// ------------------------------------------------------------

function sanitizeText(value, maxLength) {
    if (typeof value !== 'string') {
        return '';
    }

    return value
        .replace(
            /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,
            ''
        )
        .trim()
        .slice(0, maxLength);
}

// ------------------------------------------------------------
// SAFE NOTIFICATION URL
// ------------------------------------------------------------

function sanitizeNotificationUrl(value) {
    if (
        typeof value !== 'string' ||
        !value.trim()
    ) {
        return '/user.html';
    }

    try {
        const url = new URL(
            value,
            'https://winkyaw.com'
        );

        if (
            !ALLOWED_APP_ORIGINS.has(url.origin) ||
            url.protocol !== 'https:' ||
            url.username ||
            url.password
        ) {
            return '/user.html';
        }

        return url.pathname + url.search + url.hash;

    } catch {
        return '/user.html';
    }
}

// ------------------------------------------------------------
// PUSH ENDPOINT VALIDATION
// ------------------------------------------------------------

function isAllowedPushEndpoint(value) {
    try {
        const url = new URL(value);

        if (
            url.protocol !== 'https:' ||
            url.username ||
            url.password ||
            url.port
        ) {
            return false;
        }

        return ALLOWED_PUSH_HOSTS.some(host =>
            url.hostname === host ||
            url.hostname.endsWith('.' + host)
        );

    } catch {
        return false;
    }
}

// ------------------------------------------------------------
// AUTHENTICATE NORMAL USER REQUEST
// ------------------------------------------------------------

async function authenticateUser(request, env) {
    const supabaseUrl = env.SUPABASE_URL;
    const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
    const anonKey = env.SUPABASE_ANON_KEY;

    const token = getBearerToken(request);

    if (!token) {
        return {
            error: jsonResponse(
                {
                    success: false,
                    error: 'Unauthorized'
                },
                401
            )
        };
    }

    const apiKey = anonKey || serviceKey;

    let response;

    try {
        response = await fetch(
            `${supabaseUrl.replace(/\/+$/, '')}/auth/v1/user`,
            {
                method: 'GET',
                headers: {
                    apikey: apiKey,
                    Authorization: `Bearer ${token}`
                }
            }
        );

    } catch {
        return {
            error: jsonResponse(
                {
                    success: false,
                    error: 'Authentication service unavailable'
                },
                502
            )
        };
    }

    if (!response.ok) {
        return {
            error: jsonResponse(
                {
                    success: false,
                    error: 'Invalid session'
                },
                401
            )
        };
    }

    const user = await response.json();

    if (
        !user ||
        typeof user.id !== 'string' ||
        !UUID_PATTERN.test(user.id)
    ) {
        return {
            error: jsonResponse(
                {
                    success: false,
                    error: 'Invalid user session'
                },
                401
            )
        };
    }

    return { user };
}

// ------------------------------------------------------------
// GET USER SUBSCRIPTIONS
// ACTIVE DEVICE ONLY
// ------------------------------------------------------------

async function getUserSubscriptions(userId, env) {
    const supabaseUrl =
        env.SUPABASE_URL.replace(/\/+$/, '');

    const serviceKey =
        env.SUPABASE_SERVICE_ROLE_KEY;

    // --------------------------------------------------------
    // 1. FIND THE USER'S CURRENT ACTIVE DEVICE
    // --------------------------------------------------------

    const deviceQuery = new URLSearchParams({
        select: 'device_id,user_id,is_active,is_banned',
        user_id: `eq.${userId}`,
        is_active: 'eq.true',
        limit: '2'
    });

    const deviceResponse = await fetch(
        `${supabaseUrl}/rest/v1/devices?${deviceQuery}`,
        {
            method: 'GET',
            headers: {
                apikey: serviceKey,
                Authorization: `Bearer ${serviceKey}`
            }
        }
    );

    if (!deviceResponse.ok) {
        throw new Error(
            'Could not verify active device'
        );
    }

    const devices = await deviceResponse.json();

    if (!Array.isArray(devices)) {
        throw new Error(
            'Invalid active device response'
        );
    }

    // No active device, or unexpected multiple active devices.
    // Do not send notifications in either case.

    if (devices.length !== 1) {
        return [];
    }

    const activeDevice = devices[0];

    if (
        !activeDevice ||
        activeDevice.user_id !== userId ||
        typeof activeDevice.device_id !== 'string' ||
        !/^dev_[A-Za-z0-9-]{8,100}$/.test(
            activeDevice.device_id
        ) ||
        activeDevice.is_active !== true ||
        activeDevice.is_banned === true
    ) {
        return [];
    }

    const activeDeviceId =
        activeDevice.device_id;

    // --------------------------------------------------------
    // 2. LOAD SUBSCRIPTIONS FOR THAT DEVICE ONLY
    // --------------------------------------------------------

    const subscriptionQuery = new URLSearchParams({
        select:
            'id,user_id,device_id,endpoint,p256dh,auth',

        user_id: `eq.${userId}`,
        device_id: `eq.${activeDeviceId}`,

        limit: String(MAX_SUBSCRIPTIONS_PER_USER)
    });

    const subscriptionResponse = await fetch(
        `${supabaseUrl}/rest/v1/push_subscriptions?${subscriptionQuery}`,
        {
            method: 'GET',
            headers: {
                apikey: serviceKey,
                Authorization: `Bearer ${serviceKey}`
            }
        }
    );

    if (!subscriptionResponse.ok) {
        throw new Error(
            'Could not load push subscriptions'
        );
    }

    const rows = await subscriptionResponse.json();

    if (!Array.isArray(rows)) {
        throw new Error(
            'Invalid subscription response'
        );
    }

    // --------------------------------------------------------
    // 3. VERIFY EVERY SUBSCRIPTION
    // --------------------------------------------------------

    return rows.filter(row =>
        row &&
        row.user_id === userId &&
        row.device_id === activeDeviceId &&
        typeof row.id === 'string' &&
        typeof row.endpoint === 'string' &&
        typeof row.p256dh === 'string' &&
        typeof row.auth === 'string' &&
        row.p256dh.length > 0 &&
        row.auth.length > 0 &&
        isAllowedPushEndpoint(row.endpoint)
    );
}

// ------------------------------------------------------------
// VERIFY NOTIFICATION FOR NORMAL AUTHENTICATED REQUESTS
// ------------------------------------------------------------

async function getVerifiedNotification(
    notificationId,
    actorUserId,
    env
) {
    if (
        !/^[1-9]\d{0,18}$/.test(
            String(notificationId ?? '')
        )
    ) {
        return null;
    }

    const supabaseUrl =
        env.SUPABASE_URL.replace(/\/+$/, '');

    const serviceKey =
        env.SUPABASE_SERVICE_ROLE_KEY;

    const query = new URLSearchParams({
        select:
            'id,user_id,message,type,target_id,target_type,' +
            'actor_user_id,target_post_type,target_comment_id',

        id: `eq.${notificationId}`,
        actor_user_id: `eq.${actorUserId}`,
        type: 'in.(reaction,comment,comment_reply)',
        limit: '1'
    });

    const response = await fetch(
        `${supabaseUrl}/rest/v1/notifications?${query}`,
        {
            method: 'GET',
            headers: {
                apikey: serviceKey,
                Authorization: `Bearer ${serviceKey}`
            }
        }
    );

    if (!response.ok) {
        throw new Error(
            'Could not verify notification'
        );
    }

    const rows = await response.json();

    if (!Array.isArray(rows) || rows.length !== 1) {
        return null;
    }

    const notification = rows[0];

    if (
        !notification.user_id ||
        notification.user_id === actorUserId ||
        notification.actor_user_id !== actorUserId ||
        !ALLOWED_NOTIFICATION_TYPES.has(notification.type)
    ) {
        return null;
    }

    return notification;
}

// ------------------------------------------------------------
// DELETE EXPIRED SUBSCRIPTION
// ------------------------------------------------------------

async function deleteExpiredSubscription(
    row,
    userId,
    env
) {
    if (!row?.id || !userId) {
        return false;
    }

    const supabaseUrl =
        env.SUPABASE_URL.replace(/\/+$/, '');

    const serviceKey =
        env.SUPABASE_SERVICE_ROLE_KEY;

    const query = new URLSearchParams({
        id: `eq.${row.id}`,
        user_id: `eq.${userId}`
    });

    const response = await fetch(
        `${supabaseUrl}/rest/v1/push_subscriptions?${query}`,
        {
            method: 'DELETE',
            headers: {
                apikey: serviceKey,
                Authorization: `Bearer ${serviceKey}`,
                Prefer: 'return=minimal'
            }
        }
    );

    return response.ok;
}

// ------------------------------------------------------------
// BUILD NOTIFICATION
// ------------------------------------------------------------

function buildNotification(notification) {
    if (!notification || typeof notification !== 'object') {
        return null;
    }

    let title;

    switch (notification.type) {
        case 'reaction':
            title = 'EmotioN — Like';
            break;

        case 'comment':
            title = 'EmotioN — Comment';
            break;

        case 'comment_reply':
            title = 'EmotioN — Reply';
            break;

        default:
            return null;
    }

    const body =
        sanitizeText(notification.message, 300) ||
        'သင့်အကောင့်တွင် Notification အသစ်ရှိပါသည်။';

    const postId = String(
        notification.target_id || ''
    ).trim();

    const postType = String(
        notification.target_post_type || ''
    ).trim().toLowerCase();

    const commentId = String(
        notification.target_comment_id || ''
    ).trim();

    const allowedTypes = [
        'feed',
        'profile',
        'page'
    ];

    let url = '/user.html?tab=notiTab';

    const isPostNotification =
        UUID_PATTERN.test(postId) &&
        allowedTypes.includes(postType);

    if (isPostNotification) {
        const params = new URLSearchParams();

        params.set('post', postId);
        params.set('postType', postType);

        if (
            (
                notification.type === 'comment' ||
                notification.type === 'comment_reply'
            ) &&
            UUID_PATTERN.test(commentId)
        ) {
            params.set('comment', commentId);
        }

        url = '/user.html?' + params.toString();
    }

    return {
        title,
        body,
        url
    };
}

// ------------------------------------------------------------
// SEND PUSH
// ------------------------------------------------------------

export async function onRequestPost({ request, env }) {
    try {
        // ----------------------------------------------------
        // SERVER CONFIGURATION
        // ----------------------------------------------------

        if (
            !env.SUPABASE_URL ||
            !env.SUPABASE_SERVICE_ROLE_KEY ||
            !env.VAPID_PUBLIC_KEY ||
            !env.VAPID_PRIVATE_KEY ||
            !env.VAPID_SUBJECT
        ) {
            return jsonResponse(
                {
                    success: false,
                    error: 'Push server configuration missing'
                },
                500
            );
        }

        if (request.method !== 'POST') {
            return jsonResponse(
                {
                    success: false,
                    error: 'Method not allowed'
                },
                405
            );
        }

        const contentType =
            request.headers.get('Content-Type') || '';

        if (
            !contentType
                .toLowerCase()
                .includes('application/json')
        ) {
            return jsonResponse(
                {
                    success: false,
                    error: 'Content-Type must be application/json'
                },
                415
            );
        }

        const lengthHeader =
            request.headers.get('Content-Length');

        if (
            lengthHeader &&
            (
                !/^\d+$/.test(lengthHeader) ||
                Number(lengthHeader) > MAX_BODY_BYTES
            )
        ) {
            return jsonResponse(
                {
                    success: false,
                    error: 'Request body too large'
                },
                413
            );
        }

        const rawBody = await readLimitedBody(
            request,
            MAX_BODY_BYTES
        );

        if (rawBody === null) {
            return jsonResponse(
                {
                    success: false,
                    error: 'Request body too large'
                },
                413
            );
        }

        let input;

        try {
            input = JSON.parse(rawBody);

        } catch {
            return jsonResponse(
                {
                    success: false,
                    error: 'Invalid JSON'
                },
                400
            );
        }

        // ----------------------------------------------------
        // WEBHOOK AUTHENTICATION
        // ----------------------------------------------------

        const suppliedSecret =
            request.headers.get('X-EmotioN-Push-Secret') || '';

        const hasWebhookHeader =
            suppliedSecret.length > 0;

        const webhookSecret =
            env.PUSH_WEBHOOK_SECRET;

        const isTrustedWebhook =
            typeof webhookSecret === 'string' &&
            webhookSecret.length >= 32 &&
            safeSecretCompare(
                webhookSecret,
                suppliedSecret
            );

        // Never fall back to user auth if an invalid webhook
        // secret was explicitly supplied.

        if (
            hasWebhookHeader &&
            !isTrustedWebhook
        ) {
            return jsonResponse(
                {
                    success: false,
                    error: 'Unauthorized webhook'
                },
                401
            );
        }

        let actorUserId = '';
        let recipientUserId = '';
        let notification = null;
        let title = '';
        let body = '';
        let url = '/user.html?tab=notiTab';

        // ----------------------------------------------------
        // TRUSTED SUPABASE WEBHOOK
        // ----------------------------------------------------

        if (isTrustedWebhook) {
            if (
                input?.type !== 'INSERT' ||
                input?.schema !== 'public' ||
                input?.table !== 'notifications' ||
                !input?.record
            ) {
                return jsonResponse(
                    {
                        success: false,
                        error: 'Invalid notification webhook'
                    },
                    400
                );
            }

            notification = input.record;

            actorUserId =
                notification.actor_user_id || '';

            recipientUserId =
                notification.user_id || '';

            if (
                !UUID_PATTERN.test(actorUserId) ||
                !UUID_PATTERN.test(recipientUserId) ||
                actorUserId === recipientUserId ||
                !ALLOWED_NOTIFICATION_TYPES.has(
                    notification.type
                )
            ) {
                return jsonResponse({
                    success: true,
                    delivered: 0,
                    skipped: true,
                    reason: 'Unsupported or self notification'
                });
            }

        } else {
            // ------------------------------------------------
            // NORMAL AUTHENTICATED REQUEST
            // ------------------------------------------------

            const authResult = await authenticateUser(
                request,
                env
            );

            if (authResult.error) {
                return authResult.error;
            }

            actorUserId = authResult.user.id;
            recipientUserId = actorUserId;

            if (input?.notification_id !== undefined) {
                notification = await getVerifiedNotification(
                    input.notification_id,
                    actorUserId,
                    env
                );

                if (!notification) {
                    return jsonResponse(
                        {
                            success: false,
                            error:
                                'Notification not found or not authorized'
                        },
                        403
                    );
                }

                recipientUserId = notification.user_id;
            }
        }

        // ----------------------------------------------------
        // PREPARE PUSH CONTENT
        // ----------------------------------------------------

        if (notification) {
            const prepared =
                buildNotification(notification);

            if (!prepared) {
                return jsonResponse({
                    success: true,
                    delivered: 0,
                    skipped: true,
                    reason: 'Unsupported notification type'
                });
            }

            title = prepared.title;
            body = prepared.body;
            url = prepared.url;

        } else {
            // Authenticated self-test request.

            title = sanitizeText(input?.title, 100);
            body = sanitizeText(input?.body, 300);
            url = sanitizeNotificationUrl(input?.url);

            if (!title) {
                return jsonResponse(
                    {
                        success: false,
                        error: 'Notification title is required'
                    },
                    400
                );
            }
        }

        if (!UUID_PATTERN.test(recipientUserId)) {
            return jsonResponse(
                {
                    success: false,
                    error: 'Invalid notification recipient'
                },
                400
            );
        }

        // ----------------------------------------------------
        // LOAD ACTIVE DEVICE SUBSCRIPTIONS ONLY
        // ----------------------------------------------------

        const subscriptions = await getUserSubscriptions(
            recipientUserId,
            env
        );

        if (subscriptions.length === 0) {
            return jsonResponse({
                success: true,
                delivered: 0,
                expired: 0,
                failed: 0,
                total: 0,
                message: 'No valid active-device push subscriptions'
            });
        }

        // ----------------------------------------------------
        // SEND WEB PUSH
        // ----------------------------------------------------

        const vapid = {
            subject: env.VAPID_SUBJECT,
            publicKey: env.VAPID_PUBLIC_KEY,
            privateKey: env.VAPID_PRIVATE_KEY
        };

        // @mmmike/web-push accepts a payload object.
        // Do not pass JSON.stringify(payload) directly.

        const payload = {
            title,
            body,
            url,
            tag: notification
                ? `notification-${notification.id}`
                : 'emotion-test',
            icon: '/icons/icon-192.png',
            badge: '/icons/icon-192.png'
        };

        let delivered = 0;
        let expired = 0;
        let failed = 0;

        await Promise.all(
            subscriptions.map(async row => {
                const subscription = {
                    endpoint: row.endpoint,
                    keys: {
                        p256dh: row.p256dh,
                        auth: row.auth
                    }
                };

                try {
                    const result =
                        await sendPushNotification(
                            subscription,
                            payload,
                            vapid,
                            {
                                ttl: 86400,
                                urgency: 'high',
                                timeoutMs: 10000
                            }
                        );

                    // The library resolves false for HTTP 404/410.

                    if (result === false) {
                        const deleted =
                            await deleteExpiredSubscription(
                                row,
                                recipientUserId,
                                env
                            );

                        if (deleted) {
                            expired++;
                        } else {
                            failed++;
                        }

                        return;
                    }

                    // Successful resolution other than false means
                    // the push service accepted the notification.

                    delivered++;

                } catch (error) {
                    const status = Number(
                        error?.statusCode ||
                        error?.status ||
                        error?.response?.status ||
                        0
                    );

                    if (status === 404 || status === 410) {
                        const deleted =
                            await deleteExpiredSubscription(
                                row,
                                recipientUserId,
                                env
                            );

                        if (deleted) {
                            expired++;
                        } else {
                            failed++;
                        }

                        return;
                    }

                    // Never log subscription endpoints or secrets.

                    console.error(
                        'Push delivery failed:',
                        status || error?.name || 'Unknown error'
                    );

                    failed++;
                }
            })
        );

        return jsonResponse({
            success: failed === 0,
            delivered,
            expired,
            failed,
            total: subscriptions.length
        });

    } catch (error) {
        // Do not log request bodies, tokens, or private keys.

        console.error(
            'Push sender failed:',
            error?.message || 'Unknown error'
        );

        return jsonResponse(
            {
                success: false,
                error: 'Push sending failed'
            },
            500
        );
    }
}

//sw.js//

/* ================================================================
   EmotioN PRODUCTION SERVICE WORKER
   Offline App Shell + Web Push + Notification Click

   File: /sw.js

   VERSION: v1.0.3

   SECURITY RULES:
   - Supabase / Auth / RPC / Realtime: NEVER CACHE
   - API / Upload / Chat / Notification APIs: NEVER CACHE
   - Authenticated / Private / No-store responses: NEVER CACHE
   - Only explicitly approved App Shell assets are cacheable
   - Push notification URLs must remain same-origin
   - No automatic skipWaiting()
   - Existing noti.js Realtime and Toast remain unchanged
   - Device Change Push / Approve / Reject: NOT INCLUDED
   ================================================================ */

'use strict';


/* ================================================================
   0. CONFIGURATION
   ================================================================ */

const SW_VERSION = 'v1.0.3';

const CACHE_PREFIX = 'emotion-app-';

const CACHE_NAME = `${CACHE_PREFIX}${SW_VERSION}`;

const APP_SHELL_ASSETS = [
    '/',
    '/index.html',
    '/user.html',

    '/js/config.js',
    '/js/upload.js',
    '/js/auth.js',
    '/js/reaction.js',
    '/js/comment.js',
    '/js/feed.js',
    '/js/profile.js',
    '/js/page.js',
    '/js/chat.js',
    '/js/noti.js',
    '/js/spa.js',

    '/manifest.json',
    '/style1.css'
];

const NAVIGATION_CACHE_PATHS = new Set([
    '/',
    '/index.html',
    '/user.html'
]);

const PUSH_DEFAULT_URL = '/user.html?tab=notiTab';

const PUSH_DEFAULT_TITLE = 'EmotioN';

const PUSH_DEFAULT_BODY =
    'Notification အသစ် ရောက်ရှိနေပါပြီ။';

const EMOTION_LOGO_URL =
    'https://i.ibb.co/hkJzg6r/Gallery-1791712750655.jpg';


/* ================================================================
   1. URL AND REQUEST SECURITY
   ================================================================ */

function isExcludedRequest(url) {
    if (!(url instanceof URL)) {
        return true;
    }

    const host = url.hostname.toLowerCase();

    const path = url.pathname.toLowerCase();

    // Supabase hosted services.
    if (
        host === 'supabase.co' ||
        host.endsWith('.supabase.co') ||
        host === 'supabase.in' ||
        host.endsWith('.supabase.in')
    ) {
        return true;
    }

    // Same-origin backend and sensitive endpoints.
    const excludedPrefixes = [
        '/api',
        '/rest',
        '/auth',
        '/rpc',
        '/functions',
        '/storage',
        '/realtime',
        '/graphql'
    ];

    if (
        excludedPrefixes.some(prefix =>
            path === prefix ||
            path.startsWith(prefix + '/')
        )
    ) {
        return true;
    }

    // Never intercept WebSocket requests.
    if (
        url.protocol === 'ws:' ||
        url.protocol === 'wss:'
    ) {
        return true;
    }

    return false;
}


function isSameOriginURL(value) {
    try {
        const url = new URL(value, self.location.origin);

        return (
            url.origin === self.location.origin &&
            (
                url.protocol === 'https:' ||
                url.protocol === 'http:'
            ) &&
            !isExcludedRequest(url)
        );

    } catch (_) {
        return false;
    }
}


/* ================================================================
   2. CACHE VALIDATION
   ================================================================ */

function isCacheableResponse(response) {
    if (
        !response ||
        response.status !== 200 ||
        response.type !== 'basic'
    ) {
        return false;
    }

    // Ensure the response belongs to this origin.
    try {
        if (
            response.url &&
            new URL(response.url).origin !== self.location.origin
        ) {
            return false;
        }
    } catch (_) {
        return false;
    }

    const cacheControl = (
        response.headers.get('Cache-Control') || ''
    ).toLowerCase();

    // Never cache private or no-store responses.
    if (
        /(?:^|,)\s*no-store\b/.test(cacheControl) ||
        /(?:^|,)\s*private\b/.test(cacheControl)
    ) {
        return false;
    }

    const vary = (
        response.headers.get('Vary') || ''
    ).toLowerCase();

    // Vary: * cannot be safely cached here.
    if (
        vary.split(',').some(value =>
            value.trim() === '*'
        )
    ) {
        return false;
    }

    return true;
}


/*
 * Only cache approved App Shell requests.
 *
 * Navigation requests:
 *   /, /index.html, /user.html
 *
 * Static assets:
 *   Exact paths listed in APP_SHELL_ASSETS.
 *
 * Non-navigation requests containing query strings
 * are intentionally not cached.
 */

function shouldCacheRequest(request, url) {
    if (
        request.method !== 'GET' ||
        url.origin !== self.location.origin ||
        isExcludedRequest(url)
    ) {
        return false;
    }

    if (request.mode === 'navigate') {
        return NAVIGATION_CACHE_PATHS.has(url.pathname);
    }

    if (url.search) {
        return false;
    }

    return APP_SHELL_ASSETS.includes(url.pathname);
}


/* ================================================================
   3. CACHE HELPERS
   ================================================================ */

function createCacheKey(path) {
    return new Request(
        new URL(path, self.location.origin).href,
        {
            method: 'GET',
            credentials: 'same-origin'
        }
    );
}


async function cacheSuccessfulResponse(request, response) {
    if (!isCacheableResponse(response)) {
        return false;
    }

    try {
        const cache = await caches.open(CACHE_NAME);

        await cache.put(
            request,
            response.clone()
        );

        return true;

    } catch (error) {
        console.warn(
            '[SW] Cache write failed:',
            error?.message || error
        );

        return false;
    }
}


async function getCachedResponse(request) {
    try {
        const cache = await caches.open(CACHE_NAME);

        return await cache.match(request);

    } catch (error) {
        console.warn(
            '[SW] Cache read failed:',
            error?.message || error
        );

        return null;
    }
}


/* ================================================================
   4. INSTALL
   ================================================================ */

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        let cache;

        try {
            cache = await caches.open(CACHE_NAME);

        } catch (error) {
            console.error(
                '[SW] Cache initialization failed:',
                error
            );

            throw error;
        }

        const results = await Promise.allSettled(
            APP_SHELL_ASSETS.map(async path => {
                const cacheKey = createCacheKey(path);

                try {
                    const response = await fetch(
                        new Request(
                            new URL(path, self.location.origin),
                            {
                                method: 'GET',
                                cache: 'reload',
                                credentials: 'same-origin'
                            }
                        )
                    );

                    if (!isCacheableResponse(response)) {
                        console.warn(
                            '[SW] Asset not cached:',
                            path,
                            response.status
                        );

                        return false;
                    }

                    await cache.put(
                        cacheKey,
                        response.clone()
                    );

                    return true;

                } catch (error) {
                    console.warn(
                        '[SW] Asset unavailable during install:',
                        path,
                        error?.message || error
                    );

                    return false;
                }
            })
        );

        const successful = results.filter(
            result =>
                result.status === 'fulfilled' &&
                result.value === true
        ).length;

        const failed = APP_SHELL_ASSETS.length - successful;

        console.log(
            '[SW] Installation completed.',
            {
                version: SW_VERSION,
                cached: successful,
                unavailable: failed
            }
        );

        /*
         * Partial asset failures do not abort installation.
         * Critical pages will use the offline fallback
         * if they are unavailable.
         *
         * No automatic skipWaiting().
         */
    })());
});


/* ================================================================
   5. ACTIVATE
   ================================================================ */

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        try {
            const cacheNames = await caches.keys();

            await Promise.all(
                cacheNames.map(async cacheName => {
                    if (
                        cacheName.startsWith(CACHE_PREFIX) &&
                        cacheName !== CACHE_NAME
                    ) {
                        try {
                            await caches.delete(cacheName);

                            console.log(
                                '[SW] Old cache removed:',
                                cacheName
                            );

                        } catch (error) {
                            console.warn(
                                '[SW] Old cache removal failed:',
                                cacheName,
                                error
                            );
                        }
                    }
                })
            );

            await self.clients.claim();

            console.log(
                '[SW] Activated:',
                CACHE_NAME
            );

        } catch (error) {
            console.error(
                '[SW] Activation failed:',
                error
            );

            throw error;
        }
    })());
});


/* ================================================================
   6. OFFLINE FALLBACK
   ================================================================ */

function offlineFallbackResponse() {
    return new Response(
        `<!DOCTYPE html>
<html lang="my">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#800080">
<title>EmotioN - Offline</title>
<style>
* {
    box-sizing: border-box;
}

body {
    margin: 0;
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 24px;
    font-family: sans-serif;
    background: #f5f0fa;
    color: #302238;
    text-align: center;
}

main {
    width: 100%;
    max-width: 420px;
    padding: 28px;
    background: white;
    border-radius: 16px;
    box-shadow: 0 8px 30px rgba(0,0,0,.08);
}

h1 {
    color: #800080;
}

p {
    line-height: 1.7;
}

button {
    padding: 12px 20px;
    border: 0;
    border-radius: 8px;
    background: #800080;
    color: white;
    font-size: 16px;
    cursor: pointer;
}
</style>
</head>
<body>
<main>
<h1>အင်တာနက် ချိတ်ဆက်မှု မရှိပါ</h1>
<p>
EmotioN ကို ပြန်အသုံးပြုရန်
အင်တာနက်ချိတ်ဆက်မှုကို စစ်ဆေးပြီး
ထပ်မံကြိုးစားပါ။
</p>
<button id="retry">ပြန်လည်ကြိုးစားမည်</button>
</main>

<script>
document.getElementById('retry').addEventListener(
    'click',
    function () {
        window.location.reload();
    }
);
</script>
</body>
</html>`,
        {
            status: 503,
            statusText: 'Service Unavailable',
            headers: {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store'
            }
        }
    );
}


/* ================================================================
   7. FETCH — NETWORK FIRST / APP SHELL CACHE FALLBACK
   ================================================================ */

async function handleAppShellFetch(request, url) {
    const cacheKey = createCacheKey(url.pathname);

    const isNavigation = request.mode === 'navigate';

    try {
        // Always prefer the current network response.
        const response = await fetch(request);

        if (
            shouldCacheRequest(request, url) &&
            isCacheableResponse(response)
        ) {
            await cacheSuccessfulResponse(
                cacheKey,
                response
            );
        }

        return response;

    } catch (error) {
        console.warn(
            '[SW] Network unavailable:',
            url.pathname
        );

        // Try the exact App Shell cache entry.
        if (
            shouldCacheRequest(request, url)
        ) {
            const exactMatch = await getCachedResponse(
                cacheKey
            );

            if (exactMatch) {
                return exactMatch;
            }
        }

        if (isNavigation) {
            // Navigation fallback to the main user page.
            const userPage = await getCachedResponse(
                createCacheKey('/user.html')
            );

            if (userPage) {
                return userPage;
            }

            return offlineFallbackResponse();
        }

        // Do not fabricate a successful response for missing assets.
        return new Response(
            'Offline - Resource unavailable',
            {
                status: 503,
                statusText: 'Service Unavailable',
                headers: {
                    'Content-Type':
                        'text/plain; charset=utf-8',
                    'Cache-Control': 'no-store'
                }
            }
        );
    }
}


self.addEventListener('fetch', event => {
    const request = event.request;

    if (
        request.method !== 'GET'
    ) {
        return;
    }

    let url;

    try {
        url = new URL(request.url);

    } catch (_) {
        return;
    }

    // Only same-origin requests.
    if (
        url.origin !== self.location.origin
    ) {
        return;
    }

    // Never intercept backend/API traffic.
    if (isExcludedRequest(url)) {
        return;
    }

    const isNavigation =
        request.mode === 'navigate';

    const isAllowedStaticAsset =
        !url.search &&
        APP_SHELL_ASSETS.includes(url.pathname);

    /*
     * Intercept:
     * 1. Same-origin navigation requests.
     * 2. Exact approved App Shell static assets.
     *
     * Other GET requests pass directly to the network.
     */
    if (
        !isNavigation &&
        !isAllowedStaticAsset
    ) {
        return;
    }

    event.respondWith(
        handleAppShellFetch(request, url)
    );
});


/* ================================================================
   8. MESSAGE
   ================================================================ */

self.addEventListener('message', event => {
    const message = event.data;

    if (!message || typeof message !== 'object') {
        return;
    }

    if (message.type === 'SKIP_WAITING') {
        event.waitUntil(
            self.skipWaiting()
        );

        return;
    }

    if (message.type === 'CLEAR_CACHE') {
        event.waitUntil((async () => {
            let success = false;

            try {
                success = await caches.delete(CACHE_NAME);

            } catch (error) {
                console.error(
                    '[SW] Cache clearing failed:',
                    error
                );
            }

            if (
                event.ports &&
                event.ports[0]
            ) {
                event.ports[0].postMessage({
                    success
                });
            }
        })());
    }
});


/* ================================================================
   9. PUSH PAYLOAD PARSER
   ================================================================ */

function parsePushPayload(event) {
    if (!event.data) {
        return {};
    }

    try {
        const rawText = event.data.text();

        if (!rawText) {
            return {};
        }

        try {
            const parsed = JSON.parse(rawText);

            // Accept only a plain object-like payload.
            if (
                parsed &&
                typeof parsed === 'object' &&
                !Array.isArray(parsed)
            ) {
                return parsed;
            }

            if (typeof parsed === 'string') {
                return {
                    body: parsed
                };
            }

            return {};

        } catch (_) {
            // Support plain-text push payloads.
            return {
                body: rawText
            };
        }

    } catch (error) {
        console.warn(
            '[SW] Push payload parsing failed:',
            error
        );

        return {};
    }
}


/* ================================================================
   10. SAFE NOTIFICATION URL
   ================================================================ */

function getSafeNotificationTarget(value, fallback) {
    try {
        const requestedUrl = new URL(
            typeof value === 'string' && value.trim()
                ? value
                : fallback,
            self.location.origin
        );

        if (
            requestedUrl.origin !== self.location.origin ||
            (
                requestedUrl.protocol !== 'https:' &&
                requestedUrl.protocol !== 'http:'
            ) ||
            isExcludedRequest(requestedUrl)
        ) {
            return fallback;
        }

        return (
            requestedUrl.pathname +
            requestedUrl.search +
            requestedUrl.hash
        );

    } catch (_) {
        return fallback;
    }
}


/* ================================================================
   11. WEB PUSH — NORMAL NOTIFICATIONS ONLY
   ================================================================ */

self.addEventListener('push', event => {
    event.waitUntil((async () => {
        try {
            const payload = parsePushPayload(event);

            const title =
                typeof payload.title === 'string' &&
                payload.title.trim()
                    ? payload.title.trim().slice(0, 100)
                    : PUSH_DEFAULT_TITLE;

            const body =
                typeof payload.body === 'string' &&
                payload.body.trim()
                    ? payload.body.trim().slice(0, 500)
                    : PUSH_DEFAULT_BODY;

            const targetUrl = getSafeNotificationTarget(
                payload.url,
                PUSH_DEFAULT_URL
            );

            const notificationId =
                payload.id !== undefined &&
                payload.id !== null
                    ? String(payload.id).slice(0, 100)
                    : '';

            
const notificationTag = notificationId
    ? `emotion-noti-${notificationId}`
    : `emotion-noti-${Date.now()}`;

            const notificationOptions = {
                body,

                icon: EMOTION_LOGO_URL,

                badge: EMOTION_LOGO_URL,

                tag: notificationTag,

                renotify: false,

                requireInteraction: false,

                silent: false,

                data: {
                    url: targetUrl
                }
            };

            await self.registration.showNotification(
                title,
                notificationOptions
            );

            console.log(
                '[SW] Push notification displayed.'
            );

        } catch (error) {
            console.error(
                '[SW] Push notification failed:',
                error
            );
        }
    })());
});


/* ================================================================
   12. NOTIFICATION CLICK
   ================================================================ */

self.addEventListener('notificationclick', event => {
    const notification = event.notification;

    const data =
        notification && notification.data
            ? notification.data
            : {};

    if (notification) {
        notification.close();
    }

    event.waitUntil((async () => {
        const targetUrl = getSafeNotificationTarget(
            data.url,
            '/user.html?source=pwa&tab=notiTab'
        );

        const absoluteUrl = new URL(
            targetUrl,
            self.location.origin
        ).href;

        try {
            const windowClients =
                await self.clients.matchAll({
                    type: 'window',
                    includeUncontrolled: true
                });

            for (const client of windowClients) {
                let clientUrl;

                try {
                    clientUrl = new URL(client.url);

                } catch (_) {
                    continue;
                }

                // Never interact with an external window.
                if (
                    clientUrl.origin !== self.location.origin
                ) {
                    continue;
                }

                try {
                    // Already displaying the exact target.
                    if (clientUrl.href === absoluteUrl) {
                        await client.focus();
                        return;
                    }

                    // Navigate an existing same-origin window.
                    const navigatedClient =
                        await client.navigate(absoluteUrl);

                    if (navigatedClient) {
                        await navigatedClient.focus();
                        return;
                    }

                    // If navigation failed, try another client.
                } catch (error) {
                    console.warn(
                        '[SW] Existing window navigation failed:',
                        error?.message || error
                    );
                }
            }

            // No suitable existing window.
            await self.clients.openWindow(
                absoluteUrl
            );

        } catch (error) {
            console.error(
                '[SW] Notification click failed:',
                error
            );
        }
    })());
});


/* ================================================================
   13. STARTUP LOG
   ================================================================ */

console.log(
    '[SW] EmotioN Service Worker loaded:',
    SW_VERSION
);

// ================================================================
// AUTH UI CONTROLLER & HANDLERS (auth.js)
// ================================================================

(function () {
    'use strict';

    // ============================================================
    // 1. AUTH STATE & HELPERS
    // ============================================================

    let isAuthProcessing = false;
    let lastAuthEventKey = '';
    let lastAuthEventTime = 0;
    let lastAuthUserId = null;
    let authBindingsInitialized = false;

    const DUPLICATE_EVENT_WINDOW = 1500;

    function getState() {
        return window._state || (window._state = {});
    }

    function triggerToast(message, type = 'info') {
        if (typeof window.safeShowToast === 'function') {
            window.safeShowToast(message, type);
        } else {
            console.log(`[${type.toUpperCase()}] ${message}`);
        }
    }

    function isAdminProfile(profile) {
        if (!profile) return false;

        const role = String(profile.role || '').toLowerCase();

        return (
            profile.is_admin === true ||
            profile.is_senior_admin === true ||
            role === 'admin' ||
            role === 'senior_admin'
        );
    }

    function isSeniorAdminProfile(profile) {
        if (!profile) return false;

        return (
            profile.is_senior_admin === true ||
            String(profile.role || '').toLowerCase() === 'senior_admin'
        );
    }

    function getElement(id) {
        return document.getElementById(id);
    }

    // ============================================================
    // 2. AUTH MODAL CONTROLS
    // ============================================================

    window.showAuthModal = function () {
        const modal = getElement('nameSetupModal');

        if (!modal) return;

        modal.style.display = 'flex';
        modal.classList.add('active', 'show');
        document.body.classList.add('modal-open');
    };

    window.forceDismissAuthModals = function () {
        const modals = document.querySelectorAll(
            '.auth-modal, .modal-auth, #nameSetupModal, #loginModal, #registerModal'
        );

        modals.forEach(modal => {
            modal.style.display = 'none';
            modal.classList.remove('active', 'show');
        });

        document.body.classList.remove('modal-open');
    };

    function clearAuthFormInputs() {
        const ids = [
            'setupEmail',
            'setupPassword',
            'setupUserName'
        ];

        ids.forEach(id => {
            const element = getElement(id);
            if (element) element.value = '';
        });
    }

    // ============================================================
    // 3. DEVICE INFORMATION
    // ============================================================

    function getDeviceInfo() {
        return {
            userAgent: navigator.userAgent,
            platform: navigator.platform,
            language: navigator.language,
            screen: `${window.screen.width}x${window.screen.height}`,
            deviceId:
                typeof window.getDeviceId === 'function'
                    ? window.getDeviceId()
                    : 'dev_unknown'
        };
    }

    function getCurrentDeviceId() {
        if (typeof window.getDeviceId !== 'function') {
            return '';
        }

        return window.getDeviceId();
    }

async function claimCurrentActiveDevice() {
    const deviceId = getCurrentDeviceId();

    if (
        !deviceId ||
        !/^dev_[A-Za-z0-9-]{8,100}$/.test(deviceId)
    ) {
        throw new Error('DEVICE_ID_INVALID');
    }

    const sb = window.supabaseClient;

    if (!sb || typeof sb.rpc !== 'function') {
        throw new Error('SUPABASE_CLIENT_UNAVAILABLE');
    }

    const { data, error } = await sb.rpc(
        'claim_active_device',
        {
            p_device_id: deviceId
        }
    );

    if (error) {
        console.error(
            '[AUTH] Active device claim failed:',
            error
        );

        throw new Error('DEVICE_CLAIM_FAILED');
    }

    if (data !== true) {
        throw new Error('DEVICE_NOT_ALLOWED');
    }

    return true;
}

function beginActiveDeviceClaimGate() {
    let resolvePromise;

    const gate = {
        promise: new Promise(resolve => {
            resolvePromise = resolve;
        }),

        settled: false,

        resolve(value) {
            if (gate.settled) {
                return false;
            }

            gate.settled = true;
            resolvePromise(value === true);

            return true;
        }
    };

    window._activeDeviceClaimGate = gate;

    return gate;
}
    
    
    // ============================================================
    // 4. GENERATED LOGIN EMAIL NOTICE
    // ============================================================

    function showGeneratedLoginEmail(loginEmail) {
        const safeEmail = String(loginEmail || '')
            .trim()
            .toLowerCase();

        if (!safeEmail) return;

        try {
            sessionStorage.setItem(
                'emotion_last_login_email',
                safeEmail
            );
        } catch (error) {
            console.warn(
                '[AUTH] Login email session storage failed:',
                error
            );
        }

        const oldNotice = getElement(
            'emotionGeneratedLoginEmailNotice'
        );

        if (oldNotice) oldNotice.remove();

        const notice = document.createElement('div');

        notice.id = 'emotionGeneratedLoginEmailNotice';

        notice.style.cssText = `
            position: fixed;
            left: 50%;
            top: 50%;
            transform: translate(-50%, -50%);
            width: min(92vw, 420px);
            box-sizing: border-box;
            z-index: 999999;
            background: #ffffff;
            color: #222222;
            border-radius: 16px;
            padding: 24px 20px;
            text-align: center;
            box-shadow: 0 12px 40px rgba(0,0,0,.28);
            font-family: inherit;
        `;

        const title = document.createElement('div');

        title.textContent = '🎉 အကောင့်ဖွင့်ခြင်း အောင်မြင်ပါပြီ';

        title.style.cssText = `
            font-size: 18px;
            font-weight: 700;
            margin-bottom: 14px;
        `;

        const description = document.createElement('div');

        description.textContent =
            'နောက်တစ်ကြိမ် Login ဝင်ရာတွင် အောက်ပါ Email ကို အပြည့်အစုံ အသုံးပြုပါ။';

        description.style.cssText = `
            font-size: 14px;
            line-height: 1.6;
            margin-bottom: 14px;
            color: #555;
        `;

        const email = document.createElement('div');

        email.textContent = safeEmail;

        email.style.cssText = `
            background: #f5f0f8;
            border: 1px solid #800080;
            color: #800080;
            border-radius: 10px;
            padding: 12px 10px;
            font-size: 16px;
            font-weight: 700;
            word-break: break-all;
            user-select: text;
            margin-bottom: 16px;
        `;

        const copyBtn = document.createElement('button');

        copyBtn.type = 'button';
        copyBtn.textContent = '📋 Login Email ကူးယူမည်';

        copyBtn.style.cssText = `
            width: 100%;
            border: none;
            border-radius: 10px;
            padding: 11px;
            background: #800080;
            color: #fff;
            font-size: 14px;
            font-weight: 700;
            cursor: pointer;
            margin-bottom: 10px;
        `;

        copyBtn.addEventListener('click', async function () {
            try {
                if (!navigator.clipboard?.writeText) {
                    throw new Error('Clipboard unavailable');
                }

                await navigator.clipboard.writeText(safeEmail);

                copyBtn.textContent = '✅ Email ကူးပြီးပါပြီ';

            } catch (error) {
                console.warn(
                    '[AUTH] Clipboard copy failed:',
                    error
                );

                copyBtn.textContent =
                    'Email ကို ဖိထားပြီး Copy လုပ်ပါ';
            }
        });

        const closeBtn = document.createElement('button');

        closeBtn.type = 'button';
        closeBtn.textContent = 'ဆက်သွားမည်';

        closeBtn.style.cssText = `
            width: 100%;
            border: 1px solid #ddd;
            border-radius: 10px;
            padding: 10px;
            background: #fff;
            color: #555;
            font-size: 14px;
            cursor: pointer;
        `;

        closeBtn.addEventListener('click', function () {
            notice.remove();

            console.log(
                '[AUTH] Signup complete → refreshing app'
            );

            window.location.reload();
        });

        notice.append(
            title,
            description,
            email,
            copyBtn,
            closeBtn
        );

        document.body.appendChild(notice);

        triggerToast(
            `သင့် Login Email: ${safeEmail}`,
            'success'
        );

        console.log('[AUTH] Generated Login Email:', safeEmail);
    }

    // ============================================================
    // 5. BADGE RENDERING
    // ============================================================

    function createSeniorBadge() {
        const badge = document.createElement('span');

        badge.className = 'badge-chip senior-admin';

        badge.style.cssText = `
            background: linear-gradient(135deg, #FF416C, #FF4B2B);
            color: white;
            border-radius: 4px;
            padding: 2px 6px;
            font-size: 10px;
            font-weight: bold;
            margin-left: 4px;
        `;

        badge.textContent = 'SENIOR';

        return badge;
    }

    function createAdminBadgeChip() {
        const badge = document.createElement('span');

        badge.className = 'badge-chip admin';

        badge.style.cssText = `
            background: linear-gradient(135deg, #800080, #a020a0);
            color: white;
            border-radius: 4px;
            padding: 2px 6px;
            font-size: 10px;
            font-weight: bold;
            margin-left: 4px;
        `;

        badge.textContent = 'ADMIN';

        return badge;
    }

    function createGoldBadgeChip() {
        const badge = document.createElement('span');

        badge.className = 'badge-chip senior-gold';

        badge.style.cssText = `
            background: linear-gradient(135deg, #DAA520, #FFD700);
            color: #222;
            border-radius: 4px;
            padding: 2px 6px;
            font-size: 10px;
            font-weight: bold;
            margin-left: 4px;
        `;

        badge.textContent = 'GOLD';

        return badge;
    }

    function renderProfileBadges(profile, nameElement) {
        if (!nameElement) return;

        const oldSeniorBadge = nameElement.querySelector(
            '.badge-chip.senior-admin'
        );

        if (oldSeniorBadge) oldSeniorBadge.remove();

        if (isSeniorAdminProfile(profile)) {
            nameElement.appendChild(createSeniorBadge());
        }
    }

    // ============================================================
    // 6. AUTHENTICATED USER UI
    // ============================================================

    function updateUserUI(userProfile) {
        if (!userProfile) {
            updateGuestUI();
            return;
        }

        const usernameDisplay = document.querySelectorAll(
            '.user-display-name, #userNameDisplay'
        );

        const userBadgeDisplay = document.querySelectorAll(
            '.user-badge-display'
        );

        const adminBadge = getElement('adminBadge');

        const displayName = String(
            userProfile.display_name ||
            userProfile.username ||
            'အကောင့်ပိုင်ရှင်'
        );

        usernameDisplay.forEach(element => {
            element.textContent = displayName;

            renderProfileBadges(userProfile, element);
        });

        userBadgeDisplay.forEach(element => {
            element.replaceChildren();

            if (isSeniorAdminProfile(userProfile)) {
                element.appendChild(createSeniorBadge());
            } else if (isAdminProfile(userProfile)) {
                element.appendChild(createAdminBadgeChip());
            }
        });

        if (adminBadge) {
            adminBadge.style.display =
                isAdminProfile(userProfile)
                    ? 'inline-block'
                    : 'none';
        }

        document.body.classList.add('user-logged-in');
        document.body.classList.remove('user-logged-out');
    }

    // ============================================================
    // 7. GUEST UI
    // ============================================================

    function updateGuestUI() {
        const usernameDisplay = document.querySelectorAll(
            '.user-display-name, #userNameDisplay'
        );

        const userBadgeDisplay = document.querySelectorAll(
            '.user-badge-display'
        );

        const adminBadge = getElement('adminBadge');

        usernameDisplay.forEach(element => {
            element.textContent = 'ဧည့်သည်';

            const seniorBadge = element.querySelector(
                '.badge-chip.senior-admin'
            );

            if (seniorBadge) seniorBadge.remove();
        });

        userBadgeDisplay.forEach(element => {
            element.replaceChildren();
        });

        if (adminBadge) {
            adminBadge.style.display = 'none';
        }

        document.body.classList.add('user-logged-out');
        document.body.classList.remove('user-logged-in');
    }

    // ============================================================
    // 8. REGISTER USER
    // ============================================================
window.registerUser = async function (
    displayName,
    password
) {
    if (isAuthProcessing) {
        return {
            success: false,
            message: 'လုပ်ဆောင်ချက် မပြီးသေးပါ။ ခေတ္တစောင့်ပါ။'
        };
    }

    isAuthProcessing = true;

    const signUpBtn = getElement('signUpBtn');
    const originalBtnText = signUpBtn?.textContent || '';

    let activeDeviceGate = null;
    let signupSessionCreated = false;

    try {
        if (signUpBtn) {
            signUpBtn.disabled = true;
            signUpBtn.textContent = 'အကောင့်ဖွင့်နေသည်...';
        }

        const rawDisplayName = String(
            displayName || ''
        ).trim();

        if (!rawDisplayName) {
            triggerToast(
                '⚠️ Display Name ထည့်သွင်းပါ',
                'warning'
            );

            return { success: false };
        }

        if (
            typeof password !== 'string' ||
            password.length < 6
        ) {
            triggerToast(
                '⚠️ စကားဝှက် အနည်းဆုံး ၆ လုံး ထည့်သွင်းပါ',
                'warning'
            );

            return { success: false };
        }

        const sb = window.supabaseClient;

        if (!sb || !sb.auth || typeof sb.rpc !== 'function') {
            triggerToast(
                '❌ Database ချိတ်ဆက်မှု မရရှိသေးပါ။',
                'error'
            );

            return { success: false };
        }

        const currentDeviceId = getCurrentDeviceId();

        if (
            !currentDeviceId ||
            !/^dev_[A-Za-z0-9-]{8,100}$/.test(currentDeviceId)
        ) {
            const message =
                'စက်အချက်အလက် အတည်ပြုမရပါ။ App ကို ပြန်ဖွင့်ပြီး ထပ်ကြိုးစားပါ။';

            triggerToast(message, 'error');

            return {
                success: false,
                message
            };
        }

        const {
            data: deviceAvailable,
            error: deviceCheckError
        } = await sb.rpc(
            'is_device_id_available',
            {
                p_device_id: currentDeviceId
            }
        );

        if (deviceCheckError) {
            console.error(
                '[AUTH] Device availability check failed:',
                deviceCheckError
            );

            throw deviceCheckError;
        }

        if (deviceAvailable !== true) {
            const message =
                'ဒီစက်မှာ Account တစ်ခု အသုံးပြုထားပြီးဖြစ်ပါတယ်။ Account အသစ်ဖွင့်လို့ မရပါ။';

            triggerToast(message, 'error');

            return {
                success: false,
                message
            };
        }

        const {
            data: identityData,
            error: identityError
        } = await sb.rpc(
            'reserve_signup_identity',
            {
                p_display_name: rawDisplayName
            }
        );

        if (identityError) {
            throw identityError;
        }

        const identity = Array.isArray(identityData)
            ? identityData[0]
            : identityData;

        const finalDisplayName = String(
            identity?.display_name || ''
        ).trim();

        const loginEmail = String(
            identity?.login_email || ''
        ).trim().toLowerCase();

        const reservationToken = String(
            identity?.reservation_token || ''
        ).trim();

        if (
            !finalDisplayName ||
            !loginEmail ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reservationToken)
        ) {
            throw new Error(
                'Signup identity reservation မအောင်မြင်ပါ။'
            );
        }

        const currentDeviceInfo = getDeviceInfo();

        // Gate must exist before Supabase can emit SIGNED_IN.
        activeDeviceGate = beginActiveDeviceClaimGate();

        const { data, error } = await sb.auth.signUp({
            email: loginEmail,
            password,

            options: {
                data: {
                    display_name: finalDisplayName,
                    device_info: currentDeviceInfo,
                    device_id: currentDeviceId,
                    signup_reservation_token: reservationToken
                }
            }
        });

        if (error) {
            throw error;
        }

        if (!data?.user) {
            throw new Error(
                'အကောင့်ဖွင့်ခြင်း မအောင်မြင်ပါ။'
            );
        }

        signupSessionCreated = !!data.session;

        if (signupSessionCreated) {
            try {
                await claimCurrentActiveDevice();

                activeDeviceGate.resolve(true);

                console.log(
                    '[AUTH] Signup device claim successful.'
                );

            } catch (claimError) {
                console.error(
                    '[AUTH] Signup device claim failed:',
                    claimError
                );

                activeDeviceGate.resolve(false);

                try {
                    await sb.auth.signOut({
                        scope: 'local'
                    });
                } catch (signOutError) {
                    console.error(
                        '[AUTH] Signup local sign-out failed:',
                        signOutError
                    );
                }

                triggerToast(
                    'စက်အတည်ပြုခြင်း မအောင်မြင်ပါ။ အကောင့်ဝင်ခြင်းကို ပိတ်ထားပါသည်။',
                    'error'
                );

                return {
                    success: false,
                    message: 'DEVICE_CLAIM_FAILED'
                };
            }
        } else {
            // No session means no authenticated SIGNED_IN is allowed.
            activeDeviceGate.resolve(false);

            if (
                window._activeDeviceClaimGate === activeDeviceGate
            ) {
                window._activeDeviceClaimGate = null;
            }
        }

        showGeneratedLoginEmail(loginEmail);
        clearAuthFormInputs();

        if (signupSessionCreated) {
            triggerToast(
                'အကောင့် အောင်မြင်စွာ ဖွင့်ပြီးပါပြီ။',
                'success'
            );

            window.forceDismissAuthModals();

            return {
                success: true,
                data,
                loginEmail,
                displayName: finalDisplayName
            };
        }

        triggerToast(
            `အကောင့်ဖွင့်ပြီးပါပြီ။ Login Email: ${loginEmail}`,
            'success'
        );

        return {
            success: true,
            requiresLogin: true,
            requiresEmailConfirmation: true,
            data,
            loginEmail,
            displayName: finalDisplayName
        };

    } catch (error) {
        console.error(
            '[AUTH] Registration Error:',
            error
        );

        triggerToast(
            error?.message ||
            'အကောင့်ဖွင့်ခြင်း ပျက်ကွက်ပါသည်။',
            'error'
        );

        return {
            success: false,
            error
        };

    } finally {
        if (
            activeDeviceGate &&
            !activeDeviceGate.settled
        ) {
            activeDeviceGate.resolve(false);
        }

        // Keep a session-created Gate available for config.js
        // to consume from the queued SIGNED_IN event.
        if (
            activeDeviceGate &&
            !signupSessionCreated &&
            window._activeDeviceClaimGate === activeDeviceGate
        ) {
            window._activeDeviceClaimGate = null;
        }

        isAuthProcessing = false;

        if (signUpBtn) {
            signUpBtn.disabled = false;
            signUpBtn.textContent =
                originalBtnText || 'အကောင့်သစ်ဖွင့်မည်';
        }
    }
};
    window.loginUser = async function (
    email,
    password
) {
    if (isAuthProcessing) {
        return {
            success: false,
            message: 'လုပ်ဆောင်ချက် မပြီးသေးပါ။'
        };
    }

    isAuthProcessing = true;

    const signInBtn = getElement('signInBtn');
    const originalBtnText = signInBtn?.textContent || '';

    let activeDeviceGate = null;
    let loginSessionCreated = false;

    try {
        if (signInBtn) {
            signInBtn.disabled = true;
            signInBtn.textContent = 'ဝင်ရောက်နေသည်...';
        }

        const loginEmail = String(email || '')
            .trim()
            .toLowerCase();

        if (!loginEmail) {
            triggerToast(
                '⚠️ Login Email အပြည့်အစုံ ရိုက်ထည့်ပါ',
                'warning'
            );

            return { success: false };
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginEmail)) {
            triggerToast(
                '⚠️ Login Email ပုံစံ မှန်ကန်စွာ ထည့်ပါ',
                'warning'
            );

            return { success: false };
        }

        if (
            typeof password !== 'string' ||
            !password
        ) {
            triggerToast(
                '⚠️ စကားဝှက် ရိုက်ထည့်ပါ',
                'warning'
            );

            return { success: false };
        }

        const sb = window.supabaseClient;

        if (!sb || !sb.auth || typeof sb.rpc !== 'function') {
            triggerToast(
                '❌ Database ချိတ်ဆက်မှု မရရှိသေးပါ။',
                'error'
            );

            return { success: false };
        }

        // Gate must exist before Supabase can emit SIGNED_IN.
        activeDeviceGate = beginActiveDeviceClaimGate();

        const { data, error } =
            await sb.auth.signInWithPassword({
                email: loginEmail,
                password
            });

        if (error) {
            throw error;
        }

        loginSessionCreated = !!data?.session;

        if (!loginSessionCreated) {
            activeDeviceGate.resolve(false);

            return {
                success: false,
                message: 'LOGIN_SESSION_NOT_CREATED'
            };
        }

        try {
            // Claim this device before allowing auth processing.
            await claimCurrentActiveDevice();

            console.log(
                '[AUTH] Login device claim successful.'
            );

            activeDeviceGate.resolve(true);

        } catch (claimError) {
            console.error(
                '[AUTH] Device claim rejected:',
                claimError
            );

            activeDeviceGate.resolve(false);

            try {
                await sb.auth.signOut({
                    scope: 'local'
                });
            } catch (signOutError) {
                console.error(
                    '[AUTH] Local sign-out failed:',
                    signOutError
                );
            }

            let message;

            if (claimError.message === 'DEVICE_NOT_ALLOWED') {
                message =
                    'ဒီစက်ကို ဒီ Account နဲ့ အသုံးပြုခွင့်မရှိပါ။';
            } else if (claimError.message === 'DEVICE_ID_INVALID') {
                message =
                    'စက်အချက်အလက် မှန်ကန်မှုမရှိပါ။';
            } else {
                message =
                    'စက်အတည်ပြုခြင်း မအောင်မြင်ပါ။ အင်တာနက်စစ်ပြီး ထပ်ကြိုးစားပါ။';
            }

            triggerToast(message, 'error');

            return {
                success: false,
                message: claimError.message || 'DEVICE_CLAIM_FAILED'
            };
        }

        // Device Lock is enforced by claimCurrentActiveDevice()
        // and the database claim_active_device() RPC.
        // Do not revoke other Supabase sessions on every login.
        console.log(
            '[AUTH] Device claim successful; other sessions are not forcibly revoked.'
        );

        triggerToast(
            'အောင်မြင်စွာ ဝင်ရောက်ပြီးပါပြီ။',
            'success'
        );

        clearAuthFormInputs();
        window.forceDismissAuthModals();

        return {
            success: true,
            data
        };

    } catch (error) {
        console.error(
            '[AUTH] Login Error:',
            error
        );

        const isInvalidCredentials =
            error?.code === 'invalid_credentials';

        triggerToast(
            isInvalidCredentials
                ? 'Login Email သို့မဟုတ် လျှို့ဝှက်နံပါတ် မှားယွင်းနေပါသည်။'
                : 'Login မအောင်မြင်ပါ။ အင်တာနက်ချိတ်ဆက်မှုနှင့် Server အခြေအနေကို စစ်ဆေးပြီး ထပ်ကြိုးစားပါ။',
            'error'
        );

        return {
            success: false,
            error
        };

    } finally {
        if (
            activeDeviceGate &&
            !activeDeviceGate.settled
        ) {
            activeDeviceGate.resolve(false);
        }

        // If a session was created, config.js must consume the
        // captured Gate from the queued SIGNED_IN event.
        if (
            activeDeviceGate &&
            !loginSessionCreated &&
            window._activeDeviceClaimGate === activeDeviceGate
        ) {
            window._activeDeviceClaimGate = null;
        }

        isAuthProcessing = false;

        if (signInBtn) {
            signInBtn.disabled = false;
            signInBtn.textContent =
                originalBtnText || 'အကောင့်ဝင်မည်';
        }
    }
};
    

    // ============================================================
    // 10. LOGOUT
    // ============================================================

    
async function logoutUser() {
    if (isAuthProcessing) return;

    isAuthProcessing = true;

    let signOutSucceeded = false;

    try {
        console.log('[AUTH] Logout started');

        if (!window.supabaseClient) {
            throw new Error(
                'Supabase client မရရှိပါ။'
            );
        }

        // ----------------------------------------------------
        // 1. MARK INTENTIONAL LOGOUT
        // ----------------------------------------------------
        // Prevent an in-flight Realtime callback from
        // rejecting the session during manual logout.
        window._intentionalDeviceLogout = true;

        // ----------------------------------------------------
        // 2. STOP DEVICE REALTIME LISTENER
        // ----------------------------------------------------
        if (
            typeof window.stopDeviceRealtimeListener === 'function'
        ) {
            await window.stopDeviceRealtimeListener();
        }

        // ----------------------------------------------------
        // 3. DEACTIVATE ONLY THIS DEVICE
        // ----------------------------------------------------
        const currentDeviceId = getCurrentDeviceId();

        let deviceDeactivationConfirmed = false;

        if (
            currentDeviceId &&
            /^dev_[A-Za-z0-9-]{8,100}$/.test(currentDeviceId)
        ) {
            try {
                const {
                    data: deactivateData,
                    error: deactivateError
                } = await window.supabaseClient.rpc(
                    'deactivate_current_device',
                    {
                        p_device_id: currentDeviceId
                    }
                );

                if (deactivateError) {
                    console.error(
                        '[AUTH] Device deactivation failed:',
                        deactivateError
                    );

                } else if (deactivateData === true) {
                    deviceDeactivationConfirmed = true;

                    console.log(
                        '[AUTH] Current device deactivated.'
                    );

                } else {
                    console.warn(
                        '[AUTH] Device deactivation was not confirmed.'
                    );
                }

            } catch (deactivateError) {
                console.error(
                    '[AUTH] Device deactivation error:',
                    deactivateError
                );
            }

        } else {
            console.warn(
                '[AUTH] Valid device ID unavailable during logout.'
            );
        }

        // ----------------------------------------------------
        // 4. SIGN OUT
        // ----------------------------------------------------
        let signOutError = null;

        try {
            const { error } =
                await window.supabaseClient.auth.signOut({
                    scope: 'local'
                });

            signOutError = error || null;

        } catch (error) {
            signOutError = error;
        }

        // ----------------------------------------------------
        // 5. LOCAL SIGN-OUT FALLBACK
        // ----------------------------------------------------
        // If global sign-out fails, still try to remove
        // the current device's local session.
        if (signOutError) {
            console.error(
                '[AUTH] Local sign-out failed:',
                signOutError
            );

            console.warn(
                '[AUTH] Retrying local sign-out.'
            );

            const {
                error: localSignOutError
            } = await window.supabaseClient.auth.signOut({
                scope: 'local'
            });

            if (localSignOutError) {
                throw localSignOutError;
            }

            console.log(
                '[AUTH] Local sign-out fallback succeeded.'
            );
        }

        signOutSucceeded = true;

        console.log(
            '[AUTH] Supabase sign-out completed.'
        );

        // ----------------------------------------------------
        // 6. RESET AUTH EVENT TRACKING
        // ----------------------------------------------------
        lastAuthEventKey = '';
        lastAuthEventTime = 0;
        lastAuthUserId = null;

        // ----------------------------------------------------
        // 7. CLEAR LOCAL CACHE
        // ----------------------------------------------------
        try {
            localStorage.removeItem(
                'app_cached_session_user'
            );

            localStorage.removeItem(
                'app_cached_profile'
            );

        } catch (error) {
            console.warn(
                '[AUTH] Local cache clear failed:',
                error
            );
        }

        // ----------------------------------------------------
        // 8. RESET APPLICATION AUTH STATE
        // ----------------------------------------------------
        const state = getState();

        state.currentUser = null;
        state.currentUserId = null;
        state.currentUserData = null;
        state.isAdmin = false;
        state.isAuthChecking = false;

        updateGuestUI();

        // ----------------------------------------------------
        // 9. CLEAR PROFILE STATE
        // ----------------------------------------------------
        if (
            typeof window.syncUserProfile === 'function'
        ) {
            try {
                await window.syncUserProfile(null);

            } catch (error) {
                console.warn(
                    '[AUTH] Profile state cleanup failed:',
                    error
                );
            }
        }

        // ----------------------------------------------------
        // 10. COMPLETE LOGOUT
        // ----------------------------------------------------
        if (signOutSucceeded) {
            console.log(
                '[AUTH] Logout completed.',
                'Device deactivated:',
                deviceDeactivationConfirmed
            );

            triggerToast(
                'Logged out successfully',
                'success'
            );

            window.location.href = 'index.html';
        }

    } catch (error) {
        console.error(
            '[AUTH] Logout error:',
            error
        );

        triggerToast(
            'Logout မအောင်မြင်ပါ။ ထပ်မံကြိုးစားပါ။',
            'error'
        );

        // ----------------------------------------------------
        // 11. FAILURE RECOVERY
        // ----------------------------------------------------
        if (!signOutSucceeded) {
            // Re-enable normal device validation.
            window._intentionalDeviceLogout = false;

            console.warn(
                '[AUTH] Logout failed. Reloading to revalidate session.'
            );

            // Important:
            // If device deactivation succeeded but sign-out failed,
            // INITIAL_SESSION will detect the inactive device.
            // If deactivation failed, the session will be checked again.
            window.location.reload();
        }

    } finally {
        isAuthProcessing = false;
    }
}

window.logoutUser = logoutUser;

    // ============================================================
    // 11. PASSWORD VISIBILITY
    // ============================================================

    function initPasswordToggles() {
        const buttons = document.querySelectorAll(
            '#togglePasswordBtn, .toggle-password'
        );

        buttons.forEach(button => {
            if (button.dataset.passwordToggleBound === 'true') {
                return;
            }

            button.dataset.passwordToggleBound = 'true';

            button.addEventListener('click', function (event) {
                event.preventDefault();
                event.stopPropagation();

                const targetId = this.getAttribute(
                    'data-target-input'
                );

                const targetInput = targetId
                    ? getElement(targetId)
                    : getElement('setupPassword');

                if (!targetInput) {
                    console.warn(
                        '[AUTH] Password input not found'
                    );
                    return;
                }

                const isPassword =
                    targetInput.type === 'password';

                targetInput.type = isPassword
                    ? 'text'
                    : 'password';

                this.textContent = isPassword
                    ? '🙈'
                    : '👁️';
            });
        });
    }

    // ============================================================
    // 12. AUTH EVENT LISTENER
    // ============================================================

    function handleAuthChanged(eventObject) {
        const {
            user,
            profile,
            event
        } = eventObject.detail || {};

        const currentUserId =
            user?.id ||
            profile?.id ||
            null;

        const currentEventKey =
            `${event || 'UNKNOWN'}:${currentUserId || 'Guest'}`;

        const now = Date.now();

        if (
            currentEventKey === lastAuthEventKey &&
            now - lastAuthEventTime < DUPLICATE_EVENT_WINDOW
        ) {
            console.log(
                '[AUTH UI] Duplicate auth event ignored:',
                currentEventKey
            );
            return;
        }

        lastAuthEventKey = currentEventKey;
        lastAuthEventTime = now;

        console.log(
            '[AUTH UI] Auth changed:',
            event,
            currentUserId || 'Guest'
        );

        const state = getState();

        // Only an explicit SIGNED_OUT event may clear
        // the authenticated UI from this event handler.
        if (event === 'SIGNED_OUT') {
            lastAuthUserId = null;

            state.currentUser = null;
            state.currentUserId = null;
            state.currentUserData = null;
            state.isAdmin = false;

            updateGuestUI();
            window.forceDismissAuthModals();

            return;
        }

        // Unknown / incomplete events must not turn
        // an already authenticated user into Guest.
        if (!user && !profile) {
            console.warn(
                '[AUTH UI] Incomplete auth event ignored:',
                event
            );
            return;
        }

        const authenticatedUserId =
            user?.id ||
            profile?.id ||
            null;

        if (!authenticatedUserId) {
            console.warn(
                '[AUTH UI] Auth event without valid user ID:',
                event
            );
            return;
        }

        const cachedProfile = state.currentUserData;

        const uiProfile =
            profile?.id === authenticatedUserId
                ? profile
                : cachedProfile?.id === authenticatedUserId
                    ? cachedProfile
                    : user || profile;

        lastAuthUserId = authenticatedUserId;

        state.currentUser =
            user ||
            (
                state.currentUser?.id === authenticatedUserId
                    ? state.currentUser
                    : null
            );

        state.currentUserId = authenticatedUserId;
        state.currentUserData = uiProfile;
        state.isAdmin = isAdminProfile(uiProfile);

        updateUserUI(uiProfile);

        if (event === 'TOKEN_REFRESHED') {
            return;
        }

        if (
            event === 'SIGNED_IN' ||
            event === 'USER_UPDATED'
        ) {
            window.forceDismissAuthModals();
        }
    }

    // ============================================================
    // 13. INITIALIZE AUTH UI BINDINGS
    // ============================================================

    function initAuthBindings() {
        if (authBindingsInitialized) return;

        authBindingsInitialized = true;

        try {
            if (
                sessionStorage.getItem(
                    'emotion_login_reload_once'
                ) === 'done'
            ) {
                sessionStorage.removeItem(
                    'emotion_login_reload_once'
                );
            }
        } catch (error) {
            console.warn(
                '[AUTH] Reload flag cleanup failed:',
                error
            );
        }

        const photoViewerModal = getElement('photoViewerModal');

        if (photoViewerModal) {
            photoViewerModal.style.display = 'none';
        }

        const state = getState();

        if (
            state.currentUserId &&
            state.currentUserData?.id === state.currentUserId
        ) {
            window.forceDismissAuthModals();
            updateUserUI(state.currentUserData);

        } else if (state.isAuthChecking === true) {
            console.log(
                '[AUTH UI] Waiting for central auth initialization...'
            );

        } else {
            console.log(
                '[AUTH UI] Waiting for config.js auth result...'
            );
        }

        const btnLogout = getElement('btnLogout');

        if (
            btnLogout &&
            btnLogout.dataset.authLogoutBound !== 'true'
        ) {
            btnLogout.dataset.authLogoutBound = 'true';

            btnLogout.addEventListener('click', function (event) {
                event.preventDefault();

                if (!isAuthProcessing) {
                    window.logoutUser();
                }
            });
        }

        const userNameDisplay = getElement('userNameDisplay');

        if (
            userNameDisplay &&
            userNameDisplay.dataset.authModalBound !== 'true'
        ) {
            userNameDisplay.dataset.authModalBound = 'true';

            userNameDisplay.addEventListener('click', function () {
                if (!getState().currentUserId) {
                    window.showAuthModal();
                }
            });
        }

        const signInBtn = getElement('signInBtn');
        const signUpBtn = getElement('signUpBtn');

        const setupEmail = getElement('setupEmail');
        const setupPassword = getElement('setupPassword');
        const setupUserName = getElement('setupUserName');

        if (
            signInBtn &&
            signInBtn.dataset.authLoginBound !== 'true'
        ) {
            signInBtn.dataset.authLoginBound = 'true';

            signInBtn.addEventListener('click', async function (event) {
                event.preventDefault();

                if (isAuthProcessing) return;

                await window.loginUser(
                    setupEmail?.value,
                    setupPassword?.value
                );
            });
        }

        if (
            signUpBtn &&
            signUpBtn.dataset.authSignupBound !== 'true'
        ) {
            signUpBtn.dataset.authSignupBound = 'true';

            signUpBtn.addEventListener('click', async function (event) {
                event.preventDefault();

                if (isAuthProcessing) return;

                await window.registerUser(
                    setupUserName?.value,
                    setupPassword?.value
                );
            });
        }

        initPasswordToggles();

        window.addEventListener(
            'app:auth-changed',
            handleAuthChanged
        );

        console.log(
            '[AUTH UI] Event listeners initialized.'
        );
    }

    // ============================================================
    // 14. DOM READY
    // ============================================================

    if (document.readyState === 'loading') {
        document.addEventListener(
            'DOMContentLoaded',
            initAuthBindings,
            { once: true }
        );
    } else {
        initAuthBindings();
    }

    console.log(
        '✅ Auth UI Controller & Handlers Loaded Successfully'
    );

})();

// ================================================================
// GLOBAL CONFIG & INITIALIZATION (config.js)
// EmotioN Production Auth Engine
// ================================================================

(function () {
    'use strict';

    // ============================================================
    // 1. ENVIRONMENT
    // ============================================================

    window.ENV = {
        isDevelopment:
            window.location.hostname === 'localhost' ||
            window.location.hostname === '127.0.0.1',

        isProduction:
            window.location.hostname !== 'localhost' &&
            window.location.hostname !== '127.0.0.1',

        version: '1.0.0'
    };

    // ============================================================
    // 2. SUPABASE CREDENTIALS
    // ============================================================

    let viteEnvUrl = null;
    let viteEnvAnonKey = null;

    try {
        if (
            typeof process !== 'undefined' &&
            process.env
        ) {
            viteEnvUrl =
                process.env.VITE_SUPABASE_URL || null;

            viteEnvAnonKey =
                process.env.VITE_SUPABASE_ANON_KEY || null;
        }
    } catch (error) {
        console.warn(
            '[CONFIG] Build environment variables unavailable.'
        );
    }

    const SUPABASE_URL =
        window.__SUPABASE_URL__ ||
        viteEnvUrl ||
        'https://oktdmqfgqmhipbpbtnbl.supabase.co';

    const SUPABASE_ANON_KEY =
        window.__SUPABASE_ANON_KEY__ ||
        viteEnvAnonKey ||
        'sb_publishable_4XuF6Eak9wsVtl1npgIyFA_xRlK8x3S';

    // ============================================================
    // 3. GLOBAL APP STATE
    // ============================================================

    const LOCAL_KEY_USER = 'app_cached_session_user';
    const LOCAL_KEY_PROFILE = 'app_cached_profile';

    window._isFeedLoading = false;
    window._feedLoadPromise = null;

    window._state = window._state || {};

    // Never trust cached authentication or admin state.
    // The user must pass Supabase session and device validation.
    window._state.currentUser = null;
    window._state.currentUserId = null;
    window._state.currentUserData = null;
    window._state.isAdmin = false;
    window._state.isAuthChecking = true;

    if (window._state.selectedFiles === undefined)
        window._state.selectedFiles = [];

    if (window._state.currentPage === undefined)
        window._state.currentPage = 0;

    if (window._state.postsPerPage === undefined)
        window._state.postsPerPage = 10;

    if (window._state.hasMorePosts === undefined)
        window._state.hasMorePosts = true;

    if (window._state.isLoadingMore === undefined)
        window._state.isLoadingMore = false;

    if (window._state._rateLimits === undefined)
        window._state._rateLimits = {};

    if (window._state._uploadAbortControllers === undefined)
        window._state._uploadAbortControllers = [];

    // ============================================================
    // 4. AUTH READY PROMISE
    // ============================================================

    let resolveAuthReady;

    window.authReadyPromise = new Promise((resolve) => {
        resolveAuthReady = resolve;
    });

    window._authReadyResolved = false;

    window.resolveAuthReady = function () {
        if (window._authReadyResolved) return;

        window._authReadyResolved = true;

        try {
            resolveAuthReady(true);
        } catch (_) {}

        window.enablePostButtons();

        console.log(
            '[AUTH READY] Initial auth state is ready.'
        );
    };

    // ============================================================
    // 5. ENABLE POST BUTTONS
    // ============================================================

    window.enablePostButtons = function () {
        try {
            [
                'btnPost',
                'btnPostProfile',
                'btnPostPage'
            ].forEach((id) => {
                const btn = document.getElementById(id);

                if (!btn) return;

                btn.removeAttribute('data-init-pending');
                btn.disabled = false;
            });

            console.log(
                '[AUTH READY] Post buttons enabled.'
            );

        } catch (error) {
            console.warn(
                '[AUTH READY] Failed to enable post buttons:',
                error
            );
        }
    };

    // ============================================================
    // 6. DEVICE ID
    // ============================================================

    window.getDeviceId = function () {
        let deviceId = null;

        try {
            deviceId = localStorage.getItem('app_device_id');

            if (!deviceId) {
                if (
                    typeof crypto !== 'undefined' &&
                    typeof crypto.randomUUID === 'function'
                ) {
                    deviceId =
                        'dev_' + crypto.randomUUID();

                } else if (
                    typeof crypto !== 'undefined' &&
                    typeof crypto.getRandomValues === 'function'
                ) {
                    const array = new Uint32Array(4);

                    crypto.getRandomValues(array);

                    deviceId =
                        'dev_' +
                        Array.from(
                            array,
                            value => value.toString(36)
                        ).join('');

                } else {
                    deviceId =
                        'dev_' +
                        Math.random().toString(36).substring(2, 15) +
                        Date.now().toString(36);
                }

                localStorage.setItem(
                    'app_device_id',
                    deviceId
                );
            }

            return deviceId;

        } catch (error) {
            console.error(
                '[DEVICE] Unable to read/create device ID:',
                error
            );

            return null;
        }
    };

    // ============================================================
    // 7. SAFE TOAST & UTILITIES
    // ============================================================

    window.safeShowToast = function (
        message,
        type = 'info',
        duration = 3800
    ) {
        if (typeof window.showToast === 'function') {
            window.showToast(message, type, duration);
        } else {
            console.log(
                `[${String(type).toUpperCase()}] ${message}`
            );

            if (window.ENV?.isDevelopment) {
                console.warn(
                    `[DEV ALERT]: ${message}`
                );
            }
        }
    };

    window.escapeHtml = function (str) {
        if (str === null || str === undefined) return '';

        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    };

    // ============================================================
    // 8. SENIOR GOLD — ADMIN FLAGS / ROLES ONLY
    // ============================================================

    window.isGoldBadgeActive = function (profile) {
        if (!profile) return false;

        const role = (
            profile.role || ''
        ).trim().toLowerCase();

        return (
            profile.is_admin === true ||
            profile.is_senior_admin === true ||
            role === 'admin' ||
            role === 'senior_admin'
        );
    };

    window.renderUserBadge = function (profile) {
        if (window.isGoldBadgeActive(profile)) {
            const safeName = window.escapeHtml(
                profile.display_name ||
                profile.username ||
                'Senior Gold Member'
            );

            return (
                `<span class="badge badge-gold" ` +
                `title="${safeName}">🥇 Senior Gold</span>`
            );
        }

        return '';
    };

    window.togglePostReaction = async function (
        postId,
        reactionType = 'like'
    ) {
        if (typeof window.handlePostReaction === 'function') {
            return window.handlePostReaction(
                postId,
                reactionType
            );
        }

        console.warn(
            '[REACTION] Reaction module not loaded yet.'
        );

        window.safeShowToast(
            '⚠️ Reaction စနစ် တင်ယူနေဆဲ ဖြစ်ပါသည်',
            'warning'
        );

        return null;
    };

    // ============================================================
    // 9. AUTH STATE BROADCAST
    // ============================================================

    function broadcastAuthChanged(
        session,
        userProfile,
        eventType
    ) {
        const user = session?.user || null;

        const forceFeedReload =
            eventType === 'SIGNED_IN' ||
            eventType === 'SIGNED_OUT';

        console.log(
            '[AUTH BROADCAST]',
            eventType,
            user?.id || 'NO USER',
            'Feed Reload:',
            forceFeedReload
        );

        const detail = {
            session: session || null,
            user,
            profile: userProfile || null,
            event: eventType,
            forceFeedReload
        };

        window.dispatchEvent(
            new CustomEvent('app:auth-changed', {
                detail
            })
        );

        window.dispatchEvent(
            new CustomEvent('authStateChanged', {
                detail
            })
        );
    }

    // ============================================================
    // 10. PROFILE SYNCHRONIZATION
    // Call only after successful device validation.
    // ============================================================

    window.syncUserProfile = async function (user) {
        const state = window._state;

        if (!state) {
            console.error(
                '[AUTH] _state is not initialized.'
            );

            return null;
        }

        if (!user) {
            state.currentUser = null;
            state.currentUserId = null;
            state.currentUserData = null;
            state.isAdmin = false;

            try {
                localStorage.removeItem(LOCAL_KEY_USER);
                localStorage.removeItem(LOCAL_KEY_PROFILE);
            } catch (_) {}

            return null;
        }

        const targetUserId = user.id;

        const isTargetUserCurrent = async () => {
            if (
                !targetUserId ||
                state.currentUserId !== targetUserId ||
                state.currentUser?.id !== targetUserId ||
                window._intentionalDeviceLogout === true
            ) {
                return false;
            }

            try {
                const client = window.supabaseClient;

                if (!client?.auth?.getSession) {
                    return false;
                }

                const { data, error } =
                    await client.auth.getSession();

                if (error || !data?.session?.user?.id) {
                    return false;
                }

                return (
                    data.session.user.id === targetUserId &&
                    state.currentUserId === targetUserId &&
                    state.currentUser?.id === targetUserId &&
                    window._intentionalDeviceLogout !== true
                );

            } catch (error) {
                console.warn(
                    '[AUTH] Profile session verification failed:',
                    error
                );

                return false;
            }
        };

        if (
            state.currentUserId !== targetUserId ||
            state.currentUser?.id !== targetUserId ||
            window._intentionalDeviceLogout === true
        ) {
            console.warn(
                '[AUTH] Ignored profile sync for stale user:',
                targetUserId
            );

            return null;
        }

        try {
            localStorage.setItem(
                LOCAL_KEY_USER,
                JSON.stringify(user)
            );
        } catch (_) {}

        const oldProfile =
            state.currentUserData?.id === targetUserId
                ? state.currentUserData
                : null;

        const fallbackProfile = {
            id: targetUserId,

            display_name:
                oldProfile?.display_name || null,

            username:
                oldProfile?.username || null,

            avatar_url:
                oldProfile?.avatar_url || null,

            profile_url:
                oldProfile?.profile_url || null,

            is_crown:
                oldProfile?.is_crown === true,

            is_gold:
                oldProfile?.is_gold === true,

            has_badge:
                oldProfile?.has_badge === true,

            followers_count:
                Number(oldProfile?.followers_count || 0),

            following_count:
                Number(oldProfile?.following_count || 0),

            badge_started_at:
                oldProfile?.badge_started_at || null,

            badge_expires_at:
                oldProfile?.badge_expires_at || null,

            // Fail closed: never inherit admin privileges
            // from cached profile data.
            is_admin: false,
            is_senior_admin: false,
            role: null
        };

        state.currentUserData = fallbackProfile;
        state.isAdmin = false;

        let safeProfile = fallbackProfile;

        try {
            if (!window.supabaseClient) {
                console.warn(
                    '[AUTH] Supabase client unavailable.'
                );

                return safeProfile;
            }

            const { data, error } =
                await window.supabaseClient.rpc(
                    'get_public_profile',
                    { p_user_id: targetUserId }
                );

            if (!(await isTargetUserCurrent())) {
                console.warn(
                    '[AUTH] Discarded stale profile response:',
                    targetUserId
                );

                return null;
            }

            if (error) {
                console.error(
                    '[AUTH] get_public_profile failed:',
                    error
                );

                return safeProfile;
            }

            const profile =
                Array.isArray(data) ? data[0] : data;

            if (profile) {
                safeProfile = {
                    id: profile.id || targetUserId,

                    display_name:
                        profile.display_name || null,

                    username:
                        profile.username || null,

                    avatar_url:
                        profile.avatar_url || null,

                    profile_url:
                        profile.profile_url || null,

                    is_crown:
                        profile.is_crown === true,

                    is_gold:
                        profile.is_gold === true,

                    has_badge:
                        profile.has_badge === true,

                    followers_count:
                        Number(profile.followers_count || 0),

                    following_count:
                        Number(profile.following_count || 0),

                    badge_started_at:
                        profile.badge_started_at || null,

                    badge_expires_at:
                        profile.badge_expires_at || null,

                    is_admin:
                        profile.is_admin === true,

                    is_senior_admin:
                        profile.is_senior_admin === true,

                    role:
                        profile.role || null
                };
            }

        } catch (error) {
            console.error(
                '[AUTH] Public profile loading failed:',
                error
            );

            safeProfile = fallbackProfile;
        }

        if (!(await isTargetUserCurrent())) {
            console.warn(
                '[AUTH] Prevented stale profile state update:',
                targetUserId
            );

            return null;
        }

        state.currentUserData = safeProfile;

        const role = (
            safeProfile.role || ''
        ).trim().toLowerCase();

        state.isAdmin =
            safeProfile.is_admin === true ||
            safeProfile.is_senior_admin === true ||
            role === 'admin' ||
            role === 'senior_admin';

        try {
            localStorage.setItem(
                LOCAL_KEY_PROFILE,
                JSON.stringify(safeProfile)
            );
        } catch (_) {}

        return safeProfile;
    };

    // ============================================================
    // 11. SUPABASE INITIALIZATION
    // ============================================================

    if (
        typeof supabase === 'undefined' ||
        typeof supabase.createClient !== 'function'
    ) {
        console.error(
            '[CONFIG] Supabase SDK not loaded.'
        );

        window.safeShowToast(
            '⚠️ Supabase SDK မတင်ဆောင်ရသေးပါ။',
            'error'
        );

        window._state.isAuthChecking = false;
        window.resolveAuthReady();

    } else if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
        console.error(
            '[CONFIG] Supabase credentials are missing.'
        );

        window.safeShowToast(
            '⚠️ စနစ်ဖွဲ့စည်းပုံ အမှားအယွင်းရှိနေပါသည်။',
            'error'
        );

        window._state.isAuthChecking = false;
        window.resolveAuthReady();

    } else {
        try {
            window.supabaseClient = supabase.createClient(
                SUPABASE_URL,
                SUPABASE_ANON_KEY,
                {
                    auth: {
                        persistSession: true,
                        autoRefreshToken: true,
                        detectSessionInUrl: true,
                        storage: window.localStorage
                    },

                    rest: {
                        returning: 'minimal'
                    }
                }
            );

            console.log(
                '[CONFIG] Supabase client initialized.'
            );

            // ========================================================
            // 12. PROFILE FETCH LOCK
            // ========================================================

            let profileFetchPromise = null;
            let profileFetchUserId = null;

            async function getProfileOnce(user) {
                if (!user?.id) return null;

                if (
                    profileFetchPromise &&
                    profileFetchUserId === user.id
                ) {
                    return await profileFetchPromise;
                }

                const targetUserId = user.id;

                const currentPromise =
                    Promise.resolve().then(() =>
                        window.syncUserProfile(user)
                    );

                profileFetchUserId = targetUserId;
                profileFetchPromise = currentPromise;

                try {
                    return await currentPromise;

                } finally {
                    if (
                        profileFetchPromise === currentPromise
                    ) {
                        profileFetchPromise = null;
                        profileFetchUserId = null;
                    }
                }
            }

            // ========================================================
            // 13. ENSURE LIVE SESSION
            // ========================================================

            async function ensureLiveSession(session) {
                let liveSession = session;

                try {
                    const { data, error } =
                        await window.supabaseClient.auth.getSession();

                    if (error) throw error;

                    if (data?.session) {
                        liveSession = data.session;
                    }

                    if (!liveSession?.access_token) {
                        return null;
                    }

                    const expiresAt = Number(
                        liveSession.expires_at || 0
                    );

                    const now = Math.floor(
                        Date.now() / 1000
                    );

                    if (
                        expiresAt &&
                        expiresAt - now < 60
                    ) {
                        console.log(
                            '[AUTH] Refreshing near-expiry session.'
                        );

                        const {
                            data: refreshed,
                            error: refreshError
                        } = await window.supabaseClient.auth.refreshSession();

                        if (refreshError) {
                            console.error(
                                '[AUTH] Session refresh failed:',
                                refreshError
                            );

                            return null;
                        }

                        if (
                            !refreshed?.session?.access_token
                        ) {
                            console.error(
                                '[AUTH] Refresh returned no valid session.'
                            );

                            return null;
                        }

                        liveSession = refreshed.session;
                    }

                    return liveSession;

                } catch (error) {
                    console.error(
                        '[AUTH] ensureLiveSession failed:',
                        error
                    );

                    return null;
                }
            }

            // ========================================================
            // 13A. VERIFY AUTH SESSION AFTER ASYNC OPERATIONS
            // ========================================================

            async function isAuthSessionCurrent(userId) {
                if (
                    !userId ||
                    window._intentionalDeviceLogout === true
                ) {
                    return false;
                }

                try {
                    const { data, error } =
                        await window.supabaseClient.auth.getSession();

                    if (error) return false;

                    return (
                        window._intentionalDeviceLogout !== true &&
                        data?.session?.user?.id === userId
                    );

                } catch (error) {
                    console.warn(
                        '[AUTH] Session recheck failed:',
                        error
                    );

                    return false;
                }
            }

            // ========================================================
            // 14. ACTIVE DEVICE VALIDATION
            //
            // true  = confirmed active
            // false = confirmed inactive
            // null  = unknown / RPC error / invalid response
            // ========================================================

            async function isCurrentDeviceActive() {
                try {
                    const deviceId = window.getDeviceId();

                    if (
                        !deviceId ||
                        !/^dev_[A-Za-z0-9-]{8,100}$/.test(deviceId)
                    ) {
                        console.warn(
                            '[DEVICE] Device ID unavailable or invalid.'
                        );

                        return null;
                    }

                    const { data, error } =
                        await window.supabaseClient.rpc(
                            'is_current_device_active',
                            { p_device_id: deviceId }
                        );

                    if (error) {
                        console.error(
                            '[DEVICE] Active device RPC failed:',
                            error
                        );

                        return null;
                    }

                    if (data === true) return true;
                    if (data === false) return false;

                    console.warn(
                        '[DEVICE] RPC returned an unknown status:',
                        data
                    );

                    return null;

                } catch (error) {
                    console.error(
                        '[DEVICE] Active device validation error:',
                        error
                    );

                    return null;
                }
            }

            // ========================================================
            // 14A. REALTIME DEVICE STATUS LISTENER
            // ========================================================

            let deviceRealtimeChannel = null;
            let deviceRealtimeKey = null;
            let deviceRealtimeGeneration = 0;

            async function removeCurrentDeviceRealtimeChannel() {
                const channel = deviceRealtimeChannel;

                deviceRealtimeChannel = null;
                deviceRealtimeKey = null;

                if (!channel) return;

                try {
                    await window.supabaseClient.removeChannel(
                        channel
                    );

                    console.log(
                        '[DEVICE REALTIME] Listener stopped.'
                    );

                } catch (error) {
                    console.warn(
                        '[DEVICE REALTIME] Stop failed:',
                        error
                    );
                }
            }

            async function stopDeviceRealtimeListener() {
                deviceRealtimeGeneration++;

                await removeCurrentDeviceRealtimeChannel();
            }

            window.stopDeviceRealtimeListener =
                stopDeviceRealtimeListener;

            async function startDeviceRealtimeListener(userId) {
                const deviceId = window.getDeviceId();

                if (
                    !userId ||
                    !deviceId ||
                    window._intentionalDeviceLogout === true
                ) {
                    return;
                }

                const listenerKey =
                    userId + ':' + deviceId;

                if (
                    deviceRealtimeChannel &&
                    deviceRealtimeKey === listenerKey
                ) {
                    return;
                }

                const generation =
                    ++deviceRealtimeGeneration;

                await removeCurrentDeviceRealtimeChannel();

                if (
                    generation !== deviceRealtimeGeneration
                ) {
                    return;
                }

                if (
                    window._intentionalDeviceLogout === true ||
                    window._state.currentUserId !== userId
                ) {
                    return;
                }

                const sessionCurrent =
                    await isAuthSessionCurrent(userId);

                if (
                    generation !== deviceRealtimeGeneration ||
                    !sessionCurrent
                ) {
                    return;
                }

                const channel = window.supabaseClient
                    .channel('device-status-' + listenerKey)
                    .on(
                        'postgres_changes',
                        {
                            event: 'UPDATE',
                            schema: 'public',
                            table: 'devices',
                            filter: 'user_id=eq.' + userId
                        },
                        async (payload) => {
                            try {
                                if (
                                    generation !== deviceRealtimeGeneration ||
                                    window._intentionalDeviceLogout === true
                                ) {
                                    return;
                                }

                                const updatedDevice =
                                    payload?.new;

                                if (
                                    updatedDevice?.device_id !== deviceId
                                ) {
                                    return;
                                }

                                if (
                                    updatedDevice.is_active !== false &&
                                    updatedDevice.is_banned !== true
                                ) {
                                    return;
                                }

                                if (
                                    window._state.currentUserId !== userId
                                ) {
                                    return;
                                }

                                console.warn(
                                    '[DEVICE REALTIME] Current device status changed.'
                                );

                                const active =
                                    await isCurrentDeviceActive();

                                if (
                                    generation !== deviceRealtimeGeneration ||
                                    window._intentionalDeviceLogout === true ||
                                    window._state.currentUserId !== userId
                                ) {
                                    return;
                                }

                                const stillCurrent =
                                    await isAuthSessionCurrent(userId);

                                if (
                                    generation !== deviceRealtimeGeneration ||
                                    !stillCurrent
                                ) {
                                    return;
                                }

                                if (active === null) {
                                    console.warn(
                                        '[DEVICE REALTIME] Verification unavailable; logout skipped.'
                                    );

                                    return;
                                }

                                if (active === false) {
                                    await rejectInactiveDeviceSession(
                                        'REALTIME: current device is no longer active.'
                                    );
                                }

                            } catch (error) {
                                console.error(
                                    '[DEVICE REALTIME] Event processing failed:',
                                    error
                                );
                            }
                        }
                    );

                if (
                    generation !== deviceRealtimeGeneration ||
                    window._intentionalDeviceLogout === true ||
                    window._state.currentUserId !== userId
                ) {
                    try {
                        await window.supabaseClient.removeChannel(
                            channel
                        );
                    } catch (_) {}

                    return;
                }

                deviceRealtimeChannel = channel;
                deviceRealtimeKey = listenerKey;

                channel.subscribe((status, error) => {
                    if (
                        generation !== deviceRealtimeGeneration ||
                        deviceRealtimeChannel !== channel
                    ) {
                        return;
                    }

                    console.log(
                        '[DEVICE REALTIME] Subscription status:',
                        status
                    );

                    if (error) {
                        console.warn(
                            '[DEVICE REALTIME] Subscription error:',
                            error
                        );
                    }
                });
            }

            // ========================================================
            // 15. REJECT NON-ACTIVE DEVICE SESSION
            // ========================================================

            let deviceRejectInProgress = false;

            async function rejectInactiveDeviceSession(reason) {
                if (deviceRejectInProgress) {
                    console.warn(
                        '[DEVICE] Rejection already in progress.'
                    );

                    return false;
                }

                deviceRejectInProgress = true;

                console.warn(
                    '[DEVICE] Session rejected:',
                    reason
                );

                window._intentionalDeviceLogout = true;

                // Invalidate pending device validation retries.
                pendingValidationGeneration++;
                clearPendingValidationTimer();

                await stopDeviceRealtimeListener();

                const state = window._state;

                state.currentUser = null;
                state.currentUserId = null;
                state.currentUserData = null;
                state.isAdmin = false;
                state.isAuthChecking = false;

                try {
                    localStorage.removeItem(LOCAL_KEY_USER);
                    localStorage.removeItem(LOCAL_KEY_PROFILE);
                } catch (error) {
                    console.warn(
                        '[DEVICE] Local cache cleanup failed:',
                        error
                    );
                }

                window.resolveAuthReady();

                try {
                    const { error } =
                        await window.supabaseClient.auth.signOut({
                            scope: 'local'
                        });

                    if (error) {
                        console.error(
                            '[DEVICE] Local sign-out returned an error:',
                            error
                        );

                        deviceRejectInProgress = false;
                        return false;
                    }

                    const {
                        data,
                        error: sessionError
                    } = await window.supabaseClient.auth.getSession();

                    if (sessionError) {
                        console.error(
                            '[DEVICE] Session verification failed:',
                            sessionError
                        );

                        deviceRejectInProgress = false;
                        return false;
                    }

                    if (data?.session) {
                        console.error(
                            '[DEVICE] CRITICAL: Session remains after local sign-out.'
                        );

                        deviceRejectInProgress = false;
                        return false;
                    }

                    console.log(
                        '[DEVICE] Rejected session cleared successfully.'
                    );

                    broadcastAuthChanged(
                        null,
                        null,
                        'SIGNED_OUT'
                    );

                    deviceRejectInProgress = false;
                    return true;

                } catch (error) {
                    console.error(
                        '[DEVICE] Local sign-out failed:',
                        error
                    );

                    deviceRejectInProgress = false;
                    return false;
                }
            }

            // ========================================================
            // 16. AUTH ACCEPTANCE & PENDING VALIDATION
            // ========================================================

            const rejectedSignInUserIds = new Set();

            function getSessionIdentity(session) {
                const userId = session?.user?.id || null;
                const deviceId = window.getDeviceId();
                const accessToken = session?.access_token || null;

                if (!userId || !deviceId || !accessToken) {
                    return null;
                }

                return {
                    userId,
                    deviceId,
                    accessToken
                };
            }

            async function isPendingIdentityCurrent(record) {
                if (!record) return false;

                if (
                    window._intentionalDeviceLogout === true ||
                    window.getDeviceId() !== record.deviceId
                ) {
                    return false;
                }

                try {
                    const { data, error } =
                        await window.supabaseClient.auth.getSession();

                    if (error) return false;

                    const liveSession = data?.session;

                    return (
                        liveSession?.user?.id === record.userId &&
                        liveSession?.access_token === record.accessToken &&
                        window.getDeviceId() === record.deviceId &&
                        window._intentionalDeviceLogout !== true
                    );
                } catch (error) {
                    console.warn(
                        '[DEVICE] Session identity verification failed:',
                        error
                    );

                    return false;
                }
            }

            let acceptedDeviceRetryTimer = null;
            let acceptedDeviceRetryGeneration = 0;

            function clearAcceptedDeviceRetry() {
                acceptedDeviceRetryGeneration++;

                if (acceptedDeviceRetryTimer !== null) {
                    clearTimeout(acceptedDeviceRetryTimer);
                    acceptedDeviceRetryTimer = null;
                }
            }

            function scheduleAcceptedDeviceRecheck(
                session,
                attempt = 0
            ) {
                const identity = getSessionIdentity(session);

                if (!identity) return;

                const delays = [
                    2000,
                    5000,
                    10000,
                    20000,
                    30000
                ];

                clearAcceptedDeviceRetry();

                const generation =
                    acceptedDeviceRetryGeneration;

                if (attempt >= delays.length) {
                    console.warn(
                        '[DEVICE] Accepted-session retry limit reached.'
                    );
                    return;
                }

                acceptedDeviceRetryTimer = setTimeout(
                    async () => {
                        acceptedDeviceRetryTimer = null;

                        if (
                            generation !== acceptedDeviceRetryGeneration
                        ) {
                            return;
                        }

                        const state = window._state;

                        if (
                            window._intentionalDeviceLogout === true ||
                            state.currentUserId !== identity.userId ||
                            state.currentUser?.id !== identity.userId
                        ) {
                            return;
                        }

                        const identityCurrent =
                            await isPendingIdentityCurrent(identity);

                        if (
                            !identityCurrent ||
                            generation !== acceptedDeviceRetryGeneration
                        ) {
                            return;
                        }

                        const active =
                            await isCurrentDeviceActive();

                        if (
                            generation !== acceptedDeviceRetryGeneration
                        ) {
                            return;
                        }

                        const stillCurrent =
                            await isPendingIdentityCurrent(identity);

                        if (!stillCurrent) return;

                        if (active === false) {
                            await rejectInactiveDeviceSession(
                                'ACCEPTED SESSION RETRY: device confirmed inactive.'
                            );
                            return;
                        }

                        if (active === null) {
                            scheduleAcceptedDeviceRecheck(
                                session,
                                attempt + 1
                            );
                            return;
                        }

                        console.log(
                            '[DEVICE] Accepted session recheck passed:',
                            identity.userId
                        );
                    },
                    delays[attempt]
                );
            }

            let pendingValidationGeneration = 0;
            let pendingValidationTimer = null;
            let pendingValidationRecord = null;
            let pendingValidationAttempts = 0;
            let pendingValidationPromise = null;

            const PENDING_RETRY_DELAYS = [
                2000,
                5000,
                10000,
                20000,
                30000
            ];

            function clearPendingValidationTimer() {
                if (pendingValidationTimer !== null) {
                    clearTimeout(pendingValidationTimer);
                    pendingValidationTimer = null;
                }
            }

            function clearPendingValidation() {
                pendingValidationGeneration++;

                clearPendingValidationTimer();
                clearAcceptedDeviceRetry();

                pendingValidationRecord = null;
                pendingValidationAttempts = 0;
                pendingValidationPromise = null;
            }

            function setAppGuestState() {
                const state = window._state;

                state.currentUser = null;
                state.currentUserId = null;
                state.currentUserData = null;
                state.isAdmin = false;
                state.isAuthChecking = false;

                try {
                    localStorage.removeItem(LOCAL_KEY_USER);
                    localStorage.removeItem(LOCAL_KEY_PROFILE);
                } catch (_) {}
            }

            async function acceptValidatedSession(
                session,
                eventType,
                generation
            ) {
                const user = session?.user || null;

                if (!user?.id) return false;

                if (
                    generation !== undefined &&
                    generation !== pendingValidationGeneration
                ) {
                    return false;
                }

                if (
                    window._intentionalDeviceLogout === true ||
                    rejectedSignInUserIds.has(user.id)
                ) {
                    return false;
                }

                const current =
                    await isAuthSessionCurrent(user.id);

                if (!current) return false;

                const state = window._state;

                // Only accept after device validation returned true.
                state.currentUser = user;
                state.currentUserId = user.id;
                state.currentUserData = null;
                state.isAdmin = false;

                await startDeviceRealtimeListener(user.id);

                if (
                    window._intentionalDeviceLogout === true ||
                    state.currentUserId !== user.id
                ) {
                    return false;
                }

                const stillCurrent =
                    await isAuthSessionCurrent(user.id);

                if (!stillCurrent) return false;

                let profile = null;

                try {
                    profile = await getProfileOnce(user);
                } catch (error) {
                    console.error(
                        '[AUTH] Profile synchronization failed:',
                        error
                    );
                }

                const afterProfile =
                    await isAuthSessionCurrent(user.id);

                if (
                    !afterProfile ||
                    state.currentUserId !== user.id ||
                    window._intentionalDeviceLogout === true
                ) {
                    return false;
                }

                state.currentUser = user;
                state.currentUserId = user.id;
                state.currentUserData =
                    profile || state.currentUserData || null;

                state.isAuthChecking = false;

                window.resolveAuthReady();

                clearPendingValidation();

                broadcastAuthChanged(
                    session,
                    state.currentUserData,
                    eventType
                );

                console.log(
                    '[AUTH] User accepted after device validation:',
                    user.id
                );

                return true;
            }

            async function runPendingDeviceValidation(
                generation,
                reason
            ) {
                if (
                    generation !== pendingValidationGeneration ||
                    !pendingValidationRecord ||
                    window._intentionalDeviceLogout === true
                ) {
                    return;
                }

                if (pendingValidationPromise) {
                    return pendingValidationPromise;
                }

                const record = pendingValidationRecord;

                const currentPromise = (async () => {
                    try {
                        const {
                            data,
                            error
                        } = await window.supabaseClient.auth.getSession();

                        if (
                            generation !== pendingValidationGeneration
                        ) {
                            return;
                        }

                        if (error) {
                            throw error;
                        }

                        const latestSession =
                            data?.session || null;

                        if (
                            !latestSession?.user?.id ||
                            latestSession.user.id !== record.userId ||
                            latestSession.access_token !== record.accessToken ||
                            window.getDeviceId() !== record.deviceId
                        ) {
                            console.warn(
                                '[DEVICE PENDING] Pending session identity changed.'
                            );

                            clearPendingValidation();
                            return;
                        }

                        const deviceActive =
                            await isCurrentDeviceActive();

                        if (
                            generation !== pendingValidationGeneration ||
                            window._intentionalDeviceLogout === true
                        ) {
                            return;
                        }

                        const stillCurrent =
                            await isPendingIdentityCurrent(record);

                        if (!stillCurrent) {
                            clearPendingValidation();
                            return;
                        }

                        if (deviceActive === false) {
                            clearPendingValidation();

                            await rejectInactiveDeviceSession(
                                'PENDING VALIDATION: device is confirmed inactive.'
                            );

                            return;
                        }

                        if (deviceActive === true) {
                            console.log(
                                '[DEVICE PENDING] Validation passed:',
                                reason
                            );

                            await acceptValidatedSession(
                                latestSession,
                                record.eventType,
                                generation
                            );

                            return;
                        }

                        // null = unknown. Never accept and never logout.
                        console.warn(
                            '[DEVICE PENDING] Validation unavailable:',
                            reason
                        );

                        schedulePendingValidation(generation);

                    } catch (error) {
                        console.warn(
                            '[DEVICE PENDING] Retry failed:',
                            error
                        );

                        if (
                            generation === pendingValidationGeneration
                        ) {
                            schedulePendingValidation(generation);
                        }

                    } finally {
                        if (
                            pendingValidationPromise === currentPromise
                        ) {
                            pendingValidationPromise = null;
                        }
                    }
                })();

                pendingValidationPromise = currentPromise;

                return currentPromise;
            }

            function schedulePendingValidation(generation) {
                if (
                    generation !== pendingValidationGeneration ||
                    !pendingValidationRecord ||
                    window._intentionalDeviceLogout === true
                ) {
                    return;
                }

                clearPendingValidationTimer();

                if (
                    pendingValidationAttempts >=
                    PENDING_RETRY_DELAYS.length
                ) {
                    console.warn(
                        '[DEVICE PENDING] Automatic retry limit reached. Waiting for foreground or network event.'
                    );

                    return;
                }

                const delay =
                    PENDING_RETRY_DELAYS[
                        pendingValidationAttempts
                    ];

                pendingValidationAttempts++;

                pendingValidationTimer = setTimeout(() => {
                    pendingValidationTimer = null;

                    runPendingDeviceValidation(
                        generation,
                        'RETRY_' + pendingValidationAttempts
                    );

                }, delay);
            }

            function beginPendingDeviceValidation(
                session,
                eventType
            ) {
                const identity = getSessionIdentity(session);

                if (!identity) {
                    console.warn(
                        '[DEVICE PENDING] Cannot create pending record: session identity is incomplete.'
                    );
                    return;
                }

                clearPendingValidation();

                const generation =
                    pendingValidationGeneration;

                pendingValidationRecord = {
                    ...identity,
                    eventType,
                    startedAt: Date.now()
                };

                setAppGuestState();

                window.resolveAuthReady();

                console.warn(
                    '[DEVICE PENDING] Session pending device validation:',
                    identity.userId,
                    identity.deviceId
                );

                schedulePendingValidation(generation);
            }

            
async function validateAndAcceptSession(
    session,
    eventType
) {
    const user = session?.user || null;

    if (!user?.id) return false;

    const sessionCurrent =
        await isAuthSessionCurrent(user.id);

    if (!sessionCurrent) {
        console.warn(
            '[AUTH] Session changed before device validation.'
        );

        return false;
    }

    const deviceActive =
        await isCurrentDeviceActive();

    const stillCurrent =
        await isAuthSessionCurrent(user.id);

    if (!stillCurrent) {
        console.warn(
            '[AUTH] Session changed during device validation.'
        );

        return false;
    }

    if (deviceActive === false) {
        await rejectInactiveDeviceSession(
            eventType + ': device is no longer active.'
        );

        return false;
    }

    if (deviceActive === null) {
        const state = window._state;

        // Preserve an already accepted user when the
        // device RPC is temporarily unavailable.
        if (
            state.currentUserId === user.id &&
            state.currentUser?.id === user.id
        ) {
            console.warn(
                '[DEVICE] RPC unavailable; preserving existing accepted session:',
                eventType
            );

            scheduleAcceptedDeviceRecheck(session);

            return false;
        }

        // A user who has not yet passed device validation
        // must remain pending, not be accepted.
        beginPendingDeviceValidation(
            session,
            eventType
        );

        return false;
    }

    clearPendingValidation();

    return await acceptValidatedSession(
        session,
        eventType
    );
}

            
            // ========================================================
            // 17. PROCESS ONE AUTH EVENT
            // ========================================================

            
async function processAuthEvent(
    event,
    session,
    claimGate
) {
    const state = window._state;
    const user = session?.user || null;

    function finishInitialAuthCheck() {
        state.isAuthChecking = false;
        window.resolveAuthReady();
    }

    // ------------------------------------------------
    // 1. NO SESSION / SIGNED_OUT
    // ------------------------------------------------

    if (!user) {
        await stopDeviceRealtimeListener();

        let latestSession = null;
        let sessionCheckFailed = false;

        try {
            const {
                data,
                error
            } = await window.supabaseClient.auth.getSession();

            if (error) {
                sessionCheckFailed = true;
            } else {
                latestSession = data?.session || null;
            }
        } catch (error) {
            sessionCheckFailed = true;

            console.warn(
                '[AUTH] SIGNED_OUT session verification failed:',
                error
            );
        }

        if (sessionCheckFailed) {
            console.warn(
                '[AUTH] SIGNED_OUT cleanup skipped: current session is unknown.'
            );
            return;
        }

        if (latestSession?.user?.id) {
            console.warn(
                '[AUTH] Stale SIGNED_OUT event ignored. A newer session exists.'
            );
            return;
        }

        clearPendingValidation();

        window._intentionalDeviceLogout = false;

        setAppGuestState();
        finishInitialAuthCheck();

        broadcastAuthChanged(
            null,
            null,
            event
        );

        return;
    }

    // ------------------------------------------------
    // 2. SIGNED_IN DEVICE CLAIM GATE
    //
    // Startup SIGNED_IN:
    // Supabase may emit SIGNED_IN while restoring
    // an existing persisted session before INITIAL_SESSION.
    //
    // Startup restoration must pass active-device RPC.
    //
    // New login:
    // Claim gate remains mandatory.
    // ------------------------------------------------

    if (event === 'SIGNED_IN') {
        const isAlreadyAccepted =
            state.currentUserId === user.id &&
            state.currentUser?.id === user.id;

        const hasValidClaimGate =
            !!claimGate?.promise &&
            typeof claimGate.promise.then === 'function';

        if (!hasValidClaimGate) {

            // Previously accepted session.
            if (isAlreadyAccepted) {
                console.log(
                    '[AUTH] SIGNED_IN: existing accepted session; revalidating device.'
                );

                await validateAndAcceptSession(
                    session,
                    'SIGNED_IN'
                );

                return;
            }

            // IMPORTANT:
            // Supabase startup session restoration can emit
            // SIGNED_IN before INITIAL_SESSION.
            //
            // Do not mistake this for a new login.
            // Device validation is still mandatory.
            const isStartupSessionRestore =
                state.isAuthChecking === true &&
                window._authReadyResolved !== true;

            if (isStartupSessionRestore) {
                console.log(
                    '[AUTH] SIGNED_IN: startup session restoration; validating existing device.'
                );

                await validateAndAcceptSession(
                    session,
                    'SIGNED_IN'
                );

                return;
            }

            // A genuine new login without a claim gate
            // must still be rejected.
            console.error(
                '[AUTH] SIGNED_IN rejected: no claim gate and no valid startup restoration.'
            );

            rejectedSignInUserIds.add(user.id);

            await rejectInactiveDeviceSession(
                'SIGNED_IN: missing claim gate for an unaccepted session.'
            );

            return;
        }

        let claimAllowed = false;

        try {
            claimAllowed = await claimGate.promise;
        } catch (error) {
            console.error(
                '[AUTH] Device claim gate failed:',
                error
            );

            claimAllowed = false;
        } finally {
            if (
                window._activeDeviceClaimGate === claimGate
            ) {
                window._activeDeviceClaimGate = null;
            }
        }

        if (claimAllowed !== true) {
            rejectedSignInUserIds.add(user.id);

            console.warn(
                '[AUTH] SIGNED_IN rejected: device claim failed.'
            );

            await rejectInactiveDeviceSession(
                'SIGNED_IN: device claim failed.'
            );

            return;
        }

        rejectedSignInUserIds.delete(user.id);

        console.log(
            '[AUTH] SIGNED_IN device claim gate passed.'
        );
    }

    // ------------------------------------------------
    // 3. BLOCK REJECTED SIGN-IN FOLLOW-UP EVENTS
    // ------------------------------------------------

    if (rejectedSignInUserIds.has(user.id)) {
        console.warn(
            '[AUTH] Event ignored for rejected sign-in:',
            event,
            user.id
        );

        return;
    }

    // ------------------------------------------------
    // 4. TOKEN_REFRESHED
    // ------------------------------------------------

    if (event === 'TOKEN_REFRESHED') {
        const deviceActive =
            await isCurrentDeviceActive();

        const sessionCurrent =
            await isAuthSessionCurrent(user.id);

        if (!sessionCurrent) {
            console.warn(
                '[AUTH] Stale TOKEN_REFRESHED event ignored.'
            );

            return;
        }

        if (deviceActive === false) {
            await rejectInactiveDeviceSession(
                'TOKEN_REFRESHED: device is no longer active.'
            );

            return;
        }

        if (deviceActive === null) {
            if (
                state.currentUserId === user.id &&
                state.currentUser?.id === user.id
            ) {
                console.warn(
                    '[DEVICE] TOKEN_REFRESHED RPC unavailable; existing accepted state preserved.'
                );

                scheduleAcceptedDeviceRecheck(session);
                return;
            }

            beginPendingDeviceValidation(
                session,
                'TOKEN_REFRESHED'
            );

            return;
        }

        clearAcceptedDeviceRetry();

        if (
            state.currentUserId !== user.id ||
            state.currentUser?.id !== user.id
        ) {
            await acceptValidatedSession(
                session,
                'TOKEN_REFRESHED'
            );
        } else {
            state.currentUser = user;
            state.currentUserId = user.id;
        }

        return;
    }

    // ------------------------------------------------
    // 5. INITIAL_SESSION
    // ------------------------------------------------

    if (event === 'INITIAL_SESSION') {
        console.log(
            '[AUTH] INITIAL_SESSION: validating live session.'
        );

        const liveSession =
            await ensureLiveSession(session);

        if (
            !liveSession?.user?.id ||
            !liveSession?.access_token
        ) {
            let latestSession = null;
            let sessionCheckFailed = false;

            try {
                const {
                    data,
                    error
                } = await window.supabaseClient.auth.getSession();

                if (error) {
                    sessionCheckFailed = true;
                } else {
                    latestSession = data?.session || null;
                }
            } catch (error) {
                sessionCheckFailed = true;

                console.warn(
                    '[AUTH] INITIAL_SESSION verification failed:',
                    error
                );
            }

            if (sessionCheckFailed) {
                finishInitialAuthCheck();
                return;
            }

            if (latestSession?.user?.id) {
                console.warn(
                    '[AUTH] INITIAL_SESSION is stale. A newer session exists.'
                );

                finishInitialAuthCheck();
                return;
            }

            await stopDeviceRealtimeListener();

            clearPendingValidation();

            window._intentionalDeviceLogout = false;

            setAppGuestState();
            finishInitialAuthCheck();

            broadcastAuthChanged(
                null,
                null,
                'SIGNED_OUT'
            );

            return;
        }

        if (
            !user?.id ||
            liveSession.user.id !== user.id
        ) {
            console.warn(
                '[AUTH] INITIAL_SESSION identity mismatch. Ignoring stale event.',
                {
                    eventUserId: user?.id || null,
                    liveUserId: liveSession.user.id
                }
            );

            finishInitialAuthCheck();
            return;
        }

        await validateAndAcceptSession(
            liveSession,
            'INITIAL_SESSION'
        );

        finishInitialAuthCheck();

        return;
    }

    // ------------------------------------------------
    // 6. SIGNED_IN / USER_UPDATED / OTHER AUTH EVENTS
    // ------------------------------------------------

    await validateAndAcceptSession(
        session,
        event
    );
}


            // ========================================================
            // 18. AUTH EVENT QUEUE
            // ========================================================

            let authEventQueue = [];
            let isProcessingAuthEvents = false;

            async function processNextAuthEvent() {
                if (isProcessingAuthEvents) return;

                isProcessingAuthEvents = true;

                try {
                    while (authEventQueue.length > 0) {
                        const nextEvent =
                            authEventQueue.shift();

                        if (!nextEvent) continue;

                        try {
                            await processAuthEvent(
                                nextEvent.event,
                                nextEvent.session,
                                nextEvent.claimGate
                            );

                        } catch (error) {
                            console.error(
                                '[AUTH] Event processing error:',
                                nextEvent.event,
                                error
                            );

                            const failedUserId =
                                nextEvent.session?.user?.id;

                            // Never accept a user directly in this
                            // recovery branch. Device validation must
                            // still succeed first.

                            try {
                                const {
                                    data,
                                    error: sessionError
                                } = await window.supabaseClient.auth.getSession();

                                if (sessionError) {
                                    console.warn(
                                        '[AUTH] Cannot verify session after event error.'
                                    );

                                    continue;
                                }

                                const latestSession =
                                    data?.session || null;

                                if (!latestSession?.user?.id) {
                                    if (
                                        nextEvent.event === 'INITIAL_SESSION' ||
                                        nextEvent.event === 'SIGNED_OUT'
                                    ) {
                                        clearPendingValidation();
                                        setAppGuestState();

                                        window.resolveAuthReady();
                                    }

                                    continue;
                                }

                                if (
                                    failedUserId &&
                                    latestSession.user.id !== failedUserId
                                ) {
                                    console.warn(
                                        '[AUTH] Preserving newer session after stale event error.'
                                    );

                                    continue;
                                }

                                // SIGNED_IN recovery must never bypass
                                // the exact claim gate captured for that event.
                                if (nextEvent.event === 'SIGNED_IN') {
                                    let claimAllowed = false;

                                    try {
                                        const gate = nextEvent.claimGate;

                                        if (
                                            gate?.promise &&
                                            typeof gate.promise.then === 'function'
                                        ) {
                                            claimAllowed =
                                                await gate.promise;
                                        }
                                    } catch (gateError) {
                                        console.error(
                                            '[AUTH] SIGNED_IN recovery claim gate failed:',
                                            gateError
                                        );
                                    }

                                    if (claimAllowed !== true) {
                                        if (failedUserId) {
                                            rejectedSignInUserIds.add(
                                                failedUserId
                                            );
                                        }

                                        console.error(
                                            '[AUTH] SIGNED_IN recovery rejected: claim gate not passed.'
                                        );

                                        await rejectInactiveDeviceSession(
                                            'SIGNED_IN recovery: device claim gate failed.'
                                        );

                                        continue;
                                    }
                                }

                                // Preserve an already accepted session
                                // if an unrelated auth-event operation failed.
                                if (
                                    window._state.currentUserId === latestSession.user.id &&
                                    window._state.currentUser?.id === latestSession.user.id
                                ) {
                                    console.warn(
                                        '[AUTH] Existing accepted state preserved after event error.'
                                    );

                                    scheduleAcceptedDeviceRecheck(
                                        latestSession
                                    );

                                    continue;
                                }

                                // Keep user unaccepted until a fresh
                                // device validation succeeds.
                                beginPendingDeviceValidation(
                                    latestSession,
                                    nextEvent.event
                                );

                            } catch (verificationError) {
                                console.error(
                                    '[AUTH] Recovery verification failed:',
                                    verificationError
                                );
                            }
                        }
                    }

                } finally {
                    isProcessingAuthEvents = false;

                    if (authEventQueue.length > 0) {
                        setTimeout(() => {
                            processNextAuthEvent();
                        }, 0);
                    }
                }
            }

            // ========================================================
            // 19. SUPABASE AUTH LISTENER
            // ========================================================

            window.supabaseClient.auth.onAuthStateChange(
                (event, session) => {
                    console.log(
                        '[AUTH EVENT]',
                        event,
                        session?.user?.id || 'NO USER'
                    );

                    authEventQueue.push({
                        event,
                        session,

                        // Capture exact gate at SIGNED_IN event time.
                        claimGate:
                            event === 'SIGNED_IN'
                                ? window._activeDeviceClaimGate
                                : null
                    });

                    // Process outside Supabase callback.
                    setTimeout(() => {
                        processNextAuthEvent();
                    }, 0);
                }
            );

            // ========================================================
            // 20. PENDING VALIDATION RECOVERY EVENTS
            // ========================================================

            async function retryPendingDeviceValidation(reason) {
                if (
                    !pendingValidationRecord ||
                    window._intentionalDeviceLogout === true
                ) {
                    return;
                }

                const generation =
                    pendingValidationGeneration;

                clearPendingValidationTimer();

                await runPendingDeviceValidation(
                    generation,
                    reason
                );
            }

            window.addEventListener('online', () => {
                retryPendingDeviceValidation('NETWORK_ONLINE');
            });

            window.addEventListener('focus', () => {
                retryPendingDeviceValidation('WINDOW_FOCUS');
            });

            window.addEventListener('pageshow', () => {
                retryPendingDeviceValidation('PAGE_SHOW');
            });

            document.addEventListener(
                'visibilitychange',
                () => {
                    if (
                        document.visibilityState === 'visible'
                    ) {
                        retryPendingDeviceValidation(
                            'VISIBILITY_CHANGE'
                        );
                    }
                }
            );

            // ========================================================
            // 21. FOREGROUND ACTIVE DEVICE VALIDATION
            // ========================================================

            let foregroundValidationPromise = null;
            let foregroundValidationKey = null;

            async function validateDeviceOnForeground(reason) {
                if (!window._authReadyResolved) return;

                if (
                    window._intentionalDeviceLogout === true
                ) {
                    return;
                }

                // Pending session is handled separately.
                if (pendingValidationRecord) {
                    await retryPendingDeviceValidation(
                        'PENDING_' + reason
                    );

                    return;
                }

                const claimGate =
                    window._activeDeviceClaimGate;

                if (claimGate?.promise) {
                    try {
                        const claimAllowed =
                            await claimGate.promise;

                        if (claimAllowed !== true) return;

                    } catch (_) {
                        return;
                    }
                }

                if (
                    window._intentionalDeviceLogout === true
                ) {
                    return;
                }

                let session = null;

                try {
                    const {
                        data,
                        error
                    } = await window.supabaseClient.auth.getSession();

                    if (error) {
                        console.warn(
                            '[DEVICE] Foreground session check failed:',
                            error
                        );

                        return;
                    }

                    session = data?.session || null;

                } catch (error) {
                    console.error(
                        '[DEVICE] Foreground session retrieval failed:',
                        error
                    );

                    return;
                }

                if (!session?.user?.id) return;

                const userId = session.user.id;
                const deviceId = window.getDeviceId();

                if (!deviceId) return;

                const validationKey =
                    userId + ':' + deviceId;

                // Foreground validation applies only to an
                // already accepted application session.
                if (
                    window._state.currentUserId !== userId ||
                    window._state.currentUser?.id !== userId
                ) {
                    return;
                }

                if (
                    foregroundValidationPromise &&
                    foregroundValidationKey === validationKey
                ) {
                    return await foregroundValidationPromise;
                }

                if (foregroundValidationPromise) {
                    try {
                        await foregroundValidationPromise;
                    } catch (_) {}

                    if (
                        window._intentionalDeviceLogout === true ||
                        window._state.currentUserId !== userId ||
                        window._state.currentUser?.id !== userId
                    ) {
                        return;
                    }

                    const {
                        data: latestData,
                        error: latestError
                    } = await window.supabaseClient.auth.getSession();

                    if (
                        latestError ||
                        latestData?.session?.user?.id !== userId
                    ) {
                        return;
                    }

                    if (foregroundValidationPromise) {
                        if (
                            foregroundValidationKey === validationKey
                        ) {
                            return await foregroundValidationPromise;
                        }

                        return;
                    }
                }

                const currentPromise = (async () => {
                    try {
                        const deviceActive =
                            await isCurrentDeviceActive();

                        const sessionCurrent =
                            await isAuthSessionCurrent(userId);

                        if (
                            !sessionCurrent ||
                            window._state.currentUserId !== userId ||
                            window._state.currentUser?.id !== userId ||
                            window._intentionalDeviceLogout === true
                        ) {
                            console.warn(
                                '[DEVICE] Foreground validation ignored: account/session changed.'
                            );

                            return;
                        }

                        if (deviceActive === null) {
                            console.warn(
                                '[DEVICE] Foreground validation skipped: RPC unavailable.',
                                reason
                            );

                            return;
                        }

                        if (deviceActive === false) {
                            console.warn(
                                '[DEVICE] Foreground validation rejected current device:',
                                reason
                            );

                            await rejectInactiveDeviceSession(
                                reason + ': device is no longer active.'
                            );

                            return;
                        }

                        console.log(
                            '[DEVICE] Foreground validation passed:',
                            reason
                        );

                    } catch (error) {
                        console.error(
                            '[DEVICE] Foreground validation error:',
                            error
                        );
                    }
                })();

                foregroundValidationPromise = currentPromise;
                foregroundValidationKey = validationKey;

                try {
                    await currentPromise;

                } finally {
                    if (
                        foregroundValidationPromise === currentPromise
                    ) {
                        foregroundValidationPromise = null;
                        foregroundValidationKey = null;
                    }
                }
            }

            // App returns from background.
            document.addEventListener(
                'visibilitychange',
                () => {
                    if (
                        document.visibilityState === 'visible'
                    ) {
                        validateDeviceOnForeground(
                            'VISIBILITY_CHANGE'
                        );
                    }
                }
            );

            // Browser window becomes active again.
            window.addEventListener('focus', () => {
                validateDeviceOnForeground('WINDOW_FOCUS');
            });

            // Browser restores page from back-forward cache.
            window.addEventListener('pageshow', () => {
                validateDeviceOnForeground('PAGE_SHOW');
            });

            console.log(
                '[DEVICE] Foreground active-device validation initialized.'
            );

        } catch (error) {
            console.error(
                '[CONFIG] Supabase initialization failed:',
                error
            );

            window._state.isAuthChecking = false;
            window.resolveAuthReady();
        }
    }

    // ============================================================
    // 22. GLOBAL ERROR HANDLERS
    // ============================================================

    window.addEventListener('error', function (event) {
        console.error(
            '[GLOBAL ERROR]',
            event.error || event.message
        );
    });

    window.addEventListener('unhandledrejection', function (event) {
        console.error(
            '[UNHANDLED PROMISE]',
            event.reason
        );
    });

    console.log(
        `[CONFIG] Auth engine initialized (${
            window.ENV.isProduction
                ? 'Production'
                : 'Development'
        } mode).`
    );

})();

(function () {
    'use strict';

    // ============================================================
    // GLOBAL HELPERS
    // ============================================================

    function getSupabase() {
        const sb = window.supabaseClient;

        if (
            sb &&
            typeof sb.from === 'function' &&
            sb.auth &&
            typeof sb.auth.getUser === 'function'
        ) {
            return sb;
        }

        return null;
    }

    function toast(message, type = 'info') {
        try {
            if (
                typeof window.safeShowToast ===
                'function'
            ) {
                window.safeShowToast(
                    message,
                    type
                );
                return;
            }
        } catch (_) {}

        console.log(
            `[${type}]`,
            message
        );
    }

    function safeText(
        value,
        fallback = ''
    ) {
        if (
            value === null ||
            value === undefined
        ) {
            return fallback;
        }

        return String(value);
    }

    function isValidUUID(value) {
        return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            String(value || '')
        );
    }

    // ============================================================
    // MODULE 4: SERVICE WORKER REGISTRATION
    // Web Push foundation — does not replace Realtime or Toast.
    // ============================================================

    let emotionSWRegistrationPromise = null;

    async function registerEmotionServiceWorker() {
        if (!('serviceWorker' in navigator)) {
            console.warn(
                '[NOTI] Service Worker is not supported.'
            );
            return null;
        }

        if (!window.isSecureContext) {
            console.warn(
                '[NOTI] Service Worker requires HTTPS or localhost.'
            );
            return null;
        }

        // Reuse an existing registration attempt.
        if (emotionSWRegistrationPromise) {
            return emotionSWRegistrationPromise;
        }

        const registrationPromise = (async () => {
            try {
                const registration =
                    await navigator.serviceWorker.register(
                        '/sw.js',
                        { scope: '/' }
                    );

                console.log(
                    '[NOTI] Service Worker registered:',
                    registration.scope
                );

                return registration;

            } catch (error) {
                console.error(
                    '[NOTI] Service Worker registration failed:',
                    error
                );

                return null;
            }
        })();

        emotionSWRegistrationPromise = registrationPromise;

        try {
            const registration = await registrationPromise;

            // A failed attempt must not permanently block retries.
            if (!registration &&
                emotionSWRegistrationPromise === registrationPromise) {
                emotionSWRegistrationPromise = null;
            }

            return registration;

        } catch (error) {
            // Defensive fallback in case the promise itself rejects.
            if (
                emotionSWRegistrationPromise ===
                registrationPromise
            ) {
                emotionSWRegistrationPromise = null;
            }

            console.error(
                '[NOTI] Unexpected Service Worker error:',
                error
            );

            return null;
        }
    }
    window.emotionRegisterServiceWorker = registerEmotionServiceWorker;

    // ============================================================
    // MODULE 1: LIVE PAGE
    // ============================================================

    function initLivePage() {
        let liveStreamChannel = null;
        let liveChatChannel = null;
        let liveInitialized = false;

        function getStreamId() {
            try {
                return new URLSearchParams(
                    window.location.search
                ).get('streamId');
            } catch (_) {
                return null;
            }
        }

        function getElement(id) {
            return document.getElementById(id);
        }

        async function cleanupLiveRealtime() {
            const sb = getSupabase();

            const channels = [
                liveStreamChannel,
                liveChatChannel
            ].filter(Boolean);

            liveStreamChannel = null;
            liveChatChannel = null;
            liveInitialized = false;

            if (!sb) {
                return;
            }

            for (const channel of channels) {
                try {
                    await sb.removeChannel(
                        channel
                    );
                } catch (e) {
                    console.warn(
                        '[LIVE] Channel cleanup failed:',
                        e
                    );
                }
            }
        }

        window.cleanupLiveRealtime =
            cleanupLiveRealtime;

        function appendLiveChat(data) {
            const box =
                getElement('liveChatMsgs');

            if (!box || !data) {
                return;
            }

            const div =
                document.createElement('div');

            div.className =
                'live-chat-bubble';

            const userSpan =
                document.createElement('span');

            userSpan.className =
                'live-chat-user';

            userSpan.textContent =
                `${safeText(
                    data.user_name,
                    'User'
                )}:`;

            const textNode =
                document.createTextNode(
                    ` ${safeText(
                        data.text
                    )}`
                );

            div.appendChild(userSpan);
            div.appendChild(textNode);

            box.appendChild(div);

            while (
                box.children.length > 100
            ) {
                box.removeChild(
                    box.firstElementChild
                );
            }

            box.scrollTop =
                box.scrollHeight;
        }

        async function monitorStream() {
            const sb = getSupabase();
            const streamId = getStreamId();

            if (
                !sb ||
                !isValidUUID(streamId)
            ) {
                return;
            }

            const {
                data,
                error
            } = await sb
                .from('livestreams')
                .select(
                    'id,status,title,playback_url,thumbnail_url,viewers'
                )
                .eq('id', streamId)
                .maybeSingle();

            if (error) {
                console.warn(
                    '[LIVE] Stream load failed:',
                    error.message
                );
                return;
            }

            if (!data) {
                toast(
                    'Live stream မတွေ့ပါ',
                    'warning'
                );
                return;
            }

            if (data.status === 'ended') {
                toast(
                    'ဒီ Live stream ပြီးဆုံးသွားပါပြီ',
                    'info'
                );

                setTimeout(() => {
                    window.location.href =
                        'user.html';
                }, 500);

                return;
            }

            const viewCount =
                getElement('viewCount');

            if (viewCount) {
                viewCount.textContent =
                    String(
                        Number(
                            data.viewers
                        ) || 0
                    );
            }

            if (liveStreamChannel) {
                try {
                    await sb.removeChannel(
                        liveStreamChannel
                    );
                } catch (_) {}

                liveStreamChannel = null;
            }

            liveStreamChannel = sb
                .channel(
                    `live-stream-${streamId}`
                )
                .on(
                    'postgres_changes',
                    {
                        event: 'UPDATE',
                        schema: 'public',
                        table: 'livestreams',
                        filter:
                            `id=eq.${streamId}`
                    },
                    payload => {
                        const next =
                            payload?.new;

                        if (!next) {
                            return;
                        }

                        const countEl =
                            getElement(
                                'viewCount'
                            );

                        if (countEl) {
                            countEl.textContent =
                                String(
                                    Number(
                                        next.viewers
                                    ) || 0
                                );
                        }

                        if (
                            next.status ===
                            'ended'
                        ) {
                            cleanupLiveRealtime()
                                .finally(
                                    () => {
                                        window.location.href =
                                            'user.html';
                                    }
                                );
                        }
                    }
                )
                .subscribe(status => {
                    if (
                        status ===
                        'CHANNEL_ERROR'
                    ) {
                        console.warn(
                            '[LIVE] Stream realtime channel error'
                        );
                    }

                    if (
                        status ===
                        'TIMED_OUT'
                    ) {
                        console.warn(
                            '[LIVE] Stream realtime channel timeout'
                        );
                    }
                });
        }

        async function loadLiveChat() {
            const sb = getSupabase();
            const streamId = getStreamId();

            if (
                !sb ||
                !isValidUUID(streamId)
            ) {
                return;
            }

            const box =
                getElement('liveChatMsgs');

            if (!box) {
                return;
            }

            const {
                data,
                error
            } = await sb
                .from('live_chats')
                .select(
                    'id,stream_id,user_id,user_name,text,created_at'
                )
                .eq(
                    'stream_id',
                    streamId
                )
                .order(
                    'created_at',
                    {
                        ascending: false
                    }
                )
                .limit(50);

            if (error) {
                console.warn(
                    '[LIVE] Chat load failed:',
                    error.message
                );
            } else {
                box.textContent = '';

                const messages =
                    Array.isArray(data)
                        ? data.reverse()
                        : [];

                messages.forEach(
                    appendLiveChat
                );
            }

            if (liveChatChannel) {
                try {
                    await sb.removeChannel(
                        liveChatChannel
                    );
                } catch (_) {}

                liveChatChannel = null;
            }

            liveChatChannel = sb
                .channel(
                    `live-chat-${streamId}`
                )
                .on(
                    'postgres_changes',
                    {
                        event: 'INSERT',
                        schema: 'public',
                        table: 'live_chats',
                        filter:
                            `stream_id=eq.${streamId}`
                    },
                    payload => {
                        if (
                            payload?.new
                        ) {
                            appendLiveChat(
                                payload.new
                            );
                        }
                    }
                )
                .subscribe(status => {
                    if (
                        status ===
                        'CHANNEL_ERROR'
                    ) {
                        console.warn(
                            '[LIVE] Chat realtime channel error'
                        );
                    }

                    if (
                        status ===
                        'TIMED_OUT'
                    ) {
                        console.warn(
                            '[LIVE] Chat realtime channel timeout'
                        );
                    }
                });
        }

        window.monitorStream =
            monitorStream;

        window.loadLiveChat =
            loadLiveChat;

        window.sendLiveMsg =
            async function () {
                const sb = getSupabase();
                const streamId =
                    getStreamId();

                if (
                    !sb ||
                    !isValidUUID(streamId)
                ) {
                    return;
                }

                const input =
                    getElement(
                        'liveMsgIn'
                    );

                if (!input) {
                    return;
                }

                const value =
                    input.value.trim();

                if (!value) {
                    return;
                }

                if (value.length > 500) {
                    toast(
                        'စာလုံးရေ ၅၀၀ ထက် မကျော်ရပါ',
                        'warning'
                    );
                    return;
                }

                const {
                    data: {
                        user
                    }
                } =
                    await sb.auth.getUser();

                if (!user) {
                    toast(
                        'Login ဝင်ထားရန်လိုအပ်ပါသည်',
                        'warning'
                    );
                    return;
                }

                const userName =
                    safeText(
                        user.user_metadata
                            ?.full_name,
                        'User'
                    ).slice(
                        0,
                        100
                    );

                input.value = '';

                const {
                    error
                } = await sb
                    .from('live_chats')
                    .insert({
                        stream_id:
                            streamId,
                        user_id:
                            user.id,
                        user_name:
                            userName,
                        text:
                            value
                    });

                if (error) {
                    input.value =
                        value;

                    toast(
                        'Message ပို့၍မရပါ',
                        'error'
                    );

                    console.warn(
                        '[LIVE] send message failed:',
                        error.message
                    );
                }
            };

        window.exitLive =
            async function () {
                if (
                    !confirm(
                        'Live မှ ထွက်မည်လား?'
                    )
                ) {
                    return;
                }

                await cleanupLiveRealtime();

                window.location.href =
                    'user.html';
            };

        function startLivePageWhenReady() {
            const startLivePage = async () => {
                const streamId = getStreamId();

                if (!isValidUUID(streamId)) {
                    return;
                }

                if (liveInitialized) {
                    return;
                }

                liveInitialized = true;

                const results = await Promise.allSettled([
                    monitorStream(),
                    loadLiveChat()
                ]);

                results.forEach((result, index) => {
                    if (result.status === 'rejected') {
                        console.warn(
                            index === 0
                                ? '[LIVE] Stream initialization failed:'
                                : '[LIVE] Chat initialization failed:',
                            result.reason
                        );
                    }
                });
            };

            if (document.readyState === 'loading') {
                document.addEventListener(
                    'DOMContentLoaded',
                    () => {
                        void startLivePage();
                    },
                    { once: true }
                );
            } else {
                void startLivePage();
            }
        }
        startLivePageWhenReady();
        window.addEventListener(
            'pagehide',
            () => {
                cleanupLiveRealtime();
            }
        );
        console.log('✅ Live Module Initialized');
    }
    function initNotificationPage() {
        // --------------------------------------------------------
        // GLOBAL STATE
        // --------------------------------------------------------

        // --------------------------------------------------------
// GLOBAL STATE
// --------------------------------------------------------

let notificationRealtimeChannel = null;
let notificationRealtimeUserId = null;

// External cleanup တစ်ခုဖြစ်တိုင်း pending attempts အားလုံးကို invalidate လုပ်မည်။
let notificationRealtimeGeneration = 0;

// Subscription တစ်ခုချင်းစီအတွက် token သီးခြားထားမည်။
let notificationRealtimeStartToken = 0;

// Different-user subscription attempts run in sequence.
let notificationRealtimeStartQueue = Promise.resolve();

// Same-user concurrent calls share the same Promise.
const notificationRealtimeStartPromises = new Map();

let notiTabInitialized = false;
        
        function getNotiSupabase() {
            return getSupabase();
        }

        // ========================================================
        // GLOBAL REALTIME CLEANUP
        // ========================================================

        async function cleanupNotificationRealtime(
    internalCleanup = false
) {
    const sb = getNotiSupabase();

    // External cleanup invalidates pending subscription attempts.
    if (!internalCleanup) {
        notificationRealtimeGeneration++;
        notificationRealtimeStartToken++;
    }

    const oldChannel = notificationRealtimeChannel;

    // Clear shared state immediately.
    notificationRealtimeChannel = null;
    notificationRealtimeUserId = null;

    window.__emotionNotiRealtime = {
        userId: null,
        hasChannel: false
    };

    // Always wait for the previous cleanup, even when
    // oldChannel is already null.
    const previousCleanup =
        window.__emotionNotiCleanupPromise ||
        Promise.resolve();

    const cleanupTask = Promise.resolve(previousCleanup)
        .catch(() => {})
        .then(async () => {
            if (!oldChannel) {
                return;
            }

            if (!sb) {
                console.warn(
                    '[NOTI] Cannot remove old channel: Supabase unavailable.'
                );
                return;
            }

            try {
                await sb.removeChannel(oldChannel);
            } catch (error) {
                console.warn(
                    '[NOTI] Realtime cleanup failed:',
                    error
                );
            }
        });

    window.__emotionNotiCleanupPromise = cleanupTask;

    await cleanupTask;
}


        // Keep old public API name for compatibility.
        window.notiCleanupRealtime =
            cleanupNotificationRealtime;
        
        // ========================================================
        // HEADER BELL BINDING (NEW)
        //
        // The Notification tab is reached through the header
        // bell, not through the bottom nav.
        //
        //     #btnHeaderNoti
        //
        // spa.js only binds .bottom-nav .nav-item elements,
        // so it never touches the bell.
        //
        // This module therefore binds the bell directly and
        // switches to notiTab via window.showTab().
        //
        // The binding is idempotent: repeated calls are safe.
        // ========================================================

        function bindHeaderNotiButton() {
    const bell = document.getElementById('btnHeaderNoti');

    if (!bell) {
        console.warn(
            '[NOTI] #btnHeaderNoti not found.'
        );
        return;
    }

    if (bell.dataset.notiBound === 'true') {
        return;
    }

    bell.addEventListener('click', async event => {
        event.preventDefault();
        event.stopPropagation();

        let permissionPromise = Promise.resolve('unsupported');

        // Start the permission request immediately within the click gesture.
        if ('Notification' in window) {
            const permission = window.Notification.permission;

            console.log('[NOTI DEBUG]', {
                permission,
                secureContext: window.isSecureContext,
                userAgent: navigator.userAgent
            });

            if (permission === 'default') {
                try {
                    permissionPromise =
                        window.Notification.requestPermission();
                } catch (error) {
                    console.warn(
                        '[NOTI] Permission request failed:',
                        error
                    );

                    permissionPromise = Promise.resolve('default');
                }
            } else {
                permissionPromise = Promise.resolve(permission);
            }
        }

        // Open the in-app notification tab without waiting for Push.
        try {
            if (typeof window.showTab === 'function') {
                await window.showTab('notiTab');
            } else if (typeof window.initNotiTab === 'function') {
                await window.initNotiTab();
            } else {
                console.error(
                    '[NOTI] Cannot open tab: showTab/initNotiTab missing.'
                );
                return;
            }
        } catch (error) {
            console.error(
                '[NOTI] Cannot open notification tab:',
                error
            );
            return;
        }

        // Push registration is optional for viewing in-app notifications.
        try {
            const permission = await permissionPromise;

            if (
                permission === 'granted' &&
                typeof window.emotionAutoSubscribePush === 'function'
            ) {
                // Do not block tab navigation on Push registration.
                void window.emotionAutoSubscribePush();
            } else if (
                permission === 'denied'
            ) {
                console.info(
                    '[NOTI] Browser notification permission is denied.'
                );
            }
        } catch (error) {
            console.warn(
                '[NOTI] Push permission/subscription step failed:',
                error
            );
        }
    });

    bell.dataset.notiBound = 'true';

    console.log(
        '[NOTI] Header notification bell bound.'
    );
}

        
        
        // ========================================================
        // REMOVE PRODUCTION TEST NOTIFICATION UI
        //
        // The HTML Test Notification button is only meaningful in
        // local development. It must not be shown in production.
        //
        // This helper removes the button WITHOUT touching the
        // notification list, unread count, or bell badge.
        // ========================================================

        function removeProductionTestNotificationUI() {
            const testButton = document.getElementById(
                'btnTestNotification'
            );

            if (!testButton) {
                return;
            }

            const hostname = window.location.hostname.toLowerCase();

            const isLocalDevelopment =
                hostname === 'localhost' ||
                hostname === '127.0.0.1' ||
                hostname === '[::1]' ||
                hostname.endsWith('.localhost');

            // Keep the test button only on local development.
            if (!isLocalDevelopment) {
                testButton.remove();
            }
        }

        // Remove once on initialization.
        removeProductionTestNotificationUI();

        // ========================================================
        // NOTIFICATION ICON
        // ========================================================

        function getNotificationIcon(
            notification
        ) {
            const message =
                safeText(
                    notification?.message
                );

            if (
                message.includes('🖼️')
            ) {
                return '🖼️';
            }

            if (
                message.includes('❤️')
            ) {
                return '❤️';
            }

            if (
                message.includes('😆')
            ) {
                return '😆';
            }

            if (
                message.includes('🔁')
            ) {
                return '🔁';
            }

            if (
                message.includes('👤')
            ) {
                return '👤';
            }

            if (
                message.includes('💬')
            ) {
                return '💬';
            }

            return '🔔';
        }

        // ========================================================
        // NOTIFICATION TITLE
        // ========================================================

        function getNotificationTitle(
            notification
        ) {
            const message =
                safeText(
                    notification?.message
                );

            if (
                message.includes('🖼️')
            ) {
                return 'ပုံအသစ်ရရှိပါသည်';
            }

            if (
                message.includes('❤️') ||
                message.includes('😆')
            ) {
                return 'Reaction အသစ်ရရှိပါသည်';
            }

            if (
                message.includes('🔁')
            ) {
                return 'Share အသစ်ရရှိပါသည်';
            }

            if (
                message.includes('👤')
            ) {
                return 'Follower အသစ်ရရှိပါသည်';
            }

            if (
                message.includes('💬')
            ) {
                return 'Message အသစ်';
            }

            return 'အကြောင်းကြားစာအသစ်';
        }

        // ========================================================
        // BROWSER NOTIFICATION (SYSTEM NOTIFICATION)
        // --------------------------------------------------------
        // Shows a native browser notification when a new
        // notification arrives, even if the tab is in the
        // background.
        //
        // Requirements:
        //   - Notification.permission === 'granted'
        //   - Document is hidden OR notification requested
        //
        // Notes:
        //   - Browsers still show native notifications when
        //     the tab is in the background.
        //   - When the tab is fully closed, the realtime
        //     channel is gone, so the notification must be
        //     delivered server-side (Web Push) — out of scope.
        // ========================================================

        async function requestNotificationPermission() {
            if (!('Notification' in window)) {
                return 'unsupported';
            }

            if (Notification.permission === 'denied') {
                return 'denied';
            }

            let permission = Notification.permission;

            if (permission === 'default') {
                try {
                    permission = await Notification.requestPermission();
                } catch (error) {
                    console.warn(
                        '[EmotioN Push] Permission request failed:',
                        error
                    );

                    return 'default';
                }
            }

            if (
                permission === 'granted' &&
                typeof window.emotionAutoSubscribePush === 'function'
            ) {
                void window.emotionAutoSubscribePush();
            }

            return permission;
        }

        
async function showBrowserNotification(notification) {
    try {
        if (
            typeof Notification === 'undefined' ||
            Notification.permission !== 'granted'
        ) {
            return;
        }

        if (
            !notification ||
            typeof notification !== 'object' ||
            !isValidUUID(notification.id)
        ) {
            return;
        }

        const registered =
            await registerEmotionServiceWorker();

        if (!registered) {
            return;
        }

        // Wait for an active Service Worker.
        const registration =
            await navigator.serviceWorker.ready;

        if (
            !registration ||
            !registration.active ||
            typeof registration.showNotification !== 'function'
        ) {
            console.warn(
                '[NOTI] Active Service Worker unavailable.'
            );
            return;
        }

        const notificationId = String(notification.id);
        const title = getNotificationTitle(notification);
        const body = safeText(notification.message);

        const EMOTION_LOGO_URL =
            'https://i.ibb.co/hkJzg6r/Gallery-1791712750655.jpg';

        await registration.showNotification(title, {
            body,
            icon: EMOTION_LOGO_URL,
            badge: EMOTION_LOGO_URL,

            tag: `emotion-noti-${notificationId}`,
            renotify: false,

            requireInteraction: false,
            silent: false,

            data: {
                notificationId,
                userId: safeText(notification.user_id),
                createdAt: safeText(notification.created_at),
                url: '/user.html?tab=notiTab'
            }
        });

    } catch (error) {
        console.warn(
            '[NOTI] Service Worker notification failed:',
            error?.message || error
        );
    }
}

        
// ========================================================
        // TIME FORMAT
        // ========================================================

        function formatNotificationTime(
            timestamp
        ) {
            if (!timestamp) {
                return 'ခုနက';
            }

            const date =
                new Date(timestamp);

            if (
                Number.isNaN(
                    date.getTime()
                )
            ) {
                return 'ခုနက';
            }

            return (
                date.toLocaleTimeString(
                    [],
                    {
                        hour: '2-digit',
                        minute: '2-digit'
                    }
                ) +
                ' | ' +
                date.toLocaleDateString()
            );
        }

        // ========================================================
        // UNREAD COUNT
        // ========================================================

        function updateUnreadCount(
            notifications
        ) {
            const countEl =
                document.getElementById(
                    'unreadCount'
                );

            if (!countEl) {
                return;
            }

            const list =
                Array.isArray(
                    notifications
                )
                    ? notifications
                    : [];

            const unread =
                list.filter(
                    notification =>
                        notification &&
                        notification.is_read ===
                            false
                ).length;

            countEl.textContent =
                unread > 0
                    ? `${unread} စောင်မဖတ်ရသေး`
                    : 'အားလုံးဖတ်ပြီးပြီ';
        }

        function updateUnreadCountFromDOM() {
            const list =
                document.getElementById(
                    'notifList'
                );

            if (!list) {
                return;
            }

            const unread =
                list.querySelectorAll(
                    '.notif-item.unread'
                ).length;

            const countEl =
                document.getElementById(
                    'unreadCount'
                );

            if (!countEl) {
                return;
            }

            countEl.textContent =
                unread > 0
                    ? `${unread} စောင်မဖတ်ရသေး`
                    : 'အားလုံးဖတ်ပြီးပြီ';
        }

        // ========================================================
        // BELL BADGE (UNREAD INDICATOR)
        // --------------------------------------------------------
        // Reflects the unread count on the header bell (#btnHeaderNoti).
        //
        // We deliberately do NOT add a new DOM element. We only
        // append a small badge element inside the bell and update
        // its data.
        // ========================================================

        function updateBellBadge(
            unreadCount
        ) {
            const bell =
                document.getElementById(
                    'btnHeaderNoti'
                );

            if (!bell) {
                return;
            }

            const count =
                Number(unreadCount) || 0;

            let badge =
                bell.querySelector(
                    '.noti-bell-badge'
                );

            if (count <= 0) {
                if (badge) {
                    badge.remove();
                }
                return;
            }

            if (!badge) {
                badge =
                    document.createElement(
                        'span'
                    );

                badge.className =
                    'noti-bell-badge';

                badge.style.cssText =
                    'position:absolute;' +
                    'top:0;' +
                    'right:0;' +
                    'min-width:16px;' +
                    'height:16px;' +
                    'border-radius:8px;' +
                    'background:#e74c3c;' +
                    'color:#fff;' +
                    'font-size:10px;' +
                    'font-weight:bold;' +
                    'line-height:16px;' +
                    'text-align:center;' +
                    'padding:0 4px;' +
                    'box-sizing:border-box;' +
                    'pointer-events:none;';

                /*
                 * The bell itself must be a positioning
                 * context so the badge anchors correctly.
                 */
                if (
                    getComputedStyle(bell).position ===
                    'static'
                ) {
                    bell.style.position =
                        'relative';
                }

                bell.appendChild(badge);
            }

            badge.textContent =
                count > 99
                    ? '99+'
                    : String(count);
        }

        function updateBellBadgeFromDOM() {
            const list =
                document.getElementById(
                    'notifList'
                );

            if (!list) {
                return;
            }

            const unread =
                list.querySelectorAll(
                    '.notif-item.unread'
                ).length;

            updateBellBadge(unread);
        }

        // ========================================================
        // RENDER ONE NOTIFICATION
        // ========================================================

        function renderNotification(
            notification,
            prepend = true
        ) {
            const list =
                document.getElementById(
                    'notifList'
                );

            if (
                !list ||
                !notification
            ) {
                return;
            }

            const notificationId =
                safeText(
                    notification.id
                );

            if (!notificationId) {
                return;
            }

            let existing = null;

            try {
                existing =
                    list.querySelector(
                        `[data-notification-id="${CSS.escape(
                            notificationId
                        )}"]`
                    );
            } catch (_) {
                // Fallback for environments where
                // CSS.escape is unavailable.
                existing =
                    Array.from(
                        list.children
                    ).find(
                        child =>
                            child.dataset
                                ?.notificationId ===
                            notificationId
                    ) || null;
            }

            if (existing) {
                return;
            }

            const isUnread =
                notification.is_read ===
                false;

            const item =
                document.createElement(
                    'div'
                );

            item.className =
                `notif-item${
                    isUnread
                        ? ' unread'
                        : ''
                }`;

            item.dataset.notificationId =
                notificationId;

            // ----------------------------------------------------
            // ICON
            // ----------------------------------------------------

            const icon =
                document.createElement(
                    'div'
                );

            icon.className =
                'notif-icon';

            icon.textContent =
                getNotificationIcon(
                    notification
                );

            // ----------------------------------------------------
            // CONTENT
            // ----------------------------------------------------

            const content =
                document.createElement(
                    'div'
                );

            content.className =
                'notif-content';

            const title =
                document.createElement(
                    'div'
                );

            title.className =
                'notif-title';

            title.textContent =
                getNotificationTitle(
                    notification
                );

            const body =
                document.createElement(
                    'div'
                );

            body.className =
                'notif-body';

            body.textContent =
                safeText(
                    notification.message
                );

            const time =
                document.createElement(
                    'span'
                );

            time.className =
                'notif-time';

            time.textContent =
                formatNotificationTime(
                    notification.created_at
                );

            content.appendChild(
                title
            );

            content.appendChild(
                body
            );

            content.appendChild(
                time
            );

            item.appendChild(
                icon
            );

            item.appendChild(
                content
            );

            // ----------------------------------------------------
            // UNREAD DOT
            // ----------------------------------------------------

            if (isUnread) {
                const dot =
                    document.createElement(
                        'div'
                    );

                dot.className =
                    'unread-dot';

                item.appendChild(
                    dot
                );
            }

            // ----------------------------------------------------
            // CLICK
            // ----------------------------------------------------

            item.addEventListener(
                'click',
                () => {
                    handleNotificationClick(
                        notification,
                        item
                    );
                }
            );

            if (prepend) {
                list.prepend(item);
            } else {
                list.appendChild(item);
            }

            // ----------------------------------------------------
            // KEEP MAXIMUM 20 IN UI
            // ----------------------------------------------------

            while (
                list.children.length >
                20
            ) {
                list.removeChild(
                    list.lastElementChild
                );
            }

            // ----------------------------------------------------
            // BELL BADGE
            // ----------------------------------------------------

            updateBellBadgeFromDOM();
        }

        // ========================================================
        // FETCH NOTIFICATIONS
        // --------------------------------------------------------
        // We now request the structured routing fields as well:
        //   type, target_id, target_type, actor_user_id,
        //   target_comment_id, target_post_type
        //
        // Older records may still have NULL values, and the
        // router below falls back to the message-prefix
        // contract in that case.
        // ========================================================

        async function fetchNotifications(
            userId
        ) {
            const sb =
                getNotiSupabase();

            if (
                !sb ||
                !isValidUUID(userId)
            ) {
                return [];
            }

            const {
                data,
                error
            } = await sb
                .from('notifications')
                .select(
                    'id,user_id,message,is_read,created_at,type,target_id,target_type,actor_user_id,target_comment_id,target_post_type'
                )
                .eq(
                    'user_id',
                    userId
                )
                .order(
                    'created_at',
                    {
                        ascending:
                            false
                    }
                )
                .limit(20);

            if (error) {
                console.warn(
                    '[NOTI] Fetch failed:',
                    error.message
                );

                return [];
            }

            return Array.isArray(data)
                ? data
                : [];
        }

        // ========================================================
        // REFRESH NOTIFICATION LIST
        // ========================================================

        async function refreshNotificationList(userId) {
            const list = document.getElementById('notifList');

            if (!list || !isValidUUID(userId)) {
                return;
            }

            const requestToken =
                (window.__emotionNotiListRequestToken || 0) + 1;

            window.__emotionNotiListRequestToken = requestToken;

            try {
                const notifications =
                    await fetchNotifications(userId);

                // Ignore an older request.
                if (
                    requestToken !==
                    window.__emotionNotiListRequestToken
                ) {
                    return;
                }

                const sb = getNotiSupabase();

                if (!sb) {
                    return;
                }

                const {
                    data,
                    error
                } = await sb.auth.getUser();

                if (
                    error ||
                    !data?.user ||
                    data.user.id !== userId
                ) {
                    return;
                }

                // Check again after the asynchronous auth lookup.
                if (
                    requestToken !==
                    window.__emotionNotiListRequestToken
                ) {
                    return;
                }

                list.textContent = '';

                if (!notifications.length) {
                    const empty = document.createElement('div');

                    empty.className = 'empty-state';
                    empty.textContent =
                        '🔔 အကြောင်းကြားစာ မရှိသေးပါ';

                    list.appendChild(empty);

                    updateUnreadCount([]);
                    updateBellBadge(0);

                    return;
                }

                notifications.forEach(notification => {
                    renderNotification(notification, false);
                });

                updateUnreadCount(notifications);

                const unread = notifications.filter(
                    notification =>
                        notification &&
                        notification.is_read === false
                ).length;

                updateBellBadge(unread);

            } catch (error) {
                console.warn(
                    '[NOTI] Notification refresh failed:',
                    error
                );
            }
        }

        // ========================================================
        // MARK AS READ
        // ========================================================

        async function markNotificationAsRead(
            notification,
            item
        ) {
            const sb =
                getNotiSupabase();

            if (
                !sb ||
                !notification ||
                !notification.id
            ) {
                return;
            }

            if (
                notification.is_read
            ) {
                return;
            }

            notification.is_read =
                true;

            if (item) {
                item.classList.remove(
                    'unread'
                );

                const dot =
                    item.querySelector(
                        '.unread-dot'
                    );

                if (dot) {
                    dot.remove();
                }
            }

            updateUnreadCountFromDOM();
            updateBellBadgeFromDOM();

            const {
                error
            } = await sb
                .from('notifications')
                .update({
                    is_read: true
                })
                .eq(
                    'id',
                    notification.id
                )
                .eq(
                    'user_id',
                    notification.user_id
                );

            if (error) {
                console.warn(
                    '[NOTI] Mark read failed:',
                    error.message
                );

                notification.is_read =
                    false;

                if (item) {
                    item.classList.add(
                        'unread'
                    );

                    if (
                        !item.querySelector(
                            '.unread-dot'
                        )
                    ) {
                        const dot =
                            document.createElement(
                                'div'
                            );

                        dot.className =
                            'unread-dot';

                        item.appendChild(
                            dot
                        );
                    }
                }

                updateUnreadCountFromDOM();
                updateBellBadgeFromDOM();
            }
        }

        // ========================================================
        // NOTIFICATION CLICK — EXACT POST DEEP LINK
        // ========================================================

        async function handleNotificationClick(
            notification,
            item
        ) {
            if (!notification) return;

            // Prevent rapid double-clicks while routing.
            if (item?.dataset?.routing === 'true') {
                return;
            }

            if (item) {
                item.dataset.routing = 'true';
            }

            try {
                await markNotificationAsRead(
                    notification,
                    item
                );

                const type = safeText(
                    notification.type
                ).trim().toLowerCase();

                const targetType = safeText(
                    notification.target_type
                ).trim().toLowerCase();

                const targetId = safeText(
                    notification.target_id
                ).trim();

                const actorUserId = safeText(
                    notification.actor_user_id
                ).trim();

                const targetPostType = safeText(
                    notification.target_post_type
                ).trim().toLowerCase();

                const commentId = safeText(
                    notification.target_comment_id
                ).trim();

                const validPostTypes = [
                    'feed',
                    'profile',
                    'page'
                ];

                // ------------------------------------------------
                // POST: reaction / comment / reply / share
                // ------------------------------------------------

                if (
                    [
                        'reaction',
                        'comment',
                        'comment_reply',
                        'share'
                    ].includes(type) &&
                    isValidUUID(targetId)
                ) {
                    if (
                        typeof window.loadNotificationPost !==
                        'function'
                    ) {
                        toast(
                            'Post loader မရှိသေးပါ။ feed.js ကို စစ်ဆေးပါ',
                            'error'
                        );
                        return;
                    }

                    // Prefer the explicit post type saved in the
                    // notification. target_type="post" is legacy
                    // metadata and does not identify a post type.
                    let postType = validPostTypes.includes(
                        targetPostType
                    )
                        ? targetPostType
                        : (
                            validPostTypes.includes(targetType)
                                ? targetType
                                : null
                        );

                    // Show the feed container before loading the post.
                    if (
                        typeof window.showTab === 'function'
                    ) {
                        await window.showTab('feedTab');
                    }

                    // Fetch the exact post through the dedicated RPC.
                    // If the type is unknown, the loader must reject
                    // ambiguous results rather than guess.
                    const loaded =
                        await window.loadNotificationPost(
                            targetId,
                            postType
                        );

                    if (!loaded) {
                        toast(
                            'မူရင်း Post ကို ရှာမတွေ့ပါ၊ သို့မဟုတ် Post အမျိုးအစား မသေချာပါ',
                            'warning'
                        );
                        return;
                    }

                    // Resolve the actual rendered type. This is
                    // important for legacy notifications where the
                    // database row did not record target_post_type.
                    const cards = Array.from(
                        document.querySelectorAll(
                            '#newsFeed .post-card[data-post-id]'
                        )
                    ).filter(card =>
                        safeText(
                            card.dataset.postId
                        ).toLowerCase() ===
                        targetId.toLowerCase()
                    );

                    const matchingCards = postType
                        ? cards.filter(card =>
                            card.dataset.postType === postType
                        )
                        : cards;

                    if (matchingCards.length !== 1) {
                        toast(
                            'ဖွင့်ရမည့် Post ကို တိတိကျကျ မခွဲခြားနိုင်ပါ',
                            'warning'
                        );
                        return;
                    }

                    const actualPostType =
                        matchingCards[0].dataset.postType;

                    if (
                        !validPostTypes.includes(actualPostType)
                    ) {
                        toast(
                            'Post အမျိုးအစား မမှန်ကန်ပါ',
                            'warning'
                        );
                        return;
                    }

                    // Open the exact comment only after the post
                    // has been fetched and rendered.
                    if (
                        type === 'comment' ||
                        type === 'comment_reply'
                    ) {
                        if (!isValidUUID(commentId)) {
                            toast(
                                'ဒီ notification မှာ Comment ID မရှိပါ',
                                'warning'
                            );
                            return;
                        }

                        if (
                            typeof window.openCommentDeepLink !==
                            'function'
                        ) {
                            toast(
                                'Comment deep-link function မရှိပါ။ comment.js ကို စစ်ဆေးပါ',
                                'error'
                            );
                            return;
                        }

                        const commentOpened =
                            await window.openCommentDeepLink({
                                postId: targetId,
                                commentId: commentId,
                                postType: actualPostType
                            });

                        if (!commentOpened) {
                            toast(
                                'Post ကို ဖွင့်ပြီးပါပြီ၊ သို့သော် သက်ဆိုင်ရာ Comment ကို မဖွင့်နိုင်ပါ',
                                'warning'
                            );
                        }
                    }

                    return;
                }

                // ------------------------------------------------
                // SUPPORT MESSAGE -> EXACT SUPPORT THREAD
                // ------------------------------------------------
                if (
                    targetType === 'support_thread' &&
                    isValidUUID(targetId)
                ) {
                    const url = new URL(window.location.href);

                    // Remove other chat routes so they cannot override Support.
                    url.searchParams.delete('roomId');
                    url.searchParams.delete('privateConversationId');
                    url.searchParams.delete('privateUserId');
                    url.searchParams.delete('adminSupportInbox');

                    url.searchParams.set('supportThreadId', targetId);
                    url.searchParams.set('chat', '1');

                    window.history.pushState(
                        { supportThreadId: targetId },
                        '',
                        url.toString()
                    );

                    if (typeof window.showTab === 'function') {
                        await window.showTab('chatTab');
                    } else if (typeof window.initChatTab === 'function') {
                        await window.initChatTab();
                    }

                    return;
                }

                // ------------------------------------------------
                // PRIVATE MESSAGE
                // ------------------------------------------------

                if (
                    (
                        type === 'message' ||
                        targetType === 'conversation' ||
                        targetType === 'chat'
                    ) &&
                    isValidUUID(targetId)
                ) {
                    const url = new URL(
                        window.location.href
                    );

                    url.searchParams.set(
                        'privateConversationId',
                        targetId
                    );

                    url.searchParams.set('chat', '1');

                    if (isValidUUID(actorUserId)) {
                        url.searchParams.set(
                            'privateUserId',
                            actorUserId
                        );
                    } else {
                        url.searchParams.delete(
                            'privateUserId'
                        );
                    }

                    window.history.pushState(
                        {
                            privateConversationId: targetId,
                            privateUserId:
                                isValidUUID(actorUserId)
                                    ? actorUserId
                                    : null
                        },
                        '',
                        url.toString()
                    );

                    if (
                        typeof window.showTab === 'function'
                    ) {
                        await window.showTab('chatTab');
                    } else if (
                        typeof window.initChatTab === 'function'
                    ) {
                        await window.initChatTab();
                    }

                    return;
                }

                // ------------------------------------------------
                // FOLLOW → PROFILE
                // ------------------------------------------------

                if (
                    type === 'follow' &&
                    targetType === 'profile' &&
                    isValidUUID(targetId)
                ) {
                    window.location.href =
                        'user.html?id=' +
                        encodeURIComponent(targetId);

                    return;
                }

                // ------------------------------------------------
                // PAGE TARGET
                // ------------------------------------------------

                if (
                    targetType === 'page' &&
                    type !== 'share' &&
                    isValidUUID(targetId)
                ) {
                    if (
                        typeof window.showTab === 'function'
                    ) {
                        await window.showTab('pageTab');
                    }

                    if (
                        typeof window.selectPage === 'function'
                    ) {
                        await window.selectPage(targetId);
                    }

                    return;
                }

                // ------------------------------------------------
                // LEGACY NOTIFICATIONS
                // ------------------------------------------------

                const message = safeText(
                    notification.message
                );

                if (
                    message.startsWith('💬') ||
                    message.startsWith('🖼️')
                ) {
                    if (
                        typeof window.showTab === 'function'
                    ) {
                        await window.showTab('chatTab');
                    }

                    return;
                }

                if (
                    message.startsWith('❤️') ||
                    message.startsWith('😆') ||
                    message.startsWith('👍') ||
                    message.startsWith('😂')
                ) {
                    toast(
                        'ဒီ notification အဟောင်းမှာ Post ID မရှိလို့ မူရင်း Post ကို ဖွင့်မရပါ',
                        'warning'
                    );
                    return;
                }

                if (message.startsWith('🔁')) {
                    toast(
                        'ဒီ Share notification အဟောင်းမှာ မူရင်း Post ID မရှိပါ',
                        'warning'
                    );
                    return;
                }

                toast(
                    'ဒီ notification အတွက် သွားရမည့်နေရာကို မသတ်မှတ်နိုင်သေးပါ',
                    'info'
                );
            } catch (error) {
                console.error(
                    '[NOTI] Notification routing failed:',
                    error
                );

                toast(
                    'Notification ကို ဖွင့်ရာတွင် အမှားဖြစ်သွားပါသည်',
                    'error'
                );
            } finally {
                if (item) {
                    delete item.dataset.routing;
                }
            }
        }

        
        // ========================================================
        // GLOBAL NOTIFICATION REALTIME
        //
        // ONE CHANNEL PER AUTHENTICATED USER
        // ========================================================

        async function subscribeNotifications(userId) {
    const sb = getNotiSupabase();

    if (!sb || !isValidUUID(userId)) {
        return false;
    }

    if (
        notificationRealtimeChannel &&
        notificationRealtimeUserId === userId &&
        notificationRealtimeChannel.state === 'joined'
    ) {
        return true;
    }

    const requestGeneration =
        notificationRealtimeGeneration;

    // Reuse only a pending attempt from the current generation.
    const existingEntry =
        notificationRealtimeStartPromises.get(userId);

    if (
        existingEntry &&
        existingEntry.generation === requestGeneration
    ) {
        return existingEntry.promise;
    }

    const startTask = notificationRealtimeStartQueue
        .catch(() => false)
        .then(async () => {
            if (
                requestGeneration !==
                notificationRealtimeGeneration
            ) {
                return false;
            }

            if (
                notificationRealtimeChannel &&
                notificationRealtimeUserId === userId &&
                notificationRealtimeChannel.state === 'joined'
            ) {
                return true;
            }

            const myStartToken =
                ++notificationRealtimeStartToken;

            const myGeneration =
                requestGeneration;

            const isCurrentAttempt = () =>
                myGeneration === notificationRealtimeGeneration &&
                myStartToken === notificationRealtimeStartToken;

            let channel = null;
            let timeoutId = null;

            try {
                await cleanupNotificationRealtime(true);

                if (!isCurrentAttempt()) {
                    return false;
                }

                if (!navigator.onLine) {
                    return false;
                }

                const {
                    data: authData,
                    error: authError
                } = await sb.auth.getUser();

                if (
                    authError ||
                    !authData?.user ||
                    authData.user.id !== userId
                ) {
                    return false;
                }

                if (!isCurrentAttempt()) {
                    return false;
                }

                channel = sb
                    .channel(`notifications-${userId}`)
                    .on(
                        'postgres_changes',
                        {
                            event: 'INSERT',
                            schema: 'public',
                            table: 'notifications',
                            filter: `user_id=eq.${userId}`
                        },
                        payload => {
                            if (
                                !isCurrentAttempt() ||
                                notificationRealtimeChannel !== channel ||
                                notificationRealtimeUserId !== userId
                            ) {
                                return;
                            }

                            const notification = payload?.new;

                            if (
                                !notification ||
                                !isValidUUID(notification.id) ||
                                notification.user_id !== userId
                            ) {
                                return;
                            }

                            renderNotification(notification, true);
                            updateUnreadCountFromDOM();
                            updateBellBadgeFromDOM();

                            const message = safeText(
                                notification.message
                            );

                            if (message) {
                                toast(message, 'info');
                                void showBrowserNotification(notification);
                            }

                            console.log(
                                '[NOTI] New notification:',
                                notification.id
                            );
                        }
                    );

                notificationRealtimeChannel = channel;
                notificationRealtimeUserId = userId;

                window.__emotionNotiRealtime = {
                    userId,
                    hasChannel: false
                };

                const subscribed = await new Promise(resolve => {
                    let settled = false;

                    const finish = value => {
                        if (settled) return;

                        settled = true;

                        if (timeoutId !== null) {
                            clearTimeout(timeoutId);
                            timeoutId = null;
                        }

                        resolve(value);
                    };

                    timeoutId = setTimeout(() => {
                        console.warn(
                            '[NOTI] Realtime subscription timed out.'
                        );
                        finish(false);
                    }, 15000);

                    channel.subscribe(status => {
                        if (settled) return;

                        if (
                            !isCurrentAttempt() ||
                            notificationRealtimeChannel !== channel ||
                            notificationRealtimeUserId !== userId
                        ) {
                            finish(false);
                            return;
                        }

                        if (status === 'SUBSCRIBED') {
                            window.__emotionNotiRealtime = {
                                userId,
                                hasChannel: true
                            };

                            console.log(
                                '[NOTI] Global Realtime subscribed:',
                                userId
                            );

                            finish(true);
                            return;
                        }

                        if (
                            status === 'CHANNEL_ERROR' ||
                            status === 'TIMED_OUT' ||
                            status === 'CLOSED'
                        ) {
                            console.warn(
                                '[NOTI] Realtime channel status:',
                                status
                            );
                            finish(false);
                        }
                    });
                });

                if (
                    !subscribed ||
                    !isCurrentAttempt() ||
                    notificationRealtimeChannel !== channel
                ) {
                    if (
                        isCurrentAttempt() &&
                        notificationRealtimeChannel === channel
                    ) {
                        await cleanupNotificationRealtime(true);
                    }

                    return false;
                }

                return true;

            } catch (error) {
                console.warn(
                    '[NOTI] Realtime subscribe failed:',
                    error
                );

                if (
                    isCurrentAttempt() &&
                    channel &&
                    notificationRealtimeChannel === channel
                ) {
                    await cleanupNotificationRealtime(true);
                }

                return false;

            } finally {
                if (timeoutId !== null) {
                    clearTimeout(timeoutId);
                    timeoutId = null;
                }
            }
        });

    notificationRealtimeStartQueue =
        startTask.catch(() => false);

    // Store both generation and Promise.
    notificationRealtimeStartPromises.set(userId, {
        generation: requestGeneration,
        promise: startTask
    });

    try {
        return await startTask;
    } finally {
        const currentEntry =
            notificationRealtimeStartPromises.get(userId);

        // An older request must never delete a newer request's entry.
        if (
            currentEntry &&
            currentEntry.promise === startTask
        ) {
            notificationRealtimeStartPromises.delete(userId);
        }
    }
}

        
                        
        // ========================================================
        // INITIALIZE GLOBAL NOTIFICATION REALTIME
        // ========================================================

        async function initGlobalNotificationRealtime() {
            const sb = getNotiSupabase();

            if (!sb) {
                console.warn(
                    '[NOTI] Supabase client is unavailable.'
                );
                return false;
            }

            try {
                const {
                    data,
                    error
                } = await sb.auth.getUser();

                if (error) {
                    console.warn(
                        '[NOTI] Auth lookup failed:',
                        error.message
                    );

                    await cleanupNotificationRealtime();
                    return false;
                }

                const user = data?.user;

                if (!user || !isValidUUID(user.id)) {
                    await cleanupNotificationRealtime();
                    return false;
                }

                return await subscribeNotifications(user.id);

            } catch (error) {
                console.error(
                    '[NOTI] Global realtime initialization failed:',
                    error
                );

                return false;
            }
        }

        // ========================================================
        // INIT NOTIFICATION TAB
        //
        // UI initialization only.
        // Realtime subscription is GLOBAL and independent.
        // ========================================================

        window.initNotiTab = async function () {
            const sb = getNotiSupabase();

            if (!sb) {
                console.warn(
                    '[NOTI] Supabase client မရှိပါ'
                );
                return;
            }

            try {
                const {
                    data,
                    error
                } = await sb.auth.getUser();

                if (error) {
                    console.warn(
                        '[NOTI] Notification tab auth check failed:',
                        error.message
                    );
                    return;
                }

                const user = data?.user;

                if (!user || !isValidUUID(user.id)) {
                    await cleanupNotificationRealtime();

                    notiTabInitialized = false;

                    // Invalidate pending list requests.
                    window.__emotionNotiListRequestToken =
                        (window.__emotionNotiListRequestToken || 0) + 1;

                    const list =
                        document.getElementById('notifList');

                    if (list) {
                        list.textContent = '';

                        const empty =
                            document.createElement('div');

                        empty.className = 'empty-state';
                        empty.textContent =
                            'Login ဝင်ထားရန်လိုအပ်ပါသည်';

                        list.appendChild(empty);
                    }

                    updateUnreadCount([]);
                    updateBellBadge(0);

                    return;
                }

                await subscribeNotifications(user.id);

                // Verify that the user is still the same.
                const {
                    data: verifyData,
                    error: verifyError
                } = await sb.auth.getUser();

                if (
                    verifyError ||
                    !verifyData?.user ||
                    verifyData.user.id !== user.id
                ) {
                    return;
                }

                await refreshNotificationList(user.id);

                notiTabInitialized = true;

            } catch (error) {
                console.error(
                    '[NOTI] Notification tab initialization failed:',
                    error
                );
            }
        };

        // ========================================================
        // TEST NOTIFICATION (DEVELOPMENT ONLY)
        //
        // IMPORTANT:
        // The notifications table does not grant client INSERT
        // policy under RLS. In production this helper will fail
        // silently or show a permission error.
        //
        // It is therefore restricted to local development
        // hosts. On production the function is a no-op.
        //
        // Use the real app flow (react / comment / follow /
        // chat) to test notifications in production.
        // ========================================================

        window.testSelfNotification =
            async function () {
                const host =
                    window.location.hostname;

                const isDev =
                    host === 'localhost' ||
                    host === '127.0.0.1';

                if (!isDev) {
                    console.warn(
                        '[NOTI] testSelfNotification() is disabled in production.'
                    );
                    return;
                }

                const sb =
                    getNotiSupabase();

                if (!sb) {
                    return;
                }

                const {
                    data: {
                        user
                    }
                } =
                    await sb.auth.getUser();

                if (!user) {
                    toast(
                        'Login ဝင်ထားရန်လိုအပ်ပါသည်',
                        'warning'
                    );
                    return;
                }

                const {
                    data,
                    error
                } = await sb
                    .from('notifications')
                    .insert({
                        user_id:
                            user.id,
                        message:
                            '🔔 Test notification အောင်မြင်ပါသည်',
                        is_read:
                            false
                    })
                    .select(
                        'id,user_id,message,is_read,created_at'
                    )
                    .single();

                if (error) {
                    toast(
                        'Test notification မအောင်မြင်ပါ',
                        'error'
                    );

                    console.warn(
                        '[NOTI] Test failed:',
                        error.message
                    );

                    return;
                }

                console.log(
                    '[NOTI] Test success:',
                    data
                );

                toast(
                    '🔔 Test notification အောင်မြင်ပါသည်',
                    'success'
                );
            };

        // ========================================================
        // NETWORK RECOVERY & NOTIFICATION RESYNC (NEW)
        //
        // - Reconnect Realtime when internet returns.
        // - Refresh notification list after reconnect.
        // - Resync on returning to the foreground.
        // - Never insert notification rows from the client.
        // - Does not change Supabase RLS or table permissions.
        //
        // This block lives INSIDE initNotificationPage() so
        // it can call the canonical functions directly:
        //
        //   cleanupNotificationRealtime()
        //   subscribeNotifications()
        //   refreshNotificationList()
        //
        // It reads window.__emotionNotiRealtime for state.
        // ========================================================

        let recoveryInProgress = false;
        let lastRecoveryAt = 0;
        let visibilityRecoveryTimer = null;

        async function recoverNotifications(reason) {
            if (!navigator.onLine || recoveryInProgress) {
                return;
            }

            const now = Date.now();

            if (now - lastRecoveryAt < 1500) {
                return;
            }

            recoveryInProgress = true;
            lastRecoveryAt = now;

            try {
                const sb = getNotiSupabase();

                if (!sb) {
                    return;
                }

                const {
                    data,
                    error
                } = await sb.auth.getUser();

                if (error || !data?.user) {
                    await cleanupNotificationRealtime();
                    return;
                }

                const userId = data.user.id;

                if (!isValidUUID(userId)) {
                    await cleanupNotificationRealtime();
                    return;
                }

                console.info(
                    '[NOTI] Network recovery:',
                    reason,
                    userId
                );

                const currentChannel =
                    notificationRealtimeChannel;

                const currentUserId =
                    notificationRealtimeUserId;

                const channelIsHealthy =
                    !!currentChannel &&
                    currentUserId === userId &&
                    currentChannel.state === 'joined';

                if (channelIsHealthy) {
                    const list =
                        document.getElementById('notifList');

                    if (
                        list &&
                        window._currentTab === 'notiTab'
                    ) {
                        await refreshNotificationList(userId);
                    }

                    return;
                }

                await cleanupNotificationRealtime();

                if (!navigator.onLine) {
                    return;
                }

                // Recheck the authenticated user before reconnecting.
                const {
                    data: verifyData,
                    error: verifyError
                } = await sb.auth.getUser();

                if (
                    verifyError ||
                    !verifyData?.user ||
                    verifyData.user.id !== userId
                ) {
                    return;
                }

                await subscribeNotifications(userId);

                const list =
                    document.getElementById('notifList');

                if (
                    list &&
                    window._currentTab === 'notiTab'
                ) {
                    await refreshNotificationList(userId);
                }

            } catch (error) {
                console.error(
                    '[NOTI] Recovery failed:',
                    error
                );

            } finally {
                recoveryInProgress = false;
            }
        }

        // Bind once across re-initializations.
        if (!window.__emotionNotiNetworkHooksBound) {
            window.__emotionNotiNetworkHooksBound = true;

            window.addEventListener('online', () => {
                recoverNotifications('online');
            });

            window.addEventListener('offline', () => {
                console.warn('[NOTI] Internet disconnected; waiting for reconnection.');
            });

            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                    /*
                     * Debounce: only run recovery after the tab has been
                     * visible for 500ms. This filters out rapid tab
                     * switches and prevents the channel-close race.
                     */
                    if (visibilityRecoveryTimer) {
                        clearTimeout(visibilityRecoveryTimer);
                    }

                    visibilityRecoveryTimer = setTimeout(() => {
                        recoverNotifications('app-visible');
                    }, 500);
                } else {
                    /*
                     * Clear any pending recovery when the tab becomes
                     * hidden. This prevents a stale timer from firing
                     * while the page is in the background.
                     */
                    if (visibilityRecoveryTimer) {
                        clearTimeout(visibilityRecoveryTimer);
                        visibilityRecoveryTimer = null;
                    }
                }
            });

            // Initial network state is handled by the normal auth/init flow.
        }

        // ========================================================
        // AUTH LIFECYCLE
        // ========================================================

        window.addEventListener(
            'app:auth-changed',
            event => {
                const authEvent =
                    event?.detail?.event;

                // ------------------------------------------------
                // SIGNED OUT
                // ------------------------------------------------

                if (
                    authEvent ===
                    'SIGNED_OUT'
                ) {
                    cleanupNotificationRealtime();

                    notiTabInitialized =
                        false;

                    // ------------------------------------------------
                    // Clear the bell badge on sign-out.
                    // ------------------------------------------------
                    updateBellBadge(0);

                    return;
                }

                // ------------------------------------------------
                // SIGNED IN
                // USER UPDATED
                // ------------------------------------------------

                if (
                    authEvent ===
                        'SIGNED_IN' ||
                    authEvent ===
                        'USER_UPDATED' ||
                    authEvent ===
                        'INITIAL_SESSION'
                ) {
                    // Start global realtime after the central auth engine
                    // has validated the current device.
                    initGlobalNotificationRealtime();

                    // Auto-subscribe only after central auth validation.
                    if (
                        typeof window.emotionAutoSubscribePush ===
                        'function'
                    ) {
                        void window.emotionAutoSubscribePush();
                    }

                    if (
                        window._currentTab ===
                        'notiTab'
                    ) {
                        window.initNotiTab();
                    }
                }
            }
        );

        // ========================================================
        // INITIAL GLOBAL AUTH CHECK
        //
        // Handles both cases:
        // 1. noti.js loads before DOMContentLoaded.
        // 2. noti.js loads after DOMContentLoaded.
        //
        // Always wait for the central auth engine when available.
        // ========================================================

        let initialNotificationAuthCheckStarted = false;

        async function runInitialNotificationAuthCheck() {
            if (initialNotificationAuthCheckStarted) {
                return;
            }

            initialNotificationAuthCheckStarted = true;

            try {
                // Wait until the central auth engine has completed
                // session restoration and active-device validation.
                const authReady = window.authReadyPromise;

                if (
                    authReady &&
                    typeof authReady.then === 'function'
                ) {
                    await authReady;
                }

                // Do not continue if the page has no Supabase client.
                if (!getNotiSupabase()) {
                    console.warn(
                        '[NOTI] Initial auth check skipped: Supabase unavailable.'
                    );
                    return;
                }

                await initGlobalNotificationRealtime();

            } catch (error) {
                console.warn(
                    '[NOTI] Initial auth wait failed:',
                    error
                );

                // Allow a later explicit retry if initialization failed.
                initialNotificationAuthCheckStarted = false;
            }
        }

        // Run at the correct document lifecycle stage.
        if (document.readyState === 'loading') {
            document.addEventListener(
                'DOMContentLoaded',
                () => {
                    void runInitialNotificationAuthCheck();
                },
                { once: true }
            );
        } else {
            void runInitialNotificationAuthCheck();
        }
// Bind the header notification bell once.
        bindHeaderNotiButton();
        console.log(
            '✅ Notification Module Initialized'
        );
    }

    // ============================================================
    // INITIALIZE BOTH MODULES
    // ============================================================

    initLivePage();
    initNotificationPage();

})();

/* =========================================================
   EmotioN Web Push — Client Subscription
   Additive patch: preserves existing notification handlers

   NOTE:
   The two older Web Push blocks (installEmotionWebPush and
   the standalone duplicate) were removed because they
   defined enablePushNotifications twice, overwrote
   window.emotionEnablePushNotifications, and duplicated the
   /api/push/public-key and push_subscriptions logic.

   This single canonical implementation remains.
   ========================================================= */
(function installEmotionWebPush() {
    'use strict';

    if (window.__emotionWebPushInstalled) return;
    window.__emotionWebPushInstalled = true;

    const PUSH_DEFAULT_URL = "/user.html?tab=notiTab";

    function urlBase64ToUint8Array(base64String) {
        const padding = '='.repeat((4 - base64String.length % 4) % 4);
        const base64 = (base64String + padding)
            .replace(/-/g, '+')
            .replace(/_/g, '/');

        const raw = atob(base64);
        const output = new Uint8Array(raw.length);

        for (let i = 0; i < raw.length; i++) {
            output[i] = raw.charCodeAt(i);
        }

        return output;
    }

    function pushStatus(message) {
        const element = document.getElementById(
            "emotionPushStatus"
        );

        if (element) {
            element.textContent = message;
        }
    }

    async function enablePushNotifications() {
    if (
        !('serviceWorker' in navigator) ||
        !('PushManager' in window)
    ) {
        throw new Error(
            'Web Push is not supported by this browser.'
        );
    }

    if (
        !('Notification' in window) ||
        Notification.permission !== 'granted'
    ) {
        throw new Error(
            'Notification permission has not been granted.'
        );
    }

    const sb = window.supabaseClient;

    if (!sb || !sb.auth) {
        throw new Error(
            'Supabase client is not ready.'
        );
    }

    // Verify user, session and active device together.
    async function getVerifiedPushContext(expectedUserId, expectedDeviceId) {
        const {
            data: authData,
            error: authError
        } = await sb.auth.getUser();

        if (authError) {
            throw authError;
        }

        const {
            data: sessionData,
            error: sessionError
        } = await sb.auth.getSession();

        if (sessionError) {
            throw sessionError;
        }

        const currentUser = authData?.user;
        const session = sessionData?.session;

        if (
            !currentUser ||
            !session?.access_token ||
            !session.user ||
            session.user.id !== currentUser.id
        ) {
            throw new Error(
                'Authentication session is unavailable.'
            );
        }

        if (
            expectedUserId &&
            currentUser.id !== expectedUserId
        ) {
            throw new Error('AUTH_CONTEXT_CHANGED');
        }

        if (typeof window.getDeviceId !== 'function') {
            throw new Error(
                'Device ID helper is unavailable.'
            );
        }

        const currentDeviceId = window.getDeviceId();

        if (
            typeof currentDeviceId !== 'string' ||
            !/^dev_[A-Za-z0-9-]{8,100}$/.test(currentDeviceId)
        ) {
            throw new Error('Invalid device ID.');
        }

        if (
            expectedDeviceId &&
            currentDeviceId !== expectedDeviceId
        ) {
            throw new Error('AUTH_CONTEXT_CHANGED');
        }

        const {
            data: isActive,
            error: deviceError
        } = await sb.rpc('is_current_device_active', {
            p_device_id: currentDeviceId
        });

        if (deviceError || isActive !== true) {
            throw new Error('DEVICE_NOT_ACTIVE');
        }

        return {
            userId: currentUser.id,
            deviceId: currentDeviceId,
            accessToken: session.access_token
        };
    }

    // Capture and verify the initial account/device.
    const initialContext =
        await getVerifiedPushContext(null, null);

    const userId = initialContext.userId;
    const deviceId = initialContext.deviceId;

    // Keep one stable credential per device.
    const credentialStorageKey =
        'emotion_device_credential_v1_' + deviceId;

    let deviceCredential =
        localStorage.getItem(credentialStorageKey);

    if (
        !deviceCredential ||
        !/^[A-Za-z0-9_-]{43}$/.test(deviceCredential)
    ) {
        const randomBytes = new Uint8Array(32);

        window.crypto.getRandomValues(randomBytes);

        let binary = '';

        for (const byte of randomBytes) {
            binary += String.fromCharCode(byte);
        }

        deviceCredential = btoa(binary)
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/g, '');

        localStorage.setItem(
            credentialStorageKey,
            deviceCredential
        );
    }

    // Register or retry the EmotioN Service Worker.
    if (
        typeof window.emotionRegisterServiceWorker !== 'function'
    ) {
        throw new Error(
            'Service Worker registration helper is unavailable.'
        );
    }

    const registered =
        await window.emotionRegisterServiceWorker();

    if (!registered) {
        throw new Error(
            'Service Worker registration failed. Please retry.'
        );
    }

    // Wait for the active registration with a timeout.
    // Always clear the timer, including when ready succeeds.
    let timeoutId = null;
    let registration;

    try {
        registration = await Promise.race([
            navigator.serviceWorker.ready,
            new Promise((_, reject) => {
                timeoutId = setTimeout(() => {
                    reject(
                        new Error(
                            'Service Worker activation timed out.'
                        )
                    );
                }, 15000);
            })
        ]);
    } finally {
        if (timeoutId !== null) {
            clearTimeout(timeoutId);
            timeoutId = null;
        }
    }

    if (
        !registration ||
        !registration.pushManager ||
        !registration.active
    ) {
        throw new Error(
            'Active Service Worker or PushManager is unavailable.'
        );
    }

    // Verify the account/device again before creating a subscription.
    await getVerifiedPushContext(userId, deviceId);

    // Get the public VAPID key.
    const keyResponse = await fetch(
        '/api/push/public-key',
        {
            method: 'GET',
            cache: 'no-store',
            credentials: 'same-origin'
        }
    );

    if (!keyResponse.ok) {
        throw new Error(
            'Could not load VAPID public key (' +
            keyResponse.status + ').'
        );
    }

    const keyData = await keyResponse.json();

    if (!keyData.success || !keyData.publicKey) {
        throw new Error(
            'VAPID public key is missing.'
        );
    }

    let subscription =
        await registration.pushManager.getSubscription();

    if (!subscription) {
        subscription =
            await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey:
                    urlBase64ToUint8Array(keyData.publicKey)
            });
    }

    const subscriptionJSON = subscription.toJSON();

    if (
        !subscriptionJSON.endpoint ||
        !subscriptionJSON.keys ||
        !subscriptionJSON.keys.p256dh ||
        !subscriptionJSON.keys.auth
    ) {
        throw new Error(
            'Push subscription data is incomplete.'
        );
    }

    // Final verification immediately before server registration.
    // Use the latest valid access token for the same account/device.
    const finalContext =
        await getVerifiedPushContext(userId, deviceId);

    const registerResponse = await fetch(
        '/api/push/register',
        {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${finalContext.accessToken}`
            },
            body: JSON.stringify({
                device_id: finalContext.deviceId,
                device_credential: deviceCredential,
                subscription: {
                    endpoint: subscriptionJSON.endpoint,
                    keys: {
                        p256dh: subscriptionJSON.keys.p256dh,
                        auth: subscriptionJSON.keys.auth
                    }
                }
            })
        }
    );

    let registerData;

    try {
        registerData = await registerResponse.json();
    } catch {
        throw new Error(
            'Invalid push registration response.'
        );
    }

    if (!registerResponse.ok || !registerData.success) {
        throw new Error(
            registerData?.error ||
            'Push registration failed (' +
            registerResponse.status + ').'
        );
    }

    console.info(
        '[EmotioN Push] Device-bound subscription registered.'
    );

    return true;
}

 
    // ----------------------------------------------------------
    // Send a test notification to this account's devices
    // ----------------------------------------------------------

    async function sendPushTestNotification() {
        const sb = window.supabaseClient;

        if (!sb || !sb.auth) {
            throw new Error("Supabase client is not ready.");
        }

        const {
            data: { session },
            error
        } = await sb.auth.getSession();

        if (error || !session?.access_token) {
            throw new Error("Please sign in again.");
        }

        const response = await fetch("/api/push/send", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${session.access_token}`
            },
            body: JSON.stringify({
                title: "EmotioN Test",
                body: "Web Push notification စမ်းသပ်ခြင်း။",
                url: PUSH_DEFAULT_URL
            })
        });

        let result;

        try {
            result = await response.json();
        } catch {
            throw new Error(
                "The Push API returned an invalid response."
            );
        }

        if (!response.ok || result.success !== true) {
            throw new Error(
                result.error || "Push test failed."
            );
        }

        pushStatus(
            `Push test: delivered ${result.delivered}, ` +
            `removed ${result.removed}, failed ${result.failed}.`
        );

        return result;
    }

    // Expose callable functions for the notification UI.
    window.emotionEnablePushNotifications =
        enablePushNotifications;

    window.emotionSendPushTest =
        sendPushTestNotification;

    // ============================================================
    // EmotioN AUTO PUSH SUBSCRIPTION
    // Automatically subscribe when permission is already granted.
    // ============================================================

    const emotionAutoPushPromises = new Map();

    let emotionAutoPushQueue = Promise.resolve();

    async function emotionAutoSubscribePush() {
        if (
            typeof Notification === 'undefined' ||
            Notification.permission !== 'granted'
        ) {
            return false;
        }

        try {
            const supabase = window.supabaseClient;

            if (
                !supabase ||
                !supabase.auth ||
                typeof supabase.auth.getUser !== 'function' ||
                typeof window.getDeviceId !== 'function'
            ) {
                return false;
            }

            const {
                data,
                error
            } = await supabase.auth.getUser();

            if (error || !data?.user?.id) {
                return false;
            }

            const userId = data.user.id;
            const deviceId = window.getDeviceId();

            if (
                typeof deviceId !== 'string' ||
                !/^dev_[A-Za-z0-9-]{8,100}$/.test(deviceId)
            ) {
                return false;
            }

            if (
                typeof window.emotionEnablePushNotifications !==
                'function'
            ) {
                return false;
            }

            // Deduplicate by the exact account/device pair.
            const contextKey = `${userId}:${deviceId}`;

            const existingPromise =
                emotionAutoPushPromises.get(contextKey);

            if (existingPromise) {
                return await existingPromise;
            }

            const task = emotionAutoPushQueue
                .catch(() => undefined)
                .then(async () => {
                    try {
                        // Recheck identity after waiting in the queue.
                        const {
                            data: latestData,
                            error: latestError
                        } = await supabase.auth.getUser();

                        if (
                            latestError ||
                            latestData?.user?.id !== userId
                        ) {
                            return false;
                        }

                        const latestDeviceId =
                            window.getDeviceId();

                        if (latestDeviceId !== deviceId) {
                            return false;
                        }

                        // The canonical function performs its own
                        // session and active-device verification.
                        return await window
                            .emotionEnablePushNotifications();

                    } catch (error) {
                        console.warn(
                            '[EmotioN Push] Auto-subscribe failed:',
                            error
                        );

                        return false;
                    }
                });

            // Keep the queue usable even if an operation rejects.
            emotionAutoPushQueue = task.then(
                () => undefined,
                () => undefined
            );

            emotionAutoPushPromises.set(
                contextKey,
                task
            );

            try {
                return await task;
            } finally {
                // An older request must not delete a newer entry.
                if (
                    emotionAutoPushPromises.get(contextKey) === task
                ) {
                    emotionAutoPushPromises.delete(contextKey);
                }
            }

        } catch (error) {
            console.warn(
                '[EmotioN Push] Auto-subscribe context failed:',
                error
            );

            return false;
        }
    }

    window.emotionAutoSubscribePush =
        emotionAutoSubscribePush;

    // ============================================================
    // AUTO SUBSCRIBE AFTER LOGIN / SESSION RESTORE
    // ============================================================

    function installEmotionPushAutoSubscription() {
        if (window.__emotionPushAutoInstalled) {
            return;
        }

        window.__emotionPushAutoInstalled = true;

        // Retry only when the network reconnects.
        // emotionAutoSubscribePush() independently verifies
        // that the current device is active.
        window.addEventListener('online', () => {
            void emotionAutoSubscribePush();
        });

        // Handle an existing session after the page loads.
        // Wait for the central auth initialization first.
        const start = async () => {
            try {
                if (
                    window.authReadyPromise &&
                    typeof window.authReadyPromise.then === 'function'
                ) {
                    await window.authReadyPromise;
                }

                void emotionAutoSubscribePush();

            } catch (error) {
                console.warn(
                    '[EmotioN Push] Initial auth wait failed:',
                    error
                );
            }
        };

        if (document.readyState === 'loading') {
            document.addEventListener(
                'DOMContentLoaded',
                start,
                { once: true }
            );
        } else {
            void start();
        }
    }

    installEmotionPushAutoSubscription();
})();
