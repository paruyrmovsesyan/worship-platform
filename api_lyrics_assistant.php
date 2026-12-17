<?php
declare(strict_types=1);

require_once __DIR__ . '/admin_access.php';
require_once __DIR__ . '/runtime_config.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

$requestedAction = trim((string)($_GET['action'] ?? $_POST['action'] ?? ''));
$publicStudioActions = ['generate_chords_for_lyrics', 'worship_poetic_translate', 'chord_stylizer'];

if (!in_array($requestedAction, $publicStudioActions, true)) {
    // Require admin access for admin-only actions
    $access = wp_admin_require_access('/songs.php');
}

function wp_lyrics_out(array $data, int $status = 200): void {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

const WP_LYRICS_CONFIG_FILE = __DIR__ . '/data/lyrics_ai_config.json';

function wp_lyrics_get_config(): array {
    $default = [
        'provider' => 'gemini', // 'gemini' or 'openai'
        'gemini_api_key' => '',
        'gemini_model' => 'gemini-2.5-flash',
        'openai_api_key' => '',
        'openai_model' => 'gpt-4o-mini',
    ];
    if (is_file(WP_LYRICS_CONFIG_FILE) && is_readable(WP_LYRICS_CONFIG_FILE)) {
        $raw = @file_get_contents(WP_LYRICS_CONFIG_FILE);
        if ($raw) {
            $data = @json_decode($raw, true);
            if (is_array($data)) {
                if (!empty($data['model']) && empty($data['gemini_model'])) {
                    $data['gemini_model'] = $data['model'];
                }
                $default = array_merge($default, $data);
            }
        }
    }
    // Fallback to environment variables
    if (empty($default['gemini_api_key'])) {
        $envKey = wp_runtime_env('GEMINI_API_KEY') ?: wp_runtime_env('GOOGLE_API_KEY');
        if ($envKey) {
            $default['gemini_api_key'] = $envKey;
        }
    }
    if (empty($default['openai_api_key'])) {
        $envKey = wp_runtime_env('OPENAI_API_KEY');
        if ($envKey) {
            $default['openai_api_key'] = $envKey;
        }
    }
    // Auto-select provider if only one is configured
    if ($default['provider'] === 'gemini' && empty($default['gemini_api_key']) && !empty($default['openai_api_key'])) {
        $default['provider'] = 'openai';
    } elseif ($default['provider'] === 'openai' && empty($default['openai_api_key']) && !empty($default['gemini_api_key'])) {
        $default['provider'] = 'gemini';
    }
    return $default;
}

function wp_lyrics_save_config(array $newConfig): bool {
    $dir = dirname(WP_LYRICS_CONFIG_FILE);
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    $current = wp_lyrics_get_config();

    if (isset($newConfig['provider']) && in_array($newConfig['provider'], ['gemini', 'openai'], true)) {
        $current['provider'] = $newConfig['provider'];
    }
    if (isset($newConfig['gemini_api_key'])) {
        $k = trim((string)$newConfig['gemini_api_key']);
        if ($k !== '' || !empty($newConfig['allow_empty_gemini'])) {
            $current['gemini_api_key'] = $k;
        }
    }
    if (isset($newConfig['gemini_model'])) {
        $current['gemini_model'] = trim((string)$newConfig['gemini_model']) ?: 'gemini-2.5-flash';
    }
    if (isset($newConfig['openai_api_key'])) {
        $k = trim((string)$newConfig['openai_api_key']);
        if ($k !== '' || !empty($newConfig['allow_empty_openai'])) {
            $current['openai_api_key'] = $k;
        }
    }
    if (isset($newConfig['openai_model'])) {
        $current['openai_model'] = trim((string)$newConfig['openai_model']) ?: 'gpt-4o-mini';
    }
    // Backward compatibility for legacy readers
    $current['model'] = $current['gemini_model'];

    return (bool)@file_put_contents(WP_LYRICS_CONFIG_FILE, json_encode($current, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));
}

function wp_lyrics_gemini_request(string $apiKey, string $model, array $contents, ?array $generationConfig = null): array {
    if (empty($apiKey)) {
        throw new RuntimeException('Gemini API Key-ը նշված չէ։ Խնդրում ենք նշել կարգավորումներում։');
    }

    $url = 'https://generativelanguage.googleapis.com/v1beta/models/' . urlencode($model) . ':generateContent?key=' . urlencode($apiKey);

    $body = ['contents' => $contents];
    if ($generationConfig !== null) {
        $body['generationConfig'] = $generationConfig;
    }

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
        CURLOPT_POSTFIELDS => json_encode($body),
        CURLOPT_TIMEOUT => 45,
        CURLOPT_CONNECTTIMEOUT => 15,
        CURLOPT_SSL_VERIFYPEER => true,
    ]);

    $response = curl_exec($ch);
    $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $curlErr = curl_error($ch);
    if (PHP_VERSION_ID < 80000) {
        curl_close($ch);
    }
    unset($ch);

    if ($curlErr) {
        throw new RuntimeException('Ցանցային սխալ (Gemini cURL): ' . $curlErr);
    }

    $json = @json_decode((string)$response, true);
    if ($httpCode !== 200) {
        $msg = $json['error']['message'] ?? ('HTTP Error ' . $httpCode . ': ' . $response);
        throw new RuntimeException('Gemini API սխալ: ' . $msg);
    }

    $text = $json['candidates'][0]['content']['parts'][0]['text'] ?? '';
    return ['raw' => $json, 'text' => trim((string)$text)];
}

function wp_lyrics_openai_request(string $apiKey, string $model, array $messages, ?string $responseFormat = 'json_object'): array {
    if (empty($apiKey)) {
        throw new RuntimeException('OpenAI (ChatGPT) API Key-ը նշված չէ։ Խնդրում ենք նշել կարգավորումներում։');
    }

    $url = 'https://api.openai.com/v1/chat/completions';

    $body = [
        'model' => $model ?: 'gpt-4o-mini',
        'messages' => $messages,
        'temperature' => 0.2,
    ];

    if ($responseFormat === 'json_object') {
        $body['response_format'] = ['type' => 'json_object'];
    }

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => [
            'Content-Type: application/json',
            'Authorization: Bearer ' . $apiKey,
        ],
        CURLOPT_POSTFIELDS => json_encode($body, JSON_UNESCAPED_UNICODE),
        CURLOPT_TIMEOUT => 55,
        CURLOPT_CONNECTTIMEOUT => 15,
        CURLOPT_SSL_VERIFYPEER => true,
    ]);

    $response = curl_exec($ch);
    $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $curlErr = curl_error($ch);
    if (PHP_VERSION_ID < 80000) {
        curl_close($ch);
    }
    unset($ch);

    if ($curlErr) {
        throw new RuntimeException('Ցանցային սխալ (OpenAI cURL): ' . $curlErr);
    }

    $json = @json_decode((string)$response, true);
    if ($httpCode !== 200) {
        $msg = $json['error']['message'] ?? ('HTTP Error ' . $httpCode . ': ' . $response);
        throw new RuntimeException('OpenAI (ChatGPT) API սխալ: ' . $msg);
    }

    $text = $json['choices'][0]['message']['content'] ?? '';
    return ['raw' => $json, 'text' => trim((string)$text)];
}

$action = trim((string)($_GET['action'] ?? $_POST['action'] ?? ''));

// =========================================================================
// ACTION: get_config
// =========================================================================
if ($action === 'get_config') {
    $cfg = wp_lyrics_get_config();
    $mask = static function(string $k): string {
        $k = trim($k);
        if (empty($k)) return '';
        $len = strlen($k);
        return ($len > 8) ? (substr($k, 0, 4) . '...' . substr($k, -4)) : '••••••••';
    };

    wp_lyrics_out([
        'ok' => true,
        'provider' => $cfg['provider'] ?? 'gemini',
        'has_gemini' => !empty($cfg['gemini_api_key']),
        'has_openai' => !empty($cfg['openai_api_key']),
        'has_key' => !empty($cfg['gemini_api_key']) || !empty($cfg['openai_api_key']),
        'masked_gemini' => $mask($cfg['gemini_api_key']),
        'masked_openai' => $mask($cfg['openai_api_key']),
        'gemini_model' => $cfg['gemini_model'] ?? 'gemini-2.5-flash',
        'openai_model' => $cfg['openai_model'] ?? 'gpt-4o-mini',
        'model' => $cfg['gemini_model'] ?? 'gemini-2.5-flash', // legacy compat
    ]);
}

// =========================================================================
// ACTION: save_config
// =========================================================================
if ($action === 'save_config') {
    $rawInput = file_get_contents('php://input');
    $data = @json_decode($rawInput, true) ?: $_POST;

    $provider = trim((string)($data['provider'] ?? 'gemini'));
    $geminiApiKey = trim((string)($data['gemini_api_key'] ?? ''));
    $geminiModel = trim((string)($data['gemini_model'] ?? $data['model'] ?? 'gemini-2.5-flash'));
    $openaiApiKey = trim((string)($data['openai_api_key'] ?? ''));
    $openaiModel = trim((string)($data['openai_model'] ?? 'gpt-4o-mini'));

    $current = wp_lyrics_get_config();

    $savePayload = [
        'provider' => in_array($provider, ['gemini', 'openai'], true) ? $provider : 'gemini',
        'gemini_model' => $geminiModel,
        'openai_model' => $openaiModel,
    ];

    if ($geminiApiKey !== '') {
        $savePayload['gemini_api_key'] = $geminiApiKey;
    }
    if ($openaiApiKey !== '') {
        $savePayload['openai_api_key'] = $openaiApiKey;
    }

    $saved = wp_lyrics_save_config($savePayload);

    if (!$saved) {
        wp_lyrics_out(['ok' => false, 'error' => 'Չհաջողվեց պահպանել կարգավորումները սերվերում'], 500);
    }
    wp_lyrics_out(['ok' => true, 'message' => 'AI կարգավորումները հաջողությամբ պահպանվեցին']);
}

