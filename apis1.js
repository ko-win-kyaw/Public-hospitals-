// ============================================================
// EmotioN — Bunny Video Cleanup Endpoint
// Called by Supabase pg_net event dispatch
// Queue: post_media_cleanup_queue
// ============================================================

const BATCH_SIZE = 10;

function json(data, status = 200) {
return new Response(JSON.stringify(data), {
status,
headers: {
"Content-Type": "application/json",
"Cache-Control": "no-store"
}
});
}

export async function onRequestPost({ request, env }) {
try {
const secret = env.BUNNY_MEDIA_CLEANUP_SECRET;

if (!secret || !env.SUPABASE_URL ||  
        !env.SUPABASE_SERVICE_ROLE_KEY) {  
        return json({  
            success: false,  
            error: "Required environment configuration is missing"  
        }, 500);  
    }  

    const supplied =  
        request.headers.get("X-Bunny-Media-Cleanup-Secret");  

    if (!supplied || supplied !== secret) {  
        return json({  
            success: false,  
            error: "Unauthorized"  
        }, 401);  
    }  

    const base = env.SUPABASE_URL.replace(/\/+$/, "");  

    const response = await fetch(  
        `${base}/rest/v1/rpc/process_post_media_cleanup`,  
        {  
            method: "POST",  
            headers: {  
                "apikey": env.SUPABASE_SERVICE_ROLE_KEY,  
                "Authorization":  
                    `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,  
                "Content-Type": "application/json"  
            },  
            body: JSON.stringify({  
                p_limit: BATCH_SIZE  
            })  
        }  
    );  

    const responseText = await response.text();  

    if (!response.ok) {  
        console.error(  
            "[BUNNY CLEANUP] RPC failed:",  
            response.status,  
            responseText.slice(0, 1000)  
        );  

        return json({  
            success: false,  
            error: "Bunny cleanup RPC failed",  
            status: response.status  
        }, 502);  
    }  

    let processed = responseText;  

    try {  
        processed = JSON.parse(responseText);  
    } catch {  
        // Keep the original response if it is not JSON.  
    }  

    return json({  
        success: true,  
        worker: "emotion-bunny-media-cleanup",  
        processed  
    });  

} catch (error) {  
    console.error(  
        "[BUNNY CLEANUP]",  
        error?.message || error  
    );  

    return json({  
        success: false,  
        error: "Bunny cleanup request failed"  
    }, 500);  
}

}

const allowedOrigins = new Set([
"https://emotion-app-bkh.pages.dev",
"https://winkyaw.com",
"https://www.winkyaw.com"
]);

function getCorsHeaders(request) {
const origin = request.headers.get("Origin") || "";

const headers = {  
    "Access-Control-Allow-Methods": "POST, OPTIONS",  
    "Access-Control-Allow-Headers": "Content-Type",  
    "Content-Type": "application/json; charset=utf-8",  
    "Cache-Control": "no-store, no-cache, must-revalidate",  
    "Pragma": "no-cache",  
    "X-Content-Type-Options": "nosniff",  
    "Vary": "Origin"  
};  

if (allowedOrigins.has(origin)) {  
    headers["Access-Control-Allow-Origin"] = origin;  
}  

return headers;

}

function respond(request, status, body) {
return new Response(JSON.stringify(body), {
status,
headers: getCorsHeaders(request)
});
}

export async function onRequestOptions({ request }) {
return new Response(null, {
status: 204,
headers: getCorsHeaders(request)
});
}

export async function onRequestPost({ request, env }) {
const genericSuccess = () =>
respond(request, 200, {
success: true,
message:
"If the account can be verified, the request will be reviewed."
});

try {  
    if (  
        !env.SUPABASE_URL ||  
        !env.SUPABASE_SERVICE_ROLE_KEY  
    ) {  
        console.error(  
            "[PASSWORD HELP] Missing server configuration."  
        );  

        return respond(request, 500, {  
            success: false,  
            message: "Could not process the help request."  
        });  
    }  

    const contentType =  
        request.headers.get("content-type") || "";  

    if (  
        !contentType.toLowerCase().includes("application/json")  
    ) {  
        return respond(request, 415, {  
            success: false,  
            message: "JSON request required."  
        });  
    }  

    const contentLength = Number(  
        request.headers.get("content-length") || "0"  
    );  

    if (  
        Number.isFinite(contentLength) &&  
        contentLength > 2048  
    ) {  
        return respond(request, 413, {  
            success: false,  
            message: "Request is too large."  
        });  
    }  

    const rawBody = await request.text();  

    if (rawBody.length > 2048) {  
        return respond(request, 413, {  
            success: false,  
            message: "Request is too large."  
        });  
    }  

    let body;  

    try {  
        body = JSON.parse(rawBody);  
    } catch {  
        return respond(request, 400, {  
            success: false,  
            message: "Invalid request."  
        });  
    }  

    const loginEmail = String(  
        body?.login_email || ""  
    ).trim().toLowerCase();  

    const displayName = String(  
        body?.display_name || ""  
    ).trim();  

    if (  
        loginEmail.length > 254 ||  
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginEmail)  
    ) {  
        return respond(request, 400, {  
            success: false,  
            message: "Invalid email format."  
        });  
    }  

    if (  
        !displayName ||  
        displayName.length > 100  
    ) {  
        return respond(request, 400, {  
            success: false,  
            message: "Please enter a valid display name."  
        });  
    }  

    const baseUrl = env.SUPABASE_URL.replace(/\/+$/, "");  
    const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;  

    const rpcResponse = await fetch(  
        `${baseUrl}/rest/v1/rpc/create_password_help_request_v2`,  
        {  
            method: "POST",  
            headers: {  
                "apikey": serviceKey,  
                "Authorization": `Bearer ${serviceKey}`,  
                "Content-Type": "application/json",  
                "Cache-Control": "no-store"  
            },  
            body: JSON.stringify({  
                p_login_email: loginEmail,  
                p_display_name: displayName  
            }),  
            signal: AbortSignal.timeout(10000)  
        }  
    );  

    if (!rpcResponse.ok) {  
        console.error(  
            "[PASSWORD HELP] RPC failed:",  
            rpcResponse.status  
        );  

        return respond(request, 500, {  
            success: false,  
            message: "Could not process the help request."  
        });  
    }  

    const result = await rpcResponse.json();  

    if (result?.success !== true) {  
        console.error(  
            "[PASSWORD HELP] RPC returned an unexpected result."  
        );  

        return respond(request, 500, {  
            success: false,  
            message: "Could not process the help request."  
        });  
    }  

    // Never disclose whether the email belongs to an account.  
    return genericSuccess();  

} catch (error) {  
    console.error(  
        "[PASSWORD HELP] Server error:",  
        error?.name || "UnknownError"  
    );  

    return respond(request, 500, {  
        success: false,  
        message: "Could not process the help request."  
    });  
}

}

const ALLOWED_ORIGINS = new Set([
"https://emotion-app-bkh.pages.dev",
"https://winkyaw.com",
"https://www.winkyaw.com"
]);

const corsHeaders = (request) => {
const origin = request.headers.get("Origin") || "";

const headers = {  
    "Content-Type": "application/json; charset=utf-8",  
    "Cache-Control": "no-store",  
    "X-Content-Type-Options": "nosniff",  
    "Vary": "Origin",  
    "Access-Control-Allow-Methods": "POST, OPTIONS",  
    "Access-Control-Allow-Headers": "Content-Type"  
};  

if (ALLOWED_ORIGINS.has(origin)) {  
    headers["Access-Control-Allow-Origin"] = origin;  
}  

return headers;

};

const jsonResponse = (request, status, body) =>
new Response(JSON.stringify(body), {
status,
headers: corsHeaders(request)
});

const sha256Hex = async (value) => {
const data = new TextEncoder().encode(value);
const digest = await crypto.subtle.digest("SHA-256", data);

return Array.from(new Uint8Array(digest))  
    .map((byte) => byte.toString(16).padStart(2, "0"))  
    .join("");

};

const randomHex = (byteLength = 32) => {
const bytes = crypto.getRandomValues(
new Uint8Array(byteLength)
);

return Array.from(bytes)  
    .map((byte) => byte.toString(16).padStart(2, "0"))  
    .join("");

};

const normalizeEmail = (value) =>
String(value ?? "").trim().toLowerCase();

const validEmail = (value) =>
/^[^\s@]+@[^\s@]+.[^\s@]+$/.test(value);

const validUuid = (value) =>
/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
String(value ?? "")
);

const readJson = async (request) => {
const contentType =
request.headers.get("Content-Type") || "";

if (!contentType.toLowerCase().includes("application/json")) {  
    return {  
        ok: false,  
        status: 415  
    };  
}  

const text = await request.text();  

if (  
    !text ||  
    new TextEncoder().encode(text).byteLength > 2048  
) {  
    return {  
        ok: false,  
        status: 400  
    };  
}  

try {  
    const data = JSON.parse(text);  

    if (  
        !data ||  
        typeof data !== "object" ||  
        Array.isArray(data)  
    ) {  
        return {  
            ok: false,  
            status: 400  
        };  
    }  

    return {  
        ok: true,  
        data  
    };  
} catch {  
    return {  
        ok: false,  
        status: 400  
    };  
}

};

const genericFailure = () => ({
success: false,
message: "Unable to verify the request. Please contact Admin."
});

const adminReview = (
message,
passwordChanged = null
) => ({
success: false,
requires_admin_review: true,
password_changed: passwordChanged,
finalized: false,
message
});

const callSupabaseRpc = async (
env,
functionName,
params
) => {
const baseUrl = env.SUPABASE_URL.replace(//+$/, "");

const url =  
    `${baseUrl}/rest/v1/rpc/${functionName}`;  

const response = await fetch(url, {  
    method: "POST",  
    headers: {  
        "Content-Type": "application/json",  
        "apikey": env.SUPABASE_SERVICE_ROLE_KEY,  
        "Authorization":  
            `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`  
    },  
    body: JSON.stringify(params)  
});  

const text = await response.text();  

let data = null;  

try {  
    data = text ? JSON.parse(text) : null;  
} catch {  
    data = text;  
}  

return {  
    ok: response.ok,  
    status: response.status,  
    data  
};

};

const rpcReturnedTrue = (result) =>
result?.ok === true &&
result.data === true;

const rpcReturnedFalse = (result) =>
result?.ok === true &&
result.data === false;

const getAuthUser = async (env, userId) => {
const baseUrl = env.SUPABASE_URL.replace(//+$/, "");

return fetch(  
    `${baseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`,  
    {  
        method: "GET",  
        headers: {  
            "apikey": env.SUPABASE_SERVICE_ROLE_KEY,  
            "Authorization":  
                `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`  
        }  
    }  
);

};

const updateAuthPassword = async (
env,
userId,
newPassword
) => {
const baseUrl = env.SUPABASE_URL.replace(//+$/, "");

return fetch(  
    `${baseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`,  
    {  
        method: "PUT",  
        headers: {  
            "Content-Type": "application/json",  
            "apikey": env.SUPABASE_SERVICE_ROLE_KEY,  
            "Authorization":  
                `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`  
        },  
        body: JSON.stringify({  
            password: newPassword  
        })  
    }  
);

};

// Only these responses are treated as definite Auth rejection.
// Network errors, timeout, 429 and 5xx remain ambiguous.
const isDefinitiveAuthRejection = (status) =>
[400, 401, 403, 404, 422].includes(status);

const abortClaim = async (
env,
requestId,
claimToken
) => {
try {
return await callSupabaseRpc(
env,
"abort_password_help_update",
{
p_request_id: requestId,
p_claim_token: claimToken
}
);
} catch {
return null;
}
};

export async function onRequestOptions({ request }) {
return new Response(null, {
status: 204,
headers: corsHeaders(request)
});
}

export async function onRequestPost({ request, env }) {
if (
!env.SUPABASE_URL ||
!env.SUPABASE_SERVICE_ROLE_KEY
) {
return jsonResponse(
request,
500,
genericFailure()
);
}

// Reject browser origins outside the configured allowlist.  
const origin = request.headers.get("Origin");  

if (origin && !ALLOWED_ORIGINS.has(origin)) {  
    return jsonResponse(request, 403, {  
        success: false,  
        message: "Request origin is not allowed."  
    });  
}  

const parsed = await readJson(request);  

if (!parsed.ok) {  
    return jsonResponse(request, parsed.status, {  
        success: false,  
        message: "Invalid request."  
    });  
}  

const body = parsed.data;  

// Accept both names for backward compatibility.  
const email = normalizeEmail(  
    body.login_email ?? body.email  
);  

const recoveryCode = String(  
    body.recovery_code ?? ""  
);  

const newPassword = String(  
    body.new_password ?? ""  
);  

if (  
    !validEmail(email) ||  
    email.length > 254 ||  
    !/^[\x21-\x7E]{8,64}$/.test(recoveryCode) ||  
    newPassword.length < 6 ||  
    newPassword.length > 128 ||  
    newPassword.trim().length === 0  
) {  
    return jsonResponse(request, 400, {  
        success: false,  
        message: "Please check the entered information."  
    });  
}  

// Hash the Recovery Code before sending it to SQL.  
const codeHash = await sha256Hex(recoveryCode);  

const claimToken = randomHex(32);  

// STEP 1: Claim the approved Recovery Code request.  
let claimResult;  

try {  
    claimResult = await callSupabaseRpc(  
        env,  
        "claim_password_help_request",  
        {  
            p_email: email,  
            p_code_hash: codeHash,  
            p_claim_token: claimToken  
        }  
    );  
} catch {  
    return jsonResponse(  
        request,  
        503,  
        genericFailure()  
    );  
}  

if (!claimResult.ok) {  
    return jsonResponse(  
        request,  
        503,  
        genericFailure()  
    );  
}  

const claim = claimResult.data;  

if (  
    !claim ||  
    claim.success !== true ||  
    !validUuid(claim.request_id) ||  
    !validUuid(claim.user_id) ||  
    normalizeEmail(claim.login_email) !== email  
) {  
    return jsonResponse(request, 400, {  
        success: false,  
        message: "Recovery Code is invalid, expired, or unavailable."  
    });  
}  

const requestId = claim.request_id;  
const userId = claim.user_id;  

// STEP 2: Verify the claimed account through Auth Admin.  
let authUserResponse;  

try {  
    authUserResponse = await getAuthUser(  
        env,  
        userId  
    );  
} catch {  
    return jsonResponse(  
        request,  
        503,  
        adminReview(  
            "We could not verify the account safely. Please contact Admin.",  
            false  
        )  
    );  
}  

if (!authUserResponse.ok) {  
    return jsonResponse(  
        request,  
        503,  
        adminReview(  
            "We could not verify the account safely. Please contact Admin.",  
            false  
        )  
    );  
}  

let authUserResult;  

try {  
    authUserResult = await authUserResponse.json();  
} catch {  
    return jsonResponse(  
        request,  
        503,  
        adminReview(  
            "We could not verify the account safely. Please contact Admin.",  
            false  
        )  
    );  
}  

const authUser =  
    authUserResult?.user ?? authUserResult;  

if (  
    String(authUser?.id ?? "").toLowerCase() !==  
        userId.toLowerCase() ||  
    normalizeEmail(authUser?.email) !== email  
) {  
    return jsonResponse(  
        request,  
        400,  
        genericFailure()  
    );  
}  

// STEP 3: Start the password update.  
// SQL enforces the 3-minute deadline.  
let startResult;  

try {  
    startResult = await callSupabaseRpc(  
        env,  
        "start_password_help_update",  
        {  
            p_request_id: requestId,  
            p_claim_token: claimToken  
        }  
    );  
} catch {  
    // The SQL operation may have succeeded even if its response was lost.  
    // Do not proceed to Auth and do not tell the user to retry.  
    return jsonResponse(  
        request,  
        503,  
        adminReview(  
            "The reset start result could not be verified. Please contact Admin before trying again.",  
            false  
        )  
    );  
}  

if (rpcReturnedFalse(startResult)) {  
    return jsonResponse(request, 400, {  
        success: false,  
        message: "The Recovery Code session has expired or is no longer valid. Please contact Admin."  
    });  
}  

if (!rpcReturnedTrue(startResult)) {  
    // An HTTP error or unexpected RPC response is not the same as  
    // a confirmed SQL false result.  
    return jsonResponse(  
        request,  
        503,  
        adminReview(  
            "The reset start result could not be verified. Please contact Admin before trying again.",  
            false  
        )  
    );  
}  

// STEP 4: Update the password in Supabase Auth.  
let passwordResponse;  

try {  
    passwordResponse = await updateAuthPassword(  
        env,  
        userId,  
        newPassword  
    );  
} catch {  
    // Auth may have received and processed the request.  
    // Never abort when the result is ambiguous.  
    return jsonResponse(  
        request,  
        503,  
        adminReview(  
            "The password update result is uncertain. Do not retry. Please contact Admin for verification.",  
            null  
        )  
    );  
}  

if (!passwordResponse.ok) {  
    if (  
        isDefinitiveAuthRejection(  
            passwordResponse.status  
        )  
    ) {  
        // Auth definitely rejected the password update.  
        // Release the SQL claim only if Abort succeeds.  
        const abortResult = await abortClaim(  
            env,  
            requestId,  
            claimToken  
        );  

        if (!rpcReturnedTrue(abortResult)) {  
            return jsonResponse(  
                request,  
                503,  
                adminReview(  
                    "The password was not changed by Auth, but the reset claim could not be safely released. Please contact Admin.",  
                    false  
                )  
            );  
        }  

        return jsonResponse(request, 400, {  
            success: false,  
            message: "The password was not accepted. Please check it and contact Admin if the problem continues."  
        });  
    }  

    // 408, 429, 5xx and unexpected statuses are ambiguous.  
    // Do not abort the claim.  
    return jsonResponse(  
        request,  
        503,  
        adminReview(  
            "The password update result is uncertain. Do not retry. Please contact Admin for verification.",  
            null  
        )  
    );  
}  

// Auth returned success.  
// From this point onward, NEVER abort the claim.  

// STEP 5: Confirm that the Auth password update succeeded.  
let confirmResult;  

try {  
    confirmResult = await callSupabaseRpc(  
        env,  
        "confirm_password_help_update",  
        {  
            p_request_id: requestId,  
            p_claim_token: claimToken  
        }  
    );  
} catch {  
    return jsonResponse(  
        request,  
        200,  
        adminReview(  
            "Your password may already have changed, but final confirmation is pending. Do not retry. Please contact Admin.",  
            true  
        )  
    );  
}  

if (!rpcReturnedTrue(confirmResult)) {  
    return jsonResponse(  
        request,  
        200,  
        adminReview(  
            "Your password has changed, but final confirmation needs Admin review. Do not retry.",  
            true  
        )  
    );  
}  

// STEP 6: Finalize the password help request.  
let finishResult;  

try {  
    finishResult = await callSupabaseRpc(  
        env,  
        "finish_password_help_request",  
        {  
            p_request_id: requestId,  
            p_claim_token: claimToken  
        }  
    );  
} catch {  
    return jsonResponse(  
        request,  
        200,  
        adminReview(  
            "Your password has changed, but the request could not be finalized. Do not retry. Please contact Admin.",  
            true  
        )  
    );  
}  

if (!rpcReturnedTrue(finishResult)) {  
    return jsonResponse(  
        request,  
        200,  
        adminReview(  
            "Your password has changed, but the request could not be finalized. Do not retry. Please contact Admin.",  
            true  
        )  
    );  
}  

// STEP 7: Everything completed successfully.  
return jsonResponse(request, 200, {  
    success: true,  
    password_changed: true,  
    finalized: true,  
    requires_admin_review: false,  
    message: "Your password has been updated successfully. You can now log in with your new password."  
});

}

// ============================================================
// EmotioN BATCH WEB PUSH WORKER
// functions/api/push/batch.js
//
// Active-device-only
// Claim-token protected
// Bounded concurrency
// Per-item retry with database backoff
// Maximum 100 queue items per invocation
// ============================================================

import {
sendPushNotification
} from '@mmmike/web-push/send';

// ------------------------------------------------------------
// CONFIGURATION
// ------------------------------------------------------------

const MAX_BATCH_SIZE = 100;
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
env.SUPABASE_URL.replace(//+$/, '');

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
    // 4. CLAIM QUEUE (MAXIMUM 100 ITEMS)  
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
Authorization: Bearer ${env.SUPABASE_SERVICE_ROLE_KEY},
...extra
};
}

function restUrl(env, table, params = {}) {
const url = new URL(
${env.SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/${table}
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
device_id: eq.${deviceId},
user_id: eq.${userId},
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
user_id: eq.${userId},
device_id: eq.${deviceId},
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
'chat_first_message',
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
env.SUPABASE_URL.replace(//+$/, '');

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
    type: 'in.(reaction,comment,comment_reply,chat_first_message)',  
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

    case 'chat_first_message':  
        title = 'EmotioN — New Chat Message';  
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

// --------------------------------------------------------  
// FIRST PRIVATE CHAT MESSAGE  
// --------------------------------------------------------  

if (notification.type === 'chat_first_message') {  
    if (  
        notification.target_type !== 'conversation' ||  
        !UUID_PATTERN.test(postId)  
    ) {  
        return null;  
    }  

    const params = new URLSearchParams();  

    params.set('privateConversationId', postId);  

    url = '/user.html?' + params.toString();  

    return {  
        title,  
        body,  
        url  
    };  
}  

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
// REAL-TIME PUSH DEDUPLICATION
// ------------------------------------------------------------

function isValidNotificationId(value) {
return /^[1-9]\d{0,18}$/.test(
String(value ?? '')
);
}

async function claimRealtimeDelivery(notificationId, env) {
if (!isValidNotificationId(notificationId)) {
throw new Error('Invalid real-time notification ID');
}

const supabaseUrl = env.SUPABASE_URL.replace(/\/+$/, '');  
const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;  

const response = await fetch(  
    `${supabaseUrl}/rest/v1/rpc/claim_push_realtime_delivery`,  
    {  
        method: 'POST',  
        headers: {  
            apikey: serviceKey,  
            Authorization: `Bearer ${serviceKey}`,  
            'Content-Type': 'application/json'  
        },  
        body: JSON.stringify({  
            p_notification_id: String(notificationId),  
            p_lease_seconds: 120  
        })  
    }  
);  

if (!response.ok) {  
    throw new Error('Could not claim real-time push delivery');  
}  

const rows = await response.json();  

if (!Array.isArray(rows) || rows.length !== 1) {  
    throw new Error('Invalid real-time claim response');  
}  

const result = rows[0];  

return {  
    claimed: result.claimed === true,  
    claimToken: result.claim_token || null,  
    status: result.status || null,  
    attempts: Number(result.attempts || 0)  
};

}

async function finishRealtimeDelivery(
notificationId,
claimToken,
outcome,
errorMessage,
env
) {
if (
!isValidNotificationId(notificationId) ||
!UUID_PATTERN.test(String(claimToken || ''))
) {
throw new Error('Invalid real-time delivery claim');
}

const supabaseUrl = env.SUPABASE_URL.replace(/\/+$/, '');  
const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;  

const response = await fetch(  
    `${supabaseUrl}/rest/v1/rpc/finish_push_realtime_delivery`,  
    {  
        method: 'POST',  
        headers: {  
            apikey: serviceKey,  
            Authorization: `Bearer ${serviceKey}`,  
            'Content-Type': 'application/json'  
        },  
        body: JSON.stringify({  
            p_notification_id: String(notificationId),  
            p_claim_token: claimToken,  
            p_outcome: outcome,  
            p_error: errorMessage  
                ? String(errorMessage).slice(0, 1000)  
                : null  
        })  
    }  
);  

if (!response.ok) {  
    throw new Error('Could not finish real-time push delivery');  
}  

const result = await response.json();  

if (result !== true) {  
    throw new Error('Real-time delivery claim was not finalized');  
}  

return true;

}

// ------------------------------------------------------------
// SEND PUSH
// ------------------------------------------------------------

export async function onRequestPost({ request, env }) {
let realtimeDelivery = null;
let realtimeNotificationId = null;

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

        // ------------------------------------------------  
        // CLAIM REAL-TIME WEBHOOK DELIVERY  
        // ------------------------------------------------  

        if (!isValidNotificationId(notification.id)) {  
            return jsonResponse({  
                success: false,  
                error: 'Invalid notification ID'  
            }, 400);  
        }  

        realtimeNotificationId = String(notification.id);  

        realtimeDelivery = await claimRealtimeDelivery(  
            notification.id,  
            env  
        );  

        if (!realtimeDelivery.claimed) {  
            return jsonResponse({  
                success: true,  
                delivered: 0,  
                skipped: true,  
                reason: 'Already claimed or previously delivered',  
                status: realtimeDelivery.status  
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
            if (realtimeDelivery?.claimed) {  
                await finishRealtimeDelivery(  
                    notification.id,  
                    realtimeDelivery.claimToken,  
                    'skipped',  
                    'Unsupported notification type',  
                    env  
                );  
                realtimeDelivery = null;  
            }  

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
        if (realtimeDelivery?.claimed) {  
            await finishRealtimeDelivery(  
                notification.id,  
                realtimeDelivery.claimToken,  
                'skipped',  
                'No valid active-device push subscriptions',  
                env  
            );  
            realtimeDelivery = null;  
        }  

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

    // ----------------------------------------------------  
    // FINISH REAL-TIME DELIVERY CLAIM  
    // ----------------------------------------------------  

    if (realtimeDelivery?.claimed) {  
        let outcome = 'skipped';  
        let errorMessage = null;  

        if (delivered > 0) {  
            // At least one push service accepted the push.  
            // Do not retry all subscriptions and duplicate  
            // the subscriptions that already succeeded.  
            outcome = 'sent';  

            if (failed > 0) {  
                errorMessage =  
                    `${failed} subscription delivery attempt(s) failed`;  
            }  

        } else if (failed > 0) {  
            outcome = 'retry';  
            errorMessage =  
                'All push delivery attempts failed';  
        }  

        await finishRealtimeDelivery(  
            notification.id,  
            realtimeDelivery.claimToken,  
            outcome,  
            errorMessage,  
            env  
        );  

        realtimeDelivery = null;  
    }  

    return jsonResponse({  
        success: failed === 0,  
        delivered,  
        expired,  
        failed,  
        total: subscriptions.length  
    });  

} catch (error) {  
    // Release the claim for retry if an unexpected  
    // error happened after a successful claim.  

    if (realtimeDelivery?.claimed) {  
        try {  
            await finishRealtimeDelivery(  
                realtimeNotificationId,  
                realtimeDelivery.claimToken,  
                'retry',  
                error?.message || 'Unexpected push sender error',  
                env  
            );  

            realtimeDelivery = null;  

        } catch (finishError) {  
            console.error(  
                'Could not release real-time push claim:',  
                finishError?.message || 'Unknown error'  
            );  
        }  
    }  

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
