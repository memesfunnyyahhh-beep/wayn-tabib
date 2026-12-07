function mapsSearchUrl(specialty, area) {
  const url = new URL('https://www.google.com/maps/search/');
  url.searchParams.set('api', '1');
  url.searchParams.set('query', [specialty, area.trim() || 'بالقرب مني'].join(' '));
  return url.href;
}

const searchForm = document.getElementById('doctor-search');
searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const fields = new FormData(searchForm);
  window.location.assign(mapsSearchUrl(fields.get('specialty'), fields.get('area')));
});

const checklist = document.querySelector('.checklist');
const checklistProgress = document.getElementById('checklist-progress');
const arabicNumber = new Intl.NumberFormat('ar', { numberingSystem: 'arab' });

function updateChecklist() {
  const completed = checklist.querySelectorAll('input:checked').length;
  const total = checklist.querySelectorAll('input').length;
  checklistProgress.textContent = `${arabicNumber.format(completed)} من ${arabicNumber.format(total)} خطوات`;
}

checklist.addEventListener('change', updateChecklist);
window.addEventListener('pageshow', updateChecklist);