// =========================================================================
// ACTION: test_connection
// =========================================================================
if ($action === 'test_connection') {
    $rawInput = file_get_contents('php://input');
    $data = @json_decode($rawInput, true) ?: $_POST;
    $cfg = wp_lyrics_get_config();

    $provider = trim((string)($data['provider'] ?? $cfg['provider'] ?? 'gemini'));
    $provider = in_array($provider, ['gemini', 'openai'], true) ? $provider : 'gemini';

    try {
        if ($provider === 'openai') {
            $apiKey = trim((string)($data['api_key'] ?? $data['openai_api_key'] ?? '')) ?: ($cfg['openai_api_key'] ?? '');
            $model = trim((string)($data['model'] ?? $data['openai_model'] ?? '')) ?: ($cfg['openai_model'] ?? 'gpt-4o-mini');
            if (empty($apiKey)) {
                wp_lyrics_out(['ok' => false, 'error' => 'OpenAI API Key-ը լրացված չէ։'], 400);
            }
            $messages = [
                ['role' => 'user', 'content' => 'Please respond with single word: Connected']
            ];
            $res = wp_lyrics_openai_request($apiKey, $model, $messages, null);
            wp_lyrics_out(['ok' => true, 'provider' => 'openai', 'model' => $model, 'response' => $res['text'] ?: 'Connected']);
        } else {
            $apiKey = trim((string)($data['api_key'] ?? $data['gemini_api_key'] ?? '')) ?: ($cfg['gemini_api_key'] ?? '');
            $model = trim((string)($data['model'] ?? $data['gemini_model'] ?? '')) ?: ($cfg['gemini_model'] ?? 'gemini-2.5-flash');
            if (empty($apiKey)) {
                wp_lyrics_out(['ok' => false, 'error' => 'Gemini API Key-ը լրացված չէ։'], 400);
            }
            $contents = [
                ['role' => 'user', 'parts' => [['text' => 'Please respond with single word: Connected']]]
            ];
            $res = wp_lyrics_gemini_request($apiKey, $model, $contents);
            wp_lyrics_out(['ok' => true, 'provider' => 'gemini', 'model' => $model, 'response' => $res['text'] ?: 'Connected']);
        }
    } catch (Throwable $e) {
        wp_lyrics_out(['ok' => false, 'error' => $e->getMessage()], 400);
    }
}

// =========================================================================
// ACTION: fetch_ai_lyrics
// =========================================================================
if ($action === 'fetch_ai_lyrics') {
    $rawInput = file_get_contents('php://input');
    $data = @json_decode($rawInput, true) ?: $_POST;

    $title = trim((string)($data['title'] ?? ''));
    $artist = trim((string)($data['artist'] ?? ''));
    $lang = trim((string)($data['lang'] ?? 'hy'));
    $existingLyrics = trim((string)($data['existing_lyrics'] ?? ''));

    if ($title === '') {
        wp_lyrics_out(['ok' => false, 'error' => 'Նշեք երգի վերնագիրը'], 400);
    }

    $cfg = wp_lyrics_get_config();
    $provider = $cfg['provider'] ?? 'gemini';

    if ($provider === 'openai' && empty($cfg['openai_api_key'])) {
        wp_lyrics_out([
            'ok' => false,
            'need_key' => true,
            'error' => 'OpenAI (ChatGPT) API Key-ը տեղադրված չէ։ Սեղմեք «AI Կարգավորումներ» և մուտքագրեք ձեր բանալին։'
        ], 400);
    }
    if ($provider === 'gemini' && empty($cfg['gemini_api_key'])) {
        wp_lyrics_out([
            'ok' => false,
            'need_key' => true,
            'error' => 'Gemini API Key-ը տեղադրված չէ։ Սեղմեք «AI Կարգավորումներ» և մուտքագրեք ձեր բանալին։'
        ], 400);
    }

    $systemInstruction = "You are a Christian Worship Music Database assistant specialized in Armenian, Russian, and English praise & worship songs, Christian hymns, and contemporary church music.
Your mission is to return the complete, canonical, beautifully formatted lyrics for the specified worship song.

OUTPUT REQUIREMENTS:
1. Provide the complete lyrics divided into structured sections with clear section headers in brackets:
   [Տուն 1]
   (lyrics of verse 1)

   [Կրկներգ]
   (lyrics of chorus)

   [Տուն 2]
   (lyrics of verse 2)

   [Կամուրջ]
   (lyrics of bridge)

   [Վերջաբան]
   (lyrics of outro)

   (If song is in Russian, use [Куплет 1], [Припев], [Куплет 2], [Мост]. If English, use [Verse 1], [Chorus], [Verse 2], [Bridge]).
2. NEVER write abbreviations like '(Կրկն. x2)' or '(Refrain)' - always write out full lyrics so projection and slides work properly.
3. If this is a translation of a known worship song (e.g. Bethel, Hillsong, Elevation, Chris Tomlin, Matt Redman), provide the best Armenian or Russian Christian church translation.
4. Also return title transliterations and suggested key if known.

Return ONLY a valid JSON object with these keys:
{
  \"title_hy\": \"Armenian title if available\",
  \"title_lat\": \"Latin/Armenian transliteration or original English title\",
  \"title_ru\": \"Russian title if available\",
  \"title_en\": \"English title if available\",
  \"artist\": \"Original songwriter / worship leader or ministry\",
  \"suggested_key\": \"Original musical key e.g. C, D, G, E, Am\",
  \"bpm\": 0,
  \"lyrics\": \"Full structured lyrics with brackets for stanzas\",
  \"notes\": \"Short note or verse summary\"
}";

    $userPrompt = "Song Title: {$title}\nArtist / Performer: {$artist}\nLanguage preference: {$lang}";
    if ($existingLyrics !== '') {
        $userPrompt .= "\nPartial or existing lyrics reference:\n" . mb_substr($existingLyrics, 0, 500);
    }

    try {
        if ($provider === 'openai') {
            $messages = [
                ['role' => 'system', 'content' => $systemInstruction],
                ['role' => 'user', 'content' => $userPrompt]
            ];
            $result = wp_lyrics_openai_request($cfg['openai_api_key'], $cfg['openai_model'] ?: 'gpt-4o-mini', $messages, 'json_object');
        } else {
            $contents = [
                [
                    'role' => 'user',
                    'parts' => [
                        ['text' => $systemInstruction . "\n\n" . $userPrompt]
                    ]
                ]
            ];
            $genConfig = [
                'temperature' => 0.2,
                'topP' => 0.95,
                'responseMimeType' => 'application/json'
            ];
            $result = wp_lyrics_gemini_request($cfg['gemini_api_key'], $cfg['gemini_model'] ?: 'gemini-2.5-flash', $contents, $genConfig);
        }

        $cleanText = $result['text'];

        if (preg_match('/```(?:json)?\s*(\{.*\})\s*```/s', $cleanText, $m)) {
            $cleanText = $m[1];
        }

        $parsed = @json_decode($cleanText, true);
        if (!is_array($parsed) || empty($parsed['lyrics'])) {
            $parsed = [
                'title_hy' => $title,
                'title_lat' => '',
                'title_ru' => '',
                'title_en' => '',
                'artist' => $artist,
                'suggested_key' => '',
                'bpm' => 0,
                'lyrics' => $cleanText,
            ];
        }

        wp_lyrics_out([
            'ok' => true,
            'data' => $parsed,
        ]);
    } catch (Throwable $e) {
        wp_lyrics_out([
            'ok' => false,
            'error' => $e->getMessage(),
        ], 500);
    }
}

