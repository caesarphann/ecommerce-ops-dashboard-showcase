import sys, json, pandas as pd, numpy as np
df = pd.read_excel(sys.argv[1]).drop(columns=['index','Unnamed: 22'], errors='ignore')
df = df.drop_duplicates()
df['Amount'] = df['Amount'].fillna(0.0)
df['month'] = df['Date'].dt.to_period('M').astype(str).replace({'2022-03':'2022-04'})
def grp(s):
    if s.startswith('Cancel'): return 'Cancelled'
    if s in ('Shipped - Returned to Seller','Shipped - Returning to Seller','Shipped - Rejected by Buyer'): return 'Returned'
    if s.startswith('Pending'): return 'Pending'
    if s.startswith('Shipped'): return 'Shipped / delivered'
    return 'Other'
df['sg'] = df['Status'].map(grp)
df['promo'] = df['promotion-ids'].notna()
df['cat'] = df['Category'].str.strip().str.title().replace({'Top':'Tops'})
print(df.groupby('sg').agg(n=('Order ID','nunique'), amt=('Amount','sum')))
print("gross", df.Amount.sum(), "net(ex canc/ret)", df[~df.sg.isin(['Cancelled','Returned'])].Amount.sum())
dims = ['month','cat','Fulfilment','B2B','promo','ship-service-level','sg']
cube = df.groupby(dims).agg(o=('Order ID','nunique'), u=('Qty','sum'), r=('Amount','sum')).reset_index()
cube['r']=cube.r.round(0); cube['B2B']=cube.B2B.astype(bool); 
cube = cube.rename(columns={'Fulfilment':'f','ship-service-level':'sl','cat':'c','month':'m'})
out = {'cube': cube.to_dict('records')}
# daily
d = df[~df.sg.isin(['Cancelled','Returned'])].groupby(df.Date.dt.strftime('%Y-%m-%d')).agg(r=('Amount','sum'), o=('Order ID','nunique')).reset_index()
out['daily'] = d.rename(columns={'Date':'d'}).round(0).to_dict('records')
# segment rates for over-index (by month)
def seg(col, minn=300):
    g = df.groupby([col,'month']).agg(o=('Order ID','nunique'),
        c=('sg', lambda s:(s=='Cancelled').sum()), rt=('sg', lambda s:(s=='Returned').sum()),
        r=('Amount','sum')).reset_index()
    return g
st = df.groupby('ship-state').agg(o=('Order ID','nunique'), c=('sg',lambda s:(s=='Cancelled').sum()), rt=('sg',lambda s:(s=='Returned').sum()), r=('Amount','sum')).reset_index()
st = st[st.o>=1000].sort_values('o',ascending=False)
st['ship-state']=st['ship-state'].str.title()
out['states']=st.rename(columns={'ship-state':'k'}).round(0).to_dict('records')
sz = df.groupby(['cat','Size']).agg(n=('sg','size'), x=('sg',lambda s:(s=='Cancelled').sum())).reset_index()
sz = sz[sz.n>=200]
out['catsize']=sz.rename(columns={'cat':'c','Size':'s'}).to_dict('records')
sk = df[~df.sg.isin(['Cancelled','Returned'])].groupby(['SKU','cat','month']).Amount.sum().unstack(fill_value=0)
sk['tot']=sk.sum(axis=1); sk=sk.sort_values('tot',ascending=False).head(15)
out['skus']=[{'k':i[0],'c':i[1],'m':[round(row.get(m,0)) for m in ['2022-04','2022-05','2022-06']]} for i,row in sk.iterrows()]
# insights engine: every ordered month pair
months=['2022-04','2022-05','2022-06']; MN={'2022-04':'April','2022-05':'May','2022-06':'June'}
labels={'cat':'category','ship-state':'state','Size':'size'}
def rate(sub, sgv):
    n=sub['Order ID'].nunique(); return (sub[sub.sg==sgv]['Order ID'].nunique()/n) if n else 0
