"""Re-derive the Cooke triplet example with at least 1 mm of edge at every clear aperture.

The classic prescription (tools/opt_cooke.py) leaves 0.47 mm of edge on L1 and 0.09 mm on L3, which the
element designer rightly flags. This thickens L1 and L3 until their edge at the clear aperture is 1.1 mm,
re-optimises the six curvatures and the air spaces for RMS spot at f = 50 mm, and repeats until it settles.
The result is the "Cooke triplet, three fields" example in web/ui/01-examples.js.  Run:  python tools/cooke_edges.py
"""
import polartrace as pt, copy, math
AR = pt.coating("AR quarter-wave MgF2", [pt.layer(pt.catalog("MGF2"), qwot_um=0.55)])
def make(rows):
    return pt.prescription([pt.row(r, t, pt.catalog(g) if g else pt.AIR, sd, name=n, coating=AR) for r, t, g, sd, n in rows]
                          + [pt.row(None, 0.0, pt.AIR, 25.0, name="Image")], name="Cooke", stop=3)
rows = [[22.01359, 3.25896, "N-SK16", 10.5, "L1 front"], [-435.76044, 6.00755, None, 10.5, "L1 back"],
        [-22.21328, 0.99997, "N-F2", 7.5, "L2 front"], [20.29192, 4.75041, None, 3.8, "L2 back (stop)"],
        [79.68360, 2.95208, "N-SK16", 9.0, "L3 front"], [-18.39533, 42.20778, None, 9.0, "L3 back"]]
base=dict(wl=0.5876,wavelengths=[0.5876,0.4861,0.6563],source=pt.collimated(5,fields=[(0,0),(0,14),(0,20)],pattern="grid",n=7,aim="first"))
def sag(R,r): 
    if R is None: return 0
    c=1/R; return c*r*r/(1+math.sqrt(1-c*c*r*r))
def et(rows,i): return rows[i][1]-sag(rows[i][0],rows[i][3])+sag(rows[i+1][0],rows[i+1][3])
with pt.Engine() as eng:
    def rep(rows,tag):
        p=make(rows); s=eng.spots(prescription=p,**base); fo=eng.first_order(prescription=p,wl=0.5876)
        print(tag,"efl %.3f"%fo["efl"],"rms",[round(f["rms"]*1000,2) for f in s["fields"]],"ET",[round(et(rows,i),3) for i in (0,2,4)],"CT",[round(rows[i][1],3) for i in (0,2,4)])
    rep(rows,"orig")
    V=[{"row":i,"param":"curvature"} for i in range(6)]+[{"row":1,"param":"thickness","min":1},{"row":3,"param":"thickness","min":1},{"row":5,"param":"thickness"}]
    ops={"spot_weight":1,"efl":{"value":50,"weight":10}}
    for it in range(6):
        for i in (0,4):
            e=et(rows,i)
            if e<1.05: rows[i][1]+=1.1-e
        p=make(rows)
        r=eng.optimize(prescription=p,variables=V,operands=ops,max_iter=60,**base)
        for v in r["variables"]:
            if v["param"]=="curvature": rows[v["row"]][0]=1/v["value"]
            else: rows[v["row"]][1]=v["value"]
        rep(rows,"it%d"%it)
    print([[round(x,5) if isinstance(x,float) else x for x in r_] for r_ in rows])
