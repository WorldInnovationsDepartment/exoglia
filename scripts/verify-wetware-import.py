"""Independent check of a Wetware import: compares totals computed from the export with the
events `exo query` returns. It does not use exo code.

Usage (from an empty working directory):
  exo query "select id, date, week, metric, value, attrs, dedupe_key from events
             where metric = 'gym.set' or metric like 'sport.%' order by ts, id" --json --limit 100000 > events.json
  python3 -I /path/to/scripts/verify-wetware-import.py

It reads ~/.local/share/exoglia/wetware/export-2026-11-23.json (edit the path for a later export)
and ./events.json, and prints: the eight ISO weeks ending with the last workout, the number of
exercise-week cells compared and any differences, minutes per week for the timed sports, all-time
totals, the row-by-row identity check, and the entries logged near local midnight.
"""
import json,os,collections,datetime as dt
from zoneinfo import ZoneInfo
d=json.load(open(os.path.expanduser('~/.local/share/exoglia/wetware/export-2026-11-23.json')))
W=d['workout_entries']; ex={e['id']:e for e in d['exercises']}
ev=json.load(open('events.json'))['rows']
for r in ev: r['a']=json.loads(r['attrs'])
def wk(s):
    y,w,_=dt.date.fromisoformat(s).isocalendar(); return f"{y}-W{w:02d}"
def kind(e): return 'set' if e['reps'] is not None else 'timed'
# Wetware side: sets = reps not None; minutes = sum duration_min; group by entry_date, week from ISO calendar of entry_date
last=max(e['entry_date'] for e in W); lw=wk(last)
mon=dt.date.fromisoformat(last); mon-=dt.timedelta(days=mon.weekday())
weeks=[]
for i in range(7,-1,-1):
    m=mon-dt.timedelta(weeks=i); weeks.append((wk(m.isoformat()),m,m+dt.timedelta(days=6)))
print("last",last,lw); [print(w[0],w[1],w[2]) for w in weeks]
wsets=collections.Counter(); wmin=collections.Counter()
for e in W:
    k=wk(e['entry_date'])
    if kind(e)=='set': wsets[(e['exercise_name'].lower(),k)]+=1
    elif e['duration_min'] is not None: wmin[(e['exercise_name'].lower(),k)]+=e['duration_min']
esets=collections.Counter(); emin=collections.Counter()
for r in ev:
    if r['metric']=='gym.set': esets[(r['a']['exercise'].lower(),r['week'])]+=1
    else: emin[(r['metric'].split('.')[1],r['week'])]+=r['value'] or 0
labs=[w[0] for w in weeks]
exs=sorted({k[0] for k in list(wsets)+list(esets)})
cells=0;diff=[]
for x in exs:
    for l in labs:
        cells+=1
        if wsets[(x,l)]!=esets[(x,l)]: diff.append((x,l,wsets[(x,l)],esets[(x,l)]))
print("cells",cells,"exercises",len(exs),"diffs",diff)
print("week set totals",[(l,sum(wsets[(x,l)] for x in exs),sum(esets[(x,l)] for x in exs)) for l in labs])
tm=sorted({k[0] for k in list(wmin)+list(emin)}); print("timed names",tm)
for s in tm:
    print(s,[(l,wmin[(s,l)],emin[(s,l)]) for l in labs])
# all-time over all weeks too (week-level any mismatch)
allw=sorted({k[1] for k in list(wsets)+list(esets)}); print("any-week set diffs",[(k,wsets[k],esets[k]) for k in set(wsets)|set(esets) if wsets[k]!=esets[k]])
print("any-week minute diffs",[(k,wmin[k],emin[k]) for k in set(wmin)|set(emin) if abs(wmin[k]-emin[k])>1e-9])
# all-time
def tot(rows_w,rows_e):
    a=collections.defaultdict(lambda:[0,0,0.0]);b=collections.defaultdict(lambda:[0,0,0.0])
    for e in rows_w:
        if kind(e)=='set':
            t=a[e['exercise_name'].lower()];t[0]+=1;t[1]+=e['reps'];t[2]+=e['reps']*(e['weight_kg'] or 0)
    for r in rows_e:
        if r['metric']=='gym.set':
            t=b[r['a']['exercise'].lower()];t[0]+=1;t[1]+=r['a'].get('reps') or 0;t[2]+=(r['a'].get('reps') or 0)*(r['a'].get('kg') or 0)
    return a,b
