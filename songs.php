<?php
declare(strict_types=1);

require_once __DIR__ . '/admin_access.php';
require_once __DIR__ . '/admin_pwa_bootstrap.php';

require_once __DIR__ . '/translation_runtime.php';
if (isset($_GET['lang']) && in_array($_GET['lang'], ['hy', 'ru', 'en'])) {
    setcookie('admin_lang', $_GET['lang'], time() + 86400 * 30, '/');
    header('Location: ?');
    exit;
}
$adminLang = $_COOKIE['admin_lang'] ?? 'hy';

// Generate JSON for JS translations
$js_i18n_keys = [
    'Published' => __('Բառերով'),
    'Draft' => __('Առանց բառերի'),
    'Edit' => __('Խմբագրել'),
    'Delete' => __('Ջնջել'),
    'Cancel' => __('Չեղարկել'),
    'Save' => __('Պահպանել'),
    'Saving' => __('Պահպանվում է...'),
    'Saved' => __('Պահպանված է'),
    'Error' => __('Սխալ'),
    'Loading' => __('Բեռնվում է...'),
    'ConfirmDelete' => __('Վստա՞հ եք, որ ուզում եք ջնջել այս երգը:'),
    'UnknownArtist' => __('Հեղինակ նշված չէ'),
    'Untitled' => __('Անանուն'),
    'TotalSongs' => __('ընդհանուր'),
    'WithLyricsCount' => __('բառերով'),
    'WithoutLyricsCount' => __('առանց բառերի'),
    'Update' => __('Թարմացնել'),
    'SmartSplitDone' => __('Ակորդներն ու բառերը զատվեցին ✅'),
    'StanzasFormatted' => __('Տները ձևաչափվեցին ✅'),
    'ChorusExpanded' => __('Կրկներգերը բացվեցին ✅'),
    'ChordsStripped' => __('Ակորդները մաքրվեցին տեքստից ✅'),
    'FetchingAi' => __('AI-ն փնտրում է բառերը... ✨'),
    'AiSuccess' => __('Բառերը հաջողությամբ գտնվեցին ✨'),
    'OcrProcessing' => __('Լուսանկարը ճանաչվում է... 📷'),
    'OcrSuccess' => __('Տեքստը ճանաչվեց լուսանկարից 📷')
];


$access = wp_admin_require_access('/songs.php');
$adminUser = $access['user'];
$adminPermissions = $access['permissions'] ?? wp_version_default_admin_permissions();
$adminDisplayName = trim((string)($adminUser['name'] ?? 'Admin'));
$adminEmail = trim((string)($adminUser['email'] ?? ''));

if (empty($adminPermissions['songs_editor'])):
?>
<!doctype html>
<html lang="hy">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
  <link rel="apple-touch-icon" href="/wolarm_youth.png" />
  <meta name="theme-color" content="#070910" />
  <title><?= __('Երգերի խմբագրումը հասանելի չէ') ?></title>
  
</head>
<body class="wp-admin-app">
  <main class="gate">
    <div class="eyebrow"><?= __('Ադմին հասանելիություն') ?></div>
    <h1><?= __('Երգերի խմբագրումը հասանելի չէ') ?></h1>
    <p><?= __('Քո օգտահաշիվը մուտք ունի ադմին միջավայր, բայց') ?> <strong><?= __('Երգերի խմբագրում') ?></strong> <?= __('թույլտվությունը դեռ միացված չէ։ Եթե այս էջը քեզ պետք է, խնդրիր լիազորված ադմինին այն միացնել `Բաժինների թույլտվություններ ըստ օգտատիրոջ` բաժնից։') ?></p>
    <div class="actions">
      <a class="btn btn-primary" href="/admin_updates.php"><?= __('Բացել ադմինի կարգավորումները') ?></a>
      <a class="btn btn-danger" href="/admin_logout.php"><?= __('Դուրս գալ ադմինից') ?></a>
    </div>
  </main>
</body>
</html>
<?php
exit;
endif;