// =========================================================================
// ACTION: ocr_image_lyrics
// =========================================================================
if ($action === 'ocr_image_lyrics') {
    $cfg = wp_lyrics_get_config();
    $provider = $cfg['provider'] ?? 'gemini';

    if ($provider === 'openai' && empty($cfg['openai_api_key'])) {
        wp_lyrics_out([
            'ok' => false,
            'need_key' => true,
            'error' => 'OpenAI (ChatGPT) API Key-ը տեղադրված չէ։ Սեղմեք «AI Կարգավորումներ» և մուտքագրեք ձեր բանալին։'
        ], 400);
    }
    if ($provider === 'gemini' && empty($cfg['gemini_api_key'])) {
        wp_lyrics_out([
            'ok' => false,
            'need_key' => true,
            'error' => 'Gemini API Key-ը տեղադրված չէ։ Սեղմեք «AI Կարգավորումներ» և մուտքագրեք ձեր բանալին։'
        ], 400);
    }

    $imageBytes = '';
    $mimeType = 'image/jpeg';

    if (!empty($_FILES['image']['tmp_name']) && is_uploaded_file($_FILES['image']['tmp_name'])) {
        $imageBytes = @file_get_contents($_FILES['image']['tmp_name']);
        $detectedMime = @mime_content_type($_FILES['image']['tmp_name']);
        if ($detectedMime) $mimeType = $detectedMime;
    } else {
        $rawInput = file_get_contents('php://input');
        $data = @json_decode($rawInput, true) ?: $_POST;
        $base64 = trim((string)($data['image_base64'] ?? $data['image'] ?? ''));
        if ($base64 !== '') {
            if (preg_match('/^data:(image\/[a-zA-Z0-9\-\+\.]+);base64,(.+)$/', $base64, $m)) {
                $mimeType = $m[1];
                $imageBytes = base64_decode($m[2]);
            } else {
                $imageBytes = base64_decode($base64);
            }
        }
    }

    if (empty($imageBytes)) {
        wp_lyrics_out(['ok' => false, 'error' => 'Լուսանկար չի ուղարկվել։ Ընտրեք կամ քաշեք նկարը։'], 400);
    }

    $base64Data = base64_encode($imageBytes);

    $prompt = "You are an expert OCR and music transcription system for Christian songbooks, hymnals, sheet music, and lyrics slides (Armenian, Russian, English).
Examine this image carefully:
1. Transcribe the Armenian, Russian, or English text with highest fidelity.
2. Structure the song into sections with bracket headers: [Տուն 1], [Կրկներգ], [Տուն 2], [Կամուրջ] etc. (or Russian/English equivalents).
3. If there are musical chords above words (e.g. C, G, Am, Em), separate them:
   - Provide clean lyrics without chords in 'lyrics'.
   - Provide chords sheet in 'chords'.
   - Provide bracket ChordPro format in 'chordpro'.
4. Identify song title if visible in image.

Return ONLY a valid JSON:
{
  \"title\": \"Title found in image\",
  \"lyrics\": \"Full structured lyrics with [Տուն 1], [Կրկներգ] headers\",
  \"chords\": \"Extracted chord lines if any\",
  \"chordpro\": \"[C]Lyrics with [G]inline chords if any\"
}";

    try {
        if ($provider === 'openai') {
            $messages = [
                ['role' => 'system', 'content' => $prompt],
                [
                    'role' => 'user',
                    'content' => [
                        ['type' => 'text', 'text' => "Please transcribe the lyrics and stanzas from this image:"],
                        [
                            'type' => 'image_url',
                            'image_url' => [
                                'url' => 'data:' . $mimeType . ';base64,' . $base64Data
                            ]
                        ]
                    ]
                ]
            ];
            $result = wp_lyrics_openai_request($cfg['openai_api_key'], $cfg['openai_model'] ?: 'gpt-4o-mini', $messages, 'json_object');
        } else {
            $contents = [
                [
                    'role' => 'user',
                    'parts' => [
                        [
                            'inlineData' => [
                                'mimeType' => $mimeType,
                                'data' => $base64Data
                            ]
                        ],
                        ['text' => $prompt]
                    ]
                ]
            ];
            $genConfig = [
                'temperature' => 0.1,
                'responseMimeType' => 'application/json'
            ];
            $result = wp_lyrics_gemini_request($cfg['gemini_api_key'], $cfg['gemini_model'] ?: 'gemini-2.5-flash', $contents, $genConfig);
        }

        $cleanText = $result['text'];
        if (preg_match('/```(?:json)?\s*(\{.*\})\s*```/s', $cleanText, $m)) {
            $cleanText = $m[1];
        }
        $parsed = @json_decode($cleanText, true);
        if (!is_array($parsed)) {
            $parsed = ['lyrics' => $cleanText, 'title' => '', 'chords' => '', 'chordpro' => ''];
        }
        wp_lyrics_out(['ok' => true, 'data' => $parsed]);
    } catch (Throwable $e) {
        wp_lyrics_out(['ok' => false, 'error' => $e->getMessage()], 500);
    }
}

// =========================================================================
// Helpers for Bulk File / ProPresenter / Bilingual Import
// =========================================================================
function wp_lyrics_translit_hy_to_lat(string $text): string {
    static $map = [
        'Ա'=>'A','Բ'=>'B','Գ'=>'G','Դ'=>'D','Ե'=>'Ye','Զ'=>'Z','Է'=>'E','Ը'=>'Y','Թ'=>'T','Ժ'=>'Zh',
        'Ի'=>'I','Լ'=>'L','Խ'=>'Kh','Ծ'=>'Ts','Կ'=>'K','Հ'=>'H','Ձ'=>'Dz','Ղ'=>'Gh','Ճ'=>'Ch','Մ'=>'M',
        'Յ'=>'Y','Ն'=>'N','Շ'=>'Sh','Ո'=>'Vo','Չ'=>'Ch','Պ'=>'P','Ջ'=>'J','Ռ'=>'R','Ս'=>'S','Վ'=>'V',
        'Տ'=>'T','Ր'=>'R','Ց'=>'Ts','Ւ'=>'U','Փ'=>'P','Ք'=>'Q','Օ'=>'O','Ֆ'=>'F','և'=>'ev','Եվ'=>'Ev','ԵՎ'=>'EV',
        'ա'=>'a','բ'=>'b','գ'=>'g','դ'=>'d','ե'=>'e','զ'=>'z','է'=>'e','ը'=>'y','թ'=>'t','ժ'=>'zh',
        'ի'=>'i','լ'=>'l','խ'=>'kh','ծ'=>'ts','կ'=>'k','հ'=>'h','ձ'=>'dz','ղ'=>'gh','ճ'=>'ch','մ'=>'m',
        'յ'=>'y','ն'=>'n','շ'=>'sh','ո'=>'o','չ'=>'ch','պ'=>'p','ջ'=>'j','ռ'=>'r','ս'=>'s','վ'=>'v',
        'տ'=>'t','ր'=>'r','ց'=>'ts','ւ'=>'u','փ'=>'p','ք'=>'q','օ'=>'o','ֆ'=>'f',
        'ու'=>'u','Ու'=>'U','ՈՒ'=>'U',
    ];
    $out = strtr($text, $map);
    $out = preg_replace('/\s+/u', ' ', trim($out));
    return $out;
}

function wp_lyrics_clean_import_title(string $raw): string {
    $t = trim($raw);
    $t = preg_replace('/^\xEF\xBB\xBF/', '', $t);
    $t = preg_replace('/^title\s*:\s*/iu', '', $t);
    $t = preg_replace('/\.(pro|txt|docx|pptx|chordpro|cho|crd)$/iu', '', $t);
    $t = preg_replace('/\s*-\s*copy(\s*\(\d+\))?$/iu', '', $t);
    $t = preg_replace('/\s*\+\s*$/u', '', $t);
    $t = preg_replace('/\s+/u', ' ', trim($t));
    return $t;
}

function wp_lyrics_detect_line_lang(string $line): string {
    $t = trim($line);
    if ($t === '') return 'neutral';
    $hy = preg_match_all('/[\x{0531}-\x{0587}]/u', $t);
    $ru = preg_match_all('/[\x{0400}-\x{04FF}]/u', $t);
    $en = preg_match_all('/[A-Za-z]/', $t);
    if ($hy === 0 && $ru === 0 && $en === 0) return 'neutral';
    if ($hy >= $ru && $hy >= $en && $hy > 0) return 'hy';
    if ($ru >= $hy && $ru >= $en && $ru > 0) return 'ru';
    return 'en';
}

function wp_lyrics_collapse_blank_lines(array $lines): string {
    // Trim leading/trailing empty lines first
    $trimmed = array_map(fn($l) => rtrim((string)$l), $lines);
    while (!empty($trimmed) && trim($trimmed[0]) === '') array_shift($trimmed);
    while (!empty($trimmed) && trim($trimmed[count($trimmed) - 1]) === '') array_pop($trimmed);
    if (empty($trimmed)) return '';

    // Detect ProPresenter-style double-spaced files (single blank line after almost every line)
    $nonEmptyCount = 0;
    $singleGapCount = 0;
    $consecutiveNonEmpty = 0;
    $n = count($trimmed);
    for ($i = 0; $i < $n; $i++) {
        if (trim($trimmed[$i]) !== '') {
            $nonEmptyCount++;
            if ($i + 1 < $n && trim($trimmed[$i + 1]) !== '') {
                $consecutiveNonEmpty++;
            } elseif ($i + 2 < $n && trim($trimmed[$i + 1]) === '' && trim($trimmed[$i + 2]) !== '') {
                $singleGapCount++;
            }
        }
    }

    $isDoubleSpaced = ($nonEmptyCount >= 3 && $consecutiveNonEmpty <= 1 && ($singleGapCount / max(1, $nonEmptyCount - 1)) >= 0.7);

    $out = [];
    $blankRun = 0;
    foreach ($trimmed as $l) {
        if (trim($l) === '') {
            $blankRun++;
            continue;
        }
        if (!empty($out)) {
            if ($isDoubleSpaced) {
                // Single blank line was just ProPresenter slide spacing -> remove it;
                // 2+ blank lines represent a real stanza break -> keep 1 blank line.
                if ($blankRun >= 2) {
                    $out[] = '';
                }
            } else {
                if ($blankRun >= 1) {
                    $out[] = '';
                }
            }
        }
        $out[] = $l;
        $blankRun = 0;
    }
    return trim(implode("\n", $out));
}

