<?php
declare(strict_types=1);

error_reporting(E_ALL);
ini_set('display_errors', '0');

header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');

require_once __DIR__ . '/auth_bootstrap.php';
require_once __DIR__ . '/runtime_config.php';

function wp_bible_out(array $payload, int $code = 200): never {
    http_response_code($code);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function wp_bible_translations_catalog(): array {
    return [
        [
            'id' => 'nor_ararat',
            'name' => 'Նոր Արարատ (ՆԱԹ)',
            'short' => 'ՆԱԹ',
            'lang' => 'am',
            'scope' => 'full',
            'available_books' => range(1, 66),
            'note' => 'Ամբողջ Աստվածաշունչ (66 գիրք) — Նոր Արարատ թարգմանություն',
        ],
        [
            'id' => 'easternarmenian',
            'name' => 'Արևելահայերեն (մասն.)',
            'short' => 'ՀԱՅ',
            'lang' => 'am',
            'scope' => 'partial',
            'available_books' => [1, 2, 40, 41, 42, 43],
            'note' => 'Ծննդոց, Ելից և 4 Ավետարանները',
        ],
        [
            'id' => 'westernarmenian',
            'name' => 'Արևմտահայերեն (ՆԿ)',
            'short' => 'ԱՐՄ',
            'lang' => 'am',
            'scope' => 'nt',
            'available_books' => range(40, 66),
            'note' => 'Նոր Կտակարան (ամբողջական)',
        ],
        [
            'id' => 'synodal',
            'name' => 'Синодальный',
            'short' => 'RST',
            'lang' => 'ru',
            'scope' => 'full',
            'available_books' => range(1, 66),
            'note' => 'Полная Библия (66 книг)',
        ],
        [
            'id' => 'nrt',
            'name' => 'Новый русский',
            'short' => 'НРП',
            'lang' => 'ru',
            'scope' => 'full',
            'available_books' => range(1, 66),
            'note' => 'Современный русский перевод (66 книг)',
        ],
        [
            'id' => 'akjv',
            'name' => 'American KJV',
            'short' => 'AKJV',
            'lang' => 'en',
            'scope' => 'full',
            'available_books' => range(1, 66),
            'note' => 'Full Bible (66 books)',
        ],
        [
            'id' => 'esv',
            'name' => 'English Standard (ESV)',
            'short' => 'ESV',
            'lang' => 'en',
            'scope' => 'full',
            'available_books' => range(1, 66),
            'note' => 'Modern English (66 books)',
        ],
        [
            'id' => 'kjv',
            'name' => 'King James Version',
            'short' => 'KJV',
            'lang' => 'en',
            'scope' => 'full',
            'available_books' => range(1, 66),
            'note' => 'Full Bible (66 books)',
        ],
    ];
}

function wp_bible_valid_translation(string $tr): string {
    $allowed = ['nor_ararat', 'easternarmenian', 'westernarmenian', 'synodal', 'nrt', 'akjv', 'esv', 'kjv'];
    return in_array($tr, $allowed, true) ? $tr : 'nor_ararat';
}

function wp_bible_bolls_code(string $tr): ?string {
    return match ($tr) {
        'nrt' => 'NRT',
        'esv' => 'ESV',
        'synodal' => 'SYNOD',
        'kjv', 'akjv' => 'KJV',
        default => null,
    };
}

function wp_bible_fetch_remote(string $url): ?array {
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_USERAGENT => 'WorshipPlatform/5.4',
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        $body = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        if (PHP_VERSION_ID < 80000) {
            curl_close($ch);
        }
        unset($ch);
        if ($status >= 200 && $status < 300 && is_string($body) && $body !== '') {
            $decoded = json_decode($body, true);
            if (is_array($decoded)) {
                return $decoded;
            }
        }
    }

    $ctx = stream_context_create([
        'http' => [
            'timeout' => 8,
            'header' => "User-Agent: WorshipPlatform/5.4\r\n",
        ],
    ]);
    $raw = @file_get_contents($url, false, $ctx);
    if (is_string($raw) && $raw !== '') {
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) {
            return $decoded;
        }
    }
    return null;
}

