<?php
declare(strict_types=1);

error_reporting(E_ALL);
ini_set('display_errors', '0');

header("Content-Type: application/json; charset=UTF-8");
header("Cache-Control: no-store, no-cache, must-revalidate, max-age=0");
header("Pragma: no-cache");
header("Expires: 0");

require_once __DIR__ . '/auth_bootstrap.php';
require_once __DIR__ . '/runtime_config.php';
require_once __DIR__ . '/translation_runtime.php';

function out($arr, $code = 200){
  http_response_code($code);
  echo json_encode($arr, JSON_UNESCAPED_UNICODE);
  exit;
}

$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

$publicActions = ['get_public_setlist', 'get_setlist_song_nav', 'get_setlist_items'];
$lang = wp_translation_requested_lang();

if (empty($_SESSION['user_id']) && !in_array($action, $publicActions, true)) {
  out(["error" => "Unauthorized"], 401);
}

try {
  $pdo = wp_runtime_open_pdo();
  $pdo->exec("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci");
} catch (Exception $e) {
  out(["error" => "DB connection failed"], 500);
}

$uid = !empty($_SESSION['user_id']) ? (int)$_SESSION['user_id'] : 0;

// Release session lock early for read operations to avoid blocking concurrent requests
if ($method === 'GET' || in_array($action, [
  'get_setlists', 'get_setlist_items', 'get_setlist_team', 'get_public_setlist',
  'get_setlist_song_nav', 'export_txt', 'export_pdf', 'get_access_list',
  'get_team_members', 'search_users', 'search_songs'
], true)) {
  session_write_close();
}

function readJson(){
  $raw = file_get_contents("php://input");
  $d = json_decode($raw, true);
  return is_array($d) ? $d : [];
}

function normalizeNullable($value){
  $v = trim((string)$value);
  return $v === '' ? null : $v;
}

function normalizeDateOrNull($value): ?string {
  $v = trim((string)$value);
  if ($v === '') return null;
  $v = substr($v, 0, 10);
  if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $v)) return null;
  return $v;
}

function normalizeServiceDateRange($startRaw, $endRaw): array {
  $start = normalizeDateOrNull($startRaw);
  $end = normalizeDateOrNull($endRaw);
  if ($start === null && $end !== null) {
    $start = $end;
    $end = null;
  }
  if ($start !== null && $end !== null) {
    if ($end === $start) {
      $end = null;
    } elseif ($end < $start) {
      $tmp = $start;
      $start = $end;
      $end = $tmp;
    }
  }
  return [$start, $end];
}

function requireSetlistOwner(PDO $pdo, int $setlistId, int $uid){
  $st = $pdo->prepare("SELECT * FROM setlists WHERE id=? LIMIT 1");
  $st->execute([$setlistId]);
  $row = $st->fetch(PDO::FETCH_ASSOC);
  if (!$row) {
    out(["error" => "Setlist not found"], 404);
  }
  
  if ((int)$row['user_id'] === $uid) {
      return $row;
  }
  
  $team_id = !empty($row['team_id']) ? (int)$row['team_id'] : 0;
  if ($team_id) {
      $stTeam = $pdo->prepare("SELECT * FROM team_members WHERE team_id = ? AND user_id = ? AND status = 'active' LIMIT 1");
      $stTeam->execute([$team_id, $uid]);
      $member = $stTeam->fetch(PDO::FETCH_ASSOC);
      if ($member && in_array($member['role'], ['owner', 'admin'])) {
          return $row;
      }
  }
  
  out(["error" => "Setlist not found"], 404);
}