function wp_lyrics_analyze_bilingual(array $lyricLines): array {
    $hyLines = [];
    $enLines = [];
    $ruLines = [];
    $otherLines = [];
    $rawLines = [];

    $hyCount = 0;
    $enCount = 0;
    $ruCount = 0;

    foreach ($lyricLines as $line) {
        $trimmed = trim($line);
        $rawLines[] = $trimmed;
        if ($trimmed === '') {
            continue;
        }
        $lang = wp_lyrics_detect_line_lang($trimmed);
        if ($lang === 'hy') {
            $hyLines[] = $trimmed;
            $hyCount++;
        } elseif ($lang === 'ru') {
            $ruLines[] = $trimmed;
            $otherLines[] = $trimmed;
            $ruCount++;
        } elseif ($lang === 'en') {
            $enLines[] = $trimmed;
            $otherLines[] = $trimmed;
            $enCount++;
        } else {
            // Neutral (section markers like [Chorus], numbers, punctuation)
            if ($hyCount > 0) $hyLines[] = $trimmed;
            if ($enCount > 0 || $ruCount > 0) $otherLines[] = $trimmed;
        }
    }

    $otherCount = $enCount + $ruCount;
    $hasHy = $hyCount > 0;
    $hasOther = $otherCount > 0;
    $isBilingual = $hasHy && $hasOther;
    $otherLang = $ruCount > $enCount ? 'ru' : ($enCount > 0 ? 'en' : '');
    $primaryLang = $hyCount >= $otherCount ? ($hasHy ? 'hy' : ($otherLang ?: 'hy')) : ($otherLang ?: 'en');

    $lyricsHy = trim(implode("\n", $hyLines));
    $lyricsOther = trim(implode("\n", $otherLines));
    $lyricsRaw = wp_lyrics_collapse_blank_lines($rawLines);

    $lyricsBoth = $lyricsRaw;
    if ($isBilingual) {
        $otherLabel = $otherLang === 'ru' ? '--- Русский ---' : '--- English ---';
        $lyricsBoth = $lyricsHy . "\n\n" . $otherLabel . "\n" . $lyricsOther;
    }

    return [
        'lyrics_hy' => $lyricsHy,
        'lyrics_other' => $lyricsOther,
        'lyrics_both' => $lyricsBoth,
        'lyrics_raw' => $lyricsRaw,
        'is_bilingual' => $isBilingual,
        'has_hy' => $hasHy,
        'has_other' => $hasOther,
        'other_lang' => $otherLang,
        'primary_lang' => $primaryLang,
        'hy_lines' => $hyCount,
        'other_lines' => $otherCount,
    ];
}

function wp_lyrics_parse_text_content(string $content, string $fileName): array {
    $content = preg_replace('/^\xEF\xBB\xBF/', '', $content);
    $content = str_replace(["\r\n", "\r"], "\n", $content);
    $baseTitle = wp_lyrics_clean_import_title(pathinfo($fileName, PATHINFO_FILENAME));

    $chunks = preg_split('/\n\s*[-=]{3,}\s*\n/', $content);
    if (count($chunks) <= 1) {
        $chunks = preg_split('/(?=\{title\s*:)/i', $content);
    }

    $results = [];
    foreach ($chunks as $chunk) {
        $chunk = trim($chunk);
        if ($chunk === '') continue;

        $songTitle = '';
        $songArtist = '';
        $songLyrics = [];
        $songChords = [];

        $lines = explode("\n", $chunk);
        foreach ($lines as $idx => $line) {
            $trimmed = trim($line);
            if (preg_match('/\{title\s*:\s*([^}]+)\}/i', $trimmed, $m)) {
                $songTitle = wp_lyrics_clean_import_title($m[1]);
                continue;
            }
            if (preg_match('/\{artist\s*:\s*([^}]+)\}/i', $trimmed, $m)) {
                $songArtist = trim($m[1]);
                continue;
            }
            // ProPresenter header: "Title: Աբբա.pro" at the start of file
            if ($idx <= 2 && $songTitle === '' && preg_match('/^title\s*:\s*(.+)$/iu', $trimmed, $m)) {
                $songTitle = wp_lyrics_clean_import_title($m[1]);
                continue;
            }
            if ($trimmed !== '' && preg_match('/^(\s*[A-G][#b]?(?:m|maj|min|dim|aug|sus\d?|7|9|add\d?)?(?:\/[A-G][#b]?)?\s*)+$/', $trimmed)) {
                $songChords[] = $line;
            } else {
                $songLyrics[] = $line;
            }
        }

        if ($songTitle === '') {
            $songTitle = $baseTitle;
        }

        $analysis = wp_lyrics_analyze_bilingual($songLyrics);
        if ($analysis['lyrics_raw'] === '' && empty($songChords)) continue;

        $isTemplate = (mb_strtolower($songTitle) === 'template' || stripos($analysis['lyrics_raw'], 'English/Russian text here') !== false);

        $results[] = [
            'title' => $songTitle,
            'artist' => $songArtist,
            'lyrics' => $analysis['is_bilingual'] ? $analysis['lyrics_hy'] : $analysis['lyrics_raw'],
            'chords' => trim(implode("\n", $songChords)),
            'source_file' => $fileName,
            'is_template' => $isTemplate,
            'analysis' => $analysis,
        ];
    }
    return $results;
}

function wp_lyrics_parse_single_file(string $fileName, string $tmpPath): array {
    $ext = strtolower(pathinfo($fileName, PATHINFO_EXTENSION));
    $extractedSongs = [];

    // 0. ZIP archive containing multiple songs
    if ($ext === 'zip') {
        if (!class_exists('ZipArchive')) return [];
        $zip = new ZipArchive();
        if ($zip->open($tmpPath) === true) {
            for ($i = 0; $i < $zip->numFiles; $i++) {
                $entryName = $zip->getNameIndex($i);
                if (!$entryName || substr($entryName, -1) === '/') continue;
                if (strpos($entryName, '__MACOSX/') !== false) continue;
                $base = basename($entryName);
                if ($base === '' || $base[0] === '.') continue;
                $innerExt = strtolower(pathinfo($base, PATHINFO_EXTENSION));
                if (!in_array($innerExt, ['txt', 'chordpro', 'cho', 'crd'], true)) continue;
                $content = $zip->getFromIndex($i);
                if ($content !== false && $content !== '') {
                    foreach (wp_lyrics_parse_text_content($content, $base) as $s) {
                        $extractedSongs[] = $s;
                    }
                }
            }
            $zip->close();
        }
        return $extractedSongs;
    }

    // 1. PPTX Parsing
    if ($ext === 'pptx') {
        if (!class_exists('ZipArchive')) return [];
        $zip = new ZipArchive();
        if ($zip->open($tmpPath) === true) {
            $slidesText = [];
            for ($i = 1; $i <= 500; $i++) {
                $slideXml = $zip->getFromName("ppt/slides/slide{$i}.xml");
                if ($slideXml === false) continue;
                if (preg_match_all('/<a:t(?:\s[^>]*)?>(.*?)<\/a:t>/is', $slideXml, $matches)) {
                    $slideParts = [];
                    foreach ($matches[1] as $t) {
                        $decoded = html_entity_decode(trim($t), ENT_QUOTES | ENT_XML1, 'UTF-8');
                        if ($decoded !== '') $slideParts[] = $decoded;
                    }
                    if (!empty($slideParts)) $slidesText[] = implode("\n", $slideParts);
                }
            }
            $zip->close();
            if (!empty($slidesText)) {
                $baseTitle = wp_lyrics_clean_import_title(pathinfo($fileName, PATHINFO_FILENAME));
                $firstSlide = $slidesText[0];
                $titleCandidate = (mb_strlen($firstSlide) < 60 && count(explode("\n", $firstSlide)) <= 2) ? wp_lyrics_clean_import_title($firstSlide) : $baseTitle;
                $fullLyrics = implode("\n\n", array_slice($slidesText, ($titleCandidate === wp_lyrics_clean_import_title($firstSlide) ? 1 : 0)));
                $analysis = wp_lyrics_analyze_bilingual(explode("\n", $fullLyrics));
                $extractedSongs[] = [
                    'title' => $titleCandidate,
                    'artist' => '',
                    'lyrics' => $analysis['is_bilingual'] ? $analysis['lyrics_hy'] : $analysis['lyrics_raw'],
                    'chords' => '',
                    'source_file' => $fileName,
                    'is_template' => false,
                    'analysis' => $analysis,
                ];
            }
        }
        return $extractedSongs;
    }

    // 2. DOCX Parsing
    if ($ext === 'docx') {
        if (!class_exists('ZipArchive')) return [];
        $zip = new ZipArchive();
        if ($zip->open($tmpPath) === true) {
            $docXml = $zip->getFromName('word/document.xml');
            $zip->close();
            if ($docXml && preg_match_all('/<w:p(?:\s[^>]*)?>(.*?)<\/w:p>/is', $docXml, $pMatches)) {
                $paragraphs = [];
                foreach ($pMatches[1] as $pXml) {
                    if (preg_match_all('/<w:t(?:\s[^>]*)?>(.*?)<\/w:t>/is', $pXml, $tMatches)) {
                        $pText = implode('', array_map(fn($t) => html_entity_decode($t, ENT_QUOTES | ENT_XML1, 'UTF-8'), $tMatches[1]));
                        $paragraphs[] = trim($pText);
                    } else {
                        $paragraphs[] = '';
                    }
                }
                $baseTitle = wp_lyrics_clean_import_title(pathinfo($fileName, PATHINFO_FILENAME));
                $firstNonEmpty = '';
                foreach ($paragraphs as $p) {
                    if ($p !== '') { $firstNonEmpty = $p; break; }
                }
                $titleCandidate = (mb_strlen($firstNonEmpty) < 60) ? wp_lyrics_clean_import_title($firstNonEmpty) : $baseTitle;
                $analysis = wp_lyrics_analyze_bilingual($paragraphs);
                $extractedSongs[] = [
                    'title' => $titleCandidate,
                    'artist' => '',
                    'lyrics' => $analysis['is_bilingual'] ? $analysis['lyrics_hy'] : $analysis['lyrics_raw'],
                    'chords' => '',
                    'source_file' => $fileName,
                    'is_template' => false,
                    'analysis' => $analysis,
                ];
            }
        }
        return $extractedSongs;
    }

    // 3. TXT / ChordPro Parsing
    $content = @file_get_contents($tmpPath);
    if ($content !== false && $content !== '') {
        return wp_lyrics_parse_text_content($content, $fileName);
    }
    return [];
}

