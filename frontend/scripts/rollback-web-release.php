<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$root = dirname(__DIR__, 2);
require_once $root . '/release_manager.php';

try {
    $backupId = $argv[1] ?? '';
    if (!preg_match('/^\d{8}-\d{6}-[a-f0-9]{6}$/D', $backupId)) {
        throw new RuntimeException('Usage: php frontend/scripts/rollback-web-release.php <backup-id>');
    }
    $backup = WP_RELEASE_BACKUPS_DIR . '/' . $backupId;
    $rawManifest = @file_get_contents($backup . '/manifest.json');
    if ($rawManifest === false) {
        throw new RuntimeException('Release backup manifest was not found.');
    }
    $manifest = json_decode($rawManifest, true, flags: JSON_THROW_ON_ERROR);
    if (!is_array($manifest['overwritten_files'] ?? null)) {
        throw new RuntimeException('Invalid release backup manifest.');
    }

    $files = $manifest['overwritten_files'];
    $priority = ['index.html' => 1, 'version.json' => 2];
    usort($files, static fn(string $a, string $b): int => ($priority[$a] ?? 0) <=> ($priority[$b] ?? 0));

    foreach ($files as $path) {
        if ($path !== wp_release_normalize_archive_path($path) || !is_readable($backup . '/files/' . $path)) {
            throw new RuntimeException('Invalid or unavailable backup file: ' . $path);
        }
    }
    foreach ($files as $path) {
        $source = fopen($backup . '/files/' . $path, 'rb');
        if ($source === false) throw new RuntimeException('Could not read ' . $path);
        try {
            if (!wp_release_copy_stream_to_file($source, $root . '/' . $path)) {
                throw new RuntimeException('Could not restore ' . $path);
            }
        } finally {
            if (is_resource($source)) fclose($source);
        }
    }
    fwrite(STDOUT, 'Restored ' . count($files) . ' files from ' . $backupId . PHP_EOL);
} catch (Throwable $error) {
    fwrite(STDERR, $error->getMessage() . PHP_EOL);
    exit(1);
}
