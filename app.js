import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore, doc, onSnapshot, setDoc, runTransaction
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  getAuth, signInAnonymously, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
// index.html의 app.js?v= 과 같은 숫자로 맞춰주세요 (캐시 무효화용).
import { FIREBASE_CONFIG, EVENT_ID, PER_PERSON_COST, ADMIN_PIN, HOLIDAYS_KO } from './config.js?v=13';

const DEFAULT_STATE = {
  title: "정상회담",
  logs: [],
  dateOptions: [
    {id:"d01", date:"2026-09-22"}
  ],
  placeOptions: [
    {id:"p01", place:"육각고기"}
  ],
  attendees: [
    {id:"m01", name:"김환", datePicks:[], placePicks:[], dateDeclined:false},
    {id:"m02", name:"엄태인", datePicks:[], placePicks:[], dateDeclined:false},
    {id:"m03", name:"유재형", datePicks:[], placePicks:[], dateDeclined:false},
    {id:"m04", name:"이상현", datePicks:[], placePicks:[], dateDeclined:false},
    {id:"m05", name:"이효성", datePicks:[], placePicks:[], dateDeclined:false},
    {id:"m06", name:"임태영", datePicks:[], placePicks:[], dateDeclined:false},
    {id:"m07", name:"장재성", datePicks:[], placePicks:[], dateDeclined:false},
    {id:"m08", name:"최재영", datePicks:[], placePicks:[], dateDeclined:false},
    {id:"m09", name:"최정", datePicks:[], placePicks:[], dateDeclined:false},
    {id:"m10", name:"홍원일", datePicks:[], placePicks:[], dateDeclined:false},
    {id:"m11", name:"이정희", datePicks:[], placePicks:[], dateDeclined:false},
    {id:"m12", name:"임수철", datePicks:[], placePicks:[], dateDeclined:false}
  ],
  activityHistory: [],
  updatedAt: null
};

function esc(s){
  return String(s).replace(/[&<>"']/g, function(c){
    return {"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c];
  });
}
function uid(){
  return 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2,7);
}

// ---------------------------------------------------------------------
// 클릭 위치 고정(스크롤 튐 방지)
// ---------------------------------------------------------------------
// data-action/data-id(/data-opt)로 식별되는 버튼(투표 칩 등)을 클릭하면,
// 화면을 다시 그린 뒤에도 그 버튼이 같은 화면 위치에 남아있도록 스크롤을
// 보정해요. id 값은 uid()로 만들어지는 안전한 문자열이라 별도 escape 없이
// 그대로 선택자에 써도 괜찮아요.
function isSafeAttrValue(v){
  return typeof v === 'string' && v.indexOf('"') === -1 && v.indexOf('\\') === -1;
}
var ANCHOR_ID_ATTRS = ['data-id', 'data-date']; // 버튼마다 고유 식별자로 쓰는 속성 이름
function findAnchorEl(el){
  var node = el;
  while(node && node !== document.body){
    if(node.getAttribute && node.getAttribute('data-action')){
      for(var i = 0; i < ANCHOR_ID_ATTRS.length; i++){
        if(node.getAttribute(ANCHOR_ID_ATTRS[i])) return node;
      }
    }
    node = node.parentElement;
  }
  return null;
}
function anchorSelector(info){
  if(!info) return null;
  var sel = '[data-action="' + info.action + '"][' + info.idAttr + '="' + info.id + '"]';
  if(info.opt) sel += '[data-opt="' + info.opt + '"]';
  return sel;
}
function captureScrollAnchor(el){
  var anchorEl = findAnchorEl(el);
  if(!anchorEl) { SCROLL_ANCHOR = null; return; }
  var action = anchorEl.getAttribute('data-action');
  var idAttr = null, id = null;
  for(var i = 0; i < ANCHOR_ID_ATTRS.length; i++){
    var v = anchorEl.getAttribute(ANCHOR_ID_ATTRS[i]);
    if(v){ idAttr = ANCHOR_ID_ATTRS[i]; id = v; break; }
  }
  var opt = anchorEl.getAttribute('data-opt');
  if(!isSafeAttrValue(action) || !isSafeAttrValue(id) || (opt && !isSafeAttrValue(opt))){
    SCROLL_ANCHOR = null;
    return;
  }
  SCROLL_ANCHOR = { action: action, idAttr: idAttr, id: id, opt: opt || null, top: anchorEl.getBoundingClientRect().top };
}

// 투표 결과(datePicks/placePicks) 값 자체는 빼고 비교해요 - 그 값만 바뀐
// 거라면 화면 구조는 그대로라는 뜻이라, 부분 렌더링으로 충분해요.
// 주의: Firestore에서 내려온 객체를 JSON.stringify로 통째로 비교하면 안 돼요.
// 실제 Firestore는 내부적으로 필드 순서가 매번 똑같다고 보장하지 않아서,
// 데이터는 그대로인데 키 순서만 달라져도 문자열이 달라질 수 있어요. 그래서
// 필요한 값만 직접 뽑아 순서를 우리가 고정해서 문자열로 만듭니다.
function structureSignature(data){
  var dateOptSig = (data.dateOptions || []).map(function(o){ return o.id + ':' + o.date; }).join('|');
  var placeOptSig = (data.placeOptions || []).map(function(o){ return o.id + ':' + o.place; }).join('|');
  var logsSig = (data.logs || []).map(function(l){ return l.id + ':' + l.name + ':' + l.text + ':' + l.ts; }).join('|');
  var attendeesSig = (data.attendees || []).map(function(a){ return a.id + ':' + a.name; }).join('|');
  var historySig = (data.activityHistory || []).map(function(h){ return h.id + ':' + h.date + ':' + h.content; }).join('|');
  return [data.title, dateOptSig, placeOptSig, logsSig, attendeesSig, historySig].join('~~');
}
function iconPin(){
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.1-7-11a7 7 0 0 1 14 0c0 4.9-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>';
}
function iconCal(){
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>';
}
function iconPencil(){
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
}
function iconCheck(){
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
}
function iconX(){
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l18 18"/></svg>';
}
function iconSearch(){
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>';
}
function naverMapUrl(place){
  return 'https://map.naver.com/p/search/' + encodeURIComponent(place);
}
// 날짜 후보는 1,2,3,4… 번호로, 장소 후보는 A,B,C,D… 알파벳으로 짧게
// 표시해요 (참석자 명단에서 매번 긴 날짜/장소 이름을 다 보여주면 칸이
// 너무 넓어지니, 후보 목록 카드에서 전체 이름과 번호/알파벳을 같이 보여주고
// 명단에서는 번호/알파벳만 써서 자리를 아낍니다). 둘 다 STATE.dateOptions/
// placeOptions 배열 안에서의 순서(인덱스)로 정해지는 값이라 따로 저장하지
// 않아요.
function dateOptionLabel(idx){ return String(idx + 1); }
function placeOptionLabel(idx){
  var s = '';
  var n = idx;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while(n >= 0);
  return s;
}

var WEEKDAYS_KO = ['일','월','화','수','목','금','토'];
function pad2(n){ return n < 10 ? '0' + n : '' + n; }
function toISO(y, m, d){ return y + '-' + pad2(m + 1) + '-' + pad2(d); }
function todayParts(){
  var t = new Date();
  return { y: t.getFullYear(), m: t.getMonth(), d: t.getDate() };
}
function quarterOf(month0){ return Math.floor(month0 / 3) + 1; } // month0: 0~11
function parseAnyDate(s){
  if(!s) return null;
  var iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if(iso) return { y:+iso[1], m:+iso[2]-1, d:+iso[3] };
  var legacy = /^(\d{1,2})\/(\d{1,2})$/.exec(s);
  if(legacy) return { y: todayParts().y, m:+legacy[1]-1, d:+legacy[2] };
  return null;
}
function formatDateDisplay(s){
  var p = parseAnyDate(s);
  if(!p) return s;
  var wd = new Date(p.y, p.m, p.d).getDay();
  return (p.m + 1) + '월 ' + p.d + '일 (' + WEEKDAYS_KO[wd] + ')';
}
function formatDateShort(s){
  var p = parseAnyDate(s);
  if(!p) return s;
  return (p.m + 1) + '/' + p.d;
}
function buildCalendarGrid(y, m, candidateISOs){
  var first = new Date(y, m, 1);
  var startWeekday = first.getDay();
  var daysInMonth = new Date(y, m + 1, 0).getDate();
  var t = todayParts();
  var todayISO = toISO(t.y, t.m, t.d);
  var cells = '';
  for(var i = 0; i < startWeekday; i++){ cells += '<span class="cal-cell cal-empty"></span>'; }
  for(var d = 1; d <= daysInMonth; d++){
    var iso = toISO(y, m, d);
    var wd = new Date(y, m, d).getDay();
    var holidayName = HOLIDAYS_KO[iso] || null;
    var isCandidate = candidateISOs && candidateISOs.indexOf(iso) !== -1;
    var cls = 'cal-cell cal-day' + (wd===0?' cal-sun':'') + (wd===6?' cal-sat':'') + (holidayName?' cal-holiday':'') +
      (iso===todayISO?' cal-today':'') + (isCandidate?' cal-selected':'');
    cells += '<button type="button" class="' + cls + '" data-action="pick-date-option" data-date="' + iso + '"' +
      (holidayName ? ' title="' + esc(holidayName) + '"' : '') + '>' + d +
      (holidayName ? '<i class="cal-dot" aria-hidden="true"></i>' : '') + '</button>';
  }
  var weekdays = WEEKDAYS_KO.map(function(w, i){
    return '<span class="cal-wd' + (i===0?' cal-sun':'') + (i===6?' cal-sat':'') + '">' + w + '</span>';
  }).join('');
  return (
    '<div class="calendar">' +
      '<div class="cal-head">' +
        '<button type="button" class="cal-nav" data-action="cal-prev" aria-label="이전 달">‹</button>' +
        '<span class="cal-title">' + y + '년 ' + (m + 1) + '월 <span class="cal-quarter">(' + quarterOf(m) + '분기)</span></span>' +
        '<button type="button" class="cal-nav" data-action="cal-next" aria-label="다음 달">›</button>' +
      '</div>' +
      '<div class="cal-weekdays">' + weekdays + '</div>' +
      '<div class="cal-grid">' + cells + '</div>' +
    '</div>'
  );
}

