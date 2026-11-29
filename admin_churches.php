<?php
declare(strict_types=1);
require_once __DIR__ . '/admin_access.php';
require_once __DIR__ . '/runtime_config.php';
require_once __DIR__ . '/admin_i18n.php';
require_once __DIR__ . '/admin_pwa_bootstrap.php';

$access = wp_admin_require_access('/admin_churches.php');
$adminUser = $access['user'];
$adminDisplayName = trim((string)($adminUser['name'] ?? 'Admin'));
$adminUid = (int)($adminUser['id'] ?? $_SESSION['user_id'] ?? 1);

$pdo = null;
$dbError = '';
try {
    $pdo = wp_runtime_open_pdo();
    $pdo->exec("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci");
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS churches (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT,
            name VARCHAR(160) NOT NULL,
            city VARCHAR(120) NOT NULL DEFAULT '',
            description TEXT NULL,
            service_time VARCHAR(120) NOT NULL DEFAULT '',
            invite_code VARCHAR(32) NOT NULL DEFAULT '',
            church_type VARCHAR(32) NOT NULL DEFAULT 'church',
            is_open TINYINT(1) NOT NULL DEFAULT 1,
            owner_user_id INT UNSIGNED NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY idx_owner (owner_user_id),
            KEY idx_invite (invite_code)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS church_members (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT,
            church_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            user_name VARCHAR(160) NOT NULL DEFAULT '',
            role VARCHAR(40) NOT NULL DEFAULT 'member',
            ministry VARCHAR(40) NOT NULL DEFAULT '',
            status VARCHAR(20) NOT NULL DEFAULT 'approved',
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY uniq_church_user (church_id, user_id),
            KEY idx_user (user_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS church_posts (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT,
            church_id INT UNSIGNED NOT NULL DEFAULT 0,
            user_id INT UNSIGNED NOT NULL DEFAULT 0,
            author_name VARCHAR(160) NOT NULL DEFAULT '',
            type VARCHAR(30) NOT NULL DEFAULT 'announcement',
            title VARCHAR(200) NOT NULL DEFAULT '',
            body TEXT NOT NULL,
            event_date VARCHAR(64) NOT NULL DEFAULT '',
            location VARCHAR(160) NOT NULL DEFAULT '',
            is_anonymous TINYINT(1) NOT NULL DEFAULT 0,
            pray_count INT UNSIGNED NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY idx_church_type (church_id, type),
            KEY idx_created (created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS church_rehearsals (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT,
            church_id INT UNSIGNED NOT NULL DEFAULT 0,
            title VARCHAR(200) NOT NULL,
            rehearsal_date VARCHAR(32) NOT NULL,
            rehearsal_time VARCHAR(16) NOT NULL DEFAULT '',
            location VARCHAR(160) NOT NULL DEFAULT '',
            repeat_weekly TINYINT(1) NOT NULL DEFAULT 0,
            setlist_id INT UNSIGNED NOT NULL DEFAULT 0,
            setlist_title VARCHAR(200) NOT NULL DEFAULT '',
            notes TEXT NULL,
            created_by INT UNSIGNED NOT NULL DEFAULT 0,
            created_by_name VARCHAR(160) NOT NULL DEFAULT '',
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY idx_church_date (church_id, rehearsal_date)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");
} catch (Throwable $e) {
    $dbError = $e->getMessage();
}

$tab = (string)($_GET['tab'] ?? 'churches');
if (!in_array($tab, ['churches', 'members', 'posts', 'rehearsals'], true)) {
    $tab = 'churches';
}
$filterChurchId = (int)($_GET['church_id'] ?? 0);
$filterStatus = (string)($_GET['status'] ?? 'all');
$filterPostType = (string)($_GET['post_type'] ?? 'all');

function wp_admin_ch_gen_code(): string {
    $chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $out = '';
    for ($i = 0; $i < 6; $i++) {
        $out .= $chars[random_int(0, strlen($chars) - 1)];
    }
    return $out;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST' && $pdo) {
    $action = (string)($_POST['action'] ?? '');
    $redirectTab = (string)($_POST['redirect_tab'] ?? $tab);
    $redirectChurch = (int)($_POST['redirect_church_id'] ?? $filterChurchId);
    $msg = '';
    $type = 'success';

    try {
        if ($action === 'create_church') {
            $name = trim((string)($_POST['name'] ?? ''));
            $city = trim((string)($_POST['city'] ?? ''));
            $serviceTime = trim((string)($_POST['service_time'] ?? ''));
            $desc = trim((string)($_POST['description'] ?? ''));
            $churchType = ($_POST['church_type'] ?? 'church') === 'worship_group' ? 'worship_group' : 'church';
            $isOpen = !empty($_POST['is_open']) ? 1 : 0;
            if (mb_strlen($name) >= 2) {
                $code = wp_admin_ch_gen_code();
                $st = $pdo->prepare("INSERT INTO churches (name, city, description, service_time, invite_code, church_type, is_open, owner_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
                $st->execute([$name, $city, $desc, $serviceTime, $code, $churchType, $isOpen, $adminUid]);
                $newId = (int)$pdo->lastInsertId();
                if ($adminUid > 0) {
                    $stM = $pdo->prepare("INSERT IGNORE INTO church_members (church_id, user_id, user_name, role, status) VALUES (?, ?, ?, 'pastor', 'approved')");
                    $stM->execute([$newId, $adminUid, $adminDisplayName]);
                }
                $msg = "Ստեղծվեց «{$name}» • Կոդ՝ {$code}";
            } else {
                $msg = 'Անվանումը շատ կարճ է';
                $type = 'error';
            }
        } elseif ($action === 'update_church') {
            $cid = (int)($_POST['church_id'] ?? 0);
            $name = trim((string)($_POST['name'] ?? ''));
            $city = trim((string)($_POST['city'] ?? ''));
            $serviceTime = trim((string)($_POST['service_time'] ?? ''));
            $desc = trim((string)($_POST['description'] ?? ''));
            $churchType = ($_POST['church_type'] ?? 'church') === 'worship_group' ? 'worship_group' : 'church';
            $isOpen = !empty($_POST['is_open']) ? 1 : 0;
            if ($cid > 0 && mb_strlen($name) >= 2) {
                $st = $pdo->prepare("UPDATE churches SET name = ?, city = ?, service_time = ?, description = ?, church_type = ?, is_open = ? WHERE id = ?");
                $st->execute([$name, $city, $serviceTime, $desc, $churchType, $isOpen, $cid]);
                $msg = 'Եկեղեցու տվյալները թարմացվեցին';
            }
        } elseif ($action === 'regen_code') {
            $cid = (int)($_POST['church_id'] ?? 0);
            if ($cid > 0) {
                $newCode = wp_admin_ch_gen_code();
                $st = $pdo->prepare("UPDATE churches SET invite_code = ? WHERE id = ?");
                $st->execute([$newCode, $cid]);
                $msg = "Նոր հրավերի կոդ՝ {$newCode}";
            }
        } elseif ($action === 'delete_church') {
            $cid = (int)($_POST['church_id'] ?? 0);
            if ($cid > 0) {
                $pdo->prepare("DELETE FROM church_members WHERE church_id = ?")->execute([$cid]);
                $pdo->prepare("DELETE FROM church_posts WHERE church_id = ?")->execute([$cid]);
                $pdo->prepare("DELETE FROM church_rehearsals WHERE church_id = ?")->execute([$cid]);
                $pdo->prepare("DELETE FROM churches WHERE id = ?")->execute([$cid]);
                $msg = 'Եկեղեցին և կապված տվյալները ջնջվեցին';
            }
        } elseif ($action === 'add_member') {
            $cid = (int)($_POST['church_id'] ?? 0);
            $uid = (int)($_POST['user_id'] ?? 0);
            $role = in_array($_POST['role'] ?? 'member', ['member', 'worship_leader', 'leader', 'pastor'], true) ? (string)$_POST['role'] : 'member';
            $ministry = in_array($_POST['ministry'] ?? '', ['', 'worship', 'kids', 'prayer', 'media', 'hospitality'], true) ? (string)$_POST['ministry'] : '';
            if ($cid > 0 && $uid > 0) {
                $stU = $pdo->prepare("SELECT COALESCE(NULLIF(TRIM(name), ''), NULLIF(TRIM(username), ''), email) AS uname FROM users WHERE id = ? LIMIT 1");
                $stU->execute([$uid]);
                $uname = (string)($stU->fetchColumn() ?: ('User #' . $uid));
                $st = $pdo->prepare("
                    INSERT INTO church_members (church_id, user_id, user_name, role, ministry, status)
                    VALUES (?, ?, ?, ?, ?, 'approved')
                    ON DUPLICATE KEY UPDATE role = VALUES(role), ministry = VALUES(ministry), status = 'approved', user_name = VALUES(user_name)
                ");
                $st->execute([$cid, $uid, $uname, $role, $ministry]);
                $msg = "Անդամը ավելացվեց ({$uname})";
            }
        } elseif ($action === 'update_member') {
            $mid = (int)($_POST['member_id'] ?? 0);
            $role = in_array($_POST['role'] ?? 'member', ['member', 'worship_leader', 'leader', 'pastor'], true) ? (string)$_POST['role'] : 'member';
            $ministry = in_array($_POST['ministry'] ?? '', ['', 'worship', 'kids', 'prayer', 'media', 'hospitality'], true) ? (string)$_POST['ministry'] : '';
            $status = ($_POST['status'] ?? 'approved') === 'pending' ? 'pending' : 'approved';
            if ($mid > 0) {
                $st = $pdo->prepare("UPDATE church_members SET role = ?, ministry = ?, status = ? WHERE id = ?");
                $st->execute([$role, $ministry, $status, $mid]);
                $msg = 'Անդամի տվյալները թարմացվեցին';
            }
        } elseif ($action === 'delete_member') {
            $mid = (int)($_POST['member_id'] ?? 0);
            if ($mid > 0) {
                $pdo->prepare("DELETE FROM church_members WHERE id = ?")->execute([$mid]);
                $msg = 'Անդամը հեռացվեց';
            }
        } elseif ($action === 'create_post') {
            $cid = (int)($_POST['church_id'] ?? 0);
            $pType = in_array($_POST['post_type'] ?? 'announcement', ['announcement', 'event', 'prayer'], true) ? (string)$_POST['post_type'] : 'announcement';
            $title = trim((string)($_POST['title'] ?? ''));
            $body = trim((string)($_POST['body'] ?? ''));
            $evDate = trim((string)($_POST['event_date'] ?? ''));
            $evTime = trim((string)($_POST['event_time'] ?? ''));
            $loc = trim((string)($_POST['location'] ?? ''));
            $fullDate = $pType === 'event' && $evDate !== '' ? trim($evDate . ' ' . $evTime) : '';
            if (mb_strlen($body) >= 3) {
                $st = $pdo->prepare("INSERT INTO church_posts (church_id, user_id, author_name, type, title, body, event_date, location) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
                $st->execute([$cid, $adminUid, $adminDisplayName, $pType, $title, $body, $fullDate, $loc]);
                $msg = 'Գրառումը հրապարակվեց';
            } else {
                $msg = 'Տեքստը շատ կարճ է';
                $type = 'error';
            }
        } elseif ($action === 'delete_post') {
            $pid = (int)($_POST['post_id'] ?? 0);
            if ($pid > 0) {
                $pdo->prepare("DELETE FROM church_posts WHERE id = ?")->execute([$pid]);
                $msg = 'Գրառումը ջնջվեց';
            }
        } elseif ($action === 'delete_rehearsal') {
            $rid = (int)($_POST['rehearsal_id'] ?? 0);
            if ($rid > 0) {
                $pdo->prepare("DELETE FROM church_rehearsals WHERE id = ?")->execute([$rid]);
                $msg = 'Փորձը ջնջվեց';
            }
        }
    } catch (Throwable $e) {
        $msg = 'Սխալ՝ ' . $e->getMessage();
        $type = 'error';
    }

    $qs = '?tab=' . urlencode($redirectTab);
    if ($redirectChurch > 0) $qs .= '&church_id=' . $redirectChurch;
    if ($msg !== '') $qs .= '&msg=' . urlencode($msg) . '&type=' . urlencode($type);
    header('Location: /admin_churches.php' . $qs);
    exit;
}

$flashMsg = (string)($_GET['msg'] ?? '');
$flashType = (string)($_GET['type'] ?? 'success');

// Load data
$churches = [];
$members = [];
$posts = [];
$rehearsals = [];
$allUsers = [];
$stats = ['churches' => 0, 'members' => 0, 'pending' => 0, 'posts' => 0, 'rehearsals' => 0];

if ($pdo) {
    try {
        $churches = $pdo->query("
            SELECT c.*,
                (SELECT COUNT(*) FROM church_members cm WHERE cm.church_id = c.id AND cm.status = 'approved') AS member_count,
                (SELECT COUNT(*) FROM church_members cm2 WHERE cm2.church_id = c.id AND cm2.status = 'pending') AS pending_count,
                (SELECT COUNT(*) FROM church_posts cp WHERE cp.church_id = c.id) AS post_count
            FROM churches c
            ORDER BY c.id DESC
        ")->fetchAll(PDO::FETCH_ASSOC);

        $stats['churches'] = count($churches);
        $stats['members'] = (int)$pdo->query("SELECT COUNT(*) FROM church_members WHERE status = 'approved'")->fetchColumn();
        $stats['pending'] = (int)$pdo->query("SELECT COUNT(*) FROM church_members WHERE status = 'pending'")->fetchColumn();
        $stats['posts'] = (int)$pdo->query("SELECT COUNT(*) FROM church_posts")->fetchColumn();
        $stats['rehearsals'] = (int)$pdo->query("SELECT COUNT(*) FROM church_rehearsals")->fetchColumn();

        if ($tab === 'members') {
            $sql = "SELECT cm.*, c.name AS church_name FROM church_members cm LEFT JOIN churches c ON c.id = cm.church_id WHERE 1=1";
            $params = [];
            if ($filterChurchId > 0) {
                $sql .= " AND cm.church_id = ?";
                $params[] = $filterChurchId;
            }
            if (in_array($filterStatus, ['approved', 'pending'], true)) {
                $sql .= " AND cm.status = ?";
                $params[] = $filterStatus;
            }
            $sql .= " ORDER BY cm.status = 'pending' DESC, cm.church_id DESC, cm.role = 'pastor' DESC, cm.user_name ASC LIMIT 250";
            $st = $pdo->prepare($sql);
            $st->execute($params);
            $members = $st->fetchAll(PDO::FETCH_ASSOC);

            try {
                $allUsers = $pdo->query("SELECT id, COALESCE(NULLIF(TRIM(name), ''), NULLIF(TRIM(username), ''), email) AS label, email FROM users ORDER BY id DESC LIMIT 300")->fetchAll(PDO::FETCH_ASSOC);
            } catch (Throwable $e) {
                $allUsers = [];
            }
        } elseif ($tab === 'posts') {
            $sql = "SELECT p.*, COALESCE(c.name, 'Ընդհանուր համայնք') AS church_name FROM church_posts p LEFT JOIN churches c ON c.id = p.church_id WHERE 1=1";
            $params = [];
            if ($filterChurchId > 0) {
                $sql .= " AND p.church_id = ?";
                $params[] = $filterChurchId;
            }
            if (in_array($filterPostType, ['announcement', 'event', 'prayer'], true)) {
                $sql .= " AND p.type = ?";
                $params[] = $filterPostType;
            }
            $sql .= " ORDER BY p.id DESC LIMIT 120";
            $st = $pdo->prepare($sql);
            $st->execute($params);
            $posts = $st->fetchAll(PDO::FETCH_ASSOC);
        } elseif ($tab === 'rehearsals') {
            $sql = "SELECT r.*, COALESCE(c.name, 'Ընդհանուր համայնք') AS church_name FROM church_rehearsals r LEFT JOIN churches c ON c.id = r.church_id WHERE 1=1";
            $params = [];
            if ($filterChurchId > 0) {
                $sql .= " AND r.church_id = ?";
                $params[] = $filterChurchId;
            }
            $sql .= " ORDER BY r.rehearsal_date DESC, r.id DESC LIMIT 120";
            $st = $pdo->prepare($sql);
            $st->execute($params);
            $rehearsals = $st->fetchAll(PDO::FETCH_ASSOC);
        }
    } catch (Throwable $e) {
        $dbError = $e->getMessage();
    }
}

$activePage = 'churches';
$pageTitle = ($adminLang === 'ru' ? 'Церкви и Общины' : ($adminLang === 'en' ? 'Churches & Communities' : 'Եկեղեցիներ և Համայնքներ'));
?>
<!DOCTYPE html>
<html lang="<?= htmlspecialchars($adminLang) ?>">
<head>
  <?php wp_admin_render_pwa_head($pageTitle . ' - Admin Panel'); ?>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <?php include __DIR__ . '/admin_shared_css.php'; ?>
  <style>
    .ch-kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 14px; margin-bottom: 20px; }
    .ch-kpi { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 16px 18px; }
    .ch-kpi-label { font-size: 12px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .ch-kpi-val { font-size: 26px; font-weight: 800; color: var(--text-primary); margin-top: 4px; }
    .ch-kpi-sub { font-size: 12px; color: var(--warning, #f59e0b); font-weight: 600; margin-top: 2px; }
    .ch-tabs { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 18px; }
    .ch-tab { padding: 9px 16px; border-radius: 12px; border: 1px solid var(--border); background: var(--surface); color: var(--text-secondary); font-weight: 700; font-size: 13px; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
    .ch-tab.active { background: var(--primary); border-color: var(--primary); color: #fff; }
    .ch-badge { background: #ef4444; color: #fff; font-size: 11px; padding: 1px 7px; border-radius: 999px; font-weight: 800; }
    .ch-card { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 18px; margin-bottom: 18px; }
    .ch-card h3 { margin: 0 0 12px; font-size: 15px; font-weight: 800; }
    .ch-form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; align-items: end; }
    .ch-field label { display: block; font-size: 11px; font-weight: 700; color: var(--muted); margin-bottom: 4px; }
    .ch-field input, .ch-field select, .ch-field textarea { width: 100%; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg); color: var(--text-primary); font-size: 13px; box-sizing: border-box; }
    .ch-table-wrap { overflow-x: auto; }
    .ch-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .ch-table th, .ch-table td { text-align: left; padding: 10px 10px; border-bottom: 1px solid var(--border); vertical-align: middle; }
    .ch-table th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); font-weight: 700; }
    .ch-pill { display: inline-flex; align-items: center; padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; background: rgba(56, 189, 248, 0.14); color: #38bdf8; }
    .ch-pill.ok { background: rgba(16, 185, 129, 0.14); color: #10b981; }
    .ch-pill.warn { background: rgba(245, 158, 11, 0.16); color: #f59e0b; }
    .ch-pill.muted { background: rgba(148, 163, 184, 0.15); color: var(--muted); }
    .ch-btn { height: 32px; padding: 0 12px; border-radius: 9px; border: 1px solid var(--border); background: var(--bg); color: var(--text-primary); font-size: 12px; font-weight: 700; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; gap: 4px; }
    .ch-btn.primary { background: var(--primary); border-color: var(--primary); color: #fff; }
    .ch-btn.danger { background: rgba(239, 68, 68, 0.12); border-color: rgba(239, 68, 68, 0.35); color: #ef4444; }
    .ch-flash { padding: 12px 16px; border-radius: 12px; margin-bottom: 16px; font-size: 13px; font-weight: 700; background: rgba(16, 185, 129, 0.14); border: 1px solid rgba(16, 185, 129, 0.35); color: #10b981; }
    .ch-flash.error { background: rgba(239, 68, 68, 0.14); border-color: rgba(239, 68, 68, 0.35); color: #ef4444; }
    .ch-inline-actions { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
    .ch-edit-row { display: none; background: rgba(56, 189, 248, 0.04); }
    .ch-edit-row.open { display: table-row; }
  </style>
</head>
<body class="wp-admin-app">
<div class="app-layout">
  <?php include __DIR__ . '/admin_sidebar.php'; ?>
  <main class="app-main">
    <?php include __DIR__ . '/admin_topbar.php'; ?>
    <div class="content-wrap">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:18px;">
        <div>
          <h1 style="margin:0; font-size:22px; font-weight:800;"><?= htmlspecialchars($pageTitle) ?></h1>
          <p style="margin:4px 0 0; font-size:13px; color:var(--muted);">Եկեղեցիների, անդամների, հայտերի, հոսքի գրառումների և փորձերի ամբողջական կառավարում</p>
        </div>
        <a href="/church" target="_blank" class="ch-btn">Բացել էջը ↗</a>
      </div>

      <?php if ($dbError !== ''): ?>
        <div class="ch-flash error">DB Error: <?= htmlspecialchars($dbError) ?></div>
      <?php endif; ?>
      <?php if ($flashMsg !== ''): ?>
        <div class="ch-flash <?= $flashType === 'error' ? 'error' : '' ?>"><?= htmlspecialchars($flashMsg) ?></div>
      <?php endif; ?>

      <div class="ch-kpi-grid">
        <div class="ch-kpi">
          <div class="ch-kpi-label">Եկեղեցիներ և խմբեր</div>
          <div class="ch-kpi-val"><?= (int)$stats['churches'] ?></div>
        </div>
        <div class="ch-kpi">
          <div class="ch-kpi-label">Անդամներ</div>
          <div class="ch-kpi-val"><?= (int)$stats['members'] ?></div>
          <?php if ($stats['pending'] > 0): ?>
            <div class="ch-kpi-sub">+<?= (int)$stats['pending'] ?> սպասող հայտ</div>
          <?php endif; ?>
        </div>
        <div class="ch-kpi">
          <div class="ch-kpi-label">Գրառումներ և աղոթքներ</div>
          <div class="ch-kpi-val"><?= (int)$stats['posts'] ?></div>
        </div>
        <div class="ch-kpi">
          <div class="ch-kpi-label">Փորձեր</div>
          <div class="ch-kpi-val"><?= (int)$stats['rehearsals'] ?></div>
        </div>
      </div>

      <nav class="ch-tabs">
        <a class="ch-tab <?= $tab === 'churches' ? 'active' : '' ?>" href="/admin_churches.php?tab=churches">Եկեղեցիներ (<?= (int)$stats['churches'] ?>)</a>
        <a class="ch-tab <?= $tab === 'members' ? 'active' : '' ?>" href="/admin_churches.php?tab=members">
          Անդամներ (<?= (int)$stats['members'] ?>)
          <?php if ($stats['pending'] > 0): ?><span class="ch-badge"><?= (int)$stats['pending'] ?></span><?php endif; ?>
        </a>
        <a class="ch-tab <?= $tab === 'posts' ? 'active' : '' ?>" href="/admin_churches.php?tab=posts">Հոսք (<?= (int)$stats['posts'] ?>)</a>
        <a class="ch-tab <?= $tab === 'rehearsals' ? 'active' : '' ?>" href="/admin_churches.php?tab=rehearsals">Փորձեր (<?= (int)$stats['rehearsals'] ?>)</a>
      </nav>

      <?php if ($tab === 'churches'): ?>
        <div class="ch-card">
          <h3>+ Ստեղծել նոր եկեղեցի կամ խումբ</h3>
          <form method="post" class="ch-form-grid">
            <input type="hidden" name="action" value="create_church">
            <input type="hidden" name="redirect_tab" value="churches">
            <div class="ch-field">
              <label>Անվանում *</label>
              <input type="text" name="name" required placeholder="Օր․ Երևանի Փառաբանության Թիմ">
            </div>
            <div class="ch-field">
              <label>Տեսակ</label>
              <select name="church_type">
                <option value="church">Եկեղեցի</option>
                <option value="worship_group">Փառաբանության խումբ</option>
              </select>
            </div>
            <div class="ch-field">
              <label>Քաղաք</label>
              <input type="text" name="city" placeholder="Երևան">
            </div>
            <div class="ch-field">
              <label>Հավաքների ժամ</label>
              <input type="text" name="service_time" placeholder="Կիրակի 11:00">
            </div>
            <div class="ch-field">
              <label>Նկարագրություն</label>
              <input type="text" name="description" placeholder="Կարճ նկարագրություն">
            </div>
            <div class="ch-field" style="display:flex; gap:10px; align-items:center;">
              <label style="margin:0; display:flex; align-items:center; gap:6px; cursor:pointer;">
                <input type="checkbox" name="is_open" value="1" checked style="width:auto;"> Բաց միացում
              </label>
              <button type="submit" class="ch-btn primary">Ստեղծել</button>
            </div>
          </form>
        </div>

        <div class="ch-card">
          <h3>Բոլոր եկեղեցիներն ու խմբերը</h3>
          <div class="ch-table-wrap">
            <table class="ch-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Անվանում</th>
                  <th>Տեսակ</th>
                  <th>Քաղաք / Ժամ</th>
                  <th>Կոդ</th>
                  <th>Միացում</th>
                  <th>Անդամներ</th>
                  <th>Գործողություններ</th>
                </tr>
              </thead>
              <tbody>
                <?php if (empty($churches)): ?>
                  <tr><td colspan="8" style="text-align:center; color:var(--muted); padding:24px;">Եկեղեցիներ դեռ չկան։</td></tr>
                <?php else: foreach ($churches as $c): ?>
                  <tr>
                    <td>#<?= (int)$c['id'] ?></td>
                    <td>
                      <strong><?= htmlspecialchars((string)$c['name']) ?></strong>
                      <?php if (!empty($c['description'])): ?>
                        <div style="font-size:11px; color:var(--muted); max-width:260px;"><?= htmlspecialchars(mb_substr((string)$c['description'], 0, 90)) ?></div>
                      <?php endif; ?>
                    </td>
                    <td><span class="ch-pill"><?= ($c['church_type'] ?? 'church') === 'worship_group' ? 'Խումբ' : 'Եկեղեցի' ?></span></td>
                    <td><?= htmlspecialchars(trim(((string)$c['city']) . ($c['service_time'] ? ' • ' . $c['service_time'] : ''))) ?: '—' ?></td>
                    <td><code><?= htmlspecialchars((string)$c['invite_code']) ?></code></td>
                    <td>
                      <?php if (!empty($c['is_open'])): ?>
                        <span class="ch-pill ok">Բաց</span>
                      <?php else: ?>
                        <span class="ch-pill warn">Հաստատմամբ</span>
                      <?php endif; ?>
                    </td>
                    <td>
                      <a href="/admin_churches.php?tab=members&church_id=<?= (int)$c['id'] ?>" class="ch-btn">
                        <?= (int)$c['member_count'] ?> անդամ
                        <?php if ((int)$c['pending_count'] > 0): ?><span class="ch-badge"><?= (int)$c['pending_count'] ?></span><?php endif; ?>
                      </a>
                    </td>
                    <td>
                      <div class="ch-inline-actions">
                        <button type="button" class="ch-btn" onclick="document.getElementById('edit-ch-<?= (int)$c['id'] ?>').classList.toggle('open')">Խմբագրել</button>
                        <form method="post" style="display:inline;">
                          <input type="hidden" name="action" value="regen_code">
                          <input type="hidden" name="church_id" value="<?= (int)$c['id'] ?>">
                          <button type="submit" class="ch-btn" title="Նոր հրավերի կոդ">Նոր կոդ</button>
                        </form>
                        <form method="post" style="display:inline;" onsubmit="return confirm('Ջնջե՞լ այս եկեղեցին և իր բոլոր տվյալները։');">
                          <input type="hidden" name="action" value="delete_church">
                          <input type="hidden" name="church_id" value="<?= (int)$c['id'] ?>">
                          <button type="submit" class="ch-btn danger">Ջնջել</button>
                        </form>
                      </div>
                    </td>
                  </tr>
                  <tr id="edit-ch-<?= (int)$c['id'] ?>" class="ch-edit-row">
                    <td colspan="8">
                      <form method="post" class="ch-form-grid">
                        <input type="hidden" name="action" value="update_church">
                        <input type="hidden" name="church_id" value="<?= (int)$c['id'] ?>">
                        <div class="ch-field"><label>Անվանում</label><input type="text" name="name" required value="<?= htmlspecialchars((string)$c['name']) ?>"></div>
                        <div class="ch-field">
                          <label>Տեսակ</label>
                          <select name="church_type">
                            <option value="church" <?= ($c['church_type'] ?? '') !== 'worship_group' ? 'selected' : '' ?>>Եկեղեցի</option>
                            <option value="worship_group" <?= ($c['church_type'] ?? '') === 'worship_group' ? 'selected' : '' ?>>Փառաբանության խումբ</option>
                          </select>
                        </div>
                        <div class="ch-field"><label>Քաղաք</label><input type="text" name="city" value="<?= htmlspecialchars((string)$c['city']) ?>"></div>
                        <div class="ch-field"><label>Ժամ</label><input type="text" name="service_time" value="<?= htmlspecialchars((string)$c['service_time']) ?>"></div>
                        <div class="ch-field"><label>Նկարագրություն</label><input type="text" name="description" value="<?= htmlspecialchars((string)$c['description']) ?>"></div>
                        <div class="ch-field" style="display:flex; gap:10px; align-items:center;">
                          <label style="margin:0; display:flex; align-items:center; gap:6px;">
                            <input type="checkbox" name="is_open" value="1" <?= !empty($c['is_open']) ? 'checked' : '' ?> style="width:auto;"> Բաց
                          </label>
                          <button type="submit" class="ch-btn primary">Պահպանել</button>
                        </div>
                      </form>
                    </td>
                  </tr>
                <?php endforeach; endif; ?>
              </tbody>
            </table>
          </div>
        </div>

      <?php elseif ($tab === 'members'): ?>
        <div class="ch-card">
          <h3>+ Ավելացնել անդամ կամ նշանակել Հովիվ / Առաջնորդ</h3>
          <form method="post" class="ch-form-grid">
            <input type="hidden" name="action" value="add_member">
            <input type="hidden" name="redirect_tab" value="members">
            <input type="hidden" name="redirect_church_id" value="<?= $filterChurchId ?>">
            <div class="ch-field">
              <label>Եկեղեցի *</label>
              <select name="church_id" required>
                <option value="">Ընտրել եկեղեցի...</option>
                <?php foreach ($churches as $c): ?>
                  <option value="<?= (int)$c['id'] ?>" <?= $filterChurchId === (int)$c['id'] ? 'selected' : '' ?>><?= htmlspecialchars((string)$c['name']) ?></option>
                <?php endforeach; ?>
              </select>
            </div>
            <div class="ch-field">
              <label>Օգտատեր *</label>
              <select name="user_id" required>
                <option value="">Ընտրել օգտատեր...</option>
                <?php foreach ($allUsers as $u): ?>
                  <option value="<?= (int)$u['id'] ?>">#<?= (int)$u['id'] ?> — <?= htmlspecialchars((string)$u['label']) ?> (<?= htmlspecialchars((string)$u['email']) ?>)</option>
                <?php endforeach; ?>
              </select>
            </div>
            <div class="ch-field">
              <label>Դեր</label>
              <select name="role">
                <option value="member">Անդամ</option>
                <option value="worship_leader">Փառաբանության առաջնորդ</option>
                <option value="leader">Առաջնորդ</option>
                <option value="pastor">Հովիվ</option>
              </select>
            </div>
            <div class="ch-field">
              <label>Ծառայություն</label>
              <select name="ministry">
                <option value="">Ոչ մի</option>
                <option value="worship">Փառաբանություն</option>
                <option value="kids">Մանկական</option>
                <option value="prayer">Աղոթք</option>
                <option value="media">Մեդիա</option>
                <option value="hospitality">Հյուրընկալություն</option>
              </select>
            </div>
            <div class="ch-field">
              <button type="submit" class="ch-btn primary">Ավելացնել</button>
            </div>
          </form>
        </div>

        <div class="ch-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
            <h3 style="margin:0;">Անդամների և հայտերի ցանկ</h3>
            <form method="get" class="ch-inline-actions">
              <input type="hidden" name="tab" value="members">
              <select name="church_id" class="ch-btn" onchange="this.form.submit()">
                <option value="0">Բոլոր եկեղեցիները</option>
                <?php foreach ($churches as $c): ?>
                  <option value="<?= (int)$c['id'] ?>" <?= $filterChurchId === (int)$c['id'] ? 'selected' : '' ?>><?= htmlspecialchars((string)$c['name']) ?></option>
                <?php endforeach; ?>
              </select>
              <select name="status" class="ch-btn" onchange="this.form.submit()">
                <option value="all" <?= $filterStatus === 'all' ? 'selected' : '' ?>>Բոլոր կարգավիճակները</option>
                <option value="pending" <?= $filterStatus === 'pending' ? 'selected' : '' ?>>Սպասող հայտեր</option>
                <option value="approved" <?= $filterStatus === 'approved' ? 'selected' : '' ?>>Հաստատված</option>
              </select>
            </form>
          </div>
          <div class="ch-table-wrap">
            <table class="ch-table">
              <thead>
                <tr>
                  <th>Օգտատեր</th>
                  <th>Եկեղեցի</th>
                  <th>Կարգավիճակ</th>
                  <th>Դեր և Ծառայություն</th>
                  <th>Գործողություն</th>
                </tr>
              </thead>
              <tbody>
                <?php if (empty($members)): ?>
                  <tr><td colspan="5" style="text-align:center; color:var(--muted); padding:24px;">Անդամներ չեն գտնվել։</td></tr>
                <?php else: foreach ($members as $m): ?>
                  <tr>
                    <td><strong><?= htmlspecialchars((string)$m['user_name']) ?></strong> <span style="color:var(--muted); font-size:11px;">#<?= (int)$m['user_id'] ?></span></td>
                    <td><?= htmlspecialchars((string)($m['church_name'] ?: ('#' . $m['church_id']))) ?></td>
                    <td>
                      <span class="ch-pill <?= $m['status'] === 'pending' ? 'warn' : 'ok' ?>">
                        <?= $m['status'] === 'pending' ? 'Սպասման մեջ' : 'Հաստատված' ?>
                      </span>
                    </td>
                    <td>
                      <form method="post" class="ch-inline-actions">
                        <input type="hidden" name="action" value="update_member">
                        <input type="hidden" name="member_id" value="<?= (int)$m['id'] ?>">
                        <input type="hidden" name="redirect_tab" value="members">
                        <input type="hidden" name="redirect_church_id" value="<?= $filterChurchId ?>">
                        <select name="status" class="ch-btn">
                          <option value="approved" <?= $m['status'] === 'approved' ? 'selected' : '' ?>>Հաստատված</option>
                          <option value="pending" <?= $m['status'] === 'pending' ? 'selected' : '' ?>>Սպասման մեջ</option>
                        </select>
                        <select name="role" class="ch-btn">
                          <option value="member" <?= $m['role'] === 'member' ? 'selected' : '' ?>>Անդամ</option>
                          <option value="worship_leader" <?= $m['role'] === 'worship_leader' ? 'selected' : '' ?>>Փառաբանության առաջնորդ</option>
                          <option value="leader" <?= $m['role'] === 'leader' ? 'selected' : '' ?>>Առաջնորդ</option>
                          <option value="pastor" <?= $m['role'] === 'pastor' ? 'selected' : '' ?>>Հովիվ</option>
                        </select>
                        <select name="ministry" class="ch-btn">
                          <option value="" <?= empty($m['ministry']) ? 'selected' : '' ?>>Ծառայություն (ոչ մի)</option>
                          <option value="worship" <?= ($m['ministry'] ?? '') === 'worship' ? 'selected' : '' ?>>Փառաբանություն</option>
                          <option value="kids" <?= ($m['ministry'] ?? '') === 'kids' ? 'selected' : '' ?>>Մանկական</option>
                          <option value="prayer" <?= ($m['ministry'] ?? '') === 'prayer' ? 'selected' : '' ?>>Աղոթք</option>
                          <option value="media" <?= ($m['ministry'] ?? '') === 'media' ? 'selected' : '' ?>>Մեդիա</option>
                          <option value="hospitality" <?= ($m['ministry'] ?? '') === 'hospitality' ? 'selected' : '' ?>>Հյուրընկալություն</option>
                        </select>
                        <button type="submit" class="ch-btn primary">Պահպանել</button>
                      </form>
                    </td>
                    <td>
                      <form method="post" onsubmit="return confirm('Հեռացնե՞լ այս անդամին։');">
                        <input type="hidden" name="action" value="delete_member">
                        <input type="hidden" name="member_id" value="<?= (int)$m['id'] ?>">
                        <input type="hidden" name="redirect_tab" value="members">
                        <input type="hidden" name="redirect_church_id" value="<?= $filterChurchId ?>">
                        <button type="submit" class="ch-btn danger">Հեռացնել</button>
                      </form>
                    </td>
                  </tr>
                <?php endforeach; endif; ?>
              </tbody>
            </table>
          </div>
        </div>

      <?php elseif ($tab === 'posts'): ?>
        <div class="ch-card">
          <h3>+ Հրապարակել գրառում կամ միջոցառում</h3>
          <form method="post" class="ch-form-grid">
            <input type="hidden" name="action" value="create_post">
            <input type="hidden" name="redirect_tab" value="posts">
            <div class="ch-field">
              <label>Համայնք</label>
              <select name="church_id">
                <option value="0">Ընդհանուր համայնք</option>
                <?php foreach ($churches as $c): ?>
                  <option value="<?= (int)$c['id'] ?>" <?= $filterChurchId === (int)$c['id'] ? 'selected' : '' ?>><?= htmlspecialchars((string)$c['name']) ?></option>
                <?php endforeach; ?>
              </select>
            </div>
            <div class="ch-field">
              <label>Տեսակ</label>
              <select name="post_type">
                <option value="announcement">Հայտարարություն</option>
                <option value="event">Միջոցառում</option>
                <option value="prayer">Աղոթքի խնդրանք</option>
              </select>
            </div>
            <div class="ch-field"><label>Վերնագիր</label><input type="text" name="title" placeholder="Վերնագիր"></div>
            <div class="ch-field"><label>Ամսաթիվ (միջոցառման համար)</label><input type="date" name="event_date"></div>
            <div class="ch-field"><label>Ժամ</label><input type="time" name="event_time" value="11:00"></div>
            <div class="ch-field"><label>Վայր</label><input type="text" name="location" placeholder="Վայր"></div>
            <div class="ch-field" style="grid-column: 1 / -1;"><label>Տեքստ *</label><textarea name="body" rows="2" required placeholder="Գրառման տեքստը..."></textarea></div>
            <div class="ch-field"><button type="submit" class="ch-btn primary">Հրապարակել</button></div>
          </form>
        </div>

        <div class="ch-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
            <h3 style="margin:0;">Հոսքի գրառումներ</h3>
            <form method="get" class="ch-inline-actions">
              <input type="hidden" name="tab" value="posts">
              <select name="church_id" class="ch-btn" onchange="this.form.submit()">
                <option value="0">Բոլորը</option>
                <?php foreach ($churches as $c): ?>
                  <option value="<?= (int)$c['id'] ?>" <?= $filterChurchId === (int)$c['id'] ? 'selected' : '' ?>><?= htmlspecialchars((string)$c['name']) ?></option>
                <?php endforeach; ?>
              </select>
              <select name="post_type" class="ch-btn" onchange="this.form.submit()">
                <option value="all" <?= $filterPostType === 'all' ? 'selected' : '' ?>>Բոլոր տեսակները</option>
                <option value="announcement" <?= $filterPostType === 'announcement' ? 'selected' : '' ?>>Հայտարարություն</option>
                <option value="event" <?= $filterPostType === 'event' ? 'selected' : '' ?>>Միջոցառում</option>
                <option value="prayer" <?= $filterPostType === 'prayer' ? 'selected' : '' ?>>Աղոթք</option>
              </select>
            </form>
          </div>
          <div class="ch-table-wrap">
            <table class="ch-table">
              <thead>
                <tr>
                  <th>Տեսակ</th>
                  <th>Համայնք / Հեղինակ</th>
                  <th>Բովանդակություն</th>
                  <th>Աղոթքներ</th>
                  <th>Ամսաթիվ</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <?php if (empty($posts)): ?>
                  <tr><td colspan="6" style="text-align:center; color:var(--muted); padding:24px;">Գրառումներ չկան։</td></tr>
                <?php else: foreach ($posts as $p): ?>
                  <tr>
                    <td><span class="ch-pill <?= $p['type'] === 'prayer' ? 'ok' : ($p['type'] === 'event' ? '' : 'warn') ?>"><?= htmlspecialchars((string)$p['type']) ?></span></td>
                    <td>
                      <strong><?= htmlspecialchars((string)$p['church_name']) ?></strong>
                      <div style="font-size:11px; color:var(--muted);"><?= htmlspecialchars((string)$p['author_name']) ?></div>
                    </td>
                    <td style="max-width:360px;">
                      <?php if (!empty($p['title'])): ?><strong><?= htmlspecialchars((string)$p['title']) ?></strong><br><?php endif; ?>
                      <span style="color:var(--text-secondary);"><?= htmlspecialchars(mb_substr((string)$p['body'], 0, 140)) ?></span>
                      <?php if (!empty($p['event_date']) || !empty($p['location'])): ?>
                        <div style="font-size:11px; color:var(--muted); margin-top:3px;"><?= htmlspecialchars(trim(((string)$p['event_date']) . ' ' . ((string)$p['location']))) ?></div>
                      <?php endif; ?>
                    </td>
                    <td><?= (int)$p['pray_count'] ?></td>
                    <td style="font-size:12px; color:var(--muted); white-space:nowrap;"><?= htmlspecialchars(substr((string)$p['created_at'], 0, 16)) ?></td>
                    <td>
                      <form method="post" onsubmit="return confirm('Ջնջե՞լ այս գրառումը։');">
                        <input type="hidden" name="action" value="delete_post">
                        <input type="hidden" name="post_id" value="<?= (int)$p['id'] ?>">
                        <input type="hidden" name="redirect_tab" value="posts">
                        <input type="hidden" name="redirect_church_id" value="<?= $filterChurchId ?>">
                        <button type="submit" class="ch-btn danger">Ջնջել</button>
                      </form>
                    </td>
                  </tr>
                <?php endforeach; endif; ?>
              </tbody>
            </table>
          </div>
        </div>

      <?php elseif ($tab === 'rehearsals'): ?>
        <div class="ch-card">
          <h3>Պլանավորված փորձեր</h3>
          <div class="ch-table-wrap">
            <table class="ch-table">
              <thead>
                <tr>
                  <th>Վերնագիր</th>
                  <th>Համայնք</th>
                  <th>Ամսաթիվ / Ժամ</th>
                  <th>Վայր / Երգացանկ</th>
                  <th>Ստեղծող</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <?php if (empty($rehearsals)): ?>
                  <tr><td colspan="6" style="text-align:center; color:var(--muted); padding:24px;">Փորձեր դեռ չկան։</td></tr>
                <?php else: foreach ($rehearsals as $r): ?>
                  <tr>
                    <td><strong><?= htmlspecialchars((string)$r['title']) ?></strong></td>
                    <td><?= htmlspecialchars((string)$r['church_name']) ?></td>
                    <td style="white-space:nowrap;"><?= htmlspecialchars(trim(((string)$r['rehearsal_date']) . ' ' . ((string)$r['rehearsal_time']))) ?></td>
                    <td>
                      <?= htmlspecialchars((string)$r['location']) ?: '—' ?>
                      <?php if (!empty($r['setlist_title'])): ?>
                        <div style="font-size:11px; color:#38bdf8;"><?= htmlspecialchars((string)$r['setlist_title']) ?></div>
                      <?php endif; ?>
                    </td>
                    <td><?= htmlspecialchars((string)$r['created_by_name']) ?></td>
                    <td>
                      <form method="post" onsubmit="return confirm('Ջնջե՞լ այս փորձը։');">
                        <input type="hidden" name="action" value="delete_rehearsal">
                        <input type="hidden" name="rehearsal_id" value="<?= (int)$r['id'] ?>">
                        <input type="hidden" name="redirect_tab" value="rehearsals">
                        <button type="submit" class="ch-btn danger">Ջնջել</button>
                      </form>
                    </td>
                  </tr>
                <?php endforeach; endif; ?>
              </tbody>
            </table>
          </div>
        </div>
      <?php endif; ?>
    </div>
  </main>
</div>
</body>
</html>
