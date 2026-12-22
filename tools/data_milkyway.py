#!/usr/bin/env python3
"""银河系真实天体：疏散星团（Cantat-Gaudin+2020, Gaia DR2）、球状星团（Harris 1996/2010）、
大质量恒星形成区（Reid+2019 VLBI 视差）、银心 S 星轨道（Gillessen+2017）。用法: python tools/data_milkyway.py <下载缓存目录>
产物: data/milkyway_objects.bin（Float32×6：x,y,z[kpc 世界坐标], 半径[pc], 类型 0/1/2, log10 年龄）, data/milkyway_globulars.json
"""
import json, math, os, re, subprocess, sys
import numpy as np
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = sys.argv[1] if len(sys.argv) > 1 else '/tmp/universe-cache'; os.makedirs(CACHE, exist_ok=True)
V = 'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv'
SRC = {'cantat_full.tsv': f'{V}?-source=J/A%2BA/640/A1/table1&-out.max=5000&-out.all', 'reid_masers.tsv': f'{V}?-source=J/ApJ/885/131/table1&-out.max=5000&-out.all', 'sstars.tsv': f'{V}?-source=J/ApJ/837/30&-out.max=200&-out.all', 'harris.dat': 'https://physics.mcmaster.ca/~harris/mwgc.dat'}
def get(n):
    p = os.path.join(CACHE, n)
    if not os.path.exists(p): subprocess.check_call(['curl', '-sSfL', '-m', '300', '-o', p, SRC[n]])
    return open(p, encoding='utf-8', errors='ignore').read()
def tsv(t):
    L = [l for l in t.splitlines() if l and not l.startswith('#')]; h = [x.strip() for x in L[0].split('\t')]
    return [dict(zip(h, [x.strip() for x in l.split('\t')])) for l in L[3:]]
G = np.array([[-0.0548755604162154, -0.8734370902348850, -0.4838350155487132], [0.4941094278755837, -0.4448296299600112, 0.7469822444972189], [-0.8676661490190047, -0.1980763734312015, 0.4559837761750669]])
def radec(ra, dec, d):
    a, b = math.radians(ra), math.radians(dec); g = G @ np.array([math.cos(b)*math.cos(a), math.cos(b)*math.sin(a), math.sin(b)])*d; return [g[0], g[2], -g[1]]
def lb(l, b, d):
    l, b = math.radians(l), math.radians(b); return [d*math.cos(b)*math.cos(l), d*math.sin(b), -d*math.cos(b)*math.sin(l)]
out = []
for r in tsv(get('cantat_full.tsv')):
    if not r.get('DistPc'): continue
    d = float(r['DistPc'])/1000; age = float(r['AgeNN'] or 8.3); rad = d*1000*math.radians(float(r['r50']))
    out.append(lb(float(r['GLON']), float(r['GLAT']), d) + [min(max(rad, 1.0), 25), 0, age])
n0 = len(out)
ms = 0
for r in tsv(get('reid_masers.tsv')):
    try: px = float(r['plx']); e = float(r['e_plx'])
    except ValueError: continue
    if px <= 0 or e/px > 0.25: continue
    h = [float(x) for x in r['RAJ2000'].split()]; q = r['DEJ2000'].split(); s = -1 if q[0].startswith('-') else 1; dd = [abs(float(x)) for x in q]
    out.append(radec((h[0]+h[1]/60+h[2]/3600)*15, s*(dd[0]+dd[1]/60+dd[2]/3600), 1/px) + [20, 2, 6.0]); ms += 1
# —— Harris 表：第一部分坐标/距离，第三部分结构参数(半光半径 r_h 角分) ——
t = get('harris.dat').splitlines(); gc = {}; sec = 0
for l in t:
    if sec == 0 or l.lstrip().startswith('ID '): hd = l if l.lstrip().startswith('ID ') else ''
    if re.match(r'\s+ID\s+Name', l): sec = 1; continue
    if re.match(r'\s+ID\s+\[Fe/H\]', l): sec = 2; continue
    if re.match(r'\s+ID\s+v_r', l): sec = 3; continue
    if not l.strip() or not sec: continue
    k = l[1:12].strip()
    if sec == 1:
        m = re.search(r'\s(\d\d) (\d\d) (\d\d\.?\d*)\s+([+-]\d\d) (\d\d) (\d\d\.?\d*)\s+([\d.]+)\s+(-?[\d.]+)\s+([\d.]+)\s+([\d.]+)', l[12:])
        if m: gc[k] = dict(id=k, alt=l[12:25].strip(), l=float(m[7]), b=float(m[8]), d=float(m[9]), rgc=float(m[10]))
    elif sec == 2 and k in gc:
        f = l[13:].split()
        try: gc[k]['feh'] = float(l[13:19])
        except ValueError: pass
        i = hd.index('M_V,t'); mv = re.search(r'-\d+\.\d+', l[i-2:i+6])
        if mv: gc[k]['Mv'] = float(mv[0])
    elif sec == 3 and k in gc:
        i = hd.index('r_h'); m = re.search(r'\d+\.\d+', l[i-2:i+5])
        if m: gc[k]['rh'] = float(m[0])
for g in gc.values():
    rh = g.get('rh'); pc = g['d']*1000*math.radians((rh or 1.0)/60); g['rpc'] = round(pc, 2)
    p = lb(g['l'], g['b'], g['d']); g['p'] = [round(x, 4) for x in p]
    if g['rgc'] < 45: out.append(p + [pc, 1, 10.1])
print('疏散星团', n0, '脉泽', ms, '球状星团', len(gc)); print([gc[k] for k in ('NGC 5139', 'NGC 104', 'NGC 6205') if k in gc])
ss = []
for r in tsv(get('sstars.tsv')):                       # 响应里还附有别的表：只取 7 个根数齐全的行（非束缚轨道没有周期）
    try: v = [float(r[k]) for k in ('a', 'e', 'i', 'Omega', 'w', 'Tp', 'Per')]
    except (KeyError, ValueError): continue
    if re.fullmatch(r'S\d+', r['Star']) and v[0] < 1.0 and 0 < v[6] < 400 and v[1] < 1: ss.append([r['Star']] + v)
json.dump(ss, open(f'{ROOT}/data/milkyway_sstars.json', 'w'), separators=(',', ':')); print('S 星', len(ss))
np.array(out, '<f4').tofile(f'{ROOT}/data/milkyway_objects.bin')
keep = [dict(id=g['id'], alt=g['alt'], d=g['d'], p=g['p'], r=g['rpc'], Mv=g.get('Mv'), feh=g.get('feh'), rgc=g['rgc']) for g in gc.values()]
json.dump(keep, open(f'{ROOT}/data/milkyway_globulars.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print(os.path.getsize(f'{ROOT}/data/milkyway_objects.bin'), os.path.getsize(f'{ROOT}/data/milkyway_globulars.json'))