$songsSearchPlaceholders = [
    'hy' => 'Որոնել երգ, հեղինակ կամ ID...',
    'ru' => 'Найти песню, автора или ID...',
    'en' => 'Search song, artist or ID...',
];
$songsSearchPlaceholder = $songsSearchPlaceholders[$adminLang] ?? $songsSearchPlaceholders['en'];
?>
<!doctype html>
<html lang="hy">
<head>
  <?php wp_admin_render_pwa_head('Songs — Worship Platform Admin', ['icon' => '/wolarm_developers.png', 'manifest' => '/songs-manifest.php', 'viewport' => 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover']); ?>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"></script>
</head>
<body class="wp-admin-app">





<?php include __DIR__ . '/admin_shared_css.php'; ?>
<style>
/* ── Songs page extras ── */
:root {
  --line-soft: #f1f5f9;
  --radius-sm: 10px;
  --radius-md: 20px;
}



/* Notice toast */
#notice {
  position:fixed; top:24px; right:24px; z-index:3000;
  padding:14px 24px; border-radius:14px;
  background:#111c44; color:white;
  font-size:15px; font-weight:600;
  box-shadow:0 10px 30px rgba(0,0,0,0.15);
  opacity:0; pointer-events:none; transition:opacity .3s;
}
#notice.show { opacity:1; pointer-events:auto; }
#notice.success { background:var(--success); }
#notice.error   { background:var(--danger); }
#notice.info    { background:var(--primary); }

/* Lang switcher */
.lang-switcher { display:flex; gap:6px; background:#f1f5f9; padding:4px; border-radius:20px; }
.lang-btn { padding:6px 14px; border-radius:16px; color:var(--muted); font-weight:700; font-size:13px; text-decoration:none; transition:.15s; }
.lang-btn.active { background:var(--text); color:#fff; }

/* Period badge */
.period-badge { display:inline-flex; align-items:center; border-radius:20px; padding:3px 10px; font-size:11px; font-weight:700; margin-bottom:4px; }

/* Table */
table { width:100%; border-collapse:collapse; }
th { text-align:left; padding:16px 24px; color:var(--muted); font-weight:600; font-size:12px; border-bottom:1px solid var(--line); text-transform:uppercase; letter-spacing:.5px; }
td { padding:18px 24px; border-bottom:1px solid var(--line); font-weight:500; font-size:14px; color:var(--text); }
tbody tr:last-child td { border-bottom:none; }
tbody tr:hover { background:#f8faff; }

/* Song cells */
.song-title strong { font-size:15px; font-weight:700; color:var(--text); cursor:pointer; transition:.2s; }
.song-title strong:hover { color:var(--primary); }
.song-meta { font-size:13px; color:var(--muted); margin-top:5px; font-weight:500; }
.song-title { padding:2px 0; }
.status-pill { display:inline-block; padding:4px 12px; border-radius:20px; font-size:12px; font-weight:700; }
.status-pill.has-lyrics { background:var(--success-bg); color:var(--success); }
.status-pill.no-lyrics  { background:var(--warning-bg); color:#b58b00; }
.mobile-key-pill { background:rgba(67,24,255,0.1); color:var(--primary); }
.mini-pill { font-size:12px; font-weight:700; padding:4px 10px; border-radius:8px; background:#f4f7fe; color:var(--muted); }
.mini-pills { display:flex; gap:6px; flex-wrap:wrap; margin-top:8px; }

/* Toolbar */
.toolbar { display:flex; justify-content:space-between; align-items:center; margin-bottom:24px; }
.toolbar-left { display:flex; gap:12px; align-items:center; }

/* Songs search */
.songs-search-panel {
  position:relative; display:flex; align-items:center;
  width:min(100%, 680px); margin-bottom:20px;
}
.songs-search-panel > svg {
  position:absolute; left:17px; width:20px; height:20px;
  color:var(--muted); pointer-events:none;
}
.songs-search-input {
  width:100%; height:52px; padding:0 52px 0 50px;
  border:1.5px solid var(--line); border-radius:14px;
  background:var(--surface); color:var(--text);
  font-family:inherit; font-size:14px; font-weight:600; line-height:1.2; outline:none;
  box-shadow:var(--shadow-sm); transition:border-color .15s, box-shadow .15s;
}
.songs-search-input:focus {
  border-color:var(--primary); box-shadow:0 0 0 4px rgba(58,45,255,.09);
}
.songs-search-input::-webkit-search-cancel-button {
  -webkit-appearance:none; appearance:none;
}
.songs-search-clear {
  position:absolute; right:8px; width:36px; height:36px;
  display:flex; align-items:center; justify-content:center;
  border:0; border-radius:10px; background:#f1f5f9;
  color:var(--muted); font-family:inherit; font-size:18px; font-weight:700; line-height:1; cursor:pointer;
}
.songs-search-clear:hover { color:var(--text); background:#e7ecf5; }

/* Page header */
.page-header { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:32px; }

/* Workspace panes */
.workspace-tab { display:none !important; }
.workspace-pane { display:none; }
.workspace-pane.is-active { display:block; }

/* Preview pane */
#previewPane { position:fixed; inset:0; z-index:900; background:var(--surface); overflow:auto; }
#previewPane:not(.is-active) { display:none; }

/* Keys grid */
#keysGrid { display:flex; flex-wrap:wrap; gap:8px; }
#keysGrid button { padding:8px 16px; border-radius:10px; border:1px solid var(--line); background:white; color:var(--text); font-weight:700; font-size:14px; cursor:pointer; transition:.15s; }
#keysGrid button:hover { border-color:var(--primary); color:var(--primary); }
#keysGrid button.active { background:var(--primary); color:white; border-color:var(--primary); }

.hidden { display:none !important; }
[hidden] { display:none !important; }
#editingBadge { font-size:12px; font-weight:700; color:var(--muted); }

/* ── Editor drawer ── */
.editor-modal {
  position:fixed; top:0; left:0; right:0; bottom:0;
  background:rgba(11,20,55,0.5); backdrop-filter:blur(8px);
  z-index:1000; display:flex; justify-content:flex-end;
  opacity:0; pointer-events:none; transition:opacity .3s;
}
.editor-modal.is-active { opacity:1; pointer-events:auto; }
.editor-drawer {
  width:800px; max-width:100%; background:var(--surface); height:100%;
  box-shadow:-20px 0 50px rgba(11,20,55,0.1);
  display:flex; flex-direction:column;
  transform:translateX(100%); transition:transform .3s cubic-bezier(0.16,1,0.3,1);
}
.editor-modal.is-active .editor-drawer { transform:translateX(0); }
.editor-header { padding:28px 36px; border-bottom:1px solid var(--line); display:flex; justify-content:space-between; align-items:center; }
.editor-header h3 { font-size:22px; font-weight:800; color:var(--text); margin:0; }
.editor-body { padding:36px; flex:1; overflow-y:auto; display:flex; flex-direction:column; gap:24px; }
.editor-footer { padding:20px 36px; border-top:1px solid var(--line); display:flex; justify-content:flex-end; gap:12px; }

/* Form fields */
.form-grid { display:grid; grid-template-columns:1fr 1fr; gap:20px; }
.form-field { display:flex; flex-direction:column; gap:8px; }
.form-field label { font-size:13px; font-weight:700; color:var(--text); }
.form-field input, .form-field textarea, .form-field select {
  padding:12px 14px; border:1px solid var(--line); border-radius:10px;
  font-family:inherit; font-size:14px; font-weight:500; color:var(--text);
  background:var(--surface); outline:none; transition:.15s;
}
.form-field input:focus, .form-field textarea:focus, .form-field select:focus {
  border-color:var(--primary); box-shadow:0 0 0 3px rgba(67,24,255,0.1);
}
.form-field textarea { min-height:140px; resize:vertical; font-family:monospace; }

/* Song media and materials */
.song-materials {
  padding:20px; border:1px solid var(--line); border-radius:16px;
  background:linear-gradient(145deg, rgba(67,24,255,.035), rgba(255,255,255,.92));
}
.song-materials-header {
  display:flex; align-items:flex-start; justify-content:space-between; gap:16px; margin-bottom:16px;
}
.song-materials-header h4 { margin:0 0 5px; color:var(--text); font-size:16px; font-weight:800; }
.song-materials-header p { margin:0; color:var(--muted); font-size:12px; line-height:1.55; }
.song-materials-count {
  flex:0 0 auto; padding:5px 10px; border-radius:999px;
  background:rgba(67,24,255,.1); color:var(--primary); font-size:12px; font-weight:800;
}
.song-materials-lock, .song-materials-empty {
  padding:16px; border:1px dashed var(--line); border-radius:12px;
  color:var(--muted); background:rgba(255,255,255,.72); font-size:13px; text-align:center;
}
.song-materials-lock { color:#9a7200; background:var(--warning-bg); border-color:rgba(181,139,0,.24); }
.song-materials-list { display:flex; flex-direction:column; gap:9px; margin-bottom:16px; }
.song-material-item {
  display:grid; grid-template-columns:38px minmax(0,1fr) auto; align-items:center; gap:11px;
  padding:10px 12px; border:1px solid var(--line); border-radius:12px; background:var(--surface);
}
.song-material-icon {
  width:38px; height:38px; border-radius:11px; display:flex; align-items:center; justify-content:center;
  background:rgba(67,24,255,.08); color:var(--primary); font-size:18px;
}
.song-material-copy { min-width:0; }
.song-material-copy strong, .song-material-copy small {
  display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
}
.song-material-copy strong { color:var(--text); font-size:13px; }
.song-material-copy small { margin-top:3px; color:var(--muted); font-size:11px; }
.song-material-actions { display:flex; align-items:center; gap:6px; }
.song-material-action {
  width:34px; height:34px; border:1px solid var(--line); border-radius:9px;
  background:var(--surface); color:var(--muted); cursor:pointer; font-size:15px;
}
.song-material-action:hover { color:var(--primary); border-color:rgba(67,24,255,.35); }
.song-material-action.is-danger:hover { color:var(--danger); border-color:rgba(239,68,68,.35); }
.song-material-controls {
  display:grid; grid-template-columns:1fr 140px; gap:10px; padding-top:16px; border-top:1px solid var(--line);
}
.song-material-controls .form-field { min-width:0; }
.song-material-url-row { grid-column:1 / -1; display:grid; grid-template-columns:minmax(0,1fr) auto; gap:10px; }
.song-material-upload-row {
  grid-column:1 / -1; display:grid; grid-template-columns:minmax(0,1fr) auto; gap:10px;
  padding-top:2px;
}
.song-material-upload-row input[type="file"] {
  min-width:0; padding:9px; border:1px dashed var(--line); border-radius:10px;
  background:var(--surface); color:var(--muted); font-family:inherit; font-size:12px;
}
.song-material-controls .btn { min-height:42px; justify-content:center; white-space:nowrap; }
.song-material-note { grid-column:1 / -1; margin:0; color:var(--muted); font-size:11px; line-height:1.5; }
.song-materials-hint { grid-column:1 / -1; }

@media (max-width: 640px) {
  .song-materials { padding:16px; }
  .song-materials-header { align-items:center; }
  .song-material-controls { grid-template-columns:1fr; }
  .song-material-url-row, .song-material-upload-row { grid-column:auto; grid-template-columns:1fr; }
  .song-material-controls .form-field { grid-column:auto; }
  .song-material-note { grid-column:auto; }
  .song-material-item { grid-template-columns:36px minmax(0,1fr); }
  .song-material-actions { grid-column:1 / -1; justify-content:flex-end; }
}

/* Section-tab hidden buttons kept for JS */
button.section-tab.nav-item {
  width:calc(100% - 32px); font-family:inherit; font-size:15px; font-weight:600;
  background:transparent; border:none; cursor:pointer; color:var(--muted);
  display:flex; align-items:center; gap:14px;
  padding:13px 24px; border-radius:12px; margin:2px 16px;
  transition:background .15s, color .15s; text-align:left;
}
button.section-tab.nav-item:hover { background:rgba(67,24,255,0.05); color:var(--text); }
button.section-tab.nav-item.active { background:var(--primary); color:#fff; box-shadow:0 4px 15px rgba(67,24,255,0.3); }
button.section-tab.nav-item.active svg { stroke:#fff; }

/* PWA install banner */
#adminInstallBanner {
  position:fixed; bottom:24px; left:50%; transform:translateX(-50%);
  background:var(--surface); border-radius:20px; padding:20px 28px;
  box-shadow:var(--shadow); z-index:800; display:flex; align-items:center; gap:16px;
  max-width:500px; width:calc(100% - 48px);
}
</style>


<div class="app-layout">
  <!-- SIDEBAR -->
  <?php
    $activePage = "songs";
    include __DIR__ . "/admin_sidebar.php";
  ?>

  <!-- MAIN -->
  <main class="app-main">
    <?php
      $adminEmail = trim((string)($adminUser['email'] ?? ''));
      $searchPlaceholder = 'Search by name, author...';
      include __DIR__ . '/admin_topbar.php';
    ?>

    <div class="app-content">
      
      <!-- LIBRARY VIEW (Default) -->
      <div id="libraryPane" class="workspace-pane is-active">
        <div class="page-header" style="padding-bottom: 0; border: none; align-items: flex-start;">
          <div>
            <h2 style="font-size: 34px; margin-bottom: 8px; font-weight:800; color:var(--text); letter-spacing:-0.5px;"><?= __('Songs') ?></h2>
            <p id="songsCount" style="margin: 0; font-size:15px; color:var(--muted); font-weight: 500;"><?= __('0 songs in database') ?></p>
          </div>
        </div>

        <!-- Hidden tabs to keep JS happy -->
        <div class="tabs" style="display:none;">
          <button class="workspace-tab is-active" data-workspace-tab="libraryPane">L</button>
          <button class="workspace-tab" data-workspace-tab="editorPane">E</button>
          <button class="workspace-tab" data-workspace-tab="previewPane">P</button>
        </div>

        <!-- REAL STAT CARDS (New Design) -->
        <div class="stats" style="margin-bottom: 32px;">
          <!-- Total Songs -->
          <div class="stat">
            <div class="stat-row">
              <div>
                <div class="stat-label">
                  <span class="period-badge" style="background:#e5f3ff; color:#228fff;"><?= __('Database') ?></span><br>
                  <?= __('Total Songs') ?>
                </div>
                <div class="stat-value" id="statTotalSongs">0</div>
              </div>
              <div class="stat-icon" style="background:#e5f3ff; color:#228fff;">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>
              </div>
            </div>
          </div>

          <!-- With Lyrics -->
          <div class="stat">
            <div class="stat-row">
              <div>
                <div class="stat-label">
                  <span class="period-badge" style="background:#f3ebff; color:#7d40ff;"><?= __('Content') ?></span><br>
                  <?= __('With Lyrics') ?>
                </div>
                <div class="stat-value" id="statLyricsSongs">0</div>
              </div>
              <div class="stat-icon" style="background:#f3ebff; color:#7d40ff;">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
              </div>
            </div>
          </div>

          <!-- Filtered / Visible -->
          <div class="stat">
            <div class="stat-row">
              <div>
                <div class="stat-label">
                  <span class="period-badge" style="background:#e6f9f3; color:#05cd99;"><?= __('Current View') ?></span><br>
                  <?= __('Filtered Results') ?>
                </div>
                <div class="stat-value" id="statVisibleSongs">0</div>
              </div>
              <div class="stat-icon" style="background:#e6f9f3; color:#05cd99;">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon></svg>
              </div>
            </div>
            <div class="stat-trend up" style="display:none;" id="statCurrentModeWrap">
              <span id="statCurrentMode" style="color:var(--muted);font-weight:600;">—</span>
            </div>
          </div>
        </div>

        <div class="songs-search-panel" role="search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
          <input id="songsSearch" class="songs-search-input" type="search" autocomplete="off" placeholder="<?= htmlspecialchars($songsSearchPlaceholder) ?>" aria-label="<?= htmlspecialchars($songsSearchPlaceholder) ?>">
          <button id="songsSearchClear" class="songs-search-clear" type="button" aria-label="<?= htmlspecialchars(__('Մաքրել որոնումը')) ?>" hidden>&times;</button>
        </div>

        <div class="toolbar" style="margin-bottom: 16px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
          <div class="toolbar-left" style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
            <button id="refreshList" class="btn" style="background:var(--surface); border:1px solid var(--line); color:var(--text);"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2"/></svg> <?= __('Refresh') ?></button>
            <button id="exportAllPdf" class="btn" style="background:var(--surface); border:1px solid var(--line); color:var(--text);"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="12" y1="18" x2="12" y2="12"></line><polyline points="9 15 12 18 15 15"></polyline></svg> <?= __('Export PDF') ?></button>
            <button id="toggleFiltersBtn" class="btn" style="display:none;"><?= __('Filters') ?></button>

            <button type="button" id="batchLyricsAssistantBtn" class="btn" style="background:linear-gradient(135deg, #7d40ff, #581fd9); color:white; border:none; font-weight:700; box-shadow:0 4px 14px rgba(125,64,255,0.25); display:inline-flex; align-items:center; gap:8px;">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>
              <?= __('Բառերի Օգնական (AI)') ?>
              <span id="statNoLyricsBadge" style="background:rgba(255,255,255,0.28); color:white; border-radius:12px; padding:2px 8px; font-size:11px; font-weight:800;">0</span>
            </button>

            <button type="button" id="batchFileImportBtn" class="btn" style="background:var(--surface); border:1px solid var(--line); color:var(--text); font-weight:600; display:inline-flex; align-items:center; gap:6px;">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
              <?= __('Իմպորտ ֆայլերից (PPTX/Word/TXT)') ?>
            </button>

            <button type="button" id="lyricsAiSettingsBtn" class="btn" style="background:var(--surface); border:1px solid var(--line); color:var(--text); padding:8px 12px;" title="<?= __('AI Կարգավորումներ (Gemini / ChatGPT)') ?>">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            </button>
          </div>
          <button id="newSongBtn" class="btn btn-primary" style="padding: 14px 28px;">+ <?= __('Add Song') ?></button>
        </div>

        <!-- Quick Filter Chips -->
        <div class="admin-chip-bar" id="songsQuickChips" style="margin-bottom: 18px;">
          <button type="button" class="admin-chip active" data-song-chip="all" onclick="window.applySongQuickChip('all', this)">🎵 Բոլոր երգերը</button>
          <button type="button" class="admin-chip" data-song-chip="drafts" onclick="window.applySongQuickChip('drafts', this)">📝 Սևագրեր <span id="statDraftsChipBadge" style="background:rgba(245,158,11,0.18); color:#d97706; border-radius:999px; padding:1px 7px; font-size:11px; font-weight:800; margin-left:4px;">0</span></button>
          <button type="button" class="admin-chip" data-song-chip="no-lyrics" onclick="window.applySongQuickChip('no-lyrics', this)">📄 Առանց բառերի</button>
          <button type="button" class="admin-chip" data-song-chip="no-key" onclick="window.applySongQuickChip('no-key', this)">🎸 Առանց տոնայնության</button>
          <button type="button" class="admin-chip" data-song-chip="no-bpm" onclick="window.applySongQuickChip('no-bpm', this)">⏱️ Առանց տեմպի (BPM)</button>
          <button type="button" id="clearAllDraftsBtn" class="admin-chip" style="display:none; border-color:rgba(239,68,68,0.4); color:#dc2626; background:rgba(239,68,68,0.06); font-weight:700;" onclick="window.clearAllDraftSongs && window.clearAllDraftSongs()">🗑️ Մաքրել բոլոր սևագրերը</button>
        </div>
        <script>
          window.ACTIVE_SONG_QUICK_CHIP = 'all';
          window.applySongQuickChip = function(mode, btn) {
            window.ACTIVE_SONG_QUICK_CHIP = mode || 'all';
            document.querySelectorAll('#songsQuickChips .admin-chip').forEach(function(b) { b.classList.remove('active'); });
            if (btn) btn.classList.add('active');
            if (typeof window.rerenderSongsForQuickChip === 'function') {
              window.rerenderSongsForQuickChip();
            }
          };
        </script>
        
        <!-- Filters (Hidden by default in new design, but kept for JS compatibility) -->
        <div id="filtersPanel" class="hidden">
           <select id="sortBy"><option value="newest"><?= __('Նորից հին') ?></option></select>
           <select id="lyricsFilter"><option value="all"><?= __('Բոլորը') ?></option></select>
           <input id="keyFilter" type="text">
           <input id="tagFilter" type="text">
           <button id="clearFilters"><?= __('Մաքրել') ?></button>
           <div id="activeFilters"></div>
        </div>

        <div class="table-card">
          <table>
            <thead>
              <tr>
                <th style="padding-left: 32px;"><?= __('TITLE') ?></th>
                <th><?= __('ARTIST') ?></th>
                <th><?= __('KEY') ?></th>
                <th><?= __('TEMPO (BPM)') ?></th>
                <th><?= __('STATUS') ?></th>
                <th style="padding-right: 32px;"><?= __('ACTIONS') ?></th>
              </tr>
            </thead>
            <tbody id="songsTable"></tbody>
          </table>
          <div style="padding:24px; text-align:center; border-top: 1px solid var(--line);">
             <button id="loadMoreBtn" class="btn" hidden><?= __('Load More') ?></button>
          </div>
        </div>
        
        <div style="display:none;">
          <span id="tableInfo"></span>
          <span id="tableMetaInfo"></span>
        </div>
      </div>

    </div>
  </main>
  
  <!-- EDITOR OVERLAY (Modal Drawer) -->
  <div id="editorPane" class="editor-modal workspace-pane">
    <div class="editor-drawer">
      <div class="editor-header">
        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
          <h3 style="margin:0;"><?= __('Ավելացնել / Խմբագրել երգ') ?></h3>
          <span id="editorDraftBadge" hidden style="display:inline-flex; align-items:center; gap:5px; padding:4px 10px; border-radius:999px; background:rgba(245,158,11,0.16); color:#d97706; border:1px solid rgba(245,158,11,0.35); font-size:12px; font-weight:800;">📝 Սևագիր (Չհրապարակված)</span>
        </div>
        <div style="display: flex; gap: 8px; align-items: center; flex-shrink: 0;">
          <button id="clearForm" class="btn compact-btn" title="<?= __('Մաքրել') ?>">🔄</button>
          <button id="downloadTxt" class="btn compact-btn">TXT</button>
          <button id="exportPdf" class="btn compact-btn">PDF</button>
          <button id="cancelEdit" type="button" class="btn compact-btn" style="background:#fee2e2; color:#ef4444; border:1px solid #fecaca; font-weight:800; min-width:38px;" title="<?= __('Փակել') ?>" aria-label="<?= __('Փակել') ?>">✕</button>
        </div>
      </div>
      <div class="editor-body">
        
        <div class="form-grid">
          <div class="form-field">
            <label style="display:flex; justify-content:space-between; align-items:center;">
              <span>🇦🇲 <?= __('Անվանում') ?> (Հայերեն) <strong style="color:var(--danger);">*</strong></span>
              <button type="button" onclick="autoTransliterateTitle()" class="btn compact-btn" style="font-size:11px; padding:2px 8px; background:#e6f9f3; color:#047857; border:1px solid #b7ebde; font-weight:700;">🪄 Auto Lat</button>
            </label>
            <input id="title" type="text" placeholder="<?= __('Օր. Մեր սուրբ Աստված') ?>">
          </div>
          <div class="form-field">
            <label>🌐 <?= __('Անվանում') ?> (Լատինատառ / Translit)</label>
            <input id="title_lat" type="text" placeholder="<?= __('Օր. Mer surb Astvac') ?>">
          </div>
          <div class="form-field">
            <label>🇷🇺 <?= __('Անվանում') ?> (Ռուսերեն / RU)</label>
            <input id="title_ru" type="text" placeholder="<?= __('Օր. Святый Боже') ?>">
          </div>
          <div class="form-field">
            <label>🇬🇧 <?= __('Անվանում') ?> (Անգլերեն / EN)</label>
            <input id="title_en" type="text" placeholder="<?= __('Օր. Holy God') ?>">
          </div>
        </div>
        
        <div class="form-grid">
          <div class="form-field">
            <label><?= __('Հեղինակ') ?></label>
            <input id="artist" type="text" placeholder="<?= __('Օր. Hillsong, Bethel...') ?>">
          </div>
          <div class="form-field">
            <label><?= __('Տոնայնություն') ?></label>
            <input id="key" type="text" placeholder="<?= __('Օր. C, Am, G...') ?>">
          </div>
          <div class="form-field">
            <label><?= __('BPM (Տեմպ)') ?></label>
            <input id="bpm" type="number" placeholder="<?= __('Օր. 72') ?>">
          </div>
          <div class="form-field">
            <label><?= __('Տեգեր') ?></label>
            <input id="tags" type="text" placeholder="<?= __('Օր. Փառաբանություն, Խաղաղություն') ?>">
          </div>
        </div>
        
        <div class="form-field">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
            <label style="margin:0;"><?= __('Ակորդներ') ?></label>
            <div class="chord-quick-toolbar" style="display:flex; gap:4px; flex-wrap:wrap;">
              <button type="button" onclick="insertChordToEditor('C')" class="btn compact-btn" style="font-weight:700; padding:2px 8px; font-size:12px;">C</button>
              <button type="button" onclick="insertChordToEditor('D')" class="btn compact-btn" style="font-weight:700; padding:2px 8px; font-size:12px;">D</button>
              <button type="button" onclick="insertChordToEditor('Em')" class="btn compact-btn" style="font-weight:700; padding:2px 8px; font-size:12px;">Em</button>
              <button type="button" onclick="insertChordToEditor('G')" class="btn compact-btn" style="font-weight:700; padding:2px 8px; font-size:12px;">G</button>
              <button type="button" onclick="insertChordToEditor('Am')" class="btn compact-btn" style="font-weight:700; padding:2px 8px; font-size:12px;">Am</button>
              <button type="button" onclick="insertChordToEditor('F')" class="btn compact-btn" style="font-weight:700; padding:2px 8px; font-size:12px;">F</button>
              <button type="button" onclick="insertChordToEditor('Bm')" class="btn compact-btn" style="font-weight:700; padding:2px 8px; font-size:12px;">Bm</button>
              <button type="button" onclick="insertChordToEditor('D/F#')" class="btn compact-btn" style="font-weight:700; padding:2px 8px; font-size:12px;">D/F#</button>
            </div>
          </div>
          <textarea id="chords" rows="8" placeholder="[C]  [G]  [Am]  [F]"></textarea>
        </div>
        <div class="form-field">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px; flex-wrap:wrap; gap:6px;">
            <label style="margin:0;"><?= __('Բառեր') ?></label>
            <div class="smart-lyrics-toolbar" style="display:flex; gap:6px; flex-wrap:wrap;">
              <button type="button" id="aiFetchLyricsBtn" class="btn compact-btn" style="background:linear-gradient(135deg, #7d40ff, #581fd9); color:white; font-weight:700; border:none; padding:3px 9px; font-size:11px;" title="<?= __('Գտնել բառերը Gemini AI-ով') ?>">
                ✨ <?= __('AI Բառեր') ?>
              </button>
              <button type="button" id="ocrLyricsBtn" class="btn compact-btn" style="background:white; border:1px solid var(--line); font-weight:600; padding:3px 9px; font-size:11px;" title="<?= __('Վերբեռնել երգարանի լուսանկարը OCR ճանաչման համար') ?>">
                📷 <?= __('Լուսանկարից') ?>
              </button>
              <button type="button" id="splitMixedLyricsBtn" class="btn compact-btn" style="background:white; border:1px solid var(--line); font-weight:600; padding:3px 9px; font-size:11px;" title="<?= __('Զատել խառը ակորդները chords դաշտ, իսկ բառերը՝ lyrics') ?>">
                ⚡ <?= __('Զատել ակորդները') ?>
              </button>
              <button type="button" id="formatStanzasBtn" class="btn compact-btn" style="background:white; border:1px solid var(--line); font-weight:600; padding:3px 9px; font-size:11px;" title="<?= __('Ավելացնել [Տուն 1], [Կրկներգ] և մաքրել տողերը') ?>">
                📝 <?= __('Ձևաչափել տները') ?>
              </button>
              <button type="button" id="expandChorusBtn" class="btn compact-btn" style="background:white; border:1px solid var(--line); font-weight:600; padding:3px 9px; font-size:11px;" title="<?= __('Բացել (Կրկն.) նշված տեղերում ամբողջական կրկներգը') ?>">
                🔁 <?= __('Բացել կրկներգը') ?>
              </button>
              <button type="button" id="stripChordsBtn" class="btn compact-btn" style="background:white; border:1px solid var(--line); font-weight:600; padding:3px 9px; font-size:11px;" title="<?= __('Մաքրել բոլոր [ակորդները] տեքստից') ?>">
                🧹 <?= __('Մաքրել ակորդները') ?>
              </button>
            </div>
          </div>
          <textarea id="lyrics" rows="8" placeholder="<?= __('Երգի տեքստը...') ?>"></textarea>
          <input type="file" id="ocrImageFileInput" accept="image/*" style="display:none;">
        </div>

        <section id="songMaterials" class="song-materials" aria-labelledby="songMaterialsTitle">
          <div class="song-materials-header">
            <div>
              <h4 id="songMaterialsTitle"><?= __('Մեդիա և նյութեր') ?></h4>
              <p><?= __('Ավելացրեք տեսանյութ, ձայնագրություն, նկար, փաստաթուղթ կամ արտաքին հղում։') ?></p>
            </div>
            <span id="songMaterialsCount" class="song-materials-count">0</span>
          </div>

          <div id="songMaterialsHint" class="song-materials-hint" style="font-size:12px; color:var(--muted); margin-bottom:8px; line-height:1.4;" hidden>
            💡 <?= __('Նոր երգ ստեղծելիս կցված նյութերը ավտոմատ կպահպանվեն երգի պահպանման հետ միասին։') ?>
          </div>
          <div id="songMaterialsList" class="song-materials-list"></div>

          <div class="song-material-controls">
            <div class="form-field">
              <label for="songMaterialTitle"><?= __('Նյութի անվանում') ?></label>
              <input id="songMaterialTitle" type="text" maxlength="255" placeholder="<?= __('Օր. Ուսուցման տեսանյութ') ?>">
            </div>
            <div class="form-field">
              <label for="songMaterialType"><?= __('Տեսակ') ?></label>
              <select id="songMaterialType">
                <option value="link"><?= __('Հղում') ?></option>
                <option value="video"><?= __('Տեսանյութ') ?></option>
                <option value="audio"><?= __('Ձայնագրություն') ?></option>
                <option value="image"><?= __('Նկար') ?></option>
                <option value="document"><?= __('Փաստաթուղթ') ?></option>
              </select>
            </div>
            <div class="song-material-url-row">
              <div class="form-field">
                <label for="songMaterialUrl"><?= __('Նյութի հղում') ?></label>
                <input id="songMaterialUrl" type="url" inputmode="url" placeholder="https://...">
              </div>
              <button id="addSongMaterialLink" type="button" class="btn btn-primary"><?= __('Ավելացնել հղումը') ?></button>
            </div>
            <div class="song-material-upload-row">
              <input id="songMaterialFile" type="file" accept=".jpg,.jpeg,.png,.webp,.gif,.mp3,.m4a,.wav,.ogg,.mp4,.webm,.mov,.pdf,.doc,.docx,.ppt,.pptx,.txt">
              <button id="uploadSongMaterial" type="button" class="btn"><?= __('Վերբեռնել ֆայլը') ?></button>
            </div>
            <p class="song-material-note"><?= __('Ֆայլերը պահպանվում են անմիջապես։ Առավելագույն չափը՝ 40 ՄԲ։') ?></p>
          </div>
        </section>
        
        <div class="preview-section" style="margin-top: 24px; padding: 16px; background: #f8fafc; border-radius: 8px; border: 1px solid #e2e8f0;">
           <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
             <h4 style="margin:0; color: var(--text);"><?= __('Նախադիտում և Տրանսպոզիցիա') ?></h4>
             <label style="font-size:12px; display:flex; align-items:center; gap:4px; color: var(--text);">
               <input id="useFlats" type="checkbox"> <?= __('Օգտագործել բեմոլներ (b)') ?>
             </label>
           </div>
           <div id="keysGrid" style="display:flex; gap:4px; flex-wrap:wrap; margin-bottom:16px;"></div>
           <div class="preview-meta">
             <p id="previewMeta" style="margin: 0 0 12px; font-size: 12px; color: var(--muted);"></p>
             <div class="mini-pills" style="margin-bottom:12px;">
               <span class="mini-pill" id="selectedKeyPill"></span>
               <span class="mini-pill" id="transposeInfo"></span>
             </div>
           </div>
           <pre id="preview" style="background:#fff; padding:16px; border-radius:8px; border:1px solid #e2e8f0; font-family:monospace; white-space:pre-wrap; overflow-x:auto; min-height:100px; color: var(--text);"></pre>
        </div>
        <span id="previewTitle" style="display:none;"></span>


      </div>
      <div class="editor-footer" style="display:flex; gap:10px; flex-wrap:wrap; justify-content:flex-end;">
        <button id="previewTrigger" class="btn" onclick="document.getElementById('previewPane').classList.add('is-active')"><?= __('Preview') ?></button>
        <button id="saveDraftBtn" type="button" class="btn" style="background:rgba(245,158,11,0.14); color:#b45309; border:1px solid rgba(245,158,11,0.45); font-weight:700;">📝 <?= __('Պահպանել սևագիր') ?></button>
        <button id="saveSong" class="btn btn-primary">🚀 <?= __('Հրապարակել') ?></button>
      </div>
    </div>
  </div>
  
  <!-- PREVIEW OVERLAY -->
  <div id="previewPane" class="editor-modal workspace-pane">
    <div class="editor-drawer" style="width:600px;">
      <div class="editor-header">
        <h3 id="preview<?= __('Title') ?>" style="margin:0;"><?= __('Preview') ?></h3>
        <button class="btn" onclick="document.getElementById('previewPane').classList.remove('is-active')"><?= __('Close') ?> <?= __('Preview') ?></button>
      </div>
      <div class="editor-body">
         <div id="preview" style="white-space:pre-wrap; font-family:monospace;"></div>
         
         <div style="display:none;">
           <span id="previewMeta"></span>
           <span id="transposeInfo"></span>
           <span id="selected<?= __('Key') ?>Pill"></span>
         </div>
      </div>
    </div>
  </div>

  <!-- 1. BATCH LYRICS ASSISTANT MODAL (Option 3) -->
  <div id="batchLyricsAssistantPane" class="editor-modal">
    <div class="editor-drawer" style="width:720px;">
      <div class="editor-header">
        <div>
          <h3 style="margin:0; display:flex; align-items:center; gap:8px;">
            <span>⚡ <?= __('Բառերի Ավտո-Օգնական') ?></span>
            <span id="blaProgressBadge" class="period-badge" style="background:#f3ebff; color:#7d40ff; font-size:12px; font-weight:700;">0 / 0</span>
          </h3>
          <p style="margin:4px 0 0; color:var(--muted); font-size:12px;"><?= __('Ավտոմատ գտեք և արագ լրացրեք այն բոլոր երգերի բառերը, որոնք դեռ դատարկ են։') ?></p>
        </div>
        <button type="button" class="btn" id="blaCloseBtn"><?= __('Փակել') ?></button>
      </div>

      <div class="editor-body" style="gap:16px;">
        <div id="blaEmptyState" style="text-align:center; padding:40px 20px;" hidden>
          <div style="font-size:48px; margin-bottom:12px;">🎉</div>
          <h4 style="margin:0 0 8px; color:var(--text); font-size:18px;"><?= __('Բոլոր երգերն ունեն բառեր') ?></h4>
          <p style="margin:0; color:var(--muted); font-size:13px;"><?= __('Բազայում առանց բառերի երգ չի մնացել։') ?></p>
        </div>

        <div id="blaActiveSongCard" style="background:rgba(67,24,255,0.03); border:1px solid var(--line); border-radius:14px; padding:18px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:12px; flex-wrap:wrap; gap:8px;">
            <div>
              <div style="font-size:11px; font-weight:700; color:var(--muted); text-transform:uppercase;"><?= __('Ընթացիկ երգ') ?></div>
              <h3 id="blaSongTitle" style="margin:2px 0; font-size:20px; font-weight:800; color:var(--text);">—</h3>
              <div id="blaSongArtist" style="font-size:13px; color:var(--muted); font-weight:600;">—</div>
            </div>
            <button type="button" id="blaFetchAiBtn" class="btn btn-primary" style="padding:10px 18px; font-weight:700;">
              ✨ <?= __('Գտնել բառերը AI-ով') ?>
            </button>
          </div>

          <div class="form-field" style="margin-top:14px;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <label style="margin:0; font-size:12px;"><?= __('Բառերի նախադիտում և խմբագրում') ?></label>
              <span id="blaFetchStatus" style="font-size:12px; font-weight:600; color:var(--primary);"></span>
            </div>
            <textarea id="blaLyricsText" rows="12" style="font-family:inherit; min-height:220px;" placeholder="<?= __('Սեղմեք «Գտնել բառերը AI-ով» կամ տեղադրեք տեքստը...') ?>"></textarea>
          </div>
        </div>
      </div>

      <div class="editor-footer" style="justify-content:space-between;">
        <div>
          <button type="button" id="blaPrevBtn" class="btn" style="background:white; border:1px solid var(--line);">◀ <?= __('Նախորդ') ?></button>
          <button type="button" id="blaSkipBtn" class="btn" style="background:white; border:1px solid var(--line);"><?= __('Բաց թողնել') ?> ▶</button>
        </div>
        <button type="button" id="blaSaveNextBtn" class="btn btn-primary" style="padding:12px 24px; font-weight:700;">
          💾 <?= __('Պահպանել և Հաջորդը') ?> ▶
        </button>
      </div>
    </div>
  </div>

  <!-- 2. BATCH FILE IMPORT MODAL (Option 4) -->
  <div id="batchFileImportPane" class="editor-modal">
    <div class="editor-drawer" style="width:980px; max-width:96vw;">
      <div class="editor-header">
        <div>
          <h3 style="margin:0; display:flex; align-items:center; gap:8px;">
            <span>📥 <?= __('Երգերի Իմպորտ Ֆայլերից և Թղթապանակից') ?></span>
          </h3>
          <p style="margin:4px 0 0; color:var(--muted); font-size:12px;"><?= __('Ընտրեք ամբողջ թղթապանակ (օր. WOL-lyrics), բազմակի .txt/.pptx/.docx/.chordpro ֆայլեր կամ .zip արխիվ։') ?></p>
        </div>
        <button type="button" class="btn" id="bfiCloseBtn">✕ <?= __('Փակել') ?></button>
      </div>

      <div class="editor-body" style="gap:16px;">
        <input type="file" id="bfiFileInput" accept=".pptx,.docx,.txt,.chordpro,.cho,.crd,.json,.zip" multiple style="display:none;">
        <input type="file" id="bfiFolderInput" webkitdirectory directory multiple style="display:none;">
        <div id="bfiDropzone" style="border:2px dashed var(--line); border-radius:14px; padding:24px 20px; text-align:center; cursor:pointer; background:rgba(67,24,255,0.02); transition:all .2s;">
          <div style="font-size:34px; margin-bottom:8px;">📂</div>
          <h4 style="margin:0 0 6px; font-size:15px; font-weight:700; color:var(--text);"><?= __('Քաշեք և գցեք ֆայլերը այստեղ կամ ընտրեք ստորև') ?></h4>
          <p style="margin:0 0 14px; font-size:12px; color:var(--muted);"><?= __('Աջակցվում է ProPresenter .txt (երկլեզու), .zip, .pptx, .docx, .chordpro — միանգամից հարյուրավոր ֆայլեր') ?></p>
          <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
            <button type="button" id="bfiPickFolderBtn" class="btn btn-primary" style="padding:9px 18px; font-size:13px; font-weight:700;">
              📁 <?= __('Ընտրել թղթապանակ (Folder)') ?>
            </button>
            <button type="button" id="bfiPickFilesBtn" class="btn" style="padding:9px 18px; font-size:13px; font-weight:700; background:var(--surface); border:1px solid var(--line); color:var(--text);">
              📄 <?= __('Ընտրել ֆայլեր / ZIP') ?>
            </button>
          </div>
        </div>

        <div id="bfiParsingSpinner" style="text-align:center; padding:18px; background:var(--surface); border:1px solid var(--line); border-radius:12px;" hidden>
          <div id="bfiParsingText" style="display:inline-block; font-size:14px; font-weight:700; color:var(--primary);">
            ⏳ <?= __('Ֆայլերը մշակվում և վերլուծվում են...') ?>
          </div>
        </div>

        <div id="bfiResultsWrap" hidden>
          <!-- Global language & import status bar -->
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:10px; padding:12px; background:var(--surface); border:1px solid var(--line); border-radius:12px; margin-bottom:12px;">
            <div>
              <label for="bfiGlobalLangMode" style="display:block; font-size:11px; font-weight:700; color:var(--muted); margin-bottom:4px; text-transform:uppercase;"><?= __('🌐 Երկլեզու երգերի լեզուն (բոլորի համար)') ?></label>
              <select id="bfiGlobalLangMode" style="width:100%; padding:8px 10px; border-radius:8px; border:1px solid var(--line); font-size:12px; font-weight:700; background:var(--bg); color:var(--text);">
                <option value="hy">🇦🇲 Միայն հայերեն տողերը</option>
                <option value="other">🌐 Միայն անգլերեն / ռուսերեն</option>
                <option value="both">🇦🇲+🌐 Երկու լեզուն էլ (բաժանված)</option>
                <option value="raw">📄 Ամբողջ տեքստը ինչպես կա</option>
              </select>
            </div>
            <div>
              <label for="bfiImportStatusSelect" style="display:block; font-size:11px; font-weight:700; color:var(--muted); margin-bottom:4px; text-transform:uppercase;"><?= __('📌 Ներմուծման կարգավիճակը') ?></label>
              <select id="bfiImportStatusSelect" style="width:100%; padding:8px 10px; border-radius:8px; border:1px solid var(--line); font-size:12px; font-weight:700; background:var(--bg); color:var(--text);">
                <option value="draft">📝 Սևագիր (Draft — ոչինչ չի հրապարակվի)</option>
                <option value="published">🚀 Հրապարակել միանգամից</option>
              </select>
            </div>
            <div>
              <label for="bfiSearchInput" style="display:block; font-size:11px; font-weight:700; color:var(--muted); margin-bottom:4px; text-transform:uppercase;"><?= __('🔍 Որոնել ցանկում') ?></label>
              <input type="text" id="bfiSearchInput" placeholder="<?= __('Վերնագիր կամ ֆայլի անուն...') ?>" style="width:100%; padding:8px 10px; border-radius:8px; border:1px solid var(--line); font-size:12px; background:var(--bg); color:var(--text); box-sizing:border-box;">
            </div>
          </div>

          <!-- Filter pills & selection actions -->
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; font-size:12px;">
              <span style="font-weight:700; color:var(--text);"><?= __('Գտնված') ?>: <span id="bfiCount">0</span></span>
              <span style="color:var(--muted);">|</span>
              <span style="font-weight:700; color:var(--primary);"><?= __('Ընտրված') ?>: <span id="bfiSelectedCount">0</span></span>
              <select id="bfiFilterSelect" style="padding:4px 8px; border-radius:8px; border:1px solid var(--line); font-size:11px; font-weight:700; background:var(--surface); color:var(--text); margin-left:4px;">
                <option value="all">Բոլորը</option>
                <option value="new">➕ Միայն նորերը</option>
                <option value="update_empty">🟡 Կա բազայում, առանց բառերի</option>
                <option value="matched_import">⏪ Համընկնող իմպորտից (տեղափոխել սևագիր)</option>
                <option value="update_has">⚪ Կա բազայում, արդեն բառեր ունի</option>
                <option value="bilingual">🌐 Միայն երկլեզուները</option>
              </select>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button type="button" id="bfiSelectSmartBtn" class="btn compact-btn" style="background:rgba(67,24,255,0.08); border:1px solid rgba(67,24,255,0.25); color:var(--primary); font-size:11px; font-weight:700;"><?= __('✨ Նորեր + դատարկներ') ?></button>
              <button type="button" id="bfiSelectAllBtn" class="btn compact-btn" style="background:var(--surface); border:1px solid var(--line); font-size:11px;"><?= __('Ընտրել բոլորը') ?></button>
              <button type="button" id="bfiDeselectAllBtn" class="btn compact-btn" style="background:var(--surface); border:1px solid var(--line); font-size:11px;"><?= __('Հանել բոլորը') ?></button>
            </div>
          </div>

          <!-- Inline preview / edit drawer -->
          <div id="bfiPreviewBox" hidden style="margin-bottom:12px; padding:14px; background:var(--surface); border:1px solid var(--primary); border-radius:12px;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px;">
              <strong style="font-size:13px; color:var(--text);">👁 <?= __('Նախադիտում և խմբագրում') ?></strong>
              <button type="button" id="bfiPreviewCloseBtn" class="btn compact-btn" style="font-size:11px;">✕ <?= __('Փակել') ?></button>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:8px;">
              <input type="text" id="bfiPreviewTitle" placeholder="Վերնագիր" style="padding:8px 10px; border-radius:8px; border:1px solid var(--line); font-size:13px; font-weight:700; background:var(--bg); color:var(--text);">
              <input type="text" id="bfiPreviewTitleLat" placeholder="Լատինատառ (title_lat)" style="padding:8px 10px; border-radius:8px; border:1px solid var(--line); font-size:13px; background:var(--bg); color:var(--text);">
            </div>
            <textarea id="bfiPreviewLyrics" rows="8" style="width:100%; padding:10px; border-radius:8px; border:1px solid var(--line); font-size:13px; line-height:1.5; font-family:inherit; background:var(--bg); color:var(--text); box-sizing:border-box;"></textarea>
            <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:8px;">
              <button type="button" id="bfiPreviewSaveBtn" class="btn btn-primary compact-btn" style="font-size:12px; font-weight:700;">💾 <?= __('Կիրառել այս երգի համար') ?></button>
            </div>
          </div>

          <div style="max-height:380px; overflow-y:auto; border:1px solid var(--line); border-radius:10px; background:var(--surface);">
            <table style="width:100%; border-collapse:collapse; font-size:13px;">
              <thead>
                <tr style="border-bottom:1px solid var(--line); background:rgba(0,0,0,0.02); text-align:left; position:sticky; top:0; z-index:2; background:var(--surface);">
                  <th style="padding:10px 12px; width:34px;"></th>
                  <th style="padding:10px 12px;"><?= __('Վերնագիր') ?></th>
                  <th style="padding:10px 12px;"><?= __('Կարգավիճակ') ?></th>
                  <th style="padding:10px 12px; width:175px;"><?= __('Լեզու') ?></th>
                  <th style="padding:10px 12px; text-align:right; width:110px;"><?= __('Գործողություն') ?></th>
                </tr>
              </thead>
              <tbody id="bfiTableBody"></tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="editor-footer" style="justify-content:space-between; gap:10px; flex-wrap:wrap;">
        <span id="bfiStatusMsg" style="font-size:12px; font-weight:600; color:var(--muted); align-self:center;"></span>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
          <button type="button" id="bfiMoveToDraftBtn" class="btn" hidden style="padding:11px 16px; font-weight:700; background:rgba(245,158,11,0.14); color:#b45309; border:1px solid rgba(245,158,11,0.45);">
            ⏪ <?= __('Բառերը տեղափոխել սևագիր') ?>
          </button>
          <button type="button" id="bfiImportBtn" class="btn btn-primary" style="padding:12px 24px; font-weight:700;" disabled>
            📥 <?= __('Ներմուծել ընտրվածները') ?>
          </button>
        </div>
      </div>
    </div>
  </div>

  <!-- 3. AI SETTINGS MODAL -->
  <div id="lyricsAiSettingsModal" class="editor-modal">
    <div class="editor-drawer" style="width:580px;">
      <div class="editor-header">
        <h3 style="margin:0; display:flex; align-items:center; gap:8px;">
          <span>⚙️ <?= __('AI Կարգավորումներ (Gemini & ChatGPT)') ?></span>
        </h3>
        <button type="button" class="btn" id="aiSettingsCloseBtn"><?= __('Փակել') ?></button>
      </div>
      <div class="editor-body" style="gap:16px;">
        <div class="form-field" style="background:var(--surface); border:1px solid var(--line); border-radius:12px; padding:14px; margin:0;">
          <label style="font-weight:700; font-size:13px;"><?= __('Ակտիվ AI Մատակարար') ?></label>
          <select id="aiProviderSelect" style="font-weight:700; font-size:13px; margin-top:4px;">
            <option value="gemini">🌟 Google Gemini (Անվճար & Շատ արագ)</option>
            <option value="openai">🤖 OpenAI ChatGPT (GPT-4o & GPT-4o Mini)</option>
          </select>
          <div style="font-size:11px; color:var(--muted); margin-top:6px; line-height:1.4;">
            <?= __('Ընտրեք, թե որ AI շարժիչով կատարվի երգերի բառերի ավտո-որոնումը և լուսանկարներից տեքստի OCR ճանաչումը։') ?>
          </div>
        </div>

        <!-- Gemini Config Block -->
        <div id="geminiConfigBlock" style="border:1px solid var(--line); border-radius:12px; padding:14px; background:rgba(67,24,255,0.02);">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <span style="font-weight:700; font-size:13px; color:var(--text);">🌟 Google Gemini API</span>
            <span id="aiKeyStatusText" style="font-size:11px; font-weight:700;"></span>
          </div>
          <p style="margin:0 0 10px; font-size:12px; color:var(--muted); line-height:1.4;">
            <?= __('Gemini API բանալին կարող եք անվճար ստանալ') ?> 
            <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noopener" style="color:var(--primary); font-weight:700;">Google AI Studio</a>-ից։
          </p>
          <div class="form-field" style="margin-bottom:10px;">
            <label style="font-size:12px;"><?= __('Gemini API Key') ?></label>
            <input type="password" id="aiApiKeyInput" placeholder="AIzaSy...">
          </div>
          <div class="form-field" style="margin:0;">
            <label style="font-size:12px;"><?= __('Gemini Մոդել') ?></label>
            <select id="aiModelSelect" style="font-size:12px;">
              <option value="gemini-2.5-flash">Gemini 2.5 Flash (Արագ և ճշգրիտ - Խորհուրդ է տրվում)</option>
              <option value="gemini-1.5-flash">Gemini 1.5 Flash</option>
              <option value="gemini-1.5-pro">Gemini 1.5 Pro</option>
            </select>
          </div>
        </div>

        <!-- OpenAI ChatGPT Config Block -->
        <div id="openaiConfigBlock" style="border:1px solid var(--line); border-radius:12px; padding:14px; background:rgba(16,163,127,0.03);">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <span style="font-weight:700; font-size:13px; color:var(--text);">🤖 OpenAI (ChatGPT) API</span>
            <span id="aiOpenaiKeyStatusText" style="font-size:11px; font-weight:700;"></span>
          </div>
          <p style="margin:0 0 10px; font-size:12px; color:var(--muted); line-height:1.4;">
            <?= __('ChatGPT API բանալին կարող եք ստեղծել') ?> 
            <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener" style="color:#10a37f; font-weight:700;">OpenAI Platform</a>-ում։
          </p>
          <div class="form-field" style="margin-bottom:10px;">
            <label style="font-size:12px;"><?= __('OpenAI API Key') ?></label>
            <input type="password" id="aiOpenaiKeyInput" placeholder="sk-proj-...">
          </div>
          <div class="form-field" style="margin:0;">
            <label style="font-size:12px;"><?= __('ChatGPT Մոդել') ?></label>
            <select id="aiOpenaiModelSelect" style="font-size:12px;">
              <option value="gpt-4o-mini">GPT-4o Mini (Շատ արագ, մատչելի & Vision - Խորհուրդ է տրվում)</option>
              <option value="gpt-4o">GPT-4o (Առավելագույն ճշգրտություն & Vision)</option>
              <option value="gpt-4.1-mini">GPT-4.1 Mini</option>
              <option value="gpt-3.5-turbo">GPT-3.5 Turbo (միայն տեքստ)</option>
            </select>
          </div>
        </div>
      </div>
      <div class="editor-footer">
        <button type="button" id="aiSaveConfigBtn" class="btn btn-primary" style="padding:10px 24px; font-weight:700;"><?= __('Պահպանել Կարգավորումները') ?></button>
      </div>
    </div>
  </div>

  <script>window.I18N = <?= json_encode($js_i18n_keys) ?>;</script>
  <!-- LEGACY HIDDEN ELEMENTS FOR JS COMPATIBILITY -->
  <div style="display:none;" id="legacy-hidden-elements">
    <span id="editingBadge"></span>
    <span id="notice"></span>
    <button id="sidebarSearchBtn"></button>
    <button id="sidebarRefreshBtn"></button>
    <button id="sidebarClearBtn"></button>
    <span id="tableMetaPill"></span>
    <span id="statTotalSongs"></span>
    <span id="stat<?= __('Lyrics') ?>Songs"></span>
    <span id="statVisibleSongs"></span>
    <span id="statCurrentMode"></span>
    <div id="workspacePanel"></div>
    <button id="installAdminAppBtn"></button>
  </div>

</div>
<script>
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS  = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

function noteIndex(note) {
  if (!note) return -1;
  const m = ('' + note).trim().match(/^([A-Ga-g])([#b♭]?)/);
  if (!m) return -1;
  let root = (m[1].toUpperCase() + (m[2] || '')).replace(/♭/g, 'b');
  if (SHARPS.includes(root)) return SHARPS.indexOf(root);
  if (FLATS.includes(root)) return FLATS.indexOf(root);
  if (root === 'E#') return SHARPS.indexOf('F');
  if (root === 'B#') return SHARPS.indexOf('C');
  if (root === 'Fb') return SHARPS.indexOf('E');
  if (root === 'Cb') return SHARPS.indexOf('B');
  return -1;
}

function parseKeySignature(note) {
  const value = String(note || '').trim().replace(/♭/g, 'b').replace(/\s+/g, '');
  if (!value) return null;
  const m = value.match(/^([A-Ga-g])([#b]?)(m|min|minor)?$/i);
  if (!m) return null;
  const root = (m[1].toUpperCase() + (m[2] || ''));
  const index = noteIndex(root);
  if (index < 0) return null;
  const suffix = String(m[3] || '').toLowerCase();
  const isMinor = suffix === 'm' || suffix === 'min' || suffix === 'minor';
  return {
    root,
    index,
    isMinor,
    display: root + (isMinor ? 'm' : '')
  };
}

function getEffectiveTargetKey(originalKey, targetKey) {
  const target = parseKeySignature(targetKey);
  if (!target) return String(targetKey || '').trim();
  const original = parseKeySignature(originalKey);
  return target.root + (original && original.isMinor ? 'm' : '');
}

function transposeRoot(root, semi, useFlats) {
  const i = noteIndex(root);
  if (i < 0) return root;
  const autoFlats = ('' + root).includes('b') && !('' + root).includes('#');
  const useFlat = useFlats || autoFlats;
  const idx = (i + semi + 12) % 12;
  return useFlat ? FLATS[idx] : SHARPS[idx];
}

function escapeHtml(s) {
  return ('' + s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderWithChords(text = '', semi = 0, useFlats = false) {
  const chordRegex = /(^|[\s\(\[])([A-G](?:#|b)?)([mM0-9majdimaugaddsus]*)?(?:\/([A-G](?:#|b)?))?(?=[\s\)\]\,]|$)/g;
  return text.split('\n').map(line =>
    line.replace(chordRegex, (match, prefix, root, type = '', bass = '') => {
      const newRoot = transposeRoot(root, semi, useFlats);
      let result = `${prefix}<span class="chord">${newRoot}${type}`;
      if (bass) {
        const newBass = transposeRoot(bass, semi, useFlats);
        result += `/${newBass}`;
      }
      result += '</span>';
      return result;
    })
  ).join('\n');
}

const $ = (id) => document.getElementById(id);
const titleI = $('title');
const titleLatI = $('title_lat');
const titleRuI = $('title_ru');
const titleEnI = $('title_en');
const artistI = $('artist');
const keyI = $('key');
const bpmI = $('bpm');
const tagsI = $('tags');
const chordsI = $('chords');
const lyricsI = $('lyrics');
const useFlatsI = $('useFlats');
const preview = $('preview');
const keysGrid = $('keysGrid');
const saveBtn = $('saveSong');
const saveDraftBtn = $('saveDraftBtn');
const editorDraftBadge = $('editorDraftBadge');
const cancelEditBtn = $('cancelEdit');
const clearBtn = $('clearForm');
const downloadTxtBtn = $('downloadTxt');
const exportPdfBtn = $('exportPdf');
const exportAllPdfBtn = $('exportAllPdf');
const searchI = $('songsSearch') || $('topbarSearch');
const topbarSearchI = $('topbarSearch');
const songsSearchClearBtn = $('songsSearchClear');
const tableBody = $('songsTable');
const previewTitle = $('previewTitle');
const previewMeta = $('previewMeta');
const selectedKeyPill = $('selectedKeyPill');
const transposeInfo = $('transposeInfo');
const songsCount = $('songsCount');
const tableInfo = $('tableInfo');
const editingBadge = $('editingBadge');
const notice = $('notice');
const refreshListBtn = $('refreshList');
const loadMoreBtn = $('loadMoreBtn');
const newSongBtn = $('newSongBtn');
const sidebarSearchBtn = $('sidebarSearchBtn');
const sidebarRefreshBtn = $('sidebarRefreshBtn');
const sidebarClearBtn = $('sidebarClearBtn');
const tableMetaInfo = $('tableMetaInfo');
const tableMetaPill = $('tableMetaPill');
const toggleFiltersBtn = $('toggleFiltersBtn');
const filtersPanel = $('filtersPanel');
const sortByI = $('sortBy');
const lyricsFilterI = $('lyricsFilter');
const keyFilterI = $('keyFilter');
const tagFilterI = $('tagFilter');
const clearFiltersBtn = $('clearFilters');
const activeFilters = $('activeFilters');
const statTotalSongs = $('statTotalSongs');
const statLyricsSongs = $('statLyricsSongs');
const statVisibleSongs = $('statVisibleSongs');
const statCurrentMode = $('statCurrentMode');
const workspacePanel = $('workspacePanel');
const workspaceTabs = Array.from(document.querySelectorAll('[data-workspace-tab]'));
const workspacePanes = Array.from(document.querySelectorAll('.workspace-pane'));
const installAdminAppBtn = $('installAdminAppBtn');
const songMaterialsSection = $('songMaterials');
const songMaterialsLock = $('songMaterialsLock');
const songMaterialsList = $('songMaterialsList');
const songMaterialsCount = $('songMaterialsCount');
const songMaterialTitleI = $('songMaterialTitle');
const songMaterialTypeI = $('songMaterialType');
const songMaterialUrlI = $('songMaterialUrl');
const songMaterialFileI = $('songMaterialFile');
const addSongMaterialLinkBtn = $('addSongMaterialLink');
const uploadSongMaterialBtn = $('uploadSongMaterial');

const KEY_OPTIONS = ['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'];
let selectedTargetKey = '';
let ALL_SONGS = [];
let currentEditId = null;
let currentSongAttachments = [];
const pendingMaterialFiles = new Map();
let visibleSongsCount = 10;
let lastSavedSnapshot = '';
const SONGS_PAGE_SIZE = 10;
let deferredAdminInstallPrompt = null;
const adminInstallStorageKey = 'wp_admin_install_prompt_hidden';
const adminInstallDeviceKey = 'wp_admin_install_device_id';
const adminInstallSignatureCookieKey = 'wp_admin_install_device_sig';
const adminInstallSeenKey = 'wp_admin_install_last_ping_at';
const adminInstallConfirmedKey = 'wp_admin_install_confirmed';
const adminInstallIosIntentKey = 'wp_admin_install_ios_intent';

function hasArmenianText(text) {
  return /[\u0531-\u058F]/u.test(String(text || ''));
}

function hasCyrillicText(text) {
  return /[\u0400-\u04FF]/u.test(String(text || ''));
}

function hasLatinText(text) {
  return /[A-Za-z]/.test(String(text || ''));
}

function splitTitleVariants(text) {
  return String(text || '')
    .split(/\s*\/\s*/u)
    .map(part => part.trim())
    .filter(Boolean);
}

function parseSongTitleVariants(text) {
  const parts = splitTitleVariants(text);
  let hy = '';
  let lat = '';
  let ru = '';
  let en = '';

  const latinParts = parts.filter(part => hasLatinText(part) && !hasArmenianText(part) && !hasCyrillicText(part));
  const cyrillicParts = parts.filter(part => hasCyrillicText(part) && !hasArmenianText(part));

  if (parts.length >= 3 && hasArmenianText(parts[0])) {
    hy = parts[0] || '';
    if (latinParts.length >= 2) {
      lat = latinParts[0] || '';
      en = latinParts[latinParts.length - 1] || '';
    } else if (latinParts.length === 1 && parts.length === 2) {
      en = latinParts[0] || '';
    }
    ru = cyrillicParts[0] || '';
    return { hy, lat, ru, en };
  }

  parts.forEach((part) => {
    if (!hy && hasArmenianText(part)) {
      hy = part;
      return;
    }
    if (!ru && hasCyrillicText(part) && !hasArmenianText(part)) {
      ru = part;
      return;
    }
    if (!lat && hasLatinText(part) && !hasArmenianText(part) && !hasCyrillicText(part)) {
      lat = part;
      return;
    }
    if (!en && hasLatinText(part) && !hasArmenianText(part) && !hasCyrillicText(part)) {
      en = part;
    }
  });

  if (!hy && parts.length) hy = parts[0];
  if (!en && !ru && lat && parts.length === 2 && hy) {
    en = lat;
    lat = '';
  }

  return { hy, lat, ru, en };
}

function armToLat(str) {
  const map = {
    'ա':'a','բ':'b','գ':'g','դ':'d','ե':'e','զ':'z','է':'e','ը':'y','թ':'t',
    'ժ':'zh','ի':'i','լ':'l','խ':'kh','ծ':'ts','կ':'k','հ':'h','ձ':'dz','ղ':'gh',
    'ճ':'ch','մ':'m','յ':'y','ն':'n','շ':'sh','ո':'o','չ':'ch','պ':'p','ջ':'j',
    'ռ':'r','ս':'s','վ':'v','տ':'t','ր':'r','ց':'ts','ու':'u','փ':'p','ք':'q',
    'և':'ev','օ':'o','ֆ':'f',
    'Ա':'A','Բ':'B','Գ':'G','Դ':'D','Ե':'E','Զ':'Z','Է':'E','Ը':'Y','Թ':'T',
    'Ժ':'Zh','Ի':'I','Լ':'L','Խ':'Kh','Ծ':'Ts','Կ':'K','Հ':'H','Ձ':'Dz','Ղ':'Gh',
    'Ճ':'Ch','Մ':'M','Յ':'Y','Ն':'N','Շ':'Sh','Ո':'O','Չ':'Ch','Պ':'P','Ջ':'J',
    'Ռ':'R','Ս':'S','Վ':'V','Տ':'T','Ր':'R','Ց':'Ts','Ու':'U','Փ':'P','Ք':'Q',
    'Օ':'O','Ֆ':'F'
  };
  return String(str || '').replace(/[ա-ֆԱ-Ֆև]/g, m => map[m] || m);
}

function autoTransliterateTitle() {
  const hyVal = titleI.value.trim();
  if (hyVal) {
    titleLatI.value = armToLat(hyVal);
    renderPreview();
    showNotice('Ավտոմատ լատինատառ տրանսլիտը լրացվեց ✨', 'info');
  }
}

function insertChordToEditor(chord) {
  const el = chordsI;
  const start = el.selectionStart || 0;
  const end = el.selectionEnd || 0;
  const text = el.value;
  const insertText = `[${chord}] `;
  el.value = text.substring(0, start) + insertText + text.substring(end);
  el.selectionStart = el.selectionEnd = start + insertText.length;
  el.focus();
  renderPreview();
}

function buildCombinedSongTitle() {
  const hy = titleI.value.trim();
  const lat = titleLatI.value.trim();
  const ru = titleRuI.value.trim();
  const en = titleEnI.value.trim();
  return [hy, lat, en, ru].filter(Boolean).join(' / ');
}

function displayEditorSongTitle(text) {
  const variants = parseSongTitleVariants(text);
  return variants.hy || variants.ru || variants.en || String(text || '');
}

function showNotice(message, type = 'info') {
  notice.className = `notice show ${type}`;
  notice.textContent = message;
  clearTimeout(showNotice._timer);
  showNotice._timer = setTimeout(() => {
    notice.className = 'notice';
    notice.textContent = '';
  }, 2800);
}

function materialTypeMeta(type) {
  const types = {
    video: { icon: '▶', label: 'Տեսանյութ' },
    audio: { icon: '♫', label: 'Ձայնագրություն' },
    image: { icon: '▧', label: 'Նկար' },
    document: { icon: '▤', label: 'Փաստաթուղթ' },
    link: { icon: '↗', label: 'Հղում' }
  };
  return types[type] || types.link;
}

function materialUrlCaption(url) {
  try {
    const parsed = new URL(String(url || ''), window.location.origin);
    return parsed.origin === window.location.origin
      ? decodeURIComponent(parsed.pathname.split('/').pop() || parsed.pathname)
      : parsed.hostname;
  } catch (_) {
    return String(url || '');
  }
}

function renderSongMaterials() {
  if (!songMaterialsSection) return;

  const editing = currentEditId !== null;
  songMaterialsSection.classList.remove('is-locked');
  if (songMaterialsLock) songMaterialsLock.hidden = true;

  const hintEl = $('songMaterialsHint');
  if (hintEl) {
    hintEl.hidden = editing;
  }

  songMaterialsCount.textContent = String(currentSongAttachments.length);
  songMaterialsList.hidden = false;

  if (!currentSongAttachments.length) {
    songMaterialsList.innerHTML = '<div class="song-materials-empty">Այս երգին դեռ նյութ կցված չէ։</div>';
    return;
  }

  songMaterialsList.innerHTML = '';
  currentSongAttachments.forEach((attachment) => {
    const meta = materialTypeMeta(String(attachment.type || 'link').toLowerCase());
    const item = document.createElement('div');
    item.className = 'song-material-item';

    const icon = document.createElement('span');
    icon.className = 'song-material-icon';
    icon.textContent = meta.icon;

    const copy = document.createElement('div');
    copy.className = 'song-material-copy';
    const title = document.createElement('strong');
    title.textContent = attachment.title || 'Անանուն նյութ';
    if (attachment.is_pending || attachment.is_pending_file) {
      const badge = document.createElement('span');
      badge.style.cssText = 'background:rgba(67,24,255,0.08); color:var(--primary); font-size:10px; font-weight:700; padding:2px 6px; border-radius:4px; margin-left:6px; vertical-align:middle;';
      badge.textContent = 'Կպահպանվի երգի հետ';
      title.appendChild(badge);
    }

    const caption = document.createElement('small');
    let captionText = `${meta.label} • `;
    if (attachment.is_pending_file) {
      captionText += (attachment.file_name || 'Ֆայլ') + (attachment.file_size ? ` (${Math.round(attachment.file_size / 1024)} ԿԲ)` : '');
    } else {
      captionText += materialUrlCaption(attachment.url);
    }
    caption.textContent = captionText;
    copy.append(title, caption);

    const actions = document.createElement('div');
    actions.className = 'song-material-actions';
    if (attachment.url && !attachment.is_pending_file) {
      const open = document.createElement('a');
      open.className = 'song-material-action';
      open.href = attachment.url;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      open.title = 'Բացել նյութը';
      open.setAttribute('aria-label', 'Բացել նյութը');
      open.textContent = '↗';
      actions.appendChild(open);
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'song-material-action is-danger';
    remove.dataset.removeMaterial = String(attachment.id);
    remove.title = 'Հեռացնել նյութը';
    remove.setAttribute('aria-label', 'Հեռացնել նյութը');
    remove.textContent = '×';
    actions.appendChild(remove);

    item.append(icon, copy, actions);
    songMaterialsList.appendChild(item);
  });
}

async function parseMaterialResponse(response) {
  const raw = await response.text();
  let result = {};
  try {
    result = raw ? JSON.parse(raw) : {};
  } catch (_) {
    result = {};
  }
  if (!response.ok || result.ok === false || result.error) {
    throw new Error(result.error || raw || 'Նյութը պահպանել չհաջողվեց');
  }
  return result;
}

function setMaterialControlsBusy(busy) {
  if (addSongMaterialLinkBtn) addSongMaterialLinkBtn.disabled = busy;
  if (uploadSongMaterialBtn) uploadSongMaterialBtn.disabled = busy;
}

async function addSongMaterialLink() {
  const title = songMaterialTitleI.value.trim();
  let url = songMaterialUrlI.value.trim();
  if (!title || !url) {
    showNotice('Լրացրեք նյութի անվանումը և հղումը', 'error');
    return;
  }

  if (!/^https?:\/\//i.test(url)) {
    url = 'https://' + url.replace(/^\/+/, '');
  }

  // If creating a new song, stage it in memory
  if (currentEditId === null) {
    const tempId = 'pending_link_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    currentSongAttachments.push({
      id: tempId,
      title,
      url,
      type: songMaterialTypeI.value,
      is_pending: true
    });
    songMaterialTitleI.value = '';
    songMaterialUrlI.value = '';
    songMaterialTypeI.value = 'link';
    renderSongMaterials();
    updateWorkspaceState();
    showNotice('Հղումը կցված է (կպահպանվի երգի հետ) ✅', 'success');
    return;
  }

  // If editing an existing song, save immediately to backend
  setMaterialControlsBusy(true);
  try {
    const response = await fetch('song_attachments_api.php?action=add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        song_id: currentEditId,
        title,
        url,
        type: songMaterialTypeI.value
      })
    });
    const result = await parseMaterialResponse(response);
    currentSongAttachments.push(result.attachment || {
      id: result.id,
      title,
      url,
      type: songMaterialTypeI.value
    });
    songMaterialTitleI.value = '';
    songMaterialUrlI.value = '';
    songMaterialTypeI.value = 'link';
    renderSongMaterials();
    updateWorkspaceState();
    showNotice('Նյութի հղումը ավելացված է', 'success');
  } finally {
    setMaterialControlsBusy(false);
  }
}

function detectMaterialTypeFromFilename(filename) {
  const ext = (filename || '').split('.').pop().toLowerCase();
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return 'image';
  if (['mp3', 'm4a', 'wav', 'ogg'].includes(ext)) return 'audio';
  if (['mp4', 'webm', 'mov'].includes(ext)) return 'video';
  if (['pdf', 'doc', 'docx', 'ppt', 'pptx', 'txt'].includes(ext)) return 'document';
  return 'link';
}

async function uploadSongMaterial() {
  const file = songMaterialFileI.files?.[0];
  if (!file) {
    showNotice('Ընտրեք վերբեռնվող ֆայլը', 'error');
    return;
  }

  if (file.size > 40 * 1024 * 1024) {
    showNotice('Ֆայլը չպետք է գերազանցի 40 ՄԲ-ը', 'error');
    return;
  }

  const detectedType = detectMaterialTypeFromFilename(file.name);
  let type = songMaterialTypeI.value;
  if (type === 'link' && detectedType !== 'link') {
    type = detectedType;
    songMaterialTypeI.value = detectedType;
  }
  const title = songMaterialTitleI.value.trim() || file.name.replace(/\.[^.]+$/, '');

  // If creating a new song, stage file in memory
  if (currentEditId === null) {
    const tempId = 'pending_file_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    pendingMaterialFiles.set(tempId, {
      file,
      title,
      type
    });
    currentSongAttachments.push({
      id: tempId,
      title,
      url: '',
      type,
      is_pending_file: true,
      file_name: file.name,
      file_size: file.size
    });
    songMaterialTitleI.value = '';
    songMaterialFileI.value = '';
    songMaterialTypeI.value = 'link';
    renderSongMaterials();
    updateWorkspaceState();
    showNotice('Ֆայլը կցված է (կպահպանվի երգի հետ) ✅', 'success');
    return;
  }

  // If editing an existing song, upload immediately to backend
  const formData = new FormData();
  formData.append('song_id', String(currentEditId));
  formData.append('title', title);
  formData.append('type', type);
  formData.append('file', file);

  setMaterialControlsBusy(true);
  try {
    const response = await fetch('song_attachments_api.php?action=upload', {
      method: 'POST',
      body: formData
    });
    const result = await parseMaterialResponse(response);
    currentSongAttachments.push(result.attachment);
    songMaterialTitleI.value = '';
    songMaterialFileI.value = '';
    songMaterialTypeI.value = 'link';
    renderSongMaterials();
    updateWorkspaceState();
    showNotice('Ֆայլը վերբեռնված և կցված է երգին ✅', 'success');
  } finally {
    setMaterialControlsBusy(false);
  }
}

async function removeSongMaterial(rawId) {
  const idStr = String(rawId);
  const isPending = idStr.startsWith('pending_') || pendingMaterialFiles.has(idStr);
  if (isPending) {
    pendingMaterialFiles.delete(idStr);
    currentSongAttachments = currentSongAttachments.filter(item => String(item.id) !== idStr);
    renderSongMaterials();
    updateWorkspaceState();
    showNotice('Կցված նյութը հեռացված է', 'info');
    return;
  }

  if (!confirm('Հեռացնե՞լ այս նյութը երգից։')) return;
  setMaterialControlsBusy(true);
  try {
    const response = await fetch('song_attachments_api.php?action=remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: Number(rawId) })
    });
    await parseMaterialResponse(response);
    currentSongAttachments = currentSongAttachments.filter(item => String(item.id) !== idStr);
    renderSongMaterials();
    updateWorkspaceState();
    showNotice('Նյութը հեռացված է', 'success');
  } finally {
    setMaterialControlsBusy(false);
  }
}

addSongMaterialLinkBtn?.addEventListener('click', () => {
  addSongMaterialLink().catch(err => showNotice(err.message || 'Նյութը ավելացնել չհաջողվեց', 'error'));
});
uploadSongMaterialBtn?.addEventListener('click', () => {
  uploadSongMaterial().catch(err => showNotice(err.message || 'Ֆայլը վերբեռնել չհաջողվեց', 'error'));
});
songMaterialFileI?.addEventListener('change', () => {
  const file = songMaterialFileI.files?.[0];
  if (!file) return;
  if (!songMaterialTitleI.value.trim()) {
    songMaterialTitleI.value = file.name.replace(/\.[^.]+$/, '');
  }
  const detectedType = detectMaterialTypeFromFilename(file.name);
  if (songMaterialTypeI.value === 'link' && detectedType !== 'link') {
    songMaterialTypeI.value = detectedType;
  }
  uploadSongMaterial().catch(err => showNotice(err.message || 'Ֆայլը կցել չհաջողվեց', 'error'));
});
songMaterialsList?.addEventListener('click', (event) => {
  const button = event.target.closest('[data-remove-material]');
  if (!button) return;
  removeSongMaterial(button.dataset.removeMaterial)
    .catch(err => showNotice(err.message || 'Նյութը հեռացնել չհաջողվեց', 'error'));
});

function isStandaloneAdminApp() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function isAppleMobile() {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent || '');
}

function ensureAdminInstallBanner() {
  return null;
}

function hideAdminInstallBanner(persist) {
}

function updateAdminInstallBanner() {
}

function updateInstallAdminButton() {
  if (!installAdminAppBtn) return;

  if (isStandaloneAdminApp()) {
    installAdminAppBtn.hidden = true;
    hideAdminInstallBanner(false);
    return;
  }

  installAdminAppBtn.hidden = false;
  installAdminAppBtn.disabled = false;
  installAdminAppBtn.classList.remove('btn-success');
  installAdminAppBtn.classList.add('btn-secondary');

  const desktopLabel = installAdminAppBtn.querySelector('.label-desktop');
  const mobileLabel = installAdminAppBtn.querySelector('.label-mobile');

  if (deferredAdminInstallPrompt) {
    if (desktopLabel) desktopLabel.textContent = 'Ներբեռնել որպես ծրագիր';
    if (mobileLabel) mobileLabel.textContent = 'Ներբեռնել';
    return;
  }

  if (isAppleMobile()) {
    if (desktopLabel) desktopLabel.textContent = 'Ինչպես ներբեռնել ծրագիրը';
    if (mobileLabel) mobileLabel.textContent = 'Ինչպես';
    return;
  }

  if (desktopLabel) desktopLabel.textContent = 'Բացել ներբեռնման հուշումը';
  if (mobileLabel) mobileLabel.textContent = 'Ծրագիր';
}

function getAdminInstallDeviceId() {
  try {
    var existing = localStorage.getItem(adminInstallDeviceKey);
    if (existing) {
      writeAdminInstallCookie(existing);
      return existing;
    }
    var cookieValue = readAdminInstallCookie();
    if (cookieValue) {
      localStorage.setItem(adminInstallDeviceKey, cookieValue);
      return cookieValue;
    }
    var next = (window.crypto && crypto.randomUUID ? crypto.randomUUID() : ('admin-' + Math.random().toString(36).slice(2) + Date.now()));
    localStorage.setItem(adminInstallDeviceKey, next);
    writeAdminInstallCookie(next);
    return next;
  } catch (e) {
    var fallbackCookie = readAdminInstallCookie();
    if (fallbackCookie) return fallbackCookie;
    var fallback = 'admin-' + Math.random().toString(36).slice(2) + Date.now();
    writeAdminInstallCookie(fallback);
    return fallback;
  }
}

function readAdminInstallCookie() {
  try {
    var escapedName = String(adminInstallDeviceKey).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var match = document.cookie.match(new RegExp('(?:^|; )' + escapedName + '=([^;]*)'));
    return match ? decodeURIComponent(match[1]) : '';
  } catch (e) {
    return '';
  }
}

function writeAdminInstallCookie(value) {
  try {
    document.cookie = adminInstallDeviceKey + '=' + encodeURIComponent(value) + '; path=/; max-age=' + (3650 * 24 * 60 * 60) + '; SameSite=Lax';
  } catch (e) {
    // ignore cookie errors
  }
}

function shouldPingAdminInstall() {
  try {
    var last = Number(localStorage.getItem(adminInstallSeenKey) || '0');
    return !last || (Date.now() - last) > 12 * 60 * 60 * 1000;
  } catch (e) {
    return true;
  }
}

function markAdminInstallPing() {
  try {
    localStorage.setItem(adminInstallSeenKey, String(Date.now()));
  } catch (e) {
    // ignore
  }
}

function getAdminInstallSignature() {
  try {
    const screenInfo = window.screen || {};
    const nav = window.navigator || {};
    let tz = '';
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch (err) {}

    const signatureParts = [
      'scope:admin',
      'ua:' + (nav.userAgent || ''),
      'platform:' + (nav.platform || ''),
      'lang:' + (nav.language || ''),
      'langs:' + ((nav.languages || []).join(',')),
      'touch:' + String(nav.maxTouchPoints || 0),
      'cpu:' + String(nav.hardwareConcurrency || 0),
      'mem:' + String(nav.deviceMemory || 0),
      'screen:' + [screenInfo.width || 0, screenInfo.height || 0, screenInfo.colorDepth || 0].join('x'),
      'viewport:' + [window.innerWidth || 0, window.innerHeight || 0].join('x'),
      'dpr:' + String(window.devicePixelRatio || 1),
      'tz:' + tz
    ].join('|');

    let hash = 2166136261;
    for (let i = 0; i < signatureParts.length; i += 1) {
      hash ^= signatureParts.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }

    const signature = ('00000000' + (hash >>> 0).toString(16)).slice(-8) + ('00000000' + signatureParts.length.toString(16)).slice(-8);
    try {
      document.cookie = adminInstallSignatureCookieKey + '=' + encodeURIComponent(signature) + '; path=/; max-age=' + (3650 * 24 * 60 * 60) + '; SameSite=Lax';
    } catch (e) {}
    return signature;
  } catch (err) {
    return '';
  }
}

function registerAdminInstall(options) {
  options = options || {};
  const force = !!options.force;
  if (!isStandaloneAdminApp() || !hasConfirmedAdminInstall() || !navigator.onLine) return;
  if (!force && !shouldPingAdminInstall()) return;

  fetch('/install_api.php?action=register', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-WP-App-Scope': 'admin',
      'X-WP-Install-Mode': 'standalone'
    },
    credentials: 'same-origin',
    keepalive: true,
    body: JSON.stringify({
      scope: 'admin',
      source: 'admin-app-verified',
      device_id: getAdminInstallDeviceId(),
      device_signature: getAdminInstallSignature()
    })
  }).then((response) => {
    if (response && response.ok) {
      markAdminInstallPing();
    }
  }).catch(() => {
    // ignore network errors
  });
}

function cleanupLegacyMainInstallRecord() {
  if (!isStandaloneAdminApp() || !navigator.onLine) return;

  const cleanupKey = 'wp_admin_legacy_main_cleanup_done';
  try {
    if (localStorage.getItem(cleanupKey) === '1') {
      return;
    }
  } catch (e) {}

  let legacyDeviceId = '';
  let legacySignature = '';

  try {
    legacyDeviceId = String(localStorage.getItem('wp_install_device_id') || '').trim();
  } catch (e) {}
  if (!legacyDeviceId) {
    try {
      const match = document.cookie.match(/(?:^|; )wp_install_device_id=([^;]*)/);
      legacyDeviceId = match ? decodeURIComponent(match[1]) : '';
    } catch (e) {}
  }

  try {
    const match = document.cookie.match(/(?:^|; )wp_install_device_sig=([^;]*)/);
    legacySignature = match ? decodeURIComponent(match[1]) : '';
  } catch (e) {}

  if (!legacyDeviceId && !legacySignature) {
    try {
      localStorage.setItem(cleanupKey, '1');
    } catch (e) {}
    return;
  }

  fetch('/install_api.php?action=cleanup_legacy_main', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-WP-App-Scope': 'admin',
      'X-WP-Install-Mode': 'standalone'
    },
    credentials: 'same-origin',
    keepalive: true,
    body: JSON.stringify({
      scope: 'admin',
      source: 'admin-app-verified',
      legacy_device_id: legacyDeviceId,
      legacy_device_signature: legacySignature
    })
  }).then((response) => {
    if (!response || !response.ok) return;
    try {
      localStorage.setItem(cleanupKey, '1');
    } catch (e) {}
  }).catch(() => {
    // ignore cleanup errors
  });
}

async function handleAdminInstallRequest() {
  if (isStandaloneAdminApp()) {
    showNotice('Այս էջն արդեն բացված է որպես առանձին ծրագիր', 'info');
    hideAdminInstallBanner(false);
    return;
  }

  if (deferredAdminInstallPrompt) {
    try {
      deferredAdminInstallPrompt.prompt();
      var choice = await deferredAdminInstallPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') {
        try {
          localStorage.setItem(adminInstallConfirmedKey, '1');
        } catch (e) {}
        hideAdminInstallBanner(false);
      }
    } catch (err) {
      showNotice('Չհաջողվեց բացել ներբեռնման պատուհանը', 'error');
    } finally {
      deferredAdminInstallPrompt = null;
      updateInstallAdminButton();
      updateAdminInstallBanner();
    }
    return;
  }

  if (isAppleMobile()) {
    try {
      localStorage.setItem(adminInstallIosIntentKey, '1');
    } catch (e) {}
    showNotice('Safari-ում սեղմիր Share և ընտրիր Add to Home Screen', 'info');
    return;
  }

  showNotice('Եթե browser-ը դեռ հուշում չի տալիս, բացիր էջը Chrome կամ Edge-ով և նորից փորձիր', 'info');
}

window?.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredAdminInstallPrompt = event;
  updateInstallAdminButton();
  updateAdminInstallBanner();
});

window?.addEventListener('appinstalled', () => {
  deferredAdminInstallPrompt = null;
  updateInstallAdminButton();
  hideAdminInstallBanner(false);
  try {
    localStorage.setItem(adminInstallConfirmedKey, '1');
    localStorage.removeItem(adminInstallIosIntentKey);
  } catch (e) {}
  showNotice('Ադմին էջը տեղադրվել է որպես առանձին ծրագիր', 'success');
  setTimeout(() => registerAdminInstall({ force: true }), 1200);
});

function hasConfirmedAdminInstall() {
  try {
    if (isStandaloneAdminApp()) {
      localStorage.setItem(adminInstallConfirmedKey, '1');
      localStorage.removeItem(adminInstallIosIntentKey);
      return true;
    }

    if (localStorage.getItem(adminInstallConfirmedKey) === '1') {
      return true;
    }

    if (window.navigator.standalone === true && localStorage.getItem(adminInstallIosIntentKey) === '1') {
      localStorage.setItem(adminInstallConfirmedKey, '1');
      localStorage.removeItem(adminInstallIosIntentKey);
      return true;
    }
  } catch (e) {
    return false;
  }

  return false;
}

window?.addEventListener('load', () => {
  setTimeout(() => {
    registerAdminInstall({ force: true });
    cleanupLegacyMainInstallRecord();
  }, 900);
});

window?.addEventListener('online', registerAdminInstall);

function normalizeSong(song) {
  const draftLyrics = typeof song.draft_lyrics === 'string' ? song.draft_lyrics : '';
  return {
    ...song,
    song_key: song.song_key ?? song.key ?? '',
    status: song.status === 'draft' ? 'draft' : 'published',
    draft_lyrics: draftLyrics,
    has_draft_lyrics: draftLyrics.trim().length > 0
  };
}

function hideAdminPageLoader(delay = 80) {
  window.clearTimeout(window.__adminPageLoaderTimer);
  window.__adminPageLoaderTimer = window.setTimeout(() => {
    const el = document.getElementById('globalAdminLoader');
    if (el) el.classList.add('hide');
  }, delay);
}

function scrollWorkspaceIntoView() {
  if (!workspacePanel) return;
  if (window.matchMedia('(max-width: 1120px)').matches) {
    workspacePanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function activateWorkspaceTab(id) {
  workspacePanes.forEach((pane) => {
    const active = pane.id === id;
    pane.hidden = !active;
    pane.classList.toggle('is-active', active);
  });
  workspaceTabs.forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.workspaceTab === id);
  });
  updateWorkspaceState();
}

workspaceTabs.forEach((tab) => {
  tab?.addEventListener('click', () => activateWorkspaceTab(tab.dataset.workspaceTab));
});

function updateStats(totalCount, visibleCount) {
  const withLyrics = ALL_SONGS.filter(song => (song.lyrics || '').trim()).length;
  const withoutLyrics = Math.max(0, totalCount - withLyrics);
  statTotalSongs.textContent = String(totalCount);
  if (statLyricsSongs) statLyricsSongs.textContent = String(withLyrics);
  const badge = $('statNoLyricsBadge');
  if (badge) badge.textContent = String(withoutLyrics);
  statVisibleSongs.textContent = String(visibleCount);
  statCurrentMode.textContent = currentEditId !== null ? 'Խմբագրում' : 'Նոր երգ';
}

function setEditMode(song = null) {
  currentEditId = song ? Number(song.id) : null;
  const editing = currentEditId !== null;
  const isDraft = Boolean(song && song.status === 'draft');
  if (!editing) {
    currentSongAttachments = [];
    pendingMaterialFiles.clear();
  }
  if (editorDraftBadge) {
    editorDraftBadge.hidden = !isDraft;
    editorDraftBadge.style.display = isDraft ? 'inline-flex' : 'none';
  }
  saveBtn.textContent = editing
    ? (isDraft ? '🚀 Հրապարակել' : '💾 ' + (window.I18N?.Update || 'Թարմացնել'))
    : '🚀 Հրապարակել';
  if (saveDraftBtn) {
    saveDraftBtn.textContent = isDraft ? '📝 Պահպանել սևագիրը' : '📝 Պահպանել սևագիր';
  }
  cancelEditBtn.hidden = false;
  editingBadge.textContent = editing ? `Խմբագրվում է․ ${displayEditorSongTitle(song.title || '') || 'Անանուն'}` : 'Խմբագրվում է․ ոչինչ';
  statCurrentMode.textContent = editing ? (isDraft ? 'Սևագիր' : 'Խմբագրում') : 'Նոր երգ';
  renderSongMaterials();
  updateWorkspaceState();
}

function createSongSnapshot() {
  return JSON.stringify({
    id: currentEditId,
    form: getFormData(),
    selectedTargetKey: selectedTargetKey || '',
    useFlats: !!useFlatsI.checked,
    attachmentsCount: currentSongAttachments.length
  });
}

function hasUnsavedChanges() {
  return createSongSnapshot() !== lastSavedSnapshot;
}

function markCurrentSnapshotAsSaved() {
  lastSavedSnapshot = createSongSnapshot();
  updateWorkspaceState();
}

function computeSemiForLive(originalKey, targetKey) {
  if (!originalKey || !targetKey) return 0;
  const from = parseKeySignature(originalKey);
  const to = parseKeySignature(targetKey);
  if (!from || !to) return 0;
  return (to.index - from.index + 12) % 12;
}

function getCurrentSemi() {
  const originalKey = keyI.value.trim();
  if (!originalKey || !selectedTargetKey) return 0;
  return computeSemiForLive(originalKey, getEffectiveTargetKey(originalKey, selectedTargetKey));
}

function buildKeysGrid() {
  keysGrid.innerHTML = '';
  for (const k of KEY_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = k;
    btn.dataset.key = k;
    btn?.addEventListener('click', () => {
      document.querySelectorAll('#keysGrid button').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      selectedTargetKey = k;
      renderPreview();
    });
    keysGrid.appendChild(btn);
  }
}

function renderPreview() {
  const originalKey = keyI.value.trim();
  const effectiveTargetKey = getEffectiveTargetKey(originalKey, selectedTargetKey);
  const useFlats = useFlatsI.checked;
  const semi = getCurrentSemi();
  const raw = chordsI.value.trim();

  previewTitle.textContent = titleI.value.trim() || titleLatI.value.trim() || titleRuI.value.trim() || titleEnI.value.trim() || 'Չկա վերնագիր';
  const bpmText = bpmI && bpmI.value.trim() ? `BPM: ${bpmI.value.trim()}` : '';
  previewMeta.textContent = [artistI.value.trim(), originalKey ? `Սկզբնական: ${originalKey}` : '', effectiveTargetKey ? `Թիրախ: ${effectiveTargetKey}` : '', bpmText]
    .filter(Boolean)
    .join(' • ') || 'Ակորդների նախադիտում';

  selectedKeyPill.textContent = `Թիրախային տոնայնություն: ${effectiveTargetKey || '—'}`;
  transposeInfo.textContent = `Տրանսպոզ: ${semi >= 0 ? '+' + semi : semi}`;

  if (!raw) {
    preview.innerHTML = '<span class="empty-preview"><?= __('Այստեղ կերևա ակորդների նախադիտումը') ?></span>';
    updateWorkspaceState();
    return;
  }

  preview.innerHTML = renderWithChords(raw, semi, useFlats);
  updateWorkspaceState();
}

function getFormData() {
  return {
    title: buildCombinedSongTitle(),
    title_hy: titleI.value.trim(),
    title_lat: titleLatI.value.trim(),
    title_en: titleEnI.value.trim(),
    title_ru: titleRuI.value.trim(),
    artist: artistI.value.trim(),
    key: keyI.value.trim(),
    bpm: bpmI.value ? Number(bpmI.value) : 0,
    tags: tagsI.value.trim(),
    chords: chordsI.value,
    lyrics: lyricsI.value
  };
}

function validateSong(song, targetStatus = 'published') {
  if (!song.title) return 'Լրացրու երգի անունը';
  if (song.bpm && (song.bpm < 20 || song.bpm > 400)) return 'BPM-ը գրիր 20-ից 400 միջակայքում';
  if (targetStatus !== 'draft' && !song.chords.trim() && !song.lyrics.trim()) {
    return 'Հրապարակելու համար լրացրու գոնե ակորդները կամ բառերը (կամ պահպանիր որպես սևագիր)';
  }
  return '';
}

function fillForm(song) {
  const titleVariants = parseSongTitleVariants(song.title || '');
  const apiVariants = song.title_variants && typeof song.title_variants === 'object' ? song.title_variants : {};
  titleI.value = song.title_hy || (apiVariants.hy && apiVariants.hy !== song.title ? apiVariants.hy : '') || titleVariants.hy || '';
  titleLatI.value = song.title_lat || apiVariants.lat || titleVariants.lat || '';
  titleRuI.value = song.title_ru || apiVariants.ru || titleVariants.ru || '';
  titleEnI.value = song.title_en || apiVariants.en || titleVariants.en || '';
  artistI.value = song.artist || '';
  keyI.value = song.song_key || song.key || '';
  bpmI.value = song.bpm ? String(song.bpm) : '';
  tagsI.value = song.tags || '';
  chordsI.value = song.chords || '';
  lyricsI.value = song.lyrics || '';
  currentSongAttachments = Array.isArray(song.attachments) ? song.attachments.slice() : [];
  selectedTargetKey = '';
  document.querySelectorAll('#keysGrid button').forEach(b => b.classList.remove('active'));
  renderPreview();
  activateWorkspaceTab('editorPane');
  scrollWorkspaceIntoView();
  markCurrentSnapshotAsSaved();
}

function clearForm() {
  titleI.value = '';
  titleLatI.value = '';
  titleRuI.value = '';
  titleEnI.value = '';
  artistI.value = '';
  keyI.value = '';
  bpmI.value = '';
  tagsI.value = '';
  chordsI.value = '';
  lyricsI.value = '';
  currentSongAttachments = [];
  pendingMaterialFiles.clear();
  songMaterialTitleI.value = '';
  songMaterialUrlI.value = '';
  songMaterialFileI.value = '';
  songMaterialTypeI.value = 'link';
  useFlatsI.checked = false;
  selectedTargetKey = '';
  document.querySelectorAll('#keysGrid button').forEach(b => b.classList.remove('active'));
  setEditMode(null);
  renderPreview();
  markCurrentSnapshotAsSaved();
}

function textCmp(a, b) {
  return a.localeCompare(b, 'hy', { sensitivity: 'base' });
}

function getActiveFiltersList() {
  const items = [];
  if (sortByI.value !== 'newest') items.push(`Դասավորում: ${sortByI.options[sortByI.selectedIndex].text}`);
  if (lyricsFilterI.value !== 'all') items.push(`Բառեր: ${lyricsFilterI.options[lyricsFilterI.selectedIndex].text}`);
  if (keyFilterI.value.trim()) items.push(`Տոնայնություն: ${keyFilterI.value.trim()}`);
  if (tagFilterI.value.trim()) items.push(`Տեգ: ${tagFilterI.value.trim()}`);
  if (searchI.value.trim()) items.push(`Որոնում: ${searchI.value.trim()}`);
  return items;
}

function renderActiveFilters() {
  const items = getActiveFiltersList();
  activeFilters.innerHTML = items.map(item => `<span class="active-chip">${escapeHtml(item)}</span>`).join('');
}

function updateFiltersButtonState() {
  const count = getActiveFiltersList().length;
  const open = !filtersPanel.hidden;
  toggleFiltersBtn.textContent = count > 0 ? `Ֆիլտրեր • ${count}` : 'Ֆիլտրեր';
  toggleFiltersBtn.setAttribute('aria-expanded', String(open));
  renderActiveFilters();
  updateWorkspaceState();
}

function updateWorkspaceState() {
}

function applySort(list) {
  const sort = sortByI.value;
  const copy = [...list];
  switch (sort) {
    case 'title_asc': copy.sort((a, b) => textCmp(a.title || '', b.title || '')); break;
    case 'title_desc': copy.sort((a, b) => textCmp(b.title || '', a.title || '')); break;
    case 'artist_asc': copy.sort((a, b) => textCmp(a.artist || '', b.artist || '')); break;
    case 'artist_desc': copy.sort((a, b) => textCmp(b.artist || '', a.artist || '')); break;
    case 'key_asc': copy.sort((a, b) => textCmp(a.song_key || '', b.song_key || '')); break;
    case 'key_desc': copy.sort((a, b) => textCmp(b.song_key || '', a.song_key || '')); break;
    case 'newest':
    default:
      copy.sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
      break;
  }
  return copy;
}

function getFilteredSongs() {
  const q = searchI.value.trim().toLowerCase();
  const lyricsMode = lyricsFilterI.value;
  const keyFilter = keyFilterI.value.trim().toLowerCase();
  const tagFilter = tagFilterI.value.trim().toLowerCase();
  const quickChip = window.ACTIVE_SONG_QUICK_CHIP || 'all';

  const filtered = ALL_SONGS.filter(song => {
    const haystack = [song.id, song.title, song.title_hy, song.title_lat, song.title_ru, song.title_en, song.artist, song.tags, song.lyrics, song.chords, song.song_key, song.bpm].filter(Boolean).join(' ').toLowerCase();
    if (q && !haystack.includes(q)) return false;
    const hasLyrics = !!(song.lyrics && song.lyrics.trim());
    if (lyricsMode === 'with' && !hasLyrics) return false;
    if (lyricsMode === 'without' && hasLyrics) return false;
    if (keyFilter && !(song.song_key || '').toLowerCase().includes(keyFilter)) return false;
    if (tagFilter && !(song.tags || '').toLowerCase().includes(tagFilter)) return false;

    if (quickChip === 'drafts' && song.status !== 'draft' && !song.has_draft_lyrics) return false;
    if (quickChip === 'no-lyrics' && hasLyrics) return false;
    if (quickChip === 'no-key' && (song.song_key || '').trim() !== '') return false;
    if (quickChip === 'no-bpm' && Number(song.bpm || 0) > 0) return false;
    return true;
  });

  return applySort(filtered);
}

window.rerenderSongsForQuickChip = function() {
  visibleSongsCount = SONGS_PAGE_SIZE;
  const filtered = getFilteredSongs();
  renderTable(filtered.slice(0, visibleSongsCount), filtered.length);
};

window.clearAllDraftSongs = async function() {
  const draftCount = ALL_SONGS.filter(song => song.status === 'draft' || song.has_draft_lyrics).length;
  if (draftCount === 0) {
    showNotice('Ջնջելու համար սևագրեր չկան', 'info');
    return;
  }
  if (!confirm(`Վստա՞հ եք, որ ուզում եք մաքրել բոլոր ${draftCount} սևագրերը (նոր սևագիր երգերը կջնջվեն, իսկ հրապարակված երգերի սևագիր բառերը կմաքրվեն՝ հրապարակված երգերը չեն ջնջվի)։`)) {
    return;
  }
  const btn = $('clearAllDraftsBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Մաքրվում է...';
  }
  try {
    const res = await fetch('api.php?action=delete_all_drafts', { method: 'DELETE' });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Չհաջողվեց մաքրել սևագրերը');
    }
    if (window.ACTIVE_SONG_QUICK_CHIP === 'drafts') {
      const allBtn = document.querySelector('#songsQuickChips .admin-chip[data-song-chip="all"]');
      window.applySongQuickChip('all', allBtn);
    }
    await fetchSongs();
    showNotice(`Ջնջվեց ${json.deleted ?? draftCount} սևագիր երգ ✅`, 'success');
  } catch (err) {
    showNotice(err.message || 'Սխալ սևագրերը մաքրելիս', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
};

function getVisibleSongs() {
  return getFilteredSongs().slice(0, visibleSongsCount);
}

function updateLoadMoreState(totalCount, shownCount) {
  const hasMore = shownCount < totalCount;
  loadMoreBtn.hidden = !hasMore;
  tableMetaInfo.textContent = hasMore ? `Ցուցադրված է ${shownCount}-ը ${totalCount}-ից` : `Ցուցադրված են բոլոր ${totalCount} երգերը`;
  tableMetaPill.textContent = hasMore ? `${shownCount}/${totalCount}` : `Բոլորը՝ ${totalCount}`;
}

function renderTable(songs = [], totalCount = songs.length) {
  tableBody.innerHTML = '';
  const withLyrics = ALL_SONGS.filter(song => (song.lyrics || '').trim()).length;
  const draftCount = ALL_SONGS.filter(song => song.status === 'draft' || song.has_draft_lyrics).length;
  const draftBadgeEl = $('statDraftsChipBadge');
  if (draftBadgeEl) draftBadgeEl.textContent = String(draftCount);
  const clearDraftsBtn = $('clearAllDraftsBtn');
  if (clearDraftsBtn) {
    clearDraftsBtn.style.display = draftCount > 0 ? 'inline-flex' : 'none';
    clearDraftsBtn.textContent = `🗑️ Մաքրել բոլոր սևագրերը (${draftCount})`;
  }
  songsCount.innerHTML = `
    <span style="font-weight:600; color:var(--text);">${ALL_SONGS.length}</span> ${window.I18N?.TotalSongs || 'ընդհանուր'} 
    <span style="margin:0 8px; color:var(--line);">|</span> 
    <span style="font-weight:600; color:var(--success);">${withLyrics}</span> ${window.I18N?.WithLyricsCount || 'բառերով'}
    ${draftCount > 0 ? `<span style="margin:0 8px; color:var(--line);">|</span> <span style="font-weight:700; color:#d97706;">📝 ${draftCount} սևագիր</span>` : ''}
  `;
  tableInfo.textContent = `Ցուցադրվում է ${songs.length} երգ`;
  updateLoadMoreState(totalCount, songs.length);
  updateStats(ALL_SONGS.length, totalCount);

  if (!songs.length) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td colspan="6">
        <div class="song-meta" style="padding:12px 0;"><?= __('Ոչինչ չի գտնվել') ?></div>
      </td>
    `;
    tableBody.appendChild(tr);
    return;
  }

  for (const s of songs) {
    const hasLyrics = !!(s.lyrics && s.lyrics.trim());
    const isDraft = s.status === 'draft';
    const hasDraftLyrics = !isDraft && !!s.has_draft_lyrics;
    const tr = document.createElement('tr');
    tr.className = 'clickable-row';
    tr.dataset.songId = s.id;
    tr.dataset.songStatus = isDraft ? 'draft' : (hasDraftLyrics ? 'draft_lyrics' : 'published');
    tr.innerHTML = `
      <td>
        <div class="song-title" data-open-song="${s.id}">
          <strong>${escapeHtml(displayEditorSongTitle(s.title || '') || (window.I18N?.Untitled || 'Անանուն'))}</strong>
          ${s.tags ? `<div class="mini-pills" style="margin-top:4px;">${s.tags.split(',').filter(Boolean).slice(0, 3).map(tag => `<span class="mini-pill">${escapeHtml(tag.trim())}</span>`).join('')}</div>` : ''}
        </div>
      </td>
      <td>
        <div class="song-meta" style="margin-top:0;">${escapeHtml(s.artist || (window.I18N?.UnknownArtist || 'Հեղինակ նշված չէ'))}</div>
      </td>
      <td>
        <div class="mini-pills" style="margin-top:0;">
          <span class="mini-pill mobile-key-pill">${escapeHtml(s.song_key || '—')}</span>
        </div>
      </td>
      <td>
        <div class="mini-pills" style="margin-top:0;">
          ${s.bpm ? `<span class="mini-pill">BPM ${escapeHtml(String(s.bpm))}</span>` : '<span class="song-meta" style="margin:0;">—</span>'}
        </div>
      </td>
      <td>
        <div class="mini-pills" style="margin-top:0; display:flex; gap:6px; flex-wrap:wrap;">
          ${isDraft
            ? `<span class="mini-pill" style="white-space:nowrap; background:rgba(245,158,11,0.16); color:#d97706; border:1px solid rgba(245,158,11,0.35); font-weight:700;">📝 Սևագիր</span>`
            : `<span class="mini-pill status-pill ${hasLyrics ? 'has-lyrics' : 'no-lyrics'}" style="white-space: nowrap;">${hasLyrics ? (window.I18N?.Published || 'Բառերով') : (window.I18N?.Draft || 'Առանց բառերի')}</span>`
          }
          ${hasDraftLyrics
            ? `<span class="mini-pill" style="white-space:nowrap; background:rgba(245,158,11,0.16); color:#b45309; border:1px solid rgba(245,158,11,0.4); font-weight:700;">📝 Սևագիր բառեր</span>`
            : ''
          }
        </div>
      </td>
      <td>
        <div class="row-actions" style="display: flex; gap: 8px; align-items: center; white-space: nowrap;">
          ${isDraft ? `<button class="btn" style="background:rgba(5,205,153,0.14); color:#047857; border-color:rgba(5,205,153,0.45); font-weight:700;" type="button" data-action="publish" data-id="${s.id}">🚀 Հրապարակել</button>` : ''}
          ${hasDraftLyrics ? `<button class="btn" style="background:rgba(5,205,153,0.14); color:#047857; border-color:rgba(5,205,153,0.45); font-weight:700;" type="button" data-action="publish" data-id="${s.id}">🚀 Հրապարակել բառերը</button>` : ''}
          <button class="btn" type="button" data-action="edit" data-id="${s.id}">${window.I18N?.Edit || 'Խմբագրել'}</button>
          <button class="btn" style="color:var(--danger); border-color:#fca5a5;" type="button" data-action="delete" data-id="${s.id}">${window.I18N?.Delete || 'Ջնջել'}</button>
        </div>
      </td>
    `;
    tableBody.appendChild(tr);
  }
}

async function fetchSongs() {
  const res = await fetch(`api.php?include_drafts=1&mode=admin&_t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error('Չհաջողվեց բեռնել երգերը');
  const songs = await res.json();
  ALL_SONGS = Array.isArray(songs) ? songs.map(normalizeSong) : [];
  visibleSongsCount = SONGS_PAGE_SIZE;
  renderTable(getVisibleSongs(), getFilteredSongs().length);
}

let currentEditOriginalStatus = 'published';

async function startEditSong(id) {
  const res = await fetch(`api.php?id=${encodeURIComponent(id)}&include_drafts=1&mode=admin&_t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error('Չհաջողվեց բեռնել երգը');
  const song = normalizeSong(await res.json());
  currentEditOriginalStatus = song.status || 'published';
  const formSong = (song.status !== 'draft' && song.has_draft_lyrics)
    ? { ...song, lyrics: song.draft_lyrics }
    : song;
  fillForm(formSong);
  setEditMode(formSong);
  markCurrentSnapshotAsSaved();
  if (song.status !== 'draft' && song.has_draft_lyrics) {
    showNotice('📝 Բացված են հրապարակված երգի սևագիր բառերը — ուղղելուց հետո սեղմիր «🚀 Հրապարակել»', 'info');
  } else {
    showNotice(song.status === 'draft' ? 'Բացված է սևագրի խմբագրումը' : 'Խմբագրման ռեժիմը ակտիվացված է', 'info');
  }
}

async function publishDraftSong(id) {
  const res = await fetch(`api.php?id=${encodeURIComponent(id)}&include_drafts=1&mode=admin&_t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error('Չհաջողվեց բեռնել սևագիրը');
  const song = normalizeSong(await res.json());

  // Published song with pending draft_lyrics -> publish only the draft lyrics onto the song
  if (song.status !== 'draft' && song.has_draft_lyrics) {
    const putRes = await fetch('api.php?id=' + encodeURIComponent(id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ publish_draft_lyrics: true })
    });
    const result = await putRes.json().catch(() => ({}));
    if (!putRes.ok || result.success === false) {
      throw new Error(result.error || 'Չհաջողվեց հրապարակել սևագիր բառերը');
    }
    showNotice('🚀 Սևագիր բառերը հաջողությամբ հրապարակվեցին երգի մեջ', 'success');
    await fetchSongs();
    return;
  }

  if (!(song.chords || '').trim() && !(song.lyrics || '').trim()) {
    await startEditSong(id);
    showNotice('Հրապարակելու համար ավելացրու գոնե բառերը կամ ակորդները', 'error');
    return;
  }
  const payload = {
    title: song.title || '',
    title_hy: song.title_hy || '',
    title_lat: song.title_lat || '',
    title_en: song.title_en || '',
    title_ru: song.title_ru || '',
    artist: song.artist || '',
    key: song.song_key || '',
    bpm: Number(song.bpm || 0),
    tags: song.tags || '',
    chords: song.chords || '',
    lyrics: song.lyrics || '',
    status: 'published'
  };
  const putRes = await fetch('api.php?id=' + encodeURIComponent(id), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const result = await putRes.json().catch(() => ({}));
  if (!putRes.ok || result.success === false) {
    throw new Error(result.error || 'Չհաջողվեց հրապարակել երգը');
  }
  showNotice('🚀 Երգը հաջողությամբ հրապարակվեց', 'success');
  await fetchSongs();
}

async function saveCurrentSong(targetStatus = 'published') {
  const song = { ...getFormData(), status: targetStatus === 'draft' ? 'draft' : 'published' };
  const error = validateSong(song, song.status);
  if (error) {
    showNotice(error, 'error');
    return;
  }

  const parseApiResponse = async (res) => {
    const raw = await res.text();
    let json = {};
    try {
      json = raw ? JSON.parse(raw) : {};
    } catch (_) {
      json = { raw };
    }
    return { raw, json };
  };

  // Stage any uncommitted file sitting in the file input
  if (songMaterialFileI?.files?.[0]) {
    const uncommittedFile = songMaterialFileI.files[0];
    const uncommittedType = detectMaterialTypeFromFilename(uncommittedFile.name);
    const uncommittedTitle = songMaterialTitleI?.value?.trim() || uncommittedFile.name.replace(/\.[^.]+$/, '');
    const tempId = 'pending_file_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    pendingMaterialFiles.set(tempId, {
      file: uncommittedFile,
      title: uncommittedTitle,
      type: uncommittedType
    });
    currentSongAttachments.push({
      id: tempId,
      title: uncommittedTitle,
      type: uncommittedType,
      is_pending_file: true,
      file_name: uncommittedFile.name,
      file_size: uncommittedFile.size
    });
    songMaterialFileI.value = '';
    if (songMaterialTitleI) songMaterialTitleI.value = '';
  }

  // Stage any uncommitted link sitting in the URL input
  const uncommittedUrl = songMaterialUrlI?.value?.trim();
  if (uncommittedUrl) {
    let finalUrl = uncommittedUrl;
    if (!/^https?:\/\//i.test(finalUrl)) {
      finalUrl = 'https://' + finalUrl.replace(/^\/+/, '');
    }
    const uncommittedTitle = songMaterialTitleI?.value?.trim() || 'Հղում';
    const uncommittedType = songMaterialTypeI?.value || 'link';
    currentSongAttachments.push({
      id: 'pending_link_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      title: uncommittedTitle,
      url: finalUrl,
      type: uncommittedType,
      is_pending: true
    });
    songMaterialUrlI.value = '';
    if (songMaterialTitleI) songMaterialTitleI.value = '';
  }

  let savedSongId = currentEditId;
  if (currentEditId !== null) {
    // If saving as draft on an ALREADY PUBLISHED song -> save only draft_lyrics without unpublishing the song!
    const isDraftLyricsOnly = (currentEditOriginalStatus === 'published' && targetStatus === 'draft');
    const putBody = isDraftLyricsOnly
      ? { save_draft_lyrics_only: true, draft_lyrics: song.lyrics }
      : song;
    const res = await fetch('api.php?id=' + encodeURIComponent(currentEditId), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(putBody)
    });
    const { raw, json: result } = await parseApiResponse(res);
    if (!res.ok || result.success === false) {
      const detail = result?.details?.message || result?.error || raw || 'Չհաջողվեց թարմացնել երգը';
      throw new Error(detail);
    }
  } else {
    const res = await fetch('api.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(song)
    });
    const { raw, json: result } = await parseApiResponse(res);
    if (!res.ok || result.success === false) {
      const detail = result?.details?.message || result?.error || raw || 'Չհաջողվեց պահպանել երգը';
      throw new Error(detail);
    }
    savedSongId = Number(result.id);
  }

  // Upload/attach any pending materials for this song
  const pendingLinks = currentSongAttachments.filter(item => item.is_pending);
  const uploadErrors = [];
  if (savedSongId && (pendingLinks.length > 0 || pendingMaterialFiles.size > 0)) {
    for (const pl of pendingLinks) {
      try {
        const res = await fetch('song_attachments_api.php?action=add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            song_id: savedSongId,
            title: pl.title,
            url: pl.url,
            type: pl.type
          })
        });
        const resText = await res.text();
        let resJson = {};
        try { resJson = JSON.parse(resText); } catch (_) { resJson = { error: resText }; }
        if (!res.ok || !resJson.ok) {
          uploadErrors.push(resJson.error || 'Հղումը կցել չհաջողվեց');
        }
      } catch (err) {
        console.error('Failed to attach pending link:', err);
        uploadErrors.push(err.message || 'Հղումը կցել չհաջողվեց');
      }
    }

    for (const [tempId, pf] of pendingMaterialFiles.entries()) {
      try {
        const fd = new FormData();
        fd.append('song_id', String(savedSongId));
        fd.append('title', pf.title);
        fd.append('type', pf.type);
        fd.append('file', pf.file);
        const upRes = await fetch('song_attachments_api.php?action=upload', {
          method: 'POST',
          body: fd
        });
        const upText = await upRes.text();
        let upJson = {};
        try { upJson = JSON.parse(upText); } catch (_) { upJson = { error: upText }; }
        if (!upRes.ok || !upJson.ok) {
          const errMsg = upJson?.error || `Սխալ (${upRes.status})`;
          console.error('Failed to upload pending file:', errMsg);
          uploadErrors.push((pf.file?.name || 'Ֆայլ') + ': ' + errMsg);
        }
      } catch (err) {
        console.error('Failed to upload pending file:', err);
        uploadErrors.push((pf.file?.name || 'Ֆայլ') + ': ' + (err.message || 'Սխալ'));
      }
    }
    pendingMaterialFiles.clear();
  }

  if (uploadErrors.length > 0) {
    showNotice('Երգը պահպանվեց, սակայն ֆայլը կցելիս առաջացավ խնդիր: ' + uploadErrors.join('; '), 'error');
  } else if (song.status === 'draft') {
    showNotice('📝 Երգը պահպանվեց որպես սևագիր (տեսանելի է միայն ադմինում)', 'success');
  } else {
    showNotice(window.I18N?.Saved || '🚀 Երգը և կցված նյութերը հրապարակված են ✅', 'success');
  }
  clearForm();
  await fetchSongs();
  activateWorkspaceTab('libraryPane');
  markCurrentSnapshotAsSaved();
}

