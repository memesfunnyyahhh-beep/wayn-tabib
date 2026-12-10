'use strict';

// خادم FOSSGIS يدعم ملف المشي (foot) والسيارة (car). سياسته: طلب واحد في الثانية كحد أقصى.
const ROUTER_BASE = 'https://routing.openstreetmap.de';
const ROUTE_INTERVAL_MS = 10000; // تحديث المسار تلقائيًا مرة كل 10 ثوانٍ كحد أقصى
const ROUTE_HARD_MIN_MS = 1100;  // حد أدنى صارم بين أي طلبين
const OFF_ROUTE_METERS = 40;     // إذا ابتعدت هذه المسافة عن الخط الأزرق نعيد حساب المسار فورًا
const OFF_ROUTE_MIN_MS = 5000;   // أقل مدة بين إعادتين للحساب بسبب الخروج عن المسار
const STEP_PRE_METERS = 150;     // تنبيه مسبق قبل المنعطف
const STEP_NOW_METERS = 35;      // تعليمة المنعطف عند الاقتراب منه
const ARRIVED_METERS = 50;
const NEAR_METERS = 200;
const NEAR_RESET_METERS = 250;

// عيادات قريبة من OpenStreetMap (Overpass). نطلب بحد أدنى دقيقة بين الطلبات
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const CLINIC_RADIUS_M = 3000;
const CLINIC_REFRESH_MS = 60000;
const CLINIC_MOVE_METERS = 500;

const DIRECTIONS = {
  'left': 'يسار',
  'right': 'يمين',
  'slight left': 'قليلاً يسار',
  'slight right': 'قليلاً يمين',
  'sharp left': 'يسار بحدة',
  'sharp right': 'يمين بحدة'
};
const TURN_TYPES = ['turn', 'fork', 'end of road', 'off ramp', 'on ramp', 'merge'];

let userDot = null, userAccuracy = null, routeLine = null, routeCase = null, watchId = null, mode = 'foot';
let lastRouteAt = 0, routeSeq = 0, nearAnnounced = false, lastOffRouteAt = 0;
let routeCoords = [], routeSteps = [], stepIdx = 0;
let followMe = true, rotateMode = false;
let lastClinicAt = 0, lastClinicPos = null;
const spoken = new Set();

const params = new URLSearchParams(location.search);

