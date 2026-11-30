<?php
declare(strict_types=1);

require_once __DIR__ . '/version_config.php';

header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');
header('Expires: 0');

$config = wp_version_load();
$maintenanceActive = wp_version_is_maintenance_active($config);
$scheduledMaintenanceActive = wp_version_is_scheduled_maintenance_active($config);

echo json_encode([
    'ok' => true,
    'app_version' => $config['app_version'],
    'web_version' => $config['web_version'],
    'app_release_stamp' => $config['app_release_stamp'],
    'web_release_stamp' => $config['web_release_stamp'],
    'app_release_type' => $config['app_release_type'],
    'web_release_type' => $config['web_release_type'],
    'app_release_summary' => $config['app_release_summary'],
    'web_release_summary' => $config['web_release_summary'],
    'app_title' => $config['app_title'],
    'app_message' => $config['app_message'],
    'web_title' => $config['web_title'],
    'web_message' => $config['web_message'],
    'app_about' => $config['app_about'] ?? wp_version_default_app_about(),
    'maintenance_enabled' => !empty($config['maintenance_enabled']),
    'maintenance_active' => $maintenanceActive,
    'scheduled_maintenance_active' => $scheduledMaintenanceActive,
    'maintenance_message' => $config['maintenance_message'],
    'maintenance_start_at' => $config['maintenance_start_at'],
    'maintenance_end_at' => $config['maintenance_end_at'],
    'meta_note' => $config['meta_note'],
    'page_app_modes' => $config['page_app_modes'] ?? wp_version_default_page_app_modes(),
    'page_web_modes' => $config['page_web_modes'] ?? wp_version_default_page_web_modes(),
    'blocked_os_list' => $config['blocked_os_list'] ?? [],
    'updated_at' => $config['updated_at'],
], JSON_UNESCAPED_UNICODE);

// Auto-broadcast a once-per-version push notification whenever version.json's app_version increases
// (works seamlessly for Git/CLI deploys without needing a manual click in admin_updates.php).
try {
    $rawVersionFile = __DIR__ . '/version.json';
    $rawVersionData = is_file($rawVersionFile) ? json_decode((string)@file_get_contents($rawVersionFile), true) : null;
    $releaseVersion = trim((string)($rawVersionData['app_version'] ?? $config['app_version'] ?? ''));
    $releaseSummary = trim((string)($rawVersionData['release_summary'] ?? $config['app_release_summary'] ?? ''));

    if ($releaseVersion !== '' && preg_match('/^\d+\.\d+(?:\.\d+)?$/', $releaseVersion)) {
        $stateDir = __DIR__ . '/data';
        if (!is_dir($stateDir)) {
            @mkdir($stateDir, 0775, true);
        }
        $stateFile = $stateDir . '/last_notified_release.json';
        $lockFp = @fopen($stateFile . '.lock', 'c+');
        if ($lockFp && @flock($lockFp, LOCK_EX | LOCK_NB)) {
            $state = is_file($stateFile) ? json_decode((string)@file_get_contents($stateFile), true) : null;
            $lastNotified = is_array($state) ? trim((string)($state['app_version'] ?? '')) : '';

            if ($lastNotified === '' || version_compare($releaseVersion, $lastNotified, '>')) {
                // Record immediately under lock so concurrent requests never double-send
                @file_put_contents($stateFile, json_encode([
                    'app_version' => $releaseVersion,
                    'notified_at' => date('c'),
                ], JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT));

                // Flush HTTP response first so client manifest polling has zero latency
                if (function_exists('fastcgi_finish_request')) {
                    @fastcgi_finish_request();
                }

                if (is_file(__DIR__ . '/push_service.php')) {
                    require_once __DIR__ . '/push_service.php';
                    if (function_exists('wp_push_send_notification')) {
                        $body = $releaseSummary !== ''
                            ? mb_substr($releaseSummary, 0, 220)
                            : 'Հասանելի է Worship Platform-ի նոր տարբերակը՝ բարելավումներով և ուղղումներով։';
                        wp_push_send_notification([
                            'title' => "Նոր թարմացում • Worship Platform {$releaseVersion}",
                            'body' => $body,
                            'url' => '/news',
                            'tag' => 'wp-release-' . $releaseVersion,
                            'type' => 'release',
                            'actor' => 'auto-release',
                        ]);
                    }
                }
            }
            @flock($lockFp, LOCK_UN);
            @fclose($lockFp);
        } elseif ($lockFp) {
            @fclose($lockFp);
        }
    }
} catch (Throwable $e) {
    // Never interrupt version_manifest.php JSON response
}