// =========================================================================
// ACTION: parse_file_import (PPTX, DOCX, TXT, ChordPro, ZIP, Multi-file)
// =========================================================================
if ($action === 'parse_file_import') {
    $uploadedFiles = [];

    if (!empty($_FILES['files']['name']) && is_array($_FILES['files']['name'])) {
        $count = count($_FILES['files']['name']);
        for ($i = 0; $i < $count; $i++) {
            $tmp = (string)($_FILES['files']['tmp_name'][$i] ?? '');
            $name = (string)($_FILES['files']['name'][$i] ?? '');
            if ($tmp !== '' && is_uploaded_file($tmp)) {
                $uploadedFiles[] = ['name' => $name, 'tmp' => $tmp];
            }
        }
    } elseif (!empty($_FILES['file']['tmp_name']) && is_uploaded_file($_FILES['file']['tmp_name'])) {
        $uploadedFiles[] = [
            'name' => (string)($_FILES['file']['name'] ?? 'file'),
            'tmp' => (string)$_FILES['file']['tmp_name'],
        ];
    }

    if (empty($uploadedFiles)) {
        wp_lyrics_out(['ok' => false, 'error' => 'Ֆայլ չի ընտրվել'], 400);
    }

    $extractedSongs = [];
    foreach ($uploadedFiles as $uf) {
        foreach (wp_lyrics_parse_single_file($uf['name'], $uf['tmp']) as $s) {
            $extractedSongs[] = $s;
        }
    }

    if (empty($extractedSongs)) {
        wp_lyrics_out(['ok' => false, 'error' => 'Ֆայլերից երգերի տեքստ չգտնվեց'], 400);
    }

    $norm = function(string $s): string {
        $s = mb_strtolower(trim($s));
        $s = preg_replace('/[^\p{L}\p{N}]+/u', '', $s);
        return $s;
    };

    $pdo = wp_runtime_open_pdo();
    $stmt = $pdo->query("SELECT id, title, title_hy, title_lat, title_en, title_ru, artist, lyrics, chords FROM songs");
    $dbSongs = $stmt ? $stmt->fetchAll(PDO::FETCH_ASSOC) : [];

    // Pre-normalize DB titles for fast matching across 350+ files
    $dbNormIndex = [];
    foreach ($dbSongs as $db) {
        $cands = array_filter(array_unique([
            $norm($db['title'] ?? ''),
            $norm($db['title_hy'] ?? ''),
            $norm($db['title_lat'] ?? ''),
            $norm($db['title_ru'] ?? ''),
            $norm($db['title_en'] ?? ''),
        ]));
        $dbNormIndex[] = ['db' => $db, 'cands' => $cands];
    }

    $matchedResults = [];
    foreach ($extractedSongs as $es) {
        $eNorm = $norm($es['title']);
        $eLatNorm = $norm(wp_lyrics_translit_hy_to_lat($es['title']));
        $bestMatch = null;

        if ($eNorm !== '' && mb_strlen($eNorm) >= 3) {
            // Exact match pass first
            foreach ($dbNormIndex as $entry) {
                foreach ($entry['cands'] as $cand) {
                    if ($cand === $eNorm || ($eLatNorm !== '' && $cand === $eLatNorm)) {
                        $bestMatch = $entry['db'];
                        break 2;
                    }
                }
            }
            // Substring fallback only for longer titles (>= 6 chars)
            if (!$bestMatch && mb_strlen($eNorm) >= 6) {
                foreach ($dbNormIndex as $entry) {
                    foreach ($entry['cands'] as $cand) {
                        if (mb_strlen($cand) >= 6 && (str_contains($cand, $eNorm) || str_contains($eNorm, $cand))) {
                            $bestMatch = $entry['db'];
                            break 2;
                        }
                    }
                }
            }
        }

        $analysis = $es['analysis'] ?? [];
        $titleLang = wp_lyrics_detect_line_lang($es['title']);
        $titleLat = ($titleLang === 'hy') ? wp_lyrics_translit_hy_to_lat($es['title']) : '';

        $dbLyricsTrim = $bestMatch ? trim((string)($bestMatch['lyrics'] ?? '')) : '';
        $normBody = function(string $s): string {
            return trim(preg_replace('/\s+/u', ' ', str_replace(["\r\n", "\r"], "\n", $s)));
        };
        $lyricsMatchesImport = false;
        if ($dbLyricsTrim !== '') {
            $dbBodyNorm = $normBody($dbLyricsTrim);
            foreach (['lyrics_hy', 'lyrics_other', 'lyrics_both', 'lyrics_raw'] as $lk) {
                $candBody = trim((string)($analysis[$lk] ?? ''));
                if ($candBody !== '' && $normBody($candBody) === $dbBodyNorm) {
                    $lyricsMatchesImport = true;
                    break;
                }
            }
        }

        $matchedResults[] = [
            'source_file' => $es['source_file'] ?? '',
            'extracted_title' => $es['title'],
            'title_lat' => $titleLat,
            'title_ru' => ($titleLang === 'ru') ? $es['title'] : '',
            'title_en' => ($titleLang === 'en') ? $es['title'] : '',
            'extracted_artist' => $es['artist'],
            'extracted_lyrics' => $es['lyrics'],
            'extracted_chords' => $es['chords'],
            'lyrics_hy' => $analysis['lyrics_hy'] ?? '',
            'lyrics_other' => $analysis['lyrics_other'] ?? '',
            'lyrics_both' => $analysis['lyrics_both'] ?? $es['lyrics'],
            'lyrics_raw' => $analysis['lyrics_raw'] ?? $es['lyrics'],
            'is_bilingual' => !empty($analysis['is_bilingual']),
            'has_hy' => !empty($analysis['has_hy']),
            'has_other' => !empty($analysis['has_other']),
            'other_lang' => $analysis['other_lang'] ?? '',
            'primary_lang' => $analysis['primary_lang'] ?? 'hy',
            'is_template' => !empty($es['is_template']),
            'matched_id' => $bestMatch ? (int)$bestMatch['id'] : null,
            'matched_title' => $bestMatch ? $bestMatch['title'] : null,
            'has_existing_lyrics' => $dbLyricsTrim !== '',
            'lyrics_matches_import' => $lyricsMatchesImport,
            'action' => $bestMatch ? 'update' : 'create',
        ];
    }

    wp_lyrics_out([
        'ok' => true,
        'filename' => count($uploadedFiles) === 1 ? $uploadedFiles[0]['name'] : (count($uploadedFiles) . ' ֆայլ'),
        'count' => count($matchedResults),
        'songs' => $matchedResults,
    ]);
}

// =========================================================================
// ACTION: batch_import_songs
// =========================================================================
if ($action === 'batch_import_songs') {
    $rawInput = file_get_contents('php://input');
    $data = @json_decode($rawInput, true) ?: $_POST;
    $items = is_array($data['items'] ?? null) ? $data['items'] : [];
    $importStatus = (($data['status'] ?? 'published') === 'draft') ? 'draft' : 'published';

    if (empty($items)) {
        wp_lyrics_out(['ok' => false, 'error' => 'Ներմուծման համար երգեր չեն ընտրվել'], 400);
    }

    $pdo = wp_runtime_open_pdo();
    $updatedCount = 0;
    $createdCount = 0;

    // Check available columns safely
    $cols = [];
    try {
        $colStmt = $pdo->query("SHOW COLUMNS FROM songs");
        if ($colStmt) {
            foreach ($colStmt->fetchAll(PDO::FETCH_ASSOC) as $c) {
                $cols[strtolower((string)$c['Field'])] = true;
            }
        }
    } catch (\Throwable $e) {}

    $hasStatusCol = !empty($cols['status']);
    if (!$hasStatusCol && $importStatus === 'draft') {
        try {
            $pdo->exec("ALTER TABLE songs ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'published'");
            $cols['status'] = true;
            $hasStatusCol = true;
        } catch (\Throwable $e) {}
    }

    $hasDraftLyricsCol = !empty($cols['draft_lyrics']);
    if (!$hasDraftLyricsCol && $importStatus === 'draft') {
        try {
            $pdo->exec("ALTER TABLE songs ADD COLUMN draft_lyrics MEDIUMTEXT NULL");
            $cols['draft_lyrics'] = true;
            $hasDraftLyricsCol = true;
        } catch (\Throwable $e) {}
    }

    if ($importStatus === 'draft' && $hasDraftLyricsCol) {
        // Save imported lyrics into draft_lyrics ONLY — never publish onto live song until reviewed!
        $updateSets = ["draft_lyrics = ?"];
        if (!empty($cols['updated_at'])) {
            $updateSets[] = "updated_at = NOW()";
        }
        $updateUsesChords = false;
    } else {
        $updateSets = ["lyrics = ?"];
        if ($hasDraftLyricsCol) {
            $updateSets[] = "draft_lyrics = NULL";
        }
        if (!empty($cols['chords'])) {
            $updateSets[] = "chords = CASE WHEN (chords IS NULL OR chords = '') AND ? != '' THEN ? ELSE chords END";
            $updateUsesChords = true;
        } else {
            $updateUsesChords = false;
        }
        if (!empty($cols['updated_at'])) {
            $updateSets[] = "updated_at = NOW()";
        }
    }
    $updateSql = "UPDATE songs SET " . implode(', ', $updateSets) . " WHERE id = ?";

    $insertCols = ['title'];
    if (!empty($cols['title_hy'])) $insertCols[] = 'title_hy';
    if (!empty($cols['title_lat'])) $insertCols[] = 'title_lat';
    if (!empty($cols['title_en'])) $insertCols[] = 'title_en';
    if (!empty($cols['title_ru'])) $insertCols[] = 'title_ru';
    if (!empty($cols['artist'])) $insertCols[] = 'artist';
    if (!empty($cols['song_key'])) $insertCols[] = 'song_key';
    if (!empty($cols['bpm'])) $insertCols[] = 'bpm';
    if (!empty($cols['tags'])) $insertCols[] = 'tags';
    if (!empty($cols['lyrics'])) $insertCols[] = 'lyrics';
    if (!empty($cols['chords'])) $insertCols[] = 'chords';
    if ($hasStatusCol) $insertCols[] = 'status';

    $placeholders = array_fill(0, count($insertCols), '?');
    $sqlCols = $insertCols;
    if (!empty($cols['created_at'])) {
        $sqlCols[] = 'created_at';
        $placeholders[] = 'NOW()';
    }
    if (!empty($cols['updated_at'])) {
        $sqlCols[] = 'updated_at';
        $placeholders[] = 'NOW()';
    }
    $insertSql = "INSERT INTO songs (" . implode(', ', $sqlCols) . ") VALUES (" . implode(', ', $placeholders) . ")";

    try {
        $updateStmt = $pdo->prepare($updateSql);
        $insertStmt = $pdo->prepare($insertSql);

        foreach ($items as $item) {
            $act = $item['action'] ?? 'create';
            $songId = (int)($item['matched_id'] ?? 0);
            $title = trim((string)($item['extracted_title'] ?? ''));
            $titleLat = trim((string)($item['title_lat'] ?? ''));
            if ($titleLat === '' && $title !== '' && wp_lyrics_detect_line_lang($title) === 'hy') {
                $titleLat = wp_lyrics_translit_hy_to_lat($title);
            }
            $titleEn = trim((string)($item['title_en'] ?? ''));
            $titleRu = trim((string)($item['title_ru'] ?? ''));
            $artist = trim((string)($item['extracted_artist'] ?? ''));
            $lyrics = trim((string)($item['extracted_lyrics'] ?? ''));
            $chords = trim((string)($item['extracted_chords'] ?? ''));

            if ($act === 'update' && $songId > 0 && $lyrics !== '') {
                $uParams = [$lyrics];
                if ($updateUsesChords) {
                    $uParams[] = $chords;
                    $uParams[] = $chords;
                }
                $uParams[] = $songId;
                $updateStmt->execute($uParams);
                $updatedCount++;
            } elseif ($act === 'create' && $title !== '') {
                $valMap = [
                    'title' => $title,
                    'title_hy' => $title,
                    'title_lat' => $titleLat,
                    'title_en' => $titleEn,
                    'title_ru' => $titleRu,
                    'artist' => $artist,
                    'song_key' => '',
                    'bpm' => 0,
                    'tags' => '',
                    'lyrics' => $lyrics,
                    'chords' => $chords,
                    'status' => $importStatus,
                ];
                $iParams = [];
                foreach ($insertCols as $cName) {
                    $iParams[] = $valMap[$cName] ?? '';
                }
                $insertStmt->execute($iParams);
                $createdCount++;
            }
        }
    } catch (\Throwable $e) {
        wp_lyrics_out(['ok' => false, 'error' => 'DB սխալ՝ ' . $e->getMessage()], 500);
    }

    wp_lyrics_out([
        'ok' => true,
        'updated_count' => $updatedCount,
        'created_count' => $createdCount,
        'total' => $updatedCount + $createdCount,
        'status' => $importStatus,
    ]);
}

