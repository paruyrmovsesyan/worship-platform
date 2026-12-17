<?php
declare(strict_types=1);

error_reporting(E_ALL);
ini_set('display_errors', '0');

header("Content-Type: application/json; charset=UTF-8");
header("Cache-Control: no-store, no-cache, must-revalidate, max-age=0");
header("Cache-Control: post-check=0, pre-check=0", false);
header("Pragma: no-cache");

require_once __DIR__ . '/auth_bootstrap.php';
require_once __DIR__ . '/runtime_config.php';

function out($arr, $code = 200){
  http_response_code($code);
  echo json_encode($arr, JSON_UNESCAPED_UNICODE);
  exit;
}

$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if (empty($_SESSION['user_id'])) {
  out(["error" => "Unauthorized"], 401);
}

try {
  $pdo = wp_runtime_open_pdo();
  $pdo->exec("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci");
} catch (Exception $e) {
  out(["error" => "DB connection failed"], 500);
}

$uid = (int)$_SESSION['user_id'];

try {
  $pdo->exec("ALTER TABLE chat_messages ADD COLUMN updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP");
} catch (Throwable $e) {}
try {
  $pdo->exec("ALTER TABLE chat_messages ADD COLUMN is_edited TINYINT(1) NOT NULL DEFAULT 0");
} catch (Throwable $e) {}
try {
  $pdo->exec("ALTER TABLE chat_messages ADD COLUMN is_deleted TINYINT(1) NOT NULL DEFAULT 0");
} catch (Throwable $e) {}

function readJson(){
  $raw = file_get_contents("php://input");
  $d = json_decode($raw, true);
  return is_array($d) ? $d : [];
}

function wp_chat_current_user_is_admin(): bool {
  require_once __DIR__ . '/admin_access.php';
  $config = wp_version_load();
  $user = wp_admin_get_current_user();

  if (!$user && !wp_admin_has_logout_lock(null)) {
    $restoredUser = wp_admin_restore_user_from_access_cookie();
    if ($restoredUser && wp_admin_is_authorized($restoredUser, $config)) {
      $user = $restoredUser;
    }
  }

  return $user && !wp_admin_has_logout_lock($user) && wp_admin_is_authorized($user, $config);
}