a,b=tot(W,ev)
print("alltime exercises",len(a),len(b),"equal",{k:tuple(v) for k,v in a.items()}=={k:tuple(v) for k,v in b.items()})
for k in sorted(a): 
    if tuple(a[k])!=tuple(b.get(k,())): print("DIFF",k,a[k],b.get(k))
print({k:v for k,v in a.items()})
tw=collections.Counter();te=collections.Counter()
for e in W:
    if kind(e)=='timed': tw[e['exercise_name'].lower()]+=e['duration_min'] or 0
for r in ev:
    if r['metric']!='gym.set': te[r['metric'].split('.')[1]]+=r['value'] or 0
print("timed alltime",dict(tw),dict(te))
print("distance entries",[ (e['id'],e['distance_km']) for e in W if e['distance_km'] is not None], "height",sum(1 for e in W if e['height_cm'] is not None))
dw={e['entry_date'] for e in W}; de={r['date'] for r in ev}
print("days",len(dw),len(de),dw==de)
# row identity
byk={r['dedupe_key']:r for r in ev}; ok=0;bad=[]
for e in W:
    r=byk.get(f"wetware:workout_entries:{e['id']}")
    if not r: bad.append((e['id'],'missing'));continue
    p=[]
    if r['date']!=e['entry_date']: p.append(('date',e['entry_date'],r['date']))
    if r['week']!=wk(e['entry_date']): p.append(('week',wk(e['entry_date']),r['week']))
    if kind(e)=='set':
        if r['metric']!='gym.set': p.append(('metric',r['metric']))
        if r['a'].get('exercise')!=e['exercise_name'].lower(): p.append(('ex',e['exercise_name'],r['a'].get('exercise')))
        if r['a'].get('reps')!=e['reps']: p.append(('reps',e['reps'],r['a'].get('reps')))
        if r['a'].get('kg')!=e['weight_kg']: p.append(('kg',e['weight_kg'],r['a'].get('kg')))
        if e['height_cm'] is not None and r['a'].get('cm')!=e['height_cm']: p.append(('cm',e['height_cm'],r['a'].get('cm')))
    else:
        if r['metric']!='sport.'+e['exercise_name'].lower(): p.append(('metric',e['exercise_name'],r['metric']))
        if r['value']!=e['duration_min']: p.append(('min',e['duration_min'],r['value']))
    if p: bad.append((e['id'],p))
    else: ok+=1
print("identity ok",ok,"of",len(W),"bad",bad,"extra events",len(set(byk)-{f"wetware:workout_entries:{e['id']}" for e in W}))
# local midnight
kz=ZoneInfo('Europe/Kyiv');ud=[];ld=[]
for e in W:
    c=dt.datetime.fromisoformat(e['created_at']);loc=c.astimezone(kz).date().isoformat()
    if c.date().isoformat()!=e['entry_date']: ud.append((e['id'],e['entry_date'],e['created_at']))
    if loc!=e['entry_date']: ld.append((e['id'],e['entry_date'],loc,c.astimezone(kz).strftime('%H:%M'),wk(e['entry_date']),wk(loc)))
print("created UTC date != entry_date (backfill)",len(ud),ud)
print("local Kyiv day != entry_date",len(ld),collections.Counter(x[4] for x in ld))
for x in ld: print(x)
print("local != entry and created UTC==entry:",sum(1 for x in ld if x[0] not in {u[0] for u in ud}))
print("in 8wk:",sum(1 for x in ld if x[4] in labs), "week changes",sum(1 for x in ld if x[4]!=x[5]))