// =========================================================================
// ACTION: move_lyrics_to_draft (move live lyrics -> draft_lyrics, clear live)
// =========================================================================
if ($action === 'move_lyrics_to_draft') {
    $rawInput = file_get_contents('php://input');
    $data = @json_decode($rawInput, true) ?: $_POST;
    $ids = array_values(array_unique(array_filter(array_map('intval', is_array($data['ids'] ?? null) ? $data['ids'] : []), fn($v) => $v > 0)));

    if (empty($ids)) {
        wp_lyrics_out(['ok' => false, 'error' => 'Երգեր չեն ընտրվել'], 400);
    }

    $pdo = wp_runtime_open_pdo();
    try {
        $cols = [];
        $colStmt = $pdo->query("SHOW COLUMNS FROM songs");
        if ($colStmt) {
            foreach ($colStmt->fetchAll(PDO::FETCH_ASSOC) as $c) {
                $cols[strtolower((string)($c['Field'] ?? ''))] = true;
            }
            $colStmt->closeCursor();
        }
        if (empty($cols['draft_lyrics'])) {
            try {
                $pdo->exec("ALTER TABLE songs ADD COLUMN draft_lyrics MEDIUMTEXT NULL");
            } catch (\Throwable $alterErr) {
                // Ignore if column already exists concurrently
            }
        }
        $stmt = $pdo->prepare("UPDATE songs SET draft_lyrics = lyrics, lyrics = '' WHERE id = ? AND TRIM(COALESCE(lyrics, '')) != ''");
        $moved = 0;
        foreach ($ids as $sid) {
            $stmt->execute([$sid]);
            $moved += $stmt->rowCount();
        }
        wp_lyrics_out(['ok' => true, 'moved_count' => $moved]);
    } catch (\Throwable $e) {
        wp_lyrics_out(['ok' => false, 'error' => 'DB սխալ՝ ' . $e->getMessage()], 500);
    }
}

// =========================================================================
// Built-in Music Theory Harmony & Chord Engine (Fallback when AI Key absent)
// =========================================================================
function wp_music_diatonic_palette(string $key): array {
    $palettes = [
        'C'  => ['I' => 'C',  'ii' => 'Dm',  'iii' => 'Em',  'IV' => 'F',  'V' => 'G',  'vi' => 'Am',  'slash' => 'C/E'],
        'C#' => ['I' => 'C#', 'ii' => 'D#m', 'iii' => 'E#m', 'IV' => 'F#', 'V' => 'G#', 'vi' => 'A#m', 'slash' => 'C#/F'],
        'D'  => ['I' => 'D',  'ii' => 'Em',  'iii' => 'F#m', 'IV' => 'G',  'V' => 'A',  'vi' => 'Bm',  'slash' => 'D/F#'],
        'Eb' => ['I' => 'Eb', 'ii' => 'Fm',  'iii' => 'Gm',  'IV' => 'Ab', 'V' => 'Bb', 'vi' => 'Cm',  'slash' => 'Eb/G'],
        'E'  => ['I' => 'E',  'ii' => 'F#m', 'iii' => 'G#m', 'IV' => 'A',  'V' => 'B',  'vi' => 'C#m', 'slash' => 'E/G#'],
        'F'  => ['I' => 'F',  'ii' => 'Gm',  'iii' => 'Am',  'IV' => 'Bb', 'V' => 'C',  'vi' => 'Dm',  'slash' => 'F/A'],
        'F#' => ['I' => 'F#', 'ii' => 'G#m', 'iii' => 'A#m', 'IV' => 'B',  'V' => 'C#', 'vi' => 'D#m', 'slash' => 'F#/A#'],
        'G'  => ['I' => 'G',  'ii' => 'Am',  'iii' => 'Bm',  'IV' => 'C',  'V' => 'D',  'vi' => 'Em',  'slash' => 'G/B'],
        'Ab' => ['I' => 'Ab', 'ii' => 'Bbm', 'iii' => 'Cm',  'IV' => 'Db', 'V' => 'Eb', 'vi' => 'Fm',  'slash' => 'Ab/C'],
        'A'  => ['I' => 'A',  'ii' => 'Bm',  'iii' => 'C#m', 'IV' => 'D',  'V' => 'E',  'vi' => 'F#m', 'slash' => 'A/C#'],
        'Bb' => ['I' => 'Bb', 'ii' => 'Cm',  'iii' => 'Dm',  'IV' => 'Eb', 'V' => 'F',  'vi' => 'Gm',  'slash' => 'Bb/D'],
        'B'  => ['I' => 'B',  'ii' => 'C#m', 'iii' => 'D#m', 'IV' => 'E',  'V' => 'F#', 'vi' => 'G#m', 'slash' => 'B/D#'],
        'Am' => ['I' => 'Am', 'ii' => 'Dm',  'iii' => 'Em',  'IV' => 'F',  'V' => 'G',  'vi' => 'C',   'slash' => 'G/B'],
        'Em' => ['I' => 'Em', 'ii' => 'Am',  'iii' => 'Bm',  'IV' => 'C',  'V' => 'D',  'vi' => 'G',   'slash' => 'D/F#'],
        'Dm' => ['I' => 'Dm', 'ii' => 'Gm',  'iii' => 'Am',  'IV' => 'Bb', 'V' => 'C',  'vi' => 'F',   'slash' => 'C/E'],
    ];
    return $palettes[$key] ?? $palettes['C'];
}