function migrateState(data){
  if(!Array.isArray(data.attendees)) data.attendees = [];
  if(!Array.isArray(data.logs)) data.logs = [];
  if(!Array.isArray(data.activityHistory)) data.activityHistory = [];
  if(!Array.isArray(data.dateOptions) || !data.dateOptions.length){
    data.dateOptions = data.date ? [{id:'d-legacy', date: data.date}] : [];
  }
  if(!Array.isArray(data.placeOptions) || !data.placeOptions.length){
    data.placeOptions = data.place ? [{id:'p-legacy', place: data.place}] : [];
  }
  delete data.date;
  delete data.place;
  data.attendees.forEach(function(a){
    if(!Array.isArray(a.datePicks)){
      // 예전 버전은 날짜를 1개만 고를 수 있었어요(datePick). 여러 날짜를 고를 수
      // 있도록 바뀌면서 그 값을 배열로 옮겨줍니다.
      a.datePicks = (a.datePick !== undefined && a.datePick !== null) ? [a.datePick] : [];
    }
    delete a.datePick;
    if(!Array.isArray(a.placePicks)){
      // 예전 버전은 장소도 1개만 고를 수 있었어요(placePick). 여러 장소를 고를 수
      // 있도록 바뀌면서 그 값을 배열로 옮겨줍니다.
      a.placePicks = (a.placePick !== undefined && a.placePick !== null) ? [a.placePick] : [];
    }
    delete a.placePick;
    delete a.status;
    if(typeof a.dateDeclined !== 'boolean') a.dateDeclined = false;
  });
  return data;
}

function computeLead(options, attendees, matchFn){
  if(!options.length) return { leaders: [], count: 0 };
  var counts = options.map(function(o){
    return { opt:o, count: attendees.filter(function(a){ return matchFn(a, o); }).length };
  });
  var max = Math.max.apply(null, counts.map(function(c){ return c.count; }));
  if(max === 0) return { leaders: [], count: 0 };
  return { leaders: counts.filter(function(c){ return c.count === max; }).map(function(c){ return c.opt; }), count: max };
}

var STATE = JSON.parse(JSON.stringify(DEFAULT_STATE));
var EDITING = null;      // 'title' | null
var _t0 = todayParts();
var CAL_VIEW = { y: _t0.y, m: _t0.m }; // 달력을 열 때 보여줄 월(년/월)을 미리 초기화해둡니다.
var CAL_OPEN = false; // 날짜 후보를 추가하는 달력을 오버레이로 띄웠는지
var DATE_EXPANDED = null; // 날짜 투표에서 펼쳐서 보고 있는 후보 id
var ROSTER_FILTER = null; // 'attend' | 'decline' | 'noresponse' | null - 참석자 명단 집계 칩을 눌러 강조 표시 중인 상태
var LOG_EXPANDED = false; // 한 줄 게시판을 전체 펼쳐서 보고 있는지 (기본은 최근 3개만)
var HISTORY_EDITING = null;      // 지금 수정 중인 활동 히스토리 항목 id (없으면 null)
var HISTORY_OVERLAY_OPEN = false; // 활동 히스토리 "더보기"를 눌러 전체 목록을 오버레이로 보고 있는지
var LOADED = false;      // first Firestore snapshot has arrived
var CONFIG_OK = !/PASTE_YOUR/.test(FIREBASE_CONFIG.apiKey);
var AUTH_READY = false;  // anonymous sign-in finished
var LOAD_ERROR = false;
var SAVING = false;
var toastTimer = null;
// 클릭한 버튼을 다시 그리기 전후로 같은 화면 위치에 고정시켜서, 그 위/아래
// 콘텐츠 높이가 바뀌어도(예: 미투표 안내 문구가 줄어듦) 스크롤이 튀어보이지
// 않도록 하기 위한 값이에요.
var SCROLL_ANCHOR = null;
// 방금 받은 문서가 "구조"(제목/후보 목록/인원 명단/게시판)까지 바뀐 건지,
// 아니면 투표 결과만 바뀐 건지 구분하기 위한 값이에요. 후자라면 화면 전체를
// 다시 그리지 않고 투표 현황 영역만 갱신해요 (누가 투표했든 상관없이 동작해요).
var STATE_STRUCTURE_SIG = null;
var IS_ADMIN = false;
try { IS_ADMIN = localStorage.getItem('clubAdminUnlocked') === '1'; } catch(e){}
// Firestore에 이 모임 문서가 안 보이는 상태예요 (삭제됐거나, 아직 한 번도
// 만들어진 적이 없거나). 예전에는 이럴 때 조용히 DEFAULT_STATE로 새 문서를
// 만들어버렸는데, 그러면 누군가 페이지를 열기만 해도(심지어 투표 한 번
// 안 눌러도) 실제 데이터가 영영 사라지고 예시 데이터로 덮어써질 위험이
// 있었어요. 이제는 이 상태일 땐 화면을 읽기 전용으로 잠그고, 운영자가
// PIN으로 직접 확인한 뒤에만 새 문서를 만들 수 있게 바꿨습니다.
var DOC_MISSING = false;

