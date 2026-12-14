/* 콘초 작업실 라운지 v3r (티스토리용)
 * - v3r: 방 모니터는 카테고리 화면을 직접 읽어 그 캐릭터의 일기 전부를 보여 준다(홈 1쪽에 없는 일기도). 일기가 없으면 그 AI의 기록.
 *        방에 들어가면 책상 모니터 화면에도 일기 제목이 그려진다(캔버스 한 번, 매 프레임 비용 없음).
 *        카테고리 이름이 캐릭터 이름(로드·지오·미니)이어도 AI를 알아본다.
 * - 화면 크기로 프리셋 하나만 고르고 그 세트만 받는다(load_rule).
 * - 애니메이션은 requestAnimationFrame 루프 하나. 탭 숨김·화면 밖·모니터 열림이면 멈춘다.
 * - v3s: 가림(앞뒤) 판정을 새로 짰다. 가구마다 '바닥 앞 모서리' 한 점을 두고, 캐릭터 발이 그 점에서 아이소 바닥선(V자) 아래면 앞, 위면 뒤.
 *        가구끼리 순서는 처음에 한 번 정한다(겹치는 가구 + 걷는 칸 전부에서 나온 앞뒤 조건으로 위상 정렬). 가구를 세로 띠로 자르지 않는다.
 *        매 프레임은 캐릭터 3명 × 화면에서 겹치는 가구 몇 개의 숫자 비교뿐이고, z가 바뀔 때만 style을 고친다.
 * - 캐릭터 이동은 transform만 바꾼다(레이아웃 재계산 없음).
 * - 저사양: 프레임이 계속 느리면 15fps → 걷기 끔 순서로 낮춘다.
 * - 상태값은 45초마다 한 번만 읽고, 탭이 숨겨지면 읽지 않는다. 블로그 → PC로는 아무것도 보내지 않는다.
 */