function wp_fallback_generate_chords(string $lyrics, string $key = 'C'): string {
    $p = wp_music_diatonic_palette($key);
    $isMinor = str_ends_with($key, 'm');

    $versePatterns = $isMinor
        ? [
            [$p['I'], $p['IV']],
            [$p['vi'], $p['V']],
            [$p['I'], $p['ii']],
            [$p['IV'], $p['V'], $p['I']],
        ]
        : [
            [$p['I'], $p['V']],
            [$p['vi'], $p['IV']],
            [$p['I'], $p['IV']],
            [$p['ii'], $p['V'], $p['I']],
        ];

    $chorusPatterns = $isMinor
        ? [
            [$p['IV'], $p['V']],
            [$p['vi'], $p['I']],
            [$p['IV'], $p['V']],
            [$p['I'], $p['slash'], $p['I']],
        ]
        : [
            [$p['IV'], $p['I']],
            [$p['V'], $p['vi']],
            [$p['IV'], $p['V']],
            [$p['I'], $p['slash'], $p['I']],
        ];

    $bridgePatterns = [
        [$p['IV'], $p['V']],
        [$p['vi'], $p['iii']],
        [$p['IV'], $p['ii']],
        [$p['V'], $p['I']],
    ];

    $lines = preg_split('/\r\n|\r|\n/', trim($lyrics));
    $out = [];
    $currentSection = 'verse';
    $lineIdx = 0;

    foreach ($lines as $line) {
        $trimmed = trim($line);
        if ($trimmed === '') {
            $out[] = '';
            $lineIdx = 0;
            continue;
        }
        // Check if line is already a pure chord line -> skip so we don't duplicate
        if (preg_match('/^([A-G][#b]?(?:m|maj|min|dim|aug|sus\d?|add\d?|\d)*(?:\/[A-G][#b]?)?\s*)+$/', $trimmed)) {
            continue;
        }
        // Check section header
        if (preg_match('/^\[(.*?)\]$/u', $trimmed, $m) || preg_match('/^(Տուն|Կրկներգ|Կամուրջ|Verse|Chorus|Bridge|Припев|Куплет)/iu', $trimmed)) {
            $secLower = mb_strtolower($trimmed);
            if (str_contains($secLower, 'կրկն') || str_contains($secLower, 'chorus') || str_contains($secLower, 'припев')) {
                $currentSection = 'chorus';
            } elseif (str_contains($secLower, 'կամուրջ') || str_contains($secLower, 'bridge') || str_contains($secLower, 'мост')) {
                $currentSection = 'bridge';
            } else {
                $currentSection = 'verse';
            }
            $out[] = str_starts_with($trimmed, '[') ? $trimmed : "[{$trimmed}]";
            $lineIdx = 0;
            continue;
        }

        // Strip inline [Am] chords if present
        $cleanLyric = trim(preg_replace('/\[[A-G][#b]?[^\]]*\]/', '', $trimmed));
        $patterns = $currentSection === 'chorus' ? $chorusPatterns : ($currentSection === 'bridge' ? $bridgePatterns : $versePatterns);
        $chordGroup = $patterns[$lineIdx % count($patterns)];

        $len = mb_strlen($cleanLyric);
        if (count($chordGroup) === 2) {
            $pad = max(6, (int)floor($len * 0.52));
            $chordLine = str_pad($chordGroup[0], $pad, ' ') . $chordGroup[1];
        } elseif (count($chordGroup) >= 3) {
            $pad1 = max(5, (int)floor($len * 0.35));
            $pad2 = max(5, (int)floor($len * 0.35));
            $chordLine = str_pad($chordGroup[0], $pad1, ' ') . str_pad($chordGroup[1], $pad2, ' ') . $chordGroup[2];
        } else {
            $chordLine = $chordGroup[0];
        }

        $out[] = rtrim($chordLine);
        $out[] = $cleanLyric;
        $lineIdx++;
    }

    return implode("\n", $out);
}

function wp_fallback_stylize_chords(string $text, string $style = 'enhance'): string {
    // If input has no chords at all, generate chords in C first and then stylize
    $hasChords = (bool)preg_match('/(?:^|\s|\[)([A-G][#b]?(?:m|maj|min|dim|aug|sus\d?|add\d?|\d)*(?:\/[A-G][#b]?)?)(?=\s|$|\])/m', $text);
    if (!$hasChords) {
        $text = wp_fallback_generate_chords($text, 'G');
    }

    $enhanceMap = [
        'C'   => 'Cadd9',
        'D'   => 'Dsus2',
        'E'   => 'Esus4',
        'F'   => 'Fmaj7',
        'G'   => 'Gsus4',
        'A'   => 'Asus2',
        'B'   => 'Bsus4',
        'Am'  => 'Am7',
        'Bm'  => 'Bm7',
        'Cm'  => 'Cm7',
        'Dm'  => 'Dm7',
        'Em'  => 'Em7',
        'Fm'  => 'Fm7',
        'Gm'  => 'Gm7',
        'F#m' => 'F#m7',
        'C#m' => 'C#m7',
    ];

    $lines = preg_split('/\r\n|\r|\n/', $text);
    $out = [];

    foreach ($lines as $line) {
        $trimmed = trim($line);
        $isChordLine = $trimmed !== '' && !str_starts_with($trimmed, '[') &&
            preg_match('/^(\s*[A-G][#b]?(?:m|maj|min|dim|aug|sus\d?|add\d?|\d)*(?:\/[A-G][#b]?)?\s*)+$/', $trimmed);

        if ($isChordLine) {
            $transformed = preg_replace_callback(
                '/\b([A-G][#b]?)(m|maj\d*|min\d*|dim\d*|aug\d*|sus\d*|add\d*|\d+)*(\/[A-G][#b]?)?(?=\s|$)/',
                function ($m) use ($style, $enhanceMap) {
                    $root = $m[1];
                    $ext = $m[2] ?? '';
                    $slash = $m[3] ?? '';
                    if ($style === 'simplify') {
                        $isMin = str_starts_with($ext, 'm') && !str_starts_with($ext, 'maj');
                        return $root . ($isMin ? 'm' : '');
                    } else {
                        $base = $root . $ext;
                        if ($slash !== '') return $base . $slash;
                        return $enhanceMap[$base] ?? ($ext === '' ? $root . 'add9' : $base);
                    }
                },
                $line
            );
            $out[] = $transformed;
        } else {
            // Also transform inline bracketed chords like [Am7] or [C] if present
            $transformedInline = preg_replace_callback(
                '/\[([A-G][#b]?)(m|maj\d*|min\d*|dim\d*|aug\d*|sus\d*|add\d*|\d+)*(\/[A-G][#b]?)?\]/',
                function ($m) use ($style, $enhanceMap) {
                    $root = $m[1];
                    $ext = $m[2] ?? '';
                    $slash = $m[3] ?? '';
                    if ($style === 'simplify') {
                        $isMin = str_starts_with($ext, 'm') && !str_starts_with($ext, 'maj');
                        return '[' . $root . ($isMin ? 'm' : '') . ']';
                    } else {
                        $base = $root . $ext;
                        if ($slash !== '') return '[' . $base . $slash . ']';
                        return '[' . ($enhanceMap[$base] ?? $base) . ']';
                    }
                },
                $line
            );
            $out[] = $transformedInline;
        }
    }

    return implode("\n", $out);
}

function wp_fallback_poetic_structure(string $lyrics): string {
    // Strip pure chord lines and inline chords first
    $lines = preg_split('/\r\n|\r|\n/', trim($lyrics));
    $cleanLines = [];
    foreach ($lines as $line) {
        $t = trim($line);
        if ($t !== '' && !str_starts_with($t, '[') && preg_match('/^(\s*[A-G][#b]?(?:m|maj|min|dim|aug|sus\d?|add\d?|\d)*(?:\/[A-G][#b]?)?\s*)+$/', $t)) {
            continue;
        }
        $cleanLines[] = preg_replace('/\[([A-G][#b]?[^\]]*)\]/', '', $line);
    }
    $joined = trim(implode("\n", $cleanLines));

    // Common English/Russian worship phrase dictionary for poetic Armenian adaptation
    $dict = [
        '/\bhallelujah\b/iu' => 'Ալելուիա',
        '/\bholy spirit\b/iu' => 'Սուրբ Հոգի',
        '/\bholy\b/iu' => 'Սուրբ ես',
        '/\blord\b/iu' => 'Տեր',
        '/\bjesus\b/iu' => 'Հիսուս',
        '/\bsavior\b/iu' => 'Փրկիչ',
        '/\bworthy\b/iu' => 'Արժանի ես',
        '/\bglory\b/iu' => 'Փառք',
        '/\bforever\b/iu' => 'Հավիտյան',
        '/\bpraise\b/iu' => 'Փառաբանենք',
        '/\bworship\b/iu' => 'Երկրպագենք',
        '/\bking of kings\b/iu' => 'Թագավորների Թագավոր',
        '/\blamb of god\b/iu' => 'Աստծո Գառ',
        '/\bgrace\b/iu' => 'Շնորհք',
        '/\bmercy\b/iu' => 'Ողորմություն',
        '/\bալլելուիա\b/iu' => 'Ալելուիա',
        '/\[verse\s*(\d*)\]/iu' => '[Տուն $1]',
        '/\[chorus\]/iu' => '[Կրկներգ]',
        '/\[bridge\]/iu' => '[Կամուրջ]',
        '/\[outro\]/iu' => '[Վերջաբան]',
        '/\[intro\]/iu' => '[Նախաբան]',
        '/\[куплет\s*(\d*)\]/iu' => '[Տուն $1]',
        '/\[припев\]/iu' => '[Կրկներգ]',
        '/\[мост\]/iu' => '[Կամուրջ]',
    ];

    foreach ($dict as $pattern => $rep) {
        $joined = preg_replace($pattern, $rep, $joined);
    }

    // Ensure stanzas have clean Armenian headers if missing
    $stanzas = preg_split('/\n\s*\n+/', trim($joined));
    $formatted = [];
    $verseNum = 1;
    foreach ($stanzas as $idx => $stanza) {
        $stanza = trim($stanza);
        if ($stanza === '') continue;
        if (preg_match('/^\[.*?\]/u', $stanza)) {
            $formatted[] = $stanza;
        } else {
            if ($idx === 1 && count($stanzas) >= 2) {
                $formatted[] = "[Կրկներգ]\n" . $stanza;
            } elseif ($idx === 3 && count($stanzas) >= 4) {
                $formatted[] = "[Կամուրջ]\n" . $stanza;
            } else {
                $formatted[] = "[Տուն {$verseNum}]\n" . $stanza;
                $verseNum++;
            }
        }
    }

    return implode("\n\n", $formatted);
}

