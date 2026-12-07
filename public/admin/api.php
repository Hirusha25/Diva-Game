<?php
/** Admin JSON API (cookie session). Actions: login, logout, top, stats, gifts, save_gifts, players, export. */
require __DIR__ . '/../../src/bootstrap.php';
session_name('diva_admin');
session_set_cookie_params(['httponly' => true, 'samesite' => 'Lax', 'secure' => !empty($_SERVER['HTTPS'])]);
session_start();
$action = $_GET['action'] ?? $_POST['action'] ?? '';

if ($action === 'login') {
    require_method('POST');
    $in = json_in();
    if (!RateLimit::hit('admin-login:' . client_ip(), 10, 900)) json_fail('Too many login attempts. Try later.', 429);
    if (!Auth::adminLogin((string) ($in['username'] ?? ''), (string) ($in['password'] ?? ''))) json_fail('Wrong username or password', 401);
    $_SESSION['csrf'] = bin2hex(random_bytes(16));
    json_out(['ok' => true, 'csrf' => $_SESSION['csrf']]);
}
if ($action === 'logout') { session_destroy(); json_out(['ok' => true]); }

Auth::requireAdmin();
if ($_SERVER['REQUEST_METHOD'] === 'POST' && !hash_equals($_SESSION['csrf'] ?? '', $_SERVER['HTTP_X_CSRF'] ?? '')) json_fail('Invalid session token', 403);

switch ($action) {
    case 'top':
        $top = Scores::top(10, true);
        foreach ($top as &$t) $t['gift'] = Settings::giftForRank($t['rank']);
        json_out(['ok' => true, 'top' => $top, 'updated_at' => now()]);

    case 'stats':
        // "Today" starts at midnight Sri Lanka time (UTC+5:30); rows are stored in UTC.
        $today = gmdate('Y-m-d H:i:s', strtotime(gmdate('Y-m-d', time() + 19800) . ' 00:00:00 UTC') - 19800);
        json_out(['ok' => true, 'stats' => [
            'players' => (int) Db::row('SELECT COUNT(*) AS c FROM players')['c'],
            'runs' => (int) Db::row('SELECT COUNT(*) AS c FROM scores')['c'],
            'runs_today' => (int) Db::row("SELECT COUNT(*) AS c FROM scores WHERE created_at >= ?", [$today])['c'],
            'players_today' => (int) Db::row("SELECT COUNT(*) AS c FROM players WHERE created_at >= ?", [$today])['c'],
            'top_score' => (int) (Db::row('SELECT MAX(score) AS m FROM scores')['m'] ?? 0),
        ]]);

    case 'gifts':
        json_out(['ok' => true, 'gifts' => Settings::gifts(), 'campaign' => Settings::get('campaign', ['title' => 'Diva Fresh Stain Fighter Run', 'ends_at' => '', 'note' => ''])]);

    case 'save_gifts':
        require_method('POST');
        $in = json_in();
        $gifts = [];
        foreach ((array) ($in['gifts'] ?? []) as $g) {
            $from = (int) ($g['from'] ?? 0); $to = (int) ($g['to'] ?? 0); $gift = trim((string) ($g['gift'] ?? ''));
            if ($from < 1 || $to < $from || $gift === '') continue;
            $gifts[] = ['from' => $from, 'to' => $to, 'gift' => mb_substr($gift, 0, 120)];
        }
        Settings::set('gifts', $gifts);
        $c = (array) ($in['campaign'] ?? []);
        Settings::set('campaign', [
            'title' => mb_substr(trim((string) ($c['title'] ?? '')), 0, 80),
            'ends_at' => mb_substr(trim((string) ($c['ends_at'] ?? '')), 0, 20),
            'note' => mb_substr(trim((string) ($c['note'] ?? '')), 0, 300),
        ]);
        json_out(['ok' => true, 'gifts' => Settings::gifts()]);

    case 'players':
        $q = trim((string) ($_GET['q'] ?? ''));
        Db::upgrade();
        $sql = 'SELECT p.id, p.name, p.phone, p.gender, p.consent_marketing, p.created_at, p.last_seen_at,
                       (SELECT MAX(score) FROM scores s WHERE s.player_id = p.id) AS best,
                       (SELECT COUNT(*) FROM scores s WHERE s.player_id = p.id) AS runs
                  FROM players p';
        $params = [];
        if ($q !== '') { $sql .= ' WHERE p.name LIKE ? OR p.phone LIKE ?'; $params = ["%$q%", "%$q%"]; }
        $sql .= ' ORDER BY p.created_at DESC LIMIT 200';
        json_out(['ok' => true, 'players' => Db::all($sql, $params)]);

    case 'export':
        Db::upgrade();
        $players = Db::all(
            'SELECT p.id, p.name, p.phone, p.gender, p.consent_marketing, p.created_at, p.last_seen_at,
                    COALESCE(t.best, 0) AS best, COALESCE(t.runs, 0) AS runs, t.last_run
               FROM players p
               LEFT JOIN (SELECT player_id, MAX(score) AS best, COUNT(*) AS runs, MAX(created_at) AS last_run FROM scores GROUP BY player_id) t ON t.player_id = p.id
              ORDER BY best DESC, t.last_run ASC, p.created_at ASC'
        );
        $lk = fn($s) => $s ? gmdate('Y-m-d H:i:s', strtotime($s . ' UTC') + 19800) : '';
        $rows = [['Rank', 'Name', 'Phone', 'Gender', 'Marketing consent', 'Best score', 'Runs', 'Gift', 'Registered (Sri Lanka time)', 'Last run (Sri Lanka time)']];
        $rank = 0;
        foreach ($players as $p) {
            $rank++;
            $hasRuns = (int) $p['runs'] > 0;
            $rows[] = [$hasRuns ? $rank : '', $p['name'], $p['phone'], ucfirst((string) ($p['gender'] ?? '')), (int) $p['consent_marketing'] === 1 ? 'Yes' : 'No', (int) $p['best'], (int) $p['runs'],
                       $hasRuns ? (Settings::giftForRank($rank) ?? '') : '', $lk($p['created_at']), $lk($p['last_run'] ?? '')];
        }
        $runs = [['Run ID', 'Name', 'Phone', 'Score', 'Distance (m)', 'Duration (s)', 'Played at (Sri Lanka time)']];
        foreach (Db::all('SELECT s.id, p.name, p.phone, s.score, s.distance_m, s.duration_s, s.created_at FROM scores s JOIN players p ON p.id = s.player_id ORDER BY s.id DESC LIMIT 50000') as $r) {
            $runs[] = [(int) $r['id'], $r['name'], $r['phone'], (int) $r['score'], (float) $r['distance_m'], (float) $r['duration_s'], $lk($r['created_at'])];
        }
        $gifts = [['Rank from', 'Rank to', 'Gift']];
        foreach (Settings::gifts() as $g) $gifts[] = [(int) $g['from'], (int) $g['to'], $g['gift']];
        $file = 'diva-fresh-run-' . gmdate('Y-m-d-Hi', time() + 19800) . '.xlsx';
        header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        header('Content-Disposition: attachment; filename="' . $file . '"');
        header('Cache-Control: no-store');
        echo Xlsx::build(['Leaderboard' => $rows, 'All runs' => $runs, 'Gifts' => $gifts]);
        exit;

    default:
        json_fail('Unknown action', 404);
}