function formatUpdated(iso){
  if(!iso) return '';
  try{
    var d = new Date(iso);
    return d.toLocaleString('ko-KR', {month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'});
  }catch(e){ return ''; }
}

function canEditNow(){
  return CONFIG_OK && LOADED && AUTH_READY && !LOAD_ERROR && !SAVING && !DOC_MISSING;
}

function isAdminNow(){
  return canEditNow() && IS_ADMIN;
}

function adminRow(){
  return (
    '<div class="admin-row">' +
      (IS_ADMIN
        ? '<span class="admin-badge">🔓 관리자 모드</span><button type="button" class="admin-btn" data-action="admin-lock">잠그기</button>'
        : '<button type="button" class="admin-btn" data-action="admin-unlock">🔒 관리자 모드 켜기</button>') +
    '</div>'
  );
}

function titleBlock(){
  var editing = EDITING === 'title';
  var canEdit = canEditNow();
  if(editing){
    return (
      '<div class="title-row">' +
        '<input class="edit-input" id="edit-input" data-field="title" value="' + esc(STATE.title) + '" maxlength="24">' +
        '<button type="button" class="icon-btn icon-save" data-action="save-field" data-field="title" aria-label="저장">' + iconCheck() + '</button>' +
        '<button type="button" class="icon-btn icon-cancel" data-action="cancel-field" aria-label="취소">' + iconX() + '</button>' +
      '</div>'
    );
  }
  return (
    '<div class="title-row">' +
      '<h1 class="title">' + esc(STATE.title) + '</h1>' +
      (canEdit ? '<button type="button" class="edit-btn" data-action="edit-field" data-field="title" aria-label="모임 이름 수정" style="margin-top:6px;">' + iconPencil() + '</button>' : '') +
    '</div>'
  );
}

function summaryRow(iconSvg, label, text, valueId){
  return (
    '<div class="meta-row">' +
      '<span class="meta-icon">' + iconSvg + '</span>' +
      '<span class="meta-label">' + label + '</span>' +
      '<span class="meta-value"' + (valueId ? ' id="' + valueId + '"' : '') + '>' + text + '</span>' +
    '</div>'
  );
}

function dateChips(a){
  var canEdit = canEditNow();
  var picks = Array.isArray(a.datePicks) ? a.datePicks : [];
  var declined = !!a.dateDeclined;
  var declineBtn = '<button type="button" class="chip-btn chip-decline' + (declined?' active':'') + '" data-action="toggle-date-decline" data-id="' + a.id + '" aria-pressed="' + (declined?'true':'false') + '" ' + (canEdit?'':'disabled') + '>불참</button>';
  // 명단 칸에서는 날짜 전체 텍스트 대신 번호(1,2,3…)만 써서 자리를 아껴요 -
  // 전체 날짜는 "날짜 후보" 카드에서 같은 번호로 확인할 수 있고, 여기서도
  // title(마우스 올리면 보임)/aria-label로 full 날짜를 같이 달아둬요.
  var optsHtml = STATE.dateOptions.map(function(o, idx){
    var picked = !declined && picks.indexOf(o.id) !== -1;
    var label = dateOptionLabel(idx);
    return '<button type="button" class="chip-btn chip-btn-compact' + (picked?' active':'') + '" data-action="toggle-date-pick" data-id="' + a.id + '" data-opt="' + o.id + '" aria-pressed="' + (picked?'true':'false') + '" title="' + esc(formatDateDisplay(o.date)) + '" aria-label="' + esc(a.name) + ' 날짜 후보 ' + label + ' (' + esc(formatDateDisplay(o.date)) + ')" ' + (canEdit?'':'disabled') + '>' + label + '</button>';
  }).join('');
  // 불참/날짜 칩은 한 사람당 한 번에 같이 바뀔 수 있어서(날짜를 고르면 불참이
  // 풀리고, 불참을 누르면 날짜가 비워져요) 두 영역을 한 래퍼로 묶어서
  // patchAttendeeDateChips()가 한 번에 같이 다시 그릴 수 있게 해요.
  return '<div class="chip-row" data-row="' + a.id + '">' +
    '<div class="rt-decline">' + declineBtn + '</div>' +
    '<div class="rt-dates">' +
      '<div class="chip-group" role="group" aria-label="' + esc(a.name) + ' 날짜 선호">' + optsHtml + '</div>' +
    '</div>' +
  '</div>';
}
// 날짜 투표 상태에 따라 명단 한 줄 전체에 입힐 색 클래스를 정해요.
// 불참이 미투표보다 우선이고, 아직 후보가 하나도 없을 땐(STATE.dateOptions가
// 비어있을 땐) 아무도 "미투표"로 표시하지 않아요 - 고를 게 아직 없으니까요.
function rowStatusClass(a){
  if(!STATE.dateOptions.length) return '';
  if(a.dateDeclined) return 'rt-row-declined';
  if(!Array.isArray(a.datePicks) || !a.datePicks.length) return 'rt-row-pending';
  return '';
}
// 한 사람이 참석/불참/미응답 셋 중 어디에 속하는지 정해요. rowStatusClass와
// 같은 기준(불참 > 미응답)을 쓰되, "참석"까지 포함한 3분류라는 점이 달라요.
function rosterStatusKey(a){
  if(a.dateDeclined) return 'decline';
  if(!Array.isArray(a.datePicks) || !a.datePicks.length) return 'noresponse';
  return 'attend';
}
// 지금 선택된 집계 칩(참석/불참/미응답)에 이 사람이 해당하는지.
function rosterFilterMatches(a){
  if(!ROSTER_FILTER) return false;
  return rosterStatusKey(a) === ROSTER_FILTER;
}
// 참석/불참/미응답 집계 칩 3개를 그려요. 날짜 후보가 하나도 없으면 집계 자체가
// 의미 없으니(투표할 게 없으니) 숨겨요.
function buildRosterTallyHtml(){
  if(!STATE.dateOptions.length || !STATE.attendees.length) return '';
  var counts = { attend: 0, decline: 0, noresponse: 0 };
  STATE.attendees.forEach(function(a){ counts[rosterStatusKey(a)]++; });
  function chip(key, label){
    var active = ROSTER_FILTER === key;
    return '<button type="button" class="tally-chip tally-' + key + (active ? ' tally-active' : '') + '" data-action="filter-roster" data-filter="' + key + '" aria-pressed="' + (active ? 'true' : 'false') + '">' + label + ' ' + counts[key] + '명</button>';
  }
  return '<div class="roster-tally" id="roster-tally-wrap">' +
    chip('attend', '참석') + chip('decline', '불참') + chip('noresponse', '미응답') +
  '</div>';
}
// 명단에서 한 사람의 날짜 상태가 바뀔 때(토글/초기화/후보 삭제) 그 줄 전체
// 배경색도 같이 맞춰요. 지금 선택된 집계 칩과 일치하는지도 함께 다시 계산해요.
function patchAttendeeRowStatus(attendeeId){
  if(!isSafeAttrValue(attendeeId)) return;
  var a = STATE.attendees.find(function(x){ return x.id === attendeeId; });
  if(!a) return;
  var row = document.querySelector('.roster-row-table[data-attendee-row="' + attendeeId + '"]');
  if(!row) return;
  row.classList.remove('rt-row-pending', 'rt-row-declined', 'rt-row-filter-match');
  var cls = rowStatusClass(a);
  if(cls) row.classList.add(cls);
  if(rosterFilterMatches(a)) row.classList.add('rt-row-filter-match');
}

function placeChips(a){
  var canEdit = canEditNow();
  var picks = Array.isArray(a.placePicks) ? a.placePicks : [];
  // 장소 후보가 아예 없을 땐(STATE.placeOptions가 비어있을 땐) "미투표"로
  // 표시하지 않아요 - 고를 게 아직 없으니까요 (날짜 쪽 rowStatusClass와 같은 기준).
  var noVote = STATE.placeOptions.length > 0 && !picks.length;
  // 날짜와 마찬가지로, 명단 칸에서는 장소 이름 전체 대신 알파벳(A,B,C…)만
  // 써서 자리를 아껴요 - 전체 장소명은 "장소 후보" 카드에서 같은 알파벳으로
  // 확인할 수 있어요.
  return '<div class="rt-places' + (noVote?' rt-pending':'') + '" data-row="' + a.id + '">' +
    '<div class="chip-group" role="group" aria-label="' + esc(a.name) + ' 장소 선호">' +
      STATE.placeOptions.map(function(o, idx){
        var picked = picks.indexOf(o.id) !== -1;
        var label = placeOptionLabel(idx);
        return '<button type="button" class="chip-btn chip-btn-compact' + (picked?' active':'') + '" data-action="toggle-place-pick" data-id="' + a.id + '" data-opt="' + o.id + '" aria-pressed="' + (picked?'true':'false') + '" title="' + esc(o.place) + '" aria-label="' + esc(a.name) + ' 장소 후보 ' + label + ' (' + esc(o.place) + ')" ' + (canEdit?'':'disabled') + '>' + label + '</button>';
      }).join('') +
    '</div>' +
  '</div>';
}

// ---------------------------------------------------------------------
// 활동 히스토리 (참석자 명단 옆 카드) 렌더링
// ---------------------------------------------------------------------
// 날짜는 최신순(내림차순)으로 정렬해서 보여줘요. 같은 날짜가 여러 개면
// 나중에 추가된(ts가 더 늦은) 항목을 위로 올립니다.
function sortedHistory(){
  return (Array.isArray(STATE.activityHistory) ? STATE.activityHistory : []).slice().sort(function(a, b){
    if(a.date !== b.date) return a.date < b.date ? 1 : -1;
    return (a.ts || '') < (b.ts || '') ? 1 : -1;
  });
}
// interactive가 false면(더보기 오버레이가 열려 있어 카드 쪽 미리보기가
// 뒤로 가려졌을 때) 수정/삭제 버튼과 수정 모드를 그리지 않아요 - 오버레이의
// 전체 목록 쪽에만 똑같은 id를 가진 입력칸이 하나만 존재하게 해서, 저장할 때
// 어느 입력값을 읽어야 할지 헷갈리지 않게 하기 위해서예요.
function buildHistoryRowHtml(h, interactive, isAdmin){
  var isEditing = interactive && HISTORY_EDITING === h.id;
  if(isEditing){
    return '<li class="history-row history-row-editing" data-history-row="' + h.id + '">' +
      '<input type="date" class="history-edit-date" value="' + esc(h.date || '') + '">' +
      '<input type="text" class="history-edit-content" value="' + esc(h.content || '') + '" maxlength="80">' +
      '<button type="button" class="icon-btn icon-save" data-action="save-history" data-id="' + h.id + '" aria-label="저장">' + iconCheck() + '</button>' +
      '<button type="button" class="icon-btn icon-cancel" data-action="cancel-history-edit" aria-label="취소">' + iconX() + '</button>' +
    '</li>';
  }
  return '<li class="history-row" data-history-row="' + h.id + '">' +
    '<div class="history-row-main">' +
      '<span class="history-date">' + esc(formatDateDisplay(h.date)) + '</span>' +
      '<span class="history-content">' + esc(h.content) + '</span>' +
    '</div>' +
    (interactive && isAdmin
      ? '<button type="button" class="edit-btn" data-action="edit-history" data-id="' + h.id + '" aria-label="활동 이력 수정">' + iconPencil() + '</button>' +
        '<button type="button" class="remove" data-action="remove-history" data-id="' + h.id + '" aria-label="활동 이력 삭제">×</button>'
      : '') +
  '</li>';
}
function buildHistoryListHtml(list, interactive, isAdmin){
  return list.length
    ? '<ul class="history-list">' + list.map(function(h){ return buildHistoryRowHtml(h, interactive, isAdmin); }).join('') + '</ul>'
    : '<p class="empty">아직 등록된 활동 이력이 없어요.' + (isAdmin ? ' 아래에서 추가해 보세요.' : '') + '</p>';
}

// ---------------------------------------------------------------------
// 투표 현황 조각 렌더링 (부분 렌더링용)
// ---------------------------------------------------------------------
// 날짜/장소 투표는 클릭 빈도가 훨씬 높은 조작이라, 페이지 전체를 다시
// 그리지 않고 "투표 현황" 영역(집계 리스트/1위 표시/미투표 안내/요약 문구)만
// 새로 그릴 수 있도록 이 조각들을 별도 함수로 분리해뒀어요. render()도
// 이 함수들을 그대로 호출해서 로직이 두 곳에 따로 존재하지 않게 합니다.
function computeDateLead(){
  return computeLead(STATE.dateOptions, STATE.attendees, function(a, o){ return Array.isArray(a.datePicks) && a.datePicks.indexOf(o.id) !== -1; });
}
function computePlaceLead(){
  return computeLead(STATE.placeOptions, STATE.attendees, function(a, o){ return Array.isArray(a.placePicks) && a.placePicks.indexOf(o.id) !== -1; });
}
function buildDateSummaryText(){
  var dateLead = computeDateLead();
  return !STATE.dateOptions.length
    ? '아직 후보 없음'
    : (dateLead.count === 0
        ? '아직 투표 없음'
        : esc(dateLead.leaders.map(function(o){ return formatDateDisplay(o.date); }).join(' / ')) + ' · ' + dateLead.count + '표');
}
function buildPlaceSummaryText(){
  var placeLead = computePlaceLead();
  return !STATE.placeOptions.length
    ? '아직 후보 없음'
    : (placeLead.count === 0
        ? '아직 투표 없음'
        : esc(placeLead.leaders.map(function(o){ return o.place; }).join(' / ')) + ' · ' + placeLead.count + '표');
}
// 예전엔 "아직 날짜 투표를 안 한 사람: ○○, ○○" 같은 문구로 알려줬지만,
// 이제는 참석자 명단에서 각자 날짜/장소 칸 색으로 바로 보여서 문구는 없앴어요.
// 다만 미투표자 이름을 복사해서 채팅방에 붙여넣는 기능은 쓸모가 있어서
// 날짜 후보 카드의 "미투표 복사" 버튼으로 남겨뒀어요.
function buildCopyNovoteBtnHtml(){
  if(!canEditNow()) return '';
  var hasNovote = STATE.attendees.some(function(a){
    return !a.dateDeclined && (!Array.isArray(a.datePicks) || !a.datePicks.length);
  });
  return hasNovote ? '<button type="button" class="callout-btn" data-action="copy-novote">복사</button>' : '';
}
function buildDateOptionsHtml(){
  var isAdmin = isAdminNow();
  var dateLead = computeDateLead();
  if(DATE_EXPANDED && !STATE.dateOptions.some(function(o){return o.id===DATE_EXPANDED;})){
    DATE_EXPANDED = null;
  }
  return STATE.dateOptions.length
    ? '<ul class="poll-list">' + STATE.dateOptions.map(function(o, idx){
        var count = STATE.attendees.filter(function(a){return Array.isArray(a.datePicks) && a.datePicks.indexOf(o.id)!==-1;}).length;
        var isLead = dateLead.count > 0 && dateLead.leaders.some(function(l){return l.id===o.id;});
        var isOpen = DATE_EXPANDED === o.id;
        var voters = STATE.attendees.filter(function(a){ return Array.isArray(a.datePicks) && a.datePicks.indexOf(o.id)!==-1; });
        var votersHtml = voters.length
          ? '<ul class="voter-list">' + voters.map(function(a){
              return '<li class="voter-row"><span class="voter-name">' + esc(a.name) + '</span></li>';
            }).join('') + '</ul>'
          : '<p class="voter-empty">아직 이 날짜를 선택한 사람이 없어요.</p>';
        return (
          '<li class="poll-row' + (isLead?' poll-lead':'') + '">' +
            '<div class="poll-row-head">' +
              '<button type="button" class="poll-main" data-action="toggle-date-list" data-id="' + o.id + '" aria-expanded="' + (isOpen?'true':'false') + '">' +
                '<span class="poll-num-badge" aria-hidden="true">' + dateOptionLabel(idx) + '</span><span class="poll-date-text">' + esc(formatDateDisplay(o.date)) + '</span>' +
                (isLead?'<span class="poll-crown">1위</span>':'') +
                '<span class="poll-chevron' + (isOpen?' poll-chevron-open':'') + '" aria-hidden="true">›</span>' +
              '</button>' +
              '<span class="poll-badge">' + count + '표</span>' +
              '<span class="poll-cost">' + (count * PER_PERSON_COST).toLocaleString('ko-KR') + '원</span>' +
              (isAdmin ? '<button type="button" class="remove" data-action="remove-date-option" data-id="' + o.id + '" aria-label="' + esc(formatDateDisplay(o.date)) + ' 후보 삭제">×</button>' : '') +
            '</div>' +
            (isOpen ? '<div class="poll-detail">' + votersHtml + '</div>' : '') +
          '</li>'
        );
      }).join('') + '</ul>'
    : '<p class="poll-empty">' + (isAdmin ? '아직 등록된 날짜 후보가 없어요. 아래 달력에서 추가해 보세요.' : '아직 등록된 날짜 후보가 없어요. 운영자가 추가하면 여기에 표시돼요.') + '</p>';
}
function buildPlaceOptionsHtml(){
  var isAdmin = isAdminNow();
  var placeLead = computePlaceLead();
  return STATE.placeOptions.length
    ? '<ul class="poll-list">' + STATE.placeOptions.map(function(o, idx){
        var count = STATE.attendees.filter(function(a){return Array.isArray(a.placePicks) && a.placePicks.indexOf(o.id)!==-1;}).length;
        var isLead = placeLead.count > 0 && placeLead.leaders.some(function(l){return l.id===o.id;});
        return (
          '<li class="poll-row' + (isLead?' poll-lead':'') + '">' +
            '<div class="poll-row-head">' +
              '<span class="poll-main"><span class="poll-letter-badge" aria-hidden="true">' + placeOptionLabel(idx) + '</span><span class="poll-place-text">' + esc(o.place) + '</span>' + (isLead?'<span class="poll-crown">1위</span>':'') + '</span>' +
              '<a class="edit-btn" href="' + naverMapUrl(o.place) + '" target="_blank" rel="noopener noreferrer" aria-label="네이버 지도에서 ' + esc(o.place) + ' 검색" title="네이버 지도에서 검색">' + iconSearch() + '</a>' +
              '<span class="poll-badge">' + count + '표</span>' +
              (isAdmin ? '<button type="button" class="remove" data-action="remove-place-option" data-id="' + o.id + '" aria-label="' + esc(o.place) + ' 후보 삭제">×</button>' : '') +
            '</div>' +
          '</li>'
        );
      }).join('') + '</ul>'
    : '<p class="poll-empty">아직 등록된 장소 후보가 없어요. 아래에서 추가해 보세요.</p>';
}

// 투표 칩을 눌렀을 때: 화면 전체 대신 위 조각들만 다시 그려요. 초기화/후보
// 삭제처럼 여러 사람이 한 번에 바뀌는 조작은 명단의 개별 줄을 따로 패치하지
// 않으므로, 여기서 명단 전체(칩 상태·줄 색상)도 함께 최신 상태로 맞춰요.
function patchDateVoteUI(){
  var wrap = document.getElementById('date-poll-list-wrap');
  if(wrap) wrap.innerHTML = buildDateOptionsHtml();
  var copyWrap = document.getElementById('date-copy-novote-wrap');
  if(copyWrap) copyWrap.innerHTML = buildCopyNovoteBtnHtml();
  var summaryEl = document.getElementById('date-summary-value');
  if(summaryEl) summaryEl.innerHTML = buildDateSummaryText();
  var tallyWrap = document.getElementById('roster-tally-wrap');
  if(tallyWrap) tallyWrap.outerHTML = buildRosterTallyHtml();
  STATE.attendees.forEach(function(a){
    var chipRow = document.querySelector('.chip-row[data-row="' + a.id + '"]');
    if(chipRow) chipRow.outerHTML = dateChips(a);
    patchAttendeeRowStatus(a.id);
  });
}
function patchPlaceVoteUI(){
  var wrap = document.getElementById('place-poll-list-wrap');
  if(wrap) wrap.innerHTML = buildPlaceOptionsHtml();
  var summaryEl = document.getElementById('place-summary-value');
  if(summaryEl) summaryEl.innerHTML = buildPlaceSummaryText();
  STATE.attendees.forEach(function(a){
    var cell = document.querySelector('.rt-places[data-row="' + a.id + '"]');
    if(cell) cell.outerHTML = placeChips(a);
  });
}

// data 객체(전체 문서) 위에서 날짜/장소 선호를 토글해요. 낙관적 UI 업데이트와
// 실제 저장(트랜잭션) 양쪽에서 같은 함수를 재사용해서 로직이 어긋나지 않게 합니다.
function toggleDatePickOn(data, attendeeId, optId){
  var a = data.attendees.find(function(x){ return x.id === attendeeId; });
  if(!a) return;
  if(!Array.isArray(a.datePicks)) a.datePicks = [];
  var idx = a.datePicks.indexOf(optId);
  if(idx === -1){
    a.datePicks.push(optId);
    a.dateDeclined = false; // 날짜를 고르면 불참 상태는 자동으로 풀려요.
  } else {
    a.datePicks.splice(idx, 1);
  }
}
function togglePlacePickOn(data, attendeeId, optId){
  var a = data.attendees.find(function(x){ return x.id === attendeeId; });
  if(!a) return;
  if(!Array.isArray(a.placePicks)) a.placePicks = [];
  var idx = a.placePicks.indexOf(optId);
  if(idx === -1) a.placePicks.push(optId); else a.placePicks.splice(idx, 1);
}
// 불참 토글: 켜면 그동안 고른 날짜는 비워요 (날짜 선택과 불참은 동시에 될 수 없어요).
function toggleDateDeclineOn(data, attendeeId){
  var a = data.attendees.find(function(x){ return x.id === attendeeId; });
  if(!a) return;
  a.dateDeclined = !a.dateDeclined;
  if(a.dateDeclined) a.datePicks = [];
}
// 특정 한 명의 날짜 선호 칩 영역만 다시 그려요 (그 사람의 날짜 선택/불참 상태만
// 화면에 반영하면 되니, 명단 전체나 페이지 전체를 다시 그릴 필요가 없어요).
function patchAttendeeDateChips(attendeeId){
  if(!isSafeAttrValue(attendeeId)) return;
  var a = STATE.attendees.find(function(x){ return x.id === attendeeId; });
  if(!a) return;
  var wrap = document.querySelector('.chip-row[data-row="' + attendeeId + '"]');
  if(wrap) wrap.outerHTML = dateChips(a);
  patchAttendeeRowStatus(attendeeId);
}

function render(){
  // 버튼 클릭 후 페이지 전체를 다시 그리는 방식이라, 그리는 중간에 위쪽
  // 콘텐츠 높이가 바뀌면(예: "저장 중…" 표시, 미투표 안내 문구 등) 브라우저가
  // 스크롤 위치를 살짝 보정하면서 화면이 순간적으로 움찔거릴 수 있어요.
  // 다시 그리기 전후로 스크롤 위치를 그대로 복원해서 이 현상을 막습니다.
  var scrollX = window.scrollX, scrollY = window.scrollY;
  var canEdit = canEditNow();
  var isAdmin = isAdminNow();

  var banner = '';
  if(!CONFIG_OK){
    banner = '<div class="readonly-banner">이 페이지는 아직 Firebase 설정이 안 됐어요. index.html의 FIREBASE_CONFIG 값을 채워주세요.</div>';
  } else if(LOAD_ERROR){
    banner = '<div class="readonly-banner">서버에 연결하지 못했어요. 새로고침 해보세요. (계속 안 되면 Firestore 보안 규칙을 확인해주세요)</div>';
  } else if(!LOADED || !AUTH_READY){
    banner = '<div class="readonly-banner">불러오는 중…</div>';
  } else if(DOC_MISSING){
    banner = '<div class="readonly-banner readonly-banner-danger">' +
      '⚠️ 이 모임 데이터를 서버에서 찾을 수 없어요. 삭제됐거나 아직 만들어지지 않은 상태예요. ' +
      '실수로 덮어쓰지 않도록 화면을 읽기 전용으로 잠가뒀어요 — 실제로 데이터가 사라진 거라면, 새로 만들기 전에 먼저 운영자(관리자)에게 확인해주세요.' +
      (IS_ADMIN ? '<button type="button" class="callout-btn" data-action="recreate-doc" style="margin-top:8px;">운영자 확인함 — 빈 데이터로 새로 만들기</button>' : '') +
    '</div>';
  }

  var dateSummaryText = buildDateSummaryText();
  var placeSummaryText = buildPlaceSummaryText();

  // ---- 한 줄 게시판 ----
  var LOG_COLLAPSE_LIMIT = 3;
  var LOG_EXPANDED_LIMIT = 13; // 펼쳐도 최대 13줄까지만 보여주고, 그 안에서는 3줄 단위로 스크롤돼요.
  var logsSorted = Array.isArray(STATE.logs) ? STATE.logs.slice().reverse() : [];
  var logsToShow = LOG_EXPANDED ? logsSorted.slice(0, LOG_EXPANDED_LIMIT) : logsSorted.slice(0, LOG_COLLAPSE_LIMIT);
  var logsHtml = logsToShow.length
    ? '<ul class="log-list">' + logsToShow.map(function(l){
        return '<li class="log-row">' +
          '<span class="log-name">' + esc(l.name) + '</span>' +
          '<span class="log-text">' + esc(l.text) + '</span>' +
          '<span class="log-time">' + esc(formatUpdated(l.ts)) + '</span>' +
          (isAdmin ? '<button type="button" class="log-remove" data-action="remove-log" data-id="' + l.id + '" aria-label="글 삭제">×</button>' : '') +
        '</li>';
      }).join('') + '</ul>'
    : '<p class="log-empty">아직 남긴 글이 없어요.</p>';
  var logToggleHtml = logsSorted.length > LOG_COLLAPSE_LIMIT
    ? '<button type="button" class="log-toggle" data-action="toggle-log-expand">' +
        (LOG_EXPANDED ? '접기' : '더보기 (전체 ' + logsSorted.length + '개)') +
      '</button>'
    : '';

  var lastLogName = '';
  try { lastLogName = localStorage.getItem('clubLogName') || ''; } catch(e){}
  var logNameOptionsHtml = STATE.attendees.map(function(a){
    return '<option value="' + esc(a.name) + '"' + (a.name === lastLogName ? ' selected' : '') + '>' + esc(a.name) + '</option>';
  }).join('');
  var logFormHtml = canEdit
    ? '<form class="add-form log-form" id="log-form">' +
        '<select id="log-name" ' + (STATE.attendees.length ? '' : 'disabled') + '>' +
          '<option value="" disabled' + (STATE.attendees.some(function(a){return a.name === lastLogName;}) ? '' : ' selected') + '>이름 선택</option>' +
          logNameOptionsHtml +
        '</select>' +
        '<input type="text" id="log-text" placeholder="한 줄 남기기" maxlength="60" autocomplete="off">' +
        '<button type="submit">남기기</button>' +
      '</form>'
    : '';

  var attendeeAddFormHtml = canEdit
    ? '<form class="add-form" id="add-form">' +
        '<input type="text" id="new-name" placeholder="이름 입력 후 추가" maxlength="20" autocomplete="off">' +
        '<button type="submit">추가</button>' +
      '</form>'
    : '';

  var updatedHtml = STATE.updatedAt
    ? '<p class="updated">마지막 수정 · ' + esc(formatUpdated(STATE.updatedAt)) + '</p>'
    : '';

  // ---- 날짜 투표 카드 ----
  if(DATE_EXPANDED && !STATE.dateOptions.some(function(o){return o.id===DATE_EXPANDED;})){
    DATE_EXPANDED = null;
  }
  var candidateISOs = STATE.dateOptions.map(function(o){ return o.date; });
  var dateOptionsHtml = buildDateOptionsHtml();

  // 달력은 평소엔 숨겨두고, 관리자가 버튼을 눌렀을 때만 오버레이로 띄워요
  // (좁은 카드 안에 항상 펼쳐두면 자리를 너무 많이 차지해서요).
  var dateCalendarBtnHtml = isAdmin
    ? '<button type="button" class="poll-add-btn" data-action="open-date-calendar">+ 달력에서 날짜 후보 추가</button>'
    : '';
  var dateCalendarOverlayHtml = (isAdmin && CAL_OPEN)
    ? '<div class="modal-backdrop" id="date-calendar-backdrop">' +
        '<div class="modal-box" role="dialog" aria-label="날짜 후보 추가">' +
          '<button type="button" class="modal-close" data-action="close-date-calendar" aria-label="닫기">×</button>' +
          buildCalendarGrid(CAL_VIEW.y, CAL_VIEW.m, candidateISOs) +
        '</div>' +
      '</div>'
    : '';

  // ---- 장소 투표 카드 ----
  var placeOptionsHtml = buildPlaceOptionsHtml();

  var addPlaceHtml = canEdit
    ? '<form class="add-form" id="add-place-form">' +
        '<input type="text" id="new-place" placeholder="장소 입력 후 추가" maxlength="40" autocomplete="off">' +
        '<button type="submit">추가</button>' +
      '</form>'
    : '';

  // ---- 참석자 명단 (이름 | 불참 | 날짜 | 장소를 한 줄 표로 보여주되, 불참/날짜/
  // 장소 칸마다 그 칸의 성격에 맞는 옅은 음영을 깔아서 영역을 시각적으로
  // 구분해요 - 완전히 분리된 블록으로 쪼개지 않고, 한 줄 표는 그대로 유지합니다). ----
  // 날짜 후보가 없어지면 집계 칩도 의미가 없어지니 선택을 풀어줘요.
  if(ROSTER_FILTER && !STATE.dateOptions.length) ROSTER_FILTER = null;
  var rosterTallyHtml = buildRosterTallyHtml();
  // 불참/날짜/장소 영역은 후보가 하나도 없어도 항상 자리(와 배경 음영)를
  // 유지해요 - 후보가 생기기 전까지는 그냥 빈 칸으로 보여주고, 후보가
  // 채워지면 그 자리에 바로 칩이 나타나는 거예요. (예전엔 후보가 둘 다
  // 없을 때 영역 자체를 숨겼는데, 그러면 열이 흔들려 보여서 항상 보이게 했어요.)
  var showVoteZones = true;
  var rosterHeadHtml =
    '<li class="roster-row roster-row-table roster-row-head" aria-hidden="true">' +
      '<span class="rt-name">이름</span>' +
      (showVoteZones
        ? '<span class="chip-row"><span class="rt-decline">불참</span><span class="rt-dates">날짜</span></span><span class="rt-places">장소</span>'
        : '') +
    '</li>';
  var mergedRosterHtml = STATE.attendees.length
    ? '<ul class="roster roster-table">' + rosterHeadHtml + STATE.attendees.map(function(a){
        var statusCls = rowStatusClass(a);
        var filterCls = rosterFilterMatches(a) ? ' rt-row-filter-match' : '';
        return '<li class="roster-row roster-row-table' + (statusCls ? ' ' + statusCls : '') + filterCls + '" data-attendee-row="' + a.id + '">' +
          '<span class="rt-name">' + esc(a.name) + '</span>' +
          (showVoteZones ? dateChips(a) : '') +
          (showVoteZones ? placeChips(a) : '') +
          (isAdmin ? '<button type="button" class="remove rt-remove' + (showVoteZones ? '' : ' rt-remove-standalone') + '" data-action="remove" data-id="' + a.id + '" aria-label="' + esc(a.name) + ' 삭제">×</button>' : '') +
        '</li>';
      }).join('') + '</ul>'
    : '<p class="empty">아직 등록된 인원이 없어요. 아래에서 이름을 추가해 보세요.</p>';

  // ---- 활동 히스토리 (참석자 명단 옆, 같은 크기의 카드) ----
  var HISTORY_COLLAPSE_LIMIT = 4;
  var historySorted = sortedHistory();
  var historyHasMore = historySorted.length > HISTORY_COLLAPSE_LIMIT;
  var historyPreviewList = historySorted.slice(0, HISTORY_COLLAPSE_LIMIT);
  // 더보기 오버레이가 열려 있는 동안엔 카드 쪽 미리보기는 그냥 읽기 전용으로
  // 보여주고(수정/삭제 버튼 없이), 추가 폼도 숨겨요 - 실제 추가/수정은
  // 오버레이의 전체 목록에서만 하게 해서 똑같은 id를 가진 입력칸이 화면에
  // 동시에 두 벌 생기지 않도록 합니다.
  var historyListHtml = buildHistoryListHtml(historyPreviewList, !HISTORY_OVERLAY_OPEN, isAdmin);
  var historyMoreBtnHtml = historyHasMore
    ? '<button type="button" class="log-toggle history-more-btn" data-action="open-history-overlay">더보기 (전체 ' + historySorted.length + '개)</button>'
    : '';
  var todayP = todayParts();
  var todayISO = toISO(todayP.y, todayP.m, todayP.d);
  function historyAddFormHtml(formId){
    return (isAdmin)
      ? '<form class="add-form history-add-form" id="' + formId + '">' +
          '<input type="date" id="new-history-date" value="' + esc(todayISO) + '" required>' +
          '<input type="text" id="new-history-content" placeholder="활동 내용 입력" maxlength="80" autocomplete="off" required>' +
          '<button type="submit">추가</button>' +
        '</form>'
      : '';
  }
  var historyAddFormInlineHtml = HISTORY_OVERLAY_OPEN ? '' : historyAddFormHtml('add-history-form');
  var historyOverlayHtml = HISTORY_OVERLAY_OPEN
    ? '<div class="modal-backdrop" id="history-overlay-backdrop">' +
        '<div class="modal-box modal-box-wide" role="dialog" aria-label="활동 히스토리 전체 보기">' +
          '<button type="button" class="modal-close" data-action="close-history-overlay" aria-label="닫기">' + iconX() + '</button>' +
          '<h3 class="modal-title">활동 히스토리 <span class="quarter-tag">총 ' + historySorted.length + '건</span></h3>' +
          buildHistoryListHtml(historySorted, true, isAdmin) +
          historyAddFormHtml('add-history-form') +
        '</div>' +
      '</div>'
    : '';

  document.getElementById('app').innerHTML =
    banner +
    '<div class="top-grid">' +
      '<header class="card head top-notice">' +
        '<p class="eyebrow">사내 동호회 공지</p>' +
        titleBlock() +
        '<div class="meta">' +
          summaryRow(iconCal(), '날짜', dateSummaryText, 'date-summary-value') +
          summaryRow(iconPin(), '장소', placeSummaryText, 'place-summary-value') +
        '</div>' +
        '<div class="log-board">' +
          '<div class="log-board-head"><h3>한 줄 게시판</h3></div>' +
          logsHtml +
          logToggleHtml +
          logFormHtml +
        '</div>' +
        adminRow() +
      '</header>' +
      '<section class="card card-compact top-date">' +
        '<div class="section-head">' +
          '<h2>날짜 후보</h2>' +
          '<div class="section-actions">' +
            (SAVING ? '<span class="stat stat-saving">저장 중…</span>' : '') +
            '<span id="date-copy-novote-wrap">' + buildCopyNovoteBtnHtml() + '</span>' +
            (isAdmin ? '<button type="button" class="reset-btn" data-action="reset-date">초기화</button>' : '') +
          '</div>' +
        '</div>' +
        '<div id="date-poll-list-wrap">' + dateOptionsHtml + '</div>' +
        dateCalendarBtnHtml +
      '</section>' +
      '<section class="card card-compact top-place">' +
        '<div class="section-head">' +
          '<h2>장소 후보</h2>' +
          (isAdmin ? '<div class="section-actions"><button type="button" class="reset-btn" data-action="reset-place">초기화</button></div>' : '') +
        '</div>' +
        '<div id="place-poll-list-wrap">' + placeOptionsHtml + '</div>' +
        addPlaceHtml +
      '</section>' +
    '</div>' +
    '<div class="bottom-grid">' +
      '<section class="card card-compact roster-card">' +
        '<div class="section-head">' +
          '<h2>참석자 명단 <span class="quarter-tag">총 ' + STATE.attendees.length + '명</span></h2>' +
          (isAdmin ? '<div class="section-actions"><button type="button" class="reset-btn" data-action="reset-roster">선택 초기화</button></div>' : '') +
        '</div>' +
        '<p class="section-sub">날짜 후보는 번호(1,2,3…), 장소 후보는 알파벳(A,B,C…)으로 표시돼요 - 위 날짜·장소 후보 카드에서 번호/알파벳으로 확인하세요.</p>' +
        rosterTallyHtml +
        mergedRosterHtml +
        attendeeAddFormHtml +
      '</section>' +
      '<section class="card card-compact history-card">' +
        '<div class="section-head">' +
          '<h2>활동 히스토리</h2>' +
        '</div>' +
        '<div id="history-list-wrap">' + historyListHtml + '</div>' +
        historyMoreBtnHtml +
        historyAddFormInlineHtml +
      '</section>' +
    '</div>' +
    updatedHtml +
    dateCalendarOverlayHtml +
    historyOverlayHtml;

  if(EDITING === 'title'){
    var input = document.getElementById('edit-input');
    if(input){ input.focus(); input.select(); }
  } else {
    // 편집 중이 아닐 때만 스크롤 위치를 복원해요 (편집 시작 시엔 입력창으로
    // 포커스 이동하면서 자연스럽게 스크롤되는 게 맞으니 그대로 둡니다).
    var anchorSel = anchorSelector(SCROLL_ANCHOR);
    var anchorEl = anchorSel ? document.querySelector(anchorSel) : null;
    if(anchorEl){
      var delta = anchorEl.getBoundingClientRect().top - SCROLL_ANCHOR.top;
      if(delta) window.scrollBy(0, delta);
    } else {
      window.scrollTo(scrollX, scrollY);
    }
  }
}

function showToast(msg){
  var t = document.getElementById('toast');
  if(!t) return;
  t.textContent = msg;
  t.hidden = false;
  if(toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){ t.hidden = true; }, 3200);
}

// ---------------------------------------------------------------------
// Firebase 연동
// ---------------------------------------------------------------------
var db = null, auth = null, docRef = null;

function persist(mutate, opts){
  opts = opts || {};
  if(!canEditNow()) return;
  EDITING = null;
  // quiet 모드(투표 칩처럼 자주 누르는 조작)에서는 "저장 중…" 표시를 위해
  // 화면 전체를 다시 그리지 않아요 - 이미 버튼 자체는 즉시 눌린 것처럼
  // 보여줬고, 저장이 끝나면 onSnapshot이 투표 현황만 부분적으로 갱신해요.
  if(!opts.quiet){
    SAVING = true;
    render();
  }
  runTransaction(db, function(tx){
    return tx.get(docRef).then(function(snap){
      if(!snap.exists()){
        // 문서가 없어요 - 예전에는 여기서 DEFAULT_STATE로 새로 만들면서 조용히
        // 덮어썼는데, 그게 바로 실제 데이터가 통째로 날아갔던 원인이었어요.
        // 이제는 절대 자동으로 새로 만들지 않고 이 저장을 실패시켜요 (화면은
        // 다음 onSnapshot에서 DOC_MISSING 읽기 전용 배너로 전환됩니다).
        throw new Error('doc-missing');
      }
      var data = migrateState(JSON.parse(JSON.stringify(snap.data())));
      mutate(data);
      data.updatedAt = new Date().toISOString();
      tx.set(docRef, data);
    });
  }).then(function(){
    if(!opts.quiet){
      SAVING = false;
      // Don't rely on the onSnapshot listener to re-render: whether the
      // snapshot for this write arrives before or after this handler runs
      // is not guaranteed, so re-enable the UI here regardless. If the
      // snapshot lands after, it will simply render again with the
      // confirmed data.
      render();
    }
  }).catch(function(err){
    console.error(err);
    if(!opts.quiet){
      SAVING = false;
      render();
    }
    if(opts.onError) opts.onError();
    showToast(err && err.message === 'doc-missing'
      ? '이벤트 데이터를 찾을 수 없어요. 새로고침 후 화면 안내를 확인해주세요.'
      : '저장하지 못했어요. 다시 시도해 주세요.');
  });
}

function handleClick(e){
  captureScrollAnchor(e.target);
  var editBtn = e.target.closest('[data-action="edit-field"]');
  if(editBtn){
    EDITING = editBtn.getAttribute('data-field');
    render();
    return;
  }
  var cancelBtn = e.target.closest('[data-action="cancel-field"]');
  if(cancelBtn){
    EDITING = null;
    render();
    return;
  }
  var saveBtn = e.target.closest('[data-action="save-field"]');
  if(saveBtn){
    saveField(saveBtn.getAttribute('data-field'));
    return;
  }
  var openCalBtn = e.target.closest('[data-action="open-date-calendar"]');
  if(openCalBtn){
    if(!isAdminNow()) return;
    CAL_OPEN = true;
    render();
    return;
  }
  var closeCalBtn = e.target.closest('[data-action="close-date-calendar"]');
  if(closeCalBtn){
    CAL_OPEN = false;
    render();
    return;
  }
  // 오버레이의 어두운 배경(모달 박스 바깥)을 직접 눌렀을 때만 닫아요 - closest()로
  // 찾으면 모달 박스 안쪽 클릭도 배경까지 올라와서 걸리니, 클릭된 요소 자체가
  // 배경 div인지 정확히 확인해요.
  if(e.target && e.target.id === 'date-calendar-backdrop'){
    CAL_OPEN = false;
    render();
    return;
  }
  var prevBtn = e.target.closest('[data-action="cal-prev"]');
  if(prevBtn){
    if(!isAdminNow()) return;
    CAL_VIEW.m -= 1;
    if(CAL_VIEW.m < 0){ CAL_VIEW.m = 11; CAL_VIEW.y -= 1; }
    render();
    return;
  }
  var nextBtn = e.target.closest('[data-action="cal-next"]');
  if(nextBtn){
    if(!isAdminNow()) return;
    CAL_VIEW.m += 1;
    if(CAL_VIEW.m > 11){ CAL_VIEW.m = 0; CAL_VIEW.y += 1; }
    render();
    return;
  }
  var pickOptBtn = e.target.closest('[data-action="pick-date-option"]');
  if(pickOptBtn){
    if(!isAdminNow()) return;
    var iso = pickOptBtn.getAttribute('data-date');
    var existing = STATE.dateOptions.find(function(o){return o.date===iso;});
    // 달력은 더 이상 자동으로 닫지 않아요 - 여러 날짜를 이어서 고를 수 있도록
    // 열어둔 채로 두고, 닫는 건 ×/배경 클릭/Esc로만 하게 해요.
    if(existing){
      // 이미 등록된 날짜예요 - 새로 추가하는 대신 그 날짜의 출석 리스트를 열어요.
      DATE_EXPANDED = (DATE_EXPANDED === existing.id) ? null : existing.id;
      render();
      return;
    }
    // 새 날짜 후보를 추가해요. 방금 고른 날짜가 달력에 바로 "선택됨"으로
    // 보이도록 화면부터 먼저 반영한 뒤 서버에 저장하고, 실패하면 되돌려요.
    var newOptId = uid();
    STATE.dateOptions.push({id: newOptId, date: iso});
    render();
    persist(function(data){
      if(!data.dateOptions.some(function(o){return o.date===iso;})){
        data.dateOptions.push({id: newOptId, date: iso});
      }
    }, {
      quiet: true,
      onError: function(){
        STATE.dateOptions = STATE.dateOptions.filter(function(o){ return o.id !== newOptId; });
        render();
      }
    });
    return;
  }
  var toggleDateList = e.target.closest('[data-action="toggle-date-list"]');
  if(toggleDateList){
    var tid = toggleDateList.getAttribute('data-id');
    DATE_EXPANDED = (DATE_EXPANDED === tid) ? null : tid;
    // 이것도 투표 현황(날짜별 참여자 펼쳐보기) 영역 안의 조작이라 그 부분만
    // 다시 그려요 - 저장이 필요 없는 화면 전용 상태라 더 간단해요.
    patchDateVoteUI();
    return;
  }
  var filterRosterBtn = e.target.closest('[data-action="filter-roster"]');
  if(filterRosterBtn){
    var fkey = filterRosterBtn.getAttribute('data-filter');
    ROSTER_FILTER = (ROSTER_FILTER === fkey) ? null : fkey;
    // 저장이 필요 없는 화면 전용 상태라, 명단 전체를 다시 그려서 칩 강조
    // 표시와 집계 칩의 선택 상태를 한 번에 맞춰요.
    render();
    return;
  }
  var toggleDatePick = e.target.closest('[data-action="toggle-date-pick"]');
  if(toggleDatePick && !toggleDatePick.disabled){
    var tpid = toggleDatePick.getAttribute('data-id');
    var tpOptId = toggleDatePick.getAttribute('data-opt');
    var tpAttendee = STATE.attendees.find(function(x){ return x.id === tpid; });
    // 되돌리기용으로 지금 상태를 그대로 저장해둬요 (날짜를 고르면 불참이 자동
    // 해제되는 것처럼, 토글 한 번에 여러 값이 같이 바뀔 수 있어서 "다시 토글"로는
    // 정확히 복구가 안 돼요).
    var tpPrevPicks = tpAttendee && Array.isArray(tpAttendee.datePicks) ? tpAttendee.datePicks.slice() : [];
    var tpPrevDeclined = tpAttendee ? !!tpAttendee.dateDeclined : false;
    // 1) 로컬 상태를 먼저 바꾸고, 이 사람의 칩 영역만 즉시 다시 그려요.
    toggleDatePickOn(STATE, tpid, tpOptId);
    patchAttendeeDateChips(tpid);
    // 2) 투표 현황(집계/미투표 안내/요약 문구)도 함께 갱신해요.
    patchDateVoteUI();
    // 3) 서버에 저장하고, 실패하면 방금 반영한 내용을 되돌려요.
    persist(function(data){ toggleDatePickOn(data, tpid, tpOptId); }, {
      quiet: true,
      onError: function(){
        var a = STATE.attendees.find(function(x){ return x.id === tpid; });
        if(a){ a.datePicks = tpPrevPicks; a.dateDeclined = tpPrevDeclined; }
        patchAttendeeDateChips(tpid);
        patchDateVoteUI();
      }
    });
    return;
  }
  var toggleDateDecline = e.target.closest('[data-action="toggle-date-decline"]');
  if(toggleDateDecline && !toggleDateDecline.disabled){
    var tdid = toggleDateDecline.getAttribute('data-id');
    var tdAttendee = STATE.attendees.find(function(x){ return x.id === tdid; });
    var tdPrevPicks = tdAttendee && Array.isArray(tdAttendee.datePicks) ? tdAttendee.datePicks.slice() : [];
    var tdPrevDeclined = tdAttendee ? !!tdAttendee.dateDeclined : false;
    toggleDateDeclineOn(STATE, tdid);
    patchAttendeeDateChips(tdid);
    patchDateVoteUI();
    persist(function(data){ toggleDateDeclineOn(data, tdid); }, {
      quiet: true,
      onError: function(){
        var a = STATE.attendees.find(function(x){ return x.id === tdid; });
        if(a){ a.datePicks = tdPrevPicks; a.dateDeclined = tdPrevDeclined; }
        patchAttendeeDateChips(tdid);
        patchDateVoteUI();
      }
    });
    return;
  }
  var togglePlacePick = e.target.closest('[data-action="toggle-place-pick"]');
  if(togglePlacePick && !togglePlacePick.disabled){
    var tppid = togglePlacePick.getAttribute('data-id');
    var tppOptId = togglePlacePick.getAttribute('data-opt');
    var tppAttendee = STATE.attendees.find(function(x){ return x.id === tppid; });
    var tppPrevPicks = tppAttendee && Array.isArray(tppAttendee.placePicks) ? tppAttendee.placePicks.slice() : [];
    // patchPlaceVoteUI()가 이 사람의 rt-places 칸(선택 칩 + 미투표 표시)을
    // 통째로 다시 그려줘서, 버튼 자체를 직접 토글하지 않아도 항상 최신
    // 상태로 맞아요 (예전엔 버튼만 직접 토글해서, 장소를 골라도 "미투표"
    // 배경색이 그대로 남아있는 버그가 있었어요).
    togglePlacePickOn(STATE, tppid, tppOptId);
    patchPlaceVoteUI();
    persist(function(data){ togglePlacePickOn(data, tppid, tppOptId); }, {
      quiet: true,
      onError: function(){
        var a = STATE.attendees.find(function(x){ return x.id === tppid; });
        if(a){ a.placePicks = tppPrevPicks; }
        patchPlaceVoteUI();
      }
    });
    return;
  }
  var removeBtn = e.target.closest('[data-action="remove"]');
  if(removeBtn){
    if(!isAdminNow()) return;
    var rid = removeBtn.getAttribute('data-id');
    if(!window.confirm('이 인원을 명단에서 삭제할까요?')) return;
    persist(function(data){
      data.attendees = data.attendees.filter(function(x){ return x.id !== rid; });
    });
    return;
  }
  var removeDateOpt = e.target.closest('[data-action="remove-date-option"]');
  if(removeDateOpt){
    if(!isAdminNow()) return;
    var doid = removeDateOpt.getAttribute('data-id');
    if(!window.confirm('이 날짜 후보를 삭제할까요? 이 후보에 투표한 사람은 미투표로 바뀌어요.')) return;
    persist(function(data){
      data.dateOptions = data.dateOptions.filter(function(o){ return o.id !== doid; });
      data.attendees.forEach(function(a){
        if(Array.isArray(a.datePicks)){
          var idx = a.datePicks.indexOf(doid);
          if(idx !== -1) a.datePicks.splice(idx, 1);
        }
      });
    });
    return;
  }
  var removePlaceOpt = e.target.closest('[data-action="remove-place-option"]');
  if(removePlaceOpt){
    if(!isAdminNow()) return;
    var poid = removePlaceOpt.getAttribute('data-id');
    if(!window.confirm('이 장소 후보를 삭제할까요? 이 후보에 투표한 사람은 미투표로 바뀌어요.')) return;
    persist(function(data){
      data.placeOptions = data.placeOptions.filter(function(o){ return o.id !== poid; });
      data.attendees.forEach(function(a){
        if(Array.isArray(a.placePicks)){
          var idx = a.placePicks.indexOf(poid);
          if(idx !== -1) a.placePicks.splice(idx, 1);
        }
      });
    });
    return;
  }
  var removeLogBtn = e.target.closest('[data-action="remove-log"]');
  if(removeLogBtn){
    if(!isAdminNow()) return;
    var lid = removeLogBtn.getAttribute('data-id');
    if(!window.confirm('이 글을 삭제할까요?')) return;
    persist(function(data){
      if(!Array.isArray(data.logs)) data.logs = [];
      data.logs = data.logs.filter(function(l){ return l.id !== lid; });
    });
    return;
  }
  var toggleLogExpand = e.target.closest('[data-action="toggle-log-expand"]');
  if(toggleLogExpand){
    LOG_EXPANDED = !LOG_EXPANDED;
    render();
    return;
  }
  var resetDateBtn = e.target.closest('[data-action="reset-date"]');
  if(resetDateBtn){
    if(!isAdminNow()) return;
    if(!window.confirm('날짜 후보 목록과 모든 인원의 날짜 투표를 전부 초기화할까요? (날짜 후보가 모두 삭제돼요)')) return;
    persist(function(data){
      data.dateOptions = [];
      data.attendees.forEach(function(a){ a.datePicks = []; a.dateDeclined = false; });
    });
    return;
  }
  var resetPlaceBtn = e.target.closest('[data-action="reset-place"]');
  if(resetPlaceBtn){
    if(!isAdminNow()) return;
    if(!window.confirm('장소 후보 목록과 모든 인원의 장소 투표를 전부 초기화할까요? (장소 후보가 모두 삭제돼요)')) return;
    persist(function(data){
      data.placeOptions = [];
      data.attendees.forEach(function(a){ a.placePicks = []; });
    });
    return;
  }
  var resetRosterBtn = e.target.closest('[data-action="reset-roster"]');
  if(resetRosterBtn){
    if(!isAdminNow()) return;
    if(!window.confirm('명단에 있는 모든 인원의 선택 내용(불참/날짜/장소)을 초기화할까요? (이름과 후보 목록은 유지돼요)')) return;
    persist(function(data){
      data.attendees.forEach(function(a){ a.datePicks = []; a.dateDeclined = false; a.placePicks = []; });
    });
    return;
  }
  var adminUnlockBtn = e.target.closest('[data-action="admin-unlock"]');
  if(adminUnlockBtn){
    var pin = window.prompt('관리자 PIN을 입력하세요');
    if(pin === null) return;
    if(pin === ADMIN_PIN){
      IS_ADMIN = true;
      try{ localStorage.setItem('clubAdminUnlocked', '1'); }catch(e){}
      showToast('관리자 모드가 켜졌어요.');
      render();
    } else {
      showToast('PIN이 올바르지 않아요.');
    }
    return;
  }
  var adminLockBtn = e.target.closest('[data-action="admin-lock"]');
  if(adminLockBtn){
    IS_ADMIN = false;
    try{ localStorage.removeItem('clubAdminUnlocked'); }catch(e){}
    showToast('관리자 모드를 껐어요.');
    render();
    return;
  }
  // 문서가 서버에서 안 보일 때만(DOC_MISSING) 나타나는 버튼이에요. 혹시라도
  // 실제 데이터가 아직 남아있는데 이 버튼을 잘못 누르는 일이 없도록, 관리자
  // 모드가 켜져 있어도 PIN을 한 번 더 확인하고, 되돌릴 수 없다는 걸
  // 명확히 알려준 뒤에만 빈 데이터로 새 문서를 만들어요.
  var recreateBtn = e.target.closest('[data-action="recreate-doc"]');
  if(recreateBtn){
    if(!IS_ADMIN || !DOC_MISSING) return;
    var confirmPin = window.prompt('정말로 새로 만들려면 관리자 PIN을 다시 입력하세요.\n(원래 데이터가 남아있었다면 이 작업 후엔 복구할 수 없어요)');
    if(confirmPin === null) return;
    if(confirmPin !== ADMIN_PIN){ showToast('PIN이 올바르지 않아요.'); return; }
    if(!window.confirm('빈 데이터(예시 인원/날짜/장소)로 새 모임 문서를 만들까요? 되돌릴 수 없어요.')) return;
    var fresh = JSON.parse(JSON.stringify(DEFAULT_STATE));
    fresh.updatedAt = new Date().toISOString();
    setDoc(docRef, fresh).catch(function(err){
      console.error(err);
      showToast('만들지 못했어요. 다시 시도해 주세요.');
    });
    return;
  }
  var copyBtn = e.target.closest('[data-action="copy-novote"]');
  if(copyBtn){
    var names = STATE.attendees.filter(function(a){return !a.dateDeclined && (!Array.isArray(a.datePicks) || !a.datePicks.length);}).map(function(a){return a.name;});
    var text = '아직 날짜 투표를 안 한 사람: ' + names.join(', ');
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(function(){
        showToast('복사했어요.');
      }).catch(function(){
        showToast('복사에 실패했어요.');
      });
    } else {
      showToast('이 브라우저는 복사를 지원하지 않아요.');
    }
    return;
  }
  var openHistoryBtn = e.target.closest('[data-action="open-history-overlay"]');
  if(openHistoryBtn){
    HISTORY_OVERLAY_OPEN = true;
    render();
    return;
  }
  var closeHistoryBtn = e.target.closest('[data-action="close-history-overlay"]');
  if(closeHistoryBtn){
    HISTORY_OVERLAY_OPEN = false;
    HISTORY_EDITING = null;
    render();
    return;
  }
  // 오버레이의 어두운 배경(모달 박스 바깥)을 직접 눌렀을 때만 닫아요 (날짜 달력
  // 오버레이와 같은 방식이에요).
  if(e.target && e.target.id === 'history-overlay-backdrop'){
    HISTORY_OVERLAY_OPEN = false;
    HISTORY_EDITING = null;
    render();
    return;
  }
  var editHistoryBtn = e.target.closest('[data-action="edit-history"]');
  if(editHistoryBtn){
    if(!isAdminNow()) return;
    HISTORY_EDITING = editHistoryBtn.getAttribute('data-id');
    render();
    return;
  }
  var cancelHistoryBtn = e.target.closest('[data-action="cancel-history-edit"]');
  if(cancelHistoryBtn){
    HISTORY_EDITING = null;
    render();
    return;
  }
  var saveHistoryBtn = e.target.closest('[data-action="save-history"]');
  if(saveHistoryBtn){
    if(!isAdminNow()) return;
    var saveHid = saveHistoryBtn.getAttribute('data-id');
    var historyRow = saveHistoryBtn.closest('[data-history-row]');
    var historyDateInput = historyRow ? historyRow.querySelector('.history-edit-date') : null;
    var historyContentInput = historyRow ? historyRow.querySelector('.history-edit-content') : null;
    var newHDate = historyDateInput ? historyDateInput.value : '';
    var newHContent = historyContentInput ? historyContentInput.value.trim() : '';
    if(!newHDate || !newHContent){
      showToast('활동 날짜와 내용을 모두 입력해주세요.');
      return;
    }
    HISTORY_EDITING = null;
    persist(function(data){
      if(!Array.isArray(data.activityHistory)) data.activityHistory = [];
      var h = data.activityHistory.find(function(x){ return x.id === saveHid; });
      if(h){ h.date = newHDate; h.content = newHContent; }
    });
    return;
  }
  var removeHistoryBtn = e.target.closest('[data-action="remove-history"]');
  if(removeHistoryBtn){
    if(!isAdminNow()) return;
    var removeHid = removeHistoryBtn.getAttribute('data-id');
    if(!window.confirm('이 활동 이력을 삭제할까요?')) return;
    persist(function(data){
      data.activityHistory = (data.activityHistory || []).filter(function(x){ return x.id !== removeHid; });
    });
    return;
  }
}

