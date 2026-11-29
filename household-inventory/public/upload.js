// Upload page for a one-tap link: /u/<token>. No sign-in; the token only allows adding photos to one thing.
const token = location.pathname.split('/')[2];
const api = `/api/upload/${token}`;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let added = 0;
const status = (html, cls = '') => { $('#status').innerHTML = html ? `<div class="status ${cls}">${html}</div>` : ''; };

// Shrink to ≤1600 px JPEG on the phone so uploads are fast and storage stays small.
async function shrink(file, maxSide = 1600, quality = 0.85) {
  let bitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    bitmap = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not read that image. Try a JPEG or PNG.'));
      img.src = URL.createObjectURL(file);
    });
  }
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  g.drawImage(bitmap, 0, 0, w, h);
  return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', quality));
}

async function upload(files) {
  for (const [i, file] of files.entries()) {
    status(`<span class="spinner"></span>Uploading ${files.length > 1 ? `${i + 1} of ${files.length}` : 'photo'}…`);
    try {
      const blob = await shrink(file);
      const res = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      added++;
      $('#done').insertAdjacentHTML('beforeend', `<img src="${URL.createObjectURL(blob)}" alt="">`);
    } catch (err) {
      status(esc(err.message), 'warn');
      return;
    }
  }
  status(`✓ ${added} photo${added === 1 ? '' : 's'} added. Take more, or go back to your chat.`);
}

async function init() {
  const res = await fetch(api);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { $('#for').textContent = data.error || 'This upload link isn\'t valid.'; return; }
  $('#for').innerHTML = `of <b>${esc(data.name)}</b>${data.photo_count ? ` · ${data.photo_count} photo${data.photo_count === 1 ? '' : 's'} so far` : ''}`;
  $('#controls').hidden = false;
  $('#take').addEventListener('click', () => $('#cam').click());
  $('#pick').addEventListener('click', () => $('#lib').click());
  for (const id of ['#cam', '#lib']) {
    $(id).addEventListener('change', (e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) upload(f); });
  }
}
init();