function wp_bible_load_chapter(string $tr, int $book, int $chapter): array {
    $tr = wp_bible_valid_translation($tr);
    if ($book < 1 || $book > 66 || $chapter < 1 || $chapter > 150) {
        return ['ok' => false, 'error' => 'Invalid book or chapter'];
    }

    foreach (wp_bible_translations_catalog() as $item) {
        if ($item['id'] === $tr && !in_array($book, $item['available_books'], true)) {
            return [
                'ok' => false,
                'unavailable_in_translation' => true,
                'translation' => $tr,
                'book' => $book,
                'chapter' => $chapter,
                'error' => 'This book is not included in the selected translation',
            ];
        }
    }

    if ($tr === 'nor_ararat') {
        $natFile = __DIR__ . "/data/bible_nat/{$book}.json";
        if (is_file($natFile)) {
            $bookChapters = json_decode((string)@file_get_contents($natFile), true);
            $chKey = (string)$chapter;
            if (is_array($bookChapters) && !empty($bookChapters[$chKey]) && is_array($bookChapters[$chKey])) {
                $verses = array_map(static fn(array $row): array => [
                    'verse' => (int)($row['v'] ?? 0),
                    'text' => (string)($row['t'] ?? ''),
                ], $bookChapters[$chKey]);
                return [
                    'ok' => true,
                    'translation' => 'nor_ararat',
                    'translation_name' => 'Նոր Արարատ (ՆԱԹ)',
                    'book' => $book,
                    'book_name' => '',
                    'chapter' => $chapter,
                    'verses' => $verses,
                ];
            }
        }
        return ['ok' => false, 'error' => 'Unable to load chapter right now'];
    }

    $cacheDir = __DIR__ . '/data/bible_cache';
    if (!is_dir($cacheDir)) {
        @mkdir($cacheDir, 0775, true);
    }
    $cacheFile = "{$cacheDir}/{$tr}_{$book}_{$chapter}.json";

    if (is_file($cacheFile)) {
        $cached = json_decode((string)@file_get_contents($cacheFile), true);
        if (is_array($cached) && !empty($cached['verses'])) {
            return $cached;
        }
    }

    $verses = [];
    if (in_array($tr, ['nrt', 'esv'], true)) {
        $bollsSlug = strtoupper($tr);
        $remote = wp_bible_fetch_remote("https://bolls.life/get-text/{$bollsSlug}/{$book}/{$chapter}/");
        if (!$remote || !is_array($remote) || empty($remote[0]['text'])) {
            return ['ok' => false, 'error' => 'Unable to load chapter right now'];
        }
        foreach ($remote as $v) {
            $cleanText = trim(preg_replace('/\s+/', ' ', html_entity_decode(strip_tags((string)($v['text'] ?? '')), ENT_QUOTES | ENT_HTML5, 'UTF-8')));
            if ($cleanText !== '') {
                $verses[] = [
                    'verse' => (int)($v['verse'] ?? 0),
                    'text' => $cleanText,
                ];
            }
        }
        $trName = $tr === 'nrt' ? 'Новый русский' : 'ESV';
    } else {
        $url = "https://api.getbible.net/v2/{$tr}/{$book}/{$chapter}.json";
        $remote = wp_bible_fetch_remote($url);
        if (!$remote || empty($remote['verses']) || !is_array($remote['verses'])) {
            return ['ok' => false, 'error' => 'Unable to load chapter right now'];
        }
        foreach ($remote['verses'] as $v) {
            $verses[] = [
                'verse' => (int)($v['verse'] ?? 0),
                'text' => trim((string)($v['text'] ?? '')),
            ];
        }
        $trName = (string)($remote['translation'] ?? $tr);
    }

    if (empty($verses)) {
        return ['ok' => false, 'error' => 'Unable to load chapter right now'];
    }

    $payload = [
        'ok' => true,
        'translation' => $tr,
        'translation_name' => $trName,
        'book' => $book,
        'book_name' => (string)($remote['book_name'] ?? ''),
        'chapter' => $chapter,
        'verses' => $verses,
    ];

    @file_put_contents($cacheFile, json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), LOCK_EX);
    return $payload;
}