async function deleteSong(id) {
  if (!confirm(window.I18N?.ConfirmDelete || 'Իսկապե՞ս ջնջել այս երգը։')) return;
  const res = await fetch('api.php?id=' + encodeURIComponent(id), { method: 'DELETE' });
  if (!res.ok) throw new Error('Չհաջողվեց ջնջել երգը');
  showNotice('Երգը ջնջված է', 'success');
  if (currentEditId === Number(id)) clearForm();
  await fetchSongs();
}

function openSongInNewTab(id) {
  window.open('song_view.html?id=' + encodeURIComponent(id), '_blank');
}

function rerenderList() {
  visibleSongsCount = SONGS_PAGE_SIZE;
  renderTable(getVisibleSongs(), getFilteredSongs().length);
  updateFiltersButtonState();
}

downloadTxtBtn?.addEventListener('click', () => {
  const blob = new Blob([chordsI.value || ''], { type:'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = (titleI.value || titleLatI.value || titleRuI.value || titleEnI.value || 'song') + '.txt';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
});

exportPdfBtn?.addEventListener('click', () => {
  if (!window.jspdf || !window.jspdf.jsPDF) {
    showNotice('jsPDF չի բեռնվել', 'error');
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  let y = 20;
  const semi = getCurrentSemi();

  doc.setFontSize(16);
  doc.text(titleI.value || titleLatI.value || titleRuI.value || titleEnI.value || 'Անանուն', 10, y); y += 10;
  doc.setFontSize(12);
  if (artistI.value) { doc.text('Հեղինակ: ' + artistI.value, 10, y); y += 8; }
  if (keyI.value) { doc.text('Տոնայնություն: ' + keyI.value, 10, y); y += 8; }
  if (bpmI.value) { doc.text('BPM: ' + bpmI.value, 10, y); y += 8; }
  if (selectedTargetKey) { doc.text('Թիրախային տոնայնություն: ' + selectedTargetKey, 10, y); y += 8; }

  const lines = (chordsI.value || '').split('\n');
  for (const line of lines) {
    const plain = line.replace(/\b([A-G][#b]?)(m|maj|min|dim|aug|sus2|sus4|7|9|11|13)?(\/[A-G][#b]?)?\b/g,
      (match, root, type, bass) => {
        const newRoot = transposeRoot(root, semi, useFlatsI.checked);
        let out = newRoot + (type || '');
        if (bass) out += '/' + transposeRoot(bass.slice(1), semi, useFlatsI.checked);
        return '(' + out + ')';
      }
    );

    const chunks = doc.splitTextToSize(plain, 180);
    for (const chunk of chunks) {
      if (y > 280) { doc.addPage(); y = 20; }
      doc.text(chunk, 10, y);
      y += 7;
    }
  }

  doc.save((titleI.value || titleLatI.value || titleRuI.value || titleEnI.value || 'song') + '.pdf');
});

exportAllPdfBtn?.addEventListener('click', async () => {
  if (!window.jspdf || !window.jspdf.jsPDF) {
    showNotice('jsPDF չի բեռնվել', 'error');
    return;
  }

  const songs = getFilteredSongs();
  if (!songs.length) {
    showNotice('Արտահանելու երգեր չկան', 'error');
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  songs.forEach((song, index) => {
    if (index > 0) doc.addPage();
    let y = 18;
    doc.setFontSize(16);
    doc.text(displayEditorSongTitle(song.title || '') || 'Անանուն', 10, y); y += 9;
    doc.setFontSize(12);
    if (song.artist) { doc.text('Հեղինակ: ' + song.artist, 10, y); y += 7; }
    if (song.song_key) { doc.text('Տոնայնություն: ' + song.song_key, 10, y); y += 7; }
    if (song.bpm) { doc.text('BPM: ' + song.bpm, 10, y); y += 7; }
    if (song.tags) { doc.text('Տեգեր: ' + song.tags, 10, y); y += 7; }
    y += 3;

    const lines = (song.chords || '').split('\n');
    for (const line of lines) {
      const chunks = doc.splitTextToSize(line, 180);
      for (const chunk of chunks) {
        if (y > 280) { doc.addPage(); y = 20; }
        doc.text(chunk, 10, y);
        y += 7;
      }
    }
  });

  doc.save('songs-export.pdf');
});

[keyI, chordsI, useFlatsI, titleI, titleLatI, titleRuI, titleEnI, artistI].forEach(el => el?.addEventListener('input', renderPreview));
tagsI?.addEventListener('input', updateWorkspaceState);
lyricsI?.addEventListener('input', updateWorkspaceState);
function updateSongsSearchState() {
  if (songsSearchClearBtn) songsSearchClearBtn.hidden = !searchI?.value.trim();
}

searchI?.addEventListener('input', () => {
  if (topbarSearchI && topbarSearchI !== searchI) topbarSearchI.value = searchI.value;
  updateSongsSearchState();
  rerenderList();
});
topbarSearchI?.addEventListener('input', () => {
  if (searchI && topbarSearchI !== searchI) searchI.value = topbarSearchI.value;
  updateSongsSearchState();
  rerenderList();
});
songsSearchClearBtn?.addEventListener('click', () => {
  searchI.value = '';
  if (topbarSearchI && topbarSearchI !== searchI) topbarSearchI.value = '';
  updateSongsSearchState();
  rerenderList();
  searchI.focus();
});
sortByI?.addEventListener('change', rerenderList);
lyricsFilterI?.addEventListener('change', rerenderList);
keyFilterI?.addEventListener('input', rerenderList);
tagFilterI?.addEventListener('input', rerenderList);

toggleFiltersBtn?.addEventListener('click', () => {
  filtersPanel.hidden = !filtersPanel.hidden;
  updateFiltersButtonState();
});

clearFiltersBtn?.addEventListener('click', () => {
  sortByI.value = 'newest';
  lyricsFilterI.value = 'all';
  keyFilterI.value = '';
  tagFilterI.value = '';
  searchI.value = '';
  if (topbarSearchI && topbarSearchI !== searchI) topbarSearchI.value = '';
  updateSongsSearchState();
  rerenderList();
  filtersPanel.hidden = true;
  updateFiltersButtonState();
  showNotice('Ֆիլտրերը մաքրված են', 'info');
});

saveBtn?.addEventListener('click', async () => {
  try {
    await saveCurrentSong('published');
  } catch (err) {
    showNotice(err.message || 'Սխալ է տեղի ունեցել', 'error');
  }
});

saveDraftBtn?.addEventListener('click', async () => {
  try {
    await saveCurrentSong('draft');
  } catch (err) {
    showNotice(err.message || 'Սխալ է տեղի ունեցել', 'error');
  }
});

cancelEditBtn?.addEventListener('click', () => {
  clearForm();
  activateWorkspaceTab('libraryPane');
});

document.getElementById('editorPane')?.addEventListener('click', (e) => {
  if (e.target && e.target.id === 'editorPane') {
    clearForm();
    activateWorkspaceTab('libraryPane');
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const editorModal = document.getElementById('editorPane');
    if (editorModal && editorModal.classList.contains('is-active')) {
      clearForm();
      activateWorkspaceTab('libraryPane');
    }
  }
});

clearBtn?.addEventListener('click', clearForm);
installAdminAppBtn?.addEventListener('click', async () => {
  await handleAdminInstallRequest();
});

sidebarSearchBtn?.addEventListener('click', () => {
  activateWorkspaceTab('libraryPane');
  scrollWorkspaceIntoView();
  searchI.focus();
  searchI.scrollIntoView({ behavior: 'smooth', block: 'center' });
});
newSongBtn?.addEventListener('click', () => {
  clearForm();
  activateWorkspaceTab('editorPane');
  scrollWorkspaceIntoView();
  titleI.focus();
  showNotice('Բացված է նոր երգի ռեժիմը', 'info');
});

refreshListBtn?.addEventListener('click', async () => {
  try {
    await fetchSongs();
    showNotice(window.I18N?.Loading || 'Բեռնվում է...', 'info');
  } catch (err) {
    showNotice(err.message || 'Չհաջողվեց թարմացնել ցանկը', 'error');
  }
});
sidebarRefreshBtn?.addEventListener('click', () => refreshListBtn.click());
sidebarClearBtn?.addEventListener('click', () => {
  clearForm();
  showNotice('Ձևը մաքրված է', 'info');
});

loadMoreBtn?.addEventListener('click', () => {
  visibleSongsCount += SONGS_PAGE_SIZE;
  renderTable(getVisibleSongs(), getFilteredSongs().length);
});

tableBody?.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (btn) {
    const id = btn.dataset.id;
    const action = btn.dataset.action;
    try {
      if (action === 'publish') await publishDraftSong(id);
      if (action === 'edit') await startEditSong(id);
      if (action === 'delete') await deleteSong(id);
    } catch (err) {
      showNotice(err.message || 'Սխալ է տեղի ունեցել', 'error');
    }
    return;
  }

  const openTarget = e.target.closest('[data-open-song]');
  if (openTarget) {
    openSongInNewTab(openTarget.dataset.openSong);
    return;
  }

  const row = e.target.closest('tr.clickable-row');
  if (row && row.dataset.songId) {
    openSongInNewTab(row.dataset.songId);
  }
});

buildKeysGrid();
setEditMode(null);
renderPreview();
activateWorkspaceTab('libraryPane');
markCurrentSnapshotAsSaved();
updateInstallAdminButton();
updateAdminInstallBanner();

window?.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    const editorModal = document.getElementById('editorPane');
    if (editorModal && editorModal.classList.contains('is-active')) {
      e.preventDefault();
      saveCurrentSong().catch(err => showNotice(err.message || 'Սխալ է տեղի ունեցել', 'error'));
    }
  }
});

window?.addEventListener('beforeunload', (e) => {
  if (!hasUnsavedChanges()) return;
  e.preventDefault();
  e.returnValue = '';
});

// =========================================================================
// LYRICS AUTOMATION SYSTEM (Smart Tools, AI Retrieval, OCR, Batch Assistant & File Importer)
// =========================================================================

// --- 1. SMART TEXT UTILITIES (Option 1) ---
function splitMixedChordsAndLyrics(raw) {
  if (!raw || !raw.trim()) return { chords: '', lyrics: '' };

  // Check if ChordPro brackets exist e.g. [C], [Am7], [F#/Bb]
  const chordBracketRegex = /\[[A-G][b#]?[^\s\]]*\]/g;
  if (chordBracketRegex.test(raw)) {
    const chords = raw.trim();
    const lyrics = raw.replace(/\[[A-G][b#]?[^\]]*\]\s*/g, '').replace(/[ \t]{2,}/g, ' ').trim();
    return { chords, lyrics };
  }

  // Check for alternating chord/lyrics lines
  const lines = raw.split('\n');
  const chordPattern = /\b[A-G][b#]?(?:m|maj|min|dim|aug|sus[24]?|add\d|\d)*(?:\/[A-G][b#]?)?\b/g;
  let chordLines = [];
  let lyricLines = [];
  let detectedChords = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      chordLines.push('');
      lyricLines.push('');
      continue;
    }

    const matches = trimmed.match(chordPattern) || [];
    const nonChord = trimmed.replace(chordPattern, '').replace(/[\s\t\-\|\/\(\)\:\.\,\'\"]/g, '');
    const isChordLine = matches.length > 0 && nonChord.length <= 3 && !hasArmenianText(trimmed);

    if (isChordLine) {
      detectedChords = true;
      chordLines.push(line);
    } else {
      lyricLines.push(line);
    }
  }

  if (detectedChords) {
    return {
      chords: chordLines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
      lyrics: lyricLines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
    };
  }

  return { chords: '', lyrics: raw.trim() };
}

function formatLyricsStanzas(text) {
  if (!text || !text.trim()) return '';
  const lines = text.split('\n').map(l => l.trimRight());
  let formatted = [];
  let verseCount = 0;

  const verseHeaderRegex = /^(?:\[?(?:Տուն|Куплет|Verse|Tun)\s*(\d+)\]?|(\d+)[\.\)]\s*$)/i;
  const chorusHeaderRegex = /^(?:\[?(?:Կրկներգ|Կրկն|Припев|Chorus|Refrain)\]?)/i;
  const bridgeHeaderRegex = /^(?:\[?(?:Կամուրջ|Мост|Bridge)\]?)/i;
  const outroHeaderRegex = /^(?:\[?(?:Վերջաբան|Концовка|Outro|Ending)\]?)/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      if (formatted.length > 0 && formatted[formatted.length - 1] !== '') {
        formatted.push('');
      }
      continue;
    }

    const vm = line.match(verseHeaderRegex);
    if (vm) {
      const num = vm[1] || vm[2] || (++verseCount);
      formatted.push(`[Տուն ${num}]`);
      continue;
    }

    if (chorusHeaderRegex.test(line)) {
      formatted.push('[Կրկներգ]');
      continue;
    }

    if (bridgeHeaderRegex.test(line)) {
      formatted.push('[Կամուրջ]');
      continue;
    }

    if (outroHeaderRegex.test(line)) {
      formatted.push('[Վերջաբան]');
      continue;
    }

    formatted.push(lines[i]);
  }

  let res = formatted.join('\n').replace(/\n{3,}/g, '\n\n').trim();

  // If no headers existed at all, auto-tag stanzas separated by empty lines
  const hasAnyHeader = /\[(?:Տուն|Կրկներգ|Կամուրջ|Վերջաբան)/.test(res);
  if (!hasAnyHeader) {
    const blocks = res.split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
    if (blocks.length >= 2) {
      let vIdx = 1;
      const tagged = blocks.map((b, idx) => {
        if (idx === 1 || (idx > 1 && idx % 2 === 1)) {
          return `[Կրկներգ]\n${b}`;
        } else {
          return `[Տուն ${vIdx++}]\n${b}`;
        }
      });
      res = tagged.join('\n\n');
    }
  }

  return res;
}

function expandChorusInLyrics(text) {
  if (!text || !text.trim()) return text;

  // Extract the first chorus text
  const chorusMatch = text.match(/\[Կրկներգ\]\s*\n([\s\S]*?)(?=\n\s*\n|\n\s*\[|$)/i);
  if (!chorusMatch || !chorusMatch[1].trim()) {
    return text;
  }

  const chorusBody = chorusMatch[1].trim();
  const chorusReplacement = `[Կրկներգ]\n${chorusBody}`;

  const shorthandRegex = /^(?:\(|\[)?\s*(?:Կրկն(?:\.|երգ)?|Припев|Chorus)\s*(?:x?\s*2|2x)?\s*(?:\)|\])?$/i;
  const lines = text.split('\n');
  let replaced = false;
  let inOriginalChorus = false;

  const newLines = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.toLowerCase() === '[կրկներգ]') {
      inOriginalChorus = true;
      newLines.push(line);
      continue;
    }

    if (inOriginalChorus) {
      if (trimmed === '' || /^\[/.test(trimmed)) {
        inOriginalChorus = false;
      }
      newLines.push(line);
      continue;
    }

    if (shorthandRegex.test(trimmed)) {
      newLines.push(chorusReplacement);
      replaced = true;
    } else {
      newLines.push(line);
    }
  }

  return replaced ? newLines.join('\n').replace(/\n{3,}/g, '\n\n').trim() : text;
}

function stripChordsFromText(text) {
  if (!text) return '';
  const chordPattern = /\b[A-G][b#]?(?:m|maj|min|dim|aug|sus[24]?|add\d|\d)*(?:\/[A-G][b#]?)?\b/g;
  return text
    .replace(/\[[A-G][b#]?[^\]]*\]\s*/g, '')
    .split('\n')
    .filter(line => {
      const trimmed = line.trim();
      if (!trimmed) return true;
      const matches = trimmed.match(chordPattern) || [];
      const nonChord = trimmed.replace(chordPattern, '').replace(/[\s\t\-\|\/\(\)\:\.\,]/g, '');
      return !(matches.length > 0 && nonChord.length === 0 && !hasArmenianText(trimmed));
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Editor Smart Toolbar Click Handlers
$('splitMixedLyricsBtn')?.addEventListener('click', () => {
  const raw = (lyricsI.value || chordsI.value || '').trim();
  if (!raw) {
    showNotice('Բառերի կամ ակորդների դաշտը դատարկ է', 'info');
    return;
  }
  const res = splitMixedChordsAndLyrics(raw);
  if (res.lyrics) lyricsI.value = res.lyrics;
  if (res.chords) chordsI.value = res.chords;
  renderPreview();
  updateWorkspaceState();
  showNotice(window.I18N?.SmartSplitDone || 'Ակորդներն ու բառերը զատվեցին ✅', 'success');
});

$('formatStanzasBtn')?.addEventListener('click', () => {
  const current = lyricsI.value.trim();
  if (!current) {
    showNotice('Բառերի դաշտը դատարկ է', 'info');
    return;
  }
  lyricsI.value = formatLyricsStanzas(current);
  renderPreview();
  updateWorkspaceState();
  showNotice(window.I18N?.StanzasFormatted || 'Տները ձևաչափվեցին [Տուն 1], [Կրկներգ] ✅', 'success');
});

$('expandChorusBtn')?.addEventListener('click', () => {
  const current = lyricsI.value.trim();
  if (!current) {
    showNotice('Բառերի դաշտը դատարկ է', 'info');
    return;
  }
  const expanded = expandChorusInLyrics(current);
  if (expanded === current) {
    showNotice('Կրկնվող կրճատումներ չգտնվեցին կամ կրկներգը նշված չէ', 'info');
  } else {
    lyricsI.value = expanded;
    renderPreview();
    updateWorkspaceState();
    showNotice(window.I18N?.ChorusExpanded || 'Կրկներգի կրճատումները բացվեցին ✅', 'success');
  }
});

$('stripChordsBtn')?.addEventListener('click', () => {
  const current = lyricsI.value.trim();
  if (!current) {
    showNotice('Բառերի դաշտը դատարկ է', 'info');
    return;
  }
  lyricsI.value = stripChordsFromText(current);
  renderPreview();
  updateWorkspaceState();
  showNotice(window.I18N?.ChordsStripped || 'Ակորդները մաքրվեցին բառերից ✅', 'success');
});

// --- 2. 1-CLICK AI LYRICS & OCR IN EDITOR (Option 2) ---
const aiFetchLyricsBtn = $('aiFetchLyricsBtn');
aiFetchLyricsBtn?.addEventListener('click', async () => {
  const title = (titleI.value || '').trim();
  const artist = (artistI.value || '').trim();
  if (!title) {
    showNotice('Խնդրում ենք նախ լրացնել երգի վերնագիրը', 'error');
    titleI.focus();
    return;
  }

  const origHtml = aiFetchLyricsBtn.innerHTML;
  aiFetchLyricsBtn.innerHTML = '⏳ Որոնվում է...';
  aiFetchLyricsBtn.disabled = true;

  try {
    const res = await fetch('api_lyrics_assistant.php?action=fetch_ai_lyrics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        artist,
        key: keyI.value,
        existing_lyrics: lyricsI.value
      })
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      throw new Error(json.error || 'Չհաջողվեց գտնել բառերը');
    }

    const data = json.data || {};
    if (data.lyrics) lyricsI.value = data.lyrics;
    if (data.suggested_key && !keyI.value) keyI.value = data.suggested_key;
    if (data.bpm && !bpmI.value) bpmI.value = data.bpm;
    if (data.title_hy && !titleI.value) titleI.value = data.title_hy;
    if (data.title_lat && !titleLatI.value) titleLatI.value = data.title_lat;
    if (data.title_ru && !titleRuI.value) titleRuI.value = data.title_ru;
    if (data.title_en && !titleEnI.value) titleEnI.value = data.title_en;

    renderPreview();
    updateWorkspaceState();
    showNotice(window.I18N?.AiSuccess || 'Բառերը հաջողությամբ գտնվեցին AI-ով ✨', 'success');
  } catch (err) {
    showNotice(err.message || 'Սխալ AI հարցման ժամանակ', 'error');
  } finally {
    aiFetchLyricsBtn.innerHTML = origHtml;
    aiFetchLyricsBtn.disabled = false;
  }
});

const ocrLyricsBtn = $('ocrLyricsBtn');
const ocrImageFileInput = $('ocrImageFileInput');

ocrLyricsBtn?.addEventListener('click', () => {
  ocrImageFileInput?.click();
});

ocrImageFileInput?.addEventListener('change', async () => {
  const file = ocrImageFileInput.files?.[0];
  if (!file) return;

  const origHtml = ocrLyricsBtn.innerHTML;
  ocrLyricsBtn.innerHTML = '⏳ OCR...';
  ocrLyricsBtn.disabled = true;

  try {
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

    const res = await fetch('api_lyrics_assistant.php?action=ocr_image_lyrics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: base64,
        mime_type: file.type || 'image/jpeg'
      })
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      throw new Error(json.error || 'OCR ճանաչման սխալ');
    }

    const data = json.data || {};
    if (data.lyrics) {
      lyricsI.value = (lyricsI.value ? lyricsI.value + '\n\n' : '') + data.lyrics;
    }
    if (data.chords && !chordsI.value) chordsI.value = data.chords;
    if (data.title && !titleI.value) titleI.value = data.title;
    if (data.artist && !artistI.value) artistI.value = data.artist;

    renderPreview();
    updateWorkspaceState();
    showNotice(window.I18N?.OcrSuccess || 'Տեքստը հաջողությամբ ճանաչվեց լուսանկարից 📷✨', 'success');
  } catch (err) {
    showNotice(err.message || 'Չհաջողվեց կարդալ լուսանկարը', 'error');
  } finally {
    ocrLyricsBtn.innerHTML = origHtml;
    ocrLyricsBtn.disabled = false;
    ocrImageFileInput.value = '';
  }
});

// --- 3. BATCH LYRICS ASSISTANT DRAWER (Option 3) ---
const batchLyricsAssistantBtn = $('batchLyricsAssistantBtn');
const batchLyricsAssistantPane = $('batchLyricsAssistantPane');
const blaCloseBtn = $('blaCloseBtn');
const blaProgressBadge = $('blaProgressBadge');
const blaSongTitle = $('blaSongTitle');
const blaSongArtist = $('blaSongArtist');
const blaFetchAiBtn = $('blaFetchAiBtn');
const blaFetchStatus = $('blaFetchStatus');
const blaLyricsText = $('blaLyricsText');
const blaPrevBtn = $('blaPrevBtn');
const blaSkipBtn = $('blaSkipBtn');
const blaSaveNextBtn = $('blaSaveNextBtn');

let blaEmptySongs = [];
let blaCurrentIndex = 0;

function renderBlaCurrentSong() {
  if (!blaEmptySongs.length || blaCurrentIndex >= blaEmptySongs.length) {
    batchLyricsAssistantPane.classList.remove('is-active');
    showNotice('Բոլոր ընտրված երգերի բառերը լրացվեցին 🎉', 'success');
    return;
  }

  const s = blaEmptySongs[blaCurrentIndex];
  blaProgressBadge.textContent = `${blaCurrentIndex + 1} / ${blaEmptySongs.length}`;
  blaSongTitle.textContent = displayEditorSongTitle(s.title || '') || s.title || 'Անանուն';
  blaSongArtist.textContent = s.artist || '—';
  blaLyricsText.value = s.lyrics || '';
  blaFetchStatus.textContent = '';
  blaPrevBtn.disabled = blaCurrentIndex === 0;
}

batchLyricsAssistantBtn?.addEventListener('click', () => {
  blaEmptySongs = ALL_SONGS.filter(s => !(s.lyrics || '').trim());
  if (!blaEmptySongs.length) {
    showNotice('Բոլոր երգերն արդեն ունեն բառեր 🎉', 'info');
    return;
  }
  blaCurrentIndex = 0;
  batchLyricsAssistantPane.classList.add('is-active');
  renderBlaCurrentSong();
});

blaCloseBtn?.addEventListener('click', () => {
  batchLyricsAssistantPane.classList.remove('is-active');
});

batchLyricsAssistantPane?.addEventListener('click', (e) => {
  if (e.target === batchLyricsAssistantPane) {
    batchLyricsAssistantPane.classList.remove('is-active');
  }
});

blaFetchAiBtn?.addEventListener('click', async () => {
  const s = blaEmptySongs[blaCurrentIndex];
  if (!s) return;

  const origText = blaFetchAiBtn.innerHTML;
  blaFetchAiBtn.innerHTML = '⏳ Որոնվում է...';
  blaFetchAiBtn.disabled = true;
  blaFetchStatus.textContent = '⏳ AI որոնում...';

  try {
    const res = await fetch('api_lyrics_assistant.php?action=fetch_ai_lyrics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: s.title,
        artist: s.artist,
        key: s.original_key || s.key || '',
        existing_lyrics: blaLyricsText.value
      })
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      throw new Error(json.error || 'Չհաջողվեց գտնել');
    }

    const data = json.data || {};
    if (data.lyrics) {
      blaLyricsText.value = data.lyrics;
      blaFetchStatus.textContent = 'Գտնվեց ✨';
    }
  } catch (err) {
    blaFetchStatus.textContent = 'Սխալ ❌';
    showNotice(err.message || 'Չհաջողվեց գտնել բառերը', 'error');
  } finally {
    blaFetchAiBtn.innerHTML = origText;
    blaFetchAiBtn.disabled = false;
  }
});

blaPrevBtn?.addEventListener('click', () => {
  if (blaCurrentIndex > 0) {
    blaCurrentIndex--;
    renderBlaCurrentSong();
  }
});

blaSkipBtn?.addEventListener('click', () => {
  blaCurrentIndex++;
  renderBlaCurrentSong();
});

blaSaveNextBtn?.addEventListener('click', async () => {
  const s = blaEmptySongs[blaCurrentIndex];
  if (!s) return;
  const newLyrics = blaLyricsText.value.trim();
  if (!newLyrics) {
    showNotice('Բառերի դաշտը դատարկ է', 'error');
    return;
  }

  const origText = blaSaveNextBtn.innerHTML;
  blaSaveNextBtn.innerHTML = '⏳ Պահպանվում է...';
  blaSaveNextBtn.disabled = true;

  try {
    const res = await fetch('api_lyrics_assistant.php?action=batch_import_songs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{
          matched_id: s.id,
          extracted_title: s.title,
          extracted_artist: s.artist,
          extracted_lyrics: newLyrics,
          action: 'update'
        }]
      })
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      throw new Error(json.error || 'Չհաջողվեց պահպանել');
    }

    // Update locally
    s.lyrics = newLyrics;
    const existing = ALL_SONGS.find(item => item.id === s.id);
    if (existing) existing.lyrics = newLyrics;

    updateStats(ALL_SONGS.length, getFilteredSongs().length);
    showNotice(`«${s.title}» երգի բառերը պահպանվեցին ✅`, 'success');

    blaCurrentIndex++;
    renderBlaCurrentSong();
  } catch (err) {
    showNotice(err.message || 'Սխալ պահպանելիս', 'error');
  } finally {
    blaSaveNextBtn.innerHTML = origText;
    blaSaveNextBtn.disabled = false;
  }
});

// --- 4. BATCH FILE IMPORTER (Option 4) ---
const batchFileImportBtn = $('batchFileImportBtn');
const batchFileImportPane = $('batchFileImportPane');
const bfiCloseBtn = $('bfiCloseBtn');
const bfiDropzone = $('bfiDropzone');
const bfiFileInput = $('bfiFileInput');
const bfiParsingSpinner = $('bfiParsingSpinner');
const bfiResultsWrap = $('bfiResultsWrap');
const bfiCount = $('bfiCount');
const bfiSelectedCount = $('bfiSelectedCount');
const bfiFolderInput = $('bfiFolderInput');
const bfiPickFolderBtn = $('bfiPickFolderBtn');
const bfiPickFilesBtn = $('bfiPickFilesBtn');
const bfiParsingText = $('bfiParsingText');
const bfiGlobalLangMode = $('bfiGlobalLangMode');
const bfiImportStatusSelect = $('bfiImportStatusSelect');
const bfiSearchInput = $('bfiSearchInput');
const bfiFilterSelect = $('bfiFilterSelect');
const bfiSelectSmartBtn = $('bfiSelectSmartBtn');
const bfiSelectAllBtn = $('bfiSelectAllBtn');
const bfiDeselectAllBtn = $('bfiDeselectAllBtn');
const bfiTableBody = $('bfiTableBody');
const bfiStatusMsg = $('bfiStatusMsg');
const bfiImportBtn = $('bfiImportBtn');
const bfiMoveToDraftBtn = $('bfiMoveToDraftBtn');
const bfiPreviewBox = $('bfiPreviewBox');
const bfiPreviewCloseBtn = $('bfiPreviewCloseBtn');
const bfiPreviewTitle = $('bfiPreviewTitle');
const bfiPreviewTitleLat = $('bfiPreviewTitleLat');
const bfiPreviewLyrics = $('bfiPreviewLyrics');
const bfiPreviewSaveBtn = $('bfiPreviewSaveBtn');

let bfiParsedSongs = [];
let bfiPreviewIdx = -1;

function bfiResolveLyrics(song) {
  const mode = song.lang_mode || bfiGlobalLangMode?.value || 'hy';
  if (!song.is_bilingual) {
    return song.lyrics_raw || song.extracted_lyrics || '';
  }
  if (mode === 'hy') return song.lyrics_hy || song.lyrics_raw || '';
  if (mode === 'other') return song.lyrics_other || song.lyrics_raw || '';
  if (mode === 'both') return song.lyrics_both || song.lyrics_raw || '';
  return song.lyrics_raw || song.extracted_lyrics || '';
}

function bfiSaveLyricsForMode(song, text, modeOverride = null) {
  const mode = modeOverride || song.lang_mode || bfiGlobalLangMode?.value || 'hy';
  const cleanText = String(text ?? '');
  if (!song.is_bilingual) {
    song.lyrics_raw = cleanText;
    song.extracted_lyrics = cleanText;
  } else if (mode === 'hy') {
    song.lyrics_hy = cleanText;
    const otherLabel = song.other_lang === 'ru' ? '--- Русский ---' : '--- English ---';
    song.lyrics_both = song.lyrics_other ? `${cleanText}\n\n${otherLabel}\n${song.lyrics_other}` : cleanText;
  } else if (mode === 'other') {
    song.lyrics_other = cleanText;
    const otherLabel = song.other_lang === 'ru' ? '--- Русский ---' : '--- English ---';
    song.lyrics_both = song.lyrics_hy ? `${song.lyrics_hy}\n\n${otherLabel}\n${cleanText}` : cleanText;
  } else if (mode === 'both') {
    song.lyrics_both = cleanText;
  } else {
    song.lyrics_raw = cleanText;
  }
  song._edited = true;
}

function bfiMatchesCurrentFilter(song) {
  const query = (bfiSearchInput?.value || '').trim().toLowerCase();
  const filter = bfiFilterSelect?.value || 'all';
  if (query) {
    const hay = `${song.extracted_title || ''} ${song.source_file || ''} ${song.matched_title || ''}`.toLowerCase();
    if (!hay.includes(query)) return false;
  }
  if (filter === 'new' && song.action !== 'create') return false;
  if (filter === 'update_empty' && !(song.action === 'update' && !song.has_existing_lyrics)) return false;
  if (filter === 'matched_import' && !song.lyrics_matches_import) return false;
  if (filter === 'update_has' && !(song.action === 'update' && song.has_existing_lyrics)) return false;
  if (filter === 'bilingual' && !song.is_bilingual) return false;
  return true;
}

function bfiUpdateSelectedCounter() {
  const selected = bfiParsedSongs.filter(s => s._selected);
  const totalSelected = selected.length;
  const newSelected = selected.filter(s => s.action === 'create').length;
  const updSelected = selected.filter(s => s.action === 'update').length;
  if (bfiSelectedCount) bfiSelectedCount.textContent = String(totalSelected);
  if (bfiMoveToDraftBtn) {
    const movableIds = selected.filter(s => s.action === 'update' && s.has_existing_lyrics && s.matched_id).length;
    bfiMoveToDraftBtn.hidden = movableIds === 0;
    bfiMoveToDraftBtn.textContent = `⏪ Բառերը տեղափոխել սևագիր (${movableIds})`;
  }
  if (bfiImportBtn) {
    bfiImportBtn.disabled = totalSelected === 0;
    const parts = [];
    if (newSelected > 0) {
      const isDraft = (bfiImportStatusSelect?.value || 'draft') === 'draft';
      parts.push(`${newSelected} ${isDraft ? 'նոր սևագիր' : 'նոր'}`);
    }
    if (updSelected > 0) {
      const isDraft = (bfiImportStatusSelect?.value || 'draft') === 'draft';
      parts.push(`${updSelected} ${isDraft ? 'սևագիր բառեր' : 'բառերի թարմացում'}`);
    }
    bfiImportBtn.innerHTML = totalSelected > 0
      ? `📥 Ներմուծել (${parts.join(' + ')})`
      : '📥 Ներմուծել ընտրվածները (0)';
  }
}

batchFileImportBtn?.addEventListener('click', () => {
  batchFileImportPane.classList.add('is-active');
});

bfiCloseBtn?.addEventListener('click', () => {
  batchFileImportPane.classList.remove('is-active');
});

batchFileImportPane?.addEventListener('click', (e) => {
  if (e.target === batchFileImportPane) {
    batchFileImportPane.classList.remove('is-active');
  }
});

async function bfiCollectFilesFromDirHandle(dirHandle, out = []) {
  for await (const entry of dirHandle.values()) {
    if (entry.kind === 'file') {
      try {
        const f = await entry.getFile();
        out.push(f);
      } catch (_) {}
    } else if (entry.kind === 'directory' && !entry.name.startsWith('.')) {
      await bfiCollectFilesFromDirHandle(entry, out);
    }
  }
  return out;
}

async function bfiReadDroppedEntry(entry, out = []) {
  if (!entry) return out;
  if (entry.isFile) {
    await new Promise((resolve) => {
      entry.file((f) => { out.push(f); resolve(); }, () => resolve());
    });
  } else if (entry.isDirectory) {
    const reader = entry.createReader();
    await new Promise((resolve) => {
      const readBatch = () => {
        reader.readEntries(async (entries) => {
          if (!entries || !entries.length) { resolve(); return; }
          for (const child of entries) {
            await bfiReadDroppedEntry(child, out);
          }
          readBatch();
        }, () => resolve());
      };
      readBatch();
    });
  }
  return out;
}

bfiPickFolderBtn?.addEventListener('click', async (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (typeof window.showDirectoryPicker === 'function') {
    try {
      const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
      bfiParsingSpinner.hidden = false;
      if (bfiParsingText) bfiParsingText.textContent = '⏳ Կարդացվում են թղթապանակի ֆայլերը...';
      const files = await bfiCollectFilesFromDirHandle(dirHandle, []);
      if (files.length) {
        await handleBfiUploadFiles(files);
      } else {
        bfiParsingSpinner.hidden = true;
        showNotice('Թղթապանակում ֆայլեր չգտնվեցին', 'error');
      }
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      // Fallback to webkitdirectory input if showDirectoryPicker fails
    }
  }
  bfiFolderInput?.click();
});

bfiPickFilesBtn?.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  bfiFileInput?.click();
});

