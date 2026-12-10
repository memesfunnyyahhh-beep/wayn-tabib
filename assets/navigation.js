'use strict';

// خادم FOSSGIS يدعم ملف المشي (foot) والسيارة (car). سياسته: طلب واحد في الثانية كحد أقصى.
const ROUTER_BASE = 'https://routing.openstreetmap.de';
const ROUTE_INTERVAL_MS = 10000; // تحديث المسار تلقائيًا مرة كل 10 ثوانٍ كحد أقصى
const ROUTE_HARD_MIN_MS = 1100;  // حد أدنى صارم بين أي طلبين
const ARRIVED_METERS = 50;
const NEAR_METERS = 200;
const NEAR_RESET_METERS = 250;

let userMarker = null, routeLine = null, watchId = null, mode = 'foot';
let lastRouteAt = 0, routeSeq = 0, nearAnnounced = false;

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
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> | Routing: <a href="https://routing.openstreetmap.de/about.html">FOSSGIS</a>'
}).addTo(map);

if (hasDest) {
  // الاسم يأتي من الرابط، لذلك يُدرج كنص عادي وليس كـ HTML (منع XSS)
  const popupContent = document.createElement('div');
  popupContent.textContent = '🏥 ' + destName;
  L.marker([destLat, destLng]).addTo(map).bindPopup(popupContent).openPopup();
} else {
  // لا نعرض عيادة وهمية: بدون إحداثيات في الرابط لا توجد وجهة للملاحة
  document.getElementById('startBtn').disabled = true;
  document.getElementById('statusTxt').textContent = 'لم يُحدَّد موقع العيادة';
}

function speak(txt) {
  try {
    const u = new SpeechSynthesisUtterance(txt);
    u.lang = 'ar-DZ';
    u.rate = 1;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch (e) {}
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

async function drawRoute(force = false) {
  if (!userMarker || !hasDest) return;
  const now = Date.now();
  const sinceLast = now - lastRouteAt;
  if (!force && sinceLast < ROUTE_INTERVAL_MS) return;
  if (force && sinceLast < ROUTE_HARD_MIN_MS) {
    setTimeout(() => drawRoute(true), ROUTE_HARD_MIN_MS - sinceLast);
    return;
  }
  lastRouteAt = now;
  const seq = ++routeSeq;
  const u = userMarker.getLatLng();
  const url = `${ROUTER_BASE}/routed-${mode}/route/v1/driving/${u.lng},${u.lat};${destLng},${destLat}?overview=full&geometries=geojson`;
  try {
    const r = await fetch(url);
    if (!r.ok) return;
    const j = await r.json();
    if (seq !== routeSeq) return; // وصل رد أقدم بعد رد أحدث، نتجاهله
    if (j.routes && j.routes[0]) {
      const route = j.routes[0];
      const coords = route.geometry.coordinates.map(c => [c[1], c[0]]);
      if (routeLine) map.removeLayer(routeLine);
      routeLine = L.polyline(coords, { color: '#2563eb', weight: 6 }).addTo(map);
      document.getElementById('dist').textContent = (route.distance / 1000).toFixed(2) + ' كم';
      document.getElementById('time').textContent = Math.round(route.duration / 60) + ' د';
    }
  } catch (e) {}
}

function onPosition(pos) {
  const lat = pos.coords.latitude, lng = pos.coords.longitude;
  if (!userMarker) {
    userMarker = L.marker([lat, lng]).addTo(map).bindPopup('📍 أنت هنا');
    map.setView([lat, lng], 15);
  } else {
    userMarker.setLatLng([lat, lng]);
  }
  const d = map.distance([lat, lng], [destLat, destLng]);
  if (d < ARRIVED_METERS) {
    speak('وصلت للعيادة، الحمد لله على السلامة');
    stopNav();
    return;
  }
  drawRoute();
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
document.getElementById('startBtn').addEventListener('click', startNav);
document.getElementById('stopBtn').addEventListener('click', stopNav);