function wp_chat_user_can_read_setlist(PDO $pdo, int $setlistId, int $userId): bool {
  if ($setlistId <= 0 || $userId <= 0) return false;

  $st = $pdo->prepare("SELECT 1 FROM setlists WHERE id = ? AND user_id = ? LIMIT 1");
  $st->execute([$setlistId, $userId]);
  if ($st->fetchColumn()) return true;

  try {
    $st = $pdo->prepare("
      SELECT 1
      FROM setlist_user_access
      WHERE setlist_id = ?
        AND grantee_user_id = ?
        AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > NOW())
      LIMIT 1
    ");
    $st->execute([$setlistId, $userId]);
    if ($st->fetchColumn()) return true;
  } catch (Throwable $e) {
    // Older installs may not have shared access tables yet.
  }

  try {
    $st = $pdo->prepare("
      SELECT 1
      FROM team_setlists ts
      JOIN team_members tm ON tm.team_id = ts.team_id
      WHERE ts.setlist_id = ?
        AND tm.user_id = ?
        AND tm.status = 'active'
      LIMIT 1
    ");
    $st->execute([$setlistId, $userId]);
    if ($st->fetchColumn()) return true;
  } catch (Throwable $e) {
    // Older installs may not have team setlist tables yet.
  }

  return false;
}

function wp_chat_ensure_participant_read_column(PDO $pdo): void {
  static $ensured = false;
  if ($ensured) {
    return;
  }

  try {
    $st = $pdo->query("SHOW COLUMNS FROM chat_participants LIKE 'last_read_message_id'");
    $hasColumn = $st && $st->fetch(PDO::FETCH_ASSOC);
    if (!$hasColumn) {
      $pdo->exec("ALTER TABLE chat_participants ADD COLUMN last_read_message_id BIGINT NULL DEFAULT NULL AFTER cleared_at");
    }
  } catch (Throwable $e) {
    // Older installs may already be partially migrated or lack cleared_at ordering support.
  }

  $ensured = true;
}

wp_chat_ensure_participant_read_column($pdo);

function wp_chat_ensure_call_tables(PDO $pdo): void {
  static $ensured = false;
  if ($ensured) {
    return;
  }

  try {
    $pdo->exec("
      CREATE TABLE IF NOT EXISTS chat_calls (
        id INT AUTO_INCREMENT PRIMARY KEY,
        chat_id INT NOT NULL,
        caller_id INT NOT NULL,
        target_id INT NOT NULL DEFAULT 0,
        status ENUM('calling', 'active', 'ended', 'declined', 'missed') NOT NULL DEFAULT 'calling',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        heartbeat_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        ended_at DATETIME DEFAULT NULL,
        KEY idx_chat_id (chat_id),
        KEY idx_status (status),
        KEY idx_caller (caller_id),
        KEY idx_target (target_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    ");

    $pdo->exec("
      CREATE TABLE IF NOT EXISTS chat_call_signals (
        id INT AUTO_INCREMENT PRIMARY KEY,
        call_id INT NOT NULL,
        sender_id INT NOT NULL,
        receiver_id INT NOT NULL,
        type ENUM('offer', 'answer', 'ice') NOT NULL,
        payload LONGTEXT NOT NULL,
        consumed_at DATETIME DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        KEY idx_call_rec (call_id, receiver_id, consumed_at, id),
        KEY idx_signal_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    ");

    try {
      $pdo->exec("ALTER TABLE chat_calls ADD COLUMN message_id INT NOT NULL DEFAULT 0");
    } catch (Throwable $e) {}
    try {
      $pdo->exec("ALTER TABLE chat_calls ADD COLUMN started_at DATETIME DEFAULT NULL");
    } catch (Throwable $e) {}
    try {
      $pdo->exec("ALTER TABLE chat_calls ADD COLUMN ended_by INT NOT NULL DEFAULT 0");
    } catch (Throwable $e) {}
    try {
      $pdo->exec("ALTER TABLE chat_calls ADD COLUMN heartbeat_at DATETIME DEFAULT CURRENT_TIMESTAMP");
    } catch (Throwable $e) {}
    try {
      $pdo->exec("ALTER TABLE chat_calls ADD COLUMN end_reason VARCHAR(32) NOT NULL DEFAULT ''");
    } catch (Throwable $e) {}
    try {
      $pdo->exec("ALTER TABLE chat_call_signals ADD COLUMN consumed_at DATETIME DEFAULT NULL");
    } catch (Throwable $e) {}
    try {
      $pdo->exec("ALTER TABLE chat_call_signals ADD INDEX idx_signal_created (created_at)");
    } catch (Throwable $e) {}
    try {
      $pdo->exec("ALTER TABLE users ADD COLUMN avatar_gradient VARCHAR(120) DEFAULT NULL");
    } catch (Throwable $e) {}
  } catch (Throwable $e) {
    // Graceful fallback
  }

  $ensured = true;
}

wp_chat_ensure_call_tables($pdo);

function wp_chat_require_same_origin_call_request(): void {
  $origin = trim((string)($_SERVER['HTTP_ORIGIN'] ?? ''));
  if ($origin === '') return;

  $originHost = strtolower((string)(parse_url($origin, PHP_URL_HOST) ?? ''));
  $requestHost = strtolower(preg_replace('/:\\d+$/', '', (string)($_SERVER['HTTP_HOST'] ?? '')));
  if ($originHost === '' || $requestHost === '' || !hash_equals($requestHost, $originHost)) {
    out(["error" => "Invalid request origin"], 403);
  }
}

function wp_chat_call_by_id(PDO $pdo, int $callId): ?array {
  if ($callId <= 0) return null;
  $st = $pdo->prepare("SELECT * FROM chat_calls WHERE id = ? LIMIT 1");
  $st->execute([$callId]);
  $call = $st->fetch(PDO::FETCH_ASSOC);
  return $call ?: null;
}

function wp_chat_user_is_call_party(array $call, int $userId): bool {
  return $userId > 0 && (
    (int)($call['caller_id'] ?? 0) === $userId ||
    (int)($call['target_id'] ?? 0) === $userId
  );
}

function wp_chat_require_call_party(array $call, int $userId): void {
  if (!wp_chat_user_is_call_party($call, $userId)) {
    out(["error" => "Call access denied"], 403);
  }
}

function wp_chat_user_is_chat_participant(PDO $pdo, int $chatId, int $userId): bool {
  if ($chatId <= 0 || $userId <= 0) return false;
  $st = $pdo->prepare("SELECT 1 FROM chat_participants WHERE chat_id = ? AND user_id = ? LIMIT 1");
  $st->execute([$chatId, $userId]);
  return (bool)$st->fetchColumn();
}

function wp_chat_call_message_value(array $call, string $status): string {
  $callId = (int)($call['id'] ?? 0);
  if ($status === 'ended') {
    $startedAt = trim((string)($call['started_at'] ?? ''));
    $duration = $startedAt !== '' ? max(1, time() - strtotime($startedAt)) : 0;
    return "CALL:ended:{$duration}:{$callId}";
  }
  return "CALL:{$status}:{$callId}";
}

function wp_chat_update_call_message(PDO $pdo, array $call, string $status): void {
  $messageId = (int)($call['message_id'] ?? 0);
  if ($messageId <= 0) return;
  $pdo->prepare("UPDATE chat_messages SET message = ? WHERE id = ?")
      ->execute([wp_chat_call_message_value($call, $status), $messageId]);
}

function wp_chat_cleanup_call_data(PDO $pdo): void {
  static $cleaned = false;
  if ($cleaned) return;
  $cleaned = true;

  try {
    $expired = $pdo->query("SELECT * FROM chat_calls WHERE status = 'calling' AND created_at < DATE_SUB(NOW(), INTERVAL 65 SECOND) LIMIT 100");
    if ($expired) {
      while ($call = $expired->fetch(PDO::FETCH_ASSOC)) {
        $st = $pdo->prepare("UPDATE chat_calls SET status = 'missed', ended_at = NOW(), end_reason = 'timeout' WHERE id = ? AND status = 'calling'");
        $st->execute([(int)$call['id']]);
        if ($st->rowCount() > 0) {
          wp_chat_update_call_message($pdo, $call, 'missed');
          $pdo->prepare("DELETE FROM chat_call_signals WHERE call_id = ?")->execute([(int)$call['id']]);
        }
      }
    }
    $stale = $pdo->query("SELECT * FROM chat_calls WHERE status = 'active' AND heartbeat_at < DATE_SUB(NOW(), INTERVAL 2 MINUTE) LIMIT 100");
    if ($stale) {
      while ($call = $stale->fetch(PDO::FETCH_ASSOC)) {
        $st = $pdo->prepare("UPDATE chat_calls SET status = 'ended', ended_at = NOW(), end_reason = 'connection_lost' WHERE id = ? AND status = 'active' AND heartbeat_at < DATE_SUB(NOW(), INTERVAL 2 MINUTE)");
        $st->execute([(int)$call['id']]);
        if ($st->rowCount() > 0) {
          wp_chat_update_call_message($pdo, $call, 'ended');
          $pdo->prepare("DELETE FROM chat_call_signals WHERE call_id = ?")->execute([(int)$call['id']]);
        }
      }
    }
    if (random_int(1, 100) === 1) {
      $pdo->exec("DELETE FROM chat_call_signals WHERE created_at < DATE_SUB(NOW(), INTERVAL 1 DAY)");
    }
  } catch (Throwable $e) {
    error_log('Call cleanup failed: ' . $e->getMessage());
  }
}

function wp_chat_parse_server_urls(string $raw): array {
  $urls = array_values(array_filter(array_map('trim', explode(',', $raw))));
  return array_values(array_filter($urls, static function (string $url): bool {
    return preg_match('/^(stun|turn|turns):/i', $url) === 1;
  }));
}

function wp_chat_ice_servers(int $userId): array {
  $stunUrls = wp_chat_parse_server_urls((string)wp_runtime_env(
    'WORSHIP_STUN_URLS',
    'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302'
  ));
  $servers = [['urls' => $stunUrls]];

  $turnUrls = wp_chat_parse_server_urls((string)wp_runtime_env('WORSHIP_TURN_URLS', ''));
  if (!$turnUrls) return $servers;

  $turnSecret = trim((string)wp_runtime_env('WORSHIP_TURN_SECRET', ''));
  if ($turnSecret !== '') {
    $username = (string)(time() + 3600) . ':' . $userId;
    $credential = base64_encode(hash_hmac('sha1', $username, $turnSecret, true));
    $servers[] = ['urls' => $turnUrls, 'username' => $username, 'credential' => $credential];
    return $servers;
  }

  $username = trim((string)wp_runtime_env('WORSHIP_TURN_USERNAME', ''));
  $credential = (string)wp_runtime_env('WORSHIP_TURN_CREDENTIAL', '');
  if ($username !== '' && $credential !== '') {
    $servers[] = ['urls' => $turnUrls, 'username' => $username, 'credential' => $credential];
  }
  return $servers;
}

function wp_chat_compact_push_title(string $senderName): string {
    $senderName = trim(preg_replace('/\s+/u', ' ', $senderName));
    if ($senderName === '') {
        return 'New message';
    }

    return mb_substr($senderName, 0, 60);
}

function wp_chat_compact_push_body(string $message, bool $isSetlistShare = false, string $setlistName = ''): string {
    if ($isSetlistShare) {
        $cleanName = trim(preg_replace('/\s+/u', ' ', $setlistName));
        if ($cleanName !== '') {
            return 'Հրավիրել է միանալ «' . mb_substr($cleanName, 0, 45) . '» երգացանկին';
        }
        return 'Հրավիրել է միանալ երգացանկին';
    }

    $message = trim(preg_replace('/\s+/u', ' ', $message));
    if ($message === '') {
        return 'Նոր հաղորդագրություն';
    }

    if (preg_match('/^(https?:\/\/|www\.)/i', $message)) {
        return '🔗 Հղում: ' . mb_substr($message, 0, 45);
    }

    return mb_substr($message, 0, 90);
}

if ($action === 'badge_summary' && $method === 'GET') {
    $st = $pdo->prepare("
        SELECT COUNT(*)
        FROM chat_messages m
        JOIN chat_participants cp ON cp.chat_id = m.chat_id
        WHERE cp.user_id = ?
          AND m.user_id != ?
          AND (m.is_deleted IS NULL OR m.is_deleted = 0)
          AND (cp.cleared_at IS NULL OR m.created_at > cp.cleared_at)
          AND m.id > COALESCE(cp.last_read_message_id, 0)
    ");
    $st->execute([$uid, $uid]);
    $unreadMessages = (int)$st->fetchColumn();

    $st = $pdo->prepare("
        SELECT COUNT(*)
        FROM friends
        WHERE user_id_2 = ?
          AND status = 'pending'
    ");
    $st->execute([$uid]);
    $pendingRequests = (int)$st->fetchColumn();

    out([
      "ok" => true,
      "unread_messages" => $unreadMessages,
      "pending_requests" => $pendingRequests,
      "total" => $unreadMessages + $pendingRequests,
    ]);
}

// 1. List chats the user is in
if ($action === 'list_chats' && $method === 'GET') {
    $st = $pdo->prepare("
        SELECT c.id, c.type, c.name,
               (SELECT message FROM chat_messages m WHERE m.chat_id = c.id AND (m.is_deleted IS NULL OR m.is_deleted = 0) AND (cp.cleared_at IS NULL OR m.created_at > cp.cleared_at) ORDER BY created_at DESC LIMIT 1) as last_message,
               (SELECT created_at FROM chat_messages m WHERE m.chat_id = c.id AND (m.is_deleted IS NULL OR m.is_deleted = 0) AND (cp.cleared_at IS NULL OR m.created_at > cp.cleared_at) ORDER BY created_at DESC LIMIT 1) as last_message_at,
               c.created_at as chat_created_at,
               (SELECT COUNT(*) FROM chat_messages m WHERE m.chat_id = c.id AND (m.is_deleted IS NULL OR m.is_deleted = 0) AND m.user_id != ? AND (cp.cleared_at IS NULL OR m.created_at > cp.cleared_at) AND m.id > COALESCE(cp.last_read_message_id, 0)) as unread_count,
               (SELECT GROUP_CONCAT(COALESCE(NULLIF(u.name, ''), SUBSTRING_INDEX(u.email, '@', 1)) SEPARATOR ', ') FROM chat_participants cp2 JOIN users u ON cp2.user_id = u.id WHERE cp2.chat_id = c.id AND u.id != ?) as participant_names,
               (SELECT u3.avatar_gradient FROM chat_participants cp3 JOIN users u3 ON cp3.user_id = u3.id WHERE cp3.chat_id = c.id AND u3.id != ? LIMIT 1) as avatar_gradient,
               (SELECT u4.id FROM chat_participants cp4 JOIN users u4 ON cp4.user_id = u4.id WHERE cp4.chat_id = c.id AND u4.id != ? LIMIT 1) as other_user_id
        FROM chats c
        JOIN chat_participants cp ON cp.chat_id = c.id
        WHERE cp.user_id = ?
        ORDER BY COALESCE(last_message_at, c.created_at) DESC
    ");
    $st->execute([$uid, $uid, $uid, $uid, $uid]);
    out(["ok" => true, "chats" => $st->fetchAll(PDO::FETCH_ASSOC)]);
}

// 2. Get or create direct chat with a friend
if ($action === 'get_direct_chat' && $method === 'POST') {
    $d = readJson();
    $friend_id = (int)($d['user_id'] ?? $d['target_user_id'] ?? 0);
    
    // Check if they are friends or teammates in any setlist
    $st = $pdo->prepare("
        SELECT 1 FROM friends WHERE ((user_id_1 = ? AND user_id_2 = ?) OR (user_id_1 = ? AND user_id_2 = ?))
        UNION
        SELECT 1 FROM setlist_assignments a1
        JOIN setlist_assignments a2 ON a1.setlist_id = a2.setlist_id
        WHERE a1.user_id = ? AND a2.user_id = ?
        UNION
        SELECT 1 FROM setlists s
        JOIN setlist_assignments a ON a.setlist_id = s.id
        WHERE (s.user_id = ? AND a.user_id = ?) OR (s.user_id = ? AND a.user_id = ?)
        LIMIT 1
    ");
    $st->execute([$uid, $friend_id, $friend_id, $uid, $uid, $friend_id, $uid, $friend_id, $friend_id, $uid]);
    if (!$st->fetch()) {
        out(["error" => "Not friends"], 403);
    }
    
    // Check if direct chat exists
    $st = $pdo->prepare("
        SELECT c.id FROM chats c
        JOIN chat_participants cp1 ON cp1.chat_id = c.id AND cp1.user_id = ?
        JOIN chat_participants cp2 ON cp2.chat_id = c.id AND cp2.user_id = ?
        WHERE c.type = 'direct'
        LIMIT 1
    ");
    $st->execute([$uid, $friend_id]);
    $chat_id = $st->fetchColumn();
    
    if (!$chat_id) {
        $pdo->beginTransaction();
        $st = $pdo->prepare("INSERT INTO chats (type, created_by) VALUES ('direct', ?)");
        $st->execute([$uid]);
        $chat_id = $pdo->lastInsertId();
        
        $st = $pdo->prepare("INSERT INTO chat_participants (chat_id, user_id) VALUES (?, ?), (?, ?)");
        $st->execute([$chat_id, $uid, $chat_id, $friend_id]);
        $pdo->commit();
    }
    
    out([
        "ok" => true,
        "chat_id" => (int)$chat_id,
        "chat" => ["id" => (int)$chat_id]
    ]);
}

if ($action === 'import_shared_setlist' && $method === 'POST') {
    try {
        $d = readJson();
        $setlist_id = (int)($d['setlist_id'] ?? 0);
        if ($setlist_id <= 0) out(["error" => "Invalid setlist"], 400);

        // Fetch original setlist
        $st = $pdo->prepare("SELECT * FROM setlists WHERE id = ? LIMIT 1");
        $st->execute([$setlist_id]);
        $orig = $st->fetch(PDO::FETCH_ASSOC);
        if (!$orig) out(["error" => "Setlist not found"], 404);

        $newName = trim((string)($orig['name'] ?? 'Setlist')) . ' (Պատճեն)';

        $pdo->beginTransaction();

        // Build INSERT dynamically from actual columns present in $orig
        $copySetlistCols = ['user_id', 'name'];
        $copySetlistVals = [$uid, $newName];
        if (array_key_exists('team_id', $orig)) {
            $copySetlistCols[] = 'team_id';
            $copySetlistVals[] = null;
        }
        foreach (['service_date', 'service_type', 'description'] as $optCol) {
            if (array_key_exists($optCol, $orig)) {
                $copySetlistCols[] = $optCol;
                $copySetlistVals[] = $orig[$optCol];
            }
        }
        $placeholders = implode(', ', array_fill(0, count($copySetlistCols), '?'));
        $stInsert = $pdo->prepare("INSERT INTO setlists (" . implode(', ', $copySetlistCols) . ") VALUES ({$placeholders})");
        $stInsert->execute($copySetlistVals);
        $newId = (int)$pdo->lastInsertId();

        $stItems = $pdo->prepare("SELECT * FROM setlist_items WHERE setlist_id = ? ORDER BY position ASC, id ASC");
        $stItems->execute([$setlist_id]);
        $items = $stItems->fetchAll(PDO::FETCH_ASSOC);

        if ($items) {
            $candidateItemCols = ['item_type', 'song_id', 'target_key', 'capo', 'is_required', 'title', 'position', 'notes'];
            $itemCols = ['setlist_id'];
            foreach ($candidateItemCols as $c) {
                if (array_key_exists($c, $items[0])) {
                    $itemCols[] = $c;
                }
            }
            $itemPlaceholders = implode(', ', array_fill(0, count($itemCols), '?'));
            $stInsertItem = $pdo->prepare("INSERT INTO setlist_items (" . implode(', ', $itemCols) . ") VALUES ({$itemPlaceholders})");
            foreach ($items as $it) {
                $rowVals = [$newId];
                foreach ($itemCols as $c) {
                    if ($c === 'setlist_id') continue;
                    $rowVals[] = $it[$c];
                }
                $stInsertItem->execute($rowVals);
            }
        }

        $pdo->commit();
        out(["ok" => true, "new_id" => $newId]);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        out(["error" => $e->getMessage()], 500);
    }
}

// 3. Delete/Clear a chat
if ($action === 'delete_chat' && $method === 'POST') {
    $d = readJson();
    $chat_id = (int)($d['chat_id'] ?? 0);
    $for_everyone = !empty($d['for_everyone']);
    
    // Verify participation
    $st = $pdo->prepare("SELECT 1 FROM chat_participants WHERE chat_id = ? AND user_id = ?");
    $st->execute([$chat_id, $uid]);
    if (!$st->fetch()) out(["error" => "Access denied"], 403);
    
    if ($for_everyone) {
        $st = $pdo->prepare("SELECT created_by FROM chats WHERE id = ? LIMIT 1");
        $st->execute([$chat_id]);
        $creatorId = (int)($st->fetchColumn() ?: 0);
        if ($creatorId !== $uid && !wp_chat_current_user_is_admin()) {
            out(["error" => "Only the chat creator can delete this chat for everyone"], 403);
        }

        $pdo->prepare("DELETE FROM chat_messages WHERE chat_id = ?")->execute([$chat_id]);
        $pdo->prepare("DELETE FROM chat_participants WHERE chat_id = ?")->execute([$chat_id]);
        $pdo->prepare("DELETE FROM chats WHERE id = ?")->execute([$chat_id]);
    } else {
        $pdo->prepare("UPDATE chat_participants SET cleared_at = NOW() WHERE chat_id = ? AND user_id = ?")->execute([$chat_id, $uid]);
    }
    
    out(["ok" => true]);
}

// 4. Get messages for a chat
if ($action === 'get_messages' && $method === 'GET') {
    $chat_id = (int)($_GET['chat_id'] ?? 0);
    
    // Check access
    $st = $pdo->prepare("SELECT cleared_at FROM chat_participants WHERE chat_id = ? AND user_id = ?");
    $st->execute([$chat_id, $uid]);
    $cleared_at = $st->fetchColumn();
    if ($cleared_at === false) out(["error" => "Access denied"], 403);

    try {
        $stActive = $pdo->prepare("
            UPDATE users
            SET last_active_at = NOW()
            WHERE id = ?
              AND (last_active_at IS NULL OR last_active_at < DATE_SUB(NOW(), INTERVAL 15 SECOND))
        ");
        $stActive->execute([$uid]);
    } catch (Throwable $e) {
        // Presence should not block chat loading on older or partially migrated installs.
    }
    
    // Get chat info for header
    $st = $pdo->prepare("SELECT type, name, created_by FROM chats WHERE id = ?");
    $st->execute([$chat_id]);
    $chat_info = $st->fetch(PDO::FETCH_ASSOC);

    // Determine if it's a 1-on-1 chat by counting participants
    $stCount = $pdo->prepare("SELECT COUNT(*) FROM chat_participants WHERE chat_id = ?");
    $stCount->execute([$chat_id]);
    $pCount = (int)$stCount->fetchColumn();

    if ($chat_info && $chat_info['type'] === 'direct') {
        $st = $pdo->prepare("SELECT u.id as other_user_id, u.name, u.email, u.avatar_gradient, u.last_active_at, TIMESTAMPDIFF(SECOND, u.last_active_at, NOW()) as seconds_since_active FROM chat_participants cp JOIN users u ON cp.user_id = u.id WHERE cp.chat_id = ? AND u.id != ?");
        $st->execute([$chat_id, $uid]);
        $other = $st->fetch(PDO::FETCH_ASSOC);
        if ($other) {
            $chat_info['other_user_id'] = (int)$other['other_user_id'];
            $chat_info['display_name'] = !empty($other['name']) ? $other['name'] : explode('@', $other['email'])[0];
            $chat_info['avatar_gradient'] = $other['avatar_gradient'] ?? null;
            $chat_info['last_active_at'] = $other['last_active_at'];
            $chat_info['seconds_since_active'] = $other['seconds_since_active'];
        } else {
            $chat_info['other_user_id'] = 0;
            $chat_info['display_name'] = 'Ընկեր';
            $chat_info['avatar_gradient'] = null;
        }

        try {
            $stReadState = $pdo->prepare("
                SELECT COALESCE(MAX(COALESCE(cp.last_read_message_id, 0)), 0)
                FROM chat_participants cp
                WHERE cp.chat_id = ?
                  AND cp.user_id != ?
            ");
            $stReadState->execute([$chat_id, $uid]);
            $chat_info['other_last_read_message_id'] = (int)($stReadState->fetchColumn() ?: 0);
        } catch (Throwable $e) {
            $chat_info['other_last_read_message_id'] = 0;
        }
    } else if ($chat_info) {
        $chat_info['display_name'] = !empty($chat_info['name']) ? $chat_info['name'] : 'Խումբ';
        $chat_info['avatar_gradient'] = null;
    }
    
    $before_id = (int)($_GET['before_id'] ?? 0);
    $after_id = (int)($_GET['after_id'] ?? 0);

    $sql = "
        SELECT * FROM (
            SELECT 
                m.id, 
                m.user_id, 
                u.name as user_name, 
                u.avatar_gradient as user_avatar_gradient,
                m.message, 
                m.setlist_id, 
                m.created_at,
                COALESCE(m.is_edited, 0) as is_edited,
                s.name as setlist_name,
                s.service_date as setlist_date,
                s.service_type as setlist_type,
                (SELECT COUNT(*) FROM setlist_items si WHERE si.setlist_id = s.id) as setlist_items_count
            FROM chat_messages m
            JOIN users u ON m.user_id = u.id
            LEFT JOIN setlists s ON m.setlist_id = s.id
            WHERE m.chat_id = :chat_id 
              AND (m.is_deleted IS NULL OR m.is_deleted = 0)
              AND (:cleared_at1 IS NULL OR m.created_at > :cleared_at2)
              " . ($before_id > 0 ? " AND m.id < :before_id " : "") . "
              " . ($after_id > 0 ? " AND m.id > :after_id " : "") . "
            ORDER BY m.created_at DESC
            LIMIT 50
        ) sub
        ORDER BY created_at ASC
    ";
    
    $st = $pdo->prepare($sql);
    $st->bindValue(':chat_id', $chat_id, PDO::PARAM_INT);
    $st->bindValue(':cleared_at1', $cleared_at);
    $st->bindValue(':cleared_at2', $cleared_at);
    if ($before_id > 0) {
        $st->bindValue(':before_id', $before_id, PDO::PARAM_INT);
    }
    if ($after_id > 0) {
        $st->bindValue(':after_id', $after_id, PDO::PARAM_INT);
    }
    $st->execute();
    $messages = $st->fetchAll(PDO::FETCH_ASSOC);

    $edited_messages = [];
    $deleted_ids = [];
    if ($after_id > 0) {
        try {
            $stEdited = $pdo->prepare("
                SELECT 
                    m.id, 
                    m.user_id, 
                    u.name as user_name, 
                    m.message, 
                    m.setlist_id, 
                    m.created_at,
                    COALESCE(m.is_edited, 0) as is_edited,
                    s.name as setlist_name,
                    s.service_date as setlist_date,
                    s.service_type as setlist_type,
                    (SELECT COUNT(*) FROM setlist_items si WHERE si.setlist_id = s.id) as setlist_items_count
                FROM chat_messages m
                JOIN users u ON m.user_id = u.id
                LEFT JOIN setlists s ON m.setlist_id = s.id
                WHERE m.chat_id = ?
                  AND m.id <= ?
                  AND m.is_edited = 1
                  AND (m.is_deleted IS NULL OR m.is_deleted = 0)
                  AND m.updated_at >= DATE_SUB(NOW(), INTERVAL 2 MINUTE)
            ");
            $stEdited->execute([$chat_id, $after_id]);
            $edited_messages = $stEdited->fetchAll(PDO::FETCH_ASSOC);

            $stDeleted = $pdo->prepare("
                SELECT m.id
                FROM chat_messages m
                WHERE m.chat_id = ?
                  AND m.is_deleted = 1
                  AND m.updated_at >= DATE_SUB(NOW(), INTERVAL 2 MINUTE)
            ");
            $stDeleted->execute([$chat_id]);
            $deleted_ids = array_map('intval', $stDeleted->fetchAll(PDO::FETCH_COLUMN));
        } catch (Throwable $e) {}
    }

    try {
        $stRead = $pdo->prepare("
            SELECT MAX(m.id)
            FROM chat_messages m
            WHERE m.chat_id = ?
              AND ( ? IS NULL OR m.created_at > ? )
        ");
        $stRead->execute([$chat_id, $cleared_at, $cleared_at]);
        $lastVisibleMessageId = (int)($stRead->fetchColumn() ?: 0);
        if ($lastVisibleMessageId > 0) {
            $stMark = $pdo->prepare("
                UPDATE chat_participants
                SET last_read_message_id = GREATEST(COALESCE(last_read_message_id, 0), ?)
                WHERE chat_id = ? AND user_id = ?
            ");
            $stMark->execute([$lastVisibleMessageId, $chat_id, $uid]);
        }
    } catch (Throwable $e) {
        // Read tracking should not break message loading.
    }

    out([
        "ok" => true, 
        "chat_info" => $chat_info ?: ["display_name" => "Չաթ"], 
        "messages" => $messages,
        "edited_messages" => $edited_messages,
        "deleted_ids" => $deleted_ids
    ]);
}

// 5. Send a message
if ($action === 'send_message' && $method === 'POST') {
    $d = readJson();
    $chat_id = (int)($d['chat_id'] ?? 0);
    $message = trim($d['message'] ?? '');
    
    // Check access
    $st = $pdo->prepare("SELECT 1 FROM chat_participants WHERE chat_id = ? AND user_id = ?");
    $st->execute([$chat_id, $uid]);
    if (!$st->fetch()) out(["error" => "Access denied"], 403);
    
    $setlist_id = isset($d['setlist_id']) ? (int)$d['setlist_id'] : 0;
    $can_edit = !empty($d['can_edit']) ? 1 : 0;
    
    $setlist_name = null;
    $setlist_date = null;
    $setlist_type = null;
    $setlist_items_count = 0;

    // Check permission to send this setlist
    if ($setlist_id > 0) {
        if (!wp_chat_user_can_read_setlist($pdo, $setlist_id, $uid)) {
            out(["error" => "Setlist access denied"], 403);
        }
        $stS = $pdo->prepare("SELECT name, service_date, service_type, (SELECT COUNT(*) FROM setlist_items si WHERE si.setlist_id = setlists.id) as items_count FROM setlists WHERE id = ? LIMIT 1");
        $stS->execute([$setlist_id]);
        $sRow = $stS->fetch(PDO::FETCH_ASSOC);
        if ($sRow) {
            $setlist_name = $sRow['name'];
            $setlist_date = $sRow['service_date'];
            $setlist_type = $sRow['service_type'];
            $setlist_items_count = (int)($sRow['items_count'] ?? 0);
            if ($message === '') {
                $message = 'Հրավիրում եմ միանալ «' . ($setlist_name ?: 'Երգացանկ') . '» երգացանկին';
            }
        }
    }

    if (trim($message) === '' && $setlist_id <= 0) {
        out(["error" => "Empty message"], 400);
    }
    
    $st = $pdo->prepare("INSERT INTO chat_messages (chat_id, user_id, message, setlist_id) VALUES (?, ?, ?, ?)");
    $st->execute([$chat_id, $uid, $message, $setlist_id > 0 ? $setlist_id : null]);
    $msg_id = $pdo->lastInsertId();
    
    $st = $pdo->prepare("SELECT cp.user_id, u.email FROM chat_participants cp JOIN users u ON u.id = cp.user_id WHERE cp.chat_id = ? AND cp.user_id != ?");
    $st->execute([$chat_id, $uid]);
    $others = $st->fetchAll(PDO::FETCH_ASSOC);

    if ($setlist_id > 0) {
        // Grant read access to the setlist for each other participant
        foreach ($others as $other) {
            $oid = (int)$other['user_id'];
            $oemail = $other['email'];
            
            $st_access = $pdo->prepare("
                INSERT INTO setlist_user_access 
                  (setlist_id, owner_user_id, grantee_user_id, grantee_email, expires_at, revoked_at, can_edit) 
                VALUES (?, ?, ?, ?, NULL, NULL, ?)
                ON DUPLICATE KEY UPDATE 
                  revoked_at = NULL, 
                  expires_at = NULL,
                  can_edit = VALUES(can_edit),
                  updated_at = NOW()
            ");
            $st_access->execute([$setlist_id, $uid, $oid, $oemail, $can_edit]);
        }
    }
    
    // Send pushes
    require_once __DIR__ . '/push_service.php';
    $senderName = $_SESSION['name'] ?? $_SESSION['username'] ?? 'Someone';
    foreach ($others as $other) {
        $oid = (int)$other['user_id'];
        // Re-enable their chat if they cleared it
        $pdo->prepare("UPDATE chat_participants SET cleared_at = NULL WHERE chat_id = ? AND user_id = ?")->execute([$chat_id, $oid]);
        
        $push_title = wp_chat_compact_push_title((string)$senderName);
        $push_msg = wp_chat_compact_push_body((string)$message, $setlist_id > 0, (string)($setlist_name ?? ''));
        wp_push_send_to_user($pdo, $oid, $push_title, $push_msg, "/chat/$chat_id", [
            'type' => 'chat',
            'chat_id' => $chat_id,
            'sender_id' => (int)($_SESSION['user_id'] ?? 0),
            'sender_name' => (string)$senderName,
        ]);
    }
    
    $st = $pdo->prepare("SELECT u.name as user_name, m.created_at FROM chat_messages m JOIN users u ON u.id = m.user_id WHERE m.id = ?");
    $st->execute([$msg_id]);
    $res = $st->fetch(PDO::FETCH_ASSOC);
    
    out([
        "ok" => true, 
        "id" => $msg_id, 
        "user_name" => $res['user_name'], 
        "created_at" => $res['created_at'],
        "message" => $message,
        "setlist_id" => $setlist_id > 0 ? $setlist_id : null,
        "setlist_name" => $setlist_name,
        "setlist_date" => $setlist_date,
        "setlist_type" => $setlist_type,
        "setlist_items_count" => $setlist_items_count
    ]);
}

// 5.1 Edit message
if ($action === 'edit_message' && $method === 'POST') {
    $d = readJson();
    $message_id = (int)($d['message_id'] ?? 0);
    $text = trim($d['message'] ?? '');

    if ($message_id <= 0 || $text === '') {
        out(["error" => "Invalid message or text"], 400);
    }

    $st = $pdo->prepare("SELECT chat_id, user_id, message, is_deleted FROM chat_messages WHERE id = ?");
    $st->execute([$message_id]);
    $msg = $st->fetch(PDO::FETCH_ASSOC);
    if (!$msg || !empty($msg['is_deleted'])) {
        out(["error" => "Message not found"], 404);
    }

    if ((int)$msg['user_id'] !== $uid) {
        out(["error" => "You can only edit your own messages"], 403);
    }

    if (strpos($msg['message'], 'CALL:') === 0) {
        out(["error" => "Call messages cannot be edited"], 400);
    }

    $st = $pdo->prepare("SELECT 1 FROM chat_participants WHERE chat_id = ? AND user_id = ?");
    $st->execute([(int)$msg['chat_id'], $uid]);
    if (!$st->fetch()) {
        out(["error" => "Access denied"], 403);
    }

    $st = $pdo->prepare("UPDATE chat_messages SET message = ?, is_edited = 1, updated_at = NOW() WHERE id = ?");
    $st->execute([$text, $message_id]);

    out([
        "ok" => true,
        "id" => $message_id,
        "chat_id" => (int)$msg['chat_id'],
        "message" => $text,
        "is_edited" => 1
    ]);
}

// 5.2 Delete message
if ($action === 'delete_message' && $method === 'POST') {
    $d = readJson();
    $message_id = (int)($d['message_id'] ?? 0);

    if ($message_id <= 0) {
        out(["error" => "Invalid message id"], 400);
    }

    $st = $pdo->prepare("
        SELECT m.id, m.chat_id, m.user_id, c.type as chat_type, c.created_by as chat_creator
        FROM chat_messages m
        JOIN chats c ON c.id = m.chat_id
        WHERE m.id = ?
    ");
    $st->execute([$message_id]);
    $msg = $st->fetch(PDO::FETCH_ASSOC);
    if (!$msg) {
        out(["error" => "Message not found"], 404);
    }

    $canDelete = false;
    if ((int)$msg['user_id'] === $uid) {
        $canDelete = true;
    } else if ($msg['chat_type'] === 'group' && (int)$msg['chat_creator'] === $uid) {
        $canDelete = true;
    }

    if (!$canDelete) {
        out(["error" => "Permission denied to delete this message"], 403);
    }

    $st = $pdo->prepare("UPDATE chat_messages SET is_deleted = 1, updated_at = NOW() WHERE id = ?");
    $st->execute([$message_id]);

    out([
        "ok" => true,
        "id" => $message_id,
        "chat_id" => (int)$msg['chat_id'],
        "is_deleted" => 1
    ]);
}

// 6. Create Group
if ($action === 'create_group' && $method === 'POST') {
    $d = readJson();
    $name = trim($d['name'] ?? 'Group Chat');
    $friend_ids = $d['friend_ids'] ?? []; // array of IDs
    
    if (empty($friend_ids) || !is_array($friend_ids)) out(["error" => "No friends selected"], 400);
    
    $pdo->beginTransaction();
    $st = $pdo->prepare("INSERT INTO chats (type, name, created_by) VALUES ('group', ?, ?)");
    $st->execute([$name, $uid]);
    $chat_id = $pdo->lastInsertId();
    
    $st = $pdo->prepare("INSERT INTO chat_participants (chat_id, user_id) VALUES (?, ?)");
    $st->execute([$chat_id, $uid]); // add creator
    
    foreach ($friend_ids as $fid) {
        // verify friendship
        $st2 = $pdo->prepare("SELECT status FROM friends WHERE ((user_id_1 = ? AND user_id_2 = ?) OR (user_id_1 = ? AND user_id_2 = ?)) AND status = 'accepted'");
        $st2->execute([$uid, $fid, $fid, $uid]);
        if ($st2->fetch()) {
            $st->execute([$chat_id, $fid]);
        }
    }
    $pdo->commit();
    out(["ok" => true, "chat_id" => (int)$chat_id]);
}

// Get group members
if ($action === 'get_group_members' && $method === 'GET') {
    $chat_id = (int)($_GET['chat_id'] ?? 0);
    // verify participant
    $st = $pdo->prepare("SELECT 1 FROM chat_participants WHERE chat_id = ? AND user_id = ?");
    $st->execute([$chat_id, $uid]);
    if (!$st->fetch()) out(["error" => "Access denied"], 403);

    // get type
    $st = $pdo->prepare("SELECT type, created_by FROM chats WHERE id = ?");
    $st->execute([$chat_id]);
    $chat = $st->fetch(PDO::FETCH_ASSOC);
    if (!$chat || $chat['type'] !== 'group') out(["error" => "Not a group"], 400);

    $st = $pdo->prepare("
        SELECT u.id, COALESCE(NULLIF(u.name,''), SUBSTRING_INDEX(u.email,'@',1)) as name, u.email,
               u.avatar_gradient,
               IF(u.id = ?, 1, 0) as is_creator
        FROM chat_participants cp
        JOIN users u ON u.id = cp.user_id
        WHERE cp.chat_id = ?
        ORDER BY is_creator DESC, u.name ASC
    ");
    $st->execute([(int)$chat['created_by'], $chat_id]);
    out(["ok" => true, "members" => $st->fetchAll(PDO::FETCH_ASSOC)]);
}

// Add member to group
if ($action === 'add_group_member' && $method === 'POST') {
    $d = readJson();
    $chat_id = (int)($d['chat_id'] ?? 0);
    $new_user_id = (int)($d['user_id'] ?? 0);

    // Verify requester is creator
    $st = $pdo->prepare("SELECT created_by, type FROM chats WHERE id = ?");
    $st->execute([$chat_id]);
    $chat = $st->fetch(PDO::FETCH_ASSOC);
    if (!$chat || $chat['type'] !== 'group') out(["error" => "Not a group"], 400);
    if ((int)$chat['created_by'] !== $uid) out(["error" => "Only group creator can add members"], 403);

    // Verify friendship
    $st = $pdo->prepare("SELECT 1 FROM friends WHERE ((user_id_1 = ? AND user_id_2 = ?) OR (user_id_1 = ? AND user_id_2 = ?)) AND status = 'accepted'");
    $st->execute([$uid, $new_user_id, $new_user_id, $uid]);
    if (!$st->fetch()) out(["error" => "Not friends"], 403);

    // Already in group?
    $st = $pdo->prepare("SELECT 1 FROM chat_participants WHERE chat_id = ? AND user_id = ?");
    $st->execute([$chat_id, $new_user_id]);
    if ($st->fetch()) out(["ok" => true, "already_member" => true]);

    $pdo->prepare("INSERT INTO chat_participants (chat_id, user_id) VALUES (?, ?)")->execute([$chat_id, $new_user_id]);
    out(["ok" => true]);
}

// Remove member from group
if ($action === 'remove_group_member' && $method === 'POST') {
    $d = readJson();
    $chat_id = (int)($d['chat_id'] ?? 0);
    $remove_user_id = (int)($d['user_id'] ?? 0);

    // Verify requester is creator
    $st = $pdo->prepare("SELECT created_by, type FROM chats WHERE id = ?");
    $st->execute([$chat_id]);
    $chat = $st->fetch(PDO::FETCH_ASSOC);
    if (!$chat || $chat['type'] !== 'group') out(["error" => "Not a group"], 400);
    if ((int)$chat['created_by'] !== $uid) out(["error" => "Only group creator can remove members"], 403);
    if ($remove_user_id === $uid) out(["error" => "Cannot remove yourself"], 400);

    $pdo->prepare("DELETE FROM chat_participants WHERE chat_id = ? AND user_id = ?")->execute([$chat_id, $remove_user_id]);
    out(["ok" => true]);
}

// Leave group (non-creator)
if ($action === 'leave_group' && $method === 'POST') {
    $d = readJson();
    $chat_id = (int)($d['chat_id'] ?? 0);

    $st = $pdo->prepare("SELECT created_by, type FROM chats WHERE id = ?");
    $st->execute([$chat_id]);
    $chat = $st->fetch(PDO::FETCH_ASSOC);
    if (!$chat || $chat['type'] !== 'group') out(["error" => "Not a group"], 400);
    if ((int)$chat['created_by'] === $uid) out(["error" => "Creator cannot leave. Transfer ownership or delete the group."], 403);

    // Verify participant
    $st = $pdo->prepare("SELECT 1 FROM chat_participants WHERE chat_id = ? AND user_id = ?");
    $st->execute([$chat_id, $uid]);
    if (!$st->fetch()) out(["error" => "Not a member"], 403);

    $pdo->prepare("DELETE FROM chat_participants WHERE chat_id = ? AND user_id = ?")->execute([$chat_id, $uid]);
    out(["ok" => true]);
}

// Rename group (creator only)
if ($action === 'rename_group' && $method === 'POST') {
    $d = readJson();
    $chat_id = (int)($d['chat_id'] ?? 0);
    $new_name = trim($d['name'] ?? '');

    if (empty($new_name)) out(["error" => "Name required"], 400);

    $st = $pdo->prepare("SELECT created_by, type FROM chats WHERE id = ?");
    $st->execute([$chat_id]);
    $chat = $st->fetch(PDO::FETCH_ASSOC);
    if (!$chat || $chat['type'] !== 'group') out(["error" => "Not a group"], 400);
    if ((int)$chat['created_by'] !== $uid) out(["error" => "Only group creator can rename"], 403);

    $pdo->prepare("UPDATE chats SET name = ? WHERE id = ?")->execute([$new_name, $chat_id]);
    out(["ok" => true]);
}

// ==========================================
// AUDIO CALLING & WEBRTC SIGNALING API
// ==========================================

if ($action === 'call_config' && $method === 'GET') {
    out([
        "ok" => true,
        "ice_servers" => wp_chat_ice_servers($uid),
        "poll_interval_ms" => 1200,
        "ring_timeout_sec" => 45,
    ]);
}

// Start call
if ($action === 'start_call' && $method === 'POST') {
    wp_chat_require_same_origin_call_request();
    $d = readJson();
    $chat_id = (int)($d['chat_id'] ?? 0);
    $target_id = (int)($d['target_id'] ?? 0);

    if ($target_id === $uid) out(["error" => "You cannot call yourself", "code" => "invalid_target"], 400);

    if ($chat_id <= 0 && $target_id > 0) {
        $stFriend = $pdo->prepare("
            SELECT 1
            FROM friends
            WHERE status = 'accepted'
              AND ((user_id_1 = ? AND user_id_2 = ?) OR (user_id_1 = ? AND user_id_2 = ?))
            LIMIT 1
        ");
        $stFriend->execute([$uid, $target_id, $target_id, $uid]);
        if (!$stFriend->fetchColumn()) {
            out(["error" => "Calls are available between friends", "code" => "not_friends"], 403);
        }

        $st = $pdo->prepare("
            SELECT c.id FROM chats c
            JOIN chat_participants cp1 ON cp1.chat_id = c.id AND cp1.user_id = ?
            JOIN chat_participants cp2 ON cp2.chat_id = c.id AND cp2.user_id = ?
            WHERE c.type = 'direct'
            LIMIT 1
        ");
        $st->execute([$uid, $target_id]);
        $chat_id = (int)($st->fetchColumn() ?: 0);

        if (!$chat_id) {
            try {
                $pdo->beginTransaction();
                $stUser = $pdo->prepare("SELECT id FROM users WHERE id = ? LIMIT 1");
                $stUser->execute([$target_id]);
                if (!$stUser->fetchColumn()) {
                    $pdo->rollBack();
                    out(["error" => "Target user not found", "code" => "invalid_target"], 404);
                }
                $st = $pdo->prepare("INSERT INTO chats (type, created_by) VALUES ('direct', ?)");
                $st->execute([$uid]);
                $chat_id = (int)$pdo->lastInsertId();
                $st = $pdo->prepare("INSERT INTO chat_participants (chat_id, user_id) VALUES (?, ?), (?, ?)");
                $st->execute([$chat_id, $uid, $chat_id, $target_id]);
                $pdo->commit();
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                error_log('Direct call chat creation failed: ' . $e->getMessage());
                out(["error" => "Could not prepare the call", "code" => "call_setup_failed"], 500);
            }
        }
    }

    if ($chat_id <= 0 || !wp_chat_user_is_chat_participant($pdo, $chat_id, $uid)) {
        out(["error" => "Access denied", "code" => "chat_access_denied"], 403);
    }

    if ($target_id <= 0 && $chat_id > 0) {
        $st = $pdo->prepare("SELECT user_id FROM chat_participants WHERE chat_id = ? AND user_id != ? LIMIT 1");
        $st->execute([$chat_id, $uid]);
        $target_id = (int)($st->fetchColumn() ?: 0);
    }

    if ($target_id <= 0) out(["error" => "Invalid target user"], 400);
    if (!wp_chat_user_is_chat_participant($pdo, $chat_id, $target_id)) {
        out(["error" => "Target is not a chat participant", "code" => "invalid_target"], 403);
    }

    wp_chat_cleanup_call_data($pdo);

    $rate = $pdo->prepare("SELECT COUNT(*) FROM chat_calls WHERE caller_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 1 MINUTE)");
    $rate->execute([$uid]);
    if ((int)$rate->fetchColumn() >= 5) {
        out(["error" => "Too many call attempts", "code" => "rate_limited"], 429);
    }

    try {
        $pdo->beginTransaction();
        $busy = $pdo->prepare("
            SELECT id, caller_id, target_id, status
            FROM chat_calls
            WHERE status IN ('calling', 'active')
              AND (caller_id IN (?, ?) OR target_id IN (?, ?))
            ORDER BY id DESC
            LIMIT 1
            FOR UPDATE
        ");
        $busy->execute([$uid, $target_id, $uid, $target_id]);
        $busyCall = $busy->fetch(PDO::FETCH_ASSOC);
        if ($busyCall) {
            $pdo->rollBack();
            out(["error" => "User is already in another call", "code" => "busy"], 409);
        }

        $stMsg = $pdo->prepare("INSERT INTO chat_messages (chat_id, user_id, message, created_at) VALUES (?, ?, ?, NOW())");
        $stMsg->execute([$chat_id, $uid, 'CALL:calling:0']);
        $msg_id = (int)$pdo->lastInsertId();

        $st = $pdo->prepare("INSERT INTO chat_calls (chat_id, caller_id, target_id, status, message_id, heartbeat_at) VALUES (?, ?, ?, 'calling', ?, NOW())");
        $st->execute([$chat_id, $uid, $target_id, $msg_id]);
        $call_id = (int)$pdo->lastInsertId();
        $pdo->prepare("UPDATE chat_messages SET message = ? WHERE id = ?")->execute(["CALL:calling:{$call_id}", $msg_id]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        error_log('Call start transaction failed: ' . $e->getMessage());
        out(["error" => "Call could not be started", "code" => "call_start_failed"], 500);
    }

    try {
        require_once __DIR__ . '/push_service.php';
        $senderName = $_SESSION['name'] ?? $_SESSION['username'] ?? 'Someone';
        $pushTitle = "📞 " . wp_chat_compact_push_title((string)$senderName);
        $pushBody = "Մուտքային աուդիոզանգ...";
        $pushRes = wp_push_send_to_user($pdo, $target_id, $pushTitle, $pushBody, "/chat/$chat_id?call_id=$call_id", [
            'type' => 'call',
            'tag' => "worship-call-$call_id",
            'call_id' => $call_id
        ]);
        if (empty($pushRes['ok'])) {
            error_log("Call push to user $target_id: " . ($pushRes['message'] ?? 'not sent'));
        }
    } catch (Throwable $pushErr) {
        error_log('Call push notification failed (non-fatal): ' . $pushErr->getMessage());
    }

    out(["ok" => true, "call_id" => $call_id, "target_id" => $target_id, "chat_id" => $chat_id]);
}

// Respond to call (accept / decline)
if ($action === 'respond_call' && $method === 'POST') {
    wp_chat_require_same_origin_call_request();
    $d = readJson();
    $call_id = (int)($d['call_id'] ?? 0);
    $response = trim($d['response'] ?? '');

    if (!in_array($response, ['accept', 'decline'], true)) {
        out(["error" => "Invalid call response"], 400);
    }

    $call = wp_chat_call_by_id($pdo, $call_id);
    if (!$call) out(["error" => "Call not found"], 404);
    wp_chat_require_call_party($call, $uid);
    if ((int)$call['target_id'] !== $uid) {
        out(["error" => "Only the call recipient can respond"], 403);
    }

    if ($response === 'accept') {
        if (($call['status'] ?? '') === 'active') {
            out([
                "ok" => true,
                "status" => "active",
                "started_at" => $call['started_at'] ?? null,
            ]);
        }
        $st = $pdo->prepare("UPDATE chat_calls SET status = 'active', started_at = COALESCE(started_at, NOW()), heartbeat_at = NOW() WHERE id = ? AND target_id = ? AND status = 'calling'");
        $st->execute([$call_id, $uid]);
        if ($st->rowCount() !== 1) {
            $check = wp_chat_call_by_id($pdo, $call_id);
            if ($check && ($check['status'] ?? '') === 'active') {
                out([
                    "ok" => true,
                    "status" => "active",
                    "started_at" => $check['started_at'] ?? null,
                ]);
            }
            out(["error" => "Call is no longer available", "code" => "call_not_ringing"], 409);
        }
        wp_chat_update_call_message($pdo, $call, 'active');
    } else {
        $st = $pdo->prepare("UPDATE chat_calls SET status = 'declined', ended_at = NOW(), ended_by = ?, end_reason = 'declined' WHERE id = ? AND target_id = ? AND status = 'calling'");
        $st->execute([$uid, $call_id, $uid]);
        if ($st->rowCount() !== 1) {
            out(["error" => "Call is no longer available", "code" => "call_not_ringing"], 409);
        }
        wp_chat_update_call_message($pdo, $call, 'declined');
        $pdo->prepare("DELETE FROM chat_call_signals WHERE call_id = ?")->execute([$call_id]);
    }

    $updated = wp_chat_call_by_id($pdo, $call_id);
    out([
        "ok" => true,
        "status" => $response === 'accept' ? 'active' : 'declined',
        "started_at" => $updated['started_at'] ?? null,
    ]);
}

// Send WebRTC signal (offer, answer, ice)
if ($action === 'send_call_signal' && $method === 'POST') {
    wp_chat_require_same_origin_call_request();
    $d = readJson();
    $call_id = (int)($d['call_id'] ?? 0);
    $receiver_id = (int)($d['receiver_id'] ?? 0);
    $type = trim($d['type'] ?? '');
    $payload = is_string($d['payload'] ?? null) ? $d['payload'] : json_encode($d['payload'] ?? []);

    if ($call_id <= 0 || $receiver_id <= 0 || !in_array($type, ['offer', 'answer', 'ice'], true)) {
        out(["error" => "Invalid signal parameters"], 400);
    }
    if (strlen($payload) > 262144) {
        out(["error" => "Signal payload is too large"], 413);
    }
    json_decode($payload, true);
    if (json_last_error() !== JSON_ERROR_NONE) {
        out(["error" => "Invalid signal payload"], 400);
    }

    $call = wp_chat_call_by_id($pdo, $call_id);
    if (!$call) out(["error" => "Call not found"], 404);
    wp_chat_require_call_party($call, $uid);
    if ((string)$call['status'] !== 'active') {
        out(["error" => "Call is not active", "code" => "call_not_active"], 409);
    }
    $expectedReceiver = (int)$call['caller_id'] === $uid
        ? (int)$call['target_id']
        : (int)$call['caller_id'];
    if ($receiver_id !== $expectedReceiver) {
        out(["error" => "Invalid signal recipient"], 403);
    }

    $st = $pdo->prepare("INSERT INTO chat_call_signals (call_id, sender_id, receiver_id, type, payload) VALUES (?, ?, ?, ?, ?)");
    $st->execute([$call_id, $uid, $receiver_id, $type, $payload]);

    out(["ok" => true]);
}

if ($action === 'ack_call_signals' && $method === 'POST') {
    wp_chat_require_same_origin_call_request();
    $d = readJson();
    $callId = (int)($d['call_id'] ?? 0);
    $signalIds = array_values(array_unique(array_filter(array_map('intval', (array)($d['signal_ids'] ?? [])))));
    if ($callId <= 0 || !$signalIds || count($signalIds) > 100) {
        out(["error" => "Invalid signal acknowledgement"], 400);
    }
    $call = wp_chat_call_by_id($pdo, $callId);
    if (!$call) out(["error" => "Call not found"], 404);
    wp_chat_require_call_party($call, $uid);

    $placeholders = implode(',', array_fill(0, count($signalIds), '?'));
    $params = array_merge([$callId, $uid], $signalIds);
    $st = $pdo->prepare("UPDATE chat_call_signals SET consumed_at = COALESCE(consumed_at, NOW()) WHERE call_id = ? AND receiver_id = ? AND id IN ($placeholders)");
    $st->execute($params);
    out(["ok" => true, "acknowledged" => $st->rowCount()]);
}

if ($action === 'heartbeat_call' && $method === 'POST') {
    wp_chat_require_same_origin_call_request();
    $d = readJson();
    $callId = (int)($d['call_id'] ?? 0);
    $call = wp_chat_call_by_id($pdo, $callId);
    if (!$call) out(["error" => "Call not found"], 404);
    wp_chat_require_call_party($call, $uid);
    if ((string)$call['status'] !== 'active') {
        out(["error" => "Call is not active", "code" => "call_not_active"], 409);
    }
    $pdo->prepare("UPDATE chat_calls SET heartbeat_at = NOW() WHERE id = ? AND status = 'active'")->execute([$callId]);
    out(["ok" => true]);
}

// Poll call status and incoming signals / incoming calls
if ($action === 'poll_call_status' && ($method === 'GET' || $method === 'POST')) {
    $chat_id = (int)($_REQUEST['chat_id'] ?? 0);
    $call_id = (int)($_REQUEST['call_id'] ?? 0);
    $last_signal_id = (int)($_REQUEST['last_signal_id'] ?? 0);

    wp_chat_cleanup_call_data($pdo);

    $callInfo = null;
    if ($call_id > 0) {
        $st = $pdo->prepare("
            SELECT c.*, 
                   u.name as caller_name, u.email as caller_email, u.avatar_gradient as caller_avatar_gradient,
                   tu.name as target_name, tu.email as target_email, tu.avatar_gradient as target_avatar_gradient
            FROM chat_calls c 
            JOIN users u ON u.id = c.caller_id 
            LEFT JOIN users tu ON tu.id = c.target_id
            WHERE c.id = ?
              AND (c.caller_id = ? OR c.target_id = ?)
            LIMIT 1
        ");
        $st->execute([$call_id, $uid, $uid]);
        $callInfo = $st->fetch(PDO::FETCH_ASSOC);
    } else {
        $st = $pdo->prepare("
            SELECT c.*, 
                   u.name as caller_name, u.email as caller_email, u.avatar_gradient as caller_avatar_gradient,
                   tu.name as target_name, tu.email as target_email, tu.avatar_gradient as target_avatar_gradient
            FROM chat_calls c
            JOIN users u ON u.id = c.caller_id
            LEFT JOIN users tu ON tu.id = c.target_id
            WHERE c.status IN ('calling', 'active')
              AND (c.caller_id = ? OR c.target_id = ?)
              AND (? <= 0 OR c.chat_id = ?)
            ORDER BY c.id DESC LIMIT 1
        ");
        $st->execute([$uid, $uid, $chat_id, $chat_id]);
        $callInfo = $st->fetch(PDO::FETCH_ASSOC);
    }

    $signals = [];
    $activeCallId = $callInfo ? (int)$callInfo['id'] : $call_id;
    if ($activeCallId > 0) {
        $stSignals = $pdo->prepare("
            SELECT id, sender_id, receiver_id, type, payload, created_at
            FROM chat_call_signals
            WHERE call_id = ?
              AND receiver_id = ?
              AND consumed_at IS NULL
              AND id > ?
            ORDER BY id ASC
            LIMIT 100
        ");
        $stSignals->execute([$activeCallId, $uid, $last_signal_id]);
        $signals = $stSignals->fetchAll(PDO::FETCH_ASSOC);
    }

    out([
        "ok" => true,
        "call" => $callInfo ?: null,
        "signals" => $signals
    ]);
}

// End call
if ($action === 'end_call' && $method === 'POST') {
    wp_chat_require_same_origin_call_request();
    $d = readJson();
    $call_id = (int)($d['call_id'] ?? 0);
    $call = wp_chat_call_by_id($pdo, $call_id);
    if (!$call) out(["error" => "Call not found"], 404);
    wp_chat_require_call_party($call, $uid);

    $previousStatus = (string)$call['status'];
    if (!in_array($previousStatus, ['calling', 'active'], true)) {
        out(["ok" => true, "status" => $previousStatus]);
    }

    if ($previousStatus === 'active') {
        $nextStatus = 'ended';
        $reason = 'hangup';
    } elseif ((int)$call['target_id'] === $uid) {
        $nextStatus = 'declined';
        $reason = 'declined';
    } else {
        $nextStatus = 'missed';
        $reason = 'cancelled';
    }

    $st = $pdo->prepare("
        UPDATE chat_calls
        SET status = ?, ended_at = NOW(), ended_by = ?, end_reason = ?
        WHERE id = ? AND status = ?
    ");
    $st->execute([$nextStatus, $uid, $reason, $call_id, $previousStatus]);
    if ($st->rowCount() === 1) {
        wp_chat_update_call_message($pdo, $call, $nextStatus);
        $pdo->prepare("DELETE FROM chat_call_signals WHERE call_id = ?")->execute([$call_id]);
    }
    out(["ok" => true, "status" => $nextStatus]);
}

out(["error" => "Invalid action"], 400);
