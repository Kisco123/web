const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const https = require('https');

const HANDLE = 'sneakers.og3__';
const OUT_DIR = path.join(__dirname, 'assets', 'instagram');

if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return download(res.headers.location, dest).then(resolve, reject);
      }
      if (res.statusCode !== 200) { reject(new Error('status ' + res.statusCode)); return; }
      res.pipe(file);
      file.on('finish', () => file.close(resolve));
    }).on('error', (err) => { fs.unlink(dest, () => {}); reject(err); });
  });
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 900 },
    locale: 'es-ES',
  });
  const page = await ctx.newPage();
  const url = `https://www.instagram.com/${HANDLE}/`;
  console.log('NAV', url);
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  } catch (e) { console.log('goto error', e.message); }

  await page.waitForTimeout(4000);

  // Try to extract og meta
  const meta = await page.evaluate(() => {
    const pick = (sel) => document.querySelector(sel)?.getAttribute('content') || '';
    return {
      ogTitle: pick('meta[property="og:title"]'),
      ogDesc: pick('meta[property="og:description"]'),
      ogImage: pick('meta[property="og:image"]'),
      twTitle: pick('meta[name="twitter:title"]'),
      twDesc: pick('meta[name="twitter:description"]'),
      title: document.title,
    };
  });
  console.log('META', JSON.stringify(meta, null, 2));

  // Try to extract h1 / h2 / bio
  const domData = await page.evaluate(() => {
    const texts = [];
    document.querySelectorAll('h1, h2, span, div').forEach(el => {
      const t = el.innerText?.trim();
      if (t && t.length < 400) texts.push(t);
    });
    return texts.slice(0, 50);
  });
  // console.log('DOM', domData);

  // Get all images present
  let images = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('img')).map(i => ({
      src: i.src, alt: i.alt || '', w: i.naturalWidth, h: i.naturalHeight,
    }));
  });
  console.log('IMAGES BEFORE SCROLL:', images.length);

  // Scroll a bit
  for (let i = 0; i < 6; i++) {
    await page.evaluate(() => window.scrollBy(0, window.innerHeight));
    await page.waitForTimeout(1200);
  }

  images = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('img')).map(i => ({
      src: i.src, alt: i.alt || '', w: i.naturalWidth, h: i.naturalHeight,
    }));
  });
  console.log('IMAGES AFTER SCROLL:', images.length);

  // Take snapshot of HTML for debug
  const html = await page.content();
  fs.writeFileSync(path.join(__dirname, 'scrape-debug.html'), html);

  // Save meta to JSON
  fs.writeFileSync(path.join(__dirname, 'scrape-data.json'), JSON.stringify({ meta, images, domTextsSample: domData.slice(0, 30) }, null, 2));

  // Attempt download og:image as profile
  if (meta.ogImage) {
    try {
      await download(meta.ogImage, path.join(OUT_DIR, 'profile.jpg'));
      console.log('Downloaded profile.jpg');
    } catch (e) { console.log('profile err', e.message); }
  }

  // Filter images: keep ones from scontent/cdninstagram, skip tiny avatars
  const candidate = images.filter(img => {
    return img.src && (img.src.includes('cdninstagram') || img.src.includes('scontent') || img.src.includes('fbcdn')) && img.w >= 200 && !img.src.includes('s100x100');
  });
  const unique = [];
  const seen = new Set();
  for (const img of candidate) {
    const key = img.src.split('?')[0];
    if (!seen.has(key)) { seen.add(key); unique.push(img); }
  }
  console.log('POST CANDIDATES:', unique.length);

  let idx = 1;
  for (const img of unique.slice(0, 12)) {
    try {
      await download(img.src, path.join(OUT_DIR, `post-${idx}.jpg`));
      console.log('Downloaded post', idx);
      idx++;
    } catch (e) { console.log('dl err', idx, e.message); }
  }

  await browser.close();
})();