(function () {
  'use strict';
  var root = document.getElementById('concho-lounge');
  if (!root) return;
  if (document.body.id && document.body.id !== 'tt-body-index') return;   // 티스토리: 홈에서만 라운지를 켠다
  // 카테고리 이름 → AI. 캐릭터 이름(로드·지오·미니)은 '일기/기록'과 붙어 있을 때만 본다('다운로드' 같은 말 오인 방지).
  var AI_RE = {
    claude: /claude|클로드|로드\s*(일기|기록)/i,
    chatgpt: /chat\s*gpt|gpt|codex|챗\s*gpt|챗지피티|지오\s*(일기|기록)/i,
    gemini: /gemini|제미나이|미니\s*(일기|기록)/i
  };
  var LOCAL = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  // ── 글 목록 정리: 같은 글 중복 제거, 카테고리 이름에서 AI 구분(data-ai)을 만든다 ──
  (function () {
    var seen = {};
    Array.prototype.forEach.call(document.querySelectorAll('#post-index .post'), function (li) {
      var a = li.querySelector('a[href]'), k = a ? a.getAttribute('href') : '';
      if (k && seen[k]) { li.parentNode.removeChild(li); return; }
      if (k) seen[k] = 1;
      if (!li.dataset.ai) {
        var c = (li.dataset.cat || '') + ' ' + (li.dataset.tags || ''), ai = [];
        if (AI_RE.claude.test(c)) ai.push('Claude');
        if (AI_RE.chatgpt.test(c)) ai.push('ChatGPT');
        if (AI_RE.gemini.test(c)) ai.push('Gemini');
        li.dataset.ai = ai.join(' ');
        if (/일기|diary/i.test(c)) li.dataset.diary = '1';   // AI 일기: 라운지 TV 목록에서는 숨기고, 그 AI 방 모니터에만 보인다
      }
    });
  })();

  var Q = new URLSearchParams(location.search);
  var CS = Q.get('cs') ? +Q.get('cs') : 1;   // 시험용: 캐릭터 확대 배율
  var BASE = root.dataset.assets;
  var STATUS_URL = LOCAL && Q.get('status') ? 'status/' + Q.get('status').replace(/[^a-z_]/g, '') + '.json' : root.dataset.status;
  var POLL_MS = Q.get('poll') ? Math.max(5, +Q.get('poll')) * 1000 : 30000;

  var world = root.querySelector('.world');
  var uiLayer = root.querySelector('.ui-layer');
  var nav = root.querySelector('.actor-nav');
  var mm = root.querySelector('.minimap');
  var mmView = mm.querySelector('.mm-view');
  var live = root.querySelector('[data-live]');
  var roomView = root.querySelector('.room-view');
  var roomWorld = root.querySelector('.room-world');
  var roomBg = root.querySelector('.room-bg');
  var roomFront = root.querySelector('.room-front');
  var rActor = root.querySelector('.r-actor');
  var rSprite = root.querySelector('.r-sprite');
  var monitorHot = root.querySelector('.monitor-hot');
  var doorHot = root.querySelector('.door-hot');
  var DOOR_RECT = [414, 158, 52, 146];   // 방 그림(480px) 속 출입문 자리(세 방 공통 배치)
  var roomTitle = root.querySelector('.room-title');
  var monitor = document.querySelector('.monitor');
  var monitorFrame = monitor.querySelector('.monitor-frame');
  var monitorList = monitor.querySelector('.monitor-list');
  var monitorTitle = monitor.querySelector('#monitor-title');
  var closeMonitorBtn = monitor.querySelector('.close-monitor');

  var RMQ = matchMedia('(prefers-reduced-motion: reduce)');
  var reduced = RMQ.matches || Q.has('reduced');

  var IDS = ['claude', 'chatgpt', 'gemini'];
  var NAME = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini' };
  var DOT = { claude: '#c86a3c', chatgpt: '#1f8f7a', gemini: '#7468c8' };
  var STATUS_TEXT = { idle: '쉬는 중', drafting: '초안 쓰는 중', working: '작업 중', drawing: '그림 그리는 중', designing: '설계 중', reviewing: '검수 중', researching: '자료 찾는 중', limit: '충전 중', coffee: '커피 타임', game: '게임 중', offline: '퇴근' };
  var ICON = { idle: '☕', drafting: '✏️', working: '⚙️', drawing: '🎨', designing: '📐', reviewing: '🔍', researching: '📚', limit: '🔋', coffee: '☕', game: '🎮', offline: '🌙' };
  var LINES = {
    claude: { idle: '잠깐 쉬어 갈게요', drafting: '차근차근 써 볼게요', working: '차근차근 진행해요', drawing: '천천히 그려 볼게요', designing: '구성을 살펴볼게요', reviewing: '꼼꼼히 살펴볼게요', researching: '차분히 찾아볼게요', limit: '충전하며 기다릴게요', coffee: '커피 한 잔 해요', game: '한 판만 해 볼까요', offline: '오늘은 쉬러 갈게요' },
    chatgpt: { idle: '좋아, 잠깐 쉬자', drafting: '좋아, 초안 잡는 중', working: '오케이, 진행 중!', drawing: '지금 그리는 중!', designing: '구성부터 딱 잡자', reviewing: '잠깐, 살펴보는 중', researching: '쓸 만한 걸 찾는 중', limit: '잠깐 충전할게!', coffee: '커피 땡긴다!', game: '한 판 붙자!', offline: '난 쉬러 갈게!' },
    gemini: { idle: '잠깐 쉬고 있어요!', drafting: '생각을 적고 있어요!', working: '열심히 하고 있어요!', drawing: '색을 고르고 있어요!', designing: '어떻게 놓을까요?', reviewing: '다시 확인하고 있어요', researching: '우와, 더 찾아볼게요!', limit: '충전하고 돌아올게요', coffee: '같이 커피 마셔요!', game: '이번엔 제가 이길래요!', offline: '다음에 또 만나요!' }
  };
  // 포즈·걷기 스프라이트(3명 공통 규격: 144px 프레임, 발 72,142). data-poses 폴더에서 받는다.
  //  seat = 그림 안 엉덩이 높이(px, <name>_sprites.json의 poses.*.seat[1])
  var POSE_BASE = root.dataset.poses || '';
  var SEAT_Y = {
    claude: { sit_front: 94, sit_back: 101, lounge_front: 84, table_front: 94, table_back: 101 },
    chatgpt: { sit_front: 93, sit_back: 102, lounge_front: 85, table_front: 93, table_back: 102 },
    gemini: { sit_front: 89, sit_back: 97, lounge_front: 88, table_front: 88, table_back: 97 }
  };
  function poseSet(id, st) {
    var o = { fr: 144, ax: 72, ay: 142, stride: st, front: id + '_front.webp', walk: id + '_walk.webp', back: id + '_back_stand.webp', read: id + '_read_se.webp' };
    Object.keys(SEAT_Y[id]).forEach(function (k) { o[k] = { f: id + '_' + k + '.webp', seat: SEAT_Y[id][k] }; });
    return o;
  }
  var POSE = {};
  if (POSE_BASE) Object.keys(SEAT_Y).forEach(function (id) { POSE[id] = poseSet(id, 11); });
  function geo(id) { var z = POSE[id]; return z ? z : { fr: 112, ax: 56, ay: 110 }; }
  // 자리별 [포즈, 좌우(1=그림 방향 그대로, -1=반전), 가림 규칙, 엉덩이 높이(월드 px)]
  //  sit_front·lounge_front 그림은 SW를, sit_back은 NE를, read는 SE를 본다
  function seatPose(key) {
    if (/^arcade_\d+$/.test(key)) return ['sit_back', 1, 'over', 22];
    return { tv_sofa: ['sit_back', 1, 'under', 30], rest_sofa: ['lounge_front', -1, 'over', 16], beanbag: ['lounge_front', 1, 'over', 8],
      table_ne: ['table_front', 1, 'over', 22], table_nw: ['table_front', -1, 'over', 22], table_sw: ['table_back', 1, 'over', 22],
      cafe_stools: ['sit_back', -1, 'over', 26] }[key] || null;
  }
  // 상태별로 가고 싶은 자리
  function wants(st) {
    if (st === 'idle') return /^(tv_sofa|rest_sofa|beanbag)$/;                    // 쉬는 중: 소파·빈백에 앉아서(사용자 지정)
    if (st === 'limit') return /^(rest_rug|rest_sofa|beanbag|tv_sofa)$/;
    if (st === 'coffee') return /^(rest_sofa|beanbag|rest_rug|cafe_stools)$/;     // 커피 타임: 찻상 있는 휴게 구역에 모인다
    if (st === 'game') return /^(arcade_\d+|tv_sofa)$/;                          // 점심 게임: 오락기·TV 소파
    if (st === 'drafting') return /^table_\w+$/;                                  // 초안 쓰기: 테이블에 앉아서(사용자 지정)
    if (st === 'researching') return /^(bookshelf|cafe_stools)$/;
    return /^(table_\w+|cafe_stools|bookshelf)$/;    // 작업 계열: 카페 스툴·책장 위주, 테이블은 아주 가끔(SPOT_W). 다 차 있으면 자기 자리
  }
  // 자리 고르기 가중치: 테이블 3자리는 아직 가림이 어색해서 다른 자리의 1%만(완전 제외는 아님)
  var SPOT_W = { table_ne: 0.01, table_nw: 0.01, table_sw: 0.01 };
  function pickWeighted(keys) {
    var tot = 0, w = keys.map(function (k) { var v = SPOT_W[k] != null ? SPOT_W[k] : 1; tot += v; return v; }), r = Math.random() * tot;
    for (var i = 0; i < keys.length; i++) { r -= w[i]; if (r < 0) return keys[i]; }
    return keys[keys.length - 1];
  }
  // 앉은 캐릭터가 의자보다 앞에 그려질 자리(의자 등받이가 앞에 오는 table_sw만 예외)
  function seatProp(key) {
    if (/^arcade_\d+$/.test(key)) return 'arcade_stool_' + key.split('_')[1];
    return { tv_sofa: 'game_sofa', rest_sofa: 'rest_sofa', beanbag: 'rest_beanbag', cafe_stools: 'cafe_stools', table_ne: 'table_chair_ne', table_nw: 'table_chair_nw', table_sw: 'table_chair_sw' }[key] || null;
  }

  // ── 깊이(앞뒤) 데이터 ──
  //  FX: 가구 그림 상자 안에서 '바닥에 닿는 가장 앞 점'의 x 비율(y는 foot_y). 그림 알파에서 뽑았다(모든 프리셋 같은 비율).
  //  아이소 바닥에서 가구 바닥 상자의 앞 모서리가 이 점이다. 캐릭터 발이 이 점을 지나는 V자 바닥선(기울기 ±0.5)보다 아래면 그 가구 앞.
  var FX = { arcade_1: 0.529, arcade_2: 0.536, arcade_3: 0.5, arcade_4: 0.59, arcade_stool_1: 0.512, arcade_stool_2: 0.515, arcade_stool_3: 0.512, arcade_stool_4: 0.52,
    cafe_counter: 0.166, cafe_side: 0.675, cafe_stools: 0.837, floor_lamp2: 0.504, game_coffee: 0.664, game_sofa: 0.74, game_tv: 0.771, magazine_rack: 0.354,
    monstera_corner: 0.513, poufs: 0.771, rest_beanbag: 0.58, rest_lamp: 0.637, rest_sofa: 0.278, shelf_divider: 0.34, table_chair_ne: 0.445, table_chair_nw: 0.537,
    table_chair_sw: 0.54, table_planter_ne: 0.815, table_planter_nw: 0.174, table_table: 0.496 };
  //  러그가 붙은 가구: 원본 한 장은 바닥층(캐릭터 아래)에 깔고, 탁자 부분만 오려서 따로 정렬. foot = 탁자 앞다리 바닥(비율).
  var RUGGED = { rest_tea: { foot: [0.478, 0.875], poly: [[0.30, 0], [0.68, 0], [0.86, 0.28], [0.87, 0.45], [0.82, 0.70], [0.50, 0.90], [0.44, 0.90], [0.20, 0.80], [0.14, 0.68], [0.14, 0.50], [0.22, 0.30]] } };
  //  덧조각(같은 그림을 오려 본체 바로 위 층에 한 번 더): 앉은 캐릭터의 다리를 가리는 테이블 앞 가장자리, 카메라 쪽 등받이.
  var BACKREST = [[0, 0], [0.6, 0], [0.6, 0.45], [0.16, 0.52], [0.16, 0.86], [0, 0.86]];
  function overParts(n) {
    if (n === 'table_table') return [[[0.22, 0.67], [0.78, 0.67], [0.78, 1], [0.22, 1]]];
    if (n === 'table_chair_sw') return [[[0, 0], [0.66, 0], [0.66, 0.3], [0.61, 0.3], [0.61, 1], [0.46, 1], [0.46, 0.52], [0.14, 0.62], [0.14, 0.86], [0, 0.86]]];
    if (/^arcade_stool_\d+$/.test(n)) return [BACKREST];
    return null;
  }
  // 의자별 앉는 위치(의자 그림 상자 비율): hip = 엉덩이가 닿는 좌석 점, floor = 그 아래 바닥 y(정렬 기준), front = 의자가 보는 쪽(앉기 전 서는 곳)
  var SEATDEF = {
    table_ne: { prop: 'table_chair_ne', over: ['table_table'], parts: { upper: 'actor', arms: 'actor', lower: 'below:table_table', feet: 'hide' }, hip: [0.30, 0.58], floor: 0.86, front: [1, 0.5] },
    table_nw: { prop: 'table_chair_nw', over: ['table_table'], parts: { upper: 'actor', arms: 'actor', lower: 'below:table_table', feet: 'hide' }, hip: [0.68, 0.58], floor: 0.86, front: [-1, 0.5] },
    table_sw: { prop: 'table_chair_sw', parts: { upper: 'actor', arms: 'actor', lower: 'below:table_table:part' }, hip: [0.45, 0.22], floor: 0.72, front: [-0.6, 1] }
  };

  // 캐릭터 파츠(앉은 포즈만). 좌표는 144px 포즈 그림 안의 픽셀. 띠는 [y0, y1](관절에서 2px 겹침), 팔은 폴리곤.
  //  앉아 있을 때만 파츠로 나눠 그리고(걷는 중에는 통짜 1장) 파츠 묶음마다 z를 따로 준다.
  var PARTS = {
    sit_front: { head: [0, 66], chest: [64, 88], waist: [86, 100], thigh: [98, 114], shin: [112, 128], foot: [126, 144],
      arm_R: [[44, 68], [64, 68], [67, 103], [43, 103]], arm_L: [[82, 64], [101, 64], [101, 112], [64, 105], [64, 89], [82, 89]] },
    sit_back: { head: [0, 70], chest: [68, 94], waist: [[0, 92], [80, 92], [80, 120], [0, 120]],
      thigh: [[78, 92], [106, 92], [106, 122], [60, 122], [60, 114], [78, 114]], shin: [120, 131], foot: [129, 144],
      arm_R: [[77, 74], [101, 74], [101, 96], [77, 96]] },
    // 테이블 포즈: 팔을 상판 높이로 앞으로 뻗음(Codex 시트 claude_table_sheet.png)
    table_front: { head: [0, 66], chest: [64, 90], waist: [88, 96], thigh: [95, 112], shin: [110, 126], foot: [124, 144],
      arm_R: [[38, 74], [60, 74], [60, 94], [38, 94]], arm_L: [[56, 80], [84, 80], [84, 95], [56, 95]] },
    table_back: { head: [0, 72], chest: [70, 100], waist: [[0, 98], [86, 98], [86, 119], [0, 119]],
      thigh: [[84, 96], [112, 96], [112, 124], [62, 124], [62, 117], [84, 117]], shin: [122, 132], foot: [130, 144],
      arm_R: [[82, 74], [110, 74], [110, 94], [82, 94]] }
  };
  // 캐릭터별 파츠 덮어쓰기(그림마다 관절 높이가 다르다). 없으면 PARTS 공통값.
  var PARTS_BY = {};
  function partsFor(id, pose) { return (PARTS_BY[id] && PARTS_BY[id][pose]) || PARTS[pose]; }
  var PART_GROUP = { head: 'upper', chest: 'upper', waist: 'upper', arm_L: 'arms', arm_R: 'arms', thigh: 'lower', shin: 'lower', foot: 'lower' };
  var PART_TINT = { head: '255,80,80', chest: '255,170,0', waist: '230,230,0', arm_L: '0,200,255', arm_R: '0,120,255', thigh: '170,0,255', shin: '255,0,170', foot: '0,200,90' };

  // ── 1) 프리셋 고르기: 매니페스트보다 먼저 배경 한 장을 받기 시작한다 ──
  function choosePreset() {
    var f = Q.get('preset'); if (f) return f;
    var w = innerWidth, h = innerHeight, a = w / h;
    if (a >= 2) return '219';
    if (w < 768) return 'mobile';
    if (w < 1280) return 'qhd';
    if (w >= 2560) return '4k';
    if (a <= 1.65) return '1610';
    return 'fhd';
  }
  var pid = choosePreset();
  var mobile = pid === 'mobile';
  if (mobile) root.classList.add('is-mobile');
  var BG_FILE = { fhd: 'fhd', '4k': 'fhd', '1610': '1610', qhd: 'qhd', '219': '219', mobile: 'mobile_view' };
  var bg = new Image();
  bg.className = 'bg'; bg.alt = ''; bg.decoding = 'async';
  try { bg.fetchPriority = 'high'; } catch (e) {}
  bg.src = BASE + 'lounge_bg_' + BG_FILE[pid] + '.webp';

  var P, ROOMS, cw, ch, grid, cells;
  var s = 1, ox = 0, oy = 0, RW = 0, RH = 0, pan = { x: 0, y: 0 };
  var actors = {}, taken = {};
  var view = 'lounge', curRoom = null, pushed = 0, dragMoved = false;

  fetch(BASE + (root.dataset.manifest || 'lounge_web_v3f.json')).then(function (r) { return r.json(); }).then(init).catch(function () {
    root.querySelector('.loading-note').textContent = '작업실 그림을 불러오지 못했어요. 아래 글 목록은 그대로 볼 수 있어요.';
  });

  function init(M) {
    P = M.presets.filter(function (p) { return p.id === pid; })[0] || M.presets[0];
    ROOMS = M.rooms;
    cw = P.canvas[0]; ch = P.canvas[1];
    world.style.width = cw + 'px'; world.style.height = ch + 'px';
    if (mobile) {
      var v = P.viewport;
      bg.style.left = v[0] + 'px'; bg.style.top = v[1] + 'px'; bg.width = v[2]; bg.height = v[3];
      pan.x = v[0]; pan.y = v[1];
    } else { bg.width = cw; bg.height = ch; }
    world.appendChild(bg);

    grid = P.walk_grid;
    cells = new Set(grid.cells.map(function (c) { return c[0] * 1024 + c[1]; }));
    var names = Object.keys(P.props);
    buildLayers(names);
    main = null; clear = null; fixSpots(); setupScale(); orderLayers();

    var shown = false;
    function ready() {
      if (shown) return; shown = true;
      root.classList.remove('is-loading');
      buildProps();                // 가구 앞조각 아틀라스는 배경이 뜬 다음에 받는다
      buildTv();
    }
    if (bg.complete && bg.naturalWidth) ready();
    else { bg.addEventListener('load', ready); bg.addEventListener('error', ready); }

    IDS.forEach(makeActor);
    buildNav();
    if (Q.get('goto') && /^(127\.0\.0\.1|localhost)$/.test(location.hostname)) {   // 시험용: ?goto=claude:rest_rug,gemini:beanbag
      Q.get('goto').split(',').forEach(function (g) { var q = g.split(':'), a = actors[q[0]];
        if (q[1] && q[1][0] === '@') { var xy = q[1].slice(1).split('_'); P.spots['_t' + q[0]] = { kind: 'stand', foot: [+xy[0], +xy[1]] }; q[1] = '_t' + q[0]; } if (a && P.spots[q[1]]) { a.next = 9e15; goTo(a, q[1]); a.hold = true; } });
    }
    layout();
    addEventListener('resize', layout);
    setupPan();
    setupVisibility();
    pollStatus();
    var t = parseLoc();
    if (t.v !== 'lounge') { showRoom(t.id, true); if (t.v === 'posts') openPosts(true); }
    start();
  }

  // 정렬 단위(레이어): 가구 본체 1장 + 덧조각 + 바닥층. z: 본체 = 100·순위, 덧조각 = 본체+60, 바닥층 = 1.
  //  캐릭터는 본체 사이 빈칸(+2~+32, 발 y 순)에 들어간다. 덧조각 위(+62~+92)도 같은 방식.
  var layers = [], DK = 0.5;
  function buildLayers(names) {
    layers = [];
    DK = grid.step_u[1] / grid.step_u[0];
    names.forEach(function (n) {
      var p = P.props[n], w = p.atlas[2], h = p.atlas[3], X = p.xy[0], Y = p.xy[1], rg = RUGGED[n];
      var fx = rg ? X + rg.foot[0] * w : X + (FX[n] != null ? FX[n] : 0.5) * w, fy = rg ? Y + rg.foot[1] * h : p.foot_y;
      var body = { name: n, fx: fx, fy: fy, poly: rg ? rg.poly : null, part: false };
      layers.push(body);
      if (rg) layers.push({ name: n, fx: fx, fy: -1e9, poly: null, floor: true, z: 1 });
      (overParts(n) || []).forEach(function (q) { layers.push({ name: n, fx: fx, fy: fy, poly: q, part: true, body: body }); });
    });
    layers.forEach(function (L) {   // 화면 사각형(겹침 검사용)
      var p = P.props[L.name], w = p.atlas[2], h = p.atlas[3], q = L.poly || [[0, 0], [1, 1]];
      var xs = q.map(function (v) { return v[0]; }), ys = q.map(function (v) { return v[1]; });
      L.r0 = p.xy[0] + Math.min.apply(0, xs) * w; L.r1 = p.xy[0] + Math.max.apply(0, xs) * w;
      L.t0 = p.xy[1] + Math.min.apply(0, ys) * h; L.t1 = p.xy[1] + Math.max.apply(0, ys) * h;
    });
  }
  // 캐릭터(발 x,y)가 레이어 L의 앞인가: 앞 모서리 점에서 아이소 V자 바닥선보다 아래
  function inFront(L, x, y) { return y > L.fy - Math.abs(x - L.fx) * DK; }
  function hits(L, x0, y0, x1, y1) { return L.r0 < x1 && L.r1 > x0 && L.t0 < y1 && L.t1 > y0; }
  // 가구 순서 정하기(한 번): ① 화면에서 겹치는 가구끼리는 앞 모서리 y 순 ② 걷는 칸마다 그 자리 캐릭터의 '앞 가구 < 뒤 가구' 조건. 위상 정렬.
  function orderLayers() {
    var B = layers.filter(function (L) { return !L.part && !L.floor; }), n = B.length, E = {}, i, j;
    B.forEach(function (L, k) { L.ix = k; });
    function key(L) { return L.fy * 4096 + L.fx; }
    function edge(a, b) { if (a !== b) E[a * 256 + b] = 1; }
    for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) {
      var A = B[i], C = B[j];
      if (hits(A, C.r0, C.t0, C.r1, C.t1)) { if (key(A) < key(C)) edge(i, j); else edge(j, i); }
    }
    grid.cells.forEach(function (c) {
      var pt = cellPt(c[0], c[1]), x = pt[0], y = pt[1], hw = 36 * actorScale(y), top = y - 142 * actorScale(y), f = [], bk = [];
      B.forEach(function (L) { if (hits(L, x - hw, top, x + hw, y)) (inFront(L, x, y) ? f : bk).push(L.ix); });
      f.forEach(function (a) { bk.forEach(function (b) { edge(a, b); }); });
    });
    var indeg = [], adj = [];
    for (i = 0; i < n; i++) { indeg.push(0); adj.push([]); }
    Object.keys(E).forEach(function (k) { var a = (k / 256) | 0, b = k % 256; adj[a].push(b); indeg[b]++; });
    var done = [], used = [];
    for (var r = 0; r < n; r++) {
      var best = -1;
      for (i = 0; i < n; i++) if (!used[i] && indeg[i] === 0 && (best < 0 || key(B[i]) < key(B[best]))) best = i;
      if (best < 0) for (i = 0; i < n; i++) if (!used[i] && (best < 0 || key(B[i]) < key(B[best]))) best = i;   // 순환(없어야 정상): 앞 모서리 y 순
      used[best] = 1; done.push(best);
      adj[best].forEach(function (b) { indeg[b]--; });
    }
    done.forEach(function (ix, r) { B[ix].z = 100 * (r + 1); });
    layers.forEach(function (L) { if (L.part) L.z = L.body.z + 60; });
  }
  function yTerm(y) { return Math.max(0, Math.min(30, Math.round(y / ch * 30))); }
  // 걷는(또는 앉은) 캐릭터의 z: 화면에서 겹치는 레이어 중 '앞에 있는 것' 최댓값 lo, '뒤에 있는 것' 최솟값 hi 사이.
  //  skip: 앉은 의자처럼 판정에서 뺄 가구 이름, floorZ: 앉은 자리 규칙이 주는 최소 z
  function depthZ(x, y, K, skip, floorZ) {
    var hw = 36 * K, top = y - 142 * K, lo = floorZ || 2;
    for (var i = 0; i < layers.length; i++) {
      var L = layers[i];
      if (L.floor || (skip && skip.indexOf(L.name) >= 0) || !hits(L, x - hw, top, x + hw, y)) continue;
      if (inFront(L, x, y) && L.z > lo) lo = L.z;
    }
    return lo + 2 + yTerm(y);
  }
  function layerOf(name) { for (var i = 0; i < layers.length; i++) if (layers[i].name === name && !layers[i].part && !layers[i].floor) return layers[i]; return null; }
  function buildProps() {
    var url = 'url(' + BASE + P.props_atlas + ')';
    var frag = document.createDocumentFragment();
    layers.forEach(function (L) {
      var p = P.props[L.name], d = document.createElement('div');
      d.className = 'prop';
      var clip = L.poly ? ';clip-path:polygon(' + L.poly.map(function (q) { return (q[0] * 100).toFixed(2) + '% ' + (q[1] * 100).toFixed(2) + '%'; }).join(',') + ')' : '';
      d.style.cssText = 'width:' + p.atlas[2] + 'px;height:' + p.atlas[3] + 'px;background-image:' + url +
        ';background-position:' + (-p.atlas[0]) + 'px ' + (-p.atlas[1]) + 'px;transform:translate(' + p.xy[0] + 'px,' + p.xy[1] + 'px);z-index:' + L.z + clip;
      frag.appendChild(d);
    });
    world.appendChild(frag);
    if (DEBUG) buildDebug();
  }
  // ?debug=layers: 조각 경계·정렬점·z값 표시(확인용)
  var DEBUG = Q.get('debug') === 'layers', DEBUG_PARTS = Q.get('debug') === 'parts', dbgSvg = null;
  function buildDebug() {
    var st = document.createElement('style');
    st.textContent = '.actor::after{content:attr(data-z);position:absolute;left:' + geo('claude').ax + 'px;top:' + geo('claude').ay + 'px;transform:translate(-50%,0);font:bold 9px sans-serif;color:#fff;background:#d02;padding:0 3px;border-radius:3px;white-space:nowrap}' +
      '.actor::before{content:"";position:absolute;left:' + (geo('claude').ax - 3) + 'px;top:' + (geo('claude').ay - 3) + 'px;width:6px;height:6px;border-radius:50%;background:#d02;z-index:1}';
    document.head.appendChild(st);
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', cw); svg.setAttribute('height', ch);
    svg.style.cssText = 'position:absolute;left:0;top:0;z-index:9999;pointer-events:none;overflow:visible';
    layers.forEach(function (L) {
      if (L.floor) return;
      var p = P.props[L.name], w = p.atlas[2], h = p.atlas[3], poly = L.poly || [[0, 0], [1, 0], [1, 1], [0, 1]], col = L.part ? '#ff2d8a' : '#2d7dff';
      var g = document.createElementNS(NS, 'polygon');
      g.setAttribute('points', poly.map(function (q) { return (p.xy[0] + q[0] * w) + ',' + (p.xy[1] + q[1] * h); }).join(' '));
      g.setAttribute('fill', 'none'); g.setAttribute('stroke', col); g.setAttribute('stroke-width', '1'); g.setAttribute('stroke-dasharray', '3 2');
      svg.appendChild(g);
      if (L.part) return;
      var ln = document.createElementNS(NS, 'polyline'), R = 70;   // 앞 모서리 V자 바닥선
      ln.setAttribute('points', (L.fx - R) + ',' + (L.fy - R * DK) + ' ' + L.fx + ',' + L.fy + ' ' + (L.fx + R) + ',' + (L.fy - R * DK));
      ln.setAttribute('fill', 'none'); ln.setAttribute('stroke', '#e22'); ln.setAttribute('stroke-width', '1.2'); svg.appendChild(ln);
      var t = document.createElementNS(NS, 'text'); t.setAttribute('x', L.fx); t.setAttribute('y', L.fy + 8); t.setAttribute('font-size', '8'); t.setAttribute('text-anchor', 'middle');
      t.setAttribute('fill', '#fff'); t.setAttribute('stroke', '#000'); t.setAttribute('stroke-width', '2'); t.setAttribute('paint-order', 'stroke'); t.textContent = L.name + ' ' + L.z;
      svg.appendChild(t);
    });
    world.appendChild(svg); dbgSvg = svg;
  }

  // ── 걷는 칸 지도 ──
  function cellPt(i, j) { return [grid.origin[0] + i * grid.step_u[0] + j * grid.step_v[0], grid.origin[1] + i * grid.step_u[1] + j * grid.step_v[1]]; }
  function cellF(x, y) {
    var a = grid.step_u[0], b = grid.step_u[1], dx = x - grid.origin[0], dy = y - grid.origin[1];
    return [(dx / a + dy / b) / 2, (dy / b - dx / a) / 2];
  }
  function has(i, j) { return i >= 0 && j >= 0 && cells.has(i * 1024 + j); }
  // 몸 폭 여유: 8방향 이웃까지 모두 걸을 수 있는 칸만 '여유 칸'. 출발·도착 2칸 안에서만 좁은 칸 허용
  var clear = null, ends = null;
  function isClear(i, j) {
    if (!clear) { clear = new Set(); cells.forEach(function (k) { var a = (k / 1024) | 0, b = k % 1024, ok = true;
      for (var d = 0; d < 8 && ok; d++) ok = has(a + DIRS[d][0], b + DIRS[d][1]); if (ok) clear.add(k); }); }
    return clear.has(i * 1024 + j);
  }
  function ok(i, j) {
    if (!has(i, j)) return false;
    if (isClear(i, j)) return true;
    for (var e = 0; e < ends.length; e++) if (Math.max(Math.abs(i - ends[e][0]), Math.abs(j - ends[e][1])) <= 2) return true;
    return false;
  }
  function nearestCell(x, y) {
    var f = cellF(x, y), ci = Math.round(f[0]), cj = Math.round(f[1]);
    for (var r = 0; r < 10; r++) {
      var best = null, bd = 1e9;
      for (var di = -r; di <= r; di++) for (var dj = -r; dj <= r; dj++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        if (has(ci + di, cj + dj)) { var d = di * di + dj * dj; if (d < bd) { bd = d; best = [ci + di, cj + dj]; } }
      }
      if (best) return best;
    }
    return [ci, cj];
  }
  var DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  // 길찾기: 가중치 탐색(여유 칸 1, 좁은 칸 6 — 좁은 통로는 꼭 필요할 때만 지나감). 가구 바닥 칸은 아예 못 감
  // 가장 큰 연결 영역만 사용: 가구 뒤 고립된 칸(예: 오락기 의자 뒤)으로 가는 approach는 앞쪽 연결 칸으로 옮긴다
  var main = null;
  function mainComp() {
    if (main) return main;
    var seen = new Set(), best = null;
    cells.forEach(function (k0) {
      if (seen.has(k0)) return; var comp = new Set([k0]), q = [k0]; seen.add(k0);
      while (q.length) { var k = q.pop(), i = (k / 1024) | 0, j = k % 1024;
        for (var d = 0; d < 8; d++) { var ni = i + DIRS[d][0], nj = j + DIRS[d][1], nk = ni * 1024 + nj;
          if (!has(ni, nj) || seen.has(nk)) continue;
          if (d >= 4 && !(has(i + DIRS[d][0], j) && has(i, j + DIRS[d][1]))) continue;
          seen.add(nk); comp.add(nk); q.push(nk); } }
      if (!best || comp.size > best.size) best = comp;
    });
    return (main = best);
  }
  function nearestMain(x, y) {
    var m = mainComp(), bd = 1e18, best = null;
    m.forEach(function (k) { var c = [(k / 1024) | 0, k % 1024], p = cellPt(c[0], c[1]), d = (p[0] - x) * (p[0] - x) + 4 * (p[1] - y) * (p[1] - y); if (d < bd) { bd = d; best = c; } });
    return best;
  }
  function fixSpots() {
    Object.keys(SEATDEF).forEach(function (key) {
      var d = SEATDEF[key], sp = P.spots[key], c = P.props[d.prop]; if (!sp || !c) return;
      var w = c.atlas[2], h = c.atlas[3];
      sp.seat = [c.xy[0] + d.hip[0] * w, c.xy[1] + d.floor * h]; sp.hip_y = c.xy[1] + d.hip[1] * h;
      if (d.front) { var nc = nearestMain(sp.seat[0] + d.front[0] * 0.5 * w, sp.seat[1] + d.front[1] * 0.25 * w); sp.approach = cellPt(nc[0], nc[1]); sp.approach_cell = nc; }
    });
    var m = mainComp();
    Object.keys(P.spots).forEach(function (key) { var sp = P.spots[key];
      var pt = sp.kind === 'seat' || sp.kind === 'reach' ? sp.approach : sp.foot; if (!pt) return;
      var c = sp.approach_cell || nearestCell(pt[0], pt[1]);
      if (m.has(c[0] * 1024 + c[1])) return;
      var t = sp.kind === 'seat' ? sp.seat : pt, nc = nearestMain(t[0], t[1]), np = cellPt(nc[0], nc[1]);
      sp.approach_cell = nc; sp.moved = true;
      if (sp.kind === 'seat' || sp.kind === 'reach') sp.approach = np; else sp.foot = np;
    });
  }
  function cost(i, j) { return isClear(i, j) ? 1 : 6; }
  function findPath(a, b) {
    ends = [a, b];
    var start = a[0] * 1024 + a[1], goal = b[0] * 1024 + b[1];
    if (start === goal) return [a];
    var dist = new Map([[start, 0]]), prev = new Map([[start, -1]]), heap = [[0, start]];
    function push(e) { heap.push(e); var i = heap.length - 1; while (i) { var pI = (i - 1) >> 1; if (heap[pI][0] <= e[0]) break; heap[i] = heap[pI]; i = pI; } heap[i] = e; }
    function pop() { var top = heap[0], last = heap.pop(); if (heap.length) { var i = 0, L = heap.length; for (;;) { var l = 2 * i + 1, r = l + 1, m = i; if (l < L && heap[l][0] < (m === i ? last[0] : heap[m][0])) m = l; if (r < L && heap[r][0] < (m === i ? last[0] : heap[m][0])) m = r; if (m === i) break; heap[i] = heap[m]; i = m; } heap[i] = last; } return top; }
    while (heap.length) {
      var e = pop(), k = e[1]; if (e[0] > dist.get(k)) continue; if (k === goal) break;
      var i = (k / 1024) | 0, j = k % 1024;
      for (var d = 0; d < 8; d++) {
        var ni = i + DIRS[d][0], nj = j + DIRS[d][1];
        if (!has(ni, nj)) continue;
        if (d >= 4 && !(has(i + DIRS[d][0], j) && has(i, j + DIRS[d][1]))) continue;   // 대각선은 양옆이 다 열려 있을 때만(모서리 관통 방지)
        var nk = ni * 1024 + nj, nd = e[0] + cost(ni, nj) * (d >= 4 ? 1.414 : 1);
        if (dist.has(nk) && dist.get(nk) <= nd) continue;
        dist.set(nk, nd); prev.set(nk, k); push([nd, nk]);
      }
    }
    if (!prev.has(goal)) return null;
    var out = [], c = goal;
    while (c !== -1) { out.push([(c / 1024) | 0, c % 1024]); c = prev.get(c); }
    return out.reverse();
  }
  function los(p, q) {
    var di = q[0] - p[0], dj = q[1] - p[1], n = Math.ceil(Math.max(Math.abs(di), Math.abs(dj)) * 3);
    for (var t = 1; t < n; t++) {
      var fi = p[0] + di * t / n, fj = p[1] + dj * t / n;
      if (!ok(Math.floor(fi), Math.floor(fj)) || !ok(Math.ceil(fi), Math.ceil(fj)) || !ok(Math.floor(fi), Math.ceil(fj)) || !ok(Math.ceil(fi), Math.floor(fj))) return false;
    }
    return true;
  }
  function smooth(path) {
    var out = [path[0]], i = 0;
    while (i < path.length - 1) {
      var j = path.length - 1;
      while (j > i + 1 && !los(path[i], path[j])) j--;
      out.push(path[j]); i = j;
    }
    return out;
  }

  // ── 캐릭터 ──
  function rand(a, b) { return a + Math.random() * (b - a); }
  // 캐릭터 크기: 프리셋마다 가구 크기(table_chair_sw 높이 112 기준)에 맞추고,
  // 그림이 안쪽(오락기 구역)을 작게 그렸으므로 오락기 의자 줄에서 0.72배 → 카페 의자 줄부터 1배로 서서히
  var presetK = 1, depthA = 0, depthB = 0;
  function setupScale() {
    var c = P.props.table_chair_sw; presetK = c ? c.atlas[3] / 112 : 1;
    var A = P.props.arcade_stool_2, B = P.props.cafe_stools;
    depthA = A ? A.foot_y : 0; depthB = B ? B.foot_y : 0;
  }
  function actorScale(y) {
    var d = 1;
    if (depthB > depthA) { var t = Math.min(1, Math.max(0, (y - depthA) / (depthB - depthA))); d = 0.72 + 0.28 * t; }
    return presetK * d;
  }

  function makeActor(id, n) {
    var home = 'idle_' + id, sp = P.spots[home];
    var el = document.createElement('div');
    el.className = 'actor offline';
    el.innerHTML = '<div class="shadow"></div><div class="sprite"></div><button type="button" class="hit"></button>';
    var sprite = el.children[1], hit = el.children[2];
    var g = geo(id), kk = g.fr / 112;
    el.style.transformOrigin = g.ax + 'px ' + g.ay + 'px';
    sprite.style.backgroundImage = 'url(' + (POSE[id] ? POSE_BASE + POSE[id].front : BASE + P.character.files[id]) + ')';
    if (POSE[id]) {
      el.classList.add('posed');
      el.style.width = el.style.height = g.fr + 'px';
      sprite.style.cssText += ';width:' + g.fr + 'px;height:' + g.fr + 'px;background-size:' + g.fr + 'px ' + g.fr + 'px;transform-origin:' + g.ax + 'px ' + g.ay + 'px';
      el.children[0].style.cssText = 'left:' + (g.ax - 26) + 'px;top:' + (g.ay - 7) + 'px;width:52px;height:12px';
      hit.style.cssText = 'left:' + (g.ax - 36) + 'px;top:' + (g.ay - 136) + 'px;width:72px;height:134px';
    }
    var badge = document.createElement('div'); badge.className = 'badge';
    var bubble = document.createElement('div'); bubble.className = 'bubble';
    uiLayer.appendChild(badge); uiLayer.appendChild(bubble);
    var a = {
      id: id, el: el, sprite: sprite, hit: hit, badge: badge, bubble: bubble, home: home,
      x: sp.foot[0], y: sp.foot[1], path: [], speed: 62, face: 1, spot: home, seated: false,
      status: '', next: 0, phase: Math.random() * 6.28, walkT: 0, busy: false, gone: false, onArrive: null,
      tOuter: '', tSprite: '', z: -1, bw: 0, bubW: 0, bubbleUntil: 0, nextBubble: performance.now() + 4000 + n * 6000,
      tBadge: '', tBubble: '', dist: 0, look: '', walkDir: 'front', seatFlip: 1, at: home
    };
    taken[home] = id;
    hit.addEventListener('click', function () { if (dragMoved) return; enterRoom(id); });
    hit.addEventListener('pointerenter', function () { preloadRoom(id); });
    hit.addEventListener('focus', function () { preloadRoom(id); showBubble(a, 5000); });
    actors[id] = a;
    world.appendChild(el);
    setStatus(a, 'offline', true);
  }

  function setStatus(a, st, silent) {
    if (a.status === st) return;
    a.status = st;
    a.el.classList.toggle('offline', st === 'offline');
    a.badge.textContent = ICON[st]; a.bw = 0;
    a.hit.setAttribute('aria-label', NAME[a.id] + ', ' + STATUS_TEXT[st] + ', 방으로 이동');
    var chip = nav.querySelector('[data-id="' + a.id + '"] .st'); if (chip) chip.textContent = STATUS_TEXT[st];
    a.next = 0;
    if (!silent) {
      live.textContent = NAME[a.id] + ' ' + STATUS_TEXT[st];
      if (!reduced) showBubble(a, 3000);
    }
    if (curRoom === a.id) roomTitle.textContent = NAME[a.id] + '의 방 · ' + STATUS_TEXT[st];
  }

  function showBubble(a, ms) {
    a.bubble.textContent = LINES[a.id][a.status] || '';
    a.bubW = a.bubble.offsetWidth;                // 말풍선을 바꿀 때만 한 번 잰다
    a.bubble.classList.add('on');
    a.bubbleUntil = performance.now() + ms;
  }

  function release(a) { if (a.spot && taken[a.spot] === a.id) delete taken[a.spot]; }
  function standUp(a) { if (a.seated) { a.seated = false; a.el.classList.remove('sit'); } }

  function goTo(a, key, opt) {
    opt = opt || {};
    var sp = P.spots[key]; if (!sp) return;
    release(a);
    if (key !== 'exit') taken[key] = a.id;
    var r = route(a.at, a.x, a.y, key);
    a.spot = key; a.at = null; standUp(a);
    var pts = r.pts;
    if (reduced || tier >= 2 || opt.instant) {
      var last = pts[pts.length - 1]; a.x = last[0]; a.y = last[1]; a.path = []; arrive(a); return;
    }
    var len = 0, px = a.x, py = a.y;
    pts.forEach(function (p) { len += Math.hypot(p[0] - px, p[1] - py); px = p[0]; py = p[1]; });
    a.speed = opt.fast ? Math.min(200, Math.max(90, len / 3)) : 62;   // 방으로 가는 빠른 걸음: 최대 3초 안팎
    a.path = pts; a.pathLen = len;
  }

  // 경로: 앉은 자리에서 떠날 때는 먼저 approach로 나오고, 도착할 때는 approach를 거쳐 자리로 들어간다
  function route(atKey, x, y, key) {
    var sp = P.spots[key], prev = atKey && P.spots[atKey], lead = [], from;
    if (prev && (prev.kind === 'seat' || prev.kind === 'reach')) { lead = [prev.approach]; from = prev.approach_cell || nearestCell(prev.approach[0], prev.approach[1]); }
    else from = nearestCell(x, y);
    var goalPt, tail;
    if (sp.kind === 'seat') { goalPt = sp.approach; tail = [sp.approach, sp.seat]; }
    else if (sp.kind === 'reach') { goalPt = sp.approach; tail = [sp.approach]; }
    else { goalPt = sp.foot; tail = [sp.foot]; }
    var to = sp.approach_cell || nearestCell(goalPt[0], goalPt[1]);
    var cp = findPath(from, to);
    var mid = cp ? smooth(cp).map(function (c) { return cellPt(c[0], c[1]); }) : [];
    if (mid.length && !lead.length) mid.shift();      // 지금 칸의 중심으로 되돌아가지 않는다
    return { pts: lead.concat(mid, tail), lead: lead.length, tail: tail.length, ok: !!cp };
  }

  function arrive(a) {
    var sp = P.spots[a.spot]; a.at = a.spot;
    if (sp && sp.kind === 'seat') { a.seated = true; a.el.classList.add('sit'); }
    if (sp && sp.kind === 'reach') a.face = sp.seat[0] < a.x ? -1 : 1;
    if (sp && sp.kind === 'seat') { var sq = seatPose(a.spot); a.seatFlip = sq ? sq[1] : 1; }
    // 머무는 시간: 앉으면 오래(쉬는 중 60~180초, 그 밖 60~120초), 서 있는 자리는 그보다 짧게. 상태가 바뀌면 setStatus가 바로 깨운다.
    if (sp && a.spot !== 'exit') {
      var idle = a.status === 'idle', seat = sp.kind === 'seat';
      a.next = performance.now() + (seat ? (idle ? rand(60e3, 180e3) : rand(60e3, 120e3)) : (idle ? rand(25e3, 50e3) : rand(50e3, 100e3)));
    }
    var cb = a.onArrive; a.onArrive = null; if (cb) cb();
  }

  // 퇴근: 소파 2개·빈백 1개에 한 명씩 앉아 쉰다(캐릭터마다 고정 자리, 야근하는 동료가 앉아 있으면 빈 자리, 모두 차면 자기 자리)
  var OFF_SEAT = { claude: 'rest_sofa', chatgpt: 'tv_sofa', gemini: 'beanbag' };
  var OFF_ALL = ['rest_sofa', 'tv_sofa', 'beanbag'];
  function offSpot(a) {
    var c = [OFF_SEAT[a.id]].concat(OFF_ALL);
    for (var i = 0; i < c.length; i++) if (P.spots[c[i]] && (!taken[c[i]] || taken[c[i]] === a.id)) return c[i];
    return a.home;
  }
  function think(a, now) {
    if (a.busy || a.gone || a.path.length) return;
    if (a.status === 'offline') { var o = offSpot(a); if (a.spot !== o) goTo(a, o); return; }
    if (now < a.next || a.hold) return;
    var re = wants(a.status);
    if (a.status !== 'idle' && re.test(a.spot)) { a.next = now + rand(60e3, 120e3); return; }
    var cand = Object.keys(P.spots).filter(function (k) { return re.test(k) && (!taken[k] || taken[k] === a.id) && k !== a.spot; });
    // 남은 후보가 테이블뿐이면: 2%만 테이블, 나머지는 자기 자리(이미 자기 자리면 45~90초 더 머묾)
    if (cand.length && cand.every(function (k) { return SPOT_W[k] != null; }) && a.status !== 'drafting' && Math.random() >= 0.02) cand = [];
    if (!cand.length) { if (a.spot === a.home) { a.next = now + rand(45e3, 90e3); return; } cand = [a.home]; }
    goTo(a, pickWeighted(cand));
    a.next = now + (a.status === 'idle' ? rand(9e3, 16e3) : rand(25e3, 45e3));
  }

  function step(a, dt) {
    if (!a.path.length) return;
    var K = actorScale(a.y), t = a.path[0], dx = t[0] - a.x, dy = t[1] - a.y, d = Math.hypot(dx, dy), m = a.speed * K * dt;   // 안쪽(작게 그린 구역)은 걸음도 그만큼 느리게
    if (Math.abs(dx) > 0.3) a.face = dx < 0 ? -1 : 1;
    if (Math.abs(dy) > 0.3) a.walkDir = dy < 0 ? 'back' : 'front';
    var mv = Math.min(d, m), pzs = POSE[a.id];
    a.walkT += dt; a.dist += mv;
    // 걷기 프레임 위상: 이동 거리 / (보폭 × 그 자리 크기)를 매 걸음 더해 간다(크기가 바뀌어도 프레임이 뒤로 튀지 않음)
    if (pzs) a.wph = (a.wph || 0) + mv / (pzs.stride * K * Math.sqrt(Math.max(1, a.speed / 62)));
    if (d <= m) { a.x = t[0]; a.y = t[1]; a.path.shift(); if (!a.path.length) arrive(a); }
    else { a.x += dx / d * m; a.y += dy / d * m; }
  }

  // ── 파츠 그리기: 같은 포즈 그림을 clip-path로 잘라 world에 형제 div로 쌓는다(캐릭터 div 안에 두면 가구와 z가 섞이지 않음)
  function layerZ(name, which) {
    for (var i = 0; i < layers.length; i++) { var L = layers[i]; if (L.name === name && !L.floor && (which === 'part' ? L.part : !L.part)) return L.z; }
    return 0;
  }
  function groupZ(rule, z) {   // 'actor' | 'below:가구' | 'below:가구:part' | 'above:가구'
    if (!rule || rule === 'actor') return z;
    var r = rule.split(':'), lz = layerZ(r[1], r[2]);
    return r[0] === 'below' ? lz - 1 : lz + 1;
  }
  function polyCss(q) {
    var pts = q.length === 2 && typeof q[0] === 'number' ? [[0, q[0]], [144, q[0]], [144, q[1]], [0, q[1]]] : q;
    return 'polygon(' + pts.map(function (v) { return v[0] + 'px ' + v[1] + 'px'; }).join(',') + ')';
  }
  function showParts(a, pose, file, to, ts, z, sdef) {
    var G = geo(a.id);
    if (!a.parts || a.partsPose !== pose) {
      if (a.parts) hideParts(a);
      a.parts = []; a.partsPose = pose;
      var def = partsFor(a.id, pose), frag = document.createDocumentFragment();
      Object.keys(def).forEach(function (name) {
        var c = document.createElement('div'), im = document.createElement('div');
        c.className = 'ppart'; c.dataset.part = name;
        c.style.cssText = 'position:absolute;left:0;top:0;width:' + G.fr + 'px;height:' + G.fr + 'px;transform-origin:' + G.ax + 'px ' + G.ay + 'px;pointer-events:none';
        im.style.cssText = 'position:absolute;left:0;top:0;width:' + G.fr + 'px;height:' + G.fr + 'px;background:url(' + POSE_BASE + file + ') 0 0/' + G.fr + 'px ' + G.fr + 'px no-repeat;image-rendering:pixelated;transform-origin:' + G.ax + 'px ' + G.ay + 'px;clip-path:' + polyCss(def[name]);
        if (DEBUG_PARTS) { im.style.boxShadow = 'inset 0 0 0 999px rgba(' + PART_TINT[name] + ',.45)'; im.style.webkitMaskImage = im.style.maskImage = 'url(' + POSE_BASE + file + ')'; im.style.webkitMaskSize = im.style.maskSize = G.fr + 'px ' + G.fr + 'px'; }
        c.appendChild(im); frag.appendChild(c);
        a.parts.push({ el: c, im: im, name: name, group: PART_GROUP[name], to: '', ts: '', z: -1 });
      });
      world.appendChild(frag);
      a.sprite.style.visibility = 'hidden';
    }
    a.parts.forEach(function (q) {
      var rule = (q.name === 'foot' && sdef.feet) || sdef[q.group];   // feet: 발만 따로 규칙(없으면 lower와 같음)
      var hid = rule === 'hide';             // 'hide' = 이 묶음은 그리지 않음(테이블 밑으로 들어간 다리)
      if (q.hid !== hid) { q.el.style.display = hid ? 'none' : ''; q.hid = hid; }
      if (hid) return;
      var pzv = groupZ(rule, z);
      if (q.to !== to) { q.el.style.transform = to; q.to = to; }
      if (q.ts !== ts) { q.im.style.transform = ts; q.ts = ts; }
      if (q.z !== pzv) { q.el.style.zIndex = pzv; q.z = pzv; }
    });
  }
  function hideParts(a) {
    a.parts.forEach(function (q) { q.el.remove(); });
    a.parts = null; a.partsPose = null; a.sprite.style.visibility = '';
  }

  function render(a, now) {
    var walking = a.path.length > 0, anim = !reduced && tier < 2, pz = POSE[a.id];
    var bob = walking && anim && !pz ? -Math.abs(Math.sin(a.walkT * 9)) * 3 : 0;
    var tilt = walking && anim && !pz ? Math.sin(a.walkT * 9) * 3 : 0;
    var br = !walking && anim && a.status !== 'offline' ? 1 + 0.018 * Math.sin(now / 1000 * 2.2 + a.phase) : 1;
    var flip = a.face, sitDy = a.seated ? 16 : 0;
    if (pz) {                                   // 포즈 스프라이트: 걷기 4프레임(거리 9px마다 한 칸), 앉기·책 읽기·대기
      var look, pos = '0 0', size = pz.fr + 'px ' + pz.fr + 'px', file;
      if (walking && anim) {
        var col = Math.floor(a.wph || 0) % 4, row = a.walkDir === 'back' ? 1 : 0;   // 빠를수록 보폭이 커진다(다리 회전 속도는 √배만)
        file = pz.walk; size = (pz.fr * 4) + 'px ' + (pz.fr * 2) + 'px'; pos = (-col * pz.fr) + 'px ' + (-row * pz.fr) + 'px';
        flip = row ? (a.face > 0 ? 1 : -1) : (a.face < 0 ? 1 : -1);
      } else if (a.seated && seatPose(a.spot)) {
        var sq = seatPose(a.spot), ps = pz[sq[0]];
        var spd = P.spots[a.spot], lift = spd.hip_y != null ? (a.y - spd.hip_y) / actorScale(a.y) : sq[3];
        file = ps.f; flip = a.seatFlip; sitDy = (pz.ay - ps.seat) - lift;
      } else if (P.spots[a.spot] && P.spots[a.spot].kind === 'reach' && !walking) {
        file = pz.read; flip = a.face > 0 ? 1 : -1;
      } else if (walking && a.walkDir === 'back') { file = pz.back; flip = a.face > 0 ? 1 : -1; }
      else { file = pz.front; flip = 1; }
      look = (file || '') + '|' + pos;
      if (look !== a.look) {
        a.look = look;
        a.sprite.style.backgroundImage = 'url(' + POSE_BASE + file + ')';
        a.sprite.style.backgroundSize = size; a.sprite.style.backgroundPosition = pos;
      }
    }
    var G = geo(a.id);
    var K = actorScale(a.y);
    var to = 'translate3d(' + (a.x - G.ax).toFixed(1) + 'px,' + (a.y - G.ay).toFixed(1) + 'px,0) scale(' + K.toFixed(3) + ')';
    var ts = 'translate3d(0,' + (bob + sitDy).toFixed(1) + 'px,0) rotate(' + tilt.toFixed(1) + 'deg) scale(' + (flip * CS) + ',' + (br * CS).toFixed(3) + ')';
    if (to !== a.tOuter) { a.el.style.transform = to; a.tOuter = to; }
    if (ts !== a.tSprite) { a.sprite.style.transform = ts; a.tSprite = ts; }
    var z, sp = a.seated ? seatProp(a.spot) : null;
    if (sp && layerOf(sp)) {
      // 앉은 캐릭터: 앉은 의자 본체 바로 위(over) — 옆자리면 테이블 본체보다도 위. 등받이가 카메라 쪽인 소파(under)는 본체 바로 아래.
      var rule = seatPose(a.spot) ? seatPose(a.spot)[2] : 'over', dd = SEATDEF[a.spot], skip = [sp].concat((dd && dd.over) || []);
      if (rule === 'under') z = layerOf(sp).z - 35 + yTerm(a.y);
      else z = depthZ(a.x, a.y, K, skip, Math.max.apply(0, skip.map(function (n) { var L = layerOf(n); return L ? L.z : 0; })));
    } else z = depthZ(a.x, a.y, K, null, 0);
    if (z !== a.z) { a.el.style.zIndex = z; a.z = z; }
    if (DEBUG) { var dz = z + ' · ' + Math.round(a.y); if (a.el.dataset.z !== dz) a.el.dataset.z = dz; }
    var sdef = a.seated && pz && SEATDEF[a.spot] && SEATDEF[a.spot].parts, spose = sdef && seatPose(a.spot)[0];
    if (sdef && partsFor(a.id, spose) && anim !== null) showParts(a, spose, pz[spose].f, to, ts, z, sdef); else if (a.parts) hideParts(a);
    // 머리 위 아이콘·말풍선(화면 좌표)
    if (a.gone) return;
    var sx = ox + (a.x - pan.x) * s, sy = oy + (a.y - pan.y + sitDy * K) * s, top = sy - (G.ay - 2) * s * K;
    if (!a.bw) a.bw = a.badge.offsetWidth || 24;
    var tb = 'translate3d(' + Math.round(sx - a.bw / 2) + 'px,' + Math.round(top - 22) + 'px,0)';
    if (tb !== a.tBadge) { a.badge.style.transform = tb; a.tBadge = tb; }
    if (a.bubbleUntil) {
      if (now > a.bubbleUntil) { a.bubble.classList.remove('on'); a.bubbleUntil = 0; }
      else {
        var bx = Math.min(Math.max(4, sx - a.bubW / 2), RW - a.bubW - 4);
        var tq = 'translate3d(' + Math.round(bx) + 'px,' + Math.round(Math.max(4, top - 58)) + 'px,0)';
        if (tq !== a.tBubble) { a.bubble.style.transform = tq; a.tBubble = tq; }
      }
    } else if (!reduced && now > a.nextBubble) { showBubble(a, 3000); a.nextBubble = now + 20000; }
  }

  // ── 바로가기 칩(키보드·모바일 아이콘) ──
  function buildNav() {
    IDS.forEach(function (id) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'chip'; b.dataset.id = id;
      b.innerHTML = '<i></i><span class="label">' + NAME[id] + '</span><span class="st">' + STATUS_TEXT[actors[id].status] + '</span>';
      b.querySelector('i').style.backgroundImage = 'url(' + BASE + P.character.files[id] + ')';
      b.setAttribute('aria-label', NAME[id] + ' 방으로 이동');
      b.addEventListener('click', function () { enterRoom(id); });
      b.addEventListener('pointerenter', function () { preloadRoom(id); });
      nav.appendChild(b);
      if (mobile) {
        var d = document.createElement('i'); d.className = 'mm-dot'; d.style.background = DOT[id];
        mm.appendChild(d); actors[id].dot = d;
      }
    });
  }

  // ── 화면 맞춤·모바일 드래그 ──
  function layout() {
    RW = root.clientWidth;
    if (mobile) { RH = root.clientHeight; s = RW / P.viewport[2]; ox = 0; oy = 0; clampPan(); }
    else {
      var head = 56, H = Math.min(RW * ch / cw, innerHeight - head);
      root.style.height = Math.round(H) + 'px'; RH = Math.round(H);
      s = Math.min(RW / cw, RH / ch); ox = (RW - cw * s) / 2; oy = (RH - ch * s) / 2;
    }
    applyWorld();
    IDS.forEach(function (id) { actors[id].tBadge = ''; actors[id].tBubble = ''; });
    if (view !== 'lounge') layoutRoom();
  }
  function clampPan() {
    pan.x = Math.min(Math.max(0, pan.x), Math.max(0, cw - RW / s));
    pan.y = Math.min(Math.max(0, pan.y), Math.max(0, ch - RH / s));
  }
  function applyWorld() {
    world.style.transform = 'translate(' + (ox - pan.x * s).toFixed(2) + 'px,' + (oy - pan.y * s).toFixed(2) + 'px) scale(' + s.toFixed(5) + ')';
    if (mobile) {
      var k = 64 / cw;
      mmView.style.width = (RW / s * k) + 'px'; mmView.style.height = (RH / s * k) + 'px';
      mmView.style.transform = 'translate(' + (pan.x * k) + 'px,' + (pan.y * k) + 'px)';
      IDS.forEach(function (id) { actors[id].tBadge = ''; actors[id].tBubble = ''; });
    }
  }
  var fullBgLoaded = false;
  function loadFullBg() {
    if (!mobile || fullBgLoaded) return; fullBgLoaded = true;
    var full = new Image(); full.className = 'bg'; full.alt = ''; full.decoding = 'async';
    full.width = cw; full.height = ch; full.src = BASE + 'lounge_bg_mobile.webp';
    world.insertBefore(full, bg);
    full.addEventListener('load', function () { if (bg.parentNode) bg.parentNode.removeChild(bg); });
  }
  function setupPan() {
    if (!mobile) return;
    var down = null;
    root.addEventListener('pointerdown', function (e) {
      if (view !== 'lounge' || e.target.closest('.actor-nav,.minimap')) return;
      down = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y, id: e.pointerId }; dragMoved = false;
    });
    root.addEventListener('pointermove', function (e) {
      if (!down || e.pointerId !== down.id) return;
      var dx = e.clientX - down.x, dy = e.clientY - down.y;
      if (!dragMoved && Math.hypot(dx, dy) < 8) return;
      if (!dragMoved) { dragMoved = true; loadFullBg(); }
      pan.x = down.px - dx / s; pan.y = down.py - dy / s; clampPan(); applyWorld();
    });
    function up(e) { if (down && e.pointerId === down.id) { down = null; setTimeout(function () { dragMoved = false; }, 0); } }
    root.addEventListener('pointerup', up); root.addEventListener('pointercancel', up);
    mm.addEventListener('pointerdown', function (e) {
      var r = mm.getBoundingClientRect(), k = cw / r.width;
      pan.x = (e.clientX - r.left) * k - RW / s / 2; pan.y = (e.clientY - r.top) * k - RH / s / 2;
      loadFullBg(); clampPan(); applyWorld(); e.preventDefault();
    });
  }
  var mmT = 0;
  function updateMinimap(now) {
    if (!mobile || now - mmT < 250) return; mmT = now;
    var k = 64 / cw;
    IDS.forEach(function (id) { var a = actors[id]; a.dot.style.transform = 'translate(' + (a.x * k).toFixed(1) + 'px,' + (a.y * k).toFixed(1) + 'px)'; });
  }

  // ── 방 ──
  var pre = {}, ra = null;
  function preloadRoom(id) {
    if (pre[id] || !ROOMS) return; pre[id] = 1;
    [ROOMS[id].bg, ROOMS[id].front].forEach(function (f) { var i = new Image(); i.src = BASE + f; });
  }
  function hashUrl(h) { return location.pathname + location.search + h; }
  function parseLoc() {
    if (location.hash === '#/all') return { v: 'paper' };
    var m = /^#\/room\/(claude|chatgpt|gemini)(\/posts)?$/.exec(location.hash);
    return m ? { v: m[2] ? 'posts' : 'room', id: m[1] } : { v: 'lounge' };
  }
  function enterRoom(id) {
    if (view !== 'lounge') return;
    var a = actors[id]; preloadRoom(id);
    function go() { history.pushState({ v: 'room', id: id }, '', hashUrl('#/room/' + id)); pushed++; showRoom(id); }
    if (reduced || tier >= 2 || a.busy) { go(); return; }
    a.busy = true; a.el.classList.add('leaving'); a.next = 0;
    var done = false, t = 0;
    function fin() { if (done) return; done = true; clearTimeout(t); a.onArrive = null; go(); }
    a.onArrive = fin;
    goTo(a, 'exit', { fast: true });
    t = setTimeout(fin, Math.min(4000, (a.pathLen || 0) / (a.speed * 0.72 * presetK) * 1000 + 400));   // 문에 닿으면 바로, 못 닿아도 이 시간 뒤엔 방으로
  }
  function showRoom(id, direct) {
    var a = actors[id], R = ROOMS[id];
    view = 'room'; curRoom = id;
    a.busy = true; a.gone = true; a.path = []; a.el.style.visibility = 'hidden';
    a.badge.style.visibility = 'hidden'; a.bubble.classList.remove('on'); a.bubbleUntil = 0;
    roomBg.src = BASE + R.bg; roomFront.src = BASE + R.front;
    var rz = POSE[id];
    if (rz) {   // 포즈 스프라이트가 있으면 방에서도 같은 걷기 시트(거리 기반 프레임)를 쓴다
      rActor.style.width = rActor.style.height = rz.fr + 'px';
      rSprite.style.cssText = 'width:' + rz.fr + 'px;height:' + rz.fr + 'px;transform-origin:' + rz.ax + 'px ' + rz.ay + 'px';
    } else { rActor.style.cssText = ''; rSprite.style.cssText = ''; rSprite.style.backgroundImage = 'url(' + BASE + P.character.files[id] + ')'; }
    roomTitle.textContent = NAME[id] + '의 방 · ' + STATUS_TEXT[a.status];
    var start = reduced || direct ? R.character_foot : R.door_front;
    ra = { id: id, x: start[0], y: start[1], tx: R.character_foot[0], ty: R.character_foot[1], face: 1, walkT: 0, dist: 0, t1: '', t2: '', look: '' };
    roomView.hidden = false;
    layoutRoom();
    roomScreen(id);
    requestAnimationFrame(function () { roomView.classList.add('on'); });
    root.querySelector('.back-lounge').focus({ preventScroll: true });
  }
  function layoutRoom() {
    if (!curRoom) return;
    var top = 56, avW = RW, avH = RH - top;
    var rs = Math.min(avW / 480, avH / 480); if (rs <= 0) rs = RW / 480;
    var rx = (avW - 480 * rs) / 2, ry = top + Math.max(0, (avH - 480 * rs) / 2);
    roomWorld.style.transform = 'translate(' + rx.toFixed(1) + 'px,' + ry.toFixed(1) + 'px) scale(' + rs.toFixed(5) + ')';
    var m = ROOMS[curRoom].monitor_rect, minW = 44 / rs;
    var w = Math.max(m[2], minW), h = Math.max(m[3], minW);
    monitorHot.style.left = (m[0] + m[2] / 2 - w / 2) + 'px'; monitorHot.style.top = (m[1] + m[3] / 2 - h / 2) + 'px';
    monitorHot.style.width = w + 'px'; monitorHot.style.height = h + 'px';
    monitorHot.dataset.rect = m.join(',');
    if (doorHot) { var D = DOOR_RECT; doorHot.style.left = D[0] + 'px'; doorHot.style.top = D[1] + 'px'; doorHot.style.width = D[2] + 'px'; doorHot.style.height = D[3] + 'px'; }
  }
  // 방 출입문: 캐릭터가 문까지 걸어간 뒤 라운지로(← 라운지 버튼과 같은 동작)
  function exitByDoor() {
    if (view !== 'room' || !ra || ra.leaving) return;
    var back = root.querySelector('.back-lounge');
    if (reduced || tier >= 2) { back.click(); return; }
    var R = ROOMS[curRoom], df = R.door_front;
    ra.leaving = true; ra.route = [[Math.max(ra.x, 330), 392], [df[0], df[1]]];
    ra.tx = ra.route[0][0]; ra.ty = ra.route[0][1]; ra.wdir = null;
    ra.onDoor = function () { back.click(); };
    setTimeout(function () { if (ra && ra.leaving && ra.onDoor) { var f = ra.onDoor; ra.onDoor = null; f(); } }, 6000);
  }
  if (doorHot) doorHot.addEventListener('click', exitByDoor);
  function roomStep(dt, now) {
    if (!ra) return;
    var dx = ra.tx - ra.x, dy = ra.ty - ra.y, d = Math.hypot(dx, dy), walking = d > 0.5, anim = !reduced && tier < 2;
    if (walking) {
      if (reduced || tier >= 2) { ra.x = ra.tx; ra.y = ra.ty; }
      else { var m = 55 * dt; if (Math.abs(dx) > 0.3) ra.face = dx < 0 ? -1 : 1; ra.walkT += dt; ra.dist += Math.min(d, m); if (d <= m) { ra.x = ra.tx; ra.y = ra.ty; } else { ra.x += dx / d * m; ra.y += dy / d * m; } }
    }
    if (ra.leaving && Math.hypot(ra.tx - ra.x, ra.ty - ra.y) <= 0.5) {   // 문으로 가는 길: 다음 지점 → 문에 닿으면 라운지로
      ra.route.shift();
      if (ra.route.length) { ra.tx = ra.route[0][0]; ra.ty = ra.route[0][1]; ra.wdir = null; }
      else if (ra.onDoor) { var od = ra.onDoor; ra.onDoor = null; od(); return; }
    }
    var rz = POSE[ra.id], br = !walking && anim ? 1 + 0.018 * Math.sin(now / 1000 * 2.2) : 1, t1, t2;
    if (rz) {
      // 방 그림(480px) 기준 키는 예전 112px 캐릭터와 같게(106px) 맞춘다
      var RK = 106 / 138, file, pos = '0 0', size = rz.fr + 'px ' + rz.fr + 'px', flip = 1;
      if (walking && anim) {
        if (!ra.wdir) ra.wdir = dy < 0 ? 'back' : 'front';
        var row = ra.wdir === 'back' ? 1 : 0, col = Math.floor(ra.dist / (rz.stride * RK)) % 4;
        file = rz.walk; size = (rz.fr * 4) + 'px ' + (rz.fr * 2) + 'px'; pos = (-col * rz.fr) + 'px ' + (-row * rz.fr) + 'px';
        flip = row ? (ra.face > 0 ? 1 : -1) : (ra.face < 0 ? 1 : -1);
      } else { file = rz.front; ra.wdir = null; }
      var look = file + '|' + pos;
      if (look !== ra.look) { ra.look = look; rSprite.style.backgroundImage = 'url(' + POSE_BASE + file + ')'; rSprite.style.backgroundSize = size; rSprite.style.backgroundPosition = pos; }
      t1 = 'translate3d(' + (ra.x - rz.ax).toFixed(1) + 'px,' + (ra.y - rz.ay).toFixed(1) + 'px,0)';
      t2 = 'scale(' + (flip * RK).toFixed(3) + ',' + (br * RK).toFixed(3) + ')';
    } else {
      var bob = walking && anim ? -Math.abs(Math.sin(ra.walkT * 9)) * 3 : 0;
      t1 = 'translate3d(' + (ra.x - 56).toFixed(1) + 'px,' + (ra.y - 110).toFixed(1) + 'px,0)';
      t2 = 'translate3d(0,' + bob.toFixed(1) + 'px,0) scale(' + ra.face + ',' + br.toFixed(3) + ')';
    }
    if (t1 !== ra.t1) { rActor.style.transform = t1; ra.t1 = t1; }
    if (t2 !== ra.t2) { rSprite.style.transform = t2; ra.t2 = t2; }
  }
  function leaveRoom() {
    if (view === 'posts') closeMonitor(true);
    if (view !== 'room') return;
    var id = curRoom, a = actors[id];
    roomView.classList.remove('on');
    setTimeout(function () { if (view === 'lounge') roomView.hidden = true; }, reduced ? 0 : 300);
    view = 'lounge'; curRoom = null; ra = null;
    // 문에서 다시 나와 자기 자리로 걸어간다
    var ex = P.spots.exit.foot;
    a.gone = false; a.busy = false; a.el.classList.remove('leaving'); a.el.style.visibility = '';
    a.badge.style.visibility = ''; a.tBadge = '';
    release(a); a.spot = 'exit'; a.at = 'exit'; a.x = ex[0]; a.y = ex[1]; a.path = []; a.next = 0; standUp(a);
    if (a.status === 'offline') goTo(a, offSpot(a));
    a.hit.focus({ preventScroll: true });
  }

  // ── 라운지 TV: 최신 글 제목 미리보기(캔버스로 한 번 그림) + 누르면 전체 글 목록 종이가 펼쳐짐 ──
  //  TV 화면 사각형 = game_tv 그림 상자 안의 비율(아이소 기울기 0.5). 광고 요소는 넣지 않는다.
  var TV_RECT = { x: 0.282, y: 0.033, w: 0.451, h: 0.293 }, tvEl = null, paper = null, paperSheet, paperClose;
  function allPosts() { return Array.prototype.slice.call(document.querySelectorAll('#post-index .post')).filter(function (li) { return !li.dataset.diary; }); }
  function postTitle(li) { var h = li.querySelector('h3'); return h ? h.textContent.trim() : ''; }
  function buildTv() {
    var tv = P.props.game_tv; if (!tv || tvEl) return;
    var W = Math.round(tv.atlas[2] * TV_RECT.w), H = Math.round(tv.atlas[3] * TV_RECT.h), K = 4;
    var x = tv.xy[0] + tv.atlas[2] * TV_RECT.x, y = tv.xy[1] + tv.atlas[3] * TV_RECT.y;
    tvEl = document.createElement('button');
    tvEl.type = 'button'; tvEl.className = 'tv-screen';
    tvEl.setAttribute('aria-label', '전체 글 목록 펼치기');
    tvEl.style.cssText = 'width:' + W + 'px;height:' + H + 'px;transform:translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px) matrix(1,0.5,0,1,0,0);z-index:' + (layerZ('game_tv') || 1);
    var cv = document.createElement('canvas'); cv.width = W * K; cv.height = H * K; tvEl.appendChild(cv);
    var g = cv.getContext('2d'), posts = allPosts();
    g.fillStyle = '#1c2230'; g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#ffd36b'; g.font = 'bold ' + (6 * K) + 'px sans-serif'; g.textBaseline = 'top';
    g.fillText(posts.length ? '새 글 · ' + posts.length + '편' : '새 글', 4 * K, 3 * K);
    if (!posts.length) { g.font = (5 * K) + 'px sans-serif'; g.fillStyle = '#e8eef8'; g.fillText('곧 첫 글이 올라와요', 4 * K, 12 * K); }
    g.font = (5 * K) + 'px sans-serif'; g.fillStyle = '#e8eef8';
    posts.slice(0, 6).forEach(function (li, i) {
      var t = postTitle(li), maxW = (W - 10) * K;
      while (t.length > 1 && g.measureText('· ' + t).width > maxW) t = t.slice(0, -2) + '…';
      g.fillText('· ' + t, 4 * K, (12 + i * 7) * K);
    });
    g.fillStyle = 'rgba(255,255,255,.08)'; for (var yy = 0; yy < cv.height; yy += 2 * K) g.fillRect(0, yy, cv.width, K * 0.5);   // 주사선
    tvEl.addEventListener('click', function (e) { e.stopPropagation(); if (!dragMoved) openPaper(false); });
    world.appendChild(tvEl);
    // TV 그림은 앞뒤 순서용으로 여러 조각(z가 다름)으로 쪼개져 있어서, 화면 그림을 같은 조각 모양으로 오려 각 조각 바로 위(z+1)에 덧씌운다.
    var lx = x - tv.xy[0], ly = y - tv.xy[1], skinFrag = document.createDocumentFragment();
    layers.forEach(function (L) {
      if (L.name !== 'game_tv') return;
      var sk = document.createElement('div'), clip = L.poly ? ';clip-path:polygon(' + L.poly.map(function (q) { return (q[0] * 100).toFixed(2) + '% ' + (q[1] * 100).toFixed(2) + '%'; }).join(',') + ')' : '';
      sk.className = 'tv-skin';
      sk.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;width:' + tv.atlas[2] + 'px;height:' + tv.atlas[3] + 'px;transform:translate(' + tv.xy[0] + 'px,' + tv.xy[1] + 'px);z-index:' + (L.z + 1) + clip;
      var c2 = document.createElement('canvas'); c2.width = cv.width; c2.height = cv.height;
      c2.style.cssText = 'position:absolute;left:0;top:0;width:' + W + 'px;height:' + H + 'px;transform-origin:0 0;transform:translate(' + lx.toFixed(1) + 'px,' + ly.toFixed(1) + 'px) matrix(1,0.5,0,1,0,0)';
      c2.getContext('2d').drawImage(cv, 0, 0);
      sk.appendChild(c2); skinFrag.appendChild(sk);
    });
    world.appendChild(skinFrag);
  }
  function buildPaper() {
    paper = document.createElement('div'); paper.className = 'paper'; paper.hidden = true;
    paper.setAttribute('role', 'dialog'); paper.setAttribute('aria-modal', 'true'); paper.setAttribute('aria-labelledby', 'paper-title');
    paper.innerHTML = '<div class="paper-sheet"><div class="paper-in"><div class="paper-head"><h2 id="paper-title">전체 글 목록</h2>' +
      '<button type="button" class="btn paper-close">닫기</button></div><ol class="paper-list"></ol></div></div>';
    document.body.appendChild(paper);
    paperSheet = paper.querySelector('.paper-sheet'); paperClose = paper.querySelector('.paper-close');
    paperClose.addEventListener('click', function () { if (pushed && history.state && history.state.v === 'paper') history.back(); else { history.replaceState({ v: 'lounge' }, '', hashUrl('')); closePaper(); } });
    paper.addEventListener('click', function (e) { if (e.target === paper) paperClose.click(); });
  }
  function tvTransform(W, H, fx, fy) {   // 종이를 TV 화면 자리(작게, 살짝 기울고 말린 상태)로
    var r = tvEl.getBoundingClientRect();
    return 'translate(' + (r.left - fx).toFixed(1) + 'px,' + (r.top - fy).toFixed(1) + 'px) scale(' + (r.width / W).toFixed(4) + ',' + (r.height / H * 0.35).toFixed(4) + ') rotate(-4deg)';
  }
  function openPaper(fromNav) {
    if (view !== 'lounge' || !tvEl) return;
    if (!paper) buildPaper();
    if (!fromNav) { history.pushState({ v: 'paper' }, '', hashUrl('#/all')); pushed++; }
    var list = paper.querySelector('.paper-list'), posts = allPosts();
    list.textContent = '';
    posts.forEach(function (li) { list.appendChild(li.cloneNode(true)); });
    if (!posts.length) { var e0 = document.createElement('li'); e0.textContent = '아직 올라온 글이 없어요. 곧 첫 글을 올릴게요.'; list.appendChild(e0); }
    var more = document.querySelector('#post-index .paging .next[href]'); if (more && /no-more/.test(more.className)) more = null;   // 다음 쪽이 있으면 종이 끝에 링크
    if (more) { var m = document.createElement('li'); m.className = 'paper-more'; m.innerHTML = '<a></a>'; m.firstChild.href = more.href; m.firstChild.textContent = '이전 글 더 보기 →'; list.appendChild(m); }
    paper.querySelector('#paper-title').textContent = posts.length ? '글 목록 — ' + posts.length + '편' : '글 목록';
    view = 'paper'; stop();
    var W = Math.min(760, innerWidth - 32), H = Math.min(Math.round(innerHeight * 0.82), innerHeight - 32);
    var fx = (innerWidth - W) / 2, fy = (innerHeight - H) / 2;
    paperSheet.style.cssText = 'left:' + fx + 'px;top:' + fy + 'px;width:' + W + 'px;height:' + H + 'px';
    paper.hidden = false;
    if (!reduced) {
      paperSheet.style.transition = 'none'; paperSheet.style.transform = tvTransform(W, H, fx, fy);
      void paperSheet.offsetWidth; paperSheet.style.transition = '';
    }
    requestAnimationFrame(function () { paperSheet.style.transform = 'none'; paper.classList.add('on'); });
    paperClose.focus({ preventScroll: true });
  }
  function closePaper() {
    if (view !== 'paper') return;
    view = 'lounge';
    paper.classList.remove('on');
    if (!reduced) {
      var fx = parseFloat(paperSheet.style.left), fy = parseFloat(paperSheet.style.top);
      paperSheet.style.transform = tvTransform(parseFloat(paperSheet.style.width), parseFloat(paperSheet.style.height), fx, fy);
      setTimeout(function () { if (view !== 'paper') paper.hidden = true; }, 420);
    } else paper.hidden = true;
    start();
    tvEl.focus({ preventScroll: true });
  }

  // ── 책상 글(방 모니터): 카테고리 화면을 직접 읽는다. 홈 목록은 1쪽(몇 편)뿐이라 예전 일기가 빠졌다. ──
  //  방에 들어갈 때 한 번만 받고(최대 5쪽) 기억해 둔다. 라운지 애니메이션에는 손대지 않는다.
  var CHAR = { claude: '로드', chatgpt: '지오', gemini: '미니' };
  var desk = {};   // id → { state: 'loading'|'done', kind: 'diary'|'record', items: [li...], cbs: [] }
  function catLink(id, kind) {   // 사이드바 카테고리 목록에서 그 AI의 일기/기록 하위 카테고리 주소를 찾는다
    var as = document.querySelectorAll('.side-box a[href*="/category/"]'), re = kind === 'diary' ? /일기|diary/i : /기록/;
    for (var i = 0; i < as.length; i++) {
      var t = as[i].textContent.replace(/\(\d+\)\s*$/, '').trim(), path = decodeURIComponent(as[i].getAttribute('href') || '');
      if (/협업/.test(t) || !re.test(t) || !AI_RE[id].test(t)) continue;
      if (path.split('/').length >= 4) return as[i].href;   // /category/부모/하위 만
    }
    return '';
  }
  function localItems(id, kind) {   // 받기 전·실패 시: 지금 화면 목록에서 고른다
    return Array.prototype.filter.call(document.querySelectorAll('#post-index .posts .post'), function (li) {
      return (kind === 'diary') === !!li.dataset.diary && (' ' + (li.dataset.ai || '') + ' ').indexOf(' ' + NAME[id] + ' ') >= 0 && !/협업/.test(li.dataset.cat || '');
    });
  }
  function fetchCat(url, out, seen, pages, done) {
    if (!url || pages <= 0) { done(); return; }
    fetch(url, { credentials: 'same-origin' }).then(function (r) { if (!r.ok) throw 0; return r.text(); }).then(function (h) {
      var d = new DOMParser().parseFromString(h, 'text/html');
      Array.prototype.forEach.call(d.querySelectorAll('#post-index .posts .post'), function (li) {
        var a = li.querySelector('a[href]'), k = a ? a.getAttribute('href') : '';
        if (!k || seen[k]) return; seen[k] = 1;
        var n = document.importNode(li, true); if (window.conchoMarkBy) window.conchoMarkBy(n); out.push(n);
      });
      var nx = d.querySelector('.paging .next[href]');
      if (nx && !/no-more/.test(nx.className)) fetchCat(new URL(nx.getAttribute('href'), url).href, out, seen, pages - 1, done); else done();
    }).catch(done);
  }
  function loadDesk(id, cb) {
    var D = desk[id];
    if (D && D.state === 'done') { cb(); return; }
    if (D) { D.cbs.push(cb); return; }
    D = desk[id] = { state: 'loading', kind: 'diary', items: localItems(id, 'diary'), cbs: [cb] };
    if (!D.items.length) { var rec = localItems(id, 'record'); if (rec.length) { D.kind = 'record'; D.items = rec; } }
    function finish(kind, items) {
      if (items.length) { D.kind = kind; D.items = items; }
      D.state = 'done'; var c = D.cbs; D.cbs = []; c.forEach(function (f) { f(); });
    }
    var di = [], du = catLink(id, 'diary');
    fetchCat(du, di, {}, 5, function () {
      if (di.length || (!du && D.kind === 'diary' && D.items.length)) { finish('diary', di); return; }
      var ri = [];
      fetchCat(catLink(id, 'record'), ri, {}, 5, function () { finish('record', ri); });
    });
  }
  function fillMonitor(id) {
    var D = desk[id] || { state: 'loading', kind: 'diary', items: localItems(id, 'diary') }, items = D.items, nm = CHAR[id];
    monitorList.textContent = '';
    items.forEach(function (li) { monitorList.appendChild(li.cloneNode(true)); });
    if (!items.length) { var e = document.createElement('li'); e.textContent = D.state === 'done' ? '아직 이 책상에 놓인 일기가 없어요.' : '일기장을 펼치는 중…'; monitorList.appendChild(e); }
    monitorTitle.textContent = nm + '의 ' + (D.kind === 'record' ? '기록' : '일기') + (items.length ? ' — ' + items.length + '편' : '');
  }
  // 책상 모니터 화면 그림: 화면 모양(방 그림에서 잰 네 귀퉁이 기준)에 제목 몇 줄. 방에 들어갈 때·글을 받았을 때만 다시 그린다.
  var SCREEN = {   // [왼쪽 x, 왼쪽 위 y, 너비, 높이, 기울기(오른쪽으로 갈수록 y 변화), 바탕색, 글자색, 강조색]
    claude: [202, 179, 78, 35, 0, '#fce8d3', '#5a3b28', '#c0602e'],
    chatgpt: [204, 186, 72, 32, 0, '#59d7ba', '#10352d', '#0b5a49'],
    gemini: [196, 188, 70, 37, -0.2, '#ac8bf9', '#241650', '#fff3a6']
  };
  var screenEl = null;
  function drawScreen(id) {
    var S = SCREEN[id]; if (!S) return;
    if (!screenEl) {
      screenEl = document.createElement('canvas'); screenEl.className = 'room-screen'; screenEl.setAttribute('aria-hidden', 'true');
      roomWorld.insertBefore(screenEl, rActor);   // 캐릭터·앞쪽 가구보다 뒤
    }
    var K = 4, W = S[2], H = S[3], cv = screenEl;
    cv.width = W * K; cv.height = H * K;
    cv.style.cssText = 'left:' + S[0] + 'px;top:' + S[1] + 'px;width:' + W + 'px;height:' + H + 'px;transform:matrix(1,' + S[4] + ',0,1,0,0)';
    var g = cv.getContext('2d'), D = desk[id], items = D ? D.items : [], loading = !D || D.state !== 'done';
    g.fillStyle = S[5]; g.fillRect(0, 0, cv.width, cv.height);
    g.textBaseline = 'top'; g.fillStyle = S[7]; g.font = 'bold ' + (5.5 * K) + 'px sans-serif';
    g.fillText(CHAR[id] + '의 ' + (D && D.kind === 'record' ? '기록' : '일기') + (items.length ? ' · ' + items.length + '편' : ''), 3 * K, 2.5 * K);
    g.fillStyle = S[6]; g.font = (4.6 * K) + 'px sans-serif';
    var rows = Math.max(1, Math.floor((H - 11) / 6.2));
    if (!items.length) g.fillText(loading ? '일기장 펼치는 중…' : '아직 일기가 없어요', 3 * K, 11 * K);
    items.slice(0, rows).forEach(function (li, i) {
      var t = postTitle(li), maxW = (W - 6) * K;
      while (t.length > 1 && g.measureText('· ' + t).width > maxW) t = t.slice(0, -2) + '…';
      g.fillText('· ' + t, 3 * K, (11 + i * 6.2) * K);
    });
    g.fillStyle = 'rgba(255,255,255,.07)'; for (var yy = 0; yy < cv.height; yy += 2 * K) g.fillRect(0, yy, cv.width, K * 0.5);
    monitorHot.setAttribute('aria-label', '모니터 확대: ' + CHAR[id] + '의 ' + (D && D.kind === 'record' ? '기록' : '일기') + ' 목록 보기');
  }
  function roomScreen(id) {
    drawScreen(id);
    loadDesk(id, function () { if (curRoom === id) drawScreen(id); });
  }

  // ── 모니터 확대 ──
  function openPosts(fromNav) {
    if (view !== 'room') return;
    var id = curRoom, nm = NAME[id];
    if (!fromNav) { history.pushState({ v: 'posts', id: id }, '', hashUrl('#/room/' + id + '/posts')); pushed++; }
    fillMonitor(id);
    loadDesk(id, function () { if (view === 'posts' && curRoom === id) fillMonitor(id); });
    view = 'posts'; stop();
    var W = Math.min(860, innerWidth - 32), H = Math.min(720, innerHeight - 32);
    var fx = (innerWidth - W) / 2, fy = (innerHeight - H) / 2;
    monitorFrame.style.cssText = 'left:' + fx + 'px;top:' + fy + 'px;width:' + W + 'px;height:' + H + 'px';
    monitor.hidden = false;
    var r = monitorHot.getBoundingClientRect();
    if (!reduced && r.width) {
      monitorFrame.style.transition = 'none';
      monitorFrame.style.transform = 'translate(' + (r.left - fx) + 'px,' + (r.top - fy) + 'px) scale(' + (r.width / W) + ',' + (r.height / H) + ')';
      void monitorFrame.offsetWidth;
      monitorFrame.style.transition = '';
    }
    requestAnimationFrame(function () { monitorFrame.style.transform = 'none'; monitor.classList.add('on'); });
    closeMonitorBtn.focus({ preventScroll: true });
  }
  function closeMonitor(silent) {
    if (view !== 'posts') return;
    view = 'room';
    monitor.classList.remove('on');
    var r = monitorHot.getBoundingClientRect(), fx = parseFloat(monitorFrame.style.left), fy = parseFloat(monitorFrame.style.top);
    var W = parseFloat(monitorFrame.style.width), H = parseFloat(monitorFrame.style.height);
    if (!reduced && r.width && !silent) {
      monitorFrame.style.transform = 'translate(' + (r.left - fx) + 'px,' + (r.top - fy) + 'px) scale(' + (r.width / W) + ',' + (r.height / H) + ')';
      setTimeout(function () { if (view !== 'posts') monitor.hidden = true; }, 360);
    } else monitor.hidden = true;
    start();
    if (!silent) monitorHot.focus({ preventScroll: true });
  }
  monitorHot.addEventListener('click', function () { openPosts(false); });
  root.querySelector('.open-posts').addEventListener('click', function () { openPosts(false); });
  closeMonitorBtn.addEventListener('click', function () { if (pushed && history.state && history.state.v === 'posts') history.back(); else { history.replaceState({ v: 'room', id: curRoom }, '', hashUrl('#/room/' + curRoom)); closeMonitor(); } });
  root.querySelector('.back-lounge').addEventListener('click', function () { if (pushed && history.state && history.state.v === 'room') history.back(); else { history.replaceState({ v: 'lounge' }, '', hashUrl('')); leaveRoom(); } });
  monitor.addEventListener('click', function (e) { if (e.target === monitor) closeMonitorBtn.click(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { if (view === 'paper') paperClose.click(); else if (view === 'posts') closeMonitorBtn.click(); else if (view === 'room') root.querySelector('.back-lounge').click(); }
    if (e.key === 'Tab' && (view === 'posts' || view === 'paper')) {           // 모니터·종이 안에서만 포커스가 돈다
      var f = (view === 'paper' ? paper : monitor).querySelectorAll('button,a[href]'); if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { last.focus(); e.preventDefault(); }
      else if (!e.shiftKey && document.activeElement === last) { first.focus(); e.preventDefault(); }
    }
  });
  addEventListener('popstate', function () {
    if (!P) return;
    if (pushed > 0) pushed--;
    var t = parseLoc();
    if (t.v === 'paper') { if (view === 'lounge') openPaper(true); return; }
    if (view === 'paper') { closePaper(); return; }
    if (t.v === 'lounge') { if (view === 'posts') closeMonitor(true); if (view === 'room') leaveRoom(); }
    else if (t.v === 'room') { if (view === 'posts') closeMonitor(); else if (view === 'lounge') showRoom(t.id, true); }
    else { if (view === 'lounge') showRoom(t.id, true); if (view === 'room') openPosts(true); }
  });

  // ── 가상 근무 일정(실제 작업과 무관). 한국 시간 기준, 시각·AI·날짜를 씨앗으로 한 결정적 난수라 누구에게나 같은 모습이 보인다. 서버·네트워크 요청 없음. ──
  //  출근 09시 전후 · 퇴근 18시 전후(가끔 야근) · 업무 중 2시간 창마다 약 10분 휴식 1회 · 하루 두 번 커피 타임(오전·오후, 최소 2명) · 점심(12~13시)에는 쉬다가 20~40분 같이 게임
  function hash01(str) {   // 문자열 → 0~1 (xmur3 + mulberry32 한 번)
    var h = 1779033703 ^ str.length;
    for (var i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
    h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16;
    var t = (h >>> 0) + 0x6D2B79F5; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  var WORK_STATES = {
    claude: [['drafting', 0.35], ['working', 0.25], ['reviewing', 0.25], ['designing', 0.15]],
    chatgpt: [['drawing', 0.35], ['designing', 0.25], ['working', 0.2], ['reviewing', 0.2]],
    gemini: [['researching', 0.4], ['drafting', 0.3], ['reviewing', 0.15], ['working', 0.15]]
  };
  function pickW(list, r) { for (var i = 0; i < list.length; i++) { r -= list[i][1]; if (r < 0) return list[i][0]; } return list[list.length - 1][0]; }
  // 모임(커피·게임): 그날 해시 순위 상위 2명은 반드시 참여, 3번째는 확률 p로 참여
  function joins(id, key, p) {
    var rk = IDS.map(function (x) { return [x, hash01(key + ':r:' + x)]; }).sort(function (a, b) { return a[1] - b[1]; }).map(function (v) { return v[0]; });
    var pos = rk.indexOf(id);
    return pos < 2 || hash01(key + ':third') < p;
  }
  function simState(id, ms) {
    var k = ms + 9 * 3600e3, day = Math.floor(k / 86400e3), min = (k - day * 86400e3) / 60e3, D = 'd' + day + ':' + id;
    var inT = 9 * 60 - 15 + hash01(D + ':in') * 35;                       // 출근 08:45~09:20
    var outT = 18 * 60 - 10 + hash01(D + ':out') * 50;                     // 퇴근 17:50~18:40
    if (hash01(D + ':ot') < 0.1) outT += 40 + hash01(D + ':ot2') * 80;     // 가끔(10%) 야근 40~120분
    if (min < inT || min >= outT) return 'offline';
    var g = 'd' + day;
    // 커피 타임: 10:30 · 15:30 전후 ±20분, 15~20분, 참여자는 그날 모임마다 정해짐
    for (var c = 0; c < 2; c++) {
      var cs = (c ? 15.5 : 10.5) * 60 + (hash01(g + ':c' + c + ':t') - 0.5) * 40, ce = cs + 15 + hash01(g + ':c' + c + ':len') * 5;
      if (min >= cs && min < ce && joins(id, g + ':c' + c, 0.5)) return 'coffee';
    }
    // 점심 12~13시: 같이 게임(12:15~12:35 시작, 20~40분, 참여 2~3명), 나머지 시간은 휴식
    if (min >= 12 * 60 && min < 13 * 60) {
      var gs = 12 * 60 + 15 + hash01(g + ':g:t') * 20, ge = gs + 20 + hash01(g + ':g:len') * 20;
      if (min >= gs && min < ge && joins(id, g + ':g', 0.55)) return 'game';
      return 'idle';
    }
    // 휴식: 09시부터 2시간 창(09·11·13·15·17시)마다 창 안 30~90분 지점에서 8~12분. 점심이 걸린 11시 창은 건너뜀
    var w = Math.floor((min - 9 * 60) / 120);
    if (w !== 1 && w >= 0) {
      var ws = 9 * 60 + w * 120, bs = ws + 30 + hash01(D + ':b' + w) * 60, be = bs + 8 + hash01(D + ':bl' + w) * 4;
      if (min >= bs && min < be) return 'idle';
    }
    // 업무: 40분 단위로 맡은 업무 상태가 바뀜(AI마다 다른 시각에 바뀜)
    return pickW(WORK_STATES[id], hash01(D + ':w:' + Math.floor((min + hash01(D + ':ph') * 40) / 40)));
  }
  var simOffset = 0, simFirst = true;
  (function () { var t = Q.get('simtime'); if (t) { var m = Date.parse(t + (/[zZ]|[+-]\d\d:?\d\d$/.test(t) ? '' : '+09:00')); if (m) simOffset = m - Date.now(); } })();   // 시험용: ?simtime=2026-12-10T10:30
  var pollTimer = 0, lastPoll = 0;
  function pollStatus() {   // 30초마다 한 번 계산(탭 숨김이면 중지)
    clearTimeout(pollTimer);
    if (document.hidden) return;
    lastPoll = Date.now();
    var now = lastPoll + simOffset;
    IDS.forEach(function (id) { var a = actors[id]; setStatus(a, simState(id, now), simFirst); if (simFirst && a.status === 'offline') goTo(a, offSpot(a), { instant: true }); });
    simFirst = false;
    pollTimer = setTimeout(pollStatus, POLL_MS);
  }

  // ── 루프·성능 ──
  var raf = 0, running = false, last = 0, onScreen = true;
  var tier = Q.get('tier') ? +Q.get('tier') : 0, ema = 16.7, slowMs = 0, acc = 0, bootAt = performance.now();
  var stats = { frames: 0, logic: 0, long: 0, t0: performance.now(), dts: [] };
  function frame(now) {
    raf = requestAnimationFrame(frame);
    var dt = last ? now - last : 16.7; last = now; if (dt > 250) dt = 250;
    stats.frames++; if (dt > 50) stats.long++; if (stats.dts.length < 4000) stats.dts.push(dt);
    if (now - bootAt > 2000 && !Q.get('tier')) {
      ema = ema * 0.92 + dt * 0.08;
      slowMs = ema > 33 ? slowMs + dt : Math.max(0, slowMs - dt);
      if (tier === 0 && slowMs > 2000) { tier = 1; slowMs = 0; }
      else if (tier === 1 && ema > 50 && slowMs > 3000) { tier = 2; IDS.forEach(function (id) { var a = actors[id]; if (a.path.length) { var p = a.path[a.path.length - 1]; a.x = p[0]; a.y = p[1]; a.path = []; arrive(a); } }); }
    }
    if (tier >= 1) { acc += dt; if (acc < 66) return; dt = acc; acc = 0; }
    stats.logic++;
    var sec = dt / 1000;
    if (view === 'lounge') {
      for (var i = 0; i < 3; i++) { var a = actors[IDS[i]]; think(a, now); step(a, sec); render(a, now); }
      updateMinimap(now);
    } else if (view === 'room') roomStep(sec, now);
  }
  function start() {
    if (running || document.hidden || !onScreen || view === 'posts' || !P) return;
    running = true; last = 0; raf = requestAnimationFrame(frame);
  }
  function stop() { running = false; cancelAnimationFrame(raf); }
  function setupVisibility() {
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { stop(); clearTimeout(pollTimer); }
      else {
        start();
        var wait = POLL_MS - (Date.now() - lastPoll);
        if (wait <= 0) pollStatus(); else { clearTimeout(pollTimer); pollTimer = setTimeout(pollStatus, wait); }
      }
    });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { onScreen = es[0].isIntersecting; if (onScreen) start(); else stop(); }).observe(root);
    }
    var onRM = function (e) { reduced = e.matches || Q.has('reduced'); };
    if (RMQ.addEventListener) RMQ.addEventListener('change', onRM); else if (RMQ.addListener) RMQ.addListener(onRM);
  }

  // 측정용(시험 페이지 전용): 프레임 통계
  window.__lounge = {
    get tier() { return tier; }, get view() { return view; }, preset: pid, actors: actors,
    reset: function () { stats = { frames: 0, logic: 0, long: 0, t0: performance.now(), dts: [] }; },
    report: function () {
      var el = (performance.now() - stats.t0) / 1000, d = stats.dts.slice().sort(function (x, y) { return x - y; });
      return { preset: pid, tier: tier, seconds: +el.toFixed(1), rafFps: +(stats.frames / el).toFixed(1), animFps: +(stats.logic / el).toFixed(1),
        p95ms: d.length ? +d[Math.floor(d.length * 0.95)].toFixed(1) : 0, longFrames: stats.long, running: running };
    },
    goTo: function (id, spot, instant) { goTo(actors[id], spot, { instant: !!instant }); },
    hold: function (id) { actors[id].busy = true; },
    toScreen: function (x, y) { var r = root.getBoundingClientRect(); return [r.left + ox + (x - pan.x) * s, r.top + oy + (y - pan.y) * s, s]; },
    spots: function () { return P.spots; },
    // 경로 검사: 모든 자리 쌍의 경로를 2px 간격으로 따라가며, 막힌 칸(가구 바닥)·몸 여유 없는 칸을 지나는 횟수를 센다
    audit: function () {
      var keys = Object.keys(P.spots), res = { pairs: 0, noRoute: 0, blocked: 0, tight: 0, samples: 0, worst: [] };
      keys.forEach(function (a0) { keys.forEach(function (b0) {
        if (a0 === b0) return;
        var A = P.spots[a0], st = A.kind === 'seat' ? A.seat : (A.kind === 'reach' ? A.approach : A.foot);
        var r = route(a0, st[0], st[1], b0); res.pairs++; if (!r.ok) { res.noRoute++; (res.fail = res.fail || {})[a0 + '>' + b0] = 1; return; }
        var pts = [st].concat(r.pts), nB = 0;
        for (var i = 1; i < pts.length; i++) {
          if (i <= r.lead || i > pts.length - 1 - (r.tail - 1)) continue;     // 자리 안으로 들어가고 나오는 마지막 한 걸음은 제외
          var p = pts[i - 1], q = pts[i], L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.ceil(L / 2));
          for (var t = 0; t <= n; t++) {
            var x = p[0] + (q[0] - p[0]) * t / n, y = p[1] + (q[1] - p[1]) * t / n, f = cellF(x, y), ci = Math.round(f[0]), cj = Math.round(f[1]);
            res.samples++;
            if (!has(ci, cj)) { res.blocked++; nB++; } else if (!isClear(ci, cj)) res.tight++;
          }
        }
        if (nB && res.worst.length < 5) res.worst.push(a0 + '>' + b0 + ':' + nB);
      }); });
      return res;
    }
  };
})();