bfiDropzone?.addEventListener('click', (e) => {
  if (e.target.closest('button') || e.target.tagName === 'INPUT') return;
  bfiFileInput?.click();
});

bfiDropzone?.addEventListener('dragover', (e) => {
  e.preventDefault();
  bfiDropzone.style.borderColor = 'var(--primary)';
  bfiDropzone.style.background = 'rgba(67,24,255,0.06)';
});

bfiDropzone?.addEventListener('dragleave', () => {
  bfiDropzone.style.borderColor = 'var(--line)';
  bfiDropzone.style.background = 'rgba(67,24,255,0.02)';
});

bfiDropzone?.addEventListener('drop', async (e) => {
  e.preventDefault();
  bfiDropzone.style.borderColor = 'var(--line)';
  bfiDropzone.style.background = 'rgba(67,24,255,0.02)';
  const items = Array.from(e.dataTransfer?.items || []);
  const hasEntries = items.some(it => typeof it.webkitGetAsEntry === 'function');
  if (hasEntries) {
    const collected = [];
    for (const it of items) {
      const entry = it.webkitGetAsEntry?.();
      if (entry) await bfiReadDroppedEntry(entry, collected);
    }
    if (collected.length) {
      handleBfiUploadFiles(collected);
      return;
    }
  }
  const files = Array.from(e.dataTransfer?.files || []);
  if (files.length) handleBfiUploadFiles(files);
});

