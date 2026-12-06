"""Polarized image simulation: contrast of bar targets through an aluminium Cassegrain,
for x-polarized light with no analyzer, a parallel analyzer and a crossed analyzer,
against the bar period. Writes image_contrast.png (and cassegrain_leak.png) if
matplotlib is installed.
"""
import polartrace as pt
from polartrace import arrays

AL = pt.constant(0.96, 6.7)
PROT_AL = pt.coating("protected Al", [pt.layer(pt.catalog("MGF2"), nm=100), pt.layer(AL, nm=100)])
CASS = pt.prescription([
    pt.row(-200.0, -60.0, AL, 30.0, conic=-1.0, mirror=True, coating=PROT_AL, name="primary"),
    pt.row(-106.667, 160.0, AL, 12.0, conic=-2.7778, mirror=True, coating=PROT_AL, name="secondary"),
    pt.row(None, 0.0, pt.AIR, 4.0, name="focus")], name="Cassegrain")


def main():
    base = dict(prescription=CASS, wl=0.55, source=pt.collimated(28.0), n=31, m=128, crop=48, polarization=pt.linear(0))
    analyzers = {"none": {"kind": "none"}, "parallel (x)": {"kind": "linear", "angle_deg": 0}, "crossed (y)": {"kind": "linear", "angle_deg": 90}}
    periods = [2.5, 3, 4, 6, 8, 12]  # Airy radii
    with pt.Engine() as eng:
        rows = {}
        for name, an in analyzers.items():
            reqs = [dict(base, cmd="image_sim", analyzer=an, scene={"pattern": "bars", "period_airy": p}) for p in periods]
            rows[name] = eng.call_many(reqs)
        leak = eng.image_sim(dict(base, analyzer=analyzers["crossed (y)"], scene={"pattern": "star", "spokes": 16}))
    print("period (Airy radii)  " + "  ".join("%-14s" % k for k in analyzers) + "  aberration-free")
    for i, p in enumerate(periods):
        print("%8.1f            " % p + "  ".join("%-14.5f" % rows[k][i]["contrast"] for k in analyzers) + "  %.5f" % rows["none"][i]["reference_contrast"])
    print("mean level through the crossed analyzer: %.3e of the light" % (rows["crossed (y)"][-1]["mean"] / rows["none"][-1]["mean"]))
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        return
    fig, ax = plt.subplots(figsize=(6.4, 4))
    for k in analyzers:
        ax.plot(periods, [r["contrast"] for r in rows[k]], marker="o", label=k)
    ax.plot(periods, [r["reference_contrast"] for r in rows["none"]], "k--", label="aberration-free")
    ax.set_xlabel("Bar period (Airy radii)")
    ax.set_ylabel("Image contrast")
    ax.legend()
    fig.tight_layout()
    fig.savefig("image_contrast.png", dpi=130)
    img, ext = arrays.image(leak)
    fig, ax = plt.subplots(figsize=(5, 4.4))
    im = ax.imshow(img, origin="lower", extent=ext, cmap="magma")
    ax.set_title("Siemens star, crossed polarizers")
    ax.set_xlabel("x (µm)")
    ax.set_ylabel("y (µm)")
    fig.colorbar(im)
    fig.tight_layout()
    fig.savefig("cassegrain_leak.png", dpi=130)
    print("wrote image_contrast.png and cassegrain_leak.png")


if __name__ == "__main__":
    main()
