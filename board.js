// ───── 服薬ボード（v255）─────
// 6つの薬の「前回・経過・次の時刻・きょうの回数」を1画面に出す。PCで開きっぱなしにする使い方（#board で直接開ける）。
// 空ける時間・1日の回数は、先生の指示を画面の下で入れる（家族の端末で共通。スプシ側に保存）。アプリ側では決めない。
const BD_MEDS = ['オキノーム','オキシコドン','レンビマ','アムロジピン','エナラプリル','プレガバリン'];
const BD_NOTE = { 'オキノーム':'頓服', 'アムロジピン':'血圧の薬', 'エナラプリル':'血圧の薬' };
const BD_MEMO = ['オキノーム','オキシコドン','プレガバリン'];   // 備考の文字から読む薬
const BD_KEY = 'tbBoardSet';
const BD_RELOAD = 60000, BD_STALE = 360000;   // 1分ごとに自動で読み直す。6分読めていなければ「確かめて」にする
let bd = { rec3:[], sched:null, day:null, date:'', okAt:0, err:'', loading:null };

// bd.shared：undefined＝スプシ側がまだ対応していない／null＝まだ保存がない（この端末の分を使う）
function bdSet(){ if (bd.shared) return bd.shared; try { return JSON.parse(localStorage.getItem(BD_KEY)||'{}') || {}; } catch(e){ return {}; } }

function bdLoad(){
  if (bd.loading) return bd.loading;
  bd.loading = (async ()=>{
    try{
      const D = nowSlot().date;
      const [h, day] = await Promise.all([call('tbGetHome', 'core'), call('tbGetDay', D)]);
      bd.rec3 = h.rec3 || []; bd.sched = h.sched || null; bd.day = day; bd.date = D; bd.okAt = Date.now(); bd.err = '';
      bd.shared = h.board; if (!bd.typed) bdRenderSet();
    }catch(e){ bd.err = String((e && e.message) || e); }
    bd.loading = null;
    bdRender();
    bdOldLoad();
  })();
  return bd.loading;
}

// 記録の行：きょうは tbGetDay の内容、前の日はホームの直近3日分
function bdRows(){
  const today = (bd.day && bd.day.rows) || {};
  return (bd.rec3||[]).filter(r=>r.date !== bd.date)
    .concat(SLOTS.filter(s=>today[s]).map(s=>Object.assign({}, today[s], { date:bd.date, slot:s })));
}

const bdDose = s => { const m = String(s||'').normalize('NFKC').match(/\d+(?:\.\d+)?\s*(?:mg|μg)/); return m ? m[0].replace(/\s/g,'').replace(/\.0mg/,'mg') : ''; };

