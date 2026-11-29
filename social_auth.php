<?php
declare(strict_types=1);

require_once __DIR__ . '/social_auth_bootstrap.php';

function wp_social_auth_status_response(): void {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

    $providers = [];
    foreach (wp_social_auth_provider_labels() as $provider => $label) {
        $providers[$provider] = [
            'label' => $label,
            'enabled' => wp_social_auth_provider_enabled((string)$provider),
        ];
    }

    echo json_encode([
        'ok' => true,
        'providers' => $providers,
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

function wp_social_auth_safe_next(string $next): string {
    $next = trim($next);
    if ($next === '') {
        return '/songs';
    }
    if (!preg_match('~^/[a-zA-Z0-9_./?&=%#\\-]*$~', $next)) {
        return '/songs';
    }
    return $next;
}

function wp_social_auth_safe_target(string $authTarget): string {
    return strtolower(trim($authTarget)) === 'admin' ? 'admin' : 'user';
}

function wp_social_auth_encode_state(array $data): string {
    $json = json_encode($data, JSON_UNESCAPED_SLASHES);
    $b64 = rtrim(strtr(base64_encode($json), '+/', '-_'), '=');
    $secret = defined('WP_AUTH_SECRET_KEY') ? WP_AUTH_SECRET_KEY : 'worship_social_auth_secret_2026';
    $sig = hash_hmac('sha256', $b64, $secret);
    return $b64 . '.' . $sig;
}

function wp_social_auth_decode_state(string $state): ?array {
    $parts = explode('.', $state, 2);
    if (count($parts) !== 2) return null;
    [$b64, $sig] = $parts;
    $secret = defined('WP_AUTH_SECRET_KEY') ? WP_AUTH_SECRET_KEY : 'worship_social_auth_secret_2026';
    $expectedSig = hash_hmac('sha256', $b64, $secret);
    if (!hash_equals($expectedSig, $sig)) return null;
    $json = base64_decode(strtr($b64, '-_', '+/'));
    $data = json_decode((string)$json, true);
    return is_array($data) ? $data : null;
}

function wp_social_auth_redirect_native_deep_link(string $pathWithQuery): void {
    if ($pathWithQuery === '' || $pathWithQuery[0] !== '/') {
        $pathWithQuery = '/' . ltrim($pathWithQuery, '/');
    }
    $deepLink = 'worship://open' . $pathWithQuery;
    $androidIntent = 'intent://open' . $pathWithQuery . '#Intent;scheme=worship;package=am.pmstudio.worship;end';
    $safeHref = htmlspecialchars($deepLink, ENT_QUOTES, 'UTF-8');
    $safeJs = json_encode($deepLink, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    $safeIntentJs = json_encode($androidIntent, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    echo '<!doctype html><html lang="hy"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        . '<title>Worship Platform</title>'
        . '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#05050A;color:#fff;font-family:-apple-system,BlinkMacSystemFont,Inter,sans-serif;text-align:center;padding:24px;}'
        . '.card{max-width:340px;width:100%;background:rgba(24,26,40,.94);border:1px solid rgba(255,255,255,.14);border-radius:24px;padding:28px 22px;box-shadow:0 12px 40px rgba(0,0,0,.6);}'
        . 'a.btn{display:inline-flex;align-items:center;justify-content:center;width:100%;min-height:46px;margin-top:16px;border-radius:999px;background:linear-gradient(135deg,#3a2dff,#00d4ff);color:#fff;font-weight:700;text-decoration:none;font-size:15px;}</style>'
        . '</head><body><div class="card"><h2 style="margin:0 0 8px;font-size:1.15rem;">Մուտքը հաստատվեց</h2>'
        . '<p style="margin:0;color:rgba(226,232,240,.78);font-size:.9rem;">Վերադառնում ենք Worship Platform հավելված…</p>'
        . '<a class="btn" href="' . $safeHref . '">Բացել հավելվածը</a></div>'
        . '<script>'
        . 'const deepLink = ' . $safeJs . ';'
        . 'const intentLink = ' . $safeIntentJs . ';'
        . 'const isAndroid = /android/i.test(navigator.userAgent);'
        . 'if (isAndroid) {'
        . '  try { window.location.replace(intentLink); } catch(_) { window.location.href = deepLink; }'
        . '  setTimeout(() => { window.location.href = deepLink; }, 400);'
        . '} else {'
        . '  try { window.location.replace(deepLink); } catch(_) { window.location.href = deepLink; }'
        . '}'
        . '</script></body></html>';
    exit;
}

function wp_social_auth_redirect_to_auth(string $mode, string $next, string $source, string $message = '', string $authTarget = 'user') {
    $authTarget = wp_social_auth_safe_target($authTarget);
    $target = $authTarget === 'admin'
        ? '/admin_login.php'
        : ($mode === 'register' ? '/register' : '/login');
    $query = ['next' => wp_social_auth_safe_next($next)];
    if ($source !== '' && $authTarget !== 'admin') {
        $query['source'] = $source;
    }
    if ($message !== '') {
        $query['social_error'] = $message;
    }

    $fullTarget = $target . '?' . http_build_query($query);
    if ($source === 'native' && $authTarget !== 'admin') {
        wp_social_auth_redirect_native_deep_link($fullTarget);
    }

    header('Location: ' . $fullTarget);
    exit;
}

function wp_social_auth_append_query(string $url, array $params): string {
    $separator = strpos($url, '?') === false ? '?' : '&';
    return $url . $separator . http_build_query($params);
}

function wp_social_auth_redirect_after_login(string $target): void {
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    header('Location: ' . $target, true, 303);
    exit;
}

function wp_social_auth_create_claim(PDO $pdo, int $userId, string $source): string {
    if ($userId <= 0) {
        return '';
    }

    try {
        $token = bin2hex(random_bytes(32));
        $insert = $pdo->prepare("
            INSERT INTO user_sessions
            (user_id, session_key, selector, remembered, device_name, last_used_at, expires_at, created_at)
            VALUES (?, 'social_login_claim', ?, 0, ?, NOW(), DATE_ADD(NOW(), INTERVAL 5 MINUTE), NOW())
        ");
        $insert->execute([$userId, $token, $source !== '' ? $source : 'pwa']);
        return $token;
    } catch (Throwable $e) {
        error_log(sprintf(
            '[social_auth] claim_create_failed user_id=%d exception=%s message=%s',
            $userId,
            get_class($e),
            mb_substr($e->getMessage(), 0, 240)
        ));
        return '';
    }
}

function wp_social_auth_google_exchange_message(array $tokenResponse, array $tokenJson, string $redirectUri): string {
    $status = (int)($tokenResponse['status'] ?? 0);
    $curlError = trim((string)($tokenResponse['error'] ?? ''));
    $googleError = trim((string)($tokenJson['error'] ?? ''));
    $description = trim((string)($tokenJson['error_description'] ?? ''));

    error_log(sprintf(
        '[social_auth] google_token_exchange_failed status=%d curl_error=%s google_error=%s description=%s redirect_uri=%s host=%s',
        $status,
        $curlError !== '' ? $curlError : '-',
        $googleError !== '' ? $googleError : '-',
        $description !== '' ? mb_substr($description, 0, 240) : '-',
        $redirectUri,
        (string)($_SERVER['HTTP_HOST'] ?? '')
    ));

    if ($curlError !== '' || $status === 0) {
        return 'Google-ի հետ կապ հաստատել չհաջողվեց։ Խնդրում ենք կրկին փորձել։';
    }

    if (in_array($googleError, ['invalid_client', 'unauthorized_client'], true)) {
        return 'Google Client ID կամ Client Secret-ը սխալ է։ Խնդրում ենք ստուգել կարգավորումները ադմինում։';
    }

    if ($googleError === 'redirect_uri_mismatch' || stripos($description, 'redirect_uri') !== false) {
        return 'Google Redirect URI-ն չի համընկնում։ Ադմինում և Google Console-ում պետք է նույն հասցեն լինի։';
    }

    if ($googleError === 'invalid_grant') {
        return 'Google հաստատման կոդը չընդունվեց։ Ստուգեք Redirect URI-ն և նորից փորձեք մուտք գործել։';
    }

    return 'Google մուտքի փոխանակումը չստացվեց։ Խնդրում ենք կրկին փորձել։';
}

function wp_social_auth_pending(): array {
    $pending = $_SESSION['social_auth_pending'] ?? [];
    return is_array($pending) ? $pending : [];
}

function wp_social_auth_set_pending(array $data): void {
    $_SESSION['social_auth_pending'] = $data;
}

function wp_social_auth_clear_pending(): void {
    unset($_SESSION['social_auth_pending']);
}

function wp_social_auth_complete_admin_login(PDO $pdo, array $pending, array $user): void {
    require_once __DIR__ . '/admin_access.php';

    $config = wp_version_load();
    $authorized = wp_admin_is_authorized($user, $config);

    if (!$authorized && wp_admin_can_bootstrap($user, $config)) {
        if (wp_admin_bootstrap_access($user)) {
            $config = wp_version_load();
            $authorized = wp_admin_is_authorized($user, $config);
        }
    }

    if (!$authorized) {
        wp_social_auth_clear_pending();
        wp_social_auth_redirect_to_auth(
            'login',
            (string)($pending['next'] ?? '/songs.php'),
            (string)($pending['source'] ?? ''),
            'Այս Google օգտահաշիվը admin բաժնի մուտքի իրավունք չունի։',
            'admin'
        );
    }

    wp_social_auth_issue_session($pdo, $user, (string)($pending['source'] ?? ''), !empty($pending['remember']));
    wp_admin_sign_user_in($user, false);
    wp_social_auth_clear_pending();
    header('Location: ' . wp_social_auth_safe_next((string)($pending['next'] ?? '/songs.php')));
    exit;
}

function wp_social_auth_handle_google_start(array $pending) {
    $config = wp_social_auth_provider_config('google');
    if (!wp_social_auth_provider_enabled('google')) {
        wp_social_auth_redirect_to_auth((string)$pending['mode'], (string)$pending['next'], (string)$pending['source'], 'Google մուտքը դեռ միացված չէ։', (string)($pending['auth_target'] ?? 'user'));
    }

    $query = [
        'client_id' => (string)$config['client_id'],
        'redirect_uri' => wp_social_auth_redirect_uri('google', $config),
        'response_type' => 'code',
        'scope' => 'openid email profile',
        'state' => (string)$pending['state'],
        'nonce' => (string)$pending['nonce'],
        'prompt' => 'select_account',
    ];

    header('Location: https://accounts.google.com/o/oauth2/v2/auth?' . http_build_query($query));
    exit;
}

function wp_social_auth_handle_google_callback(PDO $pdo, array $pending) {
    $config = wp_social_auth_provider_config('google');
    $authTarget = wp_social_auth_safe_target((string)($pending['auth_target'] ?? 'user'));
    $code = trim((string)($_GET['code'] ?? ''));
    if ($code === '') {
        wp_social_auth_redirect_to_auth((string)$pending['mode'], (string)$pending['next'], (string)$pending['source'], 'Google մուտքը չհաստատվեց։', $authTarget);
    }

    $redirectUri = wp_social_auth_redirect_uri('google', $config);
    $tokenResponse = wp_social_auth_http_post_form('https://oauth2.googleapis.com/token', [
        'code' => $code,
        'client_id' => (string)$config['client_id'],
        'client_secret' => (string)$config['client_secret'],
        'redirect_uri' => $redirectUri,
        'grant_type' => 'authorization_code',
    ]);

    $tokenJson = json_decode((string)$tokenResponse['body'], true);
    $tokenJson = is_array($tokenJson) ? $tokenJson : [];
    $accessToken = trim((string)($tokenJson['access_token'] ?? ''));
    $idToken = trim((string)($tokenJson['id_token'] ?? ''));

    if ($accessToken === '' && $idToken === '') {
        wp_social_auth_redirect_to_auth((string)$pending['mode'], (string)$pending['next'], (string)$pending['source'], wp_social_auth_google_exchange_message($tokenResponse, $tokenJson, $redirectUri), $authTarget);
    }

    $userinfo = [];
    if ($accessToken !== '') {
        $userinfoResponse = wp_social_auth_http_get_json('https://openidconnect.googleapis.com/v1/userinfo', [
            'Authorization: Bearer ' . $accessToken,
            'Accept: application/json',
        ]);
        $userinfo = $userinfoResponse['json'] ?? [];
    }

    $idPayload = $idToken !== '' ? wp_social_auth_decode_jwt_payload($idToken) : [];
    $issuer = strtolower(trim((string)($idPayload['iss'] ?? '')));
    $audience = trim((string)($idPayload['aud'] ?? ''));
    $nonce = trim((string)($idPayload['nonce'] ?? ''));
    if ($issuer !== '' && !in_array($issuer, ['accounts.google.com', 'https://accounts.google.com'], true)) {
        wp_social_auth_redirect_to_auth((string)$pending['mode'], (string)$pending['next'], (string)$pending['source'], 'Google մուտքի պատասխանը անվավեր է։', $authTarget);
    }
    if ($audience !== '' && $audience !== (string)$config['client_id']) {
        wp_social_auth_redirect_to_auth((string)$pending['mode'], (string)$pending['next'], (string)$pending['source'], 'Google մուտքի պատասխանը անվավեր է։', $authTarget);
    }
    if ($nonce !== '' && !empty($pending['nonce']) && !hash_equals((string)$pending['nonce'], $nonce)) {
        wp_social_auth_redirect_to_auth((string)$pending['mode'], (string)$pending['next'], (string)$pending['source'], 'Google մուտքի պատասխանը անվավեր է։', $authTarget);
    }

    $profile = [
        'subject' => trim((string)($userinfo['sub'] ?? $idPayload['sub'] ?? '')),
        'email' => trim((string)($userinfo['email'] ?? $idPayload['email'] ?? '')),
        'name' => trim((string)($userinfo['name'] ?? $idPayload['name'] ?? '')),
        'email_verified' => !empty($userinfo['email_verified']) || !empty($idPayload['email_verified']),
    ];

    if ($profile['subject'] === '') {
        wp_social_auth_redirect_to_auth((string)$pending['mode'], (string)$pending['next'], (string)$pending['source'], 'Google մուտքի տվյալները ամբողջական չեն։', $authTarget);
    }

    $existingLink = wp_social_auth_find_link('google', (string)$profile['subject']);
    $existingEmailUser = !empty($profile['email'])
        ? wp_social_auth_find_user_by_email($pdo, (string)$profile['email'])
        : null;
    $isNewRegistration = !is_array($existingLink) && !$existingEmailUser;

    $user = wp_social_auth_resolve_user($pdo, 'google', $profile);
    if ($isNewRegistration && function_exists('wp_social_auth_send_registration_notifications')) {
        wp_social_auth_send_registration_notifications($pdo, $user, true);
    }

    if ($authTarget === 'admin') {
        wp_social_auth_complete_admin_login($pdo, $pending, $user);
    }

    $remember = isset($pending['remember']) ? !empty($pending['remember']) : true;
    wp_social_auth_issue_session($pdo, $user, (string)$pending['source'], $remember);
    $socialToken = wp_social_auth_create_claim(
        $pdo,
        (int)$user['id'],
        (string)($pending['source'] ?? 'pwa')
    );
    wp_social_auth_clear_pending();

    $targetNext = wp_social_auth_safe_next((string)$pending['next']);
    if ($socialToken !== '') {
        $targetNext = wp_social_auth_append_query($targetNext, ['social_login_token' => $socialToken]);
    }
    if (!empty($isNewRegistration)) {
        $targetNext = wp_social_auth_append_query($targetNext, [
            'social_registered' => 1,
            'password_hint' => 1,
        ]);
    }

    if (strtolower((string)($pending['source'] ?? '')) === 'native') {
        wp_social_auth_redirect_native_deep_link($targetNext);
    }

    wp_social_auth_redirect_after_login($targetNext);
}

$endpointAction = strtolower(trim((string)($_GET['action'] ?? $_POST['action'] ?? '')));
if ($endpointAction === 'status') {
    wp_social_auth_status_response();
}

if ($endpointAction === 'claim_token' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

    $d = json_decode((string)file_get_contents('php://input'), true);
    $token = trim((string)($d['token'] ?? ''));
    if ($token === '') {
        echo json_encode(["ok" => false, "error" => "No token provided"], JSON_UNESCAPED_UNICODE);
        exit;
    }

    try {
        $pdo = wp_runtime_open_pdo();
    } catch (Throwable $e) {
        error_log('[social_auth] claim_token pdo connect failed: ' . $e->getMessage());
        echo json_encode(["ok" => false, "error" => "Database connection error"], JSON_UNESCAPED_UNICODE);
        exit;
    }

    try {
        $st = $pdo->prepare("SELECT user_id, device_name FROM user_sessions WHERE session_key = 'social_login_claim' AND selector = ? AND expires_at > NOW() LIMIT 1");
        $st->execute([$token]);
        $claim = $st->fetch(PDO::FETCH_ASSOC);
        if (!$claim) {
            echo json_encode(["ok" => false, "error" => "Invalid or expired token"], JSON_UNESCAPED_UNICODE);
            exit;
        }

        // Delete it so it can't be claimed again
        $pdo->prepare("DELETE FROM user_sessions WHERE session_key = 'social_login_claim' AND selector = ?")->execute([$token]);

        // Issue session only if this client does not already hold a valid DB-backed session
        // for the same user. Re-issuing on web/same-jar PWA would regenerate the session ID
        // and overwrite the remember_me selector in user_sessions, causing parallel requests
        // (e.g. auth_me.php) to invalidate the freshly set cookies and kick the user out.
        $user = wp_social_auth_find_user_by_id($pdo, (int)$claim['user_id']);
        if ($user) {
            $alreadyAuthenticatedSameUser = !empty($_SESSION['user_id'])
                && (int)$_SESSION['user_id'] === (int)$user['id']
                && function_exists('wp_auth_current_session_backed')
                && wp_auth_current_session_backed($pdo);

            if (!$alreadyAuthenticatedSameUser) {
                wp_social_auth_issue_session($pdo, $user, (string)($claim['device_name'] ?? 'pwa'), true); // Always issue with remember=true for PWA/Native claim
            }

            if (session_status() === PHP_SESSION_ACTIVE) {
                session_write_close();
            }

            echo json_encode([
                "ok" => true,
                "user" => [
                    "id" => (int)$user['id'],
                    "name" => trim((string)($user['name'] ?? '')) ?: ((string)($user['username'] ?? $user['email'] ?? 'User')),
                    "email" => (string)($user['email'] ?? ''),
                    "username" => (string)($user['username'] ?? ''),
                    "role" => (string)($user['role'] ?? 'user'),
                ]
            ], JSON_UNESCAPED_UNICODE);
            exit;
        }

        if (session_status() === PHP_SESSION_ACTIVE) {
            session_write_close();
        }
        echo json_encode(["ok" => true], JSON_UNESCAPED_UNICODE);
        exit;
    } catch (Throwable $e) {
        error_log('[social_auth] claim_token processing failed: ' . $e->getMessage());
        echo json_encode(["ok" => false, "error" => "Failed to claim token"], JSON_UNESCAPED_UNICODE);
        exit;
    }
}

$provider = strtolower(trim((string)($_GET['provider'] ?? $_POST['provider'] ?? '')));
$callbackState = trim((string)($_GET['state'] ?? $_POST['state'] ?? ''));

// Fallback: if provider was not explicitly in query parameters (e.g. strict Google redirect URI), recover from signed state
if (!in_array($provider, ['google'], true) && $callbackState !== '') {
    $decodedState = wp_social_auth_decode_state($callbackState);
    if ($decodedState && !empty($decodedState['p']) && in_array(strtolower((string)$decodedState['p']), ['google'], true)) {
        $provider = strtolower((string)$decodedState['p']);
    }
}

if (!in_array($provider, ['google'], true)) {
    wp_social_auth_redirect_to_auth('login', '/songs', '', 'Սոցիալական մուտքի provider-ը սխալ է։');
}

$pending = wp_social_auth_pending();
$isCallback = isset($_GET['code'], $_GET['state']) || isset($_POST['code'], $_POST['state']) || isset($_GET['error']) || isset($_POST['error']);

if (!$isCallback) {
    $authTarget = wp_social_auth_safe_target((string)($_GET['auth_target'] ?? 'user'));
    $defaultNext = $authTarget === 'admin' ? '/songs.php' : '/songs';
    $next = wp_social_auth_safe_next((string)($_GET['next'] ?? $defaultNext));
    $source = strtolower(trim((string)($_GET['source'] ?? '')));
    $mode = strtolower(trim((string)($_GET['mode'] ?? 'login'))) === 'register' ? 'register' : 'login';
    if ($authTarget === 'admin') {
        $mode = 'login';
    }
    $remember = !empty($_GET['remember']);
    $stateToken = wp_social_auth_encode_state([
        'p' => $provider,
        'm' => $mode,
        'n' => $next,
        's' => $source,
        't' => $authTarget,
        'r' => $remember ? 1 : 0,
        'c' => time(),
        'x' => bin2hex(random_bytes(8)),
    ]);
    $pending = [
        'provider' => $provider,
        'mode' => $mode,
        'next' => $next,
        'source' => $source,
        'auth_target' => $authTarget,
        'remember' => $remember ? 1 : 0,
        'state' => $stateToken,
        'nonce' => bin2hex(random_bytes(16)),
        'created_at' => time(),
    ];
    wp_social_auth_set_pending($pending);

    if ($provider === 'google') {
        wp_social_auth_handle_google_start($pending);
    }
}

// If session state was lost (e.g. Safari PWA cross-site cookie drop), recover from signed state token
if ((!$pending || empty($pending['provider'])) && $callbackState !== '') {
    $decoded = wp_social_auth_decode_state($callbackState);
    if ($decoded && !empty($decoded['p'])) {
        $pending = [
            'provider' => (string)$decoded['p'],
            'mode' => (string)($decoded['m'] ?? 'login'),
            'next' => (string)($decoded['n'] ?? '/songs'),
            'source' => (string)($decoded['s'] ?? ''),
            'auth_target' => (string)($decoded['t'] ?? 'user'),
            'remember' => !empty($decoded['r']) ? 1 : 0,
            'state' => $callbackState,
            'nonce' => '',
            'created_at' => (int)($decoded['c'] ?? time()),
        ];
        wp_social_auth_set_pending($pending);
    }
}

if (!$pending || empty($pending['provider']) || (string)$pending['provider'] !== $provider) {
    wp_social_auth_redirect_to_auth('login', '/songs', '', 'Սոցիալական մուտքի վիճակը կորել է։');
}

if (!empty($pending['created_at']) && (int)$pending['created_at'] < (time() - 900)) {
    wp_social_auth_clear_pending();
    wp_social_auth_redirect_to_auth((string)$pending['mode'], (string)$pending['next'], (string)$pending['source'], 'Սոցիալական մուտքի փորձը ժամկետանց է։', (string)($pending['auth_target'] ?? 'user'));
}

if ((string)($pending['state'] ?? '') === '' || !hash_equals((string)$pending['state'], $callbackState)) {
    wp_social_auth_clear_pending();
    wp_social_auth_redirect_to_auth((string)$pending['mode'], (string)$pending['next'], (string)$pending['source'], 'Սոցիալական մուտքի ստուգումը չանցավ։', (string)($pending['auth_target'] ?? 'user'));
}

if (!empty($_GET['error']) || !empty($_POST['error'])) {
    wp_social_auth_clear_pending();
    wp_social_auth_redirect_to_auth((string)$pending['mode'], (string)$pending['next'], (string)$pending['source'], 'Սոցիալական մուտքը չեղարկվեց։', (string)($pending['auth_target'] ?? 'user'));
}

try {
    $pdo = wp_runtime_open_pdo();
} catch (Throwable $e) {
    wp_social_auth_clear_pending();
    wp_social_auth_redirect_to_auth((string)$pending['mode'], (string)$pending['next'], (string)$pending['source'], 'Շտեմարանին միանալ չհաջողվեց։', (string)($pending['auth_target'] ?? 'user'));
}

if ($provider === 'google') {
    try {
        wp_social_auth_handle_google_callback($pdo, $pending);
    } catch (Throwable $e) {
        error_log(sprintf(
            '[social_auth] google_callback_failed exception=%s message=%s',
            get_class($e),
            mb_substr($e->getMessage(), 0, 240)
        ));
        wp_social_auth_clear_pending();
        wp_social_auth_redirect_to_auth(
            (string)($pending['mode'] ?? 'login'),
            (string)($pending['next'] ?? '/songs'),
            (string)($pending['source'] ?? ''),
            'Google մուտքն ավարտել չհաջողվեց։ Խնդրում ենք կրկին փորձել։',
            (string)($pending['auth_target'] ?? 'user')
        );
    }
}