// =========================================================================
// ACTION: generate_chords_for_lyrics
// =========================================================================
if ($action === 'generate_chords_for_lyrics') {
    $rawInput = file_get_contents('php://input');
    $data = @json_decode($rawInput, true) ?: $_POST;

    $lyrics = trim((string)($data['lyrics'] ?? ''));
    $title = trim((string)($data['title'] ?? ''));
    $key = trim((string)($data['key'] ?? 'C'));

    if ($lyrics === '') {
        wp_lyrics_out(['ok' => false, 'error' => 'Տեքստը դատարկ է։'], 400);
    }

    $cfg = wp_lyrics_get_config();
    $provider = $cfg['provider'] ?? 'gemini';
    $hasKey = ($provider === 'openai' && !empty($cfg['openai_api_key'])) ||
              ($provider === 'gemini' && !empty($cfg['gemini_api_key']));

    if (!$hasKey) {
        $sheet = wp_fallback_generate_chords($lyrics, $key);
        wp_lyrics_out([
            'ok' => true,
            'engine' => 'harmony_engine',
            'data' => [
                'key' => $key,
                'chords_sheet' => $sheet,
            ],
        ]);
    }

    $prompt = "You are an expert worship musician and music director.
Given these worship song lyrics, generate a beautiful, accurate, and harmonically sound chord progression in the key of {$key}.
Song Title: {$title}

OUTPUT FORMAT:
Generate the song with chords placed directly above the words where harmonic changes occur.
Keep section headers like [Verse 1], [Chorus], [Bridge], [Outro] or [Տուն 1], [Կրկներգ], [Կամուրջ].
Use standard musical chords (e.g. C, G, Am, F, Dm, Em, C/E, G/B, D/F#).

Return ONLY a JSON object:
{
  \"key\": \"{$key}\",
  \"chords_sheet\": \"Complete lyrics with chords aligned above words\"
}";

    try {
        if ($provider === 'openai') {
            $messages = [
                ['role' => 'system', 'content' => $prompt],
                ['role' => 'user', 'content' => $lyrics]
            ];
            $result = wp_lyrics_openai_request($cfg['openai_api_key'], $cfg['openai_model'] ?: 'gpt-4o-mini', $messages, 'json_object');
        } else {
            $contents = [
                ['role' => 'user', 'parts' => [['text' => $prompt . "\n\nLyrics:\n" . $lyrics]]]
            ];
            $genConfig = ['temperature' => 0.2, 'responseMimeType' => 'application/json'];
            $result = wp_lyrics_gemini_request($cfg['gemini_api_key'], $cfg['gemini_model'] ?: 'gemini-2.5-flash', $contents, $genConfig);
        }

        $cleanText = $result['text'];
        if (preg_match('/```(?:json)?\s*(\{.*\})\s*```/s', $cleanText, $m)) {
            $cleanText = $m[1];
        }
        $parsed = @json_decode($cleanText, true);
        wp_lyrics_out(['ok' => true, 'data' => $parsed ?: ['chords_sheet' => $cleanText]]);
    } catch (Throwable $e) {
        // Fallback to built-in harmony engine so user never gets stuck
        $sheet = wp_fallback_generate_chords($lyrics, $key);
        wp_lyrics_out([
            'ok' => true,
            'engine' => 'harmony_engine_fallback',
            'data' => [
                'key' => $key,
                'chords_sheet' => $sheet,
            ],
        ]);
    }
}

// =========================================================================
// ACTION: worship_poetic_translate (Singable translation into Armenian)
// =========================================================================
if ($action === 'worship_poetic_translate') {
    $rawInput = file_get_contents('php://input');
    $data = @json_decode($rawInput, true) ?: $_POST;

    $lyrics = trim((string)($data['lyrics'] ?? ''));
    $targetLang = trim((string)($data['target_lang'] ?? 'hy'));

    if ($lyrics === '') {
        wp_lyrics_out(['ok' => false, 'error' => 'Տեքստը դատարկ է։'], 400);
    }

    $cfg = wp_lyrics_get_config();
    $provider = $cfg['provider'] ?? 'gemini';
    $hasKey = ($provider === 'openai' && !empty($cfg['openai_api_key'])) ||
              ($provider === 'gemini' && !empty($cfg['gemini_api_key']));

    if (!$hasKey) {
        $structured = wp_fallback_poetic_structure($lyrics);
        wp_lyrics_out([
            'ok' => true,
            'engine' => 'poetic_formatter',
            'data' => [
                'translated_lyrics' => $structured,
            ],
        ]);
    }

    $prompt = "You are a Christian worship songwriter and poet specializing in singable Armenian Christian translations of worship songs (like Bethel, Hillsong, Elevation, Jesus Culture).
Translate the provided song into singable, deeply spiritual Armenian Christian lyrics:
CRITICAL REQUIREMENTS:
1. Maintain poetic meter, rhythm, and approximate syllable count per line so it can be sung naturally to the original melody!
2. Preserve Christian theological terminology (Տեր, Փրկիչ, Գառ, Սուրբ Հոգի, Խաչ, Շնորհք, Փառք).
3. Do not do a literal robot translation; craft beautiful, singable worship poetry.

Return ONLY a JSON object:
{
  \"translated_title\": \"Armenian Title\",
  \"translated_lyrics\": \"Singable poetic translation with section headers [Տուն 1], [Կրկներգ], [Կամուրջ]\"
}";

    try {
        if ($provider === 'openai') {
            $messages = [
                ['role' => 'system', 'content' => $prompt],
                ['role' => 'user', 'content' => $lyrics]
            ];
            $result = wp_lyrics_openai_request($cfg['openai_api_key'], $cfg['openai_model'] ?: 'gpt-4o-mini', $messages, 'json_object');
        } else {
            $contents = [
                ['role' => 'user', 'parts' => [['text' => $prompt . "\n\nOriginal Song:\n" . $lyrics]]]
            ];
            $genConfig = ['temperature' => 0.3, 'responseMimeType' => 'application/json'];
            $result = wp_lyrics_gemini_request($cfg['gemini_api_key'], $cfg['gemini_model'] ?: 'gemini-2.5-flash', $contents, $genConfig);
        }

        $cleanText = $result['text'];
        if (preg_match('/```(?:json)?\s*(\{.*\})\s*```/s', $cleanText, $m)) {
            $cleanText = $m[1];
        }
        $parsed = @json_decode($cleanText, true);
        wp_lyrics_out(['ok' => true, 'data' => $parsed ?: ['translated_lyrics' => $cleanText]]);
    } catch (Throwable $e) {
        $structured = wp_fallback_poetic_structure($lyrics);
        wp_lyrics_out([
            'ok' => true,
            'engine' => 'poetic_formatter_fallback',
            'data' => [
                'translated_lyrics' => $structured,
            ],
        ]);
    }
}

// =========================================================================
// ACTION: chord_stylizer (Simplify or Enhance chords)
// =========================================================================
if ($action === 'chord_stylizer') {
    $rawInput = file_get_contents('php://input');
    $data = @json_decode($rawInput, true) ?: $_POST;

    $chords = trim((string)($data['chords'] ?? ''));
    $style = trim((string)($data['style'] ?? 'enhance')); // 'simplify' or 'enhance'

    if ($chords === '') {
        wp_lyrics_out(['ok' => false, 'error' => 'Ակորդները դատարկ են։'], 400);
    }

    $cfg = wp_lyrics_get_config();
    $provider = $cfg['provider'] ?? 'gemini';
    $hasKey = ($provider === 'openai' && !empty($cfg['openai_api_key'])) ||
              ($provider === 'gemini' && !empty($cfg['gemini_api_key']));

    if (!$hasKey) {
        $stylized = wp_fallback_stylize_chords($chords, $style);
        wp_lyrics_out([
            'ok' => true,
            'engine' => 'chord_voicing_engine',
            'data' => [
                'stylized_chords' => $stylized,
            ],
        ]);
    }

    $modeDesc = $style === 'simplify'
        ? "Simplify all complex jazz or altered chords to basic major/minor chords (e.g. Cmaj7 -> C, Dm7 -> Dm, G7sus4 -> G) suitable for beginner guitarists and pianists."
        : "Enhance chords with modern worship acoustic/piano voicings (e.g. add sus4, add9, 7th, 2, slash bass chords like C/E, G/B, D/F#) for richer worship sound.";

    $prompt = "You are an expert worship music arranger.
{$modeDesc}
Preserve exact layout, lyrics, and spacing.

Return ONLY a JSON object:
{
  \"stylized_chords\": \"Updated chord chart with stylized chords\"
}";

    try {
        if ($provider === 'openai') {
            $messages = [
                ['role' => 'system', 'content' => $prompt],
                ['role' => 'user', 'content' => $chords]
            ];
            $result = wp_lyrics_openai_request($cfg['openai_api_key'], $cfg['openai_model'] ?: 'gpt-4o-mini', $messages, 'json_object');
        } else {
            $contents = [
                ['role' => 'user', 'parts' => [['text' => $prompt . "\n\nOriginal Chords:\n" . $chords]]]
            ];
            $genConfig = ['temperature' => 0.1, 'responseMimeType' => 'application/json'];
            $result = wp_lyrics_gemini_request($cfg['gemini_api_key'], $cfg['gemini_model'] ?: 'gemini-2.5-flash', $contents, $genConfig);
        }

        $cleanText = $result['text'];
        if (preg_match('/```(?:json)?\s*(\{.*\})\s*```/s', $cleanText, $m)) {
            $cleanText = $m[1];
        }
        $parsed = @json_decode($cleanText, true);
        wp_lyrics_out(['ok' => true, 'data' => $parsed ?: ['stylized_chords' => $cleanText]]);
    } catch (Throwable $e) {
        $stylized = wp_fallback_stylize_chords($chords, $style);
        wp_lyrics_out([
            'ok' => true,
            'engine' => 'chord_voicing_engine_fallback',
            'data' => [
                'stylized_chords' => $stylized,
            ],
        ]);
    }
}

wp_lyrics_out(['ok' => false, 'error' => 'Անհայտ գործողություն (Invalid action)'], 400);