function handleChange(e){
  // 날짜/장소 선호는 이제 <select> 대신 클릭 토글(chip) 방식이라 handleClick에서 처리해요.
  // change 이벤트를 쓰는 다른 입력이 생기면 여기에 추가하면 돼요.
}

function saveField(field){
  var input = document.getElementById('edit-input');
  if(!input) return;
  var value = input.value.trim();
  if(!value){ EDITING = null; render(); return; }
  persist(function(data){
    data[field] = value;
  });
}

function handleKeydown(e){
  // 달력 오버레이의 Esc 처리는 init()에서 document에 따로 달아둔 리스너가 맡아요.
  if(e.target && e.target.id === 'edit-input'){
    if(e.key === 'Enter'){ e.preventDefault(); saveField(e.target.getAttribute('data-field')); }
    if(e.key === 'Escape'){ e.preventDefault(); EDITING = null; render(); }
  }
}

function handleSubmit(e){
  if(e.target && e.target.id === 'log-form'){
    e.preventDefault();
    var lnameInput = document.getElementById('log-name');
    var ltextInput = document.getElementById('log-text');
    var lname = lnameInput.value.trim();
    var ltext = ltextInput.value.trim();
    if(!lname || !ltext) return;
    try { localStorage.setItem('clubLogName', lname); } catch(e2){}
    persist(function(data){
      if(!Array.isArray(data.logs)) data.logs = [];
      data.logs.push({id: uid(), name: lname, text: ltext, ts: new Date().toISOString()});
      // 문서 하나에 모든 데이터가 들어있어서 너무 커지지 않도록 최근 50개만 유지해요.
      if(data.logs.length > 50) data.logs = data.logs.slice(data.logs.length - 50);
    });
    var againText = document.getElementById('log-text');
    if(againText){ againText.value = ''; againText.focus(); }
    return;
  }
  if(e.target && e.target.id === 'add-form'){
    e.preventDefault();
    var input = document.getElementById('new-name');
    var name = input.value.trim();
    if(!name) return;
    persist(function(data){
      data.attendees.push({id: uid(), name: name, datePicks: [], placePicks: [], dateDeclined: false});
    });
    var again = document.getElementById('new-name');
    if(again){ again.value = ''; again.focus(); }
    return;
  }
  if(e.target && e.target.id === 'add-place-form'){
    e.preventDefault();
    var pinput = document.getElementById('new-place');
    var place = pinput.value.trim();
    if(!place) return;
    if(STATE.placeOptions.some(function(o){return o.place===place;})){
      showToast('이미 등록된 장소예요.');
      return;
    }
    persist(function(data){
      if(!data.placeOptions.some(function(o){return o.place===place;})){
        data.placeOptions.push({id: uid(), place: place});
      }
    });
    var pagain = document.getElementById('new-place');
    if(pagain){ pagain.value = ''; pagain.focus(); }
    return;
  }
  if(e.target && e.target.id === 'add-history-form'){
    e.preventDefault();
    if(!isAdminNow()) return;
    var hDateInput = document.getElementById('new-history-date');
    var hContentInput = document.getElementById('new-history-content');
    var hDate = hDateInput ? hDateInput.value : '';
    var hContent = hContentInput ? hContentInput.value.trim() : '';
    if(!hDate || !hContent) return;
    persist(function(data){
      if(!Array.isArray(data.activityHistory)) data.activityHistory = [];
      data.activityHistory.push({id: uid(), date: hDate, content: hContent, ts: new Date().toISOString()});
    });
    var hAgain = document.getElementById('new-history-content');
    if(hAgain){ hAgain.value = ''; hAgain.focus(); }
    return;
  }
}

