<?php
declare(strict_types=1);
ini_set('display_errors', '0');
ini_set('display_startup_errors', '0');
error_reporting(E_ALL);

require_once __DIR__ . '/runtime_config.php';
require_once __DIR__ . '/translation_runtime.php';
require_once __DIR__ . '/auth_bootstrap.php';
require_once __DIR__ . '/version_config.php';
session_write_close();

header("Content-Type: application/json; charset=UTF-8");
if (!empty($_GET['include_drafts']) || ($_GET['mode'] ?? '') === 'admin') {
    header("Cache-Control: no-store, no-cache, must-revalidate, max-age=0");
    header("Pragma: no-cache");
}

register_shutdown_function(function () {
    $error = error_get_last();
    if (!$error) {
        return;
    }

    $fatalTypes = [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR];
    if (!in_array((int)($error['type'] ?? 0), $fatalTypes, true)) {
        return;
    }

    if (!headers_sent()) {
        http_response_code(500);
        header("Content-Type: application/json; charset=UTF-8");
if (!empty($_GET['include_drafts']) || ($_GET['mode'] ?? '') === 'admin') {
    header("Cache-Control: no-store, no-cache, must-revalidate, max-age=0");
    header("Pragma: no-cache");
}
    }

    echo json_encode([
        "success" => false,
        "error" => "API fatal error",
    ], JSON_UNESCAPED_UNICODE);
});

try {
    $conn = wp_runtime_open_mysqli();
    wp_runtime_ensure_song_title_columns_mysqli($conn);
    wp_runtime_ensure_pricing_tables_mysqli($conn);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(["error" => "DB connection failed"]);
    exit;
}

function wp_api_song_title_columns_present(mysqli $conn): bool {
    static $cached = null;
    if ($cached !== null) {
        return $cached;
    }

    $required = ['title_hy', 'title_lat', 'title_en', 'title_ru'];
    $present = [];
    $res = $conn->query("SHOW COLUMNS FROM songs");
    if ($res instanceof mysqli_result) {
        while ($row = $res->fetch_assoc()) {
            $name = (string)($row['Field'] ?? '');
            if ($name !== '') {
                $present[$name] = true;
            }
        }
        $res->free();
    }

    foreach ($required as $column) {
        if (empty($present[$column])) {
            $cached = false;
            return false;
        }
    }

    $cached = true;
    return true;
}

function wp_api_song_bpm_column_present(mysqli $conn): bool {
    static $cached = null;
    if ($cached !== null) {
        return $cached;
    }

    $res = $conn->query("SHOW COLUMNS FROM songs LIKE 'bpm'");
    $cached = $res instanceof mysqli_result && $res->num_rows > 0;
    if ($res instanceof mysqli_result) {
        $res->free();
    }
    return $cached;
}

function wp_api_ensure_song_status_column(mysqli $conn): bool {
    static $cached = null;
    if ($cached !== null) {
        return $cached;
    }

    $res = $conn->query("SHOW COLUMNS FROM songs LIKE 'status'");
    if ($res instanceof mysqli_result && $res->num_rows > 0) {
        $res->free();
        $cached = true;
        return true;
    }
    if ($res instanceof mysqli_result) {
        $res->free();
    }

    try {
        $ok = (bool)$conn->query("ALTER TABLE songs ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'published'");
        if ($ok) {
            @$conn->query("ALTER TABLE songs ADD INDEX idx_songs_status (status)");
        }
        $cached = $ok;
        return $ok;
    } catch (Throwable $_) {
        $cached = false;
        return false;
    }
}

function wp_api_ensure_draft_lyrics_column(mysqli $conn): bool {
    static $cached = null;
    if ($cached !== null) {
        return $cached;
    }

    $res = $conn->query("SHOW COLUMNS FROM songs LIKE 'draft_lyrics'");
    if ($res instanceof mysqli_result && $res->num_rows > 0) {
        $res->free();
        $cached = true;
        return true;
    }
    if ($res instanceof mysqli_result) {
        $res->free();
    }

    try {
        $ok = (bool)$conn->query("ALTER TABLE songs ADD COLUMN draft_lyrics MEDIUMTEXT NULL");
        $cached = $ok;
        return $ok;
    } catch (Throwable $_) {
        $cached = false;
        return false;
    }
}