// 薬ごとの飲んだ記録 { dn:記録の日（朝5時区切り）, slot, at:分（時刻がなければ null）, dose }
function bdEntries(rows){
  const out = {}; BD_MEDS.forEach(n=> out[n] = []);
  const lenDays = {};
  const add = (name, dn, slot, time, dose)=>{
    const m = String(time||'').match(/^(\d{1,2})[:：](\d{2})/);
    out[name].push({ dn, slot, at: m ? mdAt(dn, slot, +m[1], +m[2]) : null, dose: dose || '' });
  };
  (rows || bdRows()).forEach(r=>{
    const dn = mdDayN(r.date); if (dn === null) return;
    const len = String(r.lenvima||'');
    const ld = lenDays[dn] || (lenDays[dn] = { taken:'', timed:false });
    if (len.indexOf('服用') === 0) ld.taken = len;
    if (/^\d{1,2}:\d{2}/.test(String(r.time||'')) && len.indexOf('休薬') !== 0){ ld.timed = true; add('レンビマ', dn, r.slot, r.time, bdDose(len)); }
    if (r.amlo) add('アムロジピン', dn, r.slot, medTimeOf('amlo', r.memo), bdDose(r.amlo));
    if (r.enala) add('エナラプリル', dn, r.slot, medTimeOf('enala', r.memo), bdDose(r.enala));
    const seen = new Set(); let oki = 0;
    String(r.memo||'').split('　').map(s=>s.trim()).filter(Boolean).forEach(tk=>{
      if (/^【体調】|^起床|ひとこと|降圧剤見送り/.test(tk) || /^[（(]\d{1,2}[:：]\d{2}[）)]/.test(tk)) return;
      const app = tk.match(/^(\d{1,2}:\d{2}|朝|昼|夜) (.*)$/);
      if (app){   // アプリで押した記録「15:30 オキノーム5mg」
        const nm = app[2].split(/[（(]/)[0];
        splitOutsideParen(nm).forEach(pc=> BD_MEMO.forEach(n=>{
          if (medNorm(pc).indexOf(n) < 0) return;
          add(n, dn, r.slot, app[1], bdDose(pc)); seen.add(n); if (n === 'オキノーム') oki++;
        }));
        return;
      }
      splitOutsideParen(tk).forEach(pc=>{   // スプシに手で書いた記録
        if (/[。？！?!]/.test(pc)) return;
        BD_MEMO.forEach(n=>{
          if (medNorm(pc).indexOf(n) < 0 || seen.has(n)) return;
          const t = pc.match(/\d{1,2}[:：]\d{2}/);
          add(n, dn, r.slot, t ? t[0] : '', bdDose(pc)); seen.add(n); if (n === 'オキノーム') oki++;
        });
      });
    });
    // 回数（Q列）だけあって時刻の文字がないオキノーム
    for (let i = oki; i < (Number(r.tonpuku)||0); i++) add('オキノーム', dn, r.slot, '', '');
  });
  Object.keys(lenDays).forEach(dn=>{ const d = lenDays[dn]; if (d.taken && !d.timed) add('レンビマ', +dn, '朝', '', bdDose(d.taken)); });
  return out;
}

// ── 直近3日に記録がない薬の「前回」（v272）──
// ホームの読み込みは直近3日分だけなので、それより前は 28日分の記録（tbGetPocket）から探す。
// 28日分には降圧剤の欄（量・時刻なしの記録）が入っていないので、降圧剤は新しい日から順に1日分ずつ読んで確かめる。
// 「飲めるか」の判定には使わない。前回の日時と、たった時間を出すためだけに使う。
const BD_COL = { 'アムロジピン':'amlo', 'エナラプリル':'enala' };
function bdFrom(){ return (bd.rec3||[]).map(r=>r.date).filter(Boolean).sort()[0] || ''; }   // 直近の記録の、いちばん古い日
async function bdOldLoad(){
  const from = bdFrom(), E = bd.day ? bdEntries() : null;
  if (bd.err || !E || !from || bd.oldBusy) return;
  const names = BD_MEDS.filter(n=>!E[n].length); if (!names.length) return;
  const o = bd.old, age = o ? Date.now() - o.at : 0;
  if (o && o.from === from && names.every(n=>n in o.last) && age < (o.err ? 300000 : 3600000)) return;   // 1時間に1回（失敗したら5分後）
  bd.oldBusy = true;
  const res = { from, last:{}, at:0, err:'' };
  try{
    const recs = ((await call('tbGetPocket')).records||[]).filter(r=>r.date && r.date < from)
      .map(r=>Object.assign({}, r, { amlo: medTimeOf('amlo', r.memo) ? '服用' : '', enala: medTimeOf('enala', r.memo) ? '服用' : '' }));
    const days = Array.from(new Set(recs.map(r=>r.date))).sort().reverse(), got = {};
    for (const n of names){
      const k = BD_COL[n];
      if (!k){ res.last[n] = bdNewest(bdEntries(recs)[n]); continue; }
      res.last[n] = null;
      if (!recs.some(r=>r[k])){ if (((bd.day.last||{})[k])) res.last[n] = { unknown:true }; continue; }   // 量の記録だけがあり、時刻が分からない
      for (const d of days){
        const g = got[d] || (got[d] = await call('tbGetDay', d));
        const l = bdEntries(SLOTS.filter(s=>(g.rows||{})[s]).map(s=>Object.assign({}, g.rows[s], { date:d, slot:s })))[n];
        if (l.length){ res.last[n] = bdNewest(l); break; }
      }
    }
  }catch(e){ res.err = String((e && e.message) || e); }
  if (res.err && o && o.from === from) res.last = Object.assign({}, o.last, res.last);   // 読み直しに失敗したら、前に読めた内容を残す
  res.at = Date.now(); bd.old = res; bd.oldBusy = false;
  bdRender();
}
// いちばん新しい記録。時刻のない記録のほうが新しければ、それを返す（at は null）
function bdNewest(list){
  const key = e=> e.dn * 3 + SLOTS.indexOf(e.slot);
  const timed = list.filter(e=>e.at !== null).sort((a,b)=>a.at-b.at).pop() || null;
  const un = list.filter(e=>e.at === null).sort((a,b)=>key(a)-key(b)).pop() || null;
  return un && (!timed || key(un) > key(timed)) ? un : timed;
}
// たった時間。24時間をこえたら日数も出す（ホームの「最後に飲んでから」と同じ形）
function bdElapsed(min){
  const h = Math.floor(min/60), m = min % 60;
  return '<b>' + (h < 24 ? mdDurTx(min) : h + '時間' + m + '分') + '</b>'
    + (h < 24 ? '' : '<span class="bdDays">（' + Math.floor(h/24) + '日と' + (h%24) + '時間' + m + '分）</span>');
}
// 「前回から」と「前回」の中身
function bdPrev(name, list, s, now){
  const dose = e=> e.dose ? ' <span style="display:inline-block;margin-left:.4em;color:var(--ink);font-size:inherit">' + esc(e.dose) + '</span>' : '';
  const show = e=>({ el: bdElapsed(Math.max(0, now - e.at)), when: bdWhen(e.at, now) + dose(e) });
  if (s.last) return show(s.last);
  const no = t=>({ el:'<b>―</b>', when:t });
  if (list.length) return no('―');
  const o = bd.old && bd.old.from === bdFrom() && (name in bd.old.last) ? bd.old : null;
  if (!o) return no(bd.old && bd.old.err && !bd.oldBusy ? '前の記録を読めませんでした' : '調べています…');
  const e = o.last[name];
  if (!e) return no(o.err ? '前の記録を読めませんでした' : '28日以内の記録なし');
  if (e.unknown) return no('時刻の記録がありません');
  if (e.at === null){ const d = mdDayStr(e.dn).split('/'); return no(+d[1] + '/' + +d[2] + ' ' + e.slot + '（時刻の記録なし）'); }
  return show(e);
}

function bdNow(){ const d = new Date(); return mdDayN(fmtDate(d)) * 1440 + d.getHours()*60 + d.getMinutes(); }
function bdWhen(at, now){
  const day = Math.floor(at/1440), t0 = Math.floor(now/1440), m = at % 1440;
  const hm = Math.floor(m/60) + ':' + pad(m%60);
  if (day === t0) return hm;
  if (day === t0 - 1) return 'きのう ' + hm;
  if (day === t0 + 1) return 'あした ' + hm;
  const d = new Date(day * 86400000); return (d.getUTCMonth()+1) + '/' + d.getUTCDate() + ' ' + hm;
}

// 1つの薬の状態を決める
function bdState(name, list, set, now){
  const today = mdDayN(nowSlot().date);
  const ivl = (Number(set.h)||0)*60 + (Number(set.m)||0), max = Number(set.max)||0;
  const timed = list.filter(e=>e.at !== null);
  const past = timed.filter(e=>e.at <= now + 5).sort((a,b)=>a.at-b.at);
  const last = past[past.length-1] || null;
  const count = list.filter(e=>e.dn === today).length;
  const untimed = list.some(e=>e.at === null && (e.dn === today || e.dn > (last ? last.dn : -1)));
  const plan = !!(bd.sched && bd.sched.md && bd.sched.md.plan && bd.sched.md.plan.on);   // 退院後の飲み方（レンビマ休薬中。v279）
  const rest = name === 'レンビマ' && (plan || SLOTS.some(s=> String(((bd.day.rows||{})[s]||{}).lenvima||'').indexOf('休薬') === 0));
  const s = { last, count, max, ivl, untimed };
  const put = (cls, a, b)=>Object.assign(s, { cls, a, b: b||'' });
  if (Date.now() - bd.okAt > BD_STALE) return put('none', '記録が古いです', '更新してから確かめて');
  if (timed.length > past.length) return put('none', '先の時刻の記録があります', '時刻を確かめて');
  if (untimed) return put('none', '時刻のない記録があります', '飲んだ時刻を確かめて');
  if (rest && !count) return put('done', plan ? '休薬中' : 'きょうは休薬');
  if (max && count >= max) return put('done', '✓ きょうの分は', '飲みました');
  if (!list.length){ const f = bdFrom().split('/'); return put('none', f.length === 3 ? +f[1] + '/' + +f[2] + 'からの記録が' : '最近の記録が', 'ありません'); }
  if (ivl && last && now - last.at < ivl) return put('wait', '✕ まだ飲めません', '（' + bdWhen(last.at + ivl, now) + ' から）');
  if (ivl && last) return put('ok', '○ 飲める時間です');
  if (count && name !== 'オキノーム') return put('done', '✓ きょうは', '飲みました');
  return put('plain', '空ける時間は', '未設定です');
}

function bdRender(){
  if (view !== 'board') return;
  const d = new Date();
  $('bdClock').textContent = d.getHours() + ':' + pad(d.getMinutes());
  const u = bd.okAt ? new Date(bd.okAt) : null;
  const old = !u || Date.now() - bd.okAt > BD_STALE;
  $('bdUpd').textContent = u ? '自動で更新 ' + u.getHours() + ':' + pad(u.getMinutes()) : '読み込み中…';
  $('bdErr').style.display = bd.err ? '' : 'none';
  $('bdErr').textContent = bd.err ? '記録を読み直せませんでした（' + bd.err + '）' + (old ? '。下の表示を信じないでください。' : '') : '';
  const hosp = inHosp(bd.sched);   // 入院中は「飲める・飲めない」もボタンも出さない（v274）
  $('view-board').classList.toggle('hosp', hosp);
  if (hosp){ $('bdGrid').innerHTML = '<div class="mdCard" style="font-size:22px;padding:22px"><b style="font-size:28px">🏥 入院中</b><br>薬は病院が管理しています。<small style="font-size:18px">飲む時間・飲んでよいかは、看護師さんに聞いてください。</small></div>'; bdFit(); return; }
  if (!bd.day) return;
  if (bd.date !== nowSlot().date){ bdLoad(); return; }   // 朝5時をまたいだら読み直す
  const E = bdEntries(), SET = bdSet(), now = bdNow();
  const bp = SLOTS.map(s=>(bd.day.rows||{})[s]||{}).filter(r=>r.sys && r.dia).pop();
  $('bdGrid').innerHTML = BD_MEDS.map((n,i)=>{
    const set = SET[n] || {}, s = bdState(n, E[n], set, now), pv = bdPrev(n, E[n], s, now);
    const ivl = s.ivl ? mdDurTx(s.ivl) : '未設定';
    const isBp = BD_NOTE[n] === '血圧の薬';
    const btns = n === 'オキノーム'
      ? '<button class="bdMain" data-take="'+i+'" data-dose="2.5mg">2.5mg<small>飲んだ</small></button><button class="bdMain" data-take="'+i+'" data-dose="5mg">5mg<small>飲んだ</small></button>'
      : '<button class="bdMain" data-take="'+i+'">飲んだ</button>';
    const kv = (k, v)=>'<div class="bdRow"><span>' + k + '</span><b>' + v + '</b></div>';
    return '<div class="bdCard ' + s.cls + '"><div class="bdName">' + n + '<small>' + (BD_NOTE[n]||'') + '</small></div>'
      + (s.cls === 'plain' ? '' : '<div class="bdState"><span>' + esc(s.a) + '</span><span>' + esc(s.b) + '</span></div>')
      + '<div class="bdEl"><small>前回から</small><div>' + pv.el + '</div></div>'
      + kv('前回', pv.when)
      + kv('きょう', s.count + '回' + (s.max ? '（' + s.max + '回まで）' : ''))
      + kv('あける時間', ivl)
      + (isBp ? kv('きょうの血圧', bp ? esc(bp.sys) + ' / ' + esc(bp.dia) : '―') : '')
      + '<div class="bdBtns">' + btns + '<button data-fix="'+i+'">直す</button></div></div>';
  }).join('');
  bdFit();
}

// PC（横に広い画面）では、スクロールしないで1画面に収まるように全体を縮める
function bdFit(){
  const v = $('view-board'); v.style.zoom = '';
  if (view !== 'board' || window.innerWidth < 960 || v.querySelector('.bdSetBox').open) return;
  const h = v.getBoundingClientRect().bottom + window.scrollY + 6;
  if (h > window.innerHeight) v.style.zoom = Math.max(0.6, window.innerHeight / h);
}
window.addEventListener('resize', bdFit);

// 量：ボタンの指定 → 画面の下の設定 → いちばん新しい記録
function bdDoseFor(name, list){
  const set = bdSet()[name] || {};
  if (set.dose) return bdDose(set.dose) || set.dose;
  const e = list.filter(x=>x.dose).sort((a,b)=>(a.at===null?a.dn*1440:a.at)-(b.at===null?b.dn*1440:b.at)).pop();
  if (e) return e.dose;
  const L = (bd.day && bd.day.last) || {};
  return bdDose(name === 'レンビマ' ? L.lenvimaDose : name === 'アムロジピン' ? L.amlo : name === 'エナラプリル' ? L.enala : '');
}

async function bdTake(i, btnDose){
  if (bd.taking) return;
  bd.taking = true;
  try{ await bdTakeMain(i, btnDose); } finally { bd.taking = false; }
}
async function bdTakeMain(i, btnDose){
  const name = BD_MEDS[i];
  busy(true, '記録を確かめています…');
  await bdLoad();
  busy(false);
  if (bd.err){ alert('記録を読み直せないので、ここでは記録しませんでした。\n' + bd.err); return; }
  if (inHosp(bd.sched)) return;
  const list = bdEntries()[name], dose = btnDose || bdDoseFor(name, list);
  if (!dose && (name === 'レンビマ' || name === 'アムロジピン' || name === 'エナラプリル')){ alert(name + 'の量が分かりません。画面の下の設定で「1回の量」を入れてください。'); return; }
  const t = await promptTime(name + (dose ? ' ' + dose : '') + ' を飲んだ時刻', nowHHMM(), { sub:'今の時刻が入っています。違うときは直してください', noneLabel:'やめる', cancelVal:'' });
  if (!t) return;
  const [h, m] = t.split(':').map(Number), mins = h*60 + m + (h < 5 ? 1440 : 0);
  if (mins > schNowMin() + 5){ alert('まだ来ていない時刻は記録できません。\nきのうの分は「記録」タブで入れてください。'); return; }
  const D = bd.date, slot = h < 5 ? '夜' : (h < 12 ? '朝' : (h < 18 ? '昼' : '夜'));
  const today = mdDayN(D), at = today*1440 + mins, set = bdSet()[name] || {};
  const ivl = (Number(set.h)||0)*60 + (Number(set.m)||0), max = Number(set.max)||0;
  const warn = [];
  const near = ivl ? list.filter(e=>e.at !== null && Math.abs(at - e.at) < ivl).sort((a,b)=>a.at-b.at).pop() : null;
  if (near) warn.push(bdWhen(near.at, bdNow()) + ' の記録から ' + mdDurTx(Math.abs(at - near.at)) + ' しか空いていません（指示は ' + mdDurTx(ivl) + '）。');
  const count = list.filter(e=>e.dn === today).length;
  if (max && count >= max) warn.push('きょうはもう ' + count + '回 記録があります（指示は ' + max + '回まで）。');
  if (list.some(e=>e.at === null && e.dn === today)) warn.push('きょう、時刻のない記録があります。二度飲みでないか確かめてください。');
  const row = ((bd.day.rows||{})[slot]) || {};
  if (name === 'レンビマ' && list.some(e=>e.dn === today && e.at !== null)) warn.push('レンビマはきょうの記録があります。続けると、その時刻を書き直します。');
  if ((name === 'アムロジピン' && row.amlo) || (name === 'エナラプリル' && row.enala)) warn.push(slot + 'の欄には、もう記録があります。');
  if (name === 'レンビマ' && SLOTS.some(s=>String(((bd.day.rows||{})[s]||{}).lenvima||'').indexOf('休薬') === 0)) warn.push('きょうは「休薬」になっています。');
  if (name === 'レンビマ' && bd.sched && bd.sched.md && bd.sched.md.plan && bd.sched.md.plan.on) warn.push('レンビマは休薬中になっています。');
  if (warn.length && !confirm(warn.join('\n\n') + '\n\nそれでも記録しますか？')) return;

  const after = r=>{ if (cur.date === D){ const had = dirty(); data = r; if (!had) loadForm(); renderAll(); } home = null; };
  busy(true);
  try{
    let undo;
    if (name === 'レンビマ'){
      const before = {}; SLOTS.forEach(s=>{ const r = bd.day.rows[s]; if (r) before[s] = { lenvima:r.lenvima, time:r.time }; });
      after(await call('tbTakeLenvima', D, slot, '服用(' + dose + ')', t));
      undo = ()=>call('tbUndoLenvima', D, before);
    } else if (name === 'アムロジピン' || name === 'エナラプリル'){
      const k = name === 'アムロジピン' ? 'amlo' : 'enala', prev = row[k] || '', tok = medTok(k, t);
      const f = { memo: tok }; f[k] = '服用（' + (/\./.test(dose) ? dose : dose.replace('mg', '.0mg')) + '）';
      after(await call('tbSave', D, slot, f));
      undo = async ()=>{ const b = {}; b[k] = prev; await call('tbSave', D, slot, b); return call('tbTonpuku', D, slot, 0, '', tok); };
    } else {
      const d = name === 'オキノーム' ? 1 : 0, tok = t + ' ' + name + dose;
      after(await call('tbTonpuku', D, slot, d, tok, ''));
      undo = ()=>call('tbTonpuku', D, slot, -d, '', tok);
    }
    toast(name + ' ' + t + ' を記録しました', async ()=>{ busy(true);
      try{ after(await undo()); }catch(e){ showErr('取り消せませんでした：' + (e.message||e)); }
      await bdLoad(); busy(false); });
  }catch(e){ showErr('記録できませんでした：' + (e.message||e)); }
  if (bd.loading) await bd.loading;
  await bdLoad();
  busy(false);
}

function bdRenderSet(){
  const SET = bdSet();
  $('bdSetNote').innerHTML = bd.shared ? 'PCとスマホで<b>共通</b>です。'
    : bd.shared === null ? '<b>まだ共通の保存がありません。</b><br>正しい内容が入っている端末で「保存する」を押すと、PCとスマホで共通になります。' : '今は、この端末だけに保存します。';
  $('bdSetBody').innerHTML = BD_MEDS.map((n,i)=>{ const v = SET[n] || {};
    const inp = (k, w)=>'<input data-i="'+i+'" data-k="'+k+'" value="'+esc(v[k]||'')+'" inputmode="decimal" style="width:'+w+'">';
    return '<div class="bdSetRow"><b>'+n+'</b><span>空ける '+inp('h','3em')+'時間 '+inp('m','3em')+'分</span><span>1日 '+inp('max','3em')+'回まで</span>'
      + (n === 'オキノーム' ? '' : '<span>1回の量 '+inp('dose','5em')+'</span>') + '</div>'; }).join('');
}
async function bdSaveSet(){
  if (!bd.okAt){ alert('読み込み中です。少し待ってからもう一度押してください'); return; }
  const o = {};
  for (const el of $('bdSetBody').querySelectorAll('input')){
    const n = BD_MEDS[+el.dataset.i], k = el.dataset.k;
    let v = el.value.normalize('NFKC').trim();
    if (v && k !== 'dose' && !/^\d+$/.test(v)){ alert(n + ' の時間・回数は、数字だけで入れてください'); return; }
    if (v && k === 'dose' && /^\d+(\.\d+)?$/.test(v)) v += 'mg';
    if (v) (o[n] || (o[n] = {}))[k] = v;
  }
  try { localStorage.setItem(BD_KEY, JSON.stringify(o)); } catch(e){}
  if (bd.shared !== undefined){
    busy(true, '保存しています…');
    try{ bd.shared = await call('tbBoardSave', o); }
    catch(e){ busy(false); showErr('共通の保存ができませんでした：' + (e.message||e)); return; }
    busy(false);
  }
  bd.typed = false; bdRenderSet(); bdRender();
  toast(bd.shared ? '保存しました（PCとスマホで共通）' : 'この端末に保存しました');
}

function bdOpen(){
  showView('board', true);
  history.replaceState(null, '', location.pathname + '#board');
  bdRenderSet(); bdRender(); bdLoad();
}

$('bdOpenBtn').onclick = bdOpen;
$('bdBack').onclick = ()=>{ history.replaceState(null, '', location.pathname); showView('home'); };
$('bdSetSave').onclick = bdSaveSet;
document.querySelector('#view-board .bdSetBox').addEventListener('toggle', bdFit);
$('bdSetBody').addEventListener('input', ()=>{ bd.typed = true; });   // 入力の途中は、読み直しで欄を書き換えない
$('bdReload').onclick = ()=>{ if (bd.old) bd.old.at = 0; bdLoad(); };   // 前の記録も読み直す
$('bdGrid').addEventListener('click', ev=>{
  const b = ev.target.closest('button'); if (!b) return;
  if (b.dataset.take !== undefined) bdTake(+b.dataset.take, b.dataset.dose);
  else if (b.dataset.fix !== undefined){
    const list = bdEntries()[BD_MEDS[+b.dataset.fix]].filter(e=>e.at !== null).sort((a,b)=>a.at-b.at), e = list[list.length-1];
    history.replaceState(null, '', location.pathname);
    showView('rec');
    if (e) switchTo(mdDayStr(e.dn), e.slot);
  }
});
setInterval(()=>{ if (view === 'board') bdRender(); }, 15000);
setInterval(()=>{ if (view === 'board') bdLoad(); }, BD_RELOAD);   // 後ろに隠れていても読み直す
window.addEventListener('focus', ()=>{ if (view === 'board') bdLoad(); });
window.addEventListener('online', ()=>{ if (view === 'board') bdLoad(); });

// アプリが新しくなったら、開きっぱなしのボードは自分で開き直す（10分ごとに sw.js の版を見る）
let bdVer = '';
async function bdCheckVer(){
  try{
    const m = (await (await fetch('./sw.js', { cache:'no-store' })).text()).match(/taicho-v\d+/); if (!m) return;
    if (!bdVer){ bdVer = m[0]; return; }
    if (m[0] === bdVer || view !== 'board' || bd.taking || dirty() || document.querySelector('.bdSetBox').open) return;
    await Promise.all(['./', './index.html', './board.js'].map(f=>fetch(f, { cache:'reload' })));
    location.reload();
  }catch(e){}   // ネットがないときは、次の回にまた見る
}
bdCheckVer();
setInterval(bdCheckVer, 600000);
document.addEventListener('visibilitychange', ()=>{ if (view === 'board' && document.visibilityState === 'visible'){ bdRender(); bdLoad(); } });
if (location.hash === '#board') bdOpen();