function wp_bible_open_state_pdo(): ?PDO {
    try {
        $pdo = wp_runtime_open_pdo();
        $pdo->exec("
            CREATE TABLE IF NOT EXISTS bible_user_state (
                user_id INT UNSIGNED NOT NULL PRIMARY KEY,
                state_json LONGTEXT NOT NULL,
                updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        ");
        return $pdo;
    } catch (Throwable $e) {
        return null;
    }
}

function wp_bible_default_state(): array {
    return [
        'highlights' => [],
        'notes' => [],
        'bookmarks' => [],
        'plan_days' => [],
        'plans_progress' => new stdClass(),
        'active_plan_id' => 'essentials_14',
        'reading_streak' => ['count' => 0, 'lastDate' => ''],
        'last_read' => null,
    ];
}

function wp_bible_load_user_state(int $uid): array {
    if ($uid <= 0) {
        return wp_bible_default_state();
    }

    $pdo = wp_bible_open_state_pdo();
    if ($pdo) {
        try {
            $st = $pdo->prepare('SELECT state_json FROM bible_user_state WHERE user_id = ? LIMIT 1');
            $st->execute([$uid]);
            $row = $st->fetch(PDO::FETCH_ASSOC);
            if ($row && !empty($row['state_json'])) {
                $decoded = json_decode((string)$row['state_json'], true);
                if (is_array($decoded)) {
                    return array_merge(wp_bible_default_state(), $decoded);
                }
            }
            return wp_bible_default_state();
        } catch (Throwable $e) {
            // Fall through to JSON store
        }
    }

    $file = __DIR__ . '/data/bible_user_state.json';
    if (is_file($file)) {
        $all = json_decode((string)@file_get_contents($file), true);
        if (is_array($all) && isset($all[(string)$uid]) && is_array($all[(string)$uid])) {
            return array_merge(wp_bible_default_state(), $all[(string)$uid]);
        }
    }
    return wp_bible_default_state();
}

function wp_bible_save_user_state(int $uid, array $state): bool {
    if ($uid <= 0) {
        return false;
    }
    $clean = array_merge(wp_bible_default_state(), $state);
    $json = json_encode($clean, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

    $pdo = wp_bible_open_state_pdo();
    if ($pdo) {
        try {
            $st = $pdo->prepare('
                INSERT INTO bible_user_state (user_id, state_json, updated_at)
                VALUES (?, ?, NOW())
                ON DUPLICATE KEY UPDATE state_json = VALUES(state_json), updated_at = NOW()
            ');
            $st->execute([$uid, $json]);
            return true;
        } catch (Throwable $e) {
            // Fall back to file
        }
    }

    $dir = __DIR__ . '/data';
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    $file = $dir . '/bible_user_state.json';
    $all = is_file($file) ? (json_decode((string)@file_get_contents($file), true) ?: []) : [];
    $all[(string)$uid] = $clean;
    return (bool)@file_put_contents($file, json_encode($all, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE), LOCK_EX);
}

$action = trim((string)($_GET['action'] ?? $_POST['action'] ?? 'chapter'));
$uid = !empty($_SESSION['user_id']) ? (int)$_SESSION['user_id'] : 0;

if ($action === 'translations') {
    wp_bible_out(['ok' => true, 'translations' => wp_bible_translations_catalog()]);
}

if ($action === 'chapter') {
    $tr = wp_bible_valid_translation((string)($_GET['tr'] ?? 'synodal'));
    $book = (int)($_GET['book'] ?? 43);
    $chapter = (int)($_GET['chapter'] ?? 1);
    $result = wp_bible_load_chapter($tr, $book, $chapter);
    wp_bible_out($result, !empty($result['ok']) ? 200 : (!empty($result['unavailable_in_translation']) ? 200 : 404));
}

function wp_bible_normalize_search_text(string $text): string {
    $t = mb_strtolower($text, 'UTF-8');
    // Normalize Armenian ligatures (և -> եւ) and strip punctuation/quotes/extra spaces
    $t = str_replace(['և', '«', '»', '։', '՝', '՜', '՞', '՛', '—', '–', '-', ',', '.', ';', ':', '!', '?', '"', "'", '(', ')'], ['եւ', ' ', ' ', ' ', ' ', ' ', ' ', '', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' '], $t);
    $t = preg_replace('/\s+/u', ' ', $t) ?? $t;
    return trim($t);
}

/**
 * Semantic / morphological Armenian word patterns so searching e.g. "սեր"
 * matches "սեր", "սերը", "սիրո", "սիրել", "սիրով" etc. WITHOUT matching
 * unrelated words that only share letters like "սերմ", "սերունդ", "սերնդի".
 */
function wp_bible_build_word_regex(string $word): string {
    static $semanticGroups = [
        'սեր' => '(?:սեր(?:ը|ն|ս|դ)?|սիր(?:ո|ով|ուց|ում|ել|եց|ում|իր|են|ենք|եք|ած|ող|ելի|ելիս|ելով|եք|եցի|եցիր|եցին|եցինք|եցիք|ելու|եի|եիր|եին)?)',
        'սերը' => '(?:սեր(?:ը|ն|ս|դ)?|սիր(?:ո|ով|ուց|ում|ել|եց|ում|իր|են|ենք|եք|ած|ող|ելի)?)',
        'սիրո' => '(?:սեր(?:ը|ն|ս|դ)?|սիր(?:ո|ով|ուց|ում|ել|եց|ում|իր|են|ենք|եք|ած|ող|ելի)?)',
        'սիրել' => '(?:սեր(?:ը|ն|ս|դ)?|սիր(?:ո|ով|ուց|ում|ել|եց|ում|իր|են|ենք|եք|ած|ող|ելի)?)',
        'տեր' => '(?:տեր(?:ը|ն|ս|դ|եր|երի|երից)?|տիր(?:ոջ|ոջը|ոջից|ոջով|ոջն))',
        'տերը' => '(?:տեր(?:ը|ն|ս|դ)?|տիր(?:ոջ|ոջը|ոջից|ոջով|ոջն))',
        'աստված' => '(?:աստված(?:ը|ն|ս|դ|ներ|ների)?|աստծու(?:ն|ց|ով|ս)?|աստծո(?:ն|ց|ով)?)',
        'հոգի' => '(?:հոգ(?:ի|ին|ու|ուն|ուց|ով|իներ|իների|եւոր))',
        'հույս' => '(?:հույս(?:ը|ն|ս|դ|ի|ով|ից)?|հուս(?:ալ|աց|ում|ով|անք))',
        'հավատ' => '(?:հավատ(?:ը|ն|ք|քը|քի|քով|քից|ալ|աց|ում|ացյալ|ացող|ացեք|ա))',
        'հավատք' => '(?:հավատ(?:ը|ն|ք|քը|քի|քով|քից|ալ|աց|ում|ացյալ|ացող|ացեք|ա))',
        'լույս' => '(?:լույս(?:ը|ն|ս|ի|ով|ից)?|լուս(?:ավոր|ի|ով|ից))',
        'կյանք' => '(?:կյանք(?:ը|ն|ս|դ|ի|ով|ից|ում)?)',
        'մեղք' => '(?:մեղք(?:ը|ն|ս|դ|ի|ով|ից|եր|երը|երի|երից|երով)?|մեղավոր(?:ներ|ների|ի)?)',
        'աղոթք' => '(?:աղոթ(?:ք|քը|քի|քով|քից|քներ|ել|եց|ում|եք|ենք|իր))',
        'աղոթել' => '(?:աղոթ(?:ք|քը|քի|քով|քից|քներ|ել|եց|ում|եք|ենք|իր))',
        'խաղաղություն' => '(?:խաղաղ(?:ություն|ությունը|ության|ությամբ|ությանը|ությանից|արար|վեք)?)',
        'շնորհ' => '(?:շնորհ(?:ը|ն|ի|իվ|ով|ից|ք|քը|քի|քով|քից|ել|եց|ում))',
        'շնորհք' => '(?:շնորհ(?:ը|ն|ի|իվ|ով|ից|ք|քը|քի|քով|քից|ել|եց|ում))',
        'փրկություն' => '(?:փրկ(?:ություն|ությունը|ության|ությամբ|իչ|չի|չին|ել|եց|ում|վի|վել|ված))',
        'ողորմություն' => '(?:ողորմ(?:ություն|ությունը|ության|ությամբ|ած|ել|եց|իր|ում))',
    ];

    if (isset($semanticGroups[$word])) {
        return '/(?<![\p{L}\p{N}])' . $semanticGroups[$word] . '(?![\p{L}\p{N}])/u';
    }

    $escaped = preg_quote($word, '/');
    $len = mb_strlen($word, 'UTF-8');

    // For short words (<= 4 chars), enforce strict whole-word or standard Armenian inflectional endings
    // so e.g. "տուն" matches "տուն", "տունը", "տան", NOT unrelated longer words; "հաց" matches "հաց", "հացը", "հացի", NOT "հացահատիկ"
    if ($len <= 4) {
        return '/(?<![\p{L}\p{N}])' . $escaped . '(?:ը|ն|ս|դ|ի|ին|ից|ով|ում|եր|երը|երի|երից|երով|ներ|ները|ների|ներից|ներով)?(?![\p{L}\p{N}])/u';
    }

    // For longer words (>= 5 chars), match at word start with up to 5 inflectional suffix letters
    return '/(?<![\p{L}\p{N}])' . $escaped . '[\p{L}]{0,5}(?![\p{L}\p{N}])/u';
}

function wp_bible_build_phrase_regex(string $normPhrase): string {
    $escaped = preg_quote($normPhrase, '/');
    return '/(?<![\p{L}\p{N}])' . $escaped . '(?:ը|ն|ս|դ|ի|ին|ից|ով|ում)?(?![\p{L}\p{N}])/u';
}

if ($action === 'search') {
    $q = trim((string)($_GET['q'] ?? ''));
    $tr = wp_bible_valid_translation((string)($_GET['tr'] ?? 'nor_ararat'));
    $testament = strtolower(trim((string)($_GET['testament'] ?? 'all'))); // all | old | new
    $bookFilter = (int)($_GET['book'] ?? 0); // 0 = all books, 1..66 = specific book
    $page = max(1, (int)($_GET['page'] ?? 1));
    $perPage = min(100, max(20, (int)($_GET['limit'] ?? 50)));
    if (mb_strlen($q) < 2) {
        wp_bible_out(['ok' => true, 'results' => [], 'total' => 0, 'book_counts' => [], 'page' => 1, 'has_more' => false]);
    }

    $normQ = wp_bible_normalize_search_text($q);
    $words = array_values(array_filter(explode(' ', $normQ), static fn($w) => mb_strlen($w, 'UTF-8') >= 2));
    $phraseRegex = $normQ !== '' ? wp_bible_build_phrase_regex($normQ) : '';
    $wordRegexes = array_map('wp_bible_build_word_regex', $words);
    $isSingleWord = count($words) === 1;

    $results = [];
    $seen = [];

    $minBook = $bookFilter >= 1 && $bookFilter <= 66 ? $bookFilter : ($testament === 'new' ? 40 : 1);
    $maxBook = $bookFilter >= 1 && $bookFilter <= 66 ? $bookFilter : ($testament === 'old' ? 39 : 66);

    // Full local search across all 66 books for Armenian translations (Nor Ararat)
    if ($tr === 'nor_ararat' || $tr === 'easternarmenian' || $tr === 'westernarmenian') {
        $exactMatches = [];
        $wordMatches = [];
        $bookCounts = [];
        $scanMin = $testament === 'new' ? 40 : 1;
        $scanMax = $testament === 'old' ? 39 : 66;
        for ($b = $scanMin; $b <= $scanMax; $b++) {
            $natFile = __DIR__ . "/data/bible_nat/{$b}.json";
            if (!is_file($natFile)) continue;
            $bookChapters = json_decode((string)@file_get_contents($natFile), true);
            if (!is_array($bookChapters)) continue;
            foreach ($bookChapters as $chKey => $vs) {
                if (!is_array($vs)) continue;
                foreach ($vs as $v) {
                    $txt = (string)($v['t'] ?? '');
                    if ($txt === '') continue;
                    $normTxt = wp_bible_normalize_search_text($txt);

                    $isExact = false;
                    $isWords = false;

                    if ($isSingleWord) {
                        // Single-word semantic & whole-word boundary matching
                        if ($phraseRegex !== '' && preg_match($phraseRegex, $normTxt) === 1) {
                            $isExact = true;
                        } elseif (!empty($wordRegexes[0]) && preg_match($wordRegexes[0], $normTxt) === 1) {
                            $isWords = true;
                        }
                    } else {
                        // Multi-word phrase / sentence matching
                        if ($phraseRegex !== '' && preg_match($phraseRegex, $normTxt) === 1) {
                            $isExact = true;
                        } elseif (count($wordRegexes) >= 2) {
                            $isWords = true;
                            foreach ($wordRegexes as $wr) {
                                if (preg_match($wr, $normTxt) !== 1) {
                                    $isWords = false;
                                    break;
                                }
                            }
                        }
                    }
                    if (!$isExact && !$isWords) continue;

                    $bookCounts[$b] = ($bookCounts[$b] ?? 0) + 1;
                    if ($bookFilter >= 1 && $bookFilter <= 66 && $b !== $bookFilter) {
                        continue;
                    }
                    $entry = [
                        'translation' => $tr,
                        'book' => $b,
                        'book_name' => '',
                        'chapter' => (int)$chKey,
                        'verse' => (int)($v['v'] ?? 0),
                        'text' => $txt,
                        'match_type' => $isExact ? 'exact' : 'words',
                    ];
                    if ($isExact) {
                        $exactMatches[] = $entry;
                    } else {
                        $wordMatches[] = $entry;
                    }
                }
            }
        }
        $merged = array_merge($exactMatches, $wordMatches);
        $total = count($merged);
        $offset = ($page - 1) * $perPage;
        $slice = array_slice($merged, $offset, $perPage);
        $bookSummary = [];
        foreach ($bookCounts as $bid => $cnt) {
            $bookSummary[] = ['book' => (int)$bid, 'count' => (int)$cnt];
        }
        wp_bible_out([
            'ok' => true,
            'total' => $total,
            'page' => $page,
            'per_page' => $perPage,
            'has_more' => ($offset + count($slice)) < $total,
            'book_counts' => $bookSummary,
            'results' => $slice,
        ]);
    }

    $bollsCode = wp_bible_bolls_code($tr);
    if ($bollsCode !== null) {
        $remoteSearch = wp_bible_fetch_remote("https://bolls.life/v2/find/{$bollsCode}?search=" . rawurlencode($q));
        if ($remoteSearch && !empty($remoteSearch['results']) && is_array($remoteSearch['results'])) {
            foreach ($remoteSearch['results'] as $item) {
                $b = (int)($item['book'] ?? 0);
                if ($b < $minBook || $b > $maxBook) continue;
                $c = (int)($item['chapter'] ?? 0);
                $v = (int)($item['verse'] ?? 0);
                $withoutStrongs = preg_replace('/<S>.*?<\/S>/si', '', (string)($item['text'] ?? ''));
                $cleanText = trim(preg_replace('/\s+/', ' ', html_entity_decode(strip_tags((string)$withoutStrongs), ENT_QUOTES | ENT_HTML5, 'UTF-8')));
                if ($b >= 1 && $b <= 66 && $c > 0 && $v > 0 && $cleanText !== '') {
                    $k = "{$b}_{$c}_{$v}";
                    $seen[$k] = true;
                    $results[] = [
                        'translation' => $tr,
                        'book' => $b,
                        'book_name' => '',
                        'chapter' => $c,
                        'verse' => $v,
                        'text' => $cleanText,
                        'match_type' => 'exact',
                    ];
                    if (count($results) >= 80) {
                        wp_bible_out(['ok' => true, 'total' => count($results), 'results' => $results]);
                    }
                }
            }
        }
    }

    $cacheDir = __DIR__ . '/data/bible_cache';
    if (is_dir($cacheDir)) {
        $files = glob("{$cacheDir}/{$tr}_*.json") ?: [];
        foreach ($files as $file) {
            $data = json_decode((string)@file_get_contents($file), true);
            if (!is_array($data) || empty($data['verses'])) continue;
            $b = (int)$data['book'];
            if ($b < $minBook || $b > $maxBook) continue;
            foreach ($data['verses'] as $v) {
                $text = (string)($v['text'] ?? '');
                $normTxt = wp_bible_normalize_search_text($text);
                $matched = ($normQ !== '' && mb_strpos($normTxt, $normQ, 0, 'UTF-8') !== false);
                if (!$matched && count($words) >= 2) {
                    $matched = true;
                    foreach ($words as $w) {
                        if (mb_strpos($normTxt, $w, 0, 'UTF-8') === false) {
                            $matched = false;
                            break;
                        }
                    }
                }
                if ($matched) {
                    $c = (int)$data['chapter'];
                    $vn = (int)$v['verse'];
                    $k = "{$b}_{$c}_{$vn}";
                    if (!empty($seen[$k])) continue;
                    $seen[$k] = true;
                    $results[] = [
                        'translation' => $tr,
                        'book' => $b,
                        'book_name' => (string)$data['book_name'],
                        'chapter' => $c,
                        'verse' => $vn,
                        'text' => $text,
                        'match_type' => 'exact',
                    ];
                    if (count($results) >= 80) {
                        wp_bible_out(['ok' => true, 'total' => count($results), 'results' => $results]);
                    }
                }
            }
        }
    }
    wp_bible_out(['ok' => true, 'total' => count($results), 'results' => $results]);
}

function wp_bible_align_psalm(string $mainTr, string $targetTr, int $book, int $chapter): int {
    if ($book !== 19) return $chapter;
    $lxx = ['synodal', 'nrt'];
    $mainIsLxx = in_array($mainTr, $lxx, true);
    $targetIsLxx = in_array($targetTr, $lxx, true);
    if ($mainIsLxx === $targetIsLxx) return $chapter;
    if (!$mainIsLxx && $targetIsLxx) {
        if ($chapter === 10) return 9;
        if ($chapter >= 11 && $chapter <= 113) return $chapter - 1;
        if ($chapter === 114 || $chapter === 115) return 113;
        if ($chapter === 116) return 114;
        if ($chapter >= 117 && $chapter <= 146) return $chapter - 1;
        if ($chapter === 147) return 146;
        return $chapter;
    }
    if ($chapter >= 10 && $chapter <= 112) return $chapter + 1;
    if ($chapter === 113) return 114;
    if ($chapter === 114 || $chapter === 115) return 116;
    if ($chapter >= 116 && $chapter <= 145) return $chapter + 1;
    if ($chapter === 146 || $chapter === 147) return 147;
    return $chapter;
}

if ($action === 'compare') {
    $mainTr = wp_bible_valid_translation((string)($_GET['main_tr'] ?? 'akjv'));
    $book = (int)($_GET['book'] ?? 43);
    $chapter = (int)($_GET['chapter'] ?? 1);
    $verseNum = (int)($_GET['verse'] ?? 1);
    $items = [];
    foreach (wp_bible_translations_catalog() as $meta) {
        if (!in_array($book, $meta['available_books'], true)) continue;
        $targetCh = wp_bible_align_psalm($mainTr, $meta['id'], $book, $chapter);
        $loaded = wp_bible_load_chapter($meta['id'], $book, $targetCh);
        if (empty($loaded['ok']) || empty($loaded['verses'])) continue;
        foreach ($loaded['verses'] as $v) {
            if ((int)$v['verse'] === $verseNum) {
                $items[] = [
                    'id' => $meta['id'],
                    'short' => $meta['short'],
                    'name' => $meta['name'],
                    'text' => $v['text'],
                ];
                break;
            }
        }
    }
    wp_bible_out(['ok' => true, 'book' => $book, 'chapter' => $chapter, 'verse' => $verseNum, 'comparisons' => $items]);
}

function wp_bible_transliterate_hy_to_ru_phonetic(string $text): string {
    // Convert Armenian script to close Russian phonetic equivalents for clear audio TTS
    // when native Armenian voices are unavailable on the user's device.
    $text = str_replace(
        ['ու', 'Ու', 'ՈՒ', 'և', 'Եվ', 'ԵՎ', '«', '»', '։', '՝', '՜', '՞', '՛'],
        ['у',  'У',  'У',  'ев', 'Ев', 'Ев', '',  '',  '.', ',', '!', '?', ''],
        $text
    );
    // Word-initial ո -> во, ե -> е
    $text = preg_replace('/(^|[\s.,!?;:\(\)\-"])Ո/u', '$1Во', $text) ?? $text;
    $text = preg_replace('/(^|[\s.,!?;:\(\)\-"])ո/u', '$1во', $text) ?? $text;
    $text = preg_replace('/(^|[\s.,!?;:\(\)\-"])Ե/u', '$1Е', $text) ?? $text;
    $text = preg_replace('/(^|[\s.,!?;:\(\)\-"])ե/u', '$1е', $text) ?? $text;

    $map = [
        'Ա' => 'А', 'ա' => 'а',
        'Բ' => 'Б', 'բ' => 'б',
        'Գ' => 'Г', 'գ' => 'г',
        'Դ' => 'Д', 'դ' => 'д',
        'Ե' => 'Э', 'ե' => 'э',
        'Զ' => 'З', 'զ' => 'з',
        'Է' => 'Э', 'է' => 'э',
        'Ը' => 'Ы', 'ը' => 'ы',
        'Թ' => 'Т', 'թ' => 'т',
        'Ժ' => 'Ж', 'ժ' => 'ж',
        'Ի' => 'И', 'ի' => 'и',
        'Լ' => 'Л', 'լ' => 'л',
        'Խ' => 'Х', 'խ' => 'х',
        'Ծ' => 'Ц', 'ծ' => 'ц',
        'Կ' => 'К', 'կ' => 'к',
        'Հ' => 'Х', 'հ' => 'х',
        'Ձ' => 'Дз', 'ձ' => 'дз',
        'Ղ' => 'Г', 'ղ' => 'г',
        'Ճ' => 'Ч', 'ճ' => 'ч',
        'Մ' => 'М', 'մ' => 'м',
        'Յ' => 'Й', 'յ' => 'й',
        'Ն' => 'Н', 'ն' => 'н',
        'Շ' => 'Ш', 'շ' => 'ш',
        'Ո' => 'О', 'ո' => 'о',
        'Չ' => 'Ч', 'չ' => 'ч',
        'Պ' => 'П', 'պ' => 'п',
        'Ջ' => 'Дж', 'ջ' => 'дж',
        'Ռ' => 'Р', 'ռ' => 'р',
        'Ս' => 'С', 'ս' => 'с',
        'Վ' => 'В', 'վ' => 'в',
        'Տ' => 'Т', 'տ' => 'т',
        'Ր' => 'Р', 'ր' => 'р',
        'Ց' => 'Ц', 'ց' => 'ц',
        'Ւ' => 'В', 'ւ' => 'в',
        'Փ' => 'П', 'փ' => 'п',
        'Ք' => 'К', 'ք' => 'к',
        'Օ' => 'О', 'օ' => 'о',
        'Ֆ' => 'Ф', 'ֆ' => 'ф',
    ];
    return strtr($text, $map);
}

if ($action === 'tts') {
    $text = trim((string)($_GET['text'] ?? ''));
    $lang = strtolower(trim((string)($_GET['lang'] ?? 'am')));
    if ($text === '') {
        http_response_code(400);
        exit;
    }
    if (mb_strlen($text) > 220) {
        $text = mb_substr($text, 0, 220);
    }

    $ttsLang = match ($lang) {
        'ru', 'ru-ru' => 'ru',
        'en', 'en-us' => 'en',
        default => 'ru',
    };
    $ttsQuery = ($lang === 'am' || $lang === 'hy' || $lang === 'hy-am')
        ? wp_bible_transliterate_hy_to_ru_phonetic($text)
        : $text;

    $cacheDir = __DIR__ . '/data/bible_tts_cache';
    if (!is_dir($cacheDir)) {
        @mkdir($cacheDir, 0775, true);
    }
    $hash = sha1($ttsLang . '|' . $ttsQuery);
    $cacheFile = $cacheDir . '/' . $hash . '.mp3';

    $mp3 = null;
    if (is_file($cacheFile) && filesize($cacheFile) > 256) {
        $mp3 = @file_get_contents($cacheFile);
    }
    if (!is_string($mp3) || strlen($mp3) < 256) {
        $url = 'https://translate.googleapis.com/translate_tts?client=gtx&ie=UTF-8&tl='
            . rawurlencode($ttsLang)
            . '&q=' . rawurlencode($ttsQuery);
        if (function_exists('curl_init')) {
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_FOLLOWLOCATION => true,
                CURLOPT_TIMEOUT => 8,
                CURLOPT_CONNECTTIMEOUT => 4,
                CURLOPT_USERAGENT => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            ]);
            $body = curl_exec($ch);
            $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);
            if (is_string($body) && $code >= 200 && $code < 300 && strlen($body) > 256) {
                $mp3 = $body;
                @file_put_contents($cacheFile, $mp3, LOCK_EX);
            }
        }
    }

    if (!is_string($mp3) || strlen($mp3) < 256) {
        wp_bible_out(['ok' => false, 'error' => 'TTS audio unavailable'], 502);
    }

    header('Content-Type: audio/mpeg');
    header('Cache-Control: public, max-age=604800');
    header('Content-Length: ' . strlen($mp3));
    echo $mp3;
    exit;
}

if ($action === 'user_state') {
    if ($uid <= 0) {
        wp_bible_out(['ok' => true, 'guest' => true, 'state' => wp_bible_default_state()]);
    }
    wp_bible_out(['ok' => true, 'guest' => false, 'state' => wp_bible_load_user_state($uid)]);
}

if ($action === 'save_reading_position') {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        wp_bible_out(['ok' => false, 'error' => 'Method not allowed'], 405);
    }
    $payload = json_decode((string)file_get_contents('php://input'), true);
    if ($uid <= 0 || (string)($payload['account_id'] ?? '') !== (string)$uid) {
        wp_bible_out(['ok' => false, 'error' => 'Account mismatch'], 401);
    }
    $position = $payload['last_read'] ?? null;
    if (!is_array($position) || !isset($position['updatedAt'], $position['book'], $position['chapter'])) {
        wp_bible_out(['ok' => false, 'error' => 'Invalid position'], 400);
    }
    $state = wp_bible_load_user_state($uid);
    if ((int)($state['last_read']['updatedAt'] ?? 0) > (int)$position['updatedAt']) {
        wp_bible_out(['ok' => true]);
    }
    $state['last_read'] = $position;
    $saved = wp_bible_save_user_state($uid, $state);
    wp_bible_out(['ok' => $saved], $saved ? 200 : 500);
}

if ($action === 'save_user_state') {
    if ($uid <= 0) {
        wp_bible_out(['ok' => false, 'error' => 'Unauthorized'], 401);
    }
    $raw = file_get_contents('php://input');
    $payload = json_decode((string)$raw, true);
    if (!is_array($payload) || !is_array($payload['state'] ?? null)) {
        wp_bible_out(['ok' => false, 'error' => 'Invalid payload'], 400);
    }
    if (isset($payload['account_id']) && (string)$payload['account_id'] !== (string)$uid) {
        wp_bible_out(['ok' => false, 'error' => 'Account mismatch'], 401);
    }
    $currentPosition = wp_bible_load_user_state($uid)['last_read'] ?? null;
    if ((int)($currentPosition['updatedAt'] ?? 0) > (int)($payload['state']['last_read']['updatedAt'] ?? 0)) {
        $payload['state']['last_read'] = $currentPosition;
    }
    $saved = wp_bible_save_user_state($uid, $payload['state']);
    wp_bible_out(['ok' => $saved, 'state' => wp_bible_load_user_state($uid)]);
}

wp_bible_out(['ok' => false, 'error' => 'Unknown action'], 400);