def insights(bm, cm):
    prev, cur = df[df.month==bm], df[df.month==cm]; ins=[]
    def driver(metric_sg, dimcols):
        best=None
        for col in dimcols:
            a=prev.groupby(col)['sg'].apply(lambda s:(s==metric_sg).sum()); b=cur.groupby(col)['sg'].apply(lambda s:(s==metric_sg).sum())
            dd=(b.sub(a,fill_value=0)); tot=dd.sum()
            if tot==0: continue
            k=dd.abs().idxmax(); share=dd[k]/tot
            if best is None or abs(dd[k])>abs(best[2]): best=(col,k,dd[k],share,a.get(k,0),b.get(k,0))
        return best
    rev={m: df[(df.month==m)&~df.sg.isin(['Cancelled','Returned'])] for m in (bm,cm)}
    R={m:rev[m].Amount.sum() for m in rev}; O={m:rev[m]['Order ID'].nunique() for m in rev}; A={m:R[m]/O[m] for m in rev}
    oe=(O[cm]-O[bm])*A[bm]; ae=(A[cm]-A[bm])*O[cm]; up=R[cm]>=R[bm]; ch=R[cm]/R[bm]-1
    why = ('more orders, not bigger ones' if up else 'fewer orders, not smaller ones') if abs(oe)>abs(ae) else ('bigger orders, not more of them' if up else 'smaller orders, not fewer of them')
    ins.append({'sev':'good' if up else 'warning','h':f"Revenue {'up' if up else 'down'} {abs(ch)*100:.1f}% to ${R[cm]/1e6:.1f}M",
      'd':f"Order volume explains {'−' if oe<0 else '+'}${abs(oe)/1e6:.2f}M and order size (AOV {(A[cm]/A[bm]-1)*100:+.1f}%) explains {'−' if ae<0 else '+'}${abs(ae)/1e6:.2f}M. The change is about {why}.",'a':'track',
      'head':f"{MN[cm]} revenue {'rose' if up else 'fell'} {abs(ch)*100:.0f}% vs {MN[bm]}: {why}"})
    for sgv,name in [('Returned','Return-to-seller'),('Cancelled','Cancellation')]:
        rp, rc = rate(prev,sgv), rate(cur,sgv); chg=(rc-rp)/rp if rp else 0
        if abs(chg) < 0.05: continue
        col,k,dv,share,a,b = driver(sgv, ['cat','Size'])
        ins.append({'sev':'critical' if chg>0.15 else ('warning' if chg>0 else 'good'),
          'h':f"{name} rate {'up' if chg>0 else 'down'} {abs(chg)*100:.0f}% ({rp*100:.1f}% → {rc*100:.1f}%)",
          'd':f"Largest contributor: {labels[col]} = {k}, {int(a):,} → {int(b):,} orders ({share*100:.0f}% of the net change).",'a':'loss'})
    cg=pd.DataFrame({m: rev[m].groupby('cat').Amount.sum() for m in (bm,cm)}).fillna(0)
    cg['g']=cg[cm]/cg[bm]-1; big=cg[cg[bm]>1e6].sort_values('g'); w,bst=big.index[0],big.index[-1]
    ins.append({'sev':'warning' if big.g.iloc[0]<-0.1 else 'info','h':f"{w} moved most among major categories ({big.g.iloc[0]*100:+.0f}%); {bst} did best ({big.g.iloc[-1]*100:+.0f}%)",
      'd':f"{w} went from ${cg.loc[w,bm]/1e6:.1f}M to ${cg.loc[w,cm]/1e6:.1f}M.",'a':'growth'})
    fr={f:rate(cur[cur.Fulfilment==f],'Cancelled') for f in ['Amazon','Merchant']}
    ins.append({'sev':'warning' if fr['Merchant']>fr['Amazon']*1.3 else 'info','h':f"Merchant-fulfilled orders cancel at {fr['Merchant']/fr['Amazon']:.1f}× the Amazon rate in {MN[cm]}",'d':f"Merchant {fr['Merchant']*100:.1f}% vs Amazon {fr['Amazon']*100:.1f}%.",'a':'fulfil'})
    return ins
out['insights']={f"{c}|{b}":insights(b,c) for c in months for b in months if b!=c}
# SKU pareto
sr=df[~df.sg.isin(['Cancelled','Returned'])].groupby('SKU').Amount.sum().sort_values(ascending=False)
cum=(sr.cumsum()/sr.sum()).values; n=len(cum); idx=sorted(set([int(i) for i in np.linspace(0,n-1,120)]))
out['pareto']={'n':n,'pts':[[round((i+1)/n,4),round(float(cum[i]),4)] for i in idx]}
for k,v in out['insights'].items(): print(k, v[0]['head'])
json.dump(out, open('/tmp/mock/data.json','w'), separators=(',',':'), default=lambda o: bool(o) if isinstance(o,np.bool_) else int(o))
