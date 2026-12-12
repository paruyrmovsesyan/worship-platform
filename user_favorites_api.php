<?php
declare(strict_types=1);

error_reporting(E_ALL);
ini_set('display_errors', '0');

header("Content-Type: application/json; charset=UTF-8");
header("Cache-Control: no-store, no-cache, must-revalidate, max-age=0");
header("Pragma: no-cache");
header("Expires: 0");

require_once __DIR__ . '/auth_bootstrap.php';
require_once __DIR__ . '/translation_runtime.php';

if (empty($_SESSION['user_id'])) {
  http_response_code(401);
  echo json_encode(["error" => "Unauthorized"], JSON_UNESCAPED_UNICODE);
  exit;
}

$action = (string)($_GET['action'] ?? '');
if ($_SERVER['REQUEST_METHOD'] === 'GET' || in_array($action, ['get_favorites', 'list'], true)) {
  session_write_close();
}

try {
  $conn = wp_runtime_open_mysqli();
  wp_runtime_ensure_song_title_columns_mysqli($conn);
} catch (Throwable $e) {
  http_response_code(500);
  echo json_encode(["error" => "DB connection failed"], JSON_UNESCAPED_UNICODE);
  exit;
}

function wp_favorites_table_columns(mysqli $conn, string $table): array {
  $columns = [];
  $result = $conn->query("SHOW COLUMNS FROM `{$table}`");
  while ($result && ($row = $result->fetch_assoc())) {
    $field = (string)($row['Field'] ?? '');
    if ($field !== '') $columns[$field] = true;
  }
  return $columns;
}