function init(){
  var app = document.getElementById('app');
  app.addEventListener('click', handleClick);
  app.addEventListener('change', handleChange);
  app.addEventListener('keydown', handleKeydown);
  app.addEventListener('submit', handleSubmit);
  // 날짜 후보 달력 오버레이의 Esc 닫기는 document에 따로 달아둬요 - #app 안의
  // 포커스 없는 빈 곳을 클릭하면(예: 달력 배경) 포커스가 #app 밖(body)으로
  // 빠져나갈 수 있어서, #app에만 달린 keydown으로는 Esc를 못 받을 수 있어요.
  document.addEventListener('keydown', function(e){
    if(e.key === 'Escape' && CAL_OPEN){ e.preventDefault(); CAL_OPEN = false; render(); }
    if(e.key === 'Escape' && HISTORY_OVERLAY_OPEN){ e.preventDefault(); HISTORY_OVERLAY_OPEN = false; HISTORY_EDITING = null; render(); }
  });
  render();

  if(!CONFIG_OK) return;

  try{
    var fbApp = initializeApp(FIREBASE_CONFIG);
    db = getFirestore(fbApp);
    auth = getAuth(fbApp);
    docRef = doc(db, 'clubEvents', EVENT_ID);
  }catch(e){
    console.error(e);
    LOAD_ERROR = true;
    render();
    return;
  }

  onAuthStateChanged(auth, function(user){
    AUTH_READY = !!user;
    render();
  });
  signInAnonymously(auth).catch(function(err){
    console.error(err);
    LOAD_ERROR = true;
    render();
  });

  onSnapshot(docRef, function(snap){
    var newState;
    var wasDocMissing = DOC_MISSING;
    if(snap.exists()){
      newState = migrateState(snap.data());
      DOC_MISSING = false;
    } else {
      // 문서가 안 보여요. 예전에는 여기서 바로 DEFAULT_STATE로 새 문서를
      // 만들어버렸는데(setDoc), 그러면 누가 페이지를 열기만 해도 실제 데이터가
      // 조용히 예시 데이터로 덮어써질 수 있었어요 (실제로 이 문제로 모임
      // 데이터가 통째로 초기화된 적이 있어요). 이제는 절대 자동으로 새로 만들지
      // 않고, 화면을 읽기 전용으로 잠근 채 운영자 확인을 기다립니다.
      newState = JSON.parse(JSON.stringify(DEFAULT_STATE));
      DOC_MISSING = true;
    }
    var newSig = structureSignature(newState);
    // 이전에 이미 한 번 불러온 상태에서, 인원/후보/게시판/제목 구성은 그대로고
    // 투표 결과만 바뀐 경우엔 화면 전체를 다시 그리지 않아요 - 다른 사람이
    // 투표해서 이 업데이트가 온 경우에도 마찬가지로 적용돼요. 단, DOC_MISSING
    // 상태가 바뀐 경우(배너/잠금 상태 전환)는 조각 패치로는 반영이 안 되는
    // 부분(배너, 운영자 영역, 입력 폼 노출 여부 등)이 있어서 반드시 전체를
    // 다시 그려요.
    var sameStructure = LOADED && STATE_STRUCTURE_SIG !== null && STATE_STRUCTURE_SIG === newSig && wasDocMissing === DOC_MISSING;
    STATE = newState;
    STATE_STRUCTURE_SIG = newSig;
    LOADED = true;
    if(sameStructure){
      patchDateVoteUI();
      patchPlaceVoteUI();
    } else {
      render();
    }
  }, function(err){
    console.error(err);
    LOAD_ERROR = true;
    render();
  });
}

if(document.readyState === 'loading'){
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
