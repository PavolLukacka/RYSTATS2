// Run from repo root with playwright, sharp and Chrome installed: node tools/market-art.cjs captures android/store
// Overrides are complete localized departure phrases, e.g. ORIGIN_EN="from Luton".
// Set ROOT_WEB to a wwwroot folder when rendering from another checkout.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { chromium } = require('playwright');

const input = process.argv[2] || 'captures', output = process.argv[3] || 'market';
const root = process.env.ROOT_WEB || 'SocialStrats/SocialStrats/wwwroot';
const data = (file, type = 'png') => 'data:image/' + type + ';base64,' + fs.readFileSync(file, 'base64');
const logo = data(path.join(root, 'logo.svg'), 'svg+xml');
const markets = {
  sk: {
    origin: 'z Bratislavy', days: ['PIA', 'NED'],
    lines: [['Na víkend', ''], ['V piatok tam,', 'v nedeľu späť'], ['Koľko času vám', 'zostane v cieli?'], ['Tri tipy', 'na váš víkend']],
    feature: ['Letenky', 'na víkend']
  },
  en: {
    origin: 'from Stansted', days: ['FRI', 'SUN'],
    lines: [['Weekend flights', ''], ['Fly out Friday,', 'back on Sunday'], ['How long', 'can you stay?'], ['Three ideas', 'for your weekend']],
    feature: ['Weekend', 'flights']
  },
  de: {
    origin: 'ab Memmingen', days: ['FR', 'SO'],
    lines: [['Wochenendtrips', ''], ['Freitag hin,', 'Sonntag zurück'], ['Wie viel Zeit bleibt', 'dir vor Ort?'], ['Drei Ideen', 'fürs Wochenende']],
    feature: ['Flüge fürs', 'Wochenende']
  }
};
const colors = [
  ['#25224f','#ffffff','#86ecc0','#494688'],
  ['#a0edcd','#25224f','#25224f','#66cba6'],
  ['#dfdcff','#25224f','#4335b0','#b1a9f6'],
  ['#4335b0','#ffffff','#aff6da','#675bd1']
];
function screenshotLayout(i, src) {
  const [bg, text, accent, line] = colors[i];
  return `<style>
    body{margin:0;background:${bg};color:${text};font:700 105px/.99 'Segoe UI',sans-serif;letter-spacing:-.05em}
    .caption{height:302px;display:grid;align-content:center;justify-items:center;position:relative}
    span{white-space:nowrap;line-height:1.04}
    #bottom{color:${accent}}
    img{position:absolute;display:block;bottom:40px;left:50%;transform:translateX(-50%);height:1572px;max-width:976px;
        border-radius:42px;outline:6px solid ${i===0?'#7772a5':'#25224f'};outline-offset:-1px}
    svg{position:absolute;inset:0}
  </style>
  <svg width="1080" height="1920" fill="none" stroke="${line}" stroke-width="8">
    <path d="M-50 1650 Q48 1600 48 1375 V669 Q48 367 370 367 H710 Q1032 367 1032 669 V1170 Q1032 1320 1120 1380" stroke-dasharray="22 18"/>
    <g fill="${line}" stroke="none">
      <path d="M48 831 l9 16 v25 l27 19 v9 l-27 -9 v27 l10 8 v6 l-19 -5 -19 5 v-6 l10 -8 v-27 l-27 9 v-9 l27 -19 v-25z"/>
      <circle cx="1032" cy="930" r="20" stroke="${bg}" stroke-width="10"/>
    </g>
  </svg>
  <div class="caption"><span id="top"></span><span id="bottom"></span></div>
  <img src="${src}" alt="">`;
}
function featureLayout(days) {
  return `<style>
    body{margin:0;background:#25224f;color:white;font:700 78px/1 'Segoe UI',sans-serif;letter-spacing:-.05em}
    .name{display:flex;align-items:center;font-size:30px;letter-spacing:-1px;gap:8px;margin:103px 0 25px 74px}
    .caption{margin-left:83px}
    span{white-space:nowrap;display:block;line-height:1.06;width:max-content}
    #bottom{color:#86ecc0}
    svg{position:absolute;top:0;left:0}
    text{font:bold 28px 'Segoe UI';letter-spacing:1.5px;fill:#25224f;text-anchor:middle}
  </style>
  <svg width="1024" height="500" fill="none">
    <circle cx="895" cy="134" r="286" fill="#37336d"/>
    <path d="M-20 439 Q368 468 604 356 C803 258 583 142 757 154 C880 167 806 325 962 301 L1060 250" stroke="#ada6ff" stroke-width="4" stroke-dasharray="11 9"/>
    <g transform="translate(735 151) rotate(5) scale(1.45)">
      <path d="M38 0 Q38 -4 23 -4 H9 L-10 -31 H-17 L-7 -4 H-29 L-35 -14 H-39 L-36 0 -39 14 H-35 L-29 4 H-7 L-17 31 H-10 L9 4 H23 Q38 4 38 0" fill="white"/>
    </g>
    ${days.map((day,i)=>`<g transform="translate(${i?867:606} ${i?288:355})">
      <rect x="-47" y="-62" width="94" height="52" rx="14" fill="${i?'#86ecc0':'#ffce87'}"/>
      <path d="M-13 -13 L0 1 13 -13" fill="${i?'#86ecc0':'#ffce87'}"/>
      <text y="-26">${day}</text>
    </g>`).join('')}
  </svg>
  <div class="name"><img width="46" height="46" src="${logo}" alt="">SocialStrats</div>
  <div class="caption"><span id="top"></span><span id="bottom"></span></div>`;
}
async function render(page, markup, lines, banner, file) {
  const width = banner ? 1024 : 1080, height = banner ? 500 : 1920;
  await page.setViewportSize({width,height});
  await page.setContent('<!doctype html><meta charset="utf-8">'+markup);
  await page.evaluate(async ({lines,banner}) => {
    await document.images[0].decode();
    const box=document.querySelector('.caption');
    const spans=Array.from(box.children);
    spans.forEach((s,i)=>s.textContent=lines[i]);
    await document.fonts.ready;
    let size=parseFloat(getComputedStyle(box).fontSize);
    while(spans.some(s=>s.getBoundingClientRect().width>(banner?460:958)) && size>42)
      box.style.fontSize=--size+'px';
    if(size<=42) throw Error('Headline too long: '+lines.join(' '));
    if(!banner) {
      const img=document.images[0];
      if(img.naturalWidth/img.naturalHeight>976/1572)
        throw Error('Unexpected image proportions. Use portrait captures.');
    }
  },{lines,banner});
  const result = await page.screenshot({path:file});
  if(result.length>8000000) throw Error(file+' exceeds Play screenshot size limit');
  return result;
}
(async()=>{
  fs.mkdirSync(output,{recursive:true});
  const browser=await chromium.launch({channel:'chrome'});
  try {
    const page=await browser.newPage();
    const thumbs=[];
    for(const [row,[lang,m]] of Object.entries(markets).entries()) {
      m.lines[0][1]=process.env['ORIGIN_'+lang.toUpperCase()] || m.origin;
      for(let i=0;i<5;i++){
        const banner=i===4, name=banner?'feature-'+lang+'.png':lang+'-'+(i+1)+'.png';
        const markup=banner?featureLayout(m.days):screenshotLayout(i,data(path.join(input,name)));
        const buf=await render(page,markup,banner?m.feature:m.lines[i],banner,path.join(output,name));
        const thumb=await sharp(buf).resize(banner?352:216).png().toBuffer();
        thumbs.push({input:thumb,left:12+i*228,top:12+row*396+(banner?103:0)});
      }
    }
    await sharp({create:{width:1288,height:1200,channels:3,background:'#f1f1f6'}})
      .composite(thumbs).jpeg({quality:94}).toFile(path.join(output,'weekend-preview.jpg'));
  } finally {await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});