function wp_ensure_unified_favorites(mysqli $conn, int $userId): void {
  static $done = false;
  if ($done) return;
  $done = true;

  $lockFile = __DIR__ . '/data/.user_favorites_schema_v2.lock';
  if (is_file($lockFile)) return;

  $conn->query("
    CREATE TABLE IF NOT EXISTS user_favorites (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id INT UNSIGNED NOT NULL,
      song_id INT UNSIGNED NOT NULL,
      target_key VARCHAR(24) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uniq_user_favorite_song (user_id, song_id),
      KEY idx_user_favorites_user (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  ");

  $userColumns = wp_favorites_table_columns($conn, 'user_favorites');
  if (empty($userColumns['target_key'])) {
    $conn->query("ALTER TABLE user_favorites ADD COLUMN target_key VARCHAR(24) NULL AFTER song_id");
  }
  if (empty($userColumns['created_at'])) {
    $conn->query("ALTER TABLE user_favorites ADD COLUMN created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP");
  }
  if (empty($userColumns['position'])) {
    $conn->query("ALTER TABLE user_favorites ADD COLUMN position INT UNSIGNED NOT NULL DEFAULT 0 AFTER target_key");
    $conn->query("ALTER TABLE user_favorites ADD KEY idx_user_fav_position (user_id, position)");
  }
  @file_put_contents($lockFile, '1');

  $legacyTable = $conn->query("SHOW TABLES LIKE 'favorites'");
  if (!$legacyTable || $legacyTable->num_rows === 0) return;

  $legacyColumns = wp_favorites_table_columns($conn, 'favorites');
  if (empty($legacyColumns['user_id']) || empty($legacyColumns['song_id'])) return;

  $legacyKey = empty($legacyColumns['target_key']) ? 'NULL' : 'legacy.target_key';
  $legacyCreated = empty($legacyColumns['created_at']) ? 'NOW()' : 'COALESCE(legacy.created_at, NOW())';

  $conn->query("
    INSERT INTO user_favorites (user_id, song_id, target_key, created_at)
    SELECT legacy.user_id, legacy.song_id, {$legacyKey}, {$legacyCreated}
    FROM favorites legacy
    WHERE legacy.user_id = {$userId}
      AND NOT EXISTS (
      SELECT 1
      FROM user_favorites current_favorite
      WHERE current_favorite.user_id = legacy.user_id
        AND current_favorite.song_id = legacy.song_id
    )
  ");
}

try {
  wp_ensure_unified_favorites($conn, (int)$_SESSION['user_id']);
} catch (Throwable $e) {
  http_response_code(500);
  echo json_encode(["error" => "Favorites storage unavailable"], JSON_UNESCAPED_UNICODE);
  exit;
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = $_GET['action'] ?? '';
$user_id = (int)$_SESSION['user_id'];
$lang = wp_translation_requested_lang();

function norm_key($k){
  if ($k === null) return null;
  $k = trim((string)$k);
  if ($k === '') return null;
  $k = str_replace(["♭", "♯"], ["b", "#"], $k);
  if (!preg_match('/^([A-Ga-g])([#b]?)(.*)$/u', $k, $matches)) return null;
  return strtoupper($matches[1]) . $matches[2] . trim($matches[3]);
}

// ✅ այստեղ ենք պահում user-ի անձնական պահվածները
$TABLE = "user_favorites";

switch($action){

  case 'set_favorite':
    if ($method !== "POST") { http_response_code(405); exit; }
    $data = json_decode(file_get_contents("php://input"), true);
    if ((string)($data['account_id'] ?? '') !== (string)$user_id) {
      http_response_code(401);
      echo json_encode(["ok" => false, "error" => "Account mismatch"]);
      exit;
    }
    $song_id = (int)($data['song_id'] ?? 0);
    $favorite = $data['favorite'] ?? null;
    if ($song_id <= 0 || !is_bool($favorite)) {
      http_response_code(400);
      echo json_encode(["ok" => false, "error" => "Invalid favorite"]);
      exit;
    }
    if ($favorite) {
      $target_key = norm_key($data['target_key'] ?? null);
      $stmt = $conn->prepare("INSERT INTO {$TABLE} (user_id, song_id, target_key) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE song_id = song_id");
      $stmt->bind_param("iis", $user_id, $song_id, $target_key);
    } else {
      $stmt = $conn->prepare("DELETE FROM {$TABLE} WHERE user_id = ? AND song_id = ?");
      $stmt->bind_param("ii", $user_id, $song_id);
    }
    $ok = $stmt->execute();
    if (!$ok) http_response_code(500);
    echo json_encode(["ok" => $ok, "favorite" => $favorite]);
    exit;

  // Heart: add/remove favorite and preserve the currently displayed key.
  case 'toggle_favorite':
    if($method !== "POST"){ http_response_code(405); exit; }

    $data = json_decode(file_get_contents("php://input"), true) ?: [];
    $song_id = intval($data['song_id'] ?? 0);
    $target_key = norm_key($data['target_key'] ?? null);
    if(!$song_id){
      http_response_code(400);
      echo json_encode(["error"=>"song_id required"]);
      exit;
    }

    $stmt = $conn->prepare("SELECT id FROM {$TABLE} WHERE user_id=? AND song_id=?");
    $stmt->bind_param("ii", $user_id, $song_id);
    $stmt->execute();
    $res = $stmt->get_result();

    if($row = $res->fetch_assoc()){
      $del = $conn->prepare("DELETE FROM {$TABLE} WHERE id=?");
      $del->bind_param("i", $row['id']);
      $del->execute();
      echo json_encode(["favorite"=>false]);
    } else {
      $ins = $conn->prepare("INSERT INTO {$TABLE} (user_id, song_id, target_key) VALUES (?,?,?)");
      $ins->bind_param("iis", $user_id, $song_id, $target_key);
      $ins->execute();
      echo json_encode(["favorite"=>true, "target_key"=>$target_key]);
    }
    break;

  // ✅ Favorites-ից ներսում՝ “Պահպանել այս տոնայնությամբ”
  case 'update_favorite_key':
    if($method !== "POST"){ http_response_code(405); exit; }

    $data = json_decode(file_get_contents("php://input"), true) ?: [];
    $song_id = intval($data['song_id'] ?? 0);
    $target_key = norm_key($data['target_key'] ?? null);

    if(!$song_id){
      http_response_code(400);
      echo json_encode(["error"=>"song_id required"]);
      exit;
    }

    $existing = $conn->prepare("SELECT id FROM {$TABLE} WHERE user_id=? AND song_id=? LIMIT 1");
    $existing->bind_param("ii", $user_id, $song_id);
    $existing->execute();
    if (!$existing->get_result()->fetch_assoc()) {
      http_response_code(404);
      echo json_encode(["error"=>"Favorite not found"]);
      exit;
    }

    $upd = $conn->prepare("UPDATE {$TABLE} SET target_key=? WHERE user_id=? AND song_id=?");
    $upd->bind_param("sii", $target_key, $user_id, $song_id);
    $upd->execute();

    echo json_encode(["ok"=>true, "target_key"=>$target_key]);
    break;

  // ✅ list favorites: վերադարձնել երգի ամբողջ տվյալները + target_key + position
  case 'get_favorites':
    $sql = "SELECT s.*, f.target_key, f.position, f.created_at AS favorite_created_at
            FROM {$TABLE} f
            JOIN songs s ON f.song_id = s.id
            WHERE f.user_id = ?
            ORDER BY CASE WHEN f.position > 0 THEN 0 ELSE 1 END, f.position ASC, f.created_at DESC, f.id DESC";
    $stmt = $conn->prepare($sql);
    $stmt->bind_param("i", $user_id);
    $stmt->execute();
    $res = $stmt->get_result();

    $out = [];
    while($r = $res->fetch_assoc()) {
      $r['target_key'] = norm_key($r['target_key'] ?? null);
      $r['position'] = (int)($r['position'] ?? 0);
      $out[] = $r;
    }
    $out = wp_translation_translate_rows($out, [
      'title' => 'api.song.title',
      'artist' => 'api.song.artist',
      'tags' => 'api.song.tags',
    ], $lang);
    $out = wp_translation_localize_row_fields($out, [
      'title' => 'api.song.title',
    ], $lang);
    echo json_encode($out, JSON_UNESCAPED_UNICODE);
    break;

  // ✅ Reorder favorites songs sequence
  case 'reorder_favorites':
    if ($method !== "POST") { http_response_code(405); exit; }

    $data = json_decode(file_get_contents("php://input"), true) ?: [];
    $song_ids = $data['song_ids'] ?? [];
    if (!is_array($song_ids) || empty($song_ids)) {
      http_response_code(400);
      echo json_encode(["error" => "song_ids array required"], JSON_UNESCAPED_UNICODE);
      exit;
    }

    $conn->begin_transaction();
    try {
      $stmt = $conn->prepare("UPDATE {$TABLE} SET position = ? WHERE user_id = ? AND song_id = ?");
      $pos = 1;
      foreach ($song_ids as $sid) {
        $sid = (int)$sid;
        if ($sid > 0) {
          $stmt->bind_param("iii", $pos, $user_id, $sid);
          $stmt->execute();
          $pos++;
        }
      }
      $conn->commit();
      echo json_encode(["ok" => true, "count" => $pos - 1], JSON_UNESCAPED_UNICODE);
    } catch (Throwable $e) {
      $conn->rollback();
      http_response_code(500);
      echo json_encode(["error" => "Failed to reorder favorites"], JSON_UNESCAPED_UNICODE);
    }
    break;

  // ✅ view էջում ցույց տալ՝ տվյալ երգը favorite՞ է + ինչ key-ով
  case 'get_favorite':
    $song_id = intval($_GET['song_id'] ?? 0);
    if(!$song_id){ http_response_code(400); echo json_encode(["error"=>"song_id required"]); exit; }

    $stmt = $conn->prepare("SELECT target_key FROM {$TABLE} WHERE user_id=? AND song_id=? LIMIT 1");
    $stmt->bind_param("ii", $user_id, $song_id);
    $stmt->execute();
    $res = $stmt->get_result();
    if($row = $res->fetch_assoc()){
      echo json_encode(["favorite"=>true, "target_key"=>norm_key($row["target_key"])]);
    } else {
      echo json_encode(["favorite"=>false, "target_key"=>null]);
    }
    break;

  // ✅ song_view.html-ում “save key” անելուց առաջ ensure
  case 'ensure_favorite':
    if($method !== "POST"){ http_response_code(405); exit; }

    $data = json_decode(file_get_contents("php://input"), true) ?: [];
    $song_id = intval($data['song_id'] ?? 0);

    if(!$song_id){
      http_response_code(400);
      echo json_encode(["error"=>"song_id required"]);
      exit;
    }

    // already exists?
    $stmt = $conn->prepare("SELECT id, target_key FROM {$TABLE} WHERE user_id=? AND song_id=? LIMIT 1");
    $stmt->bind_param("ii", $user_id, $song_id);
    $stmt->execute();
    $res = $stmt->get_result();

    if($row = $res->fetch_assoc()){
      echo json_encode(["favorite"=>true, "target_key"=>norm_key($row["target_key"])]);
    } else {
      $ins = $conn->prepare("INSERT INTO {$TABLE} (user_id, song_id, target_key) VALUES (?,?,NULL)");
      $ins->bind_param("ii", $user_id, $song_id);
      $ins->execute();
      echo json_encode(["favorite"=>true, "target_key"=>null]);
    }
    break;

  default:
    echo json_encode(["error"=>"No valid action"]);
}
?>