function wp_api_is_admin_authenticated(): bool {
    static $checked = null;
    if ($checked !== null) {
        return $checked;
    }
    try {
        require_once __DIR__ . '/admin_access.php';
        $config = function_exists('wp_version_load') ? wp_version_load() : [];
        $user = wp_admin_get_current_user();
        if (!$user && !wp_admin_has_logout_lock(null)) {
            $restoredUser = wp_admin_restore_user_from_access_cookie();
            if ($restoredUser && wp_admin_is_authorized($restoredUser, $config)) {
                $user = $restoredUser;
            }
        }
        if (!$user || wp_admin_has_logout_lock($user) || !wp_admin_is_authorized($user, $config)) {
            $checked = false;
            return false;
        }
        $hasCookieTicket = wp_admin_has_valid_access_cookie($user);
        $hasSessionTicket = wp_admin_has_session_ticket($user);
        $checked = !empty($_SESSION['admin_access_granted']) || $hasCookieTicket || $hasSessionTicket;
        return $checked;
    } catch (Throwable $_) {
        $checked = false;
        return false;
    }
}

function wp_api_json_error(string $message, int $status = 500): void {
    http_response_code($status);
    echo json_encode(["success" => false, "error" => $message], JSON_UNESCAPED_UNICODE);
    exit;
}

function wp_api_require_admin_access(): void {
    require_once __DIR__ . '/admin_access.php';
    $config = function_exists('wp_version_load') ? wp_version_load() : [];
    $user = wp_admin_get_current_user();

    if (!$user && !wp_admin_has_logout_lock(null)) {
        $restoredUser = wp_admin_restore_user_from_access_cookie();
        if ($restoredUser && wp_admin_is_authorized($restoredUser, $config)) {
            wp_admin_sign_user_in($restoredUser, false);
            $user = wp_admin_get_current_user() ?: $restoredUser;
        }
    }

    if (!$user || wp_admin_has_logout_lock($user) || !wp_admin_is_authorized($user, $config)) {
        wp_api_json_error('Admin access required', 403);
    }

    $hasCookieTicket = wp_admin_has_valid_access_cookie($user);
    $hasSessionTicket = wp_admin_has_session_ticket($user);
    if (empty($_SESSION['admin_access_granted']) && !$hasCookieTicket && !$hasSessionTicket) {
        wp_api_json_error('Admin access required', 403);
    }
}

$hasSeparateTitleColumns = wp_api_song_title_columns_present($conn);
$hasBpmColumn = wp_api_song_bpm_column_present($conn);
$hasStatusColumn = wp_api_ensure_song_status_column($conn);
$hasDraftLyricsColumn = wp_api_ensure_draft_lyrics_column($conn);
$includeDrafts = $hasStatusColumn && !empty($_GET['include_drafts']) && wp_api_is_admin_authenticated();
$publishedFilterSql = $hasStatusColumn ? "COALESCE(status, 'published') != 'draft'" : "1=1";
$publishedFilterAliasSql = $hasStatusColumn ? "COALESCE(s.status, 'published') != 'draft'" : "1=1";

$method = $_SERVER['REQUEST_METHOD'];
$lang = wp_translation_requested_lang();

