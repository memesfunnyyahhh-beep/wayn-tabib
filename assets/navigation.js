'use strict';

let userMarker, routeLine, watchId, mode = 'foot';
const params = new URLSearchParams(location.search);

function parseCoord(value, min, max, fallback) {
  const n = parseFloat(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

const destLat = parseCoord(params.get('lat'), -90, 90, 36.1650);
const destLng = parseCoord(params.get('lng'), -180, 180, 2.1850);
const destName = (params.get('name') || 'العيادة').slice(0, 100);

const map = L.map('map').setView([destLat, destLng], 14);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);

// الاسم يأتي من الرابط، لذلك يُدرج كنص عادي وليس كـ HTML (منع XSS)
const popupContent = document.createElement('div');
popupContent.textContent = '🏥 ' + destName;
L.marker([destLat, destLng]).addTo(map).bindPopup(popupContent).openPopup();

function speak(txt) {
  try {
    const u = new SpeechSynthesisUtterance(txt);
    u.lang = 'ar-DZ';
    u.rate = 1;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch (e) {}
}

function setMode(m) {
  mode = m;
  document.getElementById('btnFoot').classList.toggle('active', m === 'foot');
  document.getElementById('btnCar').classList.toggle('active', m === 'car');
  if (userMarker) drawRoute();
}

async function drawRoute() {
  const u = userMarker.getLatLng();
  const profile = mode === 'foot' ? 'foot' : 'driving';
  const url = `https://router.project-osrm.org/route/v1/${profile}/${u.lng},${u.lat};${destLng},${destLat}?overview=full&geometries=geojson`;
  try {
    const r = await fetch(url);
    const j = await r.json();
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

function startNav() {
  document.getElementById('startBtn').hidden = true;
  document.getElementById('stopBtn').hidden = false;
  document.getElementById('statusTxt').textContent = 'جاري التتبع...';
  speak('نبدأ الملاحة إلى ' + destName + ', اتبع الطريق الأزرق');
  if (!navigator.geolocation) {
    alert('المتصفح ما يدعمش الموقع');
    return;
  }
  watchId = navigator.geolocation.watchPosition(pos => {
    const lat = pos.coords.latitude, lng = pos.coords.longitude;
    if (!userMarker) {
      userMarker = L.marker([lat, lng]).addTo(map).bindPopup('📍 أنت هنا');
      map.setView([lat, lng], 15);
    } else {
      userMarker.setLatLng([lat, lng]);
    }
    drawRoute();
    const d = map.distance([lat, lng], [destLat, destLng]);
    if (d < 50) {
      speak('وصلت للعيادة، الحمد لله على السلامة');
      stopNav();
    } else if (d < 200) {
      speak('قربت، بقالك شوية برك');
    }
  }, () => { alert('فعل GPS و اسمح للموقع'); }, { enableHighAccuracy: true });
}

function stopNav() {
  if (watchId) navigator.geolocation.clearWatch(watchId);
  document.getElementById('startBtn').hidden = false;
  document.getElementById('stopBtn').hidden = true;
  document.getElementById('statusTxt').textContent = 'متوقف';
}

document.getElementById('btnFoot').addEventListener('click', () => setMode('foot'));
document.getElementById('btnCar').addEventListener('click', () => setMode('car'));
document.getElementById('startBtn').addEventListener('click', startNav);
document.getElementById('stopBtn').addEventListener('click', stopNav);