function parseCoord(value, min, max) {
  if (value === null || value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

const destLat = parseCoord(params.get('lat'), -90, 90);
const destLng = parseCoord(params.get('lng'), -180, 180);
const hasDest = destLat !== null && destLng !== null;
const destName = (params.get('name') || 'العيادة').slice(0, 100);

const map = L.map('map').setView(hasDest ? [destLat, destLng] : [28.0, 2.6], hasDest ? 14 : 5);

// أنماط الخريطة: نهاري (Voyager) وليلي (Dark Matter) من CARTO
const TILE_LIGHT = 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';
const TILE_DARK = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a> | Routing: <a href="https://routing.openstreetmap.de/about.html">FOSSGIS</a>';
let darkMap = false, tileLayer = null;

function applyTiles() {
  if (tileLayer) map.removeLayer(tileLayer);
  tileLayer = L.tileLayer(darkMap ? TILE_DARK : TILE_LIGHT, {
    subdomains: 'abcd',
    maxZoom: 20,
    detectRetina: true,
    attribution: ATTRIBUTION
  }).addTo(map);
}
applyTiles();

function casingColor() {
  return darkMap ? '#0f172a' : '#ffffff';
}

function toggleMapStyle() {
  darkMap = !darkMap;
  applyTiles();
  if (routeCase) routeCase.setStyle({ color: casingColor() });
  document.getElementById('btnMap').textContent = darkMap ? '☀️ نهاري' : '🌙 ليلي';
}

// التتبع التلقائي: الخريطة تتبع النقطة الزرقاء ما لم تحرّكها بيدك
function setFollow(on) {
  followMe = on;
  document.getElementById('btnCenter').hidden = on;
}
map.on('dragstart', () => { if (!rotateMode) setFollow(false); });
document.getElementById('btnCenter').addEventListener('click', () => {
  setFollow(true);
  if (userDot) map.panTo(userDot.getLatLng());
});

// التدوير حسب اتجاه السير: تدور الخريطة كلها فتصبح وجهتك للأعلى
function setRotate(on) {
  rotateMode = on;
  document.getElementById('btnRotate').classList.toggle('active', on);
  if (on) {
    // السحب والتقريب باللمس يعكسان الاتجاه على خريطة مدورة، لذلك نعطلهما
    map.dragging.disable();
    map.touchZoom.disable();
    map.scrollWheelZoom.disable();
    setFollow(true);
    if (userDot) map.panTo(userDot.getLatLng(), { animate: false });
  } else {
    map.dragging.enable();
    map.touchZoom.enable();
    map.scrollWheelZoom.enable();
    document.getElementById('map').style.transform = '';
  }
}

function applyHeading(h) {
  if (!rotateMode || !Number.isFinite(h)) return;
  // scale يمنع ظهور الزوايا الفارغة بعد التدوير
  document.getElementById('map').style.transform = 'rotate(' + (-h) + 'deg) scale(1.6)';
}

function parseModeBtns() {}

function speak(txt) {
  try {
    const u = new SpeechSynthesisUtterance(txt);
    u.lang = 'ar';
    const voice = pickArabicVoice();
    if (voice) u.voice = voice;
    u.rate = 1;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch (e) {}
}

// نختار صوتًا عربيًا صراحةً إن توفر على الجهاز: أولًا الجزائري، ثم أي صوت عربي
function pickArabicVoice() {
  const voices = speechSynthesis.getVoices();
  return voices.find(v => v.lang === 'ar-DZ') || voices.find(v => v.lang.toLowerCase().startsWith('ar')) || null;
}

function setTracking(on, text) {
  document.getElementById('startBtn').hidden = on;
  document.getElementById('stopBtn').hidden = !on;
  document.getElementById('statusTxt').textContent = text;
}

function setMode(m) {
  mode = m;
  document.getElementById('btnFoot').classList.toggle('active', m === 'foot');
  document.getElementById('btnCar').classList.toggle('active', m === 'car');
  drawRoute(true);
}

// نقطة زرقاء لموقعك، ودائرة حولها تبيّن دقة GPS
function updateUserDot(lat, lng, accuracy) {
  if (!userDot) {
    userAccuracy = L.circle([lat, lng], {
      radius: accuracy, color: '#2563eb', weight: 1,
      fillColor: '#2563eb', fillOpacity: 0.12, interactive: false
    }).addTo(map);
    userDot = L.circleMarker([lat, lng], {
      radius: 9, color: '#ffffff', weight: 3,
      fillColor: '#2563eb', fillOpacity: 1, interactive: false
    }).addTo(map);
    map.setView([lat, lng], 15);
  } else {
    userDot.setLatLng([lat, lng]);
    userAccuracy.setLatLng([lat, lng]).setRadius(accuracy);
    if (followMe) map.panTo([lat, lng], { animate: true, duration: 0.5 });
  }
}

// نص التعليمة الصوتية للمنعطف، أو null إذا لا تحتاج إلى نطق
function instructionText(m) {
  if (m.type === 'roundabout' || m.type === 'rotary') return 'ادخل الدوار واخرج من المخرج الصحيح';
  if (!TURN_TYPES.includes(m.type)) return null;
  if (m.modifier === 'uturn') return 'استدر للخلف';
  return DIRECTIONS[m.modifier] ? 'انعطف ' + DIRECTIONS[m.modifier] : null;
}

// أقرب مسافة من موقعك إلى الخط الأزرق
function distanceToRoute(lat, lng) {
  let best = Infinity;
  for (const c of routeCoords) {
    const d = map.distance([lat, lng], c);
    if (d < best) best = d;
  }
  return best;
}

// ينطق التعليمات حسب اقترابك من كل منعطف
function guideByStep(lat, lng) {
  while (stepIdx < routeSteps.length) {
    const s = routeSteps[stepIdx];
    const d = map.distance([lat, lng], [s.lat, s.lng]);
    const key = s.lat + ',' + s.lng;
    if (d < STEP_NOW_METERS) {
      if (s.text && !spoken.has(key + 'now')) {
        spoken.add(key + 'now');
        speak(s.text);
      }
      stepIdx++;
      continue;
    }
    if (d < STEP_PRE_METERS && s.text && !spoken.has(key + 'pre')) {
      spoken.add(key + 'pre');
      speak('بعد ' + Math.round(d / 10) * 10 + ' متر، ' + s.text);
    }
    return;
  }
}

// عيادات قريبة: تُجلب عند البدء وكل دقيقة أو عند التحرك أكثر من 500 متر
async function loadNearbyClinics(lat, lng) {
  const now = Date.now();
  if (lastClinicPos && now - lastClinicAt < CLINIC_REFRESH_MS && map.distance(lastClinicPos, [lat, lng]) < CLINIC_MOVE_METERS) return;
  lastClinicAt = now;
  lastClinicPos = [lat, lng];
  const q = '[out:json][timeout:20];nwr["amenity"~"^(doctors|clinic|hospital)$"](around:' + CLINIC_RADIUS_M + ',' + lat + ',' + lng + ');out center 40;';
  try {
    const r = await fetch(OVERPASS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'data=' + encodeURIComponent(q)
    });
    if (!r.ok) return;
    const j = await r.json();
    clinicLayer.clearLayers();
    for (const el of j.elements || []) {
      const cLat = typeof el.lat === 'number' ? el.lat : (el.center && el.center.lat);
      const cLng = typeof el.lon === 'number' ? el.lon : (el.center && el.center.lon);
      if (typeof cLat !== 'number' || typeof cLng !== 'number') continue;
      // اسم العيادة من OpenStreetMap يُدرج كنص فقط (منع XSS)
      const content = document.createElement('div');
      content.textContent = (el.tags && el.tags.name) || 'عيادة بدون اسم';
      L.marker([cLat, cLng], { icon: nearIcon }).bindPopup(content).addTo(clinicLayer);
    }
  } catch (e) {}
}

const clinicLayer = L.layerGroup().addTo(map);
const nearIcon = L.divIcon({
  className: 'near-pin',
  html: '<div class="npin">+</div>',
  iconSize: [22, 22],
  iconAnchor: [11, 11]
});

async function drawRoute(force = false) {
  if (!userDot || !hasDest) return;
  const now = Date.now();
  const sinceLast = now - lastRouteAt;
  if (!force && sinceLast < ROUTE_INTERVAL_MS) return;
  if (force && sinceLast < ROUTE_HARD_MIN_MS) {
    setTimeout(() => drawRoute(true), ROUTE_HARD_MIN_MS - sinceLast);
    return;
  }
  lastRouteAt = now;
  const seq = ++routeSeq;
  const u = userDot.getLatLng();
  const url = `${ROUTER_BASE}/routed-${mode}/route/v1/driving/${u.lng},${u.lat};${destLng},${destLat}?overview=full&geometries=geojson&steps=true`;
  try {
    const r = await fetch(url);
    if (!r.ok) return;
    const j = await r.json();
    if (seq !== routeSeq) return; // وصل رد أقدم بعد رد أحدث، نتجاهله
    if (j.routes && j.routes[0]) {
      const route = j.routes[0];
      routeCoords = route.geometry.coordinates.map(c => [c[1], c[0]]);
      const legSteps = route.legs && route.legs[0] ? route.legs[0].steps : [];
      routeSteps = legSteps.map(s => ({
        lat: s.maneuver.location[1],
        lng: s.maneuver.location[0],
        text: instructionText(s.maneuver)
      }));
      stepIdx = 0;
      if (routeCase) map.removeLayer(routeCase);
      if (routeLine) map.removeLayer(routeLine);
      routeCase = L.polyline(routeCoords, {
        color: casingColor(), weight: 11, opacity: 0.9,
        lineCap: 'round', lineJoin: 'round', interactive: false
      }).addTo(map);
      routeLine = L.polyline(routeCoords, {
        color: '#2563eb', weight: 6, opacity: 1,
        lineCap: 'round', lineJoin: 'round', interactive: false
      }).addTo(map);
      document.getElementById('dist').textContent = (route.distance / 1000).toFixed(2) + ' كم';
      document.getElementById('time').textContent = Math.round(route.duration / 60) + ' د';
    }
  } catch (e) {}
}

function onPosition(pos) {
  const lat = pos.coords.latitude, lng = pos.coords.longitude;
  updateUserDot(lat, lng, pos.coords.accuracy);
  if (pos.coords.heading !== null) applyHeading(pos.coords.heading);
  const d = map.distance([lat, lng], [destLat, destLng]);
  if (d < ARRIVED_METERS) {
    speak('وصلت للعيادة، الحمد لله على السلامة');
    stopNav();
    return;
  }
  const offRoute = routeCoords.length > 0 && distanceToRoute(lat, lng) > OFF_ROUTE_METERS;
  if (offRoute && Date.now() - lastOffRouteAt > OFF_ROUTE_MIN_MS) {
    lastOffRouteAt = Date.now();
    drawRoute(true); // خرجت عن المسار: نحسب مسارًا جديدًا فورًا
  } else {
    drawRoute();
  }
  guideByStep(lat, lng);
  loadNearbyClinics(lat, lng);
  if (d < NEAR_METERS) {
    if (!nearAnnounced) {
      nearAnnounced = true;
      speak('قربت، بقالك شوية برك');
    }
  } else if (d > NEAR_RESET_METERS) {
    nearAnnounced = false;
  }
}

function onGeoError() {
  alert('فعل GPS و اسمح للموقع');
  stopNav();
}

function startNav() {
  if (!hasDest) return;
  if (!navigator.geolocation) {
    alert('المتصفح ما يدعمش الموقع');
    return;
  }
  nearAnnounced = false;
  spoken.clear();
  stepIdx = 0;
  lastClinicPos = null;
  setFollow(true);
  setTracking(true, 'جاري التتبع...');
  speak('نبدأ الملاحة إلى ' + destName + ', اتبع الطريق الأزرق');
  watchId = navigator.geolocation.watchPosition(onPosition, onGeoError, { enableHighAccuracy: true });
}

function stopNav() {
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
  setTracking(false, 'متوقف');
}

document.getElementById('btnFoot').addEventListener('click', () => setMode('foot'));
document.getElementById('btnCar').addEventListener('click', () => setMode('car'));
document.getElementById('btnMap').addEventListener('click', toggleMapStyle);
document.getElementById('btnRotate').addEventListener('click', () => setRotate(!rotateMode));
document.getElementById('startBtn').addEventListener('click', startNav);
document.getElementById('stopBtn').addEventListener('click', stopNav);