// ---------- POPULAR SONGS (real statistics) ----------
if ($method === "GET" && isset($_GET['action']) && $_GET['action'] === 'popular') {
    $hasRecentViews = false;
    $hasSetlistItems = false;

    $chk = $conn->query("SHOW TABLES LIKE 'recent_views'");
    if ($chk && $chk->num_rows > 0) $hasRecentViews = true;

    $chk = $conn->query("SHOW TABLES LIKE 'setlist_items'");
    if ($chk && $chk->num_rows > 0) $hasSetlistItems = true;

    $existingFavTables = [];
    foreach (['user_favorites', 'favorites', 'favoritesuser'] as $tbl) {
        $r = $conn->query("SHOW TABLES LIKE '{$tbl}'");
        if ($r && $r->num_rows > 0) {
            $existingFavTables[] = $tbl;
        }
    }

    $favUnionParts = [];
    foreach ($existingFavTables as $tbl) {
        $favUnionParts[] = "SELECT user_id, song_id FROM `{$tbl}` WHERE song_id > 0";
    }

    $viewSub = $hasRecentViews ? "(SELECT song_id, COUNT(*) AS view_cnt FROM recent_views WHERE song_id > 0 GROUP BY song_id)" : "(SELECT NULL AS song_id, 0 AS view_cnt)";
    $favSub = !empty($favUnionParts) ? "(SELECT song_id, COUNT(DISTINCT user_id) AS fav_cnt FROM (" . implode(" UNION ", $favUnionParts) . ") fav_all GROUP BY song_id)" : "(SELECT NULL AS song_id, 0 AS fav_cnt)";
    $setlistSub = $hasSetlistItems ? "(SELECT song_id, COUNT(*) AS setlist_cnt FROM setlist_items WHERE song_id IS NOT NULL AND song_id > 0 GROUP BY song_id)" : "(SELECT NULL AS song_id, 0 AS setlist_cnt)";

    $sql = "
        SELECT s.*,
               (COALESCE(v.view_cnt, 0) * 1 + COALESCE(f.fav_cnt, 0) * 5 + COALESCE(sl.setlist_cnt, 0) * 3) AS popularity_score
        FROM songs s
        LEFT JOIN {$viewSub} v ON v.song_id = s.id
        LEFT JOIN {$favSub} f ON f.song_id = s.id
        LEFT JOIN {$setlistSub} sl ON sl.song_id = s.id
        WHERE {$publishedFilterAliasSql}
        ORDER BY popularity_score DESC, s.id DESC
        LIMIT 100
    ";

    $res = $conn->query($sql);
    $songs = [];
    if ($res instanceof mysqli_result) {
        while ($row = $res->fetch_assoc()) {
            $songs[] = $row;
        }
    }

    if (wp_translation_should_translate($lang)) {
        $songs = wp_translation_translate_rows($songs, [
            'title' => 'api.song.title',
            'artist' => 'api.song.artist',
            'tags' => 'api.song.tags',
        ], $lang);
        $songs = wp_translation_localize_row_fields($songs, [
            'title' => 'api.song.title',
        ], $lang);
    }

    echo json_encode($songs, JSON_UNESCAPED_UNICODE);
    exit;
}