function ensureSetlistAccessTable(PDO $pdo): void {
  static $done = false;
  if ($done) return;
  $done = true;

  $lockFile = __DIR__ . '/data/.setlist_access_schema_v3.lock';
  if (is_file($lockFile)) return;

  try {
    $pdo->exec("
      CREATE TABLE IF NOT EXISTS setlist_user_access (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        setlist_id INT UNSIGNED NOT NULL,
        owner_user_id INT UNSIGNED NOT NULL,
        grantee_user_id INT UNSIGNED NOT NULL,
        grantee_email VARCHAR(190) NULL,
        expires_at DATETIME NULL,
        revoked_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uniq_setlist_grantee (setlist_id, grantee_user_id),
        KEY idx_grantee_active (grantee_user_id, revoked_at, expires_at),
        KEY idx_owner (owner_user_id),
        KEY idx_setlist (setlist_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");
    
    try {
      $pdo->exec("ALTER TABLE setlist_user_access ADD COLUMN can_edit TINYINT(1) DEFAULT 0");
    } catch (Throwable $e) {}
    
    try {
      $pdo->exec("ALTER TABLE setlist_user_access MODIFY expires_at DATETIME NULL");
    } catch (Throwable $e) {}

    try {
      $pdo->exec("ALTER TABLE setlists ADD COLUMN views_count INT UNSIGNED NOT NULL DEFAULT 0");
    } catch (Throwable $e) {}

    $pdo->exec("
      CREATE TABLE IF NOT EXISTS setlist_saves (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        setlist_id INT UNSIGNED NOT NULL,
        user_id INT UNSIGNED NOT NULL,
        saved_setlist_id INT UNSIGNED NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY idx_setlist (setlist_id),
        KEY idx_user (user_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    @file_put_contents($lockFile, '1');
  } catch (Throwable $e) {}
}

function trackSetlistView(PDO $pdo, int $setlistId, int $currentUid, int $ownerUid): void {
  if ($setlistId <= 0) return;
  if ($currentUid > 0 && $currentUid === $ownerUid) return;

  if (session_status() === PHP_SESSION_ACTIVE) {
    if (!isset($_SESSION['viewed_setlists']) || !is_array($_SESSION['viewed_setlists'])) {
      $_SESSION['viewed_setlists'] = [];
    }
    $lastViewed = (int)($_SESSION['viewed_setlists'][$setlistId] ?? 0);
    if (time() - $lastViewed > 300) {
      $_SESSION['viewed_setlists'][$setlistId] = time();
      try {
        $st = $pdo->prepare("UPDATE setlists SET views_count = views_count + 1 WHERE id = ?");
        $st->execute([$setlistId]);
      } catch (Throwable $e) {}
    }
  } else {
    $cookieKey = 'wp_vset_' . $setlistId;
    if (empty($_COOKIE[$cookieKey])) {
      @setcookie($cookieKey, (string)time(), time() + 300, '/');
      try {
        $st = $pdo->prepare("UPDATE setlists SET views_count = views_count + 1 WHERE id = ?");
        $st->execute([$setlistId]);
      } catch (Throwable $e) {}
    }
  }
}

function decorateSetlistAccess(array $row, string $role, bool $canEdit, ?array $access = null): array {
  $row['access_role'] = $role;
  $row['can_edit'] = $canEdit ? 1 : 0;
  $row['access_expires_at'] = $access['expires_at'] ?? ($row['access_expires_at'] ?? null);
  $row['access_id'] = isset($access['id']) ? (int)$access['id'] : (isset($row['access_id']) ? (int)$row['access_id'] : null);
  return $row;
}

function requireSetlistReadable(PDO $pdo, int $setlistId, int $uid): array {
  $st = $pdo->prepare("
    SELECT s.*, NULL AS owner_name, NULL AS owner_email
    FROM setlists s
    WHERE s.id=? AND s.user_id=?
    LIMIT 1
  ");
  $st->execute([$setlistId, $uid]);
  $row = $st->fetch(PDO::FETCH_ASSOC);
  if ($row) {
    return decorateSetlistAccess($row, 'owner', true);
  }

  $st = $pdo->prepare("
    SELECT s.*, a.id AS access_id, a.expires_at AS access_expires_at, a.can_edit,
           u.name AS owner_name, u.email AS owner_email
    FROM setlist_user_access a
    JOIN setlists s ON s.id = a.setlist_id
    LEFT JOIN users u ON u.id = s.user_id
    WHERE a.setlist_id = ?
      AND a.grantee_user_id = ?
      AND a.revoked_at IS NULL
      AND (a.expires_at IS NULL OR a.expires_at > NOW())
      AND s.status = 'active'
    LIMIT 1
  ");
  $st->execute([$setlistId, $uid]);
  $row = $st->fetch(PDO::FETCH_ASSOC);
  if ($row) {
    return decorateSetlistAccess($row, 'shared', (bool)$row['can_edit'], [
      'id' => $row['access_id'] ?? null,
      'expires_at' => $row['access_expires_at'] ?? null,
    ]);
  }

  // Check Team Access (Groups)
  $st = $pdo->prepare("
    SELECT s.*, u.name AS owner_name, u.email AS owner_email, m.role AS team_role
    FROM setlists s
    JOIN team_members m ON m.team_id = s.team_id
    LEFT JOIN users u ON u.id = s.user_id
    WHERE s.id = ? AND m.user_id = ? AND s.status = 'active'
    LIMIT 1
  ");
  $st->execute([$setlistId, $uid]);
  $row = $st->fetch(PDO::FETCH_ASSOC);
  if ($row) {
    $canEdit = ($row['team_role'] === 'owner' || $row['team_role'] === 'admin');
    $decorated = decorateSetlistAccess($row, 'team', $canEdit);
    $decorated['team_role'] = $row['team_role'];
    return $decorated;
  }

  // Check Setlist Assignment Team Access
  $st = $pdo->prepare("
    SELECT s.*, u.name AS owner_name, u.email AS owner_email, a.role_name AS team_role
    FROM setlists s
    JOIN setlist_assignments a ON a.setlist_id = s.id
    LEFT JOIN users u ON u.id = s.user_id
    WHERE s.id = ? AND a.user_id = ? AND (s.status = 'active' OR s.status IS NULL OR s.status = '' OR s.status = 'draft')
    LIMIT 1
  ");
  $st->execute([$setlistId, $uid]);
  $row = $st->fetch(PDO::FETCH_ASSOC);
  if ($row) {
    $canEdit = ($row['team_role'] === 'Առաջնորդ');
    $decorated = decorateSetlistAccess($row, 'team', $canEdit);
    $decorated['team_role'] = $row['team_role'];
    return $decorated;
  }

  $st = $pdo->prepare("
    SELECT s.*, u.name AS owner_name, u.email AS owner_email
    FROM setlists s
    LEFT JOIN users u ON u.id = s.user_id
    WHERE s.id = ? AND (s.status = 'active' OR s.status IS NULL OR s.status = '' OR s.status = 'draft')
    LIMIT 1
  ");
  $st->execute([$setlistId]);
  $row = $st->fetch(PDO::FETCH_ASSOC);
  if ($row) {
    return decorateSetlistAccess($row, 'shared', false);
  }

  out(["error" => "Setlist not found"], 404);
}

function requireSetlistEditable(PDO $pdo, int $setlistId, int $uid): array {
  $setlist = requireSetlistReadable($pdo, $setlistId, $uid);
  if (empty($setlist['can_edit'])) {
    out(["error" => "Edit permission required"], 403);
  }
  return $setlist;
}

function findUserByEmail(PDO $pdo, string $email): ?array {
  $st = $pdo->prepare("SELECT id, name, email FROM users WHERE LOWER(email)=LOWER(?) LIMIT 1");
  $st->execute([$email]);
  $row = $st->fetch(PDO::FETCH_ASSOC);
  return $row ?: null;
}

ensureSetlistAccessTable($pdo);

function ensureTeamArchitectureUpdates(PDO $pdo): void {
  static $done = false;
  if ($done) return;
  $done = true;

  $lockFile = __DIR__ . '/data/.setlist_team_schema_v3.lock';
  if (is_file($lockFile)) return;

  try {
    // Add team_id to setlists
    try {
        $pdo->exec("ALTER TABLE setlists ADD COLUMN team_id INT UNSIGNED NULL DEFAULT NULL AFTER user_id");
    } catch (Throwable $e) {}
    
    // Add team_id to songs
    try {
        $pdo->exec("ALTER TABLE songs ADD COLUMN team_id INT UNSIGNED NULL DEFAULT NULL AFTER id");
    } catch (Throwable $e) {}
    // Add setlist_id to chats for team group chats
    try {
        $pdo->exec("ALTER TABLE chats ADD COLUMN setlist_id INT UNSIGNED NULL DEFAULT NULL");
        $pdo->exec("ALTER TABLE chats ADD INDEX idx_chats_setlist (setlist_id)");
    } catch (Throwable $e) {}

    @file_put_contents($lockFile, '1');
  } catch (Throwable $e) {}
}
ensureTeamArchitectureUpdates($pdo);

function ensureSetlistDateRangeColumn(PDO $pdo): void {
  static $done = false;
  if ($done) return;
  $done = true;

  $lockFile = __DIR__ . '/data/.setlist_date_end_v1.lock';
  if (is_file($lockFile)) return;

  try {
    try {
      $pdo->exec("ALTER TABLE setlists ADD COLUMN service_date_end DATE NULL DEFAULT NULL AFTER service_date");
    } catch (Throwable $e) {}
    @file_put_contents($lockFile, '1');
  } catch (Throwable $e) {}
}
ensureSetlistDateRangeColumn($pdo);

/* CREATE SETLIST */
if ($action === 'create_setlist' && $method === 'POST') {
    try {
        $d = readJson();
        $name = trim($d['name'] ?? '');
        $team_id = !empty($d['team_id']) ? (int)$d['team_id'] : null;

        if ($name === '') {
            out(["error" => "Name required"], 400);
        }

        [$service_date, $service_date_end] = normalizeServiceDateRange($d['service_date'] ?? '', $d['service_date_end'] ?? '');
        $description = normalizeNullable($d['description'] ?? '');

        $st = $pdo->prepare("INSERT INTO setlists (user_id, team_id, name, service_date, service_date_end, description) VALUES (?, ?, ?, ?, ?, ?)");
        $st->execute([$uid, $team_id, $name, $service_date, $service_date_end, $description]);

        out([
            "ok" => true,
            "id" => (int)$pdo->lastInsertId()
        ]);
    } catch (Throwable $e) {
        out([
            "error" => $e->getMessage()
        ], 500);
    }
}

/* GET SETLISTS */
if ($action === 'get_setlists' && $method === 'GET') {
  try {
    $status = trim((string)($_GET['status'] ?? ''));

    if ($status !== '' && !in_array($status, ['active', 'archived'], true)) {
      out(["error" => "Invalid status"], 400);
    }

    if ($status !== '') {
      $st = $pdo->prepare("
        SELECT s.*,
          NULL AS access_id,
          NULL AS access_expires_at,
          NULL AS owner_name,
          NULL AS owner_email,
          CASE
            WHEN s.team_id IS NOT NULL AND s.team_id > 0 THEN 'team'
            WHEN (SELECT COUNT(*) FROM setlist_assignments a WHERE a.setlist_id = s.id) > 0 THEN 'team'
            ELSE 'owner'
          END AS access_role,
          1 AS is_owner,
          1 AS can_edit,
          (SELECT COUNT(*) FROM setlist_items i WHERE i.setlist_id = s.id) AS items_count,
          COALESCE(
            t.name,
            CASE 
              WHEN (SELECT COUNT(*) FROM setlist_assignments a WHERE a.setlist_id = s.id) > 0 
              THEN CONCAT('Թիմ (', (SELECT COUNT(*) FROM setlist_assignments a WHERE a.setlist_id = s.id), ')')
              ELSE NULL
            END
          ) AS team_name
        FROM setlists s
        LEFT JOIN teams t ON t.id = s.team_id
        WHERE s.user_id = ? AND s.status = ?
        ORDER BY s.updated_at DESC, s.id DESC
      ");
      $st->execute([$uid, $status]);
      $rows = $st->fetchAll(PDO::FETCH_ASSOC);
    } else {
      $st = $pdo->prepare("
        SELECT s.*,
          NULL AS access_id,
          NULL AS access_expires_at,
          NULL AS owner_name,
          NULL AS owner_email,
          CASE
            WHEN s.team_id IS NOT NULL AND s.team_id > 0 THEN 'team'
            WHEN (SELECT COUNT(*) FROM setlist_assignments a WHERE a.setlist_id = s.id) > 0 THEN 'team'
            ELSE 'owner'
          END AS access_role,
          1 AS is_owner,
          1 AS can_edit,
          (SELECT COUNT(*) FROM setlist_items i WHERE i.setlist_id = s.id) AS items_count,
          COALESCE(
            t.name,
            CASE 
              WHEN (SELECT COUNT(*) FROM setlist_assignments a WHERE a.setlist_id = s.id) > 0 
              THEN CONCAT('Թիմ (', (SELECT COUNT(*) FROM setlist_assignments a WHERE a.setlist_id = s.id), ' անդամ)')
              ELSE NULL
            END
          ) AS team_name
        FROM setlists s
        LEFT JOIN teams t ON t.id = s.team_id
        WHERE s.user_id = ? AND (s.status = 'active' OR s.status IS NULL)
      ");
      $st->execute([$uid]);
      $rows = $st->fetchAll(PDO::FETCH_ASSOC);

      try {
        $sharedSt = $pdo->prepare("
          SELECT s.*,
            a.id AS access_id,
            a.expires_at AS access_expires_at,
            u.name AS owner_name,
            u.email AS owner_email,
            'shared' AS access_role,
            a.can_edit AS can_edit,
            (SELECT COUNT(*) FROM setlist_items i WHERE i.setlist_id = s.id) AS items_count
          FROM setlist_user_access a
          JOIN setlists s ON s.id = a.setlist_id
          LEFT JOIN users u ON u.id = s.user_id
          WHERE a.grantee_user_id = ?
            AND s.user_id != ?
            AND a.revoked_at IS NULL
            AND (a.expires_at IS NULL OR a.expires_at > NOW())
            AND s.status = 'active'
        ");
        $sharedSt->execute([$uid, $uid]);
        $rows = array_merge($rows, $sharedSt->fetchAll(PDO::FETCH_ASSOC));
      } catch (PDOException $e) {
      }

      try {
        $teamSt = $pdo->prepare("
          SELECT s.*,
            NULL AS access_id,
            NULL AS access_expires_at,
            u.name AS owner_name,
            u.email AS owner_email,
            'team' AS access_role,
            IF(m.role IN ('owner','admin'), 1, 0) AS can_edit,
            (SELECT COUNT(*) FROM setlist_items i WHERE i.setlist_id = s.id) AS items_count,
            t.name AS team_name
          FROM setlists s
          JOIN team_members m ON m.team_id = s.team_id
          LEFT JOIN teams t ON t.id = s.team_id
          LEFT JOIN users u ON u.id = s.user_id
          WHERE m.user_id = ? AND s.user_id != ? AND s.status = 'active'
        ");
        $teamSt->execute([$uid, $uid]);
        $rows = array_merge($rows, $teamSt->fetchAll(PDO::FETCH_ASSOC));
      } catch (PDOException $e) {
      }

      try {
        $asgnTeamSt = $pdo->prepare("
          SELECT s.*,
            NULL AS access_id,
            NULL AS access_expires_at,
            u.name AS owner_name,
            u.email AS owner_email,
            'team' AS access_role,
            IF(a.role_name = 'Առաջնորդ', 1, 0) AS can_edit,
            (SELECT COUNT(*) FROM setlist_items i WHERE i.setlist_id = s.id) AS items_count,
            a.role_name AS team_role,
            CONCAT('Թիմ (', COALESCE(NULLIF(a.role_name, ''), 'Անդամ'), ')') AS team_name
          FROM setlists s
          JOIN setlist_assignments a ON a.setlist_id = s.id
          LEFT JOIN users u ON u.id = s.user_id
          WHERE a.user_id = ? AND s.user_id != ? AND s.status = 'active'
        ");
        $asgnTeamSt->execute([$uid, $uid]);
        $rows = array_merge($rows, $asgnTeamSt->fetchAll(PDO::FETCH_ASSOC));
      } catch (PDOException $e) {
      }

      // Filter out any duplicate personal copy created earlier when saving a shared setlist
      try {
        $stDupSaves = $pdo->prepare("
          SELECT saved_setlist_id FROM setlist_saves
          WHERE user_id = ? AND saved_setlist_id IS NOT NULL AND saved_setlist_id != setlist_id
        ");
        $stDupSaves->execute([$uid]);
        $dupSavedIds = $stDupSaves->fetchAll(PDO::FETCH_COLUMN);
        if (!empty($dupSavedIds)) {
          $dupMap = array_flip(array_map('intval', $dupSavedIds));
          $rows = array_values(array_filter($rows, static function($r) use ($dupMap) {
            return !isset($dupMap[(int)$r['id']]);
          }));
        }
      } catch (Throwable $e) {}

      // Deduplicate rows by setlist ID
      $seenIds = [];
      $uniqueRows = [];
      foreach ($rows as $rowItem) {
        $sid = (int)$rowItem['id'];
        if (!isset($seenIds[$sid])) {
          $seenIds[$sid] = true;
          $uniqueRows[] = $rowItem;
        }
      }
      $rows = $uniqueRows;
    }

    usort($rows, static function($a, $b) {
      $aRole = $a['access_role'] ?? 'owner';
      $bRole = $b['access_role'] ?? 'owner';
      $roleOrder = ['owner' => 0, 'team' => 1, 'shared' => 2];
      
      $aScore = $roleOrder[$aRole] ?? 99;
      $bScore = $roleOrder[$bRole] ?? 99;

      if ($aScore !== $bScore) {
        return $aScore <=> $bScore;
      }
      return $b['id'] <=> $a['id'];
    });

    foreach ($rows as &$r) {
      $r['id'] = (int)$r['id'];
      $r['user_id'] = (int)$r['user_id'];
      $r['items_count'] = (int)$r['items_count'];
      $r['access_id'] = $r['access_id'] !== null ? (int)$r['access_id'] : null;
      $r['can_edit'] = (int)($r['can_edit'] ?? 0);
      $r['is_owner'] = (int)($r['user_id'] === $uid ? 1 : 0);
    }
    unset($r);

    $rows = wp_translation_translate_rows($rows, [
      'name' => 'setlists.list.name',
      'description' => 'setlists.list.description',
      'service_type' => 'setlists.list.service_type',
    ], $lang);

    out($rows);
  } catch (Throwable $e) {
    out(["error" => "SQL Error in get_setlists: " . $e->getMessage()], 500);
  }
}

/* GET SINGLE SETLIST */
if ($action === 'get_setlist' && $method === 'GET') {
  $setlist_id = (int)($_GET['setlist_id'] ?? 0);
  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);

  $setlist = requireSetlistReadable($pdo, $setlist_id, $uid);
  $setlist['id'] = (int)$setlist['id'];
  $setlist['user_id'] = (int)$setlist['user_id'];
  $setlist['can_edit'] = (int)($setlist['can_edit'] ?? 0);
  $setlist = wp_translation_translate_row($setlist, [
    'name' => 'setlists.single.name',
    'description' => 'setlists.single.description',
    'service_type' => 'setlists.single.service_type',
  ], $lang);

  out($setlist);
}

/* LIST USER ACCESS FOR SETLIST */
if ($action === 'list_setlist_access' && $method === 'GET') {
  $setlist_id = (int)($_GET['setlist_id'] ?? 0);
  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);

  requireSetlistOwner($pdo, $setlist_id, $uid);

  $st = $pdo->prepare("
    SELECT a.id, a.setlist_id, a.grantee_user_id, a.grantee_email, a.expires_at,
           a.revoked_at, a.created_at, a.updated_at, a.can_edit,
           u.name AS grantee_name, u.email AS user_email
    FROM setlist_user_access a
    LEFT JOIN users u ON u.id = a.grantee_user_id
    WHERE a.setlist_id = ?
    ORDER BY
      CASE
        WHEN a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > NOW()) THEN 0
        WHEN a.revoked_at IS NULL THEN 1
        ELSE 2
      END,
      a.expires_at ASC,
      a.created_at DESC
  ");
  $st->execute([$setlist_id]);
  $rows = $st->fetchAll(PDO::FETCH_ASSOC);

  $now = time();
  foreach ($rows as &$r) {
    $r['id'] = (int)$r['id'];
    $r['setlist_id'] = (int)$r['setlist_id'];
    $r['grantee_user_id'] = (int)$r['grantee_user_id'];
    $r['can_edit'] = (bool)$r['can_edit'];
    $expiresTs = $r['expires_at'] ? strtotime((string)$r['expires_at']) : 0;
    $r['status'] = $r['revoked_at'] ? 'revoked' : (($r['expires_at'] === null || $expiresTs > $now) ? 'active' : 'expired');
    $r['email'] = $r['user_email'] ?: $r['grantee_email'];
  }
  unset($r);

  out($rows);
}

/* GRANT USER ACCESS TO SETLIST */
if ($action === 'grant_setlist_access' && $method === 'POST') {
  $d = readJson();
  $setlist_id = (int)($d['setlist_id'] ?? 0);
  $email = trim((string)($d['email'] ?? ''));
  $expiresRaw = trim((string)($d['expires_at'] ?? ''));

  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);
  if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) out(["error" => "Invalid email"], 400);
  if ($expiresRaw === '') out(["error" => "Expiration required"], 400);

  requireSetlistOwner($pdo, $setlist_id, $uid);
  $user = findUserByEmail($pdo, $email);
  if (!$user) out(["error" => "User not found"], 404);

  $granteeId = (int)$user['id'];
  if ($granteeId === $uid) out(["error" => "Cannot grant access to yourself"], 400);

  try {
    $expires = new DateTimeImmutable($expiresRaw);
  } catch (Throwable $e) {
    out(["error" => "Invalid expiration"], 400);
  }

  if ($expires->getTimestamp() <= time()) {
    out(["error" => "Expiration must be in the future"], 400);
  }

  $expiresSql = $expires->format('Y-m-d H:i:s');
  $st = $pdo->prepare("
    INSERT INTO setlist_user_access
      (setlist_id, owner_user_id, grantee_user_id, grantee_email, expires_at, revoked_at)
    VALUES (?, ?, ?, ?, ?, NULL)
    ON DUPLICATE KEY UPDATE
      owner_user_id = ?,
      grantee_email = ?,
      expires_at = ?,
      revoked_at = NULL,
      updated_at = NOW()
  ");
  $emailToUse = $user['email'] ?: $email;
  $st->execute([
    $setlist_id, $uid, $granteeId, $emailToUse, $expiresSql,
    $uid, $emailToUse, $expiresSql
  ]);

  out([
    "ok" => true,
    "user" => [
      "id" => $granteeId,
      "name" => $user['name'] ?? '',
      "email" => $user['email'] ?? $email,
    ],
    "expires_at" => $expiresSql
  ]);
}

/* REVOKE / REMOVE USER ACCESS TO SETLIST */
if (($action === 'revoke_setlist_access' || $action === 'remove_co_user') && $method === 'POST') {
  $d = readJson();
  $setlist_id = (int)($d['setlist_id'] ?? 0);
  $access_id = (int)($d['access_id'] ?? 0);
  $grantee_user_id = (int)($d['grantee_user_id'] ?? $d['user_id'] ?? 0);
  $save_id = (int)($d['save_id'] ?? 0);

  if ($setlist_id <= 0 || ($access_id <= 0 && $grantee_user_id <= 0 && $save_id <= 0)) {
    out(["error" => "Invalid data"], 400);
  }
  requireSetlistOwner($pdo, $setlist_id, $uid);

  // If save_id was given, find grantee user_id from setlist_saves
  if ($save_id > 0 && $grantee_user_id <= 0) {
    try {
      $stS = $pdo->prepare("SELECT user_id FROM setlist_saves WHERE id = ? AND setlist_id = ?");
      $stS->execute([$save_id, $setlist_id]);
      $grantee_user_id = (int)$stS->fetchColumn();
    } catch (Throwable $e) {}
  }

  // If access_id was given, find grantee_user_id from setlist_user_access
  if ($access_id > 0 && $grantee_user_id <= 0) {
    try {
      $stA = $pdo->prepare("SELECT grantee_user_id FROM setlist_user_access WHERE id = ? AND setlist_id = ?");
      $stA->execute([$access_id, $setlist_id]);
      $grantee_user_id = (int)$stA->fetchColumn();
    } catch (Throwable $e) {}
  }

  if ($grantee_user_id > 0) {
    try {
      $pdo->prepare("DELETE FROM setlist_user_access WHERE setlist_id = ? AND grantee_user_id = ?")
          ->execute([$setlist_id, $grantee_user_id]);
    } catch (Throwable $e) {}

    try {
      $pdo->prepare("DELETE FROM setlist_saves WHERE setlist_id = ? AND user_id = ?")
          ->execute([$setlist_id, $grantee_user_id]);
    } catch (Throwable $e) {}

    // Clean up duplicate personal copies if any exist
    try {
      $stDups = $pdo->prepare("SELECT id FROM setlists WHERE user_id = ? AND (name LIKE ? OR name LIKE ?) AND id != ?");
      $stDups->execute([$grantee_user_id, '% (պահպանված)', '% (կրկնօրինակ)', $setlist_id]);
      $dIds = $stDups->fetchAll(PDO::FETCH_COLUMN);
      foreach ($dIds as $dId) {
        $pdo->prepare("DELETE FROM setlist_items WHERE setlist_id = ?")->execute([$dId]);
        $pdo->prepare("DELETE FROM setlists WHERE id = ? AND user_id = ?")->execute([$dId, $grantee_user_id]);
      }
    } catch (Throwable $e) {}
  }

  if ($access_id > 0) {
    try {
      $pdo->prepare("DELETE FROM setlist_user_access WHERE id = ? AND setlist_id = ?")
          ->execute([$access_id, $setlist_id]);
    } catch (Throwable $e) {}
  }

  if ($save_id > 0) {
    try {
      $pdo->prepare("DELETE FROM setlist_saves WHERE id = ? AND setlist_id = ?")
          ->execute([$save_id, $setlist_id]);
    } catch (Throwable $e) {}
  }

  out(["ok" => true]);
}

/* SET USER EDIT PERMISSION */
if ($action === 'set_user_edit_permission' && $method === 'POST') {
  $d = readJson();
  $setlist_id = (int)($d['setlist_id'] ?? 0);
  $access_id = (int)($d['access_id'] ?? 0);
  $grantee_user_id = (int)($d['grantee_user_id'] ?? 0);
  $can_edit = !empty($d['can_edit']) ? 1 : 0;

  if ($setlist_id <= 0 || ($access_id <= 0 && $grantee_user_id <= 0)) {
    out(["error" => "Invalid data"], 400);
  }
  requireSetlistOwner($pdo, $setlist_id, $uid);

  $updated = 0;
  if ($access_id > 0) {
    $st = $pdo->prepare("
      UPDATE setlist_user_access
      SET can_edit = ?, revoked_at = NULL, updated_at = NOW()
      WHERE id = ? AND setlist_id = ?
    ");
    $st->execute([$can_edit, $access_id, $setlist_id]);
    $updated = $st->rowCount();
  }

  if (!$updated && $grantee_user_id > 0) {
    $st = $pdo->prepare("
      UPDATE setlist_user_access
      SET can_edit = ?, revoked_at = NULL, updated_at = NOW()
      WHERE grantee_user_id = ? AND setlist_id = ?
    ");
    $st->execute([$can_edit, $grantee_user_id, $setlist_id]);
    $updated = $st->rowCount();
  }

  if (!$updated && $grantee_user_id > 0) {
    try {
      $stUser = $pdo->prepare("SELECT email FROM users WHERE id = ? LIMIT 1");
      $stUser->execute([$grantee_user_id]);
      $uEmail = $stUser->fetchColumn() ?: null;
      $ins = $pdo->prepare("
        INSERT INTO setlist_user_access (setlist_id, owner_user_id, grantee_user_id, grantee_email, can_edit, created_at)
        VALUES (?, ?, ?, ?, ?, NOW())
        ON DUPLICATE KEY UPDATE can_edit = VALUES(can_edit), revoked_at = NULL, updated_at = NOW()
      ");
      $ins->execute([$setlist_id, $uid, $grantee_user_id, $uEmail, $can_edit]);
    } catch (Throwable $e) {}
  }

  out(["ok" => true, "can_edit" => (bool)$can_edit]);
}

/* RENAME / UPDATE SETLIST */
if ($action === 'update_setlist' && $method === 'POST') {
  $d = readJson();

  $setlist_id = (int)($d['setlist_id'] ?? 0);
  $name = trim((string)($d['name'] ?? ''));
  $description = normalizeNullable($d['description'] ?? '');
  $hasEndDate = array_key_exists('service_date_end', $d);
  $service_date = normalizeDateOrNull($d['service_date'] ?? '');
  $service_type = normalizeNullable($d['service_type'] ?? '');

  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);
  if ($name === '') out(["error" => "Name required"], 400);
  if (mb_strlen($name) > 150) out(["error" => "Name too long"], 400);

  $existingSetlist = requireSetlistEditable($pdo, $setlist_id, $uid);

  if ($hasEndDate) {
    [$service_date, $service_date_end] = normalizeServiceDateRange($d['service_date'] ?? '', $d['service_date_end'] ?? '');
  } else {
    $service_date_end = $service_date !== null ? ($existingSetlist['service_date_end'] ?? null) : null;
  }

  $st = $pdo->prepare("
    UPDATE setlists
    SET name=?, description=?, service_date=?, service_date_end=?, service_type=?
    WHERE id=?
  ");
  $st->execute([$name, $description, $service_date, $service_date_end, $service_type, $setlist_id]);

  try {
    $pdo->prepare("UPDATE chats SET name = ? WHERE type = 'group' AND setlist_id = ?")->execute(["«{$name}» (Թիմ)", $setlist_id]);
  } catch (Throwable $chatUpdateErr) {}

  out(["ok" => true]);
}

/* DELETE OR REMOVE SETLIST */
if (($action === 'delete_setlist' || $action === 'leave_shared_setlist' || $action === 'remove_saved_setlist') && $method === 'POST') {
  $d = readJson();
  $setlist_id = (int)($d['setlist_id'] ?? 0);
  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);

  $st = $pdo->prepare("SELECT id, user_id FROM setlists WHERE id = ? LIMIT 1");
  $st->execute([$setlist_id]);
  $setlist = $st->fetch(PDO::FETCH_ASSOC);
  if (!$setlist) {
    out(["error" => "Setlist not found"], 404);
  }

  $isOwner = ((int)$setlist['user_id'] === $uid);

  if ($isOwner) {
    $pdo->beginTransaction();
    try {
      $st = $pdo->prepare("DELETE FROM setlist_items WHERE setlist_id=?");
      $st->execute([$setlist_id]);

      $pdo->prepare("DELETE FROM setlist_user_access WHERE setlist_id=?")->execute([$setlist_id]);
      $pdo->prepare("DELETE FROM setlist_saves WHERE setlist_id=?")->execute([$setlist_id]);

      $st = $pdo->prepare("DELETE FROM setlists WHERE id=? AND user_id=?");
      $st->execute([$setlist_id, $uid]);

      $pdo->commit();
      out(["ok" => true, "is_owner" => true]);
    } catch (Exception $e) {
      $pdo->rollBack();
      out(["error" => "Server error"], 500);
    }
  } else {
    // Non-owner co-user: remove from this user's account only
    $pdo->beginTransaction();
    try {
      $pdo->prepare("DELETE FROM setlist_user_access WHERE setlist_id=? AND grantee_user_id=?")
          ->execute([$setlist_id, $uid]);

      $pdo->prepare("DELETE FROM setlist_saves WHERE setlist_id=? AND user_id=?")
          ->execute([$setlist_id, $uid]);

      // Clean up duplicate personal copies if any exist
      try {
        $stDups = $pdo->prepare("SELECT id FROM setlists WHERE user_id = ? AND (name LIKE ? OR name LIKE ?) AND id != ?");
        $stDups->execute([$uid, '% (պահպանված)', '% (կրկնօրինակ)', $setlist_id]);
        $dIds = $stDups->fetchAll(PDO::FETCH_COLUMN);
        foreach ($dIds as $dId) {
          $pdo->prepare("DELETE FROM setlist_items WHERE setlist_id = ?")->execute([$dId]);
          $pdo->prepare("DELETE FROM setlists WHERE id = ? AND user_id = ?")->execute([$dId, $uid]);
        }
      } catch (Throwable $e) {}

      $pdo->commit();
      out(["ok" => true, "is_owner" => false]);
    } catch (Exception $e) {
      $pdo->rollBack();
      out(["error" => "Server error"], 500);
    }
  }
}

/* ARCHIVE SETLIST */
if ($action === 'archive_setlist' && $method === 'POST') {
  $d = readJson();
  $setlist_id = (int)($d['setlist_id'] ?? 0);
  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);

  requireSetlistOwner($pdo, $setlist_id, $uid);

  $st = $pdo->prepare("UPDATE setlists SET status='archived' WHERE id=? AND user_id=?");
  $st->execute([$setlist_id, $uid]);

  out(["ok" => true]);
}

/* UNARCHIVE SETLIST */
if ($action === 'unarchive_setlist' && $method === 'POST') {
  $d = readJson();
  $setlist_id = (int)($d['setlist_id'] ?? 0);
  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);

  requireSetlistOwner($pdo, $setlist_id, $uid);

  $st = $pdo->prepare("UPDATE setlists SET status='active' WHERE id=? AND user_id=?");
  $st->execute([$setlist_id, $uid]);

  out(["ok" => true]);
}

/* SAVE SHARED SETLIST (JOIN AS CO-USER WITHOUT DUPLICATING) */
if ($action === 'save_shared_setlist' && $method === 'POST') {
  $d = readJson();
  $setlist_id = (int)($d['setlist_id'] ?? 0);
  $token = trim((string)($d['token'] ?? ''));

  if ($setlist_id <= 0 && $token === '') {
    out(["error" => "Invalid setlist_id or token"], 400);
  }

  $setlist = null;
  if ($token !== '') {
    $st = $pdo->prepare("SELECT * FROM setlists WHERE share_token = ? LIMIT 1");
    $st->execute([$token]);
    $setlist = $st->fetch(PDO::FETCH_ASSOC);

    if (!$setlist && ctype_digit($token)) {
      $st = $pdo->prepare("SELECT * FROM setlists WHERE id = ? AND (status = 'active' OR status IS NULL) LIMIT 1");
      $st->execute([(int)$token]);
      $setlist = $st->fetch(PDO::FETCH_ASSOC);
    }
  }

  if (!$setlist && $setlist_id > 0) {
    $st = $pdo->prepare("SELECT * FROM setlists WHERE id = ? AND (status = 'active' OR status IS NULL) LIMIT 1");
    $st->execute([$setlist_id]);
    $setlist = $st->fetch(PDO::FETCH_ASSOC);
  }

  if (!$setlist) {
    out(["error" => "Setlist not found"], 404);
  }

  $targetId = (int)$setlist['id'];
  $ownerId = (int)$setlist['user_id'];

  if ($uid > 0 && $uid === $ownerId) {
    out(["ok" => true, "id" => $targetId, "is_owner" => true]);
  }

  if ($uid > 0) {
    $stUser = $pdo->prepare("SELECT email FROM users WHERE id = ? LIMIT 1");
    $stUser->execute([$uid]);
    $uEmail = $stUser->fetchColumn() ?: null;

    $insAccess = $pdo->prepare("
      INSERT INTO setlist_user_access (setlist_id, owner_user_id, grantee_user_id, grantee_email, can_edit, created_at)
      VALUES (?, ?, ?, ?, 0, NOW())
      ON DUPLICATE KEY UPDATE updated_at = NOW(), revoked_at = NULL
    ");
    $insAccess->execute([$targetId, $ownerId, $uid, $uEmail]);

    $stSCheck = $pdo->prepare("SELECT id FROM setlist_saves WHERE setlist_id = ? AND user_id = ? LIMIT 1");
    $stSCheck->execute([$targetId, $uid]);
    if (!$stSCheck->fetchColumn()) {
      $insSave = $pdo->prepare("
        INSERT INTO setlist_saves (setlist_id, user_id, saved_setlist_id, created_at)
        VALUES (?, ?, ?, NOW())
      ");
      $insSave->execute([$targetId, $uid, $targetId]);
    } else {
      $updSave = $pdo->prepare("UPDATE setlist_saves SET saved_setlist_id = ? WHERE setlist_id = ? AND user_id = ?");
      $updSave->execute([$targetId, $targetId, $uid]);
    }

    // Clean up any accidental duplicate personal copy created earlier for this user from this setlist
    try {
      $findSavedDups = $pdo->prepare("
        SELECT saved_setlist_id FROM setlist_saves
        WHERE setlist_id = ? AND user_id = ? AND saved_setlist_id IS NOT NULL AND saved_setlist_id != ?
      ");
      $findSavedDups->execute([$targetId, $uid, $targetId]);
      $savedDupIds = $findSavedDups->fetchAll(PDO::FETCH_COLUMN);
      foreach ($savedDupIds as $sDupId) {
        if ($sDupId && (int)$sDupId !== $targetId) {
          $pdo->prepare("DELETE FROM setlist_items WHERE setlist_id = ?")->execute([$sDupId]);
          $pdo->prepare("DELETE FROM setlists WHERE id = ? AND user_id = ?")->execute([$sDupId, $uid]);
        }
      }

      $findNameDups = $pdo->prepare("
        SELECT id FROM setlists
        WHERE user_id = ? AND status = 'active'
          AND (name = ? OR name = ?)
          AND id != ?
      ");
      $findNameDups->execute([
        $uid,
        $setlist['name'] . ' (պահպանված)',
        $setlist['name'] . ' (կրկնօրինակ)',
        $targetId
      ]);
      $nameDupIds = $findNameDups->fetchAll(PDO::FETCH_COLUMN);
      foreach ($nameDupIds as $nDupId) {
        $pdo->prepare("DELETE FROM setlist_items WHERE setlist_id = ?")->execute([$nDupId]);
        $pdo->prepare("DELETE FROM setlists WHERE id = ? AND user_id = ?")->execute([$nDupId, $uid]);
      }
    } catch (Throwable $e) {}
  }

  out(["ok" => true, "id" => $targetId, "name" => $setlist['name']]);
}

/* DUPLICATE SETLIST */
if ($action === 'duplicate_setlist' && $method === 'POST') {
  $d = readJson();
  $setlist_id = (int)($d['setlist_id'] ?? 0);
  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);

  $pdo->beginTransaction();
  try {
    $src = requireSetlistReadable($pdo, $setlist_id, $uid);

    $isOwner = ((int)$src['user_id'] === (int)$uid);
    $defaultSuffix = $isOwner ? ' (կրկնօրինակ)' : ' (պահպանված)';
    $newName = !empty($d['name']) ? trim((string)$d['name']) : ($src['name'] . $defaultSuffix);

    $ins = $pdo->prepare("
      INSERT INTO setlists (user_id, name, description, service_date, service_date_end, service_type, status)
      VALUES (?, ?, ?, ?, ?, ?, 'active')
    ");
    $ins->execute([
      $uid,
      $newName,
      $src['description'],
      $src['service_date'],
      $src['service_date_end'] ?? null,
      $src['service_type']
    ]);

    $newSetlistId = (int)$pdo->lastInsertId();

    $items = $pdo->prepare("SELECT * FROM setlist_items WHERE setlist_id=? ORDER BY position ASC, id ASC");
    $items->execute([$setlist_id]);

    $insItem = $pdo->prepare("
      INSERT INTO setlist_items
      (setlist_id, item_type, song_id, title, position, target_key, notes, capo, is_required, bpm, duration)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ");

    while ($row = $items->fetch(PDO::FETCH_ASSOC)) {
      $insItem->execute([
        $newSetlistId,
        $row['item_type'],
        $row['song_id'],
        $row['title'],
        $row['position'],
        $row['target_key'],
        $row['notes'],
        $row['capo'],
        $row['is_required'],
        $row['bpm'] ?? null,
        $row['duration'] ?? null
      ]);
    }

    if (!$isOwner) {
      $insSave = $pdo->prepare("
        INSERT INTO setlist_saves (setlist_id, user_id, saved_setlist_id, created_at)
        VALUES (?, ?, ?, NOW())
      ");
      $insSave->execute([(int)$src['id'], $uid, $newSetlistId]);
    }

    $pdo->commit();
    out(["ok" => true, "id" => $newSetlistId]);
  } catch (Exception $e) {
    $pdo->rollBack();
    out(["error" => "Server error: " . $e->getMessage()], 500);
  }
}

/* GET SETLIST ITEMS */
if ($action === 'get_setlist_items' && $method === 'GET') {
  $setlist_id = (int)($_GET['setlist_id'] ?? 0);
  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);

  $setlist = requireSetlistReadable($pdo, $setlist_id, $uid);
  trackSetlistView($pdo, $setlist_id, $uid, (int)$setlist['user_id']);

  $isOwner = ((int)$setlist['user_id'] === $uid && $uid > 0);

  $viewsCount = 0;
  $savedByUsers = [];
  if ($isOwner) {
    $viewsSt = $pdo->prepare("SELECT views_count FROM setlists WHERE id = ? LIMIT 1");
    $viewsSt->execute([$setlist_id]);
    $viewsCount = (int)($viewsSt->fetchColumn() ?: 0);

    try {
      $savedByStmt = $pdo->prepare("
        SELECT s.id AS save_id, s.user_id, s.created_at, u.name AS user_name, u.email AS user_email
        FROM setlist_saves s
        JOIN users u ON u.id = s.user_id
        WHERE s.setlist_id = ?
        ORDER BY s.id DESC
      ");
      $savedByStmt->execute([$setlist_id]);
      $rawSaved = $savedByStmt->fetchAll(PDO::FETCH_ASSOC);
      foreach ($rawSaved as $rs) {
        $savedByUsers[] = [
          'id' => (int)$rs['save_id'],
          'save_id' => (int)$rs['save_id'],
          'user_id' => (int)$rs['user_id'],
          'user_name' => $rs['user_name'] ?: 'User #' . $rs['user_id'],
          'user_email' => $rs['user_email'] ?: '',
          'created_at' => $rs['created_at']
        ];
      }
    } catch (Throwable $e) {}

    $collaborators = [];
    try {
      $collabStmt = $pdo->prepare("
        SELECT a.id, a.grantee_user_id, a.can_edit, a.created_at, a.updated_at,
               u.name AS user_name, u.email AS user_email
        FROM setlist_user_access a
        JOIN users u ON u.id = a.grantee_user_id
        WHERE a.setlist_id = ? AND a.revoked_at IS NULL
        ORDER BY a.created_at DESC
      ");
      $collabStmt->execute([$setlist_id]);
      $rawCollab = $collabStmt->fetchAll(PDO::FETCH_ASSOC);
      foreach ($rawCollab as $rc) {
        $collaborators[] = [
          'id' => (int)$rc['id'],
          'user_id' => (int)$rc['grantee_user_id'],
          'user_name' => $rc['user_name'] ?: 'User #' . $rc['grantee_user_id'],
          'user_email' => $rc['user_email'] ?: '',
          'can_edit' => (bool)$rc['can_edit'],
          'created_at' => $rc['created_at']
        ];
      }
    } catch (Throwable $e) {}
  }

  $st = $pdo->prepare("
    SELECT i.*,
           s.title AS song_title,
           s.artist AS song_artist,
           s.song_key AS original_key,
           s.bpm AS original_bpm,
           s.tags AS song_tags,
           s.chords AS chords,
           s.lyrics AS lyrics
    FROM setlist_items i
    LEFT JOIN songs s ON s.id = i.song_id
    WHERE i.setlist_id = ?
    ORDER BY i.position ASC, i.id ASC
  ");
  $st->execute([$setlist_id]);
  $items = $st->fetchAll(PDO::FETCH_ASSOC);

  $itemIds = array_column($items, 'id');
  $assignmentsByItem = [];
  if (!empty($itemIds)) {
      $inStr = implode(',', array_map('intval', $itemIds));
      $asgnStmt = $pdo->query("
          SELECT a.*, u.name as user_name 
          FROM setlist_item_assignments a 
          LEFT JOIN users u ON a.user_id = u.id 
          WHERE a.setlist_item_id IN ($inStr)
          ORDER BY a.id ASC
      ");
      $allAsgn = $asgnStmt->fetchAll(PDO::FETCH_ASSOC);
      foreach ($allAsgn as $a) {
          $assignmentsByItem[$a['setlist_item_id']][] = [
              'id' => (int)$a['id'],
              'user_id' => (int)$a['user_id'],
              'user_name' => $a['user_name'],
              'role_name' => $a['role_name']
          ];
      }
  }

  foreach ($items as &$it) {
    $it['id'] = (int)$it['id'];
    $it['setlist_id'] = (int)$it['setlist_id'];
    $it['song_id'] = $it['song_id'] !== null ? (int)$it['song_id'] : null;
    $it['position'] = (int)$it['position'];
    $it['capo'] = $it['capo'] !== null ? (int)$it['capo'] : null;
    $it['is_required'] = (int)$it['is_required'];
    $it['duration'] = $it['duration'] !== null ? (int)$it['duration'] : null;
    $it['bpm'] = $it['bpm'] !== null ? (int)$it['bpm'] : null;
    $it['assignments'] = $assignmentsByItem[$it['id']] ?? [];
  }
  unset($it);

  // Check if the current (non-owner) user has genuinely saved / has access to this setlist
  $isSavedByCurrentUser = false;
  if (!$isOwner && $uid > 0) {
    try {
      $stCheck = $pdo->prepare("
        SELECT COUNT(*) FROM setlist_user_access
        WHERE setlist_id = ? AND grantee_user_id = ? AND revoked_at IS NULL
          AND (expires_at IS NULL OR expires_at > NOW())
      ");
      $stCheck->execute([$setlist_id, $uid]);
      $isSavedByCurrentUser = (int)$stCheck->fetchColumn() > 0;
    } catch (Throwable $e) {}
  }

  $setlist = wp_translation_translate_row([
    "id" => (int)$setlist['id'],
    "user_id" => (int)$setlist['user_id'],
    "name" => $setlist['name'],
    "description" => $setlist['description'],
    "service_date" => $setlist['service_date'],
    "service_date_end" => $setlist['service_date_end'] ?? null,
    "service_type" => $setlist['service_type'],
    "status" => $setlist['status'],
    "created_at" => $setlist['created_at'] ?? null,
    "updated_at" => $setlist['updated_at'] ?? null,
    "share_token" => $setlist['share_token'] ?? null,
    "access_role" => $setlist['access_role'] ?? 'owner',
    "can_edit" => (int)($setlist['can_edit'] ?? 0),
    "access_id" => isset($setlist['access_id']) ? (int)$setlist['access_id'] : null,
    "access_expires_at" => $setlist['access_expires_at'] ?? null,
    "owner_name" => $setlist['owner_name'] ?? null,
    "owner_email" => $setlist['owner_email'] ?? null,
    "team_role" => $setlist['team_role'] ?? null,
    "is_saved" => $isOwner ? false : $isSavedByCurrentUser,
    "views_count" => $isOwner ? $viewsCount : 0,
    "collaborators_count" => $isOwner ? count($collaborators) : 0,
    "collaborators" => $isOwner ? $collaborators : [],
    "saves_count" => $isOwner ? count($savedByUsers) : 0,
    "saved_by" => $isOwner ? $savedByUsers : []
  ], [
    'name' => 'setlists.items.setlist_name',
    'description' => 'setlists.items.setlist_description',
    'service_type' => 'setlists.items.setlist_service_type',
  ], $lang);

  $items = wp_translation_translate_rows($items, [
    'title' => 'setlists.items.title',
    'notes' => 'setlists.items.notes',
    'song_title' => 'setlists.items.song_title',
    'song_artist' => 'setlists.items.song_artist',
    'song_tags' => 'setlists.items.song_tags',
  ], $lang);
  $items = wp_translation_localize_row_fields($items, [
    'song_title' => 'setlists.items.song_title',
  ], $lang);

  $teamMembers = [];
  try {
    $teamSt = $pdo->prepare("
        SELECT a.id, a.user_id, a.role_name, a.status, 
               COALESCE(NULLIF(TRIM(u.name), ''), u.username, u.email) as user_name,
               u.avatar_gradient
        FROM setlist_assignments a
        JOIN users u ON a.user_id = u.id
        WHERE a.setlist_id = ?
    ");
    $teamSt->execute([$setlist_id]);
    $teamMembers = $teamSt->fetchAll(PDO::FETCH_ASSOC);
  } catch (Throwable $e) {}

  out([
    "ok" => true,
    "setlist" => $setlist,
    "items" => $items,
    "team" => $teamMembers
  ]);
}

/* ADD SONG TO SETLIST */
if ($action === 'add_song_to_setlist' && $method === 'POST') {
  $d = readJson();

  $setlist_id = (int)($d['setlist_id'] ?? 0);
  $song_id = (int)($d['song_id'] ?? 0);
  $target_key = normalizeNullable($d['target_key'] ?? '');
  $notes = normalizeNullable($d['notes'] ?? '');
  $capo = isset($d['capo']) && $d['capo'] !== '' ? (int)$d['capo'] : null;
  $is_required = !empty($d['is_required']) ? 1 : 0;

  if ($setlist_id <= 0 || $song_id <= 0) out(["error" => "Invalid data"], 400);

  requireSetlistEditable($pdo, $setlist_id, $uid);

  $songSt = $pdo->prepare("SELECT id, bpm, song_key FROM songs WHERE id=? LIMIT 1");
  $songSt->execute([$song_id]);
  $songData = $songSt->fetch(PDO::FETCH_ASSOC);
  if (!$songData) out(["error" => "Song not found"], 404);
  
  $songBpm = isset($songData['bpm']) && $songData['bpm'] !== null ? (int)$songData['bpm'] : null;
  if ($target_key === null || $target_key === '') {
    $target_key = normalizeNullable($songData['song_key'] ?? '');
  }

  $posSt = $pdo->prepare("SELECT COALESCE(MAX(position), 0) + 1 FROM setlist_items WHERE setlist_id=?");
  $posSt->execute([$setlist_id]);
  $nextPos = (int)$posSt->fetchColumn();

  $st = $pdo->prepare("
    INSERT INTO setlist_items
    (setlist_id, item_type, song_id, position, target_key, notes, capo, is_required, bpm)
    VALUES (?, 'song', ?, ?, ?, ?, ?, ?, ?)
  ");
  $st->execute([
    $setlist_id,
    $song_id,
    $nextPos,
    $target_key,
    $notes,
    $capo,
    $is_required,
    $songBpm
  ]);

  out(["ok" => true, "id" => (int)$pdo->lastInsertId()]);
}

/* ADD SECTION TO SETLIST */
if ($action === 'add_section_to_setlist' && $method === 'POST') {
  $d = readJson();

  $setlist_id = (int)($d['setlist_id'] ?? 0);
  $title = trim((string)($d['title'] ?? ''));

  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);
  if ($title === '') out(["error" => "Title required"], 400);

  requireSetlistEditable($pdo, $setlist_id, $uid);

  $posSt = $pdo->prepare("SELECT COALESCE(MAX(position), 0) + 1 FROM setlist_items WHERE setlist_id=?");
  $posSt->execute([$setlist_id]);
  $nextPos = (int)$posSt->fetchColumn();

  $st = $pdo->prepare("
    INSERT INTO setlist_items
    (setlist_id, item_type, title, position)
    VALUES (?, 'section', ?, ?)
  ");
  $st->execute([$setlist_id, $title, $nextPos]);

  out(["ok" => true, "id" => (int)$pdo->lastInsertId()]);
}

/* UPDATE SETLIST ITEM */
if ($action === 'update_setlist_item' && $method === 'POST') {
  $d = readJson();

  $item_id = (int)($d['item_id'] ?? 0);
  if ($item_id <= 0) out(["error" => "Invalid item_id"], 400);

  $st = $pdo->prepare("SELECT i.* FROM setlist_items i WHERE i.id=? LIMIT 1");
  $st->execute([$item_id]);
  $item = $st->fetch(PDO::FETCH_ASSOC);

  if (!$item) out(["error" => "Item not found"], 404);
  requireSetlistEditable($pdo, (int)$item['setlist_id'], $uid);

  $pdo->beginTransaction();
  try {
    $st = $pdo->prepare("SELECT * FROM setlist_items WHERE id = ? FOR UPDATE");
    $st->execute([$item_id]);
    $item = $st->fetch(PDO::FETCH_ASSOC);
    if (!$item) {
      $pdo->rollBack();
      out(["error" => "Item not found"], 404);
    }

    $expected = $d['expected_item'] ?? null;
    $current = [
      "target_key" => normalizeNullable($item['target_key'] ?? null),
      "capo" => isset($item['capo']) ? (int)$item['capo'] : null,
    ];
    if (is_array($expected) && (
      normalizeNullable($expected['target_key'] ?? null) !== $current['target_key']
      || (isset($expected['capo']) ? (int)$expected['capo'] : null) !== $current['capo']
    )) {
      $pdo->rollBack();
      out(["ok" => false, "conflict" => $current], 409);
    }

    $target_key = array_key_exists('target_key', $d) ? normalizeNullable($d['target_key']) : ($item['target_key'] ?? null);
    $notes = array_key_exists('notes', $d) ? normalizeNullable($d['notes']) : ($item['notes'] ?? null);
    $capo = array_key_exists('capo', $d) ? (isset($d['capo']) && $d['capo'] !== '' ? (int)$d['capo'] : null) : (isset($item['capo']) && $item['capo'] !== null ? (int)$item['capo'] : null);
    $is_required = array_key_exists('is_required', $d) ? (!empty($d['is_required']) ? 1 : 0) : (int)($item['is_required'] ?? 0);
    $title = array_key_exists('title', $d) ? normalizeNullable($d['title']) : ($item['title'] ?? null);
    $duration = array_key_exists('duration', $d) ? (isset($d['duration']) && $d['duration'] !== '' ? (int)$d['duration'] : null) : (isset($item['duration']) && $item['duration'] !== null ? (int)$item['duration'] : null);
    $bpm = array_key_exists('bpm', $d) ? (isset($d['bpm']) && $d['bpm'] !== '' ? (int)$d['bpm'] : null) : (isset($item['bpm']) && $item['bpm'] !== null ? (int)$item['bpm'] : null);
    $transition_type = array_key_exists('transition_type', $d) ? normalizeNullable($d['transition_type']) : ($item['transition_type'] ?? null);

      if ($item['item_type'] === 'section') {
        $upd = $pdo->prepare("
          UPDATE setlist_items
          SET title=?, notes=?, duration=?
          WHERE id=?
        ");
        $upd->execute([
          $title,
          $notes,
          $duration,
          $item_id
        ]);
      } else {
        $upd = $pdo->prepare("
          UPDATE setlist_items
          SET target_key=?, notes=?, capo=?, is_required=?, duration=?, bpm=?, transition_type=?
          WHERE id=?
        ");
        $upd->execute([
          $target_key,
          $notes,
          $capo,
          $is_required,
          $duration,
          $bpm,
          $transition_type,
          $item_id
        ]);
      }

      // Handle assignments if provided
      if (isset($d['assignments']) && is_array($d['assignments'])) {
          $pdo->prepare("DELETE FROM setlist_item_assignments WHERE setlist_item_id = ?")->execute([$item_id]);
          $insAsgn = $pdo->prepare("INSERT INTO setlist_item_assignments (setlist_item_id, user_id, role_name) VALUES (?, ?, ?)");
          foreach ($d['assignments'] as $asgn) {
              $asgnUser = (int)($asgn['user_id'] ?? 0);
              $asgnRole = normalizeNullable($asgn['role_name'] ?? '');
              if ($asgnUser > 0 && $asgnRole) {
                  $insAsgn->execute([$item_id, $asgnUser, $asgnRole]);
              }
          }
      }

      $pdo->commit();
      out(["ok" => true]);
  } catch (Exception $e) {
      $pdo->rollBack();
      out(["error" => "Failed to update item"], 500);
  }
}

/* REMOVE SETLIST ITEM */
if ($action === 'remove_setlist_item' && $method === 'POST') {
  $d = readJson();
  $item_id = (int)($d['item_id'] ?? 0);
  if ($item_id <= 0) out(["error" => "Invalid item_id"], 400);

  $st = $pdo->prepare("SELECT setlist_id FROM setlist_items WHERE id=? LIMIT 1");
  $st->execute([$item_id]);
  $setlistId = (int)($st->fetchColumn() ?: 0);
  if ($setlistId <= 0) out(["error" => "Item not found"], 404);
  requireSetlistEditable($pdo, $setlistId, $uid);

  $st = $pdo->prepare("DELETE FROM setlist_items WHERE id=? AND setlist_id=?");
  $st->execute([$item_id, $setlistId]);

  out(["ok" => true]);
}

/* REORDER SETLIST ITEMS */
if ($action === 'reorder_setlist_items' && $method === 'POST') {
  $d = readJson();
  $setlist_id = (int)($d['setlist_id'] ?? 0);
  $items = $d['items'] ?? [];

  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);
  if (!is_array($items)) out(["error" => "Invalid items"], 400);

  requireSetlistEditable($pdo, $setlist_id, $uid);

  $pdo->beginTransaction();
  try {
    if (isset($d['expected_order']) && is_array($d['expected_order'])) {
      $orderQuery = $pdo->prepare("SELECT id, title FROM setlist_items WHERE setlist_id = ? ORDER BY position, id FOR UPDATE");
      $orderQuery->execute([$setlist_id]);
      $currentRows = $orderQuery->fetchAll(PDO::FETCH_ASSOC);
      $current = array_map('intval', array_column($currentRows, 'id'));
      $requested = array_map('intval', array_column($items, 'id'));
      if ($current !== array_map('intval', $d['expected_order']) || count($requested) !== count($current)
          || array_diff($current, $requested)) {
        $pdo->rollBack();
        out(["ok" => false, "conflict" => $current, "rows" => $currentRows], 409);
      }
    }

    $st = $pdo->prepare("
      UPDATE setlist_items
      SET position=?
      WHERE id=? AND setlist_id=?
    ");

    foreach ($items as $row) {
      $item_id = (int)($row['id'] ?? 0);
      $position = (int)($row['position'] ?? 0);

      if ($item_id > 0 && $position > 0) {
        $st->execute([$position, $item_id, $setlist_id]);
      }
    }

    $pdo->commit();
    out(["ok" => true]);
  } catch (Exception $e) {
    $pdo->rollBack();
    out(["error" => "Server error"], 500);
  }
}


/* SEARCH SONGS */
if ($action === 'search_songs' && $method === 'GET') {
  $q = trim((string)($_GET['q'] ?? ''));

  if ($q === '') {
    $st = $pdo->query("
      SELECT s.id, s.title, s.artist, s.song_key, s.tags,
             s.title_hy, s.title_lat, s.title_en, s.title_ru,
             NULL AS last_played_date
      FROM songs s
      ORDER BY s.id DESC
      LIMIT 25
    ");
    out($st->fetchAll());
  }

  $like = '%' . $q . '%';

  $st = $pdo->prepare("
    SELECT s.id, s.title, s.artist, s.song_key, s.tags,
           s.title_hy, s.title_lat, s.title_en, s.title_ru,
           (
             SELECT sl.service_date 
             FROM setlists sl
             JOIN setlist_items si ON sl.id = si.setlist_id
             WHERE si.song_id = s.id 
               AND sl.service_date IS NOT NULL 
               AND sl.service_date <= CURRENT_DATE()
             ORDER BY sl.service_date DESC 
             LIMIT 1
           ) AS last_played_date
    FROM songs s
    WHERE (
         s.title LIKE ?
      OR COALESCE(s.title_hy, '') LIKE ?
      OR COALESCE(s.title_lat, '') LIKE ?
      OR COALESCE(s.title_en, '') LIKE ?
      OR COALESCE(s.title_ru, '') LIKE ?
      OR s.artist LIKE ?
      OR s.tags LIKE ?
      )
    ORDER BY COALESCE(NULLIF(s.title_hy, ''), NULLIF(s.title, ''), s.id) ASC
    LIMIT 30
  ");
  $st->execute([$like, $like, $like, $like, $like, $like, $like]);

  $rows = $st->fetchAll(PDO::FETCH_ASSOC);

  foreach ($rows as &$r) {
    $r['id'] = (int)$r['id'];
  }
  unset($r);

  $rows = wp_translation_translate_rows($rows, [
    'title' => 'setlists.search.title',
    'artist' => 'setlists.search.artist',
    'tags' => 'setlists.search.tags',
  ], $lang);
  $rows = wp_translation_localize_row_fields($rows, [
    'title' => 'setlists.search.title',
  ], $lang);

  out($rows);
}


/* GET SETLIST SONG NAVIGATION */
if ($action === 'get_setlist_song_nav' && $method === 'GET') {
  $setlist_id = (int)($_GET['setlist_id'] ?? 0);
  $song_id = (int)($_GET['song_id'] ?? 0);
  $item_id = (int)($_GET['item_id'] ?? 0);
  $token = trim((string)($_GET['token'] ?? ''));

  if ($song_id <= 0 || ($setlist_id <= 0 && $token === '')) {
    out(["error" => "Invalid data"], 400);
  }

  if ($token !== '') {
    $st = $pdo->prepare("
      SELECT *
      FROM setlists
      WHERE share_token = ?
      LIMIT 1
    ");
    $st->execute([$token]);
    $setlist = $st->fetch(PDO::FETCH_ASSOC);
    if (!$setlist) {
      out(["error" => "Setlist not found"], 404);
    }
    $setlist_id = (int)$setlist['id'];
  } else {
    $setlist = requireSetlistReadable($pdo, $setlist_id, $uid);
  }

  $st = $pdo->prepare("
  SELECT
    i.id,
    i.song_id,
    i.target_key,
    i.capo,
    i.position,
    s.title AS song_title,
    s.song_key AS song_key
  FROM setlist_items i
  LEFT JOIN songs s ON s.id = i.song_id
  WHERE i.setlist_id = ?
    AND i.item_type = 'song'
    AND i.song_id IS NOT NULL
  ORDER BY i.position ASC, i.id ASC
");
  $st->execute([$setlist_id]);
  $rows = $st->fetchAll(PDO::FETCH_ASSOC);
  $rows = wp_translation_translate_rows($rows, [
    'song_title' => 'setlists.nav.song_title',
  ], $lang);
  $rows = wp_translation_localize_row_fields($rows, [
    'song_title' => 'setlists.nav.song_title',
  ], $lang);
  $setlist = wp_translation_translate_row([
    "id" => (int)$setlist['id'],
    "name" => $setlist['name'],
  ], [
    'name' => 'setlists.nav.setlist_name',
  ], $lang);

  if (!$rows) {
    out([
      "setlist" => $setlist,
      "index" => -1,
      "total" => 0,
      "prev" => null,
      "current" => null,
      "next" => null
    ]);
  }

  $index = -1;

  if ($item_id > 0) {
    foreach ($rows as $k => $row) {
      if ((int)$row['id'] === $item_id) {
        $index = $k;
        break;
      }
    }
  }

  if ($index < 0) {
    foreach ($rows as $k => $row) {
      if ((int)$row['song_id'] === $song_id) {
        $index = $k;
        break;
      }
    }
  }

  if ($index < 0) {
    out([
      "setlist" => $setlist,
      "index" => -1,
      "total" => count($rows),
      "prev" => null,
      "current" => null,
      "next" => null
    ]);
  }

  $normalize = function($row){
  if (!$row) return null;

  return [
    "item_id" => (int)$row["id"],
    "id" => (int)$row["song_id"],
    "title" => (string)($row["song_title"] ?? ''),
    "song_key" => isset($row["song_key"]) && $row["song_key"] !== null ? (string)$row["song_key"] : null,
    "target_key" => $row["target_key"] !== null ? (string)$row["target_key"] : null,
    "capo" => $row["capo"] !== null ? (int)$row["capo"] : null,
    "position" => (int)$row["position"]
  ];
};

  $prev = $index > 0 ? $rows[$index - 1] : null;
  $current = $rows[$index];
  $next = $index < count($rows) - 1 ? $rows[$index + 1] : null;

  out([
    "setlist" => $setlist,
    "index" => $index + 1,
    "total" => count($rows),
    "prev" => $normalize($prev),
    "current" => $normalize($current),
    "next" => $normalize($next),
    "token" => $token !== '' ? $token : null
  ]);
}

/* GENERATE SHARE LINK */
if ($action === 'generate_share_link' && $method === 'POST') {
  $d = readJson();
  $setlist_id = (int)($d['setlist_id'] ?? 0);
  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);

  requireSetlistOwner($pdo, $setlist_id, $uid);

  $token = bin2hex(random_bytes(4));

  $st = $pdo->prepare("UPDATE setlists SET share_token=? WHERE id=?");
  $st->execute([$token, $setlist_id]);

  out([
    "ok" => true,
    "token" => $token,
    "share_token" => $token,
    "share_url" => "/setlists/public?token=" . $token
  ]);
}

/* DISABLE SHARE LINK */
if ($action === 'disable_share_link' && $method === 'POST') {
  $d = readJson();
  $setlist_id = (int)($d['setlist_id'] ?? 0);
  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);

  requireSetlistOwner($pdo, $setlist_id, $uid);

  $st = $pdo->prepare("UPDATE setlists SET share_token=NULL WHERE id=?");
  $st->execute([$setlist_id]);

  out(["ok" => true]);
}

/* GET SHARE STATUS */
if ($action === 'get_share_status' && $method === 'GET') {
  $setlist_id = (int)($_GET['setlist_id'] ?? 0);
  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);

  $row = requireSetlistOwner($pdo, $setlist_id, $uid);

  out([
    "ok" => true,
    "enabled" => !empty($row['share_token']),
    "token" => $row['share_token'] ?: null,
    "share_token" => $row['share_token'] ?: null,
    "share_url" => !empty($row['share_token'])
      ? "/setlists/public?token=" . $row['share_token']
      : null
  ]);
}

/* GET PUBLIC SETLIST */
if ($action === 'get_public_setlist' && $method === 'GET') {
  $token = trim((string)($_GET['token'] ?? ''));
  $setlist_id = (int)($_GET['setlist_id'] ?? $_GET['id'] ?? 0);
  if ($token === '' && $setlist_id <= 0) out(["error" => "Token or setlist_id required"], 400);

  if ($token !== '') {
    $st = $pdo->prepare("
      SELECT *
      FROM setlists
      WHERE share_token = ?
      LIMIT 1
    ");
    $st->execute([$token]);
    $setlist = $st->fetch(PDO::FETCH_ASSOC);

    if (!$setlist && ctype_digit($token)) {
      $st = $pdo->prepare("
        SELECT *
        FROM setlists
        WHERE id = ? AND (status = 'active' OR status IS NULL)
        LIMIT 1
      ");
      $st->execute([(int)$token]);
      $setlist = $st->fetch(PDO::FETCH_ASSOC);
    }
  } else {
    $st = $pdo->prepare("
      SELECT *
      FROM setlists
      WHERE id = ? AND (status = 'active' OR status IS NULL)
      LIMIT 1
    ");
    $st->execute([$setlist_id]);
    $setlist = $st->fetch(PDO::FETCH_ASSOC);
  }

  if (!$setlist) {
    out(["error" => "Setlist not found"], 404);
  }

  trackSetlistView($pdo, (int)$setlist['id'], $uid, (int)$setlist['user_id']);

  $viewsSt = $pdo->prepare("SELECT views_count FROM setlists WHERE id = ? LIMIT 1");
  $viewsSt->execute([$setlist['id']]);
  $viewsCount = (int)($viewsSt->fetchColumn() ?: 0);

  $savesCount = 0;
  try {
    $scStmt = $pdo->prepare("SELECT COUNT(*) FROM setlist_saves WHERE setlist_id = ?");
    $scStmt->execute([$setlist['id']]);
    $savesCount = (int)$scStmt->fetchColumn();
  } catch (Throwable $e) {}

  $itemsSt = $pdo->prepare("
    SELECT i.*,
           s.title AS song_title,
           s.artist AS song_artist,
           s.song_key AS original_key,
           s.bpm AS original_bpm,
           s.tags AS song_tags,
           s.chords AS chords,
           s.lyrics AS lyrics
    FROM setlist_items i
    LEFT JOIN songs s ON s.id = i.song_id
    WHERE i.setlist_id = ?
    ORDER BY i.position ASC, i.id ASC
  ");
  $itemsSt->execute([$setlist['id']]);
  $items = $itemsSt->fetchAll(PDO::FETCH_ASSOC);

  foreach ($items as &$it) {
    $it['id'] = (int)$it['id'];
    $it['setlist_id'] = (int)$it['setlist_id'];
    $it['song_id'] = $it['song_id'] !== null ? (int)$it['song_id'] : null;
    $it['position'] = (int)$it['position'];
    $it['capo'] = $it['capo'] !== null ? (int)$it['capo'] : null;
    $it['is_required'] = (int)$it['is_required'];
  }
  unset($it);

  $setlist = wp_translation_translate_row([
    "id" => (int)$setlist['id'],
    "name" => $setlist['name'],
    "description" => $setlist['description'],
    "service_date" => $setlist['service_date'],
    "service_date_end" => $setlist['service_date_end'] ?? null,
    "service_type" => $setlist['service_type'],
    "status" => $setlist['status']
  ], [
    'name' => 'setlists.public.name',
    'description' => 'setlists.public.description',
    'service_type' => 'setlists.public.service_type',
  ], $lang);

  $items = wp_translation_translate_rows($items, [
    'title' => 'setlists.public.item_title',
    'notes' => 'setlists.public.notes',
    'song_title' => 'setlists.public.song_title',
    'song_artist' => 'setlists.public.song_artist',
    'song_tags' => 'setlists.public.song_tags',
  ], $lang);
  $items = wp_translation_localize_row_fields($items, [
    'song_title' => 'setlists.public.song_title',
  ], $lang);

  $targetSetlistId = (int)$setlist['id'];
  $stTeam = $pdo->prepare("
      SELECT a.id, a.user_id, a.role_name, a.status, 
             COALESCE(NULLIF(TRIM(u.name), ''), u.username, u.email) as user_name,
             u.avatar_gradient
      FROM setlist_assignments a
      JOIN users u ON a.user_id = u.id
      WHERE a.setlist_id = ?
  ");
  $stTeam->execute([$targetSetlistId]);
  $team = $stTeam->fetchAll(PDO::FETCH_ASSOC);

  $chatId = 0;
  try {
    $stChat = $pdo->prepare("SELECT id FROM chats WHERE type = 'group' AND setlist_id = ? LIMIT 1");
    $stChat->execute([$targetSetlistId]);
    $chatId = (int)($stChat->fetchColumn() ?: 0);
  } catch (Throwable $e) {}

  out([
    "ok" => true,
    "setlist" => $setlist,
    "items" => $items,
    "team" => $team,
    "chat_id" => $chatId
  ]);
}

/* GET SETLIST TEAM */
if ($action === 'get_setlist_team' && $method === 'GET') {
  $setlist_id = (int)($_GET['setlist_id'] ?? 0);
  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);
  
  $setlist = requireSetlistReadable($pdo, $setlist_id, $uid);
  
  $st = $pdo->prepare("
      SELECT a.id, a.user_id, a.role_name, a.status, 
             COALESCE(NULLIF(TRIM(u.name), ''), u.username, u.email) as user_name,
             u.avatar_gradient
      FROM setlist_assignments a
      JOIN users u ON a.user_id = u.id
      WHERE a.setlist_id = ?
  ");
  $st->execute([$setlist_id]);
  $team = $st->fetchAll(PDO::FETCH_ASSOC);

  $chatId = 0;
  try {
    $stChat = $pdo->prepare("SELECT id FROM chats WHERE type = 'group' AND setlist_id = ? LIMIT 1");
    $stChat->execute([$setlist_id]);
    $chatId = (int)($stChat->fetchColumn() ?: 0);
  } catch (Throwable $e) {}
  
  out(["ok" => true, "team" => $team, "chat_id" => $chatId]);
}

/* MANAGE SETLIST TEAM */
if ($action === 'manage_setlist_team' && $method === 'POST') {
  $d = readJson();
  $setlist_id = (int)($d['setlist_id'] ?? 0);
  $isNativeAppRequest = !empty($d['native_app']);
  if ($setlist_id <= 0) out(["error" => "Invalid setlist_id"], 400);

  $setlist = requireSetlistEditable($pdo, $setlist_id, $uid);

  if (!isset($d['team']) || !is_array($d['team'])) {
    out(["error" => "Invalid team array"], 400);
  }

  $pdo->beginTransaction();
  try {
      // Keep old users to see who is new
      $oldSt = $pdo->prepare("SELECT user_id FROM setlist_assignments WHERE setlist_id = ?");
      $oldSt->execute([$setlist_id]);
      $oldUsers = array_map('intval', $oldSt->fetchAll(PDO::FETCH_COLUMN));

      $pdo->prepare("DELETE FROM setlist_assignments WHERE setlist_id = ?")->execute([$setlist_id]);
      
      $ins = $pdo->prepare("INSERT INTO setlist_assignments (setlist_id, user_id, role_name) VALUES (?, ?, ?)");
      $allTeamUserIds = [];
      $newUsersInfo = [];
      $newUsers = [];
      foreach ($d['team'] as $t) {
          $asgnUser = (int)($t['user_id'] ?? 0);
          $asgnRole = normalizeNullable($t['role_name'] ?? '');
          if ($asgnUser > 0) {
              $ins->execute([$setlist_id, $asgnUser, $asgnRole]);
              $allTeamUserIds[] = $asgnUser;
              if (!in_array($asgnUser, $oldUsers, true)) {
                  $newUsers[] = $asgnUser;
                  $newUsersInfo[] = [
                      'id' => $asgnUser,
                      'role' => $asgnRole
                  ];
              }
              // Specifically for setlists: ensure friendship exists
              if ($asgnUser !== $uid) {
                  try {
                      $chkFr = $pdo->prepare("SELECT status FROM friends WHERE (user_id_1 = ? AND user_id_2 = ?) OR (user_id_1 = ? AND user_id_2 = ?) LIMIT 1");
                      $chkFr->execute([$uid, $asgnUser, $asgnUser, $uid]);
                      if (!$chkFr->fetch()) {
                          $insFr = $pdo->prepare("INSERT INTO friends (user_id_1, user_id_2, status) VALUES (?, ?, 'accepted')");
                          $insFr->execute([$uid, $asgnUser]);
                      }
                  } catch (Throwable $frErr) {
                      error_log('Friend auto-connection on setlist assignment skipped: ' . $frErr->getMessage());
                  }
              }
          }
      }
      
      $allTeamUserIds = array_values(array_unique($allTeamUserIds));

      // Grant setlist access to all team members
      foreach ($d['team'] as $t) {
          $asgnUser = (int)($t['user_id'] ?? 0);
          $asgnRole = (string)($t['role_name'] ?? '');
          if ($asgnUser > 0 && $asgnUser !== $uid) {
              $canEditRole = ($asgnRole === 'Առաջնորդ');
              try {
                  $stAccess = $pdo->prepare("
                      INSERT INTO setlist_user_access 
                        (setlist_id, owner_user_id, grantee_user_id, grantee_email, expires_at, revoked_at, can_edit) 
                      SELECT ?, ?, ?, u.email, NULL, NULL, ?
                      FROM users u WHERE u.id = ?
                      ON DUPLICATE KEY UPDATE 
                        revoked_at = NULL, 
                        expires_at = NULL,
                        can_edit = VALUES(can_edit),
                        updated_at = NOW()
                  ");
                  $stAccess->execute([$setlist_id, $uid, $asgnUser, $canEditRole ? 1 : 0, $asgnUser]);
              } catch (Throwable $accErr) {
                  error_log('Setlist user access grant failed: ' . $accErr->getMessage());
              }
          }
      }

      // Group chat creation / synchronization for this setlist
      $setlistName = trim((string)($setlist['name'] ?? 'Երգացանկ'));
      $groupChatName = "«{$setlistName}» (Թիմ)";
      $chatId = 0;
      $isNewGroup = false;

      // Check existing group chat for this setlist
      $stChat = $pdo->prepare("SELECT id, name FROM chats WHERE type = 'group' AND setlist_id = ? LIMIT 1");
      $stChat->execute([$setlist_id]);
      $existingChat = $stChat->fetch(PDO::FETCH_ASSOC);

      if ($existingChat) {
          $chatId = (int)$existingChat['id'];
          if ($existingChat['name'] !== $groupChatName) {
              $pdo->prepare("UPDATE chats SET name = ? WHERE id = ?")->execute([$groupChatName, $chatId]);
          }
      } else if (!empty($allTeamUserIds)) {
          $stInsChat = $pdo->prepare("INSERT INTO chats (type, name, created_by, setlist_id, created_at) VALUES ('group', ?, ?, ?, NOW())");
          $stInsChat->execute([$groupChatName, $uid, $setlist_id]);
          $chatId = (int)$pdo->lastInsertId();
          $isNewGroup = true;
      }

      $notificationResults = [];

      if ($chatId > 0) {
          // All users who must be participants: current user $uid, setlist owner, and all assigned team users
          $setlistOwnerId = (int)($setlist['user_id'] ?? $uid);
          $allGroupUserIds = array_values(array_unique(array_filter(
              array_merge([$uid, $setlistOwnerId], $allTeamUserIds),
              function($idVal) { return (int)$idVal > 0; }
          )));

          // Add / activate participants in chat_participants
          $insPart = $pdo->prepare("INSERT INTO chat_participants (chat_id, user_id, cleared_at) VALUES (?, ?, NULL) ON DUPLICATE KEY UPDATE cleared_at = NULL");
          foreach ($allGroupUserIds as $partUid) {
              $insPart->execute([$chatId, $partUid]);
          }

          // Remove users no longer in the team (excluding owner & current user)
          if (!empty($allGroupUserIds)) {
              $inPlaceholders = implode(',', array_fill(0, count($allGroupUserIds), '?'));
              $delPart = $pdo->prepare("DELETE FROM chat_participants WHERE chat_id = ? AND user_id NOT IN ($inPlaceholders)");
              $delPart->execute(array_merge([$chatId], $allGroupUserIds));
          }

          // Post announcement in group chat and determine who to notify
          $usersToNotify = [];
          if ($isNewGroup) {
              $groupMsgText = "👋 Բարև բոլորին։ Ստեղծվել է «{$setlistName}» երգացանկի թիմային խումբը։";
              $stMsg = $pdo->prepare("
                  INSERT INTO chat_messages (chat_id, user_id, message, setlist_id, created_at)
                  VALUES (?, ?, ?, ?, NOW())
              ");
              $stMsg->execute([$chatId, $uid, $groupMsgText, $setlist_id]);

              // Notify all members except the creator
              $usersToNotify = array_diff($allGroupUserIds, [$uid]);
          } else if (!empty($newUsersInfo)) {
              $addedNames = [];
              foreach ($newUsersInfo as $nu) {
                  $stU = $pdo->prepare("SELECT COALESCE(NULLIF(TRIM(name), ''), username, email) FROM users WHERE id = ?");
                  $stU->execute([$nu['id']]);
                  $uName = trim((string)$stU->fetchColumn()) ?: 'Անդամ';
                  $rName = (string)$nu['role'];
                  $addedNames[] = $rName !== '' ? "{$uName} ({$rName})" : $uName;
              }
              $groupMsgText = "🔔 Թիմին միացան նոր մասնակիցներ՝ " . implode(', ', $addedNames);
              $stMsg = $pdo->prepare("
                  INSERT INTO chat_messages (chat_id, user_id, message, setlist_id, created_at)
                  VALUES (?, ?, ?, ?, NOW())
              ");
              $stMsg->execute([$chatId, $uid, $groupMsgText, $setlist_id]);

              // Notify newly added users (except $uid)
              $usersToNotify = array_diff(array_column($newUsersInfo, 'id'), [$uid]);
          }

          // Send in-app notification & push to target members
          if (!empty($usersToNotify)) {
              require_once __DIR__ . '/push_service.php';
              $notifSt = $pdo->prepare("
                  INSERT INTO user_notifications (user_id, sender_id, type, content, action_link)
                  VALUES (?, ?, 'setlist_team_group', ?, ?)
              ");
              $actionLink = '/chat/' . $chatId;
              $notifText = "🔔 Դուք ավելացվել եք «{$setlistName}» երգացանկի թիմային խմբում:";
              $pushTitle = "Թիմային խումբ: {$setlistName}";

              foreach ($usersToNotify as $targetUid) {
                  $targetUid = (int)$targetUid;
                  if ($targetUid <= 0 || $targetUid === $uid) continue;

                  try {
                      $notifSt->execute([
                          $targetUid,
                          $uid,
                          json_encode([
                              'text' => $notifText,
                              'setlist_id' => $setlist_id,
                              'chat_id' => $chatId
                          ], JSON_UNESCAPED_UNICODE),
                          $actionLink
                      ]);

                      $pushResult = wp_push_send_to_user(
                          $pdo,
                          $targetUid,
                          $pushTitle,
                          $notifText,
                          $actionLink
                      );

                      $notificationResults[] = [
                          'user_id' => $targetUid,
                          'chat_id' => $chatId,
                          'notification' => true,
                          'push' => !empty($pushResult['ok']),
                      ];
                  } catch (Throwable $notifErr) {
                      error_log("Failed to notify user {$targetUid}: " . $notifErr->getMessage());
                      $notificationResults[] = [
                          'user_id' => $targetUid,
                          'chat_id' => $chatId,
                          'notification' => false,
                          'push' => false,
                      ];
                  }
              }
          }
      }
      
      $pdo->commit();

      out([
          "ok" => true,
          "chat_id" => $chatId,
          "new_users" => $newUsers,
          "notifications" => $notificationResults
      ]);
  } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      error_log('Failed to update setlist team: ' . $e->getMessage());
      out(["error" => "Failed to update team: " . $e->getMessage()], 500);
  }
}

out(["error" => "Unknown action"], 404);