bfiFileInput?.addEventListener('change', () => {
  const files = Array.from(bfiFileInput.files || []);
  if (files.length) handleBfiUploadFiles(files);
});

bfiFolderInput?.addEventListener('change', () => {
  const files = Array.from(bfiFolderInput.files || []);
  if (files.length) handleBfiUploadFiles(files);
});

async function handleBfiUploadFiles(rawFiles) {
  const allowedExts = new Set(['txt', 'zip', 'pptx', 'docx', 'chordpro', 'cho', 'crd', 'json']);
  const files = rawFiles.filter(f => {
    const name = f.name || '';
    if (!name || name.startsWith('.')) return false;
    const ext = name.split('.').pop()?.toLowerCase() || '';
    return allowedExts.has(ext);
  });

  if (!files.length) {
    showNotice('Աջակցվող ֆայլեր (.txt, .zip, .pptx, .docx) չգտնվեցին', 'error');
    return;
  }

  bfiParsingSpinner.hidden = false;
  bfiResultsWrap.hidden = true;
  if (bfiPreviewBox) bfiPreviewBox.hidden = true;
  bfiStatusMsg.textContent = '';
  bfiImportBtn.disabled = true;

  const CHUNK_SIZE = 15; // Safe under PHP max_file_uploads=20
  const allSongs = [];
  let processed = 0;

  try {
    for (let i = 0; i < files.length; i += CHUNK_SIZE) {
      const chunk = files.slice(i, i + CHUNK_SIZE);
      if (bfiParsingText) {
        bfiParsingText.textContent = `⏳ Մշակվում է ${Math.min(i + chunk.length, files.length)} / ${files.length} ֆայլ...`;
      }

      const formData = new FormData();
      chunk.forEach(f => formData.append('files[]', f, f.name));

      const res = await fetch('api_lyrics_assistant.php?action=parse_file_import', {
        method: 'POST',
        body: formData
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        if (files.length === 1) {
          throw new Error(json.error || 'Ֆայլի վերլուծման սխալ');
        }
        continue;
      }

      const defaultLang = bfiGlobalLangMode?.value || 'hy';
      (json.songs || []).forEach(s => {
        const shouldAutoSelect = !s.is_template && (s.action === 'create' || !s.has_existing_lyrics);
        allSongs.push({
          ...s,
          lang_mode: defaultLang,
          _edited: false,
          _selected: shouldAutoSelect,
        });
      });
      processed += chunk.length;
    }

    bfiParsedSongs = allSongs;
    bfiCount.textContent = String(bfiParsedSongs.length);
    renderBfiTable();
    bfiUpdateSelectedCounter();
    bfiResultsWrap.hidden = false;

    const newCnt = bfiParsedSongs.filter(s => s.action === 'create' && !s.is_template).length;
    const emptyCnt = bfiParsedSongs.filter(s => s.action === 'update' && !s.has_existing_lyrics).length;
    const existCnt = bfiParsedSongs.filter(s => s.action === 'update' && s.has_existing_lyrics).length;
    const biCnt = bfiParsedSongs.filter(s => s.is_bilingual).length;
    bfiStatusMsg.textContent = `Մշակվեց ${processed} ֆայլ → ${newCnt} նոր, ${emptyCnt} դատարկ թարմացում, ${existCnt} արդեն բառեր ունի (${biCnt} երկլեզու)`;
  } catch (err) {
    showNotice(err.message || 'Չհաջողվեց վերլուծել ֆայլերը', 'error');
  } finally {
    bfiParsingSpinner.hidden = true;
  }
}

function renderBfiTable() {
  bfiTableBody.innerHTML = '';

  bfiParsedSongs.forEach((song, idx) => {
    if (!bfiMatchesCurrentFilter(song)) return;

    const tr = document.createElement('tr');
    tr.style.borderBottom = '1px solid var(--line)';
    if (song.is_template) tr.style.opacity = '0.55';

    const isUpdate = song.action === 'update';
    let statusPill = '';
    if (song.is_template) {
      statusPill = `<span class="badge" style="background:#f5f5f5; color:#757575; font-weight:700;">📄 Շաբլոն (Template)</span>`;
    } else if (isUpdate && song.has_existing_lyrics) {
      statusPill = `<span class="badge" style="background:#fff3e0; color:#e65100; font-weight:700;">⚪ Կա բազայում, բառեր ունի («${escapeHtml(song.matched_title || '')}»)</span>`;
    } else if (isUpdate) {
      statusPill = `<span class="badge" style="background:#e8f5e9; color:#2e7d32; font-weight:700;">🟡 Լրացնել բառերը («${escapeHtml(song.matched_title || '')}»)</span>`;
    } else {
      statusPill = `<span class="badge" style="background:#e3f2fd; color:#1565c0; font-weight:700;">➕ Նոր երգ</span>`;
    }

    const activeLyrics = bfiResolveLyrics(song);
    const lyricsLines = activeLyrics.split('\n').filter(Boolean).length;
    const otherTag = song.other_lang === 'ru' ? '🇷🇺 Ռուսերեն' : '🇬🇧 Անգլերեն';

    let langCell = '';
    if (song.is_bilingual) {
      const curMode = song.lang_mode || 'hy';
      langCell = `
        <select class="bfi-row-lang" data-idx="${idx}" style="width:100%; padding:5px 7px; border-radius:7px; border:1px solid var(--line); font-size:11px; font-weight:700; background:var(--bg); color:var(--text);">
          <option value="hy" ${curMode === 'hy' ? 'selected' : ''}>🇦🇲 Միայն հայերեն</option>
          <option value="other" ${curMode === 'other' ? 'selected' : ''}>${otherTag}</option>
          <option value="both" ${curMode === 'both' ? 'selected' : ''}>🇦🇲+🌐 Երկուսը (բաժ.)</option>
          <option value="raw" ${curMode === 'raw' ? 'selected' : ''}>📄 Ինչպես կա</option>
        </select>
      `;
    } else {
      const singleLabel = song.primary_lang === 'ru' ? '🇷🇺 Ռուսերեն' : (song.primary_lang === 'en' ? '🇬🇧 Անգլերեն' : '🇦🇲 Հայերեն');
      langCell = `<span style="font-size:11px; color:var(--muted); font-weight:600;">${singleLabel}</span>`;
    }

    tr.innerHTML = `
      <td style="padding:9px 12px; text-align:center;">
        <input type="checkbox" class="bfi-row-checkbox" data-idx="${idx}" ${song._selected ? 'checked' : ''}>
      </td>
      <td style="padding:9px 12px; font-weight:700; color:var(--text);">
        <div>${escapeHtml(song.extracted_title || 'Անանուն')}</div>
        <div style="font-size:11px; color:var(--muted); font-weight:500;">${escapeHtml(song.title_lat || song.source_file || '—')} · ${lyricsLines} տող${song._edited ? ' · ✏️ խմբագրված' : ''}</div>
      </td>
      <td style="padding:9px 12px;">
        ${statusPill}
      </td>
      <td style="padding:9px 12px;">
        ${langCell}
      </td>
      <td style="padding:9px 12px; text-align:right;">
        <button type="button" class="btn compact-btn bfi-preview-btn" data-idx="${idx}" style="font-size:11px; padding:5px 9px; background:var(--bg); border:1px solid var(--line);">👁 Դիտել</button>
      </td>
    `;
    bfiTableBody.appendChild(tr);
  });
}

bfiTableBody?.addEventListener('change', (e) => {
  const cb = e.target.closest('.bfi-row-checkbox');
  if (cb) {
    const idx = Number(cb.dataset.idx);
    if (bfiParsedSongs[idx]) {
      bfiParsedSongs[idx]._selected = cb.checked;
      bfiUpdateSelectedCounter();
    }
    return;
  }
  const sel = e.target.closest('.bfi-row-lang');
  if (sel) {
    const idx = Number(sel.dataset.idx);
    const song = bfiParsedSongs[idx];
    if (song) {
      // Preserve any live edits made in the preview box before switching language
      if (bfiPreviewIdx === idx && !bfiPreviewBox.hidden) {
        const prevMode = song.lang_mode || bfiGlobalLangMode?.value || 'hy';
        if (bfiPreviewLyrics.value !== bfiResolveLyrics(song)) {
          bfiSaveLyricsForMode(song, bfiPreviewLyrics.value, prevMode);
        }
      }
      song.lang_mode = sel.value;
      if (bfiPreviewIdx === idx && !bfiPreviewBox.hidden) {
        bfiPreviewLyrics.value = bfiResolveLyrics(song);
      }
      renderBfiTable();
    }
  }
});

bfiTableBody?.addEventListener('click', (e) => {
  const btn = e.target.closest('.bfi-preview-btn');
  if (!btn) return;
  const idx = Number(btn.dataset.idx);
  const song = bfiParsedSongs[idx];
  if (!song) return;
  bfiPreviewIdx = idx;
  bfiPreviewTitle.value = song.extracted_title || '';
  bfiPreviewTitleLat.value = song.title_lat || '';
  bfiPreviewLyrics.value = bfiResolveLyrics(song);
  bfiPreviewBox.hidden = false;
  bfiPreviewBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

bfiPreviewCloseBtn?.addEventListener('click', () => {
  bfiPreviewBox.hidden = true;
  bfiPreviewIdx = -1;
});

bfiPreviewSaveBtn?.addEventListener('click', () => {
  if (bfiPreviewIdx < 0 || !bfiParsedSongs[bfiPreviewIdx]) return;
  const song = bfiParsedSongs[bfiPreviewIdx];
  song.extracted_title = bfiPreviewTitle.value.trim() || song.extracted_title;
  song.title_lat = bfiPreviewTitleLat.value.trim();
  bfiSaveLyricsForMode(song, bfiPreviewLyrics.value);
  bfiPreviewBox.hidden = true;
  renderBfiTable();
  showNotice('Երգի փոփոխությունը պահպանվեց իմպորտի ցանկում', 'success');
});

bfiGlobalLangMode?.addEventListener('change', () => {
  const mode = bfiGlobalLangMode.value;
  if (bfiPreviewIdx >= 0 && bfiParsedSongs[bfiPreviewIdx] && !bfiPreviewBox.hidden) {
    const curSong = bfiParsedSongs[bfiPreviewIdx];
    const prevMode = curSong.lang_mode || 'hy';
    if (bfiPreviewLyrics.value !== bfiResolveLyrics(curSong)) {
      bfiSaveLyricsForMode(curSong, bfiPreviewLyrics.value, prevMode);
    }
  }
  bfiParsedSongs.forEach(s => {
    if (s.is_bilingual) {
      s.lang_mode = mode;
    }
  });
  if (bfiPreviewIdx >= 0 && bfiParsedSongs[bfiPreviewIdx] && !bfiPreviewBox.hidden) {
    bfiPreviewLyrics.value = bfiResolveLyrics(bfiParsedSongs[bfiPreviewIdx]);
  }
  renderBfiTable();
});

bfiImportStatusSelect?.addEventListener('change', bfiUpdateSelectedCounter);
bfiSearchInput?.addEventListener('input', renderBfiTable);
bfiFilterSelect?.addEventListener('change', () => {
  const filter = bfiFilterSelect.value || 'all';
  if (filter === 'all') {
    bfiParsedSongs.forEach(s => {
      s._selected = !s.is_template && (s.action === 'create' || !s.has_existing_lyrics);
    });
  } else {
    bfiParsedSongs.forEach(s => {
      s._selected = !s.is_template && bfiMatchesCurrentFilter(s);
    });
  }
  renderBfiTable();
  bfiUpdateSelectedCounter();
});

bfiSelectSmartBtn?.addEventListener('click', () => {
  if (bfiFilterSelect) bfiFilterSelect.value = 'all';
  bfiParsedSongs.forEach(s => {
    s._selected = !s.is_template && (s.action === 'create' || !s.has_existing_lyrics);
  });
  renderBfiTable();
  bfiUpdateSelectedCounter();
});

bfiSelectAllBtn?.addEventListener('click', () => {
  bfiParsedSongs.forEach(s => {
    if (!s.is_template && bfiMatchesCurrentFilter(s)) s._selected = true;
  });
  renderBfiTable();
  bfiUpdateSelectedCounter();
});

bfiDeselectAllBtn?.addEventListener('click', () => {
  bfiParsedSongs.forEach(s => {
    if (bfiMatchesCurrentFilter(s)) s._selected = false;
  });
  renderBfiTable();
  bfiUpdateSelectedCounter();
});

bfiMoveToDraftBtn?.addEventListener('click', async () => {
  const ids = Array.from(new Set(
    bfiParsedSongs
      .filter(s => s._selected && s.action === 'update' && s.has_existing_lyrics && s.matched_id)
      .map(s => Number(s.matched_id))
      .filter(Boolean)
  ));
  if (!ids.length) {
    showNotice('Ընտրեք բազայում բառեր ունեցող երգեր', 'error');
    return;
  }
  if (!confirm(`Տեղափոխե՞լ ընտրված ${ids.length} երգերի հրապարակված բառերը «Սևագիր բառեր» բաժին։\nԿայքում այդ երգերի բառերը կթաքցվեն, մինչև ուղղեք ու նորից հրապարակեք։`)) {
    return;
  }
  bfiMoveToDraftBtn.disabled = true;
  bfiMoveToDraftBtn.textContent = '⏳ Տեղափոխվում է...';
  try {
    const res = await fetch('api_lyrics_assistant.php?action=move_lyrics_to_draft', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids })
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      throw new Error(json.error || 'Չհաջողվեց տեղափոխել սևագիր');
    }
    showNotice(`⏪ ${json.moved_count} երգի բառեր տեղափոխվեցին «📝 Սևագրեր» բաժին ✅`, 'success');
    batchFileImportPane.classList.remove('is-active');
    bfiParsedSongs = [];
    await fetchSongs();
    const draftsChip = document.querySelector('#songsQuickChips .admin-chip[data-song-chip="drafts"]');
    if (draftsChip) window.applySongQuickChip('drafts', draftsChip);
  } catch (err) {
    showNotice(err.message || 'Սխալ տեղափոխելու ժամանակ', 'error');
  } finally {
    bfiMoveToDraftBtn.disabled = false;
    bfiUpdateSelectedCounter();
  }
});

bfiImportBtn?.addEventListener('click', async () => {
  const selectedItems = bfiParsedSongs
    .filter(s => s._selected)
    .map(s => ({
      action: s.action,
      matched_id: s.matched_id,
      extracted_title: s.extracted_title,
      title_lat: s.title_lat || '',
      title_en: s.title_en || '',
      title_ru: s.title_ru || '',
      extracted_artist: s.extracted_artist || '',
      extracted_lyrics: bfiResolveLyrics(s),
      extracted_chords: s.extracted_chords || '',
    }));

  if (!selectedItems.length) {
    showNotice('Ընտրեք գոնե մեկ երգ իմպորտի համար', 'error');
    return;
  }

  const importStatus = bfiImportStatusSelect?.value || 'draft';
  const origText = bfiImportBtn.innerHTML;
  bfiImportBtn.disabled = true;

  const BATCH_SIZE = 40;
  let totalUpdated = 0;
  let totalCreated = 0;

  try {
    for (let i = 0; i < selectedItems.length; i += BATCH_SIZE) {
      const batch = selectedItems.slice(i, i + BATCH_SIZE);
      bfiImportBtn.innerHTML = `⏳ Ներմուծվում է ${Math.min(i + batch.length, selectedItems.length)} / ${selectedItems.length}...`;

      const res = await fetch('api_lyrics_assistant.php?action=batch_import_songs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: batch, status: importStatus })
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Ներմուծման սխալ');
      }
      totalUpdated += Number(json.updated_count || 0);
      totalCreated += Number(json.created_count || 0);
    }

    const total = totalUpdated + totalCreated;
    const statusLabel = importStatus === 'draft' ? ' (որպես սևագիր)' : ' (հրապարակված)';
    showNotice(`Հաջողությամբ ներմուծվեց ${total} երգ (${totalCreated} նոր, ${totalUpdated} թարմացված)${statusLabel} ✅`, 'success');
    batchFileImportPane.classList.remove('is-active');
    bfiParsedSongs = [];
    if (bfiFileInput) bfiFileInput.value = '';
    if (bfiFolderInput) bfiFolderInput.value = '';
    if (bfiPreviewBox) bfiPreviewBox.hidden = true;

    await fetchSongs();
  } catch (err) {
    showNotice(err.message || 'Սխալ ներմուծման ժամանակ', 'error');
  } finally {
    bfiImportBtn.innerHTML = origText;
    bfiUpdateSelectedCounter();
  }
});

// --- 5. AI SETTINGS MODAL (Gemini & ChatGPT) ---
const lyricsAiSettingsBtn = $('lyricsAiSettingsBtn');
const lyricsAiSettingsModal = $('lyricsAiSettingsModal');
const aiSettingsCloseBtn = $('aiSettingsCloseBtn');
const aiProviderSelect = $('aiProviderSelect');
const aiApiKeyInput = $('aiApiKeyInput');
const aiKeyStatusText = $('aiKeyStatusText');
const aiModelSelect = $('aiModelSelect');
const aiOpenaiKeyInput = $('aiOpenaiKeyInput');
const aiOpenaiKeyStatusText = $('aiOpenaiKeyStatusText');
const aiOpenaiModelSelect = $('aiOpenaiModelSelect');
const aiSaveConfigBtn = $('aiSaveConfigBtn');

lyricsAiSettingsBtn?.addEventListener('click', async () => {
  try {
    const res = await fetch('api_lyrics_assistant.php?action=get_config');
    const json = await res.json();
    if (json.ok) {
      if (aiProviderSelect) aiProviderSelect.value = json.provider || 'gemini';
      if (aiApiKeyInput) aiApiKeyInput.value = json.gemini_api_key || '';
      if (aiModelSelect) aiModelSelect.value = json.gemini_model || 'gemini-2.5-flash';
      if (aiKeyStatusText) {
        aiKeyStatusText.textContent = json.has_gemini
          ? `✅ Բանալին ակտիվ է (${json.masked_gemini || '•••'})`
          : '⚠️ Բանալին բացակայում է';
        aiKeyStatusText.style.color = json.has_gemini ? '#2e7d32' : '#d32f2f';
      }

      if (aiOpenaiKeyInput) aiOpenaiKeyInput.value = json.openai_api_key || '';
      if (aiOpenaiModelSelect) aiOpenaiModelSelect.value = json.openai_model || 'gpt-4o-mini';
      if (aiOpenaiKeyStatusText) {
        aiOpenaiKeyStatusText.textContent = json.has_openai
          ? `✅ Բանալին ակտիվ է (${json.masked_openai || '•••'})`
          : '⚠️ Բանալին բացակայում է';
        aiOpenaiKeyStatusText.style.color = json.has_openai ? '#2e7d32' : '#d32f2f';
      }
    }
  } catch (_) {}
  lyricsAiSettingsModal.classList.add('is-active');
});

aiSettingsCloseBtn?.addEventListener('click', () => {
  lyricsAiSettingsModal.classList.remove('is-active');
});

lyricsAiSettingsModal?.addEventListener('click', (e) => {
  if (e.target === lyricsAiSettingsModal) {
    lyricsAiSettingsModal.classList.remove('is-active');
  }
});

aiSaveConfigBtn?.addEventListener('click', async () => {
  const provider = aiProviderSelect ? aiProviderSelect.value : 'gemini';
  const gemini_api_key = (aiApiKeyInput?.value || '').trim();
  const gemini_model = aiModelSelect?.value || 'gemini-2.5-flash';
  const openai_api_key = (aiOpenaiKeyInput?.value || '').trim();
  const openai_model = aiOpenaiModelSelect?.value || 'gpt-4o-mini';

  const origText = aiSaveConfigBtn.innerHTML;
  aiSaveConfigBtn.innerHTML = '⏳ Պահպանվում է...';
  aiSaveConfigBtn.disabled = true;

  try {
    const res = await fetch('api_lyrics_assistant.php?action=save_config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider,
        gemini_api_key,
        gemini_model,
        openai_api_key,
        openai_model
      })
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      throw new Error(json.error || 'Չհաջողվեց պահպանել');
    }

    showNotice('AI կարգավորումները հաջողությամբ պահպանվեցին ✅', 'success');
    lyricsAiSettingsModal.classList.remove('is-active');
  } catch (err) {
    showNotice(err.message || 'Սխալ պահպանելիս', 'error');
  } finally {
    aiSaveConfigBtn.innerHTML = origText;
    aiSaveConfigBtn.disabled = false;
  }
});

(async function init() {
  try {
    filtersPanel.hidden = true;
    updateFiltersButtonState();
    await fetchSongs();
    updateFiltersButtonState();
  } catch (err) {
    showNotice(err.message || 'Չհաջողվեց բեռնել տվյալները', 'error');
  } finally {
    hideAdminPageLoader(120);
  }
})();
</script>
</body>
</html>