// ---------- SITE CONFIG (public) ----------
if ($method === "GET" && isset($_GET['action']) && $_GET['action'] === 'site_config') {
    $config = function_exists('wp_version_load') ? wp_version_load() : [];
    echo json_encode([
        'ok' => true,
        'hero_title1' => $config['landing_hero_title1'] ?? 'Առաջնորդի՛ր Պաշտամունքը',
        'hero_title2' => $config['landing_hero_title2'] ?? 'Մեկ Միասնական Հարթակում',
        'hero_subtitle' => $config['landing_hero_subtitle'] ?? 'Ակորդներ, երգացանկեր և թիմային համագործակցություն — ամեն ինչ մեկ հարթակում։',
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

// ---------- ABOUT CONFIG (public) ----------
if ($method === "GET" && isset($_GET['action']) && $_GET['action'] === 'about_config') {
    $config = function_exists('wp_version_load') ? wp_version_load() : [];
    echo json_encode([
        'ok' => true,
        'hero_title' => $config['about_hero_title'] ?? 'Մեր Մասին',
        'hero_subtitle' => $config['about_hero_subtitle'] ?? 'Worship Platform-ը երաժիշտների, պաշտամունքի թիմերի և առաջնորդների համար ստեղծված միասնական հարթակ է:',
        'mission_title' => $config['about_mission_title'] ?? 'Մեր Առաքելությունը',
        'mission_text' => $config['about_mission_text'] ?? 'Մեր նպատակն է ապահովել պաշտամունքի թիմերին ժամանակակից թվային գործիքներով՝ ակորդներ, երգացանկեր, տրանսպոզիցիա և իրական ժամանակում թիմային համագործակցություն:',
        'vision_title' => $config['about_vision_title'] ?? 'Մեր Տեսլականը',
        'vision_text' => $config['about_vision_text'] ?? 'Ստեղծել հզոր համայնք, որտեղ յուրաքանչյուր երաժիշտ և թիմ կկարողանա հեշտությամբ կազմակերպել իրենց ծառայությունը:',
        'stat1_number' => $config['about_stat1_number'] ?? '1000+',
        'stat1_label' => $config['about_stat1_label'] ?? 'Ակտիվ Երգեր',
        'stat2_number' => $config['about_stat2_number'] ?? '500+',
        'stat2_label' => $config['about_stat2_label'] ?? 'Պաշտամունքի Թիմեր',
        'stat3_number' => $config['about_stat3_number'] ?? '10,000+',
        'stat3_label' => $config['about_stat3_label'] ?? 'Օգտատերեր',
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

// ---------- PRIVACY CONFIG (public) ----------
if ($method === "GET" && isset($_GET['action']) && $_GET['action'] === 'privacy_config') {
    $config = function_exists('wp_version_load') ? wp_version_load() : [];
    echo json_encode([
        'ok' => true,
        'title' => $config['privacy_title'] ?? 'Գաղտնիության Քաղաքականություն',
        'subtitle' => $config['privacy_subtitle'] ?? 'Ձեր անձնական տվյալների պաշտպանությունն ու գաղտնիությունը մեր առաջնահերթությունն է:',
        'content' => $config['privacy_content'] ?? '',
        'updated_at' => $config['updated_at'] ?? '',
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

// ---------- TERMS CONFIG (public) ----------
if ($method === "GET" && isset($_GET['action']) && $_GET['action'] === 'terms_config') {
    $config = function_exists('wp_version_load') ? wp_version_load() : [];
    echo json_encode([
        'ok' => true,
        'title' => $config['terms_title'] ?? 'Օգտագործման Պայմաններ',
        'subtitle' => $config['terms_subtitle'] ?? 'Worship Platform-ից օգտվելու կանոնները, իրավունքներն ու պարտականությունները:',
        'content' => $config['terms_content'] ?? '',
        'updated_at' => $config['updated_at'] ?? '',
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

// ---------- COOKIES CONFIG (public) ----------
if ($method === "GET" && isset($_GET['action']) && $_GET['action'] === 'cookies_config') {
    $config = function_exists('wp_version_load') ? wp_version_load() : [];
    echo json_encode([
        'ok' => true,
        'title' => $config['cookies_title'] ?? 'Cookie-ների Քաղաքականություն',
        'subtitle' => $config['cookies_subtitle'] ?? 'Ինչպես ենք օգտագործում Cookie ֆայլերն ու տեղային պահոցը (LocalStorage) Ձեր փորձառությունը բարելավելու համար:',
        'content' => $config['cookies_content'] ?? '',
        'updated_at' => $config['updated_at'] ?? '',
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

// ---------- SEARCH (lyrics) ----------
if ($method === "GET" && isset($_GET['action']) && $_GET['action'] === 'search') {
    $mode = $_GET['mode'] ?? 'lyrics';
    $q = trim($_GET['q'] ?? '');

    if ($q === '') {
        echo json_encode([]); 
        exit;
    }

    // lyrics search only
    if ($mode === 'lyrics') {
        $like = '%' . $q . '%';
        if ($hasSeparateTitleColumns) {
            $stmt = $conn->prepare("
                SELECT id, title, title_hy, title_lat, title_en, title_ru, artist, song_key, tags, created_at, lyrics
                FROM songs
                WHERE {$publishedFilterSql} AND (
                   lyrics LIKE ?
                   OR title LIKE ?
                   OR title_hy LIKE ?
                   OR title_lat LIKE ?
                   OR title_en LIKE ?
                   OR title_ru LIKE ?
                   OR artist LIKE ?
                   OR tags LIKE ?
                )
                ORDER BY created_at DESC
                LIMIT 200
            ");
            $stmt->bind_param("ssssssss", $like, $like, $like, $like, $like, $like, $like, $like);
        } else {
            $stmt = $conn->prepare("
                SELECT id, title, artist, song_key, tags, created_at, lyrics
                FROM songs
                WHERE {$publishedFilterSql} AND (
                   lyrics LIKE ?
                   OR title LIKE ?
                   OR artist LIKE ?
                   OR tags LIKE ?
                )
                ORDER BY created_at DESC
                LIMIT 200
            ");
            $stmt->bind_param("ssss", $like, $like, $like, $like);
        }
        $stmt->execute();
        $res = $stmt->get_result();

        $songs = [];
        while ($row = $res->fetch_assoc()) $songs[] = $row;
        $songs = wp_translation_translate_rows($songs, [
            'title' => 'api.song.title',
            'artist' => 'api.song.artist',
            'tags' => 'api.song.tags',
        ], $lang);
        $songs = wp_translation_localize_row_fields($songs, [
            'title' => 'api.song.title',
        ], $lang);
        echo json_encode($songs, JSON_UNESCAPED_UNICODE);
        exit;
    }

    // default fallback (եթե սխալ mode փոխանցեն)
    echo json_encode([]);
    exit;
}

// ---------- READ ----------
if ($method === "GET") {
    if (isset($_GET['id'])) {
        $id = intval($_GET['id']);
        $stmt = $conn->prepare("SELECT * FROM songs WHERE id=? LIMIT 1");
        if (!$stmt) {
            wp_api_json_error('Չհաջողվեց բեռնել երգը', 500);
        }
        $stmt->bind_param("i", $id);
        $stmt->execute();
        $res = $stmt->get_result();
        $song = $res ? $res->fetch_assoc() : null;
        if (is_array($song) && $hasStatusColumn && !$includeDrafts && ($song['status'] ?? 'published') === 'draft') {
            $song = null;
        }
        if (is_array($song)) {
            $sourceTitle = trim((string)($song['title'] ?? ''));
            $song['title_variants'] = [
                'hy' => trim((string)($song['title_hy'] ?? '')) ?: (strpos($sourceTitle, ' / ') === false ? $sourceTitle : ''),
                'lat' => trim((string)($song['title_lat'] ?? '')),
                'ru' => trim((string)($song['title_ru'] ?? '')) ?: ($sourceTitle !== '' && strpos($sourceTitle, ' / ') === false ? (wp_translation_cache_get('ru', 'api.song.title', $sourceTitle) ?? '') : ''),
                'en' => trim((string)($song['title_en'] ?? '')) ?: ($sourceTitle !== '' && strpos($sourceTitle, ' / ') === false ? (wp_translation_cache_get('en', 'api.song.title', $sourceTitle) ?? '') : ''),
            ];
            $song = wp_translation_translate_row($song, [
                'title' => 'api.song.title',
                'artist' => 'api.song.artist',
                'chords' => 'api.song.chords',
                'lyrics' => 'api.song.lyrics',
                'tags' => 'api.song.tags',
            ], $lang);
            $song = wp_translation_localize_row_fields([$song], [
                'title' => 'api.song.title',
            ], $lang)[0] ?? $song;
            
            $attStmt = $conn->prepare("SELECT id, title, url, type FROM song_attachments WHERE song_id=?");
            if ($attStmt) {
                $attStmt->bind_param("i", $id);
                $attStmt->execute();
                $attRes = $attStmt->get_result();
                $attachments = [];
                if ($attRes) {
                    while ($att = $attRes->fetch_assoc()) {
                        $attachments[] = $att;
                    }
                }
                $song['attachments'] = $attachments;
            } else {
                $song['attachments'] = [];
            }
            if (!$includeDrafts) {
                unset($song['draft_lyrics']);
            }
        }
        echo json_encode($song, JSON_UNESCAPED_UNICODE);
        exit;
    } else {
        $listWhere = ($hasStatusColumn && !$includeDrafts) ? "WHERE {$publishedFilterSql}" : "";
        $res = $conn->query("SELECT * FROM songs {$listWhere} ORDER BY created_at DESC");
        $songs = [];
        if ($res instanceof mysqli_result) {
            while ($row = $res->fetch_assoc()) {
                if (!$includeDrafts) {
                    unset($row['draft_lyrics']);
                }
                $songs[] = $row;
            }
        }
        if (wp_translation_should_translate($lang)) {
            $songs = wp_translation_translate_rows($songs, [
                'title' => 'api.song.title',
                'artist' => 'api.song.artist',
                'tags' => 'api.song.tags',
            ], $lang);
            $songs = wp_translation_localize_row_fields($songs, [
                'title' => 'api.song.title',
            ], $lang);
        }
        echo json_encode($songs, JSON_UNESCAPED_UNICODE);
        exit;
    }
}

// ---------- CREATE ----------
if ($method === "POST") {
    wp_api_require_admin_access();
    $data = json_decode(file_get_contents("php://input"), true);
    if (!is_array($data)) {
        wp_api_json_error('Սխալ տվյալներ են ուղարկվել', 400);
    }
    $title = trim((string)($data['title'] ?? ''));
    $titleHy = trim((string)($data['title_hy'] ?? ''));
    $titleLat = trim((string)($data['title_lat'] ?? ''));
    $titleEn = trim((string)($data['title_en'] ?? ''));
    $titleRu = trim((string)($data['title_ru'] ?? ''));
    $artist = trim((string)($data['artist'] ?? ''));
    $songKey = trim((string)($data['key'] ?? ($data['song_key'] ?? '')));
    $bpm = max(0, (int)($data['bpm'] ?? 0));
    $tags = trim((string)($data['tags'] ?? ''));
    $chords = (string)($data['chords'] ?? '');
    $lyrics = (string)($data['lyrics'] ?? '');

    if ($hasSeparateTitleColumns && $hasBpmColumn) {
        $stmt = $conn->prepare("INSERT INTO songs (title, title_hy, title_lat, title_en, title_ru, artist, song_key, bpm, tags, chords, lyrics) VALUES (?,?,?,?,?,?,?,?,?,?,?)");
        if (!$stmt) {
            wp_api_json_error('Չհաջողվեց պատրաստել նոր երգի պահպանումը: ' . $conn->error);
        }
        $stmt->bind_param("sssssssisss", $title, $titleHy, $titleLat, $titleEn, $titleRu, $artist, $songKey, $bpm, $tags, $chords, $lyrics);
    } elseif ($hasSeparateTitleColumns) {
        $stmt = $conn->prepare("INSERT INTO songs (title, title_hy, title_lat, title_en, title_ru, artist, song_key, tags, chords, lyrics) VALUES (?,?,?,?,?,?,?,?,?,?)");
        if (!$stmt) {
            wp_api_json_error('Չհաջողվեց պատրաստել նոր երգի պահպանումը: ' . $conn->error);
        }
        $stmt->bind_param("ssssssssss", $title, $titleHy, $titleLat, $titleEn, $titleRu, $artist, $songKey, $tags, $chords, $lyrics);
    } else {
        $stmt = $conn->prepare($hasBpmColumn
            ? "INSERT INTO songs (title, artist, song_key, bpm, tags, chords, lyrics) VALUES (?,?,?,?,?,?,?)"
            : "INSERT INTO songs (title, artist, song_key, tags, chords, lyrics) VALUES (?,?,?,?,?,?)"
        );
        if (!$stmt) {
            wp_api_json_error('Չհաջողվեց պատրաստել երգի պահպանումը: ' . $conn->error);
        }
        if ($hasBpmColumn) {
            $stmt->bind_param("sssisss", $title, $artist, $songKey, $bpm, $tags, $chords, $lyrics);
        } else {
            $stmt->bind_param("ssssss", $title, $artist, $songKey, $tags, $chords, $lyrics);
        }
    }

    if (!$stmt->execute()) {
        wp_api_json_error('Չհաջողվեց պահպանել երգը: ' . $stmt->error);
    }
    $newSongId = (int)$conn->insert_id;
    $songStatus = (($data['status'] ?? 'published') === 'draft') ? 'draft' : 'published';
    if ($hasStatusColumn && $newSongId > 0) {
        $stStmt = $conn->prepare("UPDATE songs SET status=? WHERE id=?");
        if ($stStmt) {
            $stStmt->bind_param("si", $songStatus, $newSongId);
            $stStmt->execute();
            $stStmt->close();
        }
    }
    echo json_encode(["success" => true, "id" => $newSongId, "status" => $songStatus]);
    exit;
}

// --- PUT (update existing) ---
if ($method === "PUT") {
    wp_api_require_admin_access();
    parse_str($_SERVER['QUERY_STRING'], $params);
    $id = intval($params['id'] ?? 0);
    $data = json_decode(file_get_contents("php://input"), true);

    if ($id > 0 && is_array($data)) {
        // 1-click publish pending draft_lyrics onto an already-published song
        if (!empty($data['publish_draft_lyrics']) && $hasDraftLyricsColumn) {
            $pubStmt = $conn->prepare("UPDATE songs SET lyrics = draft_lyrics, draft_lyrics = NULL WHERE id = ? AND draft_lyrics IS NOT NULL AND TRIM(draft_lyrics) != ''");
            if (!$pubStmt) {
                wp_api_json_error('Չհաջողվեց հրապարակել սևագիր բառերը: ' . $conn->error);
            }
            $pubStmt->bind_param("i", $id);
            $pubStmt->execute();
            $pubStmt->close();
            echo json_encode(["success" => true, "status" => "published", "published_draft_lyrics" => true]);
            exit;
        }

        // Save lyrics as draft_lyrics ONLY on an already-published song (leaves public lyrics untouched!)
        if (!empty($data['save_draft_lyrics_only']) && $hasDraftLyricsColumn) {
            $draftLyricsText = (string)($data['draft_lyrics'] ?? $data['lyrics'] ?? '');
            $dlStmt = $conn->prepare("UPDATE songs SET draft_lyrics = ? WHERE id = ?");
            if (!$dlStmt) {
                wp_api_json_error('Չհաջողվեց պահպանել սևագիր բառերը: ' . $conn->error);
            }
            $dlStmt->bind_param("si", $draftLyricsText, $id);
            $dlStmt->execute();
            $dlStmt->close();
            echo json_encode(["success" => true, "status" => "published", "saved_draft_lyrics" => true]);
            exit;
        }

        $title = trim((string)($data['title'] ?? ''));
        $titleHy = trim((string)($data['title_hy'] ?? ''));
        $titleLat = trim((string)($data['title_lat'] ?? ''));
        $titleEn = trim((string)($data['title_en'] ?? ''));
        $titleRu = trim((string)($data['title_ru'] ?? ''));
        $artist = trim((string)($data['artist'] ?? ''));
        $songKey = trim((string)($data['key'] ?? ($data['song_key'] ?? '')));
        $bpm = max(0, (int)($data['bpm'] ?? 0));
        $tags = trim((string)($data['tags'] ?? ''));
        $chords = (string)($data['chords'] ?? '');
        $lyrics = (string)($data['lyrics'] ?? '');

        if ($hasSeparateTitleColumns && $hasBpmColumn) {
            $stmt = $conn->prepare("UPDATE songs SET title=?, title_hy=?, title_lat=?, title_en=?, title_ru=?, artist=?, song_key=?, bpm=?, tags=?, chords=?, lyrics=? WHERE id=?");
            if (!$stmt) {
                wp_api_json_error('Չհաջողվեց պատրաստել երգի թարմացումը: ' . $conn->error);
            }
            $stmt->bind_param("sssssssisssi", $title, $titleHy, $titleLat, $titleEn, $titleRu, $artist, $songKey, $bpm, $tags, $chords, $lyrics, $id);
        } elseif ($hasSeparateTitleColumns) {
            $stmt = $conn->prepare("UPDATE songs SET title=?, title_hy=?, title_lat=?, title_en=?, title_ru=?, artist=?, song_key=?, tags=?, chords=?, lyrics=? WHERE id=?");
            if (!$stmt) {
                wp_api_json_error('Չհաջողվեց պատրաստել երգի թարմացումը: ' . $conn->error);
            }
            $stmt->bind_param("ssssssssssi", $title, $titleHy, $titleLat, $titleEn, $titleRu, $artist, $songKey, $tags, $chords, $lyrics, $id);
        } else {
            $stmt = $conn->prepare($hasBpmColumn
                ? "UPDATE songs SET title=?, artist=?, song_key=?, bpm=?, tags=?, chords=?, lyrics=? WHERE id=?"
                : "UPDATE songs SET title=?, artist=?, song_key=?, tags=?, chords=?, lyrics=? WHERE id=?"
            );
            if (!$stmt) {
                wp_api_json_error('Չհաջողվեց պատրաստել երգի թարմացումը: ' . $conn->error);
            }
            if ($hasBpmColumn) {
                $stmt->bind_param("sssisssi", $title, $artist, $songKey, $bpm, $tags, $chords, $lyrics, $id);
            } else {
                $stmt->bind_param("ssssssi", $title, $artist, $songKey, $tags, $chords, $lyrics, $id);
            }
        }

        $ok = $stmt->execute();
        if (!$ok) {
            wp_api_json_error('Չհաջողվեց թարմացնել երգը: ' . $stmt->error);
        }
        $songStatus = isset($data['status'])
            ? ((($data['status'] ?? 'published') === 'draft') ? 'draft' : 'published')
            : null;
        if ($hasStatusColumn && $songStatus !== null) {
            $stStmt = $conn->prepare("UPDATE songs SET status=? WHERE id=?");
            if ($stStmt) {
                $stStmt->bind_param("si", $songStatus, $id);
                $stStmt->execute();
                $stStmt->close();
            }
        }
        if ($hasDraftLyricsColumn && $songStatus === 'published') {
            $clrStmt = $conn->prepare("UPDATE songs SET draft_lyrics = NULL WHERE id = ?");
            if ($clrStmt) {
                $clrStmt->bind_param("i", $id);
                $clrStmt->execute();
                $clrStmt->close();
            }
        }
        echo json_encode(["success" => true, "status" => $songStatus ?? 'published']);
    } else {
        echo json_encode(["success" => false, "error" => "Missing ID or data"]);
    }
    exit;
}


// ---------- DELETE ----------
if ($method === "DELETE") {
    wp_api_require_admin_access();
    parse_str($_SERVER['QUERY_STRING'], $params);
    if (($params['action'] ?? '') === 'delete_all_drafts') {
        $deletedCount = 0;
        $clearedDraftLyrics = 0;
        if ($hasStatusColumn) {
            $ok = $conn->query("DELETE FROM songs WHERE status='draft'");
            if (!$ok) {
                wp_api_json_error('Չհաջողվեց մաքրել սևագրերը', 500);
            }
            $deletedCount = (int)$conn->affected_rows;
        }
        if ($hasDraftLyricsColumn) {
            $ok2 = $conn->query("UPDATE songs SET draft_lyrics = NULL WHERE draft_lyrics IS NOT NULL");
            if ($ok2) {
                $clearedDraftLyrics = (int)$conn->affected_rows;
            }
        }
        echo json_encode(["success" => true, "deleted" => $deletedCount, "cleared_draft_lyrics" => $clearedDraftLyrics]);
        exit;
    }
    $id = intval($params['id'] ?? 0);
    $stmt = $conn->prepare("DELETE FROM songs WHERE id=?");
    if (!$stmt) {
        wp_api_json_error('Չհաջողվեց պատրաստել երգի ջնջումը', 500);
    }
    $stmt->bind_param("i", $id);
    $stmt->execute();
    echo json_encode(["success" => true]);
    exit;
}
