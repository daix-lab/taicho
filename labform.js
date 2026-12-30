// 血液検査の紙の写真を、表の形から読む（v277・2026-12-30）
// 写真を読むときだけ index.html の readLabShot から読み込む。
// 1) しま模様の境目を縦の帯ごとに探し、行の位置を式にする（傾き・ゆがみごと）
// 2) 縦の線（番号｜項目名｜結果｜HL｜）を、線どうしの間の比で見つけ、曲がりに合わせてたどる
// 3) まっすぐに直した絵から結果の欄を切り出し、印字の1文字ずつを見本の形とくらべて読む
// 4) 項目名を読み、紙の並び順（LAB_PAPER）と合わせて、どの項目の結果かを決める
//    （測っていない項目があると紙の番号がずれるので、番号では決めない）
const LG_H = 64, LG_X = [0, 537, 952, 1031];   // 直した絵の1行の高さと、縦の線の位置（番号｜項目名、項目名｜結果、結果｜HL、HL｜下限値）
function lgGray(bmp, rot, long){
  const w = bmp.width, h = bmp.height, sd = rot % 180 !== 0, rw = sd ? h : w, rh = sd ? w : h, sc = long/Math.max(rw, rh);
  const c = document.createElement('canvas'); c.width = Math.round(rw*sc); c.height = Math.round(rh*sc);
  const g = c.getContext('2d', { willReadFrequently:true }); g.imageSmoothingQuality = 'high';
  g.translate(c.width/2, c.height/2); g.rotate(rot*Math.PI/180); g.drawImage(bmp, -w*sc/2, -h*sc/2, w*sc, h*sc); g.setTransform(1,0,0,1,0,0);
  const W = c.width, H = c.height, d = g.getImageData(0,0,W,H).data, L = new Float32Array(W*H);
  for (let i=0,j=0;j<L.length;i+=4,j++) L[j] = Math.max(d[i], d[i+1]*0.6+d[i+2]*0.4);   // 赤ペンの印は明るく見せる
  return { W, H, L, cv: c };
}
function lgSolve(A, b){   // 最小二乗（正規方程式）
  const n = A[0].length, M = Array.from({length:n}, ()=>new Float64Array(n+1));
  for (let r=0;r<A.length;r++) for (let i=0;i<n;i++){ for (let j=0;j<n;j++) M[i][j] += A[r][i]*A[r][j]; M[i][n] += A[r][i]*b[r]; }
  for (let i=0;i<n;i++) M[i][i] += 1e-9;
  for (let i=0;i<n;i++){ let p=i; for (let r=i+1;r<n;r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p=r; [M[i],M[p]] = [M[p],M[i]];
    for (let r=0;r<n;r++) if (r!==i){ const f = M[r][i]/M[i][i]; for (let j=i;j<=n;j++) M[r][j] -= f*M[i][j]; } }
  return M.map((r,i)=>r[n]/r[i]);
}
function lgStripes(G){
  const { W, H, L } = G, NS = 24, sw = W/NS, strips = [];
  const prof = s=>{ const x0 = Math.round(s*sw), x1 = Math.round((s+1)*sw), P = new Float32Array(H);
    for (let y=0;y<H;y++){ let a=0; for (let x=x0;x<x1;x++) a += L[y*W+x]; P[y] = a/(x1-x0); } return P; };
  const smooth = (P, r)=>{ const C = new Float64Array(H+1); for (let y=0;y<H;y++) C[y+1] = C[y]+P[y]; const Q = new Float32Array(H); for (let y=0;y<H;y++){ const a=Math.max(0,y-r), b=Math.min(H,y+r+1); Q[y] = (C[b]-C[a])/(b-a); } return Q; };
  const Ps = []; for (let s=0;s<NS;s++) Ps.push(prof(s));
  // 1行の高さ：帯ごとの自己相関（しま2本ぶんの周期）を足し合わせる
  const lo = Math.round(H/90), hi = Math.round(H/16), ac = new Float64Array(hi*2+2);
  Ps.forEach(P=>{ const A = smooth(P, 3), B = smooth(P, hi), D = A.map((v,i)=>Math.max(-40, Math.min(40, v-B[i]))); let e=0; for (let y=0;y<H;y++) e += D[y]*D[y];
    if (e < H*4) return; for (let t=lo;t<=hi*2;t++){ let a=0; for (let y=0;y+t<H;y++) a += D[y]*D[y+t]; ac[t] += a/e; } });
  let per = 0, bv = 0; for (let t=lo*2;t<=hi*2;t++) if (ac[t] > ac[t-1] && ac[t] >= (ac[t+1]||0) && ac[t] > bv*1.08){ bv = ac[t]; per = t; }
  if (!per) return null;
  const pitch = per/2;
  for (let s=0;s<NS;s++){
    const Q = smooth(Ps[s], Math.max(2, Math.round(pitch*0.10))), B = smooth(Ps[s], Math.round(pitch)), T = [], r = Math.round(pitch*0.30);
    // 境目：上がわと下がわの明るさの差がいちばん大きい所
    const E = new Float32Array(H); for (let y=r;y<H-r;y++){ let a=0,b=0; for (let k=2;k<=r;k++){ a += Q[y-k]; b += Q[y+k]; } E[y] = (b-a)/(r-1); }
    for (let y=r;y<H-r;y++){ const v = Math.abs(E[y]); if (v < 12) continue; let top = true; for (let k=-r;k<=r;k++) if (Math.abs(E[y+k]||0) > v || (Math.abs(E[y+k]||0) === v && k<0)){ top=false; break; } if (top) T.push({ y, p: E[y] < 0 ? 1 : -1, v }); }   // p=1：白→灰
    strips.push({ x:(s+0.5)*sw, T });
  }
  return { pitch, strips };
}
function lgRows(G){
  const S = lgStripes(G); if (!S) return null;
  const { pitch, strips } = S, NS = strips.length;
  // いちばんきれいに等間隔でならぶ帯から始め、となりの帯へ番号をのばす
  const label = T=>{ const o = []; let best = [];
    for (const t of T){ const l = o[o.length-1]; if (l && Math.abs((t.y-l.t.y)/pitch-1) < 0.28 && t.p !== l.t.p) o.push({ t, k:l.k+1 }); else { if (o.length > best.length) best = o.slice(); o.length = 0; o.push({ t, k:0 }); } }
    return o.length > best.length ? o : best; };
  let s0 = -1, L0 = []; strips.forEach((s,i)=>{ const l = label(s.T); if (l.length > L0.length){ L0 = l; s0 = i; } });
  if (L0.length < 10) return null;
  // 白→灰（p=1）が偶数番になるようにそろえる
  const off = L0[0].t.p === 1 ? 0 : 1; const lab = Array.from({length:NS}, ()=>[]); lab[s0] = L0.map(o=>({ y:o.t.y, k:o.k+off, v:o.t.v }));
  const spread = (from, to)=>{ const A = lab[from], T = strips[to].T, out = [], used = new Set(); if (!A.length) return;
    const dy = A.slope || 0;
    for (const a of A){ let b = null; for (const t of T){ if ((t.p === 1) !== (((a.k%2)+2)%2 === 0)) continue; const d = Math.abs(t.y-a.y-dy); if (d < pitch*0.35 && (!b || d < b.d)) b = { t, d }; } if (b && !used.has(b.t)){ used.add(b.t); out.push({ y:b.t.y, k:a.k, v:b.t.v }); } }
    // 上下にのばす
    const ks = new Set(out.map(o=>o.k)); out.sort((p,q)=>p.k-q.k);
    for (const dir of [1,-1]) for(;;){ const e = dir>0 ? out[out.length-1] : out[0]; if (!e) break; const want = dir>0 ? 1 : -1; const pp = ((e.k%2)+2)%2 === 0 ? -1 : 1;
      const t = T.find(t=> t.p === pp && Math.abs((t.y-e.y)*want/pitch-1) < 0.25); if (!t || ks.has(e.k+want)) break; ks.add(e.k+want); const n = { y:t.y, k:e.k+want, v:t.v }; dir>0 ? out.push(n) : out.unshift(n); }
    const df = out.map(o=>{ const a = A.find(q=>q.k===o.k); return a ? o.y-a.y : null; }).filter(v=>v!==null).sort((a,b)=>a-b); out.slope = df.length ? df[df.length>>1] : dy;
    lab[to] = out.length >= 6 ? out : Object.assign(A.map(a=>({ y:a.y+dy, k:a.k, v:0, guess:1 })), { slope:dy }); };
  for (let i=s0;i+1<NS;i++) spread(i, i+1); lab[s0].slope = 0; for (let i=s0;i>0;i--) spread(i, i-1);
  // 表の範囲：多くの帯で見つかった番号
  const cnt = {}; lab.forEach(A=>A.forEach(o=>{ if (!o.guess) cnt[o.k] = (cnt[o.k]||0)+1; }));
  let ks = Object.keys(cnt).map(Number).filter(k=>cnt[k] >= NS*0.4).sort((a,b)=>a-b); if (ks.length < 10) return null;
  // 行の式：y = f(x,k)
  const X = x=>(x/G.W-0.5)*2, km = (ks[0]+ks[ks.length-1])/2, kr = Math.max(1,(ks[ks.length-1]-ks[0])/2), bas = (x,k)=>{ const u=X(x), v=(k-km)/kr; return [1,u,v,u*v,v*v,u*u,u*v*v,v*v*v,u*u*v]; };
  let pts = []; lab.forEach((A,i)=>A.forEach(o=>{ if (!o.guess && o.k >= ks[0] && o.k <= ks[ks.length-1]) pts.push({ x:strips[i].x, k:o.k, y:o.y }); }));
  let co = null, rms = 0; for (let it=0;it<5;it++){ co = lgSolve(pts.map(p=>bas(p.x,p.k)), pts.map(p=>p.y)); const res = pts.map(p=>Math.abs(bas(p.x,p.k).reduce((a,b,i)=>a+b*co[i],0)-p.y)); const so = res.slice().sort((a,b)=>a-b); rms = so[so.length>>1]; const th = Math.max(2.5, rms*3.5); if (it < 4) pts = pts.filter((p,i)=>res[i] < th); }
  const f = (x,k)=>{ const b = bas(x,k); let s=0; for (let i=0;i<b.length;i++) s += b[i]*co[i]; return s; };
  return { pitch, f, k0: ks[0], k1: ks[ks.length-1], cnt, rms, n: pts.length };
}

// 縦の線：しまの1番上 kt と1番下 kb での横の位置（xt, xb）を総当たりし、線の上だけが暗い所を探す
function lgCols(G, R, kt, kb){
  const { W, H, L } = G, N = (kb-kt)*6, ys = [], M = [];
  // 行にそって横に並べ直す（傾きを消す）。D＝左右より暗い分
  for (let i=0;i<N;i++){ const k = kt + (kb-kt)*(i+0.5)/N, row = new Float32Array(W); for (let x=0;x<W;x++){ const y = R.f(x,k), y0 = Math.floor(y); if (y0 < 1 || y0 >= H-2) { row[x] = 255; continue; } const a = y-y0; row[x] = (L[y0*W+x]*(1-a)+L[(y0+1)*W+x]*a + L[(y0-1)*W+x]*(1-a)+L[y0*W+x]*a)/2; }
    const D = new Float32Array(W), C = new Float64Array(W+1); for (let x=0;x<W;x++) C[x+1] = C[x]+row[x];
    const r = Math.max(5, Math.round(R.pitch*0.16)); for (let x=r+2;x<W-r-2;x++){ const l = (C[x-1]-C[x-r-1])/r, q = (C[x+r+2]-C[x+2])/r, m = (row[x-1]+row[x]*2+row[x+1])/4; D[x] = Math.max(0, Math.min(40, Math.min(l,q)-m)); }
    M.push(D); }
  const span = Math.round(W*0.14), p = R.pitch; const cand = [];
  const scan = sag=>{   // sag：まん中のふくらみ（紙のたわみ）
    const off = new Float32Array(N); for (let i=0;i<N;i++){ const u = (i+0.5)/N; off[i] = sag*4*u*(1-u); }
    const best = []; for (let xt=4; xt<W-4; xt+=2) { let bs = 0, bb = 0; for (let xb=xt-span; xb<=xt+span; xb+=3){ let s=0; for (let i=0;i<N;i+=3){ const x = Math.round(xt+(xb-xt)*(i+0.5)/N+off[i]); if (x>=1 && x<W-1) s += Math.max(M[i][x-1], M[i][x], M[i][x+1]); } if (s > bs){ bs = s; bb = xb; } } best.push({ xt, xb: bb, s: bs/(N/3) }); }
    const pk = best.filter((b,i)=>{ for (let j=Math.max(0,i-4); j<=Math.min(best.length-1,i+4); j++) if (best[j].s > b.s || (best[j].s === b.s && j < i)) return false; return true; }).sort((a,b)=>b.s-a.s).slice(0,16);
    const near = (xt, xb, tol)=>{ let q = null; best.forEach(b=>{ const d = Math.abs(b.xt-xt)+Math.abs(b.xb-xb)*0.5; if (d < tol && (!q || b.s-d*0.05 > q.s-q.d*0.05)) q = Object.assign({ d }, b); }); return q; };
    // 項目名｜結果（A）と 結果｜HL（B）の組。まわりの線の間の比（項目名8.4：結果6.5：HL1.23）に合うもの
    for (const A of pk) for (const B of pk){ const w = B.xt-A.xt, wb = B.xb-A.xb; if (w < p*4.3 || w > p*9 || wb < w*0.75 || wb > w*1.3) continue;
      const nT = A.xt-w*1.294, nB = A.xb-wb*1.294, fT = B.xt+w*0.19, fB = B.xb+wb*0.19;
      const n = near(nT, nB, w*0.09), f = near(fT, fB, w*0.05); const s = A.s+B.s+(n?n.s:0)+(f?f.s:0);
      cand.push({ s, sag, A, B, n: n || { xt:nT, xb:nB, s:0 }, f: f || { xt:fT, xb:fB, s:0 } }); } };
  for (let g=-32; g<=32; g+=8) scan(g);
  cand.sort((a,b)=>b.s-a.s); const pick = [];   // 位置のちがう候補を、点の高い順に4つまで
  for (const c of cand){ if (pick.length >= 4) break; if (!pick.some(q=> Math.abs(q.A.xt-c.A.xt) < p*0.3 && Math.abs(q.B.xt-c.B.xt) < p*0.3)) pick.push(c); }
  // 見つけた線のまわりを、上から下へなめらかにたどる（たわみに合わせる）
  const trace = (c, top)=>{ const bw = Math.round(p*0.32), cx = i=>{ const u=(i+0.5)/N; return c.xt+(c.xb-c.xt)*u+top.sag*4*u*(1-u); }, K = bw*2+1; let C = new Float32Array(K); const from = [];
    for (let i=0;i<N;i++){ const E = new Float32Array(K).fill(-1e9), F = new Int8Array(K), x0 = Math.round(cx(i))-bw, sh = i ? x0-(Math.round(cx(i-1))-bw) : 0;
      for (let j=0;j<K;j++){ const x = x0+j, v = c.s && x>=0 && x<W ? M[i][x] : 0; if (!i){ E[j] = v; continue; } for (let m=-1;m<=1;m++){ const q = j+sh+m; if (q>=0 && q<K && C[q]-(m?6:0) > E[j]){ E[j] = C[q]-(m?6:0); F[j] = sh+m; } } E[j] += v - Math.abs(j-bw)*0.12; }
      C = E; from.push(F); }
    let j = 0; for (let q=1;q<K;q++) if (C[q] > C[j]) j = q; const path = new Float32Array(N); for (let i=N-1;i>=0;i--){ path[i] = Math.round(cx(i))-bw+j; if (i) j = Math.max(0, Math.min(K-1, j+from[i][j])); }
    // ならす（1行ぶん）
    const o = new Float32Array(N); for (let i=0;i<N;i++){ let s=0,n=0; for (let q=-5;q<=5;q++) if (i+q>=0 && i+q<N){ s+=path[i+q]; n++; } o[i]=s/n; }
    return k=>{ const u = (k-kt)*6-0.5, a = Math.max(0, Math.min(N-1, Math.floor(u))), b = Math.min(N-1, a+1), z = Math.max(0, Math.min(1, u-a)); return o[a]*(1-z)+o[b]*z; }; };
  return pick.map(c=>{ let x = null; return Object.assign(c, { get x(){ return x || (x = [c.n, c.A, c.B, c.f].map(q=>trace(q, c))); } }); });
}
// まっすぐに直した絵（1行64・縦の線は LG_X の位置）。k0 が1行目の上
function lgFlat(G, R, C, k0, k1){
  const { W, H, L } = G, X0 = -24, w = LG_X[3]+24-X0, h = (k1-k0)*LG_H, O = new Float32Array(w*h), S = 3;
  for (let Y=0;Y<h;Y++){ const k = k0+(Y+0.5)/LG_H, xs = C.x.map(f=>f(k));
    for (let X=0;X<w;X++){ const q = X+X0; let s = q < LG_X[1] ? 0 : q < LG_X[2] ? 1 : 2; const x = xs[s]+(xs[s+1]-xs[s])*(q-LG_X[s])/(LG_X[s+1]-LG_X[s]), y = R.f(x, k)-0.5;
      const a = Math.floor(x), b = Math.floor(y); if (a<0 || b<0 || a>=W-1 || b>=H-1){ O[Y*w+X] = 235; continue; } const u=x-a, v=y-b, i=b*W+a; O[Y*w+X] = (L[i]*(1-u)+L[i+1]*u)*(1-v)+(L[i+W]*(1-u)+L[i+W+1]*u)*v; } }
  return { w, h, X0, O };
}
// 1行の欄の「インクの濃さ」0〜1。横1列ごとに地の明るさをそろえる（しまの灰色・行の境目・影を消す）
const LG_CW = 29, LG_CH = 62;   // 1文字の幅、欄の高さ（行の境目から1つ内がわ）
function lgInk(F, row, a, b, ct0){
  const x0 = a-F.X0, w = b-a, y0 = row*LG_H+1, h = LG_CH, P = new Float32Array(w*h), O = F.O;
  for (let y=0;y<h;y++) for (let x=0;x<w;x++){ let s=0,n=0; for (let q=-1;q<=1;q++) for (let p=-1;p<=1;p++){ const X=x0+x+p, Y=y0+y+q; if (X<0||X>=F.w||Y<0||Y>=F.h) continue; const k=(p?1:2)*(q?1:2); s+=O[Y*F.w+X]*k; n+=k; } P[y*w+x]=n?s/n:235; }
  for (let y=0;y<h;y++){ const l = Array.from(P.subarray(y*w,(y+1)*w)).sort((p,q)=>p-q), bg = l[Math.floor(w*0.66)]; for (let x=0;x<w;x++) P[y*w+x] = bg-P[y*w+x]; }
  const st = Float32Array.from(P).sort(), ct = Math.max(st[Math.floor(st.length*0.997)], ct0||0, 30);
  for (let i=0;i<P.length;i++) P[i] = Math.max(0, Math.min(1, (P[i]-ct*0.22)/(ct*0.5)));
  return { w, h, o:P, ct, a };
}
// 結果の欄を全部切り出し、文字の区切りの位置（印字と線のずれ）を求める
function lgCells(F){
  const a = LG_X[1]+4, b = LG_X[3]-4, n = Math.round(F.h/LG_H); let I = [];
  const cts = []; for (let r=0;r<n;r++) cts.push(lgInk(F,r,a,b).ct); const m = cts.slice().sort((p,q)=>p-q), md = m[Math.floor(n*0.6)];
  for (let r=0;r<n;r++) I.push(lgInk(F,r,a,b,md*0.7));
  // たての点線：字のない所（行の下のはし）で位置を見つけ、その所は弱く数える
  const w0 = b-a, foot = I.map(c=>{ const s = new Float32Array(w0); for (let y=50;y<c.h-3;y++) for (let x=0;x<w0;x++) s[x] += c.o[y*w0+x]; return s; });
  const Ws = I.map((c,r)=>{ let bx = LG_X[2]-a, bs = 4; for (let x=LG_X[2]-a-14;x<=LG_X[2]-a+14;x++){ let s = 0; for (let q=-2;q<=2;q++) if (foot[r+q]) for (let k=-1;k<=1;k++) s += Math.min(5, foot[r+q][x+k]); s -= Math.abs(x-(LG_X[2]-a))*0.1; if (s > bs){ bs = s; bx = x; } } const W = new Float32Array(w0).fill(1); for (let x=bx-5;x<=bx+5;x++) W[x] = 0.12; return W; });
  const col = I.map((c,r)=>{ const s = new Float32Array(c.w); for (let x=0;x<c.w;x++){ let v=0; for (let y=2;y<c.h-6;y++) v += c.o[y*c.w+x]; s[x] = v*Ws[r][x]; } return s; });
  // 数字の行だけで：区切りにインクがなく、文字のまん中にあるずれ d（1行目）と dd（最後の行までの変化）
  let best = null; for (let d=-8; d<=20; d++) for (let dd=-16; dd<=16; dd+=2){ let s=0; for (let r=0;r<n;r++){ const e = Math.round(LG_X[2]-5+d+dd*r/n)-a; for (let k=-1;k<4;k++){ const x = e-k*LG_CW; for (let q=-1;q<=1;q++) s += Math.min(8, col[r][x+q]||0); s -= 0.02*Math.min(200, col[r].subarray(Math.max(0,x-20), Math.max(0,x-8)).reduce((p,v)=>p+v,0)); } } if (!best || s < best.s) best = { s, d, dd }; }
  return { I, Ws, a, n, edge: r=> LG_X[2]-5+best.d+best.dd*r/n-a, best };
}
// 文字の見本とくらべる（-1〜1。1が同じ形）
function lgNcc(c, W, T, x, y){
  let sw=0,sa=0,sb=0; const { w, h, o } = c, tw = LG_CW, th = T.length/tw; let A=0,B=0,C=0;
  for (let v=0;v<th;v++){ const Y=y+v; for (let u=0;u<tw;u++){ const X=x+u; const g = X<0||X>=w ? 0 : W[X], p = Y<0||Y>=h||X<0||X>=w ? 0 : o[Y*w+X], q = T[v*tw+u]; sw+=g; sa+=g*p; sb+=g*q; A+=g*p*p; B+=g*q*q; C+=g*p*q; } }
  const va=A-sa*sa/sw, vb=B-sb*sb/sw; return va<=0.01||vb<=0.01 ? 0 : (C-sa*sb/sw)/Math.sqrt(va*vb);
}
// 印字の文字の見本（15×26の点・1点を16段階）。紙の数字・記号の形だけ
const LG_TPL_SRC = {
  '0': '000001344310000000028effe9200000019ffffffa1000016efd87dfe811002bfe6005efd31005efb1001afe71019fe700006ffa202cfe400003efc404efc200002dfd505ffa100002cfd505ff9000001cfe615ff8000001afe915ff80000019fea16ff80000019fea15ff90000019fea14efb100001bfe802dfc200002dfd501afe400005efa2005efa1001afe61001aff9238efb210003cffeeffc30100003cffffb4000000001588620000000000000000001000000000000001000000000000000',
  '1': '0000000011000110000000495000110000002ae810011000024aef8100000006cefff81000100048beff8100110000019ef8100110000007ef8100000000006ef8100010000006ef8100110000006ef8100110000006ef9100010000006ef9100010000006ef9100010000006ef9100110000006ef9100010000006ef9100010000006ef9100010000006ef9100110000006ef9100010000006ef9100010000006ef9100010000003ac610001000000011100001000000000000000000000000000001',
  '2': '000000111000011000027cdcb5000100019fffffe70000006ffebcffe400002cfd3019ff911005ff60003efc21019fe30001cfc20007db20000bfe300003200001cfe410000000005efb21000000001bff600000000017ffc20000000006efe50010000004dff81011000002cffa10000000009ffb20000000006efc30000000003dfe40000011001aff710000000006efc40000000002bffeb8777751104efffffffffe7202adddddddddb41000111111111000000000000000000000000000000011',
  '3': '000000111000011000039ccb9300000005dfffffd5001003cfeb8bffc300018ff9102afe61102cfd30006ef81002ac700004efa110012000003efa110000000005ff811000000013cfe4000000004aefe70010000009fffb10010000004cffe5001000000016efd3000000000007ff9110011000002cfd3105ba200001bfe5109ff600002bfe5107ff810002cfe5104efd40018efb3101affd97aefd511003cffffffd610100027bddca41000000001111000011000000000000000000000000000001',
  '4': '000000004ba200100000001aff702300000005eff81010000001afff80000000004dfff8011000001aefff8123000005effff701100001bfedff800000006ff99ff80010001cfd47ff80230005ef704ff9012001bfc205ff9000006ff6005ff800001cfd2005ffa12206ffe745bffe7430affffeefffffa208eeeeeeffffe9201333435bffc643000000005ff9133000000004ff8001000000005ff8000000000003de7011000000000352023000000000000011000000000000000000000000000011',
  '5': '00159aaaaa98510001bffffffffd41002bffdccccb832001bfb211011100001cf9000000000002cf9100000001002df8000000012003ef9000000000003efd889841000003effffffe8100004effdbcffe512002dfc4017ffb110003520001cfe2000000000009ff5100000000008ff7200110000006ff8202ac6000007ef8104efb100009ff5003cfd30003dfd3101affb313bff810004dffedeffa3000005cffffea3000000025777310000000000000000001000000000000000000000000000000',
  '6': '00000000000000100000159ba51013000018efffd611200017efeeffd4100005dfc628ef8100029ff8101ae823003dfd300012113007ef910000000101bff711110000003dffbaddc8101203effffffff822304efffc8befd51104effb3008ef80004efe50002dfb3204efc30002bfd5404efb10001bfd4202efb10001afe3001cfd30001bfe5201afe50002cfd53006ffa2004dfb31001bffb78cfe6000002bffffff9111000029eeed82033000000222100022000000000000000000000000000000',
  '7': '0027999aa9a9621016effffffffe50004acdddddfff8100011111119ff8300000000008fe410000000001bfd200000000002dfb210000000006ff812000000001afd311000000002dfc100000000004ff9100100000009ff500110000001bfd200110000003efb100010000005ff910000000000afe400121000002cfd200120000004efa000000000007ff700000000001bfd200001000003efc100001000004ef9100000000001572000000000000000000001000000000000012000000000000001',
  '8': '00000133310000000016befeb510010006deffffc5101003ced747dfb311008ee71017ee71101afd30004dfa1101bfc30002cfb2101bfd31002cfc31019fe40004dfb11005dfb312afe6010006efecdff91000002bfffffe50010005efdbdef9101003cfa2029ee711019fc40002cfc4204df9200019ee7205ef8100007ef9205df8100008efa304dfb30001aef9202afea3116dfd51005dffdccefe8210006dfffffe8201000036999841001000000000000000000000000000000000000000000000',
  '9': '00000122100000000005beed7100000015dfffff81010003dfe87dff6121008fe7103dfc20002cfb20008fe50004ef800006ff71105ff800004ffa2205ff900003efb2105ff900003efb1004ffa10003efd3102dfd20006ffe5200bffa314dffe51004effedefffe400006dffffdefe310000268866dfd320000000002dfc210169400005ef90002cfc3001afe40001aff8216efb101004dffcbefd40010006effffd5100000004abc9300000000000010000000000000000000000000000000000000',
  '.': '0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000028a4000000000004ef9100000000002ab5000000000000110000000000000000000000000000000000000000',
  '-': '00000000000000000000001000010000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000120110210200202cdddddeddeccb06fffffffffffff016877778777776000000000000000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000',
  '+': '0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000006910000000000009f9000000000000afd2000000000009fa000000000000bfc100000157a67effc697102cfffffffffff70158b99effc9a940000000af91000000000009f60000000000009fb0000000000009f60000000000008b2000000000000110000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000',
  'N': '00000000000000000010000000120005bd9100002be5009fff500006ffc009fff700009ffa008fffa00007ffb007fffe40006ffa007ffffc1008ff9006ffffe2005ffc005fffff4005ffb106fffffa005ffb006ffddff404ffc006ff96efa18ffa005ffa3cfc37ffb005ffa17fe78ffb004ff901cfffffa004ffb005fffffb004ffb003effffb004ffa001cffffb004ffb0004efffc104ffa0000bfffc004ffa00007fffc103ffb00004effc2029b4000005aa30000000000000000000000000000000',
  'H': '00000000000000001794000003861003ffb100007ef5002efd100008ff5102ffc100008ff5103ffc000008ff6102efc100008ff5103ffc000008ff5103efc100008ff5102efe61112bfe5103fffedddefff5002efffffffffe5101eff85659efe4103ffc100008fe5003efc100008ff5003ffc100008ff5004ffb100008fe5002efd100008fe5003ffd100008fe5003efc100008ff5002efc100008ff5003efc100008ff5003cfa100006ed50004640000014410000000000000000000000000000000',
  'L': '000000000000000001310000000000008e9000000000000bfc100000000000cfc100000000000bfc100000000000bfc100000000000cfc100000000000bfd100000000000bfd100000000000bfd100000000000bfd100000000000bfd100000000000bfd100000000000bfd100000000001bfd100000000000bfd100000000000afd100000000000afd100000000000afd200000000000afe300000000001bffb876777510009ffffffffff81003bccccccccb50000000000000000000000000000000'
};
let lgTplCache = null;
function lgTpl(){
  if (lgTplCache) return lgTplCache;
  const o = {};
  for (const k in LG_TPL_SRC){ const s = LG_TPL_SRC[k], T = new Float32Array(LG_CW*52), g = (x,y)=> parseInt(s[Math.max(0,Math.min(25,y))*15+Math.max(0,Math.min(14,x))],16)/15;
    for (let y=0;y<52;y++) for (let x=0;x<LG_CW;x++){ const u=(x-0.5)/2, v=(y-0.5)/2, a=Math.floor(u), b=Math.floor(v), p=u-a, q=v-b; T[y*LG_CW+x] = (g(a,b)*(1-p)+g(a+1,b)*p)*(1-q)+(g(a,b+1)*(1-p)+g(a+1,b+1)*p)*q; }
    o[k] = T; }
  return lgTplCache = o;
}
// x のあたりの1文字を、見本 chars とくらべる。戻り値：点の高い順 [{ ch, s, dx, y }]
function lgMatch(Q, r, chars, x, R, y0, y1){
  const T = lgTpl(), c = Q.I[r], st = R > 4 ? 3 : 1, out = [];
  const sc = (ch,dx,y)=> lgNcc(c, Q.Ws[r], T[ch], x+dx, y) - Math.abs(dx)*0.004;
  for (const ch of chars){ let b = { ch, s:-1, dx:0, y:0 }; for (let y=y0;y<=y1;y+=st>1?2:1) for (let dx=-R;dx<=R;dx+=st){ const s = sc(ch,dx,y); if (s > b.s) b = { ch, s, dx, y }; } out.push(b); }
  out.sort((p,q)=>q.s-p.s);
  if (st > 1){ out.splice(5); out.forEach(b=>{ const cx=b.dx, cy=b.y; for (let y=cy-1;y<=cy+1;y++) for (let dx=cx-2;dx<=cx+2;dx++){ const s = sc(b.ch,dx,y); if (s > b.s){ b.s=s; b.dx=dx; b.y=y; } } }); out.sort((p,q)=>q.s-p.s); }
  return out;
}
function lgInkSum(Q, r, x0, x1){ const c = Q.I[r]; let s = 0; for (let y=2;y<56;y++) for (let x=Math.max(0,x0);x<Math.min(c.w,x1);x++) s += c.o[y*c.w+x]*Q.Ws[r][x]; return s; }
// 数字：右の端から1文字ずつ左へ読む
function lgReadNum(Q, r){
  let v = '', conf = 1, mar = 1, ox = 0, oy = 0, first = true, stop = false;
  for (let k=0;k<8;k++){
    const x = Math.round(Q.edge(r)+ox-LG_CW*(k+1)); if (x < 0) break;
    if (lgInkSum(Q, r, x+2, x+LG_CW-2) < 9){
      // 左にまだ数字があれば、薄くて消えた小数点とみなす（あとで黄色にする）
      if (!v || v.includes('.') || x < LG_CW || lgInkSum(Q, r, x-LG_CW+2, x-2) < 9) break;
      if (lgMatch(Q, r, '0123456789', x-LG_CW, 3, oy-3, oy+3)[0].s < 0.55){ stop = true; break; }
      v = '.' + v; stop = true; continue;
    }
    const m = lgMatch(Q, r, '0123456789.', x, first ? 9 : 3, first ? -6 : oy-3, first ? 10 : oy+3), b = m[0];
    if (b.s < 0.55){ if (k){ stop = true; break; } conf = b.s; }
    if (b.ch !== '.'){ ox += b.dx; oy = b.y; first = false; }
    v = b.ch + v; conf = Math.min(conf, b.s); mar = Math.min(mar, b.s-m[1].s);
  }
  return { v, conf, mar, stop, ox, oy };
}
const LG_COLORS = ['淡黄色','黄色','麦わら色','濃黄色','黄褐色','褐色','茶色','赤色','赤褐色','橙色','無色','緑色','白色'];
// 1行の結果：{ t:'num'|'txt'|'blank'|'unk', v, chk }
async function lgReadRow(w, F, Q, r){
  const xt = Math.round(Q.edge(r)-411);   // 文字の結果は、欄の左の端から始まる
  if (lgInkSum(Q, r, xt-4, xt+LG_CW+4) >= 9){
    const m = lgMatch(Q, r, '-+N0123456789', xt, 12, -6, 10), b = m[0], next = xt+b.dx+LG_CW;
    if (b.s >= 0.7){
      if (b.ch === 'N') return { t:'txt', v:'Normal', conf:b.s };
      const n = lgInkSum(Q, r, next+2, next+LG_CW-2) >= 9 ? lgMatch(Q, r, '-+0123456789', next, 4, b.y-3, b.y+3)[0] : null;
      if (b.ch === '-' && !n) return { t:'txt', v:'-', conf:b.s };
      if (/\d/.test(b.ch) && n && n.ch === '+' && n.s >= 0.7) return { t:'txt', v:b.ch+'+', conf:Math.min(b.s,n.s) };
      if (b.ch === '+' && (!n || (n.ch === '-' && n.s >= 0.7))) return { t:'txt', v: n ? '+-' : '+', conf:b.s };
    }
    if (lgInkSum(Q, r, xt+LG_CW, xt+LG_CW*4) > 60){   // 漢字：色の名前
      const t = (await w.recognize(lgPic(F, r, LG_X[1]+3, LG_X[1]+3+LG_CW*10, 1.3))).data.text; let top = null;
      LG_COLORS.forEach(c=>{ const s = nk(t).includes(c) ? 1+c.length*0.01 : nameSim(t, c); if (!top || s > top.s) top = { s, c }; });
      if (top.s >= 0.45) return { t:'txt', v:top.c, conf:top.s, chk: top.s < 0.99 };
    }
    return { t:'unk', v:'' };
  }
  const n = lgReadNum(Q, r);
  if (n.v === ''){   // 字があるか：1文字ぶんの幅にまとまったインクがあるときだけ「読めない字」とする
    const e = Math.round(Q.edge(r)); let mx = 0; for (let x=xt;x<e;x+=LG_CW/2|0) mx = Math.max(mx, lgInkSum(Q, r, x, x+LG_CW)); return { t: mx > 45 ? 'unk' : 'blank', v:'', mx };
  }
  if (!/^\d+(\.\d+)?$/.test(n.v) || n.conf < 0.6) return { t:'unk', v:'' };
  const fx = Math.round(Q.edge(r)+n.ox)+20; let flag = '';
  if (lgInkSum(Q, r, fx-4, fx+LG_CW+8) >= 20){ const f = lgMatch(Q, r, 'HL', fx, 15, n.oy-3, n.oy+3)[0]; flag = f.s >= 0.65 ? f.ch : '?'; }
  return { t:'num', v:n.v, conf:n.conf, chk: n.conf < 0.72 || n.mar < 0.05 || n.stop || flag === '?' || Math.abs(n.ox) > 12, flag };
}
function lgPic(F, r, a, b, S){   // 文字読みの部品にわたす絵
  const c = lgInk(F,r,a,b), t = document.createElement('canvas'); t.width = c.w; t.height = c.h; const g = t.getContext('2d'), im = g.createImageData(c.w,c.h);
  for (let i=0;i<c.o.length;i++){ im.data[i*4]=im.data[i*4+1]=im.data[i*4+2] = 255*(1-c.o[i]); im.data[i*4+3]=255; } g.putImageData(im,0,0);
  const q = document.createElement('canvas'); q.width = c.w*S+24; q.height = c.h*S+24; const h = q.getContext('2d'); h.fillStyle='#fff'; h.fillRect(0,0,q.width,q.height); h.imageSmoothingQuality='high'; h.drawImage(t,12,12,c.w*S,c.h*S); return q;
}
// 行と項目を、並び順をくずさずに合わせる。戻り値：行ごとの { j:項目の番号（-1＝なし）, mar:2番目の候補との差 }
function lgAlign(rows, items){
  const n = rows.length, m = items.length, S = [];
  rows.forEach((R,i)=>{ S.push(items.map(r=>{
    if (R.t === 'blank' && !R.name) return -5;
    let s = 0.3 + 3*Math.max(nameSim(R.name, r.paper), nameSim(R.name, r.name));
    if (R.t === 'blank') return s + (r.kind === 'h' ? 1 : -1.5);
    if (r.kind === 'h') return s + (R.t === 'unk' ? 0.2 : -2);
    if (R.t === 'txt'){
      if (R.v === 'Normal') return s + (r.name === 'ウロビリノーゲン' ? 1.5 : -1.5);
      if (/色/.test(R.v)) return s + (r.name === '色調' ? 1.5 : -2);
      return s + (r.name === '色調' || (r.kind === 'n' && r.name !== '蛋白') ? -2 : 0.6);
    }
    if (R.t === 'num'){
      if (r.kind === 't') return s - (r.name === '色調' || r.name === '混濁' ? 2 : 0.3);
      const v = Number(R.v), pv = labPrev(r.it), p = pv ? labNum(pv.v) : null, lo = r.it ? labNum(r.it.lo) : null, hi = r.it ? labNum(r.it.hi) : null;
      if (p === 0 && v === 0) s += 0.6;
      else if (v > 0 && (p > 0 || hi > 0)){ const d = p > 0 ? Math.abs(Math.log(v/p)) : v > hi ? Math.log(v/hi) : lo > 0 && v < lo ? Math.log(lo/v) : 0; s += d < 0.4 ? 0.6 : d > 2.3 ? -1.5 : d > 1 ? -0.3 : 0.2; }
      const o = r.it ? labOut(r.it, { n:v, hl:'' }) : ''; if (/[HL]/.test(R.flag||'')) s += o === R.flag ? 0.3 : -0.6;
    }
    return R.t === 'unk' ? s-0.3 : s; })); });
  const rowGap = i=> rows[i].t === 'blank' && !rows[i].name ? 0 : 0.8, G = 0.35;
  const f = Array.from({length:n+1}, ()=>new Float64Array(m+1).fill(-1e9)), b = Array.from({length:n+1}, ()=>new Float64Array(m+1).fill(-1e9));
  for (let i=0;i<=n;i++) for (let j=0;j<=m;j++){ if (!i && !j){ f[0][0]=0; continue; } let v=-1e9; if (i) v=Math.max(v,f[i-1][j]-rowGap(i-1)); if (j) v=Math.max(v,f[i][j-1]-(i && i<n ? G : 0)); if (i&&j) v=Math.max(v,f[i-1][j-1]+S[i-1][j-1]); f[i][j]=v; }
  for (let i=n;i>=0;i--) for (let j=m;j>=0;j--){ if (i===n && j===m){ b[n][m]=0; continue; } let v=-1e9; if (i<n) v=Math.max(v,b[i+1][j]-rowGap(i)); if (j<m) v=Math.max(v,b[i][j+1]-(i && i<n ? G : 0)); if (i<n&&j<m) v=Math.max(v,b[i+1][j+1]+S[i][j]); b[i][j]=v; }
  return rows.map((R,i)=>{ const c = []; for (let j=0;j<m;j++) c.push({ j, s:f[i][j]+S[i][j]+b[i+1][j+1] }); let sk=-1e9; for (let j=0;j<=m;j++) sk=Math.max(sk, f[i][j]-rowGap(i)+b[i+1][j]); c.push({ j:-1, s:sk }); c.sort((p,q)=>q.s-p.s); return { j:c[0].j, mar:c[0].s-c[1].s }; });
}
// 1枚を読む。表が見つからないときは null
async function lgReadPhoto(w, bmp, rot, say){
  const G = lgGray(bmp, rot, 2000), R = lgRows(G); if (!R) return null;
  const Cs = lgCols(G, R, R.k0, R.k1); if (!Cs.length) return null;
  let F = null, Q = null, rows = null, good = -1;
  await w.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '' });
  try{
    // 縦の線の候補を順に試し、いちばんよく読めたものを使う
    for (const C of Cs){
      const f = lgFlat(G, R, C, R.k0, R.k1), q = lgCells(f), rs = [];
      for (let r=0;r<q.n;r++){ rs.push(await lgReadRow(w, f, q, r)); if (r%8 === 7) await new Promise(z=>setTimeout(z, 0)); if (r === 15 && !rs.some(z=> z.conf >= 0.72)) break; }
      const g = rs.filter(z=> (z.t === 'num' || z.t === 'txt') && z.conf >= 0.72).length;
      if (rs.length === q.n && g > good){ good = g; F = f; Q = q; rows = rs; }
      if (g >= 12 && rs.filter(z=> z.t === 'unk' || z.chk).length <= 2) break;
    }
    if (!rows) return null;
    if (good < 6) return { good, rows, got:{}, n:0 };
    if (say) say('項目の名前を読んでいます…');
    for (let r=0;r<Q.n;r++){ const a = LG_X[0]+7, b = LG_X[1]-4, c = lgInk(F, r, a, b); let ink = 0; for (let y=4;y<54;y++) for (let x=0;x<c.w;x++) ink += c.o[y*c.w+x]; rows[r].name = c.ct > 45 && ink > 60 ? (await w.recognize(lgPic(F, r, a, b, 1.3))).data.text.trim() : '';
      if (rows[r].t === 'blank' && !labRows.some(q=> nameSim(rows[r].name, q.paper) >= 0.4)) rows[r].name = ''; }   // 何も書いていない行の汚れ
    const al = lgAlign(rows, labRows), got = {}, lost = [];
    al.forEach((A,i)=>{ const q = rows[i]; if (A.j < 0){ if (q.name && (q.t === 'num' || q.t === 'txt')) lost.push(q.v); return; } const r = labRows[A.j]; if (r.kind === 'h') return;
      if (q.t !== 'num' && q.t !== 'txt') { got[A.j] = { i:A.j, v:'' }; return; }
      const it = r.it, o = it && q.t === 'num' ? labOut(it, { n:labN(it, q.v), hl:'' }) : ''; let chk = '';
      if (A.mar < 0.5) chk = 'どの項目の結果か、はっきりしませんでした。紙と見くらべてください';
      else if (q.chk) chk = '読みにくい字でした。紙と見くらべてください';
      else if (q.t === 'num' && it && r.name !== 'eGFR(女性)' && q.flag !== '?' && (q.flag||'') !== o) chk = '紙の H・L の印と合いません。紙と見くらべてください';
      got[A.j] = { i:A.j, v:q.v, chk }; });
    // 検査日：表の上に写っていれば読む
    let head = ''; const top = Math.floor(R.f(G.W/2, R.k0)-R.pitch*1.2);
    if (top > R.pitch*2){ await w.setParameters({ tessedit_pageseg_mode: '6' }); const c = document.createElement('canvas'); c.width = G.W; c.height = top; c.getContext('2d').drawImage(G.cv, 0, 0); head = (await w.recognize(c)).data.text; }
    const js = al.map(A=>A.j).filter(j=>j>=0);
    return { good, rows, al, got, lost, n: Object.values(got).filter(p=>p.v!=='').length, lines:[head], from: Math.min(...js), to: Math.max(...js), end: rows.length > 3 && rows.slice(-2).every(q=> q.t === 'blank' && !q.name) };
  } finally { await w.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' }); }
}
